"""Receipt dates and times stay on the original local clock, including on retries."""
from __future__ import annotations

import json
import re
from collections import Counter
from datetime import date, timedelta
from typing import Any

from .models import valid_transaction_time
from .money import normalize_date

_SOURCES = ("exif", "media", "capture", "filename", "modified")
_RELATIVE = {"今天": 0, "今日": 0, "昨天": 1, "昨日": 1, "前天": 2, "前日": 2,
             "today": 0, "yesterday": 1}
_CALENDAR = re.compile(r"(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})日?")
_CLOCK = re.compile(
    r"(?<![\d:：.+-])(?:(凌晨|早上|上午|中午|下午|晚上)\s*)?([0-9]{1,2})"
    r"(?:[:：]([0-9]{2})(?:[:：]([0-9]{2}))?|时([0-9]{1,2})分(?:([0-9]{1,2})秒)?)$"
)


def _valid_day(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _image_hint(item: Any) -> dict[str, str] | None:
    if not isinstance(item, dict) or not _valid_day(item.get("day")) or item.get("source") not in _SOURCES:
        return None
    hint = {"day": item["day"], "source": item["source"]}
    time = item.get("time")
    if hint["source"] != "modified" and valid_transaction_time(time):
        hint["time"] = time
    return hint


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
        "image_days": [_image_hint(item) for item in days],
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


def _minute(match: re.Match[str] | None) -> str | None:
    if not match:
        return None
    period, hours, minutes, seconds, chinese_minutes, chinese_seconds = match.groups()
    hour, minute = int(hours), int(minutes or chinese_minutes)
    if hour > 23 or minute > 59 or int(seconds or chinese_seconds or 0) > 59 or (period and hour > 12):
        return None
    if period in ("凌晨", "早上", "上午"):
        hour %= 12
    elif period in ("下午", "晚上") or (period == "中午" and hour < 6):
        hour = hour % 12 + 12
    return f"{hour:02d}:{minute:02d}"


def _split_date_text(evidence: str) -> tuple[str, str | None]:
    # Older providers sometimes put both fields in date_text.
    text = re.sub(r"^(?:支付|付款|退款到账|退款|到账|交易|转账|收款)(?:成功)?(?:时间|日期)?\s*[:：]?\s*", "", evidence)
    clock = _CLOCK.search(text)
    if clock:
        text = text[:clock.start()].removesuffix("T")
    text = re.sub(r"(?:支付|付款|退款|到账)$", "", text.strip()).strip().lower()
    text = re.sub(r"[（(]?\s*(?:星期|周)[一二三四五六日天]\s*[）)]?$", "", text).strip()
    text = re.sub(r"\s*([年月日./-])\s*", r"\1", text)
    # Do not extract a time from other labels such as 下单时间 or 状态栏.
    return text, _minute(clock) if not text or text in _RELATIVE or _CALENDAR.fullmatch(text) else None


def resolve_receipt_time(
    raw: dict[str, Any], indices: list[int], context: dict[str, Any] | None,
) -> tuple[str | None, str]:
    """Use only the transaction's own evidence. A status-bar clock never sets the day."""
    actual = _minute(_CLOCK.fullmatch(str(raw.get("transaction_time") or "").strip()))
    status = _minute(_CLOCK.fullmatch(str(raw.get("status_bar_time") or "").strip()))
    if raw.get("time_source") == "status_bar":
        status, actual = status or actual, None
    elif raw.get("time_source") not in (None, "explicit"):
        # Image timestamps only come from the client's validated hints.
        actual = None
    if not actual:
        _, actual = _split_date_text(str(raw.get("date_text") or "").strip())
    if not actual and raw.get("date") and not raw.get("date_text"):
        # Legacy ISO datetimes include an offset. Do not convert through the server's timezone.
        reported = str(raw["date"]).strip()
        if re.search(r"[T ][0-9]{2}:[0-9]{2}", reported):
            try:
                actual = normalize_date(reported)[11:16]
            except ValueError:
                pass
        if not actual:
            _, actual = _split_date_text(reported)
    if actual:
        return actual, "explicit"
    if not indices:
        return None, "unknown"
    if context:
        hints = [context["image_days"][i - 1] for i in indices]
        if all(hint and hint.get("time") and hint["source"] != "modified" for hint in hints):
            if len({(hint["day"], hint["time"]) for hint in hints}) > 1:
                return None, "unknown"
            best = min(hints, key=lambda hint: _SOURCES.index(hint["source"]))
            return best["time"], best["source"]
    if status and len(indices) == 1:
        return status, "status_bar"
    return None, "unknown"


def clear_shared_times(rows: list[dict]) -> None:
    """A statement's screenshot clock cannot date individual payments on it."""
    counts = Counter(src for row in rows for src in row["images"])
    for row in rows:
        if (row.get("transaction_time") and row.get("time_source") != "explicit"
                and any(counts[src] > 1 for src in row["images"])):
            row.update(transaction_time=None, time_source="unknown")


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

    text, _ = _split_date_text(evidence)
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
