from __future__ import annotations

import json
import re
import sqlite3
import uuid
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable

from fastapi import HTTPException

from .config import get_data_dir
from .db import utc_now
from .models import MAX_MEAL_KCAL, valid_transaction_time
from .money import ZERO, date_only, decimal_value, money_text, normalize_date
from .receipt_dates import parse_date_context
from .receipt_accounts import bind_confirmed_accounts

RECORD_FIELDS = (
    "id",
    "book_id",
    "type",
    "title",
    "amount",
    "currency",
    "date",
    "transaction_time",
    "account_id",
    "to_account_id",
    "to_amount",
    "category_id",
    "additional_category_ids",
    "tags",
    "items",
    "images",
    "merchant",
    "note",
    "meal_kcal",
    "refund_of",
    "source_id",
)
_RECORD_LISTS = {"additional_category_ids", "tags", "items", "images"}


def bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def require_book(connection: sqlite3.Connection, book_id: str) -> sqlite3.Row:
    row = connection.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="账本不存在")
    return row


def book_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "currency": row["currency"],
        "categories": json.loads(row["categories_json"]),
        "tags": json.loads(row["tags_json"]),
        "budget": money_text(row["budget"]),
        "description": row["description"],
        "icon": row["icon"],
        "cover_image": row["cover_image"],
    }


def record_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    result = {key: json.loads(row[f"{key}_json"]) if key in _RECORD_LISTS else row[key] for key in RECORD_FIELDS}
    # Read-only metadata. Exclude it from editable and idempotency fields.
    result["created_at"] = row["created_at"]
    for key in ("fund_flow", "advance_party", "advance_id"):
        if row[key] is not None:
            result[key] = row[key]
    # The source receipt's items describe the full purchase, not the receivable
    # after subtracting a personal share. Keep them read-only and out of splits.
    if row["advance_party"] is not None and row["type"] == "transfer" and result["items"]:
        result["advance_original_items"] = result["items"]
        result["items"] = []
    return result


def task_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    images = json.loads(row["images_json"])
    context = parse_date_context(row["date_context_json"], len(images))
    return {
        "id": row["id"],
        "book_id": row["book_id"],
        "status": row["status"],
        "images": images,
        **({"date_context": context} if context else {}),
        **({"no_candidates": True} if row["no_candidates"] else {}),
        **({"model_runs": json.loads(row["model_runs_json"])} if row["model_runs_json"] else {}),
        "note": row["note"],
        "result": json.loads(row["result_json"]),
        "error": row["error"],
        "created_at": row["created_at"],
    }


def normalize_currency(value: Any) -> str:
    text = str(value or "").strip()
    aliases = {"¥": "CNY", "￥": "CNY", "RMB": "CNY", "人民币": "CNY"}
    currency = aliases.get(text, aliases.get(text.upper(), text.upper()))
    if not re.fullmatch(r"[A-Z0-9]{1,12}", currency):
        raise bad_request("币种格式无效")
    return currency


def _get_account(connection: sqlite3.Connection, book_id: str, account_id: str | None) -> sqlite3.Row | None:
    if not account_id:
        return None
    row = connection.execute("SELECT * FROM accounts WHERE id=? AND book_id=?", (account_id, book_id)).fetchone()
    if row is None:
        raise bad_request("账户不存在或属于其他账本")
    return row


def _clean_strings(values: Iterable[Any]) -> list[str]:
    result: list[str] = []
    for value in values:
        text = str(value).strip()
        if text and text not in result:
            result.append(text)
    return result


def validate_record(
    connection: sqlite3.Connection,
    book_id: str,
    payload: dict[str, Any],
    *,
    existing_id: str | None = None,
    system_transfer: bool = False,
) -> dict[str, Any]:
    book = require_book(connection, book_id)
    kind = payload.get("type", "expense")
    if kind not in {"expense", "income", "transfer", "refund"}:
        raise bad_request("账目类型无效")
    meal_kcal = payload.get("meal_kcal") if kind == "expense" else None
    if meal_kcal is not None and (type(meal_kcal) is not int or not 1 <= meal_kcal <= MAX_MEAL_KCAL):
        raise bad_request(f"餐食热量需为 1 至 {MAX_MEAL_KCAL} 的整数千卡")
    title = str(payload.get("title") or "").strip()
    if not title:
        raise bad_request("标题不能为空")
    try:
        amount = decimal_value(payload.get("amount"), positive=True)
    except ValueError as error:
        raise bad_request(str(error)) from None
    currency = normalize_currency(payload.get("currency") or book["currency"])
    try:
        normalized = normalize_date(payload.get("date"))
    except ValueError as error:
        raise bad_request(str(error)) from None
    embedded_time = normalized[11:16] or None
    transaction_time = payload.get("transaction_time", embedded_time)
    if transaction_time is not None and not valid_transaction_time(transaction_time):
        raise bad_request("交易时间须为 00:00 至 23:59 的时分")
    if embedded_time != transaction_time:
        # A changed or cleared time must not reappear from the old ISO datetime.
        normalized = date_only(normalized)
    account = _get_account(connection, book_id, payload.get("account_id"))
    target = _get_account(connection, book_id, payload.get("to_account_id"))
    if not system_transfer and any(row is not None and row["type"] in ("receivable", "payable") for row in (account, target)):
        raise bad_request("往来账户不能直接记账")
    to_amount: Decimal | None = None

    if kind == "transfer":
        if account is None or target is None or account["id"] == target["id"]:
            raise bad_request("转账需要同一账本内两个不同的账户")
        if account["currency"] != currency:
            raise bad_request("转出金额币种必须与转出账户一致")
        raw_to_amount = payload.get("to_amount")
        if target["currency"] != currency and not raw_to_amount:
            raise bad_request("跨币种转账必须填写实际转入金额")
        to_amount = decimal_value(raw_to_amount if raw_to_amount else amount, "转入金额", positive=True)
        if target["currency"] == currency and to_amount != amount:
            raise bad_request("同币种转账的转出与转入金额必须一致")
    else:
        if target is not None or payload.get("to_account_id"):
            raise bad_request("只有转账可以填写转入账户")
        if account is not None and account["currency"] != currency:
            raise bad_request("账目币种必须与账户币种一致")

    categories = {item["id"] for item in json.loads(book["categories_json"])}
    category_id = (payload.get("category_id") or "").strip() or None
    additional = list(dict.fromkeys(value.strip() for value in payload.get("additional_category_ids") or []))
    if (category_id and category_id not in categories) or not categories.issuperset(additional):
        raise bad_request("分类不存在或属于其他账本")
    if category_id is None and additional:
        category_id = additional.pop(0)
    elif category_id in additional:
        additional.remove(category_id)

    items: list[dict[str, Any]] = []
    for raw in payload.get("items") or []:
        item = dict(raw)
        item_amount = decimal_value(item.get("amount"), "商品金额", positive=True)
        item_category = item.get("category_id") or None
        if item_category and item_category not in categories:
            raise bad_request("商品分类不存在或属于其他账本")
        item_title = str(item.get("title") or "").strip()
        if not item_title:
            raise bad_request("商品名称不能为空")
        items.append(
            {
                "title": item_title,
                "amount": money_text(item_amount),
                "category_id": item_category,
                "tags": _clean_strings(item.get("tags") or []),
            }
        )
    if items and sum((decimal_value(item["amount"]) for item in items), ZERO) != amount:
        raise bad_request("商品明细金额合计必须等于账目金额")

    images: list[str] = []
    prefix = f"/api/files/{book_id}/"
    for value in payload.get("images") or []:
        image = str(value)
        filename = image.removeprefix(prefix)
        if not image.startswith(prefix) or not filename or Path(filename).name != filename:
            raise bad_request("图片必须属于当前账本")
        images.append(image)

    refund_of = payload.get("refund_of") or None
    if kind != "refund" and refund_of:
        raise bad_request("只有退款可以关联原支出")
    if kind == "refund" and refund_of:
        if existing_id and refund_of == existing_id:
            raise bad_request("退款不能关联自身")
        original = connection.execute(
            "SELECT * FROM records WHERE id=? AND book_id=?", (refund_of, book_id)
        ).fetchone()
        if original is None or original["type"] != "expense":
            raise bad_request("退款原记录必须是当前账本的支出")
        if original["fund_flow"] == "borrow_spend":
            raise bad_request("借款消费不能直接关联退款")
        if original["currency"] != currency:
            raise bad_request("退款币种必须与原支出一致")
        used_rows = connection.execute(
            "SELECT amount FROM records WHERE book_id=? AND refund_of=? AND id<>?",
            (book_id, refund_of, existing_id or ""),
        ).fetchall()
        used = sum((decimal_value(row["amount"]) for row in used_rows), ZERO)
        if used + amount > decimal_value(original["amount"]):
            raise bad_request("累计退款金额不能超过原支出")

    if existing_id:
        linked = connection.execute(
            "SELECT type, amount FROM records WHERE book_id=? AND refund_of=?",
            (book_id, existing_id),
        ).fetchall()
        if linked:
            refunded = sum((decimal_value(row["amount"]) for row in linked), ZERO)
            existing = find_record(connection, book_id, existing_id)
            if kind != "expense" or amount < refunded:
                raise bad_request("原支出已有退款，不能改为非支出或小于累计退款")
            if existing is not None and existing["currency"] != currency:
                raise bad_request("原支出已有退款，不能单独修改币种")

    return {
        "id": payload.get("id") or str(uuid.uuid4()),
        "book_id": book_id,
        "type": kind,
        "title": title,
        "amount": money_text(amount),
        "currency": currency,
        "date": normalized,
        "transaction_time": transaction_time,
        "account_id": account["id"] if account is not None else None,
        "to_account_id": target["id"] if target is not None else None,
        "to_amount": money_text(to_amount) if to_amount is not None else None,
        "category_id": category_id,
        "additional_category_ids": additional,
        "tags": _clean_strings(payload.get("tags") or []),
        "items": items,
        "images": images,
        "merchant": str(payload.get("merchant") or "").strip(),
        "meal_kcal": meal_kcal,
        "note": str(payload.get("note") or "").strip(),
        "refund_of": refund_of,
        "source_id": str(payload.get("source_id")).strip() if payload.get("source_id") else None,
    }


def find_record(connection: sqlite3.Connection, book_id: str, record_id: str) -> sqlite3.Row | None:
    return connection.execute("SELECT * FROM records WHERE id=? AND book_id=?", (record_id, book_id)).fetchone()


def settlement_account(connection: sqlite3.Connection, book_id: str, currency: str, kind: str) -> str:
    """The caller holds the batch write lock. One reserved account per currency and direction."""
    title = {"receivable": "垫付待收", "payable": "借款"}[kind]
    row = connection.execute(
        "SELECT id FROM accounts WHERE book_id=? AND currency=? AND type=?", (book_id, currency, kind)
    ).fetchone()
    if row:
        return row["id"]
    account_id = str(uuid.uuid4())
    connection.execute(
        "INSERT INTO accounts (id,book_id,name,type,currency,opening_balance,credit_limit,created_at) "
        "VALUES (?,?,?,?,?,'0.00','0.00',?)", (account_id, book_id, title, kind, currency, utc_now()),
    )
    return account_id


def _fund_payload(connection: sqlite3.Connection, book_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    flow = payload["fund_flow"]
    if payload["type"] != ("income" if flow == "borrow" else "expense"):
        raise bad_request("往来类型与收支方向不符")
    if payload.get("refund_of") or payload.get("to_account_id") or payload.get("to_amount"):
        raise bad_request("往来记录不能同时转账或退款")
    currency = normalize_currency(payload["currency"])
    account = _get_account(connection, book_id, payload.get("account_id"))
    if flow == "borrow_spend":
        if account is not None:
            raise bad_request("借款支付无需另扣付款账户")
    elif account is None or account["type"] in ("receivable", "payable") or account["currency"] != currency:
        raise bad_request("请先选择同币种的收付款账户")
    system = settlement_account(connection, book_id, currency, "receivable" if flow == "advance" else "payable")
    data = dict(payload)
    data["title"] = (payload.get("title") or "").strip() or {
        "advance": "垫付", "borrow": "借款", "borrow_spend": "借款消费",
    }[flow]
    if flow == "borrow_spend":
        data["account_id"] = system
    else:
        data["type"] = "transfer"
        if flow == "advance":
            data["to_account_id"] = system
        else:
            data["account_id"], data["to_account_id"] = system, payload["account_id"]
    return data


def _receipt_allocation(connection: sqlite3.Connection, book_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Only repair unedited AI splits from an actual completed task (including older clients)."""
    items = payload.get("items")
    task_id, _, index = payload["source_id"].rpartition(":")
    if not items or not task_id or not index.isdigit():
        return payload
    amount = decimal_value(payload["amount"], positive=True)
    if sum(decimal_value(item["amount"], positive=True) for item in items) == amount:
        return payload
    task = connection.execute(
        "SELECT result_json FROM recognition_tasks WHERE id=? AND book_id=? AND status='done'",
        (task_id, book_id),
    ).fetchone()
    if task:
        for row in json.loads(task["result_json"]):
            if (row.get("source_id") == payload["source_id"] and row.get("items") == items
                    and row.get("currency") == payload.get("currency") and row.get("amount")
                    and decimal_value(row["amount"]) == amount):
                # Do not apportion an unknown discount across multiple items or rewrite the receipt.
                single = len(items) == 1 and str(items[0].get("title") or "").strip()
                return {**payload, "items": [{**items[0], "amount": money_text(amount)}] if single else []}
    return payload


def save_record(
    connection: sqlite3.Connection, book_id: str, payload: dict[str, Any], *, system_transfer: bool = False,
) -> tuple[dict[str, Any], bool]:
    source_id = payload.get("source_id")
    if source_id:
        existing = connection.execute(
            "SELECT * FROM records WHERE book_id=? AND source_id=?", (book_id, source_id)
        ).fetchone()
        if existing is not None:
            return record_to_dict(existing), False
        payload = _receipt_allocation(connection, book_id, payload)

    if payload.get("ensure_accounts"):
        payload = bind_confirmed_accounts(connection, book_id, payload)
    flow = payload.get("fund_flow")
    party = (payload.get("advance_party") or "").strip() if flow else None
    if flow:
        payload = _fund_payload(connection, book_id, payload)
        system_transfer = True
    supplied_id = payload.get("id")
    if supplied_id:
        existing = find_record(connection, book_id, supplied_id)
        if existing is not None:
            current = record_to_dict(existing)
            validated = validate_record(connection, book_id, payload, existing_id=supplied_id, system_transfer=system_transfer)
            comparable = {key: current[key] for key in RECORD_FIELDS if key != "book_id"}
            candidate = {key: validated[key] for key in RECORD_FIELDS if key != "book_id"}
            if "advance_original_items" in current:
                comparable["items"] = current["advance_original_items"]
            if comparable != candidate or current.get("fund_flow") != flow or current.get("advance_party") != party:
                raise HTTPException(status_code=409, detail="相同账目 ID 已用于不同内容")
            return current, False

    data = validate_record(connection, book_id, payload, existing_id=supplied_id, system_transfer=system_transfer)
    data["created_at"] = utc_now()
    try:
        connection.execute(
            """
            INSERT INTO records (
                id,book_id,type,title,amount,currency,date,transaction_time,account_id,to_account_id,to_amount,
                category_id,additional_category_ids_json,tags_json,items_json,images_json,
                merchant,note,refund_of,source_id,created_at,meal_kcal
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                data["id"], book_id, data["type"], data["title"], data["amount"], data["currency"],
                data["date"], data["transaction_time"], data["account_id"], data["to_account_id"], data["to_amount"],
                data["category_id"], json.dumps(data["additional_category_ids"], ensure_ascii=False),
                json.dumps(data["tags"], ensure_ascii=False),
                json.dumps(data["items"], ensure_ascii=False), json.dumps(data["images"], ensure_ascii=False),
                data["merchant"], data["note"], data["refund_of"], data["source_id"], data["created_at"], data["meal_kcal"],
            ),
        )
    except sqlite3.IntegrityError as error:
        if data["source_id"]:
            existing = connection.execute(
                "SELECT * FROM records WHERE book_id=? AND source_id=?", (book_id, data["source_id"])
            ).fetchone()
            if existing is not None:
                return record_to_dict(existing), False
        raise bad_request("账目 ID 或来源 ID 重复") from error
    if flow:
        connection.execute("UPDATE records SET fund_flow=?,advance_party=? WHERE id=? AND book_id=?",
                           (flow, party, data["id"], book_id))
        return record_to_dict(find_record(connection, book_id, data["id"])), True
    return data, True


def _retire_candidates(
    connection: sqlite3.Connection, book_id: str, source_id: str | None,
    merged: Iterable[str] | None = None,
) -> None:
    """Run inside the record transaction. Preserve source IDs of remaining candidates."""
    if not source_id:
        return
    task_id, _, index = source_id.rpartition(":")
    if not task_id or not index.isdigit():
        return
    row = connection.execute(
        "SELECT result_json FROM recognition_tasks WHERE book_id=? AND id=? AND status='done'",
        (book_id, task_id),
    ).fetchone()
    if not row:
        return
    candidates = json.loads(row["result_json"])
    if not any(item.get("source_id") == source_id for item in candidates):
        return
    # Merging retires siblings only. The primary source remains linked until deletion.
    retired = {source_id} if merged is None else set(merged) - {source_id}
    remaining = [item for item in candidates if item.get("source_id") not in retired]
    if len(remaining) != len(candidates):
        connection.execute(
            "UPDATE recognition_tasks SET result_json=?,updated_at=? WHERE id=? AND book_id=?",
            (json.dumps(remaining, ensure_ascii=False), utc_now(), task_id, book_id),
        )


def save_batch(
    connection: sqlite3.Connection, book_id: str, rows: Iterable[dict[str, Any]]
) -> tuple[list[dict[str, Any]], int]:
    results: list[dict[str, Any]] = []
    imported = 0
    try:
        connection.execute("BEGIN IMMEDIATE")
        require_book(connection, book_id)
        for payload in rows:
            saved, created = save_record(connection, book_id, payload)
            if created and payload.get("merged_source_ids"):
                _retire_candidates(connection, book_id, saved["source_id"], payload["merged_source_ids"])
            results.append(saved)
            imported += int(created)
    except Exception:
        connection.rollback()
        raise
    connection.commit()
    return results, imported


def update_record(
    connection: sqlite3.Connection, book_id: str, record_id: str, changes: dict[str, Any]
) -> dict[str, Any]:
    connection.execute("BEGIN IMMEDIATE")
    row = find_record(connection, book_id, record_id)
    if row is None:
        raise HTTPException(status_code=404, detail="账目不存在")
    current = record_to_dict(row)
    if row["advance_party"] is not None or row["advance_id"]:
        raise bad_request("往来记录不能通过普通账目编辑")
    merged = {**current, **changes, "id": record_id, "book_id": book_id}
    if "transaction_time" not in changes and len((changes.get("date") or "").strip()) > 10:
        # Older clients can still send a replacement ISO datetime as a single field.
        merged.pop("transaction_time")
    data = validate_record(connection, book_id, merged, existing_id=record_id)
    connection.execute(
        """
        UPDATE records SET type=?,title=?,amount=?,currency=?,date=?,transaction_time=?,account_id=?,to_account_id=?,
            to_amount=?,category_id=?,additional_category_ids_json=?,tags_json=?,items_json=?,images_json=?,merchant=?,note=?,
            refund_of=?,source_id=?,meal_kcal=? WHERE id=? AND book_id=?
        """,
        (
            data["type"], data["title"], data["amount"], data["currency"], data["date"], data["transaction_time"],
            data["account_id"], data["to_account_id"], data["to_amount"], data["category_id"],
            json.dumps(data["additional_category_ids"], ensure_ascii=False),
            json.dumps(data["tags"], ensure_ascii=False), json.dumps(data["items"], ensure_ascii=False),
            json.dumps(data["images"], ensure_ascii=False), data["merchant"], data["note"],
            data["refund_of"], data["source_id"], data["meal_kcal"], record_id, book_id,
        ),
    )
    connection.commit()
    updated = find_record(connection, book_id, record_id)
    return record_to_dict(updated)


def delete_record(connection: sqlite3.Connection, book_id: str, record_id: str) -> None:
    connection.execute("BEGIN IMMEDIATE")
    row = find_record(connection, book_id, record_id)
    if row is None:
        raise HTTPException(status_code=404, detail="账目不存在")
    linked = connection.execute(
        "SELECT 1 FROM records WHERE book_id=? AND refund_of=? LIMIT 1", (book_id, record_id)
    ).fetchone()
    if linked:
        raise bad_request("请先删除关联退款")
    if connection.execute(
        "SELECT 1 FROM records WHERE book_id=? AND advance_id=? LIMIT 1", (book_id, record_id)
    ).fetchone():
        raise bad_request("请先删除关联的还款或收款")
    _retire_candidates(connection, book_id, row["source_id"])
    connection.execute("DELETE FROM records WHERE id=? AND book_id=?", (record_id, book_id))
    connection.commit()


def list_records(
    connection: sqlite3.Connection,
    book_id: str,
    *,
    start: str | None = None,
    end: str | None = None,
    query: str | None = None,
    type: str | None = None,
    account_id: str | None = None,
    category_id: str | None = None,
    tag: str | None = None,
) -> list[dict[str, Any]]:
    require_book(connection, book_id)
    rows = connection.execute(
        "SELECT * FROM records WHERE book_id=? "
        "ORDER BY substr(date,1,10) DESC,transaction_time DESC,created_at DESC,rowid DESC", (book_id,)
    ).fetchall()
    # A refund's original may lie outside the requested date range.
    by_id = {row["id"]: row for row in rows} if category_id else {}
    results: list[dict[str, Any]] = []
    for row in rows:
        record = record_to_dict(row)
        day = date_only(record["date"])
        if start and day < start:
            continue
        if end and day > end:
            continue
        if type and record["type"] != type:
            continue
        if account_id and account_id not in {record["account_id"], record["to_account_id"]}:
            continue
        if category_id:
            source = record
            if record["type"] == "refund" and not record["category_id"] and not record["items"]:
                original = by_id.get(record["refund_of"])
                if original:
                    source = record_to_dict(original)
            linked = {source["category_id"], *source["additional_category_ids"]}
            if source["amount"] == record["amount"]:
                linked.update(item.get("category_id") for item in source["items"])
            if category_id not in linked:
                continue
        if tag and tag not in record["tags"]:
            continue
        if query:
            haystack = " ".join(
                [record["title"], record["merchant"], record["note"], record.get("advance_party", "")]
                + [item["title"] for item in record.get("advance_original_items", record["items"])]
            ).casefold()
            if query.casefold() not in haystack:
                continue
        results.append(record)
    return results


def accounts_with_balances(connection: sqlite3.Connection, book_id: str) -> list[dict[str, Any]]:
    require_book(connection, book_id)
    accounts = connection.execute(
        "SELECT * FROM accounts WHERE book_id=? ORDER BY created_at,id", (book_id,)
    ).fetchall()
    balances = {row["id"]: decimal_value(row["opening_balance"]) for row in accounts}
    records = connection.execute("SELECT * FROM records WHERE book_id=?", (book_id,)).fetchall()
    for row in records:
        amount = decimal_value(row["amount"])
        account_id = row["account_id"]
        target_id = row["to_account_id"]
        if row["type"] in {"income", "refund"} and account_id in balances:
            balances[account_id] += amount
        elif row["type"] == "expense" and account_id in balances:
            balances[account_id] -= amount
        elif row["type"] == "transfer":
            if account_id in balances:
                balances[account_id] -= amount
            if target_id in balances:
                balances[target_id] += decimal_value(row["to_amount"] or row["amount"])
    result = []
    for row in accounts:
        balance = balances[row["id"]]
        available = ZERO
        if row["type"] == "credit":
            available = decimal_value(row["credit_limit"]) - max(-balance, ZERO)
        result.append(
            {
                "id": row["id"],
                "book_id": row["book_id"],
                "name": row["name"],
                "type": row["type"],
                "currency": row["currency"],
                "icon": row["icon"],
                "opening_balance": money_text(row["opening_balance"]),
                "credit_limit": money_text(row["credit_limit"]),
                "balance": money_text(balance),
                "available_credit": money_text(available),
            }
        )
    return result


def get_summary(
    connection: sqlite3.Connection, book_id: str, start: str | None = None, end: str | None = None
) -> dict[str, Any]:
    book = require_book(connection, book_id)
    base_currency = book["currency"]
    records = list_records(connection, book_id, start=start, end=end)
    by_id = {record["id"]: record for record in records}
    all_rows = connection.execute("SELECT * FROM records WHERE book_id=?", (book_id,)).fetchall()
    all_by_id = {row["id"]: record_to_dict(row) for row in all_rows}
    income = ZERO
    expense = ZERO
    count = 0
    other: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"income": ZERO, "expense": ZERO})
    trend: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"income": ZERO, "expense": ZERO})
    category_amounts: dict[str, Decimal] = defaultdict(Decimal)
    category_counts: dict[str, set[str]] = defaultdict(set)
    tag_amounts: dict[str, Decimal] = defaultdict(Decimal)
    tag_counts: dict[str, int] = defaultdict(int)

    for record in records:
        kind = record["type"]
        if kind == "transfer":
            continue
        count += 1
        amount = decimal_value(record["amount"])
        sign = Decimal("-1") if kind == "refund" else Decimal("1")
        if record["currency"] != base_currency:
            if kind == "income":
                other[record["currency"]]["income"] += amount
            else:
                other[record["currency"]]["expense"] += sign * amount
            continue
        if kind == "income":
            income += amount
        else:
            expense += sign * amount
        day = date_only(record["date"])
        if kind == "income":
            trend[day]["income"] += amount
        else:
            trend[day]["expense"] += sign * amount

        if kind not in {"expense", "refund"}:
            continue
        for tag_name in record["tags"]:
            tag_amounts[tag_name] += sign * amount
            tag_counts[tag_name] += 1

        # Additional categories are filters. Only item splits or the primary category allocate money.
        allocations: list[tuple[str | None, Decimal]] = []
        original = None
        if kind == "refund" and record["refund_of"]:
            original = all_by_id.get(record["refund_of"]) or by_id.get(record["refund_of"])
        if record["items"]:
            allocations = [(item.get("category_id"), decimal_value(item["amount"])) for item in record["items"]]
        elif (
            original
            and not record["category_id"]
            and original["items"]
            and amount == decimal_value(original["amount"])
        ):
            allocations = [(item.get("category_id"), decimal_value(item["amount"])) for item in original["items"]]
        else:
            category_id = record["category_id"]
            if original and not category_id:
                category_id = original["category_id"]
            allocations = [(category_id, amount)]
        grouped: dict[str | None, Decimal] = defaultdict(Decimal)
        for category_id, item_amount in allocations:
            grouped[category_id] += item_amount
        for category_id, allocated in grouped.items():
            key = category_id or "other"
            category_amounts[key] += sign * allocated
            category_counts[key].add(record["id"])

    category_names = {item["id"]: item["name"] for item in json.loads(book["categories_json"])}
    category_names["other"] = "其他"
    categories = [
        {
            "id": category_id,
            "name": category_names.get(category_id, "其他"),
            "amount": money_text(amount),
            "count": len(category_counts[category_id]),
        }
        for category_id, amount in category_amounts.items()
    ]
    categories.sort(key=lambda item: decimal_value(item["amount"]), reverse=True)
    tags = [
        {"name": name, "amount": money_text(amount), "count": tag_counts[name]}
        for name, amount in tag_amounts.items()
    ]
    tags.sort(key=lambda item: decimal_value(item["amount"]), reverse=True)
    budget = decimal_value(book["budget"])
    return {
        "income": money_text(income),
        "expense": money_text(expense),
        "balance": money_text(income - expense),
        "budget": money_text(budget),
        "budget_remaining": money_text(budget - expense),
        "currency": base_currency,
        "count": count,
        "categories": categories,
        "tags": tags,
        "trend": [
            {"date": day, "income": money_text(values["income"]), "expense": money_text(values["expense"])}
            for day, values in sorted(trend.items())
        ],
        "other_currencies": [
            {"currency": currency, "income": money_text(values["income"]), "expense": money_text(values["expense"])}
            for currency, values in sorted(other.items())
        ],
    }


def image_path(book_id: str, filename: str) -> Path:
    if Path(filename).name != filename or not filename:
        raise HTTPException(status_code=404, detail="文件不存在")
    return get_data_dir() / "images" / book_id / filename
