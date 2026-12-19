from __future__ import annotations

import io
import json
import os
import sqlite3
import threading
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.utils.datetime import CALENDAR_MAC_1904

from .conftest import PNG, expense_payload, make_account, make_book, wait_task
from .test_backend import configure_ai


def test_default_taxonomy_supports_common_multi_tag_matching(client):
    book = make_book(client)
    category_ids = {category["id"] for category in book["categories"]}
    assert {"clothing", "shoes"}.issubset(category_ids)
    assert {"日常", "运动", "旅行", "工作", "礼品"}.issubset(set(book["tags"]))


def test_same_currency_transfer_cannot_destroy_value(client):
    book = make_book(client)
    first = make_account(client, book["id"], "甲")
    second = make_account(client, book["id"], "乙")
    payload = expense_payload(
        first["id"], type="transfer", amount="100.00", to_account_id=second["id"], to_amount="1.00"
    )
    response = client.post(f"/api/books/{book['id']}/records", json=payload)
    assert response.status_code == 400


def test_record_creation_time_comes_from_server_and_survives_edits_and_retries(client, monkeypatch):
    book = make_book(client)
    url = f"/api/books/{book['id']}/records"
    timestamp = "2026-12-19T10:30:00.123456"
    monkeypatch.setattr("server.ledger.utc_now", lambda: timestamp)
    payload = expense_payload(None, id="z-first", date="2026-11-01", created_at="2100-01-01")
    first = client.post(url, json=payload).json()
    assert first["created_at"] == timestamp
    second = client.post(url + "/batch", json={"records": [{**payload, "id": "a-second"}]}).json()[0]
    assert second["created_at"] == timestamp
    assert [r["id"] for r in client.get(url).json()] == ["a-second", "z-first"]
    monkeypatch.setattr("server.ledger.utc_now", lambda: "2026-12-20T10:30:00.000000")
    assert client.post(url, json=payload).json()["created_at"] == timestamp
    assert client.patch(url + "/z-first", json={"title": "补记修改", "created_at": "2100-01-02"}).json()["created_at"] == timestamp
    assert all(row["created_at"] == timestamp for row in client.get(url).json())


def test_receipt_account_creation_prevents_duplicate_in_same_book(client):
    book = make_book(client)
    url = f"/api/books/{book['id']}/accounts"
    payload = {"name": "招商银行信用卡（1234）", "type": "credit", "prevent_duplicate": True}
    original = client.post(url, json=payload).json()
    assert original["opening_balance"] == original["credit_limit"] == "0.00"
    duplicate = client.post(url, json={**payload, "name": " 招商银行 信用卡(1234)"})
    assert duplicate.status_code == 409
    assert [a["id"] for a in client.get(url).json()] == [original["id"]]
    assert client.post(url, json={**payload, "currency": "USD"}).is_success
    assert client.post(url, json={**payload, "name": "招商银行信用卡（5678）"}).is_success
    assert client.post(url, json={**payload, "prevent_duplicate": False}).is_success


def test_refund_cannot_reference_itself_and_original_currency_is_locked(client):
    book = make_book(client)
    account = make_account(client, book["id"])
    usd = make_account(client, book["id"], "美元", currency="USD")
    url = f"/api/books/{book['id']}/records"
    original = client.post(url, json=expense_payload(account["id"], amount="100.00")).json()
    refund = client.post(
        url, json=expense_payload(account["id"], type="refund", amount="20.00", refund_of=original["id"])
    ).json()
    self_refund = client.patch(
        f"{url}/{refund['id']}", json={"refund_of": refund["id"], "type": "refund"}
    )
    assert self_refund.status_code == 400
    changed_currency = client.patch(
        f"{url}/{original['id']}", json={"currency": "USD", "account_id": usd["id"]}
    )
    assert changed_currency.status_code == 400


def test_concurrent_refunds_cannot_exceed_original(client):
    book = make_book(client)
    account = make_account(client, book["id"])
    url = f"/api/books/{book['id']}/records"
    original = client.post(url, json=expense_payload(account["id"], amount="100.00")).json()
    barrier = threading.Barrier(3)
    statuses = []

    def refund(source):
        barrier.wait()
        response = client.post(
            url,
            json=expense_payload(
                account["id"], type="refund", amount="60.00", refund_of=original["id"], source_id=source
            ),
        )
        statuses.append(response.status_code)

    threads = [threading.Thread(target=refund, args=(f"concurrent-{index}",)) for index in range(2)]
    for thread in threads:
        thread.start()
    barrier.wait()
    for thread in threads:
        thread.join(timeout=15)
    assert sorted(statuses) == [200, 400]
    assert client.get(f"/api/books/{book['id']}/summary").json()["expense"] == "40.00"


def test_full_refund_reverses_original_item_categories(client):
    book = make_book(client)
    account = make_account(client, book["id"])
    url = f"/api/books/{book['id']}/records"
    original = client.post(
        url,
        json=expense_payload(
            account["id"],
            amount="100.00",
            category_id=None,
            items=[
                {"title": "餐饮部分", "amount": "60.00", "category_id": "food"},
                {"title": "交通部分", "amount": "40.00", "category_id": "transport"},
            ],
        ),
    ).json()
    response = client.post(
        url,
        json=expense_payload(account["id"], type="refund", amount="100.00", refund_of=original["id"], category_id=None),
    )
    assert response.status_code == 200, response.text
    categories = client.get(f"/api/books/{book['id']}/summary").json()["categories"]
    amounts = {row["id"]: Decimal(row["amount"]) for row in categories}
    assert amounts["food"] == Decimal("0")
    assert amounts["transport"] == Decimal("0")
    assert sum(amounts.values(), Decimal("0")) == Decimal("0")


def test_ai_sets_4096_tokens_and_normalizes_renminbi_symbol(client, provider):
    book = make_book(client, currency="USD")
    configure_ai(client, provider)
    provider.response_content = json.dumps(
        {"records": [{"title": "人民币消费", "amount": "500.00", "currency": "¥", "date": "2026-12-02"}]}
    )
    created = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "", "images": "[]"},
    ).json()
    task = wait_task(client, book["id"], created["id"])
    assert task["status"] == "done", task["error"]
    assert task["result"][0]["currency"] == "CNY"
    chat = next(row for row in provider.requests if row["path"].endswith("/chat/completions"))
    assert chat["body"]["max_tokens"] == 4096


def test_workbuddy_receipt_has_room_after_reasoning(client, provider):
    book = make_book(client)
    response = client.put("/api/settings", json={
        "ai_provider": "magpie", "magpie_url": provider.url,
        "ai_model": "workbuddy/deepseek-v4.1-flash",
    })
    assert response.status_code == 200
    provider.response_content = json.dumps({"records": [{"title": "测试小票", "amount": "23.00"}]})
    created = client.post(f"/api/books/{book['id']}/recognize",
                          files=[("files", ("test.png", PNG, "image/png"))]).json()
    task = wait_task(client, book["id"], created["id"])
    assert task["status"] == "done", task["error"]
    assert task["result"][0]["amount"] == "23.00"
    provider.response_content = json.dumps({"probe": "6428"})
    assert client.post("/api/ai/test", json={"vision": True}).json()["ok"]
    calls = [r["body"] for r in provider.requests if r["path"].endswith("/chat/completions")]
    assert len(calls) == 2
    assert all(call["max_tokens"] > 4096 for call in calls)


def test_workbuddy_reasoning_limit_has_actionable_message():
    import httpx
    from server.ai import _response_content
    request = httpx.Request("POST", "http://localhost/chat/completions")
    response = httpx.Response(502, request=request, json={"error": {"message":
        "WorkBuddy: an empty reply — cut at its length, the whole output spent on reasoning (4096 tokens)"}})
    with pytest.raises(ValueError, match="推理.*重试"):
        _response_content(response)
    with pytest.raises(ValueError, match="HTTP 502"):
        _response_content(httpx.Response(502, request=request, text="unrelated upstream failure"))


def test_truncated_ai_response_is_failed_not_empty_success(client, provider):
    book = make_book(client)
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": []})
    provider.finish_reason = "length"
    created = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "", "images": "[]"},
    ).json()
    task = wait_task(client, book["id"], created["id"])
    assert task["status"] == "failed"
    assert "截断" in task["error"]


def test_vision_probe_requires_reading_synthetic_digits(client, provider):
    configure_ai(client, provider)
    provider.response_content = json.dumps({"probe": "6428"})
    response = client.post("/api/ai/test", json={"vision": True})
    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert all(not r["path"].endswith("/models") for r in provider.requests)
    provider.response_content = json.dumps({"probe": "0000"})
    assert client.post("/api/ai/test", json={"vision": True}).json()["ok"] is False


def test_ai_retry_during_worker_exit_is_requeued(client, provider, monkeypatch):
    book = make_book(client)
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": []})

    class ExitGate:
        def __init__(self):
            self.lock = threading.Lock()
            self.at_exit = threading.Event()
            self.release = threading.Event()

        def __enter__(self):
            if threading.current_thread().name.startswith("account-ai") and not self.at_exit.is_set():
                self.at_exit.set()
                assert self.release.wait(5)
            self.lock.acquire()

        def __exit__(self, *args):
            self.lock.release()

    gate = ExitGate()
    client.app.state.ai_worker._lock = gate
    created = client.post(
        f"/api/books/{book['id']}/recognize",
        files=[("files", ("receipt.png", PNG, "image/png"))],
        data={"note": "", "images": "[]"},
    ).json()
    assert gate.at_exit.wait(5)
    retry_finished = threading.Event()

    def retry():
        response = client.post(f"/api/books/{book['id']}/tasks/{created['id']}/retry")
        assert response.status_code == 200
        retry_finished.set()

    thread = threading.Thread(target=retry)
    thread.start()
    assert retry_finished.wait(5)
    gate.release.set()
    thread.join(timeout=5)
    task = wait_task(client, book["id"], created["id"])
    assert task["status"] == "done"


def test_unknown_excel_type_is_row_error(client, tmp_path):
    book = make_book(client)
    workbook = Workbook()
    workbook.active.append(["日期", "类型", "商品名称", "金额"])
    workbook.active.append(["2026-11-18", "红包收入", "红包", "20.00"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={"file": ("unknown.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    preview = response.json()
    assert preview["rows"] == []
    assert preview["errors"][0]["row"] == 2


def test_dual_amount_columns_allow_blank_opposite_side(client):
    book = make_book(client)
    workbook = Workbook()
    workbook.active.append(["日期", "商品名称", "收入金额", "支出金额"])
    workbook.active.append(["2026-11-18", "工资", "8000.00", None])
    workbook.active.append(["2026-11-19", "午餐", None, "20.00"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={"file": ("dual.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    preview = response.json()
    assert preview["errors"] == []
    assert [(row["type"], row["amount"]) for row in preview["rows"]] == [
        ("income", "8000.00"), ("expense", "20.00")
    ]


def test_numeric_1904_excel_date_uses_workbook_epoch(client):
    book = make_book(client)
    workbook = Workbook()
    workbook.epoch = CALENDAR_MAC_1904
    workbook.active.append(["日期", "商品名称", "金额"])
    workbook.active.append([1, "次日", "10.00"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={"file": ("mac.xlsx", buffer.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert response.json()["rows"][0]["date"][:10] == "1904-01-02"


def test_original_header_aliases_preserve_income_direction(client):
    book = make_book(client)
    account = make_account(client, book["id"])
    workbook = Workbook()
    monthly = workbook.active
    monthly.title = "月表"
    monthly.append(["时间", "收支账户", "收支类别", "商品类别", "商品名称", "消费额"])
    monthly.append([datetime(2026, 11, 18), "现金", "收入", "收入", "合成工资", "100.00"])
    monthly.append([datetime(2026, 11, 19), "现金", "支出", "餐饮", "合成午餐", "12.00"])
    summary = workbook.create_sheet("汇总")
    summary.append(["收支类别", "时间", "分类", "子分类", "支出账户", "金额", "成员", "商家"])
    summary.append(["收入", datetime(2026, 11, 20), "收入", "工资", "现金", "80.00", "忽略", "合成商家"])
    buffer = io.BytesIO()
    workbook.save(buffer)

    previews = []
    for sheet in ("月表", "汇总"):
        response = client.post(
            f"/api/books/{book['id']}/imports/preview",
            files={
                "file": (
                    "headers.xlsx",
                    buffer.getvalue(),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            data={"sheet": sheet},
        )
        assert response.status_code == 200, response.text
        previews.append(response.json())
    assert [row["type"] for row in previews[0]["rows"]] == ["income", "expense"]
    assert previews[0]["rows"][0]["amount"] == "100.00"
    assert previews[1]["rows"][0]["type"] == "income"
    assert previews[1]["rows"][0]["account_id"] == account["id"]


def test_rolling_balance_formulas_do_not_skip_constant_accounting_rows(client):
    book = make_book(client)
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["日期", "商品名称", "金额", "余额", "信用剩余额度"])
    sheet.append([datetime(2026, 11, 18), "常量账目一", "12.30", "=1+1", "=10-1"])
    sheet.append([datetime(2026, 11, 19), "金额公式", "=1+2", "=2+2", "=10-2"])
    sheet.append(["=DATE(2026,11,20)", "日期公式", "8.00", "=3+3", "=10-3"])
    sheet.append([datetime(2026, 11, 21), "常量账目二", "5.00", "20.00", "100.00"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={
            "file": (
                "rolling-balance.xlsx",
                buffer.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert response.status_code == 200, response.text
    preview = response.json()
    assert [row["title"] for row in preview["rows"]] == ["常量账目一", "常量账目二"]
    assert [row["amount"] for row in preview["rows"]] == ["12.30", "5.00"]
    assert sum("公式" in warning for warning in preview["warnings"]) == 2


def test_empty_excel_fill_is_normalized_without_changing_dates_or_executing_formulas(client):
    book = make_book(client)
    workbook = Workbook()
    workbook.active.append(["日期", "商品名称", "金额"])
    workbook.active.append([datetime(2026, 11, 18), "合成样式行", "12.30"])
    workbook.active.append([datetime(2026, 11, 19), "合成公式行", "=1+2"])
    original = io.BytesIO()
    workbook.save(original)

    namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    modified = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(original.getvalue()), "r") as source:
        styles = ET.fromstring(source.read("xl/styles.xml"))
        fills = styles.find(f"{{{namespace}}}fills")
        fills.append(ET.Element(f"{{{namespace}}}fill"))
        fills.set("count", str(len(fills)))
        styles_bytes = ET.tostring(styles, encoding="utf-8", xml_declaration=True)
        with zipfile.ZipFile(modified, "w") as target:
            for info in source.infolist():
                target.writestr(info, styles_bytes if info.filename == "xl/styles.xml" else source.read(info))

    response = client.post(
        f"/api/books/{book['id']}/imports/preview",
        files={
            "file": (
                "empty-fill.xlsx",
                modified.getvalue(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert response.status_code == 200, response.text
    preview = response.json()
    assert len(preview["rows"]) == 1
    assert preview["rows"][0]["date"][:10] == "2026-11-18"
    assert any("公式" in warning for warning in preview["warnings"])


def test_exported_expense_and_refund_remap_ids_and_import_in_dependency_order(client):
    source = make_book(client, "来源账本")
    source_account = make_account(client, source["id"])
    records_url = f"/api/books/{source['id']}/records"
    original = client.post(
        records_url, json=expense_payload(source_account["id"], title="导出支出", amount="100.00")
    ).json()
    client.post(
        records_url,
        json=expense_payload(
            source_account["id"], type="refund", title="导出退款", amount="20.00", refund_of=original["id"]
        ),
    )
    exported = client.get(f"/api/books/{source['id']}/export", params={"format": "xlsx"})
    assert exported.status_code == 200

    target = make_book(client, "目标账本")
    make_account(client, target["id"])
    preview_response = client.post(
        f"/api/books/{target['id']}/imports/preview",
        files={
            "file": (
                "export.xlsx",
                exported.content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()
    assert preview["errors"] == []
    refund_first = sorted(preview["rows"], key=lambda row: 0 if row["type"] == "refund" else 1)
    commit_url = f"/api/books/{target['id']}/imports/commit"
    committed = client.post(commit_url, json={"session_id": preview["session_id"], "rows": refund_first})
    assert committed.status_code == 200, committed.text
    assert committed.json()["imported"] == 2

    imported = client.get(f"/api/books/{target['id']}/records").json()
    imported_expense = next(row for row in imported if row["type"] == "expense")
    imported_refund = next(row for row in imported if row["type"] == "refund")
    assert imported_expense["id"] != original["id"]
    assert imported_refund["refund_of"] == imported_expense["id"]
    assert client.get(f"/api/books/{target['id']}/summary").json()["expense"] == "80.00"
    repeated = client.post(commit_url, json={"session_id": preview["session_id"]})
    assert repeated.status_code == 200
    assert repeated.json()["imported"] == 0
    assert repeated.json()["skipped"] == 2

    second_target = make_book(client, "第二目标账本")
    make_account(client, second_target["id"])
    second_preview_response = client.post(
        f"/api/books/{second_target['id']}/imports/preview",
        files={
            "file": (
                "export.xlsx",
                exported.content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    second_preview = second_preview_response.json()
    second_commit = client.post(
        f"/api/books/{second_target['id']}/imports/commit",
        json={"session_id": second_preview["session_id"]},
    )
    assert second_commit.status_code == 200, second_commit.text
    assert second_commit.json()["imported"] == 2
    second_ids = {
        row["id"] for row in client.get(f"/api/books/{second_target['id']}/records").json()
    }
    assert second_ids.isdisjoint({row["id"] for row in imported})


def test_backup_rejects_windows_drive_relative_member():
    from server.backup import _validated_member

    with pytest.raises(HTTPException):
        _validated_member("images/C:outside.bin")


def test_restore_failure_does_not_delete_original_images(client, monkeypatch):
    book = make_book(client)
    image = client.post(
        f"/api/books/{book['id']}/uploads", files=[("files", ("receipt.png", PNG, "image/png"))]
    ).json()["images"][0]
    backup = client.get("/api/backup").content
    real_replace = os.replace

    def fail_image_move(source, destination):
        if Path(source).name == "images" and ".restore-rollback-" in str(destination):
            raise PermissionError("simulated locked image directory")
        return real_replace(source, destination)

    monkeypatch.setattr("server.backup.os.replace", fail_image_move)
    response = client.post("/api/backup/restore", files={"file": ("backup.zip", backup, "application/zip")})
    assert response.status_code == 500
    monkeypatch.setattr("server.backup.os.replace", real_replace)
    assert client.get(image).status_code == 200


def test_restore_rejects_incompatible_schema_and_preserves_existing_book(client):
    book = make_book(client)
    buffer_db = io.BytesIO()
    # Build a structurally valid ZIP whose same-named tables lack required columns.
    import tempfile
    with tempfile.TemporaryDirectory() as directory:
        db_path = Path(directory) / "account.db"
        connection = sqlite3.connect(db_path)
        for table in ("books", "accounts", "records", "recognition_tasks"):
            connection.execute(f"CREATE TABLE {table} (id TEXT)")
        connection.commit()
        connection.close()
        archive_buffer = io.BytesIO()
        with zipfile.ZipFile(archive_buffer, "w") as archive:
            archive.write(db_path, "account.db")
    response = client.post(
        "/api/backup/restore", files={"file": ("invalid.zip", archive_buffer.getvalue(), "application/zip")}
    )
    assert response.status_code == 400
    assert client.get(f"/api/books/{book['id']}").status_code in {200, 404, 405}
    assert any(row["id"] == book["id"] for row in client.get("/api/books").json())
