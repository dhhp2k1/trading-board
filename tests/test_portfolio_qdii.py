from datetime import datetime, timezone
from unittest import TestCase

from portfolio_qdii import FUTURES, _estimate, market_values


def utc(value):
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)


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
                           lambda now: {"TSM": (105, now, "Alpaca BOATS")})
        self.assertTrue(result["partial"])
        self.assertAlmostEqual(result["coverage"], 0.0977)
        self.assertAlmostEqual(result["price"], 2 * (1 + 0.0977 * (1.05 * 1.01 - 1)))
        self.assertEqual(result["contributions"][0]["source"], "Alpaca BOATS")
        self.assertIn("NVDA", result["missing"])

    def test_rejects_wrong_currency_and_missing_exact_baseline(self):
        data = self.series(100, 105, "USD")
        self.assertIsNone(market_values(data, "KRW", self.baseline.date(), self.now))
        self.assertIsNone(market_values(data, "USD", self.now.date(), self.now))

    def test_futures_pnl_uses_notional_and_stays_out_of_asset_coverage(self):
        contract = "FNGZ26.NYB"
        data = {contract: self.series(100, 105, "USD"), "CNY=X": self.series(7, 7.07, "CNY")}
        result = _estimate({"price": 2, "date": "2026-11-30"}, self.now,
                           lambda symbol, *_: data.get(symbol, {}), lambda _now: {})
        self.assertEqual(result["coverage"], 0)
        self.assertEqual(result["contributions"][0]["kind"], "futures")
        self.assertAlmostEqual(result["contributions"][0]["contribution"], FUTURES[contract] * 0.05 * 1.01)
