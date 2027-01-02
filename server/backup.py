from __future__ import annotations

import io
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import uuid
import zipfile
from datetime import date
from decimal import Decimal
from pathlib import Path, PurePosixPath

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import Response

from .ai import AIWorker
from .statement_worker import StatementWorker
from .config import get_data_dir
from .db import connect, database_path, init_db
from .models import valid_transaction_time

router = APIRouter()
_RESTORE_LOCK = threading.RLock()
_REQUIRED_COLUMNS = {
    "books": {"id", "name", "currency", "categories_json", "tags_json", "budget", "created_at"},
    "accounts": {
        "id", "book_id", "name", "type", "currency", "opening_balance", "credit_limit", "created_at"
    },
    "records": {
        "id", "book_id", "type", "title", "amount", "currency", "date", "account_id",
        "to_account_id", "to_amount", "category_id", "tags_json", "items_json", "images_json",
        "merchant", "note", "refund_of", "source_id", "created_at",
    },
    "recognition_tasks": {
        "id", "book_id", "status", "images_json", "note", "result_json", "error", "created_at", "updated_at"
    },
}
_WINDOWS_DEVICES = {"CON", "PRN", "AUX", "NUL", *(f"COM{index}" for index in range(1, 10)), *(f"LPT{index}" for index in range(1, 10))}


@router.get("/backup")
def create_backup():
    data_dir = get_data_dir()
    init_db()
    with tempfile.TemporaryDirectory(prefix="backup-", dir=data_dir) as temporary:
        snapshot = Path(temporary) / "account.db"
        source = connect()
        try:
            destination = sqlite3.connect(snapshot)
            try:
                source.backup(destination)
            finally:
                destination.close()
        finally:
            source.close()
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.write(snapshot, "account.db")
            images = data_dir / "images"
            if images.is_dir():
                for path in sorted(images.rglob("*")):
                    if path.is_file():
                        archive.write(path, path.relative_to(data_dir).as_posix())
        return Response(
            content=buffer.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": "attachment; filename=jianzhang-backup.zip"},
        )


def _validated_member(name: str) -> PurePosixPath:
    path = PurePosixPath(name)
    unsafe_device = any(part.rstrip(" .").split(".")[0].upper() in _WINDOWS_DEVICES for part in path.parts)
    if path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name or unsafe_device:
        raise HTTPException(status_code=400, detail="备份包含不安全的文件路径")
    if name != "account.db" and not name.startswith("images/"):
        raise HTTPException(status_code=400, detail="备份结构不符合预期")
    return path


def _validate_gold_records(connection: sqlite3.Connection) -> None:
    # Imported here because the gold worker shares this module's restore lock.
    from .gold import GRAMS_PATTERN, PRICE_PATTERN

    columns = {row["name"] for row in connection.execute("PRAGMA table_info(gold_accounts)")}
    if not connection.execute("PRAGMA table_info(gold_trades)").fetchone():
        if "trades_complete" in columns:
            raise HTTPException(400, "备份数据库缺少黄金增减持记录表")
        return  # Backups predating trade tracking.
    for grams, pending, awaiting in connection.execute("SELECT grams,pending_grams,awaiting_basis FROM gold_accounts"):
        if not (isinstance(grams, str) and re.fullmatch(GRAMS_PATTERN, grams)
                and isinstance(pending, str) and re.fullmatch(GRAMS_PATTERN, pending)
                and Decimal(pending) <= Decimal(grams) and bool(Decimal(pending)) == awaiting):
            raise HTTPException(400, "备份数据库包含无效的黄金持仓")
    for base, pct, complete in connection.execute(
        """SELECT return_base,NULL,trades_complete FROM gold_accounts
           UNION ALL SELECT return_base,return_pct,trades_complete FROM gold_daily"""
    ):
        if complete not in (0, 1) or (base is not None and not (
            complete and isinstance(base, str) and re.fullmatch(r"[0-9]{1,28}(?:\.[0-9]{1,6})?", base)
        )):
            raise HTTPException(400, "备份数据库包含无效的黄金收益基数")
        if pct is not None and not (base and Decimal(base) > 0 and isinstance(pct, str)
                                    and re.fullmatch(r"-?[0-9]{1,28}\.[0-9]{4,}", pct)):
            raise HTTPException(400, "备份数据库包含无效的黄金收益率")
    for row in connection.execute(
        "SELECT id,account_id,date,time,before_grams,after_grams,price,stale,actual FROM gold_trades"
    ):
        try:
            price = row["price"]
            before, after = row["before_grams"], row["after_grams"]
            valid = (
                date.fromisoformat(row["date"]).isoformat() == row["date"]
                and valid_transaction_time(row["time"])
                and re.fullmatch(GRAMS_PATTERN, before) and re.fullmatch(GRAMS_PATTERN, after)
                and Decimal(before) != Decimal(after)
                and row["stale"] in (0, 1) and row["actual"] in (0, 1)
                and (not row["actual"] and row["stale"] if price is None
                     else re.fullmatch(PRICE_PATTERN, price) and Decimal(price) > 0)
            )
        except (ValueError, TypeError):
            valid = False
        if not valid:
            raise HTTPException(400, "备份数据库包含无效的黄金增减持记录")


def _validate_database(path: Path) -> None:
    connection = connect(path)
    try:
        integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise HTTPException(status_code=400, detail="备份数据库损坏")
        for table, required in _REQUIRED_COLUMNS.items():
            columns = {row[1] for row in connection.execute(f"PRAGMA table_info({table})").fetchall()}
            if not required.issubset(columns):
                raise HTTPException(status_code=400, detail="备份数据库缺少必要字段或不是简账数据库")
            if table == "records" and "transaction_time" in columns:
                times = connection.execute("SELECT DISTINCT transaction_time FROM records WHERE transaction_time IS NOT NULL")
                if any(not valid_transaction_time(row[0]) for row in times):
                    raise HTTPException(status_code=400, detail="备份数据库包含无效的交易时间")
        _validate_gold_records(connection)
    except sqlite3.DatabaseError:
        raise HTTPException(status_code=400, detail="备份数据库无法读取") from None
    finally:
        connection.close()


def _checkpoint_current_database() -> None:
    path = database_path()
    if not path.exists():
        return
    connection = connect()
    try:
        connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        connection.close()


@router.post("/backup/restore")
async def restore_backup(request: Request, file: UploadFile = File(...)):
    content = await file.read()
    data_dir = get_data_dir()
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="请选择有效的简账备份 ZIP") from None
    with archive:
        names = archive.namelist()
        if names.count("account.db") != 1:
            raise HTTPException(status_code=400, detail="备份必须且只能包含一个 account.db")
        for info in archive.infolist():
            _validated_member(info.filename)
            if not info.is_dir() and info.file_size > 2 * 1024 * 1024 * 1024:
                raise HTTPException(status_code=400, detail="备份文件过大")
        with tempfile.TemporaryDirectory(prefix="restore-", dir=data_dir) as temporary:
            staged = Path(temporary).resolve()
            for info in archive.infolist():
                if info.is_dir():
                    continue
                member = _validated_member(info.filename)
                destination = staged.joinpath(*member.parts)
                try:
                    destination.resolve().relative_to(staged)
                except ValueError:
                    raise HTTPException(status_code=400, detail="备份文件路径逃逸") from None
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(archive.read(info))
            staged_db = staged / "account.db"
            _validate_database(staged_db)

            worker = request.app.state.ai_worker
            worker.shutdown()
            request.app.state.statement_worker.shutdown()
            try:
                with _RESTORE_LOCK:
                    _checkpoint_current_database()
                    rollback = data_dir / f".restore-rollback-{uuid.uuid4().hex}"
                    rollback.mkdir()
                    current_db = database_path()
                    current_images = data_dir / "images"
                    moved_db = False
                    moved_images = False
                    moved_sidecars: list[str] = []
                    created_db = False
                    created_images = False
                    rollback_complete = True
                    try:
                        if current_db.exists():
                            os.replace(current_db, rollback / "account.db")
                            moved_db = True
                        for suffix in ("-wal", "-shm"):
                            sidecar = Path(str(current_db) + suffix)
                            if sidecar.exists():
                                os.replace(sidecar, rollback / ("account.db" + suffix))
                                moved_sidecars.append(suffix)
                        if current_images.exists():
                            os.replace(current_images, rollback / "images")
                            moved_images = True
                        created_db = not moved_db
                        shutil.copy2(staged_db, current_db)
                        created_images = not moved_images
                        if (staged / "images").exists():
                            shutil.copytree(staged / "images", current_images)
                        else:
                            current_images.mkdir(exist_ok=True)
                        init_db()
                    except Exception:
                        # Only remove a destination when its original was safely moved aside.
                        try:
                            if (moved_db or created_db) and current_db.exists():
                                current_db.unlink()
                        except OSError:
                            rollback_complete = False
                        try:
                            if (moved_images or created_images) and current_images.exists():
                                shutil.rmtree(current_images)
                        except OSError:
                            rollback_complete = False
                        for original, backup_path in (
                            (current_db if moved_db else None, rollback / "account.db"),
                            (current_images if moved_images else None, rollback / "images"),
                        ):
                            if original is None:
                                continue
                            try:
                                if backup_path.exists():
                                    os.replace(backup_path, original)
                            except OSError:
                                rollback_complete = False
                        for suffix in moved_sidecars:
                            try:
                                backup_path = rollback / ("account.db" + suffix)
                                if backup_path.exists():
                                    os.replace(backup_path, Path(str(current_db) + suffix))
                            except OSError:
                                rollback_complete = False
                        if rollback_complete:
                            shutil.rmtree(rollback, ignore_errors=True)
                            detail = "恢复失败，原数据已保留"
                        else:
                            detail = f"恢复失败，请保留回滚目录 {rollback.name} 并重启服务"
                        raise HTTPException(status_code=500, detail=detail) from None
                    else:
                        shutil.rmtree(rollback, ignore_errors=True)
            finally:
                request.app.state.ai_worker = AIWorker()
                request.app.state.ai_worker.recover()
                request.app.state.statement_worker = StatementWorker()
                request.app.state.statement_worker.recover()
    return {"ok": True}
