import io
import json
import unittest
import zipfile
from datetime import date
from unittest.mock import patch

import portfolio_exposure as exposure
from portfolio_overseas import issuer, spy_sheet, healthcare


class ExposureTests(unittest.TestCase):
    day = date(2026, 12, 15)

    def test_quarterly_current_column_only(self):
        name = "景顺长城纳斯达克科技市值加权交易型开放式指数证券投资基金（QDII）"
        cells = ["1", name, "94.15%", "—", "1", name, "82.35%", "-11.80"]
        html = ('<title>季报（017091）</title>"datePublished":"2026-09-30"'
                '前十名基金投资明细<table>上一期报告 本期报告 占基金资产净值比例<tr>' +
                ''.join(f'<td>{x}</td>' for x in cells) + '</tr></table>')
        result = exposure.quarterly_funds(html, "017091", self.day)
        self.assertEqual(result["stocks"][0]["pct"], 82.35)
        self.assertEqual(result["stocks"][0]["code"], "159509")
        self.assertIsNone(exposure.quarterly_funds(html, "019524", self.day))
        self.assertIsNone(exposure.quarterly_funds(html.replace("82.35%", "—"), "017091", self.day))

    def test_share_class_disclosure_preserves_fund_ids(self):
        def fake(code, get, today):
            if code == "fund:270042":
                return dict(date="2026-09-30", stocks=[dict(code="159941", fund=True, pct=90.61)])
            if code == "159941":
                return dict(date="2026-09-30", stocks=[dict(code="NVDA", pct=7.6)])
        hs = [dict(id=c, code=c, channel="场外", shares=1) for c in ("021778","270042","000218","003376")]
        with patch.object(exposure, "_CACHE", {}), patch.object(exposure, "fetch", fake):
            result = exposure.reports(dict(revision=1, holdings=hs), None, self.day)
        self.assertEqual(result["funds"]["021778"], "021778")
        self.assertEqual(result["reports"]["021778"]["stocks"][0]["pct"], 90.61)
        self.assertEqual(result["products"], {"000218":"gold","003376":"bond"})

    def test_index_snapshots_and_unavailable_sources(self):
        from datetime import date
        today = date(2026, 12, 16)
        for key, n in [("000300", 300), ("000905", 500), ("000852", 1000), ("000016", 50), ("000688", 50)]:
            r = exposure.fetch("index:" + key, None, today)
            self.assertEqual(len(r["stocks"]), n)
        self.assertIsNone(exposure.index_rows([["2026-09-30", "000905", "600000", "A", 10]], "000300", today))
        hs = [dict(id="a", code="510310", shares=1, channel="场外")]
        with patch.object(exposure, "_CACHE", {}), patch.object(exposure, "fetch", side_effect=OSError):
            result = exposure.reports(dict(revision=1, holdings=hs), None, today)
        self.assertEqual(result["tracking"]["510310"]["index"], "000300")
        self.assertIsNone(result["reports"]["index:000300"])

    def test_bonds_distinct_even_if_truncated_name_matches(self):
        html = '债券名称</th>' + ''.join(
            f'<tr><td>24国开</td><td>10%</td><td newcode="ZQ_{c}"></td></tr>'
            for c in ["240201.IB","240205.IB"]) + '持仓截止日期: 2026-09-30'
        self.assertEqual(len(exposure.bond_report(html,self.day)["bonds"]),2)

    def test_ixj_separates_market_currency_and_cash(self):
        csv = '''iShares Global Healthcare ETF
Fund Holdings as of,"Dec 11, 2026"
Ticker,Name,Asset Class,Weight (%),Location,Currency,Market Currency
MRK,US issuer,Equity,55,United States,USD,USD
MRK,German issuer,Equity,44,Germany,USD,EUR
USD,Dollar,Cash,1,United States,USD,USD'''
        result = healthcare(lambda *a,**k:csv, self.day)
        self.assertEqual([r["code"] for r in result["stocks"]], ["MRK","MRK.EUR"])
        self.assertEqual(result["stocks"][1]["country"], "德国")

    def test_qdii_only_nav_and_exact_fund(self):
        text = """持仓截至 <strong>2026-09-30</strong>基金投资 92.09%
            基金投资持仓<table><th>占净资产比</th>
            <tr><td>1</td><td>博时标普500ETF(QDII)基金投资</td><td>92.35%</td></tr>
            <tr><td>2</td><td>ProShares UltraPro QQQ基金投资</td><td>1.5%</td></tr></table>"""
        rows = exposure.fund_report(text, self.day)["stocks"]
        self.assertEqual([(r["code"], r["pct"]) for r in rows], [("513500", 92.35)])
        self.assertTrue(rows[0]["fund"])
        self.assertIsNone(exposure.fund_report(text.replace("净资产比", "总资产比"), self.day))
        self.assertIsNone(exposure.fund_report(text, date(2026, 8, 1)))

    def test_homepage_fallback(self):
        text = """<th>股票名称</th><tr><td><a href="//quote.eastmoney.com/unify/r/105.NVDA">英伟达</a>
            </td><td>7.72%</td></tr>持仓截止日期: 2026-09-30"""
        report = exposure.summary_report(text, self.day)
        self.assertEqual(report["stocks"][0]["code"], "NVDA")
        self.assertIsNone(exposure.summary_report(text.replace("7.72%", "102%"), self.day))

    def test_bad_provider_date_returns_diagnostic_without_positions(self):
        for stamp, reason in [(None, "缺日期"), ("2026-02-29", "日期异常"), ("2027-01-01", "未来日期")]:
            data = dict(effectiveBusinessDate=stamp, holdings=[])
            report = exposure.fetch("QQQ", lambda *a, **k: json.dumps(data), self.day)
            self.assertEqual(report["dateIssue"], reason)
            self.assertEqual(report["stocks"], [])
            with patch.object(exposure.Path, "read_text", return_value=json.dumps({"000300": [[stamp]]})):
                idx = exposure.fetch("index:000300", None, self.day)
            self.assertEqual(idx["dateIssue"], reason)
            self.assertEqual(idx["stocks"], [])

    def test_quarterly_proxy_rejects_future_date(self):
        report = exposure.fetch("510300", lambda *a, **k: "<h4>2027-01-01</h4>", self.day)
        self.assertEqual(report["dateIssue"], "未来日期")
        self.assertEqual(report["stocks"], [])

    def test_issuer_no_cash_or_futures(self):
        def row(ticker, wt, asset):
            return dict(ticker=ticker, issuerName=ticker, securityTypeCode=asset,
                        currency="USD", percentageOfTotalNetAssets=wt)
        data = dict(effectiveBusinessDate="2026-12-11", holdings=[
            row("TEST", 93, "COM"), row("ASML", 3, "DRNY"), row("USD", 4, "CURR")])
        report = issuer("QQQ", lambda *a, **k: json.dumps(data), self.day)
        self.assertEqual([r["code"] for r in report["stocks"]], ["TEST", "ASML"])
        data["holdings"][0]["percentageOfTotalNetAssets"] = 100
        self.assertIsNone(issuer("QQQ", lambda *a, **k: json.dumps(data), self.day))

    def test_spy_file_schema_and_date(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("xl/sharedStrings.xml", "<sst><si><t>SPY</t></si></sst>")
            archive.writestr("xl/worksheets/sheet1.xml", """
              <worksheet><row r="2"><c r="B2" t="s"><v>0</v></c></row>
              <row r="3"><c r="B3"><v>As of 11-Dec-2026</v></c></row>
              <row r="5"><c r="B5"><v>Ticker</v></c><c r="E5"><v>Weight</v></c></row>
              <row r="6"><c r="A6"><v>NVIDIA</v></c><c r="B6"><v>NVDA</v></c>
              <c r="E6"><v>7</v></c><c r="H6"><v>USD</v></c></row></worksheet>""")
        day, rows = spy_sheet(data.getvalue())
        self.assertEqual(day.isoformat(), "2026-12-11")
        self.assertEqual(rows, [("NVDA", "NVIDIA", "7", "USD")])

    def test_fetch_one_public_code_once_and_bound_missing(self):
        calls = []

        def fake(code, get, today):
            calls.append(code)
            if code == "fund:040046":
                return dict(date="2026-09-30", stocks=[dict(code="159632", fund=True, pct=90.01)])
            if code == "159632":
                return dict(date="2026-09-30", stocks=[dict(code="NVDA", pct=7.72)])
            raise ValueError("offline")

        holdings = [dict(id=i, account="private", code="040046", channel="场外", shares=1212) for i in ("a", "b")]
        with patch.object(exposure, "_CACHE", {}), patch.object(exposure, "fetch", fake):
            result = exposure.reports(dict(revision=2, holdings=holdings), None, self.day)
        self.assertEqual(calls.count("040046"), 1)
        self.assertEqual(calls.count("159632"), 1)
        self.assertEqual(result["reports"]["159632"]["stocks"][0]["code"], "NVDA")
        self.assertNotIn("private", str(calls))
        self.assertNotIn("1212", str(calls))
