from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import pytest
from openpyxl import load_workbook

from server import gold
from server.db import get_connection, init_db
from .conftest import expense_payload, make_account, make_book


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    monkeypatch.setattr(gold, "tick", lambda: None)


@pytest.fixture
def ledger(client):
    book = make_book(client)["id"]
    account = make_account(client, book, opening_balance="1000")["id"]
    return f"/api/books/{book}", {
        "id": "advance-1", "account_id": account, "title": "聚餐", "party": "同事",
        "amount": "100.00", "date": "2026-12-10",
    }


def balances(client, path):
    return {row["id"]: row["balance"] for row in client.get(path + "/accounts").json()}


def receipt(account_id, amount="15", id="repay-1"):
    return {"id": id, "amount": amount, "account_id": account_id, "date": "2026-12-11"}


def test_split_repay_and_delete(client, ledger):
    path, data = ledger
    recipient = make_account(client, path.split("/")[-1], "微信")["id"]
    payload = dict(data, personal_amount="23.56", category_id="food", transaction_time="13:40")
    result = client.post(path + "/advances", json=payload)
    assert result.status_code == 200, result.text
    main = result.json()
    assert main["amount"] == main["to_amount"] == "76.44"
    assert main["type"] == "transfer" and main["advance_party"] == "同事"
    assert "advance_request_hash" not in main
    assert client.post(path + "/advances", json=payload).json() == main
    assert client.post(path + "/advances", json=dict(payload, amount="109")).status_code == 409
    assert client.post(path + "/advances", json=dict(payload, transaction_time="13:41")).status_code == 409
    assert [r["transaction_time"] for r in client.get(path + "/records").json()] == ["13:40", "13:40"]
    assert client.get(path + "/records", params={"query": "同事"}).json() == [main]
    pending = main["to_account_id"]
    assert balances(client, path) == {data["account_id"]: "900.00", recipient: "0.00", pending: "76.44"}
    repayment = path + "/advances/advance-1/repayments"
    part = dict(receipt(recipient), transaction_time="16:05")
    returned = client.post(repayment, json=part).json()
    assert returned["advance_id"] == main["id"] and returned["account_id"] == pending
    assert returned["transaction_time"] == "16:05"
    assert client.post(repayment, json=part).json() == returned
    assert client.post(repayment, json=receipt(recipient, "61.45", "repay-2")).status_code == 400
    assert client.post(repayment, json=receipt(recipient, "61.44", "repay-2")).status_code == 200
    assert balances(client, path) == {data["account_id"]: "900.00", recipient: "76.44", pending: "0.00"}
    summary = client.get(path + "/summary").json()
    assert summary["income"] == "0.00" and summary["expense"] == "23.56" and summary["count"] == 1
    assert summary["categories"][0]["id"] == "food"
    assert client.delete(path + "/records/advance-1").status_code == 400
    assert client.delete(path + "/records/repay-1").status_code == 200
    assert balances(client, path)[pending] == "15.00"
    assert client.delete(path + "/records/advance-1").status_code == 400
    assert client.delete(path + "/records/repay-2").status_code == 200
    assert client.delete(path + "/records/advance-1").status_code == 200
    assert balances(client, path)[data["account_id"]] == "976.44"
    assert client.delete(path + "/accounts/" + pending).status_code == 400


def test_in_place_conversion(client, ledger):
    path, data = ledger
    old = expense_payload(
        data["account_id"], id="old", amount="100", source_id="receipt:1", merchant="商家",
        note="原备注", category_id="food", tags=["同事"], meal_kcal=320, transaction_time="12:20",
        items=[{"title": "拌面", "amount": "100.00", "category_id": "food", "tags": []}],
        images=[f"/api/files/{path.split('/')[-1]}/meal.jpg"],
    )
    assert client.post(path + "/records", json=old).status_code == 200
    payload = dict(data, personal_amount="28.31", record_id="old")
    assert client.post(path + "/advances", json=dict(payload, amount="99")).status_code == 400
    result = client.post(path + "/advances", json=payload)
    assert result.status_code == 200, result.text
    current = result.json()
    for key in ("id", "date", "transaction_time", "merchant", "note", "tags", "images", "source_id"):
        assert old[key] == current[key]
    assert current["amount"] == "71.69"
    assert current["items"] == [] and current["advance_original_items"] == old["items"]
    assert client.post(path + "/advances", json=payload).json() == current
    assert client.post(path + "/advances", json=dict(payload, id="new-id")).status_code == 400
    assert balances(client, path)[data["account_id"]] == "900.00"
    records = client.get(path + "/records").json()
    assert len(records) == 2
    assert all(not row.get("meal_kcal") for row in records)
    expense = next(item for item in records if item["type"] == "expense")
    assert expense["category_id"] == "food" and expense["amount"] == "28.31"
    assert expense["transaction_time"] == old["transaction_time"]
    assert not expense["source_id"]


def test_foreign_key_and_refund_protection(client, ledger):
    path, data = ledger
    other = make_book(client)["id"]
    foreign = make_account(client, other)["id"]
    old = expense_payload(data["account_id"], amount="100", id="old")
    client.post(path + "/records", json=old).raise_for_status()
    refund = expense_payload(data["account_id"], type="refund", refund_of="old")
    client.post(path + "/records", json=refund).raise_for_status()
    assert client.post(path + "/advances", json=dict(data, record_id="old")).status_code == 400
    assert client.post(path + "/advances", json=dict(data, account_id=foreign)).status_code == 400
    other_payload = dict(data, record_id="old", account_id=foreign)
    assert client.post(f"/api/books/{other}/advances", json=other_payload).status_code == 400
    for invalid in ({"amount": "0"}, {"personal_amount": "100"}, {"date": "bad"},
                    {"images": ["/api/files/wrong/file.jpg"]}, {"personal_amount": "1", "category_id": "wrong"}):
        assert client.post(path + "/advances", json={**data, **invalid}).status_code == 400
    assert len(balances(client, path)) == 1
    assert len(client.get(path + "/records").json()) == 2


def test_system_account_protection_and_currency(client, ledger):
    path, data = ledger
    foreign = make_account(client, path.split("/")[-1], currency="USD")["id"]
    advance = client.post(path + "/advances", json=data).json()
    pending = advance["to_account_id"]
    assert client.patch(path + "/accounts/" + pending, json={"name": "改"}).status_code == 400
    assert client.post(path + "/records", json=expense_payload(pending)).status_code == 400
    direct = expense_payload(data["account_id"], type="transfer", to_account_id=pending)
    assert client.post(path + "/records/batch", json={"records": [direct]}).status_code == 400
    repay = path + "/advances/advance-1/repayments"
    early = dict(receipt(data["account_id"]), date="2026-12-09")
    assert client.post(repay, json=early).status_code == 400
    for invalid in (foreign, pending):
        assert client.post(repay, json=receipt(invalid)).status_code == 400
    assert client.post(repay, json=receipt(data["account_id"])).status_code == 200
    for record_id in ("advance-1", "repay-1"):
        assert client.patch(path + "/records/" + record_id, json={"amount": "1"}).status_code == 400
    other = dict(data, id="second", account_id=foreign)
    assert client.post(path + "/advances", json=other).json()["to_account_id"] != pending
    same = client.post(path + "/advances", json=dict(data, id="third"))
    assert same.json()["to_account_id"] == pending
    assert client.get(path + "/summary").json()["count"] == 0


def test_simultaneous_repayments(client, ledger):
    path, data = ledger
    client.post(path + "/advances", json=data).raise_for_status()
    def post(i):
        row = receipt(data["account_id"], "60", str(i))
        return client.post(path + "/advances/advance-1/repayments", json=row).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(post, [1, 2])) == [200, 400]
    assert balances(client, path)[data["account_id"]] == "960.00"


def test_credit_and_export(client, ledger):
    path, data = ledger
    card = make_account(client, path.split("/")[-1], "信用卡", type="credit", credit_limit="1000")
    payment = dict(data, account_id=card["id"], personal_amount="10")
    main = client.post(path + "/advances", json=payment).json()
    repay = path + "/advances/advance-1/repayments"
    client.post(repay, json=receipt(data["account_id"])).raise_for_status()
    accounts = {row["id"]: row for row in client.get(path + "/accounts").json()}
    assert accounts[card["id"]]["balance"] == "-100.00"
    assert accounts[card["id"]]["available_credit"] == "900.00"
    assert accounts[data["account_id"]]["balance"] == "1015.00"
    assert accounts[main["to_account_id"]]["balance"] == "75.00"
    workbook = load_workbook(BytesIO(client.get(path + "/export").content), read_only=True)
    _, *rows = list(workbook.active.values)
    workbook.close()
    assert len(rows) == 3
    assert {row[1:4] for row in rows} == {
        ("转账", "信用卡", "垫付待收"), ("支出", "信用卡", None), ("转账", "垫付待收", "现金"),
    }


def test_migration_and_restore(client, ledger):
    path, data = ledger
    client.post(path + "/records", json=expense_payload(data["account_id"])).raise_for_status()
    with get_connection() as db, db:
        db.execute("DROP INDEX idx_advance_request")
        db.execute("DROP INDEX idx_advance_repayments")
        for column in ("advance_party", "advance_id", "advance_request_id", "advance_request_hash"):
            db.execute(f"ALTER TABLE records DROP COLUMN {column}")
    init_db()
    init_db()
    assert client.get(path + "/records").json()[0]["amount"] == "20.00"
    original = client.post(path + "/advances", json=data).json()
    archive = client.get("/api/backup").content
    client.delete(path + "/records/advance-1").raise_for_status()
    client.post("/api/backup/restore", files={"file": ("a.zip", archive, "application/zip")}).raise_for_status()
    assert client.post(path + "/advances", json=data).json() == original
    assert balances(client, path)[original["to_account_id"]] == "100.00"


def test_inline_fund_flow_batch_and_retries(client, ledger):
    path, data = ledger
    wallet = make_account(client, path.split("/")[-1], "其他钱包")["id"]
    common = {k: data[k] for k in ("amount", "account_id", "date")}
    base = dict(common, type="expense", title="", fund_flow="advance", id="principal",
                items=[{"title": "纸", "amount": "100"}])
    same = client.post(path + "/fund-records", json=base)
    assert same.status_code == 200, same.text
    main = same.json()
    assert main["advance_party"] == "" and main["advance_original_items"][0]["title"] == "纸"
    assert client.post(path + "/fund-records", json=base).json() == main
    assert client.post(path + "/records", json=dict(base, advance_party="其他")).status_code == 409
    assert balances(client, path)[data["account_id"]] == "900.00"
    assert balances(client, path)[main["to_account_id"]] == "100.00"
    rows = [dict(common, title="周转", type="income", fund_flow="borrow", source_id="task:0", advance_party="朋友"),
            dict(common, title="午饭", type="expense", amount="20", account_id=None, fund_flow="borrow_spend",
                 category_id="food", meal_kcal=500, source_id="task:1"),
            dict(common, title="电影", type="expense", amount="30", source_id="task:2")]
    response = client.post(path + "/fund-records/batch", json={"records": rows})
    assert response.status_code == 200, response.text
    assert client.post(path + "/fund-records/batch", json={"records": rows}).json() == response.json()
    loan, purchase, ordinary = response.json()
    liability = loan["account_id"]
    assert loan["type"] == "transfer" and loan["to_account_id"] == data["account_id"]
    assert purchase["account_id"] == liability and purchase["meal_kcal"] == 500
    assert balances(client, path)[liability] == "-120.00"
    assert balances(client, path)[data["account_id"]] == "970.00"
    assert ordinary["type"] == "expense"
    for i, (record, amount) in enumerate([(main, "100"), (loan, "40"), (purchase, "20")]):
        pay = path + "/advances/" + record["id"] + "/repayments"
        res = client.post(pay, json=receipt(wallet, amount, f"p{i}"))
        assert res.status_code == 200, res.text
        if i:
            assert res.json()["fund_flow"] == "repay" and res.json()["to_account_id"] == liability
        assert client.delete(path + "/records/" + record["id"]).status_code == 400
    assert balances(client, path)[liability] == "-60.00"
    assert balances(client, path)[wallet] == "40.00"
    assert balances(client, path)[main["to_account_id"]] == "0.00"
    summary = client.get(path + "/summary").json()
    assert summary["income"] == "0.00" and summary["expense"] == "50.00"
    assert client.post(path + "/records", json=expense_payload(liability)).status_code == 400
    assert client.delete(path + "/records/p1").status_code == 200
    assert balances(client, path)[liability] == "-100.00"


def test_failed_fund_batch_leaves_no_system_accounts(client, ledger):
    path, data = ledger
    common = dict(expense_payload(data["account_id"]), title="", fund_flow="advance")
    invalid = [dict(common, type="income"), dict(common, account_id=None),
               dict(common, fund_flow="borrow_spend"), dict(common, currency="USD")]
    for row in invalid:
        res = client.post(path + "/fund-records/batch", json={"records": [common, row]})
        assert res.status_code == 400
    assert balances(client, path) == {data["account_id"]: "1000.00"}
    assert client.get(path + "/records").json() == []
