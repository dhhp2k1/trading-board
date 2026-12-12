"""Coverage and comparable-period metrics for a captured portfolio revision."""

from collections import defaultdict
from decimal import Decimal, localcontext

from portfolio_ledger import ZERO, day


def _price(value):
    if type(value) not in (int, float, Decimal):
        return None
    price = Decimal(str(value))
    return price if price.is_finite() and price > 0 else None


def _metrics(ledger, data, holding, point, transactions, calibrations):
    price = _price(point.get("price"))
    end = point.get("date")
    baseline, start = point.get("previous"), point.get("previousDate")
    if point["method"] in ("etf-proxy", "public-estimate", "special-provider"):
        baseline, start = point.get("baselinePrice"), point.get("baselineDate")
    baseline = _price(baseline)
    metrics = {
        "marketValue": holding["shares"] * price if price else None,
        "changePct": None, "periodPnl": None, "periodStartValue": None,
        "periodStartDate": None, "periodEndDate": end,
        "periodComparable": False, "periodReason": "missingBaseline",
    }
    if point.get("fallback") or point.get("incomplete") or point.get("partial"):
        metrics["periodReason"] = "fallback" if point.get("fallback") else "incompleteEstimate"
        return metrics
    # Retain last known market value without attributing stale prices to current P&L.
    # Confirmed NAV and close-to-close returns describe their explicit historical dates.
    if point["method"] not in ("nav", "close"):
        if point.get("stale") or point.get("status") == "stale":
            metrics["periodReason"] = "stale"
            return metrics
        if point.get("delayed") or point.get("status") == "delayed":
            metrics["periodReason"] = "delayed"
            return metrics
    if not (price and baseline):
        return metrics

    dated_period = bool(start and end and start < end)
    # The exchange quote supplies previous close even when dated bars are missing.
    if point["method"] == "market" or dated_period:
        metrics["changePct"] = (price / baseline - 1) * 100
    if not dated_period:
        return metrics

    metrics["periodStartDate"] = start
    interval = [row for row in transactions if start < row["date"] <= end]
    if any(start < row["date"] <= end for row in calibrations) or any(
        row.get("archived") for row in interval
    ):
        metrics["periodReason"] = "ledgerDiscontinuity"
        return metrics
    opening_lots, _ = ledger._replay(data, holding, cutoff=day(start))
    opening_shares = sum((lot["shares"] for lot in opening_lots), ZERO)
    closing_shares, net_buys = opening_shares, ZERO
    for row in interval:
        if row["side"] == "buy":
            closing_shares += row["shares"]
            net_buys += row["amount"] + row["fee"]
        else:
            closing_shares -= row["shares"]
            net_buys -= row["amount"] - row["fee"]
    if not opening_shares and not interval:
        metrics["periodReason"] = "noExposure"
        return metrics
    opening_value = opening_shares * baseline
    metrics.update(
        periodComparable=True, periodReason=None, periodStartValue=opening_value,
        periodPnl=closing_shares * price - opening_value - net_buys,
    )
    return metrics


def summarize(ledger, holdings, data, valuations):
    transactions, calibrations = defaultdict(list), defaultdict(list)
    for row in data["transactions"].values():
        transactions[row["holdingId"]].append(row)
    for row in data["calibrations"].values():
        calibrations[row["holdingId"]].append(row)
    active = [holding for holding in holdings if holding["shares"] > 0]

    with localcontext() as context:
        context.prec = 100
        return {
            basis: _basis_summary(ledger, active, data, valuations, basis, transactions, calibrations)
            for basis in ("intraday", "confirmed")
        }


def _basis_summary(ledger, active, data, valuations, basis, transactions, calibrations):
    covered_ids, fallback_ids, dates = [], [], set()
    cohorts = defaultdict(list)
    status_counts, status_costs = defaultdict(int), defaultdict(Decimal)
    market_value = covered_cost = comparable_cost = total_cost = ZERO
    for holding in active:
        identifier = holding["id"]
        point = valuations.get(identifier, {}).get(basis)
        cost = holding["totalCost"]
        total_cost += cost
        status = point.get("status") if point else None
        if not point or _price(point.get("price")) is None:
            status = "missing"
        elif not status:
            status = "fallback" if point.get("fallback") else "confirmed" if basis == "confirmed" else "unknown"
        status_counts[status] += 1
        status_costs[status] += cost
        if point is None:
            continue
        point.update(_metrics(ledger, data, holding, point,
                              transactions[identifier], calibrations[identifier]))
        if point["marketValue"] is not None:
            covered_ids.append(identifier)
            market_value += point["marketValue"]
            covered_cost += cost
            if point.get("date"):
                dates.add(point["date"])
            if point.get("fallback"):
                fallback_ids.append(identifier)
        if point["periodComparable"]:
            cohorts[point["periodStartDate"], point["periodEndDate"]].append(point)
            comparable_cost += cost

    periods = [
        {"startDate": start, "endDate": end, "count": len(points),
         "pnl": sum((point["periodPnl"] for point in points), ZERO)}
        for (start, end), points in sorted(cohorts.items())
    ]
    covered = set(covered_ids)
    return {
        "marketValue": market_value if covered_ids or not active else None,
        "coverage": {
            "covered": len(covered_ids), "total": len(active),
            "coveredCost": covered_cost, "totalCost": total_cost,
            "comparableCost": comparable_cost,
            "comparableRatio": comparable_cost / total_cost if total_cost > ZERO else None,
            "statusCounts": dict(status_counts), "statusCosts": dict(status_costs),
            "missingIds": [h["id"] for h in active if h["id"] not in covered],
            "fallbackIds": fallback_ids, "dates": sorted(dates),
        },
        "periodPnl": periods[0]["pnl"] if len(periods) == 1 else None,
        "periodComparable": sum(period["count"] for period in periods),
        "periods": periods,
    }
