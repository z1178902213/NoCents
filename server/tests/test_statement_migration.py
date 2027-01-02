import json

from server.db import get_connection, init_db

from .conftest import expense_payload, make_book


def test_previous_nutrition_column_removed_without_losing_the_receipt(client):
    book = make_book(client)
    base = "/api/books/" + book["id"]
    line = expense_payload(None, category_id="food", title="便当", amount="22.12")
    row = client.post(base + "/records", json=line).json()
    with get_connection() as conn:
        if "meal_kcal" not in {r["name"] for r in conn.execute("pragma table_info(records)")}:
            conn.execute("ALTER TABLE records ADD COLUMN meal_kcal INTEGER")
        conn.execute("UPDATE records SET meal_kcal=630 WHERE id=?", (row["id"],))
        raw = [dict(row, meal_kcal=630, uncertain=["meal_kcal", "images"])]
        conn.execute(
            "INSERT INTO recognition_tasks(id,book_id,status,images_json,note,result_json,created_at,updated_at) "
            "VALUES ('prior',?,'done','[]','',?,'2026-01-01','2026-01-01')",
            (book["id"], json.dumps(raw)),
        )
        conn.commit()
    init_db()
    init_db()
    with get_connection() as conn:
        assert "meal_kcal" not in {r["name"] for r in conn.execute("pragma table_info(records)")}
        result = conn.execute("SELECT result_json FROM recognition_tasks WHERE id='prior'").fetchone()[0]
        assert "meal_kcal" not in result and json.loads(result)[0]["uncertain"] == ["images"]
    (actual,) = client.get(base + "/records").json()
    assert actual["id"] == row["id"] and actual["amount"] == "22.12" and actual["category_id"] == "food"
    assert "meal_kcal" not in actual
    assert "千卡" not in client.get(base + "/export?format=csv").text
