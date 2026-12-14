"""One actual intraday portfolio observation per Beijing trading minute."""

import hashlib
import json
import logging
import sqlite3
import zlib
from contextlib import closing
from decimal import localcontext
from uuid import uuid4

from portfolio_ledger import BEIJING, ZERO, dump, public
from quote_provider import HOLIDAYS


def _trading_minute(now):
    minute = now.hour * 60 + now.minute
    return (now.weekday() < 5 and now.date().isoformat() not in HOLIDAYS.get("CN", {})
            and (570 <= minute <= 690 or 780 <= minute <= 900))


def _status(quote, now, at, last_stamp):
    if not quote or quote.get("marketValue") is None:
        return "missing"
    if quote.get("fallback"):
        return "fallback"
    if quote.get("incomplete") or quote.get("partial"):
        return "incomplete"
    if quote.get("delayed"):
        return "delayed"
    stamp = quote.get("asOf")
    limit = 60_000 if quote.get("method") == "market" else 180_000
    # Freeze age at the session boundary during the 11:30 and 15:00 sampling minutes.
    mark = at // 60_000 * 60_000 if now.hour * 60 + now.minute in (690, 900) else at
    if (quote.get("stale") or type(stamp) not in (int, float)
            or not max(last_stamp, mark - limit) <= stamp <= at + 30_000
            or quote.get("date") != now.date().isoformat()):
        return "stale"
    return quote.get("status") or "unknown"


def _point(now, holdings, market, watermarks):
    at = int(now.timestamp() * 1000)
    items, keys, periods = [], [], set()
    cost = covered_cost = value = ZERO
    for holding in holdings:
        identifier = holding["id"]
        record = market.get(identifier, {})
        quote = record.get("intraday") or {}
        method = quote.get("method")
        status = _status(quote, now, at, watermarks.get(identifier, 0))
        valid = status in ("live", "estimated", "closed")
        cost += holding["totalCost"]
        if valid:
            keys.append((identifier, method))
            value += quote["marketValue"]
            covered_cost += holding["totalCost"]
            watermarks[identifier] = quote["asOf"]
        comparable = valid and quote.get("periodComparable")
        if comparable:
            periods.add((quote["periodStartDate"], quote["periodEndDate"]))
        items.append({
            **{name: holding.get(name) for name in ("id", "code", "name", "channel", "account")},
            "underlying": record.get("underlying") or holding.get("underlying"),
            "method": method, "status": status, "asOf": quote.get("asOf"), "valid": valid,
            "price": quote.get("price") if valid else None,
            "marketValue": quote.get("marketValue") if valid else None,
            "periodReason": quote.get("periodReason") if valid else status,
            **{key: quote.get(key) if comparable else None for key in (
                "periodPnl", "periodStartValue", "periodStartDate", "periodEndDate",
            )},
        })
    complete = len(items) == len(keys)
    aligned = len(periods) == 1 and all(item["periodPnl"] is not None for item in items)
    start, end = periods.pop() if aligned else (None, None)
    return public({
        "at": at, "complete": complete, "marketValue": value if complete else None,
        "coveredValue": value if keys else None,
        "coverageKey": hashlib.sha256(dump(sorted(keys)).encode()).hexdigest()[:20] if keys else None,
        "covered": len(keys), "total": len(items), "coverageRatio": covered_cost / cost if cost else None,
        "estimated": sum(item["status"] == "estimated" for item in items),
        "periodStartDate": start, "periodEndDate": end,
        "periodStartValue": sum(i["periodStartValue"] for i in items) if aligned else None,
        "periodPnl": sum(i["periodPnl"] for i in items) if aligned else None,
        "items": items,
    })


def _settings(connection):
    settings = {key: json.loads(value) for key, value in connection.execute(
        "SELECT name, value FROM portfolio_settings WHERE name IN ('revision','preferences')"
    )}
    return settings.get("revision", 0), settings.get("preferences", {}).get("privacy", False)


def record(ledger, now, snapshot, market):
    """Do not hold a ledger lock during network I/O, or fail valuations on a cache error."""
    now = now.astimezone(BEIJING)
    day = now.date().isoformat()
    marker = {"date": day, "fingerprint": None, "at": None}
    holdings = [h for h in snapshot["holdings"] if h["shares"] > 0]
    if not holdings or snapshot["preferences"].get("privacy"):
        return marker
    try:
        with closing(ledger._connect()) as connection, connection, localcontext() as context:
            context.prec = 100
            connection.execute("PRAGMA busy_timeout = 150")
            connection.execute("BEGIN IMMEDIATE")
            revision, private = _settings(connection)
            if private or revision != snapshot["revision"]:
                return marker
            last = connection.execute(
                "SELECT day, fingerprint, at, payload FROM portfolio_series ORDER BY minute DESC LIMIT 1"
            ).fetchone()
            if last and last[0] > day:
                return marker
            if last and last[0] < day:
                connection.execute("DELETE FROM portfolio_series")
                last = None
            if last:
                marker.update(fingerprint=last[1], at=last[2])
            if not _trading_minute(now) or (last and last[2] >= int(now.timestamp() * 1000)):
                return marker
            # Keep source-time watermarks across missing ticks, including after restart.
            watermarks = json.loads(zlib.decompress(last[3]))[1] if last else {}
            point = _point(now, holdings, market, watermarks)
            fingerprint = last[1] if last else uuid4().hex
            point["fingerprint"] = fingerprint
            compressed = zlib.compress(dump([point, watermarks]).encode(), level=1)
            connection.execute(
                "INSERT OR REPLACE INTO portfolio_series VALUES (?, ?, ?, ?, ?)",
                (point["at"] // 60_000, day, fingerprint, point["at"], compressed),
            )
            return {**marker, "at": point["at"], "fingerprint": fingerprint}
    except (sqlite3.Error, ValueError, zlib.error, ArithmeticError):
        logging.getLogger(__name__).warning("组合分时采样未保存")
        return {**marker, "error": "组合分时采样未保存"}


def history(ledger, now, *, tail=False):
    day = now.astimezone(BEIJING).date().isoformat()
    with closing(ledger._connect()) as connection, connection:
        connection.execute("BEGIN")
        revision, private = _settings(connection)
        rows = []
        count = 0
        if not private:
            count = connection.execute(
                "SELECT COUNT(*) FROM portfolio_series WHERE day = ?", (day,)
            ).fetchone()[0]
            rows = connection.execute(
                "SELECT fingerprint, payload FROM portfolio_series WHERE day = ? ORDER BY minute DESC LIMIT ?",
                (day, 2 if tail else count),
            ).fetchall()
    # Decompression and decoding should not block another ledger write.
    return {
        "date": day, "revision": revision, "privacy": private, "count": count,
        "fingerprint": rows[0][0] if rows else None,
        "points": [json.loads(zlib.decompress(payload))[0] for _, payload in reversed(rows)],
    }
