"""Match visible payment-method labels without changing the user's accounts."""
from __future__ import annotations

import json
import re
import sqlite3
import unicodedata
import uuid
from pathlib import Path
from typing import Any, NamedTuple

from fastapi import HTTPException

from .db import utc_now

# Emit only known labels and, optionally, four visible digits. Never copy free
# text, card numbers, a transaction amount or a purported limit into an account.
_BANKS = json.loads(Path(__file__).with_name("receipt_issuers.json").read_text(encoding="utf-8"))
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

    def display_name(self) -> str:
        kind = ("信用卡" if self.type == "credit" else "储蓄卡") if self.name in _BANKS else ""
        return self.name + kind + (f"（{self.tail}）" if self.tail else "")


def _label(value: Any, existing_type: str = "") -> _AccountLabel | None:
    if not isinstance(value, str) or len(value) > 64:
        return None
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).upper()
    text = re.sub(r"^(?:付款方式|支付方式|退款方式|到账账户|转入账户|转出账户|发卡行|发卡银行):?", "", text)
    card_prefix = text.startswith("银行卡")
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
    # A visible last four alone can identify an existing account, but can
    # never create one. Bare numbers are not payment-method evidence.
    masked = re.fullmatch(r"(信用卡|贷记卡|储蓄卡|借记卡)?\(?(?:尾号:?)?\**([0-9]{4})\)?", text)
    if masked and (card_prefix or masked[1] or "尾号" in text or "*" in text or text == f"({masked[2]})"):
        kind = ("credit" if masked[1] in ("信用卡", "贷记卡") else "bank") if masked[1] else ""
        return _AccountLabel("", kind, masked[2])
    text = re.sub(r"\(\*+\)$", "", text)
    # Both “招商银行（1234）信用卡” and “招商银行信用卡（1234）” occur on receipts.
    text = re.sub(r"(\((?:尾号:?|\*+)?[0-9]{4}\))(信用卡|贷记卡|储蓄卡|借记卡)$", r"\2\1", text)
    match = re.fullmatch(
        r"([A-Z\u4e00-\u9fff]+?)(?:VISA|银联|万事达)?[-·]?(信用卡|贷记卡|储蓄卡|借记卡)?"
        r"(?:[(-]?(?:尾号:?)?\**([0-9]{4})\)?)?", text,
    )
    if not match or not (issuer := _ISSUERS.get(match[1])):
        return None
    # A bank name alone can match a typed ledger account but cannot establish
    # whether a previously unknown card is a debit or credit card.
    kind = existing_type
    if match[2]:
        kind = "credit" if match[2] in ("信用卡", "贷记卡") else "bank"
    if kind not in ("", "credit", "bank"):
        return None
    return _AccountLabel(issuer, kind, match[3] or "")


def _matched_account(accounts: list[sqlite3.Row], evidence: _AccountLabel) -> tuple[str | None, bool]:
    """Return a unique match and whether similar cards preclude auto-creation."""
    matches = []
    nicknames = []
    union = {"农信", "福建农信"}
    competing_region = False
    for row in accounts:
        if evidence.type and row["type"] != evidence.type:
            continue
        if not evidence.type and row["type"] not in ("bank", "credit"):
            continue
        stored = _label(row["name"], row["type"])
        if evidence.tail:
            text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", row["name"])).upper()
            suffix = re.search(r"(?<![0-9])([0-9]{4})\)?$", text)
            same_tail = (stored and stored.tail == evidence.tail) or (suffix and suffix[1] == evidence.tail)
            if not evidence.name and same_tail:
                matches.append((row["id"], evidence.tail))
            elif same_tail and (not stored or not stored.name):
                # A nickname like 工资卡（1234） is weaker evidence than a
                # matching issuer and tail. Never override a different issuer.
                banks = {name for alias, name in _ISSUERS.items() if alias in text}
                if banks == {evidence.name} or (not banks and not re.search(r"银行|农信|信用社", text)):
                    nicknames.append(row["id"])
        if not evidence.name:
            continue
        if not stored:
            if evidence.name == "农信" and re.search(r"农信|农村信用", row["name"]):
                competing_region = True
            continue
        if stored.type != row["type"]:
            continue
        if stored.name == evidence.name or (stored.name in union and evidence.name in union):
            matches.append((row["id"], stored.tail))
    if competing_region:
        return None, True
    if evidence.tail:
        exact = [key for key, tail in matches if tail == evidence.tail]
        if len(exact) == 1:
            return exact[0], True
        if not exact and nicknames:
            return (nicknames[0] if len(nicknames) == 1 else None), True
    if len(matches) == 1 and (not evidence.tail or not matches[0][1]):
        return matches[0][0], True
    return None, bool(matches)


def resolve_receipt_account(
    accounts: list[sqlite3.Row], raw: dict[str, Any], currency: str, *,
    attributed: bool, target: bool = False,
) -> tuple[str | None, dict[str, str] | None]:
    """Match one side of a payment only to an unambiguous account in this book."""
    field = "to_account_text" if target else "account_text"
    reported = raw.get("to_account_id" if target else "account_id")
    eligible = [row for row in accounts if row["currency"] == currency
                or (target and raw.get("to_amount") and row["id"] == reported)]
    if field not in raw:
        # Legacy providers return only an ID. Validate it against the current book.
        return next((row["id"] for row in eligible if row["id"] == reported), None), None
    evidence = _label(raw[field])
    if not attributed or not evidence or evidence == _label(raw.get("merchant")):
        return None, None

    matched, _ = _matched_account(eligible, evidence)
    if matched or not evidence.type or not evidence.name:
        return matched, None
    return None, {"name": evidence.display_name(), "type": evidence.type}


def _ensure_account(connection: sqlite3.Connection, book_id: str, currency: str, hint: dict[str, str]) -> str:
    """Reuse a unique equivalent card, or create it under the batch write lock."""
    name, kind = hint["name"], hint["type"]
    label = _label(name)
    if not label or label.type != kind:
        raise HTTPException(409, "识别的账户需要重新核对")
    existing = connection.execute(
        "SELECT id,name,type FROM accounts WHERE book_id=? AND type=? AND currency=?", (book_id, kind, currency)
    ).fetchall()
    matched, related = _matched_account(existing, label)
    if matched:
        return matched
    if related:
        raise HTTPException(409, "已有相似账户，请选择要关联的账户后再提交")
    account_id = str(uuid.uuid4())
    limit = "10000.00" if currency == "CNY" and kind == "credit" and label.name in _BANKS else "0.00"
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
