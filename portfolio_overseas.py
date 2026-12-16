"""Issuer holdings for explicit fund look-through and optional index proxies."""
import csv
import io
import json
import re
import zipfile
from datetime import date
from xml.etree import ElementTree as ET

import http_pool

SECTORS = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
US = set(("Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|"
          "Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|"
          "Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|"
          "North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|"
          "Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|D.C.").split("|"))
COUNTRIES = {"Ireland": "爱尔兰", "United Kingdom": "英国", "Switzerland": "瑞士", "Bermuda": "百慕大",
             "Canada": "加拿大", "Netherlands": "荷兰"}
SECTOR_NAMES = dict(zip(
    ("Information Technology", "Communication Services", "Consumer Discretionary", "Consumer Staples",
     "Health Care", "Financials", "Industrials", "Materials", "Energy", "Utilities", "Real Estate"),
    "信息技术 通信服务 可选消费 必选消费 医疗保健 金融 工业 材料 能源 公用事业 房地产".split()))


def classifications(get):
    result = {}
    for row in csv.DictReader(io.StringIO(get(SECTORS, timeout=4).lstrip("\ufeff"))):
        location = re.sub(r"\[\d+\]", "", row["Headquarters Location"]).split(", ")[-1]
        result[row["Symbol"]] = {"industry": SECTOR_NAMES.get(row["GICS Sector"]),
                                 "country": "美国" if location in US else COUNTRIES.get(location)}
    return result

QQQ = "https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/QQQ/holdings/fund?idType=ticker&interval=monthly&productType=ETF"
SPY = "https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-spy.xlsx"


def chinese_names(tickers, get):
    # Only public issuer tickers, never account holdings. Do not overwrite an issuer name with a blank.
    url = "https://qt.gtimg.cn/q=" + ",".join("us" + t for t in tickers)
    names = {}
    for line in get(url, encoding="gbk", timeout=3).splitlines():
        fields = line.split("~")
        if len(fields) < 3:
            continue
        code = fields[2].partition(".")[0]
        if code in tickers and re.search(r"[\u3400-\u9fff]", fields[1]):
            names[code] = fields[1][:60]
    return names


def healthcare(get, today):
    url = "https://www.ishares.com/us/products/239744/ishares-global-healthcare-etf/latest-holdings.csv"
    text = get(url, timeout=6).lstrip("\ufeff")
    header, body = text.split("Ticker,Name,", 1)
    if not header.startswith("iShares Global Healthcare ETF"):
        return None
    month, day, year = re.search(r'Fund Holdings as of,"(\w+) (\d+), (\d+)"', header).groups()
    stamp = date(int(year), "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split().index(month)+1, int(day))
    countries = {**COUNTRIES, "United States": "美国", "Japan": "日本", "Germany": "德国", "France": "法国",
                 "Australia": "澳大利亚", "Denmark": "丹麦", "Belgium": "比利时", "China": "中国内地",
                 "Brazil": "巴西", "Sweden": "瑞典"}
    rows = []
    for r in csv.DictReader(io.StringIO("Ticker,Name," + body)):
        if r.get("Asset Class") != "Equity" or float(r["Weight (%)"]) <= 0:
            continue
        ticker, currency = r["Ticker"], r["Market Currency"]
        # Identical symbols on different exchanges (e.g. German and US MRK) are not the same issuer.
        key = ticker if currency == "USD" else ticker + "." + currency
        rows.append(dict(code=key, name=r["Name"], currency=currency, industry="医疗保健",
                         country=countries.get(r["Location"]), pct=float(r["Weight (%)"])))
    if stamp <= today and 85 < sum(r["pct"] for r in rows) <= 100.01:
        return dict(date=stamp.isoformat(), source="iShares IXJ", stocks=rows)
    return None


def spy_sheet(raw, ticker="SPY"):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        def read(name):
            if archive.getinfo(name).file_size > 8000000:
                raise ValueError("工作表过大")
            return ET.fromstring(archive.read(name))

        strings = ["".join(x.itertext()) for x in read("xl/sharedStrings.xml")]
        rows = {}
        for row in read("xl/worksheets/sheet1.xml").findall(".//{*}row"):
            fields = {}
            for cell in row:
                value = cell.findtext("{*}v")
                if value is not None:
                    fields[cell.get("r")[0]] = strings[int(value)] if cell.get("t") == "s" else value
            rows[row.get("r")] = fields
    if rows["2"]["B"] != ticker or rows["5"]["E"] != "Weight" or rows["5"]["B"] != "Ticker":
        raise ValueError("持仓格式变化")
    raw_day = rows.get("3", {}).get("B", "")
    try:
        day, month, year = raw_day.split()[-1].split("-")
        stamp = date(int(year), "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split().index(month.title())+1, int(day))
    except (IndexError, ValueError):
        raise HoldingDateError(raw_day) from None
    return stamp, [(r["B"], r["A"], r["E"], r.get("H")) for i, r in rows.items()
                   if int(i) > 5 and all(r.get(k) for k in "ABE") and r.get("H") == "USD"
                   and re.fullmatch(r"[A-Z]{1,5}(?:[. /-][A-Z])?", r["B"]) and r["B"] != "USD"]


class HoldingDateError(ValueError):
    """The provider supplied no usable holdings date."""


def issuer(code, get, today):
    if code == "QQQ":
        report = json.loads(get(QQQ, timeout=6))
        raw_day = report.get("effectiveBusinessDate")
        try:
            stamp = date.fromisoformat(raw_day)
        except (TypeError, ValueError):
            raise HoldingDateError(raw_day) from None
        entries = [(r["ticker"], r["issuerName"], r["percentageOfTotalNetAssets"], r.get("currency"))
                   for r in report["holdings"] if r.get("securityTypeCode") in ("COM", "ADR", "DRNY", "REIT")]
    elif code == "IXJ":
        return healthcare(get, today)
    elif code in ("SPY", "XBI"):
        url = SPY.replace("-spy.xlsx", "-" + code.lower() + ".xlsx")
        stamp, entries = spy_sheet(http_pool.get_bytes(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=6), code)
    else:
        return None
    rows = [{"code": ticker.strip(), "name": name, "pct": float(weight), "currency": currency}
            for ticker, name, weight, currency in entries if ticker and 0 < float(weight) <= 100]
    if stamp > today:
        raise HoldingDateError(stamp.isoformat())
    if not 85 < sum(row["pct"] for row in rows) <= 100.01:
        return None
    if code == "XBI":
        for row in rows:
            row["industry"] = "医疗保健"
    return {"date": stamp.isoformat(), "stocks": rows, "source": "Invesco" if code == "QQQ" else "State Street"}
