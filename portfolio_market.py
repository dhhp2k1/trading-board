"""Dated market inputs for the local portfolio tracker."""
import json
import os
import re
import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import closing
from datetime import date, datetime, time, timedelta, timezone
from threading import Lock
from time import monotonic

from etf_peers import catalog, number, positive

BJ = timezone(timedelta(hours=8))
CLOSE = time(15)
POOL = ThreadPoolExecutor(max_workers=20, thread_name_prefix="portfolio-market")
LOCK = Lock()
PENDING = {}
_DB_CACHE = {}
_DB_LOCK = Lock()
RETRY_SECONDS = 25
MARKET_SAVE_SECONDS = 60
HISTORY_WAIT_SECONDS = 2
SYMBOL = re.compile(r"(sh|sz|bj)\d{6}")
FUND = re.compile(r"\d{6}")
FUND_REFERER = "https://fundf10.eastmoney.com/"
NAV_HISTORY_LIMIT = 300
NAV_PAGE_SIZE = 20
NAV_WORKERS = 4
NAV_POOL = ThreadPoolExecutor(max_workers=NAV_WORKERS, thread_name_prefix="fund-nav")
NAV_PROVIDER_ERRORS = (OSError, ValueError, TypeError, AttributeError, OverflowError)
LINKS = {
    # 华夏沪深300ETF联接 2025 年年报及恒生科技 ETF 联接 2023 年中期报告。
    "000051": "sh510330", "005658": "sh510330", "022983": "sh510330",
    "013402": "sh513180", "013403": "sh513180",
    # 纳指科技及纳指100基金的目标 ETF。不同基金公司产品使用流动性稳定的同指数 ETF 代理。
    "017091": "sz159509", "017093": "sz159509", "019118": "sz159509",
    "270042": "sz159941", "006479": "sz159941", "021778": "sz159941",
    "019524": "sz159941", "040046": "sz159941", "539001": "sz159941",
    "016452": "sz159941", "016453": "sz159941", "019172": "sz159941",
    "019173": "sz159941", "022525": "sz159941",
    # 博时黄金 ETF 联接产品资料概要，目标为博时黄金 ETF。
    "002610": "sz159937", "002611": "sz159937", "021499": "sz159937",
    # 易方达沪深300ETF发起式联接 A 产品资料。
    "110020": "sh510310",
}
SPECIAL_ESTIMATES = {"018147", "539002"}


def _iso_day(value):
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError):
        return None


def _stamp(value):
    try:
        stamp = datetime.fromisoformat(value)
        return stamp.replace(tzinfo=BJ) if stamp.tzinfo is None else stamp.astimezone(BJ)
    except (TypeError, ValueError):
        return None


def _ensure_cache(path):
    key_path = os.path.abspath(str(path))
    exists = os.path.exists(key_path)
    with _DB_LOCK:
        bucket = _DB_CACHE.get(key_path)
        if bucket is not None and (exists or not bucket["inited"]):
            return bucket
        entries = {}
        if exists:
            with closing(sqlite3.connect(key_path, timeout=1)) as db, db:
                db.execute("PRAGMA journal_mode=WAL")
                db.execute("PRAGMA synchronous=NORMAL")
                db.execute("""
                    CREATE TABLE IF NOT EXISTS portfolio_source_cache (
                        key TEXT PRIMARY KEY, payload TEXT, observed REAL, attempted REAL
                    )
                """)
                for row in db.execute("SELECT key, payload, observed, attempted FROM portfolio_source_cache"):
                    try:
                        entries[row[0]] = (json.loads(row[1]) if row[1] else None, row[2], row[3])
                    except ValueError:
                        pass
        bucket = {"entries": entries, "inited": exists, "market_saved": {}}
        _DB_CACHE[key_path] = bucket
        return bucket


def _read_cache(path, key):
    bucket = _ensure_cache(path)
    with _DB_LOCK:
        hit = bucket["entries"].get(key)
    return hit if hit is not None else (None, 0, 0)


def _write_cache(path, key, value, observed, attempted):
    _flush_cache(path, {key: (value, observed, attempted)})


def _flush_cache(path, dirty):
    if not dirty:
        return
    key_path = os.path.abspath(str(path))
    bucket = _ensure_cache(key_path)
    rows = []
    with _DB_LOCK:
        for key, (value, observed, attempted) in dirty.items():
            current = bucket["entries"].get(key)
            if current and current[2] > attempted:
                continue
            bucket["entries"][key] = (value, observed, attempted)
            # Live prices stay current in RAM. Persist occasional restart checkpoints only.
            if key.startswith("market:"):
                saved = bucket["market_saved"].get(key)
                if saved is not None and 0 <= attempted - saved < MARKET_SAVE_SECONDS:
                    continue
                bucket["market_saved"][key] = attempted
            rows.append((key, json.dumps(value, ensure_ascii=False) if value else None, observed, attempted))
        if not rows:
            return
        bucket["inited"] = True
    with closing(sqlite3.connect(key_path, timeout=1)) as db, db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("""
            CREATE TABLE IF NOT EXISTS portfolio_source_cache (
                key TEXT PRIMARY KEY, payload TEXT, observed REAL, attempted REAL
            )
        """)
        db.executemany("""
            INSERT INTO portfolio_source_cache VALUES (?, ?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,
                observed=excluded.observed, attempted=excluded.attempted
        """, rows)


def _cache_order(value):
    return value.get("timestamp") or value.get("date") or ""


def _load(path, key, ttl, fetch, current, dirty=None, dirty_lock=None):
    try:
        stored, observed, attempted = _read_cache(path, key)
    except (OSError, ValueError, sqlite3.Error):
        stored, observed, attempted = None, 0, 0
    if stored and 0 <= current - observed < ttl:
        return stored, False
    if ttl and 0 <= current - attempted < RETRY_SECONDS:
        return stored, True
    try:
        value = fetch()
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        value = None
    if not ttl and (not value or value == stored):
        return stored, not value
    if value and (not stored or _cache_order(value) >= _cache_order(stored)):
        stored, observed = value, current
    else:
        value = None
    if dirty is not None:
        key_path = os.path.abspath(str(path))
        bucket = _ensure_cache(key_path)
        with _DB_LOCK:
            latest = bucket["entries"].get(key)
            if latest and latest[2] > current:
                return latest[0], True
            bucket["entries"][key] = (stored, observed, current)
        if dirty_lock is not None:
            with dirty_lock:
                dirty[key] = (stored, observed, current)
        else:
            dirty[key] = (stored, observed, current)
    else:
        try:
            _write_cache(path, key, stored, observed, current)
        except (OSError, sqlite3.Error):
            pass
    return stored, not value


def _enqueue(path, key, ttl, fetch, current, dirty=None, dirty_lock=None):
    identity = (str(path), key)
    with LOCK:
        future = PENDING.get(identity)
        if future is None:
            if len(PENDING) >= 128:
                return None
            future = POOL.submit(_load, path, key, ttl, fetch, current, dirty, dirty_lock)
            PENDING[identity] = future

    def forget(done):
        with LOCK:
            if PENDING.get(identity) is done:
                del PENDING[identity]

    future.add_done_callback(forget)
    return future


def _rows(items, now):
    upper = now.date().isoformat()
    rows = {}
    for day, price in items:
        if isinstance(price, bool):
            continue
        try:
            day, price = _iso_day(day), positive(price)
        except OverflowError:
            continue
        if day and price and day <= upper:
            rows[day] = price
    return sorted(rows.items())


def _nav_data(code, http_get, limit, *, page=1, timeout=3):
    url = f"https://api.fund.eastmoney.com/f10/lsjz?fundCode={code}&pageIndex={page}&pageSize={limit}"
    payload = json.loads(http_get(url, referer=FUND_REFERER, timeout=timeout))
    return payload.get("Data") or {}


def _nav_rows(data, now):
    entries = data.get("LSJZList") or []
    return _rows(((row.get("FSRQ"), row.get("DWJZ")) for row in entries
                  if isinstance(row, dict)), now)


def _nav_trend(code, http_get, now):
    text = http_get(f"https://fund.eastmoney.com/pingzhongdata/{code}.js",
                    referer="https://fund.eastmoney.com/", timeout=3)
    match = re.search(r"Data_netWorthTrend\s*=\s*(\[.*?\]);", text, re.DOTALL)
    if not match:
        return []
    entries = []
    for row in json.loads(match[1]):
        try:
            stamp = datetime.fromtimestamp(row["x"] / 1000, BJ)
        except (KeyError, OSError, OverflowError, TypeError, ValueError):
            continue
        entries.append((stamp.date().isoformat(), row.get("y")))
    return _rows(entries, now)


def _nav_history_page(code, http_get, now, page):
    try:
        data = _nav_data(code, http_get, NAV_PAGE_SIZE, page=page, timeout=5)
        entries = data.get("LSJZList")
        if isinstance(entries, list):
            return _nav_rows(data, now), len(entries) < NAV_PAGE_SIZE
    except NAV_PROVIDER_ERRORS:
        pass
    return None, False


def fund_nav_history(code, *, http_get, now=None):
    now = (now or datetime.now(BJ)).astimezone(BJ)
    cutoff = (now.date() - timedelta(days=365)).isoformat()
    first = NAV_POOL.submit(_nav_history_page, code, http_get, now, 1)
    trend = NAV_POOL.submit(_nav_trend, code, http_get, now)
    first_rows, last_page = first.result()
    try:
        rows = dict(trend.result())
    except NAV_PROVIDER_ERRORS:
        rows = {}
    if first_rows is None:
        # A second attempt for the newest rows reduces gaps at the current NAV.
        first_rows, last_page = NAV_POOL.submit(_nav_history_page, code, http_get, now, 1).result()
    recent = dict(first_rows or [])
    trend_rows = {day: price for day, price in rows.items() if day >= cutoff}
    trend_coverage = (now.date() - timedelta(days=351)).isoformat()
    full_trend = (len(trend_rows) >= 180 and min(trend_rows) <= trend_coverage
                  and (not recent or recent.keys() & trend_rows.keys()))
    if first_rows is not None and not last_page and not full_trend:
        max_pages = NAV_HISTORY_LIMIT // NAV_PAGE_SIZE
        for start in range(2, max_pages + 1, NAV_WORKERS):
            indexes = range(start, min(start + NAV_WORKERS, max_pages + 1))
            pending = [NAV_POOL.submit(_nav_history_page, code, http_get, now, page) for page in indexes]
            pages = [future.result() for future in pending]
            retries = {page: NAV_POOL.submit(_nav_history_page, code, http_get, now, page)
                       for page, (page_rows, _) in zip(indexes, pages) if page_rows is None}
            for page, (page_rows, page_end) in zip(indexes, pages):
                if page in retries:
                    page_rows, page_end = retries[page].result()
                if page_rows is None:
                    last_page = True
                    break
                for day, price in page_rows:
                    recent.setdefault(day, price)
                if page_end or (page_rows and page_rows[0][0] <= cutoff):
                    last_page = True
                    break
            if last_page:
                break
    # Only combine partial feeds where their dates overlap.
    rows = trend_rows if full_trend or not recent or recent.keys() & trend_rows.keys() else {}
    rows.update(recent)
    points = [[day, rows[day]] for day in sorted(rows) if day >= cutoff][-NAV_HISTORY_LIMIT:]
    if not points:
        raise OSError("Fund NAV history unavailable")
    return {"points": points, "source": "东方财富"}


def _nav_latest_meta(data, latest_day):
    entries = data.get("LSJZList") or []
    for row in entries:
        if not isinstance(row, dict) or _iso_day(row.get("FSRQ")) != latest_day:
            continue
        meta = {}
        raw_acc = row.get("LJJZ")
        acc_nav = None if isinstance(raw_acc, bool) else positive(raw_acc)
        if acc_nav:
            meta["accNav"] = acc_nav
        for field, key in (("SGZT", "purchaseStatus"), ("SHZT", "redeemStatus")):
            val = row.get(field)
            if isinstance(val, str) and val.strip():
                meta[key] = val.strip()
        return meta
    return {}


def _nav(code, http_get, now):
    nav_rows = []
    qdii = False
    lsjz_data = None
    try:
        lsjz_data = _nav_data(code, http_get, 8)
        qdii = lsjz_data.get("FundType") == "007"
        nav_rows = _nav_rows(lsjz_data, now)
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    if not nav_rows:
        nav_rows = _nav_trend(code, http_get, now)
    if not nav_rows:
        return None
    day, price = nav_rows[-1]
    extra_meta = _nav_latest_meta(lsjz_data, day) if lsjz_data else {}
    return _quote(price, nav_rows[-2][1] if len(nav_rows) > 1 else None, day, None,
                  "天天基金单位净值", "nav", qdii=qdii,
                  navHistory=[[day, price] for day, price in nav_rows[-8:]],
                  **extra_meta)


def _public_estimate(code, http_get, now):
    text = http_get(f"https://fundgz.1234567.com.cn/js/{code}.js",
                    referer="https://fund.eastmoney.com/", timeout=3)
    match = re.fullmatch(r"\s*jsonpgz\((.*)\)\s*;?\s*", text, re.DOTALL)
    if not match or not match[1].strip():
        return None
    row = json.loads(match[1])
    stamp = _stamp(row.get("gztime"))
    price, baseline = positive(row.get("gsz")), positive(row.get("dwjz"))
    baseline_day = _iso_day(row.get("jzrq"))
    if (str(row.get("fundcode")) == code and stamp and stamp <= now and
            price and baseline and baseline_day and baseline_day < stamp.date().isoformat()):
        return _quote(price, baseline, stamp.date().isoformat(), stamp.isoformat(sep=" "),
                      "天天基金净值估算", "public-estimate", baselineDate=baseline_day, baselinePrice=baseline)
    return None


def _close_rows(symbol, http_get, now):
    try:
        url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},day,,,64,"
        payload = json.loads(http_get(url, timeout=3))
        bars = ((payload.get("data") or {}).get(symbol) or {}).get("day") or []
        rows = _completed(_rows(((r[0], r[2]) for r in bars if len(r) >= 3), now), now)
        if rows:
            return {"date": rows[-1][0], "rows": rows, "source": "腾讯不复权收盘价"}
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    srv = sys.modules.get("server")
    breaker = getattr(srv, "_em_breaker", None)
    if breaker is not None and breaker.is_open("eastmoney"):
        return None
    sid = f"{1 if symbol.startswith('sh') else 0}.{symbol[2:]}"
    url = ("https://push2his.eastmoney.com/api/qt/stock/kline/get?"
           f"secid={sid}&klt=101&fqt=0&end=20500101&lmt=64&fields1=f1,f2,f3&fields2=f51,f52,f53")
    try:
        payload = json.loads(http_get(url, referer="https://quote.eastmoney.com/", timeout=3))
        if breaker is not None:
            breaker.record_success("eastmoney")
    except OSError:
        if breaker is not None:
            breaker.record_failure("eastmoney", cooldown=60.0)
        raise
    bars = ((payload.get("data") or {}).get("klines") or [])
    rows = _completed(_rows(((r[0], r[2]) for row in bars if len(r := row.split(",")) >= 3), now), now)
    return {"date": rows[-1][0], "rows": rows, "source": "东方财富不复权收盘价"} if rows else None


def _quote(price, previous, day, stamp, source, method, **extra):
    return {"price": price, "previous": previous, "date": day, "timestamp": stamp,
            "source": source, "method": method, **extra}


def _market_quote(raw, now):
    if "asOf" in raw:
        try:
            stamp = datetime.fromtimestamp(raw["asOf"] / 1000, BJ)
        except (TypeError, ValueError, OSError, OverflowError):
            return None
    else:
        stamp = _stamp(raw.get("time"))
    price, previous = positive(raw.get("price")), positive(raw.get("prevClose"))
    if (not stamp or stamp > now + timedelta(seconds=30) or not price or stamp.time() < time(9, 30) or
            ("open" in raw and not positive(raw["open"]))):
        return None
    valued = _stamp(raw.get("valuationTime"))
    iopv, iopv_source = positive(raw.get("iopv")), "集思录"
    if not valued and iopv and raw.get("source") == "腾讯":
        valued, iopv_source = stamp, "腾讯 IOPV"
    if not valued or valued > now + timedelta(seconds=30) or abs((stamp - valued).total_seconds()) > 60:
        iopv = None
    bid, ask = positive(raw.get("bid")), positive(raw.get("ask"))
    amount = number(raw.get("amount"))
    # Preserve explicit no-trade evidence with the cached tick. Missing fields are unknown.
    no_trade = ("open" not in raw and price == previous and amount == 0
                and number(raw.get("volume")) == 0)
    spread = 20000 * (ask - bid) / (ask + bid) if bid and ask and ask >= bid else None
    return _quote(price, previous, stamp.date().isoformat(), stamp.isoformat(sep=" "),
                  raw.get("source") or "未知来源", "market",
                  session=raw.get("session", "unknown"), delayed=bool(raw.get("delayed")),
                  stale=bool(raw.get("stale") or raw.get("error")), reason=raw.get("reason"),
                  iopv=iopv, valuationTime=valued.isoformat(sep=" ") if iopv else None,
                  iopvSource=iopv_source if iopv else None, bid=bid, ask=ask,
                  noTrade=no_trade, amount=amount if amount is not None and amount >= 0 else None, spreadBps=spread)


def _completed(rows, now):
    today = now.date().isoformat()
    return [(day, price) for day, price in rows
            if day < today or day == today and now.time() >= CLOSE]


def _expected_close(now):
    day = now.date()
    if now.time() < CLOSE:
        day -= timedelta(days=1)
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day.isoformat()


def _stale_stamp(quote, stale, now):
    stamp = _stamp(quote["timestamp"])
    if stale or quote.get("stale") or not stamp:
        return True
    # The shared provider checks the expected trading date for weekends and holidays.
    if quote.get("session") in ("closed", "break"):
        return False
    if quote["date"] != now.date().isoformat():
        return True
    if quote.get("delayed"):
        # Provider already checks the declared delay against the expected session time.
        return False
    if now.time() >= CLOSE:
        now = datetime.combine(now.date(), CLOSE, BJ)
    elif time(11, 30) <= now.time() < time(13):
        now = datetime.combine(now.date(), time(11, 30), BJ)
    limit = 60 if quote["method"] == "market" else 180
    return (now - stamp).total_seconds() > limit


def _quality(point):
    if not point:
        return None
    stamp = _stamp(point.get("timestamp"))
    session = point.get("session", "unknown")
    if point.get("fallback"):
        status = "fallback"
    elif point.get("stale"):
        status = "stale"
    elif point["method"] in ("nav", "close"):
        status = "confirmed"
    elif not stamp:
        status = "stale"
    elif point.get("delayed"):
        status = "delayed"
    elif point["method"] != "market":
        status = "estimated"
    elif session in ("closed", "break"):
        status = "closed"
    else:
        status = "live"
    return {**point, "asOf": round(stamp.timestamp() * 1000) if stamp else None,
            "session": session, "delayed": bool(point.get("delayed")), "status": status}


def _proxy(nav, quote, rows, holding, reference, stale, now):
    if not quote or quote["date"] <= nav["date"]:
        return None
    baseline = dict(rows).get(nav["date"])
    exposure = number(holding.get("exposure"))
    if exposure is None or not 0 <= exposure <= 1:
        exposure = .95
    method = "etf-proxy" if baseline else "etf-single-day"
    # A single-session return can only be applied to the preceding session's NAV.
    if not baseline:
        if quote["method"] != "market":
            return None
        quote_day = date.fromisoformat(quote["date"])
        previous_day = _expected_close(datetime.combine(quote_day, time(14), BJ))
        if nav["date"] != previous_day:
            return None
    price_base = baseline or quote["previous"]
    if not price_base:
        return None
    value = nav["price"] * (1 + (quote["price"] / price_base - 1) * exposure)
    previous = nav["price"] * (1 + (quote["previous"] / price_base - 1) * exposure) if quote["previous"] else None
    return _quote(value, previous, quote["date"], quote["timestamp"],
                  "目标 ETF 估算" if baseline else "目标 ETF 单日近似估算", method,
                  freshness="estimated", stale=_stale_stamp(quote, stale, now), incomplete=not baseline,
                  session=quote.get("session", "unknown"), delayed=bool(quote.get("delayed")),
                  referenceSource=quote.get("source"), reason=quote.get("reason"),
                  baselineDate=nav["date"], baselinePrice=nav["price"], referenceSymbol=reference,
                  referenceBaseline=baseline, exposure=exposure)


def _reference(holding, holdings, groups):
    explicit = holding.get("referenceSymbol")
    if isinstance(explicit, str) and SYMBOL.fullmatch(explicit):
        return explicit
    known = LINKS.get(str(holding.get("code")))
    if known:
        return known
    underlying = holding.get("underlyingId")
    if underlying in groups:
        return underlying
    if underlying:
        candidates = sorted(symbol for h in holdings if h.get("channel") == "场内" and
                            h.get("underlyingId") == underlying and (symbol := _listed_symbol(h)))
        if candidates:
            return candidates[0]
        for symbol, group in groups.items():
            if group["key"] == underlying:
                return symbol
    return None


def _listed_symbol(holding):
    symbol = holding.get("symbol") or holding.get("code")
    if isinstance(symbol, str) and SYMBOL.fullmatch(symbol):
        return symbol
    if isinstance(symbol, str) and FUND.fullmatch(symbol):
        if symbol.startswith(("4", "8", "920")):
            return "bj" + symbol
        if symbol.startswith(("5", "6")):
            return "sh" + symbol
        if symbol.startswith(("0", "1", "2", "3")):
            return "sz" + symbol
    return None


def _listed_fund(symbol):
    if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol):
        return False
    code = symbol[2:]
    return (symbol.startswith("sh") and code.startswith("5")) or (
        symbol.startswith("sz") and code.startswith(("15", "16", "18"))
    )


def _listed_etf(symbol):
    # Keep LOFs and other listed funds on their existing NAV basis.
    return _listed_fund(symbol) and (
        symbol.startswith(("sh51", "sh52", "sh53", "sh56", "sh58", "sz158", "sz159"))
        or symbol in catalog()[0]
    )


def _etf_day(now, cutoff):
    from quote_provider import HOLIDAYS
    day = now.date()
    if now.time() < cutoff:
        day -= timedelta(days=1)
    while day.weekday() >= 5 or day.isoformat() in HOLIDAYS.get("CN", {}):
        day -= timedelta(days=1)
    return day.isoformat()


def _fresh_nav(nav, qdii, now):
    expected = _expected_close(now)
    # Ordinary domestic NAV is normally posted in the evening.
    if now.time() < time(22) and expected == now.date().isoformat():
        expected = _expected_close(now.replace(hour=14))
    lag = nav["date"] < expected
    return ("qdii_lag" if qdii and lag else "confirmed"), lag


def valuations(holdings, *, get_quotes, http_get, db_path, now=None, special_estimate=None):
    """Return live and completed valuations keyed by stable holding IDs."""
    now = datetime.now(BJ) if now is None else (now.replace(tzinfo=BJ) if now.tzinfo is None else now.astimezone(BJ))
    groups, _ = catalog()
    refs = {h["id"]: _reference(h, holdings, groups) for h in holdings if h.get("channel") != "场内"}
    listed_symbols = {symbol for h in holdings if h.get("channel") == "场内" and (symbol := _listed_symbol(h))}
    symbols = set(listed_symbols)
    symbols.update(ref for ref in refs.values() if ref)
    otc_codes = {code for h in holdings if h.get("channel") != "场内" and
                 FUND.fullmatch(code := str(h.get("code")))}
    started = monotonic()
    current = now.timestamp()
    jobs = {}
    dirty = {}
    dirty_lock = Lock()

    def schedule(kind, key, ttl, fn):
        jobs[kind, key] = _enqueue(db_path, f"{kind}:{key}", ttl, fn, current, dirty, dirty_lock)

    for symbol in sorted(symbols):
        schedule("close", symbol, 30 if time(14, 58) <= now.time() <= time(15, 3) else 180,
                 lambda s=symbol: _close_rows(s, http_get, now))
    listed_fund_codes = {symbol[2:] for symbol in listed_symbols if _listed_fund(symbol)}
    for code in sorted(otc_codes | listed_fund_codes):
        schedule("nav", code, 120, lambda c=code: _nav(c, http_get, now))
    for code in sorted(otc_codes):
        if code not in SPECIAL_ESTIMATES:
            schedule("estimate", code, 45, lambda c=code: _public_estimate(c, http_get, now))

    # The board's shared quote provider already bounds its wait and coalesces requests.
    # Run it alongside history/NAV jobs without queueing behind them in the worker pool.
    try:
        quotes = get_quotes(sorted(symbols)) if symbols else {}
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        quotes = {}
    received = now + timedelta(seconds=monotonic() - started)
    markets = {symbol: _load(db_path, f"market:{symbol}", 0,
                            lambda: _market_quote(quotes.get(symbol, {}), received),
                            current, dirty, dirty_lock)
               for symbol in symbols}
    wait([future for future in jobs.values() if future is not None],
         timeout=max(0, HISTORY_WAIT_SECONDS - (monotonic() - started)))
    with dirty_lock:
        to_flush = dict(dirty)
    if to_flush:
        try:
            _flush_cache(db_path, to_flush)
        except (OSError, sqlite3.Error):
            pass

    def resolve(kind, key):
        future = jobs.get((kind, key))
        if future is not None and future.done():
            return future.result()
        if key is None:
            return None, True
        try:
            value, _, _ = _read_cache(db_path, f"{kind}:{key}")
            return value, True
        except (OSError, ValueError, sqlite3.Error):
            return None, True

    result = {}
    for holding in holdings:
        key = holding["id"]
        listed = holding.get("channel") == "场内"
        symbol = _listed_symbol(holding) if listed else refs.get(key)
        market, stale_market = markets.get(symbol, (None, True))
        history_rows, stale_history = resolve("close", symbol)
        rows = _completed(history_rows["rows"], now) if history_rows else []
        close = None
        if rows:
            day, price = rows[-1]
            previous = rows[-2][1] if len(rows) > 1 else None
            close = _quote(price, previous, day, f"{day} 15:00:00+08:00",
                           history_rows["source"], "close", freshness="confirmed",
                           stale=stale_history or day < _expected_close(now))
            if market and _stamp(market["timestamp"]) < _stamp(close["timestamp"]):
                market = None
        group = groups.get(symbol, {})
        qdii = bool(holding.get("qdii") or str(holding.get("code")) in SPECIAL_ESTIMATES or
                    "跨境" in group.get("market", ""))
        intraday, confirmed, details, meta = None, None, None, None
        etf = listed and _listed_etf(symbol)
        if listed:
            is_fund = _listed_fund(symbol)
            unit_nav, stale_unit_nav = (
                resolve("nav", symbol[2:]) if is_fund else (None, True)
            )
            if etf:
                expected_market = _etf_day(now, time(9, 30))
                if market and (market["date"] != expected_market or market.get("noTrade")):
                    market = None
            quote_fields = market or {}
            if etf and market and (_stale_stamp(market, stale_market, now) or market.get("delayed")):
                quote_fields = {}
            iopv = quote_fields.get("iopv")
            nav_premium = ((market["price"] / unit_nav["price"] - 1) * 100
                           if quote_fields and unit_nav and unit_nav["date"] <= market["date"] else None)
            if is_fund:
                meta = {
                    "iopv": iopv, "valuationTime": quote_fields.get("valuationTime"),
                    "source": quote_fields.get("iopvSource"),
                    "premium": (market["price"] / iopv - 1) * 100 if iopv else None,
                    "index": group.get("index"),
                    "bid": quote_fields.get("bid"), "ask": quote_fields.get("ask"),
                    "amount": quote_fields.get("amount"), "spreadBps": quote_fields.get("spreadBps"),
                    "unitNav": unit_nav["price"] if unit_nav else None,
                    "unitNavDate": unit_nav["date"] if unit_nav else None,
                    "unitNavSource": unit_nav["source"] if unit_nav else None,
                    "unitNavStale": stale_unit_nav if unit_nav else None,
                    "navPremium": nav_premium,
                }
            if market:
                intraday = {**market, "freshness": "realtime", "stale": _stale_stamp(market, stale_market, now)}
            if etf:
                expected = _etf_day(now, CLOSE)
                meta["expectedCloseDate"] = expected
                meta["expectedMarketDate"] = expected_market
                if close and close["date"] == expected:
                    confirmed = {**close, "stale": stale_history}
                else:
                    meta["lastCloseDate"] = close["date"] if close else None
            elif is_fund:
                if unit_nav:
                    qdii = qdii or unit_nav.get("qdii", False)
                    freshness, lag = _fresh_nav(unit_nav, qdii, now)
                    confirmed = {**unit_nav, "freshness": freshness,
                                 "stale": stale_unit_nav or (lag and not qdii)}
            else:
                confirmed = close
            if not intraday and close and (not etf or confirmed):
                intraday = {**close, "previous": None, "fallback": True, "incomplete": True}
        else:
            code = str(holding.get("code"))
            nav, stale_nav = resolve("nav", code)
            if nav:
                qdii = qdii or nav.get("qdii", False)
                freshness, lag = _fresh_nav(nav, qdii, now)
                confirmed = {**nav, "freshness": freshness, "stale": stale_nav or (lag and not qdii)}
                estimate, stale_estimate = resolve("estimate", code)
                today = now.date().isoformat()
                if code in SPECIAL_ESTIMATES and special_estimate:
                    try:
                        estimate = special_estimate(code, confirmed, now)
                    except (OSError, ValueError, TypeError, AttributeError, KeyError):
                        estimate = None
                    if estimate:
                        if estimate.get("partial"):
                            details = estimate
                        elif positive(estimate.get("price")):
                            intraday = {**estimate, "method": "special-provider", "freshness": "estimated"}
                elif (estimate and estimate["date"] == today and estimate["baselineDate"] == nav["date"] and
                      estimate["baselinePrice"] == nav["price"]):
                    intraday = {**estimate, "freshness": "estimated",
                                "stale": _stale_stamp(estimate, stale_estimate, now)}
                if not intraday and not details and symbol:
                    intraday = _proxy(nav, market or close, rows, holding, symbol,
                                      (stale_market if market else stale_history) or stale_nav, now)
        if not intraday and confirmed:
            intraday = {**confirmed, "previous": None, "fallback": True, "incomplete": True}
        if confirmed and confirmed["method"] == "close" and len(rows) > 1:
            confirmed = {**confirmed, "previousDate": rows[-2][0]}
        if confirmed and confirmed["method"] == "nav":
            history = confirmed.get("navHistory", [])
            if len(history) > 1:
                confirmed = {**confirmed, "previousDate": history[-2][0]}
        if intraday and intraday["method"] == "market":
            prior = next(((day, price) for day, price in reversed(rows)
                          if day < intraday["date"]), None)
            if prior and prior[1] == intraday["previous"]:
                intraday = {**intraday, "previousDate": prior[0]}
        if etf:
            for point in (confirmed, intraday):
                if point and not point.get("fallback"):
                    prior_day = _etf_day(datetime.combine(date.fromisoformat(point["date"]), time.min, BJ), CLOSE)
                    if point.get("previousDate") != prior_day:
                        point.pop("previousDate", None)
                        point["previous"] = None
                        point["missingBaselineDate"] = prior_day
        result[key] = {"intraday": _quality(intraday), "confirmed": _quality(confirmed),
                       "confirmed_nav_date": confirmed["date"] if confirmed and confirmed["method"] == "nav" else None,
                       "etfMeta": meta, "qdii": qdii, "estimateDetails": details,
                       "referenceSymbol": None if listed else symbol,
                       "underlyingId": group.get("key"), "underlying": group.get("index")}
    return {"valuations": result}
