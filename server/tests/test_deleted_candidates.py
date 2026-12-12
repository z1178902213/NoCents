import json
from server.db import get_connection, utc_now
from .conftest import make_book, make_account, expense_payload


def setup_task(client):
    book_id = make_book(client)["id"]
    account_id = make_account(client, book_id)["id"]
    candidates = [expense_payload(account_id, id=f"item-{n}", source_id=f"scan:{n}") for n in range(3)]
    with get_connection() as connection:
        connection.execute(
            """INSERT INTO recognition_tasks
            (id,book_id,status,images_json,note,result_json,created_at,updated_at)
            VALUES (?,?,'done','[]','',?,?,?)""",
            ("scan", book_id, json.dumps(candidates), utc_now(), utc_now()),
        )
        connection.commit()
    return f"/api/books/{book_id}", candidates


def test_delete_never_reopens_candidate_or_renumbers_siblings(client):
    url, candidates = setup_task(client)
    assert client.post(url + "/records/batch", json={"records": candidates[:2]}).status_code == 200
    assert client.delete(url + "/records/item-0").status_code == 200
    assert client.get(url + "/tasks/scan").json()["result"] == candidates[1:]
    assert client.get(url + "/tasks").json()[0]["result"] == candidates[1:]
    assert [r["id"] for r in client.get(url + "/records").json()] == ["item-1"]
    assert client.delete(url + "/records/item-0").status_code == 404
    assert client.delete(url + "/records/item-1").status_code == 200
    assert client.get(url + "/tasks/scan").json()["result"] == [candidates[2]]


def test_failed_delete_and_other_book_do_not_consume_candidates(client):
    url, candidates = setup_task(client)
    other = make_book(client, "另一个")["id"]
    another = make_account(client, other)["id"]
    row = client.post(f"/api/books/{other}/records", json=expense_payload(another, source_id="scan:0")).json()
    assert client.delete(f"/api/books/{other}/records/{row['id']}").status_code == 200
    assert client.post(url + "/records", json=candidates[0]).status_code == 200
    refund = expense_payload(candidates[0]["account_id"], type="refund", refund_of="item-0")
    assert client.post(url + "/records", json=refund).status_code == 200
    assert client.delete(url + "/records/item-0").status_code == 400
    assert client.get(url + "/tasks/scan").json()["result"] == candidates


def test_merged_sources_consumed_only_after_successful_batch(client):
    url, candidates = setup_task(client)
    merged = dict(candidates[0], merged_source_ids=["scan:1"])
    bad = dict(candidates[2], account_id="missing")
    assert client.post(url + "/records/batch", json={"records": [merged, bad]}).status_code >= 400
    assert client.get(url + "/tasks/scan").json()["result"] == candidates
    assert client.post(url + "/records/batch", json={"records": [merged]}).status_code == 200
    assert client.delete(url + "/records/item-0").status_code == 200
    assert client.get(url + "/tasks/scan").json()["result"] == candidates[2:]
