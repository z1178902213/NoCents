"""Corroborate imported movements without trusting document IDs as ledger IDs."""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date

from .account_balances import movement, posting_dates, statement_amount
from .ledger import record_to_dict
from .models import valid_transaction_time
from .money import money_text
from .receipt_accounts import resolve_receipt_account
from .receipt_categories import receipt_categories, suggested_tags


def fingerprint(*values):
    return hashlib.sha256(
        json.dumps(values, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


def _text(value, n=160):
    return str(value or "").strip()[:n]


def _date(value):
    try:
        return date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        return ""


def _words(value):
    clean = unicodedata.normalize("NFKC", _text(value)).lower()
    return re.sub(
        r"支付宝|财付通|微信支付|微信|银联|快捷支付|特约商户|消费|付款|支付|交易|网联|转账|[^\w]", "", clean
    )


def _labels(r):
    return {w for w in (_words(r.get("merchant")), _words(r["title"])) if len(w) >= 2}


def _merchant(a, b):
    return any(
        u == v or (min(len(u), len(v)) >= 3 and (u in v or v in u)) for u in _labels(a) for v in _labels(b)
    )


def _minute(r):
    value = r.get("transaction_time")
    if not value:
        return None
    return int(value[:2]) * 60 + int(value[3:])


def _near(a, b, minutes=2):
    x, y = _minute(a), _minute(b)
    return x is not None and y is not None and abs(x - y) <= minutes


def _channel(value):
    value = _text(value, 48)
    for key, choices in (
        ("微信", ("微信", "财付通")),
        ("支付宝", ("支付宝",)),
        ("银行", ("银行", "信用卡", "储蓄卡", "农信", "借记卡")),
    ):
        if any(c in value for c in choices):
            return key
    return value or "账单"


def _known_ref(source):
    ref = _text(source.get("reference"), 128)
    return ref if len(ref) >= 6 and not re.search(r"[*…•]|^0+$", ref) else ""


def _source_key(src, kind):
    # Reference keys are scoped by event kind. An original order may receive multiple refunds.
    ref = _known_ref(src)
    if not ref or kind in ("refund", "transfer") or not src.get("channel"):
        return None
    # Scope references by channel, so separate orders at the same merchant and minute stay distinct.
    channel = fingerprint(_channel(src["channel"]), kind)[:16]
    return f"event.{channel}." + fingerprint(ref)


def _entry(raw, book, accounts, options):
    source = raw["_source"]
    token = raw["_token"]
    channel = _channel(source.get("channel"))
    ignored = raw.get("type") == "ignore" or bool(
        re.search(
            r"交易关闭|已关闭|交易失败|支付失败|已取消|已撤销|待支付|支付中|待付款|未支付|预授权冻结|处理中|已作废",
            _text(raw.get("status")),
        )
    )
    kind = raw.get("type")
    uncertain = raw.get("uncertain")
    if isinstance(uncertain, list):
        uncertain = set(uncertain) - {
            "category",
            "category_id",
            "tags",
            "merchant",
            "title",
            "transaction_time",
        }
    problems = []
    if uncertain or kind not in ("expense", "income", "transfer", "refund"):
        names = {
            "type": "收支方向",
            "amount": "交易金额",
            "date": "交易日期",
            "posted_date": "入账日",
            "account_id": "付款账户",
            "account_text": "付款账户",
            "to_account_text": "转入账户",
            "currency": "币种",
            "coverage": "交易行完整性",
            "balance": "逐笔余额",
            "reference": "流水号",
            "status": "交易状态",
            "direction": "转账方向",
        }
        fields = (
            "、".join(dict.fromkeys(names[k] for k in names if k in uncertain))
            if isinstance(uncertain, set)
            else ""
        )
        problems.append(
            _text(raw.get("reason")) or ("请核对" + fields if fields else "请对照原凭证核对交易信息")
        )
    if kind not in ("expense", "income", "transfer", "refund"):
        kind = "expense"
    label = _text(raw.get("title")) or _text(raw.get("merchant"))
    if not label and not ignored:
        problems.append("缺少交易名称")
    if kind in ("expense", "income") and re.search(
        r"信用卡还款|归还信用卡|余额提现|余额充值|零钱提现|零钱充值|本人互转", label
    ):
        kind = "transfer"
    day = _date(raw.get("date"))
    posted = _date(raw.get("posted_date")) or None
    clock = raw.get("transaction_time")
    if not valid_transaction_time(clock):
        clock = None
    if not day:
        problems.append("缺少准确交易日期")
    if options.get("month") and (posted or day)[:7] != options["month"]:
        problems.append("交易不在所选账期")
    try:
        amount = statement_amount(raw.get("amount"))
        if amount <= 0:
            raise ValueError
        amount = money_text(amount)
    except ValueError:
        amount = ""
        problems.append("缺少有效金额")
    currency = _text(raw.get("currency") or book["currency"], 8).upper()
    if not re.fullmatch("[A-Z]{3}", currency):
        problems.append("币种不明确")
        currency = book["currency"]
    account, suggestion = resolve_receipt_account(accounts, raw, currency, attributed=True)
    selected = options.get("account_id")
    selected_account = next((a for a in accounts if a["id"] == selected), None)
    if selected_account and selected_account["currency"] != currency:
        selected = None
        problems.append("与对账账户币种不同")
    if selected and account and account != selected and kind != "transfer":
        problems.append("付款账户与所选账户不一致")
    if selected and not account:
        if suggestion:
            problems.append("账单上的卡与所选账户需核对")
        elif (
            channel in ("支付宝", "微信")
            and selected_account["type"] in ("credit", "bank")
            and not _text(raw.get("account_text"))
        ):
            problems.append("支付平台未列出实际扣款卡")
        else:
            account = selected
    target = None
    if kind == "transfer":
        target, _ = resolve_receipt_account(accounts, raw, currency, attributed=True, target=True)
        if raw.get("direction") == "in" and account and (not target or account == selected or not selected):
            account, target = target, account
            suggestion = None
        if not target or not account or account == target:
            problems.append("转账需确认转出和转入账户")
    if not account and not suggestion and _text(raw.get("account_text")) and kind != "transfer":
        problems.append("账户未能唯一匹配")
    rec = dict(
        type=kind,
        title=label or "交易",
        merchant=_text(raw.get("merchant")),
        amount=amount,
        currency=currency,
        date=day,
        transaction_time=clock,
        account_id=account,
        to_account_id=target,
        to_amount=None,
        category_id=None,
        additional_category_ids=[],
        tags=[],
        items=[],
        note=_text(raw.get("note"), 500),
        refund_of=None,
        images=[source["image"]] if source.get("image") else [],
    )
    refkey = _source_key(source, kind)
    internal = dict(
        _keys=[token] + ([refkey] if refkey else []),
        _kind=channel,
        _raw=raw,
        _direction=raw.get("direction") or ("in" if kind in ("refund", "income") else "out"),
    )
    item = dict(
        id=token[:24],
        group="new",
        action="create",
        sources=[source],
        record=rec,
        reason="账本中未找到对应交易",
        posted_date=posted,
        **internal,
    )
    if suggestion:
        item["suggestion"] = suggestion
    if ignored:
        item.update(
            group="ignored",
            action="dismiss",
            reason=_text(raw.get("reason") or raw.get("status")) or "未发生实际收支",
        )
    elif problems:
        item.update(group="suspect", reason="，".join(dict.fromkeys(problems)))
    return item


def _combine(primary, second, reason):
    base, incoming = primary["record"], second["record"]
    primary["sources"].extend(second["sources"])
    primary["_keys"] = list(dict.fromkeys(primary["_keys"] + second["_keys"]))
    base["images"] = list(dict.fromkeys(base["images"] + incoming["images"]))
    for key in ("merchant", "account_id", "to_account_id", "transaction_time", "note"):
        base[key] = base[key] or incoming[key]
    if base["account_id"]:
        primary.pop("suggestion", None)
    elif not primary.get("suggestion") and second.get("suggestion"):
        primary["suggestion"] = second["suggestion"]
    if second["_kind"] == "银行":
        primary["_raw"]["balance"] = second["_raw"].get("balance")
    elif primary["_kind"] == "银行":
        base["title"] = incoming["title"] or base["title"]
    primary["posted_date"] = primary.get("posted_date") or second.get("posted_date")
    if primary["group"] == "new":
        primary["reason"] = reason
    return primary


def _overlap_identity(entry):
    r = entry["record"]
    if not r["date"] or not r["amount"] or not _labels(r) or entry["group"] == "ignored":
        return None
    return (
        r["date"],
        r["transaction_time"],
        r["type"],
        r["amount"],
        r["currency"],
        r["account_id"],
        _words(r["title"]),
        _words(r["merchant"]),
        _known_ref(entry["sources"][0]),
    )


def _overlap(entries):
    """Only stitch suffix/prefix runs across images. Equal lines alone do not prove overlap."""
    pages = defaultdict(list)
    for e in entries:
        src = e["sources"][0]
        if src.get("image"):
            pages[src["image"]].append(e)
    removed = {}

    def original(e):
        while e["id"] in removed:
            e = removed[e["id"]]
        return e

    for left, right in zip(list(pages.values()), list(pages.values())[1:]):
        for a, b in ((left, right), (right, left)):
            ax, bx = list(map(_overlap_identity, a)), list(map(_overlap_identity, b))
            length = next(
                (
                    n
                    for n in range(min(len(ax), len(bx)), 1, -1)
                    if ax[-n:] == bx[:n] and None not in bx[:n] and len(set(bx[:n])) >= 2
                ),
                0,
            )
            if length:
                for previous, current in zip(a[-length:], b[:length]):
                    first, other = original(previous), original(current)
                    if first is not other:
                        _combine(first, other, "相邻截图的多行连续重叠")
                        removed[other["id"]] = first
                break
    return [e for e in entries if e["id"] not in removed]


def _source_groups(entries):
    outputs, seen, by_event = [], {}, {}
    for entry in entries:
        token = entry["_keys"][0]
        if token in seen:
            known = seen[token]
            if entry["sources"][0] not in known["sources"]:
                _combine(known, entry, "同一文件重复导入")
            continue
        seen[token] = entry
        event = _source_key(entry["sources"][0], entry["record"]["type"])
        if event and entry["group"] != "ignored":
            if event in by_event:
                prior = by_event[event]
                a, b = prior["record"], entry["record"]
                if all(
                    a[k] == b[k] for k in ("amount", "date", "currency", "type")
                ) and not _different_accounts(a, b):
                    _combine(prior, entry, "多份凭证的交易流水号相同")
                    continue
                prior.update(group="suspect", reason="相同流水号的交易信息有冲突")
                entry.update(
                    group="suspect",
                    action="dismiss",
                    reason="流水号相同但金额、日期或账户不一致",
                    related_id=prior["id"],
                )
                entry["_keys"] = [token]
            else:
                by_event[event] = entry
        outputs.append(entry)
    return _overlap(outputs)


def _different_accounts(a, b):
    return any(a.get(key) and b.get(key) and a[key] != b[key] for key in ("account_id", "to_account_id"))


def _pair_score(left, right):
    a, b = left["record"], right["record"]
    first, second = left["sources"][0], right["sources"][0]
    if left["group"] == "ignored" or right["group"] == "ignored":
        return 0
    if left["_raw"].get("_file_id") == right["_raw"].get("_file_id") and left["_raw"].get("_file_id"):
        return 0
    same_channel = left["_kind"] == right["_kind"]
    x, y = _known_ref(first), _known_ref(second)
    if same_channel and x and y and x != y:
        return 0
    close = _near(a, b)
    same_shop = _merchant(a, b)
    if a["type"] == "transfer":
        src, dst = a["account_id"] or b["account_id"], a["to_account_id"] or b["to_account_id"]
        if (
            left["_direction"] != right["_direction"]
            and src
            and dst
            and src != dst
            and not _different_accounts(a, b)
            and (close or (x and x == y))
        ):
            return 4
        return 1 if close or same_shop else 0
    if _different_accounts(a, b):
        return 1 if close and same_shop else 0
    if x and x == y and (same_shop or close):
        return 4
    if not same_channel and "银行" in (left["_kind"], right["_kind"]):
        bank, wallet = (left, right) if left["_kind"] == "银行" else (right, left)
        channel = wallet["_kind"]
        bank_detail = bank["record"]["title"] + bank["record"]["merchant"] + bank["record"]["note"]
        channel_echo = channel in ("微信", "支付宝") and (
            channel in bank_detail or (channel == "微信" and "财付通" in bank_detail)
        )
        same_card = bool(a["account_id"] and a["account_id"] == b["account_id"])
        if (same_card or channel_echo) and (
            (close and (same_shop or channel_echo))
            or (same_shop and channel_echo and same_card and (_minute(a) is None or _minute(b) is None))
        ):
            return 3
    if _minute(a) is not None and _minute(b) is not None and not close:
        return 0
    return 1 if close or same_shop or not same_channel else 0


def _cross_channel(entries):
    groups = defaultdict(list)
    for entry in entries:
        row = entry["record"]
        if entry["group"] != "ignored" and row["date"] and row["amount"]:
            groups[(row["date"], row["currency"], row["amount"], row["type"])].append(entry)
    removed = set()
    for group in groups.values():
        if len(group) < 2:
            continue
        if len(group) > 120:
            if len({e["sources"][0]["file"] for e in group}) > 1:
                for e in group:
                    e.update(group="suspect", reason="同日同额交易过多，请核对不同来源")
            continue
        candidates = defaultdict(list)
        for i, left in enumerate(group):
            for right in group[i + 1 :]:
                score = _pair_score(left, right)
                if score:
                    candidates[left["id"]].append((score, right))
                    candidates[right["id"]].append((score, left))

        def best(entry, candidates=candidates):
            choices = candidates[entry["id"]]
            top = max((s for s, _ in choices), default=0)
            peers = [peer for score, peer in choices if score == top]
            return peers[0] if top > 1 and len(peers) == 1 else None

        # A bank line cannot be used to corroborate two different orders.
        for left in group:
            if left["id"] in removed:
                continue
            right = best(left)
            if right and best(right) is left and right["id"] not in removed:
                _combine(left, right, "付款记录与扣款凭证相互印证，合计一次")
                rec = left["record"]
                if rec["type"] == "transfer" and rec["account_id"] and rec["to_account_id"]:
                    reasons = {p.get("reason") for p in (left, right) if p["group"] == "suspect"}
                    if reasons <= {"转账需确认转出和转入账户"}:
                        left.update(group="new", reason="已配对转账两端，计为一次转账")
                elif right["group"] == "suspect" or left["group"] == "suspect":
                    issues = [
                        p["reason"]
                        for p in (left, right)
                        if p["group"] == "suspect" and p["reason"] != "支付平台未列出实际扣款卡"
                    ]
                    if issues:
                        left.update(group="suspect", reason=issues[0])
                    elif rec["account_id"]:
                        left.update(group="new", reason="已通过银行扣款记录找到实际付款账户")
                removed.add(right["id"])
        seen = set()
        for e in group:
            if e["id"] in removed:
                continue
            choices = [p for _, p in candidates[e["id"]] if p["id"] in seen]
            if choices and len(e["sources"]) == 1:
                e.update(
                    group="suspect",
                    reason="日期和金额相同，凭证不足以确认是同一笔",
                    action="link" if len(choices) == 1 else "create",
                )
                if len(choices) == 1:
                    e["related_id"] = choices[0]["id"]
            seen.add(e["id"])
    return [entry for entry in entries if entry["id"] not in removed]


def _classify(connection, book, entries):
    taxonomy = json.loads(book["categories_json"])
    tags = set(json.loads(book["tags_json"]))
    cache = {}
    for e in entries:
        if e["group"] == "ignored":
            continue
        rec, raw = e["record"], e["_raw"]
        key = fingerprint(
            rec["type"],
            rec["title"],
            rec["merchant"],
            rec["note"],
            raw.get("category_id"),
            raw.get("additional_category_ids"),
        )
        if key not in cache:
            primary, extra, _ = receipt_categories(
                connection,
                book["id"],
                taxonomy,
                {**raw, "title": rec["title"], "merchant": rec["merchant"]},
                rec["type"],
            )
            inferred = (
                suggested_tags(taxonomy, tags, [primary, *extra], rec["title"], rec["merchant"], rec["note"])
                if rec["type"] == "expense"
                else []
            )
            cache[key] = (primary, extra, inferred)
        rec["category_id"], rec["additional_category_ids"], inferred = cache[key]
        rec["tags"] = list(
            dict.fromkeys(
                t for t in [*(raw.get("tags") or []), *inferred] if isinstance(t, str) and t in tags
            )
        )


def _compare(a, b, linked=False):
    if a["currency"] != b["currency"]:
        return 0, ""
    keys = [
        ("type", "类型"),
        ("amount", "金额"),
        ("date", "日期"),
        ("account_id", "账户"),
        ("to_account_id", "转入账户"),
    ]
    diffs = [
        name
        for key, name in keys
        if a.get(key) != b.get(key) and (key not in ("account_id", "to_account_id") or a.get(key))
    ]
    shop, close = _merchant(a, b), _near(a, b)
    same_account = bool(a["account_id"]) and a["account_id"] == b["account_id"]
    if linked:
        return (
            (95, "原凭证对应账目的" + "、".join(diffs) + "有差异")
            if diffs
            else (100, "这条流水已在此前批次入账")
        )
    if "类型" in diffs and {a["type"], b["type"]} == {"expense", "refund"}:
        return 0, ""
    if not diffs:
        if (shop and (same_account or close)) or (close and same_account and not (_labels(a) and _labels(b))):
            if _minute(a) is not None and _minute(b) is not None and not close:
                return 0, ""
            if close:
                return 85, "金额、时间与交易信息一致"
            return 65, "商户、日期和金额相同，缺少精确交易时间"
        if close or shop or (same_account and (_minute(a) is None or _minute(b) is None)):
            return 55, "找到同日同额流水，请核对是否重复"
    if shop and (close or ("金额" not in diffs and "日期" not in diffs and len(diffs) == 1)):
        return 75, "账本中的" + "、".join(diffs) + "与账单有差异"
    if "金额" not in diffs and close and "日期" not in diffs and "类型" not in diffs:
        return 50, "同一时间有同额交易，请核对账户"
    return 0, ""


def _ledger_matches(connection, book_id, entries, options, allow_extras):
    ledger = {
        r["id"]: record_to_dict(r)
        for r in connection.execute(
            "SELECT * FROM records WHERE book_id=? ORDER BY date DESC,created_at DESC", (book_id,)
        )
    }
    links = {
        r["source_key"]: r["record_id"]
        for r in connection.execute(
            "SELECT source_key,record_id FROM statement_links WHERE book_id=?", (book_id,)
        )
    }
    sources = defaultdict(set)
    for key, rid in links.items():
        sources[rid].add(key)
    by_amount, by_time, refunds = defaultdict(list), defaultdict(list), defaultdict(list)
    for r in ledger.values():
        rday = _date(r["date"])
        by_amount[(rday, r["amount"])].append(r)
        if r["transaction_time"]:
            by_time[(rday, r["transaction_time"])].append(r)
        if r["type"] == "expense":
            refunds[(r["account_id"], r["currency"])].append(r)
    used, seen = set(), set()
    bank = options.get("account_id")
    adjustments = [
        dict(row)
        for row in connection.execute(
            "SELECT id,account_id,date,amount,reason FROM balance_adjustments WHERE book_id=?", (book_id,)
        )
    ]
    # Exact source matches claim their own target before less reliable suggestions.
    for e in sorted(entries, key=lambda item: not any(key in links for key in item["_keys"])):
        if e["group"] == "ignored":
            continue
        row = e["record"]
        if not row["date"] or not row["amount"]:
            continue
        linked = {links[k] for k in e["_keys"] if k in links}
        choices = {rid: ledger[rid] for rid in linked if rid in ledger}
        if not choices:
            day = date.fromisoformat(row["date"]).toordinal()
            for ordinal in range(max(1, day - 1), min(day + 1, date.max.toordinal()) + 1):
                d = date.fromordinal(ordinal).isoformat()
                rows = by_amount[(d, row["amount"])]
                if d == row["date"]:
                    rows = rows + by_time[(d, row.get("transaction_time"))]
                for r in rows[:250]:
                    choices[r["id"]] = r
                if len(rows) > 250:
                    e.update(group="suspect", reason="相似流水过多，请手动核对")
        ratings = []
        references = {k.rsplit(".", 1)[0] for k in e["_keys"] if k.startswith("event.")}
        for rid, r in choices.items():
            if rid not in linked and any(key.rsplit(".", 1)[0] in references for key in sources[rid]):
                # Explicitly different order IDs on the same rail defeat time/amount similarity.
                continue
            score, msg = _compare(row, {**r, "date": _date(r["date"])}, rid in linked)
            if score:
                ratings.append((score, msg, r))
        ratings.sort(key=lambda item: item[0], reverse=True)
        if ratings:
            score, msg, r = ratings[0]
            related = [x for x in ratings if x[0] == score]
            # Only one record can correspond to this statement line. Other ties remain visible as possible extras.
            seen.add(r["id"])
            e["target"] = r
            if len(ratings) > 1:
                e["alternatives"] = [item[2] for item in ratings[1:10]]
            if len(related) > 1 or r["id"] in used or len(linked) > 1:
                e.update(group="suspect", action="link", reason="同额或重复的账目不止一笔，请选择对应流水")
            elif score in (100, 85) and (score == 100 or e["group"] == "new"):
                e.update(group="matched", action="link", reason=msg)
                used.add(r["id"])
            elif score in (75, 95) and not (r.get("fund_flow") or r.get("advance_id")):
                e.update(group="correction", action="replace", reason=msg)
            else:
                e.update(group="suspect", action="link", reason=msg)
            continue
        if row["type"] == "refund" and row["account_id"]:
            original = [
                p
                for p in refunds[(row["account_id"], row["currency"])]
                if p["date"][:10] <= row["date"] and p["amount"] == row["amount"] and _merchant(row, p)
            ]
            if len(original) == 1 and not any(p["refund_of"] == original[0]["id"] for p in ledger.values()):
                row["refund_of"] = original[0]["id"]
                e["reason"] = "已找到同账户、商户与金额的原支出"
        candidates = [
            a
            for a in adjustments
            if row["date"] <= a["date"] and movement(row, a["account_id"]) == statement_amount(a["amount"])
        ]
        if len(candidates) == 1 and row["type"] != "transfer":
            e.update(
                group="suspect",
                action="create",
                replaces_adjustment=candidates[0],
                reason="有同额的历史余额调整，补记时可同时冲回",
            )
    if allow_extras and bank and options.get("month"):
        posted = posting_dates(connection, book_id)
        for rid, row in ledger.items():
            effective = posted.get((rid, bank), row["date"])
            if (
                rid in seen
                or not movement(row, bank)
                or effective[:7] != options["month"]
                or row.get("fund_flow")
                or row.get("advance_id")
            ):
                continue
            entries.append(
                dict(
                    id=fingerprint("extra", rid)[:24],
                    group="extra",
                    record=row,
                    target=row,
                    sources=[],
                    action="dismiss",
                    _keys=[],
                    reason="仅在账本中找到，可能是跨期或重复记账",
                )
            )


def match_rows(connection, book, accounts, rows, options, *, allow_extras=False):
    entries = _cross_channel(_source_groups([_entry(r, book, accounts, options) for r in rows]))
    _classify(connection, book, entries)
    _ledger_matches(connection, book["id"], entries, options, allow_extras)
    entry_ids = {row["id"] for row in entries}
    for e in entries:
        raw = e.pop("_raw", {})
        e["_balance"] = raw.get("balance")
        if e.get("related_id") and e["related_id"] not in entry_ids:
            e.pop("related_id")
            e.update(group="suspect", action="create")
    return entries
