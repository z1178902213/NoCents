"""CNY gold valuations, isolated from cash accounts and journal entries."""
from __future__ import annotations

import logging
import re
import sqlite3
import threading
import uuid
from collections import defaultdict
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


def stale_for_trade(quote, at: datetime) -> bool:
    # For a new position do not book price changes from before it was held.
    return stale(quote, at) or datetime.fromisoformat(quote["fetched_at"]) < at - INTERVAL


def quoted_on(quote, day: str) -> bool:
    return quote is not None and quote["fetched_at"][:10] == day


def base_text(value: Decimal) -> str:
    # A positive amount smaller than a cent must never appear to be a zero denominator.
    places = max(2, -value.normalize().as_tuple().exponent)
    return format(value, f".{places}f")


def valuation(row, quote) -> dict[str, str | None]:
    grams = Decimal(row["grams"])
    balance = cents(grams * Decimal(quote["price"])) if quote else (None if grams else "0.00")
    base = None
    if row["trades_complete"] and not row["awaiting_basis"] and row["return_base"] is not None:
        base = Decimal(row["return_base"])
    # With no market price a completed round trip at explicit prices is still known.
    profit = None
    closed = not grams and base is not None and base > 0
    if not row["incomplete"] and not row["awaiting_basis"] and (quoted_on(quote, row["day"]) or closed):
        profit = Decimal(row["profit"])
    pct = None
    if profit is not None and base is not None and base > 0:
        pct = format((profit * 100 / base).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP), "f")
    return {
        "balance": balance,
        "profit": cents(profit) if profit is not None else None,
        "return_base": base_text(base) if base is not None else None,
        "return_pct": pct,
    }


def settle(db: sqlite3.Connection, at: datetime):
    """Roll over before applying ANY new quote or edit, including after a restart."""
    quote = db.execute("SELECT * FROM gold_quote").fetchone()
    today = at.date()
    for row in db.execute("SELECT * FROM gold_accounts WHERE day < ?", (today.isoformat(),)).fetchall():
        day = date.fromisoformat(row["day"])
        values = valuation(row, quote)
        grams = Decimal(row["grams"])
        while day < today:
            end = datetime.combine(day, datetime.max.time(), BEIJING)
            old = stale(quote, end)
            db.execute(
                """INSERT INTO gold_daily(account_id,date,grams,price,balance,profit,stale,
                          return_base,return_pct,trades_complete) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (row["id"], day.isoformat(), row["grams"], quote["price"] if quote else None,
                 values["balance"], values["profit"], old, values["return_base"], values["return_pct"],
                 row["trades_complete"]),
            )
            day += timedelta(days=1)
            values["profit"] = values["return_base"] = values["return_pct"] = None
        # Don't attribute a multi-day move to the first day after an outage.
        pending = Decimal(row["pending_grams"]) if quote else grams
        incomplete = bool(quote and grams > pending and
                          quote["fetched_at"][:10] < (today - timedelta(days=1)).isoformat())
        base = None if grams else "0"
        if grams and quote and not incomplete and not pending:
            base = str(grams * Decimal(quote["price"]))
        db.execute(
            """UPDATE gold_accounts SET day=?,profit='0',incomplete=?,return_base=?,trades_complete=1,
               pending_grams=?,awaiting_basis=? WHERE id=?""",
            (today.isoformat(), incomplete, base, str(pending), bool(pending), row["id"]),
        )
    return quote


def apply_quote(db, price: Decimal, day: date, at: datetime):
    previous = settle(db, at)
    if previous and (previous["source_day"] > day.isoformat() or previous["fetched_at"] >= at.isoformat()):
        return
    delta = price - (Decimal(previous["price"]) if previous else 0)
    for row in db.execute("SELECT * FROM gold_accounts WHERE grams != '0'").fetchall():
        # Only already-priced grams participated in this move. A delayed
        # automatic addition takes its first basis here, even on mixed holdings.
        pending = Decimal(row["pending_grams"])
        profit = Decimal(row["profit"]) + (Decimal(row["grams"]) - pending) * delta
        base = row["return_base"]
        if pending and base is not None:
            base = str(Decimal(base) + pending * price)
        db.execute(
            "UPDATE gold_accounts SET profit=?,return_base=?,pending_grams='0',awaiting_basis=0 WHERE id=?",
            (str(profit), base, row["id"]),
        )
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


GRAMS_PATTERN = r"^[0-9]{1,8}(?:\.[0-9]{0,4})?$"
PRICE_PATTERN = r"^[0-9]{1,8}(?:\.[0-9]{1,2})?$"


class GoldInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    icon: str = Field(default="", pattern=r"^[a-zA-Z0-9_-]{0,64}$")
    grams: str = Field(pattern=GRAMS_PATTERN)
    expected_grams: str | None = Field(default=None, pattern=GRAMS_PATTERN)
    trade_price: str | None = Field(default=None, pattern=PRICE_PATTERN)


def trades_by_date(db, account_id: str) -> dict[str, list[dict]]:
    result = defaultdict(list)
    trades = db.execute(
        "SELECT * FROM gold_trades WHERE account_id=? ORDER BY date,time,id", (account_id,)
    )
    for trade in trades:
        change = Decimal(trade["after_grams"]) - Decimal(trade["before_grams"])
        amount = None if trade["price"] is None else cents(abs(change) * Decimal(trade["price"]))
        result[trade["date"]].append({
            **{k: trade[k] for k in ("time", "before_grams", "after_grams", "price")},
            "amount": amount, "stale": bool(trade["stale"]), "actual": bool(trade["actual"]),
        })
    return result


def trade_details(trades: dict[str, list[dict]], day: str, complete: int) -> dict:
    return {"trades": trades.get(day, [] if complete else None), "trades_complete": bool(complete)}


@router.get("")
def list_gold(book_id: str):
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        require_book(db, book_id)
        at = now_bj()
        quote = settle(db, at)
        result = []
        for row in db.execute("SELECT * FROM gold_accounts WHERE book_id=? ORDER BY rowid", (book_id,)):
            trades = trades_by_date(db, row["id"])
            values = valuation(row, quote)
            values["today_profit"] = values.pop("profit")
            history = db.execute(
                """SELECT date,grams,price,balance,profit,stale,return_base,return_pct,trades_complete
                   FROM gold_daily WHERE account_id=? ORDER BY date DESC""",
                (row["id"],),
            )
            result.append({
                **{k: row[k] for k in ("id", "book_id", "name", "icon", "grams")},
                **{k: quote[k] if quote else None for k in ("price", "fetched_at", "source_day")},
                **values, "stale": stale(quote, at),
                **trade_details(trades, row["day"], row["trades_complete"]),
                "history": [dict(h, stale=bool(h["stale"]),
                                 **trade_details(trades, h["date"], h["trades_complete"])) for h in history],
            })
        db.commit()
        return result


def record_trade(db, row, grams: str, price: str | None, quote, at: datetime):
    change = Decimal(grams) - Decimal(row["grams"])
    actual = price is not None
    old = stale_for_trade(quote, at)
    market = Decimal(quote["price"]) if quote else None
    reference = Decimal(price) if actual else market
    pending = Decimal(row["pending_grams"])
    profit = Decimal(row["profit"])
    base = row["return_base"]
    incomplete = row["incomplete"]
    if actual:
        # Mark just the change from execution to market. Without a quote,
        # the first mark will add the remaining grams × first market price.
        profit += change * ((market or 0) - reference)
    if change > 0:
        if not actual and old:
            pending += change
        elif base is not None:
            base = str(Decimal(base) + change * reference)
    elif pending or (not actual and not quoted_on(quote, row["day"])):
        # A missing cost or an automatic sale with only yesterday's reference
        # cannot be recovered from a later price.
        incomplete = True
        if pending:
            base = None
            pending = min(pending, Decimal(grams))
    db.execute(
        """INSERT INTO gold_trades(account_id,date,time,before_grams,after_grams,price,stale,actual)
           VALUES(?,?,?,?,?,?,?,?)""",
        (row["id"], at.date().isoformat(), at.strftime("%H:%M"), row["grams"], grams,
         cents(reference) if reference is not None else None, old, actual),
    )
    db.execute(
        """UPDATE gold_accounts SET grams=?,profit=?,return_base=?,incomplete=?,pending_grams=?,awaiting_basis=?
           WHERE id=?""",
        (grams, str(profit), base, incomplete, str(pending), bool(pending), row["id"]),
    )


@router.post("")
@router.put("/{account_id}")
def save_gold(book_id: str, payload: GoldInput, request: Request):
    account_id = request.path_params.get("account_id")
    name = payload.name.strip()
    if not name:
        raise HTTPException(400, "请输入账户名称")
    if payload.trade_price is not None and Decimal(payload.trade_price) <= 0:
        raise HTTPException(422, "成交价须大于零")
    grams = format(Decimal(payload.grams).normalize(), "f")
    with _RESTORE_LOCK, get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        require_book(db, book_id)
        at = now_bj()
        quote = settle(db, at)
        if account_id is None:
            account_id = str(uuid.uuid4())
            db.execute(
                """INSERT INTO gold_accounts(id,book_id,name,icon,grams,day,return_base,trades_complete)
                   VALUES(?,?,?,?,'0',?,'0',1)""",
                (account_id, book_id, name, payload.icon, at.date().isoformat()),
            )
        row = db.execute("SELECT * FROM gold_accounts WHERE id=? AND book_id=?", (account_id, book_id)).fetchone()
        if not row:
            raise HTTPException(404, "黄金账户不存在")
        if payload.expected_grams is not None and Decimal(payload.expected_grams) != Decimal(row["grams"]):
            raise HTTPException(409, "黄金持有克数已变更，请刷新后重试")
        if Decimal(grams) != Decimal(row["grams"]):
            record_trade(db, row, grams, payload.trade_price, quote, at)
        elif payload.trade_price is not None:
            raise HTTPException(400, "持有克数未变更，无需填写成交价")
        if (name, payload.icon) != (row["name"], row["icon"]):
            db.execute("UPDATE gold_accounts SET name=?,icon=? WHERE id=?", (name, payload.icon, account_id))
        db.commit()
    if stale_for_trade(quote, at):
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
