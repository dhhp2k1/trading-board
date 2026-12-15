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

from portfolio_market import LINKS, _listed_fund, _listed_symbol
from portfolio_overseas import issuer, classifications, chinese_names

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


def summary_report(text, today):
    start = text.find("股票名称</th>")
    if start < 0:
        return None
    table = text[start:start + 30000].split("持仓截止日期", 1)
    if len(table) != 2:
        return None
    stamp = re.search(r"\d{4}-\d{2}-\d{2}", table[1][:80])
    if not stamp or date.fromisoformat(stamp[0]) > today:
        return None
    stocks = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table[0], re.S | re.I):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)
        if len(cells) < 2:
            continue
        ticker = re.search(r"/unify/r/\d+\.([A-Za-z0-9.-]+)", cells[0]) or re.search(r"stock_([A-Za-z0-9.-]+)", tr)
        weight = clean(cells[1])
        if ticker and re.fullmatch(r"\d+(?:\.\d+)?%", weight) and 0 < float(weight[:-1]) <= 100:
            code = ticker[1].upper()
            stocks[code] = dict(code=code, name=clean(cells[0]), pct=float(weight[:-1]),
                                industry=industries()[1].get(code))
    if stocks and sum(r["pct"] for r in stocks.values()) <= 100.01:
        return dict(date=stamp[0], stocks=list(stocks.values()), source="天天基金前十大")
    return None


FUND_NAMES = {
    "华安纳斯达克100交易型开放式指数证券投资基金(QDII)": "159632",
    "广发纳斯达克100交易型开放式指数证券投资基金": "159941",
    "博时标普500ETF(QDII)": "513500",
    "博时标普500交易型开放式指数证券投资基金": "513500",
    "国泰纳斯达克100交易型开放式指数证券投资基金": "513100",
    "易方达中证海外中国互联网50交易型开放式指数证券投资基金": "513050",
    "INVESCOQQQTRUST": "QQQ", "INVESCOQQQTRUST,SERIES1": "QQQ",
    "INVESCOQQQTRUSTSERIES1": "QQQ", "SPDRS&P500ETFTRUST": "SPY",
    "STATESTREETSPDRS&P500ETFTRUST": "SPY",
    "ISHARESCORES&P500ETF": "IVV", "VANGUARDS&P500ETF": "VOO",
    "INVESCONASDAQ100ETF": "QQQM",
}


def fund_report(text, today):
    # 只读“基金投资持仓”的净资产占比，不能拿资产配置中的总资产占比替代。
    stamp = re.search(r"持仓截至\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2})", text)
    if not stamp or date.fromisoformat(stamp[1]) > today:
        return None
    block = text[stamp.end():].partition("基金投资持仓")[2].split("</table>", 1)[0]
    if "占净资产比" not in block[:4000]:
        return None
    rows = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", block, re.S | re.I):
        cells = [clean(c) for c in re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)]
        if len(cells) < 3 or not re.fullmatch(r"\d+(?:\.\d+)?%", cells[2]):
            continue
        name = cells[1].removesuffix("基金投资").upper().replace("（", "(").replace("）", ")")
        target = FUND_NAMES.get(name)
        if target and 0 < float(cells[2][:-1]) <= 100:
            rows[target] = dict(code=target, name=name, pct=float(cells[2][:-1]), fund=True)
    if rows and sum(r["pct"] for r in rows.values()) <= 100.01:
        return dict(date=stamp[1], stocks=list(rows.values()), source="QDII Lens 基金投资明细")
    return None


def fetch(code, get, today):
    if code.startswith("names:"):
        return chinese_names(code[6:].split(","), get)
    if code.startswith("fund:"):
        return fund_report(get("https://qdiilens.com/fund/" + code[5:], timeout=5), today)
    if code == "metadata":
        return classifications(get)
    if code in ("QQQ", "SPY"):
        return issuer(code, get, today)
    url = ("https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc"
           f"&code={code}&topline=10000&year=&month=")
    try:
        result = parse(get(url, referer="https://fundf10.eastmoney.com/", timeout=3), today)
        if result:
            return {**result, "source": "天天基金股票明细"}
    except (ValueError, TypeError, OSError):
        pass
    return summary_report(get(f"https://fund.eastmoney.com/{code}.html", timeout=4), today)


def reports(snapshot, get, today, extra=()):
    funds = {}
    offshore = set()
    for h in snapshot["holdings"]:
        if not h["shares"]:
            continue
        symbol = _listed_symbol(h)
        if h["channel"] == "场内" and not _listed_fund(symbol):
            continue
        code = symbol[2:] if h["channel"] == "场内" else h["code"]
        if re.fullmatch("[0-9]{6}", code):
            funds[h["id"]] = code
            if h.get("qdii") or code in ("050025", "006075", "018738", "040046", "014978", "270042") or re.search(
                    "QDII|FOF|纳斯达克|纳指|标普|海外", h.get("name", ""), re.I):
                offshore.add("fund:" + code)
    direct = {h["id"]: industries()[1].get(str(h.get("code", ""))[-6:]) for h in snapshot["holdings"]
              if h["id"] not in funds and h["channel"] == "场内"}
    codes = set(funds.values()) | set(extra)
    targets = {code: LINKS[code][2:] for code in codes if code in LINKS}
    if codes:
        codes.update(targets.values())
        codes.update(("QQQ", "SPY", "metadata"))
        codes.update(offshore)
    deadline = monotonic() + 9
    reports_by_code = load_codes(codes, get, today, deadline)
    children = set()
    for key in offshore:
        fund = reports_by_code.pop(key, None)
        code = key[5:]
        stock = reports_by_code.get(code)
        if not fund or (stock and stock["date"] > fund["date"]):
            continue
        if stock and stock["date"] == fund["date"]:
            rows = fund["stocks"] + stock["stocks"]
            if sum(s["pct"] for s in rows) <= 100.01:
                fund = {**fund, "stocks": rows, "source": fund["source"] + " + 天天基金"}
        reports_by_code[code] = fund
        children.update(row["code"] for row in fund["stocks"] if row.get("fund"))
    children = {c for c in children if re.fullmatch("[0-9]{6}", c)}
    metadata = dict(reports_by_code.pop("metadata", None) or {})
    tickers = sorted({r["code"] for k in ("QQQ", "SPY")
                      for r in (reports_by_code.get(k) or {}).get("stocks", [])
                      if re.fullmatch("[A-Z]{1,5}", r["code"])})
    batches = {"names:" + ",".join(tickers[i:i+95]) for i in range(0, len(tickers), 95)}
    for key, result in load_codes((children - codes) | batches, get, today, deadline).items():
        if key.startswith("names:"):
            for ticker, name in (result or {}).items():
                metadata[ticker] = {**metadata.get(ticker, {}), "name": name}
        else:
            reports_by_code[key] = result
    return {"revision": snapshot["revision"], "funds": funds, "reports": reports_by_code, "metadata": metadata,
            "industryDate": industries()[0], "direct": direct, "targets": targets}


def load_codes(codes, get, today, deadline):
    jobs = {}
    with _LOCK:
        for code in sorted(codes, key=lambda c: (c not in ("QQQ", "SPY", "metadata"), c)):
            expires, job = _CACHE.get(code, (0, None))
            if expires <= monotonic():
                job = _POOL.submit(fetch, code, get, today)
                _CACHE[code] = (monotonic() + 1800, job)
            jobs[code] = job
    done, _ = wait(jobs.values(), timeout=max(0, deadline - monotonic()))
    reports_by_code = {}
    for code, job in jobs.items():
        if job in done:
            try:
                reports_by_code[code] = job.result()
            except Exception:
                reports_by_code[code] = None  # 单源失效只计入未知
    with _LOCK:
        for code, report in reports_by_code.items():
            if not report:
                _CACHE.pop(code, None)
    return reports_by_code
