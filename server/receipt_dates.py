"""Receipt dates are local calendar days, never server upload timestamps."""
from __future__ import annotations

import json
import re
from datetime import date, timedelta
from typing import Any

from .money import normalize_date

_SOURCES = ("exif", "media", "capture", "filename", "modified")
_RELATIVE = {"今天": 0, "今日": 0, "昨天": 1, "昨日": 1, "前天": 2, "前日": 2,
             "today": 0, "yesterday": 1}
_CALENDAR = re.compile(r"(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})日?")


def _valid_day(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def parse_date_context(value: str | None, image_count: int) -> dict[str, Any] | None:
    """Only keep approved fields. Never slide one image's metadata onto another."""
    if not value:
        return None
    try:
        data = json.loads(value)
    except (TypeError, ValueError, RecursionError):
        return None
    if not isinstance(data, dict) or not _valid_day(data.get("local_day")):
        return None
    days = data.get("image_days")
    if not isinstance(days, list) or len(days) != image_count:
        days = [None] * image_count
    return {
        "local_day": data["local_day"],
        "image_days": [
            {"day": item["day"], "source": item["source"]}
            if isinstance(item, dict) and _valid_day(item.get("day")) and item.get("source") in _SOURCES
            else None for item in days
        ],
    }


def _reference_day(indices: list[int], context: dict[str, Any] | None) -> tuple[str, str, bool]:
    if not context:
        return "", "unknown", True
    days = context["image_days"]
    hints = [days[i - 1] for i in indices if days[i - 1]]
    if len({hint["day"] for hint in hints}) != 1:
        return context["local_day"], "local", True
    strongest = min(hints, key=lambda hint: _SOURCES.index(hint["source"]))
    source = strongest["source"]
    return strongest["day"], source, source in ("filename", "modified") or len(hints) < len(indices)


def resolve_receipt_date(
    raw: dict[str, Any], indices: list[int], context: dict[str, Any] | None,
) -> tuple[str, str, bool]:
    """Use payment text before image hints. Indices refer to validated, 1-based sources."""
    reference, source, review = _reference_day(indices, context)
    # Older models only supply date. Preserve their valid ISO datetimes, including offsets.
    evidence = str(raw.get("date_text") or "").strip()
    if not evidence and raw.get("date"):
        try:
            reported = normalize_date(raw["date"])
            # A model that explicitly returned no evidence may have filled in today's date.
            if "date_text" in raw and not review and reported[:10] != reference:
                return reference, source, True
            return reported, "explicit", "date_text" in raw
        except ValueError:
            evidence = str(raw["date"]).strip()
    if not evidence:
        return reference, source, review

    # A time of day (if present) is irrelevant for relative dates and calendar arithmetic.
    text = re.sub(r"^(?:支付|付款|退款|到账|交易)(?:时间|日期)?\s*[:：]?\s*", "", evidence)
    text = re.sub(r"(?:T|上午|下午)?\s*\d{1,2}(?:[:：]\d{2}|时\d{1,2}分)(?:[:：]\d{2}|\d{1,2}秒)?\s*$", "", text)
    text = re.sub(r"(?:支付|付款|退款|到账)$", "", text.strip()).strip().lower()
    text = re.sub(r"[（(]?\s*(?:星期|周)[一二三四五六日天]\s*[）)]?$", "", text).strip()
    text = re.sub(r"\s*([年月日./-])\s*", r"\1", text)
    calendar = _CALENDAR.fullmatch(text)
    try:
        if calendar and calendar[1]:
            day = date(int(calendar[1]), int(calendar[2]), int(calendar[3]))
            return day.isoformat(), "explicit", False
        if reference:
            anchor = date.fromisoformat(reference)
            if text in _RELATIVE:
                day = anchor - timedelta(days=_RELATIVE[text])
                return day.isoformat(), "relative", review
            if calendar:
                # A December payment on a January screenshot usually belongs to last year.
                month, day = int(calendar[2]), int(calendar[3])
                year = anchor.year - int((month, day) > (anchor.month, anchor.day))
                return date(year, month, day).isoformat(), "relative", True
    except (ValueError, OverflowError):
        pass
    return reference, source, True
