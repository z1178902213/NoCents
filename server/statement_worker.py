"""Resumable single-worker processing. Network calls never hold a DB transaction."""

from __future__ import annotations

import hashlib
import json
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from fastapi import HTTPException

from . import ai, batch_vision, statement_files
from .config import get_raw_settings
from .db import get_connection, utc_now
from .ledger import book_to_dict, require_book
from .statement_balance import evidence
from .statement_ledger import ledger_version
from .statement_match import fingerprint, match_rows
from .statement_store import (
    cleanup_expired,
    dump,
    read_batch,
    stored_path,
    write_result,
)


class Cancelled(Exception):
    pass


def _sources(meta, raw, page=None):
    source = dict(file=meta["name"], row=raw.get("row", 0))
    for field in ("sheet", "page", "channel", "position", "reference"):
        if raw.get(field) not in (None, ""):
            source[field] = raw[field]
    if page:
        source["page"] = page
    if meta.get("image"):
        source["image"] = meta["image"]
    return source


def _assign(meta, rows, page=None):
    occurrences = Counter()
    for row in rows:
        row["_file_id"] = meta["digest"]
        src = row["_source"] = _sources(meta, row, page)
        if row.get("position") is not None and (page or meta.get("image")):
            locator = ("position", round(row["position"], 4))
        elif meta.get("image") or page:
            locator = (
                "row",
                row.get("title"),
                row.get("amount"),
                row.get("transaction_time"),
                row.get("reference"),
            )
        else:
            locator = ("line", src["row"])
        key = fingerprint("source", meta["digest"], src.get("sheet"), src.get("page"), locator)
        row["_token"] = fingerprint(key, occurrences[key])
        occurrences[key] += 1


def _preserve_applied(payload, entries):
    previous = [e for e in payload.get("entries", []) if e.get("applied")]
    owned = {k: e for e in previous for k in e["_keys"]}
    handled = {e["id"] for e in previous}
    for e in entries:
        original = next((owned[k] for k in e["_keys"] if k in owned), None)
        if original:
            # Retries may find more lines before an existing one. Retain its committed identity.
            if original["record"]["amount"] != e["record"]["amount"] and not original.get("_saved"):
                payload["warnings"].append("重读结果与已忽略的行有差异，请核对原凭证")
            continue
        if e["id"] not in handled:
            previous.append(e)
    return previous


class StatementWorker:
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="statements")
        self.stopping = threading.Event()

    def recover(self):
        with get_connection() as c:
            c.execute("UPDATE statement_batches SET status='queued' WHERE status='processing'")
            c.commit()
            cleanup_expired(c)
            queue = list(
                c.execute(
                    "SELECT book_id,id FROM statement_batches WHERE status='queued' ORDER BY created_at"
                )
            )
        for row in queue:
            self.enqueue(row["book_id"], row["id"])

    def shutdown(self):
        self.stopping.set()
        self.pool.shutdown(wait=True, cancel_futures=True)

    def enqueue(self, book_id, bid):
        if not self.stopping.is_set():
            self.pool.submit(self._run, book_id, bid)

    def _run(self, book_id, bid):
        with get_connection() as c:
            claimed = c.execute(
                "UPDATE statement_batches SET status='processing',message='正在读取账单' "
                "WHERE id=? AND book_id=? AND status='queued'",
                (bid, book_id),
            )
            c.commit()
            if not claimed.rowcount:
                return
            try:
                row, payload = read_batch(c, book_id, bid)
                book = book_to_dict(require_book(c, book_id))
                accounts = [dict(a) for a in c.execute("SELECT * FROM accounts WHERE book_id=?", (book_id,))]
                mappings = {
                    r[0]: json.loads(r[1])
                    for r in c.execute(
                        "SELECT column_key,mapping_json FROM statement_mappings WHERE book_id=?", (book_id,)
                    )
                }
            except HTTPException:
                return
        revision = row["revision"]
        cache = json.loads(row["cache_json"])

        def progress(percent, message):
            if self.stopping.is_set():
                raise Cancelled
            with get_connection() as c:
                updated = c.execute(
                    "UPDATE statement_batches SET progress=max(?,progress),message=?,updated_at=?,cache_json=? "
                    "WHERE id=? AND book_id=? AND status='processing' AND revision=?",
                    (min(99, int(percent)), message, utc_now(), dump(cache), bid, book_id, revision),
                )
                c.commit()
                if not updated.rowcount:
                    raise Cancelled

        try:
            outputs = self._process(book, accounts, bid, payload, cache, mappings, progress)
            progress(91, "正在比对付款凭证与账本流水")
            with get_connection() as c:
                book_row = require_book(c, book_id)
                accounts = list(
                    c.execute(
                        "SELECT * FROM accounts WHERE book_id=? AND type NOT IN ('receivable','payable')",
                        (book_id,),
                    )
                )
                options = payload["options"]
                selected = next((a for a in accounts if a["id"] == options.get("account_id")), None)
                if options.get("account_id") and selected is None:
                    raise ValueError("所选对账账户已移除，请重新选择")
                proof = payload["proof"] = evidence(options, outputs, selected, payload["warnings"])
                rows = [raw for part in outputs for raw in part["rows"]]
                c.execute("BEGIN")
                stamp = ledger_version(c, book_id)
                entries = match_rows(
                    c,
                    book_row,
                    accounts,
                    rows,
                    options,
                    allow_extras=bool(
                        rows
                        and proof
                        and not payload["partial"]
                        and (not proof["limits"] or proof["coverage"])
                    ),
                )
                c.rollback()
                payload["entries"] = _preserve_applied(payload, entries)
                if not rows and not payload["mappings"]:
                    payload["partial"] = True
                payload["ledger_version"] = stamp
                payload["warnings"] = list(dict.fromkeys(payload["warnings"]))
                c.execute("BEGIN IMMEDIATE")
                current, _ = read_batch(c, book_id, bid)
                if current["revision"] != revision:
                    return
                if not payload["mappings"] and rows:
                    for key, mapping in options.get("mappings", {}).items():
                        c.execute(
                            "INSERT OR REPLACE INTO statement_mappings VALUES(?,?,?)",
                            (book_id, key, dump(mapping)),
                        )
                status = "failed" if not rows and not payload["mappings"] else None
                write_result(c, row, payload, status=status, cache=cache)
                c.commit()
        except Cancelled:
            return
        except Exception as error:
            # No document contents, URLs, credentials or model output are returned in failures.
            with get_connection() as c:
                check = c.execute(
                    "SELECT * FROM statement_batches WHERE id=? AND book_id=? AND revision=?",
                    (bid, book_id, revision),
                ).fetchone()
                if check:
                    original = json.loads(check["payload_json"])
                    message = "未能完成账单检查，请重试"
                    if isinstance(error, ValueError) and str(error).startswith(
                        ("排队期间", "所选对账", "一次最多", "账单金额")
                    ):
                        message = str(error)
                    original.update(warnings=[message], partial=True)
                    write_result(c, check, original, status="failed", message=message)
                    c.commit()

    def _process(self, book, accounts, bid, payload, cache, mappings, progress):
        options, files = payload["options"], payload["manifest"]
        use_ai = options["use_ai"]
        model_plan = payload["model_plan"]
        if use_ai and ai._model_plan(get_raw_settings()) != model_plan:
            raise ValueError("排队期间模型配置已变更，请确认后重试")
        mappings.update(options.get("mappings", {}))
        dates = options.get("date_context") or {}
        days = dates.get("image_days") or [None] * len(files)
        payload.update(warnings=[], partial=False, mappings=[])
        outputs = []
        for index, meta in enumerate(files):
            begin, part = 2 + 76 * index / len(files), 76 / len(files)
            progress(begin, f"正在读取第 {index + 1}/{len(files)} 个文件")
            try:
                data = stored_path(book["id"], bid, meta).read_bytes()
                if hashlib.sha256(data).hexdigest() != meta["digest"]:
                    raise ValueError("原文件已变化，请重新选择")
                if meta.get("image"):
                    output = {"rows": [], "pages": [{"page": 1, "data": data}]}
                else:
                    output = statement_files.parse_statement(meta["name"], data, mappings)
                    _assign(meta, output["rows"])
            except (ValueError, OSError, HTTPException) as error:
                message = (
                    str(error)[:180] if isinstance(error, ValueError) else "原文件不存在或已过期，请重新导入"
                )
                payload["warnings"].append(meta["name"] + " · " + message)
                payload["partial"] = True
                continue
            if output.get("mapping_request"):
                payload["mappings"].append({**output.pop("mapping_request"), "file": meta["name"]})
            pages = output.pop("pages", [])
            if pages and not use_ai:
                output.setdefault("warnings", []).append("图片或扫描页需要开启 AI 识别后重试")
                output["partial"] = True
                pages = []
            for pos, page in enumerate(pages):

                def relay(
                    done,
                    total,
                    message,
                    *,
                    pos=pos,
                    begin=begin,
                    part=part,
                    index=index,
                    page=page,
                    pages=pages,
                ):
                    fraction = (pos + done / max(1, total)) / len(pages)
                    progress(
                        begin + part * fraction,
                        f"文件 {index + 1}/{len(files)} · 第 {page['page']} 页 · {message}",
                    )

                relay(0, 1, "准备识别")
                context = dict(
                    model_plan=model_plan,
                    page=page["page"],
                    month=options.get("month"),
                    local_day=dates.get("local_day", date.today().isoformat()),
                    image_day=days[index],
                    note=options.get("note", ""),
                )
                scan = batch_vision.recognize_page(
                    page["data"], book=book, accounts=accounts, context=context, progress=relay, cache=cache
                )
                _assign(meta, scan["rows"], page["page"])
                output["rows"].extend(scan["rows"])
                output.setdefault("warnings", []).extend(
                    f"第 {page['page']} 页 · {msg}" for msg in scan.get("warnings", [])
                )
                output["partial"] = output.get("partial", False) or scan.get("partial", False)
                for key in ("account_text", "channel", "opening", "closing", "period_start", "period_end"):
                    if scan.get(key) and not output.get(key):
                        output[key] = scan[key]
            for raw in output["rows"]:
                if not raw.get("account_text") and output.get("account_text"):
                    raw["account_text"] = output["account_text"]
                if not raw.get("channel") and output.get("channel"):
                    raw["channel"] = raw["_source"]["channel"] = output["channel"]
            payload["partial"] |= bool(output.get("partial"))
            payload["warnings"].extend(meta["name"] + " · " + msg for msg in output.get("warnings", []))
            outputs.append(output)
            if sum(len(result["rows"]) for result in outputs) > 30000:
                raise ValueError("一次最多读取 30000 行，请按月份或账户分开导入")
        if use_ai:

            def enrich_progress(done, total, message):
                progress(79 + 10 * done / max(1, total), f"{message} · {done}/{total}")

            rows = [r for part in outputs for r in part["rows"] if not r["_source"].get("image")]
            if rows:
                progress(79, "正在整理类别与标签")
                enriched = batch_vision.enrich_rows(
                    rows, book=book, accounts=accounts, progress=enrich_progress, model_plan=model_plan
                )
                for row, classified in zip(rows, enriched):
                    for key in ("category_id", "additional_category_ids", "tags"):
                        if key in classified:
                            row[key] = classified[key]
        return outputs
