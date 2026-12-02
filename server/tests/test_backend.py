from __future__ import annotations

import io
import json
import sqlite3
import uuid
import zipfile
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from .conftest import PNG, expense_payload, make_account, make_book, wait_task


def test_health_and_new_book_have_no_fake_records(client: TestClient):
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/books").json() == []
    book = make_book(client)
    assert book["categories"]
    assert book["tags"]
    assert client.get(f"/api/books/{book['id']}/records").json() == []
    summary = client.get(f"/api/books/{book['id']}/summary").json()
    assert summary["income"] == "0.00"
    assert summary["expense"] == "0.00"


def test_multiple_tags_and_item_splits_do_not_double_count_expense(client: TestClient):
    book = make_book(client)
    categories = [
        {"id": "clothes", "name": "服饰", "parent_id": None},
        {"id": "food", "name": "餐饮", "parent_id": None},
    ]
    client.patch(f"/api/books/{book['id']}", json={"categories": categories, "tags": ["日常", "运动", "礼品"]})
    account = make_account(client, book["id"])
    payload = expense_payload(
        account["id"],
        title="运动鞋",
        amount="500.00",
        category_id="clothes",
        tags=["日常", "运动", "礼品"],
        items=[
            {"title": "鞋", "amount": "450.00", "category_id": "clothes", "tags": ["运动"]},
            {"title": "袜子", "amount": "50.00", "category_id": "clothes", "tags": ["日常"]},
        ],
    )
    assert client.post(f"/api/books/{book['id']}/records", json=payload).status_code == 200
    summary = client.get(f"/api/books/{book['id']}/summary").json()
    assert summary["expense"] == "500.00"
    assert summary["balance"] == "-500.00"
    assert sum((Decimal(row["amount"]) for row in summary["categories"]), Decimal("0")) == Decimal("500.00")
    assert {row["name"]: row["amount"] for row in summary["tags"]} == {
        "日常": "500.00",
        "运动": "500.00",
        "礼品": "500.00",
    }
    assert client.get(f"/api/books/{book['id']}/accounts").json()[0]["balance"] == "-500.00"

    invalid = dict(payload)
    invalid.pop("id", None)
    invalid["source_id"] = None
    invalid["items"] = [{"title": "错误拆分", "amount": "499.99", "category_id": "clothes"}]
    response = client.post(f"/api/books/{book['id']}/records", json=invalid)
    assert response.status_code == 400
    assert len(client.get(f"/api/books/{book['id']}/records").json()) == 1


def test_credit_expense_repayment_and_refund_have_correct_balances(client: TestClient):
    book = make_book(client)
    credit = make_account(
        client,
        book["id"],
        "信用卡",
        type="credit",
        opening_balance="-100.00",
        credit_limit="2000.00",
    )
    cash = make_account(client, book["id"], "储蓄卡", type="bank", opening_balance="1000.00")
    book_url = f"/api/books/{book['id']}"
    original = expense_payload(credit["id"], amount="200.00", title="信用消费", source_id="credit-expense")
    expense = client.post(f"{book_url}/records", json=original).json()
    repayment = expense_payload(
        cash["id"],
        type="transfer",
        title="信用卡还款",
        amount="300.00",
        to_account_id=credit["id"],
        source_id="repayment",
    )
    assert client.post(f"{book_url}/records", json=repayment).status_code == 200
    refund = expense_payload(
        credit["id"],
        type="refund",
        title="退货",
        amount="50.00",
        refund_of=expense["id"],
        source_id="refund",
    )
    assert client.post(f"{book_url}/records", json=refund).status_code == 200

    accounts = {row["name"]: row for row in client.get(f"{book_url}/accounts").json()}
    assert accounts["信用卡"]["balance"] == "50.00"
    assert accounts["信用卡"]["available_credit"] == "2000.00"
    assert accounts["储蓄卡"]["balance"] == "700.00"
    summary = client.get(f"{book_url}/summary").json()
    assert summary["expense"] == "150.00"
    assert summary["income"] == "0.00"
    assert summary["balance"] == "-150.00"


def test_linked_refund_cannot_exceed_original_expense(client: TestClient):
    book = make_book(client)
    account = make_account(client, book["id"])
    url = f"/api/books/{book['id']}/records"
    original = client.post(url, json=expense_payload(account["id"], amount="100.00")).json()
    first = expense_payload(account["id"], type="refund", amount="60.00", refund_of=original["id"])
    assert client.post(url, json=first).status_code == 200
    second = expense_payload(account["id"], type="refund", amount="50.00", refund_of=original["id"])
    assert client.post(url, json=second).status_code == 400
    assert client.delete(f"{url}/{original['id']}").status_code == 400
    assert client.get(f"/api/books/{book['id']}/summary").json()["expense"] == "40.00"


def test_cross_currency_transfer_uses_actual_to_amount_and_is_not_consumption(client: TestClient):
    book = make_book(client)
    cny = make_account(client, book["id"], "人民币", opening_balance="1000.00")
    usd = make_account(client, book["id"], "美元", type="bank", currency="USD", opening_balance="10.00")
    transfer = expense_payload(
        cny["id"],
        type="transfer",
        title="换汇",
        amount="100.00",
        to_account_id=usd["id"],
        to_amount="14.00",
    )
    assert client.post(f"/api/books/{book['id']}/records", json=transfer).status_code == 200
    accounts = {row["name"]: row for row in client.get(f"/api/books/{book['id']}/accounts").json()}
    assert accounts["人民币"]["balance"] == "900.00"
    assert accounts["美元"]["balance"] == "24.00"
    summary = client.get(f"/api/books/{book['id']}/summary").json()
    assert summary["income"] == "0.00"
    assert summary["expense"] == "0.00"
    assert summary["other_currencies"] == []

    usd_expense = expense_payload(usd["id"], amount="5.00", currency="USD", title="美元消费")
    assert client.post(f"/api/books/{book['id']}/records", json=usd_expense).status_code == 200
    summary = client.get(f"/api/books/{book['id']}/summary").json()
    assert summary["expense"] == "0.00"
    assert summary["other_currencies"] == [{"currency": "USD", "income": "0.00", "expense": "5.00"}]


def test_transfer_requires_same_book_accounts_and_conversion_amount(client: TestClient):
    first = make_book(client, "甲")
    second = make_book(client, "乙")
    cny = make_account(client, first["id"], "人民币")
    usd = make_account(client, first["id"], "美元", currency="USD")
    other = make_account(client, second["id"], "其他账本")
    missing_conversion = expense_payload(cny["id"], type="transfer", to_account_id=usd["id"], amount="10.00")
    assert client.post(f"/api/books/{first['id']}/records", json=missing_conversion).status_code == 400
    cross_book = expense_payload(cny["id"], type="transfer", to_account_id=other["id"], amount="10.00")
    assert client.post(f"/api/books/{first['id']}/records", json=cross_book).status_code == 400
    foreign_expense = expense_payload(other["id"])
    assert client.post(f"/api/books/{first['id']}/records", json=foreign_expense).status_code == 400


def test_batch_retries_are_atomic_and_source_ids_are_scoped_per_book(client: TestClient):
    first = make_book(client, "甲")
    second = make_book(client, "乙")
    account_a = make_account(client, first["id"])
    account_b = make_account(client, second["id"])
    stable_id = str(uuid.uuid4())
    rows = [
        expense_payload(account_a["id"], id=stable_id, source_id="network-request-1", title="第一笔"),
        expense_payload(account_a["id"], source_id="network-request-2", title="第二笔", amount="0.01"),
    ]
    url = f"/api/books/{first['id']}/records/batch"
    initial = client.post(url, json={"records": rows})
    assert initial.status_code == 200, initial.text
    retry = client.post(url, json={"records": rows})
    assert retry.status_code == 200
    assert [row["id"] for row in retry.json()] == [row["id"] for row in initial.json()]
    assert len(client.get(f"/api/books/{first['id']}/records").json()) == 2

    other_book_row = expense_payload(account_b["id"], source_id="network-request-1")
    assert client.post(f"/api/books/{second['id']}/records", json=other_book_row).status_code == 200
    assert len(client.get(f"/api/books/{second['id']}/records").json()) == 1

    bad_batch = [
        expense_payload(account_a["id"], source_id="atomic-good"),
        expense_payload(account_b["id"], source_id="atomic-bad"),
    ]
    assert client.post(url, json={"records": bad_batch}).status_code == 400
    assert all(row["source_id"] != "atomic-good" for row in client.get(f"/api/books/{first['id']}/records").json())


def test_record_edit_filters_and_account_delete_guards(client: TestClient):
    book = make_book(client)
    account = make_account(client, book["id"])
    other = make_account(client, book["id"], "另一账户")
    url = f"/api/books/{book['id']}/records"
    created = client.post(url, json=expense_payload(account["id"], title=" searchable 午餐 ", tags=["日常"])).json()
    patched = client.patch(f"{url}/{created['id']}", json={"amount": "23.45", "account_id": other["id"]})
    assert patched.status_code == 200, patched.text
    assert patched.json()["amount"] == "23.45"
    assert client.get(f"/api/books/{book['id']}/records", params={"query": "searchable", "tag": "日常"}).json()[0]["id"] == created["id"]
    assert client.get(f"/api/books/{book['id']}/records", params={"account_id": account["id"]}).json() == []
    assert client.delete(f"/api/books/{book['id']}/accounts/{other['id']}").status_code == 400
    assert client.get(f"/api/books/{book['id']}/summary").json()["expense"] == "23.45"


def test_magpie_admin_key_is_preserved_but_never_exposed(client: TestClient):
    updated = client.put(
        "/api/settings",
        json={"magpie_admin_key": "admin-secret", "magpie_workbuddy_agent": "plugin-provider"},
    )
    assert updated.status_code == 200
    assert updated.json()["magpie_admin_key"] == ""
    assert updated.json()["magpie_admin_key_set"] is True
    assert updated.json()["magpie_workbuddy_agent"] == "plugin-provider"
    preserved = client.put("/api/settings", json={"magpie_admin_key": ""}).json()
    assert preserved["magpie_admin_key_set"] is True
    assert client.get("/api/settings").json()["magpie_admin_key"] == ""
    cleared = client.put("/api/settings", json={"clear_key": True}).json()
    assert cleared["ai_key_set"] is False
    assert cleared["magpie_admin_key_set"] is True


def configure_ai(client: TestClient, provider, model: str = "vision-mock"):
    response = client.put(
        "/api/settings",
        json={"ai_provider": "direct", "ai_base_url": provider.url, "ai_api_key": "test-secret", "ai_model": model},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_ai_image_json_flow_uses_real_http_and_candidate_batch_is_idempotent(client: TestClient, provider):
    book = make_book(client)
    account = make_account(client, book["id"])
    provider.response_content = """```json
{"records":[{"type":"expense","title":"虚构运动鞋","amount":"500.00","currency":"CNY","date":"2026-11-18","account_id":"%s","category_id":"not-a-category","tags":["日常","运动"],"items":[],"images":[],"note":"本地虚构测试"}]}
```""" % account["id"]
    settings = configure_ai(client, provider)
    assert settings["ai_api_key"] == ""
    assert settings["ai_key_set"] is True
    assert client.get("/api/ai/models").json() == {"models": ["vision-mock"]}
    assert client.post("/api/ai/test", json={"vision": False}).json()["ok"] is True

    response = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "虚构收据", "images": "[]"},
    )
    assert response.status_code == 200, response.text
    task = wait_task(client, book["id"], response.json()["id"])
    assert task["status"] == "done", task["error"]
    candidate = task["result"][0]
    assert candidate["amount"] == "500.00"
    assert candidate["source_id"] == f"{task['id']}:0"
    assert candidate["account_id"] == account["id"]
    assert candidate["tags"] == ["日常", "运动"]
    assert candidate["category_id"] is None
    assert "category_id" in candidate["uncertain"]
    chat = next(row for row in provider.requests if row["path"].endswith("/chat/completions"))
    content = chat["body"]["messages"][-1]["content"]
    assert any(part.get("type") == "image_url" and part["image_url"]["url"].startswith("data:image/png;base64,") for part in content)
    assert "虚构收据" in json.dumps(content, ensure_ascii=False)

    submitted = client.post(f"/api/books/{book['id']}/records/batch", json={"records": [candidate]})
    assert submitted.status_code == 200, submitted.text
    assert client.post(f"/api/books/{book['id']}/records/batch", json={"records": [candidate]}).status_code == 200
    records = client.get(f"/api/books/{book['id']}/records").json()
    assert len(records) == 1
    assert records[0]["amount"] == "500.00"


def test_ai_failure_and_retry_persist_images_without_inventing_results(client: TestClient, provider):
    book = make_book(client)
    configure_ai(client, provider)
    provider.failures_remaining = 1
    provider.response_content = json.dumps({"records": [{"title": "虚构消费", "amount": "8.00", "currency": "CNY", "date": "2026-11-18"}]})
    created = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "", "images": "[]"},
    ).json()
    failed = wait_task(client, book["id"], created["id"])
    assert failed["status"] == "failed"
    assert failed["result"] == []
    assert failed["images"][0].startswith(f"/api/files/{book['id']}/")
    assert client.get(failed["images"][0]).content == PNG

    retried = client.post(f"/api/books/{book['id']}/tasks/{created['id']}/retry")
    assert retried.status_code == 200
    done = wait_task(client, book["id"], created["id"])
    assert done["status"] == "done"
    assert done["result"][0]["amount"] == "8.00"
    assert done["error"] is None
    assert len(client.get(f"/api/books/{book['id']}/tasks").json()) == 1


def test_missing_model_fails_task_and_vision_test_never_fakes_success(client: TestClient):
    book = make_book(client)
    response = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "", "images": "[]"},
    )
    task = wait_task(client, book["id"], response.json()["id"])
    assert task["status"] == "failed"
    assert "模型" in task["error"]
    assert task["result"] == []
    result = client.post("/api/ai/test", json={"vision": True})
    assert result.status_code == 200
    assert result.json()["ok"] is False


def test_processing_task_is_requeued_on_application_restart(tmp_path: Path, monkeypatch, provider):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("ACCESS_KEY", raising=False)
    from server.main import app

    with TestClient(app) as client:
        book = make_book(client)
        configure_ai(client, provider)
        provider.response_content = json.dumps({"records": []})
        created = client.post(
            f"/api/books/{book['id']}/recognize",
            files=[("files", ("receipt.png", PNG, "image/png"))],
            data={"note": "", "images": "[]"},
        ).json()
        wait_task(client, book["id"], created["id"])
        connection = sqlite3.connect(tmp_path / "data" / "account.db")
        connection.execute("UPDATE recognition_tasks SET status='processing', result_json='[]' WHERE id=?", (created["id"],))
        connection.commit()
        connection.close()

    with TestClient(app) as restarted:
        task = wait_task(restarted, book["id"], created["id"])
        assert task["status"] == "done"


def build_import_workbook(path: Path):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "2026-11"
    sheet.append(["日期", "收支类型", "收支账户", "商品类别", "商品名称", "金额", "项目", "备注"])
    sheet.append([datetime(2026, 11, 18, 12, 30), "支出", "现金", "餐饮", "午餐", "12.30", "日常", "测试"])
    sheet.append([datetime(2026, 11, 19), "支出", "现金", "餐饮", "公式行", "=1+2", "", ""])
    sheet.append(["", "", "", "", "合计", "12.30", "", ""])
    duplicate = workbook.create_sheet("汇总")
    for row in sheet.iter_rows(values_only=True):
        duplicate.append(row)
    workbook.save(path)


def test_excel_preview_is_single_sheet_and_repeat_commit_is_idempotent(client: TestClient, tmp_path: Path):
    book = make_book(client)
    make_account(client, book["id"])
    workbook_path = tmp_path / "synthetic.xlsx"
    build_import_workbook(workbook_path)
    with workbook_path.open("rb") as file:
        preview_response = client.post(
            f"/api/books/{book['id']}/imports/preview",
            files={"file": ("synthetic.xlsx", file.read(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()
    assert preview["sheets"] == ["2026-11", "汇总"]
    assert preview["sheet"] == "2026-11"
    assert len(preview["rows"]) == 1
    assert preview["rows"][0]["amount"] == "12.30"
    assert preview["rows"][0]["account_id"]
    assert preview["warnings"]

    commit_url = f"/api/books/{book['id']}/imports/commit"
    committed = client.post(commit_url, json={"session_id": preview["session_id"]})
    assert committed.status_code == 200, committed.text
    assert committed.json()["imported"] == 1
    repeated = client.post(commit_url, json={"session_id": preview["session_id"]})
    assert repeated.json() == {"imported": 0, "skipped": 1, "warnings": []}
    records = client.get(f"/api/books/{book['id']}/records").json()
    assert len(records) == 1
    assert records[0]["title"] == "午餐"

    exported = client.get(f"/api/books/{book['id']}/export", params={"format": "xlsx"})
    assert exported.status_code == 200
    workbook = load_workbook(io.BytesIO(exported.content), read_only=True, data_only=True)
    rows = list(workbook.active.iter_rows(values_only=True))
    assert rows[0][0] == "日期"
    assert len(rows) == 2
    csv_export = client.get(f"/api/books/{book['id']}/export", params={"format": "csv"})
    assert csv_export.status_code == 200
    assert "午餐" in csv_export.content.decode("utf-8-sig")


def test_excel_missing_required_headers_is_an_error_not_an_import(client: TestClient, tmp_path: Path):
    book = make_book(client)
    workbook = Workbook()
    workbook.active.append(["成员", "体重"])
    workbook.active.append([" nobody ", "60"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={"file": ("bad.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert response.status_code == 200
    preview = response.json()
    assert preview["rows"] == []
    assert preview["errors"]
    commit = client.post(f"/api/books/{book['id']}/imports/commit", json={"session_id": preview["session_id"]})
    assert commit.json()["imported"] == 0


def test_backup_restore_round_trip_excludes_secrets_and_rejects_invalid_archive(client: TestClient):
    book = make_book(client)
    account = make_account(client, book["id"])
    client.post(f"/api/books/{book['id']}/records", json=expense_payload(account["id"], source_id="backup-record"))
    client.put("/api/settings", json={"ai_api_key": "must-not-leak", "ai_model": "secret-model"})
    uploaded = client.post(
        f"/api/books/{book['id']}/uploads",
        files=[("files", ("receipt.png", PNG, "image/png"))],
    ).json()["images"][0]
    backup = client.get("/api/backup")
    assert backup.status_code == 200
    with zipfile.ZipFile(io.BytesIO(backup.content)) as archive:
        names = archive.namelist()
        assert "account.db" in names
        assert any(name.startswith("images/") for name in names)
        assert not any("settings" in name for name in names)
        assert all(".." not in Path(name).parts for name in names)

    assert client.delete(f"/api/books/{book['id']}").status_code == 200
    invalid = client.post("/api/backup/restore", files={"file": ("bad.zip", b"not a zip", "application/zip")})
    assert invalid.status_code == 400
    restored = client.post("/api/backup/restore", files={"file": ("backup.zip", backup.content, "application/zip")})
    assert restored.status_code == 200, restored.text
    assert restored.json() == {"ok": True}
    assert client.get(f"/api/books/{book['id']}/records").json()[0]["source_id"] == "backup-record"
    assert client.get(uploaded).content == PNG


def test_access_key_and_capacitor_cors(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("ACCESS_KEY", "local-test-key")
    from server.main import app

    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/books").status_code == 401
        headers = {"X-Access-Key": "local-test-key", "Origin": "capacitor://localhost"}
        response = client.get("/api/books", headers=headers)
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "capacitor://localhost"


def test_optional_web_dist_is_served_at_root(client: TestClient, tmp_path: Path, monkeypatch):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<h1>built app</h1>", encoding="utf-8")
    monkeypatch.setenv("WEB_DIST", str(dist))
    from server.main import create_app

    with TestClient(create_app()) as web_client:
        assert web_client.get("/").text == "<h1>built app</h1>"
        assert web_client.get("/api/health").status_code == 200
