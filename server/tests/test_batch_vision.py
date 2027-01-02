"""Synthetic statements. Only the external completion HTTP boundary is replaced."""
import base64
import io
import json
import time
from copy import deepcopy
from json import dumps

import httpx
import pytest
from PIL import Image, ImageDraw, PngImagePlugin

from server import ai, config
from .conftest import make_account, make_book


BOOK = {
    "id": "test-book", "name": "私密账本", "currency": "CNY",
    "categories": [
        {"id": "food", "name": "餐饮"},
        {"id": "coffee", "name": "咖啡茶饮", "parent_id": "food"},
        {"id": "delivery", "name": "外卖", "parent_id": "food"},
        {"id": "income", "name": "收入"},
    ],
    "tags": ["饮品", "外卖", "自提"],
}
ACCOUNTS = [{"id": "secret-card", "name": "家庭存款", "opening_balance": "91009.88"}]
CONTEXT = {
    "page": 3, "local_day": "2027-01-02",
    "image_day": {"source": "capture", "day": "2027-01-01", "time": "14:33"},
}


def screenshot(height=850, *, width=800):
    # Each scan line encodes its source y in the first pixel's colour channels.
    # The provider can read a crop's location without knowing the splitting algorithm.
    image = Image.new("RGB", (width, height), "white")
    for y in range(height):
        image.putpixel((0, y), (y // 256, y % 256, 0))
    output = io.BytesIO()
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text("description", "private metadata")
    image.save(output, format="PNG", pnginfo=metadata)
    return output.getvalue()


def payment(position, **changes):
    return {"position": position, "title": "午餐", "merchant": "小店", "type": "expense",
            "currency": "CNY", "amount": "12.34", **changes}


def one(**changes):
    return {"rows": [payment(.5, date="2026-12-31", **changes)],
            "row_count": 1, "subtotal": changes.get("amount", "12.34")}


@pytest.fixture()
def gateway(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("MAGPIE_INTERNAL_URL", raising=False)
    config.update_settings({"ai_provider": "magpie", "magpie_url": "http://mock.invalid",
                            "ai_model": "vision-main", "ai_api_key": "test-token"})
    requests = []

    def respond(handler):
        def post(url, *, json, **kwargs):
            assert url == "http://mock.invalid/v1/chat/completions"
            parts = json["messages"][0]["content"]
            pictures = [part["image_url"]["url"] for part in parts if part["type"] == "image_url"]
            crop = None
            if pictures:
                picture, = pictures
                crop = Image.open(io.BytesIO(base64.b64decode(picture.split(",")[1])))
                crop.load()
                assert "private metadata" not in str(crop.info)
            requests.append(json)
            payload = handler(crop, json["model"])
            return httpx.Response(200, request=httpx.Request("POST", url), json={"choices": [{
                "finish_reason": "length" if payload == "truncated" else "stop",
                "message": {"content": payload if isinstance(payload, str) else dumps(payload)},
            }]})

        monkeypatch.setattr(httpx, "post", post)
        return requests

    return respond


def recognize(data=None, *, cache=None, context=CONTEXT, progress=lambda *args: None):
    from server.batch_vision import recognize_page

    return recognize_page(
        data if data is not None else screenshot(), book=BOOK, accounts=ACCOUNTS, context=context,
        progress=progress, cache=cache if cache is not None else {},
    )


def extent(crop):
    high, low, _ = crop.getpixel((0, 0))
    start = high * 256 + low
    return start, start + crop.height


def test_long_statement_overlaps_keep_distinct_rows_and_inherit_header_dates(gateway):
    # The repeated purchases have the same price, merchant, title and minute.
    # Only their distinct locations on the same page prove there are two of them.
    seen = []

    def upstream(crop, model):
        top, bottom = extent(crop)
        seen.append((top, bottom))
        rows = [payment((y - top) / crop.height, **fields) for y, fields in [
            (380, {"time_source": "status_bar", "transaction_time": "14:33"}),
            (1360, {"transaction_time": "23:58:35"}),
            (1480, {"transaction_time": "23:58:35"}),
            (2260, {"status_bar_time": "14:33", "posted_date": "2027-01-02"}),
        ] if top <= y < bottom]
        groups = [{"position": (y - top) / crop.height, "date_text": label} for y, label in [
            (90, "2027年1月1日"), (1150, "12月31日"),
        ] if top <= y < bottom]
        return {"groups": groups, "rows": rows, "row_count": len(rows),
                "subtotal": {1: "12.34", 2: "24.68", 3: "37.02"}[len(rows)]}

    gateway(upstream)
    result = recognize(screenshot(2800))
    assert len(seen) >= 2 and seen[0][0] == 0 and seen[-1][1] == 2800
    assert all(a[1] > b[0] for a, b in zip(seen, seen[1:]))
    assert any(top <= 1360 < 1480 < bottom for top, bottom in seen[1:])
    assert not result["partial"]
    rows = result["rows"]
    assert [row["date"] for row in rows] == ["2027-01-01", "2026-12-31", "2026-12-31", "2026-12-31"]
    assert [row["transaction_time"] for row in rows] == [None, "23:58", "23:58", None]
    assert [row["page"] for row in rows] == [3] * 4
    assert [row["row"] for row in rows] == [1, 2, 3, 4]
    assert [round(row["position"] * 2800) for row in rows] == [380, 1360, 1480, 2260]
    assert rows[-1]["posted_date"] == "2027-01-02"


def test_bank_fields_preserve_foreign_currency_direction_and_signed_balances(gateway):
    gateway(lambda *_: {
        "opening": "-1,234.56", "closing": "-234.46", "period_start": "2026-12-01",
        "period_end": "2026-12-31", "account_text": "招商银行储蓄卡(8899)", "channel": "银行",
        "rows": [payment(.38, type="transfer", direction="in", amount="+1,000.10",
                         currency="USD", date_text="2026年12月31日 下午5:23", posted_date="2027-01-02",
                         balance="-234.46", reference="X201923002")],
        "row_count": 1, "subtotal": "1000.10",
    })
    result = recognize()
    assert (result["opening"], result["closing"]) == ("-1234.56", "-234.46")
    assert (result["period_start"], result["period_end"]) == ("2026-12-01", "2026-12-31")
    row, = result["rows"]
    assert (row["type"], row["direction"], row["reference"]) == ("transfer", "in", "X201923002")
    assert (row["amount"], row["currency"], row["balance"]) == ("1000.10", "USD", "-234.46")
    assert (row["date"], row["transaction_time"], row["posted_date"]) == ("2026-12-31", "17:23", "2027-01-02")
    assert (row["account_text"], row["channel"]) == ("招商银行储蓄卡(8899)", "银行")


def test_partial_retry_uses_json_cache_without_reusing_dates_across_a_gap(gateway):
    cache, reports, failed = {}, [], set()

    def upstream(crop, model):
        top, bottom = extent(crop)
        if top and bottom != 4050:
            failed.add((top, bottom))
            raise httpx.ReadTimeout("private provider diagnostic")
        return {"rows": [payment(.55)], "row_count": 1, "subtotal": "12.34",
                "groups": [] if top else [{"position": .01, "date_text": "2023年12月30日"}]}

    requests = gateway(upstream)
    data = screenshot(4050)
    first = recognize(data, cache=cache, progress=lambda *args: reports.append((args, json.dumps(cache))))
    assert first["partial"] and first["warnings"] and failed
    assert "private provider diagnostic" not in str(first)
    assert "test-token" not in str(cache) and "base64" not in str(cache)
    assert len(first["rows"]) == 2
    assert first["rows"][1]["date"] != "2023-12-30" and "date" in first["rows"][1]["uncertain"]
    assert any(0 < args[0] < args[1] and "12.34" in data for args, data in reports)
    assert reports[-1][0][0] == reports[-1][0][1]

    requests.clear()
    recovered = []

    def retry(crop, model):
        recovered.append(extent(crop))
        return {"rows": [payment(.45, group_date="2023年12月29日")], "row_count": 1, "subtotal": "12.34"}

    gateway(retry)
    second = recognize(data, cache=json.loads(json.dumps(cache)))
    assert not second["partial"]
    assert set(recovered) == failed and len(requests) == len(failed)
    assert [row["date"] for row in second["rows"]] == ["2023-12-30", "2023-12-29", "2023-12-29"]


@pytest.mark.parametrize("mismatch", [{"row_count": 2}, {"subtotal": "12.35"}, {"truncated": True}])
def test_bad_counts_and_one_cent_discrepancies_are_checked_again(gateway, mismatch):
    replies = iter([{**one(), **mismatch}, {
        "rows": [payment(.3, date="2026-01-01", amount="0.10"),
                 payment(.7, date="2026-01-01", amount="0.20")],
        "row_count": 2, "subtotal": "0.30",
    }])
    gateway(lambda *_: next(replies))
    result = recognize()
    assert [row["amount"] for row in result["rows"]] == ["0.10", "0.20"]
    assert not result["partial"]


def test_persistent_discrepancy_is_not_cached_as_a_balanced_result(gateway):
    cache = {}
    requests = gateway(lambda *_: {**one(), "subtotal": "9.10"})
    first = recognize(cache=cache)
    assert first["partial"] and any("小计" in warning for warning in first["warnings"])
    assert len(requests) > 1
    gateway(lambda *_: one(amount="9.10"))
    retry = recognize(cache=json.loads(json.dumps(cache)))
    assert not retry["partial"] and retry["rows"][0]["amount"] == "9.10"


def test_token_truncation_uses_smaller_overlapping_crops_and_resumes_only_failed_crop(gateway):
    cache, windows = {}, []

    def upstream(crop, model):
        top, bottom = extent(crop)
        windows.append((top, bottom))
        if crop.height == 1500:
            return "truncated"
        if top:
            raise httpx.ConnectError("private")
        return one(amount="7.89")

    gateway(upstream)
    data = screenshot(1500)
    assert recognize(data, cache=cache)["partial"]
    assert len(windows) == 3 and windows[1][1] > windows[2][0]
    resumed = []
    gateway(lambda crop, _: resumed.append(extent(crop)) or one(amount="8.90"))
    result = recognize(data, cache=json.loads(json.dumps(cache)))
    assert not result["partial"] and resumed == [windows[-1]]
    assert [row["amount"] for row in result["rows"]] == ["7.89", "8.90"]


def test_magpie_votes_are_aligned_by_position_and_disputed_amounts_need_review(gateway):
    model = "workbuddy/deepseek-v4.1-flash"
    config.update_settings({"ai_model": model, "ai_fusion_models": ["a", "b"]})

    def upstream(crop, name):
        first = payment(.18, date="2026-12-01", amount="10" if name == model else "11")
        second = payment(.82, date="2026-12-01", amount="10", category_id="咖啡茶饮",
                         additional_category_ids=["餐饮", "外卖", "外卖", "坏分类"], tags=["自提", "坏标签"])
        return {"rows": [first, second] if name == model else [second, first],
                "row_count": 2, "subtotal": "20" if name == model else "21"}

    requests = gateway(upstream)
    result = recognize()
    assert {r["model"]: r["max_tokens"] for r in requests} == {model: 16384, "a": 4096, "b": 4096}
    first, second = result["rows"]
    assert first["amount"] == "11.00" and "amount" in first["uncertain"]
    assert second["amount"] == "10.00" and "amount" not in second["uncertain"]
    assert second["category_id"] == "coffee" and second["additional_category_ids"] == ["delivery"]
    assert set(second["tags"]) == {"自提", "饮品", "外卖"}


def test_changed_provider_and_unreadable_input_never_reach_the_gateway(gateway):
    requests = gateway(lambda *_: one())
    plan = ai._model_plan(config.get_raw_settings())
    config.update_settings({"ai_model": "new"})
    for result in [recognize(context={**CONTEXT, "model_plan": plan}), recognize(b"not an image")]:
        assert result["partial"] and not result["rows"] and result["warnings"]
    assert not requests


def test_enrichment_sends_only_minimal_redacted_labels_and_never_changes_facts(gateway):
    from server.batch_vision import enrich_rows

    rows = [
        payment(.1, title="琥珀特饮 13300001111", merchant="城市门店 a@b.com", amount="16.99",
                date="2026-04-08", balance="233.44", reference="secret-ref", note="保密备注"),
        payment(.4, title="已有分类", category_id="food"),
        payment(.8, title="还款信息", type="transfer"),
    ]
    original = deepcopy(rows)
    calls = gateway(lambda *_: {"rows": [{
        "index": 0, "category_id": "咖啡茶饮", "tags": ["自提", "无效"], "title": "伪造", "amount": "0.01",
        "type": "income", "reference": "伪造", "date": "2025-01-01", "merchant": "伪造",
    }]})
    result = enrich_rows(rows, book=BOOK, accounts=ACCOUNTS, progress=lambda *_: None)
    assert result == [{**rows[0], "category_id": "coffee", "tags": result[0]["tags"],
                       "additional_category_ids": []}, *rows[1:]]
    assert rows == original and set(result[0]["tags"]) == {"自提", "饮品"}
    serialized = json.dumps(calls, ensure_ascii=False)
    assert "琥珀特饮" in serialized
    for private in ("13300001111", "a@b.com", "16.99", "2026-04-08", "233.44", "secret-ref", "保密备注",
                    "已有分类", "还款信息", "家庭存款", "secret-card", "91009.88", "私密账本", "image_url"):
        assert private not in serialized


def test_missing_or_unavailable_model_keeps_structured_rows_usable(gateway):
    from server.batch_vision import enrich_rows

    def unavailable(*_):
        raise httpx.ReadTimeout("no provider")

    gateway(unavailable)
    rows = [payment(.4, title="未归类消费", amount="9.09")]
    assert enrich_rows(rows, book=BOOK, accounts=ACCOUNTS, progress=lambda *_: None) == rows
    config.update_settings({"ai_model": ""})
    assert enrich_rows(rows, book=BOOK, accounts=ACCOUNTS, progress=lambda *_: None) == rows
    result = recognize()
    assert result["partial"] and not result["rows"] and result["warnings"]


def test_explicit_period_and_posted_day_outrank_the_capture_year(gateway):
    gateway(lambda *_: {
        "period_start": "2023-12-15", "period_end": "2024-01-14",
        "groups": [{"position": .15, "date_text": "2024年1月"}],
        "rows": [
            payment(.2, date_text="13日 12:30"),
            payment(.4, date_text="1月10日"),
            payment(.6, date_text="12月31日", posted_date="2024年1月2日"),
            payment(.8, date_text="2023-12-30T21:55:20+08:00"),
        ],
        "row_count": 4, "subtotal": "49.36",
    })
    rows = recognize()["rows"]
    assert [(r["date"], r["transaction_time"]) for r in rows] == [
        ("2024-01-13", "12:30"), ("2024-01-10", None), ("2023-12-31", None), ("2023-12-30", "21:55"),
    ]
    assert all("date" not in row["uncertain"] for row in rows)
    gateway(lambda *_: {"rows": [payment(.5, date_text="12/31", posted_date="2024-01-02")],
                         "row_count": 1, "subtotal": "12.34"})
    assert recognize()["rows"][0]["date"] == "2023-12-31"


def test_following_group_year_can_resolve_first_yearless_header_and_invalid_days_remain_unknown(gateway):
    gateway(lambda *_: {
        "groups": [{"position": .01, "date_text": "1月1日"}, {"position": .45, "date_text": "2023年12月31日"}],
        "rows": [
            payment(.1, date_text="上午8:09"),
            payment(.2, date_text="2023-02-29"),
            payment(.6, date_text="14:33", time_source="status_bar"),
            payment(.9, date_text="昨日"),
        ],
        "row_count": 4, "subtotal": "49.36",
    })
    first, bad, next_day, relative = recognize()["rows"]
    assert (first["date"], first["transaction_time"]) == ("2024-01-01", "08:09")
    assert not bad["date"] and "date" in bad["uncertain"]
    assert (next_day["date"], next_day["transaction_time"]) == ("2023-12-31", None)
    assert relative["date"] == "2026-12-31"


def test_pending_entries_do_not_turn_into_expenses_and_money_keeps_its_unit(gateway):
    cache = {}
    gateway(lambda *_: {
        "rows": [
            payment(.1, group_date="2026-12-10", status="等待付款", account_text="零钱", channel="微信支付"),
            payment(.3, currency="美元", amount="US$ 1,100.31", type="income", status="已到账",
                    account_text="信用卡 1234 5678 9000 9999"),
            payment(.7, type="expense", direction="in", status="已退款"),
        ],
        "row_count": 3, "subtotal": "1124.99",
    })
    result = recognize(cache=cache)
    assert not result["partial"]
    ignored, accepted, suspicious = result["rows"]
    assert (ignored["type"], ignored["account_text"]) == ("ignore", "微信零钱")
    assert (accepted["amount"], accepted["currency"], accepted["direction"]) == ("1100.31", "USD", "in")
    assert accepted["account_text"].endswith("9999") and "5678" not in str(cache)
    assert suspicious["type"] == "expense" and "direction" in suspicious["uncertain"]


def test_enrichment_uses_local_evidence_before_sending_labels_and_preserves_user_tags(gateway):
    from server.batch_vision import enrich_rows

    rows = [payment(.1, title="拿铁咖啡", tags=["原始标签"]),
            payment(.2, title="转账给张三"), payment(.3, title="张四", merchant="张四"),
            payment(.4, title="消费", merchant="李四"), payment(.5, title="门店点餐", tags=["自提"])]
    calls = gateway(lambda *_: {"rows": [{"index": 0, "category_id": "餐饮", "tags": ["外卖"]}]})
    result = enrich_rows(rows, book=BOOK, accounts=ACCOUNTS, progress=lambda *_: None)
    assert result[0]["category_id"] == "coffee" and set(result[0]["tags"]) == {"饮品", "原始标签"}
    assert result[1:4] == rows[1:4]
    assert set(result[4]["tags"]) == {"外卖", "自提"}
    sent = json.dumps(calls, ensure_ascii=False)
    assert "门店点餐" in sent
    assert all(raw not in sent for raw in ("拿铁咖啡", "张三", "张四", "李四"))


def test_screenshot_request_drops_secrets_unrelated_context_and_hidden_pixels(gateway):
    data = io.BytesIO()
    image = Image.new("RGBA", (200, 300), (114, 100, 0, 0))
    image.putpixel((1, 1), (32, 31, 32, 255))
    image.save(data, format="PNG")

    def upstream(crop, model):
        assert crop.getpixel((0, 0)) == (255, 255, 255)
        assert crop.getpixel((1, 1)) == (32, 31, 32)
        return one()

    calls = gateway(upstream)
    context = {**CONTEXT, "note": "餐饮账单 password=hunter2，解压密码：12345", "unrelated": "private-id"}
    assert recognize(data.getvalue(), context=context)["rows"]
    sent = json.dumps(calls, ensure_ascii=False)
    assert "餐饮账单" in sent
    for raw in ("hunter2", "12345", "private-id", "91009.88", "私密账本", "家庭存款"):
        assert raw not in sent


def test_two_model_disagreement_on_headers_and_totals_cannot_be_cached_as_complete(gateway):
    config.update_settings({"ai_fusion_models": ["backup"]})
    cache = {}

    def disputed(crop, name):
        day, balance = ("2026-11-20", "100") if name == "backup" else ("2026-11-21", "110")
        return {"groups": [{"position": .1, "date_text": day}], "closing": balance,
                "rows": [payment(.5)], "row_count": 1, "subtotal": "12.34"}

    gateway(disputed)
    first = recognize(cache=cache)
    assert first["partial"] and first["warnings"] and not first.get("closing")
    assert "date" in first["rows"][0]["uncertain"]
    gateway(lambda crop, name: disputed(crop, "backup"))
    second = recognize(cache=json.loads(json.dumps(cache)))
    assert not second["partial"] and second["closing"] == "100.00"
    assert second["rows"][0]["date"] == "2026-11-20"


def test_independent_check_cannot_shrink_the_target_count_to_explain_away_a_missing_row(gateway):
    replies = iter([{**one(), "row_count": 2}, one()])
    gateway(lambda *_: next(replies))
    result = recognize()
    assert result["partial"] and result["warnings"]
    assert result["rows"][0]["uncertain"]


def test_ambiguous_overlap_cannot_silently_hide_or_double_charge_a_transaction(gateway):
    def upstream(crop, model):
        top, _ = extent(crop)
        rows = [payment((y - top) / crop.height, date="2026-01-01", **fields) for y, fields in [
            (1320, {"amount": "13.34" if top else "12.34"}),
            (1420, {"reference": "other" if top else "first"}),
            (1500, {"transaction_time": "11:20" if top else "10:20"}),
        ]]
        return {"rows": rows, "row_count": 3, "subtotal": "38.02" if top else "37.02"}

    gateway(upstream)
    rows = recognize(screenshot(2800))["rows"]
    assert len(rows) == 5
    assert "amount" in rows[0]["uncertain"]
    assert {r["reference"] for r in rows[1:3]} == {"other", "first"}
    assert {r["transaction_time"] for r in rows[3:]} == {"11:20", "10:20"}
    assert all(row["uncertain"] for row in rows)


def test_empty_or_unparseable_model_output_is_not_silently_saved_as_an_empty_page(gateway):
    seen = []
    gateway(lambda *_: {"rows": [], "row_count": 0, "subtotal": "0.00"})
    result = recognize(progress=lambda done, total, message: seen.append((done, total)))
    assert result["partial"] and result["warnings"] and seen[-1] == (1, 1)
    gateway(lambda *_: '{"rows":[{"merchant":"sensitive-data"}]')
    invalid = recognize()
    assert invalid["partial"] and "sensitive-data" not in str(invalid)


def test_fusion_failure_in_one_model_does_not_hide_valid_rows_or_diagnostics(gateway):
    config.update_settings({"ai_fusion_models": ["backup"]})

    def upstream(crop, model):
        if model == "vision-main":
            raise httpx.ReadTimeout("private name")
        return one(amount="8.75", reference="A12345")

    gateway(upstream)
    first = recognize()
    assert not first["partial"] and first["warnings"] and "private name" not in str(first)
    assert [r["amount"] for r in first["rows"]] == ["8.75"]


def test_cache_is_scoped_to_page_content_and_not_mutated_by_callers(gateway):
    cache = {}
    requests = gateway(lambda *args: one(amount="4.01", tags=["自提"]))
    first = recognize(cache=cache)
    first["rows"][0]["tags"].clear()
    first["rows"][0]["amount"] = "90"
    again = recognize(cache=cache)
    assert again["rows"][0]["tags"] == ["自提"] and again["rows"][0]["amount"] == "4.01"
    assert len(requests) == 1
    gateway(lambda *args: one(amount="4.02"))
    other = recognize(screenshot(851), cache=cache)
    assert other["rows"][0]["amount"] == "4.02"


def test_fusion_without_positions_does_not_create_duplicate_single_payments(gateway):
    config.update_settings({"ai_fusion_models": ["backup"]})
    gateway(lambda *_: {"records": [payment(None, date="2026-10-10", transaction_time="14:30")],
                         "row_count": 1, "subtotal": "12.34"})
    row, = recognize()["rows"]
    assert row["amount"] == "12.34" and row["transaction_time"] == "14:30"
    assert row.get("position") is None


def test_printed_year_month_and_day_groups_override_the_device_clock(gateway):
    gateway(lambda *_: {
        "groups": [
            {"date_text": "2024年", "position": .02}, {"date_text": "1月", "position": .05},
            {"date_text": "2023年", "position": .5}, {"date_text": "12月", "position": .55},
        ],
        "rows": [
            payment(.1, date_text="1日 12:03"), payment(.2, date_text="1月1日"),
            payment(.6, date_text="31日"), payment(.8, date_text="12月30日"),
        ],
        "row_count": 4, "subtotal": "49.36",
    })
    rows = recognize()["rows"]
    assert [r["date"] for r in rows] == ["2024-01-01", "2024-01-01", "2023-12-31", "2023-12-30"]
    assert rows[0]["transaction_time"] == "12:03"
    assert all("date" not in r["uncertain"] for r in rows)


def test_requested_month_only_helps_when_the_visible_month_matches(gateway):
    gateway(lambda *_: {"rows": [payment(.1, date_text="8月12日"), payment(.7, date_text="9月18日")],
                         "row_count": 2, "subtotal": "24.68"})
    result = recognize(context={**CONTEXT, "month": "2023-08"})
    first, second = result["rows"]
    assert first["date"] == "2023-08-12" and "date" in first["uncertain"]
    assert second["date"] != "2023-08-18" and "date" in second["uncertain"]


def test_rejected_date_cannot_supply_the_winning_date_with_an_unrelated_clock(gateway):
    config.update_settings({"ai_fusion_models": ["v2", "v3"]})

    def upstream(crop, name):
        return {
            "rows": [
                payment(.2, date="2026-01-03" if name == "v2" else "2026-01-01",
                        transaction_time="10:12" if name == "v2" else None),
                payment(.8, date="2026-01-01", type="transfer", direction="out",
                        account_text="现金", to_account_text="微信零钱" if name == "vision-main" else "支付宝余额"),
            ],
            "row_count": 2, "subtotal": "24.68",
        }

    gateway(upstream)
    dated, transfer = recognize()["rows"]
    assert dated["date"] == "2026-01-01" and "date" in dated["uncertain"]
    assert dated["transaction_time"] is None
    assert transfer["to_account_text"] == "支付宝余额" and "to_account_text" in transfer["uncertain"]


def test_visual_repetition_triggers_a_recount_even_if_the_model_omits_a_row_from_its_own_count(gateway):
    output = io.BytesIO()
    image = Image.new("RGB", (640, 1000), "white")
    pen = ImageDraw.Draw(image)
    for y in (140, 300, 460, 620, 780):
        pen.text((80, y), "Demo store", font_size=36, fill="black")
        pen.text((510, y), "12.34", font_size=36, fill="black")
    image.save(output, format="PNG")
    rows = [payment(y, date_text="2026-10-10") for y in (.16, .32, .48, .64, .80)]
    incomplete = {"rows": rows[:4], "row_count": 4, "subtotal": "49.36"}
    complete = {"rows": rows, "row_count": 5, "subtotal": "61.70"}
    answers = iter([incomplete, complete])
    gateway(lambda *_: next(answers))
    recovered = recognize(output.getvalue())
    assert len(recovered["rows"]) == 5 and not recovered["partial"]
    gateway(lambda *_: incomplete)
    suspect = recognize(output.getvalue())
    # Visual cadence alone is a hint, never a reason to block otherwise confirmed rows.
    assert suspect["warnings"] and len(suspect["rows"]) == 4
    assert not suspect["partial"]


@pytest.mark.parametrize("layout", ["one-column", "short", "continuous", "irregular"])
def test_non_statement_shapes_do_not_trigger_a_visual_recount(gateway, layout):
    output = io.BytesIO()
    image = Image.new("RGB", (640, 1000), "white")
    pen = ImageDraw.Draw(image)
    lines = (100, 230, 360, 490, 620, 750)
    if layout == "short":
        lines = lines[:4]
    if layout == "irregular":
        lines = (90, 185, 480, 760, 900)
    for y in lines:
        pen.text((80, y), "Phone label", font_size=36, fill="black")
        if layout != "one-column":
            pen.text((510, y), "12.34", font_size=36, fill="black")
        if layout == "continuous":
            pen.text((330, y), "paragraph", font_size=36, fill="black")
    image.save(output, format="PNG")
    calls = gateway(lambda *_: one())
    result = recognize(output.getvalue())
    assert len(calls) == 1 and not result["warnings"]


def test_corrupt_dates_missing_amounts_and_non_numeric_fields_cannot_fabricate_a_payment(gateway):
    gateway(lambda *_: {
        "rows": [
            payment(.25, amount="1e99", date="2026-02-31"),
            payment(.45, amount="nan", date_text="2027-01-02"),
            payment(.8, amount="12.34", date_text="2026-12-13", type=[], tags=[{"tag": "invalid"}]),
        ],
        "row_count": 3, "subtotal": "12.34",
    })
    result = recognize()
    assert result["partial"]
    row, = result["rows"]
    assert row["amount"] == "12.34" and "type" in row["uncertain"]


def test_failed_checks_do_not_supply_balance_evidence_for_other_crops(gateway):
    def upstream(crop, _):
        top, _ = extent(crop)
        if top:
            return {"rows": [payment(.7)], "row_count": 1, "subtotal": "12.34"}
        return {**one(group_date="2026年12月31日"), "subtotal": "12.30", "opening": "500", "closing": "487.66"}

    gateway(upstream)
    result = recognize(screenshot(2800))
    assert result["partial"] and "opening" not in result and "closing" not in result
    assert not result["rows"][1]["date"] and "date" in result["rows"][1]["uncertain"]


def test_time_or_amount_disagreements_explain_why_a_row_needs_review(gateway):
    config.update_settings({"ai_fusion_models": ["other"]})
    gateway(lambda _, model: one(transaction_time="11:20" if model == "other" else "10:20"))
    row, = recognize()["rows"]
    assert {"row", "transaction_time"} <= set(row["uncertain"]) and "时间" in row["reason"]
    gateway(lambda _, model: one(amount="1.12" if model == "other" else "1.13"))
    row, = recognize()["rows"]
    assert "amount" in row["uncertain"] and "金额" in row["reason"]


def test_amount_unit_is_preserved_when_the_currency_column_is_absent(gateway):
    gateway(lambda *_: {
        "rows": [payment(.2, group_date="2026-12-01", currency="", amount="55.49美元"),
                 payment(.5, currency="", amount="HK$40.51")], "row_count": 2, "subtotal": "96.00",
    })
    rows = recognize()["rows"]
    assert [(r["amount"], r["currency"]) for r in rows] == [("55.49", "USD"), ("40.51", "HKD")]


def test_overlap_does_not_merge_two_conflicting_month_day_labels(gateway):
    def upstream(crop, _):
        top, _ = extent(crop)
        row = payment((1400 - top) / crop.height, date_text="1月1日" if top == 0 else "12月31日")
        return {"rows": [row], "row_count": 1, "subtotal": "12.34"}

    gateway(upstream)
    rows = recognize(screenshot(2800))["rows"]
    assert [r["date"] for r in rows] == ["2027-01-01", "2026-12-31"]
    assert all("row" in r["uncertain"] for r in rows)


def test_explicit_orientation_and_no_exif_survive_crop_preparation(gateway):
    data = io.BytesIO()
    picture = Image.new("RGB", (800, 500), "white")
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "private metadata"
    picture.save(data, "JPEG", exif=exif)

    def upstream(crop, _):
        assert crop.size == (500, 800)
        assert not dict(crop.getexif())
        return one()

    gateway(upstream)
    assert not recognize(data.getvalue())["partial"]


def test_repeated_labels_are_classified_once_and_bad_indices_cannot_change_another_row(gateway):
    from server.batch_vision import enrich_rows

    rows = [payment(0, title="门店特供", amount="2.00"),
            payment(0, title="门店特供", amount="3.00"), payment(0, title="其他产品")]
    calls = gateway(lambda *_: {"rows": [
        {"index": 0, "category_id": "coffee"},
        {"index": 0, "category_id": "delivery"},
        {"index": -1, "category_id": "delivery"},
        {"index": 99, "category_id": "delivery"},
        {"index": True, "category_id": "delivery"},
    ]})
    result = enrich_rows(rows, book=BOOK, accounts=ACCOUNTS, progress=lambda *_: None)
    assert [r.get("category_id") for r in result] == ["coffee", "coffee", None]
    assert [r["amount"] for r in result] == ["2.00", "3.00", "12.34"]
    assert json.dumps(calls, ensure_ascii=False).count("门店特供") == 1


def test_year_rollover_between_two_month_only_headings(gateway):
    gateway(lambda *_: {
        "groups": [{"date_text": "2024年1月", "position": .1}, {"date_text": "12月", "position": .5}],
        "rows": [payment(.25, date_text="2日"), payment(.8, date_text="31日")],
        "row_count": 2, "subtotal": "24.68",
    })
    first, second = recognize()["rows"]
    assert (first["date"], second["date"]) == ("2024-01-02", "2023-12-31")
    assert "date" in second["uncertain"]


def test_one_ordinary_phone_screen_does_not_require_two_provider_calls(gateway):
    calls = gateway(lambda *_: one())
    result = recognize(screenshot(1800))
    assert len(result["rows"]) == len(calls) == 1


def test_unavailable_text_provider_does_not_stall_the_remaining_statement(gateway):
    from server.batch_vision import enrich_rows

    def unavailable(*_):
        raise httpx.ReadTimeout("private timeout diagnostic")

    calls = gateway(unavailable)
    rows = [payment(.5, title=f"商品 {i}") for i in range(200)]
    progress = []
    results = enrich_rows(rows, book=BOOK, accounts=[], progress=lambda *args: progress.append(args))
    assert results == rows and len(calls) == 1
    assert progress[-1][0] == progress[-1][1] and "private" not in str(progress)


@pytest.mark.parametrize("width,height,centers", [
    (800, 9500, range(110, 9440, 110)),
    # y=2921 rounds to 2916.59 in one crop, just outside the next crop's first pixel (2918).
    (480, 3840, range(40, 3830, 67)),
])
def test_long_page_repeated_payments_remain_in_order_despite_rounding_on_every_boundary(gateway, width, height, centers):

    def upstream(crop, _):
        start, end = extent(crop)
        rows = [payment(round((y - start) / crop.height, 2), date_text="2026-12-31", amount="1.01")
                for y in centers if start <= y < end]
        return {"rows": rows, "row_count": len(rows), "subtotal": f"{len(rows)}.{len(rows):02d}"}

    gateway(upstream)
    result = recognize(screenshot(height, width=width))
    assert not result["partial"] and len(result["rows"]) == len(centers)
    for y, row in zip(centers, result["rows"]):
        assert abs(y - row["position"] * height) < 9


def test_batch_worker_retry_and_commit_keep_the_previous_row_identity_when_missing_top_is_filled(gateway, client):
    book = make_book(client)
    account = make_account(client, book["id"])
    path = f"/api/books/{book['id']}"
    batches = path + "/batches"
    seen = []

    def upstream(crop, model):
        start, end = extent(crop)
        seen.append(start)
        if start == 0 and len(seen) == 1:
            raise httpx.ReadTimeout("private")
        return one(account_text="现金", transaction_time="12:30", title="同额订单")

    def wait_for_worker(response):
        assert response.is_success, response.text
        batch = response.json()
        deadline = time.monotonic() + 8
        while batch["status"] in ("queued", "processing"):
            assert time.monotonic() < deadline
            time.sleep(.02)
            batch = client.get(f"{batches}/{batch['id']}").json()
        return batch

    gateway(upstream)
    initial = wait_for_worker(client.post(batches, files={"files": ("明细.png", screenshot(2800), "image/png")},
                                          data={"options": json.dumps({"use_ai": True})}))
    assert initial["status"] == "partial" and initial["warnings"]
    assert not client.get(path + "/records").json()
    entry, = initial["entries"]
    source, = entry["sources"]
    assert source["page"] == 1 and .5 < source["position"] < 1
    assert entry["record"]["images"] == [source["image"]]
    assert entry["record"]["account_id"] == account["id"]

    target = f"{batches}/{initial['id']}"

    def commit(batch, item):
        response = client.post(target + "/commit", json={
            "revision": batch["revision"], "decisions": [{"id": item["id"], "action": "create"}],
        })
        assert response.is_success, response.text
        return response.json()

    assert commit(initial, entry)["applied"] == 1
    retry = wait_for_worker(client.post(target + "/retry", json={}))
    assert len(seen) == 3 and seen[-1] == 0
    assert retry["status"] == "ready" and retry["pending"] == retry["applied"] == 1
    previous, = [e for e in retry["entries"] if e.get("applied")]
    assert previous["id"] == entry["id"]
    added, = [e for e in retry["entries"] if not e.get("applied")]
    assert added["sources"][0]["position"] < .5
    done = commit(retry, added)
    assert done["status"] == "done" and len(client.get(path + "/records").json()) == 2
    undo = client.post(target + "/undo", json={"revision": done["revision"]})
    assert undo.is_success and not client.get(path + "/records").json()


def test_missing_year_month_sections_anchor_on_capture_but_require_date_review(gateway):
    gateway(lambda *_: {
        "groups": [{"date_text": "1月份", "position": .1}, {"date_text": "12月", "position": .55}],
        "rows": [payment(.2, date_text="1日"), payment(.65, date_text="31日 12:00")],
        "row_count": 2, "subtotal": "24.68",
    })
    first, second = recognize()["rows"]
    assert (first["date"], second["date"]) == ("2027-01-01", "2026-12-31")
    assert second["transaction_time"] == "12:00" and "date" in second["uncertain"]
    assert "date" in first["uncertain"]


def test_multiple_models_cannot_multiply_indistinguishable_rows_without_positions(gateway):
    config.update_settings({"ai_fusion_models": ["second", "third"]})
    gateway(lambda *_: {
        "rows": [payment(None, date_text="2026-12-10", transaction_time="10:10") for _ in range(2)],
        "row_count": 2, "subtotal": "24.68",
    })
    result = recognize()
    assert len(result["rows"]) == 2
    assert all(row["amount"] == "12.34" and row["date"] == "2026-12-10" for row in result["rows"])


def test_a_disputed_balance_only_invalidates_crops_that_reported_that_balance(gateway):
    cache = {}
    first_starts, retry_starts = [], []

    def upstream(crop, model):
        top, bottom = extent(crop)
        first_starts.append(top)
        payload = {**one(), "channel": "银行"}
        if bottom != 4050:
            payload["closing"] = "100" if not top else "101"
        return payload

    gateway(upstream)
    data = screenshot(4050)
    assert recognize(data, cache=cache)["partial"]
    gateway(lambda crop, _: retry_starts.append(extent(crop)[0]) or {**one(), "channel": "银行", "closing": "100"})
    updated = recognize(data, cache=json.loads(json.dumps(cache)))
    assert not updated["partial"] and updated["closing"] == "100.00"
    assert retry_starts == first_starts[:-1]


def test_wallet_channel_on_rows_prevents_using_wallet_balances_for_a_bank_account(gateway):
    from server.statement_balance import evidence

    gateway(lambda *_: {**one(channel="微信支付"), "opening": "120", "closing": "107.66"})
    result = recognize()
    assert result.get("channel") == "微信支付"
    options = {"mode": "reconcile", "month": "2026-12"}
    proof = evidence(options, [result], {"type": "bank"}, [])
    assert "opening" not in proof and "closing" not in proof


@pytest.mark.parametrize("width,height,spacing,max_height", [
    # y=940 rounds to 944.64 on the first crop and 938.10 on its smaller neighbour.
    (720, 2015, 100, 600),
    # y=1849 appears in three crops, of heights 1856, 631 and 631, at 1856, 1849.25 and 1845.93.
    (1440, 4608, 201, 800),
])
def test_overlap_precision_on_asymmetric_and_triple_crops(gateway, width, height, spacing, max_height):
    centers = range(40, height - 10, spacing)

    def upstream(crop, _):
        top, bottom = extent(crop)
        if top and crop.height >= max_height:
            return "truncated"
        rows = [payment(round((y - top) / crop.height, 2), date="2026-12-31", amount="1")
                for y in centers if top <= y < bottom]
        return {"rows": rows, "row_count": len(rows), "subtotal": str(len(rows))}

    gateway(upstream)
    result = recognize(screenshot(height, width=width))
    assert not result["partial"] and len(result["rows"]) == len(centers)
    assert all(abs(r["position"] * height - y) <= 10 for r, y in zip(result["rows"], centers))


def regular_page(*, new_heading=False):
    centers = [328 + 164 * i + (92 if new_heading and i >= 11 else 0) for i in range(22)]
    height = centers[-1] + 82
    picture = Image.open(io.BytesIO(screenshot(height, width=820)))
    pen = ImageDraw.Draw(picture)
    pen.text((25, 185), "2026-12-30", font_size=32, fill="black")
    if new_heading:
        pen.text((25, centers[11] - 160), "2026-12-29", font_size=32, fill="black")
    for center in centers:
        pen.text((100, center - 22), "Demo store", font_size=36, fill="black")
        pen.text((643, center - 22), "-12.34", font_size=36, fill="black")
        pen.text((100, center + 26), "Time and card", font_size=24, fill="gray")
    output = io.BytesIO()
    picture.save(output, format="PNG")
    return output.getvalue(), centers


def regular_reply(crop, centers, *, break_at=None, missing_time=None, omit=None):
    top, bottom = extent(crop)
    rows = []
    for i, y in enumerate(centers):
        if not top <= y < bottom or i == omit:
            continue
        minute = 59 - i
        clock = f"10:{minute:02}" if i != break_at else "23:59"
        rows.append(payment(round((y - top) / (bottom - top), 2), date_text="2026年12月30日" if not top else "",
                            transaction_time=clock if i != missing_time else None, amount="1.10"))
    return {"row_count": len(rows), "subtotal": f"{len(rows)*110//100}.{len(rows)*110%100:02}", "rows": rows}


def test_regular_list_cuts_between_rows_and_continues_repeated_dates_across_overlap(gateway):
    page, centers = regular_page()
    windows = []

    def upstream(crop, model):
        windows.append(extent(crop))
        return regular_reply(crop, centers)

    gateway(upstream)
    result = recognize(page)
    assert not result["partial"] and len(result["rows"]) == 22
    assert len(windows) == 3
    assert all(abs(edge - y) > 60 for window in windows for edge in window for y in centers)
    assert all(row["date"] == "2026-12-30" and not row["uncertain"] for row in result["rows"])


@pytest.mark.parametrize("reason", ["time-reset", "gap", "heading", "missing-clock"])
def test_implicit_day_cannot_cross_a_new_heading_missing_row_or_clock_reset(gateway, reason):
    page, centers = regular_page(new_heading=reason == "heading")
    gateway(lambda crop, _: regular_reply(
        crop, centers, break_at=11 if reason == "time-reset" else None,
        omit=11 if reason == "gap" else None, missing_time=11 if reason == "missing-clock" else None,
    ))
    rows = recognize(page)["rows"]
    assert rows[0]["date"] == "2026-12-30"
    assert not rows[-1]["date"] and "date" in rows[-1]["uncertain"]


def test_repeated_false_cropped_edge_flag_does_not_force_splitting_after_independent_recount(gateway):
    page, centers = regular_page()

    def upstream(crop, model):
        result = regular_reply(crop, centers)
        top, end = extent(crop)
        if top and end < 3854:
            result["truncated"] = True
        return result

    calls = gateway(upstream)
    result = recognize(page)
    assert not result["partial"] and len(result["rows"]) == 22
    assert len(calls) == 4


def test_channel_and_issuer_aliases_do_not_turn_matching_accounts_into_conflicts(gateway):
    page, centers = regular_page()
    channels = iter(["微信支付账单", "微信", "WeChat Pay"])
    accounts = iter(["交行储蓄卡", "交通銀行借記卡", "交通银行"])

    def upstream(crop, _):
        return {**regular_reply(crop, centers), "channel": next(channels), "account_text": next(accounts)}

    gateway(upstream)
    result = recognize(page)
    assert not result["partial"] and not result["warnings"]
    assert result["account_text"] == "交通银行储蓄卡" and result["channel"] == "微信支付"
    assert all(row["account_text"] == "交通银行储蓄卡" for row in result["rows"])


@pytest.mark.parametrize("first,last", [
    ("交行储蓄卡(0123)", "交通银行储蓄卡(9876)"),
    ("交通銀行信用卡", "交行储蓄卡"),
    ("中行储蓄卡", "交行储蓄卡"),
])
def test_conflicting_card_tails_kinds_or_banks_stay_unresolved(gateway, first, last):
    def upstream(crop, model):
        return {**one(), "account_text": first if not extent(crop)[0] else last}

    gateway(upstream)
    result = recognize(screenshot(2800))
    assert result["partial"] and result["warnings"] and not result.get("account_text")


def test_overlap_with_abbreviated_card_and_equivalent_dates_keeps_the_stronger_visible_label(gateway):
    page, centers = regular_page()

    def upstream(crop, _):
        top, _ = extent(crop)
        result = regular_reply(crop, centers)
        for row in result["rows"]:
            if not top:
                row.update(account_text="交行借记卡（1122）")
            else:
                row.update(account_text="交通銀行", date_text="2026-12-30")
        return result

    gateway(upstream)
    result = recognize(page)
    assert len(result["rows"]) == 22
    assert result["rows"][6]["account_text"] == "交通银行储蓄卡(1122)"
    assert all(not row["uncertain"] for row in result["rows"])


def test_missing_row_date_is_resolved_by_an_explicit_header_but_a_conflicting_printed_date_is_not(gateway):
    gateway(lambda *_: {
        "groups": [{"position": .1, "date_text": "2026-12-30"}],
        "rows": [payment(.3, uncertain=["date", "tags"]), payment(.7, date_text="2026-12-28", uncertain=["date"])],
        "row_count": 2, "subtotal": "24.68",
    })
    first, second = recognize()["rows"]
    assert first["date"] == "2026-12-30" and first["uncertain"] == ["tags"]
    assert second["date"] == "2026-12-28" and "date" in second["uncertain"]


def test_visible_group_is_not_extended_past_a_strong_midnight_reversal(gateway):
    page, centers = regular_page()

    def upstream(crop, _):
        result = regular_reply(crop, centers, break_at=11)
        if extent(crop)[0] == 0:
            result["groups"] = [{"position": .08, "date_text": "2026-12-30"}]
        return result

    gateway(upstream)
    rows = recognize(page)["rows"]
    assert rows[10]["date"] == "2026-12-30"
    assert "date" in rows[11]["uncertain"] and not rows[11]["date"]
    assert "date" in rows[-1]["uncertain"] and not rows[-1]["date"]
