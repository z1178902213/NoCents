"""Atomic decisions, evidence links and conflict-safe undo for a statement batch."""

from __future__ import annotations

import sqlite3
import uuid

from fastapi import HTTPException
from pydantic import ValidationError

from .account_balances import movement, set_anchor, statement_amount
from .db import utc_now
from .ledger import (
    bad_request,
    delete_record,
    find_record,
    record_to_dict,
    save_record,
    update_record,
)
from .models import RecordInput
from .money import money_text
from .receipt_accounts import _ensure_account
from .statement_balance import balance
from .statement_match import fingerprint


def conflict(message="账本已变化，请重新核对后再提交"):
    raise HTTPException(409, message)


def ledger_version(connection, book_id):
    # A preview may outlive manual edits, other batches or a change on another device.
    tables = ("accounts", "records", "balance_adjustments", "statement_links")
    return fingerprint(
        *[
            [
                tuple(r)
                for r in connection.execute(
                    f"SELECT * FROM {table} WHERE book_id=? ORDER BY rowid", (book_id,)
                )
            ]
            for table in tables
        ]
    )


def _one(connection, book_id, table, key):
    if table not in {"records", "accounts", "balance_adjustments", "statement_links"}:
        conflict("无法验证历史变更")
    pk = "source_key" if table == "statement_links" else "id"
    row = connection.execute(f"SELECT * FROM {table} WHERE book_id=? AND {pk}=?", (book_id, key)).fetchone()
    return dict(row) if row else None


class Journal:
    """Record a before-image once. Verify its final state before restoring anything."""

    def __init__(self, connection, book_id, payload):
        self.connection = connection
        self.book = book_id
        self.audit = payload.setdefault("audit", [])
        self.index = {(item["table"], item["key"]): item for item in self.audit}
        self.touched = set()

    def track(self, table, key, *, created=False):
        identity = (table, key)
        if identity not in self.index:
            self.index[identity] = dict(
                table=table, key=key, before=None if created else _one(self.connection, self.book, table, key)
            )
            self.audit.append(self.index[identity])
        self.touched.add(identity)

    def finish(self):
        for table, key in self.touched:
            self.index[(table, key)]["after"] = fingerprint(_one(self.connection, self.book, table, key))


def _change(payload, action, record):
    payload.setdefault("changes", []).append(
        dict(title=record["title"], amount=record["amount"], action=action, currency=record.get("currency"))
    )


def _validated_record(entry, decision):
    supplied = decision.get("record") or entry["record"]
    try:
        record = RecordInput.model_validate(supplied).record_payload()
    except ValidationError:
        raise bad_request("请核对账目字段、金额和时间") from None
    statement_amount(record["amount"])
    if record.get("to_amount") is not None:
        statement_amount(record["to_amount"])
    record = {
        k: v
        for k, v in record.items()
        if k not in ("id", "source_id", "merged_source_ids", "fund_flow", "advance_party")
    }
    # Uploaded file references are bound to their book by the worker.
    record["images"] = entry["record"].get("images", [])
    return record


def _target(connection, book_id, entry, decision):
    targets = [entry.get("target"), *entry.get("alternatives", [])]
    tid = decision.get("target_id") or (targets[0] or {}).get("id")
    original = next((item for item in targets if item and item["id"] == tid), None)
    if not original:
        raise bad_request("请选择本行对应的已有流水")
    row = find_record(connection, book_id, tid)
    if not row or record_to_dict(row) != original:
        conflict()
    return original


def _account(connection, book_id, entry, record, journal):
    hint = entry.get("suggestion")
    if not hint or record["account_id"]:
        raise bad_request("此行没有可创建的新账户")
    existing = {row[0] for row in connection.execute("SELECT id FROM accounts WHERE book_id=?", (book_id,))}
    aid = _ensure_account(connection, book_id, record["currency"], hint)
    if aid not in existing:
        journal.track("accounts", aid, created=True)
    record["account_id"] = aid
    return aid not in existing


def _associate(connection, book_id, batch_id, entry, record, journal, selected):
    keys = list(entry["_keys"])
    if entry.get("target") or entry.get("related_id"):
        # A subsequent confirmation owns an independent link even when every proof was already known.
        keys.append(fingerprint("confirmation", batch_id, entry["id"]))
    for key in keys:
        before = _one(connection, book_id, "statement_links", key)
        if before:
            if before["record_id"] != record["id"]:
                conflict("这条来源已经对应另一笔账目，请先核对原记录")
            continue
        journal.track("statement_links", key, created=True)
        aid = selected if selected and movement(record, selected) else record["account_id"]
        connection.execute(
            "INSERT INTO statement_links(book_id,source_key,record_id,batch_id,account_id,posted_date,transaction_date) "
            "VALUES(?,?,?,?,?,?,?)",
            (book_id, key, record["id"], batch_id, aid, entry.get("posted_date"), record["date"][:10]),
        )


def _remove_adjustment(connection, book_id, payload, entry, record, journal):
    offered = entry.get("replaces_adjustment")
    if not offered:
        raise bad_request("未找到可冲回的余额调整")
    current = _one(connection, book_id, "balance_adjustments", offered["id"])
    if (
        not current
        or any(current[k] != v for k, v in offered.items())
        or (
            record["date"][:10] > current["date"]
            or record["type"] == "transfer"
            or movement(record, current["account_id"]) != statement_amount(current["amount"])
        )
    ):
        conflict("调整金额、日期或账户已变化，不能直接冲回")
    journal.track("balance_adjustments", current["id"])
    connection.execute("DELETE FROM balance_adjustments WHERE book_id=? AND id=?", (book_id, current["id"]))
    _change(
        payload,
        "replace_adjustment",
        {
            "title": "冲回历史调整",
            "currency": record["currency"],
            "amount": money_text(-statement_amount(current["amount"])),
        },
    )


def _correct(connection, book_id, target, replacement):
    # Keep information a bank export cannot reproduce, including personal notes and evidence.
    for key in ("images", "tags", "additional_category_ids"):
        replacement[key] = list(dict.fromkeys([*target[key], *replacement[key]]))
    for key in ("note", "merchant"):
        if target[key]:
            replacement[key] = target[key]
    if target["category_id"] and target["type"] == replacement["type"]:
        replacement["category_id"] = target["category_id"]
    if target["items"]:
        if target["amount"] != money_text(replacement["amount"]):
            raise bad_request("原账目有商品分摊，请先在流水详情中核对明细")
        replacement["items"] = target["items"]
    if target.get("transaction_time") and not replacement.get("transaction_time"):
        replacement["transaction_time"] = target["transaction_time"]
    if target["refund_of"] and replacement["type"] == "refund":
        replacement["refund_of"] = replacement.get("refund_of") or target["refund_of"]
    return update_record(connection, book_id, target["id"], replacement, within_transaction=True)


def _add(connection, book_id, record, journal, source_id):
    saved, created = save_record(connection, book_id, dict(record, source_id=source_id))
    if not created:
        conflict("已记过这条流水，请刷新后关联")
    journal.track("records", saved["id"], created=True)
    return saved


def _delete(connection, book_id, target, journal):
    if target.get("advance_party") or target.get("advance_id") or target.get("fund_flow"):
        raise bad_request("往来记录需在原页面处理")
    journal.track("records", target["id"])
    for link in connection.execute(
        "SELECT source_key FROM statement_links WHERE book_id=? AND record_id=?", (book_id, target["id"])
    ):
        journal.track("statement_links", link[0])
    delete_record(connection, book_id, target["id"], within_transaction=True)


def apply_decisions(connection, book_id, batch_id, payload, decisions):
    index = {e["id"]: e for e in payload["entries"]}
    if len(decisions) != len({d["id"] for d in decisions}):
        raise bad_request("请勿重复选择同一行")
    affected = {}
    for d in decisions:
        if d["action"] not in ("link", "replace", "delete"):
            continue
        target = d.get("target_id") or (index.get(d["id"], {}).get("target") or {}).get("id")
        if not target:
            continue
        if target in affected and (d["action"] != "link" or affected[target] != "link"):
            raise bad_request("不能同时关联和更改同一笔原账，请重新选择")
        if (
            d["action"] == "delete"
            and connection.execute(
                "SELECT 1 FROM statement_links WHERE book_id=? AND batch_id=? AND record_id=?",
                (book_id, batch_id, target),
            ).fetchone()
        ):
            conflict("这条原账已在本次核对中关联，请重新核对")
        affected[target] = d["action"]
    options = payload["options"]
    journal = Journal(connection, book_id, payload)
    aid = options.get("account_id")
    if decisions and options.get("anchor_date") and not payload.get("anchored"):
        account = _one(connection, book_id, "accounts", aid)
        if not account:
            raise bad_request("账户不存在")
        journal.track("accounts", aid)
        set_anchor(connection, book_id, account, options["anchor_date"], options.get("anchor_balance"))
        payload["anchored"] = True
        changed = _one(connection, book_id, "accounts", aid)
        _change(
            payload,
            "anchor",
            {
                "title": options["anchor_date"] + " 日终基准",
                "currency": changed["currency"],
                "amount": changed["anchor_balance"],
            },
        )

    # First materialize the real records. Evidence-only rows can point either to those or the ledger.
    for decision in sorted(
        decisions,
        key=lambda d: (
            d["action"] == "link"
            and not d.get("target_id")
            and bool(index.get(d["id"], {}).get("related_id"))
        ),
    ):
        e = index.get(decision["id"])
        if not e or e.get("applied"):
            conflict("批次内容已更新，请重新打开")
        action = decision["action"]
        if e["group"] == "extra" and action not in ("delete", "dismiss"):
            raise bad_request("仅账本存在的流水只能保留或删除")
        if e["group"] != "extra" and action == "delete":
            raise bad_request("不能删除账单来源行")
        if action == "dismiss":
            e.update(applied=True, action=action)
            _change(payload, action, e["record"])
            continue
        if action == "delete":
            target = _target(connection, book_id, e, decision)
            _delete(connection, book_id, target, journal)
            e.update(applied=True, action=action)
            _change(payload, action, target)
            continue
        if action == "link":
            if e.get("related_id") and not decision.get("target_id") and not e.get("target"):
                parent = index[e["related_id"]]
                row = find_record(connection, book_id, parent.get("_saved"))
                if not row:
                    raise bad_request("请同时选择要关联的交易")
                saved = record_to_dict(row)
            else:
                saved = _target(connection, book_id, e, decision)
        else:
            record = _validated_record(e, decision)
            if decision.get("create_account"):
                if _account(connection, book_id, e, record, journal):
                    _change(
                        payload,
                        "create_account",
                        dict(title=e["suggestion"]["name"], currency=record["currency"], amount="0.00"),
                    )
            if action == "replace":
                target = _target(connection, book_id, e, decision)
                journal.track("records", target["id"])
                saved = _correct(connection, book_id, target, record)
            elif action == "create":
                saved = _add(connection, book_id, record, journal, "statement:" + e["_keys"][0])
                if decision.get("replace_adjustment"):
                    _remove_adjustment(connection, book_id, payload, e, saved, journal)
            else:
                raise bad_request("未知的账单操作")
        _associate(connection, book_id, batch_id, e, saved, journal, aid)
        if aid and (
            not movement(saved, aid) or (e.get("posted_date") or saved["date"])[:7] != options.get("month")
        ):
            payload["out_of_scope"] = True
        e.update(applied=True, action=action, record=saved, _saved=saved["id"])
        _change(payload, action, saved)
    journal.finish()


def adjust(connection, book_id, batch_id, payload, kind, reason):
    state = balance(connection, book_id, payload)
    if not state or not state["can_adjust"]:
        conflict("账单未核完、缺少余额或已经平账，不能调整")
    amount = statement_amount(state["difference"])
    day = payload["proof"]["end"]
    aid = state["account_id"]
    reason = reason.strip()
    if not reason:
        raise bad_request("请填写调整原因")
    journal = Journal(connection, book_id, payload)
    key = str(uuid.uuid4())
    if kind == "adjustment":
        journal.track("balance_adjustments", key, created=True)
        connection.execute(
            "INSERT INTO balance_adjustments(id,book_id,account_id,batch_id,date,amount,reason,created_at) VALUES(?,?,?,?,?,?,?,?)",
            (key, book_id, aid, batch_id, day, money_text(amount), reason, utc_now()),
        )
        _change(payload, kind, dict(title=reason, currency=state["currency"], amount=money_text(amount)))
    else:
        if kind != ("expense" if amount < 0 else "income"):
            raise bad_request("调整方向与剩余差额不一致")
        record = RecordInput(
            type=kind,
            title="对账差额 · " + reason,
            account_id=aid,
            currency=state["currency"],
            date=day,
            amount=money_text(abs(amount)),
            note="按账单期末余额补记",
        ).record_payload()
        saved = _add(connection, book_id, record, journal, "adjustment:" + key)
        _change(payload, kind, saved)
    journal.finish()
    if statement_amount(balance(connection, book_id, payload)["difference"]):
        conflict("当前账户无法按该账期调整，请检查余额基准")


def undo(connection, book_id, batch_id, payload):
    audit = payload.get("audit", [])
    if not audit and not payload.get("changes"):
        conflict("这个批次没有可以撤销的操作")
    for item in audit:
        table, key = item["table"], item["key"]
        current = _one(connection, book_id, table, key)
        if fingerprint(current) != item["after"]:
            conflict("涉及的账目或账户已被修改，已保留后续变更")
        if table == "records" and not item["before"]:
            if connection.execute(
                "SELECT 1 FROM statement_links WHERE book_id=? AND record_id=? AND batch_id<>?",
                (book_id, key, batch_id),
            ).fetchone():
                conflict("另一份账单已关联该流水，请先撤销后续操作")
    # Remove this batch's additions in dependency order. Restore pre-images in reverse order.
    order = ("statement_links", "balance_adjustments", "records", "accounts")
    try:
        connection.execute("PRAGMA defer_foreign_keys=ON")
        for table in order:
            for item in reversed(audit):
                if item["table"] != table or item["before"] is not None:
                    continue
                key = item["key"]
                if (
                    table == "accounts"
                    and connection.execute(
                        """SELECT 1 FROM records WHERE book_id=? AND (account_id=? OR to_account_id=?)
                           UNION ALL SELECT 1 FROM balance_adjustments WHERE book_id=? AND account_id=?""",
                        (book_id, key, key, book_id, key),
                    ).fetchone()
                ):
                    conflict("新建账户已被其他账目使用，不能移除")
                if (
                    table == "records"
                    and connection.execute(
                        "SELECT 1 FROM records WHERE book_id=? AND (refund_of=? OR advance_id=?)",
                        (book_id, key, key),
                    ).fetchone()
                ):
                    conflict("账目已有后续退款或往来，请先处理")
                pk = "source_key" if table == "statement_links" else "id"
                connection.execute(f"DELETE FROM {table} WHERE book_id=? AND {pk}=?", (book_id, key))
        for table in reversed(order):
            columns = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
            for item in audit:
                before = item["before"]
                if item["table"] != table or before is None:
                    continue
                pk = "source_key" if table == "statement_links" else "id"
                if (
                    not columns.issuperset(before)
                    or before.get("book_id") != book_id
                    or before.get(pk) != item["key"]
                ):
                    conflict("历史变更与当前账本不一致")
                if _one(connection, book_id, table, item["key"]):
                    assignment = ",".join(f"{k}=?" for k in before)
                    connection.execute(
                        f"UPDATE {table} SET {assignment} WHERE book_id=? AND {pk}=?",
                        (*before.values(), book_id, item["key"]),
                    )
                else:
                    names, placeholders = ",".join(before), ",".join("?" for _ in before)
                    connection.execute(
                        f"INSERT INTO {table} ({names}) VALUES ({placeholders})", tuple(before.values())
                    )
        if connection.execute("PRAGMA foreign_key_check").fetchone():
            conflict("已有后续关联，无法安全撤销")
    except sqlite3.IntegrityError:
        conflict("已有后续关联，无法安全撤销")
