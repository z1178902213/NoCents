"""Closed-period evidence and trial balances. Monetary values stay in Decimal."""

from __future__ import annotations

import calendar
from datetime import date, timedelta

from .account_balances import account_totals, statement_amount
from .money import money_text


def period(month):
    try:
        first = date.fromisoformat(month + "-01")
        if first.year < 2 or len(month) != 7:
            raise ValueError
    except (ValueError, TypeError):
        raise ValueError("请选择有效账期") from None
    return first, first.replace(day=calendar.monthrange(first.year, first.month)[1])


def _running_balances(source, proof, account):
    """Infer endpoints only from a coherent running balance, never from the ledger being checked."""
    if source.get("partial"):
        return {}
    rows = [r for r in source.get("rows", []) if r.get("type") != "ignore"]
    if not rows or not all(
        r.get("balance") not in (None, "")
        and r.get("direction") in ("in", "out")
        and r.get("amount")
        and not r.get("uncertain")
        and (r.get("currency") or account.get("currency")) == account.get("currency")
        and proof["start"] <= (r.get("posted_date") or r.get("date") or "") <= proof["end"]
        for r in rows
    ):
        return {}

    def order(row):
        return row.get("posted_date") or row["date"], row.get("date") or "", row.get("transaction_time") or ""

    def delta(row):
        return statement_amount(row["amount"]) * (1 if row["direction"] == "in" else -1)

    results = []
    for sequence in (rows, rows[::-1]):
        if any(order(a) > order(b) for a, b in zip(sequence, sequence[1:])):
            continue
        opening = statement_amount(sequence[0]["balance"]) - delta(sequence[0])
        value = opening
        for row in sequence:
            value += delta(row)
            if value != statement_amount(row["balance"]):
                break
        else:
            results.append({"opening": money_text(opening), "closing": money_text(value)})
    if results and all(values == results[0] for values in results):
        return results[0]
    return {}


def _check_totals(source, proof, account):
    rows = [r for r in source.get("rows", []) if r.get("type") != "ignore"]
    if not rows or not proof.get("opening") or not proof.get("closing"):
        return
    if not all(
        r.get("direction") in ("in", "out")
        and r.get("amount")
        and (r.get("currency") or account.get("currency")) == account.get("currency")
        and proof["start"] <= (r.get("posted_date") or r.get("date") or "") <= proof["end"]
        for r in rows
    ):
        proof["limits"].append("部分流水的方向、账期或币种待核对")
        return
    total = statement_amount(proof["opening"]) + sum(
        statement_amount(r["amount"]) * (1 if r["direction"] == "in" else -1) for r in rows
    )
    if total != statement_amount(proof["closing"]):
        proof["limits"].append("账单流水合计与期初、期末余额不符，请检查是否缺行或余额填错")


def evidence(options, statements, account, warnings):
    if not account or not options.get("month") or options["mode"] != "reconcile":
        return None
    first, last = period(options["month"])
    proof = {"start": first.isoformat(), "end": last.isoformat(), "limits": []}
    # Wallet exports only prove their own channel, not a linked bank's whole month.
    account = dict(account)
    bank = account["type"] in ("bank", "credit")
    eligible = []
    for source in statements:
        channel = source.get("channel") or ""
        if bank and any(c in channel for c in ("微信", "财付通", "支付宝")):
            continue
        if (
            source.get("period_start")
            and source["period_start"] != proof["start"]
            or (source.get("period_end") and source["period_end"] != proof["end"])
        ):
            proof["limits"].append("文件账期与所选月份不同")
            continue
        eligible.append(source)
    proof["coverage"] = (
        bool(eligible)
        and not proof["limits"]
        and any(
            source.get("period_start") == proof["start"] and source.get("period_end") == proof["end"]
            for source in eligible
        )
    )
    if not eligible:
        proof["limits"].append("当前凭证不能证明所选账户整月的余额")
    inferred = _running_balances(eligible[0], proof, account) if len(eligible) == 1 else {}
    estimated = []
    for key, label in (("opening", "期初"), ("closing", "期末")):
        choices = {
            money_text(statement_amount(source[key]))
            for source in eligible
            if source.get(key) not in (None, "")
        }
        if inferred.get(key):
            if not choices and options.get(key) in (None, ""):
                estimated.append(label)
            choices.add(inferred[key])
        if options.get(key) not in (None, ""):
            proof[key] = money_text(statement_amount(options[key]))
            if choices and choices != {proof[key]}:
                proof["limits"].append(f"输入的{label}余额与账单不一致")
        elif len(choices) == 1:
            proof[key] = choices.pop()
        elif len(choices) > 1:
            proof["limits"].append(f"不同文件的{label}余额不一致")
    if estimated:
        warnings.append("、".join(estimated) + "余额由账单逐笔余额推算，请核对是否覆盖整个账期")
        if not (
            eligible[0].get("period_start") == proof["start"]
            and eligible[0].get("period_end") == proof["end"]
        ):
            proof["limits"].append("缺少完整起止日，请核对后填写账期余额")
    if len(eligible) == 1:
        _check_totals(eligible[0], proof, account)
    if not proof.get("closing"):
        proof["limits"].append("缺少期末余额，仅核对流水")
    if not proof.get("opening"):
        proof["limits"].append("缺少期初余额，无法验证完整账期")
    warnings.extend(proof["limits"])
    return proof


def _first_gap(opening_difference, pending):
    if opening_difference and statement_amount(opening_difference):
        return "期初余额相差 " + opening_difference

    def sort_key(e):
        return (
            e.get("posted_date") or e["record"]["date"],
            e["record"].get("transaction_time") or "",
            e["sources"][0]["row"] if e["sources"] else 0,
        )

    for item in sorted(pending, key=sort_key):
        if item["group"] in ("ignored", "matched"):
            continue
        day, minute, row = sort_key(item)
        if item.get("_balance") or item["group"] in ("new", "correction", "extra", "suspect"):
            location = f"第 {row} 行" if row else "账本"
            amount = item["record"]["amount"]
            if item["group"] == "correction" and item.get("target"):
                amount = item["target"]["amount"] + " → " + amount
            return " ".join(filter(None, (day, minute, location, "·", amount, item["reason"])))
    return None


def balance(connection, book_id, payload, *, previous=None):
    proof = payload.get("proof")
    if not proof:
        return None
    aid = payload["options"]["account_id"]
    account = connection.execute("SELECT * FROM accounts WHERE book_id=? AND id=?", (book_id, aid)).fetchone()
    if not account:
        return None
    before = (date.fromisoformat(proof["start"]) - timedelta(days=1)).isoformat()
    opening = account_totals(connection, book_id, [account], before)[aid]
    closing = account_totals(connection, book_id, [account], proof["end"])[aid]
    result = dict(
        account_id=aid,
        currency=account["currency"],
        opening=proof.get("opening"),
        closing=proof.get("closing"),
        ledger_opening=money_text(opening),
        ledger_closing=money_text(closing),
        projected=money_text(closing),
        gap=None,
        difference=None,
        opening_difference=None,
        complete=False,
        can_adjust=False,
    )
    if proof.get("closing"):
        result["difference"] = result["gap"] = money_text(statement_amount(proof["closing"]) - closing)
    if proof.get("opening"):
        result["opening_difference"] = money_text(statement_amount(proof["opening"]) - opening)
    pending = [e for e in payload["entries"] if not e.get("applied") and e["group"] != "ignored"]
    result["first_gap"] = _first_gap(result["opening_difference"], pending)
    limits = list(proof["limits"])
    if payload.get("partial") or payload.get("mappings"):
        limits.insert(0, "有未读取的行或文件，请先补齐")
    if any(e["group"] == "suspect" and not e.get("applied") for e in pending):
        limits.append("尚有存疑交易未处理")
    if payload.get("out_of_scope"):
        limits.append("部分交易属于其他账户、币种或月份")
    result["complete"] = not limits
    if previous is not None:
        for field in ("gap", "ledger_closing", "ledger_opening", "opening_difference", "first_gap"):
            result[field] = previous.get(field)
    if account["anchor_date"] and account["anchor_date"] >= proof["end"]:
        limits.append("账期已被日终基准覆盖，请先核对账户基准")
    if pending:
        limits.append("请先处理剩余流水，再核对差额")
    diff = result["difference"]
    if diff is not None and not statement_amount(diff):
        if not limits:
            limits.append("已核对至期末余额" if previous is None else "所选项目提交后期末余额一致")
    elif not limits and previous is None:
        result["can_adjust"] = True
    result["reason"] = "。".join(dict.fromkeys(limits)) or "仍有无法解释的差额，请先核对交易和账户余额"
    return result
