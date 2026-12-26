from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

ZERO = Decimal("0")


def decimal_value(value: Any, label: str = "金额", *, positive: bool = False) -> Decimal:
    if isinstance(value, bool) or value is None:
        raise ValueError(f"{label}必须是十进制字符串")
    try:
        result = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValueError(f"{label}格式无效") from None
    if not result.is_finite():
        raise ValueError(f"{label}必须是有限数字")
    if positive and result <= ZERO:
        raise ValueError(f"{label}必须大于0")
    return result


def money_text(value: Decimal | str | int) -> str:
    amount = decimal_value(value)
    text = format(amount, "f")
    if "." in text:
        whole, fraction = text.split(".", 1)
        fraction = fraction.rstrip("0")
        if len(fraction) < 2:
            fraction = fraction.ljust(2, "0")
        return f"{whole}.{fraction}"
    return f"{text}.00"


def normalize_date(value: Any) -> str:
    if isinstance(value, datetime):
        return value.isoformat(timespec="seconds")
    if isinstance(value, date):
        return value.isoformat()
    text = str(value or "").strip()
    try:
        # datetime.fromisoformat also accepts compact dates and would invent midnight.
        if len(text) <= 10:
            return date.fromisoformat(text).isoformat()
        return datetime.fromisoformat(text.replace("Z", "+00:00")).isoformat(timespec="seconds")
    except ValueError:
        raise ValueError("日期必须是 ISO 日期或日期时间") from None


def date_only(value: str) -> str:
    return value[:10]
