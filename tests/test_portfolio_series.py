import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import portfolio_api
from portfolio_ledger import BEIJING, Ledger
from portfolio_series import history


class PortfolioSeriesTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.ledger = Ledger(Path(temporary.name) / "portfolio.sqlite3")
        self.now = datetime(2026, 12, 14, 10, tzinfo=BEIJING)
        for i in (1, 2):
            self.ledger.mutate("transactions", {
                "asset": {"id": str(i), "symbol": f"sh60000{i}", "channel": "场内", "account": "甲"},
                "date": "2026-11-27", "side": "buy", "shares": i, "price": 10,
            })

    def call(self, resource="series"):
        with patch("portfolio_api.Ledger", return_value=self.ledger), patch("portfolio_api.datetime") as clock:
            clock.now.return_value = self.now
            return portfolio_api.read("/api/portfolio/" + resource, get_quotes=None, http_get=None, yahoo_chart=None)

    def sample(self, *, side_effect=None, **changes):
        point = dict(method="market", status="live", price=11, date=self.now.date().isoformat(),
                     previous=10, previousDate="2026-12-11", asOf=int(self.now.timestamp() * 1000))
        quotes = {"1": {"intraday": point}, "2": {"intraday": {**point, **changes}}}
        with patch("portfolio_market.valuations", side_effect=side_effect, return_value={"valuations": quotes}):
            return self.call("snapshot")

    def test_snapshot_to_tail_persistence_and_no_synthetic_ticks(self):
        self.assertEqual(self.call()["points"], [])
        first = self.sample()
        self.now += timedelta(seconds=20)
        changed = self.sample(price=12)
        self.assertEqual(first["series"]["fingerprint"], changed["series"]["fingerprint"])
        point, = self.call()["points"]
        self.assertTrue(point["complete"])
        self.assertEqual(point["fingerprint"], changed["series"]["fingerprint"])
        self.assertEqual(point["marketValue"], 35)
        self.assertEqual(point["periodStartValue"], 30)
        self.assertEqual(point["periodPnl"], 5)
        self.assertEqual(point["coverageRatio"], 1)
        self.assertEqual(point["at"], changed["series"]["at"])
        self.now += timedelta(minutes=3)
        self.sample()
        self.now += timedelta(minutes=1)
        self.sample()
        series = history(Ledger(self.ledger.path), self.now.astimezone(timezone.utc))
        self.assertEqual(len(series["points"]), 3)
        tail = self.call("series/tail")
        self.assertEqual(tail["count"], 3)
        self.assertEqual(tail["points"], series["points"][-2:])
        self.assertNotIn("series", self.ledger.export())

    def test_partial_cost_coverage_and_invalid_prices(self):
        self.sample()
        original = self.call()["points"][0]
        for options in ({"stale": True}, {"delayed": True}, {"partial": True}, {"incomplete": True},
                        {"fallback": True}, {"price": 0}, {"price": -1}, {"asOf": None},
                        {"asOf": int(self.now.timestamp() * 1000) + 5000000}, {"date": "2026-12-11"}):
            with self.subTest(options=options):
                self.now += timedelta(minutes=1)
                self.sample(**options)
                point = self.call()["points"][-1]
                self.assertFalse(point["complete"])
                self.assertEqual(point["coveredValue"], 11)
                self.assertNotEqual(point["coverageKey"], original["coverageKey"])
                self.assertAlmostEqual(point["coverageRatio"], 1 / 3)
                self.assertIsNone(point["marketValue"])
                self.assertIsNone(point["periodPnl"])
                self.assertIsNone(point["items"][1]["marketValue"])
        self.now += timedelta(minutes=1)
        self.sample(side_effect=lambda *args, **kwargs: {"valuations": {}})
        last = self.call()["points"][-1]
        self.assertIsNone(last["coverageKey"])
        self.assertIsNone(last["coveredValue"])

    def test_estimate_with_different_period_keeps_value_but_not_combined_pnl(self):
        self.sample()
        self.now += timedelta(minutes=1)
        self.sample(method="etf-proxy", status="estimated", baselinePrice=9, baselineDate="2026-12-10")
        first, last = self.call()["points"]
        self.assertEqual(last["estimated"], 1)
        self.assertNotEqual(first["coverageKey"], last["coverageKey"])
        self.assertEqual(last["marketValue"], 33)
        self.assertIsNone(last["periodPnl"])
        self.assertEqual(last["items"][1]["periodPnl"], 4)

    def test_source_regression_survives_gap_and_late_snapshot_cannot_rewind(self):
        self.sample()
        initial = self.now
        self.now += timedelta(seconds=5)
        self.sample(stale=True)
        self.now += timedelta(seconds=10)
        last = self.sample(asOf=int(initial.timestamp() * 1000) - 1000)
        self.assertEqual(self.call()["points"][-1]["items"][1]["status"], "stale")
        self.now = initial
        self.assertEqual(self.sample()["series"], last["series"])
        self.assertEqual(self.call()["points"][-1]["covered"], 1)

    def test_trading_minutes_no_overnight_carry(self):
        for hour, minute in [(9, 29), (9, 30), (11, 30), (11, 31), (12, 20), (13, 0), (15, 0), (15, 1)]:
            self.now = self.now.replace(hour=hour, minute=minute)
            self.sample()
        self.assertEqual(self.call()["count"], 4)
        self.now += timedelta(days=1)
        self.assertFalse(self.call()["points"])
        self.sample()
        self.now = self.now.replace(day=19, hour=10)
        self.sample()
        self.assertEqual(self.call()["count"], 0)
        self.now = self.now.replace(year=2027, month=1, day=1)
        self.sample()
        self.assertEqual(self.call()["count"], 0)

    def test_privacy_and_non_position_writes(self):
        initial = self.sample()
        self.ledger.mutate("preferences", {"privacy": True})
        self.now += timedelta(minutes=1)
        self.assertIsNone(self.sample()["series"]["at"])
        private = self.call("series/tail")
        self.assertTrue(private["privacy"])
        self.assertEqual(private["points"], [])
        self.assertEqual(private["count"], 0)
        self.ledger.mutate("preferences", {"privacy": False})
        self.assertEqual(self.call()["count"], 1)
        self.assertEqual(self.call()["fingerprint"], initial["series"]["fingerprint"])

    def test_ledger_edit_during_fetch_invalidates_old_curve(self):
        before = self.sample()
        self.now += timedelta(minutes=1)

        def edit(*args, **kwargs):
            self.ledger.mutate("calibrations", {
                "holdingId": "1", "date": "2026-12-14", "shares": 8, "avgCost": 10,
            })
            return {"valuations": {}}

        stale = self.sample(side_effect=edit)
        self.assertIsNone(stale["series"]["at"])
        self.assertEqual(self.call()["points"], [])
        current = self.sample()
        self.assertNotEqual(current["series"]["fingerprint"], before["series"]["fingerprint"])
        self.assertEqual(self.call()["points"][0]["marketValue"], 110)
        self.assertIsNone(self.call()["points"][0]["periodPnl"])

    def test_series_write_failure_does_not_break_live_valuation(self):
        with patch("portfolio_series._settings", side_effect=sqlite3.OperationalError("locked")):
            with self.assertLogs("portfolio_series", "WARNING"):
                snapshot = self.sample()
        self.assertIn("error", snapshot["series"])
        self.assertEqual(snapshot["summary"]["intraday"]["marketValue"], 33)
        self.assertFalse(self.call()["points"])
