"""Local portfolio routes. Keep initialization isolated from the main board."""

from datetime import datetime

from portfolio_ledger import Ledger


def read(path, *, get_quotes, http_get, yahoo_chart):
    if path in ("/api/portfolio", "/api/portfolio/"):
        return Ledger().snapshot()
    if path == "/api/portfolio/export":
        return Ledger().export()
    if path in ("/api/portfolio/series", "/api/portfolio/series/tail"):
        from portfolio_ledger import BEIJING
        from portfolio_series import history
        return history(Ledger(), datetime.now(BEIJING), tail=path.endswith("/tail"))
    if path in ("/api/portfolio/valuations", "/api/portfolio/snapshot"):
        from portfolio_market import BJ, valuations
        from portfolio_qdii import estimate
        ledger = Ledger()

        def fetch(holdings, now=None):
            return valuations(
                [holding for holding in holdings if holding["shares"] > 0],
                get_quotes=get_quotes, http_get=http_get, db_path=ledger.path,
                special_estimate=lambda code, confirmed, now: estimate(
                    code, confirmed, now, chart=yahoo_chart),
                now=now,
            )

        if path == "/api/portfolio/valuations":
            return fetch(ledger.snapshot()["holdings"])

        from portfolio_snapshot import summarize
        from portfolio_series import record
        now = datetime.now(BJ)

        def value(snapshot, data):
            market = fetch(snapshot["holdings"], now=now)["valuations"]
            summary = summarize(ledger, snapshot["holdings"], data, market)
            return {
                "valuedAt": now.isoformat(timespec="milliseconds"),
                "valuations": market,
                "summary": summary,
                "series": record(ledger, now, snapshot, market),
            }

        return ledger.valuation_snapshot(now=now, value=value)
    raise KeyError(path)


def write(path, payload):
    resource = path.removeprefix("/api/portfolio/")
    if resource == "reconcile":
        from portfolio_reconcile import reconcile
        return reconcile(Ledger(), payload)
    if resource not in ("holdings", "transactions", "calibrations", "targets", "dca", "preferences", "import"):
        raise KeyError(path)
    return Ledger().mutate(resource, payload)
