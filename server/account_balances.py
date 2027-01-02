"""Account movements at a date, independent of income and budget aggregates."""

from __future__ import annotations

from datetime import date

from .money import ZERO, decimal_value, money_text


def statement_amount(value):
    if len(str(value)) > 48:
        raise ValueError("账单金额过长")
    amount = decimal_value(value)
    if amount.adjusted() > 15 or amount.as_tuple().exponent < -8:
        raise ValueError("账单金额超出范围")
    return amount


def movement(record, account_id):
    if not account_id:
        return ZERO
    if record["type"] == "transfer" and record["to_account_id"] == account_id:
        return decimal_value(record["to_amount"] or record["amount"])
    if record["account_id"] != account_id:
        return ZERO
    sign = 1 if record["type"] in ("refund", "income") else -1
    return sign * decimal_value(record["amount"])


def posting_dates(connection, book_id):
    # A changed transaction date invalidates the earlier posting hint.
    return {
        (row["record_id"], row["account_id"]): row["posted_date"]
        for row in connection.execute(
            """SELECT l.record_id,l.account_id,l.posted_date FROM statement_links l
           JOIN records r ON l.record_id=r.id AND l.book_id=r.book_id
           WHERE l.book_id=? AND l.posted_date IS NOT NULL AND l.transaction_date=substr(r.date,1,10)
           ORDER BY l.rowid""",
            (book_id,),
        )
    }


def account_totals(connection, book_id, accounts, end=None):
    """Reconstruct earlier balances backwards from a known end-of-day snapshot."""
    totals, anchors = {}, {}
    for account in accounts:
        anchor = account["anchor_date"]
        totals[account["id"]] = decimal_value(
            account["anchor_balance"] if anchor else account["opening_balance"]
        )
        anchors[account["id"]] = anchor
    posted = posting_dates(connection, book_id) if end or any(anchors.values()) else {}

    def add(aid, day, amount):
        anchor = anchors[aid]
        # The anchor includes movements through the end of its date.
        if (not end or day <= end) and (not anchor or day > anchor):
            totals[aid] += amount
        if end and anchor and end < day <= anchor:
            totals[aid] -= amount

    for row in connection.execute(
        "SELECT id,date,amount,type,account_id,to_account_id,to_amount FROM records WHERE book_id=?",
        (book_id,),
    ):
        for aid in (row["account_id"], row["to_account_id"]):
            if aid in totals:
                add(aid, posted.get((row["id"], aid), row["date"][:10]), movement(row, aid))
    for row in connection.execute(
        "SELECT account_id,amount,date FROM balance_adjustments WHERE book_id=?", (book_id,)
    ):
        if row["account_id"] in totals:
            add(row["account_id"], row["date"], decimal_value(row["amount"]))
    return totals


def set_anchor(connection, book_id, account, day, balance):
    if day:
        if not isinstance(day, str) or len(day) != 10 or date.fromisoformat(day).isoformat() != day:
            raise ValueError("基准日期无效")
        if day > date.today().isoformat():
            raise ValueError("余额基准不能晚于今天")
        if balance in (None, ""):
            balance = account_totals(connection, book_id, [account], day)[account["id"]]
        balance = money_text(statement_amount(balance))
    elif balance not in (None, ""):
        raise ValueError("请填写余额基准日期")
    else:
        day = balance = None
    connection.execute(
        "UPDATE accounts SET anchor_date=?,anchor_balance=? WHERE id=? AND book_id=?",
        (day, balance, account["id"], book_id),
    )


def has_adjustment(connection, book_id, aid):
    return (
        connection.execute(
            "SELECT 1 FROM balance_adjustments WHERE book_id=? AND account_id=? LIMIT 1", (book_id, aid)
        ).fetchone()
        is not None
    )
