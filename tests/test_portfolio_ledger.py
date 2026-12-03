import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from portfolio_ledger import Ledger


class PortfolioLedgerTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "portfolio.sqlite3"
        self.ledger = Ledger(self.path)
        self.asset = {
            "id": "fund", "symbol": "000001", "name": "基金",
            "channel": "场外", "underlyingId": "index", "freeDays": 30,
        }

    def trade(self, identifier, days_ago, shares, price, *, side="buy", fee=0):
        return self.ledger.mutate("transactions", {
            "id": identifier, "asset": self.asset, "side": side,
            "date": (date.today() - timedelta(days=days_ago)).isoformat(),
            "shares": shares, "price": price, "fee": fee,
        })

    def test_fifo_fees_and_age(self):
        self.trade("first", 60, "10.1", "1.5", fee="0.35")
        self.trade("second", 10, "10.2", "2.0")
        view = self.trade("part", 1, "5.05", "3", side="sell", fee="0.15")
        holding = view["holdings"][0]
        self.assertEqual(holding["shares"], 15.25)
        self.assertEqual(holding["totalCost"], 28.15)
        self.assertEqual(holding["freeShares"], 5.05)
        self.assertEqual(view["transactions"][0]["realizedPnl"], 7.25)
        self.assertEqual(self.ledger.export()["lots"][0]["cost"], "7.750")

    def test_editing_archived_trade_note_preserves_booked_amount(self):
        document = {
            "holdings": [{**self.asset, "shares": 10, "totalCost": 20}],
            "transactions": [{
                "id": "historical", "holdingId": "fund", "side": "buy",
                "date": "2026-11-01", "shares": 10, "price": 2, "amount": "19.99",
            }],
        }
        preview = self.ledger.mutate("import", {"data": document})
        self.ledger.mutate("import", {"data": document, "confirm": True,
                                      "revision": preview["revision"]})
        view = self.ledger.mutate("transactions", {"id": "historical", "note": "已核对"})
        self.assertEqual(view["transactions"][0]["amount"], 19.99)
        self.assertEqual(view["holdings"][0]["totalCost"], 20)
        self.assertEqual(self.ledger.export()["transactions"][0]["amount"], "19.99")

    def test_historical_oversell_and_delete_roll_back(self):
        self.trade("first", 30, 10, 1)
        baseline = self.trade("sale", 10, 8, 2, side="sell")
        with self.assertRaisesRegex(ValueError, "卖出份额"):
            self.trade("tooEarly", 31, 1, 2, side="sell")
        with self.assertRaisesRegex(ValueError, "卖出份额"):
            self.ledger.mutate("transactions", {"id": "first", "action": "delete"})
        self.assertEqual(self.ledger.snapshot(), baseline)

    def test_cost_only_calibration_preserves_lots_and_cutoff(self):
        self.trade("first", 60, 10, 1)
        self.trade("second", 10, 10, 2)
        self.trade("after", 1, 5, 3)
        view = self.ledger.mutate("calibrations", {
            "holdingId": "fund", "totalCost": 60,
            "date": (date.today() - timedelta(days=5)).isoformat(),
        })
        holding = view["holdings"][0]
        self.assertEqual(holding["shares"], 25)
        self.assertEqual(holding["totalCost"], 75)
        self.assertEqual(holding["freeShares"], 10)
        self.assertEqual([row["id"] for row in self.ledger.export()["lots"]], ["first", "second", "after"])
        self.assertAlmostEqual(self.trade("sell", 0, 10, 4, side="sell")["holdings"][0]["totalCost"], 55)

    def test_edit_holding_preserves_quantity_and_lot_dates(self):
        self.trade("first", 60, 10, 1)
        baseline = self.trade("second", 10, 10, 2)
        lots = self.ledger.export()["lots"]
        category = self.ledger.mutate("holdings", {
            "holdingId": "fund", "assetClass": "海外权益", "revision": baseline["revision"],
        })
        self.assertEqual(self.ledger.export()["lots"], lots)
        self.assertEqual(self.ledger.export()["calibrations"], [])
        self.assertEqual(category["holdings"][0]["assetClass"], "海外权益")
        with self.assertRaisesRegex(ValueError, "已更新"):
            self.ledger.mutate("holdings", {"holdingId": "fund", "avgCost": "3", "revision": baseline["revision"]})
        with self.assertRaises(ValueError):
            self.ledger.mutate("holdings", {"holdingId": "fund", "assetClass": "商品", "avgCost": "-1"})
        self.assertEqual(self.ledger.snapshot(), category)

        view = self.ledger.mutate("holdings", {
            "holdingId": "fund", "assetClass": "商品", "avgCost": "3.12345", "revision": category["revision"],
        })
        holding = view["holdings"][0]
        self.assertEqual((holding["assetClass"], holding["avgCost"], holding["shares"], holding["freeShares"]),
                         ("商品", 3.12345, 20, 10))
        self.assertEqual(view["transactions"], baseline["transactions"])
        self.assertEqual(Ledger(self.path).snapshot(), view)
        def lot_identity(rows):
            return [(row["id"], row["date"], row["shares"]) for row in rows]
        self.assertEqual(lot_identity(self.ledger.export()["lots"]), lot_identity(lots))

    def test_import_preview_and_round_trip(self):
        self.trade("first", 60, 10, 1)
        self.ledger.mutate("preferences", {"colorMode": "cn", "valuationBasis": "confirmed"})
        self.ledger.mutate("targets", {"targetWeights": {"海外权益": 100}})
        self.ledger.mutate("dca", {"holdingId": "fund", "amount": 500, "freq": "每周"})
        backup = self.ledger.export()
        new_path = self.path.with_name("new.sqlite3")
        target = Ledger(new_path)
        preview = target.mutate("import", {"data": backup})
        self.assertTrue(preview["preview"])
        self.assertFalse(new_path.exists())
        target.mutate("import", {"data": backup, "confirm": True, "revision": preview["revision"]})
        for key in ("assets", "transactions", "calibrations", "lots", "preferences", "targetWeights", "dcaPlans"):
            self.assertEqual(target.export()[key], backup[key])
        with self.assertRaisesRegex(ValueError, "已更新"):
            target.mutate("import", {"data": backup, "confirm": True, "revision": 0})
        with self.assertRaisesRegex(ValueError, "先预览"):
            target.mutate("import", {"data": backup, "confirm": True})
        with closing(sqlite3.connect(new_path)) as connection:
            values = dict(connection.execute("SELECT name, value FROM portfolio_settings"))
        self.assertIn("valuationBasis", values["preferences"])

    def test_import_accepts_stale_revision_custom_asset_classes_and_decimal_fees(self):
        self.ledger.mutate("preferences", {"theme": "dark"})
        self.ledger.mutate("preferences", {"theme": "light"})
        classes = ("黄金避险", "现金货币", "稳健固收", "商品资源")
        assets = [
            {
                "id": f"holding-{index}", "symbol": f"00000{index}", "code": f"00000{index}",
                "name": asset_class, "channel": "场外", "assetClass": asset_class,
                "underlying": asset_class, "underlyingId": asset_class, "freeDays": 30,
            }
            for index, asset_class in enumerate(classes, start=1)
        ]
        transactions = [
            {
                "id": f"trade-{index}", "holdingId": asset["id"], "date": "2026-11-01",
                "sequence": index, "side": "buy", "action": "买入",
                "shares": "10", "price": "2", "fee": f"0.000{index}", "amount": "20",
            }
            for index, asset in enumerate(assets, start=1)
        ]
        backup = {
            "revision": 1,
            "schemaVersion": 1,
            "kind": "TradingBoardPortfolio",
            "assets": assets,
            "calibrations": [],
            "transactions": transactions,
            "dcaPlans": [],
            "preferences": {},
            "targetWeights": {},
        }

        preview = self.ledger.mutate("import", {"data": backup})
        self.assertEqual(preview["revision"], 2)
        self.assertEqual(
            {holding["assetClass"] for holding in preview["holdings"]}, set(classes)
        )
        self.assertCountEqual(
            [transaction["fee"] for transaction in preview["transactions"]],
            [0.0001, 0.0002, 0.0003, 0.0004],
        )

        committed = self.ledger.mutate(
            "import", {"data": backup, "confirm": True, "revision": preview["revision"]}
        )
        self.assertEqual(committed["revision"], 3)
        self.assertEqual(
            {holding["assetClass"] for holding in committed["holdings"]}, set(classes)
        )

    def test_trades_after_same_day_anchor_apply_once(self):
        self.trade("before", 0, 10, 1)
        self.ledger.mutate("calibrations", {"holdingId": "fund", "totalCost": 20})
        view = self.trade("after", 0, 5, 3)
        self.assertEqual(view["holdings"][0]["shares"], 15)
        self.assertEqual(view["holdings"][0]["totalCost"], 35)
        preview = self.ledger.mutate("import", {"data": self.ledger.export()})
        self.assertEqual(preview["holdings"], view["holdings"])

    def test_calibration_added_shares_carry_cost(self):
        self.trade("before", 60, 10, 1)
        self.ledger.mutate("calibrations", {"holdingId": "fund", "shares": 20, "totalCost": 40})
        view = self.trade("after", 0, 10, 3, side="sell")
        self.assertEqual(view["holdings"][0]["shares"], 10)
        self.assertEqual(view["holdings"][0]["totalCost"], 20)

    def test_manual_lot_date_reorders_confirmed_fifo(self):
        self.trade("recent", 2, 10, 1)
        view = self.ledger.mutate("calibrations", {
            "holdingId": "fund", "shares": 15, "totalCost": 30,
            "lotDate": (date.today() - timedelta(days=45)).isoformat(),
        })
        self.assertEqual(view["holdings"][0]["freeShares"], 5)
        view = self.trade("sell", 0, 5, 3, side="sell")
        self.assertEqual(view["holdings"][0]["freeShares"], 0)
        self.assertEqual(view["lots"][0]["id"], "recent")

    def test_targets_require_100_percent_unless_cleared(self):
        view = self.ledger.mutate("targets", {"targetWeights": {"权益": "70.1", "固收": "29.9"}})
        self.assertEqual(view["targetWeights"], {"权益": 70.1, "固收": 29.9})
        with self.assertRaisesRegex(ValueError, "合计"):
            self.ledger.mutate("targets", {"targetWeights": {"权益": 70}})
        self.assertEqual(self.ledger.mutate("targets", {"targetWeights": {}})["targetWeights"], {})

    def test_weekly_and_biweekly_recurrence_and_skip_rollover(self):
        with patch("portfolio_ledger.beijing_now", return_value=datetime(2026, 12, 1, 10)):
            self.trade("first", 2, 10, 1)
            self.ledger.mutate("dca", {
                "id": "weekly", "holdingId": "fund", "amount": 100,
                "freq": "每周", "dayLabel": "周四",
            })
            view = self.ledger.mutate("dca", {
                "id": "biweekly", "holdingId": "fund", "amount": 100,
                "freq": "每两周", "dayLabel": "周五", "nextDate": "2026-12-04T14:30",
            })
            self.assertEqual([plan["nextDate"] for plan in view["dcaPlans"]],
                             ["2026-12-03 15:00", "2026-12-04 14:30"])
            view = self.ledger.mutate("dca", {"id": "biweekly", "skipped": True})
            self.assertTrue(view["dcaPlans"][1]["skipped"])
            saved = self.ledger.export()
        with patch("portfolio_ledger.beijing_now", return_value=datetime(2026, 12, 4, 14, 31)):
            view = self.ledger.snapshot()
            self.assertEqual([plan["nextDate"] for plan in view["dcaPlans"]],
                             ["2026-12-10 15:00", "2026-12-18 14:30"])
            self.assertFalse(view["dcaPlans"][1]["skipped"])
            self.assertEqual(self.ledger.mutate("import", {"data": saved})["dcaPlans"], view["dcaPlans"])
            with self.assertRaisesRegex(ValueError, "本期计划已更新"):
                self.ledger.mutate("dca", {"id": "biweekly", "skipped": True, "skipFor": "2026-12-04 14:30"})

    def test_monthly_multiple_days_and_short_month(self):
        with patch("portfolio_ledger.beijing_now", return_value=datetime(2026, 1, 15, 15, 1)):
            self.trade("first", 2, 10, 1)
            view = self.ledger.mutate("dca", {
                "id": "monthly", "holdingId": "fund", "amount": 100,
                "freq": "每月", "dayLabel": "1日 / 15日 / 31日",
            })
            self.assertEqual(view["dcaPlans"][0]["nextDate"], "2026-01-31 15:00")
        with patch("portfolio_ledger.beijing_now", return_value=datetime(2026, 2, 16, 10)):
            self.assertEqual(self.ledger.snapshot()["dcaPlans"][0]["nextDate"], "2026-03-01 15:00")

    def test_dca_progress_uses_tagged_buy_amount(self):
        self.trade("first", 0, 10, 1)
        self.ledger.mutate("dca", {"id": "plan", "holdingId": "fund", "amount": 500})
        view = self.ledger.mutate("transactions", {
            "holdingId": "fund", "action": "买入", "date": date.today().isoformat(),
            "shares": 7, "price": "2.5", "fee": 2, "dcaPlanId": "plan",
        })
        self.assertEqual(view["dcaExecutedMonth"], 17.5)

    def test_unknown_redemption_rules_report_proven_shares_only(self):
        asset = {**self.asset, "freeDays": None}
        trade = {
            "asset": asset, "date": date.today().isoformat(),
            "action": "买入", "shares": 5, "price": 1,
        }
        self.ledger.mutate("transactions", trade)
        view = self.ledger.mutate("transactions", {**trade, "feeFree": True, "shares": 3})
        holding = view["holdings"][0]
        self.assertIsNone(holding["freeDays"])
        self.assertIsNone(holding["freeRatio"])
        self.assertEqual(holding["freeShares"], 3)
        self.assertEqual(holding["unknownFeeShares"], 5)

    def test_preferences_are_normalized(self):
        view = self.ledger.mutate("preferences", {"theme": "dark", "holdings": []})
        self.assertEqual(view["preferences"], {"theme": "dark"})
        with self.assertRaisesRegex(ValueError, "偏好设置无效"):
            self.ledger.mutate("preferences", {"privacy": "true"})
        self.assertEqual(self.ledger.snapshot(), view)

    def test_prototype_import_uses_opening_cost_once(self):
        prototype = {
            "exportedAt": "2025-11-29T10:00:00.000Z",
            "holdings": [{**self.asset, "shares": 50, "avgCost": 2}],
            "transactions": [{
                "id": "partial-history", "holdingId": "fund", "action": "卖出",
                "date": "2025-11-27", "shares": 5, "price": 3, "amount": 15,
            }],
        }
        preview = self.ledger.mutate("import", {"data": prototype})
        self.assertEqual(preview["holdings"][0]["totalCost"], 100)
        self.assertTrue(preview["transactions"][0]["archived"])
        self.ledger.mutate("import", {"data": prototype, "confirm": True, "revision": 0})
        view = self.trade("new", 0, 10, 3)
        self.assertEqual(view["holdings"][0]["shares"], 60)
        self.assertEqual(view["holdings"][0]["totalCost"], 130)
        backup = self.ledger.export()
        self.assertEqual(self.ledger.mutate("import", {"data": backup})["holdings"], view["holdings"])

    def test_accounts_have_separate_fifo_and_aliases(self):
        original = {**self.asset, "account": "账户甲"}
        second = {**self.asset, "id": "fund-b", "account": "账户乙"}
        self.ledger.mutate("transactions", {
            "asset": original, "side": "buy", "date": date.today().isoformat(),
            "shares": 10, "price": 1,
        })
        view = self.ledger.mutate("transactions", {
            "asset": second, "side": "buy", "date": date.today().isoformat(),
            "shares": 20, "price": 2,
        })
        self.assertEqual([item["account"] for item in view["holdings"]], ["账户甲", "账户乙"])
        with self.assertRaisesRegex(ValueError, "卖出份额"):
            self.ledger.mutate("transactions", {
                "holdingId": "fund", "side": "sell", "date": date.today().isoformat(),
                "shares": 15, "price": 2,
            })


if __name__ == "__main__":
    unittest.main()
