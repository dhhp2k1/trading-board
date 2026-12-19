"""Local portfolio storage and deterministic FIFO replay."""

import hashlib
import json
import os
import re
import sqlite3
from calendar import monthrange
from contextlib import closing
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation, localcontext
from pathlib import Path
from uuid import uuid4


ZERO = Decimal(0)
ASSET_FIELDS = (
    "symbol", "code", "channel", "name", "assetClass", "underlyingId",
    "underlying", "referenceSymbol", "exposure", "qdii", "account", "freeDays",
)
DECIMAL_FIELDS = {
    "shares", "totalCost", "avgCost", "price", "amount", "fee", "freeShares",
    "freeRatio", "cost", "exposure", "realizedPnl", "realizedCost",
}
COLLECTIONS = ("assets", "transactions", "calibrations", "dcaPlans")
TRADE_ACTIONS = {"买入": "buy", "卖出": "sell", "分红再投": "buy"}
PREFERENCES = {
    "theme": ("light", "dark"), "colorMode": ("cn", "intl"),
    "valuationBasis": ("intraday", "confirmed"), "privacy": None, "mergeUnderlying": None,
}
BEIJING = timezone(timedelta(hours=8))
WEEKDAYS = "一二三四五六日"


def beijing_now():
    return datetime.now(BEIJING).replace(tzinfo=None)


def planned_days(frequency, label):
    if frequency in ("每周", "每两周"):
        match = re.fullmatch(r"(?:周|星期)([一二三四五六日天])", label)
        if not match:
            raise ValueError("每周或每两周的计划日期应为周一至周日")
        return (WEEKDAYS.index(match[1].replace("天", "日")),)
    if frequency == "每月":
        parts = re.split(r"\s*[/、,，]\s*", label)
        if not all(re.fullmatch(r"(?:[1-9]|[12]\d|3[01])日?", part) for part in parts):
            raise ValueError("每月计划请填写 1 至 31 日，可用斜线分隔多天")
        return tuple(sorted({int(part.rstrip("日")) for part in parts}))
    raise ValueError("请选择每周、每两周或每月")


def next_occurrence(plan, now):
    anchor = day(plan["anchorDate"])
    at = time.fromisoformat(plan["planTime"])
    start = max(now.date(), anchor)
    if datetime.combine(start, at) < now:
        start += timedelta(days=1)
    days = planned_days(plan["freq"], plan["dayLabel"])
    if plan["freq"] == "每月":
        year, month = start.year, start.month
        while True:
            last = monthrange(year, month)[1]
            occurrence = next((date(year, month, value) for value in days
                               if value <= last and date(year, month, value) >= start), None)
            if occurrence:
                break
            if month == 12:
                year, month = year + 1, 1
            else:
                month += 1
    else:
        weekday = days[0]
        occurrence = start + timedelta(days=(weekday - start.weekday()) % 7)
        if plan["freq"] == "每两周":
            first = anchor + timedelta(days=(weekday - anchor.weekday()) % 7)
            if (occurrence - first).days % 14:
                occurrence += timedelta(days=7)
    return datetime.combine(occurrence, at).isoformat(sep=" ", timespec="minutes")


def read_planned_datetime(value):
    if not isinstance(value, str):
        raise ValueError("计划日期无效")
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("计划日期无效") from None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(BEIJING).replace(tzinfo=None)
    return parsed.replace(second=0, microsecond=0)


class RevisionConflict(ValueError):
    status = 409


def decimal(value, label, *, positive=False):
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValueError(f"{label}必须是数字") from None
    if (not result.is_finite() or result < 0 or result >= 10**20
            or (result and result.adjusted() < -40)
            or (positive and result == 0)):
        raise ValueError(f"{label}超出允许范围")
    return result


def day(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("日期格式应为 YYYY-MM-DD")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValueError("日期无效") from None


def request_hash(body):
    return hashlib.sha256(json.dumps(body, sort_keys=True, allow_nan=False).encode()).hexdigest()


def decimal_key(value):
    # Preserve all significant digits without Decimal.normalize context rounding.
    return format(value, "f").rstrip("0").rstrip(".") if value and value.as_tuple().exponent < 0 else str(int(value))


def required_text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"缺少{label}")
    return value.strip()


def mapping(value, label):
    if not isinstance(value, dict):
        raise ValueError(f"{label}必须是对象")
    return value


def number(value):
    return int(value) if value == value.to_integral_value() else float(value)


def public(value):
    if isinstance(value, Decimal):
        return number(value)
    if isinstance(value, list):
        return [public(item) for item in value]
    if isinstance(value, dict):
        return {name: public(item) for name, item in value.items()}
    return value


def dump(value):
    try:
        return json.dumps(value, default=str, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError):
        raise ValueError("数据无法保存为 JSON") from None


def restore(value):
    for field in DECIMAL_FIELDS & value.keys():
        if value[field] is not None:
            value[field] = Decimal(str(value[field]))
    return value


def preferences(value):
    settings = mapping(value, "偏好设置")
    normalized = {}
    for key, accepted in PREFERENCES.items():
        if key not in settings:
            continue
        setting = settings[key]
        if accepted is None and type(setting) is bool:
            normalized[key] = setting
        elif accepted is not None and isinstance(setting, str) and setting in accepted:
            normalized[key] = setting
        else:
            raise ValueError(f"偏好设置无效：{key}")
    return normalized


class Ledger:
    def __init__(self, path=None):
        if path is None:
            root = Path(os.environ.get("APPDATA") or Path.home() / ".config")
            path = root / "TradingBoard" / "portfolio.sqlite3"
        self.path = Path(path)

    def _connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=10)
        try:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS portfolio_records (
                    collection TEXT NOT NULL,
                    id TEXT NOT NULL,
                    value TEXT NOT NULL,
                    PRIMARY KEY (collection, id)
                )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS portfolio_settings (
                    name TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )"""
            )
            connection.execute(
                """CREATE TABLE IF NOT EXISTS portfolio_series (
                    minute INTEGER PRIMARY KEY, day TEXT NOT NULL, fingerprint TEXT NOT NULL,
                    at INTEGER NOT NULL, payload BLOB NOT NULL
                )"""
            )
        except BaseException:
            connection.close()
            raise
        return connection

    def _read(self, connection):
        data = {collection: {} for collection in COLLECTIONS}
        data.update(subscriptions={}, revision=0, targetWeights={}, preferences={})
        for collection, identifier, raw in connection.execute(
            "SELECT collection, id, value FROM portfolio_records ORDER BY rowid"
        ):
            value = json.loads(raw)
            data[collection][identifier] = restore(value)
        for name, raw in connection.execute("SELECT name, value FROM portfolio_settings"):
            value = json.loads(raw)
            if name == "targetWeights":
                value = {key: Decimal(weight) for key, weight in value.items()}
            data[name] = value
        return data

    def _write(self, connection, data, *, reset_series=True):
        # An old position and its replacement must never appear on one curve.
        if reset_series:
            connection.execute("DELETE FROM portfolio_series")
        # A batch can only be undone before another ledger write.
        connection.execute("DELETE FROM portfolio_settings WHERE name = 'reconcileUndo'")
        rows = [
            (collection, identifier, dump(value))
            for collection in COLLECTIONS
            for identifier, value in data[collection].items()
        ]
        desired = {(collection, identifier): value for collection, identifier, value in rows}
        current = {
            (collection, identifier): value
            for collection, identifier, value in connection.execute("SELECT * FROM portfolio_records")
        }
        connection.executemany(
            "DELETE FROM portfolio_records WHERE collection = ? AND id = ?", current.keys() - desired.keys()
        )
        connection.executemany(
            """INSERT INTO portfolio_records VALUES (?, ?, ?)
               ON CONFLICT(collection, id) DO UPDATE SET value = excluded.value""",
            ((collection, identifier, value) for collection, identifier, value in rows
             if current.get((collection, identifier)) != value),
        )
        connection.executemany(
            """INSERT INTO portfolio_settings VALUES (?, ?)
               ON CONFLICT(name) DO UPDATE SET value = excluded.value""",
            ((name, dump(data[name])) for name in ("revision", "targetWeights", "preferences", "subscriptions")),
        )

    def _capture(self):
        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN")
            return self._read(connection)

    def snapshot(self):
        return public(self._snapshot(self._capture()))

    def valuation_snapshot(self, *, now, value):
        # Hold the SQLite read transaction only while capturing the ledger.
        data = self._capture()
        snapshot = self._snapshot(data, now=now, cutoff=now.date())
        return public({**snapshot, **value(snapshot, data)})

    def export(self):
        data = self._capture()
        snapshot = self._snapshot(data)
        snapshot.update(
            schemaVersion=1, kind="TradingBoardPortfolio",
            exportedAt=datetime.now(BEIJING).isoformat(),
            assets=list(data["assets"].values()),
            calibrations=list(data["calibrations"].values()),
            transactions=list(data["transactions"].values()),
            dcaPlans=list(data["dcaPlans"].values()),
        )
        return json.loads(dump(snapshot))

    def mutate(self, resource, payload):
        mapping(payload, "请求数据")
        if resource == "import" and not isinstance(payload.get("confirm", False), bool):
            raise ValueError("导入确认必须为布尔值")
        if resource == "import" and not payload.get("confirm", False):
            data, warnings = self._import(payload["data"] if "data" in payload else payload)
            data["revision"] = self._preview_revision()
            return {**public(self._snapshot(data)), "warnings": warnings, "preview": True}

        with closing(self._connect()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            data = self._read(connection)
            revision = data["revision"]
            request_id = None
            if resource == "subscriptions" and "requestId" in payload:
                request_id = required_text(payload["requestId"], "独立申购提交编号")
                if len(request_id) > 128 or payload.get("independent") is not True or payload.get("action") not in (None, "买入"):
                    raise ValueError("提交编号仅适用于独立申购")
                # Check before revision and asset mutation. A lost response may be replayed
                # after settlement or cancellation, even from another process.
                body = {k: v for k, v in payload.items() if k != "revision"}
                amount = decimal(body.get("amount"), "申购金额", positive=True)
                rate = self._rate(body)
                fingerprint = request_hash(dict(body, amount=decimal_key(amount), feeRate=decimal_key(rate)))
                for order in data["subscriptions"].values():
                    if order.get("requestId") == request_id:
                        if order.get("requestHash") != fingerprint:
                            # a1f0c38 hashed raw inputs. Its stored Decimal strings retain
                            # the original trailing zeros used by the browser.
                            legacy = dict(body, amount=order["amount"], feeRate=order["feeRate"])
                            if (amount != Decimal(order["amount"]) or rate != Decimal(order["feeRate"])
                                    or order["requestHash"] not in (request_hash(body), request_hash(legacy))):
                                raise RevisionConflict("该提交编号已用于其他申购内容")
                        return public(self._snapshot(data))
            expected = payload.get("revision")
            if resource == "import" and expected is None:
                raise ValueError("请先预览导入数据")
            if expected is not None and (type(expected) is not int or expected != revision):
                raise RevisionConflict("持仓数据已更新，请刷新后重试")
            if resource == "import":
                data, _ = self._import(payload["data"] if "data" in payload else payload)
                connection.execute("DELETE FROM portfolio_records")
            elif resource == "subscriptions":
                before = len(data["transactions"])
                order = self._subscribe(data, payload)
                if request_id:
                    order.update(requestId=request_id, requestHash=fingerprint)
            elif resource == "transactions":
                self._transaction(data, payload)
            elif resource == "calibrations":
                self._calibration(data, payload)
            elif resource == "holdings":
                self._edit_holding(data, payload)
            elif resource == "dca":
                self._accrue(data, beijing_now())
                self._dca(data, payload)
            elif resource == "targets":
                data["targetWeights"] = self._targets(
                    payload.get("targetWeights", {key: value for key, value in payload.items() if key != "revision"})
                )
            elif resource == "preferences":
                changes = dict(mapping(payload.get("preferences", payload), "偏好设置"))
                changes.pop("revision", None)
                data["preferences"].update(preferences(changes))
            else:
                raise ValueError("未知的持仓操作")
            data["revision"] = revision + 1
            snapshot = self._snapshot(data)
            self._write(connection, data, reset_series=resource in (
                "import", "transactions", "calibrations", "holdings",
            ) or (resource == "subscriptions" and before != len(data["transactions"])))
        return public(snapshot)

    def _preview_revision(self):
        if not self.path.exists():
            return 0
        with closing(sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
            if not connection.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'portfolio_settings'"
            ).fetchone():
                return 0
            row = connection.execute("SELECT value FROM portfolio_settings WHERE name = 'revision'").fetchone()
            return json.loads(row[0]) if row else 0

    def _asset(self, data, payload):
        nested = payload.get("asset")
        instrument = mapping(nested, "资产") if nested is not None else payload
        assets = data["assets"]
        holding_id = payload.get("holdingId") or (instrument.get("id") if nested is not None else None)
        if holding_id is not None:
            holding_id = required_text(holding_id, "持仓编号")
        if holding_id and holding_id in assets:
            existing = assets[holding_id]
        elif not instrument.get("symbol") and not instrument.get("code"):
            raise ValueError("持仓不存在")
        else:
            symbol = instrument.get("symbol") or instrument["code"]
            account = instrument.get("account") or ""
            channel = instrument.get("channel")
            matches = [
                item for item in assets.values()
                if item["symbol"] == symbol and item.get("account", "") == account
                and (channel is None or item["channel"] == channel)
            ]
            if len(matches) > 1:
                raise ValueError("请指定持仓渠道")
            existing = matches[0] if matches else {"id": holding_id or uuid4().hex}
        asset = {**existing, **{key: instrument[key] for key in ASSET_FIELDS if key in instrument}}
        asset["id"] = required_text(asset["id"], "持仓编号")
        asset["symbol"] = required_text(asset.get("symbol") or asset.get("code"), "标的代码")
        asset["code"] = required_text(asset.get("code") or asset["symbol"], "产品代码")
        asset["name"] = required_text(asset.get("name") or asset["code"], "产品名称")
        asset["channel"] = asset.get("channel") or "场内"
        if asset["channel"] not in ("场内", "场外"):
            raise ValueError("渠道必须为场内或场外")
        for key in ("assetClass", "underlying", "underlyingId"):
            fallback = {"assetClass": "未分类", "underlying": asset["name"], "underlyingId": asset.get("underlying") or asset["symbol"]}
            asset[key] = required_text(asset.get(key) or fallback[key], key)
        if asset.get("account"):
            asset["account"] = required_text(asset["account"], "账户")
        else:
            asset.pop("account", None)
        if asset.get("referenceSymbol"):
            asset["referenceSymbol"] = required_text(asset["referenceSymbol"], "参考标的代码")
        if asset.get("exposure") not in ("", None):
            asset["exposure"] = decimal(asset["exposure"], "跟踪比例")
            if asset["exposure"] > 1:
                raise ValueError("跟踪比例必须在 0 至 1 之间")
        else:
            asset.pop("exposure", None)
        if "qdii" in asset and not isinstance(asset["qdii"], bool):
            raise ValueError("QDII 必须为布尔值")
        if asset.get("freeDays") in (None, ""):
            asset["freeDays"] = 0 if asset["channel"] == "场内" else None
        else:
            threshold = decimal(asset["freeDays"], "免赎回费天数")
            if threshold != threshold.to_integral_value() or threshold > 36500:
                raise ValueError("免赎回费天数必须为有效整数")
            asset["freeDays"] = int(threshold)
        if any(
            other["id"] != asset["id"]
            and all(other.get(key) == asset.get(key) for key in ("symbol", "account", "channel"))
            for other in assets.values()
        ):
            raise ValueError("同一账户和渠道的标的重复")
        if any(existing.get(k) != asset.get(k) for k in ("code", "channel", "account", "symbol")) and (
                any(o["holdingId"] == asset["id"] for o in data.get("subscriptions", {}).values())
                or any(p["holdingId"] == asset["id"] and p.get("autoBook") for p in data["dcaPlans"].values())):
            raise ValueError("已有申购或自动计划，请使用原账户及份额代码")
        assets[asset["id"]] = asset
        return asset

    @staticmethod
    def _sequence(data, old, payload, imported):
        if imported:
            sequence = payload.get("sequence")
            if type(sequence) is not int or sequence <= 0 or sequence >= 2**53:
                raise ValueError("持仓事件顺序无效")
            return sequence
        if old:
            return old["sequence"]
        return 1 + max(
            (row["sequence"] for key in ("transactions", "calibrations") for row in data[key].values()),
            default=0,
        )

    def _transaction(self, data, payload, *, archived=False, imported=False):
        rows = data["transactions"]
        identifier = required_text(payload.get("id") or uuid4().hex, "成交编号")
        old = rows.get(identifier, {})
        if identifier in data.get("subscriptions", {}):
            raise ValueError("请从申购记录撤销")
        if payload.get("action") == "delete":
            if not old:
                raise ValueError("成交记录不存在")
            del rows[identifier]
            return
        asset = self._asset(data, {**old, **payload})
        supplied_action = payload.get("action")
        if supplied_action is not None and (
            not isinstance(supplied_action, str) or supplied_action not in TRADE_ACTIONS
        ):
            raise ValueError("请选择买入或卖出")
        side = payload.get("side") or TRADE_ACTIONS.get(supplied_action) or old.get("side")
        if side not in ("buy", "sell"):
            raise ValueError("请选择买入或卖出")
        fields = {**old, **payload}
        action = fields.get("action")
        if TRADE_ACTIONS.get(action) != side:
            action = "买入" if side == "buy" else "卖出"
        shares = decimal(fields.get("shares"), "成交份额", positive=True)
        price = decimal(fields.get("price"), "成交价格", positive=True)
        fee = decimal(fields.get("fee", 0), "手续费")
        with localcontext() as context:
            context.prec = 100
            computed_amount = shares * price
        keep_archived_amount = old.get("archived") and shares == old["shares"] and price == old["price"]
        recorded_amount = (fields.get("amount") if
                           archived or keep_archived_amount or fields.get("amountExplicit") else None)
        amount = decimal(recorded_amount, "成交金额", positive=True) if recorded_amount is not None else computed_amount
        rows[identifier] = {
            "id": identifier, "holdingId": asset["id"], "date": day(fields.get("date")).isoformat(),
            "sequence": self._sequence(data, old, payload, imported),
            "side": side, "action": action, "shares": shares,
            "price": price, "fee": fee, "amount": amount, "note": str(fields.get("note") or ""),
        }
        if archived or old.get("archived"):
            rows[identifier]["archived"] = True
        if fields.get("amountExplicit") is True:
            rows[identifier]["amountExplicit"] = True
        if fields.get("dcaPlanId"):
            plan_id = required_text(fields["dcaPlanId"], "定投编号")
            if "dcaPlanId" in payload and not imported and not archived:
                plan = data["dcaPlans"].get(plan_id)
                if not plan or plan["holdingId"] != asset["id"] or side != "buy":
                    raise ValueError("定投计划必须匹配买入持仓")
            rows[identifier]["dcaPlanId"] = plan_id
        if not imported and not archived and action == "买入" and asset["channel"] == "场外":
            self._check_duplicate(data, rows[identifier], identifier)
        self._set_fee_free(rows[identifier], fields)

    def _edit_holding(self, data, payload):
        holding_id = required_text(payload.get("holdingId"), "持仓编号")
        if "assetClass" in payload:
            asset_class = required_text(payload["assetClass"], "资产类型")
            self._asset(data, {"holdingId": holding_id, "assetClass": asset_class})
        if "avgCost" in payload:
            self._calibration(data, {"holdingId": holding_id, "avgCost": payload["avgCost"]})
        elif "assetClass" not in payload:
            raise ValueError("请填写资产类型或成本价")

    def _calibration(self, data, payload, *, imported=False):
        rows = data["calibrations"]
        identifier = required_text(payload.get("id") or uuid4().hex, "校准编号")
        old = rows.get(identifier, {})
        if payload.get("action") == "delete":
            if not old:
                raise ValueError("校准记录不存在")
            del rows[identifier]
            return
        fields = {**old, **payload}
        asset = self._asset(data, fields)
        cutoff = day(fields.get("date") or fields.get("asOf") or beijing_now().date().isoformat())
        if fields.get("shares") is None:
            lots, _ = self._replay(data, asset, cutoff=cutoff, ignore=identifier)
            shares = sum((lot["shares"] for lot in lots), ZERO)
        else:
            shares = decimal(fields["shares"], "校准份额")
        if fields.get("totalCost") is not None and ("totalCost" in payload or "avgCost" not in payload):
            cost = decimal(fields["totalCost"], "校准总成本")
        else:
            with localcontext() as context:
                context.prec = 100
                cost = decimal(fields.get("avgCost"), "校准平均成本") * shares
        if not shares and cost:
            raise ValueError("零份额的持仓成本必须为零")
        rows[identifier] = {
            "id": identifier, "holdingId": asset["id"], "date": cutoff.isoformat(),
            "sequence": self._sequence(data, old, payload, imported),
            "shares": shares, "totalCost": cost,
        }
        self._set_fee_free(rows[identifier], fields)
        lot_date = fields.get("lotDate")
        if lot_date not in (None, ""):
            if day(lot_date) > cutoff:
                raise ValueError("初始批次日期晚于校准日期")
            rows[identifier]["lotDate"] = lot_date

    @staticmethod
    def _set_fee_free(row, payload):
        if "feeFree" in payload:
            if type(payload["feeFree"]) is not bool:
                raise ValueError("免赎回费状态必须为布尔值")
            row["feeFree"] = payload["feeFree"]

    def _targets(self, values):
        targets = {
            required_text(key, "资产类别"): decimal(value, "目标权重")
            for key, value in mapping(values, "目标权重").items()
        }
        if any(value > 100 for value in targets.values()):
            raise ValueError("目标权重不得超过 100%")
        with localcontext() as context:
            context.prec = 100
            if targets and sum(targets.values(), ZERO) != 100:
                raise ValueError("目标权重合计必须为 100%")
        return targets

    def _dca(self, data, payload, *, imported=False):
        rows = data["dcaPlans"]
        identifier = required_text(payload.get("id") or uuid4().hex, "定投编号")
        old = rows.get(identifier, {})
        if payload.get("action") == "delete":
            if not old:
                raise ValueError("定投计划不存在")
            del rows[identifier]
            return
        fields = {**old, **payload}
        asset = self._asset(data, fields)
        now = beijing_now()
        frequency = required_text(fields.get("freq", "每周"), "定投频率")
        label = required_text(fields.get("dayLabel") or ("1日" if frequency == "每月" else "周四"), "定投日期")
        planned_days(frequency, label)
        seed_value = payload.get("nextDate")
        seed = read_planned_datetime(seed_value) if seed_value not in (None, "") else None
        anchor_value = payload.get("anchorDate")
        stored_anchor = old.get("anchorDate")
        stored_time = old.get("planTime", "15:00")
        if old and seed is not None and next_occurrence(old, now) == seed.isoformat(sep=" ", timespec="minutes"):
            seed = None
        anchor = day(anchor_value) if anchor_value else (seed.date() if seed else day(stored_anchor) if stored_anchor else now.date())
        if not 1900 <= anchor.year <= 9998:
            raise ValueError("计划起算日期超出范围")
        plan_time = payload.get("planTime") if imported else None
        if plan_time is not None:
            if not isinstance(plan_time, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", plan_time):
                raise ValueError("计划时间格式应为 HH:MM")
        else:
            plan_time = seed.time().isoformat(timespec="minutes") if seed else stored_time
        for key in ("active", "skipped", "autoBook"):
            if key in fields and not isinstance(fields[key], bool):
                raise ValueError("定投状态必须为布尔值")
        plan = {
            "id": identifier, "holdingId": asset["id"],
            "freq": frequency, "dayLabel": label,
            "amount": decimal(fields.get("amount"), "定投金额", positive=True),
            "strategy": str(fields.get("strategy") or "普通定额"),
            "active": fields.get("active", True),
            "anchorDate": anchor.isoformat(), "planTime": plan_time,
        }
        plan["autoBook"] = not imported and fields.get("autoBook", False)
        plan["feeRate"] = str(self._rate(fields))
        if old and old["holdingId"] != asset["id"] and (plan["autoBook"] or old.get("autoBook")):
            raise ValueError("更换自动定投标的请新建计划")
        if plan["autoBook"]:
            self._fund_code(asset)
            if plan["strategy"] != "普通定额":
                raise ValueError("自动记账仅支持普通定额")
            if plan["amount"] != plan["amount"].quantize(Decimal(".01")):
                raise ValueError("申购金额精确到分")
            if plan["active"]:
                plan["cursor"] = next_occurrence(plan, now)
        occurrence = next_occurrence(plan, now)
        if payload.get("skipFor") is not None and payload["skipFor"] != occurrence:
            raise RevisionConflict("本期计划已更新，请刷新后重试")
        if imported and payload.get("skipOccurrence"):
            plan["skipOccurrence"] = read_planned_datetime(payload["skipOccurrence"]).isoformat(sep=" ", timespec="minutes")
        elif "skipped" in payload:
            if payload["skipped"]:
                plan["skipOccurrence"] = seed.isoformat(sep=" ", timespec="minutes") if imported and seed else occurrence
        elif old.get("skipOccurrence") == occurrence:
            plan["skipOccurrence"] = occurrence
        rows[identifier] = plan

    @staticmethod
    def _consume(lots, shares):
        if shares > sum((lot["shares"] for lot in lots), ZERO):
            raise ValueError("卖出份额超过当日可用持仓")
        removed_cost = ZERO
        while shares:
            lot = lots[0]
            taken = min(shares, lot["shares"])
            if taken == lot["shares"]:
                removed_cost += lots.pop(0)["cost"]
            else:
                portion = lot["cost"] * taken / lot["shares"]
                removed_cost += portion
                lot["shares"] -= taken
                lot["cost"] -= portion
            shares -= taken
        return removed_cost

    def _replay(self, data, asset, *, cutoff=None, ignore=None):
        identifier = asset["id"]
        transactions = [
            row for row in data["transactions"].values()
            if row["holdingId"] == identifier and not row.get("archived")
        ]
        calibrations = [
            row for row in data["calibrations"].values()
            if row["holdingId"] == identifier and row["id"] != ignore
        ]
        events = [(row["date"], row["sequence"], False, row) for row in transactions]
        events.extend((row["date"], row["sequence"], True, row) for row in calibrations)
        events.sort(key=lambda event: event[:2])
        lots = []
        sales = {}
        with localcontext() as context:
            context.prec = 100
            for event_date, _, calibration, row in events:
                if cutoff is not None and event_date > cutoff.isoformat():
                    break
                if calibration:
                    current_shares = sum((lot["shares"] for lot in lots), ZERO)
                    if row["shares"] < current_shares:
                        self._consume(lots, current_shares - row["shares"])
                    elif row["shares"] > current_shares:
                        added_shares = row["shares"] - current_shares
                        current_cost = sum((lot["cost"] for lot in lots), ZERO)
                        lots.append({
                            "id": row["id"], "holdingId": identifier,
                            "date": row.get("lotDate", event_date),
                            "shares": added_shares,
                            "cost": current_cost * added_shares / current_shares if current_shares else ZERO,
                            "feeFree": row.get("feeFree", False),
                        })
                        lots.sort(key=lambda lot: lot["date"])
                    cost = row["totalCost"]
                    previous_cost = sum((lot["cost"] for lot in lots), ZERO)
                    for index, lot in enumerate(lots):
                        if index == len(lots) - 1:
                            lot["cost"] = cost
                            break
                        weight = lot["cost"] / previous_cost if previous_cost else lot["shares"] / row["shares"]
                        lot["cost"] = min(cost, row["totalCost"] * weight)
                        cost -= lot["cost"]
                elif row["side"] == "buy":
                    lots.append({
                        "id": row["id"], "holdingId": identifier, "date": event_date,
                        "shares": row["shares"], "cost": row["amount"] + row["fee"],
                        "feeFree": row.get("feeFree", False),
                    })
                else:
                    try:
                        cost = self._consume(lots, row["shares"])
                    except ValueError as error:
                        raise ValueError(f"{asset['code']} {event_date}：{error}") from None
                    sales[row["id"]] = {
                        "realizedCost": cost, "realizedPnl": row["amount"] - row["fee"] - cost,
                    }
        return lots, sales

    def _snapshot(self, data, *, now=None, cutoff=None):
        holdings, remaining_lots, sales = [], [], {}
        now = beijing_now() if now is None else now.replace(tzinfo=None)
        current_day = now.date()
        with localcontext() as context:
            context.prec = 100
            for asset in data["assets"].values():
                lots, asset_sales = self._replay(data, asset, cutoff=cutoff)
                remaining_lots.extend(lots)
                sales.update(asset_sales)
                shares = sum((lot["shares"] for lot in lots), ZERO)
                cost = sum((lot["cost"] for lot in lots), ZERO)
                threshold = asset["freeDays"]
                free_shares = sum((
                    lot["shares"] for lot in lots
                    if lot["feeFree"] or (
                        threshold is not None and (current_day - day(lot["date"])).days >= threshold
                    )
                ), ZERO)
                unknown_shares = shares - free_shares if threshold is None else ZERO
                holdings.append({
                    **asset, "shares": shares, "totalCost": cost,
                    "avgCost": cost / shares if shares else ZERO,
                    "freeShares": free_shares, "unknownFeeShares": unknown_shares,
                    "freeRatio": None if unknown_shares else (free_shares / shares if shares else ZERO),
                })
        for row in data["transactions"].values():
            if row.get("archived") and not any(
                anchor["holdingId"] == row["holdingId"] and anchor["date"] >= row["date"]
                for anchor in data["calibrations"].values()
            ):
                raise ValueError("历史成交缺少对应持仓校准")
        transactions = [
            {**self._record_asset(data, row), **sales.get(row["id"], {})}
            for row in reversed(data["transactions"].values())
        ]
        transactions.sort(key=lambda row: (row["date"], row["sequence"]), reverse=True)
        current_month = current_day.isoformat()[:7]
        with localcontext() as context:
            context.prec = 100
            executed = sum((
                (row["amount"] + row["fee"] if row["id"] in data.get("subscriptions", {}) else row["amount"])
                for row in transactions
                if row["side"] == "buy" and row.get("dcaPlanId")
                and row["date"].startswith(current_month) and row["date"] <= current_day.isoformat()
            ), ZERO)
        plans = []
        for row in data["dcaPlans"].values():
            occurrence = next_occurrence(row, now)
            plans.append({
                **self._record_asset(data, row), "nextDate": occurrence, "planned": True,
                "skipped": row.get("skipOccurrence") == occurrence,
            })
        snapshot = {
            "revision": data["revision"], "holdings": holdings, "transactions": transactions,
            "dcaPlans": plans, "subscriptions": list(data.get("subscriptions", {}).values()),
            "targetWeights": data["targetWeights"], "preferences": data["preferences"],
            "lots": remaining_lots, "dcaExecutedMonth": executed,
        }
        return snapshot

    @staticmethod
    def _record_asset(data, row):
        asset = data["assets"][row["holdingId"]]
        return {**{key: asset[key] for key in ("symbol", "underlyingId", "account") if key in asset}, **row}

    @staticmethod
    def _import_rows(document, key):
        rows = document.get(key, [])
        if not isinstance(rows, list):
            raise ValueError(f"{key} 必须是数组")
        seen = set()
        for row in rows:
            mapping(row, key)
            identifier = required_text(row.get("id"), f"{key} 编号")
            if identifier in seen:
                raise ValueError(f"{key} 编号重复")
            seen.add(identifier)
        return rows

    def _import(self, document):
        mapping(document, "导入文件")
        version = document.get("schemaVersion")
        if version is None:
            if "holdings" not in document or "transactions" not in document:
                raise ValueError("无法识别持仓备份格式")
            native = False
        elif type(version) is int and version == 1 and document.get("kind") == "TradingBoardPortfolio":
            native = True
            if any(key not in document for key in (*COLLECTIONS, "preferences", "targetWeights")):
                raise ValueError("持仓备份缺少必要数据")
        else:
            raise ValueError("不支持的持仓备份版本")

        data = {collection: {} for collection in COLLECTIONS}
        data.update(
            revision=0, targetWeights=self._targets(document.get("targetWeights", {})),
            preferences=preferences(document.get("preferences", {})),
        )
        dump(data["preferences"])
        warnings = ["确认导入将替换当前持仓账本。"]
        if not native:
            warnings.append("原型持仓作为期初校准，已有成交仅保留作历史记录。")
            basis = document.get("valuationBasis")
            if basis in PREFERENCES["valuationBasis"]:
                data["preferences"]["valuationBasis"] = basis
        assets = self._import_rows(document, "assets" if native else "holdings")
        transactions = self._import_rows(document, "transactions")
        if not native:
            export_date = document.get("exportedAt")
            if export_date is not None and not isinstance(export_date, str):
                raise ValueError("导出日期无效")
            cutoff = max(
                [day(export_date[:10]) if export_date else beijing_now().date()]
                + [day(row.get("date")) for row in transactions]
            )
        for source in assets:
            asset = dict(source)
            if not native:
                meta = mapping(asset.get("otcMeta", {}), "场外产品规则")
                asset.setdefault("freeDays", meta.get("freeDays"))
            resolved = self._asset(data, {"asset": asset})
            if resolved["id"] != asset["id"]:
                raise ValueError("同一账户和渠道的标的重复")
            if not native:
                self._calibration(data, {
                    "id": f"initial-{asset['id']}", "holdingId": asset["id"],
                    "date": cutoff.isoformat(), "shares": asset.get("shares"),
                    "totalCost": asset.get("totalCost"), "avgCost": asset.get("avgCost"),
                })
        if native:
            for row in self._import_rows(document, "calibrations"):
                self._import_reference(data, row)
                if row.get("shares") is None or row.get("totalCost") is None:
                    raise ValueError("校准记录缺少份额或成本")
                self._calibration(data, row, imported=True)
        for row in transactions:
            self._import_reference(data, row)
            archived = not native or row.get("archived") is True
            if archived and not any(
                anchor["holdingId"] == row["holdingId"] and anchor["date"] >= day(row.get("date")).isoformat()
                for anchor in data["calibrations"].values()
            ):
                raise ValueError("历史成交缺少对应持仓校准")
            self._transaction(data, row, archived=archived, imported=native)
        sequences = [
            row["sequence"] for key in ("calibrations", "transactions")
            for row in data[key].values()
        ]
        if len(set(sequences)) != len(sequences):
            raise ValueError("持仓事件顺序重复")
        for row in self._import_rows(document, "dcaPlans"):
            self._import_reference(data, row)
            self._dca(data, row, imported=True)
        data["subscriptions"] = {}
        if native:
            for row in self._import_rows(document, "subscriptions"):
                self._import_reference(data, row)
                if (row.get("status") not in ("pending", "posted", "failed", "exception", "skipped")
                        or row.get("code") != self._fund_code(data["assets"][row["holdingId"]])
                        or (row["status"] == "posted") != (row["id"] in data["transactions"])):
                    raise ValueError("申购记录无效")
                day(row["date"])
                amount = decimal(row["amount"], "申购金额", positive=True)
                tx = data["transactions"].get(row["id"])
                if tx and (tx["side"] != "buy" or tx["holdingId"] != row["holdingId"]
                           or tx["date"] != row["date"] or tx["amount"] + tx["fee"] != amount):
                    raise ValueError("申购记录与成交不符")
                self._rate(row)
                if not isinstance(row.get("inferred"), bool) or not isinstance(row.get("note"), str):
                    raise ValueError("申购记录来源无效")
                required_text(row.get("reason"), "申购状态说明")
                if "dcaPlanId" not in row:
                    raise ValueError("申购记录缺少计划字段")
                row["amount"] = str(amount)
                if "requestId" in row:
                    key = required_text(row["requestId"], "独立申购提交编号")
                    if (not row.get("independent") or not re.fullmatch("[0-9a-f]{64}", str(row.get("requestHash")))
                            or any(o.get("requestId") == key for o in data["subscriptions"].values())):
                        raise ValueError("独立申购提交编号无效或重复")
                data["subscriptions"][row["id"]] = row
        return data, warnings

    @staticmethod
    def _import_reference(data, row):
        identifier = required_text(row.get("holdingId"), "持仓编号")
        if row.get("action") == "delete" or identifier not in data["assets"]:
            raise ValueError("导入记录引用了无效的持仓")

    @staticmethod
    def _rate(fields):
        rate = decimal(fields.get("feeRate", 0), "申购费率")
        if rate >= 100:
            raise ValueError("费率须小于 100%")
        return rate

    @staticmethod
    def _fund_code(asset):
        if asset["channel"] != "场外" or not re.fullmatch("[0-9]{6}", asset["code"]):
            raise ValueError("请使用场外份额类别的六位基金代码")
        return asset["code"]

    @staticmethod
    def _check_duplicate(data, row, exclude=None):
        for other in (*data.get("subscriptions", {}).values(), *data["transactions"].values()):
            if (other["id"] == exclude or other.get("side") == "sell" or other.get("action") == "分红再投"
                    or other["holdingId"] != row["holdingId"] or other["date"] != row["date"]):
                continue
            if other["id"] in data["subscriptions"] and "status" not in other:
                continue  # The subscription carries the identity of its posted trade.
            plan, previous = row.get("dcaPlanId"), other.get("dcaPlanId")
            if row.get("requestId") and row.get("independent") and other.get("independent"):
                continue
            if (plan and other.get("independent")) or (previous and row.get("independent")):
                continue
            if not plan and not previous and other.get("status") == "failed":
                continue
            if plan and previous and plan != previous:
                continue
            if (plan and plan == previous) or "status" in other or "status" in row:
                raise ValueError("同日已有该标的申购或买入，请核对计划和流水")

    def _subscribe(self, data, payload, *, occurrence=None, skipped=False):
        orders = data["subscriptions"]
        if payload.get("action") in ("verify", "retry"):
            order = orders.get(payload.get("id"))
            if not order or order["status"] not in ("exception", "pending"):
                raise ValueError("只能核实未入账申购")
            if payload["action"] == "retry":
                if not order.get("retryable"):
                    raise ValueError("需要原申购日成交凭证")
                order.update(status="pending", retryOnce=True, reason="等待重查原申购日")
                return
            if payload.get("code") != order["code"] or payload.get("date") != order["date"]:
                raise ValueError("凭证代码或申购日不符")
            order["receipt"] = required_text(payload.get("receipt"), "原申购日成交凭证说明")
            self._settle(data, order, decimal(payload.get("price"), "确认单位净值", positive=True))
            if order["status"] == "posted":
                order.update(reason="已按原日凭证核实", inferred=False)
                data["transactions"][order["id"]]["note"] = "凭证核实 " + order["receipt"]
            return
        if payload.get("action") == "fail":
            order = orders.get(payload.get("id"))
            if not order or order["status"] not in ("posted", "pending", "exception"):
                raise ValueError("无可撤销的申购")
            data["transactions"].pop(order["id"], None)
            order.update(status="failed", reason="扣款失败，已撤销")
            return
        asset = self._asset(data, payload)
        code = self._fund_code(asset)
        date_key = occurrence[:10] if occurrence else day(payload.get("date")).isoformat()
        if not occurrence and date_key > beijing_now().date().isoformat():
            raise ValueError("请填写已发生的实际申购日")
        plan_id = payload["id"] if occurrence else payload.get("dcaPlanId")
        if payload.get("independent") is True and plan_id:
            raise ValueError("独立加仓不能同时关联计划")
        if plan_id and data["dcaPlans"].get(plan_id, {}).get("holdingId") != asset["id"]:
            raise ValueError("定投计划不匹配")
        amount = decimal(payload.get("amount"), "申购金额", positive=True)
        if amount != amount.quantize(Decimal(".01")):
            raise ValueError("申购金额精确到分")
        order = dict(id=uuid4().hex, holdingId=asset["id"], code=code, date=date_key,
                     independent=payload.get("independent") is True,
                     dcaPlanId=plan_id, inferred=bool(occurrence), amount=str(amount),
                     feeRate=str(self._rate(payload)), status="pending", reason="等待当日净值",
                     note=str(payload.get("note") or ""))
        if not occurrence and "requestId" in payload:
            order["requestId"] = payload["requestId"]
        try:
            self._check_duplicate(data, order)
        except ValueError:
            if not occurrence:
                raise
            if any(r.get("dcaPlanId") == plan_id and r["date"] == date_key
                   for r in (*orders.values(), *data["transactions"].values())):
                return
            order.update(status="exception", reason="同日旧流水未标归属，请核实是否另有定投")
        if skipped:
            order.update(status="skipped", reason="已跳过")
        elif day(date_key).weekday() >= 5 or occurrence and occurrence[11:] >= "15:00":
            order.update(status="exception", reason="非工作日或已到截止时间，申购日待核实")
        orders[order["id"]] = order
        return order

    def _accrue(self, data, now):
        changed = False
        for plan in data["dcaPlans"].values():
            if not plan.get("autoBook") or not plan["active"]:
                continue
            while read_planned_datetime(plan["cursor"]) <= now:
                due = plan["cursor"]
                self._subscribe(data, plan, occurrence=due, skipped=due == plan.get("skipOccurrence"))
                plan["cursor"] = next_occurrence(plan, read_planned_datetime(due) + timedelta(minutes=1))
                changed = True
        return changed

    @staticmethod
    def _evidence(code, date_key, now, http_get):
        from portfolio_market import FUND_REFERER
        url = ("https://api.fund.eastmoney.com/f10/lsjz?fundCode=" + code
               + "&pageIndex=1&pageSize=10&startDate=" + date_key + "&endDate=" + date_key)
        try:
            result = json.loads(http_get(url, referer=FUND_REFERER, timeout=3))
            if result.get("ErrCode", 0) != 0:
                return "pending", "等待净值源恢复"
            rows = result["Data"]["LSJZList"] or []
            hits = [item for item in rows if item.get("FSRQ") == date_key
                    and item.get("FCODE", code) == code]
        except Exception:
            return "pending", "等待净值源恢复"
        if len(hits) == 1 and hits[0].get("SGZT") in ("限制大额申购", "暂停申购", "封闭期"):
            return "exception", "限购、暂停或封闭，未模拟成交"
        if not hits:
            return "pending", "等待当日净值"
        if len(hits) != 1 or hits[0].get("SGZT") != "开放申购":
            return "exception", "原日申购状态不明，需凭证核实"
        try:
            return "posted", decimal(hits[0].get("DWJZ"), "单位净值", positive=True)
        except ValueError:
            return "pending", "等待有效净值"

    def _settle(self, data, order, price):
        amount = Decimal(order["amount"])
        with localcontext() as ctx:
            ctx.prec = 100
            net = (amount / (1 + self._rate(order) / 100)).quantize(Decimal(".01"), ROUND_HALF_UP)
            shares = (net / price).quantize(Decimal(".01"), ROUND_HALF_UP)
        if not shares or not net:
            order.update(status="exception", reason="金额不足")
            return
        identifier = order["id"]
        tx = dict(id=identifier, holdingId=order["holdingId"], date=order["date"],
                  action="买入", side="buy", shares=shares, price=price, amount=net,
                  amountExplicit=True, fee=amount-net, sequence=self._sequence(data, {}, {}, False),
                  note=("定投推定执行" if order["inferred"] else "金额申购") + " " + order["note"])
        if order["dcaPlanId"]:
            tx["dcaPlanId"] = order["dcaPlanId"]
        data["transactions"][identifier] = tx
        order.update(status="posted", reason="已入账")

    def process_subscriptions(self, now, http_get):
        # Reserve due dates before network I/O. Recheck the order under a write lock.
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            data = self._read(db)
            if self._accrue(data, now):
                data["revision"] += 1
                self._write(db, data, reset_series=False)
            pending = [o for o in data["subscriptions"].values()
                       if o["status"] == "pending" or (o["status"] == "exception"
                       and o.get("retryable") and not o.get("expired"))]
            if not pending:
                return
            keys = sorted({(o["code"], o["date"]) for o in pending
                           if o.get("retryOnce") or (now.date() - day(o["date"])).days <= 45})
            if len(keys) > 5:
                # Persist the last key, independent of refresh cadence and queue shrinkage.
                from bisect import bisect_right
                offset = bisect_right(keys, tuple(data.get("subscriptionCursor", [])))
                keys = (keys[offset:] + keys[:offset])[:5]
                db.execute("INSERT OR REPLACE INTO portfolio_settings VALUES (?, ?)",
                           ("subscriptionCursor", dump(keys[-1])))
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=5) as pool:
            evidence = dict(zip(keys, pool.map(lambda key: self._evidence(*key, now, http_get), keys)))
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            data = self._read(db)
            changed = posted = False
            for old in pending:
                order = data["subscriptions"].get(old["id"])
                if order != old:
                    continue
                key = old["code"], old["date"]
                if key not in evidence and (old.get("retryOnce") or (now.date() - day(old["date"])).days <= 45):
                    continue
                status, detail = evidence.get(key, ("pending", old["reason"].split(" · ")[0]))
                age = (now.date() - day(order["date"])).days
                order.pop("retryOnce", None)

                order["retryable"] = status == "pending"
                order["expired"] = age > 45
                if status == "pending" and age > 7:
                    status = "exception"
                    detail += " · 已超时，请手动重查" if age > 45 else " · 超7日，自动重查至45日"
                if status == "posted":
                    self._settle(data, order, detail)
                    posted = True
                else:
                    order.update(status=status, reason=detail)
                changed |= old != order
            if changed:
                data["revision"] += 1
                self._snapshot(data)
                self._write(db, data, reset_series=posted)
