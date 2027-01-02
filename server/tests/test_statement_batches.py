"""Integration tests for the complete import, decision and reversal transaction."""

import json
import time

from .conftest import expense_payload, make_account, make_book

HEADER = "交易时间,交易对方,商品,收/支,金额(元),支付方式,交易状态,交易单号\n"
ROW = "2026-12-15 10:21:22,星光超市,面包,支出,8.01,交通银行储蓄卡,支付成功,WX012345678901\n"
BANK = "交易日期,交易时间,摘要,支出金额,余额,交易流水号\n2026-12-15,10:21:22,微信支付-星光超市,8.01,91.99,000912110011\n"


def ledger(client, opening="100"):
    book = make_book(client)
    path = "/api/books/" + book["id"]
    bank = make_account(client, book["id"], "交通银行", type="bank", opening_balance=opening)
    return path, bank["id"]


def poll(client, path, batch):
    for _ in range(300):
        if batch["status"] not in ("queued", "processing"):
            return batch
        time.sleep(0.025)
        batch = client.get(path + "/batches/" + batch["id"]).json()
    raise AssertionError("batch did not finish")


def upload(client, path, files=None, **options):
    files = files or [("微信支付账单.csv", HEADER + ROW)]
    response = client.post(
        path + "/batches",
        files=[("files", (name, text.encode() if isinstance(text, str) else text)) for name, text in files],
        data={"options": json.dumps({"mode": "batch", "use_ai": False, **options})},
    )
    assert response.status_code == 200, response.text
    return poll(client, path, response.json())


def decide(batch):
    return [
        {"id": e["id"], "action": e["action"]}
        for e in batch["entries"]
        if not e.get("applied") and e["group"] in ("new", "matched")
    ]


def apply(client, path, batch, op="commit", **kw):
    if op in ("commit", "preview"):
        kw.setdefault("decisions", decide(batch))
    result = client.post(
        path + "/batches/" + batch["id"] + "/" + op, json={"revision": batch["revision"], **kw}
    )
    assert result.status_code == 200, result.text
    return result.json()


def current(client, path, aid):
    return next(a for a in client.get(path + "/accounts").json() if a["id"] == aid)


def records(client, path):
    return client.get(path + "/records").json()


def test_statement_preview_repeat_and_undo(client):
    path, aid = ledger(client)
    batch = upload(
        client, path, mode="reconcile", account_id=aid, month="2026-12", opening="100.00", closing="91.99"
    )
    assert batch["status"] == "ready", batch["warnings"]
    assert len(batch["entries"]) == 1 and batch["entries"][0]["group"] == "new"
    assert batch["entries"][0]["record"]["transaction_time"] == "10:21"
    trial = apply(client, path, batch, "preview")
    assert trial["balance"]["projected"] == "91.99"
    assert trial["balance"]["gap"] == "-8.01" and trial["balance"]["difference"] == "0.00"
    assert not records(client, path)
    saved = apply(client, path, batch)
    assert saved["status"] == "done" and saved["can_undo"]
    assert saved["balance"]["gap"] == "0.00"
    assert apply(client, path, batch)["revision"] == saved["revision"]
    assert current(client, path, aid)["balance"] == "91.99"
    repeated = upload(client, path, [("另存为.csv", HEADER + ROW)])
    assert repeated["entries"][0]["group"] == "matched"
    assert len(records(client, path)) == 1
    assert apply(client, path, saved, "undo")["status"] == "undone"
    assert current(client, path, aid)["balance"] == "100.00"
    assert not records(client, path)


def test_overlapping_bank_and_wallet_corroborate_once(client):
    path, aid = ledger(client)
    batch = upload(
        client,
        path,
        [("微信支付.csv", HEADER + ROW), ("交通银行.csv", BANK)],
        account_id=aid,
        month="2026-12",
        mode="reconcile",
    )
    assert batch["status"] == "ready", batch["warnings"]
    (entry,) = batch["entries"]
    assert len(entry["sources"]) == 2
    assert entry["record"]["account_id"] == aid
    apply(client, path, batch)
    assert current(client, path, aid)["balance"] == "91.99"


def test_two_real_orders_same_minute_same_price_stay_separate(client):
    path, aid = ledger(client)
    batch = upload(client, path, [("微信支付.csv", HEADER + ROW + ROW.replace("901", "902"))])
    assert len(decide(batch)) == 2
    apply(client, path, batch)
    assert len(records(client, path)) == 2
    again = upload(client, path, [("微信支付.csv", HEADER + ROW.replace("901", "902") + ROW)])
    assert {e["group"] for e in again["entries"]} == {"matched"}
    assert len({e["target"]["id"] for e in again["entries"]}) == 2


def test_changed_target_aborts_all_and_foreign_book_cannot_act(client):
    path, aid = ledger(client)
    batch = upload(client, path)
    saved = apply(client, path, batch)
    rid = records(client, path)[0]["id"]
    other, oid = ledger(client)
    assert client.get(other + "/batches/" + batch["id"]).status_code == 404
    assert client.patch(path + "/records/" + rid, json={"note": "自己修改过"}).is_success
    response = client.post(path + "/batches/" + batch["id"] + "/undo", json={"revision": saved["revision"]})
    assert response.status_code == 409
    assert records(client, path)[0]["note"] == "自己修改过"
    other_batch = upload(client, other)
    forged = [{"id": other_batch["entries"][0]["id"], "action": "link", "target_id": rid}]
    response = client.post(
        other + "/batches/" + other_batch["id"] + "/commit",
        json={"revision": other_batch["revision"], "decisions": forged},
    )
    assert response.status_code in (400, 409, 422)
    assert not records(client, other)


def test_anchor_protects_current_balance_and_applies_only_on_confirmation(client):
    path, aid = ledger(client)
    batch = upload(
        client,
        path,
        mode="reconcile",
        account_id=aid,
        month="2026-12",
        anchor_date="2026-12-31",
        closing="100",
    )
    assert current(client, path, aid)["anchor_date"] is None
    assert apply(client, path, batch, "preview")["balance"]["projected"] == "100.00"
    saved = apply(client, path, batch)
    assert len(records(client, path)) == 1
    assert current(client, path, aid)["anchor_balance"] == "100.00"
    assert current(client, path, aid)["balance"] == "100.00"
    apply(client, path, saved, "undo")
    assert current(client, path, aid)["anchor_date"] is None


def test_account_baseline_includes_transfers_and_can_be_cleared(client):
    path, aid = ledger(client)
    end = make_account(client, path.split("/")[-1], "零钱", type="wallet")["id"]
    transfer = expense_payload(aid, date="2026-12-15", type="transfer", to_account_id=end)
    assert client.post(path + "/records", json=transfer).is_success
    url = path + "/accounts/" + aid
    response = client.patch(url, json={"anchor_date": "2026-12-15", "anchor_balance": None})
    assert response.json()["anchor_balance"] == "80.00"
    assert client.post(path + "/records", json=expense_payload(aid, date="2026-12-15")).is_success
    assert current(client, path, aid)["balance"] == "80.00"
    assert client.post(path + "/records", json=expense_payload(aid, date="2026-12-16")).is_success
    assert current(client, path, aid)["balance"] == "60.00"
    assert client.patch(url, json={"anchor_date": None}).json()["balance"] == "40.00"


def test_unknown_one_cent_requires_separate_choice_and_does_not_enter_expenses(client):
    path, aid = ledger(client, "100.01")
    batch = upload(
        client,
        path,
        [("交通银行.csv", BANK)],
        month="2026-12",
        mode="reconcile",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    assert not batch["balance"]["can_adjust"]
    assert batch["balance"]["opening_difference"] == "-0.01"
    saved = apply(client, path, batch)
    assert saved["balance"]["difference"] == "-0.01"
    assert saved["balance"]["can_adjust"]
    assert len(records(client, path)) == 1
    adjusted = apply(client, path, saved, "adjust", type="adjustment", reason="历史差额")
    assert current(client, path, aid)["balance"] == "91.99"
    assert len(records(client, path)) == 1
    assert not adjusted["balance"]["can_adjust"]
    apply(client, path, adjusted, "undo")
    assert not records(client, path)
    assert current(client, path, aid)["balance"] == "100.01"


def test_missing_closing_cannot_trigger_a_fictitious_fix(client):
    path, aid = ledger(client)
    batch = upload(client, path, mode="reconcile", account_id=aid, month="2026-12")
    done = apply(client, path, batch)
    assert done["balance"].get("difference") is None and not done["balance"]["complete"]
    response = client.post(
        path + "/batches/" + batch["id"] + "/adjust",
        json={"revision": done["revision"], "type": "adjustment", "reason": "不可调平"},
    )
    assert response.status_code in (400, 409)
    assert current(client, path, aid)["balance"] == "91.99"


def test_partial_preview_duplicate_commands_and_more_edits_are_atomic(client):
    path, aid = ledger(client)
    second = ROW.replace("901", "902").replace("10:21", "15:27").replace("8.01", "6.02")
    batch = upload(client, path, [("微信支付.csv", HEADER + ROW + second)])
    url = path + "/batches/" + batch["id"]
    ops = decide(batch)
    assert len(ops) == 2
    for bad in ([ops[0], ops[0]], [ops[0], dict(ops[1], record={"amount": "not a number"})]):
        assert (
            client.post(url + "/commit", json={"revision": batch["revision"], "decisions": bad}).status_code
            == 400
        )
        assert not records(client, path)
    first = apply(client, path, batch, decisions=ops[:1])
    assert first["pending"] == first["applied"] == 1
    assert client.delete(url).status_code == 409
    assert (
        client.post(url + "/commit", json={"revision": batch["revision"], "decisions": ops}).status_code
        == 409
    )
    final = apply(client, path, first)
    assert len(records(client, path)) == 2
    apply(client, path, final, "undo")
    assert not records(client, path)


def test_matching_header_mapping_is_scoped_by_book(client):
    path, aid = ledger(client)
    name = "特殊.csv"
    data = "自制报表\n业务日,用途,数字,币种\n2026-12-31,早餐,-12.00,CNY"
    batch = upload(client, path, [(name, data)])
    (mapping,) = batch["mappings"]
    url = path + "/batches/" + batch["id"]
    loaded = client.post(
        url + "/retry",
        json={"mappings": {mapping["key"]: {"date": 0, "title": 1, "amount": 2, "currency": 3}}},
    )
    fixed = poll(client, path, loaded.json())
    assert fixed["entries"][0]["record"]["amount"] == "12.00"
    assert not fixed["mappings"]
    assert not upload(client, path, [(name, data)])["mappings"]
    other, _ = ledger(client)
    assert upload(client, other, [(name, data)])["mappings"]


def test_match_partial_bank_refund_from_prior_month(client):
    path, aid = ledger(client)
    paid = client.post(
        path + "/records",
        json=expense_payload(aid, title="面包", merchant="星光超市", date="2026-11-29", amount="8.01"),
    ).json()
    refund = ROW.replace("支出", "收入").replace("面包", "面包退款").replace("支付成功", "退款成功")
    batch = upload(client, path, [("微信支付.csv", HEADER + refund)])
    (entry,) = batch["entries"]
    assert entry["record"]["type"] == "refund" and entry["record"]["refund_of"] == paid["id"]
    apply(client, path, batch)
    assert current(client, path, aid)["balance"] == "100.00"


def test_explicit_new_credit_uses_standard_limit_and_undo_removes_only_unused_created_card(client):
    path, aid = ledger(client)
    data = HEADER + ROW.replace("交通银行储蓄卡", "招商银行信用卡(1234)")
    batch = upload(client, path, [("微信支付.csv", data)])
    (entry,) = batch["entries"]
    assert entry["suggestion"]["type"] == "credit"
    decision = dict(id=entry["id"], action="create", create_account=True)
    apply(client, path, batch, "preview", decisions=[decision])
    assert not any(a["type"] == "credit" for a in client.get(path + "/accounts").json())
    done = apply(client, path, batch, decisions=[decision])
    (bank,) = [a for a in client.get(path + "/accounts").json() if a["type"] == "credit"]
    assert bank["credit_limit"] == "10000.00" and bank["balance"] == "-8.01"
    apply(client, path, done, "undo")
    assert not any(a["type"] == "credit" for a in client.get(path + "/accounts").json())


def test_late_real_charge_replaces_adjustment_and_both_can_be_undone(client):
    path, aid = ledger(client, "100.01")
    initial = upload(
        client,
        path,
        [("交通银行.csv", BANK)],
        month="2026-12",
        mode="reconcile",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    saved = apply(client, path, initial)
    adjusted = apply(client, path, saved, "adjust", type="adjustment", reason="差额暂存")
    real = upload(
        client,
        path,
        [
            (
                "微信支付.csv",
                HEADER + ROW.replace("8.01", "0.01").replace("901", "951").replace("10:21", "13:01"),
            )
        ],
    )
    (row,) = real["entries"]
    assert row["replaces_adjustment"]["amount"] == "-0.01"
    posted = apply(
        client, path, real, decisions=[dict(id=row["id"], action="create", replace_adjustment=True)]
    )
    assert len(records(client, path)) == 2 and current(client, path, aid)["balance"] == "91.99"
    assert (
        client.post(
            path + "/batches/" + adjusted["id"] + "/undo", json={"revision": adjusted["revision"]}
        ).status_code
        == 409
    )
    apply(client, path, posted, "undo")
    assert len(records(client, path)) == 1 and current(client, path, aid)["balance"] == "91.99"
    apply(client, path, adjusted, "undo")
    assert current(client, path, aid)["balance"] == "100.01"


def test_correction_preserves_personal_notes_and_is_reversible(client):
    path, aid = ledger(client)
    manual = expense_payload(
        aid,
        title="面包",
        merchant="星光超市",
        amount="8.10",
        date="2026-12-15",
        transaction_time="10:21",
        note="手写备注",
        category_id="food",
    )
    assert client.post(path + "/records", json=manual).is_success
    before = records(client, path)
    batch = upload(client, path)
    (e,) = batch["entries"]
    assert e["group"] == "correction" and not decide(batch)
    final = apply(client, path, batch, decisions=[dict(id=e["id"], action="replace", record=e["record"])])
    (item,) = records(client, path)
    assert item["id"] == before[0]["id"] and item["note"] == "手写备注" and item["amount"] == "8.01"
    apply(client, path, final, "undo")
    assert records(client, path) == before


def test_posted_date_does_not_rewrite_transaction_and_other_accounts_are_not_extra(client):
    path, aid = ledger(client)
    other = make_account(client, path.split("/")[-1], "其他", type="bank")["id"]
    client.post(path + "/records", json=expense_payload(other, date="2026-12-04"))
    data = "交易日期,入账日期,摘要,支出金额,余额\n2026-11-30,2026-12-01,咖啡,8.01,91.99\n"
    batch = upload(
        client,
        path,
        [("银行.csv", data)],
        month="2026-12",
        mode="reconcile",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    (row,) = batch["entries"]
    assert row["posted_date"] == "2026-12-01" and row["record"]["date"] == "2026-11-30"
    assert row["group"] == "new"
    posted = apply(client, path, batch)
    assert posted["balance"]["ledger_opening"] == "100.00"
    assert posted["balance"]["ledger_closing"] == "91.99"
    assert any(r["date"] == "2026-11-30" for r in records(client, path))


def test_users_can_choose_an_explicit_income_or_loss_not_an_invisible_entry(client):
    path, aid = ledger(client, "99.99")
    batch = upload(
        client,
        path,
        [("交通银行.csv", BANK)],
        month="2026-12",
        mode="reconcile",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    saved = apply(client, path, batch)
    invalid = {"revision": saved["revision"], "type": "expense", "reason": "方向反了"}
    assert client.post(path + "/batches/" + batch["id"] + "/adjust", json=invalid).status_code == 400
    fixed = apply(client, path, saved, "adjust", type="income", reason="意外获得")
    assert current(client, path, aid)["balance"] == "91.99"
    assert [(r["type"], r["amount"]) for r in records(client, path) if r["type"] == "income"] == [
        ("income", "0.01")
    ]
    apply(client, path, fixed, "undo")
    assert not records(client, path)


def test_explicit_ignored_non_payments_have_no_ledger_effect(client):
    path, aid = ledger(client)
    failed = ROW.replace("支付成功", "交易关闭").replace("901", "903")
    batch = upload(client, path, [("微信账单.csv", HEADER + failed + ROW)])
    assert [e["group"] for e in batch["entries"]] == ["ignored", "new"]
    assert len(decide(batch)) == 1
    assert apply(client, path, batch)["status"] == "done"
    assert current(client, path, aid)["balance"] == "91.99"


def test_unexplained_totals_cannot_be_patched_over(client):
    path, aid = ledger(client)
    data = "交易日期,交易时间,摘要,支出金额,余额,交易流水号\n2026-12-15,10:21:22,便利店,8.01,91.99,000912110011\n"
    batch = upload(
        client,
        path,
        [("交通银行.csv", data)],
        month="2026-12",
        mode="reconcile",
        account_id=aid,
        opening="100",
        closing="90.00",
    )
    assert not batch["balance"]["complete"]
    assert "不符" in " ".join(batch["warnings"]) or "不一致" in " ".join(batch["warnings"])
    saved = apply(client, path, batch)
    assert not saved["balance"]["can_adjust"]


def test_running_balances_in_reverse_order_locate_first_gap(client):
    path, aid = ledger(client)
    manual = expense_payload(aid, title="热饮", amount="3.15", date="2026-12-03", transaction_time="10:22")
    client.post(path + "/records", json=manual)
    data = (
        "账单月份：2026年12月\n交易日期,交易时间,摘要,支出金额,余额,交易流水号\n"
        "2026-12-09,10:21:22,便利店,8.01,88.84,000912110011\n"
        "2026-12-03,10:22:37,热饮,3.15,96.85,000912110010\n"
    )
    batch = upload(client, path, [("银行.csv", data)], month="2026-12", mode="reconcile", account_id=aid)
    state = batch["balance"]
    assert state["opening"] == "100.00" and state["closing"] == "88.84"
    assert "12-09" in state["first_gap"] and "8.01" in state["first_gap"]
    trial = apply(client, path, batch, "preview")
    assert trial["balance"]["difference"] == "0.00"
    assert len(records(client, path)) == 1


def test_amount_and_order_not_enough_for_automatic_dedup(client):
    path, aid = ledger(client)
    unknown = "交易日期,摘要,支出金额,余额,交易流水号\n2026-12-15,快捷消费,8.01,91.99,000912110011\n"
    batch = upload(client, path, [("微信支付.csv", HEADER + ROW), ("银行.csv", unknown)], account_id=aid)
    assert sorted(e["group"] for e in batch["entries"]) == ["new", "suspect"]
    first, second = batch["entries"]
    assert second["related_id"] == first["id"]
    apply(
        client,
        path,
        batch,
        decisions=[{"id": second["id"], "action": "link"}, {"id": first["id"], "action": "create"}],
    )
    assert len(records(client, path)) == 1


def test_two_sides_of_a_repayment_become_a_transfer(client):
    path, aid = ledger(client)
    dst = make_account(client, path.split("/")[-1], "招商银行信用卡", type="credit", opening_balance="-80")[
        "id"
    ]
    outgoing = ROW.replace("面包", "信用卡还款")
    incoming = (
        ROW.replace("面包", "信用卡还款").replace("支出", "收入").replace("交通银行储蓄卡", "招商银行信用卡")
    )
    batch = upload(client, path, [("转出.csv", HEADER + outgoing), ("转入.csv", HEADER + incoming)])
    (e,) = batch["entries"]
    assert e["group"] == "new" and e["record"]["type"] == "transfer"
    assert (e["record"]["account_id"], e["record"]["to_account_id"]) == (aid, dst)
    apply(client, path, batch)
    assert current(client, path, aid)["balance"] == "91.99"
    assert current(client, path, dst)["balance"] == "-71.99"
    assert len(records(client, path)) == 1


def test_simple_unknown_and_failed_files_never_masquerade_as_complete(client):
    path, aid = ledger(client)
    batch = upload(
        client,
        path,
        [("银行.csv", BANK), ("未读.png", b"synthetic")],
        account_id=aid,
        month="2026-12",
        mode="reconcile",
        opening="100",
        closing="91.99",
    )
    assert batch["status"] == "partial"
    assert not batch["balance"]["complete"]
    assert "AI" in " ".join(batch["warnings"])
    partial = apply(client, path, batch)
    assert partial["status"] == "partial"
    assert not partial["balance"]["can_adjust"]
    apply(client, path, partial, "undo")
    assert not records(client, path)


def test_pending_import_rejects_a_newer_duplicate_and_can_recheck(client):
    path, aid = ledger(client)
    a, b = upload(client, path), upload(client, path)
    apply(client, path, a)
    url = path + "/batches/" + b["id"]
    assert (
        client.post(url + "/commit", json={"revision": b["revision"], "decisions": decide(b)}).status_code
        == 409
    )
    b = poll(client, path, client.post(url + "/retry", json={}).json())
    assert b["entries"][0]["group"] == "matched"
    apply(client, path, b)
    assert len(records(client, path)) == 1


def test_distinct_order_in_later_export_cannot_attach_to_same_channel_twin(client):
    path, aid = ledger(client)
    original = upload(client, path)
    apply(client, path, original)
    later = upload(client, path, [("微信支付账单.csv", HEADER + ROW.replace("901", "903"))])
    (entry,) = later["entries"]
    assert entry["group"] == "new" and not entry.get("target")
    apply(client, path, later)
    assert len(records(client, path)) == 2


def test_same_file_names_can_be_distinct_sources(client):
    path, aid = ledger(client)
    batch = upload(client, path, [("流水.csv", HEADER + ROW), ("流水.csv", BANK)], account_id=aid)
    (entry,) = batch["entries"]
    assert len(entry["sources"]) == 2
    apply(client, path, batch)
    assert len(records(client, path)) == 1


def test_removing_a_claimed_record_never_loses_the_undo_of_a_repeated_import(client):
    path, aid = ledger(client)
    original = apply(client, path, upload(client, path))
    related = apply(client, path, upload(client, path))
    response = client.post(
        path + "/batches/" + original["id"] + "/undo", json={"revision": original["revision"]}
    )
    assert response.status_code == 409
    assert len(records(client, path)) == 1
    apply(client, path, related, "undo")
    apply(client, path, original, "undo")
    assert not records(client, path)


def test_currency_and_account_are_not_taken_from_an_unrelated_provider(client):
    path, aid = ledger(client)
    card = make_account(client, path.split("/")[-1], "招商银行信用卡", type="credit", credit_limit="10000")[
        "id"
    ]
    other = HEADER + ROW.replace("交通银行储蓄卡", "招商银行信用卡")
    batch = upload(
        client,
        path,
        [("微信支付.csv", other), ("交通银行.csv", BANK)],
        mode="reconcile",
        month="2026-12",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    assert len(batch["entries"]) == 2
    assert any(r["record"]["account_id"] == card and r["group"] == "suspect" for r in batch["entries"])
    assert all(len(e["sources"]) == 1 for e in batch["entries"])


def test_decimal_guess_guard_allows_only_known_money_units(client):
    path, aid = ledger(client)
    for value in ["1e100000", "-Infinity", "NaN", "1.000000001"]:
        response = client.post(
            path + "/batches",
            files={"files": ("银行.csv", BANK.encode())},
            data={
                "options": json.dumps(dict(mode="reconcile", account_id=aid, opening=value, month="2026-12"))
            },
        )
        assert response.status_code == 400


def test_cancellation_cleans_only_its_own_images_and_expired_originals(client):
    from server.config import get_data_dir
    from server.tests.conftest import PNG
    import os

    path, aid = ledger(client)
    image_dir = get_data_dir() / "images" / path.split("/")[-1]
    image_dir.mkdir(parents=True, exist_ok=True)
    kept = image_dir / "existing.png"
    kept.write_bytes(PNG)
    existing = "/api/files/" + path.split("/")[-1] + "/existing.png"
    batch = upload(client, path, [("图片.png", PNG), ("银行.csv", BANK)], images=[existing])
    assert len(list(image_dir.glob("*"))) == 2
    target = path + "/batches/" + batch["id"]
    assert client.delete(target).is_success
    assert list(image_dir.iterdir()) == [kept] and kept.exists()
    assert client.get(target).status_code == 404
    other = upload(client, path)
    parent = get_data_dir() / "statements" / path.split("/")[-1] / other["id"]
    os.utime(parent, (1, 1))
    refused = client.post(path + "/batches/" + other["id"] + "/retry", json={})
    assert refused.status_code == 400 and not parent.exists()
    assert apply(client, path, other)["status"] == "done"


def test_ledger_only_record_can_be_retained_without_approving_partial_balance(client):
    path, aid = ledger(client)
    client.post(path + "/records", json=expense_payload(aid, date="2026-12-07", title="仅账本存在"))
    data = "账单月份：2026年12月\n交易日期,摘要,支出金额,交易流水号\n2026-12-15,咖啡店,8.01,000912110011\n"
    draft = upload(client, path, [("交通银行.csv", data)], account_id=aid, month="2026-12", mode="reconcile")
    assert {r["group"] for r in draft["entries"]} == {"new", "extra"}
    extra = next(row for row in draft["entries"] if row["group"] == "extra")
    done = apply(client, path, draft, decisions=decide(draft) + [dict(id=extra["id"], action="dismiss")])
    assert len(records(client, path)) == 2 and done["status"] == "done" and not done["balance"]["can_adjust"]


def test_duplicate_unmatched_ledger_rows_are_exposed_for_manual_review(client):
    path, aid = ledger(client)
    for _ in range(2):
        client.post(
            path + "/records",
            json=expense_payload(
                aid,
                title="面包",
                merchant="星光超市",
                date="2026-12-15",
                amount="8.01",
                transaction_time="10:21",
            ),
        )
    batch = upload(
        client,
        path,
        [("银行.csv", BANK)],
        mode="reconcile",
        month="2026-12",
        account_id=aid,
        opening="100",
        closing="91.99",
    )
    assert len([e for e in batch["entries"] if e["group"] == "suspect"]) == 1
    assert len([e for e in batch["entries"] if e["group"] == "extra"]) == 1
    assert not decide(batch)


def test_untrusted_record_identity_cannot_override_ledger_keys(client):
    path, aid = ledger(client)
    batch = upload(client, path)
    bad = decide(batch)[0]
    bad["record"] = {**batch["entries"][0]["record"], "source_id": "invented", "id": "invented"}
    result = apply(client, path, batch, decisions=[bad])
    assert result["status"] == "done"
    (entry,) = records(client, path)
    assert entry["id"] != "invented" and entry["source_id"] != "invented"


def test_phone_heic_photo_decodes_before_vision():
    import io
    from PIL import Image
    import pillow_heif
    from server.batch_vision import _read_image

    frame = pillow_heif.from_pillow(Image.new("RGB", (256, 380), "white"))
    output = io.BytesIO()
    frame.save(output)
    with _read_image(output.getvalue()) as screen:
        assert screen.size == (256, 380)
        assert screen.getpixel((10, 10))[0] > 240
