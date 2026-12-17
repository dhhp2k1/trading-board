import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server

tencent = server.tencent_minutes


def stamp(hm):
    return server.bj_ts("2026-12-15 " + hm)


def sample(t, source="新浪"):
    return {"source": source, "type": "candle", "bars": [
        dict(time=stamp(t), open=10, high=11, low=9, close=10, volume=20)]}


class MinuteTests(unittest.TestCase):
    def setUp(self):
        for attr in ("sina_minutes", "em_kline", "tencent_minutes", "yahoo_kline"):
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

    def test_hourly_uses_session_anchors(self):
        for now, last in [("10:05", "10:30"), ("11:00", "11:30"), ("13:05", "14:00")]:
            self.sina_minutes.side_effect = [sample(last)]
            self.assertNotIn("minuteWarning", self.read("m60", now))
        self.sina_minutes.side_effect = [sample("10:30")]
        self.em_kline.side_effect = [sample("11:30", "东方财富")]
        result = self.read("m60", "10:55")
        self.assertEqual(result["source"], "东方财富")
        self.assertTrue(result["forming"])

    def test_tencent_completed_bar_beats_stale_and_forming(self):
        self.sina_minutes.side_effect = [sample("13:20")]
        rows = [["202612151330", "2.39", "2.393", "2.4", "2.38", "445553"],
                ["202612151335", "2.39", "2.4", "2.4", "2.38", "123"]]
        self.tencent_minutes.side_effect = tencent
        with patch("server.http_get", return_value=json.dumps({"data": {"sh600519": {"m5": rows}}})):
            result = self.read("m5", "13:33")
        self.assertEqual(result["source"], "腾讯")
        bar = result["bars"][-1]
        self.assertEqual((bar["time"], bar["close"], bar["volume"]), (stamp("13:30"), 2.393, 445553))

    def test_cached_regression_outage_and_recovery(self):
        key = ("k", "sz159915", "m1")
        with patch.object(server, "_cache", {}):
            good = server.cached(key, 0, lambda: sample("09:54"))
            for load in (lambda: sample("09:39", "雅虎"), lambda: self.read()):
                kept = server.cached(key, 0, load)
                self.assertEqual(kept["bars"], good["bars"])
                self.assertIn("滞后", kept["minuteWarning"])
            self.assertEqual(server.cached(key, 0, lambda: sample("09:55")), sample("09:55"))

    def test_hourly_cache_tracks_completed_prefix(self):
        key = ("k", "sh600519", "m60")
        previous, current = sample("10:30"), sample("11:30")
        current["bars"].insert(0, previous["bars"][0])
        with patch.object(server, "_cache", {}):
            server.cached(key, 0, lambda: previous)
            self.sina_minutes.side_effect = [current, current]
            live = server.cached(key, 0, lambda: self.read("m60", "10:55"))
            self.assertEqual(live, dict(current, forming=True))
            for forming, times in [(True, ["11:30"]), (True, ["09:30", "11:30"]), (False, ["09:30"])]:
                older = {"forming": forming, "bars": [sample(t)["bars"][0] for t in times]}
                kept = server.cached(key, 0, lambda: older)
                self.assertEqual(kept["bars"], live["bars"])
                self.assertIn("滞后", kept["minuteWarning"])
            done = server.cached(key, 0, lambda: self.read("m60", "11:30"))
            self.assertEqual(done, current)

    def test_positive_reopen_tick_and_multiminute_prefix(self):
        data = sample("13:00")
        data["bars"].insert(0, sample("11:30")["bars"][0])
        with patch("server.time.time", return_value=stamp("13:00") + 10 - server.BJ_OFF), \
                patch("server.tencent_kline", return_value=data):
            self.sina_minutes.side_effect = [data, data]
            for period in ("min", "m1", "m5"):
                with self.subTest(period=period):
                    result = server.kline("sh600519", period)
                    self.assertEqual(result["bars"], data["bars"][:1] if period == "m5" else data["bars"])
                    self.assertNotIn("minuteWarning", result)

    def test_invalid_session_reports_why_sources_were_skipped(self):
        for source in (self.sina_minutes, self.em_kline, self.tencent_minutes, self.yahoo_kline):
            source.side_effect = [sample("12:00")]
        with self.assertRaisesRegex(ValueError, "新浪.*交易时段"):
            self.read("m5", "13:01")

    def test_zero_auction_keeps_last_trade(self):
        for at, prior in [("09:30", "09:29"), ("15:00", "14:59")]:
            data = sample(at)
            data["bars"][0]["volume"] = 0
            previous = sample(prior)["bars"][0]
            if at == "09:30":
                previous["time"] = stamp("15:00") - 86400
            data["bars"].insert(0, previous)
            self.sina_minutes.side_effect = [data]
            result = self.read("m1", at)
            self.assertEqual(result["bars"], [previous])
            self.assertIn("minuteWarning", result)

    def test_stale_tencent_line_fails_over(self):
        self.em_kline.side_effect = [sample("14:40", "东方财富")]
        with patch("server.tencent_kline", return_value=sample("14:25", "腾讯")):
            self.assertEqual(self.read("min")["source"], "东方财富")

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
    def test_eastmoney_adjustment_matches_period_including_older_bars(self):
        for period, stamp_text, expected in (("m5", "2026-12-15 14:55", 0), ("week", "2026-12-15", 1)):
            payload = {"klines": [stamp_text + ",10,11,12,9,50"]}
            with patch("server.em_get", return_value=payload) as get:
                data = server.em_kline("sh600519", period, "20261215")
                self.assertEqual(get.call_args.args[1]["fqt"], expected)
                self.assertEqual(data["adjustment"], "前复权" if expected else "不复权")

    def test_tencent_regular_session_volume_and_average(self):
        rows = ["0930 10 2 2000", "1500 12 5 5600", "1530 12 6 6800"]
        raw = {"data": {"sh600519": {"data": [{"date":"20261215", "data":rows}]}}}
        with patch("server.http_get", return_value=json.dumps(raw)):
            bars = server.tencent_kline("sh600519", "min")["bars"]
        self.assertEqual([b["volume"] for b in bars], [2, 3])
        self.assertEqual(bars[-1]["avg"], 11.2)
        self.assertEqual(bars[-1]["time"], stamp("15:00"))

    def test_etf_qfq_keeps_history_and_restores_latest_precision(self):
        old = ["2026-12-14", 4, 4, 4, 4, 55]
        rounded = ["2026-12-15", 4.05, 4.07, 4.08, 4.05, 100]
        exact = ["2026-12-15", 4.05, 4.065, 4.08, 4.048, 100]
        payloads = [{"qfqday": [old, rounded]}, {"day": [exact]}]
        with patch("server.http_get", side_effect=[json.dumps({"data":{"sh510300": d}}) for d in payloads]):
            result = server.tencent_kline("sh510300", "day")
        self.assertEqual(result["adjustment"], "前复权")
        self.assertEqual([b["close"] for b in result["bars"]], [4, 4.065])
        self.assertEqual(result["bars"][-1]["low"], 4.048)

    def test_yahoo_daily_aggregation_avoids_duplicate_current_period(self):
        ts = [server.bj_ts("2026-12-" + day + " 09:30") - server.BJ_OFF for day in ("11", "14", "15")]
        q = dict(open=[9, 11, 13], close=[10, 12, 14], low=[8, 10, 12],
                 high=[11, 15, 14], volume=[100, 200, 300])
        raw = {"timestamp": ts, "meta":{"gmtoffset":server.BJ_OFF}, "indicators":{"quote":[q]}}
        with patch("server.yahoo_chart", return_value=raw):
            week = server.yahoo_kline("600519.SS", "week")["bars"]
            month = server.yahoo_kline("600519.SS", "month")["bars"]
        self.assertEqual(len(week), 2)
        self.assertEqual(week[-1], dict(time="2026-12-15", open=11, close=14, low=10, high=15, volume=5))
        self.assertEqual([b["volume"] for b in month], [6])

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
