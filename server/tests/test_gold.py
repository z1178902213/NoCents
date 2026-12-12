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
    assert item["history"] == [{"date": "2026-12-11", "price": "791.00", "grams": "4",
                               "profit": "1.00", "balance": "3164.00", "stale": False}]
    assert client.get(book + "/summary").json() == before
    assert client.get(book + "/records").json() == client.get(book + "/accounts").json() == []
    other = "/api/books/" + make_book(client)["id"] + "/gold/" + account
    assert client.put(other, json=payload).status_code == 404
    assert client.delete(other).status_code == 404
    assert client.delete(path + "/" + account).status_code == 200
    assert not client.get(path).json()
    with get_connection() as db:
        assert not db.execute("SELECT * FROM gold_daily").fetchall()


def test_missing_quotes_and_outage(client, market, monkeypatch):
    clock, book = market
    path = book + "/gold"
    client.post(path, json={"name": "黄金", "grams": "0.0001"})
    clock["now"] += timedelta(days=1)
    gold.tick()
    item = client.get(path).json()[0]
    assert item["history"][0]["profit"] is None
    assert item["balance"] == "0.08" and item["today_profit"] == "0.00"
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
