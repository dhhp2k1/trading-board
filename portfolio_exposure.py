"""On-demand public equity disclosures. Never send account or balance data."""
import html
import json
import re
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date
from functools import lru_cache
from pathlib import Path
from threading import Lock
from time import monotonic

from portfolio_market import _listed_fund, _listed_symbol

_POOL = ThreadPoolExecutor(max_workers=5, thread_name_prefix="disclosure")
_LOCK = Lock()
_CACHE = {}


@lru_cache(maxsize=1)
def industries():
    doc = json.loads(Path(__file__).with_name("industry_members.json").read_text("utf-8"))
    return doc["snapshotDay"], {symbol[2:]: group["name"] for group in doc["industries"]
                                for symbol in group["symbols"]}


def clean(cell):
    return "".join(html.unescape(re.sub("<[^>]*>", "", cell)).split())


def parse(text, today):
    for section in re.split(r"<h4\b", text, flags=re.I)[1:]:
        stamp = re.search(r"\d{4}-\d{2}-\d{2}", section.split("</h4>")[0])
        if not stamp or date.fromisoformat(stamp[0]) > today:
            continue
        headers = [clean(s) for s in re.findall(r"<th\b[^>]*>(.*?)</th>", section, re.S | re.I)]
        if not all(k in headers for k in ("股票代码", "股票名称", "占净值比例")):
            continue
        stocks = {}
        for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", section, re.S | re.I):
            cells = [clean(s) for s in re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)]
            row = dict(zip(headers, cells))
            code, name, pct = (row.get(k, "") for k in ("股票代码", "股票名称", "占净值比例"))
            if not code or not name or not re.fullmatch(r"\d+(?:\.\d+)?%", pct):
                continue
            weight = float(pct[:-1])
            if 0 < weight <= 100:
                stocks[code] = {"code": code, "name": name, "pct": weight,
                                "industry": industries()[1].get(code)}
        if stocks and sum(s["pct"] for s in stocks.values()) <= 100.01:
            return {"date": stamp[0], "stocks": list(stocks.values())}
        return None
    return None


def fetch(code, get, today):
    url = ("https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc"
           f"&code={code}&topline=10000&year=&month=")
    try:
        return parse(get(url, referer="https://fundf10.eastmoney.com/", timeout=4), today)
    except (ValueError, TypeError, OSError):
        return None


def reports(snapshot, get, today):
    funds = {}
    for h in snapshot["holdings"]:
        if not h["shares"]:
            continue
        symbol = _listed_symbol(h)
        if h["channel"] == "场内" and not _listed_fund(symbol):
            continue
        code = symbol[2:] if h["channel"] == "场内" else h["code"]
        if re.fullmatch("[0-9]{6}", code):
            funds[h["id"]] = code
    jobs = {}
    with _LOCK:
        for code in set(funds.values()):
            expires, job = _CACHE.get(code, (0, None))
            if expires <= monotonic():
                job = _POOL.submit(fetch, code, get, today)
                _CACHE[code] = (monotonic() + 1800, job)
            jobs[code] = job
    done, _ = wait(jobs.values(), timeout=9)
    reports_by_code = {code: job.result() for code, job in jobs.items() if job in done}
    with _LOCK:
        for code, report in reports_by_code.items():
            if not report:
                _CACHE.pop(code, None)
    return {"revision": snapshot["revision"], "funds": funds, "reports": reports_by_code,
            "industryDate": industries()[0]}
