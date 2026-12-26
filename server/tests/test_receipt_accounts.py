import json

from server.ai import _candidate
from server.db import get_connection

from .conftest import PNG, expense_payload, make_account, make_book, wait_task
from .test_backend import configure_ai


def test_recognition_returns_review_only_hints_for_both_own_accounts(client, provider):
    book_id = make_book(client)["id"]
    base = f"/api/books/{book_id}"
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [
        expense_payload(None, account_text="招商信用卡", to_account_text="现金"),
        expense_payload("invented", type="transfer", account_text="招行信用卡（尾号 １２３４）",
                        to_account_text="支付宝余额"),
        expense_payload(None, merchant="招商信用卡", account_suggestion={"name": "招行", "type": "credit"}),
    ]})
    queued = client.post(f"{base}/recognize", files=[("files", ("receipt.png", PNG, "image/png"))]).json()
    task = wait_task(client, book_id, queued["id"])
    assert task["status"] == "done", task["error"]
    prompt = provider.requests[-1]["body"]["messages"][0]["content"][0]["text"]
    assert "account_text" in prompt and "to_account_text" in prompt
    first, transfer, no_evidence = task["result"]
    assert first["account_suggestion"] == {"type": "credit", "name": "招商银行信用卡"}
    assert "to_account_suggestion" not in first
    assert transfer["account_id"] is None and transfer["to_account_id"] is None
    assert {"account_id", "to_account_id"} <= set(transfer["uncertain"])
    assert transfer["account_suggestion"] == {"type": "credit", "name": "招商银行信用卡（1234）"}
    assert transfer["to_account_suggestion"] == {"type": "wallet", "name": "支付宝余额"}
    assert "account_suggestion" not in no_evidence
    assert "account_text" not in first
    assert client.get(f"{base}/tasks").json()[0]["result"] == task["result"]
    assert client.get(f"{base}/accounts").json() == []
    assert client.get(f"{base}/records").json() == []


def candidate(book_id, images=("test.png",), **overrides):
    task = {"id": "test", "book_id": book_id, "images_json": json.dumps(images)}
    raw = {**expense_payload(None), **overrides}
    with get_connection() as connection:
        return _candidate(connection, task, raw, 0)


def test_issuer_only_aliases_and_card_suffix_precedence(client):
    book_id = make_book(client)["id"]
    debit = make_account(client, book_id, "交通银行", type="bank")
    for text in ("交行", "发卡行：交通银行", "交通银行储蓄卡", "银行卡（交行借记卡）", "BOCOM储蓄卡（0012）"):
        row = candidate(book_id, account_text=text)
        assert row["account_id"] == debit["id"], text
        assert "account_suggestion" not in row
    credit = make_account(client, book_id, "交行信用卡（0012）", type="credit")
    second = make_account(client, book_id, "交行储蓄卡（4567）", type="bank")
    for text in ("交行", "交通银行储蓄卡", "交行储蓄卡（0012）", "交行尾号9999", "1234"):
        assert candidate(book_id, account_text=text)["account_id"] is None
    for text in ("尾号0012", "银行卡****0012", "交通银行（００１２）", "交行贷记卡", "BOCOM信用卡", "（0012）", "信用卡（0012）"):
        assert candidate(book_id, account_text=text)["account_id"] == credit["id"]
    assert candidate(book_id, account_text="交通银行借记卡（4567）")["account_id"] == second["id"]
    assert candidate(book_id, account_id=debit["id"], currency="USD")["account_id"] is None
    assert candidate(book_id, account_text="发卡行：工行").get("account_suggestion") is None
    assert candidate(book_id, account_text="借记卡（0012）").get("account_suggestion") is None
    salary = make_account(client, book_id, "工资卡（0012）", type="bank")
    make_account(client, book_id, "工行生活卡（0012）", type="bank")
    assert candidate(book_id, account_text="交行储蓄卡（0012）")["account_id"] == salary["id"]
    assert candidate(book_id, account_text="尾号0012")["account_id"] is None
    assert candidate(book_id, account_text="交行（0012）")["account_id"] == credit["id"]
    make_account(client, book_id, "日常（0012）", type="bank")
    assert candidate(book_id, account_text="交行储蓄卡（0012）")["account_id"] is None


def test_late_card_conflict_blocks_automatic_creation_but_optional_account_can_be_blank(client, provider):
    base, rows = receipt_batch(client, provider, {"account_text": "交通银行借记卡（0012）"})
    client.post(base + "/accounts", json={"name": "交行（6677）", "type": "bank"}).raise_for_status()
    assert client.post(base + "/receipt-records/batch", json={"records": rows}).status_code == 409
    rows[0]["ensure_accounts"] = {}
    saved, = client.post(base + "/receipt-records/batch", json={"records": rows}).json()
    assert saved["account_id"] is None
    assert len(client.get(base + "/accounts").json()) == 1


def receipt_batch(client, provider, *payments):
    book_id = make_book(client)["id"]
    base = f"/api/books/{book_id}"
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [expense_payload(None, **p) for p in payments]})
    queued = client.post(base + "/recognize", files={"files": ("receipt.png", PNG, "image/png")}).json()
    rows = wait_task(client, book_id, queued["id"])["result"]
    assert len(rows) == len(payments)
    for row in rows:
        row["ensure_accounts"] = {side + "id": row[side + "suggestion"] for side in ("account_", "to_account_")
                                  if row.get(side + "suggestion")}
    return base, rows


def test_receipt_post_creates_one_card_and_retries_without_duplicate_debt(client, provider):
    base, rows = receipt_batch(client, provider, {"account_text": "招行信用卡(1234)"},
                               {"account_text": "招商信用卡（1234）", "amount": "3.00"})
    assert not client.get(base + "/accounts").json()
    for _ in range(2):
        response = client.post(base + "/receipt-records/batch", json={"records": rows})
        assert response.status_code == 200, response.text
        card, = client.get(base + "/accounts").json()
        assert card["name"] == "招商银行信用卡（1234）" and card["type"] == "credit"
        assert (card["opening_balance"], card["credit_limit"], card["balance"]) == ("0.00", "10000.00", "-23.00")
        assert [r["account_id"] for r in response.json()] == [card["id"], card["id"]]
        assert len(client.get(base + "/records").json()) == 2


def test_receipt_account_binding_uses_stored_evidence_and_rolls_back_with_batch(client, provider):
    base, rows = receipt_batch(client, provider, {"account_text": "招商信用卡"}, {"account_text": "微信支付零钱"})
    path = base + "/receipt-records/batch"
    for invalid in ({"amount": "-1"}, {"source_id": "bad:0"}, {"currency": "USD"},
                    {"ensure_accounts": {"account_id": {"name": "招商银行信用卡", "type": "credit"}}}):
        response = client.post(path, json={"records": [rows[0], {**rows[1], **invalid}]})
        assert response.status_code in (400, 409, 422)
        assert not client.get(base + "/accounts").json()
        assert not client.get(base + "/records").json()
    rows[0]["ensure_accounts"] = {}
    result = client.post(path, json={"records": rows}).json()
    wallet, = client.get(base + "/accounts").json()
    assert not result[0]["account_id"] and result[1]["account_id"] == wallet["id"]
    assert wallet["type"] == "wallet" and wallet["credit_limit"] == "0.00"


def test_receipt_transfer_binds_both_sides_and_preserves_existing_limit(client, provider):
    base, rows = receipt_batch(client, provider, {"type": "transfer", "account_text": "建设银行储蓄卡",
                                                 "to_account_text": "招商信用卡(1234)"})
    card = client.post(base + "/accounts", json={"name": "招行信用卡（1234）", "type": "credit",
                                                 "credit_limit": "888.00"}).json()
    result = client.post(base + "/receipt-records/batch", json={"records": rows})
    assert result.status_code == 200, result.text
    accounts = {a["id"]: a for a in client.get(base + "/accounts").json()}
    row, = result.json()
    assert len(accounts) == 2 and row["to_account_id"] == card["id"]
    assert accounts[card["id"]]["credit_limit"] == "888.00"
    bank = accounts[row["account_id"]]
    assert bank["type"] == "bank" and bank["credit_limit"] == bank["opening_balance"] == "0.00"


def test_receipt_account_never_guesses_between_similar_cards(client, provider):
    base, rows = receipt_batch(client, provider, {"account_text": "招商信用卡"})
    for name in ("招行信用卡（1234）", "招商银行信用卡（4321）"):
        client.post(base + "/accounts", json={"name": name, "type": "credit"}).raise_for_status()
    result = client.post(base + "/receipt-records/batch", json={"records": rows})
    assert result.status_code == 409
    assert len(client.get(base + "/accounts").json()) == 2 and not client.get(base + "/records").json()


def test_exact_card_matching_before_duplicate_check_and_legacy_ids(client):
    book_id = make_book(client)["id"]
    primary = make_account(client, book_id, "招行（1234）", type="credit")
    other = make_account(client, book_id, "招商银行信用卡（4321）", type="credit")
    make_account(client, book_id, "招商银行储蓄卡（1234）", type="bank")
    make_account(client, book_id, "招商信用卡 1234", type="credit", currency="USD")
    make_account(client, make_book(client, "另一本")["id"], "招商信用卡（1234）", type="credit")
    record = client.post(f"/api/books/{book_id}/records", json=expense_payload(primary["id"])).json()
    matched = candidate(book_id, account_id=other["id"], account_text="招商银行信用卡****1234")
    assert matched["account_id"] == primary["id"]
    assert "account_suggestion" not in matched and "account_id" not in matched["uncertain"]
    assert matched["duplicate_id"] == record["id"]
    assert candidate(book_id, account_text="招商银行（1234）信用卡")["account_id"] == primary["id"]
    assert candidate(book_id, account_id=other["id"])["account_id"] == other["id"]
    for text in ("招商信用卡", "招行信用卡(9988)"):
        result = candidate(book_id, account_id=other["id"], account_text=text)
        assert result["account_id"] is None
        assert "account_id" in result["uncertain"]
        assert result["account_suggestion"]["type"] == "credit"
    make_account(client, book_id, "招商银行信用卡(1234)", type="credit")
    assert candidate(book_id, account_id=primary["id"], account_text="招行信用卡1234")["account_id"] is None


def test_account_hints_require_clear_attribution_and_safe_evidence(client):
    book_id = make_book(client)["id"]
    for text in (
        None, [], 1, {}, "商户招商银行信用卡", "转给招商信用卡", "疑似招行信用卡", "招行", "信用卡",
        "微信支付", "招商信用卡 1234 5678 9012 3456", "招商信用卡 987654", "招商信用卡 88 元",
        "招商信用卡\n账号和密码", "收款方：招行信用卡", "额度 8000", "任意名字",
    ):
        row = candidate(book_id, account_id=["untrusted"], account_text=text)
        assert row["account_id"] is None and "account_id" in row["uncertain"]
        assert "account_suggestion" not in row
    for kwargs in (
        {"images": ("a.png", "b.png")}, {"uncertain": ["account_text"]},
        {"merchant": "招行信用卡"}, {"uncertain": ["images"]},
    ):
        assert "account_suggestion" not in candidate(book_id, account_text="招行信用卡", **kwargs)


def test_fujian_credit_union_aliases_match_the_right_kind_without_guessing_a_second_card(client):
    book_id = make_book(client)["id"]
    debit = make_account(client, book_id, "福建农信", type="bank")
    credit = make_account(client, book_id, "农信信用卡", type="credit")
    for text in ("福建省农村信用社联合社信用卡", "福建农信银行信用卡（1234）",
                 "银行卡(福建省农村信用社联合社信用卡)", "农信信用卡", "福建农信贷记卡",
                 "银行卡 福建农信银行 信用卡(尾号1234)", "福建农信银行信用卡（****）"):
        row = candidate(book_id, account_text=text, account_id=debit["id"])
        assert row["account_id"] == credit["id"], text
        assert "account_suggestion" not in row
    assert candidate(book_id, account_text="福建省农村信用社借记卡")["account_id"] == debit["id"]
    for text in ("福建农信", "福建农信银行", "农业银行信用卡", "浙江农信信用卡", "福建农信信用卡12345678"):
        assert candidate(book_id, account_text=text)["account_id"] is None
    second = make_account(client, book_id, "福建农信信用卡（1234）", type="credit")
    assert candidate(book_id, account_text="福建农信信用卡")["account_id"] is None
    assert candidate(book_id, account_text="福建农信银行信用卡(1234)")["account_id"] == second["id"]
    assert candidate(book_id, account_text="福建农信银行信用卡(9988)")["account_id"] is None
    assert candidate(book_id, account_text="农信信用卡(1234)", currency="USD")["account_id"] is None


def test_generic_union_label_does_not_pick_a_province_with_competing_cards(client):
    book_id = make_book(client)["id"]
    fujian = make_account(client, book_id, "福建农信", type="credit")
    make_account(client, book_id, "浙江农信信用卡", type="credit")
    assert candidate(book_id, account_text="农信信用卡")["account_id"] is None
    assert candidate(book_id, account_text="福建农信信用卡")["account_id"] == fujian["id"]


def test_reuse_accounts_only_for_their_role_currency_and_book(client):
    book_id = make_book(client)["id"]
    card = make_account(client, book_id, "招商信用卡", type="credit")
    wallet = make_account(client, book_id, "微信零钱", type="wallet")
    foreign = make_account(client, make_book(client, "其他账本")["id"], "现金")
    row = candidate(book_id, type="transfer", account_text="微信零钱", to_account_text="招行信用卡")
    assert row["account_id"] == wallet["id"] and row["to_account_id"] == card["id"]
    assert "account_suggestion" not in row and "to_account_suggestion" not in row
    assert candidate(book_id, account_text="招行信用卡", currency="USD")["account_id"] is None
    assert candidate(book_id, account_id=foreign["id"])["account_id"] is None
    assert candidate(book_id, account_text="现金")["account_suggestion"] == {"name": "现金", "type": "cash"}
    assert candidate(book_id, account_text="工行借记卡")["account_suggestion"] == {
        "name": "工商银行储蓄卡", "type": "bank",
    }
    same = candidate(book_id, type="transfer", account_text="招行信用卡", to_account_text="招商信用卡")
    assert same["to_account_id"] is None and "to_account_id" in same["uncertain"]
    assert "to_account_suggestion" not in same
