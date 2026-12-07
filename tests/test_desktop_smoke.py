"""验证 desktop.py 窗口状态持久化与颜色转换纯逻辑（不拉起原生 GUI 窗口）。"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import desktop  # noqa: E402


class DesktopSmokeTests(unittest.TestCase):
    def test_colorref_packing(self):
        self.assertEqual(desktop.colorref((0x12, 0x34, 0x56)), 0x563412)
        self.assertEqual(desktop.colorref(desktop.TEXT_RGB), 0x28A0FF)

    def test_load_state_clamps_minimums_and_resets_offscreen_position(self):
        with tempfile.TemporaryDirectory() as tmp:
            sf = Path(tmp) / "window.json"
            sf.write_text(json.dumps({"width": 50, "height": 80, "x": 5000, "y": 300, "maximized": True}), encoding="utf-8")
            with mock.patch.object(desktop, "STATE_FILE", str(sf)), \
                 mock.patch.object(desktop, "on_screen", return_value=False):
                state = desktop.load_state()
            self.assertEqual(state["width"], desktop.MIN_W)
            self.assertEqual(state["height"], desktop.MIN_H)
            self.assertIsNone(state["x"])
            self.assertIsNone(state["y"])
            self.assertTrue(state["maximized"])

    def test_load_state_handles_corrupt_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            sf = Path(tmp) / "window.json"
            sf.write_text("{broken", encoding="utf-8")
            with mock.patch.object(desktop, "STATE_FILE", str(sf)):
                state = desktop.load_state()
            self.assertEqual(state["width"], desktop.DEFAULT_W)
            self.assertEqual(state["height"], desktop.DEFAULT_H)
            self.assertFalse(state["maximized"])


if __name__ == "__main__":
    unittest.main()
