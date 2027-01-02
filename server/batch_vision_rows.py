"""Normalize model observations and reconcile them on the original page's y-axis."""
from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter, defaultdict, deque
from copy import deepcopy

from .money import money_text
from .receipt_accounts import _label as account_evidence
from .receipt_categories import decode_category_keys, product_categories, prompt_catalog, suggested_tags
from .receipt_dates import parse_date_context, resolve_receipt_date, resolve_receipt_time
from .statement_file_values import account_label, amount_value, currency_code, date_clock, is_unpaid


def text(value, limit=120) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def number(value, *, positive=False) -> str:
    try:
        amount = amount_value(str(value))
    except ValueError:
        return ""
    if positive:
        if not amount:
            return ""
        amount = abs(amount)
    return money_text(amount)


_ACCOUNT_GLYPHS = str.maketrans(
    "銀儲貸記餘額寶帳賬戶錢轉資產單郵農業國聯臺灣發廣華網財", "银储贷记余额宝账账户钱转资产单邮农业国联台湾发广华网财",
)


def _fold(value):
    return unicodedata.normalize("NFKC", text(value, 64)).translate(_ACCOUNT_GLYPHS)


def _channel(value):
    value = _fold(value)
    key = re.sub(r"[\s._-]", "", value.casefold())
    if key in ("微信", "微信支付", "微信支付账单", "微信账单", "财付通", "wechat", "wechatpay", "wxpay"):
        return "微信支付"
    if key in ("支付宝", "支付宝账单", "支付宝支付", "alipay"):
        return "支付宝"
    if key in ("银行", "银行卡", "银行账单", "银行流水", "网银", "信用卡账单", "bank"):
        return "银行"
    return value


def _account(value) -> str:
    def mask(match):
        return "****" + re.sub(r"\D", "", match[0])[-4:]

    value = re.sub(r"\d(?:[ -]?\d){4,}", mask, _fold(value))
    label = account_evidence(value)
    if not label or not label.name:
        return value
    if label.type:
        return _fold(label.display_name())
    return label.name + (f"({label.tail})" if label.tail else "")


def _compatible_account(values):
    """Choose an observed label carrying all evidence. Never join two unrelated fragments."""
    known = {value: account_evidence(value) for value in values}
    if not all(known.values()):
        return None
    return next((value for value, label in known.items() if all(
        not required or actual == required
        for other in known.values() for actual, required in zip(label, other)
    )), None)


def _position(value) -> float | None:
    if isinstance(value, (int, str, float)) and not isinstance(value, bool):
        try:
            y = float(value)
            if 0 <= y <= 1:
                return y
        except (ValueError, OverflowError):
            pass
    return None


def _list(value):
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _flag(row, *fields):
    row["uncertain"] = list(dict.fromkeys([*row["uncertain"], *fields]))


class Catalog:
    """The batch worker has no SQLite dependency and never sends payment history."""

    def __init__(self, book):
        self.taxonomy = book.get("categories", [])
        groups, self.keys = prompt_catalog(self.taxonomy)
        self.parents = {item["id"]: item.get("parent_id") for item in self.taxonomy}
        self.tags = set(book.get("tags", []))
        self.prompt = {"categories": groups, "tags": sorted(self.tags)}

    def _ancestors(self, key):
        seen = set()
        while key and (key := self.parents.get(key)) and key not in seen:
            seen.add(key)
        return seen

    def classify(self, row: dict, suggestion: dict) -> dict:
        evidence = {"category_id": suggestion.get("category_id"),
                    "additional_category_ids": _list(suggestion.get("additional_category_ids"))}
        decode_category_keys(evidence, self.keys)
        candidates = [evidence["category_id"], *evidence["additional_category_ids"]]
        spending = row.get("type") == "expense"
        title, merchant = text(row.get("title")), text(row.get("merchant"))
        if spending:
            candidates.extend(self.keys.get(label) for label in product_categories(title, merchant))
        selected = []
        for key in candidates:
            if not isinstance(key, str) or key not in self.parents or key in selected:
                continue
            if spending and (key == "income" or "income" in self._ancestors(key)):
                continue
            selected.append(key)
        broader = set().union(*(self._ancestors(key) for key in selected))
        specific = [key for key in selected if key not in broader and key != "other"]
        primary = specific[0] if specific else next(iter(selected), None)
        tags = [tag for tag in _list(suggestion.get("tags")) if tag in self.tags]
        if spending:
            tags.extend(suggested_tags(self.taxonomy, self.tags, specific, title, merchant))
        return {"category_id": primary, "additional_category_ids": specific[1:],
                "tags": list(dict.fromkeys(tags))}


def metadata(payload: dict) -> dict:
    result = {"account_text": _account(payload.get("account_text")), "channel": _channel(payload.get("channel"))}
    for key in ("opening", "closing"):
        result[key] = number(payload.get(key))
    for key in ("period_start", "period_end"):
        result[key] = _day(text(payload.get(key)), None)[0]
    return {key: value for key, value in result.items() if value}


def group_observations(payload):
    groups = payload.get("groups")
    if not isinstance(groups, list):
        return []
    return [{"position": position, "date_text": value} for group in groups if isinstance(group, dict)
            if (position := _position(group.get("position"))) is not None
            if (value := text(group.get("date_text") or group.get("date"), 64))]


def observation(raw: dict, currency: str, catalog: Catalog) -> dict:
    row = {key: text(raw.get(key)) for key in
           ("merchant", "title", "channel", "reference", "status", "note", "reason", "group_date", "posted_date")}
    row["title"] = row["title"] or row["merchant"]
    row["channel"] = _channel(row["channel"])
    row["uncertain"] = list(dict.fromkeys(_list(raw.get("uncertain"))))
    row["type"] = text(raw.get("type"))
    if is_unpaid(row["status"]):
        row["type"] = "ignore"
        row["reason"] = row["status"]
    elif row["type"] not in ("expense", "income", "transfer", "refund", "ignore"):
        row["type"] = "expense"
        _flag(row, "type")
    expected = {"expense": "out", "income": "in", "refund": "in"}.get(row["type"], "")
    signed = str(raw.get("amount", "")).lstrip()
    sign = "out" if signed.startswith(("-", "−", "(")) else "in" if signed.startswith("+") else ""
    row["direction"] = raw.get("direction") if raw.get("direction") in ("in", "out") else sign or expected
    if (row["type"] == "transfer" and not row["direction"]
            or expected and row["direction"] != expected or sign and row["direction"] != sign):
        _flag(row, "direction")
    row["account_text"] = _account(raw.get("account_text"))
    row["to_account_text"] = _account(raw.get("to_account_text")) if row["type"] == "transfer" else ""
    row["amount"] = number(raw.get("amount"), positive=True)
    if not row["amount"]:
        _flag(row, "amount")
    row["balance"] = number(raw.get("balance"))
    if raw.get("balance") not in (None, "") and not row["balance"]:
        _flag(row, "balance")
    try:
        unit = text(raw.get("currency"))
        if not unit and re.fullmatch(r"[+\-(−]?[\s\d.,]+\)?", signed):
            unit = currency
        row["currency"] = currency_code(unit, signed)
    except ValueError:
        row["currency"] = currency
        _flag(row, "currency")
    row["position"] = _position(raw.get("position"))
    # Disable capture and status-bar fallbacks. An actual clock may also be in date_text.
    explicit = raw.get("time_source") in (None, "", "explicit")
    row["transaction_time"] = resolve_receipt_time(raw, [], None)[0] if explicit else None
    row["_clock_allowed"] = explicit
    row["date_text"] = text(raw.get("date_text") or raw.get("date"), 64)
    row.update(catalog.classify(row, raw))
    return row


def _day(value: str, context, meta=None, anchor="") -> tuple[str, bool]:
    """Use full dates and a unique match in the actual statement period before hints."""
    if not value:
        return "", True
    try:
        return date_clock(value, meta or {})[0], False
    except ValueError:
        pass
    if context and (month := context.get("month")):
        short = re.match(r"^(\d{1,2})[月./-]\d{1,2}", value)
        if short and int(short[1]) == int(month[5:]) and not anchor:
            try:
                return date_clock(f"{month[:4]}-{value}", {})[0], True
            except ValueError:
                pass
    if anchor:
        try:
            return date_clock(value, {}, anchor)[0], True
        except ValueError:
            pass
    day, source, review = resolve_receipt_date({"date_text": value}, [1], context)
    if source in ("explicit", "relative"):
        return day[:10], review
    return "", True


_TIME_ONLY = re.compile(r"(?:凌晨|早上|上午|中午|下午|晚上)?\s*\d{1,2}[:：]\d{2}(?:[:：]\d{2})?")
_DATE_BLOCKERS = {"date", "transaction_time", "position", "row", "coverage", "amount", "type", "currency"}


def _with_year(value, year, month_header):
    short = re.match(r"^(\d{1,2})[月./-]\d{1,2}", value)
    if year and short and (not month_header or int(month_header[5:]) == int(short[1])):
        return f"{year}-{value}"
    return value


def _dates(events, context, meta, regular):
    """Headers are independent observations, including headers at a crop's very bottom."""
    group = ("", True)
    ordered = sorted(events, key=lambda x: (x[0], x[1]))
    # e.g. "1月1日" followed by "2024年12月31日" on an old statement uploaded years later.
    anchor = next((day for _, _, event in ordered if event is not None
                   for key in ("group_date", "date_text", "posted_date")
                   if (day := _day(event.get(key, ""), None, meta)[0])), "")
    year_header = month_header = ""
    inferred_month = False
    previous_day = previous_clock = ""
    streak, carry = 0, False
    for _, _, event in ordered:
        if event is None:
            group, anchor, month_header, year_header = ("", True), "", "", ""
            inferred_month = False
            continue
        is_row = "amount" in event
        heading = event.get("group_date") if is_row else event["date_text"]
        if heading:
            streak, carry = 0, False
            year = re.fullmatch(r"(\d{4})年", heading)
            month = re.fullmatch(r"(?:(\d{4})[-./年])?(\d{1,2})(?:月份?)?", heading)
            if year:
                year_header, month_header, group = year[1], "", ("", True)
                inferred_month = False
            elif month and 1 <= int(month[2]) <= 12 and (month[1] or "月" in heading):
                if month[1]:
                    year_header = month[1]
                    inferred_month = False
                elif not year_header:
                    inferred_day, _ = _day(f"{month[2]}月1日", context, meta, anchor)
                    year_header = inferred_day[:4]
                    inferred_month = True
                elif month_header:
                    jump = int(month_header[5:]) - int(month[2])
                    if abs(jump) > 6:
                        year_header = str(int(year_header) + (1 if jump > 0 else -1))
                        inferred_month = True
                month_header = f"{year_header}-{int(month[2]):02d}" if year_header else ""
                anchor = month_header + "-01" if month_header else ""
                group = ("", True)
            else:
                group = _day(_with_year(heading, year_header, month_header), context, meta, anchor)
                if group[0]:
                    anchor = group[0]
                    month_header = anchor[:7]
        if not is_row:
            continue
        printed = event.pop("date_text")
        value = _with_year(printed, year_header, month_header)
        event.pop("group_date")
        if month_header and (short := re.fullmatch(r"(\d{1,2})日(\s.*)?", value)):
            value = f"{month_header}-{short[1]}{short[2] or ''}"
        if event.pop("_clock_allowed") and not event["transaction_time"]:
            try:
                event["transaction_time"] = date_clock(value, meta, anchor)[1] or None
            except ValueError:
                pass
        clock = event["transaction_time"] or ""
        if not value or _TIME_ONLY.fullmatch(value):
            if group[0] and streak >= 3 and clock and int(clock[:2]) - int(previous_clock[:2]) >= 6:
                # A descending statement can wrap from the morning into the previous
                # evening. Without another printed header neither date is certain.
                group = ("", True)
            day, review = group
            if not day and carry and clock and clock < previous_clock:
                day, review = previous_day, False
            if day and not review and "row" not in event["uncertain"]:
                event["uncertain"] = [field for field in event["uncertain"] if field not in ("date", "date_text")]
        else:
            posted = _day(event["posted_date"], None, meta)[0]
            day, review = _day(value, context, meta, posted or anchor)
        if day:
            anchor = day
        if review or (inferred_month and printed != value):
            _flag(event, "date")
        event["date"] = day
        # An omitted header is not evidence by itself. Allow same-day carry only
        # along a fully observed regular list, with a matching, timed seam and a
        # descending run of repeated printed dates. Any clock reset breaks it.
        if regular and clock and day and not _DATE_BLOCKERS.intersection(event["uncertain"]):
            if previous_day == day and clock < previous_clock:
                streak += 1
            else:
                streak, carry = 1, False
        else:
            streak, carry = 0, False
        if event.pop("_shared", False) and streak >= 2:
            carry = True
        previous_day, previous_clock = day, clock
        if event["posted_date"]:
            posted, review = _day(event["posted_date"], context, meta, anchor)
            event["posted_date"] = posted
            if review:
                _flag(event, "posted_date")


def _distance(left, right, overlap):
    """No label or price alone proves that two nearby observations are the same row."""
    ref = left["reference"] and right["reference"]
    if ref and left["reference"] != right["reference"]:
        return None
    if overlap and any(left[k] and right[k] and left[k] != right[k]
                       for k in ("transaction_time", "type", "currency", "balance", "merchant")):
        return None
    if left["position"] is None or right["position"] is None:
        match = (not overlap and left["amount"] and left["merchant"] and left["date_text"]
                 and all(left[key] == right[key] for key in
                         ("type", "currency", "amount", "merchant", "date_text", "transaction_time")))
        return 0 if ref or match else None
    distance = abs(left["position"] - right["position"])
    tolerance = left["_radius"] + right["_radius"] if overlap else .025
    if distance > tolerance:
        return None
    if overlap:
        if left["amount"] != right["amount"] and distance > tolerance / 3:
            return None
        for side in ("account_text", "to_account_text"):
            a, b = left[side], right[side]
            if a and b and a != b and not _compatible_account((a, b)):
                return None
        dates = [_day(r["date_text"], None)[0] for r in (left, right)]
        if all(dates) and dates[0] != dates[1]:
            return None
        printed = [re.match(r"^(?:\d{4}[-./年])?(\d{1,2})[-./月](\d{1,2})", r["date_text"])
                   for r in (left, right)]
        if all(printed) and len({tuple(map(int, match.groups())) for match in printed}) > 1:
            return None
    evidence = any(left[k] and left[k] == right[k] for k in ("merchant", "title", "transaction_time"))
    if ref or evidence or (not overlap and left["amount"] == right["amount"]):
        return distance
    return None


def align(left, right, *, overlap=False):
    """Match one-to-one, only when both sides prefer the same location unambiguously."""
    distances = [[_distance(a, b, overlap) for b in right] for a in left]

    def nearest(values):
        best = min((v for v in values if v is not None), default=None)
        return values.index(best) if best is not None and values.count(best) == 1 else None

    preferred = [nearest(values) for values in distances]
    used_left, used_right = set(), set()
    for index, column in enumerate(zip(*distances)):
        candidate = nearest(column)
        if candidate is not None and preferred[candidate] == index:
            used_left.add(candidate)
            used_right.add(index)
            yield candidate, index
    if overlap:
        return

    # Multiple providers can all omit coordinates on the same pair of identical
    # payments. Preserve their multiplicity, never add their counts together.
    def signature(row):
        return tuple(row[key] for key in ("title", "merchant", *_CONFLICTS))

    unmatched = defaultdict(deque)
    for i, row in enumerate(left):
        if i not in used_left and row["position"] is None:
            unmatched[signature(row)].append(i)
    for j, row in enumerate(right):
        if j not in used_right and row["position"] is None and (matches := unmatched.get(signature(row))):
            yield matches.popleft(), j


_CONFLICTS = {
    "type": "收支类型", "currency": "币种", "amount": "金额", "date_text": "日期", "group_date": "日期",
    "transaction_time": "交易时间", "posted_date": "入账日期", "account_text": "账户", "to_account_text": "转入账户",
    "reference": "流水号", "balance": "余额", "direction": "收支方向",
}


def _combine(votes):
    # Vote on the financial facts as a unit. Do not splice a transfer's accounts or
    # a transaction's time from a model that identified a different amount.
    def identity(row):
        return row["type"], row["currency"], row["amount"]

    facts = Counter(map(identity, votes)).most_common(1)[0][0]
    matching = [row for row in votes if identity(row) == facts]
    row = deepcopy(matching[0])
    _flag(row, *(field for r in votes for field in r["uncertain"]))
    if row["position"] is None:
        row["position"] = next((v["position"] for v in votes if v["position"] is not None), None)
    conflicts = []
    for key, label in _CONFLICTS.items():
        choices = [r[key] for r in matching if r[key]]
        if key == "transaction_time":
            choices = [r[key] for r in matching if r[key]
                       and all(not r[k] or r[k] == row[k] for k in ("date_text", "group_date"))]
            row[key] = None
        distinct = {r[key] for r in votes if r[key]}
        if len(distinct) > 1 and key in ("date_text", "group_date", "posted_date"):
            distinct = {_day(value, None)[0] or value for value in distinct}
        if len(distinct) > 1 and key in ("account_text", "to_account_text") and _compatible_account(distinct):
            continue
        if len(distinct) > 1:
            _flag(row, "date" if key in ("date_text", "group_date") else key)
            conflicts.append(label)
        if choices and key not in ("account_text", "to_account_text"):
            row[key] = Counter(choices).most_common(1)[0][0]
    if conflicts:
        _flag(row, "row")
        row["reason"] = "、".join(dict.fromkeys(conflicts)) + "识别结果不一致，请核对"
    for keys in (("account_text", "to_account_text"), ("category_id", "additional_category_ids", "tags")):
        candidates = [r for r in matching if r[keys[0]]]
        if candidates:
            selected = max(candidates, key=lambda r: sum(
                all(r[key] == other[key] for key in keys) for other in candidates
            ))
            row.update({key: selected[key] for key in keys})
    if row["type"] != "transfer":
        labels = {r["account_text"] for r in matching if r["account_text"]}
        if len(labels) > 1 and (full := _compatible_account(labels)):
            row["account_text"] = full
    return row


def fuse(runs: list[dict]) -> dict:
    """Compare models in configured order, independently of network completion order."""
    if len(runs) == 1:
        return runs[0]
    groups = [[row] for row in runs[0]["rows"]]
    for run in runs[1:]:
        seen = set()
        for i, j in align([group[0] for group in groups], run["rows"]):
            groups[i].append(run["rows"][j])
            seen.add(j)
        groups.extend([row] for j, row in enumerate(run["rows"]) if j not in seen)
    rows = []
    for votes in groups:
        row = _combine(votes)
        if len(votes) == 1:
            _flag(row, "row")
            row["reason"] = "仅一个模型识别到此行，请核对"
        rows.append(row)
    headers = max((r["groups"] for r in runs), key=len)
    dates = {tuple(group["date_text"] for group in sorted(run["groups"], key=lambda g: g["position"]))
             for run in runs if run["groups"]}
    if len(dates) > 1:
        for row in rows:
            if not row["date_text"] or _TIME_ONLY.fullmatch(row["date_text"]):
                _flag(row, "date", "row")
                row["reason"] = "日期分组识别结果不一致，请核对"
    return {"rows": rows, "groups": headers, "metadata": [meta for run in runs for meta in run["metadata"]]}


def _stitch(segments, height, context, meta):
    rows, headings = [], []
    previous_end = 0
    for start, end, segment in segments:
        length = end - start

        def locate(value, start=start, length=length):
            return (start + length * value) / height

        if segment.get("provisional"):
            headings.extend([(locate(0), -1, None), (locate(1), 2, None)])
        headings.extend((locate(group["position"]), 0, group) for group in segment["groups"])
        incoming = deepcopy(segment["rows"])
        for index, row in enumerate(incoming):
            # Keep each center's original precision, even across a third, much smaller crop.
            row["_radius"] = .0075 * length / height
            if row["position"] is not None:
                row["position"] = locate(row["position"])
                row["_order"] = row["position"]
            else:
                # An estimated rank is only for ordering. Never publish it as observed evidence.
                row["_order"] = locate((index + .5) / len(incoming))
                if start or end < height or (len(incoming) > 1 and headings):
                    _flag(row, "position")
        # A two-decimal model position can land just outside the true overlap.
        previous = [r for r in rows if r["position"] is None or r["position"] >= start / height - r["_radius"]]
        current = [r for r in incoming if r["position"] is None or r["position"] <= previous_end / height + r["_radius"]]
        used, matched = set(), set()
        for i, j in align(previous, current, overlap=True):
            timed = previous[i]["transaction_time"] and previous[i]["transaction_time"] == current[j]["transaction_time"]
            previous[i].update(_combine([previous[i], current[j]]))
            previous[i]["_shared"] = bool(timed)
            matched.add(i)
            used.add(id(current[j]))
        # If a reference, card, date or time contradicts a nearly identical physical
        # location, keep both observations for review instead of accepting both silently.
        for i, left in enumerate(previous):
            if i in matched or left["position"] is None:
                continue
            for right in current:
                if id(right) in used or right["position"] is None:
                    continue
                if abs(left["position"] - right["position"]) <= left["_radius"] + right["_radius"]:
                    for observation in (left, right):
                        _flag(observation, "row")
                        observation["reason"] = "图片重叠处的交易信息不一致，请核对"
        rows.extend(row for row in incoming if id(row) not in used)
        previous_end = end
    rows.sort(key=lambda r: r["_order"])
    events = headings + [(row.pop("_order"), 1, row) for row in rows]
    for row in rows:
        row.pop("_radius")
    _dates(events, context, meta, all(segment.get("regular") for _, _, segment in segments))
    return rows


def assemble(segments, height: int, context: dict) -> dict:
    date_context = parse_date_context(
        json.dumps({"local_day": context.get("local_day"), "image_days": [context.get("image_day")]}), 1,
    )
    if date_context and re.fullmatch(r"\d{4}-(?:0[1-9]|1[0-2])", text(context.get("month"))):
        date_context["month"] = context["month"]
    result = {"rows": [], "partial": False, "warnings": []}
    meta = [item for _, _, segment in segments if segment for item in segment["metadata"]]
    for key in ("opening", "closing", "period_start", "period_end", "account_text", "channel"):
        values = {item[key] for item in meta if key in item}
        if key == "channel" and len(values) > 1:
            values.discard("账单")
        if key == "account_text" and len(values) > 1 and (label := _compatible_account(values)):
            values = {label}
        if len(values) == 1:
            result[key] = values.pop()
        elif values:
            result["warnings"].append("账单摘要有不一致的识别结果，请核对账户、账期和余额")
            result["partial"] = True
    # A failed crop could hide a new group date. Restart date inheritance after a gap.
    contiguous = []
    for start, end, segment in [*segments, (height, height, None)]:
        if segment:
            contiguous.append((start, end, segment))
        else:
            result["rows"].extend(_stitch(contiguous, height, date_context, result))
            contiguous = []
    for index, row in enumerate(result["rows"], 1):
        row.update(page=context.get("page") or 1, row=index)
        for key in ("account_text", "channel"):
            if not row[key]:
                row[key] = result.get(key, "")
        for side in ("account_text", "to_account_text"):
            row[side] = account_label(row[side], row["channel"])
    # A wallet's opening and closing amounts cannot prove a linked bank's balance,
    # even if the provider reported the channel exclusively on individual rows.
    if "channel" not in result and not result["partial"]:
        channels = {row["channel"] for row in result["rows"]}
        if len(channels) == 1 and "" not in channels:
            result["channel"] = channels.pop()
    return result
