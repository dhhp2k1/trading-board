"""Source-time ordering and short-lived, per-symbol quote sharing for the board and portfolio."""

import math
import threading
import time
from collections import OrderedDict
from concurrent.futures import wait
from datetime import datetime, timedelta, timezone

try:
    from ecocal import HALF_DAYS, HOLIDAYS
except ImportError:  # The calendar is optional in the desktop installation.
    HALF_DAYS, HOLIDAYS = {}, {}

BJ = timezone(timedelta(hours=8))
ASIA_MAX_AGE = 60
WORLD_MAX_AGE = 180


def _positive(value):
    return type(value) in (float, int) and 0 < value < math.inf


def _asia_session(symbol, now):
    """Return session and the time against which to check age. Freeze age during recesses."""
    hk = symbol.startswith("hk")
    region = "HK" if hk else "CN"
    holidays = HOLIDAYS.get(region, {})
    halves = HALF_DAYS.get(region, {})
    clock = datetime.fromtimestamp(now, BJ)
    minute = clock.hour * 60 + clock.minute
    day = clock.date()
    if minute < 570:
        day -= timedelta(days=1)
    while day.weekday() > 4 or day.isoformat() in holidays:
        day -= timedelta(days=1)
    lunch = 720 if hk else 690
    close = lunch if day.isoformat() in halves else (960 if hk else 900)
    if day != clock.date() or minute >= close:
        state, mark = "closed", close
    elif lunch <= minute < 780:
        state, mark = "break", lunch
    else:
        return "open", now
    return state, clock.replace(year=day.year, month=day.month, day=day.day,
                                hour=mark // 60, minute=mark % 60, second=0, microsecond=0).timestamp()


def _session(symbol, raw, now):
    if symbol.startswith(("sh", "sz", "bj", "hk")):
        return _asia_session(symbol, now)
    start, end = raw.get("_start"), raw.get("_end")
    if _positive(start) and _positive(end) and start < end:
        if start <= now < end:
            return "open", now
        # Before the opening the previous close can belong to another trading day.
        return "closed", end if now >= end else None
    return "unknown", None


def _stamp(raw, now):
    stamp = raw.get("timestamp")
    return stamp if _positive(stamp) and stamp <= now + 30 else None


def _valid(symbol, raw):
    return (isinstance(raw, dict) and not raw.get("error") and raw.get("symbol", symbol) == symbol
            and _positive(raw.get("price")))


def quality(symbol, raw, now):
    """Recompute at read time, including on cache hits spanning a session boundary."""
    state, mark = _session(symbol, raw, now)
    stamp = _stamp(raw, now)
    delay = raw["_delay"] if _positive(raw.get("_delay")) else 0
    ttl = WORLD_MAX_AGE if symbol.startswith("yf:") else ASIA_MAX_AGE
    fault = raw.get("_fault") or raw.get("error")
    if not fault and stamp is None:
        fault = "行情源时间缺失或异常"
    if not fault and mark is not None and mark - stamp > ttl + delay:
        fault = "报价时间滞后" if state == "open" else "缺少最近收市报价"
    return {
        "asOf": int(stamp * 1000) if stamp else None, "source": raw.get("source"),
        "delayed": bool(delay), "session": state, "stale": bool(fault),
        "reason": fault or raw.get("reason") or ("延时报价" if delay else None),
    }


def asia_batch(symbols, primary, alternate):
    """Only request the opposite feed for missing, broken or stale symbols, never a whole replay."""
    def resolve(load, subset):
        try:
            payload = load(subset)
            return payload if isinstance(payload, dict) else {}
        except Exception:  # A failed feed cannot invalidate its peer's usable results.
            return {}

    result = dict(resolve(primary, symbols))
    now = time.time()
    missing = [s for s in symbols if not _valid(s, result.get(s)) or quality(s, result[s], now)["stale"]]
    if not missing:
        return result
    backup = resolve(alternate, missing)
    now = time.time()
    for symbol in missing:
        old, new = result.get(symbol), backup.get(symbol)
        if not _valid(symbol, new):
            continue
        if _valid(symbol, old) and (_stamp(old, now) or 0) >= (_stamp(new, now) or 0):
            continue
        result[symbol] = dict(new, reason=("东方财富报价不可用，腾讯延时报价" if symbol.startswith("hk")
                                           else "腾讯报价不可用，已切换东方财富"))
    return result


def _failed(symbol, last, reason):
    if _valid(symbol, last):
        return dict(last, _fault=reason + "，保留上次报价")
    return {"symbol": symbol, "name": symbol.removeprefix("yf:"), "error": reason}


class QuoteBook:
    """Coalesce overlapping requests even when their symbol sets differ. Never hold locks for I/O."""

    def __init__(self, ttl=1.5, capacity=4096):
        self.ttl = ttl
        self.capacity = capacity
        self._lock = threading.Lock()
        self._recent = OrderedDict()
        self._inflight = {}

    def _load(self, symbols, loader):
        try:
            received = loader(symbols)
            if not isinstance(received, dict):
                received = {}
        except Exception:
            received = {}
        now = time.time()
        with self._lock:
            try:
                for symbol in symbols:
                    _, last = self._recent.get(symbol, (None, None))
                    new = received.get(symbol)
                    if not _valid(symbol, new):
                        point = _failed(symbol, last, "行情源缺失或报价无效")
                    elif last and (_stamp(new, now) or 0) < (_stamp(last, now) or 0):
                        point = _failed(symbol, last, "行情源时间倒退或异常")
                    else:
                        point = dict(new, symbol=symbol)
                    self._recent[symbol] = (time.monotonic(), point)
                    self._recent.move_to_end(symbol)
                while len(self._recent) > self.capacity:
                    self._recent.popitem(last=False)
            finally:
                for symbol in symbols:
                    self._inflight.pop(symbol, None)

    def read(self, batches, timeout):
        """Each batch uses its own executor/loader. Slow batches do not hold the others' results hostage."""
        needed, futures = [], set()
        with self._lock:
            tick = time.monotonic()
            for pool, symbols, loader in batches:
                missing = []
                for symbol in symbols:
                    needed.append(symbol)
                    if symbol in self._inflight:
                        futures.add(self._inflight[symbol])
                    elif symbol not in self._recent or tick - self._recent[symbol][0] >= self.ttl:
                        missing.append(symbol)
                if missing:
                    task = pool.submit(self._load, missing, loader)
                    futures.add(task)
                    self._inflight.update(dict.fromkeys(missing, task))
        if futures:
            wait(futures, timeout=timeout)
        now = time.time()
        out = {}
        with self._lock:
            for symbol in needed:
                _, raw = self._recent.get(symbol, (None, None))
                if raw is None or self._inflight.get(symbol) in futures:
                    raw = _failed(symbol, raw, "行情请求超时")
                # Copy before applying session flags or ETF valuation enrichment.
                out[symbol] = {k: v for k, v in raw.items() if not k.startswith("_")}
                out[symbol].update(quality(symbol, raw, now))
                if "timestamp" in raw and out[symbol]["asOf"] is None:
                    out[symbol].update(timestamp=None, time="", sparkDay=None)
        return out
