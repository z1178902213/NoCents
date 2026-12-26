"""Advances and repayments use ordinary transfers through a protected account."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .backup import _RESTORE_LOCK
from .db import get_connection
from .ledger import bad_request, find_record, record_to_dict, require_book, save_record, settlement_account
from .models import TransactionTime
from .money import ZERO, decimal_value, money_text, normalize_date

router = APIRouter(prefix="/books/{book_id}/advances")

Identifier = Annotated[str, Field(min_length=1, max_length=128)]
Amount = Annotated[str, Field(pattern=r"^[0-9]{1,18}(?:\.[0-9]{1,10})?$")]


class Payment(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: Identifier
    account_id: Identifier
    amount: Amount
    date: str
    transaction_time: TransactionTime | None = None
    note: str = ""
    images: list[str] = Field(default_factory=list)

    def transaction_fields(self) -> dict:
        return self.model_dump(include={"date", "transaction_time"}, exclude_unset=True)


class Advance(Payment):
    title: str = Field(min_length=1)
    party: str = ""
    personal_amount: Amount = "0"
    category_id: str | None = None
    record_id: Identifier | None = None


def _advance(db: sqlite3.Connection, book_id: str, payment: Advance, currency: str) -> str:
    total = decimal_value(payment.amount, positive=True)
    personal = decimal_value(payment.personal_amount)
    if not ZERO <= personal < total:
        raise bad_request("自付金额必须小于总付款且不能为负")
    old = None
    if payment.record_id:
        old = find_record(db, book_id, payment.record_id)
        if old is None or old["type"] != "expense" or old["fund_flow"]:
            raise bad_request("只能转换当前账本中尚未垫付的支出")
        if old["currency"] != currency or old["account_id"] not in (None, payment.account_id):
            raise bad_request("付款账户或币种与原支出不符")
        if decimal_value(old["amount"]) != total:
            raise bad_request("总付款与原支出金额不符")
        if db.execute(
            "SELECT 1 FROM records WHERE book_id=? AND refund_of=? LIMIT 1", (book_id, old["id"])
        ).fetchone():
            raise bad_request("已有退款的支出不能转为垫付")

    target = settlement_account(db, book_id, currency, "receivable")
    amount = money_text(total - personal)
    common = {
        "account_id": payment.account_id, "currency": currency, "title": payment.title,
        **({"date": old["date"], "transaction_time": old["transaction_time"]} if old else payment.transaction_fields()),
        "images": json.loads(old["images_json"]) if old else payment.images,
        "note": old["note"] if old else payment.note,
        "merchant": old["merchant"] if old else "",
        "tags": json.loads(old["tags_json"]) if old else [],
    }
    if personal:
        save_record(db, book_id, {
            **common, "type": "expense", "amount": money_text(personal),
            "category_id": payment.category_id or (old["category_id"] if old else None),
            "additional_category_ids": json.loads(old["additional_category_ids_json"]) if old else [],
        })
    if old:
        # Preserve source linkage, created_at, merchant, receipt, tags and original note.
        db.execute(
            "UPDATE records SET type='transfer',title=?,amount=?,account_id=?,to_account_id=?,"
            "to_amount=?,category_id=NULL,additional_category_ids_json='[]',meal_kcal=NULL WHERE id=? AND book_id=?",
            (payment.title, amount, payment.account_id, target, amount, old["id"], book_id),
        )
        return old["id"]
    save_record(db, book_id, {
        **common, "id": payment.id, "type": "transfer", "amount": amount, "to_account_id": target,
    }, system_transfer=True)
    return payment.id


def _repay(db: sqlite3.Connection, book_id: str, payment: Payment, currency: str, advance_id: str) -> str:
    original = find_record(db, book_id, advance_id)
    if original is None or original["advance_party"] is None:
        raise bad_request("垫付记录不存在或属于其他账本")
    loan = original["fund_flow"] in ("borrow", "borrow_spend")
    if currency != original["currency"]:
        raise bad_request("收付款账户的币种须与原账目一致")
    if normalize_date(payment.date)[:10] < original["date"][:10]:
        raise bad_request("收付款日期不能早于原账目日期")
    previous = db.execute(
        "SELECT amount FROM records WHERE book_id=? AND advance_id=?", (book_id, advance_id)
    )
    paid = sum((decimal_value(row["amount"]) for row in previous), ZERO)
    amount = decimal_value(payment.amount, positive=True)
    if paid + amount > decimal_value(original["amount"]):
        raise bad_request("金额超过剩余未结金额")
    title = "归还借款" if loan else "收回垫付"
    if original["advance_party"]:
        title += " · " + original["advance_party"]
    save_record(db, book_id, {
        "id": payment.id, "type": "transfer", "title": title,
        "amount": money_text(amount), **payment.transaction_fields(), "currency": currency,
        "account_id": payment.account_id if loan else original["to_account_id"],
        "to_account_id": original["account_id"] if loan else payment.account_id,
        "images": payment.images, "note": payment.note,
    }, system_transfer=True)
    if loan:
        db.execute("UPDATE records SET fund_flow='repay' WHERE id=? AND book_id=?", (payment.id, book_id))
    return payment.id


def _post(book_id: str, payment: Payment, advance_id: str | None = None) -> dict:
    # A conversion keeps the expense ID, so its retry key is independent of the row ID.
    # Keep old fingerprints stable when the original request had no transaction time.
    request_data = payment.model_dump()
    if payment.transaction_time is None and ("transaction_time" not in payment.model_fields_set or len(payment.date) <= 10):
        request_data.pop("transaction_time")
    fingerprint = hashlib.sha256(json.dumps(
        [advance_id, request_data], sort_keys=True, ensure_ascii=False
    ).encode()).hexdigest()
    with _RESTORE_LOCK, get_connection() as db, db:
        db.execute("BEGIN IMMEDIATE")
        require_book(db, book_id)
        prior = db.execute(
            "SELECT * FROM records WHERE book_id=? AND advance_request_id=?", (book_id, payment.id)
        ).fetchone()
        if prior:
            if prior["advance_request_hash"] == fingerprint:
                return record_to_dict(prior)
            raise HTTPException(409, "该请求 ID 已用于其他内容")
        if not (isinstance(payment, Advance) and payment.id == payment.record_id):
            if db.execute("SELECT 1 FROM records WHERE id=?", (payment.id,)).fetchone():
                raise HTTPException(409, "该账目 ID 已存在")
        account = db.execute(
            "SELECT currency FROM accounts WHERE id=? AND book_id=? AND type NOT IN ('receivable','payable')",
            (payment.account_id, book_id),
        ).fetchone()
        if not account:
            raise bad_request("请选择当前账本内的收付款账户")
        try:
            normalize_date(payment.date)
            if isinstance(payment, Advance):
                record_id = _advance(db, book_id, payment, account["currency"])
                party = payment.party
            else:
                record_id = _repay(db, book_id, payment, account["currency"], advance_id)
                party = None
        except ValueError as error:
            raise bad_request(str(error)) from None
        db.execute(
            "UPDATE records SET advance_party=?,advance_id=?,advance_request_id=?,advance_request_hash=? "
            "WHERE id=? AND book_id=?", (party, advance_id, payment.id, fingerprint, record_id, book_id),
        )
        return record_to_dict(find_record(db, book_id, record_id))


@router.post("")
def create_advance(book_id: str, payload: Advance):
    return _post(book_id, payload)


@router.post("/{advance_id}/repayments")
def create_repayment(book_id: str, advance_id: str, payload: Payment):
    return _post(book_id, payload, advance_id)
