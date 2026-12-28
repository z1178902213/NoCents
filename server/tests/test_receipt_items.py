import json

from server.db import get_connection

from .test_receipt_accounts import receipt_batch


def test_old_client_posts_net_total_once_and_keeps_original_item_evidence(client, provider):
    base, (row,) = receipt_batch(client, provider, {
        "amount": "26.80", "items": [{"title": "示例餐品", "amount": "27"}],
    })
    task_id = row["source_id"].rsplit(":", 1)[0]
    assert "items" in row["uncertain"]
    # Simulate a saved result from a version that never flagged the discrepancy.
    with get_connection() as connection:
        result = json.loads(connection.execute("SELECT result_json FROM recognition_tasks WHERE id=?", (task_id,)).fetchone()[0])
        result[0]["uncertain"] = []
        connection.execute("UPDATE recognition_tasks SET result_json=? WHERE id=?", (json.dumps(result), task_id))
    for _ in range(2):
        posted = client.post(base + "/records/batch", json={"records": [row]})
        assert posted.status_code == 200, posted.text
        saved, = posted.json()
        assert saved["amount"] == saved["items"][0]["amount"] == "26.80"
        assert saved["items"][0]["title"] == "示例餐品"
    assert len(client.get(base + "/records").json()) == 1
    assert client.get(base + "/tasks/" + task_id).json()["result"][0]["items"][0]["amount"] == "27.00"


def test_split_mismatch_never_invents_item_allocations_or_weakens_manual_validation(client, provider):
    base, (row,) = receipt_batch(client, provider, {
        "amount": "14.90", "items": [{"title": "甲", "amount": "10"}, {"title": "乙", "amount": "5"}],
    })
    for change in ({"source_id": None}, {"source_id": "missing:0"}, {"amount": "11.90"},
                   {"items": [{"title": "自己改的", "amount": "20"}]}):
        response = client.post(base + "/records/batch", json={"records": [{**row, **change}]})
        assert response.status_code == 400 and "商品明细" in response.text, response.text
    saved, = client.post(base + "/records/batch", json={"records": [row]}).json()
    assert saved["amount"] == "14.90" and saved["items"] == []
    edited = client.patch(base + "/records/" + saved["id"], json={"items": row["items"]})
    assert edited.status_code == 400 and "商品明细" in edited.text


def test_matching_and_user_corrected_splits_survive(client, provider):
    base, (row,) = receipt_batch(client, provider, {
        "amount": "0.30", "items": [{"title": "甲", "amount": "0.1"}, {"title": "乙", "amount": "0.2"}],
    })
    assert "items" not in row["uncertain"]
    saved, = client.post(base + "/records/batch", json={"records": [row]}).json()
    assert saved["items"] == row["items"]
