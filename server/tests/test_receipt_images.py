import json

import pytest

from server.ai import _candidate_images
from .conftest import PNG, expense_payload, make_book, wait_task
from .test_backend import configure_ai


def test_no_recognized_items_are_distinct_from_deleted_candidates(client, provider):
    book_id = make_book(client)["id"]
    configure_ai(client, provider)
    url = f"/api/books/{book_id}"
    queued = client.post(url + "/recognize", files=[("files", ("empty.png", PNG, "image/png"))]).json()
    task = wait_task(client, book_id, queued["id"])
    assert task["status"] == "done" and task["no_candidates"] is True
    provider.response_content = json.dumps({"records": [expense_payload(None)]})
    client.post(url + f"/tasks/{task['id']}/retry").raise_for_status()
    task = wait_task(client, book_id, task["id"])
    assert len(task["result"]) == 1 and not task.get("no_candidates")


@pytest.mark.parametrize(("raw", "expected"), [
    ({}, []),
    ({"image_indices": []}, []),
    ({"image_indices": [0, -1, False, True, 1.5, "2", None, 4]}, []),
    ({"image_indices": [3, 1, 3, 99]}, ["c", "a"]),
    ({"images": ["b", "other-book", "b"]}, ["b"]),
    ({"images": ["other-book"]}, []),
])
def test_only_valid_image_references_are_attached(raw, expected):
    assert _candidate_images(raw, ["a", "b", "c"]) == expected
    assert _candidate_images(raw, ["only"]) == ["only"]


def test_receipt_sources_survive_recognition_and_batch_save(client, provider):
    book = make_book(client)
    configure_ai(client, provider)
    path = f"/api/books/{book['id']}"
    photo = ("files", ("receipt.png", PNG, "image/png"))
    previous = client.post(f"{path}/uploads", files=[photo]).json()["images"]
    provider.response_content = json.dumps({"records": [
        expense_payload(None, title="咖啡", image_indices=[2]),
        expense_payload(None, title="午餐", image_indices=[1, 3]),
        expense_payload(None, title="停车", image_indices=[2]),
        expense_payload(None, title="待核对"),
    ]})
    queued = client.post(f"{path}/recognize", files=[photo, photo], data={"images": json.dumps(previous)}).json()
    task = wait_task(client, book["id"], queued["id"])
    assert task["status"] == "done", task["error"]
    first, second, third = task["images"]
    assert first == previous[0]
    content = provider.requests[-1]["body"]["messages"][0]["content"]
    assert "image_indices" in content[0]["text"]
    assert [part.get("text", part["type"]) for part in content[1:]] == [
        "来源图 1", "image_url", "来源图 2", "image_url", "来源图 3", "image_url",
    ]
    expected = [[second], [first, third], [second], []]
    assert [row["images"] for row in task["result"]] == expected
    assert "images" in task["result"][-1]["uncertain"]
    records = [{k: v for k, v in row.items() if k not in ("uncertain", "duplicate_id")} for row in task["result"]]
    saved = client.post(f"{path}/records/batch", json={"records": records})
    assert saved.status_code == 200, saved.text
    assert [row["images"] for row in saved.json()] == expected


@pytest.mark.parametrize("second", [[2, 1], [1]])
def test_whole_batch_requires_review_per_payment(client, provider, second):
    book = make_book(client)
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [
        expense_payload(None, image_indices=[1, 2]), expense_payload(None, image_indices=second),
    ]})
    queued = client.post(f"/api/books/{book['id']}/recognize", files=[("files", ("test.png", PNG, "image/png"))] * 2).json()
    task = wait_task(client, book["id"], queued["id"])
    assert len(task["images"]) == len(task["result"]) == 2
    first, other = task["result"]
    assert not first["images"] and "images" in first["uncertain"]
    if len(second) == 2:
        assert not other["images"] and "images" in other["uncertain"]
    else:
        assert other["images"] == [task["images"][0]]
