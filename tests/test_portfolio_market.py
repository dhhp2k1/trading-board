import json
import re
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import portfolio_market as market


class PortfolioMarketTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Path(self.temp.name) / "portfolio.db"
        self.now = datetime(2026, 12, 1, 10, tzinfo=market.BJ)
        self.etf = {"id": "listed", "symbol": "sh510330", "channel": "场内"}
        self.fund = {"id": "otc", "code": "000051", "channel": "场外"}
        self.nav_date = "2026-11-27"
        self.estimates = False
        self.market_quote = True
        self.prices = [("2026-11-27", 4), ("2026-11-30", 4.2), ("2026-12-01", 4.4)]

    def quotes(self, symbols):
        if not self.market_quote:
            return {}
        return {symbol: {"price": 4.4, "prevClose": 4.2, "open": 4.3, "iopv": 4.35,
                         "bid": 4.39, "ask": 4.41, "amount": 10000,
                         "time": "2026-12-01 09:59:00", "source": "腾讯"} for symbol in symbols}

    def http(self, url, **kwargs):
        self.assertLessEqual(kwargs["timeout"], 3)
        if "lsjz" in url:
            return json.dumps({"Data": {"LSJZList": [
                {"FSRQ": self.nav_date, "DWJZ": "1.2"},
                {"FSRQ": "2026-11-26", "DWJZ": "1.1"},
            ]}})
        if "fundgz" in url:
            if not self.estimates:
                return "<html>Unavailable</html>"
            return 'jsonpgz({"fundcode":"000051","gsz":"1.22","dwjz":"1.2","jzrq":"2026-11-27","gztime":"2026-12-01 09:59"});'
        if "fqkline" in url:
            self.assertTrue(url.endswith(","))
            symbol = re.search(r"param=([^,]+),day", url).group(1)
            bars = [[day, 1, price] for day, price in self.prices]
            return json.dumps({"data": {symbol: {"day": bars}}})
        if "pingzhongdata" in url or "push2his" in url:
            return "{}"
        self.fail(url)

    def valuations(self, holdings, **kwargs):
        return market.valuations(holdings, get_quotes=self.quotes, http_get=kwargs.pop("http_get", self.http),
                                 db_path=self.db, now=self.now, **kwargs)["valuations"]

    def test_fund_nav_history_merges_valid_dated_rows_without_displacing_lsjz(self):
        def http(url, **kwargs):
            if "lsjz" in url:
                self.assertIn("fundCode=000051&pageIndex=1&pageSize=20", url)
                return json.dumps({"Data": {"LSJZList": [
                    {"FSRQ": "2026-12-01", "DWJZ": "1.2"},
                    {"FSRQ": "2026-12-02", "DWJZ": "1.3"},
                    {"FSRQ": "2026-11-30", "DWJZ": "Infinity"},
                    {"FSRQ": "2026-11-29", "DWJZ": True},
                    {"FSRQ": "2025-11-30", "DWJZ": "1.0"},
                ]}})
            self.assertIn("/000051.js", url)
            entries = [
                {"x": int(datetime(2026, 12, 1, tzinfo=market.BJ).timestamp() * 1000), "y": 9},
                {"x": int(datetime(2026, 11, 30, tzinfo=market.BJ).timestamp() * 1000), "y": 1.1},
                {"x": "invalid", "y": 1},
            ]
            return f"var Data_netWorthTrend = {json.dumps(entries)};"

        result = market.fund_nav_history("000051", http_get=http, now=self.now)
        self.assertEqual(result["points"], [["2026-11-30", 1.1], ["2026-12-01", 1.2]])
        self.assertEqual(result["source"], "东方财富")

    def test_fund_nav_history_preserves_recent_rows_when_trend_is_unavailable(self):
        def http(url, **kwargs):
            if "pingzhongdata" in url:
                raise TimeoutError()
            return json.dumps({"Data": {"LSJZList": [
                {"FSRQ": self.nav_date, "DWJZ": "1.2"},
                {"FSRQ": "2026-11-26", "DWJZ": "1.1"},
            ]}})

        result = market.fund_nav_history("000051", http_get=http, now=self.now)
        self.assertEqual(result["points"], [["2026-11-26", 1.1], ["2026-11-27", 1.2]])

    def test_fund_nav_history_retries_pages_and_keeps_contiguous_history(self):
        def http(url, **kwargs):
            if "pingzhongdata" in url:
                raise TimeoutError()
            match = re.search(r"pageIndex=(\d+)&pageSize=20", url)
            page = int(match[1])
            if page == 2:
                attempts.append(page)
                if persistent or len(attempts) == 1:
                    raise TimeoutError()
            offsets = range((page - 1) * 20, min(page * 20, 66))
            entries = [{"FSRQ": (self.now.date() - timedelta(days=offset)).isoformat(), "DWJZ": "1.2"}
                       for offset in offsets]
            return json.dumps({"Data": {"LSJZList": entries}})

        for persistent, count, first_day in ((False, 66, "2026-09-27"), (True, 20, "2026-11-12")):
            with self.subTest(persistent=persistent):
                attempts = []
                points = market.fund_nav_history("000051", http_get=http, now=self.now)["points"]
                self.assertEqual(len(points), count)
                self.assertEqual(points[0], [first_day, 1.2])
                self.assertEqual(points[-1], ["2026-12-01", 1.2])

    def test_fund_nav_history_unavailable_without_newest_page_or_trend(self):
        calls = []

        def http(url, **kwargs):
            calls.append(url)
            raise TimeoutError()

        with self.assertRaisesRegex(OSError, "Fund NAV history unavailable"):
            market.fund_nav_history("000051", http_get=http, now=self.now)
        pages = [url for url in calls if "lsjz" in url]
        self.assertEqual(len(pages), 2)
        self.assertTrue(all("pageIndex=1" in page for page in pages))

    def test_listed_fund_uses_completed_close_and_keeps_market_and_iopv(self):
        row = self.valuations([self.etf])["listed"]
        self.assertEqual(row["confirmed"]["method"], "close")
        self.assertEqual(row["confirmed"]["price"], 4.2)
        self.assertEqual(row["confirmed"]["previous"], 4)
        self.assertEqual(row["confirmed"]["date"], "2026-11-30")
        self.assertIsNone(row["confirmed_nav_date"])
        self.assertEqual(row["intraday"]["price"], 4.4)
        self.assertEqual(row["intraday"]["date"], "2026-12-01")
        self.assertEqual(row["intraday"]["previousDate"], "2026-11-30")
        self.assertEqual(row["confirmed"]["previousDate"], "2026-11-27")
        self.assertEqual(row["etfMeta"]["iopv"], 4.35)
        self.assertEqual(row["etfMeta"]["valuationTime"], "2026-12-01 09:59:00+08:00")
        self.assertAlmostEqual(row["etfMeta"]["premium"], (4.4 / 4.35 - 1) * 100)
        self.assertEqual(row["etfMeta"]["unitNav"], 1.2)
        self.assertEqual(row["etfMeta"]["unitNavDate"], self.nav_date)
        self.assertTrue(row["etfMeta"]["unitNavSource"])
        self.assertAlmostEqual(row["etfMeta"]["navPremium"], (4.4 / 1.2 - 1) * 100)
        self.assertAlmostEqual(row["etfMeta"]["spreadBps"], 20000 * .02 / 8.8)

    def test_cross_border_etf_snapshot_and_review(self):
        from decimal import Decimal
        from portfolio_ledger import Ledger
        from portfolio_review import compare
        from portfolio_snapshot import summarize

        ledger = Ledger(self.db)
        asset = dict(id="listed", account="primary", channel="场内", code="513100", symbol="sh513100")
        ledger.mutate("transactions", dict(asset=asset, date="2026-11-26", shares=1000,
                                           price=1, fee=0, side="buy"))
        data = ledger._capture()
        holdings = ledger._snapshot(data, now=self.now, cutoff=self.now.date())["holdings"]
        self.prices = [("2026-11-27", 1.02), ("2026-11-30", 1.05), ("2026-12-01", 1.08)]
        self.nav_date = "2026-11-30"
        self.quotes = lambda symbols: {"sh513100": dict(price=1.08, prevClose=1.05,
                                                       time="2026-12-01 10:00:00")}
        values = self.valuations(holdings, http_get=lambda *a, **kw: self.http(*a, **kw).replace('"1.2"', '"1.00"'))
        self.assertEqual(values["listed"]["etfMeta"]["unitNav"], 1)
        summary = summarize(ledger, holdings, data, values)
        for basis, value in (("confirmed", 1050), ("intraday", 1080)):
            self.assertEqual(summary[basis]["marketValue"], Decimal(value))
            self.assertEqual(summary[basis]["periodPnl"], Decimal(30))
        review = compare(ledger, data, self.now, "2026-11-27", "2026-11-30")
        self.assertEqual(review["rows"][0]["actual"], 30)
        self.assertNotIn("2026-12-01", review["dates"])

    def test_gap_cannot_match_older_identical_close(self):
        self.prices = [("2026-11-26", 4), ("2026-11-27", 4.2)]
        row = self.valuations([self.etf])["listed"]
        self.assertIsNone(row["confirmed"])
        self.assertIsNone(row["intraday"]["previous"])
        self.assertEqual(row["intraday"]["missingBaselineDate"], "2026-11-30")

    def test_listed_lof_keeps_nav(self):
        row = self.valuations([{**self.etf, "symbol": "sz160119"}])["listed"]
        self.assertEqual(row["confirmed"]["method"], "nav")

    def test_rejected_and_stale_quotes_cannot_supply_premiums(self):
        raw = self.quotes(["sh510330"])["sh510330"]
        self.quotes = lambda symbols: {"sh510330": raw}
        for stamp, status in (("2026-11-30 15:00:00", "fallback"), ("2026-12-01 09:30:00", "stale")):
            raw.update(time=stamp, price=9)
            row = self.valuations([self.etf])["listed"]
            self.assertEqual(row["intraday"]["status"], status)
            for field in ("premium", "navPremium", "iopv"):
                self.assertIsNone(row["etfMeta"][field])

    def test_no_open_zero_turnover_is_not_a_comparable_trade(self):
        from portfolio_ledger import Ledger
        from portfolio_snapshot import summarize

        ledger = Ledger(self.db)
        for code in ("510330", "510300"):
            asset = dict(id=code, account="primary", channel="场内", code=code)
            ledger.mutate("transactions", dict(asset=asset, date="2026-11-25", shares=100,
                                               price=3, fee=0, side="buy"))
        data = ledger._capture()
        holdings = ledger._snapshot(data, now=self.now, cutoff=self.now.date())["holdings"]
        batch = self.quotes(["sh510330", "sh510300"])
        raw = batch["sh510330"]
        raw.pop("open")
        for price in (4.4, 4.0, 4.2):
            with self.subTest(price=price):
                raw.update(price=price, volume=0, amount=0)
                self.quotes = lambda symbols: batch
                values = self.valuations(holdings)
                single = [h for h in holdings if h["id"] == "510330"]
                summary = summarize(ledger, single, data, values)["intraday"]
                self.assertEqual(summary["periodComparable"], 0)
                self.assertIsNone(summary["periodPnl"])
                self.assertEqual(summary["coverage"]["fallbackIds"], ["510330"])
                self.assertIsNone(values["510330"]["etfMeta"]["premium"])
                mixed = summarize(ledger, holdings, data, values)["intraday"]
                self.assertEqual((mixed["marketValue"], mixed["periodComparable"], mixed["periodPnl"]), (860, 1, 20))
                row = values["510330"]
                self.assertEqual((row["intraday"]["price"], row["intraday"]["date"]), (4.2, "2026-11-30"))
                self.assertIsNone(row["intraday"]["changePct"])
                self.assertIsNone(row["etfMeta"]["navPremium"])
        self.quotes = lambda symbols: {}
        self.assertTrue(self.valuations(single)["510330"]["intraday"]["fallback"])
        self.quotes = lambda symbols: batch
        raw["price"] = 4.2
        for volume, amount in ((100, 420), (None, None), (None, 0), (0, None)):
            raw.pop("volume", None)
            raw.pop("amount", None)
            if volume is not None:
                raw["volume"] = volume
            if amount is not None:
                raw["amount"] = amount
            values = self.valuations(single)
            summary = summarize(ledger, single, data, values)["intraday"]
            self.assertEqual((summary["periodComparable"], summary["periodPnl"]), (1, 0))
            self.assertAlmostEqual(values["510330"]["etfMeta"]["premium"], (4.2 / 4.35 - 1) * 100)

    def test_cache_cannot_promote_incomplete_bar_at_close(self):
        self.market_quote = False
        self.now = self.now.replace(hour=14, minute=59, second=55)
        self.assertEqual(self.valuations([self.etf])["listed"]["intraday"]["price"], 4.2)
        self.now += timedelta(seconds=10)
        row = self.valuations([self.etf])["listed"]
        self.assertIsNone(row["intraday"])
        self.assertIsNone(row["confirmed"])
        self.assertEqual(row["etfMeta"]["expectedCloseDate"], "2026-12-01")
        self.assertEqual(row["etfMeta"]["lastCloseDate"], "2026-11-30")

    def test_market_uses_latest_batch_without_rewriting_sqlite_each_tick(self):
        requests = []
        quote = {"asOf": int(self.now.timestamp() * 1000), "price": 4.4, "prevClose": 4.2,
                 "time": "2026-12-01 09:30:00", "source": "报价源", "session": "open"}

        def batch(symbols):
            requests.append(symbols)
            return {symbol: dict(quote) for symbol in symbols} if self.market_quote else {}

        self.quotes = batch
        first = self.valuations([self.etf, self.fund])
        live = first["listed"]["intraday"]
        self.assertEqual(live["asOf"], quote["asOf"])
        self.assertEqual((live["status"], live["source"]), ("live", "报价源"))
        self.assertEqual(first["otc"]["intraday"]["status"], "estimated")
        with patch.object(market.sqlite3, "connect", side_effect=AssertionError("多余的行情写盘")):
            self.now += timedelta(seconds=3)
            self.market_quote = False
            old = self.valuations([self.etf, self.fund])
            self.assertEqual(old["listed"]["intraday"]["status"], "stale")
            self.assertEqual(old["otc"]["intraday"]["status"], "stale")
            self.now += timedelta(seconds=3)
            self.market_quote = True
            quote.update(asOf=int(self.now.timestamp() * 1000), price=4.5)
            fresh = self.valuations([self.etf, self.fund])
        self.assertEqual(requests, [["sh510330"]] * 3)
        self.assertEqual(fresh["listed"]["intraday"]["price"], 4.5)
        self.assertEqual(fresh["listed"]["intraday"]["status"], "live")
        self.assertEqual(fresh["otc"]["intraday"]["asOf"], quote["asOf"])

    def test_proxy_inherits_delayed_or_stale_quote_status(self):
        raw = self.quotes(["sh510330"])["sh510330"]
        raw.update(delayed=True, session="open")
        self.quotes = lambda syms: {symbol: raw for symbol in syms}
        for status in ("delayed", "stale"):
            with self.subTest(status=status):
                rows = self.valuations([self.etf, self.fund])
                for key in ("listed", "otc"):
                    self.assertEqual(rows[key]["intraday"]["status"], status)
                raw["delayed"] = False
                self.now += timedelta(seconds=1)

    def test_lunch_break_and_closed_session_do_not_look_like_live_ticks(self):
        raw = self.quotes(["sh510330"])["sh510330"]
        self.quotes = lambda syms: {symbol: raw for symbol in syms}
        for session, hour, stamp in (("break", 12, "11:30:00"), ("closed", 17, "15:00:00")):
            with self.subTest(session=session):
                self.now = self.now.replace(hour=hour)
                raw.update(session=session, time="2026-12-01 " + stamp)
                point = self.valuations([self.etf])["listed"]["intraday"]
                self.assertEqual(point["status"], "closed")
                self.assertEqual(point["session"], session)
                self.assertFalse(point["stale"])

    def test_undated_market_price_cannot_replace_dated_close(self):
        raw = self.quotes(["sh510330"])["sh510330"]
        raw.update(asOf=None, price=999)
        self.quotes = lambda syms: {symbol: raw for symbol in syms}
        point = self.valuations([self.etf])["listed"]["intraday"]
        self.assertEqual(point["status"], "fallback")
        self.assertEqual(point["price"], 4.2)

    def test_proxy_uses_exact_baseline_and_separate_previous(self):
        row = self.valuations([self.fund])["otc"]
        self.assertEqual(row["confirmed_nav_date"], self.nav_date)
        self.assertEqual(row["intraday"]["method"], "etf-proxy")
        self.assertAlmostEqual(row["intraday"]["price"], 1.2 * (1 + .10 * .95))
        self.assertAlmostEqual(row["intraday"]["previous"], 1.2 * (1 + .05 * .95))
        self.assertEqual(row["intraday"]["referenceBaseline"], 4)
        self.assertIsNone(row["confirmed"]["timestamp"])
        listed, linked = self.valuations([self.etf, self.fund]).values()
        self.assertEqual(listed["underlyingId"], linked["underlyingId"])
        self.assertEqual(listed["underlying"], linked["underlying"])

    def test_verified_direct_target_precedes_matching_portfolio_peers(self):
        gold = {"id": "gold", "code": "002611", "channel": "场外", "underlyingId": "现货黄金"}
        peer = {"id": "gold-peer", "symbol": "sh518880", "channel": "场内", "underlyingId": "现货黄金"}
        groups, _ = market.catalog()
        self.assertEqual(market._reference(gold, [gold, peer], groups), "sz159937")

    def test_verified_nasdaq_fund_classes_use_full_proxy_baselines(self):
        groups, _ = market.catalog()
        cases = {
            "017091": "sz159509", "017093": "sz159509", "019118": "sz159509",
            "019524": "sz159941", "040046": "sz159941", "539001": "sz159941",
            "016452": "sz159941", "016453": "sz159941", "019172": "sz159941",
            "019173": "sz159941", "022525": "sz159941",
        }
        for code, symbol in cases.items():
            with self.subTest(code=code):
                holding = {"id": code, "code": code, "channel": "场外"}
                self.assertEqual(market._reference(holding, [holding], groups), symbol)

        for code, symbol in (("017091", "sz159509"), ("040046", "sz159941")):
            with self.subTest(proxy=code):
                row = self.valuations([{"id": code, "code": code, "channel": "场外"}])[code]
                self.assertEqual(row["intraday"]["method"], "etf-proxy")
                self.assertEqual(row["intraday"]["referenceSymbol"], symbol)
                self.assertFalse(row["intraday"]["incomplete"])
                self.assertIsNotNone(row["intraday"]["previous"])

    def test_plain_a_share_codes_get_exchange_prefix_without_fund_nav_lookup(self):
        cases = {
            "000630": "sz000630",
            "601058": "sh601058",
            "688981": "sh688981",
            "300750": "sz300750",
            "518680": "sh518680",
            "159516": "sz159516",
            "430047": "bj430047",
            "920001": "bj920001",
        }
        for code, expected in cases.items():
            with self.subTest(code=code):
                self.assertEqual(
                    market._listed_symbol(
                        {"channel": "场内", "symbol": code, "code": code}
                    ),
                    expected,
                )

        stock = {
            "id": "stock", "symbol": "000630", "code": "000630",
            "channel": "场内", "underlyingId": "铜陵有色",
        }
        requested = []

        def quotes(symbols):
            requested.extend(symbols)
            return {
                "sz000630": {
                    "price": 5.1, "prevClose": 5, "open": 5,
                    "time": "2026-12-01 09:59:00", "source": "腾讯",
                }
            }

        def http(url, **kwargs):
            self.assertNotIn("lsjz", url)
            self.assertNotIn("pingzhongdata", url)
            self.assertNotIn("fundgz", url)
            if "fqkline" in url:
                return json.dumps({"data": {"sz000630": {"day": [
                    ["2026-11-27", 1, 4.9],
                    ["2026-11-30", 1, 5.0],
                ]}}})
            self.fail(url)

        row = market.valuations(
            [stock], get_quotes=quotes, http_get=http,
            db_path=self.db, now=self.now,
        )["valuations"]["stock"]
        self.assertIn("sz000630", requested)
        self.assertEqual(row["intraday"]["price"], 5.1)
        self.assertEqual(row["confirmed"]["price"], 5.0)
        self.assertEqual(row["confirmed"]["previous"], 4.9)
        self.assertEqual(row["confirmed"]["date"], "2026-11-30")
        self.assertEqual(row["confirmed"]["method"], "close")
        self.assertIsNone(row["confirmed_nav_date"])
        self.assertIsNone(row["etfMeta"])

    def test_nav_history_filters_and_limits_already_fetched_fallback_rows(self):
        requested = []
        days = [f"2026-11-{day:02d}" for day in range(19, 31)]
        entries = [
            {"x": int(datetime.fromisoformat(day).replace(tzinfo=market.BJ).timestamp() * 1000),
             "y": price}
            for day, price in [
                *[(day, 1.2) for day in reversed(days)],
                ("2026-11-28", 0), ("2026-11-29", 1.3), ("2026-12-02", 1.4),
            ]
        ]

        def http(url, **kwargs):
            requested.append(url)
            if "lsjz" in url:
                return "{}"
            if "pingzhongdata" in url:
                return f"var Data_netWorthTrend = {json.dumps([*entries, {'x': None, 'y': 2}])};"
            self.fail(url)

        point = market._nav("000051", http, self.now)
        self.assertEqual(len(requested), 2)
        expected = [[day, 1.3 if day == "2026-11-29" else 1.2] for day in days[-8:]]
        self.assertEqual(point["navHistory"], expected)
        self.assertEqual(point["date"], expected[-1][0])
        self.assertEqual(point["previous"], expected[-2][1])

    def test_public_estimate_priority(self):
        self.estimates = True
        row = self.valuations([self.fund])["otc"]
        self.assertEqual(row["intraday"]["method"], "public-estimate")
        self.assertEqual(row["intraday"]["price"], 1.22)

    def test_missing_multi_day_baseline_falls_back_to_confirmed_nav(self):
        self.prices.pop(0)
        point = self.valuations([self.fund])["otc"]["intraday"]
        self.assertEqual(point["method"], "nav")
        self.assertTrue(point["fallback"])
        self.assertIsNone(point["previous"])

    def test_single_day_only_when_nav_matches_previous_session(self):
        self.nav_date = "2026-11-30"
        self.prices = [("2026-11-27", 4)]
        point = self.valuations([self.fund])["otc"]["intraday"]
        self.assertEqual(point["method"], "etf-single-day")
        self.assertTrue(point["incomplete"])
        self.assertAlmostEqual(point["price"], 1.2 * (1 + (4.4 / 4.2 - 1) * .95))

    def test_cached_values_remain_if_provider_fails(self):
        self.valuations([self.etf, self.fund])
        self.now += timedelta(minutes=4)
        self.market_quote = False

        def offline(*args, **kwargs):
            raise OSError("offline")

        rows = self.valuations([self.etf, self.fund], http_get=offline)
        self.assertEqual(rows["listed"]["confirmed"]["price"], 4.2)
        self.assertTrue(rows["listed"]["confirmed"]["stale"])
        self.assertTrue(rows["listed"]["intraday"]["stale"])
        self.assertTrue(rows["otc"]["confirmed"]["stale"])

    def test_newer_completed_close_supersedes_old_market_quote(self):
        self.valuations([self.etf, self.fund])
        self.now += timedelta(days=1)
        self.market_quote = False
        self.prices[-1] = ("2026-12-01", 4.5)
        rows = self.valuations([self.etf, self.fund])
        self.assertEqual(rows["listed"]["intraday"]["method"], "close")
        self.assertEqual(rows["listed"]["intraday"]["date"], "2026-12-01")
        self.assertEqual(rows["listed"]["intraday"]["price"], 4.5)
        self.assertIsNone(rows["listed"]["etfMeta"]["iopv"])
        self.assertEqual(rows["otc"]["intraday"]["date"], "2026-12-01")
        self.assertAlmostEqual(rows["otc"]["intraday"]["price"], 1.2 * (1 + (4.5 / 4 - 1) * .95))

    def test_missing_market_uses_completed_close_without_comparable_baseline(self):
        self.market_quote = False
        row = self.valuations([self.etf])["listed"]
        point = row["intraday"]
        self.assertEqual(point["price"], 4.2)
        self.assertEqual(point["method"], "close")
        self.assertTrue(point["fallback"])
        self.assertIsNone(point["previous"])
        self.assertEqual(row["confirmed"]["price"], 4.2)
        self.assertEqual(row["etfMeta"]["unitNav"], 1.2)
        self.assertIsNone(row["etfMeta"]["navPremium"])

    def test_missing_market_and_close_cannot_use_nav(self):
        self.market_quote = False
        self.prices = []
        row = self.valuations([self.etf])["listed"]
        self.assertIsNone(row["intraday"])
        self.assertIsNone(row["confirmed"])
        self.assertEqual(row["etfMeta"]["expectedCloseDate"], "2026-11-30")

    def test_missing_dated_nav_does_not_use_trade_price_or_iopv_as_confirmed(self):
        def undated_nav(url, **kwargs):
            if "lsjz" in url:
                return json.dumps({"Data": {"LSJZList": [{"DWJZ": "1.2"}]}})
            return self.http(url, **kwargs)

        row = self.valuations([self.etf], http_get=undated_nav)["listed"]
        self.assertEqual(row["confirmed"]["price"], 4.2)
        self.assertIsNone(row["confirmed_nav_date"])
        self.assertIsNone(row["etfMeta"]["unitNav"])
        self.assertIsNone(row["etfMeta"]["navPremium"])
        self.assertEqual(row["intraday"]["price"], 4.4)
        self.assertEqual(row["etfMeta"]["iopv"], 4.35)

    def test_qdii_a_c_partials_keep_each_confirmed_nav_and_skip_public_estimate(self):
        funds = [
            {"id": "special-c", "code": "018147", "channel": "场外"},
            {"id": "special-a", "code": "539002", "channel": "场外"},
        ]
        estimated_codes, requested = [], []

        def special(code, confirmed, now):
            estimated_codes.append(code)
            return {"partial": True, "coverage": .24, "price": confirmed["price"] * 1.01,
                    "baselinePrice": confirmed["price"]}

        def http(url, **kwargs):
            requested.append(url)
            return self.http(url, **kwargs)

        rows = self.valuations(funds, http_get=http, special_estimate=special)
        self.assertEqual(estimated_codes, ["018147", "539002"])
        self.assertFalse(any("fundgz" in url for url in requested))
        for key in ("special-c", "special-a"):
            with self.subTest(holding=key):
                row = rows[key]
                self.assertEqual(row["estimateDetails"]["coverage"], .24)
                self.assertEqual(row["confirmed"]["freshness"], "qdii_lag")
                self.assertIsNone(row["intraday"]["previous"])
                self.assertTrue(row["intraday"]["fallback"])

    def test_nav_extracts_acc_nav_and_trade_statuses_and_preserves_reference_symbol(self):
        def http_with_meta(url, **kwargs):
            if "lsjz" in url:
                return json.dumps({"Data": {
                    "FundType": "007",
                    "LSJZList": [
                        {
                            "FSRQ": self.nav_date,
                            "DWJZ": "1.2",
                            "LJJZ": "1.4567",
                            "SGZT": " 限制大额申购 ",
                            "SHZT": "开放赎回",
                        },
                        {"FSRQ": "2026-11-26", "DWJZ": "1.1", "LJJZ": True, "SGZT": ""},
                    ],
                }})
            return self.http(url, **kwargs)

        nav = market._nav("021778", http_with_meta, self.now)
        self.assertEqual(nav["accNav"], 1.4567)
        self.assertEqual(nav["purchaseStatus"], "限制大额申购")
        self.assertEqual(nav["redeemStatus"], "开放赎回")
        self.assertTrue(nav["qdii"])

        # Boolean or invalid LJJZ / empty statuses on the latest row are ignored.
        def http_invalid_meta(url, **kwargs):
            if "lsjz" in url:
                return json.dumps({"Data": {"LSJZList": [
                    {"FSRQ": self.nav_date, "DWJZ": "1.2", "LJJZ": True, "SGZT": "  ", "SHZT": None},
                ]}})
            return self.http(url, **kwargs)

        clean_nav = market._nav("021778", http_invalid_meta, self.now)
        self.assertNotIn("accNav", clean_nav)
        self.assertNotIn("purchaseStatus", clean_nav)
        self.assertNotIn("redeemStatus", clean_nav)

        # Even when intraday falls back to confirmed nav, referenceSymbol stays on valuation record.
        self.market_quote = False
        self.prices = []
        row = self.valuations([{"id": "nasdaq", "code": "021778", "channel": "场外"}], http_get=http_with_meta)["nasdaq"]
        self.assertTrue(row["intraday"]["fallback"])
        self.assertEqual(row["referenceSymbol"], "sz159941")
        self.assertEqual(row["confirmed"]["accNav"], 1.4567)
        self.assertEqual(row["confirmed"]["purchaseStatus"], "限制大额申购")
        self.assertEqual(row["confirmed"]["redeemStatus"], "开放赎回")


if __name__ == "__main__":
    unittest.main()
