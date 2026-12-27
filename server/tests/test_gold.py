import io
import sqlite3
import zipfile
from contextlib import closing
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from server import gold
from server.db import get_connection, init_db
from .conftest import make_book


@pytest.fixture
def market(client, monkeypatch):
    client.app.state.gold_worker.shutdown()
    state = {"now": datetime(2026, 12, 11, 23, 25, tzinfo=gold.BEIJING), "price": "790"}
    monkeypatch.setattr(gold, "now_bj", lambda: state["now"])
    monkeypatch.setattr(gold, "fetch_quote", lambda: (Decimal(state["price"]), state["now"].date()))
    return state, "/api/books/" + make_book(client)["id"]


def quote(clock, price, minutes=10):
    clock["price"] = price
    clock["now"] += timedelta(minutes=minutes)
    gold.tick()


def holding(client, book, grams, **fields):
    path = book + "/gold"
    result = client.post(path, json={"name": "积存金", "grams": grams, **fields})
    result.raise_for_status()
    return path + "/" + result.json()["id"]


def test_price_source():
    html = """<h1>上海黄金交易所2026年12月12日延时行情</h1>
    <table><tr><th>合约</th><th>最高价</th><th>最新价</th></tr>
    <tr><td>iAu99.99</td><td>900</td><td>888</td></tr>
    <tr><td>Au99.99</td><td>810</td><td><span>797.0</span></td></tr></table>"""
    day = date(2026, 12, 12)
    assert gold.parse_quote(html, day) == (Decimal("797"), day)
    for bad in ["0", "NaN", "-5", "9e30", ""]:
        with pytest.raises(ValueError):
            gold.parse_quote(html.replace("797.0", bad), day)
    with pytest.raises(ValueError):
        gold.parse_quote(html, date(2026, 12, 10))


def test_profit_weight_adjustment_midnight_and_restart(client, market):
    clock, book = market
    path = book + "/gold"
    before = client.get(book + "/summary").json()
    payload = {"name": "积存金", "grams": "2.5000", "icon": "gold"}
    account = client.post(path, json=payload).json()["id"]
    assert client.get(path).json()[0]["balance"] is None
    gold.tick()
    assert client.get(path).json()[0]["balance"] == "1975.00"
    clock["price"] = "792"
    clock["now"] += timedelta(minutes=9)
    gold.tick()
    assert client.get(path).json()[0]["price"] == "790.00"
    clock["now"] += timedelta(minutes=1)
    gold.tick()
    assert client.put(path + "/" + account, json={**payload, "grams": "4"}).status_code == 200
    assert client.get(path).json()[0]["today_profit"] == "5.00"
    clock["price"] = "791"
    clock["now"] += timedelta(minutes=15)
    gold.tick()
    assert client.get(path).json()[0]["today_profit"] == "1.00"
    clock["price"] = "790.50"
    clock["now"] += timedelta(minutes=10)
    assert clock["now"].hour == 0
    gold.tick()
    init_db()
    gold.tick()
    item = client.get(path).json()[0]
    assert item["today_profit"] == "-2.00"
    assert (item["return_pct"], item["return_base"], item["trades"]) == ("-0.0632", "3164.00", [])
    assert item["history"] == [{"date": "2026-12-11", "price": "791.00", "grams": "4",
                               "profit": "1.00", "balance": "3164.00", "stale": False,
                               "return_pct": "0.0316", "return_base": "3163.00", "trades_complete": True,
                               "trades": [
                                   {"time": "23:25", "before_grams": "0", "after_grams": "2.5", "price": None,
                                    "amount": None, "stale": True, "actual": False},
                                   {"time": "23:35", "before_grams": "2.5", "after_grams": "4", "price": "792.00",
                                    "amount": "1188.00", "stale": False, "actual": False},
                               ]}]
    assert client.get(book + "/summary").json() == before
    assert client.get(book + "/records").json() == client.get(book + "/accounts").json() == []
    other = "/api/books/" + make_book(client)["id"] + "/gold/" + account
    assert client.put(other, json=payload).status_code == 404
    assert client.delete(other).status_code == 404
    assert client.delete(path + "/" + account).status_code == 200
    assert not client.get(path).json()
    with get_connection() as db:
        assert not db.execute("SELECT * FROM gold_daily").fetchall()
        assert not db.execute("SELECT * FROM gold_trades").fetchall()


def test_reducing_halfway_through_a_loss_keeps_opening_value(client, market):
    clock, book = market
    url = holding(client, book, "100")
    quote(clock, "100", 0)
    quote(clock, "99", 35)  # New day, opening value 100 × 100.
    client.put(url, json={"name": "黄金", "grams": "50", "expected_grams": "100.0000"}).raise_for_status()
    client.put(url, json={"name": "改名", "grams": "50.00"}).raise_for_status()
    quote(clock, "98")
    [item] = client.get(book + "/gold").json()
    assert (item["today_profit"], item["return_base"], item["return_pct"]) == ("-150.00", "10000.00", "-1.5000")
    assert item["trades_complete"] and item["trades"] == [
        {"time": "00:00", "before_grams": "100", "after_grams": "50", "price": "99.00",
         "amount": "4950.00", "actual": False, "stale": False},
    ]
    clock["now"] += timedelta(days=1)
    [next_day] = client.get(book + "/gold").json()
    previous = next_day["history"][0]
    assert (previous["profit"], previous["return_pct"], previous["trades"]) == ("-150.00", "-1.5000", item["trades"])
    assert next_day["return_base"] == "4900.00" and next_day["trades"] == []


def test_execution_prices_are_local_and_trades_keep_order(client, market):
    clock, book = market
    url = holding(client, book, "10")
    quote(clock, "100", 0)
    holding(client, book, "1")
    client.put(url, json={"name": "黄金", "grams": "15", "trade_price": "95"}).raise_for_status()
    client.put(url, json={"name": "黄金", "grams": "6", "trade_price": "102.0"}).raise_for_status()
    first, other = client.get(book + "/gold").json()
    assert first["price"] == other["price"] == "100.00"
    assert other["today_profit"] == "0.00" and first["today_profit"] == "43.00"
    assert first["trades"][1:] == [
        {"time": "23:25", "before_grams": "10", "after_grams": "15", "price": "95.00",
         "amount": "475.00", "actual": True, "stale": False},
        {"time": "23:25", "before_grams": "15", "after_grams": "6", "price": "102.00",
         "amount": "918.00", "actual": True, "stale": False},
    ]
    quote(clock, "90")
    first, other = client.get(book + "/gold").json()
    assert (first["today_profit"], first["return_base"], first["return_pct"]) == ("-17.00", "1475.00", "-1.1525")
    assert other["today_profit"] == "-10.00"


def test_day_return_uses_subcent_profit_before_rounding_and_has_no_cap(client, market):
    clock, book = market
    holding(client, book, "0.0001")
    quote(clock, "100", 0)
    assert client.get(book + "/gold").json()[0]["return_pct"] == "0.0000"
    quote(clock, "101")
    [item] = client.get(book + "/gold").json()
    assert (item["today_profit"], item["return_pct"]) == ("0.00", "1.0000")
    quote(clock, "401")
    assert client.get(book + "/gold").json()[0]["return_pct"] == "301.0000"
    quote(clock, "99")
    clock["now"] += timedelta(minutes=10)
    [item] = client.get(book + "/gold").json()
    assert item["history"][0]["return_pct"] == "-1.0000"


def test_subcent_base_is_not_reported_as_zero(client, market):
    clock, book = market
    holding(client, book, "0.0001", trade_price="0.01")
    quote(clock, "0.02", 0)
    [item] = client.get(book + "/gold").json()
    assert (item["return_base"], item["return_pct"]) == ("0.000001", "100.0000")
    quote(clock, "0.03", 35)
    [next_day] = client.get(book + "/gold").json()
    assert next_day["history"][0]["return_base"] == "0.000001"
    assert (next_day["return_base"], next_day["return_pct"]) == ("0.000002", "50.0000")


def test_stale_addition_does_not_earn_on_old_price_move(client, market):
    clock, book = market
    url = holding(client, book, "10")
    quote(clock, "100", 0)
    clock["now"] += timedelta(minutes=21)
    client.put(url, json={"name": "黄金", "grams": "14"}).raise_for_status()
    [item] = client.get(book + "/gold").json()
    assert item["return_pct"] is item["return_base"] is None
    assert item["trades"][-1] == {
        "time": "23:46", "before_grams": "10", "after_grams": "14", "price": "100.00",
        "amount": "400.00", "actual": False, "stale": True,
    }
    init_db()
    quote(clock, "90", 0)
    [fresh] = client.get(book + "/gold").json()
    assert (fresh["today_profit"], fresh["return_base"], fresh["return_pct"]) == ("-100.00", "1360.00", "-7.3529")
    assert fresh["trades"] == item["trades"]
    client.put(url, json={"name": "黄金", "grams": "0"}).raise_for_status()
    [sold] = client.get(book + "/gold").json()
    assert (sold["balance"], sold["return_pct"]) == ("0.00", "-7.3529")
    clock["now"] += timedelta(days=1)
    [empty] = client.get(book + "/gold").json()
    assert empty["history"][0]["return_pct"] == "-7.3529"
    assert empty["trades"] == [] and empty["return_pct"] is None


def test_missing_quotes_and_outage(client, market, monkeypatch):
    clock, book = market
    path = book + "/gold"
    client.post(path, json={"name": "黄金", "grams": "0.0001"})
    initial = client.get(path).json()[0]
    assert initial["trades"][0]["price"] is initial["trades"][0]["amount"] is None
    assert initial["return_base"] is initial["return_pct"] is None
    clock["now"] += timedelta(days=1)
    gold.tick()
    item = client.get(path).json()[0]
    assert item["history"][0]["profit"] is None
    assert item["balance"] == "0.08" and item["today_profit"] == "0.00"
    assert item["return_pct"] is item["history"][0]["return_pct"] is None
    assert item["history"][0]["trades"] == initial["trades"]
    clock["now"] += timedelta(minutes=25)
    with monkeypatch.context() as m:
        def offline():
            raise OSError("offline")
        m.setattr(gold, "fetch_quote", offline)
        with pytest.raises(OSError):
            gold.tick()
    item = client.get(path).json()[0]
    assert item["stale"] and item["price"] == "790.00"
    clock["now"] += timedelta(days=2)
    clock["price"] = "820"
    gold.tick()
    item = client.get(path).json()[0]
    assert len(item["history"]) == 3
    assert item["today_profit"] is None
    assert item["history"][0]["profit"] is None
    assert item["history"][0]["stale"]
    assert item["return_pct"] is item["history"][0]["return_pct"] is None
    quote(clock, "800", 35)
    [recovered] = client.get(path).json()
    assert recovered["return_pct"] == "-2.4390"


def test_unpriced_sale_keeps_that_day_unknown(client, market):
    clock, book = market
    url = holding(client, book, "2")
    client.put(url, json={"name": "黄金", "grams": "1", "trade_price": "100"}).raise_for_status()
    quote(clock, "101", 0)
    [item] = client.get(book + "/gold").json()
    assert item["today_profit"] is item["return_base"] is item["return_pct"] is None
    assert item["trades"][1]["actual"] and item["trades"][1]["amount"] == "100.00"
    quote(clock, "102", 35)
    [next_day] = client.get(book + "/gold").json()
    assert (next_day["today_profit"], next_day["return_pct"]) == ("1.00", "0.9901")
    assert next_day["history"][0]["return_pct"] is None


def test_mixed_costs_before_first_quote_and_exit_without_quote(client, market):
    clock, book = market
    url = holding(client, book, "2", trade_price="80")
    client.put(url, json={"name": "黄金", "grams": "0", "trade_price": "90"}).raise_for_status()
    [closed] = client.get(book + "/gold").json()
    assert closed["price"] is None and closed["balance"] == "0.00"
    assert (closed["today_profit"], closed["return_base"], closed["return_pct"]) == ("20.00", "160.00", "12.5000")
    clock["now"] += timedelta(days=1)
    client.put(url, json={"name": "黄金", "grams": "2", "trade_price": "90"}).raise_for_status()
    client.put(url, json={"name": "黄金", "grams": "3"}).raise_for_status()
    assert client.get(book + "/gold").json()[0]["today_profit"] is None
    quote(clock, "100", 0)
    [item] = client.get(book + "/gold").json()
    assert (item["today_profit"], item["return_base"], item["return_pct"]) == ("20.00", "280.00", "7.1429")
    assert item["history"][0]["return_pct"] == "12.5000"


def test_actual_sale_after_midnight_survives_no_new_market_quote(client, market):
    clock, book = market
    url = holding(client, book, "3")
    quote(clock, "100", 0)
    clock["now"] += timedelta(minutes=35)
    client.put(url, json={"name": "黄金", "grams": "0", "trade_price": "97"}).raise_for_status()
    clock["now"] += timedelta(days=1)
    [item] = client.get(book + "/gold").json()
    sold = item["history"][0]
    assert (sold["profit"], sold["return_base"], sold["return_pct"]) == ("-9.00", "300.00", "-3.0000")
    assert sold["trades"][0]["actual"] and sold["trades"][0]["amount"] == "291.00"
    assert item["return_pct"] is None


def test_previous_day_reference_does_not_invent_flat_returns(client, market):
    clock, book = market
    url = holding(client, book, "10")
    quote(clock, "100", 0)
    clock["now"] += timedelta(minutes=35)
    [open_day] = client.get(book + "/gold").json()
    assert open_day["stale"] and open_day["return_base"] == "1000.00"
    assert open_day["return_pct"] is open_day["today_profit"] is None
    client.put(url, json={"name": "黄金", "grams": "0"}).raise_for_status()
    [closed] = client.get(book + "/gold").json()
    assert closed["trades"][0]["stale"] and closed["trades"][0]["price"] == "100.00"
    assert closed["return_pct"] is closed["today_profit"] is None
    clock["now"] += timedelta(days=1)
    [next_day] = client.get(book + "/gold").json()
    assert next_day["history"][0]["profit"] is next_day["history"][0]["return_pct"] is None


def test_price_validation_and_compare_and_set_do_not_create_phantom_trades(client, market):
    clock, book = market
    url = holding(client, book, "0")
    [empty] = client.get(book + "/gold").json()
    assert empty["trades"] == [] and empty["return_pct"] is None
    payload = {"name": "积存金", "grams": "1", "expected_grams": "0"}
    for invalid in ("0", "0.00", "-3", "0.001", "1e3", "NaN", "", "100000000", 3.14):
        assert client.put(url, json={**payload, "trade_price": invalid}).status_code == 422
    assert client.put(url, json={**payload, "expected_grams": "-1"}).status_code == 422
    assert client.put(url, json={**payload, "grams": "0", "trade_price": "1"}).status_code == 400
    client.put(url, json={**payload, "trade_price": "2.50"}).raise_for_status()
    assert client.put(url, json={**payload, "grams": "2", "name": "过期"}).status_code == 409
    quote(clock, "3", 0)
    [item] = client.get(book + "/gold").json()
    assert item["name"] == "积存金" and item["grams"] == "1" and len(item["trades"]) == 1
    assert (item["today_profit"], item["return_pct"]) == ("0.50", "20.0000")


def test_inactive_then_new_holding(client, market):
    clock, book = market
    path = book + "/gold"
    payload = {"name": "黄金", "grams": "5"}
    account = client.post(path, json=payload).json()["id"]
    gold.tick()
    client.put(path + "/" + account, json={**payload, "grams": "0"})
    clock["now"] += timedelta(days=3)
    clock["price"] = "880"
    gold.tick()
    client.put(path + "/" + account, json=payload)
    cached = client.get(path).json()[0]
    assert cached["balance"] == "3950.00" and cached["stale"]
    assert cached["price"] == "790.00" and cached["today_profit"] is None
    gold.tick()
    assert client.get(path).json()[0]["today_profit"] == "0.00"


def test_backup_round_trip_legacy_unknown_and_bad_gold_trade(client, market, tmp_path):
    clock, book = market
    url = holding(client, book, "10")
    quote(clock, "100", 0)
    quote(clock, "101", 35)
    client.put(url, json={"name": "黄金", "grams": "9", "trade_price": "102"}).raise_for_status()
    original = client.get(book + "/gold").json()
    backup = client.get("/api/backup").content
    snapshot = tmp_path / "old.db"

    def restore_edited(script):
        with zipfile.ZipFile(io.BytesIO(backup)) as archive:
            snapshot.write_bytes(archive.read("account.db"))
        with closing(sqlite3.connect(snapshot)) as db:
            db.executescript(script)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            archive.write(snapshot, "account.db")
        return client.post("/api/backup/restore", files={"file": ("gold.zip", buf.getvalue())})

    assert original[0]["return_pct"] == "1.1000"
    assert restore_edited("UPDATE gold_trades SET time='25:00'").status_code == 400
    assert restore_edited("UPDATE gold_trades SET price='NaN'").status_code == 400
    assert restore_edited("DROP TABLE gold_trades").status_code == 400
    assert restore_edited("UPDATE gold_accounts SET return_base='NaN'").status_code == 400
    assert restore_edited("UPDATE gold_accounts SET pending_grams='50',awaiting_basis=1").status_code == 400
    assert restore_edited("UPDATE gold_daily SET return_pct='Infinity'").status_code == 400
    assert client.get(book + "/gold").json() == original
    restore_edited("""
        DROP TABLE gold_trades;
        ALTER TABLE gold_accounts DROP COLUMN return_base;
        ALTER TABLE gold_accounts DROP COLUMN trades_complete;
        ALTER TABLE gold_accounts DROP COLUMN pending_grams;
        ALTER TABLE gold_daily DROP COLUMN return_base;
        ALTER TABLE gold_daily DROP COLUMN return_pct;
        ALTER TABLE gold_daily DROP COLUMN trades_complete;
    """).raise_for_status()
    init_db()
    [legacy] = client.get(book + "/gold").json()
    assert legacy["today_profit"] == "11.00" and legacy["history"][0]["balance"] == "1000.00"
    for day in (legacy, legacy["history"][0]):
        assert day["trades"] is day["return_pct"] is day["return_base"] is None
        assert not day["trades_complete"]
    client.put(url, json={"name": "黄金", "grams": "8"}).raise_for_status()
    [partial] = client.get(book + "/gold").json()
    assert not partial["trades_complete"] and len(partial["trades"]) == 1
    assert partial["return_pct"] is None
    quote(clock, "102", 1440)
    [next_day] = client.get(book + "/gold").json()
    assert next_day["trades_complete"] and next_day["trades"] == []
    assert next_day["return_pct"] == "0.9901"
    assert not next_day["history"][0]["trades_complete"] and next_day["history"][0]["trades"] == partial["trades"]
    clock["now"] -= timedelta(days=1)
    client.post("/api/backup/restore", files={"file": ("gold.zip", backup)}).raise_for_status()
    assert client.get(book + "/gold").json() == original


@pytest.mark.parametrize("failure", ["zero", "network"])
def test_weekend_close(monkeypatch, client, failure):
    client.app.state.gold_worker.shutdown()
    path = "/api/books/" + make_book(client)["id"] + "/gold"
    now = datetime(2026, 12, 12, 12, tzinfo=gold.BEIJING)
    monkeypatch.setattr(gold, "now_bj", lambda: now)

    def page(url):
        if url == gold.SOURCE:
            if failure == "network":
                raise gold.httpx.ConnectError("offline")
            return """上海黄金交易所2026年12月12日延时行情<table><tr><th>合约</th><th>最新价</th></tr>
            <tr><td>Au99.99</td><td>0.0</td></tr></table>"""
        assert url.startswith(gold.DAILY + "?start_date=") and url.endswith("end_date=2026-12-12")
        return """<table><tr><!--<th>序号</th>--><th>日期</th><th>合约</th><th>收盘价</th></tr>
        <tr><td>2026-12-11</td><td>iAu99.99</td><td>800</td></tr>
        <tr><td>2026-12-13</td><td>Au99.99</td><td>801</td></tr>
        <tr><td>2026-12-12</td><td>Au99.99</td><td>0</td></tr>
        <tr><td>2026-12-11</td><td>Au99.99</td><td>789.99</td></tr>
        <tr><td>2026-12-10</td><td>Au99.99</td><td>811</td></tr></table>"""

    monkeypatch.setattr(gold, "_page", page)
    client.post(path, json={"name": "黄金", "grams": "2"})
    gold.tick()
    item = client.get(path).json()[0]
    assert item["source_day"] == "2026-12-11" and item["stale"]
    assert item["balance"] == "1579.98" and item["today_profit"] == "0.00"
    with pytest.raises(ValueError):
        gold.parse_close("<table></table>", now.date())


def test_input_and_account_icon(client, market):
    _, book = market
    for grams in ["-1", "1.00001", "100000000", "NaN", "1e30", ""]:
        assert client.post(book + "/gold", json={"name": "黄金", "grams": grams}).status_code == 422
    path = book + "/accounts"
    row = client.post(path, json={"name": "卡片", "icon": "icbc"}).json()
    assert row["icon"] == "icbc"
    assert client.patch(path + "/" + row["id"], json={"name": "卡"}).json()["icon"] == "icbc"
    assert client.patch(path + "/" + row["id"], json={"icon": ""}).json()["icon"] == ""
    assert client.patch(path + "/" + row["id"], json={"icon": "<url>"}).status_code == 422
