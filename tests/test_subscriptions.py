import hashlib
import json
import tempfile
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from portfolio_ledger import Ledger


class Subscriptions(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Ledger(Path(temp.name) / "test.sqlite")
        self.now = datetime(2026, 12, 16, 9)
        clock = patch("portfolio_ledger.beijing_now", side_effect=lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.plan = dict(id="p", asset=dict(id="h", code="018147", channel="场外", qdii=True),
                         amount=1001, feeRate="0.1", freq="每周", dayLabel="周三",
                         nextDate="2020-01-01T10:00", autoBook=True)
        self.manual = dict(holdingId="h", date="2026-12-16", amount=1001, feeRate="0.1")
        self.status = "开放申购"
        self.date = "2026-12-16"

    def fetch(self, url, **kwargs):
        assert "fundCode=018147&" in url
        return json.dumps({"Data": {"LSJZList": [
            dict(FSRQ=self.date, DWJZ="1.25", SGZT=self.status)]}})

    def tick(self):
        self.db.process_subscriptions(self.now, self.fetch)
        return self.db.snapshot()

    def test_concurrent_catchup_cancel_backup(self):
        self.db.mutate("dca", self.plan)
        self.now = datetime(2026, 12, 17)
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(lambda _: self.tick(), range(12)))
        result = self.tick()
        tx, = result["transactions"]
        self.assertEqual((tx["fee"], tx["shares"], tx["amount"]), (1, 800, 1000))
        self.assertEqual(result["holdings"][0]["totalCost"], 1001)
        self.assertTrue(result["subscriptions"][0]["inferred"])
        saved = self.db.export()
        preview = self.db.mutate("import", dict(data=saved))
        self.assertFalse(preview["dcaPlans"][0]["autoBook"])
        self.assertEqual(preview["subscriptions"], result["subscriptions"])
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", self.manual)
        self.db.mutate("subscriptions", dict(id=tx["id"], action="fail"))
        self.assertEqual(self.tick()["transactions"], [])
        self.assertEqual(self.tick()["subscriptions"][0]["status"], "failed")

    def test_manual_first_late_nav(self):
        self.db.mutate("dca", self.plan)
        self.db.mutate("subscriptions", self.manual)
        self.now = datetime(2026, 12, 17)
        self.date = "2026-12-15"
        view = self.tick()
        self.assertEqual([o["status"] for o in view["subscriptions"]], ["pending", "exception"])
        self.assertIn("未标归属", view["subscriptions"][1]["reason"])
        self.assertEqual(view["holdings"][0]["shares"], 0)
        self.assertEqual(view["transactions"], [])
        self.date = "2026-12-16"
        self.assertEqual(self.tick()["transactions"][0]["shares"], 800)

    def test_pause_skip_edit_and_limit(self):
        self.db.mutate("dca", self.plan)
        self.db.mutate("dca", dict(id="p", skipped=True))
        self.now = datetime(2026, 12, 24)
        self.db.mutate("dca", dict(id="p", active=False, amount=500))
        self.now = datetime(2027, 1, 5)
        self.db.mutate("dca", dict(id="p", active=True))
        self.now = datetime(2027, 1, 7)
        self.date = "2027-01-06"
        self.status = "限制大额申购"
        orders = self.tick()["subscriptions"]
        self.assertEqual([o["date"] for o in orders], ["2026-12-16","2026-12-23","2027-01-06"])
        self.assertEqual([o["amount"] for o in orders], ["1001","1001","500"])
        self.assertEqual([o["status"] for o in orders], ["skipped","exception","exception"])

    def test_legacy_enable_and_weekend(self):
        self.plan.pop("autoBook")
        self.db.mutate("dca", self.plan)
        self.now = datetime(2027, 1, 1)
        self.assertEqual(self.tick()["subscriptions"], [])
        self.db.mutate("dca", dict(id="p", autoBook=True, dayLabel="周六"))
        self.now = datetime(2027, 1, 3)
        self.assertEqual(self.tick()["subscriptions"][0]["status"], "exception")

    def test_manual_tag_and_failure_during_lookup(self):
        self.db.mutate("dca", self.plan)
        view = self.db.mutate("subscriptions", dict(self.manual, dcaPlanId="p"))
        order = view["subscriptions"][0]
        with self.assertRaises(ValueError):
            self.db.mutate("transactions", dict(self.manual, action="买入", shares=800, price=1.25))
        self.now = datetime(2026, 12, 17)

        def cancel_then_fetch(*args, **kwargs):
            self.db.mutate("subscriptions", dict(action="fail", id=order["id"]))
            return self.fetch(*args, **kwargs)

        self.db.process_subscriptions(self.now, cancel_then_fetch)
        self.assertEqual(self.tick()["transactions"], [])
        self.assertEqual(self.tick()["subscriptions"][0]["status"], "failed")

    def test_missing_status_and_cutoff(self):
        self.db.mutate("dca", self.plan)
        self.status = None
        self.now = datetime(2026, 12, 16, 11)
        self.assertEqual(self.tick()["subscriptions"][0]["status"], "exception")
        self.db.mutate("dca", dict(id="p", nextDate="2026-12-23T15:00"))
        self.now = datetime(2026, 12, 24)
        self.assertEqual(self.tick()["subscriptions"][1]["status"], "exception")
        self.assertEqual(self.tick()["transactions"], [])

    def test_independent_both_orders(self):
        self.db.mutate("dca", self.plan)
        self.db.mutate("subscriptions", dict(self.manual, independent=True, amount=200))
        self.now = datetime(2026, 12, 16, 11)
        self.assertEqual(len(self.tick()["transactions"]), 2)
        self.now = datetime(2026, 12, 23, 11)
        self.date = "2026-12-23"
        self.assertEqual(len(self.tick()["transactions"]), 3)
        self.db.mutate("subscriptions", dict(self.manual, independent=True, amount=200, date=self.date))
        self.assertEqual(len(self.tick()["transactions"]), 4)
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", dict(self.manual, dcaPlanId="p", date=self.date))

    def test_rotation_without_clock_change(self):
        seen = []
        for n in range(6):
            self.db.mutate("subscriptions", dict(asset=dict(code=str(100000+n), channel="场外"),
                                                 date=self.date, amount=100))
        def fetch(url, **kwargs):
            seen.append(url)
            rows = [dict(FSRQ=self.date, DWJZ=1, SGZT="开放申购")] if "100005" in url else []
            return json.dumps(dict(Data=dict(LSJZList=rows)))
        for _ in range(2):
            Ledger(self.db.path).process_subscriptions(self.now, fetch)
        self.assertEqual(len(seen), 10)
        self.assertEqual(len(self.db.snapshot()["transactions"]), 1)

    def test_expiry_and_retry_exact_day(self):
        self.db.mutate("dca", dict(self.plan, autoBook=False))
        order = self.db.mutate("subscriptions", self.manual)["subscriptions"][0]
        self.now = datetime(2026, 12, 25)
        self.db.process_subscriptions(self.now, lambda *a, **k: None)
        self.assertIn("净值源", self.db.snapshot()["subscriptions"][0]["reason"])
        self.now = datetime(2027, 2, 1)
        self.assertTrue(self.tick()["subscriptions"][0]["expired"])
        self.date = "2027-02-01"
        retry = dict(action="retry", id=order["id"])
        self.db.mutate("subscriptions", retry)
        self.assertEqual(self.tick()["transactions"], [])
        self.date = order["date"]
        self.db.mutate("subscriptions", retry)
        self.assertEqual(len(self.tick()["transactions"]), 1)

    def test_suspended_requires_dated_receipt(self):
        self.db.mutate("dca", dict(self.plan, autoBook=False))
        order = self.db.mutate("subscriptions", self.manual)["subscriptions"][0]
        self.status = "暂停申购"
        self.tick()
        self.status = "开放申购"
        self.assertEqual(self.tick()["transactions"], [])
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", dict(action="retry", id=order["id"]))
        verify = dict(action="verify", id=order["id"], receipt="测试凭证", code="018147", price=1.25)
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", dict(verify, date="2026-12-15"))
        self.db.mutate("subscriptions", dict(verify, date=self.date))
        self.assertEqual(self.tick()["transactions"][0]["shares"], 800)
        self.db.mutate("subscriptions", dict(action="fail", id=order["id"]))
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", dict(verify, date=self.date))

    def test_independent_request_replay_and_cancellation(self):
        self.db.mutate("dca", self.plan)
        request = dict(self.manual, independent=True, requestId="first", amount=200, feeRate=0)
        def submit(_):
            return Ledger(self.db.path).mutate("subscriptions", request)["revision"]
        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(len(set(pool.map(submit, range(12)))), 1)
        for key, amount in [("second", 200), ("third", 300)]:
            self.db.mutate("subscriptions", dict(request, requestId=key, amount=amount))
        with self.assertRaises(ValueError):
            self.db.mutate("subscriptions", dict(request, amount=300))
        self.now = datetime(2026, 12, 16, 11)
        view = self.tick()
        self.assertEqual(len(view["transactions"]), 4)
        self.assertEqual(view["holdings"][0]["shares"], 1360)
        first = view["subscriptions"][0]
        self.db.mutate("subscriptions", dict(action="fail", id=first["id"]))
        rev = self.tick()["revision"]
        self.assertEqual(submit(None), rev)
        # Fresh interpreter, original persisted file and original request.
        code = ("from portfolio_ledger import Ledger; import json, sys; "
                "view = Ledger(sys.argv[1]).mutate('subscriptions', json.loads(sys.argv[2])); "
                "print(view['revision'])")
        replay = subprocess.check_output([sys.executable, "-c", code, str(self.db.path), json.dumps(request)],
                                         cwd=Path(__file__).resolve().parents[1])
        self.assertEqual(int(replay), rev)
        view = self.tick()
        self.assertEqual(view["holdings"][0]["shares"], 1200)
        self.assertEqual(len(view["subscriptions"]), 4)
        saved = self.db.export()
        self.db.mutate("import", dict(data=saved, confirm=True, revision=rev))
        self.assertEqual(submit(None), rev + 1)
        self.assertEqual(len(self.tick()["transactions"]), 3)

    def test_equivalent_decimals_and_pre_upgrade_request_hash(self):
        self.db.mutate("dca", self.plan)
        original = dict(self.manual, independent=True, requestId="legacy",
                        amount="400.00", feeRate="0.100")
        initial = self.db.mutate("subscriptions", original)
        equivalent = dict(original, amount="400", feeRate="0.1")
        self.assertEqual(self.db.mutate("subscriptions", equivalent)["revision"], initial["revision"])
        saved = self.db.export()
        saved["subscriptions"][0]["requestHash"] = hashlib.sha256(
            json.dumps(original, sort_keys=True, allow_nan=False).encode()).hexdigest()
        imported = self.db.mutate("import", dict(data=saved, confirm=True, revision=initial["revision"]))
        self.assertEqual(self.db.mutate("subscriptions", equivalent)["revision"], imported["revision"])
        for change in (dict(amount="400.01"), dict(feeRate="0.100000001"), dict(note="另一笔")):
            with self.assertRaises(ValueError):
                self.db.mutate("subscriptions", {**equivalent, **change})
        self.assertEqual(len(self.tick()["transactions"]), 1)
