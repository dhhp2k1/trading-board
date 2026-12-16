"""On-demand public equity disclosures. Never send account or balance data."""
import base64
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
from portfolio_overseas import HoldingDateError, issuer, classifications, chinese_names

_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="disclosure")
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


# Only portfolio disclosures are shared. Units, NAV, cost and valuation date stay with the original share class.
SHARE_GROUPS = (
    ("270042", "006479", "021778"), ("017091", "017093", "019118"), ("019524", "019525"),
    ("040046", "014978"), ("050025", "006075", "018738"), ("016452", "016453"),
    ("019172", "019173"), ("017641", "019305"), ("539002", "018147"), ("000218", "022502"),
)
PRIMARY = {c: members[0] for members in SHARE_GROUPS for c in members}
FUND_NAMES = {
    "华夏上证50交易型开放式指数证券投资基金": "510050",
    "南方中证500交易型开放式指数证券投资基金": "510500",
    "易方达创业板交易型开放式指数证券投资基金": "159915",
    "华夏沪深300交易型开放式指数证券投资基金": "510330",
    "易方达沪深300交易型开放式指数发起式证券投资基金": "510310",
    "华夏恒生科技交易型开放式指数证券投资基金(QDII)": "513180",
    "华泰柏瑞纳斯达克100交易型开放式指数证券投资基金(QDII)": "513110",
    "景顺长城纳斯达克科技市值加权交易型开放式指数证券投资基金(QDII)": "159509",
    "ISHARESGLOBALHEALTHCAREETF": "IXJ",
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


def quarterly_funds(text, code, today):
    title = re.search(r"<title[^>]*>([^<]+)</title>", text)
    stamp = re.search(r'"datePublished":"(\d{4}-\d{2}-\d{2})"', text)
    if not title or code not in title[1] or not stamp or date.fromisoformat(stamp[1]) > today:
        return None
    block = text.partition("前十名基金投资明细")[2].split("</table>", 1)[0]
    if "占基金资产净值比例" not in block or "本期报告" not in block:
        return None
    rows = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", block, re.S | re.I):
        cells = [clean(c) for c in re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)]
        # Previous and current quarters are displayed side by side. Never reuse previous weights.
        if len(cells) != 8 or not cells[4].isdigit() or not re.fullmatch(r"\d+(?:\.\d+)?%", cells[6]):
            continue
        name = cells[5].upper().replace("（", "(").replace("）", ")")
        target = FUND_NAMES.get(name)
        if target and 0 < float(cells[6][:-1]) <= 100:
            rows[target] = dict(code=target, name=name, pct=float(cells[6][:-1]), fund=True)
    if rows and sum(r["pct"] for r in rows.values()) <= 100.01:
        return dict(date=stamp[1], stocks=list(rows.values()), source="基谱季报基金投资明细")


def bond_report(text, today):
    block = text.partition("债券名称</th>")[2][:22000]
    table, _, tail = block.partition("持仓截止日期")
    stamp = re.search(r"\d{4}-\d{2}-\d{2}", tail[:80])
    if not stamp or date.fromisoformat(stamp[0]) > today:
        return None
    rows = {}
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I):
        cells = [clean(c) for c in re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.S | re.I)]
        ticker = re.search(r'newcode="ZQ_([A-Za-z0-9.]+)"', tr)
        if ticker and len(cells) >= 2 and re.fullmatch(r"\d+(?:\.\d+)?%", cells[1]):
            rows[ticker[1]] = dict(code=ticker[1], name=cells[0], pct=float(cells[1][:-1]))
    if rows:
        return dict(date=stamp[0], bonds=list(rows.values()), source="天天基金前五大债券")


# Independent of valuation proxies. First ticker is the same-index ETF fallback.
TRACKING = {}
for line in """
000300 沪深300 510300 510310 510330 159919 510350 000051 005658 022983 110020
000905 中证500 510500 510510 159922 160119
000852 中证1000 512100 159845 159633 560010
000016 上证50 510050 510100 001051
000688 科创50 588000 588080 588050 588090
- 创业板指 159915 110026
- 恒生科技指数 513180 513130 013402 013403
- 纳斯达克科技市值加权指数 159509 017091 017093 019118
- 中证海外中国互联网50 513050 006327 006328
- 纳斯达克100 QQQ 513100 513110 159941 159632 040046 270042 019524 016452 019172 539001 QQQM
- 标普500 SPY 513500 159612 050025 IVV VOO
- 标普生物科技精选行业指数 XBI 159502
""".strip().splitlines():
    idx, name, *members = line.split()
    for member in members:
        TRACKING[member] = dict(name=name, index=idx if idx != "-" else "", etf=members[0])
for member in ("000051 005658 022983 110020 160119 001051 110026 013402 013403 017091 "
               "006327 006328 040046 270042 019524 050025").split():
    TRACKING[member]["feeder"] = True
for member, first in PRIMARY.items():
    if first in TRACKING:
        TRACKING[member] = TRACKING[first]


@lru_cache(maxsize=1)
def tracking_map():
    from etf_peers import catalog
    result = dict(TRACKING)
    for symbol, group in catalog()[0].items():
        spec = TRACKING.get(symbol[2:])
        if spec and group["key"] in {"000300", "000905", "000852", "000016", "000688",
                                      "399006", "HSTECH", "NDX", "SPX"}:
            for peer in group["funds"]:
                result.setdefault(peer[2:], spec)
    return result


def sources(keys):
    result = set()
    for key in keys:
        if key in tracking_map():
            spec = tracking_map()[key]
            result.add(spec["etf"])
            if spec["index"]:
                result.add("index:" + spec["index"])
    return result


def index_rows(rows, code, today):
    stocks, days, seen = [], set(), set()
    for row in rows:
        day, idx, ticker, name, weight = row
        stamp = date.fromisoformat(day)
        symbol = ticker
        pct = float(weight)
        if (idx != code or stamp > today or
                not re.fullmatch("[0-9]{6}", symbol) or symbol in seen or not 0 <= pct <= 100):
            return None
        seen.add(symbol)
        days.add(stamp)
        if pct:
            stocks.append(dict(code=symbol, name=str(name), pct=pct, industry=industries()[1].get(symbol)))
    if len(days) == 1 and stocks and sum(x["pct"] for x in stocks) <= 100.01:
        return dict(date=days.pop().isoformat(), stocks=stocks, source="中证指数 " + code)


def rejected_date(source, day, today):
    # Preserve a diagnostic without exposing any unusable constituent rows.
    issue = "日期异常" if day else "缺日期"
    try:
        if date.fromisoformat(day) > today:
            issue = "未来日期"
    except (ValueError, TypeError):
        pass
    return dict(source=source, date=str(day or "")[:32], dateIssue=issue, stocks=[])


def fetch(code, get, today):
    if code.startswith("index:"):
        doc = json.loads(Path(__file__).with_name("index_weights.json").read_text("utf-8"))[code[6:]]
        dates = {row[0] for row in doc}
        if len(dates) != 1:
            return rejected_date("中证指数", "日期不一致" if dates else "", today)
        day = dates.pop()
        try:
            if date.fromisoformat(day) > today:
                return rejected_date("中证指数", day, today)
        except (ValueError, TypeError):
            return rejected_date("中证指数", day, today)
        return index_rows(doc, code[6:], today)
    if code.startswith("bond:"):
        return bond_report(get("https://fund.eastmoney.com/" + code[5:] + ".html", timeout=4), today)
    if code.startswith("names:"):
        return chinese_names(code[6:].split(","), get)
    if code.startswith("fund:"):
        code = code[5:]
        try:
            result = fund_report(get("https://qdiilens.com/fund/" + code, timeout=4), today)
            if result:
                return result
        except (ValueError, TypeError, OSError):
            pass
        token = base64.b64encode(code.encode("ascii")).decode("ascii")
        return quarterly_funds(get("https://www.jjpro.cn/fund_quarter_reports_detail/" + token, timeout=4), code, today)
    if code == "metadata":
        return classifications(get)
    if code in ("QQQ", "SPY", "XBI", "IXJ"):
        try:
            return issuer(code, get, today)
        except HoldingDateError as exc:
            return rejected_date("Invesco" if code == "QQQ" else "State Street", exc.args[0], today)
    url = ("https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=jjcc"
           f"&code={code}&topline=10000&year=&month=")
    archive = ""
    try:
        archive = get(url, referer="https://fundf10.eastmoney.com/", timeout=3)
        result = parse(archive, today)
        if result:
            return {**result, "source": "天天基金股票明细"}
    except (ValueError, TypeError, OSError):
        pass
    summary = ""
    try:
        summary = get(f"https://fund.eastmoney.com/{code}.html", timeout=4)
        result = summary_report(summary, today)
        if result:
            return result
    except (ValueError, TypeError, OSError):
        pass
    # Only diagnose a failed ETF source, never replace a usable alternative report.
    if code in TRACKING and TRACKING[code]["etf"] == code:
        for marker, text in (("<h4", archive), ("持仓截止日期", summary)):
            if marker not in text:
                continue
            stamp = re.search(r"\d{4}-\d{2}-\d{2}", text.split(marker, 1)[1][:160])
            day = stamp[0] if stamp else ""
            try:
                if date.fromisoformat(day) <= today:
                    continue
            except ValueError:
                pass
            return rejected_date("天天基金", day, today)
    return None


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
            if TRACKING.get(code, {}).get("feeder") or h.get("qdii") or code == "000369" or re.search(
                    "联接|QDII|FOF|纳斯达克|纳指|标普|海外", h.get("name", ""), re.I):
                offshore.add("fund:" + PRIMARY.get(code, code))
    direct = {h["id"]: industries()[1].get(str(h.get("code", ""))[-6:]) for h in snapshot["holdings"]
              if h["id"] not in funds and h["channel"] == "场内"}
    products = {}
    for h in snapshot["holdings"]:
        code = funds.get(h["id"])
        if not code:
            continue
        name = h.get("name") or ""
        if code in {"000218", "022502", "518680", "518800", "518880", "159937"} or re.search(
                r"上海金ETF|黄金ETF|黄金交易型", name, re.I) and not re.search("黄金股|黄金产业", name):
            products[code] = "gold"
        elif code in {"003376", "003547", "161119", "675091"} or re.search(
                "纯债|国开债|短债|国债ETF|中债新综指", name):
            products[code] = "bond"
    codes = (set(funds.values()) - products.keys()) | set(extra)
    requested = set(codes)
    codes.update(PRIMARY[c] for c in requested if c in PRIMARY)
    if "000369" in codes:
        codes.add("IXJ")
    if "159502" in codes:
        codes.add("XBI")
    if "019524" in codes:
        codes.add("513110")
    targets = {code: LINKS[code][2:] for code in codes if code in LINKS}
    if "019524" in codes:
        targets.update({"019524": "513110", "019525": "513110"})
    if "040046" in codes:
        targets.update({"040046": "159632", "014978": "159632"})
    if codes:
        codes.update(targets.values())
        codes.update(("QQQ", "SPY", "metadata"))
        codes.update(offshore)
    codes.update("bond:" + code for code, kind in products.items() if kind == "bond")
    codes.update(sources(codes))
    deadline = monotonic() + 9
    reports_by_code = load_codes(codes, get, today, deadline)
    bonds = {code: reports_by_code.pop("bond:" + code, None) for code, kind in products.items() if kind == "bond"}
    for code in requested:
        first = PRIMARY.get(code, code)
        src = reports_by_code.get(code)
        prior = reports_by_code.get(first)
        if src and (not prior or (src["date"], len(src["stocks"])) > (prior["date"], len(prior["stocks"]))):
            reports_by_code[first] = {**src, "source": code + " " + src.get("source", "股票明细")}
    children = set()
    for key in offshore:
        fund = reports_by_code.pop(key, None)
        code = key[5:]
        stock = reports_by_code.get(code)
        if not fund or (stock and stock["date"] > fund["date"]):
            continue
        if stock and stock["date"] == fund["date"]:
            rows = fund["stocks"] + stock["stocks"]
            if sum(s["pct"] for s in rows) <= 100.01 and len({s["code"] for s in rows}) == len(rows):
                fund = {**fund, "stocks": rows, "source": fund["source"] + " + 天天基金"}
        reports_by_code[code] = fund
        children.update(row["code"] for row in fund["stocks"] if row.get("fund"))
    for code in requested:
        first = PRIMARY.get(code, code)
        shared = reports_by_code.get(first)
        if first != code and shared:
            reports_by_code[code] = {**shared, "source": "同组合 " + first + " · " + shared.get("source", "披露")}
    children = {c for c in children if re.fullmatch("[0-9]{6}", c) or c == "IXJ"}
    children.update(sources(children))
    metadata = dict(reports_by_code.pop("metadata", None) or {})
    tickers = sorted({r["code"] for k in ("QQQ", "SPY", "IXJ", "XBI")
                      for r in (reports_by_code.get(k) or {}).get("stocks", [])
                      if re.fullmatch("[A-Z]{1,5}", r["code"])})
    batches = {"names:" + ",".join(tickers[i:i+95]) for i in range(0, len(tickers), 95)}
    for key, result in load_codes((children - codes) | batches, get, today, deadline).items():
        if key.startswith("names:"):
            for ticker, name in (result or {}).items():
                metadata[ticker] = {**metadata.get(ticker, {}), "name": name}
        else:
            reports_by_code[key] = result
    return {"asOf": today.isoformat(), "revision": snapshot["revision"], "funds": funds,
            "reports": reports_by_code, "metadata": metadata,
            "tracking": {k: v for k, v in tracking_map().items() if k in codes or k in children or k in ("QQQM", "VOO", "IVV")},
            "industryDate": industries()[0], "direct": direct, "targets": targets,
            "portfolios": {c: PRIMARY.get(c, c) for c in requested}, "products": products, "bonds": bonds}


def load_codes(codes, get, today, deadline):
    jobs = {}
    with _LOCK:
        for code in sorted(codes, key=lambda c: (not c.startswith("index:"), c not in ("QQQ", "SPY", "metadata"), c)):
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
            if not report or report.get("dateIssue"):
                _CACHE.pop(code, None)
    return reports_by_code
