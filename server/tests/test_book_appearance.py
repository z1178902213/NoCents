from __future__ import annotations

import sqlite3

from server.db import init_db


def test_book_appearance_is_optional_and_patchable(client):
    original = client.post("/api/books", json={"name": "日常"}).json()
    assert original["currency"] == "CNY"
    assert original["description"] == ""
    assert original["icon"] == "book"
    assert original["cover_image"] is None
    url = f"/api/books/{original['id']}"
    updated = client.patch(url, json={"name": "旅行", "description": " 每日随记 ", "icon": "travel"})
    assert updated.status_code == 200
    result = client.get("/api/books").json()[0]
    assert (result["name"], result["description"], result["icon"]) == ("旅行", "每日随记", "travel")
    assert result["currency"] == original["currency"]
    assert result["categories"] == original["categories"]
    assert client.patch(url, json={"icon": "unknown"}).status_code == 422
    assert client.patch(url, json={"cover_image": "https://example.invalid/photo.jpg"}).status_code == 400
    assert client.patch(url, json={"description": "a" * 241}).status_code == 422
    assert client.patch(url, json={"description": "", "icon": "book", "cover_image": None}).status_code == 200
    result = client.get("/api/books").json()[0]
    assert (result["description"], result["icon"], result["cover_image"]) == ("", "book", None)


def test_existing_book_database_is_migrated_without_conversion(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    with sqlite3.connect(tmp_path / "account.db") as connection:
        connection.execute("CREATE TABLE books (id TEXT PRIMARY KEY, name TEXT NOT NULL, currency TEXT NOT NULL, categories_json TEXT NOT NULL, tags_json TEXT NOT NULL, budget TEXT NOT NULL, created_at TEXT NOT NULL)")
        connection.execute("INSERT INTO books VALUES ('old','Existing','USD','[]','[]','2.00','2026-01-01')")
    init_db()
    init_db()
    with sqlite3.connect(tmp_path / "account.db") as connection:
        assert connection.execute("SELECT name,currency,budget,description,icon,cover_image FROM books WHERE id='old'").fetchone() == ("Existing", "USD", "2.00", "", "book", None)
