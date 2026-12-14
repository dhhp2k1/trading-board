from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from portfolio_api import write
from portfolio_ledger import Ledger, RevisionConflict


TABLE = ("证券代码\t证券名称\t持仓数量\t成本价\t渠道\t账户\n"
         "sh510300\t券商简称\t1,000\t3.05\t场内\t甲\n"
         "000051\t联接基金\t5.50\t1.2\t场外\t乙\n"
         "000001\t股票\t40\t5\t场内\t甲")


class ReconciliationTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ledger = Ledger(Path(tmp.name) / "test.sqlite3")
        for code, shares in (("510300", 100), ("000001", 40), ("600000", 20)):
            self.ledger.mutate("transactions", {
                "asset": {"code": code, "account": "甲", "name": "原名" + code},
                "date": "2020-01-01", "shares": shares, "price": 5, "side": "buy",
            })
        self.original = self.ledger.snapshot()

    def call(self, action="preview", **fields):
        with patch("portfolio_api.Ledger", return_value=self.ledger):
            return write("/api/portfolio/reconcile", {"action": action, **fields})

    def confirm(self, text=TABLE):
        preview = self.call(text=text)
        return dict(text=text, revision=preview["revision"], token=preview["token"])

    def test_preview_apply_and_undo_preserve_trades_lots_and_omitted_positions(self):
        preview = self.call(text=TABLE)
        self.assertEqual(self.ledger.snapshot(), self.original)
        self.assertEqual(preview["unchanged"], 1)
        first, second = preview["changes"]
        self.assertEqual(first["name"], "原名510300")
        self.assertEqual(first["before"]["shares"], 100)
        self.assertEqual(first["after"]["totalCost"], 3050)
        self.assertIsNone(second["before"])
        result = self.call("apply", **self.confirm())
        self.assertEqual(result["transactions"], self.original["transactions"])
        self.assertEqual(result["holdings"][2], self.original["holdings"][2])
        self.assertEqual(result["holdings"][3]["code"], "000051")
        self.assertEqual(result["holdings"][3]["totalCost"], 6.6)
        self.assertEqual(len(self.ledger.export()["calibrations"]), 2)
        self.assertEqual(self.call(text=TABLE)["changes"], [])
        with self.assertRaises(RevisionConflict):
            self.call("undo", revision=result["revision"], token="wrong")
        restored = self.call("undo", revision=result["revision"], token=result["undoToken"])
        self.assertEqual(restored, {**self.original, "revision": self.original["revision"] + 2})
        self.assertEqual(self.ledger.export()["calibrations"], [])
        with self.assertRaises(RevisionConflict):
            self.call("undo", revision=restored["revision"], token=result["undoToken"])

    def test_csv_exact_total_and_explicit_clear(self):
        text = '\ufeff代码,份额,总成本,成本价\r\n510300,100,"1,100.50",11\r\n000001,0,0,5'
        result = self.call("apply", **self.confirm(text))
        self.assertEqual(result["holdings"][0]["totalCost"], 1100.5)
        self.assertEqual(result["holdings"][1]["shares"], 0)
        self.assertEqual(result["holdings"][2]["shares"], 20)
        for invalid in ("30", "invalid", "-5"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.call(text=text.replace(",11\r", "," + invalid + "\r"))

    def test_same_day_recalibration_reuses_closed_asset_and_leaves_archived_trades_alone(self):
        prototype = {
            "exportedAt": "2023-05-01",
            "holdings": [{"id": "old", "code": "510300", "shares": 0, "totalCost": 0}],
            "transactions": [{"id": "sale", "holdingId": "old", "action": "卖出",
                              "date": "2023-04-25", "shares": 50, "price": 3}],
        }
        initial = self.ledger.mutate("import", {"data": prototype, "confirm": True,
                                                 "revision": self.original["revision"]})
        self.assertTrue(initial["transactions"][0]["archived"])
        first = self.call("apply", **self.confirm("代码,份额,成本价\n510300,5,1"))
        second = self.call("apply", **self.confirm("代码,份额,成本价\n510300,7,3"))
        self.assertEqual(len(second["holdings"]), 1)
        self.assertEqual(second["holdings"][0]["id"], "old")
        self.assertEqual(second["holdings"][0]["shares"], 7)
        self.assertEqual(second["holdings"][0]["totalCost"], 21)
        self.assertEqual(second["transactions"], initial["transactions"])
        restored = self.call("undo", revision=second["revision"], token=second["undoToken"])
        self.assertEqual(restored["holdings"], first["holdings"])
        self.assertEqual(restored["lots"], first["lots"])

    def test_stale_preview_rejected_and_other_ledger_writes_invalidate_undo(self):
        args = self.confirm()
        with self.assertRaises(RevisionConflict):
            self.call("apply", **{**args, "text": TABLE.replace("3.05", "4.15")})
        with patch("portfolio_reconcile.beijing_now", return_value=datetime.now() + timedelta(days=3)):
            with self.assertRaises(RevisionConflict):
                self.call("apply", **args)
        result = self.call("apply", **args)
        with self.assertRaises(RevisionConflict):
            self.call("apply", **args)
        changed = self.ledger.mutate("preferences", {"privacy": True})
        with self.assertRaises(RevisionConflict):
            self.call("undo", revision=changed["revision"], token=result["undoToken"])
        self.assertEqual(changed, self.ledger.snapshot())

    def test_ambiguous_accounts_require_explicit_choice(self):
        self.ledger.mutate("calibrations", {
            "asset": {"code": "510300", "account": "乙"}, "shares": 11, "avgCost": 3,
        })
        text = "代码\t份额\t成本价\n510300\t1\t2"
        with self.assertRaisesRegex(ValueError, "匹配多条"):
            self.call(text=text)
        preview = self.call(text=text, account="乙", channel="")
        self.assertEqual(preview["changes"][0]["before"]["shares"], 11)

    def test_invalid_rows_leave_no_partial_batch(self):
        for row in ("510300\t100\t1\t场内\t甲", "000051\t1\t1\t\t丙",
                    "000051\t-1\t3\t场外\t甲", "000051\tNaN\t1\t场外\t甲",
                    "000051\t1,00\t1\t场外\t甲", "000051\t2\t\t场外\t甲",
                    "000051\t1\t1\t未知\t甲", "sz510300\t1\t1\t场内\t甲",
                    "00005\t1\t1\t场外\t甲", "000051\t1\t1\t场外"):
            with self.subTest(row=row), self.assertRaisesRegex(ValueError, "第 3 行"):
                self.call(text="代码\t份额\t成本价\t渠道\t账户\n510300\t8\t3\t场内\t甲\n" + row)
        for text in ("代码,份额,成本价,币种\n510300,1,1,USD", "代码,份额,成本价",
                     "代码,份额,持仓数量,成本价\n510300,1,2,3", "510300,1,2"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.call(text=text)
        self.assertEqual(self.ledger.snapshot(), self.original)
