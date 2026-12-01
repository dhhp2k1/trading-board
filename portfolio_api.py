"""Local portfolio routes. Keep initialization isolated from the main board."""

from portfolio_ledger import Ledger


def read(path, *, get_quotes, http_get, yahoo_chart):
    if path in ("/api/portfolio", "/api/portfolio/"):
        return Ledger().snapshot()
    if path == "/api/portfolio/export":
        return Ledger().export()
    if path == "/api/portfolio/valuations":
        from portfolio_market import valuations
        from portfolio_qdii import estimate
        ledger = Ledger()
        holdings = [holding for holding in ledger.snapshot()["holdings"] if holding["shares"] > 0]
        return valuations(
            holdings, get_quotes=get_quotes, http_get=http_get, db_path=ledger.path,
            special_estimate=lambda code, confirmed, now: estimate(
                code, confirmed, now, chart=yahoo_chart),
        )
    raise KeyError(path)


def write(path, payload):
    resource = path.removeprefix("/api/portfolio/")
    if resource not in ("transactions", "calibrations", "targets", "dca", "preferences", "import"):
        raise KeyError(path)
    return Ledger().mutate(resource, payload)
