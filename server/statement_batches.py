"""Upload, preview and safely apply a batch of statement transactions."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import sqlite3
import uuid
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, File, Form, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import ai
from .account_balances import statement_amount
from .config import get_raw_settings
from .db import get_connection, utc_now
from .ledger import bad_request, image_path, require_book
from .money import money_text
from .receipt_dates import parse_date_context
from .statement_balance import balance, period
from .statement_ledger import adjust, apply_decisions, conflict, ledger_version, undo
from .statement_match import fingerprint
from .statement_store import (
    SUMMARY,
    cleanup_expired,
    details,
    dump,
    folder,
    read_batch,
    stored_path,
    summary,
    write_result,
)

router = APIRouter(prefix="/books/{book_id}/batches")
MAX_FILE = 20 * 1024 * 1024
MAX_BATCH = 80 * 1024 * 1024
IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".img"}


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["batch", "reconcile"] = "batch"
    account_id: str | None = None
    month: str | None = None
    opening: str | None = None
    closing: str | None = None
    anchor_date: str | None = None
    anchor_balance: str | None = None
    note: str = Field(default="", max_length=1000)
    date_context: dict | None = None
    images: list[str] = Field(default_factory=list, max_length=30)
    task_id: str | None = None
    use_ai: bool = True
    mappings: dict[str, dict[str, int]] = Field(default_factory=dict, max_length=128)


class Revision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    action: Literal["create", "link", "replace", "delete", "dismiss"]
    record: dict | None = None
    target_id: str | None = None
    create_account: bool = False
    replace_adjustment: bool = False


class Choices(Revision):
    decisions: list[Decision] = Field(max_length=60000)


class Adjustment(Revision):
    type: Literal["adjustment", "expense", "income"]
    reason: str = Field(min_length=1, max_length=256)


def _options(connection, book_id, raw, count):
    try:
        options = Options.model_validate(raw).model_dump(exclude_none=True)
        if options.get("month"):
            period(options["month"])
        if options["mode"] == "reconcile" and not (options.get("account_id") and options.get("month")):
            raise bad_request("请选择对账账户与月份")
        if options.get("account_id"):
            account = connection.execute(
                "SELECT * FROM accounts WHERE book_id=? AND id=?", (book_id, options["account_id"])
            ).fetchone()
            if not account or account["type"] in ("payable", "receivable"):
                raise bad_request("所选账户不属于此账本或不支持对账")
        for key in ("opening", "closing", "anchor_balance"):
            if options.get(key) not in (None, ""):
                options[key] = money_text(statement_amount(options[key]))
        if options.get("anchor_date") and options["mode"] != "reconcile":
            raise bad_request("仅在账户对账时设置基准日")
        for key, table in options["mappings"].items():
            if (
                not re.fullmatch("[a-f0-9]{24}", key)
                or len(table) > 48
                or any(not 0 <= col < 1000 for col in table.values())
            ):
                raise bad_request("无效的账单列映射")
        options["date_context"] = parse_date_context(dump(options.get("date_context")), count)
        return options
    except ValidationError:
        raise bad_request("请选择有效的导入方式和文件设置") from None
    except ValueError as error:
        raise bad_request(str(error)) from None


def _name(filename):
    name = re.split(r"[\\/]", filename or "")[-1]
    name = re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", name).strip()[-180:]
    if not name:
        raise bad_request("文件名为空，请重新选择账单")
    return name


def _upload(book_id, bid, options, files):
    manifest, owned = [], []
    size = 0
    try:
        for url in ai.validate_existing_images(book_id, options["images"]):
            path = image_path(book_id, url.split("/")[-1])
            size += path.stat().st_size
            if path.stat().st_size > MAX_FILE or size > MAX_BATCH:
                raise bad_request("所选文件过大，请分批导入")
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            manifest.append(dict(image=url, digest=digest, name=f"原图 {len(manifest) + 1}" + path.suffix))
        for f in files:
            name = _name(f.filename)
            suffix = Path(name).suffix.lower()
            content = f.file.read(MAX_FILE + 1)
            size += len(content)
            if len(content) > MAX_FILE or size > MAX_BATCH:
                raise bad_request("单文件限 20 MB，一批合计限 80 MB")
            if not content:
                raise bad_request("文件为空，请重新导出")
            item = dict(name=name, digest=hashlib.sha256(content).hexdigest())
            if suffix in IMAGES or (f.content_type or "").startswith("image/"):
                suffix = suffix if suffix in IMAGES else ".img"
                path = image_path(book_id, uuid.uuid4().hex + suffix)
                path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                item["image"] = f"/api/files/{book_id}/{path.name}"
            else:
                if suffix not in (".csv", ".xls", ".xlsx", ".pdf", ".txt", ".tsv"):
                    raise bad_request("请选择表格、PDF 或截图，压缩包请在手机上解开")
                directory = folder(book_id, bid)
                directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                path = directory / (uuid.uuid4().hex + ".bin")
                item["temp"] = path.name
            owned.append(path)
            path.write_bytes(content)
            manifest.append(item)
        return manifest
    except Exception:
        for path in owned:
            path.unlink(missing_ok=True)
        raise


@router.get("")
def list_batches(book_id: str):
    with get_connection() as c:
        require_book(c, book_id)
        cleanup_expired(c)
        rows = c.execute(
            f"SELECT {SUMMARY} FROM statement_batches WHERE book_id=? ORDER BY created_at DESC", (book_id,)
        )
        return [summary(row) for row in rows]


@router.get("/{bid}")
def get_batch(book_id: str, bid: str):
    with get_connection() as c:
        row, payload = read_batch(c, book_id, bid)
        return details(c, row, payload)


@router.post("")
def start_batch(
    book_id: str,
    request: Request,
    files: list[UploadFile] | None = File(default=None),
    options: str = Form(default="{}"),
):
    bid = uuid.uuid4().hex
    files = files or []
    try:
        raw = json.loads(options)
    except (ValueError, RecursionError):
        raise bad_request("无效的账单设置") from None
    with get_connection() as c:
        require_book(c, book_id)
        cleanup_expired(c)
        if not isinstance(raw, dict) or not isinstance(raw.get("images", []), list):
            raise bad_request("账单设置格式错误")
        count = len(raw.get("images", [])) + len(files)
        if not 1 <= count <= 30:
            raise bad_request("每次请选择 1 至 30 个文件")
        config = _options(c, book_id, raw, count)
        task = config.get("task_id")
        if task:
            source = c.execute(
                "SELECT images_json FROM recognition_tasks WHERE book_id=? AND id=?", (book_id, task)
            ).fetchone()
            if (
                not source
                or not config["images"]
                or sorted(json.loads(source[0])) != sorted(config["images"])
            ):
                raise bad_request("请从当前账本的原识图任务发起转换")
            previous = c.execute(
                "SELECT * FROM statement_batches WHERE book_id=? AND task_id=? AND status NOT IN ('failed','undone')",
                (book_id, task),
            ).fetchone()
            if previous:
                return details(c, previous, json.loads(previous["payload_json"]))
        manifest = _upload(book_id, bid, config, files)
        payload = dict(manifest=manifest, options=config, model_plan=ai._model_plan(get_raw_settings()))
        now = utc_now()
        c.execute(
            "INSERT INTO statement_batches(id,book_id,mode,status,files_json,payload_json,task_id,created_at,updated_at,message) "
            "VALUES(?,?,?,'queued',?,?,?,?,?,'等待整理')",
            (
                bid,
                book_id,
                config["mode"],
                dump([m["name"] for m in manifest]),
                dump(payload),
                task,
                now,
                now,
            ),
        )
        c.commit()
        response = details(c, *read_batch(c, book_id, bid))
    request.app.state.statement_worker.enqueue(book_id, bid)
    return response


def _remove_unreferenced_images(c, book_id, bid, payload):
    for item in payload.get("manifest", []):
        image = item.get("image")
        if not image or image in payload["options"].get("images", []):
            continue
        name = image.split("/")[-1]
        if image != f"/api/files/{book_id}/{name}" or not re.fullmatch(r"[0-9a-f]{32}\.[a-z0-9]{3,5}", name):
            continue
        refs = c.execute(
            """SELECT 1 FROM records WHERE book_id=? AND instr(images_json,?)
               UNION ALL SELECT 1 FROM recognition_tasks WHERE book_id=? AND instr(images_json,?)
               UNION ALL SELECT 1 FROM statement_batches WHERE book_id=? AND id<>? AND instr(payload_json,?)
               LIMIT 1""",
            (book_id, image, book_id, image, book_id, bid, image),
        ).fetchone()
        if not refs:
            image_path(book_id, name).unlink(missing_ok=True)


@router.delete("/{bid}")
def remove_batch(book_id: str, bid: str):
    with get_connection() as c:
        c.execute("BEGIN IMMEDIATE")
        row, payload = read_batch(c, book_id, bid)
        if payload.get("changes") or row["status"] == "undone":
            conflict("已确认的批次请使用撤销，保留历史变更")
        _remove_unreferenced_images(c, book_id, bid, payload)
        c.execute("DELETE FROM statement_batches WHERE id=? AND book_id=?", (bid, book_id))
        c.commit()
        shutil.rmtree(folder(book_id, bid), ignore_errors=True)
    return {"ok": True}


@router.post("/{bid}/retry")
def retry_batch(book_id: str, bid: str, request: Request, options: dict):
    with get_connection() as c:
        cleanup_expired(c)
        c.execute("BEGIN IMMEDIATE")
        row, payload = read_batch(c, book_id, bid)
        if row["status"] not in ("ready", "partial", "failed"):
            conflict("当前批次正在处理或已完成")
        existing = payload["options"]
        merged = {**existing, **options}
        merged["mappings"] = {**existing.get("mappings", {}), **(options.get("mappings") or {})}
        config = _options(c, book_id, merged, len(payload["manifest"]))
        for key in ("mode", "images", "task_id", "date_context"):
            if config.get(key) != existing.get(key):
                raise bad_request("重新识别时不能更换来源文件")
        if row["applied"] and any(
            config.get(k) != existing.get(k) for k in ("month", "account_id", "anchor_date", "anchor_balance")
        ):
            conflict("已确认部分记录，不能改换账期或账户")
        if not all(stored_path(book_id, bid, m).is_file() for m in payload["manifest"]):
            raise bad_request("原文件已过期，请再次导入，系统将核对已有流水")
        plan = ai._model_plan(get_raw_settings())
        cache = row["cache_json"] if plan == payload["model_plan"] else "{}"
        payload.update(model_plan=plan, options=config)
        c.execute(
            "UPDATE statement_batches SET status='queued',updated_at=?,revision=revision+1,message='等待重试',"
            "progress=0,payload_json=?,cache_json=? WHERE id=? AND book_id=?",
            (utc_now(), dump(payload), cache, bid, book_id),
        )
        c.commit()
        response = details(c, *read_batch(c, book_id, bid))
    request.app.state.statement_worker.enqueue(book_id, bid)
    return response


def _act(book_id, bid, op, command):
    with get_connection() as c:
        c.execute("BEGIN IMMEDIATE")
        row, payload = read_batch(c, book_id, bid)
        request_key = fingerprint(op, command.model_dump())
        if row["revision"] != command.revision:
            if request_key == payload.get("last_action"):
                return details(c, row, payload)
            conflict("已处理过此批次，请重新打开")
        if row["status"] in ("processing", "queued", "undone"):
            conflict("当前批次无法操作")
        try:
            if op == "undo":
                undo(c, book_id, bid, payload)
                status = "undone"
            else:
                if row["status"] == "failed" or (row["status"] == "done" and op != "adjust"):
                    conflict("当前批次没有待处理内容")
                if payload.get("ledger_version") != ledger_version(c, book_id):
                    conflict("核对后账本已有新变化，请重新核对")
                if op == "adjust":
                    adjust(c, book_id, bid, payload, command.type, command.reason)
                else:
                    if not command.decisions and op != "preview":
                        raise bad_request("请至少选择一条流水")
                    previous = balance(c, book_id, payload)
                    apply_decisions(
                        c,
                        book_id,
                        bid,
                        payload,
                        [item.model_dump(exclude_none=True) for item in command.decisions],
                    )
                    if op == "preview":
                        trial = balance(c, book_id, payload, previous=previous)
                        c.rollback()
                        return details(c, row, json.loads(row["payload_json"]), trial)
                payload["ledger_version"] = ledger_version(c, book_id)
                status = None
            payload["last_action"] = request_key
            write_result(c, row, payload, status=status)
            c.commit()
        except (ValueError, sqlite3.IntegrityError) as error:
            if isinstance(error, ValueError):
                raise bad_request(str(error)) from None
            conflict()
        row, payload = read_batch(c, book_id, bid)
        if row["status"] in ("done", "undone"):
            shutil.rmtree(folder(book_id, bid), ignore_errors=True)
        return details(c, row, payload)


@router.post("/{bid}/preview")
def preview_batch(book_id: str, bid: str, body: Choices):
    return _act(book_id, bid, "preview", body)


@router.post("/{bid}/commit")
def commit_batch(book_id: str, bid: str, body: Choices):
    return _act(book_id, bid, "commit", body)


@router.post("/{bid}/adjust")
def adjust_batch(book_id: str, bid: str, body: Adjustment):
    return _act(book_id, bid, "adjust", body)


@router.post("/{bid}/undo")
def undo_batch(book_id: str, bid: str, body: Revision):
    return _act(book_id, bid, "undo", body)
