"""验证发版清单校验与自动更新器的版本递增、校验和回滚不变量。"""
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

import release  # noqa: E402
import updater  # noqa: E402


class ReleaseAndUpdaterTests(unittest.TestCase):
    def setUp(self):
        with updater._lock:
            updater._state.update(status="idle", message="", latest=None, checked_at=0, progress=0)

    def test_release_parse_and_generate_blocks_non_incrementing_version(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "server.py").write_text(
                'VERSION = "0.8.40"\nCHANNEL = "next"\nBUILD = "2026-12-06 00:00"\n',
                encoding="utf-8",
            )
            (root / "requirements.txt").write_text("pywebview\n", encoding="utf-8")
            (root / "version.json").write_text(
                json.dumps({"version": "0.8.40", "channel": "next", "files": {}}),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                release.generate_manifest("same version", root=str(root), allow_branch_mismatch=True)

            manifest = release.generate_manifest(
                "allow same", root=str(root), allow_branch_mismatch=True, allow_same_version=True
            )
            self.assertEqual(manifest["version"], "0.8.40")
            self.assertEqual(manifest["channel"], "next")
            self.assertIn("server.py", manifest["files"])
            version, channel, count = release.verify_release(root=str(root), check_branch=False)
            self.assertEqual((version, channel, count), ("0.8.40", "next", 2))

            (root / "server.py").write_text(
                'VERSION = "0.8.41"\nCHANNEL = "next"\nBUILD = "2026-12-06 00:01"\n',
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                release.verify_release(root=str(root), check_branch=False)

    def test_updater_check_and_start_update_rejects_downgrade_and_channel_mismatch(self):
        manifest = {
            "version": "0.8.40",
            "channel": "next",
            "build": "2026-12-03 14:01",
            "notes": "same",
            "files": {},
        }
        with mock.patch.object(updater, "fetch_manifest", return_value=manifest):
            res = updater.check("0.8.40", "next", "next", force=True)
            self.assertFalse(res["available"])
            res_switch = updater.check("0.8.40", "main", "next", force=True)
            self.assertTrue(res_switch["available"])
            with self.assertRaises(ValueError):
                updater.start_update(["python", "server.py"], "0.8.40", "next", "next", "0.8.40")
            with self.assertRaises(ValueError):
                updater.start_update(["python", "server.py"], "0.8.40", "next", "invalid", "0.8.40")

    def test_updater_apply_rejects_bad_sha_and_rolls_back_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "server.py"
            target.write_text("old-server", encoding="utf-8")
            (root / "version.json").write_text('{"version":"0.8.40"}', encoding="utf-8")

            good_bytes = b"new-server-bytes"
            good_sha = hashlib.sha256(good_bytes).hexdigest()
            manifest = {
                "version": "0.8.41",
                "channel": "next",
                "build": "2026-12-07 00:00",
                "files": {
                    "server.py": good_sha,
                    "broken.py": "0" * 64,
                },
            }

            def fake_download(branch, ref, path, sha):
                if path == "server.py":
                    return good_bytes
                raise RuntimeError("checksum mismatch")

            with mock.patch.object(updater, "ROOT", str(root)), mock.patch.object(
                updater, "_download_file", side_effect=fake_download
            ):
                updater._apply(manifest, [sys.executable, "server.py"])

            self.assertEqual(target.read_text(encoding="utf-8"), "old-server")
            self.assertEqual(updater.status()["status"], "error")

            # Also verify rollback if failure happens after replacing first file
            manifest_post = {
                "version": "0.8.41",
                "channel": "next",
                "build": "2026-12-07 00:00",
                "requirements_changed": True,
                "files": {"server.py": good_sha},
            }
            with mock.patch.object(updater, "ROOT", str(root)), mock.patch.object(
                updater, "_download_file", return_value=good_bytes
            ), mock.patch.object(updater.subprocess, "run", side_effect=OSError("pip failed")):
                updater._apply(manifest_post, [sys.executable, "server.py"])

            self.assertEqual(target.read_text(encoding="utf-8"), "old-server")
            self.assertEqual(json.loads((root / "version.json").read_text(encoding="utf-8"))["version"], "0.8.40")


if __name__ == "__main__":
    unittest.main()
