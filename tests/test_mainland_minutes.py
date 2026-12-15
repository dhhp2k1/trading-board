import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def stamp(hm):
    return server.bj_ts("2026-12-15 " + hm)


def sample(t, source="新浪"):
    return {"source": source, "type": "candle", "bars": [
        dict(time=stamp(t), open=10, high=11, low=9, close=10, volume=20)]}


class MinuteTests(unittest.TestCase):
    def setUp(self):
        for attr in ("sina_minutes", "em_kline", "yahoo_kline"):
            mock = patch.object(server, attr, side_effect=ConnectionError("offline"))
            setattr(self, attr, mock.start())
            self.addCleanup(mock.stop)

    def read(self, period="m1", at="14:40"):
        with patch("server.time.time", return_value=stamp(at) - server.BJ_OFF):
            return server.kline("sh600519", period)

    def test_late_success_switches_and_recovers(self):
        for p in ("m1", "m5"):
            self.sina_minutes.side_effect = [sample("14:25"), TimeoutError(), sample("14:40")]
            self.em_kline.side_effect = [sample("14:40", "东方财富")] * 2
            self.assertEqual(self.read(p)["source"], "东方财富")
            self.assertEqual(self.read(p)["source"], "东方财富")
            self.assertEqual(self.read(p)["source"], "新浪")
        self.yahoo_kline.assert_not_called()

    def test_best_stale_is_flagged(self):
        self.sina_minutes.side_effect = [sample("14:25")]
        self.em_kline.side_effect = [sample("14:20", "东方财富")]
        self.yahoo_kline.side_effect = [sample("14:15", "雅虎")]
        result = self.read("m5")
        self.assertIn("滞后", result["minuteWarning"])
        self.assertEqual(result["source"], "新浪")

    def test_session_boundaries(self):
        for now, last in [("12:30","11:30"), ("13:01","11:30"), ("15:45","15:00"),
                          ("14:42","14:45")]:
            self.sina_minutes.side_effect = [sample(last)]
            self.assertNotIn("minuteWarning", self.read("m5", now))
        self.sina_minutes.side_effect = [sample("11:30"), sample("14:55")]
        self.assertIn("minuteWarning", self.read("m5", "13:15"))
        self.assertIn("minuteWarning", self.read("m5", "15:45"))

    def test_invalid_and_future_never_win(self):
        bad = sample("14:40")
        bad["bars"][0]["low"] = 12
        self.sina_minutes.side_effect = [bad, sample("15:00")]
        self.yahoo_kline.side_effect = [sample("14:40", "雅虎"), TimeoutError()]
        self.assertEqual(self.read()["source"], "雅虎")
        with self.assertRaises(ValueError):
            self.read()

    def test_zero_volume_close_snapshot_cannot_replace_trade(self):
        snapshot = sample("15:00", "雅虎")
        snapshot["bars"][0]["volume"] = 0
        self.sina_minutes.side_effect = [sample("14:55")]
        self.yahoo_kline.side_effect = [snapshot]
        result = self.read("m5", "15:45")
        self.assertEqual(result["source"], "新浪")
        self.assertIn("minuteWarning", result)


class ProviderTests(unittest.TestCase):
    def test_sina_fields(self):
        row = dict(day="2026-12-15 15:00:00", open="10", close="11", low="9", high="12", volume="80493")
        with patch("server.http_get", return_value=json.dumps([row])) as http:
            bar = server.sina_minutes("sh600519", "m5")["bars"][0]
            self.assertIn("scale=5&", http.call_args.args[0])
            self.assertEqual(bar, dict(time=stamp("15:00"), open=10, close=11, low=9, high=12, volume=804.93))

    def test_yahoo_snapshot_is_not_a_bar(self):
        t = stamp("14:25") - server.BJ_OFF
        q = {k: [10, 11] for k in ("open", "close", "low", "high")}
        q["volume"] = [9700, 0]
        raw = {"timestamp": [t, t + 28], "meta": {}, "indicators": {"quote": [q]}}
        with patch("server.yahoo_chart", return_value=raw):
            for p in ("m1", "m5"):
                bars = server.yahoo_kline("600519.SS", p)["bars"]
                self.assertEqual([b["volume"] for b in bars], [97])
                self.assertEqual(len(server.yahoo_kline("AAPL", p)["bars"]), 2)
