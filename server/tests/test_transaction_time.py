import csv
import io
import sqlite3
import zipfile
from datetime import date, datetime, time

import pytest
from openpyxl import Workbook

from server import gold
from server.db import init_db
from .conftest import expense_payload, make_book


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    monkeypatch.setattr(gold, "tick", lambda: None)


def test_optional_time_is_strict_editable_and_part_of_retry_identity(client):
    url = f"/api/books/{make_book(client)['id']}/records"
    payload = expense_payload(None, id="lunch", transaction_time="12:05")
    saved = client.post(url, json=payload).json()
    assert saved["transaction_time"] == "12:05" and saved["date"] == payload["date"]
    assert client.post(url, json=payload).json() == saved
    assert client.post(url, json=dict(payload, transaction_time="12:06")).status_code == 409
    row = url + "/lunch"
    for value in ("24:00", "23:60", "7:05", "12:05:00", "１２:０５", "", " 12:05", 1205, True):
        response = client.patch(row, json={"transaction_time": value})
        assert response.status_code == 422 and "交易时间" in response.json()["detail"]
    invalid = expense_payload(None, transaction_time="25:99")
    assert client.post(url + "/batch", json={"records": [expense_payload(None), invalid]}).status_code == 422
    assert client.get(url).json() == [saved]
    assert client.patch(row, json={"date": "2026-11-19", "note": "补记"}).json()["transaction_time"] == "12:05"
    assert client.patch(row, json={"transaction_time": "00:00"}).json()["transaction_time"] == "00:00"
    cleared = client.patch(row, json={"transaction_time": None}).json()
    assert cleared["transaction_time"] is None and cleared["created_at"] == saved["created_at"]
    assert client.get(url).json() == [cleared]


def test_legacy_datetime_keeps_local_clock_and_respects_explicit_clear(client):
    url = f"/api/books/{make_book(client)['id']}/records"
    stamp = "2026-11-18T00:07:56+08:00"
    payload = expense_payload(None, id="legacy", date=stamp)
    saved = client.post(url, json=payload).json()
    assert saved["date"] == stamp and saved["transaction_time"] == "00:07"
    assert client.post(url, json=payload).json() == saved
    row = url + "/legacy"
    assert client.patch(row, json={"title": "补充"}).json()["date"] == stamp
    changed = client.patch(row, json={"date": "2026-11-18T23:25:00-04:00"}).json()
    assert changed["transaction_time"] == "23:25"
    cleared = client.patch(row, json={"transaction_time": None}).json()
    assert cleared["date"] == "2026-11-18" and cleared["transaction_time"] is None
    init_db()
    assert client.get(url).json() == [cleared]
    sent = client.post(url, json=dict(payload, id="explicit", transaction_time="09:45")).json()
    assert (sent["date"], sent["transaction_time"]) == ("2026-11-18", "09:45")
    compact = client.post(url, json=dict(payload, id="compact", date="20261118")).json()
    assert (compact["date"], compact["transaction_time"]) == ("2026-11-18", None)


def test_same_day_order_uses_known_local_minute_then_creation(client, monkeypatch):
    book = f"/api/books/{make_book(client)['id']}"
    rows = [
        expense_payload(None, id="legacy", date="2026-11-18T11:30:59+08:00"),
        expense_payload(None, id="later", transaction_time="23:59"),
        expense_payload(None, id="unknown"),
        expense_payload(None, id="same-minute", transaction_time="11:30"),
        expense_payload(None, id="midnight", transaction_time="00:00"),
        expense_payload(None, id="tomorrow", date="2026-11-19"),
        expense_payload(None, id="unknown-new"),
        expense_payload(None, id="yesterday", date="2026-11-17", transaction_time="23:59"),
    ]
    stamps = iter(f"2026-12-01T13:00:0{i}" for i in range(len(rows)))
    monkeypatch.setattr("server.ledger.utc_now", lambda: next(stamps))
    client.post(book + "/receipt-records/batch", json={"records": rows}).raise_for_status()
    listed = client.get(book + "/records").json()
    assert [r["id"] for r in listed] == [
        "tomorrow", "later", "same-minute", "legacy", "midnight", "unknown-new", "unknown", "yesterday"
    ]
    assert all(row["transaction_time"] is None for row in listed if row["id"].startswith("unknown"))
    assert max(listed, key=lambda r: r["created_at"])["id"] == "yesterday"
    day = {"start": "2026-11-18", "end": "2026-11-18"}
    assert client.get(book + "/records", params=day).json() == listed[1:-1]
    assert client.get(book + "/summary", params=day).json()["expense"] == "120.00"


def test_time_export_and_import_preserve_known_and_unknown(client):
    source = f"/api/books/{make_book(client)['id']}"
    target = f"/api/books/{make_book(client)['id']}"
    rows = [expense_payload(None, title="夜间", transaction_time="00:00"), expense_payload(None, title="未填")]
    client.post(source + "/records/batch", json={"records": rows}).raise_for_status()
    csv_data = client.get(source + "/export?format=csv").content.decode("utf-8-sig")
    assert {row["商品名称"]: row["交易时间"] for row in csv.DictReader(io.StringIO(csv_data))} == {
        "夜间": "00:00", "未填": "",
    }
    exported = client.get(source + "/export").content
    preview = client.post(target + "/imports/preview", files={"file": ("clock.xlsx", exported)}).json()
    assert preview["errors"] == []
    assert {r["title"]: r["transaction_time"] for r in preview["rows"]} == {"夜间": "00:00", "未填": None}
    client.post(target + "/imports/commit", json={"session_id": preview["session_id"]}).raise_for_status()
    assert [r["transaction_time"] for r in client.get(target + "/records").json()] == ["00:00", None]


def test_excel_date_only_separate_and_legacy_combined_time(client):
    url = f"/api/books/{make_book(client)['id']}/imports/preview"
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["交易时间", "日期", "金额"])
    sheet.append([None, date(2026, 11, 18), 1])
    sheet.append(["09:03", 46000, 2])
    sheet.append([time(18, 25, 30), "2026-11-18", 3])
    sheet.append([0.5, "2026-11-18", 4])
    sheet.append(["27:00", "2026-11-18", 5])
    old = workbook.create_sheet("legacy")
    old.append(["交易时间", "金额"])
    old.append([datetime(2026, 11, 18, 0, 0), 1])
    old.append(["2026-11-18 19:27:15", 2])
    old.append(["2026-11-18", 3])
    buf = io.BytesIO()
    workbook.save(buf)
    files = {"file": ("old.xlsx", buf.getvalue())}
    preview = client.post(url, files=files).json()
    assert preview["errors"] == []
    assert any("交易时间" in warning for warning in preview["warnings"])
    assert [r["transaction_time"] for r in preview["rows"]] == [None, "09:03", "18:25", "12:00", None]
    assert all(len(r["date"]) == 10 for r in preview["rows"])
    legacy = client.post(url, files=files, data={"sheet": "legacy"}).json()
    assert [r["transaction_time"] for r in legacy["rows"]] == ["00:00", "19:27", None]


def test_restore_old_and_new_backups_and_reject_invalid_times(client, tmp_path):
    url = f"/api/books/{make_book(client)['id']}/records"
    rows = [expense_payload(None, id="old", date="2026-11-18T00:12:48-03:00"),
            expense_payload(None, id="new", transaction_time="09:50")]
    original = client.post(url + "/batch", json={"records": rows}).json()
    backup = client.get("/api/backup").content
    snapshot = tmp_path / "account.db"
    with zipfile.ZipFile(io.BytesIO(backup)) as archive:
        snapshot.write_bytes(archive.read("account.db"))

    def restore_edited(sql):
        db = sqlite3.connect(snapshot)
        try:
            db.execute(sql)
            db.commit()
        finally:
            db.close()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            archive.write(snapshot, "account.db")
        return client.post("/api/backup/restore", files={"file": ("backup.zip", buf.getvalue())})

    assert restore_edited("UPDATE records SET transaction_time='26:00'").status_code == 400
    assert client.get(url).json() == original[::-1]
    restore_edited("ALTER TABLE records DROP COLUMN transaction_time").raise_for_status()
    init_db()
    assert client.get(url).json() == [original[0], dict(original[1], transaction_time=None)]
    client.post("/api/backup/restore", files={"file": ("backup.zip", backup)}).raise_for_status()
    assert client.get(url).json() == original[::-1]
