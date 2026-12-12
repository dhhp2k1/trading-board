import io
import json
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from portfolio_ledger import Ledger
from portfolio_market import BJ
from server import Handler, PORT


class Request:
    def __init__(self, text):
        self.input = io.BytesIO(text)
        self.output = io.BytesIO()

    def makefile(self, mode, *_):
        return self.input if mode == "rb" else self.output

    def sendall(self, data):
        self.output.write(data)


class PortfolioApiTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.ledger = Ledger(Path(directory.name) / "portfolio.sqlite3")

    def call(self, method, path, payload=None, origin=None):
        body = json.dumps(payload).encode() if payload is not None else b""
        headers = [f"{method} {path} HTTP/1.0", f"Host: 127.0.0.1:{PORT}"]
        if origin:
            headers.append(f"Origin: {origin}")
        if payload is not None:
            headers.extend(("Content-Type: application/json", f"Content-Length: {len(body)}"))
        request = Request(("\r\n".join(headers) + "\r\n\r\n").encode() + body)
        with patch("portfolio_api.Ledger", return_value=self.ledger):
            Handler(request, ("127.0.0.1", 10001), None)
        head, content = request.output.getvalue().split(b"\r\n\r\n", 1)
        return int(head.split(b" ")[1]), json.loads(content)

    def test_fund_nav_route_preserves_leading_zeros_and_caches_results(self):
        result = {"points": [["2026-12-01", 1.2]], "source": "东方财富"}
        with patch("server._cache", {}), patch("portfolio_market.fund_nav_history", return_value=result) as load:
            self.assertEqual(self.call("GET", "/api/fund-nav?code=000051"), (200, result))
            self.assertEqual(self.call("GET", "/api/fund-nav?code=000051"), (200, result))
            self.assertEqual(load.call_count, 1)
            self.assertEqual(load.call_args.args, ("000051",))

    def test_fund_nav_route_rejects_missing_unicode_and_duplicate_codes(self):
        for query in ("", "?code=00051", "?code=%EF%BC%9000051", "?code=&code=000051"):
            with self.subTest(query=query), patch("portfolio_market.fund_nav_history") as load:
                status, _ = self.call("GET", "/api/fund-nav" + query)
                self.assertEqual(status, 400)
                load.assert_not_called()

    def test_round_trip_and_empty_market_snapshot(self):
        status, result = self.call("GET", "/api/portfolio")
        self.assertEqual(status, 200)
        self.assertEqual(result["holdings"], [])
        status, result = self.call("POST", "/api/portfolio/preferences", {"theme": "dark"})
        self.assertEqual(status, 200)
        self.assertEqual(result["preferences"]["theme"], "dark")
        status, result = self.call("GET", "/api/portfolio/export")
        self.assertEqual(status, 200)
        self.assertEqual(result["schemaVersion"], 1)
        self.assertEqual(result["preferences"]["theme"], "dark")
        self.assertEqual(self.call("GET", "/api/portfolio/valuations"), (200, {"valuations": {}}))

    def test_confirmed_valuation_returns_nav_history_over_http(self):
        self.ledger.mutate("transactions", {
            "asset": {"id": "fund", "code": "000001", "symbol": "000001",
                      "name": "基金", "channel": "场外"},
            "date": "2026-11-01", "side": "buy", "shares": 10, "price": 1,
        })

        def http(url, **kwargs):
            if "lsjz" in url:
                return json.dumps({"Data": {"LSJZList": [
                    {"FSRQ": "2026-11-27", "DWJZ": "1.25"},
                    {"FSRQ": "2026-11-26", "DWJZ": "1.20"},
                    {"FSRQ": "2026-11-28", "DWJZ": "-"},
                    {"FSRQ": "invalid", "DWJZ": "2"},
                    {"FSRQ": "2099-01-01", "DWJZ": "2"},
                ]}})
            self.assertIn("fundgz", url)
            return "jsonpgz();"

        with patch("server.http_get", side_effect=http) as fetch:
            for _ in range(2):
                status, result = self.call("GET", "/api/portfolio/valuations")
                self.assertEqual(status, 200)
                confirmed = result["valuations"]["fund"]["confirmed"]
                self.assertEqual(confirmed["navHistory"], [["2026-11-26", 1.2], ["2026-11-27", 1.25]])

            status, result = self.call("GET", "/api/portfolio/snapshot")
            self.assertEqual(status, 200)
            fund = result["valuations"]["fund"]
            self.assertEqual(fund["confirmed_nav_date"], "2026-11-27")
            self.assertEqual(fund["confirmed"]["periodStartDate"], "2026-11-26")
            self.assertEqual(fund["confirmed"]["periodPnl"], .5)
            self.assertAlmostEqual(fund["confirmed"]["changePct"], (1.25 / 1.2 - 1) * 100)
            self.assertTrue(fund["intraday"]["fallback"])
            self.assertIsNone(fund["intraday"]["changePct"])
            self.assertEqual(fetch.call_count, 2)

    def test_foreign_origins_cannot_read_or_write(self):
        for method, resource, payload in (
            ("GET", "/api/portfolio", None),
            ("GET", "/api/portfolio/snapshot", None),
            ("POST", "/api/portfolio/preferences", {"theme": "dark"}),
        ):
            status, _ = self.call(method, resource, payload, origin="https://example.com")
            self.assertEqual(status, 403)
        self.assertFalse(self.ledger.path.exists())

    def buy(self, identifier, date, shares, price=1):
        return self.ledger.mutate("transactions", {
            "asset": {"id": identifier, "code": identifier, "channel": "场外"},
            "date": date, "side": "buy", "shares": shares, "price": price,
        })

    def test_market_change_survives_missing_dated_close_history(self):
        self.ledger.mutate("transactions", {
            "asset": {"id": "stock", "symbol": "sh600000", "channel": "场内"},
            "date": "2026-11-30", "side": "buy", "shares": 100, "price": 10,
        })
        quote = {"price": 10.25, "prevClose": 10, "open": 10,
                 "time": "2026-12-01 09:59:00", "source": "腾讯"}
        with (
            patch("portfolio_api.datetime") as clock,
            patch("server.get_quotes", return_value={"sh600000": quote}),
            patch("server.http_get", return_value="{}"),
        ):
            clock.now.return_value = datetime(2026, 12, 1, 10, tzinfo=BJ)
            status, result = self.call("GET", "/api/portfolio/snapshot")
        self.assertEqual(status, 200)
        market = result["valuations"]["stock"]["intraday"]
        self.assertEqual(market["method"], "market")
        self.assertEqual(market["changePct"], 2.5)
        self.assertIsNone(market["periodStartDate"])
        self.assertFalse(market["periodComparable"])
        self.assertIsNone(market["periodPnl"])
        self.assertEqual(result["summary"]["intraday"]["periodComparable"], 0)

    def test_intraday_coverage_weights_cost_and_excludes_unreliable_pnl(self):
        now = datetime(2026, 12, 1, 10, tzinfo=BJ)
        for i in range(1, 6):
            self.ledger.mutate("transactions", {
                "asset": {"id": str(i), "symbol": f"sh60000{i}", "channel": "场内"},
                "date": "2026-11-27", "side": "buy", "shares": i, "price": 10,
            })
        quotes = {f"sh60000{i}": {
            "asOf": int(now.timestamp() * 1000), "session": "open", "source": "行情",
            "price": 12, "prevClose": 10, "delayed": i == 2, "stale": i == 3,
        } for i in range(1, 4)}
        bars = {f"sh60000{i}": {"day": [["2026-11-30", 10, 10]]} for i in range(1, 5)}
        with (
            patch("portfolio_api.datetime") as clock,
            patch("server.get_quotes", return_value=quotes),
            patch("server.http_get", return_value=json.dumps({"data": bars})),
        ):
            clock.now.return_value = now
            status, snapshot = self.call("GET", "/api/portfolio/snapshot")
        self.assertEqual(status, 200)
        basis = snapshot["summary"]["intraday"]
        self.assertEqual(basis["periodComparable"], 1)
        self.assertEqual(basis["periodPnl"], 2)
        self.assertEqual(basis["marketValue"], 12 * 6 + 10 * 4)
        coverage = basis["coverage"]
        costs = {"live": 10, "delayed": 20, "stale": 30, "fallback": 40, "missing": 50}
        self.assertEqual(coverage["statusCosts"], costs)
        self.assertEqual(coverage["statusCounts"], dict.fromkeys(costs, 1))
        self.assertEqual(coverage["totalCost"], 150)
        self.assertEqual(coverage["coveredCost"], 100)
        self.assertEqual(coverage["comparableCost"], 10)
        self.assertAlmostEqual(coverage["comparableRatio"], 1 / 15)
        for key, reason in (("2", "delayed"), ("3", "stale"), ("4", "fallback")):
            point = snapshot["valuations"][key]["intraday"]
            self.assertEqual(point["periodReason"], reason)
            self.assertFalse(point["periodComparable"])
            self.assertIsNone(point["periodPnl"])
            self.assertIsNone(point["changePct"])

    def test_coverage_with_zero_cost_never_claims_a_percentage(self):
        self.ledger.mutate("calibrations", {
            "asset": {"id": "free", "code": "000001", "channel": "场外"},
            "date": "2026-11-26", "shares": 1, "avgCost": 0,
        })
        with patch("portfolio_market.valuations", return_value={"valuations": {}}):
            status, snapshot = self.call("GET", "/api/portfolio/snapshot")
        self.assertEqual(status, 200)
        coverage = snapshot["summary"]["intraday"]["coverage"]
        self.assertIsNone(coverage["comparableRatio"])
        self.assertEqual(coverage["statusCounts"], {"missing": 1})

    def test_snapshot_keeps_captured_revision_during_market_fetch(self):
        self.buy("000001", "2026-11-25", 10)
        self.buy("000001", "2026-11-27", 5, 1.1)
        self.ledger.mutate("transactions", {
            "holdingId": "000001", "date": "2026-11-27", "side": "sell",
            "shares": 2, "price": 1.15, "fee": .1,
        })

        def fetch(holdings, **kwargs):
            self.assertEqual(holdings[0]["shares"], 13)
            self.buy("000001", "2026-11-27", 5)
            return {"valuations": {"000001": {"confirmed": {
                "method": "nav", "date": "2026-11-27", "price": 1.2,
                "previousDate": "2026-11-26", "previous": 1,
            }}}}

        with patch("portfolio_market.valuations", side_effect=fetch):
            status, result = self.call("GET", "/api/portfolio/snapshot")
        self.assertEqual(status, 200)
        self.assertEqual(result["revision"], 3)
        self.assertEqual(self.ledger.snapshot()["revision"], 4)
        self.assertEqual(result["holdings"][0]["shares"], 13)
        self.assertEqual(datetime.fromisoformat(result["valuedAt"]).tzinfo, BJ)
        point = result["valuations"]["000001"]["confirmed"]
        self.assertEqual(point["marketValue"], 15.6)
        self.assertEqual(point["changePct"], 20)
        self.assertEqual(point["periodPnl"], 2.3)
        self.assertTrue(point["periodComparable"])

    def test_snapshot_reports_separate_periods_and_fallback_coverage(self):
        for code in ("000001", "000002", "000003"):
            self.buy(code, "2026-11-24", 10)

        def confirmed(start, end):
            return {"method": "nav", "date": end, "price": 1.1,
                    "previousDate": start, "previous": 1}

        first = confirmed("2026-11-26", "2026-11-27")
        second = confirmed("2026-11-25", "2026-11-26")
        valuations = {
            "000001": {"confirmed": first, "intraday": {**first, "fallback": True}},
            "000002": {"confirmed": second, "intraday": None},
            "000003": {"confirmed": None, "intraday": None},
        }
        with patch("portfolio_market.valuations", return_value={"valuations": valuations}):
            status, result = self.call("GET", "/api/portfolio/snapshot")
        self.assertEqual(status, 200)
        summary = result["summary"]
        self.assertEqual(summary["confirmed"]["marketValue"], 22)
        self.assertIsNone(summary["confirmed"]["periodPnl"])
        self.assertEqual([period["pnl"] for period in summary["confirmed"]["periods"]], [1, 1])
        self.assertEqual(summary["confirmed"]["coverage"]["missingIds"], ["000003"])
        self.assertEqual(summary["intraday"]["coverage"]["fallbackIds"], ["000001"])
        self.assertEqual(summary["intraday"]["periodComparable"], 0)
        self.assertIsNone(result["valuations"]["000001"]["intraday"]["changePct"])

    def test_unexpected_import_error_is_returned_instead_of_masked(self):
        with patch("portfolio_api.write", side_effect=RuntimeError("specific import failure")):
            status, result = self.call(
                "POST", "/api/portfolio/import", {"data": {}, "confirm": False}
            )
        self.assertEqual(status, 503)
        self.assertIn("RuntimeError", result["error"])
        self.assertIn("specific import failure", result["error"])

    def test_import_validation_error_keeps_real_message(self):
        status, result = self.call(
            "POST", "/api/portfolio/import", {"data": {}, "confirm": "yes"}
        )
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "导入确认必须为布尔值")
