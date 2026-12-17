"""交易看板原型：本地服务端（只用 Python 标准库，无需 pip 安装）。

运行：python server.py   然后浏览器打开 http://127.0.0.1:8765

代码约定：
  A 股 / 港股：腾讯代码，如 sh600519、sz000001、bj430047、hk00700
  美股 / 全球指数 / 其他：雅虎代码加前缀 yf:，如 yf:AAPL、yf:^N225、yf:GC=F
"""
import calendar
import gzip
import json
import math
import mimetypes
import os
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import date, timedelta
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from concurrent.futures import TimeoutError as FutureTimeout
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import http_pool
import quote_provider

# 版本戳：每次发版改这里。顶栏会显示，桌面启动器也用它判断后台跑的是不是旧版本
VERSION = "0.8.66"
CHANNEL = "next"
BUILD = "2026-12-16 22:19"

PORT = int(os.environ.get("BOARD_PORT", "8765"))
ROOT = os.path.dirname(os.path.abspath(__file__))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36"
POOL = ThreadPoolExecutor(max_workers=32)
SPARK_POOL = ThreadPoolExecutor(max_workers=24)
ASIA_QUOTE_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="asia-quote")
EM_QUOTE_POOL = ThreadPoolExecutor(max_workers=5, thread_name_prefix="em-quote")
QUOTE_BOOK = quote_provider.QuoteBook()
BJ_OFF = 8 * 3600  # 图表分钟线的秒数使用北京时间显示坐标

_cache = {}
_cache_lock = threading.Lock()
_inflight = {}
_swr_refreshing = set()
_em_breaker = http_pool.CircuitBreaker()


def _minute_regresses(prior, incoming):
    # 形成中的末根不是已完成行情的时间下限。
    offset = 2 if prior.get("forming") else 1
    if len(prior["bars"]) < offset:
        return False
    last = prior["bars"][-offset]["time"]
    bars = incoming["bars"]
    if incoming.get("forming"):
        return len(bars) < 2 or bars[-2]["time"] < last or bars[-1]["time"] <= last
    return bars[-1]["time"] < last


def cached(key, ttl, fn):
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
        gate = _inflight.get(key)
        if gate is None:
            gate = threading.RLock()
            _inflight[key] = gate
    with gate:
        now = time.time()
        with _cache_lock:
            hit = _cache.get(key)
            if hit and now - hit[0] < ttl:
                return hit[1]
        try:
            minute = (hit and isinstance(key, tuple) and len(key) == 3 and key[0] == "k"
                      and key[2] in MINUTE_PERIODS and re.fullmatch(r"(sh|sz|bj)\d{6}", key[1]))
            try:
                val = fn()
            except ValueError:
                if not minute:
                    raise
                val = None
            if minute:
                prior = hit[1]
                if not val or _minute_regresses(prior, val):
                    val = {**prior, "minuteWarning": "图表滞后，保留上次行情"}
            with _cache_lock:
                _cache[key] = (time.time(), val)
            return val
        finally:
            with _cache_lock:
                if _inflight.get(key) is gate:
                    del _inflight[key]


def _swr_refresh(key, fn):
    try:
        val = fn()
        with _cache_lock:
            _cache[key] = (time.time(), val)
    except Exception:  # noqa: BLE001
        pass
    finally:
        with _cache_lock:
            _swr_refreshing.discard(key)


def cached_swr(key, ttl, stale_ttl, fn):
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit:
            age = now - hit[0]
            if age < ttl:
                return hit[1]
            if age < stale_ttl:
                if key not in _swr_refreshing:
                    _swr_refreshing.add(key)
                    try:
                        POOL.submit(_swr_refresh, key, fn)
                    except Exception:  # noqa: BLE001
                        _swr_refreshing.discard(key)
                return hit[1]
    return cached(key, ttl, fn)


def http_get(url, referer=None, encoding="utf-8", timeout=10):
    return http_pool.get_text(url, referer=referer, encoding=encoding, timeout=timeout, ua=UA)


def fnum(x):
    try:
        number = float(x)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def market_day(ts, offset=0):
    return time.strftime("%Y-%m-%d", time.gmtime(ts + offset))


def asia_quote_day(ts, opened):
    if ts and opened and (ts + BJ_OFF) % 86400 >= (9 * 60 + 30) * 60:
        return market_day(ts, BJ_OFF)
    return None


# ---------------- 腾讯：A 股 / 港股实时行情 ----------------
def tencent_quotes(codes):
    out = {}
    if not codes:
        return out
    now = time.time()
    missing = []
    with _cache_lock:
        for c in dict.fromkeys(codes):
            hit = _cache.get(("tq", c))
            if hit and now - hit[0] < 1.5:
                out[c] = hit[1]
            else:
                missing.append(c)
    for i in range(0, len(missing), 60):
        batch = missing[i:i + 60]
        text = http_get("https://qt.gtimg.cn/q=" + ",".join(batch), encoding="gbk", timeout=2.5)
        parsed = {}
        for m in re.finditer(r'v_(\w+)="([^"]*)"', text):
            code, body = m.group(1), m.group(2).split("~")
            if len(body) < 35 or code not in batch:
                continue
            price, prev = fnum(body[3]), fnum(body[4])
            chg = price - prev if price is not None and prev else None
            ts = body[30]
            if re.fullmatch(r"\d{14}", ts):
                ts = f"{ts[:4]}-{ts[4:6]}-{ts[6:8]} {ts[8:10]}:{ts[10:12]}:{ts[12:14]}"
            try:
                timestamp = calendar.timegm(time.strptime(ts.replace("/", "-"), "%Y-%m-%d %H:%M:%S")) - BJ_OFF
            except ValueError:
                timestamp = None
            opened = fnum(body[5])
            parsed[code] = {
                "symbol": code,
                "name": body[1],
                "price": price,
                "prevClose": prev,
                "open": opened,
                "high": fnum(body[33]),
                "low": fnum(body[34]),
                "change": chg,
                "pct": (chg / prev * 100) if chg is not None else None,
                "volume": fnum(body[6]),
                "bid": fnum(body[9]),
                "ask": fnum(body[19]),
                # 腾讯字段 35 为 成交价/成交量(手)/成交额(元)。
                "amount": fnum(body[35].split("/")[2]) if len(body) > 35 and body[35].count("/") == 2 else None,
                "time": ts,
                "timestamp": timestamp,
                "sparkDay": asia_quote_day(timestamp, opened),
                "source": "腾讯",
                "_delay": 900 if code.startswith("hk") else 0,
            }
            # 场内基金：腾讯第 77/78/81 项分别是 溢价率%、实时 IOPV（参考净值）、上一交易日单位净值
            if len(body) > 81 and body[61] in ("ETF", "LOF"):
                q = parsed[code]
                q["fundType"] = body[61]
                q["iopv"] = fnum(body[78]) or None
                q["nav"] = fnum(body[81]) or None
                prem = fnum(body[77]) if body[77].strip() else None
                if prem is None and price and (q["iopv"] or q["nav"]):
                    prem = (price / (q["iopv"] or q["nav"]) - 1) * 100
                q["premium"] = prem
        if parsed:
            ts_now = time.time()
            with _cache_lock:
                for k, v in parsed.items():
                    old = _cache.get(("tq", k))
                    stamp = v.get("timestamp")
                    if (stamp and stamp <= ts_now + 30 and (v["price"] or 0) > 0
                            and (not old or (old[1].get("timestamp") or 0) <= stamp)):
                        _cache[("tq", k)] = (ts_now, v)
            out.update(parsed)
    return out


# ---------------- 雅虎：美股 / 全球指数 ----------------
def yahoo_chart(sym, rng, interval, prepost=False, period1=None, period2=None, *, timeout=6):
    # 兼容自选和指数条里保存的旧代码；雅虎使用 ^VIX 表示波动率指数。
    if sym.upper() == "VIX":
        sym = "^VIX"
    win = f"period1={int(period1)}&period2={int(period2)}" if period1 else f"range={rng}"
    path = (f"/v8/finance/chart/{urllib.parse.quote(sym)}"
            f"?{win}&interval={interval}&includePrePost={'true' if prepost else 'false'}")
    for host in ("query1.finance.yahoo.com", "query2.finance.yahoo.com"):
        try:
            data = json.loads(http_get("https://" + host + path, timeout=timeout))
            results = (data.get("chart") or {}).get("result") or []
            if results and isinstance(results[0], dict) and results[0].get("meta"):
                return results[0]
            raise ValueError(f"雅虎无数据: {sym}")
        except Exception as exc:  # noqa: BLE001  空响应和请求失败都尝试备用入口
            last_error = exc
    raise last_error


US_GROUP_REFERENCES = frozenset(("^GSPC", "^IXIC", "^DJI", "QQQ", "NVDA"))


def us_group_reference(symbol, china_day):
    # 中国 09:30 是 UTC 01:30。同一 UTC 日期内的美国常规交易尚未开始。
    earliest = (date.fromisoformat(china_day) - timedelta(days=7)).isoformat()
    result = yahoo_chart(symbol, "1mo", "1d", prepost=False)
    if result["meta"].get("exchangeTimezoneName") != "America/New_York":
        raise ValueError("参考标的缺少纽约交易所时区")
    series = ((result.get("indicators") or {}).get("quote") or [{}])[0] or {}
    closes = {}
    for timestamp, close in zip(result.get("timestamp") or [], series.get("close") or []):
        if not isinstance(timestamp, int) or not isinstance(close, (int, float)):
            continue
        # 雅虎美国常规日线时间戳在 UTC 和纽约属于同一日期。
        day = market_day(timestamp)
        if day < china_day and math.isfinite(close) and close > 0:
            closes[day] = close
    days = sorted(closes)
    if len(days) < 2 or days[-1] < earliest:
        return None
    previous, latest = days[-2:]
    return {"day": latest, "previousDay": previous,
            "pct": (closes[latest] / closes[previous] - 1) * 100}


def yahoo_quote(sym):
    # The quote path must observe a failed refresh, not treat a stale sparkline cache as a new quote.
    r = cached(("yq", sym), 5, lambda: yahoo_chart(sym, "1d", "1m", prepost=True, timeout=3.5))
    meta = r["meta"]
    price = meta.get("regularMarketPrice")
    prev = meta.get("previousClose") or meta.get("chartPreviousClose")
    chg = price - prev if price is not None and prev else None
    t = meta.get("regularMarketTime")
    ts = r.get("timestamp") or []
    series = ((r.get("indicators") or {}).get("quote") or [{}])[0] or {}
    opened = meta.get("regularMarketOpen")
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    start, end = regular.get("start", 0), regular.get("end", 0)
    if opened is None and t and start <= t <= end:
        opened = next((o for minute, o in zip(ts, series.get("open") or [])
                       if start <= minute < end and o is not None), None)
    q = {
        "symbol": "yf:" + sym,
        "name": meta.get("shortName") or meta.get("longName") or sym,
        "longName": meta.get("longName"),
        "price": price,
        "prevClose": prev,
        "open": opened,
        "high": meta.get("regularMarketDayHigh"),
        "low": meta.get("regularMarketDayLow"),
        "change": chg,
        "pct": (chg / prev * 100) if chg is not None else None,
        "volume": meta.get("regularMarketVolume"),
        "time": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t)) if t else "",
        "timestamp": t,
        "sparkDay": yahoo_session_day(t, meta) if t else None,
        "currency": meta.get("currency"),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "type": meta.get("instrumentType"),
        "source": "雅虎",
        "_start": start, "_end": end,
        "_delay": max(0, fnum(meta.get("exchangeDataDelayedBy")) or 0) * 60,
    }
    # 美股盘前 / 盘后：取常规交易时段之后的最后一笔成交
    if meta.get("hasPrePostMarketData") and price:
        closes = series.get("close") or []
        last = next(((ts[i], closes[i]) for i in range(min(len(ts), len(closes)) - 1, -1, -1)
                     if closes[i] is not None), None)
        if last and t and last[0] > t + 60:
            pre = (meta.get("currentTradingPeriod") or {}).get("pre") or {}
            label = "盘前" if pre.get("start", 0) <= last[0] < pre.get("end", 0) else "盘后"
            echg = last[1] - price
            q["ext"] = {"label": label, "price": last[1], "change": echg, "pct": echg / price * 100,
                        "time": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(last[0]))}
    return q


def _em_quote(code):
    secids = em_secids(code)
    if not secids:
        return None
    sid = secids[0]
    params = {"secid": sid, "fltt": 2, "fields": "f43,f44,f45,f46,f47,f48,f57,f58,f60,f86,f169,f170"}
    url = "https://push2.eastmoney.com/api/qt/stock/get?" + urllib.parse.urlencode(params, safe=",")
    payload = json.loads(http_get(url, referer=EM_REF, timeout=2))
    data = payload.get("data") or {}
    if payload.get("rc") != 0 or data.get("f57") != sid.split(".", 1)[1]:
        return None
    price, t = fnum(data.get("f43")), fnum(data.get("f86"))
    if not price or price <= 0 or not t or t <= 0 or t > time.time() + 30:
        return None
    opened = fnum(data.get("f46"))
    return {
        "symbol": code, "name": data.get("f58"), "price": price, "prevClose": fnum(data.get("f60")),
        "open": opened, "high": fnum(data.get("f44")), "low": fnum(data.get("f45")),
        "change": fnum(data.get("f169")), "pct": fnum(data.get("f170")),
        "volume": fnum(data.get("f47")), "amount": fnum(data.get("f48")),
        "time": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(t + BJ_OFF)),
        "timestamp": t, "sparkDay": asia_quote_day(t, opened), "source": "东方财富",
    }


def em_quotes(codes):
    """港股主源、沪深京备用源。独立限流和总超时，单只异常不会丢掉全批。"""
    if _em_breaker.is_open("quote") or not codes:
        return {}
    jobs = {EM_QUOTE_POOL.submit(_em_quote, c): c for c in codes}
    done, pending = wait(jobs, timeout=2)
    for task in pending:
        task.cancel()
    out = {}
    for task in done:
        if task.exception() is None and task.result():
            out[jobs[task]] = task.result()
    if not out and all(task.exception() is not None for task in done):
        _em_breaker.record_failure("quote", cooldown=15)
    return out


_etf_iopv_refresh = None


def quote_iopv_estimates(provider):
    global _etf_iopv_refresh
    with _cache_lock:
        hit = _cache.get(("etf-iopv", "qdii"))
        if hit and time.time() - hit[0] < provider.IOPV_TTL:
            return hit[1]
        if _etf_iopv_refresh is None or _etf_iopv_refresh.done():
            _etf_iopv_refresh = POOL.submit(provider.estimates_for, "qdii", cached, http_get)
    return {}


def _mainland_quotes(codes):
    return quote_provider.asia_batch(codes, tencent_quotes, em_quotes)


def _hongkong_quotes(codes):
    return quote_provider.asia_batch(codes, em_quotes, tencent_quotes)


def _world_quote(codes):
    symbol, = codes
    return {symbol: yahoo_quote(symbol[3:])}


def get_quotes(symbols):
    symbols = list(dict.fromkeys(symbols))
    world = [s for s in symbols if s.startswith("yf:")]
    batches = []
    for group, loader in (
        ([s for s in symbols if not s.startswith(("hk", "yf:"))], _mainland_quotes),
        ([s for s in symbols if s.startswith("hk")], _hongkong_quotes),
    ):
        for start in range(0, len(group), 60):
            batches.append((ASIA_QUOTE_POOL, group[start:start + 60], loader))
    batches.extend((POOL, [s], _world_quote) for s in world)
    out = QUOTE_BOOK.read(batches, timeout=8 if world else 5)
    if any(q.get("fundType") == "ETF" for q in out.values()):
        try:
            import etf_peers
            groups, _ = etf_peers.catalog()
            foreign = [(s, q) for s, q in out.items()
                       if "跨境" in groups.get(s, {}).get("market", "") and q.get("fundType") == "ETF"]
            if foreign:
                for _, q in foreign:
                    q.pop("premium", None)
                    q.pop("iopv", None)
                estimates = quote_iopv_estimates(etf_peers)
                for s, q in foreign:
                    estimate = estimates.get(s[2:])
                    premium, valuation_time = etf_peers.matched_value(
                        etf_peers.positive(q.get("price")), q.get("time") if q.get("timestamp") else None, estimate)
                    if valuation_time:
                        q.update(premium=premium, iopv=etf_peers.positive(estimate[0]), valuationTime=valuation_time)
        except (OSError, ValueError, KeyError, TypeError) as e:
            print("跨境 ETF 参考净值不可用:", e, file=sys.stderr)
    return out


# ---------------- K 线 ----------------
HK_INDEX = {"hkHSI": "^HSI", "hkHSCEI": "^HSCE", "hkHSTECH": "HSTECH.HK"}


def hk_to_yahoo(code):  # hk00700 -> 0700.HK
    if code in HK_INDEX:
        return HK_INDEX[code]
    return f"{int(code[2:]):04d}.HK"


def a_to_yahoo(code):  # sh600519 -> 600519.SS
    return code[2:] + {"sh": ".SS", "sz": ".SZ", "bj": ".BJ"}[code[:2]]


# ---------------- 东方财富：K 线主数据源（A 股 / 港股 / 美股 / 全球指数，含分钟线） ----------------
EM_REF = "https://quote.eastmoney.com/"
MINUTE_PERIODS = {"min", "m1", "m5", "m15", "m30", "m60"}
EM_KLT = {"m1": 1, "m5": 5, "m15": 15, "m30": 30, "m60": 60, "day": 101, "week": 102, "month": 103}
EM_INDEX = {"^DJI": "100.DJIA", "^IXIC": "100.NDX", "^GSPC": "100.SPX", "^N225": "100.N225",
            "^KS11": "100.KS11", "^GDAXI": "100.GDAXI", "^FTSE": "100.FTSE", "^HSI": "100.HSI",
            "^FCHI": "100.FCHI", "^STOXX50E": "100.SX5E", "^TWII": "100.TWII", "^BSESN": "100.SENSEX"}
EM_HK_INDEX = {"hkHSI": "100.HSI", "hkHSCEI": "100.HSCEI", "hkHSTECH": "124.HSTECH"}
_em_us_market = {}  # AAPL -> 105/106/107，首次查询后缓存


def em_get(path, params, tries=2):
    if _em_breaker.is_open("eastmoney"):
        raise ConnectionError("东方财富熔断退避中")
    url = "https://push2his.eastmoney.com" + path + "?" + urllib.parse.urlencode(params)
    last = None
    for i in range(tries):
        try:
            d = json.loads(http_get(url, referer=EM_REF, timeout=4))
            _em_breaker.record_success("eastmoney")
            return d.get("data")
        except Exception as e:  # noqa: BLE001  东财偶发断连，重试
            last = e
            if i + 1 < tries:
                time.sleep(0.05 * (i + 1))
    _em_breaker.record_failure("eastmoney", cooldown=60.0)
    raise last


def em_secids(symbol):
    """返回候选 secid 列表；返回空列表表示东财不支持（交给雅虎）。"""
    if symbol[:2] == "sh":
        return ["1." + symbol[2:]]
    if symbol[:2] in ("sz", "bj"):
        return ["0." + symbol[2:]]
    if symbol in EM_HK_INDEX:
        return [EM_HK_INDEX[symbol]]
    if symbol.startswith("hk"):
        return ["116." + symbol[2:]]
    if symbol.startswith("yf:"):
        y = symbol[3:]
        if y in EM_INDEX:
            return [EM_INDEX[y]]
        if re.fullmatch(r"[A-Z]+(-[A-Z])?", y):  # 美股个股
            code = y.replace("-", "_")
            if code in _em_us_market:
                return [f"{_em_us_market[code]}.{code}"]
            return [f"{m}.{code}" for m in (105, 106, 107)]
    return []


def bj_ts(text):
    """东财时间是北京时间字符串；按"显示时间"转成秒数，图表横轴直接显示北京时间。"""
    return calendar.timegm(time.strptime(text, "%Y-%m-%d %H:%M"))


def em_kline(symbol, period, end=None):
    """end: YYYYMMDD，取该日（含）之前的历史，用于图表往左拖时加载更早数据。"""
    for sid in em_secids(symbol):
        if period in ("min", "m1"):  # 1 分钟 K 与分时同源：最近 5 个交易日
            data = em_get("/api/qt/stock/trends2/get", {
                "secid": sid, "fields1": "f1,f2,f3,f4,f5,f6,f7,f8",
                "fields2": "f51,f52,f53,f54,f55,f56,f57,f58", "ndays": 5, "iscr": 0})  # 最近 5 个交易日，缩小即可接上前几日
            if not data or not data.get("trends"):
                continue
            bars = []
            for row in data["trends"]:
                f = row.split(",")
                if len(f) < 8:
                    continue
                o, c, h, lo = (fnum(x) for x in f[1:5])
                if not c or not math.isfinite(c) or c <= 0:  # 跳过开盘前的占位记录
                    continue
                observed_open = o if o and math.isfinite(o) and o > 0 else None
                if not o or not math.isfinite(o) or o <= 0:
                    o = bars[-1]["close"] if bars and market_day(bars[-1]["time"]) == f[0][:10] else c
                h = max(x for x in (h, o, c) if x is not None and math.isfinite(x))
                lo = min(x for x in (lo, o, c) if x is not None and math.isfinite(x) and x > 0)
                bars.append({"time": bj_ts(f[0]), "value": c, "open": o, "high": h, "low": lo, "close": c,
                             "volume": fnum(f[5]) or 0, "avg": fnum(f[7]), "observedOpen": observed_open})
            if not bars:
                continue
            return {"type": "line" if period == "min" else "candle", "bars": bars,
                    "prevClose": data.get("preClose"), "source": "东方财富"}
        # 沪深京分钟历史与实时成交价统一，避免向左加载时拼入前复权数据。
        adjusted = not (period in MINUTE_PERIODS and symbol.startswith(("sh", "sz", "bj")))
        data = em_get("/api/qt/stock/kline/get", {
            "secid": sid, "klt": EM_KLT[period], "fqt": int(adjusted), "end": end or "20500101",
            "lmt": 1000 if period in MINUTE_PERIODS else 800,
            "fields1": "f1,f2,f3", "fields2": "f51,f52,f53,f54,f55,f56"})
        if not data or not data.get("klines"):
            continue
        if sid.split(".")[0] in ("105", "106", "107"):
            _em_us_market[sid.split(".")[1]] = sid.split(".")[0]
        bars = []
        for row in data["klines"]:
            f = row.split(",")
            t = bj_ts(f[0]) if " " in f[0] else f[0]
            bars.append({"time": t, "open": float(f[1]), "close": float(f[2]), "high": float(f[3]),
                         "low": float(f[4]), "volume": float(f[5])})
        return {"type": "candle", "bars": bars, "source": "东方财富",
                "adjustment": "前复权" if adjusted else "不复权"}
    raise ValueError("东方财富无数据")


def fallback_kline(symbol, period):
    errors = []
    if symbol.startswith(("sh", "sz", "bj", "hk")) and (period == "min" or period not in MINUTE_PERIODS):
        try:
            return tencent_kline(symbol, period)
        except Exception as e:  # noqa: BLE001
            errors.append(f"腾讯:{e}")
    try:
        return yahoo_kline(to_yahoo_symbol(symbol), period)
    except Exception as e:  # noqa: BLE001
        errors.append(f"雅虎:{e}")
        raise ValueError("；".join(errors)) from e


def spark_points(points, prev, day):
    step = max(1, math.ceil((len(points) - 1) / 59))
    sampled = points[::step]
    if sampled[-1][0] != points[-1][0]:
        sampled.append(points[-1])
    return {"pts": [price for _, price in sampled], "prev": prev, "day": day, "last": points[-1][0]}


def yahoo_session_day(ts, meta):
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    if regular.get("start", 0) <= ts < regular.get("end", 0):
        ts = regular["end"] - 1  # 跨午夜的合约按交易时段结束日归属
    return market_day(ts, meta.get("gmtoffset") or 0)


def yahoo_spark(symbol):
    if symbol.startswith("yf:"):
        ysym = symbol[3:]
        d = cached_swr(("yq", ysym), 12, 180, lambda: yahoo_chart(ysym, "1d", "1m", prepost=True))
    else:
        d = yahoo_chart(to_yahoo_symbol(symbol), "1d", "1m")
    meta = d.get("meta") or {}
    closes = ((d.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    all_points = sorted({t: p for t, p in zip(d.get("timestamp") or [], closes)
                         if isinstance(p, (int, float)) and math.isfinite(p)}.items())
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    reg_start, reg_end = regular.get("start"), regular.get("end")
    if isinstance(reg_start, (int, float)) and isinstance(reg_end, (int, float)):
        reg_points = [(t, p) for t, p in all_points if reg_start <= t <= reg_end]
        points = reg_points or all_points
    else:
        points = all_points
    if not points:
        return None
    return spark_points(points, meta.get("previousClose") or meta.get("chartPreviousClose"),
                        yahoo_session_day(points[-1][0], meta))


def asia_spark(d):
    points = sorted({b["time"] - BJ_OFF: b["value"] for b in d["bars"]
                     if math.isfinite(b["value"]) and b["value"] > 0}.items())
    if not points:
        return None
    day = market_day(points[-1][0], BJ_OFF)
    start = calendar.timegm(time.strptime(day, "%Y-%m-%d")) - BJ_OFF
    first = next(i for i, (t, _) in enumerate(points) if t >= start)
    prev = points[first - 1][1] if first else fnum(d.get("prevClose"))
    return spark_points(points[first:], prev, day)


def spark(symbol):
    def build():
        if symbol.startswith("yf:"):
            return yahoo_spark(symbol)
        now = time.time()
        today = asia_quote_day(now, time.gmtime(now + BJ_OFF).tm_wday < 5)
        sources = (em_kline, tencent_kline) if symbol.startswith("hk") else (tencent_kline, em_kline)
        latest = None
        for source in sources:
            try:
                data = asia_spark(source(symbol, "min"))
            except Exception:  # noqa: BLE001  单个数据源失败时继续取备用源
                continue
            if data and (not latest or data["last"] > latest["last"]):
                latest = data
                if not today or data["day"] >= today:
                    break
        return latest or yahoo_spark(symbol)
    return cached_swr(("spark", symbol), 15, 300, build)


def sparks(symbols):
    futs = {SPARK_POOL.submit(spark, s): s for s in dict.fromkeys(symbols[:80])}
    done, pending = wait(futs, timeout=12)
    out = {}
    for f in done:
        try:
            out[futs[f]] = f.result()
        except Exception:  # noqa: BLE001
            out[futs[f]] = None
    for f in pending:
        f.cancel()
        out[futs[f]] = None
    return out


def minute_anchor(stamp):
    # 上午自 09:30 起算，午休后自 13:00 重新起算，尤其不能将 10:30 对齐到整点。
    midnight = stamp - stamp % 86400
    return midnight + (34200 if stamp % 86400 < 46800 else 46800)


def sina_minutes(symbol, period):
    scale = 1 if period == "min" else int(period[1:])
    url = ("https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData"
           f"?symbol={symbol}&scale={scale}&ma=no&datalen=1023")
    rows = json.loads(http_get(url, timeout=3))
    bars = []
    for row in rows:
        stamp = calendar.timegm(time.strptime(row["day"], "%Y-%m-%d %H:%M:%S"))
        if (stamp - minute_anchor(stamp)) % (scale * 60):
            raise ValueError("新浪分钟线时间未对齐")
        bars.append({"time": stamp, **{key: float(row[key]) for key in ("open", "high", "low", "close")},
                     "volume": float(row["volume"]) / 100})
    if period == "min" and bars:
        bars = [b for b in bars if b["time"] // 86400 == bars[-1]["time"] // 86400]
        for bar in bars:
            bar["value"] = bar["close"]
    return {"type": "line" if period == "min" else "candle", "bars": bars, "source": "新浪"}


def tencent_minutes(symbol, period):
    url = f"https://ifzq.gtimg.cn/appstock/app/kline/mkline?param={symbol},{period},,320"
    rows = json.loads(http_get(url, timeout=3))["data"][symbol][period]
    bars = [{"time": calendar.timegm(time.strptime(row[0], "%Y%m%d%H%M")),
             "open": float(row[1]), "close": float(row[2]), "high": float(row[3]),
             "low": float(row[4]), "volume": float(row[5])} for row in rows]
    return {"type": "candle", "bars": bars, "source": "腾讯"}


def yahoo_end_bars(bars, step):
    return [dict(b, time=b["time"] + step) for b in bars
            if 34200 <= b["time"] % 86400 < 41400 or 46800 <= b["time"] % 86400 < 54000]


def mainland_minutes(symbol, period):
    """按交易时钟验收，主源每次缓存到期重新尝试。时间均为北京时间显示坐标。"""
    step = 60 if period == "min" else int(period[1:]) * 60
    errors, best = [], None
    sources = [("新浪", sina_minutes), ("东方财富", em_kline),
               ("雅虎", lambda s, p: yahoo_kline(to_yahoo_symbol(s), p))]
    if period == "min":
        sources = [("腾讯", tencent_kline), ("东方财富", em_kline), ("新浪", sina_minutes)]
    elif period in ("m1", "m5"):
        sources.insert(2, ("腾讯", tencent_minutes))
    forming = completed = None
    for name, load in sources:
        try:
            data = load(symbol, period)
            bars = data["bars"]
            prev = 0
            for bar in bars:
                t = bar["time"]
                o, h, low, c, v = (bar[k] for k in ("open", "high", "low", "close", "volume"))
                if not (t > prev and t % 60 == 0 and 0 < low <= min(o, c) <= max(o, c) <= h
                        and all(math.isfinite(x) for x in (o, h, low, c, v)) and v >= 0):
                    raise ValueError("分钟线数据异常")
                prev = t
            if not bars:
                raise ValueError("缺少分钟线")
            session, reference = quote_provider._asia_session(symbol, time.time())
            mark = reference + BJ_OFF
            if name == "雅虎":
                bars = yahoo_end_bars(bars, step)
            if step > 60:
                # 13:00 是复市时点，第一根完整的多分钟线要到 13:00 + step。
                bars = [bar for bar in bars if bar["time"] % 86400 != 46800]
            anchor = minute_anchor(mark)
            expected = anchor + (mark - anchor) // step * step
            if expected % 86400 == 46800:
                expected -= 5400
            # 形成中 K 线不替代已完成行情。仅有形成中数据时明确标记。
            while bars and (not bars[-1]["volume"] or bars[-1]["time"] > mark):
                end = bars[-1]["time"]
                if (period == "m60" and bars[-1]["volume"] and session == "open"
                        and mark < end <= mark + step and not (end - anchor) % step):
                    return {**data, "bars": bars, "forming": True}
                if (len(bars) == 1 and bars[-1]["volume"] and session == "open"
                        and mark < end <= mark + step and not (end - anchor) % step and not forming):
                    forming = {**data, "bars": bars, "forming": True}
                bars = bars[:-1]
            if not bars:
                raise ValueError("缺少有效分钟线")
            last = bars[-1]["time"]
            if ((last - minute_anchor(last)) % step or not
                    (34200 <= last % 86400 <= 41400 or 46800 <= last % 86400 <= 54000)):
                raise ValueError("分钟线时间未对齐或不在交易时段")
            data = {**data, "bars": bars}
            if last >= expected:
                if period == "m60" and mark - last > 120:
                    completed = completed or data
                    continue
                return data
            if best is None or last > best["bars"][-1]["time"]:
                best = data
        except Exception as exc:
            errors.append(f"{name}: {exc}")
    if completed:
        return completed
    if forming and not best:
        return forming
    if best:
        return {**best, "minuteWarning": "图表滞后，暂无更新的分钟线"}
    raise ValueError("；".join(errors) or "缺少有效分钟线")


def kline(symbol, period):
    """period: min(分时) / m1 m5 m15 m30 m60（分钟K）/ day / week / month。
    沪深京盘中图按时效选源，其余周期先请求东财，0.6 秒后并发备用源。"""
    if period not in EM_KLT and period != "min":
        raise ValueError("不支持的周期: " + period)
    if period in MINUTE_PERIODS and re.fullmatch(r"(sh|sz|bj)\d{6}", symbol):
        return mainland_minutes(symbol, period)
    if not em_secids(symbol) or _em_breaker.is_open("eastmoney"):
        return fallback_kline(symbol, period)
    primary = POOL.submit(em_kline, symbol, period)
    try:
        return primary.result(timeout=0.6)
    except FutureTimeout:
        pass
    except Exception:  # noqa: BLE001
        return fallback_kline(symbol, period)
    backup = POOL.submit(fallback_kline, symbol, period)
    pending, last_err = {primary, backup}, None
    while pending:
        done, pending = wait(pending, return_when=FIRST_COMPLETED)
        for f in done:
            try:
                return f.result()
            except Exception as e:  # noqa: BLE001
                last_err = e
    raise last_err


def tencent_kline(symbol, period):
    if period == "min":
        # 多日接口也包含当日分钟，避免单日入口在盘中返回 HTTP 501。
        base = "https://web.ifzq.gtimg.cn/appstock/app"
        try:
            d = json.loads(http_get(f"{base}/day/query?code={symbol}", timeout=4))
            sessions = d["data"][symbol]["data"]
            node = max((day for day in sessions if day.get("date") and day.get("data")), key=lambda day: day["date"])
        except (OSError, KeyError, ValueError, TypeError):
            d = json.loads(http_get(f"{base}/minute/query?code={symbol}", timeout=4))
            node = d["data"][symbol]["data"]
        date = node["date"]
        bars, last_vol = [], 0.0
        for row in node["data"]:
            fields = row.split()
            if len(fields) < 3:
                continue
            hhmm, price, cumvol = fields[:3]
            pv = fnum(price)
            if not pv or not math.isfinite(pv) or pv <= 0:
                continue
            # 按"显示时间"转成 UTC 秒数，图表横轴直接显示北京时间，不受本机时区影响
            ts = calendar.timegm(time.strptime(date + hhmm, "%Y%m%d%H%M"))
            domestic = symbol.startswith(("sh", "sz", "bj"))
            if domestic and hhmm > "1500":
                continue
            total_vol = fnum(cumvol)
            vol = (total_vol - last_vol) if total_vol is not None else 0
            if total_vol is not None:
                last_vol = total_vol
            bars.append({"time": int(ts), "value": pv, "open": pv, "high": pv, "low": pv, "close": pv,
                         "volume": max(vol, 0)})
            # 腾讯沪深股票、基金累计量按手，累计额按元。指数成交额不能推导指数点位。
            if (domestic and not symbol.startswith(("sh000", "sz399")) and
                    len(fields) >= 4 and total_vol and total_vol > 0):
                amount = fnum(fields[3])
                avg = amount / (total_vol * 100) if amount else None
                if avg and 0.65 * pv < avg < 1.35 * pv:
                    bars[-1]["avg"] = avg
        return {"type": "line", "bars": bars, "source": "腾讯"}
    d = json.loads(http_get(
        f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},{period},,,640,qfq"))
    node = d["data"][symbol]
    rows = node.get("qfq" + period) or node.get(period) or []
    bars = [{"time": r[0], "open": float(r[1]), "close": float(r[2]), "high": float(r[3]),
             "low": float(r[4]), "volume": float(r[5])} for r in rows]
    if not bars:
        raise ValueError("腾讯K线为空")
    adjusted = bool(node.get("qfq" + period))
    if adjusted and symbol.startswith(("sh5", "sz1")):
        # 前复权最新一期与原价收盘相同，但腾讯可能将基金价格舍入至两位。
        raw = json.loads(http_get(
            f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={symbol},{period},,,2,", timeout=3))
        last = raw["data"][symbol][period][-1]
        if last[0] != bars[-1]["time"] or abs(float(last[2]) - bars[-1]["close"]) > 0.00501:
            raise ValueError("腾讯基金最新收盘时间或价格不一致")
        bars[-1]["close"] = float(last[2])
        if period == "day":
            bars[-1].update(open=float(last[1]), high=float(last[3]), low=float(last[4]))
        bars[-1]["high"] = max(bars[-1]["high"], bars[-1]["close"])
        bars[-1]["low"] = min(bars[-1]["low"], bars[-1]["close"])
    return {"type": "candle", "bars": bars, "source": "腾讯",
            "adjustment": "前复权" if adjusted else "不复权"}


YF_IV = {"min": ("5d", "1m"), "m1": ("5d", "1m"), "m5": ("1mo", "5m"), "m15": ("1mo", "15m"),
         "m30": ("1mo", "30m"), "m60": ("6mo", "60m"), "day": ("2y", "1d"), "week": ("10y", "1wk"),
         "month": ("max", "1mo")}


def yahoo_kline(ysym, period, period1=None, period2=None):
    domestic = ysym.endswith((".SS", ".SZ", ".BJ"))
    if domestic and period in ("week", "month"):
        # 雅虎周/月接口可能在完整周期后另附当日快照。以日线聚合，避免重复计算。
        end = int(time.time())
        start = end - 3660 * 86400 if period == "week" else 1
        daily = yahoo_kline(ysym, "day", period1=start, period2=end)
        groups = {}
        for b in daily["bars"]:
            day = date.fromisoformat(b["time"])
            key = day.isocalendar()[:2] if period == "week" else (day.year, day.month)
            if key not in groups:
                groups[key] = dict(b)
            else:
                row = groups[key]
                row.update(time=b["time"], close=b["close"], high=max(row["high"], b["high"]),
                           low=min(row["low"], b["low"]), volume=row["volume"] + b["volume"])
        return {**daily, "bars": list(groups.values()), "source": "雅虎日线合成"}
    rng, iv = YF_IV[period]
    r = yahoo_chart(ysym, rng, iv, period1=period1, period2=period2)
    ts = r.get("timestamp") or []
    q = (r.get("indicators") or {}).get("quote", [{}])[0]
    off = r["meta"].get("gmtoffset", 0)
    intraday = period in MINUTE_PERIODS
    bars = []
    for i, t in enumerate(ts):
        o, h, l, c, v = (q.get(k, [None] * len(ts))[i] for k in ("open", "high", "low", "close", "volume"))
        if c is None:
            continue
        o = o if o is not None else c
        h = h if h is not None else c
        l = l if l is not None else c
        if intraday:
            b = {"time": t + BJ_OFF, "open": o, "high": h, "low": l, "close": c, "volume": v or 0}
            if period == "min":
                b["value"] = c
        else:
            b = {"time": time.strftime("%Y-%m-%d", time.gmtime(t + off)), "open": o, "high": h, "low": l,
                 "close": c, "volume": v or 0}
        bars.append(b)
    dedup = {}
    for b in bars:  # 去重（雅虎偶尔给同一时间两条）
        dedup[b["time"]] = b
    bars = sorted(dedup.values(), key=lambda b: b["time"])
    if domestic:
        # 雅虎会额外附一条带秒的即时快照，不能当成已成交的分钟 K。
        if intraday:
            bars = [b for b in bars if not (b["time"] % 60 and b["volume"] == 0)]
        for bar in bars:
            bar["volume"] /= 100
    return {"type": "line" if period == "min" else "candle", "bars": bars, "source": "雅虎",
            **({"adjustment": "原始报价"} if domestic and not intraday else {})}


def to_yahoo_symbol(symbol):
    if symbol.startswith(("sh", "sz", "bj")):
        return a_to_yahoo(symbol)
    if symbol.startswith("hk"):
        return hk_to_yahoo(symbol)
    return symbol[3:]


# 雅虎各周期能回溯的窗口（天）：1 分钟只保留最近 30 天、每次最多 7 天；5–30 分钟 60 天；60 分钟 730 天
YF_SPAN = {"min": 7, "m1": 7, "m5": 55, "m15": 55, "m30": 55, "m60": 700}


def older_kline(symbol, period, before):
    """图表往左拖到头时加载更早的数据。before 是当前最早一根的时间（分钟级为北京时间秒数，日线为日期）。
    先用东方财富（日线可到上市首日；5–60 分钟线约两个月），不够再用雅虎（1 分钟约 30 天、60 分钟约两年）。"""
    if isinstance(before, str):
        end = before.replace("-", "")
    else:
        end = time.strftime("%Y%m%d", time.gmtime(before))
    bars = []
    if period not in ("min", "m1"):
        try:
            bars = [b for b in em_kline(symbol, period, end)["bars"] if b["time"] < before]
        except Exception:  # noqa: BLE001
            bars = []
    if not bars and period in YF_SPAN and not isinstance(before, str):
        real_end = before - BJ_OFF
        # 雅虎只保留最近一段时间的分钟数据，起点不能早于这个界限，否则整段请求会失败
        limit = {"min": 29, "m1": 29, "m60": 729}.get(period, 59)
        start = max(real_end - YF_SPAN[period] * 86400, time.time() - limit * 86400 + 3600)
        try:
            if start >= real_end:
                raise ValueError("超出雅虎可回溯范围")
            d = yahoo_kline(to_yahoo_symbol(symbol), period, period1=start, period2=real_end)
            if re.fullmatch(r"(sh|sz|bj)\d{6}", symbol) and period in MINUTE_PERIODS:
                d["bars"] = yahoo_end_bars(d["bars"], 60 if period == "min" else int(period[1:]) * 60)
            bars = [b for b in d["bars"] if b["time"] < before]
        except Exception:  # noqa: BLE001
            bars = []
    return {"type": "line" if period == "min" else "candle", "bars": bars,
            **({"adjustment": "前复权"} if period not in MINUTE_PERIODS else {})}


# ---------------- 搜索（腾讯智能提示） ----------------
def search(q):
    text = http_get("https://smartbox.gtimg.cn/s3/?v=2&t=all&q=" + urllib.parse.quote(q),
                    encoding="utf-8")
    m = re.search(r'v_hint="([^"]*)"', text)
    out = []
    if not m or not m.group(1) or m.group(1) == "N":
        return out
    for item in m.group(1).split("^"):
        f = item.split("~")
        if len(f) < 3:
            continue
        mkt, code, name = f[0], f[1], f[2].encode().decode("unicode_escape", errors="ignore")
        if mkt in ("sh", "sz", "bj"):
            out.append({"symbol": mkt + code, "name": name})
        elif mkt == "hk":
            out.append({"symbol": "hk" + code, "name": name})
        elif mkt == "us":
            out.append({"symbol": "yf:" + code.split(".")[0].upper(), "name": name})
    return out[:10]


# ---------------- 扩展模块（各自一个文件，互不冲突） ----------------
# ecocal.py 投资日历：提供 handle(qs)（不叫 calendar.py，免得和标准库 calendar 重名）
try:
    import ecocal  # noqa: E402
except ImportError:
    ecocal = None
try:
    import updater  # noqa: E402
except ImportError:
    updater = None


def restart_command():
    """更新后用来启动新版本的命令：沿用当前入口（desktop.py 或 server.py）。"""
    entry = os.path.abspath(sys.argv[0])
    exe = sys.executable
    if os.name == "nt" and os.path.basename(entry).lower() == "desktop.py":
        w = os.path.join(os.path.dirname(exe), "pythonw.exe")
        exe = w if os.path.exists(w) else exe
    args = [a for a in sys.argv[1:]]
    if os.path.basename(entry).lower() == "server.py" and "--no-browser" not in args:
        args.append("--no-browser")  # 浏览器版：旧页面会自己刷新，不再新开标签页
    return [exe, entry] + args


# ---------------- HTTP 服务 ----------------
_STATIC_CACHE = {}
_STATIC_LOCK = threading.Lock()
_MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".txt": "text/plain; charset=utf-8",
}
_COMPRESSIBLE_EXTS = {".html", ".css", ".js", ".json", ".svg", ".txt"}
_DEFAULT_TICKER_SYMBOLS = [
    "sh000001", "sz399001", "sz399006", "sh000300", "hkHSI",
    "yf:YM=F", "yf:NQ=F", "yf:ES=F", "yf:^N225", "yf:^KS11", "yf:^GDAXI", "yf:^FTSE",
    "yf:GC=F", "yf:CL=F", "yf:CNH=X", "yf:BTC-USD",
]


def _get_static_entry(abs_path):
    st = os.stat(abs_path)
    sig = (st.st_mtime_ns, st.st_size)
    with _STATIC_LOCK:
        hit = _STATIC_CACHE.get(abs_path)
        if hit and hit[0] == sig:
            return hit
    with open(abs_path, "rb") as f:
        raw = f.read()
    ext = os.path.splitext(abs_path)[1].lower()
    ctype = _MIME.get(ext) or mimetypes.guess_type(abs_path)[0] or "application/octet-stream"
    etag = f'"{st.st_size:x}-{st.st_mtime_ns:x}"'
    gz = gzip.compress(raw, compresslevel=6) if ext in _COMPRESSIBLE_EXTS and len(raw) >= 256 else None
    entry = (sig, etag, ctype, raw, gz)
    with _STATIC_LOCK:
        _STATIC_CACHE[abs_path] = entry
    return entry


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.join(ROOT, "static"), **kw)

    def log_message(self, fmt, *args):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        use_gzip = (
            len(body) >= 1024
            and "gzip" in (self.headers.get("Accept-Encoding") or "").lower()
        )
        if use_gzip:
            body = gzip.compress(body, compresslevel=5)
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self._cache_control_sent = True
        self.end_headers()
        self.wfile.write(body)

    def _serve_static(self, rel_path):
        static_root = os.path.abspath(os.path.join(ROOT, "static"))
        clean = urllib.parse.unquote(rel_path).lstrip("/")
        abs_path = os.path.abspath(os.path.join(static_root, clean))
        try:
            if os.path.commonpath([static_root, abs_path]) != static_root or not os.path.isfile(abs_path):
                return self.send_error(404)
            _, etag, ctype, raw, gz = _get_static_entry(abs_path)
        except OSError:
            return self.send_error(404)

        cache_ctrl = (
            "public, max-age=31536000, immutable"
            if os.path.basename(abs_path) == "klinecharts-9.8.12.js"
            else "no-cache"
        )
        inm = self.headers.get("If-None-Match") or ""
        if inm and (inm.strip() == etag or etag in [x.strip() for x in inm.split(",")]):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_ctrl)
            self.send_header("Content-Length", "0")
            self._cache_control_sent = True
            self.end_headers()
            return

        use_gzip = (
            gz is not None
            and len(gz) < len(raw)
            and "gzip" in (self.headers.get("Accept-Encoding") or "").lower()
        )
        payload = gz if use_gzip else raw
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_ctrl)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(payload)))
        self._cache_control_sent = True
        self.end_headers()
        self.wfile.write(payload)

    def end_headers(self):
        # 静态文件不让 WebView 缓存，更新后重开即生效
        if not self.path.startswith("/api/") and not getattr(self, "_cache_control_sent", False):
            self.send_header("Cache-Control", "no-cache")
        self._cache_control_sent = False
        super().end_headers()

    def do_POST(self):
        # 新版本启动时请求旧版本退出（只接受本机请求）
        path = urllib.parse.urlparse(self.path).path
        if self.client_address[0] != "127.0.0.1":
            return self.send_json({"error": "forbidden"}, 403)
        if path.startswith("/api/portfolio/"):
            return self.handle_portfolio(path, write=True)
        if path == "/api/shutdown":
            self.send_json({"ok": True, "version": VERSION})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            # 整个进程退出（桌面版连同旧窗口一起关掉），让新版本接管
            threading.Timer(0.6, lambda: os._exit(0)).start()
            return
        if path == "/api/update/apply":
            if updater is None:
                return self.send_json({"error": "updater 不可用"}, 501)
            try:
                query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                channel = query.get("channel", [CHANNEL])[0]
                ok = updater.start_update(restart_command(), VERSION, CHANNEL, channel, query.get("version", [None])[0])
            except Exception as e:  # noqa: BLE001
                return self.send_json({"error": f"检查更新失败：{e}"}, 502)
            return self.send_json({"ok": ok, **updater.status()})
        self.send_json({"error": "not found"}, 404)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(u.query)
        if u.path == "/api/portfolio" or u.path.startswith("/api/portfolio/"):
            return self.handle_portfolio(u.path)
        if u.path in ("/portfolio", "/portfolio/"):
            return self._serve_static("/portfolio/index.html")
        if u.path == "/api/version":
            return self.send_json({"version": VERSION, "build": BUILD, "channel": CHANNEL, "pid": os.getpid()})
        if u.path == "/api/update/check":
            if updater is None:
                return self.send_json({"error": "updater 不可用"}, 501)
            try:
                return self.send_json(updater.check(VERSION, CHANNEL, qs.get("channel", [CHANNEL])[0], force=qs.get("force", ["0"])[0] == "1"))
            except Exception as e:  # noqa: BLE001
                return self.send_json({"error": f"检查更新失败：{e}"}, 502)
        if u.path == "/api/update/status":
            return self.send_json(updater.status() if updater else {"status": "error", "message": "updater 不可用"})
        try:
            if u.path == "/api/quotes":
                syms = [s for s in (qs.get("s", [""])[0]).split(",") if s]
                return self.send_json(get_quotes(syms))
            if u.path == "/api/session-compare":
                import session_compare
                return self.send_json(session_compare.compare(qs.get("s", [""])[0], qs.get("ref", [""])[0],
                                                               cached, tencent_kline, yahoo_chart, em_kline))
            if u.path == "/api/industry-strength":
                import industry_strength
                return self.send_json(industry_strength.handle(qs.get("s", [""])[0], quote_loader=tencent_quotes,
                                                               http_get=http_get))
            if u.path == "/api/etf-peers":
                import etf_peers
                symbol = qs.get("s", [""])[0]
                return self.send_json(etf_peers.compare(symbol, tencent_quotes, cached, http_get))
            if u.path == "/api/etf-decomposition":
                import etf_decomposition
                symbol = qs.get("s", [""])[0]
                return self.send_json(etf_decomposition.compare(
                    symbol, cached, tencent_kline, em_kline, yahoo_chart, tencent_quotes))
            if u.path == "/api/group-reference":
                symbol = qs.get("s", [""])[0]
                day = qs.get("day", [""])[0]
                if symbol not in US_GROUP_REFERENCES or day != asia_quote_day(time.time(), True):
                    return self.send_json({"error": "无效参考标的或 A 股日期"}, 400)
                result = cached(("group-reference", symbol, day), 300,
                                lambda: us_group_reference(symbol, day))
                return self.send_json({"reference": result})
            if u.path == "/api/spark":
                syms = [x for x in (qs.get("s", [""])[0]).split(",") if x]
                return self.send_json(sparks(syms))
            if u.path == "/api/kline":
                s, p = qs["s"][0], qs.get("p", ["day"])[0]
                before = qs.get("before", [""])[0]
                if before:  # 往左拖时加载更早历史
                    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", before):
                        bv = before
                    elif re.fullmatch(r"\d{9,11}", before):
                        bv = int(before)
                    else:
                        return self.send_json({"error": "bad before"}, 400)
                    return self.send_json(cached(("k", s, p, before), 300, lambda: older_kline(s, p, bv)))
                ttl = 10 if p in MINUTE_PERIODS else 60
                return self.send_json(cached(("k", s, p), ttl, lambda: kline(s, p)))
            if u.path == "/api/fund-nav":
                codes = urllib.parse.parse_qs(u.query, keep_blank_values=True).get("code", [])
                if len(codes) != 1 or not re.fullmatch(r"[0-9]{6}", codes[0]):
                    return self.send_json({"error": "Invalid fund code"}, 400)
                import portfolio_market
                code = codes[0]
                return self.send_json(cached(("fund-nav", code), 300,
                                             lambda: portfolio_market.fund_nav_history(code, http_get=http_get)))
            if u.path == "/api/notices":
                import notices
                return self.send_json(notices.handle(qs))
            if u.path == "/api/calendar":
                if ecocal is None:
                    return self.send_json({"error": "ecocal.py 尚未就绪"}, 501)
                return self.send_json(ecocal.handle(qs))
            if u.path == "/api/search":
                return self.send_json(search(qs.get("q", [""])[0]))
        except Exception as e:  # noqa: BLE001
            return self.send_json({"error": str(e)}, 502)
        return self._serve_static("/index.html" if u.path == "/" else u.path)

    def handle_portfolio(self, path, *, write=False):
        host = self.headers.get("Host")
        allowed_hosts = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        origin = self.headers.get("Origin")
        if host not in allowed_hosts or (origin is not None and origin != f"http://{host}"):
            return self.send_json({"error": "仅支持本机同源请求"}, 403)
        if not write and self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
            return self.send_json({"error": "仅支持本机同源请求"}, 403)
        try:
            import portfolio_api
            if not write:
                return self.send_json(portfolio_api.read(
                    path, get_quotes=get_quotes, http_get=http_get, yahoo_chart=yahoo_chart))
            if self.headers.get_content_type() != "application/json":
                return self.send_json({"error": "需要 JSON 请求体"}, 415)
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8 * 1024 * 1024:
                return self.send_json({"error": "请求体为空或超过 8 MiB"}, 413)
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                raise ValueError("需要 JSON 对象")
            return self.send_json(portfolio_api.write(path, payload))
        except ValueError as exc:
            return self.send_json({"error": str(exc)}, getattr(exc, "status", 400))
        except KeyError:
            return self.send_json({"error": "接口不存在"}, 404)
        except Exception as exc:
            print(f"持仓驾驶舱请求失败：{type(exc).__name__}: {exc}", file=sys.stderr)
            return self.send_json({"error": f"持仓驾驶舱请求失败 · {type(exc).__name__}: {exc}"}, 503)


def port_free(host, port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        s.bind((host, port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def _startup_warmup():
    try:
        POOL.submit(get_quotes, _DEFAULT_TICKER_SYMBOLS)
    except Exception:  # noqa: BLE001
        pass
    if ecocal is not None:
        try:
            POOL.submit(ecocal.handle, {})
        except Exception:  # noqa: BLE001
            pass
    db_path = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~/.config"),
                           "TradingBoard", "portfolio.sqlite3")
    if os.path.isfile(db_path):
        def _warm_portfolio():
            try:
                import portfolio_api
                portfolio_api.read("/api/portfolio/snapshot",
                                   get_quotes=get_quotes, http_get=http_get, yahoo_chart=yahoo_chart)
            except Exception:  # noqa: BLE001
                pass
        try:
            POOL.submit(_warm_portfolio)
        except Exception:  # noqa: BLE001
            pass


def take_over_port():
    """端口上如果是别的版本的看板，请它退出（更新后重启、或用户重复打开时）。"""
    if port_free("127.0.0.1", PORT):
        return
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/version", timeout=1) as r:
            v = json.loads(r.read().decode("utf-8")).get("version")
    except Exception:  # noqa: BLE001
        return
    if v == VERSION:
        return
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/shutdown", data=b"", method="POST")
        urllib.request.urlopen(req, timeout=2).read()
    except Exception:  # noqa: BLE001
        pass
    for _ in range(40):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/version", timeout=0.3)
            time.sleep(0.1)
        except Exception:  # noqa: BLE001
            return


def main(ready_event=None):
    take_over_port()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    if ready_event is not None:
        ready_event.set()
    threading.Thread(target=_startup_warmup, daemon=True, name="board-warmup").start()
    url = f"http://127.0.0.1:{PORT}"
    print(f"交易看板 v{VERSION}（{BUILD}）已启动：{url}  （Ctrl+C 退出）")
    if "--no-browser" not in sys.argv:
        import webbrowser
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
