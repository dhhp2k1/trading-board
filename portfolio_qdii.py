"""Observable portfolio contribution for the 建信新兴市场 A/C classes."""

from concurrent.futures import ThreadPoolExecutor, TimeoutError
from datetime import date, datetime, time, timedelta, timezone
import json
import math
import re
from threading import Lock
from time import monotonic
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import alpaca_credentials
import ecocal


REPORT_DATE = "2026-09-30"
REPORT_URL = "https://static.99fund.com/announcement/public/2026/10/26/846320644056.PDF"
ASSETS = {
    "TSM": (0.0977, "USD"), "NVDA": (0.0945, "USD"),
    "000660.KS": (0.0892, "KRW"), "005930.KS": (0.0849, "KRW"),
    "SNDK": (0.0767, "USD"), "LITE": (0.0444, "USD"),
    "ASX": (0.0337, "USD"), "3711.TW": (0.0102, "TWD"),
    "MU": (0.0421, "USD"), "WDC": (0.0411, "USD"), "ASML": (0.0357, "USD"),
    "DRAM": (0.0294, "USD"), "SMH": (0.0132, "USD"),
}
REPORT_NAV = 3_506_349_027.79 + 8_337_640_923.22
FUTURES = {"FNG": 391_340_291.46 / REPORT_NAV, "SOX": 858_018_064.50 / REPORT_NAV}
FX = {"USD": "CNY=X", "KRW": "KRWCNY=X", "TWD": "TWDCNY=X"}
RFC3339 = re.compile(r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})")
POOL = ThreadPoolExecutor(max_workers=16, thread_name_prefix="portfolio-qdii")
REFRESH = ThreadPoolExecutor(max_workers=1, thread_name_prefix="portfolio-qdii-refresh")
LOCK = Lock()
ESTIMATE_CODES = {"018147", "539002"}
_pending = {}
_latest = {}


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def _fresh_overnight(stamp, observed_at):
    return stamp.tzinfo is not None and timedelta(0) <= observed_at - stamp <= timedelta(seconds=120)


def _alpaca_stamp(value, observed_at):
    match = RFC3339.fullmatch(value)
    if not match:
        return None
    seconds, fraction, offset = match.groups()
    fraction = fraction or ""
    micros = fraction[:6].ljust(6, "0")
    stamp = datetime.fromisoformat(f"{seconds}.{micros}{'+00:00' if offset == 'Z' else offset}")
    if stamp == observed_at and fraction[6:].strip("0"):
        return None  # A fractional nanosecond beyond the cutoff must still be rejected.
    return stamp


def _alpaca_quotes(clock, feed, source, headers):
    symbols = [symbol for symbol, (_, currency) in ASSETS.items() if currency == "USD"]
    query = urlencode({"symbols": ",".join(symbols), "feed": feed})
    request = Request("https://data.alpaca.markets/v2/stocks/quotes/latest?" + query,
                      headers=headers)
    with urlopen(request, timeout=4) as response:
        quotes = json.load(response).get("quotes", {})
    observed_at = clock()
    if not isinstance(quotes, dict):
        raise ValueError("Invalid Alpaca quote batch")
    prices = {}
    for symbol in symbols:
        quote = quotes.get(symbol)
        if not isinstance(quote, dict):
            continue
        try:
            stamp = _alpaca_stamp(quote["t"], observed_at)
            bid, ask = quote["bp"], quote["ap"]
            if stamp and _fresh_overnight(stamp, observed_at) and positive(bid) and positive(ask) and bid <= ask:
                prices[symbol] = (bid + (ask - bid) / 2, stamp, source)
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
            continue
    return prices


def overnight_quotes(clock):
    pair = alpaca_credentials.read()
    if not pair:
        return {}, "unconfigured"
    key, secret = pair
    headers = {"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret}
    for feed, source in (("boats", "Alpaca BOATS"), ("overnight", "Alpaca 夜盘指示性报价")):
        try:
            quotes = _alpaca_quotes(clock, feed, source, headers)
        except HTTPError as exc:
            exc.close()
            if feed == "boats" and exc.code == 403:
                continue
            return {}, "unavailable"
        except (AttributeError, OSError, ValueError):
            return {}, "unavailable"
        return quotes, feed if quotes else "no_fresh_quotes"


def _anchor_end(meta, stamp):
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    start, end = regular.get("start"), regular.get("end")
    if positive(start) and positive(end) and start <= stamp.timestamp() < end:
        return datetime.fromtimestamp(end, timezone.utc)
    if (meta.get("exchangeTimezoneName") == "America/New_York"
            and meta.get("instrumentType") in ("EQUITY", "ETF")
            and stamp.time() in (time(13, 30), time(14, 30))):
        # Yahoo's US equity daily bars are dated at the regular open.
        # A normal close is a conservative bound when a historical half-day's end is unavailable.
        return stamp + timedelta(hours=6, minutes=30)
    return datetime.combine(stamp.date() + timedelta(days=1), time.min, timezone.utc)


def _daily_anchor(result, nav_date):
    stamps = result.get("timestamp") or []
    closes = (((result.get("indicators") or {}).get("quote") or [{}])[0] or {}).get("close") or []
    return next(((stamp, close) for stamp, close in zip(stamps, closes)
                 if positive(stamp) and positive(close)
                 and datetime.fromtimestamp(stamp, timezone.utc).date() == nav_date), None)


def market_values(result, currency, nav_date, now, live=None):
    meta = result.get("meta", {})
    if meta.get("currency") != currency:
        return None
    anchor = _daily_anchor(result, nav_date)
    if anchor is None:
        return None
    stamp, close = anchor
    anchor_end = _anchor_end(meta, datetime.fromtimestamp(stamp, timezone.utc))
    return _market_ratio(meta, close, anchor_end, now, live)


def _market_ratio(meta, close, anchor_end, now, live=None):
    if now < anchor_end:
        return None
    if live is None or not anchor_end <= live[1] <= now:
        price, stamp = meta.get("regularMarketPrice"), meta.get("regularMarketTime")
        if not positive(price) or not positive(stamp):
            return None
        live = (price, datetime.fromtimestamp(stamp, timezone.utc), "雅虎行情")
    price, stamp, source = live
    elapsed = now - stamp
    if elapsed < timedelta(0) or elapsed > timedelta(days=4):
        return None
    if stamp < anchor_end:
        return None
    return price / close, stamp, source


def _settlement_day(day):
    # The board calendar includes exceptional closures. Also cover recurring
    # fixed holidays outside its published window, including June expiries.
    if not ecocal._is_open("US", day):
        return False
    for month, number in ((1, 1), (6, 19), (7, 4), (12, 25)):
        holiday = date(day.year, month, number)
        observed = holiday + timedelta(days={5: -1, 6: 1}.get(holiday.weekday(), 0))
        if day == observed:
            return False
    return day not in (ecocal._nth_weekday(day.year, 1, 0, 3),
                       ecocal._nth_weekday(day.year, 2, 0, 3),
                       ecocal._nth_weekday(day.year, 5, 0, -1),
                       ecocal._nth_weekday(day.year, 9, 0, 1),
                       ecocal._nth_weekday(day.year, 11, 3, 4))


def front_contracts(now):
    """ICE FNG and CME SOX expire at 09:30 ET on quarterly third Fridays."""
    year = now.astimezone(timezone.utc).year
    for y in (year, year + 1):
        for month, code in zip((3, 6, 9, 12), "HMUZ"):
            expiry = ecocal._nth_weekday(y, month, 4, 3)
            while not _settlement_day(expiry):
                expiry -= timedelta(days=1)
            if now.timestamp() < ecocal._et(expiry, 9, 30):
                suffix = f"{code}{y % 100:02d}"
                return f"FNG{suffix}.NYB", f"SOX{suffix}.CME"


def _ny_day(now):
    utc = now.astimezone(timezone.utc)
    return (utc + timedelta(hours=ecocal._us_offset(utc.date()))).date()


def _contract(result, symbol):
    meta = result.get("meta") if isinstance(result, dict) else None
    return isinstance(meta, dict) and meta.get("symbol") == symbol and meta.get("currency") == "USD"


def _sox_history(chart, nav_date, now, symbol):
    if not _settlement_day(nav_date):
        return {}, {}
    try:
        daily = chart(symbol, "1mo", "1d") or {}
    except (OSError, ValueError, KeyError):
        daily = {}
    if daily and (not _contract(daily, symbol) or daily["meta"].get("dataGranularity", "1d") != "1d"):
        return {}, {}
    if (_daily_anchor(daily, nav_date) or nav_date <= date.fromisoformat(REPORT_DATE)
            or nav_date > now.astimezone(timezone.utc).date()):
        return daily, {}
    try:
        hourly = chart(symbol, "1mo", "1h")
    except (OSError, ValueError, KeyError):
        hourly = {}
    return daily, hourly


def _sox_hourly_values(hourly, nav_date, now, symbol):
    if not _contract(hourly, symbol):
        return None, None
    meta = hourly["meta"]
    periods = meta.get("tradingPeriods")
    if meta.get("dataGranularity") not in ("1h", "60m") or not isinstance(periods, list):
        return None, None
    midnight = datetime.combine(nav_date, time.min, timezone.utc).timestamp()
    sessions = []
    for day_periods in periods:
        if not isinstance(day_periods, list):
            continue
        for period in day_periods:
            if not isinstance(period, dict):
                continue
            start, end, offset = (period.get(k) for k in ("start", "end", "gmtoffset"))
            if (type(start) is int and type(end) is int and offset in (-21600, -18000, -14400)
                    and midnight <= start + offset < end + offset < midnight + 86400):
                sessions.append((start, end))
    if len(sessions) != 1:
        return None, None
    start, end = sessions[0]
    quoted = meta.get("regularMarketTime")
    if not positive(quoted) or not end < quoted <= now.timestamp():
        return None, None
    series = (((hourly.get("indicators") or {}).get("quote") or [{}])[0] or {})
    bars = zip(hourly.get("timestamp") or [], series.get("close") or [], series.get("volume") or [])
    baseline = max(((stamp + 3600, close) for stamp, close, volume in bars
                    if type(stamp) is int and start <= stamp and stamp + 3600 <= end
                    and positive(close) and positive(volume)),
                   default=None, key=lambda bar: bar[0])
    if baseline is None:
        return None, None
    finished, close = baseline
    # Missing late-session bars cannot substitute for this session's close.
    if end - finished >= 3600:
        return None, None
    session_end = datetime.fromtimestamp(end, timezone.utc)
    return _market_ratio(meta, close, session_end, now), datetime.fromtimestamp(finished, timezone.utc)


def _rebase(result, confirmed):
    """Apply the shared disclosed-portfolio return to this class's confirmed NAV."""
    if not result:
        return None
    contributions = result.get("contributions") or []
    observed_change = sum(
        row["contribution"] for row in contributions
        if isinstance(row, dict) and type(row.get("contribution")) in (int, float)
        and math.isfinite(row["contribution"])
    )
    rebased = {
        **result,
        "baselineDate": confirmed["date"],
        "baselinePrice": confirmed["price"],
    }
    rebased["price"] = confirmed["price"] * (1 + observed_change) if contributions else None
    return rebased


def estimate(code, confirmed, now, *, chart, clock=None):
    global _pending, _latest
    if code not in ESTIMATE_CODES or not confirmed or not positive(confirmed.get("price")):
        return None
    key = (confirmed["date"], front_contracts(now), _ny_day(now))
    with LOCK:
        for completed_key, (_, task) in list(_pending.items()):
            if not task.done():
                continue
            del _pending[completed_key]
            try:
                _latest[completed_key] = (monotonic(), task.result())
            except (OSError, ValueError, TypeError, AttributeError, KeyError):
                _latest.pop(completed_key, None)
        current = monotonic()
        _latest = {
            date_key: value for date_key, value in _latest.items()
            if current - value[0] < 600
        }
        last = _latest.get(key)
        if last and current - last[0] < 30:
            return _rebase(last[1], confirmed)
        pending = _pending.get(key)
        created = pending is None
        if created:
            refresh_clock = clock if clock is not None else lambda: datetime.now(now.tzinfo)
            pending = (confirmed, REFRESH.submit(
                _estimate, confirmed, now, chart, overnight_quotes, clock=refresh_clock
            ))
            _pending[key] = pending
        task = pending[1]
        if last:
            return _rebase(last[1], confirmed)
    try:
        if created or task.done():
            return _rebase(task.result(timeout=0.5 if created else 0), confirmed)
    except (TimeoutError, OSError, ValueError, TypeError, AttributeError, KeyError):
        pass
    return {"partial": True, "reportDate": REPORT_DATE, "reportUrl": REPORT_URL,
            "baselineDate": confirmed["date"], "baselinePrice": confirmed["price"],
            "coverage": 0, "contributions": [], "missing": ["行情刷新中"], "overnightStatus": "refreshing"}


def _estimate(confirmed, now, chart, overnight, *, clock=None):
    clock = clock if clock is not None else lambda: now
    nav_date = datetime.fromisoformat(confirmed["date"]).date()
    overnight_batch = POOL.submit(overnight, clock)
    fng, sox = front_contracts(now)
    sox_history = POOL.submit(_sox_history, chart, nav_date, now, sox)
    symbols = [*ASSETS, fng, *FX.values()]
    futures = {symbol: POOL.submit(chart, symbol, "1mo", "1d") for symbol in symbols}
    data = {}
    for symbol, future in futures.items():
        try:
            data[symbol] = future.result() or {}
        except (OSError, ValueError, KeyError):
            data[symbol] = {}
    live, overnight_status = overnight_batch.result()
    data[sox], sox_hourly = sox_history.result()
    observed_at = clock()
    live = {symbol: quote for symbol, quote in live.items() if _fresh_overnight(quote[1], observed_at)}
    if not live and overnight_status in ("boats", "overnight"):
        overnight_status = "no_fresh_quotes"
    currency_values = {currency: market_values(data[symbol], "CNY", nav_date, observed_at)
                       for currency, symbol in FX.items()}
    contributions, missing = [], []
    for symbol, (weight, currency) in ASSETS.items():
        local = market_values(data[symbol], currency, nav_date, observed_at, live.get(symbol))
        fx = currency_values[currency]
        if not local or not fx:
            missing.append(symbol if not local else f"{symbol}（{currency}/CNY 缺报价或基准）")
            continue
        ratio, stamp, source = local
        fx_ratio, fx_stamp, _ = fx
        contributions.append({
            "symbol": symbol, "kind": "asset", "weight": weight,
            "contribution": weight * (ratio * fx_ratio - 1),
            "timestamp": stamp.isoformat(), "fxTimestamp": fx_stamp.isoformat(), "source": source,
        })
    weight = sum(row["weight"] for row in contributions)
    usd = currency_values["USD"]
    active = front_contracts(observed_at)
    trading_day = _ny_day(observed_at)
    for symbol in (fng, sox):
        notional = FUTURES[symbol[:3]]
        local = None
        if _contract(data[symbol], symbol) and data[symbol]["meta"].get("dataGranularity", "1d") == "1d":
            local = market_values(data[symbol], "USD", nav_date, observed_at)
        baseline_timestamp = None
        if not local and symbol == sox and sox_hourly:
            local, baseline_timestamp = _sox_hourly_values(sox_hourly, nav_date, observed_at, symbol)
        if symbol not in active:
            missing.append(f"{symbol}（合约已到期，等待新合约）")
            continue
        if (not local or not _settlement_day(nav_date)
                or not _settlement_day(trading_day)):
            missing.append(f"{symbol}（期货合约或基准不可用）")
            continue
        if not usd:
            missing.append(f"{symbol}（USD/CNY 缺报价或基准）")
            continue
        ratio, stamp, source = local
        fx_ratio, fx_stamp, _ = usd
        contributions.append({
            "symbol": symbol, "kind": "futures", "weight": notional,
            "changePct": (ratio - 1) * 100,
            "contribution": notional * (ratio - 1) * fx_ratio,
            "timestamp": stamp.isoformat(), "fxTimestamp": fx_stamp.isoformat(), "source": source,
            **({"baselineSource": "Yahoo 小时收盘价替代基准",
                "baselineTimestamp": baseline_timestamp.isoformat()} if baseline_timestamp else {}),
        })
    observed_change = sum(row["contribution"] for row in contributions)
    return {
        "partial": True, "reportDate": REPORT_DATE, "reportUrl": REPORT_URL,
        "coverage": weight, "contributions": contributions,
        "baselineDate": confirmed["date"], "baselinePrice": confirmed["price"],
        "observedAt": observed_at.isoformat(), "overnightStatus": overnight_status,
        "missing": [*missing, "未逐项披露的股票及其他资产"],
        "price": confirmed["price"] * (1 + observed_change) if contributions else None,
        "method": "披露持仓贡献（含汇率）",
    }
