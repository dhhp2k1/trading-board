import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from portfolio_ledger import Ledger
from server import Handler, PORT


class Request:
    def __init__(self, text):
        self.input = io.BytesIO(text)
        self.output = io.BytesIO()

    def makefile(self, mode, *_):
        return self.input if mode == "rb" else self.output

    def sendall(self, data):
        self.output.write(data)


class PortfolioApiTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.ledger = Ledger(Path(directory.name) / "portfolio.sqlite3")

    def call(self, method, path, payload=None, origin=None):
        body = json.dumps(payload).encode() if payload is not None else b""
        headers = [f"{method} {path} HTTP/1.0", f"Host: 127.0.0.1:{PORT}"]
        if origin:
            headers.append(f"Origin: {origin}")
        if payload is not None:
            headers.extend(("Content-Type: application/json", f"Content-Length: {len(body)}"))
        request = Request(("\r\n".join(headers) + "\r\n\r\n").encode() + body)
        with patch("portfolio_api.Ledger", return_value=self.ledger):
            Handler(request, ("127.0.0.1", 10001), None)
        head, content = request.output.getvalue().split(b"\r\n\r\n", 1)
        return int(head.split(b" ")[1]), json.loads(content)

    def test_round_trip_and_empty_market_snapshot(self):
        status, result = self.call("GET", "/api/portfolio")
        self.assertEqual(status, 200)
        self.assertEqual(result["holdings"], [])
        status, result = self.call("POST", "/api/portfolio/preferences", {"theme": "dark"})
        self.assertEqual(status, 200)
        self.assertEqual(result["preferences"]["theme"], "dark")
        status, result = self.call("GET", "/api/portfolio/export")
        self.assertEqual(status, 200)
        self.assertEqual(result["schemaVersion"], 1)
        self.assertEqual(result["preferences"]["theme"], "dark")
        self.assertEqual(self.call("GET", "/api/portfolio/valuations"), (200, {"valuations": {}}))

    def test_foreign_origins_cannot_read_or_write(self):
        for method, resource, payload in (
            ("GET", "/api/portfolio", None),
            ("POST", "/api/portfolio/preferences", {"theme": "dark"}),
        ):
            status, _ = self.call(method, resource, payload, origin="https://example.com")
            self.assertEqual(status, 403)
        self.assertFalse(self.ledger.path.exists())
