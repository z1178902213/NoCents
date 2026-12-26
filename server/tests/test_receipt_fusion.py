from copy import deepcopy

from server.receipt_fusion import fuse_candidates


def row(key, **fields):
    return {
        "id": key, "source_id": "old:0", "type": "expense", "currency": "CNY",
        "amount": "25.00", "date": "2026-01-02", "date_source": "explicit",
        "title": "午餐", "merchant": "面馆", "images": ["a"], "account_id": "wallet",
        "to_account_id": None, "to_amount": None, "duplicate_id": None, "uncertain": [],
        "category_id": "food", "additional_category_ids": [], "tags": [], "items": [],
        "meal_kcal": None, "note": "", "refund_of": None, **fields,
    }


def test_empty_and_partial_results_preserve_the_first_successful_batch():
    assert fuse_candidates([], "t") == fuse_candidates([[], []], "t") == []
    original = row("one", uncertain=["amount"])
    assert fuse_candidates([[], [original], []], "t") == [
        dict(original, source_id="t:0", fusion_votes=1, fusion_conflicts=[]),
    ]


def test_reordered_rows_same_price_and_same_merchant_on_distinct_images():
    a = row("a")
    b = row("b", merchant="书店", title="文具")
    c = row("c", images=["b"])
    batches = [[a, b, c], [dict(c, amount="35.00"), dict(b, account_id="card"), a]]
    before = deepcopy(batches)
    rows = fuse_candidates(batches, "test")
    assert [(r["id"], r["fusion_conflicts"]) for r in rows] == [
        ("a", []), ("b", ["account_id"]), ("c", ["amount"]),
    ]
    assert [r["source_id"] for r in rows] == ["test:0", "test:1", "test:2"]
    assert all(r["fusion_votes"] == 2 for r in rows)
    assert rows[2]["amount"] == "25.00" and "amount" in rows[2]["uncertain"]
    assert rows == fuse_candidates(batches, "test") and batches == before


def test_one_model_cannot_outvote_another_by_repeating_the_same_row():
    copy = row("other", amount="7.50")
    batches = [[row("main")], [copy, dict(copy, id="other2", source_id="old:1")]]
    result, = fuse_candidates(batches, "t")
    assert result["amount"] == "25.00" and result["fusion_votes"] == 2
    assert result["fusion_conflicts"] == ["amount"]


def test_only_independently_confirmed_missed_transactions_are_appended():
    a = row("a")
    b = row("b", merchant="书店", title="文具")
    c = row("c", images=["c"])
    unsupported = row("extra", merchant="花店", title="鲜花", images=["d"])
    rows = fuse_candidates([[a], [a, b, c, unsupported], [c, b, a]], "t")
    assert [(r["id"], r["fusion_votes"], r["source_id"]) for r in rows] == [
        ("a", 3, "t:0"), ("b", 2, "t:1"), ("c", 2, "t:2"),
    ]


def test_different_descriptions_alone_do_not_create_a_second_charge():
    other = row("other", merchant="餐厅", title="美食消费")
    rows = fuse_candidates([[row("main")], [other], [other]], "t")
    assert len(rows) == 1


def test_overlap_is_reviewed_and_must_not_bridge_disjoint_sources():
    rows = fuse_candidates([
        [row("main", images=["a", "b"])], [row("left")], [row("right", images=["b"])],
    ], "t")
    result, = rows
    assert result["fusion_votes"] == 2
    assert "images" in result["fusion_conflicts"] and "images" in result["uncertain"]
    result, = fuse_candidates([
        [row("main", images=["a", "b"])], [row("other", images=["b", "a"])],
    ], "t")
    assert result["fusion_votes"] == 2 and not result["fusion_conflicts"]


def test_amount_and_date_majority_keep_corresponding_items_and_provenance():
    wrong = row("main", duplicate_id="stale", items=[{"title": "套餐", "amount": "25.00"}])
    later = dict(date="2026-01-03", date_source="media")
    price = dict(amount="15.00", items=[{"title": "面", "amount": "15.00"}])
    result, = fuse_candidates([[wrong], [row("b", **later, **price)], [row("c", **later, **price)]], "t")
    assert (result["date"], result["date_source"]) == ("2026-01-03", "media")
    assert result["amount"] == "15.00" and result["items"] == price["items"]
    assert result["duplicate_id"] is None
    assert result["fusion_conflicts"] == ["amount", "date"]
    assert result["fusion_dates"] == ["2026-01-02", "2026-01-03"]
    assert result["fusion_amounts"] == [["25.00", "CNY"], ["15.00", "CNY"]]
    assert {"date", "amount"} <= set(result["uncertain"])


def test_account_suggestions_need_agreement_even_with_a_majority():
    hint = {"type": "credit", "name": "招商银行信用卡"}
    a = row("a", account_id=None, account_suggestion=hint, uncertain=["account_id"])
    b = dict(a, account_suggestion={"type": "credit", "name": "福建农信信用卡"})
    result, = fuse_candidates([[a], [b], [b]], "t")
    assert not result.get("account_suggestion")
    assert result["fusion_conflicts"] == ["account_id"]
    assert result["uncertain"].count("account_id") == 1
    agreed, = fuse_candidates([[a], [a]], "t")
    assert agreed["account_suggestion"] == hint and not agreed["fusion_conflicts"]
    existing, = fuse_candidates([[a], [row("b")], [row("c")]], "t")
    assert existing["account_id"] == "wallet" and not existing.get("account_suggestion")
    assert "account_id" in existing["uncertain"]


def test_transfer_destination_and_currency_are_not_mixed_with_other_transactions():
    foreign = row("first", type="transfer", currency="USD", amount="4.00", to_amount="26.00",
                  to_account_suggestion={"name": "招行信用卡", "type": "credit"})
    a = row("a", type="transfer", to_account_id="savings", to_amount="24.00")
    b = row("b", type="transfer", to_account_id="savings", to_amount="24.00")
    result, = fuse_candidates([[foreign], [a], [b]], "t")
    assert (result["currency"], result["amount"], result["to_amount"]) == ("CNY", "25.00", "24.00")
    assert result["to_account_id"] == "savings" and not result.get("to_account_suggestion")
    assert {"currency", "amount", "to_account_id", "to_amount"} <= set(result["uncertain"])
    expense, = fuse_candidates([[foreign], [row("b")], [row("c")]], "t")
    assert expense["type"] == "expense" and not expense.get("to_account_suggestion")
    assert expense["to_account_id"] is None and expense["to_amount"] is None


def test_category_vote_keeps_a_coherent_classification_without_merging_all_tags():
    a = row("a", tags=["聚餐"], additional_category_ids=["coffee"])
    b = row("b", tags=["饮品"], category_id="coffee", additional_category_ids=["takeout"])
    result, = fuse_candidates([[a], [b], [dict(b, id="c")]], "t")
    assert result["category_id"] == "coffee" and result["additional_category_ids"] == ["takeout"]
    assert result["tags"] == ["饮品"] and "category_id" in result["uncertain"]


def test_transfer_votes_never_create_a_new_pair_or_a_transfer_to_itself():
    transfers = [
        row("a", type="transfer", account_id="wallet", to_account_id="bank"),
        row("b", type="transfer", account_id="cash", to_account_id="wallet"),
        row("c", type="transfer", account_id="card", to_account_id="wallet"),
    ]
    result, = fuse_candidates([[r] for r in transfers], "t")
    assert (result["account_id"], result["to_account_id"]) in {
        (r["account_id"], r["to_account_id"]) for r in transfers
    }
    assert result["to_account_id"] == "wallet" and "to_account_id" in result["uncertain"]


def test_single_anonymous_payment_still_flags_a_price_disagreement():
    a = row("a", merchant="", title="扫码支付")
    result, = fuse_candidates([[a], [dict(a, amount="250.00")]], "t")
    assert result["fusion_votes"] == 2 and result["fusion_conflicts"] == ["amount"]
    assert result["fusion_amounts"] == [["25.00", "CNY"], ["250.00", "CNY"]]
    assert "fusion_dates" not in result


def test_ambiguous_identical_amounts_do_not_reassign_an_account_positionally():
    a = row("a", account_id="bank")
    b = row("b", account_id="cash")
    rows = fuse_candidates([[a, b], [dict(b, account_id="card")]], "t")
    assert [(r["account_id"], r["fusion_votes"]) for r in rows] == [("bank", 1), ("cash", 1)]


def test_supplementary_category_majority_wins_when_primary_categories_agree():
    a = row("a")
    b = row("b", additional_category_ids=["takeout"], tags=["外卖"])
    result, = fuse_candidates([[a], [b], [dict(b, id="c")]], "t")
    assert result["additional_category_ids"] == ["takeout"] and result["tags"] == ["外卖"]


def test_duplicate_hint_only_survives_if_it_refers_to_the_final_transfer():
    a = row("a", type="transfer", to_account_id="old", to_amount="25.00", duplicate_id="previous")
    b = row("b", type="transfer", to_account_id="new", to_amount="25.00")
    result, = fuse_candidates([[a], [b], [b]], "t")
    assert result["to_account_id"] == "new" and result["duplicate_id"] is None
    result, = fuse_candidates([[a], [b], [a]], "t")
    assert result["to_account_id"] == "old" and result["duplicate_id"] == "previous"


def test_empty_amount_is_not_a_vote_for_zero():
    incomplete = row("a", amount="", uncertain=["amount"])
    result, = fuse_candidates([[incomplete], [incomplete], [row("c")]], "t")
    assert result["amount"] == "25.00" and "amount" in result["fusion_conflicts"]


def test_missing_fields_are_not_votes_against_a_resolved_account_category_or_date():
    incomplete = row("a", category_id=None, account_id=None, date="2026-01-03", date_source="local")
    result, = fuse_candidates([[incomplete], [incomplete], [row("c")]], "t")
    assert (result["category_id"], result["account_id"], result["date"]) == ("food", "wallet", "2026-01-02")


def test_actual_transaction_time_wins_over_repeated_capture_hints():
    screenshot = row("a", transaction_time="10:02", time_source="media", duplicate_id="stale")
    status = row("b", transaction_time="10:03", time_source="status_bar")
    actual = row("c", transaction_time="09:59", time_source="explicit")
    result, = fuse_candidates([[screenshot], [screenshot], [actual]], "t")
    assert (result["transaction_time"], result["time_source"]) == ("09:59", "explicit")
    assert not result["fusion_conflicts"] and result["duplicate_id"] is None
    result, = fuse_candidates([[status], [screenshot], [status]], "t")
    assert (result["transaction_time"], result["time_source"]) == ("10:02", "media")
    result, = fuse_candidates([[screenshot], [dict(actual, transaction_time="10:02")]], "t")
    assert result["time_source"] == "explicit" and result["duplicate_id"] is None


def test_explicit_time_disagreement_requires_review_and_follows_consensus():
    a = row("a", transaction_time="12:16", time_source="explicit")
    b = row("b", transaction_time="12:18", time_source="explicit")
    result, = fuse_candidates([[a], [b], [b]], "t")
    assert result["transaction_time"] == "12:18"
    assert result["fusion_conflicts"] == result["uncertain"] == ["transaction_time"]


def test_payment_day_beats_screenshot_day_and_an_unrelated_time_is_not_combined():
    photo = row("photo", date="2026-01-03", date_source="media", transaction_time="00:02", time_source="media")
    paid = row("paid", date="2026-01-02", transaction_time="23:59", time_source="explicit")
    result, = fuse_candidates([[photo], [photo], [paid]], "t")
    assert (result["date"], result["transaction_time"]) == ("2026-01-02", "23:59")
    no_time = row("another", date="2026-01-01", transaction_time=None, time_source="unknown")
    result, = fuse_candidates([[paid], [no_time], [no_time]], "t")
    assert (result["date"], result["transaction_time"]) == ("2026-01-01", None)


def test_same_merchant_repeated_purchases_are_aligned_by_their_own_time():
    a = row("a", transaction_time="09:18", time_source="explicit")
    b = row("b", transaction_time="12:18", time_source="explicit")
    rows = fuse_candidates([[a, b], [b, a]], "t")
    assert [(r["transaction_time"], r["fusion_votes"]) for r in rows] == [("09:18", 2), ("12:18", 2)]
    shared = row("c", transaction_time="12:20", time_source="media")
    other = row("d", title="面包", merchant="烘焙店", transaction_time=None, time_source="unknown")
    rows = fuse_candidates([[shared], [shared, other], [shared, other]], "t")
    assert len(rows) == 2 and all(r["transaction_time"] is None for r in rows)


def test_fusion_does_not_copy_a_time_from_a_different_amount_or_image_set():
    bare = row("main", transaction_time=None, time_source="unknown")
    extra = row("extra", transaction_time="11:51", time_source="explicit")
    for other in (dict(extra, amount="26.00"), dict(extra, images=["a", "b"])):
        result, = fuse_candidates([[bare], [other]], "t")
        assert (result["transaction_time"], result["time_source"]) == (None, "unknown")
