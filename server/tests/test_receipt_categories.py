import json

from server.ai import _candidate
from server.db import get_connection
from .conftest import PNG, expense_payload, make_book, wait_task
from .test_backend import configure_ai


def taxonomy(client):
    book = make_book(client)
    categories = [
        {"id": "food", "name": "餐饮"}, {"id": "shopping", "name": "购物"}, {"id": "other", "name": "其他"},
        {"id": "cafe", "name": "咖啡茶饮", "parent_id": "food"},
        {"id": "takeout", "name": "外卖", "parent_id": "food"},
        {"id": "ai", "name": "AI 订阅"},
        {"id": "parts", "name": "数码配件", "parent_id": "shopping"},
    ]
    response = client.patch("/api/books/" + book["id"], json={"categories": categories})
    assert response.is_success
    return book["id"]


def test_new_book_presets_support_detailed_spending_and_scenario_tags(client):
    book = make_book(client)
    by_name = {c["name"]: c for c in book["categories"]}
    assert len(by_name) == len(book["categories"])
    for parent, name in [("交通", "地铁轻轨"), ("养宠", "宠物医疗"), ("餐饮", "咖啡茶饮"),
                         ("用车", "停车费"), ("数字服务", "AI 订阅"), ("居家", "水费")]:
        assert by_name[name]["parent_id"] == by_name[parent]["id"]
    assert {"订阅", "通勤", "外卖", "出差", "宠物", "网购"}.issubset(book["tags"])
    url = "/api/books/" + book["id"]
    client.patch(url, json={"categories": book["categories"]}).raise_for_status()
    with get_connection() as connection:
        def recognize(title, **kwargs):
            return _candidate(connection, {"book_id": book["id"], "id": "t", "images_json": '["a"]'},
                              expense_payload(None, title=title, **kwargs), 0)
        row = recognize("冰拿铁外卖", tags=["外卖", "外卖", "无效"])
        assert row["category_id"] == by_name["咖啡茶饮"]["id"]
        assert by_name["外卖"]["id"] in row["additional_category_ids"]
        assert row["tags"].count("外卖") == 1 and "饮品" in row["tags"] and "无效" not in row["tags"]
        sub = recognize("ChatGPT Plus 续费")
        assert {"订阅", "数字消费"} <= set(sub["tags"])
        train = recognize("高铁车票")
        assert train["category_id"] == by_name["火车高铁"]["id"]
        assert {"工作", "出差", "通勤", "旅行"}.isdisjoint(train["tags"])
        unknown = recognize("扫码支付", note="招商银行信用卡支付")
        assert not unknown["category_id"] and not unknown["tags"]
        assert not recognize("咖啡外卖", type="transfer")["tags"]
        cable = recognize("数据线")
        assert cable["category_id"] == by_name["数据线"]["id"]
        assert by_name["数码配件"]["id"] not in cable["additional_category_ids"]
        assert "数码" in cable["tags"]
        assert recognize("翻译服务")["category_id"] == by_name["翻译服务"]["id"]


def test_preset_merge_keeps_existing_ids_custom_names_and_is_idempotent():
    from server.presets import extend_presets
    existing = [{"id": "meals", "name": "餐饮"}, {"id": "cafe", "name": "咖啡茶饮", "parent_id": "meals"},
                {"id": "takeout", "name": "自选"}, {"id": "mine", "name": "我的类别"}]
    merged, tags = extend_presets(existing, ["定制", "运动"])
    assert merged[:len(existing)] == existing and tags[:2] == ["定制", "运动"]
    assert len({c["id"] for c in merged}) == len(merged)
    assert [c["id"] for c in merged if c["name"] == "咖啡茶饮"] == ["cafe"]
    assert next(c for c in merged if c["name"] == "外卖")["parent_id"] == "meals"
    assert extend_presets(merged, tags) == (merged, tags)


def test_compact_catalog_round_trips_names_and_ambiguous_ids_without_guessing():
    from server.receipt_categories import prompt_catalog, decode_category_keys
    data = [{"id": "one", "name": "服务"}, {"id": "two", "name": "停车费"},
            {"id": "three", "name": "服务", "parent_id": "two"}]
    tree, keys = prompt_catalog(data)
    assert "停车费" in str(tree) and "服务" not in keys
    row = {"category_id": "停车费", "additional_category_ids": ["服务", "one"],
           "items": [{"category_id": "停车费"}]}
    decode_category_keys(row, keys)
    assert row["category_id"] == "two" and row["items"][0]["category_id"] == "two"
    assert row["additional_category_ids"] == ["服务", "one"]


def test_new_receipt_category_hints_use_existing_book_ids_and_deduplicate(client, provider):
    bid = taxonomy(client)
    configure_ai(client, provider)
    provider.response_content = json.dumps({"records": [
        expense_payload(None, title="冰咖啡外卖", category_id="food", additional_category_ids=["cafe", "food", "cafe", [], "not-in-book"]),
        expense_payload(None, title="数据线", category_id="shopping", additional_category_ids="x"),
    ]})
    base = "/api/books/" + bid
    task = client.post(base + "/recognize", files={"files": ("t.png", PNG, "image/png")}).json()
    done = wait_task(client, bid, task["id"])
    assert done["status"] == "done"
    a, b = done["result"]
    assert a["category_id"] == "cafe" and a["additional_category_ids"] == ["takeout"]
    assert b["category_id"] == "parts" and b["additional_category_ids"] == []
    prompt = provider.requests[-1]["body"]["messages"][0]["content"][0]["text"]
    assert "additional_category_ids" in prompt
    context = json.loads(prompt.split("账本上下文：")[1].split("\n补充文字：")[0])
    assert context["book"]["categories"] == {
        "": ["餐饮", "购物", "其他", "AI 订阅"], "餐饮": ["咖啡茶饮", "外卖"], "购物": ["数码配件"],
    }
    assert not client.get(base + "/records").json()


def test_receipt_category_fallback_requires_product_evidence_or_consistent_history(client):
    bid = taxonomy(client)
    def recognize(title, **kwargs):
        with get_connection() as connection:
            return _candidate(connection, {"book_id": bid, "id": "t", "images_json": '["a"]'},
                              expense_payload(None, title=title, **kwargs), 0)

    assert recognize("ChatGPT Plus 续费", category_id="other")["category_id"] == "ai"
    assert recognize("订单", note="交通银行信用卡付款")["category_id"] is None
    assert recognize("未命名商户", category_id=["bad"])["category_id"] is None
    assert recognize("仅凭店名", additional_category_ids=["parts"])["category_id"] == "parts"
    assert recognize("扫码支付", items=[{"title": "咖啡", "amount": "20", "category_id": "cafe"}])["category_id"] == "cafe"
    assert recognize("咖啡外卖", category_id="bad", merchant="便利店")["category_id"] == "cafe"
    assert recognize("数据线", type="transfer")["category_id"] is None
    assert recognize("数据线", type="refund", refund_of="old")["category_id"] is None
    path = f"/api/books/{bid}/records"
    item = expense_payload(None, title="示例商家甲", merchant="示例商家甲", category_id="food")
    assert client.post(path, json=item).is_success
    assert recognize("示例商家甲", merchant="示例商家甲")["category_id"] == "food"
    assert recognize("示例商家甲", merchant="另一商户")["category_id"] is None
    assert client.post(path, json={**item, "category_id": "shopping"}).is_success
    assert recognize("示例商家甲", merchant="示例商家甲")["category_id"] is None


def test_resolve_alternate_category_format_without_guessing_ambiguous_labels():
    from server.receipt_categories import prompt_catalog, decode_category_keys
    data = [{"id": "a", "name": "数字服务"}, {"id": "b", "name": "日用"},
            {"id": "c", "name": "AI 订阅", "parent_id": "a"},
            {"id": "d", "name": "会员", "parent_id": "a"}, {"id": "e", "name": "会员", "parent_id": "b"}]
    _, keys = prompt_catalog(data)
    row = {"category_id": " 数字服务 ＞ ＡＩ订阅 ", "additional_category_ids": ["日用/会员", "会员", "会员（d）"],
           "items": [{"category_id": "ai订阅"}]}
    decode_category_keys(row, keys)
    assert row == {"category_id": "c", "additional_category_ids": ["e", "会员", "d"], "items": [{"category_id": "c"}]}
