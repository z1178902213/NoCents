import io
import json
import sqlite3
import zipfile

import pytest

from server.receipt_dates import parse_date_context, resolve_receipt_date
from .conftest import PNG, expense_payload, make_book, wait_task
from .test_backend import configure_ai

PHOTO = ("files", ("receipt.png", PNG, "image/png"))


@pytest.mark.parametrize(("raw", "expected"), [
    ({"date_text": "昨天支付", "date": "2026-12-18"}, ("2026-12-17", "relative", False)),
    ({"date_text": "支付时间：2026/12/15 下午 3:05"}, ("2026-12-15", "explicit", False)),
    ({"date_text": "2026-12-15 星期二 11:41", "date": "2026-12-15"}, ("2026-12-15", "explicit", False)),
    ({"date_text": "2026 年 12 月 15 日（周二） 11时41分"}, ("2026-12-15", "explicit", False)),
    ({"date_text": "昨天 周四 12:03"}, ("2026-12-17", "relative", False)),
    ({"date_text": "", "date": "2021-12-17"}, ("2026-12-18", "media", True)),
    ({"date": "2021-12-17"}, ("2021-12-17", "explicit", False)),
    ({"date_text": "2025-02-29"}, ("2026-12-18", "media", True)),
])
def test_date_evidence_beats_guesses_but_preserves_legacy_dates(raw, expected):
    context = {"local_day": "2026-12-19", "image_days": [{"day": "2026-12-18", "source": "media"}]}
    assert resolve_receipt_date(raw, [1], context) == expected


def test_invalid_or_misaligned_metadata_cannot_shift_image_dates():
    for value in ("[", "null", '{"local_day":"2026-02-31"}', '{"local_day":"2026-01-01T22:30:00Z"}'):
        assert parse_date_context(value, 1) is None
    mismatched = {"local_day": "2026-12-19", "image_days": [{"day": "2026-12-18", "source": "media"}]}
    context = parse_date_context(json.dumps(mismatched), 2)
    assert context == {"local_day": "2026-12-19", "image_days": [None, None]}
    assert resolve_receipt_date({"date_text": "昨天"}, [1], context) == ("2026-12-18", "relative", True)


def test_appending_a_later_photo_keeps_local_days_and_flags_incomplete_attribution():
    context = {"local_day": "2026-12-19", "image_days": [None, {"day": "2026-12-20", "source": "exif"}]}
    assert resolve_receipt_date({}, [2], context) == ("2026-12-20", "exif", False)
    assert resolve_receipt_date({}, [1, 2], context) == ("2026-12-20", "exif", True)


def test_dates_follow_final_source_attribution_and_survive_retry(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    base = f"/api/books/{book_id}"
    original = client.post(f"{base}/records", json=expense_payload(None, date="2025-12-31")).json()
    previous = client.post(f"{base}/uploads", files=[PHOTO]).json()["images"]
    context = {
        "local_day": "2026-01-03",
        "image_days": [
            {"day": "2026-01-01", "source": "media"},
            {"day": "2026-01-02", "source": "exif"},
        ],
    }
    provider.response_content = json.dumps({"records": [
        expense_payload(None, date="2026-01-02", date_text="昨天 23:48", image_indices=[1]),
        expense_payload(None, date="", image_indices=[2]),
        expense_payload(None, date="", image_indices=[1, 2]),
        expense_payload(None, date=""),
    ]})
    provider.failures_remaining = 1
    queued = client.post(f"{base}/recognize", files=[PHOTO], data={
        "images": json.dumps(previous), "date_context": json.dumps(context),
    }).json()
    failed = wait_task(client, book_id, queued["id"])
    assert failed["status"] == "failed"
    retried = client.post(f"{base}/tasks/{queued['id']}/retry").json()
    task = wait_task(client, book_id, queued["id"])
    assert task["status"] == "done", task["error"]
    yesterday, photo, whole_batch, unassigned = task["result"]
    assert yesterday["date"] == "2025-12-31"
    assert yesterday["duplicate_id"] == original["id"]
    assert yesterday["date_source"] == "relative"
    assert "date" not in yesterday["uncertain"]
    assert (photo["date"], photo["date_source"]) == ("2026-01-02", "exif")
    for candidate in (whole_batch, unassigned):
        assert not candidate["images"]
        assert (candidate["date"], candidate["date_source"]) == ("2026-01-03", "local")
        assert {"images", "date"} <= set(candidate["uncertain"])
    for state in (queued, failed, retried, task, client.get(f"{base}/tasks").json()[0]):
        assert state["date_context"] == context
    prompt = provider.requests[-1]["body"]["messages"][0]["content"][0]["text"]
    assert "date_text" in prompt and "2026-01-03" in prompt
    assert client.get(f"{base}/records").json() == [original]


def test_conflicting_image_days_do_not_default_to_first_image(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [
        expense_payload(None, date="", image_indices=[1, 2]),
    ]})
    context = {"local_day": "2026-12-19", "image_days": [
        {"day": "2026-12-12", "source": "media"}, {"day": "2026-12-18", "source": "exif"},
    ]}
    queued = client.post(f"/api/books/{book_id}/recognize", files=[PHOTO, PHOTO], data={
        "date_context": json.dumps(context),
    }).json()
    task = wait_task(client, book_id, queued["id"])
    candidate = task["result"][0]
    assert candidate["images"] == task["images"]
    assert candidate["date"] == "2026-12-19"
    assert "date" in candidate["uncertain"]


def test_raw_date_evidence_and_partial_dates_override_model_guesses(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    context = {"local_day": "2026-01-04", "image_days": [{"day": "2026-01-02", "source": "capture"}]}
    provider.response_content = json.dumps({"records": [
        expense_payload(None, date="2026-01-01", date_text="2025年12月15日 20:30"),
        expense_payload(None, date="2026-12-31", date_text="12月31日"),
        expense_payload(None, date="今天"),
        expense_payload(None, date="前天"),
        expense_payload(None, date="2026-01-01T00:15:00+08:00"),
        expense_payload(None, date=""),
    ]})
    queued = client.post(f"/api/books/{book_id}/recognize", files=[PHOTO], data={
        "date_context": json.dumps(context),
    }).json()
    rows = wait_task(client, book_id, queued["id"])["result"]
    assert [(r["date"], r["date_source"]) for r in rows] == [
        ("2025-12-15", "explicit"),
        ("2025-12-31", "relative"),
        ("2026-01-02", "relative"),
        ("2025-12-31", "relative"),
        ("2026-01-01T00:15:00+08:00", "explicit"),
        ("2026-01-02", "capture"),
    ]
    assert "date" in rows[1]["uncertain"]


def test_context_retains_placeholders_and_discards_untrusted_fields(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    context = {"local_day": "2026-12-19", "ignored": "private note", "image_days": [
        None,
        {"day": "2026-02-30", "source": "exif"},
        {"day": "2026-12-13", "source": ["exif"]},
        {"day": "2026-12-14", "source": "modified", "ignored": "private note"},
        {"day": "2026-12-15", "source": "filename"},
    ]}
    provider.response_content = json.dumps({"records": [
        expense_payload(None, date="", image_indices=[i]) for i in range(1, 6)
    ]})
    queued = client.post(f"/api/books/{book_id}/recognize", files=[PHOTO] * 5, data={
        "date_context": json.dumps(context),
    }).json()
    task = wait_task(client, book_id, queued["id"])
    assert task["status"] == "done", task["error"]
    assert [r["date"] for r in task["result"]] == [
        "2026-12-19", "2026-12-19", "2026-12-19", "2026-12-14", "2026-12-15",
    ]
    assert all("date" in r["uncertain"] for r in task["result"])
    assert task["date_context"] == {"local_day": "2026-12-19", "image_days": [
        None, None, None, {"day": "2026-12-14", "source": "modified"},
        {"day": "2026-12-15", "source": "filename"},
    ]}
    assert "private note" not in json.dumps(provider.requests)


def test_restore_pre_date_context_backup_keeps_old_results(client, provider, tmp_path):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [
        expense_payload(None, date="2025-12-15"), expense_payload(None, date=""),
    ]})
    base = f"/api/books/{book_id}"
    queued = client.post(f"{base}/recognize", files=[PHOTO]).json()
    original = wait_task(client, book_id, queued["id"])
    assert [candidate["date"] for candidate in original["result"]] == ["2025-12-15", ""]
    assert "date" in original["result"][1]["uncertain"]
    with zipfile.ZipFile(io.BytesIO(client.get("/api/backup").content)) as archive:
        snapshot = tmp_path / "legacy.db"
        snapshot.write_bytes(archive.read("account.db"))
    connection = sqlite3.connect(snapshot)
    try:
        if "date_context_json" in {row[1] for row in connection.execute("PRAGMA table_info(recognition_tasks)")}:
            connection.execute("ALTER TABLE recognition_tasks DROP COLUMN date_context_json")
            connection.execute("ALTER TABLE recognition_tasks DROP COLUMN no_candidates")
            connection.commit()
    finally:
        connection.close()
    legacy = io.BytesIO()
    with zipfile.ZipFile(legacy, "w") as archive:
        archive.write(snapshot, "account.db")
    client.post("/api/backup/restore", files={"file": ("legacy.zip", legacy.getvalue())}).raise_for_status()
    assert client.get(f"{base}/tasks/{queued['id']}").json() == original
    new = client.post(f"{base}/recognize", files=[PHOTO], data={
        "date_context": json.dumps({"local_day": "2026-12-19", "image_days": [None]}),
    }).json()
    assert wait_task(client, book_id, new["id"])["result"][1]["date"] == "2026-12-19"
