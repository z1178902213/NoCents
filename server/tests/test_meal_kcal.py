import io
import json
import sqlite3
import zipfile

from openpyxl import Workbook

from .conftest import PNG, expense_payload, make_book, wait_task
from .test_backend import configure_ai


def test_optional_calories_and_patch(client):
    path = f"/api/books/{make_book(client)['id']}/records"
    original = client.post(path, json=expense_payload(None)).json()
    assert original["meal_kcal"] is None
    row = f"{path}/{original['id']}"
    for value in (0, -5, True, 2.5, 10_001, "200"):
        assert client.patch(row, json={"meal_kcal": value}).status_code == 422
    assert client.patch(row, json={"meal_kcal": 670}).json()["meal_kcal"] == 670
    assert client.patch(row, json={"note": "补记"}).json()["meal_kcal"] == 670
    assert client.patch(row, json={"meal_kcal": None}).json()["meal_kcal"] is None
    assert client.patch(row, json={"meal_kcal": 555}).json()["meal_kcal"] == 555
    assert client.patch(row, json={"type": "income"}).json()["meal_kcal"] is None
    assert client.get(path).json()[0]["amount"] == original["amount"]


def test_recognition_only_keeps_attributed_meal_estimates(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    path = f"/api/books/{book_id}"
    rows = [
        expense_payload(None, title="牛肉面一碗", image_indices=[1], meal_kcal=560),
        expense_payload(None, title="转入", type="income", image_indices=[2], meal_kcal=500),
        expense_payload(None, image_indices=[2], meal_kcal=500, uncertain=["meal_kcal"]),
        expense_payload(None, image_indices=[1, 2], meal_kcal=800),
        expense_payload(None, image_indices=[2]),
        *[expense_payload(None, image_indices=[2], meal_kcal=v) for v in (False, [], 1.2, -1, 10_001)],
    ]
    provider.response_content = json.dumps({"records": rows})
    photo = ("files", ("meal.png", PNG, "image/png"))
    queued = client.post(f"{path}/recognize", files=[photo, photo]).json()
    task = wait_task(client, book_id, queued["id"])
    assert task["status"] == "done", task["error"]
    prompt = provider.requests[-1]["body"]["messages"][0]["content"][0]["text"]
    assert "meal_kcal" in prompt and "不得按金额" in prompt
    expected = [560] + [None] * (len(rows) - 1)
    assert [row["meal_kcal"] for row in task["result"]] == expected
    saved = client.post(f"{path}/records/batch", json={"records": task["result"]})
    assert saved.status_code == 200, saved.text
    assert [row["meal_kcal"] for row in saved.json()] == expected


def test_meal_export_import_and_invalid_optional_cell(client):
    source = f"/api/books/{make_book(client)['id']}"
    target = f"/api/books/{make_book(client, name='回读')['id']}"
    client.post(f"{source}/records", json=expense_payload(None, meal_kcal=428)).raise_for_status()
    export = client.get(f"{source}/export")
    csv = client.get(f"{source}/export?format=csv").content.decode("utf-8-sig")
    assert "餐食热量（千卡）" in csv and "428" in csv
    preview_url = f"{target}/imports/preview"
    preview = client.post(preview_url, files={"file": ("meal.xlsx", export.content)}).json()
    assert preview["rows"][0]["meal_kcal"] == 428
    commit = client.post(f"{target}/imports/commit", json={"session_id": preview["session_id"]})
    assert commit.json()["imported"] == 1
    assert client.get(f"{target}/records").json()[0]["meal_kcal"] == 428
    workbook = Workbook()
    workbook.active.append(["日期", "类型", "金额", "商品名称", "meal_kcal"])
    workbook.active.append(["2026-11-18", "支出", "15", "早餐", -40])
    buffer = io.BytesIO()
    workbook.save(buffer)
    preview = client.post(preview_url, files={"file": ("bad.xlsx", buffer.getvalue())}).json()
    assert preview["rows"][0]["meal_kcal"] is None
    assert any("热量" in warning for warning in preview["warnings"])


def test_restore_new_and_pre_calorie_backup(client, tmp_path):
    path = f"/api/books/{make_book(client)['id']}/records"
    client.post(path, json=expense_payload(None, meal_kcal=733)).raise_for_status()
    backup = client.get("/api/backup").content
    with zipfile.ZipFile(io.BytesIO(backup)) as archive:
        snapshot = tmp_path / "legacy.db"
        snapshot.write_bytes(archive.read("account.db"))
    connection = sqlite3.connect(snapshot)
    try:
        connection.execute("ALTER TABLE records DROP COLUMN meal_kcal")
        connection.commit()
    finally:
        connection.close()
    old = io.BytesIO()
    with zipfile.ZipFile(old, "w") as archive:
        archive.write(snapshot, "account.db")
    for content, expected in [(old.getvalue(), None), (backup, 733)]:
        client.post("/api/backup/restore", files={"file": ("backup.zip", content)}).raise_for_status()
        row = client.get(path).json()[0]
        assert row["meal_kcal"] == expected and row["amount"] == "20.00"
