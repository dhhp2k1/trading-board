"""Read-only comparisons using exact dated marks and the captured ledger."""
from collections import Counter
from decimal import Decimal, localcontext

from portfolio_ledger import ZERO, day, public
from portfolio_market import _completed, _listed_etf, _listed_symbol, _read_cache, _rows


def history(asset, path, now):
    listed = asset["channel"] == "场内"
    key = "close:" + str(_listed_symbol(asset)) if listed else "nav:" + asset["code"]
    cached = _read_cache(path, key)[0] or {}
    rows = cached.get("rows" if listed else "navHistory", [])
    rows = _rows(rows, now)
    if listed and _listed_etf(_listed_symbol(asset)):
        rows = _completed(rows, now)
    return {d: Decimal(str(p)) for d, p in rows}


def compare(ledger, data, now, start=None, end=None):
    snapshot = ledger._snapshot(data, now=now, cutoff=now.date())
    assets = snapshot["holdings"]
    marks = {a["id"]: history(a, ledger.path, now) for a in assets}
    counts = Counter(d for a in assets if a["shares"] for d in marks[a["id"]])
    if not counts:
        counts.update(d for prices in marks.values() for d in prices)
    dates = sorted({d for prices in marks.values() for d in prices}, reverse=True)
    if not start:
        # Prefer a recent pair shared by most current holdings.
        recent = dates[:10]
        coverage = max((counts[d] for d in recent), default=0)
        best = [d for d in recent if counts[d] == coverage]
        if len(best) >= 2:
            best = [best[0], best[-1]]
        else:
            best = sorted(dates, key=lambda d: (counts[d], d), reverse=True)[:2]
        if len(best) < 2:
            return {"dates": dates, "revision": data["revision"], "rows": [], "excluded": []}
        start, end = sorted(best)
    if not day(start) < day(end) <= now.date():
        raise ValueError("请选择先后两个已结束的日期")
    result = {"start": start, "end": end, "dates": dates, "revision": data["revision"],
              "rows": [], "excluded": []}
    with localcontext() as ctx:
        ctx.prec = 100
        for asset in assets:
            key = asset["id"]
            prices = marks[key]
            lots, _ = ledger._replay(data, asset, cutoff=day(start))
            units = sum((lot["shares"] for lot in lots), ZERO)

            def interval(table):
                return [t for t in data[table].values()
                        if t["holdingId"] == key and start < t["date"] <= end]

            trades = interval("transactions")
            resets = interval("calibrations")
            if not (units or trades or resets):
                continue
            row = {k: asset.get(k) for k in ("id", "account", "name", "code", "channel")}
            reason = None
            if resets or any(t.get("archived") for t in trades):
                reason = "区间内有校准或归档"
            elif units and start not in prices:
                reason = "缺起点价格"
            elif end not in prices:
                reason = "缺终点价格"
            if reason:
                result["excluded"].append({**row, "reason": reason})
                continue
            price = prices[end]
            opening = units * prices.get(start, ZERO)
            frozen = units * price - opening
            decisions = []
            for t in sorted(trades, key=lambda t: (t["date"], t["sequence"]), reverse=True):
                direction = 1 if t["side"] == "buy" else -1
                delta = direction * (t["shares"] * price - t["amount"]) - t["fee"]
                decisions.append({**t, "delta": delta})
            impact = sum((t["delta"] for t in decisions), ZERO)
            result["rows"].append({**row, "opening": opening, "units": units,
                                   "price": price, "frozen": frozen, "actual": frozen + impact,
                                   "impact": impact, "trades": decisions})
    return public(result)
