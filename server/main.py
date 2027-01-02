from __future__ import annotations

import base64
import binascii
import json
import os
import shutil
import unicodedata
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import advances, ai, backup, excel, gold, statement_batches
from .statement_worker import StatementWorker
from .ai import AIWorker
from .payment_notifications import router as payment_router
from .config import get_data_dir, get_settings, update_settings
from .db import get_connection, init_db, utc_now
from .ledger import (
    accounts_with_balances,
    bad_request,
    book_to_dict,
    delete_record,
    get_summary,
    list_records,
    normalize_currency,
    require_book,
    save_batch,
    update_record,
)
from .presets import extend_presets
from .account_balances import has_adjustment, set_anchor
from .models import (
    AccountCreate,
    AccountPatch,
    BatchInput,
    ReceiptBatch,
    BookCreate,
    BookPatch,
    RecordInput,
    RecordPatch,
    SettingsPatch,
)
from .money import ZERO, decimal_value, money_text, normalize_date

VERSION = "1.7.0"
DEFAULT_CATEGORIES, DEFAULT_TAGS = extend_presets([
    {"id": "food", "name": "餐饮", "icon": "utensils", "color": "#F59E0B", "parent_id": None},
    {"id": "transport", "name": "交通", "icon": "bus", "color": "#3B82F6", "parent_id": None},
    {"id": "shopping", "name": "购物", "icon": "shopping-bag", "color": "#8B5CF6", "parent_id": None},
    {"id": "clothing", "name": "服饰", "icon": "shirt", "color": "#8B5CF6", "parent_id": None},
    {"id": "shoes", "name": "鞋靴", "icon": "footprints", "color": "#8B5CF6", "parent_id": "clothing"},
    {"id": "home", "name": "居家", "icon": "home", "color": "#10B981", "parent_id": None},
    {"id": "medical", "name": "医疗", "icon": "heart-pulse", "color": "#EF4444", "parent_id": None},
    {"id": "entertainment", "name": "娱乐", "icon": "gamepad-2", "color": "#EC4899", "parent_id": None},
    {"id": "income", "name": "收入", "icon": "wallet", "color": "#22C55E", "parent_id": None},
    {"id": "other", "name": "其他", "icon": "more-horizontal", "color": "#6B7280", "parent_id": None},
], [])

router = APIRouter()


@router.get("/health")
def health():
    return {"status": "ok", "version": VERSION}


@router.get("/books")
def list_books():
    with get_connection() as connection:
        rows = connection.execute("SELECT * FROM books ORDER BY created_at,id").fetchall()
        return [book_to_dict(row) for row in rows]


@router.post("/books")
def create_book(payload: BookCreate):
    name = payload.name.strip()
    if not name:
        raise bad_request("账本名称不能为空")
    currency = normalize_currency(payload.currency)
    cover_image = _book_cover(payload.cover_image)
    book_id = str(uuid.uuid4())
    now = utc_now()
    with get_connection() as connection:
        connection.execute(
            "INSERT INTO books (id,name,currency,categories_json,tags_json,budget,created_at,description,icon,cover_image) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                book_id, name, currency, json.dumps(DEFAULT_CATEGORIES, ensure_ascii=False),
                json.dumps(DEFAULT_TAGS, ensure_ascii=False), "0.00", now,
                payload.description.strip(), payload.icon, cover_image,
            ),
        )
        if payload.create_cash_account:
            connection.execute(
                "INSERT INTO accounts (id,book_id,name,type,currency,opening_balance,credit_limit,created_at) VALUES (?,?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), book_id, "现金", "cash", currency, "0.00", "0.00", now),
            )
        connection.commit()
        return book_to_dict(require_book(connection, book_id))


def _book_cover(value: str | None) -> str | None:
    if not value:
        return None
    prefix = "data:image/jpeg;base64,"
    if not value.startswith(prefix):
        raise bad_request("账本图片必须为 JPEG 缩略图")
    try:
        data = base64.b64decode(value[len(prefix):], validate=True)
    except (ValueError, binascii.Error):
        raise bad_request("账本图片格式无效") from None
    if len(data) > 120000 or not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9"):
        raise bad_request("账本图片格式或大小无效")
    return value


def _validate_categories(categories: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result = []
    seen: set[str] = set()
    for raw in categories:
        item = dict(raw)
        category_id = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        if not category_id or not name or category_id in seen:
            raise bad_request("分类 ID 和名称不能为空或重复")
        seen.add(category_id)
        item["id"] = category_id
        item["name"] = name
        item["parent_id"] = item.get("parent_id") or None
        result.append(item)
    parents = {item["id"]: item["parent_id"] for item in result}
    for item in result:
        if item["parent_id"] and item["parent_id"] not in parents:
            raise bad_request("父分类不存在")
        parent = item["parent_id"]
        visited = {item["id"]}
        while parent:
            if parent in visited:
                raise bad_request("分类不能形成循环")
            visited.add(parent)
            parent = parents.get(parent)
    return result


@router.patch("/books/{book_id}")
def patch_book(book_id: str, payload: BookPatch):
    changes = payload.model_dump(exclude_unset=True)
    with get_connection() as connection:
        if changes.get("categories") is not None:
            # Validate references and apply the taxonomy under the same writer lock.
            connection.execute("BEGIN IMMEDIATE")
        require_book(connection, book_id)
        if "name" in changes:
            name = (changes["name"] or "").strip()
            if not name:
                raise bad_request("账本名称不能为空")
            connection.execute("UPDATE books SET name=? WHERE id=?", (name, book_id))
        if "description" in changes:
            connection.execute("UPDATE books SET description=? WHERE id=?", ((changes["description"] or "").strip(), book_id))
        if "icon" in changes:
            connection.execute("UPDATE books SET icon=? WHERE id=?", (changes["icon"] or "book", book_id))
        if "cover_image" in changes:
            connection.execute("UPDATE books SET cover_image=? WHERE id=?", (_book_cover(changes["cover_image"]), book_id))
        if "categories" in changes and changes["categories"] is not None:
            categories = _validate_categories(changes["categories"])
            used = connection.execute(
                "SELECT category_id,additional_category_ids_json,items_json FROM records WHERE book_id=?", (book_id,)
            ).fetchall()
            valid = {item["id"] for item in categories}
            for row in used:
                linked = {row["category_id"], *json.loads(row["additional_category_ids_json"])}
                linked.update(item.get("category_id") for item in json.loads(row["items_json"]))
                if any(category and category not in valid for category in linked):
                    raise bad_request("不能删除已被账目使用的分类")
            connection.execute(
                "UPDATE books SET categories_json=? WHERE id=?",
                (json.dumps(categories, ensure_ascii=False), book_id),
            )
        if "tags" in changes and changes["tags"] is not None:
            tags = list(dict.fromkeys(str(tag).strip() for tag in changes["tags"] if str(tag).strip()))
            connection.execute(
                "UPDATE books SET tags_json=? WHERE id=?", (json.dumps(tags, ensure_ascii=False), book_id)
            )
        if "budget" in changes and changes["budget"] is not None:
            budget = decimal_value(changes["budget"], "预算")
            if budget < ZERO:
                raise bad_request("预算不能为负数")
            connection.execute("UPDATE books SET budget=? WHERE id=?", (money_text(budget), book_id))
        connection.commit()
        return book_to_dict(require_book(connection, book_id))


@router.delete("/books/{book_id}")
def delete_book(book_id: str):
    with get_connection() as connection:
        require_book(connection, book_id)
        connection.execute("DELETE FROM books WHERE id=?", (book_id,))
        connection.commit()
    data_dir = get_data_dir()
    shutil.rmtree(data_dir / "images" / book_id, ignore_errors=True)
    shutil.rmtree(data_dir / "imports" / book_id, ignore_errors=True)
    shutil.rmtree(data_dir / "statements" / book_id, ignore_errors=True)
    return {"ok": True}


@router.get("/books/{book_id}/accounts")
def get_accounts(book_id: str):
    with get_connection() as connection:
        return accounts_with_balances(connection, book_id)


@router.post("/books/{book_id}/accounts")
def create_account(book_id: str, payload: AccountCreate):
    name = payload.name.strip()
    if not name:
        raise bad_request("账户名称不能为空")
    opening = decimal_value(payload.opening_balance, "期初余额")
    limit = decimal_value(payload.credit_limit, "信用额度")
    if limit < ZERO:
        raise bad_request("信用额度不能为负数")
    account_id = str(uuid.uuid4())
    with get_connection() as connection:
        if payload.prevent_duplicate:
            connection.execute("BEGIN IMMEDIATE")
        book = require_book(connection, book_id)
        currency = normalize_currency(payload.currency or book["currency"])
        if payload.prevent_duplicate:
            def comparable(value: str) -> str:
                return "".join(unicodedata.normalize("NFKC", value).split()).casefold()

            existing = connection.execute(
                "SELECT name FROM accounts WHERE book_id=? AND type=? AND currency=?",
                (book_id, payload.type, currency),
            )
            if any(comparable(row["name"]) == comparable(name) for row in existing):
                raise HTTPException(status_code=409, detail="已有同名账户，请选择已有账户或修改名称")
        connection.execute(
            "INSERT INTO accounts (id,book_id,name,type,currency,opening_balance,credit_limit,created_at,icon) VALUES (?,?,?,?,?,?,?,?,?)",
            (account_id, book_id, name, payload.type, currency, money_text(opening), money_text(limit), utc_now(), payload.icon),
        )
        connection.commit()
        return next(row for row in accounts_with_balances(connection, book_id) if row["id"] == account_id)


@router.patch("/books/{book_id}/accounts/{account_id}")
def patch_account(book_id: str, account_id: str, payload: AccountPatch):
    changes = payload.model_dump(exclude_unset=True)
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        require_book(connection, book_id)
        row = connection.execute("SELECT * FROM accounts WHERE id=? AND book_id=?", (account_id, book_id)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="账户不存在")
        if row["type"] in ("receivable", "payable"):
            raise bad_request("往来账户不能编辑")
        values = {key: row[key] for key in ("name", "type", "currency", "opening_balance", "credit_limit", "icon")}
        values.update({key: value for key, value in changes.items() if value is not None})
        values["name"] = values["name"].strip()
        if not values["name"]:
            raise bad_request("账户名称不能为空")
        values["currency"] = normalize_currency(values["currency"])
        if values["currency"] != row["currency"]:
            used = connection.execute(
                "SELECT 1 FROM records WHERE book_id=? AND (account_id=? OR to_account_id=?) LIMIT 1",
                (book_id, account_id, account_id),
            ).fetchone()
            if used or row["anchor_date"] or has_adjustment(connection, book_id, account_id):
                raise bad_request("已有流水的账户不能修改币种")
        opening = decimal_value(values["opening_balance"], "期初余额")
        limit = decimal_value(values["credit_limit"], "信用额度")
        if limit < ZERO:
            raise bad_request("信用额度不能为负数")
        connection.execute(
            "UPDATE accounts SET name=?,type=?,currency=?,opening_balance=?,credit_limit=?,icon=? WHERE id=? AND book_id=?",
            (values["name"], values["type"], values["currency"], money_text(opening), money_text(limit), values["icon"], account_id, book_id),
        )
        if "anchor_date" in changes or "anchor_balance" in changes:
            account = connection.execute("SELECT * FROM accounts WHERE id=? AND book_id=?", (account_id, book_id)).fetchone()
            try:
                set_anchor(connection, book_id, account, changes.get("anchor_date", row["anchor_date"]), changes.get("anchor_balance"))
            except ValueError as error:
                raise bad_request(str(error)) from None
        connection.commit()
        return next(item for item in accounts_with_balances(connection, book_id) if item["id"] == account_id)


@router.delete("/books/{book_id}/accounts/{account_id}")
def delete_account(book_id: str, account_id: str):
    with get_connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        require_book(connection, book_id)
        row = connection.execute("SELECT type FROM accounts WHERE id=? AND book_id=?", (account_id, book_id)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="账户不存在")
        if row["type"] in ("receivable", "payable"):
            raise bad_request("往来账户不能删除")
        used = connection.execute(
            "SELECT COUNT(*) AS count FROM records WHERE book_id=? AND (account_id=? OR to_account_id=?)",
            (book_id, account_id, account_id),
        ).fetchone()["count"]
        if used or has_adjustment(connection, book_id, account_id):
            raise bad_request("账户已被账目使用，不能删除")
        connection.execute("DELETE FROM accounts WHERE id=? AND book_id=?", (account_id, book_id))
        connection.commit()
    return {"ok": True}


def _period(start: str | None, end: str | None) -> tuple[str | None, str | None]:
    try:
        normalized_start = normalize_date(start)[:10] if start else None
        normalized_end = normalize_date(end)[:10] if end else None
    except ValueError as error:
        raise bad_request(str(error)) from None
    if normalized_start and normalized_end and normalized_start > normalized_end:
        raise bad_request("开始日期不能晚于结束日期")
    return normalized_start, normalized_end


@router.get("/books/{book_id}/records")
def get_records(
    book_id: str,
    start: str | None = None,
    end: str | None = None,
    query: str | None = None,
    type: str | None = None,
    account_id: str | None = None,
    category_id: str | None = None,
    tag: str | None = None,
):
    start, end = _period(start, end)
    with get_connection() as connection:
        return list_records(
            connection, book_id, start=start, end=end, query=query, type=type,
            account_id=account_id, category_id=category_id, tag=tag,
        )


@router.post("/books/{book_id}/fund-records")
@router.post("/books/{book_id}/records")
def create_record(book_id: str, payload: RecordInput):
    with get_connection() as connection:
        results, _ = save_batch(connection, book_id, [payload.record_payload()])
        return results[0]


@router.post("/books/{book_id}/receipt-records/batch")
def create_receipt_batch(book_id: str, payload: ReceiptBatch):
    with get_connection() as connection:
        results, _ = save_batch(connection, book_id, [row.record_payload() for row in payload.records])
        return results


@router.post("/books/{book_id}/fund-records/batch")
@router.post("/books/{book_id}/records/batch")
def create_record_batch(book_id: str, payload: BatchInput):
    with get_connection() as connection:
        results, _ = save_batch(connection, book_id, [row.record_payload() for row in payload.records])
        return results


@router.patch("/books/{book_id}/records/{record_id}")
def patch_record(book_id: str, record_id: str, payload: RecordPatch):
    with get_connection() as connection:
        return update_record(connection, book_id, record_id, payload.model_dump(exclude_unset=True))


@router.delete("/books/{book_id}/records/{record_id}")
def remove_record(book_id: str, record_id: str):
    with get_connection() as connection:
        delete_record(connection, book_id, record_id)
    return {"ok": True}


@router.get("/books/{book_id}/summary")
def summary(book_id: str, start: str | None = None, end: str | None = None):
    start, end = _period(start, end)
    with get_connection() as connection:
        return get_summary(connection, book_id, start, end)


@router.get("/settings")
def read_settings():
    return get_settings()


@router.put("/settings")
def write_settings(payload: SettingsPatch):
    try:
        return update_settings(payload.model_dump(exclude_unset=True))
    except ValueError as error:
        raise bad_request(str(error)) from None


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    app.state.ai_worker = AIWorker()
    app.state.ai_worker.recover()
    app.state.statement_worker = StatementWorker()
    app.state.statement_worker.recover()
    app.state.gold_worker = gold.GoldWorker()
    app.state.gold_worker.start()
    try:
        yield
    finally:
        app.state.statement_worker.shutdown()
        app.state.gold_worker.shutdown()
        app.state.ai_worker.shutdown()


def create_app() -> FastAPI:
    application = FastAPI(title="简账 API", version=VERSION, lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["capacitor://localhost", "http://localhost", "https://localhost", "http://127.0.0.1"],
        allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.middleware("http")
    async def access_key_guard(request: Request, call_next):
        expected = os.environ.get("ACCESS_KEY", "")
        if (
            expected
            and request.url.path.startswith("/api")
            and request.url.path != "/api/health"
            and request.method != "OPTIONS"
            and request.headers.get("X-Access-Key") != expected
        ):
            return JSONResponse(status_code=401, content={"detail": "访问密钥无效"})
        return await call_next(request)

    @application.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        if any(issue["loc"][-1:] == ("transaction_time",) for issue in error.errors()):
            return JSONResponse(status_code=422, content={"detail": "交易时间须为 00:00 至 23:59 的时分，未知时请留空"})
        return JSONResponse(status_code=422, content={"detail": "请求参数无效，请检查必填字段和十进制金额字符串"})

    application.include_router(router, prefix="/api")
    application.include_router(advances.router, prefix="/api")
    application.include_router(gold.router, prefix="/api")
    application.include_router(ai.router, prefix="/api")
    application.include_router(statement_batches.router, prefix="/api")
    application.include_router(payment_router, prefix="/api")
    application.include_router(excel.router, prefix="/api")
    application.include_router(backup.router, prefix="/api")
    from .magpie_web import router as magpie_web_router
    application.include_router(magpie_web_router)
    try:
        from .magpie import router as magpie_router
    except ModuleNotFoundError as error:
        if error.name not in {f"{__package__}.magpie", "magpie"}:
            raise
    else:
        application.include_router(magpie_router, prefix="/api")

    web_dist = os.environ.get("WEB_DIST")
    if web_dist and Path(web_dist).is_dir():
        application.mount("/", StaticFiles(directory=web_dist, html=True), name="web")
    return application


app = create_app()
