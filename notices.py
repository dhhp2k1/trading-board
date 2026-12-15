"""On-demand security and fund announcements."""
import html
import json
import re
import threading
import time
import urllib.parse
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import http_pool

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TradingBoard/1.0"
_POOL = ThreadPoolExecutor(max_workers=8)
_cache = {}
_lock = threading.Lock()
_refreshing = set()
_received = OrderedDict()
_BJ = timezone(timedelta(hours=8))

def _get(url, timeout=8, referer=None):
    return http_pool.get_text(url, referer=referer, timeout=timeout, ua=UA, headers={"Accept": "*/*"})


def _store_cached(key, val):
    now = time.time()
    with _lock:
        received = int(now)
        for item in val:
            item_id = (item["src"], item["id"])
            item["received"] = _received.setdefault(item_id, received)
            _received.move_to_end(item_id)
        while len(_received) > 10000:
            _received.popitem(last=False)
        _cache[key] = (now, val)


def _refresh_cached(key, fn):
    try:
        val = fn()
        _store_cached(key, val)
    except Exception:  # noqa: BLE001
        pass
    finally:
        with _lock:
            _refreshing.discard(key)


def _cached(key, ttl, fn):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit:
            age = now - hit[0]
            if age < ttl:
                return hit[1]
            if age < 600:
                if key not in _refreshing:
                    _refreshing.add(key)
                    try:
                        _POOL.submit(_refresh_cached, key, fn)
                    except Exception:  # noqa: BLE001
                        _refreshing.discard(key)
                return hit[1]
    try:
        val = fn()
    except Exception:
        # 失败时若有旧数据就先用旧的（最多 10 分钟），避免面板一闪而空
        if hit and now - hit[0] < 600:
            return hit[1]
        raise
    _store_cached(key, val)
    return val


def _strip(s):
    s = re.sub(r"<br\s*/?>|</p>", "\n", s or "", flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    return html.unescape(s).strip()


def fetch_notices(symbol, fund=False):
    code = symbol.removeprefix("fund:") if symbol.startswith("fund:") else symbol[2:]
    if fund:
        query = urllib.parse.urlencode({"callback": "cb", "fundcode": code, "pageIndex": 1,
                                       "pageSize": 15, "type": 0})
        raw = _get("https://api.fund.eastmoney.com/f10/JJGG?" + query,
                   referer="https://fundf10.eastmoney.com/").strip()
        if raw.startswith("cb("):
            raw = raw[3:].removesuffix(";").removesuffix(")")
        payload = json.loads(raw)
        if payload.get("Success") is False or "Data" not in payload:
            raise ValueError("Invalid fund notice response")
        rows = [(i.get("ID"), i.get("TITLE"), i.get("PUBLISHDATEDesc") or i.get("PUBLISHDATE"),
                 None) for i in payload["Data"] or [] if i.get("FUNDCODE", code) == code]
    else:
        query = urllib.parse.urlencode({"sr": -1, "page_size": 15, "page_index": 1, "ann_type": "A",
                                       "client_source": "web", "stock_list": code})
        payload = json.loads(_get("https://np-anotice-stock.eastmoney.com/api/security/ann?" + query,
                                  referer="https://data.eastmoney.com/"))
        data = payload.get("data") or {}
        if payload.get("success") == 0 or "list" not in data:
            raise ValueError("Invalid security notice response")
        rows = [(i.get("art_code"), i.get("title"), i.get("notice_date"), i.get("display_time"))
                for i in data["list"] or []
                if not i.get("codes") or any(x.get("stock_code") == code for x in i["codes"])]

    out = []
    for article, title, day, published in rows:
        if not isinstance(article, str) or not re.fullmatch(r"AN[0-9]+", article) or not title:
            continue
        date = (day or "")[:10]
        try:
            time.strptime(date, "%Y-%m-%d")
        except ValueError:
            continue
        display_time = str(published or "").replace("T", " ")[:19]
        ts = 0
        try:
            if display_time[11:] != "00:00:00":
                ts = int(datetime.strptime(display_time, "%Y-%m-%d %H:%M:%S").replace(tzinfo=_BJ).timestamp())
        except ValueError:
            pass
        url = (f"https://fund.eastmoney.com/gonggao/{code},{article}.html" if fund
               else f"https://data.eastmoney.com/notices/detail/{code}/{article}.html")
        out.append({"id": f"notice:{article}", "src": "notice", "srcName": "天天基金" if fund else "东方财富",
                    "kind": "notice", "time": ts, "date": date, "title": _strip(title),
                    "text": "", "url": url, "level": 0, "tags": [], "symbols": [symbol]})
    return out



def handle(qs):
    code = qs.get("s", [""])[0]
    jobs = {}
    listed = re.fullmatch(r"(?:sh|sz|bj)[0-9]{6}", code)
    if listed:
        jobs["证券公告"] = False
    if re.fullmatch(r"fund:[0-9]{6}", code) or (listed and qs.get("etf") == ["1"]):
        jobs["基金公告"] = True

    def read(fund):
        return _cached((code, fund), 180, lambda: fetch_notices(code, fund))

    tasks = {name: _POOL.submit(read, fund) for name, fund in jobs.items()}
    items, sources = [], []
    for name, job in tasks.items():
        try:
            rows = job.result(timeout=12)
            items.extend(rows)
            sources.append({"id": name, "ok": True, "count": len(rows)})
        except Exception:
            sources.append({"id": name, "ok": False})
    return {"symbol": code, "items": items, "sources": sources, "ts": int(time.time())}
