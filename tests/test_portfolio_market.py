import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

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
            bars = [[day, 1, price] for day, price in self.prices]
            return json.dumps({"data": {"sh510330": {"qfqday": [["2026-11-27", 1, 40]], "day": bars}}})
        self.fail(url)

    def valuations(self, holdings, **kwargs):
        return market.valuations(holdings, get_quotes=self.quotes, http_get=kwargs.pop("http_get", self.http),
                                 db_path=self.db, now=self.now, **kwargs)["valuations"]

    def test_unadjusted_completed_close_and_iopv(self):
        row = self.valuations([self.etf])["listed"]
        self.assertEqual(row["confirmed"]["price"], 4.2)
        self.assertEqual(row["confirmed"]["previous"], 4)
        self.assertEqual(row["confirmed"]["date"], "2026-11-30")
        self.assertEqual(row["intraday"]["price"], 4.4)
        self.assertEqual(row["etfMeta"]["iopv"], 4.35)
        self.assertAlmostEqual(row["etfMeta"]["premium"], (4.4 / 4.35 - 1) * 100)
        self.assertEqual(row["etfMeta"]["unitNav"], 1.2)
        self.assertEqual(row["etfMeta"]["unitNavDate"], self.nav_date)
        self.assertAlmostEqual(row["etfMeta"]["navPremium"], (4.4 / 1.2 - 1) * 100)
        self.assertAlmostEqual(row["etfMeta"]["spreadBps"], 20000 * .02 / 8.8)
        self.now = self.now.replace(hour=15, minute=1)
        self.assertEqual(self.valuations([self.etf])["listed"]["confirmed"]["price"], 4.4)

    def test_cache_cannot_promote_incomplete_bar_at_close(self):
        self.now = self.now.replace(hour=14, minute=59, second=55)
        self.assertEqual(self.valuations([self.etf])["listed"]["confirmed"]["price"], 4.2)
        self.now += timedelta(seconds=10)
        row = self.valuations([self.etf])["listed"]
        self.assertEqual(row["confirmed"]["price"], 4.2)
        self.assertTrue(row["confirmed"]["stale"])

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
        self.assertIsNone(row["etfMeta"])

    def test_public_estimate_priority(self):
        self.estimates = True
        row = self.valuations([self.fund])["otc"]
        self.assertEqual(row["intraday"]["method"], "public-estimate")
        self.assertEqual(row["intraday"]["price"], 1.22)

    def test_single_day_only_when_exact_close_missing(self):
        self.prices.pop(0)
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
        self.assertTrue(rows["listed"]["intraday"]["stale"])
        self.assertTrue(rows["otc"]["confirmed"]["stale"])

    def test_confirmed_fallback_keeps_daily_pnl_unavailable(self):
        self.market_quote = False
        row = self.valuations([self.etf])["listed"]
        point = row["intraday"]
        self.assertEqual(point["price"], 4.2)
        self.assertTrue(point["fallback"])
        self.assertIsNone(point["previous"])
        self.assertEqual(row["etfMeta"]["unitNav"], 1.2)
        self.assertIsNone(row["etfMeta"]["navPremium"])

    def test_qdii_partial_keeps_estimate_details_and_confirmed_nav(self):
        fund = {"id": "special", "code": "018147", "channel": "场外"}
        row = self.valuations([fund], special_estimate=lambda *_: {"partial": True, "coverage": .24})["special"]
        self.assertEqual(row["estimateDetails"]["coverage"], .24)
        self.assertEqual(row["confirmed"]["freshness"], "qdii_lag")
        self.assertIsNone(row["intraday"]["previous"])
        self.assertTrue(row["intraday"]["fallback"])


if __name__ == "__main__":
    unittest.main()
