"""Preview, append and undo one batch of local RMB position calibrations."""

import csv
import hashlib
import io
import re
from contextlib import closing
from decimal import Decimal, localcontext
from uuid import uuid4

from portfolio_ledger import RevisionConflict, beijing_now, decimal, dump, public
from portfolio_market import _listed_symbol


HEADERS = {
    "code": "代码 证券代码 基金代码 产品代码 股票代码 标的代码",
    "name": "名称 证券名称 基金名称 产品名称 股票名称 标的名称",
    "account": "账户 账号 帐户 资金账号 资金账户 股东账号 股东账户",
    "channel": "渠道 持仓渠道",
    "shares": "份额 数量 持仓 持仓数量 持仓份额 证券数量 股票余额 证券余额 基金份额 持有份额 持有数量",
    "avgCost": "成本价 平均成本 持仓成本价 成本均价 平均成本价 单位成本 摊薄成本价",
    "totalCost": "总成本 成本金额 成本总额 持仓总成本",
    "currency": "币种 货币 币别",
}
COLUMNS = {title: key for key, aliases in HEADERS.items() for title in aliases.split()}


def _rows(text):
    if not isinstance(text, str) or not text.strip() or len(text) > 500_000:
        raise ValueError("请粘贴含表头的持仓数据，最多 50 万字符")
    text = text.lstrip("\ufeff\r\n")
    delimiter = "\t" if "\t" in text.partition("\n")[0] else ","
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    try:
        columns = [COLUMNS.get(cell.strip()) for cell in next(reader, [])]
        fields = [field for field in columns if field]
        if len(fields) != len(set(fields)):
            raise ValueError("表头含重复字段，请每项只保留一列")
        if not {"code", "shares"} <= set(fields) or not {"avgCost", "totalCost"}.intersection(fields):
            raise ValueError("表头需包含代码、份额、成本价或总成本，请用制表符或逗号分隔")
        count = 0
        for row in reader:
            if not any(cell.strip() for cell in row):
                continue
            count += 1
            if count > 1000:
                raise ValueError("单次最多对账 1000 行")
            if len(row) != len(columns):
                raise ValueError(f"第 {reader.line_num} 行列数与表头不一致")
            yield reader.line_num, {k: v.strip() for k, v in zip(columns, row) if k}
        if not count:
            raise ValueError("表头之后没有持仓数据")
    except csv.Error:
        raise ValueError(f"第 {reader.line_num} 行格式不正确，请检查引号和分隔符") from None


def _amount(value, label):
    if len(value) > 64 or not re.fullmatch(r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?", value):
        raise ValueError(f"{label}应为非负数字")
    return decimal(value.replace(",", ""), label)


def _match(row, holdings, defaults):
    account = row.get("account") or defaults.get("account", "")
    channel = row.get("channel") or defaults.get("channel", "")
    if not isinstance(account, str) or len(account) > 128 or len(row.get("name", "")) > 128:
        raise ValueError("请检查账户和名称，最多 128 字")
    account = account.strip()
    if channel not in ("", "场内", "场外"):
        raise ValueError("渠道应为场内或场外")
    if row.get("currency", "人民币").upper() not in ("人民币", "CNY", "RMB"):
        raise ValueError("只支持人民币持仓")
    match = re.fullmatch(r"(sh|sz|bj)?([0-9]{6})", row["code"].lower())
    if not match:
        raise ValueError("请保留六位产品代码及前导零")
    prefix, code = match.groups()
    if prefix:
        if channel == "场外":
            raise ValueError("场外基金请使用六位纯数字代码")
        channel = "场内"
    matches = [
        h for h in holdings
        if re.sub(r"^(sh|sz|bj)", "", h["code"].lower()) == code
        and (not account or h.get("account", "") == account)
        and (not channel or h["channel"] == channel)
    ]
    if len(matches) > 1:
        raise ValueError(f"{code} 匹配多条持仓，请明确账户和渠道")
    old = matches[0] if matches else None
    if old:
        account, channel = old.get("account", ""), old["channel"]
    if not channel:
        raise ValueError("新增产品请指定场内或场外渠道")
    if not old and any(h["symbol"] == code and h.get("account", "") == account
                       and h["channel"] == channel for h in holdings):
        raise ValueError("已有相同标的的产品，请核对产品代码")
    if channel == "场内":
        symbol = _listed_symbol({"code": code})
        if (not symbol or code.startswith("2") or (prefix and symbol != prefix + code)
                or (old and _listed_symbol(old) != symbol)):
            raise ValueError("场内代码与市场不符或暂不支持")
    return old, {"code": code, "name": old["name"] if old else row.get("name") or code,
                 "account": account, "channel": channel}


def _plan(ledger, data, payload):
    today = beijing_now().date()
    date = today.isoformat()
    holdings = ledger._snapshot(data, cutoff=today)["holdings"]
    changes, seen, undo = [], set(), {"assets": [], "calibrations": []}
    for line, row in _rows(payload.get("text")):
        try:
            old, asset = _match(row, holdings, payload)
            key = (asset["code"], asset["account"], asset["channel"])
            if key in seen:
                raise ValueError("同一账户、渠道和代码重复")
            seen.add(key)
            shares = _amount(row["shares"], "份额")
            if "totalCost" in row:
                cost = _amount(row["totalCost"], "总成本")
                if "avgCost" in row:
                    # Brokers may round the displayed unit price and total independently.
                    avg = _amount(row["avgCost"], "成本价")
                    unit = Decimal(1).scaleb(min(-2, avg.as_tuple().exponent))
                    if abs(cost - avg * shares) > (unit * shares + Decimal("0.01")) / 2:
                        raise ValueError("总成本与份额、成本价不符，请核对或只保留一列成本")
            else:
                cost = decimal(shares * _amount(row["avgCost"], "成本价"), "总成本")
            if not shares and cost:
                raise ValueError("零份额的总成本应为零")
            if (shares, cost) == ((old["shares"], old["totalCost"]) if old else (0, 0)):
                continue
            after = {"shares": shares, "totalCost": cost, "avgCost": cost / shares if shares else 0}
            before = {k: old[k] for k in after} if old else None
            changes.append({**asset, "line": line, "before": before, "after": after})
            identifier = uuid4().hex
            target = {"holdingId": old["id"]} if old else {"asset": asset}
            ledger._calibration(data, {**target, "id": identifier, "date": date,
                                       "shares": shares, "totalCost": cost})
            undo["calibrations"].append(identifier)
            if not old:
                undo["assets"].append(data["calibrations"][identifier]["holdingId"])
        except ValueError as exc:
            raise ValueError(f"第 {line} 行：{exc}") from None
    preview = {"date": date, "revision": data["revision"], "changes": changes,
               "unchanged": len(seen) - len(changes)}
    preview["token"] = hashlib.sha256(dump(preview).encode()).hexdigest()
    return preview, undo


def reconcile(ledger, payload):
    action = payload.get("action")
    with localcontext() as context, closing(ledger._connect()) as connection, connection:
        context.prec = 100
        connection.execute("BEGIN" if action == "preview" else "BEGIN IMMEDIATE")
        data = ledger._read(connection)
        if action == "preview":
            preview, _ = _plan(ledger, data, payload)
            return public(preview)
        revision = payload.get("revision")
        if type(revision) is not int or revision != data["revision"]:
            raise RevisionConflict("持仓已更新，请重新预览对账")
        if action == "apply":
            preview, undo = _plan(ledger, data, payload)
            if not preview["changes"] or preview["token"] != payload.get("token"):
                raise RevisionConflict("对账内容或日期已变化，或没有差异，请重新预览")
            undo.update(token=uuid4().hex, revision=revision + 1)
        elif action == "undo":
            undo = data.get("reconcileUndo")
            if not undo or undo["revision"] != revision or undo["token"] != payload.get("token"):
                raise RevisionConflict("只能撤销最近一次对账，且期间不能有其他修改")
            for collection in ("calibrations", "assets"):
                for identifier in undo[collection]:
                    del data[collection][identifier]
        else:
            raise ValueError("未知的对账操作")
        data["revision"] += 1
        snapshot = ledger._snapshot(data)
        ledger._write(connection, data)
        if action == "apply":
            connection.execute("INSERT INTO portfolio_settings VALUES ('reconcileUndo', ?)", (dump(undo),))
            snapshot["undoToken"] = undo["token"]
        return public(snapshot)
