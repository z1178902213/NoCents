from __future__ import annotations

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
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    amount TEXT NOT NULL,
    currency TEXT NOT NULL,
    date TEXT NOT NULL,
    account_id TEXT REFERENCES accounts(id),
    to_account_id TEXT REFERENCES accounts(id),
    to_amount TEXT,
    category_id TEXT,
    tags_json TEXT NOT NULL,
    items_json TEXT NOT NULL,
    images_json TEXT NOT NULL,
    merchant TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    refund_of TEXT,
    source_id TEXT,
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
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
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
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(books)")}
        for name, definition in (
            ("description", "TEXT NOT NULL DEFAULT ''"),
            ("icon", "TEXT NOT NULL DEFAULT 'book'"),
            ("cover_image", "TEXT"),
        ):
            if name not in columns:
                connection.execute(f"ALTER TABLE books ADD COLUMN {name} {definition}")
        connection.commit()
