"""Verify HTTP/1.1 static cache/gzip/ETag, Keep-Alive pool, circuit breaker, kline fallback, and desktop fast port check."""

import gzip
import http.client
import io
import json
import socket
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import Future
from datetime import datetime
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import desktop  # noqa: E402
import http_pool  # noqa: E402
import portfolio_market  # noqa: E402
import portfolio_qdii  # noqa: E402
import server  # noqa: E402


class ChartPeriods(unittest.TestCase):
    def test_month_is_calendar_not_minutes(self):
        payload = {"timestamp": [1704067200], "meta": {"gmtoffset": 28800},
                   "indicators": {"quote": [{"close": [10]}]}}
        with mock.patch.object(server, "yahoo_chart", return_value=payload):
            for period in ("month", "day", "week"):
                self.assertEqual(server.yahoo_kline("TEST", period)["bars"][0]["time"], "2024-01-01")
            self.assertIsInstance(server.yahoo_kline("TEST", "m1")["bars"][0]["time"], int)
        with mock.patch.object(server, "tencent_kline", return_value={"source": "腾讯"}):
            self.assertEqual(server.fallback_kline("sh600519", "month")["source"], "腾讯")


class _RawRequest:
    def __init__(self, text):
        self.input = io.BytesIO(text)
        self.output = io.BytesIO()

    def makefile(self, mode, *_):
        return self.input if mode == "rb" else self.output

    def sendall(self, data):
        self.output.write(data)


class PerformanceOptimizationTests(unittest.TestCase):
    def _http_call(self, raw_request):
        req = _RawRequest(raw_request)
        server.Handler(req, ("127.0.0.1", 10001), None)
        head, body = req.output.getvalue().split(b"\r\n\r\n", 1)
        lines = head.decode("latin1").split("\r\n")
        status = int(lines[0].split(" ")[1])
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        return status, headers, body

    def test_circuit_breaker_lifecycle(self):
        cb = http_pool.CircuitBreaker()
        self.assertFalse(cb.is_open("eastmoney"))
        with mock.patch.object(http_pool.time, "monotonic", return_value=100.0) as clock:
            cb.record_failure("eastmoney", cooldown=0.05)
            clock.return_value = 100.049
            self.assertTrue(cb.is_open("eastmoney"))
            clock.return_value = 100.05
            self.assertFalse(cb.is_open("eastmoney"))
        cb.record_failure("eastmoney", cooldown=10.0)
        cb.record_success("eastmoney")
        self.assertFalse(cb.is_open("eastmoney"))

    def test_http_pool_gzip_and_stale_keepalive_retry(self):
        calls = []

        class _FakeResp:
            def __init__(self, payload):
                self.status = 200
                self.reason = "OK"
                self.will_close = False
                self._payload = payload
                self.headers = {"Content-Encoding": "gzip"}

            def read(self):
                return gzip.compress(self._payload)

        class _FakeConn:
            def __init__(self, fail_first):
                self.sock = object()
                self.timeout = 5
                self._fail = fail_first

            def request(self, method, path, headers=None):
                calls.append((method, path, headers.get("Accept-Encoding"), self._fail))
                if self._fail:
                    raise http.client.RemoteDisconnected("stale")

            def getresponse(self):
                return _FakeResp(b'{"ok":true}')

            def close(self):
                self.sock = None

        stale_conn = _FakeConn(True)
        fresh_conn = _FakeConn(False)
        with mock.patch("http_pool.urllib.request.getproxies", return_value={}), \
             mock.patch("http_pool._checkout", side_effect=[(stale_conn, True), (fresh_conn, False)]), \
             mock.patch("http_pool._checkin") as checkin:
            body = http_pool.get_bytes("https://example.com/api/test?a=1")
        self.assertEqual(body, b'{"ok":true}')
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][2], "gzip")
        checkin.assert_called_once()

    def test_handler_static_gzip_etag_304_and_immutable_klinecharts(self):
        raw = b"GET /app.js HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nAccept-Encoding: gzip\r\nConnection: close\r\n\r\n"
        status, headers, body = self._http_call(raw)
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("content-encoding"), "gzip")
        self.assertEqual(headers.get("cache-control"), "no-cache")
        self.assertIn("etag", headers)
        self.assertTrue(gzip.decompress(body).startswith(b"/*"))

        etag = headers["etag"]
        cond = (
            f"GET /app.js HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nIf-None-Match: {etag}\r\nConnection: close\r\n\r\n"
        ).encode()
        status304, headers304, body304 = self._http_call(cond)
        self.assertEqual(status304, 304)
        self.assertEqual(body304, b"")
        self.assertEqual(headers304.get("etag"), etag)

        kc_raw = b"GET /klinecharts-9.8.12.js HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nConnection: close\r\n\r\n"
        kc_status, kc_headers, kc_body = self._http_call(kc_raw)
        self.assertEqual(kc_status, 200)
        self.assertIn("immutable", kc_headers.get("cache-control", ""))
        self.assertNotIn("content-encoding", kc_headers)
        self.assertGreater(len(kc_body), 100000)

    def test_fallback_kline_routes_min_to_tencent_and_eastmoney_breaker_short_circuits(self):
        with mock.patch.object(server, "tencent_kline", return_value={"type": "line", "bars": [1], "source": "腾讯"}) as tk:
            res = server.fallback_kline("sh600519", "min")
        self.assertEqual(res["source"], "腾讯")
        tk.assert_called_once_with("sh600519", "min")

        server._em_breaker.record_failure("eastmoney", cooldown=30.0)
        try:
            with mock.patch.object(server, "em_kline", side_effect=AssertionError("should not call em_kline")), \
                 mock.patch.object(server, "fallback_kline", return_value={"type": "candle", "bars": [1], "source": "腾讯"}) as fb:
                res = server.kline("sh600519", "day")
            self.assertEqual(res["source"], "腾讯")
            fb.assert_called_once_with("sh600519", "day")
        finally:
            server._em_breaker.reset()

    def test_yahoo_spark_reuses_yq_chart_cache(self):
        payload = {
            "meta": {
                "previousClose": 100.0,
                "gmtoffset": -18000,
                "currentTradingPeriod": {"regular": {"start": 1000, "end": 2000}},
            },
            "timestamp": [900, 1000, 1500, 2100],
            "indicators": {"quote": [{"close": [99.0, 101.0, 102.0, 103.0]}]},
        }
        with mock.patch("server._cache", {}), \
             mock.patch.object(server, "yahoo_chart", return_value=payload) as yc:
            server.yahoo_quote("AAPL")
            sp = server.yahoo_spark("yf:AAPL")
        yc.assert_called_once()
        self.assertEqual(sp["pts"], [101.0, 102.0])
        self.assertEqual(sp["prev"], 100.0)

    def test_portfolio_market_batches_sqlite_writes_and_qdii_avoids_double_wait(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "portfolio.db"
            now = datetime(2026, 12, 1, 10, tzinfo=portfolio_market.BJ)
            holdings = [
                {"id": "h1", "symbol": "sh510330", "channel": "场内"},
                {"id": "h2", "symbol": "sz159941", "channel": "场内"},
            ]
            with mock.patch.object(portfolio_market, "_flush_cache", wraps=portfolio_market._flush_cache) as flush:
                res = portfolio_market.valuations(
                    holdings,
                    get_quotes=lambda syms: {s: {"price": 2.0, "prevClose": 1.9, "open": 1.95,
                                                 "time": "2026-12-01 09:59:00", "source": "腾讯"} for s in syms},
                    http_get=lambda url, **kw: "{}",
                    db_path=db,
                    now=now,
                )
            self.assertEqual(flush.call_count, 1)
            self.assertEqual(len(res["valuations"]), 2)

        # QDII: second holding sharing the same confirmed date must not block another 0.5s
        gate = threading.Event()
        self.addCleanup(gate.set)

        class _SlowExecutor:
            def submit(self, fn, *args, **kwargs):
                f = Future()
                def worker():
                    gate.wait(2.0)
                    f.set_result({"partial": True, "coverage": 0.5, "baselineDate": "2026-11-30",
                                  "baselinePrice": 1.0, "contributions": [{"contribution": 0.01}], "price": 1.01})
                threading.Thread(target=worker, daemon=True).start()
                return f

        with mock.patch.object(portfolio_qdii, "REFRESH", _SlowExecutor()), \
             mock.patch.object(portfolio_qdii, "_pending", {}), \
             mock.patch.object(portfolio_qdii, "_latest", {}):
            t0 = time.monotonic()
            r1 = portfolio_qdii.estimate("018147", {"price": 1.6, "date": "2026-11-30"},
                                         datetime(2026, 12, 1, 10, tzinfo=portfolio_market.BJ),
                                         chart=lambda *_: {})
            t1 = time.monotonic()
            r2 = portfolio_qdii.estimate("539002", {"price": 1.65, "date": "2026-11-30"},
                                         datetime(2026, 12, 1, 10, tzinfo=portfolio_market.BJ),
                                         chart=lambda *_: {})
            t2 = time.monotonic()
        self.assertEqual(r1["overnightStatus"], "refreshing")
        self.assertEqual(r2["overnightStatus"], "refreshing")
        self.assertLess(t2 - t1, 0.25)
        self.assertGreaterEqual(t1 - t0, 0.4)

    def test_desktop_port_open_fast_on_free_port(self):
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        probe.bind(("127.0.0.1", 0))
        free_port = probe.getsockname()[1]
        probe.close()
        with mock.patch.object(desktop, "PORT", free_port):
            t0 = time.monotonic()
            opened = desktop.port_open()
            elapsed = time.monotonic() - t0
        self.assertFalse(opened)
        self.assertLess(elapsed, 0.2)


if __name__ == "__main__":
    unittest.main()
