"""Local portfolio routes. Keep initialization isolated from the main board."""

from datetime import datetime

from portfolio_ledger import Ledger


def read(path, *, get_quotes, http_get, yahoo_chart):
    if path in ("/api/portfolio/review", "/api/portfolio/exposure") or path.startswith(("/api/portfolio/review/", "/api/portfolio/exposure/")):
        from portfolio_ledger import BEIJING
        from portfolio_review import compare
        from portfolio_exposure import reports
        now = datetime.now(BEIJING)
        ledger = Ledger()
        data = ledger._capture()
        if data["preferences"].get("privacy"):
            return {"privacy": True}
        if path.startswith("/api/portfolio/exposure"):
            extra = path.split("/")[4:]
            if len(extra) > 15 or any(len(c) != 6 or not c.isascii() or not c.isdigit() for c in extra):
                raise ValueError("一次最多补充 15 个六位基金代码")
            return reports(ledger._snapshot(data, now=now, cutoff=now.date()), http_get, now.date(), extra)
        dates = path.split("/")[4:]
        if len(dates) not in (0, 2):
            raise ValueError("需要起止日期")
        return compare(ledger, data, now, *dates)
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
        ledger.process_subscriptions(now.replace(tzinfo=None), http_get)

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
    if resource not in ("holdings", "subscriptions", "transactions", "calibrations", "targets", "dca", "preferences", "import"):
        raise KeyError(path)
    return Ledger().mutate(resource, payload)
