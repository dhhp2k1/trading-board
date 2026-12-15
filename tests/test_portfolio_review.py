import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from portfolio_exposure import parse, reports
from portfolio_ledger import Ledger
from portfolio_review import compare


class ReviewTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ledger = Ledger(Path(tmp.name) / "review.db")
        self.asset = dict(id="a", channel="场内", code="510300", account="primary")
        self.now = datetime(2026, 5, 12)
        self.prices = [["2026-05-08", 10], ["2026-05-11", 12]]

    def trade(self, date, shares, price, side="buy", fee=0):
        self.ledger.mutate("transactions", dict(asset=self.asset, date=date, shares=shares,
                                                price=price, fee=fee, side=side))

    def review(self, *dates):
        with patch("portfolio_review._read_cache", return_value=({"rows": self.prices}, 1, 1)):
            return compare(self.ledger, self.ledger._capture(), self.now, *dates)

    def test_frozen_cash_and_decisions(self):
        self.trade("2026-05-08", 100, 8)
        self.trade("2026-05-11", 20, 11, fee=1)
        self.trade("2026-05-11", 10, 13, "sell", 2)
        self.trade("2026-05-12", 10, 15)
        before = self.ledger.export()
        row = self.review()["rows"][0]
        self.assertEqual((row["opening"], row["frozen"], row["actual"]), (1000, 200, 227))
        self.assertEqual([t["delta"] for t in row["trades"]], [8, 19])
        self.assertEqual(row["actual"] - row["frozen"], row["impact"])
        self.assertEqual(before["revision"], self.ledger.export()["revision"])

    def test_full_exit(self):
        self.trade("2026-05-08", 20, 10)
        self.trade("2026-05-11", 20, 11, "sell", 1)
        row = self.review()["rows"][0]
        self.assertEqual((row["actual"], row["impact"]), (19, -21))

    def test_new_position(self):
        self.trade("2026-05-11", 10, 11)
        row = self.review("2026-05-07", "2026-05-11")["rows"][0]
        self.assertEqual((row["frozen"], row["actual"]), (0, 10))

    def test_missing_mark_and_reset(self):
        self.trade("2026-05-08", 20, 8)
        self.assertIn("终点", self.review("2026-05-08", "2026-05-12")["excluded"][0]["reason"])
        self.ledger.mutate("calibrations", dict(asset=self.asset, date="2026-05-11", shares=10, avgCost=9))
        self.assertIn("校准", self.review()["excluded"][0]["reason"])
        with self.assertRaises(ValueError):
            self.review("2026-05-11", "2026-05-08")

    def test_partial_disclosure(self):
        text = """<h4>截止至 2026-03-31</h4><th>股票代码</th><th>股票名称</th><th>占净值<br/>比例</th>
        <tr><td>600519</td><td><a>贵州茅台</a></td><td>2.15%</td></tr>"""
        report = parse(text + text, self.now.date())
        self.assertEqual(report["date"], "2026-03-31")
        self.assertEqual([s["pct"] for s in report["stocks"]], [2.15])
        self.assertTrue(report["stocks"][0]["industry"])
        self.assertIsNone(parse(text.replace("2.15%", "—"), self.now.date()))

    def test_non_fund_skipped(self):
        snapshot = dict(revision=1, holdings=[dict(self.asset, code="600519", shares=10)])
        self.assertEqual(reports(snapshot, None, self.now.date())["funds"], {})
