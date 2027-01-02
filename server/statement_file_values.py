"""Convert ledger cells without running expressions or filling gaps from today's date."""
from __future__ import annotations

import re
import unicodedata
from datetime import date, time
from decimal import Decimal

from .money import money_text


def normalized(text: str) -> str:
    return unicodedata.normalize("NFKC", text).strip()


_CURRENCY = {
    "人民币": "CNY", "人民币元": "CNY", "元": "CNY", "RMB": "CNY", "¥": "CNY",
    "美元": "USD", "美金": "USD", "US$": "USD", "港元": "HKD", "港币": "HKD", "HK$": "HKD",
    "日元": "JPY", "日币": "JPY", "欧元": "EUR", "€": "EUR", "英镑": "GBP", "£": "GBP",
    "澳元": "AUD", "加元": "CAD", "新加坡元": "SGD", "新台币": "TWD", "韩元": "KRW",
}
_UNIT = "|".join(re.escape(k) for k in sorted(_CURRENCY, key=len, reverse=True)) + r"|[A-Z]{3}|\$"
_MONEY = re.compile(rf"([+-]?)({_UNIT})?([+-]?[0-9][0-9,.]*)({_UNIT})?")
_NUMBER = re.compile(r"[+-]?(?:[0-9]{1,18}|[0-9]{1,3}(?:,[0-9]{3}){1,5})(?:\.[0-9]{1,8})?")
_DATE = re.compile(
    r"(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})日?"
    r"(?:[ T]+(\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]\d\d:\d\d)?)?"
)


def _amount_parts(value: str) -> tuple[str, str]:
    text = normalized(value).upper().replace("−", "-")
    text = re.sub(r"\s+", "", text)
    if text.startswith("(") and text.endswith(")"):
        text = "-" + text[1:-1]
    match = _MONEY.fullmatch(text)
    if not match or (match[2] and match[4] and match[4] != "元"):
        raise ValueError("金额格式无效")
    number = match[1] + match[3]
    if not _NUMBER.fullmatch(number):
        raise ValueError("金额格式无效")
    number = number.replace(",", "")
    if len(number.lstrip("+-").partition(".")[0].lstrip("0")) > 16:
        raise ValueError("金额超出范围")
    return number, match[2] or match[4] or ""


def amount_value(value: str) -> Decimal:
    return Decimal(_amount_parts(value)[0])


def currency_code(cell: str, amount: str) -> str:
    code = normalized(cell).upper()
    unit = _amount_parts(amount)[1] if amount else ""
    code = code or unit or "CNY"
    code = _CURRENCY.get(code, code)
    if unit and unit not in {"$", "¥"} and code != _CURRENCY.get(unit, unit):
        raise ValueError("金额与币种列不一致")
    if not re.fullmatch("[A-Z]{3}", code):
        raise ValueError("币种不明，请核对币种列")
    return code


def clock(value: str) -> str:
    value = normalized(value)
    if re.fullmatch(r"\d{4}(?:\d{2})?", value):
        value = f"{value[:2]}:{value[2:4]}" + (f":{value[4:]}" if len(value) == 6 else "")
    if not re.fullmatch(r"\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?", value):
        raise ValueError("交易时间无效")
    if re.fullmatch(r"\d:\d\d(?::\d\d)?", value):
        value = "0" + value
    try:
        return time.fromisoformat(value).strftime("%H:%M")
    except ValueError:
        raise ValueError("交易时间无效") from None


def date_clock(value: str, meta: dict, anchor: str = "") -> tuple[str, str]:
    """Resolve a missing year using a unique date in the period or the paired full date."""
    text = normalized(value)
    if re.fullmatch(r"\d{8}(?:\d{6})?", text):
        text = f"{text[:4]}-{text[4:6]}-{text[6:8]}" + (" " + clock(text[8:]) if len(text) > 8 else "")
    if re.fullmatch(r"\d{4}", text):
        text = f"{text[:2]}/{text[2:]}"
    match = _DATE.fullmatch(text)
    if not match:
        raise ValueError("日期无效")
    year, month, day, stamp = match.groups()
    try:
        if year:
            result = date(int(year), int(month), int(day))
        else:
            start, end = meta.get("period_start"), meta.get("period_end")
            candidates = []
            if start and end:
                for y in {int(start[:4]), int(end[:4])}:
                    candidate = f"{y:04d}-{int(month):02d}-{int(day):02d}"
                    if start <= candidate <= end and int(end[:4]) - int(start[:4]) <= 1:
                        candidates.append(candidate)
            if len(candidates) == 1:
                result = date.fromisoformat(candidates[0])
            elif anchor:
                reference = date.fromisoformat(anchor)
                y = reference.year
                if int(month) - reference.month > 6:
                    y -= 1
                elif reference.month - int(month) > 6:
                    y += 1
                result = date(y, int(month), int(day))
                if abs((reference - result).days) > 45:
                    raise ValueError
            else:
                raise ValueError
    except ValueError:
        raise ValueError("日期或年份不明确") from None
    return result.isoformat(), clock(stamp) if stamp else ""


def account_label(text: str, channel: str) -> str:
    if channel == "微信支付" and text == "零钱":
        return "微信零钱"
    if channel == "支付宝" and text in ("余额", "账户余额"):
        return "支付宝余额"
    # Full card numbers aren't needed for matching. Preserve short printed labels.
    return re.sub(r"(?:\d[ -]?){8,}(\d{4})(?!\d)", r"****\1", text)[:96]


_IN = {"收", "收入", "入", "转入", "贷方", "贷", "存入", "入账", "in", "income", "credit", "cr", "c", "+"}
_OUT = {"支", "支出", "出", "转出", "借方", "借", "取出", "出账", "out", "expense", "debit", "dr", "d", "-"}
_UNPAID = re.compile(
    r"失败|交易关闭|已关闭|撤销|取消|作废|未完成|待支付|待付款|待收款|待确认|待入账|未支付|未付款|未到账|"
    r"支付中|处理中|退款中|转账中|等待|已失效|pending|failed|closed|cancelled|canceled|declined|unpaid|ignore"
)
_REFUND = re.compile(r"退款|退回|退货|退费|冲正|返还|refund|reversal")
_TRANSFER = re.compile(r"转账|转入|转出|汇款|提现|还款|信用借还|资金划转|零钱充值|余额充值|transfer|repayment")


def is_unpaid(status: str) -> bool:
    return bool(_UNPAID.search(status.casefold()))


def _amount(cells: dict) -> tuple[Decimal, str, str]:
    if "amount" in cells:
        text = cells["amount"]
        number = amount_value(text)
        sign = "out" if number < 0 else "in" if "+" in normalized(text) else ""
    else:
        debit = amount_value(cells.get("expense_amount") or "0")
        credit = amount_value(cells.get("income_amount") or "0")
        if debit and credit:
            raise ValueError("借贷两列均有金额")
        sign = "out" if debit else "in"
        text = cells.get("expense_amount" if debit else "income_amount", "")
        number = debit or credit
    if not number:
        raise ValueError("金额为零")
    return abs(number), sign, currency_code(cells.get("currency", ""), text)


def _kind(cells: dict, sign: str) -> tuple[str, str, str, bool]:
    kind = cells.get("type", "").casefold()
    status = cells.get("status", "").casefold()
    title = cells.get("title", "").casefold()
    flow = cells.get("direction", "").casefold() or kind
    direction = "out" if flow in _OUT else "in" if flow in _IN else ""
    if is_unpaid(status + " " + kind + " " + flow):
        return "ignore", direction or sign, status or kind or flow, False
    if direction and sign and direction != sign:
        return ("income" if direction == "in" else "expense"), direction, "收支方向与金额符号不一致", True
    direction = direction or sign
    # An original expense marked 已退款 is still a payment. Only the separate
    # refund entry moves money back to the account.
    if _REFUND.search(kind + " " + flow) or (direction != "out" and _REFUND.search(title + " " + status)):
        return "refund", direction or "in", "请核对退款方向" if direction == "out" else "", direction == "out"
    title_transfer = _TRANSFER.search(title) and not re.search("提醒|手续费|服务费|订阅|保障", title)
    if _TRANSFER.search(kind + " " + flow) or kind == "充值" or title_transfer:
        if not direction:
            evidence = status + " " + kind + " " + title
            if re.search(r"转入|收款|到账|收到", evidence):
                direction = "in"
            elif re.search(r"转出|还款|提现|付款|已汇出", evidence):
                direction = "out"
        return "transfer", direction, "" if direction else "请核对转账方向", not direction
    if flow in {"/", "不计收支", "不计入收支", "中性交易", "不计"}:
        return "ignore", direction, "原账单未计入收支", False
    if not direction:
        if re.search(r"消费|支付|支出|扣款|购物|手续费|purchase", kind + " " + title):
            direction = "out"
        elif re.search(r"收入|工资|利息收入|结息|收款|入账|deposit", kind + " " + title):
            direction = "in"
    if not direction:
        return "expense", "", "缺少收支方向，请核对", True
    return ("income" if direction == "in" else "expense"), direction, "", False


def transaction(cells: dict, meta: dict) -> dict:
    day = cells.get("date") or cells.get("posted_date") or meta.get("group_date", "")
    posted = cells.get("posted_date", "")
    if re.match(r"\d{4}(?:[年./-]|\d{4})", posted):
        posted = date_clock(posted, meta)[0]
    anchor = meta.get("group_date") or posted
    if anchor and re.fullmatch(r"\d{1,2}:\d\d(?::\d\d)?|\d{6}", day):
        cells["transaction_time"], day = day, anchor
    day, stamp = date_clock(day, meta, posted if len(posted) == 10 else "")
    if posted:
        posted = date_clock(posted, meta, day)[0]
    if cells.get("transaction_time"):
        stamp = clock(cells["transaction_time"])
    channel = cells.get("channel") or meta["channel"]
    amount, sign, currency = _amount(cells)
    kind, direction, reason, uncertain = _kind(cells, sign)
    merchant = cells.get("merchant", "")
    title = cells.get("title") or merchant or cells.get("type") or "账单交易"
    if len(title) > 240 or len(merchant) > 240 or len(cells.get("note", "")) > 2000:
        raise ValueError("交易文本过长")
    row = {
        "date": day, "transaction_time": stamp or None, "posted_date": posted or None,
        "title": title, "type": kind, "direction": direction, "amount": money_text(amount), "currency": currency,
        "merchant": merchant, "account_text": account_label(cells.get("account_text") or meta.get("account_text", ""), channel),
        "to_account_text": account_label(cells.get("to_account_text", ""), channel),
        "channel": channel, "reference": cells.get("reference", ""), "status": cells.get("status", ""),
        "note": cells.get("note", ""), "reason": reason, "uncertain": uncertain,
        "tags": [tag.strip() for tag in re.split("[,，、;；|]", cells.get("tags", "")) if tag.strip()],
    }
    if cells.get("balance"):
        row["balance"] = money_text(amount_value(cells["balance"]))
    return row
