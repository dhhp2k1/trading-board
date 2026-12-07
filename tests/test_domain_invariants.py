"""验证跨模块核心领域不变量：行业等权回退、同期对照 09:30 基准与交集、ETF IOPV 时效阈值。"""
import json
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import etf_peers  # noqa: E402
import industry_strength  # noqa: E402
import session_compare  # noqa: E402


class DomainInvariantsTests(unittest.TestCase):
    def test_industry_strength_marks_equal_weight_fallback_when_official_missing(self):
        fake_day = "2026-12-04"
        sample_members = {
            "snapshotDay": fake_day,
            "industries": [{"code": "801010", "name": "示例行业", "symbols": ["sh600001", "sh600002"]}],
        }
        now_dt = industry_strength.datetime(2026, 12, 4, 14, 0, tzinfo=industry_strength.CHINA)
        ts = int(now_dt.timestamp())

        def fake_quotes(symbols):
            return {
                "sh600001": {"sparkDay": fake_day, "source": "腾讯", "pct": 3.0, "timestamp": ts, "open": 10.0, "volume": 100},
                "sh600002": {"sparkDay": fake_day, "source": "腾讯", "pct": 1.0, "timestamp": ts, "open": 20.0, "volume": 200},
            }

        with mock.patch.object(industry_strength, "_members", return_value=(fake_day, industry_strength._member_lookup(sample_members))), \
             mock.patch.object(industry_strength, "datetime") as mock_dt, \
             mock.patch.object(industry_strength, "_index_timelines", side_effect=OSError("down")):
            mock_dt.now.return_value = now_dt
            mock_dt.fromtimestamp = industry_strength.datetime.fromtimestamp
            industry_strength._cache.clear()
            res = industry_strength.handle("sh600001", quote_loader=fake_quotes)

        self.assertEqual(res["benchmark"], "有效成分等权")
        self.assertAlmostEqual(res["industryPct"], 2.0)
        self.assertEqual(res["rank"], 1)
        self.assertEqual(res["valid"], 2)

    def test_industry_members_json_has_unique_membership(self):
        data = json.loads((ROOT / "industry_members.json").read_text(encoding="utf-8"))
        lookup = industry_strength._member_lookup(data)
        self.assertGreater(len(lookup), 0)

    def test_session_compare_requires_0930_volume_and_uses_common_completed_minutes(self):
        day_midnight = 1764806400  # 2025-12-04 00:00:00 UTC (treated as BJ clock in session_compare)
        start = day_midnight + 570 * 60
        m1 = start + 60
        m2 = start + 120
        m3 = start + 180

        def cached(_k, _ttl, fn):
            return fn()

        # Case 1: missing 09:30 volume
        res_no_vol = session_compare.compare(
            "sh600519", "NQ", cached,
            lambda _s, _p: {"bars": [{"time": start, "value": 100.0, "volume": 0}, {"time": m1, "value": 101.0, "volume": 10}]},
            lambda *_: {}, lambda *_: {"bars": []},
        )
        self.assertIn("09:30", res_no_vol["message"])
        self.assertEqual(res_no_vol["points"], [])

        # Case 2: valid 09:30 base + intersection only (no forward-fill for m2 missing on overseas)
        domestic = {"bars": [
            {"time": start, "value": 100.0, "volume": 50},
            {"time": m1, "value": 102.0, "volume": 60},
            {"time": m2, "value": 103.0, "volume": 70},
            {"time": m3, "value": 104.0, "volume": 80},
        ]}
        # Overseas timestamps are UTC = clock - BJ
        utc_start = start - session_compare.BJ
        yahoo_payload = {
            "timestamp": [utc_start, utc_start + 120],
            "indicators": {"quote": [{"open": [200.0, 202.0], "close": [204.0, 206.0]}]},
        }
        with mock.patch.object(session_compare.time, "time", return_value=utc_start + 600):
            res_ok = session_compare.compare(
                "sh600519", "NQ", cached,
                lambda _s, _p: domestic,
                lambda *_: yahoo_payload,
                lambda *_: {"bars": []},
            )
        # m1 matches utc_start close (t+60 = start+60 = m1); m3 matches utc_start+120 close (t+60 = m3); m2 is skipped
        stamps = [pt[0] for pt in res_ok["points"]]
        self.assertEqual(stamps, ["09:30", "09:31", "09:33"])
        self.assertAlmostEqual(res_ok["points"][1][1], 2.0)
        self.assertAlmostEqual(res_ok["points"][1][2], 2.0)

    def test_etf_peers_matched_value_enforces_same_day_60s_rule(self):
        # Within 60s same day -> valid premium
        p, vt = etf_peers.matched_value(1.05, "2026-12-04 14:30:30", ("1.00", "2026-12-04 14:30:00"))
        self.assertAlmostEqual(p, 5.0)
        self.assertEqual(vt, "2026-12-04 14:30:00")
        # 61s gap -> rejected
        self.assertEqual(etf_peers.matched_value(1.05, "2026-12-04 14:31:01", ("1.00", "2026-12-04 14:30:00")), (None, None))
        # Cross-day -> rejected
        self.assertEqual(etf_peers.matched_value(1.05, "2026-12-04 09:30:00", ("1.00", "2026-12-03 15:00:00")), (None, None))
        # Non-positive IOPV -> rejected
        self.assertEqual(etf_peers.matched_value(1.05, "2026-12-04 14:30:00", ("0", "2026-12-04 14:30:00")), (None, None))

    def test_numeric_validators_reject_booleans(self):
        self.assertFalse(industry_strength._finite(True))
        self.assertFalse(industry_strength._finite(False))
        self.assertTrue(industry_strength._finite(0))
        self.assertFalse(session_compare.valid(True))
        self.assertFalse(session_compare.valid(False))
        self.assertTrue(session_compare.valid(1.0))


if __name__ == "__main__":
    unittest.main()
