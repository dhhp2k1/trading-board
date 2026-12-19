"""Run from repository root with Node playwright-core and Edge available."""
import os
import subprocess
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as appdata:
    os.environ["APPDATA"] = appdata
    import server
    import portfolio_api
    import portfolio_ledger
    from datetime import datetime

    class FixedDate(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 17, 10, tzinfo=tz)

    portfolio_api.datetime = FixedDate
    portfolio_ledger.beijing_now = FixedDate.now
    from portfolio_ledger import Ledger

    Ledger().mutate("transactions", dict(
        asset=dict(id="h", name="隔离测试基金", account="账户甲", code="018147", channel="场外"),
        action="买入", date="2025-12-16", price=1.25, shares=800))
    server.get_quotes = lambda *a, **kw: {}
    server.http_get = lambda *a, **kw: '{"Data":{"LSJZList":[{"FSRQ":"2026-12-16","DWJZ":"1.25","SGZT":"开放申购"}]}}'
    server.yahoo_chart = lambda *a, **kw: {}
    with ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
        server.PORT = http.server_port
        threading.Thread(target=http.serve_forever, daemon=True).start()
        try:
            subprocess.run(["node", str(Path(__file__).with_suffix(".cjs")), str(server.PORT),
                            sys.argv[1]], check=True)
        finally:
            http.shutdown()
