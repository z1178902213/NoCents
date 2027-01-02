from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator

from .config import get_data_dir

SCHEMA = """
CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    currency TEXT NOT NULL,
    categories_json TEXT NOT NULL,
    tags_json TEXT NOT NULL,
    budget TEXT NOT NULL DEFAULT '0.00',
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT 'book',
    cover_image TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    currency TEXT NOT NULL,
    opening_balance TEXT NOT NULL,
    credit_limit TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gold_accounts (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '',
    grams TEXT NOT NULL,
    day TEXT NOT NULL,
    profit TEXT NOT NULL DEFAULT '0',
    incomplete INTEGER NOT NULL DEFAULT 0,
    awaiting_basis INTEGER NOT NULL DEFAULT 0,
    pending_grams TEXT NOT NULL DEFAULT '0',
    return_base TEXT,
    trades_complete INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_gold_book ON gold_accounts(book_id);
CREATE TABLE IF NOT EXISTS gold_daily (
    account_id TEXT NOT NULL REFERENCES gold_accounts(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    grams TEXT NOT NULL,
    price TEXT,
    balance TEXT,
    profit TEXT,
    stale INTEGER NOT NULL,
    return_base TEXT,
    return_pct TEXT,
    trades_complete INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(account_id,date)
);
CREATE TABLE IF NOT EXISTS gold_trades (
    id INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES gold_accounts(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    before_grams TEXT NOT NULL,
    after_grams TEXT NOT NULL,
    price TEXT,
    stale INTEGER NOT NULL,
    actual INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gold_trades ON gold_trades(account_id,date,time);
CREATE TABLE IF NOT EXISTS gold_quote (
    id INTEGER PRIMARY KEY CHECK(id=1),
    price TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    source_day TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    date TEXT NOT NULL,
    transaction_time TEXT,
    account_id TEXT REFERENCES accounts(id),
    to_account_id TEXT REFERENCES accounts(id),
    to_amount TEXT,
    category_id TEXT,
    additional_category_ids_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL,
    items_json TEXT NOT NULL,
    images_json TEXT NOT NULL,
    merchant TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    refund_of TEXT,
    source_id TEXT,
    fund_flow TEXT,
    advance_party TEXT,
    advance_id TEXT,
    advance_request_id TEXT,
    advance_request_hash TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(book_id, source_id)
);
CREATE TABLE IF NOT EXISTS recognition_tasks (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    images_json TEXT NOT NULL,
    note TEXT NOT NULL,
    result_json TEXT NOT NULL,
    date_context_json TEXT,
    model_plan TEXT,
    model_runs_json TEXT,
    no_candidates INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS statement_batches (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    task_id TEXT,
    hide_task INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    pending INTEGER NOT NULL DEFAULT 0,
    applied INTEGER NOT NULL DEFAULT 0,
    files_json TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    cache_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_book ON statement_batches(book_id,created_at);
CREATE TABLE IF NOT EXISTS statement_mappings (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    column_key TEXT NOT NULL,
    mapping_json TEXT NOT NULL,
    PRIMARY KEY (book_id,column_key)
);
CREATE TABLE IF NOT EXISTS statement_links (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL REFERENCES statement_batches(id) ON DELETE CASCADE,
    account_id TEXT,
    posted_date TEXT,
    transaction_date TEXT NOT NULL,
    PRIMARY KEY (book_id,source_key)
);
CREATE INDEX IF NOT EXISTS idx_statement_record ON statement_links(record_id);
CREATE TABLE IF NOT EXISTS balance_adjustments (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL REFERENCES statement_batches(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amount TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_adjustment_book ON balance_adjustments(book_id,account_id);
CREATE INDEX IF NOT EXISTS idx_accounts_book ON accounts(book_id);
CREATE INDEX IF NOT EXISTS idx_records_book_date ON records(book_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_records_source ON records(book_id, source_id);
CREATE INDEX IF NOT EXISTS idx_tasks_book_created ON recognition_tasks(book_id, created_at DESC);
"""


def utc_now() -> str:
    return datetime.now().isoformat(timespec="microseconds")


def database_path() -> Path:
    return get_data_dir() / "account.db"


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    connection = sqlite3.connect(str(path or database_path()), timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=30000")
    if path is None:
        connection.execute("PRAGMA journal_mode=WAL")
    return connection


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    connection = connect()
    try:
        yield connection
    finally:
        connection.close()


def init_db() -> None:
    with get_connection() as connection:
        connection.executescript(SCHEMA)
        # Additive migration for existing databases and older backup archives.
        connection.execute("BEGIN IMMEDIATE")
        if "icon" not in {row["name"] for row in connection.execute("PRAGMA table_info(accounts)")}:
            connection.execute("ALTER TABLE accounts ADD COLUMN icon TEXT NOT NULL DEFAULT ''")
        account_columns = {row["name"] for row in connection.execute("PRAGMA table_info(accounts)")}
        for column in ("anchor_date", "anchor_balance"):
            if column not in account_columns:
                connection.execute(f"ALTER TABLE accounts ADD COLUMN {column} TEXT")
        # A pre-upgrade closing balance cannot tell us which trades occurred.
        # Start tracking full days at the next rollover, preserving existing P/L.
        for table in ("gold_accounts", "gold_daily"):
            columns = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
            if "return_base" not in columns:
                connection.execute(f"ALTER TABLE {table} ADD COLUMN return_base TEXT")
            if "trades_complete" not in columns:
                connection.execute(f"ALTER TABLE {table} ADD COLUMN trades_complete INTEGER NOT NULL DEFAULT 0")
            if table == "gold_daily" and "return_pct" not in columns:
                connection.execute("ALTER TABLE gold_daily ADD COLUMN return_pct TEXT")
            if table == "gold_accounts" and "pending_grams" not in columns:
                connection.execute("ALTER TABLE gold_accounts ADD COLUMN pending_grams TEXT NOT NULL DEFAULT '0'")
                connection.execute("UPDATE gold_accounts SET pending_grams=grams WHERE awaiting_basis=1")
        task_columns = {row["name"] for row in connection.execute("PRAGMA table_info(recognition_tasks)")}
        if "date_context_json" not in task_columns:
            connection.execute("ALTER TABLE recognition_tasks ADD COLUMN date_context_json TEXT")
        if "no_candidates" not in task_columns:
            connection.execute("ALTER TABLE recognition_tasks ADD COLUMN no_candidates INTEGER NOT NULL DEFAULT 0")
        for name in ("model_plan", "model_runs_json"):
            if name not in task_columns:
                connection.execute(f"ALTER TABLE recognition_tasks ADD COLUMN {name} TEXT")
        record_columns = {row["name"] for row in connection.execute("PRAGMA table_info(records)")}
        if "transaction_time" not in record_columns:
            connection.execute("ALTER TABLE records ADD COLUMN transaction_time TEXT")
            # Legacy ISO datetimes retain their original seconds and offset in date.
            # Extract their wall clock directly, without converting to the server's zone.
            connection.execute(
                "UPDATE records SET transaction_time=substr(date,12,5) "
                "WHERE date GLOB '????-??-??[T ][0-2][0-9]:[0-5][0-9]*' AND substr(date,12,2)<'24'"
            )
        if "meal_kcal" in record_columns:
            connection.execute("ALTER TABLE records DROP COLUMN meal_kcal")
        # Recognition previews in backups can outlive the former optional record field.
        for task in connection.execute(
            "SELECT id,result_json FROM recognition_tasks WHERE result_json LIKE '%meal_kcal%'"
        ).fetchall():
            try:
                items = json.loads(task["result_json"])
            except (TypeError, ValueError):
                continue
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict):
                    item.pop("meal_kcal", None)
                    for key in ("uncertain", "fusion_conflicts"):
                        if isinstance(item.get(key), list):
                            item[key] = [field for field in item[key] if field != "meal_kcal"]
            connection.execute("UPDATE recognition_tasks SET result_json=? WHERE id=?",
                               (json.dumps(items, ensure_ascii=False), task["id"]))
        if "additional_category_ids_json" not in record_columns:
            connection.execute("ALTER TABLE records ADD COLUMN additional_category_ids_json TEXT NOT NULL DEFAULT '[]'")
        for name in ("fund_flow", "advance_party", "advance_id", "advance_request_id", "advance_request_hash"):
            if name not in record_columns:
                connection.execute(f"ALTER TABLE records ADD COLUMN {name} TEXT")
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_receivable_account ON accounts(book_id,currency) "
            "WHERE type='receivable'"
        )
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_payable_account ON accounts(book_id,currency) "
            "WHERE type='payable'"
        )
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_advance_request ON records(book_id,advance_request_id) "
            "WHERE advance_request_id IS NOT NULL"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_advance_repayments ON records(book_id,advance_id) "
            "WHERE advance_id IS NOT NULL"
        )
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(books)")}
        for name, definition in (
            ("description", "TEXT NOT NULL DEFAULT ''"),
            ("icon", "TEXT NOT NULL DEFAULT 'book'"),
            ("cover_image", "TEXT"),
        ):
            if name not in columns:
                connection.execute(f"ALTER TABLE books ADD COLUMN {name} {definition}")
        connection.commit()
