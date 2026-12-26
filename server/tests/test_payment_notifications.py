import json

from .conftest import make_book, make_account
from .test_backend import configure_ai


def test_notification_enrichment_never_posts_or_sends_payment_fields(client, provider):
    configure_ai(client, provider)
    book = make_book(client)
    make_account(client, book["id"], "测试银行卡（9876）")
    url = f"/api/books/{book['id']}"
    provider.response_content = json.dumps({"records": [{
        "title": "示例美式", "category_id": "咖啡茶饮", "additional_category_ids": ["外卖", "不存在"],
        "tags": ["外卖", "不存在"], "amount": "999", "account_id": "fake", "date": "2001-01-01"
    }]})
    request = {"merchant": "示例咖啡店", "source": "支付宝", "type": "expense"}
    response = client.post(url + "/payment-suggestion", json=request)
    assert response.status_code == 200
    result = response.json()
    assert set(result) == {"title", "category_id", "additional_category_ids", "tags"}
    names = {c["id"]: c["name"] for c in book["categories"]}
    assert names[result["category_id"]] == "咖啡茶饮"
    assert [names[key] for key in result["additional_category_ids"]] == ["外卖"]
    assert "外卖" in result["tags"] and "不存在" not in result["tags"]
    prompt = json.dumps(provider.requests[-1]["body"], ensure_ascii=False)
    assert "示例咖啡店" in prompt and "9876" not in prompt and "image_url" not in prompt
    assert client.get(url + "/records").json() == []
    assert client.get(url + "/tasks").json() == []
    for invalid in [{"account": "1234"}, {"merchant": "验证码123456"}, {"type": "transfer"}, {"body": "隐私"}]:
        assert client.post(url + "/payment-suggestion", json={**request, **invalid}).status_code == 422
    assert len(provider.requests) == 1


def test_notification_model_failure_returns_no_draft_and_no_leak(client, provider):
    configure_ai(client, provider)
    url = "/api/books/" + make_book(client)["id"]
    provider.response_content = "not a valid response"
    response = client.post(url + "/payment-suggestion", json={"merchant": "超市", "source": "微信支付", "type": "expense"})
    assert response.status_code == 502 and provider.response_content not in response.text
    assert client.get(url + "/tasks").json() == []
