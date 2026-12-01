import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

import alpaca_credentials
import portfolio_qdii
import session_compare


class AlpacaCredentialTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.path = self.root / "TradingBoard" / "alpaca.dpapi.json"
        self.env = {"APPDATA": str(self.root), "APCA_API_KEY_ID": "", "APCA_API_SECRET_KEY": ""}
        env = patch.dict(os.environ, self.env)
        cache = patch.object(alpaca_credentials, "_cached", None)
        env.start()
        cache.start()
        self.addCleanup(env.stop)
        self.addCleanup(cache.stop)

    def test_complete_environment_pair_bypasses_file(self):
        with patch.dict(os.environ, {"APCA_API_KEY_ID": "external-key", "APCA_API_SECRET_KEY": "external-secret"}):
            with patch("alpaca_credentials.Path.open") as opened:
                self.assertEqual(alpaca_credentials.read(), ("external-key", "external-secret"))
        opened.assert_not_called()

    def test_optional_missing_and_invalid_files_never_mix_pairs(self):
        with patch("alpaca_credentials.sys.platform", "win32"):
            self.assertIsNone(alpaca_credentials.read())
            self.path.parent.mkdir()
            self.path.write_text("{", encoding="ascii")
            self.assertIsNone(alpaca_credentials.read())
            self.path.write_text(json.dumps({"version": 1, "key": "one", "secret": "two"}), encoding="ascii")
            with patch("alpaca_credentials._unprotect", side_effect=["file-key", None]):
                with patch.dict(os.environ, {"APCA_API_SECRET_KEY": "external-secret"}):
                    self.assertIsNone(alpaca_credentials.read())

    def test_both_quote_clients_use_the_shared_reader(self):
        with patch("alpaca_credentials.read", return_value=None) as read:
            with patch("portfolio_qdii.urlopen") as quotes, patch("session_compare.urllib.request.urlopen") as bars:
                self.assertEqual(portfolio_qdii.overnight_quotes(None), ({}, "unconfigured"))
                with self.assertRaises(ValueError):
                    session_compare.overnight("NVDA", 0)
        self.assertEqual(read.call_count, 2)
        quotes.assert_not_called()
        bars.assert_not_called()

    @skipUnless(sys.platform == "win32", "requires Windows DPAPI")
    def test_windows_configure_and_rotate_with_dpapi_and_fake_secure_input(self):
        script = Path(__file__).resolve().parents[1] / "tools" / "configure_alpaca.ps1"
        power_shell = Path(os.environ["SystemRoot"]) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
        harness = r"""
function Read-Host {
    param([string]$Prompt, [switch]$AsSecureString)
    if (!$AsSecureString) { throw 'Input must be masked.' }
    $fake = New-Object System.Security.SecureString
    $part = if ($Prompt -like '*Key ID') { 'key' } else { 'secret' }
    if ($env:TEST_ALPACA_FIXTURE -ne 'empty' -or $part -ne 'secret') {
        foreach ($ch in ("fixture-" + $env:TEST_ALPACA_FIXTURE + "-" + $part).ToCharArray()) {
            $fake.AppendChar($ch)
        }
    }
    return $fake
}
# Exercise the checked-out source with fake input and no execution-policy changes.
& ([scriptblock]::Create([IO.File]::ReadAllText($env:TEST_ALPACA_SCRIPT)))
"""
        child_env = {**os.environ, **self.env, "TEST_ALPACA_SCRIPT": str(script)}

        def configure(fixture):
            return subprocess.run(
                [power_shell, "-NoProfile", "-NonInteractive", "-Command", harness],
                env={**child_env, "TEST_ALPACA_FIXTURE": fixture}, capture_output=True,
                creationflags=subprocess.CREATE_NO_WINDOW, timeout=15, check=False,
            )

        for fixture in ("first", "second"):
            outcome = configure(fixture)
            self.assertEqual(outcome.returncode, 0, f"Test-only setup failed on {fixture} fixture")
            pair = (f"fixture-{fixture}-key", f"fixture-{fixture}-secret")
            for value in pair:
                self.assertNotIn(value.encode(), outcome.stdout + outcome.stderr + self.path.read_bytes())
            with patch.dict(os.environ, {"APCA_API_KEY_ID": "external-key-only"}):
                self.assertEqual(alpaca_credentials.read(), pair)
                self.assertEqual(os.getenv("APCA_API_SECRET_KEY"), "")
            self.assertEqual(alpaca_credentials.read(), pair)
            with patch("alpaca_credentials._unprotect") as unprotect:
                self.assertEqual(alpaca_credentials.read(), pair)
            unprotect.assert_not_called()
        saved = self.path.read_bytes()
        self.assertNotEqual(configure("empty").returncode, 0)
        self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])
        self.path.write_bytes(b'{"version":1,"key":"aa","secret":"bb"}')
        self.assertIsNone(alpaca_credentials.read())
