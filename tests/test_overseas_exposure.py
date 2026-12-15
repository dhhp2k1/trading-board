import io
import json
import unittest
import zipfile
from datetime import date
from unittest.mock import patch

import portfolio_exposure as exposure
from portfolio_overseas import issuer, spy_sheet


class ExposureTests(unittest.TestCase):
    day = date(2026, 12, 15)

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
