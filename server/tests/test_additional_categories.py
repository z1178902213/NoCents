import csv
import io
import sqlite3
import zipfile

import pytest
from openpyxl import Workbook

from .conftest import expense_payload, make_account, make_book


@pytest.fixture
def ledger(client):
    book = make_book(client)
    path = f"/api/books/{book['id']}"
    categories = [{"id": key, "name": name} for key, name in [
        ("food", "餐饮"), ("coffee", "咖啡"), ("trip", "出差"), ("rail", "铁路"),
    ]]
    client.patch(path, json={"categories": categories}).raise_for_status()
    return path


def test_multiple_categories_are_searchable_once_without_inflating_expenses(client, ledger):
    url = ledger + "/records"
    payment = expense_payload(None, id="lunch", category_id="food",
                              additional_category_ids=["trip", "food", "coffee", "trip"])
    saved = client.post(url, json=payment).json()
    assert saved["category_id"] == "food"
    assert saved["additional_category_ids"] == ["trip", "coffee"]
    assert client.post(url, json=dict(payment, additional_category_ids=["trip", "coffee"])).json() == saved
    assert client.post(url, json=dict(payment, additional_category_ids=["rail"])).status_code == 409
    for category in ("food", "trip", "coffee"):
        assert client.get(url, params={"category_id": category}).json() == [saved]
    assert client.get(url, params={"category_id": "rail"}).json() == []
    summary = client.get(ledger + "/summary").json()
    assert (summary["count"], summary["expense"], summary["balance"]) == (1, "20.00", "-20.00")
    assert summary["categories"] == [{"id": "food", "name": "餐饮", "amount": "20.00", "count": 1}]


def test_old_client_patch_preserves_links_and_explicit_empty_list_clears_them(client, ledger):
    saved = client.post(ledger + "/records", json=expense_payload(
        None, additional_category_ids=["trip", "coffee", "food", "trip"],
    )).json()
    assert (saved["category_id"], saved["additional_category_ids"]) == ("trip", ["coffee", "food"])
    url = ledger + "/records/" + saved["id"]
    assert client.patch(url, json={"note": "修改备注"}).json()["additional_category_ids"] == ["coffee", "food"]
    assert client.patch(url, json={"category_id": "coffee"}).json()["additional_category_ids"] == ["food"]
    assert client.patch(url, json={"additional_category_ids": ["rail", "rail"]}).json()["additional_category_ids"] == ["rail"]
    client.patch(url, json={"additional_category_ids": []}).raise_for_status()
    updated = client.get(ledger + "/records").json()[0]
    assert (updated["category_id"], updated["additional_category_ids"]) == ("coffee", [])


def test_invalid_links_roll_back_batch_and_in_use_categories_cannot_be_deleted(client, ledger):
    other = make_book(client, "第二账本")
    client.patch(f"/api/books/{other['id']}", json={"categories": [{"id": "foreign", "name": "另一分类"}]}).raise_for_status()
    url = ledger + "/records"
    good = expense_payload(None, category_id="food", additional_category_ids=["trip"])
    bad = dict(good, additional_category_ids=["foreign"])
    assert client.post(url + "/batch", json={"records": [good, bad]}).status_code == 400
    assert client.get(url).json() == []
    assert client.post(url, json=dict(good, additional_category_ids="trip")).status_code == 422
    saved = client.post(url, json=good).json()
    row = url + "/" + saved["id"]
    assert client.patch(row, json={"additional_category_ids": ["foreign"]}).status_code == 400
    keep_food = {"categories": [{"id": "food", "name": "餐饮"}]}
    assert client.patch(ledger, json=keep_food).status_code == 400
    assert client.get(url).json() == [saved]
    client.patch(row, json={"additional_category_ids": []}).raise_for_status()
    client.patch(ledger, json=keep_food).raise_for_status()


def test_source_id_retry_splits_and_refund_never_allocate_extra_amounts(client, ledger):
    payload = expense_payload(None, source_id="task:1", category_id="trip",
                              additional_category_ids=["food", "coffee"], items=[
                                  {"title": "午饭", "amount": "12", "category_id": "food"},
                                  {"title": "车票", "amount": "8", "category_id": "rail"},
                              ])
    url = ledger + "/records"
    first = client.post(url + "/batch", json={"records": [payload]}).json()
    assert first[0]["additional_category_ids"] == ["food", "coffee"]
    assert client.post(url + "/batch", json={"records": [payload]}).json() == first
    assert client.get(url, params={"category_id": "food"}).json() == first
    assert client.get(url, params={"category_id": "coffee"}).json() == first
    summary = client.get(ledger + "/summary").json()
    assert (summary["count"], summary["expense"]) == (1, "20.00")
    assert {r["id"]: r["amount"] for r in summary["categories"]} == {"food": "12.00", "rail": "8.00"}
    refund = expense_payload(None, type="refund", refund_of=first[0]["id"])
    client.post(url, json=refund).raise_for_status()
    summary = client.get(ledger + "/summary").json()
    assert summary["expense"] == "0.00"
    assert {r["id"]: r["amount"] for r in summary["categories"]} == {"food": "0.00", "rail": "0.00"}


def test_refund_inherits_original_filters_across_periods_without_copying_links(client, ledger):
    url = ledger + "/records"
    purchase = client.post(url, json=expense_payload(
        None, category_id="food", additional_category_ids=["trip"],
    )).json()
    refund = expense_payload(None, date="2026-12-03", amount="8", type="refund", refund_of=purchase["id"])
    returned = client.post(url, json=refund).json()
    for category in ("food", "trip"):
        assert client.get(url, params={"category_id": category, "start": "2026-12-01"}).json() == [returned]
    assert returned["category_id"] is None and returned["additional_category_ids"] == []
    assert client.get(ledger + "/summary").json()["categories"] == [
        {"id": "food", "name": "餐饮", "amount": "12.00", "count": 2},
    ]
    client.patch(url + "/" + returned["id"], json={"category_id": "coffee"}).raise_for_status()
    assert client.get(url, params={"category_id": "trip"}).json() == [purchase]


def test_conversion_preserves_associations_on_personal_share_only(client, ledger):
    account = make_account(client, ledger.split("/")[-1])["id"]
    saved = client.post(ledger + "/records", json=expense_payload(
        account, category_id="food", additional_category_ids=["trip"],
    )).json()
    advance = {"id": "split", "record_id": saved["id"], "title": "午餐", "account_id": account,
               "amount": "20", "date": "2026-11-18", "personal_amount": "8"}
    transfer = client.post(ledger + "/advances", json=advance).json()
    assert transfer["additional_category_ids"] == []
    [share] = client.get(ledger + "/records", params={"category_id": "trip"}).json()
    assert (share["type"], share["category_id"], share["amount"]) == ("expense", "food", "8.00")


def test_links_survive_export_import_and_legacy_sheet_remains_readable(client, ledger):
    client.post(ledger + "/records", json=expense_payload(
        None, category_id="food", additional_category_ids=["trip", "rail"],
    )).raise_for_status()
    csv_data = client.get(ledger + "/export?format=csv").content.decode("utf-8-sig")
    [row] = list(csv.DictReader(io.StringIO(csv_data)))
    assert row["商品类别"] == "餐饮"
    assert "出差" in row["关联分类"] and "铁路" in row["关联分类"]
    target = f"/api/books/{make_book(client)['id']}"
    categories = [{"id": key, "name": name} for key, name in [
        ("meal", "餐饮"), ("work", "出差"), ("train", "铁路"),
    ]]
    client.patch(target, json={"categories": categories}).raise_for_status()
    preview_url = target + "/imports/preview"
    exported = client.get(ledger + "/export").content
    preview = client.post(preview_url, files={"file": ("multi.xlsx", exported)}).json()
    assert preview["rows"][0]["additional_category_ids"] == ["work", "train"]
    client.post(target + "/imports/commit", json={"session_id": preview["session_id"]}).raise_for_status()
    assert client.get(target + "/records").json()[0]["additional_category_ids"] == ["work", "train"]
    legacy = Workbook()
    legacy.active.append(["日期", "类型", "商品类别", "商品名称", "金额"])
    legacy.active.append(["2026-12-15", "支出", "餐饮", "午饭", "11"])
    buf = io.BytesIO()
    legacy.save(buf)
    old = client.post(preview_url, files={"file": ("old.xlsx", buf.getvalue())}).json()
    assert old["rows"][0]["category_id"] == "meal"
    assert old["rows"][0]["additional_category_ids"] == []


def test_import_preview_normalizes_category_names_and_reports_unknown_associations(client, ledger):
    workbook = Workbook()
    workbook.active.append(["日期", "类型", "商品类别", "商品名称", "金额", "关联分类"])
    workbook.active.append(["2026-12-15", "支出", "", "午饭", "11", "餐饮、出差、餐饮、未知"])
    buf = io.BytesIO()
    workbook.save(buf)
    preview = client.post(ledger + "/imports/preview", files={"file": ("multi.xlsx", buf.getvalue())}).json()
    [row] = preview["rows"]
    assert row["category_id"] == "food"
    assert row["additional_category_ids"] == ["trip"]
    assert any("未知" in warning for warning in preview["warnings"])


def test_category_name_containing_a_separator_roundtrips(client, ledger):
    categories = [{"id": "a", "name": "交通"}, {"id": "b", "name": "日常、差旅"}, {"id": "c", "name": "共享"}]
    client.patch(ledger, json={"categories": categories}).raise_for_status()
    client.post(ledger + "/records", json=expense_payload(None, category_id="a", additional_category_ids=["b", "c"])).raise_for_status()
    sheet = client.get(ledger + "/export").content
    preview = client.post(ledger + "/imports/preview", files={"file": ("mixed.xlsx", sheet)}).json()
    assert preview["rows"][0]["additional_category_ids"] == ["b", "c"]


def test_same_named_subcategories_keep_separate_paths_in_export(client, ledger):
    categories = [
        {"id": "a", "name": "日常"}, {"id": "b", "name": "差旅"},
        {"id": "a1", "name": "餐饮", "parent_id": "a"}, {"id": "b1", "name": "餐饮", "parent_id": "b"},
    ]
    client.patch(ledger, json={"categories": categories}).raise_for_status()
    client.post(ledger + "/records", json=expense_payload(None, category_id="b1", additional_category_ids=["a1"])).raise_for_status()
    sheet = client.get(ledger + "/export").content
    preview = client.post(ledger + "/imports/preview", files={"file": ("nested.xlsx", sheet)}).json()
    [row] = preview["rows"]
    assert (row["category_id"], row["additional_category_ids"]) == ("b1", ["a1"])


def test_legacy_database_and_new_backup_preserve_primary_category(client, ledger, tmp_path):
    url = ledger + "/records"
    client.post(url, json=expense_payload(None, category_id="food", additional_category_ids=["trip"])).raise_for_status()
    backup = client.get("/api/backup").content
    with zipfile.ZipFile(io.BytesIO(backup)) as archive:
        snapshot = tmp_path / "old.db"
        snapshot.write_bytes(archive.read("account.db"))
    db = sqlite3.connect(snapshot)
    try:
        if "additional_category_ids_json" in {row[1] for row in db.execute("PRAGMA table_info(records)")}:
            db.execute("ALTER TABLE records DROP COLUMN additional_category_ids_json")
            db.commit()
    finally:
        db.close()
    legacy = io.BytesIO()
    with zipfile.ZipFile(legacy, "w") as archive:
        archive.write(snapshot, "account.db")
    for content, links in [(legacy.getvalue(), []), (backup, ["trip"])]:
        client.post("/api/backup/restore", files={"file": ("archive.zip", content)}).raise_for_status()
        [saved] = client.get(url).json()
        assert (saved["amount"], saved["category_id"], saved["additional_category_ids"]) == ("20.00", "food", links)
