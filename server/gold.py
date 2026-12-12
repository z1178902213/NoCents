"""CNY gold valuations, isolated from cash accounts and journal entries."""
from __future__ import annotations

import logging
import re
import sqlite3
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .backup import _RESTORE_LOCK
from .db import get_connection
from .ledger import require_book

router = APIRouter(prefix="/books/{book_id}/gold")
BEIJING = timezone(timedelta(hours=8))
SOURCE = "https://www.sge.com.cn/sjzx/yshqbg"
DAILY = "https://www.sge.com.cn/sjzx/quotation_daily_new"
INTERVAL = timedelta(minutes=10)
log = logging.getLogger(__name__)


def now_bj() -> datetime:
    return datetime.now(BEIJING)


def parse_quote(html: str, today: date) -> tuple[Decimal, date]:
    # Match the official table by header and contract, not its position.
    heading = re.search(r"上海黄金交易所(\d{4})年(\d{1,2})月(\d{1,2})日延时行情", html)
    if not heading:
        raise ValueError("缺少行情日期")
    source_day = date(*map(int, heading.groups()))
    if not 0 <= (today - source_day).days <= 15:
        raise ValueError("行情日期异常")
    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.S | re.I):
        column = None
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I):
            cells = [re.sub(r"<[^>]*>", "", c).strip() for c in
                     re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
            if "最新价" in cells:
                column = cells.index("最新价")
            if column is None or len(cells) <= column or cells[0] != "Au99.99":
                continue
            value = cells[column]
            if re.fullmatch(r"\d{1,6}(?:\.\d{1,2})?", value) and Decimal(value) > 0:
                return Decimal(value), source_day
    raise ValueError("未找到有效的 Au99.99 最新价")


def parse_close(html: str, today: date) -> tuple[Decimal, date]:
    """Use the last published close, independently of weekends and holidays."""
    candidates = []
    html = re.sub(r"<!--.*?-->", "", html, flags=re.S)
    for table in re.findall(r"<table\b[^>]*>(.*?)</table>", html, re.S | re.I):
        columns = None
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I):
            cells = [re.sub(r"<[^>]*>", "", c).strip() for c in
                     re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
            if all(k in cells for k in ("日期", "合约", "收盘价")):
                columns = [cells.index(k) for k in ("日期", "合约", "收盘价")]
                continue
            if not columns or len(cells) <= max(columns):
                continue
            stamp, contract, value = (cells[i] for i in columns)
            if contract != "Au99.99" or not re.fullmatch(r"\d{1,6}(?:\.\d{1,2})?", value):
                continue
            try:
                day = date.fromisoformat(stamp)
            except ValueError:
                continue
            if 0 <= (today - day).days <= 15 and Decimal(value) > 0:
                candidates.append((day, Decimal(value)))
    if not candidates:
        raise ValueError("未找到有效的 Au99.99 收盘价")
    day, price = max(candidates)
    return price, day


def _page(url: str) -> str:
    response = httpx.get(url, timeout=6, headers={"Accept": "text/html", "User-Agent": "ZhiZhang/1.1 (personal gold valuation)"})
    response.raise_for_status()
    return response.content.decode("utf-8")


def fetch_quote() -> tuple[Decimal, date]:
    today = now_bj().date()
    try:
        return parse_quote(_page(SOURCE), today)
    except (httpx.HTTPError, ValueError):
        # The delayed table often shows zeros outside trading hours.
        start = today - timedelta(days=15)
        return parse_close(_page(f"{DAILY}?start_date={start}&end_date={today}"), today)


def cents(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), "f")


def stale(quote, at: datetime) -> bool:
    return (not quote or datetime.fromisoformat(quote["fetched_at"]) < at - 2 * INTERVAL
            or quote["source_day"] < at.date().isoformat())


def valuation(row, quote) -> tuple[str | None, str | None]:
    grams = Decimal(row["grams"])
    if not quote:
        return (None if grams else "0.00"), None
    profit = None if row["incomplete"] or row["awaiting_basis"] else cents(Decimal(row["profit"]))
    return cents(grams * Decimal(quote["price"])), profit


def settle(db: sqlite3.Connection, at: datetime):
    """Roll over before applying ANY new quote or edit, including after a restart."""
    quote = db.execute("SELECT * FROM gold_quote").fetchone()
    today = at.date()
    for row in db.execute("SELECT * FROM gold_accounts WHERE day < ?", (today.isoformat(),)).fetchall():
        day = date.fromisoformat(row["day"])
        balance, profit = valuation(row, quote)
        while day < today:
            end = datetime.combine(day, datetime.max.time(), BEIJING)
            old = stale(quote, end)
            if not quote or quote["fetched_at"][:10] != day.isoformat():
                profit = None
            db.execute(
                "INSERT INTO gold_daily(account_id,date,grams,price,balance,profit,stale) VALUES(?,?,?,?,?,?,?)",
                (row["id"], day.isoformat(), row["grams"], quote["price"] if quote else None, balance, profit, old),
            )
            day += timedelta(days=1)
            profit = None
        # Don't attribute a multi-day move to the first day after an outage.
        incomplete = bool(quote and not row["awaiting_basis"] and Decimal(row["grams"]) and
                          quote["fetched_at"][:10] < (today - timedelta(days=1)).isoformat())
        db.execute("UPDATE gold_accounts SET day=?,profit='0',incomplete=? WHERE id=?",
                   (today.isoformat(), incomplete, row["id"]))
    return quote


def apply_quote(db, price: Decimal, day: date, at: datetime):
    previous = settle(db, at)
    if previous:
        if previous["source_day"] > day.isoformat() or previous["fetched_at"] >= at.isoformat():
            return
        delta = price - Decimal(previous["price"])
        # Value the interval at the grams held during that interval. An edit
        # changes the exposure going forward without changing accrued P/L.
        for row in db.execute("SELECT id,grams,profit,awaiting_basis FROM gold_accounts").fetchall():
            if row["awaiting_basis"]:
                continue
            profit = Decimal(row["profit"]) + Decimal(row["grams"]) * delta
            db.execute("UPDATE gold_accounts SET profit=? WHERE id=?", (str(profit), row["id"]))
    db.execute("UPDATE gold_accounts SET awaiting_basis=0 WHERE awaiting_basis=1")
    db.execute("INSERT OR REPLACE INTO gold_quote VALUES(1,?,?,?)", (cents(price), at.isoformat(), day.isoformat()))


def tick() -> None:
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        at = now_bj()
        quote = settle(db, at)
        active = db.execute("SELECT 1 FROM gold_accounts WHERE grams != '0' LIMIT 1").fetchone()
        db.commit()
    if not active or (quote and datetime.fromisoformat(quote["fetched_at"]) > at - INTERVAL):
        return
    # Network I/O must not hold a SQLite transaction or a backup lock.
    price, day = fetch_quote()
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        apply_quote(db, price, day, now_bj())
        db.commit()


class GoldWorker(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True, name="gold-prices")
        self.wake = threading.Event()
        self.stopped = threading.Event()

    def shutdown(self):
        self.stopped.set()
        self.wake.set()
        self.join()

    def run(self):
        while not self.stopped.is_set():
            try:
                tick()
            except Exception:
                log.warning("黄金估值更新失败，保留上次报价", exc_info=True)
            at = now_bj()
            midnight = datetime.combine(at.date() + timedelta(days=1), datetime.min.time(), BEIJING)
            self.wake.wait(min(INTERVAL.total_seconds(), (midnight - at).total_seconds()))
            self.wake.clear()


class GoldInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    icon: str = Field(default="", pattern=r"^[a-zA-Z0-9_-]{0,64}$")
    grams: str = Field(pattern=r"^[0-9]{1,8}(?:\.[0-9]{0,4})?$")


@router.get("")
def list_gold(book_id: str):
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        require_book(db, book_id)
        at = now_bj()
        quote = settle(db, at)
        result = []
        for row in db.execute("SELECT * FROM gold_accounts WHERE book_id=? ORDER BY rowid", (book_id,)):
            balance, profit = valuation(row, quote)
            history = db.execute(
                "SELECT date,grams,price,balance,profit,stale FROM gold_daily WHERE account_id=? ORDER BY date DESC",
                (row["id"],),
            )
            result.append({
                **{k: row[k] for k in ("id", "book_id", "name", "icon", "grams")},
                **{k: quote[k] if quote else None for k in ("price", "fetched_at", "source_day")},
                "balance": balance, "today_profit": profit, "stale": stale(quote, at),
                "history": [dict(h, stale=bool(h["stale"])) for h in history],
            })
        db.commit()
        return result


@router.post("")
@router.put("/{account_id}")
def save_gold(book_id: str, payload: GoldInput, request: Request):
    account_id = request.path_params.get("account_id")
    name = payload.name.strip()
    if not name:
        raise HTTPException(400, "请输入账户名称")
    grams = format(Decimal(payload.grams).normalize(), "f")
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        require_book(db, book_id)
        at = now_bj()
        quote = settle(db, at)
        # If the service last polled before the holding existed, the first
        # fresh price establishes its basis. Never credit a pre-purchase gain.
        needs_basis = bool(grams != "0" and (not quote or datetime.fromisoformat(quote["fetched_at"]) < at - INTERVAL))
        if account_id is not None:
            updated = db.execute(
                """UPDATE gold_accounts SET name=?,icon=?,grams=?,
                    awaiting_basis=CASE WHEN grams='0' OR ?='0' THEN ? ELSE awaiting_basis END
                    WHERE id=? AND book_id=?""",
                (name, payload.icon, grams, grams, needs_basis, account_id, book_id),
            )
            if not updated.rowcount:
                raise HTTPException(404, "黄金账户不存在")
        else:
            account_id = str(uuid.uuid4())
            db.execute(
                "INSERT INTO gold_accounts(id,book_id,name,icon,grams,day,awaiting_basis) VALUES(?,?,?,?,?,?,?)",
                (account_id, book_id, name, payload.icon, grams, at.date().isoformat(), needs_basis),
            )
        db.commit()
    if needs_basis or stale(quote, at):
        request.app.state.gold_worker.wake.set()
    return {"id": account_id}


@router.delete("/{account_id}")
def delete_gold(book_id: str, account_id: str):
    with _RESTORE_LOCK, get_connection() as db:
        deleted = db.execute("DELETE FROM gold_accounts WHERE id=? AND book_id=?", (account_id, book_id))
        if not deleted.rowcount:
            raise HTTPException(404, "黄金账户不存在")
        db.commit()
    return {"ok": True}
