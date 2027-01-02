"""Persistent import state and restricted, expiring temporary statements."""

from __future__ import annotations

import json
import re
import shutil
import time

from fastapi import HTTPException

from .config import get_data_dir
from .db import utc_now
from .statement_balance import balance

SUMMARY = "id,book_id,mode,status,created_at,updated_at,progress,message,pending,applied,files_json"
TEMP_HOURS = 24


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def read_batch(connection, book_id, bid):
    row = connection.execute(
        "SELECT * FROM statement_batches WHERE book_id=? AND id=?", (book_id, bid)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "找不到这次导入")
    return row, json.loads(row["payload_json"])


def summary(row):
    return {
        **{k: row[k] for k in SUMMARY.split(",") if k != "files_json"},
        "files": json.loads(row["files_json"]),
    }


def details(connection, row, payload, trial=None):
    visible = [
        {k: v for k, v in entry.items() if not k.startswith("_")} for entry in payload.get("entries", [])
    ]
    options = {k: v for k, v in payload["options"].items() if k not in ("mappings", "model_plan")}
    return {
        **summary(row),
        "revision": row["revision"],
        "options": options,
        "entries": visible,
        "warnings": payload.get("warnings", []),
        "mappings": payload.get("mappings", []),
        "changes": payload.get("changes", []),
        "balance": trial if trial is not None else balance(connection, row["book_id"], payload),
        "can_undo": bool(payload.get("changes")) and row["status"] in ("partial", "ready", "done", "failed"),
    }


def write_result(connection, row, payload, *, status=None, message=None, cache=None):
    entries = payload.get("entries", [])
    pending = sum(e["group"] != "ignored" and not e.get("applied") for e in entries)
    applied = sum(bool(e.get("applied")) for e in entries)
    if not status:
        if payload.get("partial") or payload.get("mappings"):
            status = "partial"
        else:
            status = "ready" if pending or not applied else "done"
    if not message:
        message = {
            "done": "本次核对已完成",
            "ready": "已整理，等待确认",
            "undone": "已撤销本批操作",
            "partial": "已保留可用结果，请核对未读部分",
            "failed": "未能读取账单",
        }.get(status, "")
    hide = int(bool(entries and status in ("ready", "partial", "done")))
    if status in ("done", "undone"):
        cache = {}
    updated = connection.execute(
        """UPDATE statement_batches SET revision=revision+1,payload_json=?,updated_at=?,status=?,message=?,
           pending=?,applied=?,progress=100,hide_task=?,cache_json=COALESCE(?,cache_json)
           WHERE id=? AND book_id=? AND revision=?""",
        (
            dump(payload),
            utc_now(),
            status,
            message,
            pending,
            applied,
            hide,
            None if cache is None else dump(cache),
            row["id"],
            row["book_id"],
            row["revision"],
        ),
    )
    if not updated.rowcount:
        raise HTTPException(409, "批次状态已更新，请重新打开")


def folder(book_id, bid):
    if not all(re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", value) for value in (book_id, bid)):
        raise HTTPException(400, "无效的批次路径")
    return get_data_dir() / "statements" / book_id / bid


def cleanup_expired(connection):
    root = get_data_dir() / "statements"
    if not root.is_dir():
        return
    cutoff = time.time() - TEMP_HOURS * 3600
    for path in root.glob("*/*"):
        if path.is_symlink() or path.parent.is_symlink() or not re.fullmatch(r"[a-f0-9]{32}", path.name):
            continue
        try:
            if not path.is_dir() or path.stat().st_mtime > cutoff:
                continue
        except FileNotFoundError:
            continue
        busy = connection.execute(
            "SELECT 1 FROM statement_batches WHERE id=? AND status IN ('queued','processing')", (path.name,)
        ).fetchone()
        if not busy:
            shutil.rmtree(path, ignore_errors=True)
            connection.execute("UPDATE statement_batches SET cache_json='{}' WHERE id=?", (path.name,))
    connection.commit()


def stored_path(book_id, bid, meta):
    if "image" in meta:
        from .ai import validate_existing_images
        from .ledger import image_path

        url = validate_existing_images(book_id, [meta["image"]])[0]
        return image_path(book_id, url.split("/")[-1])
    name = meta.get("temp", "")
    if not re.fullmatch(r"[0-9a-f]{32}\.bin", name):
        raise ValueError("账单文件引用无效")
    return folder(book_id, bid) / name
