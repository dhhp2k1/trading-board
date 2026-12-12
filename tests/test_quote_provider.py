"""Offline regression tests for quote source selection, session age, ordering and sharing."""

import json
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import quote_provider as provider  # noqa: E402
import server  # noqa: E402


def bj(stamp):
    return int(datetime.fromisoformat(stamp).replace(tzinfo=provider.BJ).timestamp())


NOW = bj("2026-12-11 10:00:00")
SH, SZ, HK = "sh600519", "sz000001", "hk00700"


def quote(symbol=SH, at=NOW, value=100, source="腾讯"):
    return {"symbol": symbol, "timestamp": at, "price": value, "source": source}


class QuoteProviderTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(server, "QUOTE_BOOK", provider.QuoteBook()))
        self.enterContext(patch.object(server, "_cache", {}))
        self.enterContext(patch.object(server, "_em_breaker", server.http_pool.CircuitBreaker()))
        self.enterContext(patch("time.time", return_value=NOW))
        self.http = self.enterContext(patch.object(server, "http_get", side_effect=AssertionError("unexpected HTTP")))

    def test_backup_only_for_invalid_symbols_and_recheck_at_read(self):
        current = {SH: quote(), SZ: quote(SZ, value=0)}
        with patch.object(server, "tencent_quotes", return_value=current) as primary, \
             patch.object(server, "em_quotes", return_value={SZ: quote(SZ, source="东方财富")}) as backup:
            data = server.get_quotes([SH, SZ, SH])
            self.assertEqual(data[SH]["asOf"], NOW * 1000)
            self.assertEqual(data[SH]["session"], "open")
            self.assertFalse(data[SH]["delayed"])
            self.assertEqual(data[SZ]["source"], "东方财富")
            self.assertFalse(data[SZ]["stale"])
            backup.assert_called_once_with([SZ])
            data[SH]["price"] = 1
            with patch("time.time", return_value=NOW + 61):
                repeated = server.get_quotes([SH])[SH]
            self.assertTrue(repeated["stale"])
            self.assertEqual(repeated["price"], 100)
            primary.assert_called_once_with([SH, SZ])
            self.assertNotIn("asOf", current[SH])

    def test_mainland_outage_with_successful_eastmoney(self):
        self.http.side_effect = None
        self.http.return_value = json.dumps({"rc": 0, "data": {
            "f57": "600519", "f43": 95.2, "f60": 95, "f46": 94, "f86": NOW,
        }})
        with patch.object(server, "tencent_quotes", side_effect=TimeoutError):
            item = server.get_quotes([SH])[SH]
        self.assertIn("https://push2.eastmoney.com/api/qt/stock/get?secid=1.600519", self.http.call_args.args[0])
        self.assertEqual(item["price"], 95.2)
        self.assertEqual(item["source"], "东方财富")
        self.assertEqual(item["time"], "2026-12-11 10:00:00")
        self.assertFalse(item["stale"])

    def test_eastmoney_errors_are_isolated_and_mismatched_symbols_rejected(self):
        def fixture(url, **kwargs):
            if "116.00700" in url:
                raise TimeoutError()
            return json.dumps({"rc": 0, "data": {"f57": "HSI", "f43": 22000, "f86": NOW}})

        self.http.side_effect = fixture
        server._em_breaker.record_failure("eastmoney")  # Historical bars have their own circuit.
        items = server.em_quotes(["hkHSTECH", "hkHSI", HK])
        self.assertEqual(list(items), ["hkHSI"])
        self.assertEqual(items["hkHSI"]["price"], 22000)
        self.assertFalse(server._em_breaker.is_open("quote"))

    def test_hong_kong_fresh_primary_does_not_hit_delayed_feed(self):
        self.http.side_effect = None
        self.http.return_value = json.dumps({"rc": 0, "data": {
            "f57": "00700", "f43": 320, "f60": 310, "f46": 315, "f86": NOW,
        }})
        with patch.object(server, "tencent_quotes") as fallback:
            item = server.get_quotes([HK])[HK]
        fallback.assert_not_called()
        self.assertEqual(item["source"], "东方财富")
        self.assertEqual(item["asOf"], NOW * 1000)
        self.assertFalse(item["delayed"] or item["stale"])

    def test_hong_kong_failover_identifies_delayed_timestamp(self):
        fields = [""] * 36
        fields[1], fields[3], fields[4], fields[5], fields[30] = "腾讯控股", "320", "310", "315", "2026/12/11 09:45:00"
        self.http.side_effect = None
        self.http.return_value = 'v_hk00700="' + "~".join(fields) + '";'
        with patch.object(server, "em_quotes", side_effect=TimeoutError):
            item = server.get_quotes([HK])[HK]
        self.assertEqual(item["asOf"], (NOW - 900) * 1000)
        self.assertEqual(item["source"], "腾讯")
        self.assertTrue(item["delayed"])
        self.assertFalse(item["stale"])
        self.assertNotIn("_delay", item)

    def test_missing_error_regression_and_recovery(self):
        server.QUOTE_BOOK = provider.QuoteBook(ttl=0)
        sequence = [{SH: quote()}, {}, TimeoutError(), {SH: quote(at=NOW - 3, value=98)},
                    {SH: quote(at=NOW + 86400, value=103)}, {SH: quote(at=NOW, value=101)}]
        with patch.object(server, "tencent_quotes", side_effect=sequence), \
             patch.object(server, "em_quotes", return_value={}):
            initial = server.get_quotes([SH, SZ])
            self.assertIn("error", initial[SZ])
            self.assertIsNone(initial[SZ]["asOf"])
            for _ in range(4):
                stale = server.get_quotes([SH])[SH]
                self.assertEqual(stale["price"], 100)
                self.assertTrue(stale["stale"])
                self.assertEqual(stale["asOf"], NOW * 1000)
                self.assertIn("保留", stale["reason"])
            fresh = server.get_quotes([SH])[SH]
            self.assertFalse(fresh["stale"])
            self.assertEqual(fresh["price"], 101)

    def test_source_without_timestamp_never_uses_receive_time(self):
        with patch.object(server, "yahoo_chart", return_value={"meta": {"regularMarketPrice": 123}}):
            item = server.get_quotes(["yf:AAPL"])["yf:AAPL"]
        self.assertEqual(item["session"], "unknown")
        self.assertIsNone(item["asOf"])
        self.assertTrue(item["stale"])
        self.assertEqual(item["source"], "雅虎")

    def test_session_aware_freshness(self):
        # Includes the configured Hong Kong Christmas closure, with a shortened prior trading day.
        for symbol, now, stamp, session, stale in [
            (SH, "2026-12-11 10:00", "2026-12-11 09:59", "open", False),
            (SH, "2026-12-11 10:00", "2026-12-11 09:58:59", "open", True),
            (SH, "2026-12-11 12:05", "2026-12-11 11:30", "break", False),
            (SH, "2026-12-11 12:05", "2026-12-11 10:12", "break", True),
            (SH, "2026-12-11 13:01", "2026-12-11 11:30", "open", True),
            (SH, "2026-12-13 10:00", "2026-12-11 15:00", "closed", False),
            (SH, "2026-12-14 09:25", "2026-12-10 15:00", "closed", True),
            (HK, "2026-12-11 11:45", "2026-12-11 11:45", "open", False),
            (HK, "2026-12-11 12:05", "2026-12-11 12:00", "break", False),
            (HK, "2026-12-25 11:00", "2026-12-24 12:00", "closed", False),
        ]:
            with self.subTest(symbol=symbol, now=now, stamp=stamp):
                check = provider.quality(symbol, quote(symbol, bj(stamp)), bj(now))
                self.assertEqual(check["session"], session)
                self.assertEqual(check["stale"], stale)

    def test_yahoo_uses_exchange_window_and_does_not_stamp_cache(self):
        with patch.object(server, "yahoo_chart", return_value={"meta": {
            "regularMarketPrice": 1, "regularMarketTime": NOW - 181,
            "currentTradingPeriod": {"regular": {"start": NOW - 300, "end": NOW + 3600}},
        }}):
            bad = server.get_quotes(["yf:ABC"])["yf:ABC"]
        self.assertEqual(bad["session"], "open")
        self.assertTrue(bad["stale"])
        self.assertEqual(bad["asOf"], (NOW - 181) * 1000)

    def test_slow_source_never_blocks_or_duplicates_other_market(self):
        gate = threading.Event()
        started = threading.Event()
        book = provider.QuoteBook()
        calls = []

        def slow(symbols):
            calls.append(symbols)
            started.set()
            gate.wait(4)
            return {HK: quote(HK)}

        with ThreadPoolExecutor(2) as pool:
            batch = [(pool, [HK], slow)]
            try:
                slow_item = book.read(batch, timeout=.05)[HK]
                self.assertTrue(started.wait(1))
                self.assertIn("超时", slow_item["error"])
                self.assertIn("error", book.read(batch, timeout=.01)[HK])
                fresh = book.read([(pool, [SH], lambda syms: {SH: quote()})], timeout=1)
                self.assertFalse(fresh[SH]["stale"])
            finally:
                gate.set()
            self.assertEqual(book.read(batch, timeout=1)[HK]["price"], 100)
            self.assertEqual(calls, [[HK]])

    def test_malformed_batch_does_not_pin_inflight_and_next_poll_recovers(self):
        book = provider.QuoteBook(ttl=0)
        with ThreadPoolExecutor(1) as pool:
            for malformed in (None, ["bad response"], {SH: []}, {SH: quote(value=float("nan"))}):
                bad = book.read([(pool, [SH], lambda _: malformed)], timeout=1)
                self.assertIn("error", bad[SH])
                self.assertFalse(book._inflight)
            fresh = book.read([(pool, [SH], lambda _: {SH: quote()})], timeout=1)
            self.assertFalse(fresh[SH]["stale"])


if __name__ == "__main__":
    unittest.main()
