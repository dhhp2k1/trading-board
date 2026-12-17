from datetime import datetime, timedelta, timezone
from concurrent.futures import Future
from io import BytesIO
import json
import os
from unittest import TestCase
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import portfolio_qdii as qdii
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

    def test_rfc3339_nanoseconds_keep_timezone_and_exclude_submicrosecond_future(self):
        response = self.batch({
            "TSM": {"t": "2026-12-01T02:00:59.123456789-05:00", "bp": 100, "ap": 102},
            "NVDA": {"t": "2026-12-01T07:00:59.987654321Z", "bp": 100, "ap": 102},
            "MU": {"t": "2026-12-01T07:01:00.000000001Z", "bp": 100, "ap": 102},
        })
        with patch("portfolio_qdii.urlopen", return_value=response):
            quotes, status = overnight_quotes(lambda: self.now)
        self.assertEqual(status, "boats")
        self.assertEqual(quotes["TSM"][1].isoformat(), "2026-12-01T02:00:59.123456-05:00")
        self.assertEqual(quotes["NVDA"][1].isoformat(), "2026-12-01T07:00:59.987654+00:00")
        self.assertNotIn("MU", quotes)

    def test_statuses_are_fixed_and_do_not_expose_provider_errors(self):
        with patch("portfolio_qdii.alpaca_credentials.read", return_value=None):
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

    def test_a_c_share_contribution_but_use_their_own_confirmed_nav_anchors(self):
        data = {"TSM": self.series(100, 101, "USD"), "CNY=X": self.series(7, 7.07, "CNY")}
        c_result = _estimate(
            {"price": 1.627, "date": "2026-11-30"}, self.now,
            lambda symbol, *_: data.get(symbol, {}),
            lambda _clock: ({}, "unconfigured"),
        )
        a_result = qdii._rebase(c_result, {"price": 1.656, "date": "2026-11-30"})
        self.assertAlmostEqual(a_result["price"] / 1.656, c_result["price"] / 1.627)
        self.assertNotEqual(a_result["price"], c_result["price"])
        self.assertEqual(a_result["baselinePrice"], 1.656)
        self.assertEqual(a_result["baselineDate"], "2026-11-30")
        self.assertEqual(a_result["contributions"], c_result["contributions"])

    def test_estimate_wrapper_accepts_a_c_and_rebases_the_shared_snapshot(self):
        base = {
            "partial": True, "coverage": .6928,
            "baselineDate": "2026-11-30", "baselinePrice": 1.627,
            "contributions": [{"contribution": .0075}], "price": 1.6392025,
        }

        class ImmediateExecutor:
            def submit(self, fn, *args, **kwargs):
                future = Future()
                future.set_result(fn(*args, **kwargs))
                return future

        c_confirmed = {"price": 1.627, "date": "2026-11-30"}
        a_confirmed = {"price": 1.656, "date": "2026-11-30"}
        with patch.object(qdii, "REFRESH", ImmediateExecutor()):
            with patch.object(qdii, "_estimate", return_value=base):
                with patch.object(qdii, "_pending", {}):
                    with patch.object(qdii, "_latest", {}):
                        c_result = qdii.estimate("018147", c_confirmed, self.now, chart=lambda *_: {})
                        a_result = qdii.estimate("539002", a_confirmed, self.now, chart=lambda *_: {})
        self.assertEqual(c_result["baselinePrice"], 1.627)
        self.assertEqual(a_result["baselinePrice"], 1.656)
        self.assertAlmostEqual(c_result["price"] / c_result["baselinePrice"],
                               a_result["price"] / a_result["baselinePrice"])
        self.assertIsNone(qdii.estimate("040046", a_confirmed, self.now, chart=lambda *_: {}))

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
        data[contract]["meta"]["symbol"] = contract
        result = _estimate({"price": 2, "date": "2026-11-30"}, self.now,
                           lambda symbol, *_: data.get(symbol, {}), lambda _now: ({}, "unconfigured"))
        self.assertEqual(result["coverage"], 0)
        self.assertEqual(result["contributions"][0]["kind"], "futures")
        self.assertAlmostEqual(result["contributions"][0]["contribution"], FUTURES["FNG"] * 0.05 * 1.01)

    def test_quarterly_cutoffs_use_new_york_clock(self):
        for cutoff, old, new in (("2026-12-18T14:30:00", "Z26", "H27"),
                                 ("2027-03-19T13:30:00", "H27", "M27"),
                                 ("2026-06-18T13:30:00", "M26", "U26"),
                                 ("2027-09-17T13:30:00", "U27", "Z27")):
            for delta, code in ((-1, old), (0, new), (1, new)):
                now = utc(cutoff) + timedelta(seconds=delta)
                self.assertEqual(qdii.front_contracts(now.astimezone(timezone(timedelta(hours=8)))),
                                 (f"FNG{code}.NYB", f"SOX{code}.CME"))

    def test_rollover_never_splices_quotes_or_reuses_expired_contract(self):
        self.now = utc("2026-12-18T14:30:00")
        self.baseline = utc("2026-12-17T14:30:00")
        nav = {"date": "2026-12-17", "price": 2}
        contracts = qdii.front_contracts(self.now)
        for problem in ("ok", "wrong", "missing", "offline", "baseline", "fx", "holiday", "expired", "interval"):
            with self.subTest(problem=problem):
                def chart(symbol, *args):
                    if symbol == "CNY=X":
                        return {} if problem == "fx" else self.series(7, 7, "CNY")
                    if symbol[:3] not in FUTURES or problem == "offline":
                        return {}
                    data = self.series(110 if symbol in contracts else 100, 111.1, "USD")
                    if problem != "missing":
                        data["meta"]["symbol"] = symbol if problem != "wrong" else symbol.replace("H27", "Z26")
                    if problem == "baseline":
                        data["timestamp"] = []
                    if problem == "interval":
                        data["meta"]["dataGranularity"] = "1h"
                    if problem == "holiday":
                        data["meta"]["regularMarketTime"] = int(observed.timestamp())
                    return data

                start = self.now - timedelta(seconds=int(problem == "expired"))
                observed = utc("2026-12-25T15:00:00") if problem == "holiday" else self.now
                result = _estimate(nav, start, chart, lambda _: ({}, "none"), clock=lambda: observed)
                self.assertEqual(result["baselineDate"], nav["date"])
                if problem == "ok":
                    self.assertEqual([r["symbol"] for r in result["contributions"]], list(contracts))
                    for row in result["contributions"]:
                        self.assertAlmostEqual(row["changePct"], 1)
                        self.assertAlmostEqual(row["contribution"], row["weight"] * .01)
                else:
                    self.assertFalse(result["contributions"])
                    for symbol in qdii.front_contracts(start):
                        self.assertTrue(any(item.startswith(symbol) for item in result["missing"]))

    def sox_hourly(self, day):
        def stamp(at):
            return int(utc(f"{day}T{at}").timestamp())
        return {
            "meta": {
                "symbol": "SOXZ26.CME", "currency": "USD", "dataGranularity": "1h",
                "regularMarketPrice": 9200, "regularMarketTime": int(self.now.timestamp()),
                "tradingPeriods": [[{"start": stamp("14:30:00"), "end": stamp("18:00:00"), "gmtoffset": -18000}]],
            },
            "timestamp": [stamp(at) for at in ("13:30:00", "14:30:00", "15:30:00", "16:30:00", "16:45:00",
                                                "17:00:00", "17:30:00", "17:45:00", "18:00:00")],
            "indicators": {"quote": [{
                "close": [1, 8918, 9040, 9082.5, 9999, None, 9210, 9999, None],
                "volume": [50, 19, 70, 37, 0, 50, 0, 50, None],
            }]},
        }

    def estimate_sox(self, day, hourly, *, daily_day="2026-11-30"):
        contract = "SOXZ26.CME"
        daily = self.series(9150, 9200, "USD")
        daily["meta"]["symbol"] = contract
        daily["timestamp"] = [int(utc(daily_day + "T14:30:00").timestamp())]
        asset = self.series(100, 103, "USD")
        fx = self.series(7, 7.07, "CNY")
        for series in (asset, fx):
            series["timestamp"] = [int(utc(day + "T14:30:00").timestamp())]
        data = {contract: daily, "TSM": asset, "CNY=X": fx}
        requests = []

        def chart(symbol, interval_range, interval):
            self.assertEqual(interval_range, "1mo")
            if interval == "1h":
                requests.append(symbol)
                return hourly
            return data.get(symbol, {})

        result = _estimate({"price": 2, "date": day}, self.now, chart, lambda _: ({}, "unconfigured"))
        return result, requests

    def test_sox_falls_back_to_completed_positive_volume_hour_without_changing_asset_coverage(self):
        for day in ("2026-11-25", "2026-11-27"):
            with self.subTest(day=day):
                result, requests = self.estimate_sox(day, self.sox_hourly(day))
                self.assertEqual(requests, ["SOXZ26.CME"])
                self.assertAlmostEqual(result["coverage"], ASSETS["TSM"][0])
                row = next(row for row in result["contributions"] if row["kind"] == "futures")
                self.assertEqual(row["symbol"], "SOXZ26.CME")
                self.assertEqual(row["baselineTimestamp"], day + "T17:30:00+00:00")
                self.assertEqual(row["baselineSource"], "Yahoo 小时收盘价替代基准")
                self.assertEqual(row["timestamp"], self.now.isoformat())
                self.assertAlmostEqual(row["contribution"], FUTURES["SOX"] * (9200 / 9082.5 - 1) * 1.01)

    def test_sox_hourly_rejects_baseline_when_late_session_bars_are_missing(self):
        day = "2026-11-27"
        hourly = self.sox_hourly(day)
        hourly["indicators"]["quote"][0]["volume"][3] = 0
        result, requests = self.estimate_sox(day, hourly)
        self.assertEqual(requests, ["SOXZ26.CME"])
        self.assertIn("SOXZ26.CME（期货合约或基准不可用）", result["missing"])

    def test_sox_prefers_exact_day_daily_and_skips_nonsettlement_dates(self):
        day = "2026-11-27"
        result, requests = self.estimate_sox(day, self.sox_hourly(day), daily_day=day)
        self.assertEqual(requests, [])
        row = next(row for row in result["contributions"] if row["kind"] == "futures")
        self.assertNotIn("baselineSource", row)
        for day in ("2026-11-26", "2026-11-28"):
            with self.subTest(day=day):
                result, requests = self.estimate_sox(day, self.sox_hourly(day), daily_day=day)
                self.assertEqual(requests, [])
                self.assertIn("SOXZ26.CME（期货合约或基准不可用）", result["missing"])

    def test_sox_hourly_rejects_unverified_session_wrong_contract_and_bad_quote(self):
        day = "2026-11-27"
        for override in (
            {"tradingPeriods": []},
            {"tradingPeriods": self.sox_hourly("2026-11-30")["meta"]["tradingPeriods"]},
            {"symbol": "^SOX"}, {"symbol": "SOX=F"}, {"currency": "CNY"}, {"dataGranularity": "1d"},
            {"regularMarketTime": int(utc(day + "T18:00:00").timestamp())},
            {"regularMarketTime": int(self.now.timestamp()) + 1},
        ):
            with self.subTest(override=override):
                hourly = self.sox_hourly(day)
                hourly["meta"].update(override)
                result, requests = self.estimate_sox(day, hourly)
                self.assertEqual(requests, ["SOXZ26.CME"])
                self.assertIn("SOXZ26.CME（期货合约或基准不可用）", result["missing"])
