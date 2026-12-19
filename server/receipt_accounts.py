"""Match visible payment-method labels without changing the user's accounts."""
from __future__ import annotations

import json
import re
import sqlite3
import unicodedata
import uuid
from typing import Any, NamedTuple

from fastapi import HTTPException

from .db import utc_now

# Emit only known labels and, optionally, four visible digits. Never copy free
# text, card numbers, a transaction amount or a purported limit into an account.
_BANKS = {
    "福建农信": ("福建农信银行", "福建农信社", "福建省农信社", "福建省农信",
               "福建省农村信用社联合社", "福建农村信用社联合社", "福建省农村信用社",
               "福建农村信用社", "福建农村信用合作社", "福建省农村信用合作社"),
    "农信": ("农村信用社", "农村信用合作社", "农信社", "农信银行", "RCC"),
    "招商银行": ("招行", "招商", "CMB"),
    "工商银行": ("中国工商银行", "工行", "工商", "ICBC"),
    "建设银行": ("中国建设银行", "建行", "建设", "CCB"),
    "农业银行": ("中国农业银行", "农行", "农业", "ABC"),
    "中国银行": ("中行", "BOC"),
    "交通银行": ("交行", "交通", "BOCOM"),
    "邮储银行": ("中国邮政储蓄银行", "邮政储蓄银行", "邮储", "邮政储蓄", "PSBC"),
    "中信银行": ("中信", "CITIC"),
    "浦发银行": ("上海浦东发展银行", "浦东发展银行", "浦发", "SPDB"),
    "平安银行": ("平安",),
    "兴业银行": ("兴业",),
    "广发银行": ("广发",),
    "光大银行": ("中国光大银行", "光大"),
    "民生银行": ("中国民生银行", "民生"),
    "华夏银行": ("华夏",),
    "汇丰银行": ("汇丰", "HSBC"),
    "齐鲁银行": ("齐鲁",),
    "北京银行": (), "上海银行": (), "宁波银行": (), "江苏银行": (), "杭州银行": (),
}
_ISSUERS = {alias: name for name, aliases in _BANKS.items() for alias in (name, *aliases)}
_PRODUCTS = {
    "现金": ("现金", "cash"),
    "微信零钱": ("微信零钱", "wallet"), "微信支付零钱": ("微信零钱", "wallet"),
    "零钱通": ("零钱通", "wallet"), "微信零钱通": ("零钱通", "wallet"),
    "支付宝余额": ("支付宝余额", "wallet"), "支付宝账户余额": ("支付宝余额", "wallet"),
    "余额宝": ("余额宝", "wallet"), "支付宝余额宝": ("余额宝", "wallet"),
    "花呗": ("花呗", "credit"), "支付宝花呗": ("花呗", "credit"),
    "京东白条": ("京东白条", "credit"),
}


class _AccountLabel(NamedTuple):
    name: str
    type: str
    tail: str = ""


def _label(value: Any, existing_type: str = "") -> _AccountLabel | None:
    if not isinstance(value, str) or len(value) > 64:
        return None
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).upper()
    text = re.sub(r"^(?:付款方式|支付方式|退款方式|转入账户|转出账户):", "", text)
    # Some apps put a generic card label on the line above the issuing bank.
    if text.startswith("银行卡(") and text.endswith(")"):
        text = text[4:-1]
    else:
        text = re.sub(r"^银行卡[:-]?", "", text)
    if existing_type == "wallet":
        # A payment platform alone doesn't identify the funding source in an image.
        text = {"微信": "微信零钱", "支付宝": "支付宝余额"}.get(text, text)
    if text in _PRODUCTS:
        return _AccountLabel(*_PRODUCTS[text])
    text = re.sub(r"\(\*+\)$", "", text)
    # Both “招商银行（1234）信用卡” and “招商银行信用卡（1234）” occur on receipts.
    text = re.sub(r"(\((?:尾号:?|\*+)?[0-9]{4}\))(信用卡|贷记卡|储蓄卡|借记卡)$", r"\2\1", text)
    match = re.fullmatch(
        r"([A-Z\u4e00-\u9fff]+?)(?:VISA|银联|万事达)?(信用卡|贷记卡|储蓄卡|借记卡)?"
        r"(?:[(-]?(?:尾号:?|\*+)?([0-9]{4})\)?)?", text,
    )
    if not match or not (issuer := _ISSUERS.get(match[1])):
        return None
    # A bank name alone can match a typed ledger account but cannot establish
    # whether a previously unknown card is a debit or credit card.
    kind = existing_type
    if match[2]:
        kind = "credit" if match[2] in ("信用卡", "贷记卡") else "bank"
    if kind not in ("credit", "bank"):
        return None
    return _AccountLabel(issuer + ("信用卡" if kind == "credit" else "储蓄卡"), kind, match[3] or "")


def resolve_receipt_account(
    accounts: list[sqlite3.Row], raw: dict[str, Any], currency: str, *,
    attributed: bool, target: bool = False,
) -> tuple[str | None, dict[str, str] | None]:
    """Match one side of a payment only to an unambiguous account in this book."""
    field = "to_account_text" if target else "account_text"
    reported = raw.get("to_account_id" if target else "account_id")
    if field not in raw:
        # Legacy providers return only an ID. Validate it against the current book.
        return next((row["id"] for row in accounts if row["id"] == reported), None), None
    evidence = _label(raw[field])
    if not attributed or not evidence or evidence == _label(raw.get("merchant")):
        return None, None

    matches = []
    union = {"农信信用卡", "福建农信信用卡", "农信储蓄卡", "福建农信储蓄卡"}
    union_cards = []
    other_region = False
    for row in accounts:
        if row["type"] != evidence.type:
            continue
        if row["currency"] != currency and not (target and raw.get("to_amount") and row["id"] == reported):
            continue
        stored = _label(row["name"], row["type"])
        if evidence.name.startswith("农信") and not stored and re.search(
            r"农信|农村信用", re.sub(r"\s+", "", row["name"])
        ):
            other_region = True
        if evidence.name in union and stored and stored.name in union and stored.type == evidence.type:
            union_cards.append((row["id"], stored.tail))
            continue
        if stored and stored.name == evidence.name and (not evidence.tail or evidence.tail == stored.tail):
            matches.append((row["id"], stored.tail))
    if union_cards and not other_region:
        # A single unnumbered 农信 card can represent its region's card. Never
        # infer a missing suffix when more than one ledger card could be meant.
        exact = [key for key, tail in union_cards if evidence.tail and tail == evidence.tail]
        if len(exact) == 1:
            return exact[0], None
        if len(union_cards) == 1 and not union_cards[0][1]:
            return union_cards[0][0], None
    if len(matches) == 1 and matches[0][1] == evidence.tail:
        return matches[0][0], None
    suffix = f"（{evidence.tail}）" if evidence.tail else ""
    return None, {"name": evidence.name + suffix, "type": evidence.type}


def _ensure_account(connection: sqlite3.Connection, book_id: str, currency: str, hint: dict[str, str]) -> str:
    """Reuse a unique equivalent card, or create it under the batch write lock."""
    name, kind = hint["name"], hint["type"]
    label = _label(name)
    if not label or label.type != kind:
        raise HTTPException(409, "识别的账户需要重新核对")
    existing = connection.execute(
        "SELECT id,name FROM accounts WHERE book_id=? AND type=? AND currency=?", (book_id, kind, currency)
    )
    matches = []
    for row in existing:
        other = _label(row["name"], kind)
        if not other or other.type != kind:
            continue
        if other.name.removeprefix("福建") != label.name.removeprefix("福建"):
            continue
        if other.tail and label.tail and other.tail != label.tail:
            continue
        matches.append((row["id"], other.tail))
    exact = [key for key, tail in matches if tail == label.tail]
    if len(exact) == 1 and (label.tail or len(matches) == 1):
        return exact[0]
    if matches:
        raise HTTPException(409, "已有相似账户，请选择要关联的账户后再提交")
    account_id = str(uuid.uuid4())
    limit = "10000.00" if currency == "CNY" and kind == "credit" and label.name.endswith("信用卡") else "0.00"
    connection.execute(
        "INSERT INTO accounts (id,book_id,name,type,currency,opening_balance,credit_limit,created_at,icon) "
        "VALUES (?,?,?,?,?,?,?,?,?)",
        (account_id, book_id, name, kind, currency, "0.00", limit, utc_now(), ""),
    )
    return account_id


def bind_confirmed_accounts(connection: sqlite3.Connection, book_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Only accept the hint the user saw for this candidate, book and direction."""
    source = payload.get("source_id") or ""
    task = connection.execute(
        "SELECT result_json FROM recognition_tasks WHERE book_id=? AND id=? AND status='done'",
        (book_id, source.rpartition(":")[0]),
    ).fetchone()
    original = next((r for r in json.loads(task["result_json"]) if r.get("source_id") == source), None) if task else None
    if (not original or original["type"] != payload["type"] or original["currency"] != payload["currency"]
            or payload.get("fund_flow") == "borrow_spend"):
        raise HTTPException(409, "账目或识别结果已变化，请重新核对账户")
    result = dict(payload)
    for side, hint in payload["ensure_accounts"].items():
        target = side == "to_account_id"
        if (payload.get(side) or (target and payload["type"] != "transfer")
                or hint != original.get("to_account_suggestion" if target else "account_suggestion")):
            raise HTTPException(409, "账户建议已变化，请重新核对账户")
        result[side] = _ensure_account(connection, book_id, original["currency"], hint)
    return result
