from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import os
from unittest import TestCase
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

from portfolio_qdii import ASSETS, FUTURES, _estimate, market_values, overnight_quotes


def utc(value):
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)


class OvernightQuoteTests(TestCase):
    def setUp(self):
        self.now = utc("2026-12-01T07:01:00")
        env = patch.dict(os.environ, {"APCA_API_KEY_ID": "test-key", "APCA_API_SECRET_KEY": "test-secret"})
        env.start()
        self.addCleanup(env.stop)

    def batch(self, quotes):
        return BytesIO(json.dumps({"quotes": quotes}).encode())

    def point(self, age=0, bid=100, ask=102):
        return {"t": (self.now - timedelta(seconds=age)).isoformat(), "bp": bid, "ap": ask}

    def http_error(self, url, status, message):
        body = BytesIO()
        self.addCleanup(body.close)
        return HTTPError(url, status, message, None, body), body

    def test_permission_denial_falls_back_with_same_symbols_and_validates_batch(self):
        batches = []

        forbidden, error_body = self.http_error("https://data.alpaca.markets", 403, "forbidden")

        def fetch(request, *, timeout):
            url = urlsplit(request.full_url)
            self.assertEqual(url.netloc, "data.alpaca.markets")
            self.assertEqual(url.path, "/v2/stocks/quotes/latest")
            query = parse_qs(url.query)
            batches.append(query)
            if query["feed"] == ["boats"]:
                raise forbidden
            return self.batch({
                "TSM": self.point(120), "NVDA": self.point(121), "SNDK": self.point(-1),
                "LITE": self.point(2, bid=0), "ASX": self.point(2, bid=103),
                "MU": {"t": self.now.replace(tzinfo=None).isoformat(), "bp": 100, "ap": 102},
                "WDC": {"t": self.point()["t"], "bp": 100},
                "ASML": self.point(2, bid=True), "DRAM": self.point(2, ask=float("inf")),
                "AAPL": self.point(),
            })

        with patch("portfolio_qdii.urlopen", side_effect=fetch):
            quotes, status = overnight_quotes(lambda: self.now)
        self.assertTrue(error_body.closed)
        symbols = ",".join(symbol for symbol, (_, currency) in ASSETS.items() if currency == "USD")
        self.assertEqual(batches, [
            {"symbols": [symbols], "feed": ["boats"]},
            {"symbols": [symbols], "feed": ["overnight"]},
        ])
        self.assertEqual(status, "overnight")
        self.assertEqual(quotes, {
            "TSM": (101, self.now - timedelta(seconds=120), "Alpaca 夜盘指示性报价"),
        })

    def test_boats_keeps_source_and_does_not_mix_batches(self):
        with patch("portfolio_qdii.urlopen", return_value=self.batch({"NVDA": self.point()})) as fetch:
            quotes, status = overnight_quotes(lambda: self.now)
        fetch.assert_called_once()
        self.assertEqual(status, "boats")
        self.assertEqual(quotes, {"NVDA": (101, self.now, "Alpaca BOATS")})

    def test_statuses_are_fixed_and_do_not_expose_provider_errors(self):
        with patch.dict(os.environ, {"APCA_API_SECRET_KEY": ""}):
            with patch("portfolio_qdii.urlopen") as fetch:
                self.assertEqual(overnight_quotes(lambda: self.now), ({}, "unconfigured"))
                fetch.assert_not_called()
        with patch("portfolio_qdii.urlopen", return_value=self.batch({"TSM": self.point(121)})) as fetch:
            self.assertEqual(overnight_quotes(lambda: self.now), ({}, "no_fresh_quotes"))
            fetch.assert_called_once()
        failure, error_body = self.http_error("https://data.alpaca.markets", 401, "test-secret")
        with patch("portfolio_qdii.urlopen", side_effect=failure) as fetch:
            self.assertEqual(overnight_quotes(lambda: self.now), ({}, "unavailable"))
            fetch.assert_called_once()
        self.assertTrue(error_body.closed)
        forbidden, _ = self.http_error("https://data.alpaca.markets", 403, "forbidden")
        with patch("portfolio_qdii.urlopen", side_effect=[forbidden, OSError("test-secret")]) as fetch:
            self.assertEqual(overnight_quotes(lambda: self.now), ({}, "unavailable"))
            self.assertEqual(fetch.call_count, 2)


class QdiiContributionTests(TestCase):
    def setUp(self):
        self.now = utc("2026-12-01T06:00:00")
        self.baseline = utc("2026-11-30T14:30:00")

    def series(self, base, current, currency):
        return {
            "meta": {"currency": currency, "regularMarketPrice": current,
                     "regularMarketTime": int(self.now.timestamp())},
            "timestamp": [int(self.baseline.timestamp())],
            "indicators": {"quote": [{"close": [base]}]},
        }

    def test_applies_exchange_rate_and_overnight_quote_to_disclosed_weight(self):
        data = {"TSM": self.series(100, 101, "USD"), "CNY=X": self.series(7, 7.07, "CNY")}
        result = _estimate({"price": 2, "date": "2026-11-30"}, self.now,
                           lambda symbol, *_: data.get(symbol, {}),
                           lambda clock: ({"TSM": (105, clock(), "Alpaca 夜盘指示性报价")}, "overnight"))
        self.assertTrue(result["partial"])
        self.assertAlmostEqual(result["coverage"], 0.0977)
        self.assertAlmostEqual(result["price"], 2 * (1 + 0.0977 * (1.05 * 1.01 - 1)))
        self.assertEqual(result["contributions"][0]["source"], "Alpaca 夜盘指示性报价")
        self.assertEqual(result["overnightStatus"], "overnight")
        self.assertEqual(result["observedAt"], self.now.isoformat())
        self.assertIn("NVDA", result["missing"])

    def test_rejects_wrong_currency_and_missing_exact_baseline(self):
        data = self.series(100, 105, "USD")
        self.assertIsNone(market_values(data, "KRW", self.baseline.date(), self.now))
        self.assertIsNone(market_values(data, "USD", self.now.date(), self.now))

    def test_same_nav_day_rejects_incomplete_daily_bar_and_pre_anchor_overnight_quote(self):
        data = self.series(100, 105, "USD")
        closed = utc("2026-11-30T21:00:00")
        data["meta"]["currentTradingPeriod"] = {"regular": {
            "start": int(self.baseline.timestamp()), "end": int(closed.timestamp()),
        }}
        early = closed - timedelta(seconds=1)
        live = (103, early, "Alpaca BOATS")
        data["meta"]["regularMarketTime"] = int(early.timestamp())
        self.assertIsNone(market_values(data, "USD", closed.date(), early, live))
        self.assertIsNone(market_values(data, "USD", closed.date(), closed, live))
        data["meta"]["regularMarketTime"] = int(closed.timestamp())
        self.assertEqual(market_values(data, "USD", closed.date(), closed, live),
                         (1.05, closed, "雅虎行情"))

    def test_historical_ny_anchor_uses_regular_close_when_session_metadata_has_moved_on(self):
        data = self.series(100, 105, "USD")
        data["meta"].update(exchangeTimezoneName="America/New_York", instrumentType="EQUITY")
        closed = utc("2026-11-30T21:00:00")
        data["meta"]["regularMarketTime"] = int(closed.timestamp())
        self.assertEqual(market_values(data, "USD", closed.date(), self.now), (1.05, closed, "雅虎行情"))
        overnight = utc("2026-12-01T05:59:00")
        live = (104, overnight, "Alpaca 夜盘指示性报价")
        self.assertEqual(market_values(data, "USD", closed.date(), self.now, live),
                         (1.04, overnight, "Alpaca 夜盘指示性报价"))

    def test_unknown_session_keeps_same_day_anchor_out(self):
        data = self.series(100, 105, "USD")
        same_day = utc("2026-11-30T23:59:00")
        data["meta"]["regularMarketTime"] = int(same_day.timestamp())
        self.assertIsNone(market_values(data, "USD", same_day.date(), same_day))

    def test_capture_cutoff_accepts_quotes_returned_after_start_and_excludes_future_data(self):
        captured = self.now + timedelta(seconds=8)
        live_time = self.now + timedelta(seconds=3)
        future = captured + timedelta(seconds=1)
        data = {
            "TSM": self.series(100, 101, "USD"),
            "NVDA": self.series(100, 101, "USD"),
            "SNDK": self.series(100, 101, "USD"),
            "CNY=X": self.series(7, 7.07, "CNY"),
        }
        data["CNY=X"]["meta"]["regularMarketTime"] = int(live_time.timestamp())
        data["SNDK"]["meta"]["regularMarketTime"] = int(future.timestamp())
        def quote(stamp):
            return {"t": stamp.isoformat(), "bp": 104, "ap": 106}

        with patch.dict(os.environ, {"APCA_API_KEY_ID": "test-key", "APCA_API_SECRET_KEY": "test-secret"}):
            response = BytesIO(json.dumps({"quotes": {"TSM": quote(live_time), "NVDA": quote(future)}}).encode())
            with patch("portfolio_qdii.urlopen", return_value=response):
                result = _estimate({"price": 2, "date": "2026-11-30"}, self.now,
                                   lambda symbol, *_: data.get(symbol, {}), overnight_quotes,
                                   clock=lambda: captured)
        rows = {row["symbol"]: row for row in result["contributions"]}
        self.assertEqual(result["observedAt"], captured.isoformat())
        self.assertEqual(result["overnightStatus"], "boats")
        self.assertEqual(rows["TSM"]["source"], "Alpaca BOATS")
        self.assertEqual(rows["TSM"]["timestamp"], live_time.isoformat())
        self.assertEqual(rows["TSM"]["fxTimestamp"], live_time.isoformat())
        self.assertEqual(rows["NVDA"]["source"], "雅虎行情")
        self.assertNotIn("SNDK", rows)

    def test_futures_pnl_uses_notional_and_stays_out_of_asset_coverage(self):
        contract = "FNGZ26.NYB"
        data = {contract: self.series(100, 105, "USD"), "CNY=X": self.series(7, 7.07, "CNY")}
        result = _estimate({"price": 2, "date": "2026-11-30"}, self.now,
                           lambda symbol, *_: data.get(symbol, {}), lambda _now: ({}, "unconfigured"))
        self.assertEqual(result["coverage"], 0)
        self.assertEqual(result["contributions"][0]["kind"], "futures")
        self.assertAlmostEqual(result["contributions"][0]["contribution"], FUTURES[contract] * 0.05 * 1.01)
