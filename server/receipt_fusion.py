"""Conservative consensus across independently normalized receipt candidates."""
from __future__ import annotations

from copy import deepcopy
import json
import re
import unicodedata

from .receipt_dates import clear_shared_times


_FIELDS = ("type", "currency", "amount", "date", "account_id", "to_account_id",
           "to_amount", "category_id", "images")
_HINTS = {"account_id": "account_suggestion", "to_account_id": "to_account_suggestion"}


def _label(value: str) -> str:
    label = re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", value).casefold())
    return "" if label in {"待补充", "消费", "付款", "支付", "扫码支付", "收款", "转账", "退款"} else label


def _score(a: dict, b: dict) -> int:
    """Zero means there is insufficient evidence of the same transaction."""
    left, right = set(a["images"]), set(b["images"])
    if left and right and left.isdisjoint(right):
        return 0
    merchants = _label(a["merchant"]), _label(b["merchant"])
    titles = _label(a["title"]), _label(b["title"])
    merchant = all(merchants) and merchants[0] == merchants[1]
    title = all(titles) and titles[0] == titles[1]
    price = bool(a["amount"]) and a["amount"] == b["amount"]
    day = bool(a["date"]) and a["date"][:10] == b["date"][:10]
    if all(merchants) and not merchant:
        return 0
    if not left or not right:
        if not (price and day and (merchant or title)):
            return 0
    elif not merchant and not title:
        if all(titles):
            return 0
        if not price:
            # Unique anonymous receipt. For a statement this low score will
            # either lose to a stronger match or tie, leaving it unassigned.
            return int(left == right)
    # A transaction clock may distinguish repeated purchases. The screenshot clock cannot.
    same_time = (a.get("time_source") == b.get("time_source") == "explicit"
                 and a.get("transaction_time") == b.get("transaction_time"))
    # A closer text match must be able to beat a swapped amount on a statement.
    return 5 * title + 5 * merchant + 3 * price + 2 * (left == right) + day + same_time + (a["type"] == b["type"])


def _best(scores) -> int | None:
    high = max(scores, default=0)
    return scores.index(high) if high and scores.count(high) == 1 else None


def _align(groups: list[dict[int, dict]], batch: list[dict], model: int) -> None:
    # Strip only generated IDs when eliminating a model's repeated answer.
    unique = {}
    for row in batch:
        key = json.dumps({k: v for k, v in row.items() if k not in ("id", "source_id")}, sort_keys=True)
        unique.setdefault(key, row)
    # Mutual unique best matches only. Check every vote so an A+B attribution
    # cannot indirectly merge two payments from disjoint images A and B.
    scores = [[min(_score(previous, row) for previous in group.values()) for group in groups]
              for row in unique.values()]
    preferred = [_best(column) for column in zip(*scores)]
    for index, row in enumerate(unique.values()):
        match = _best(scores[index])
        if match is not None and preferred[match] == index:
            groups[match][model] = row
        else:
            groups.append({model: row})


def _confirmed_extra(group: dict[int, dict], accepted: list[dict[int, dict]]) -> bool:
    """Require two witnesses to a missed payment, not just a different description."""
    votes = list(group.values())
    if len(votes) < 2 or not all(row["images"] and row["amount"] for row in votes):
        return False
    if any(row[field] != votes[0][field] for row in votes for field in ("amount", "currency", "type")):
        return False
    for other in accepted:
        # If the same source or identity could explain both rows, the models
        # must independently have observed two separate payments.
        if len(group.keys() & other.keys()) >= 2:
            continue
        for a in votes:
            for b in other.values():
                if (not b["images"] or set(a["images"]).intersection(b["images"])
                        or (a["amount"] == b["amount"] and a["date"] == b["date"]
                            and (a["merchant"] == b["merchant"] or a["title"] == b["title"]))):
                    return False
    return True


def _value(row: dict, field: str):
    if field in _HINTS:
        return row[field], row.get(_HINTS[field])
    if field in ("images", "additional_category_ids", "tags"):
        return frozenset(row[field])
    return row[field]


def _winner(rows: list[dict], *fields: str) -> dict:
    """Pick the most agreement on related fields, preserving priority on ties."""
    def support(row: dict) -> int:
        return sum(_value(row, field) == _value(other, field) for other in rows for field in fields)
    return max(rows, key=support)


def _fuse_date_time(rows: list[dict], compatible: list[dict], result: dict, conflicts: list[str]) -> None:
    # A payment date from the chosen receipt outranks repeated votes for the capture day.
    same = [row for row in compatible if row["amount"] == result["amount"]
            and set(row["images"]) == set(result["images"])]
    reported = [row for row in same if row["date"] and row["date_source"] in ("explicit", "relative")]
    dates = [row for row in rows if row["date"]]
    dated = [row for row in dates if row["date_source"] not in ("unknown", "local")]
    date = _winner(reported or dated or dates or rows, "date")
    result.update(date=date["date"], date_source=date["date_source"])
    # Keep a rejected transaction date from contributing its own clock.
    votes = [row for row in same if row.get("transaction_time")
             and (row not in reported or row["date"][:10] == date["date"][:10])]
    for sources in (("explicit",), ("exif", "media", "capture", "filename"), ("status_bar",)):
        timed = [row for row in votes if row.get("time_source") in sources]
        if timed:
            if len({row["transaction_time"] for row in timed}) > 1:
                conflicts.append("transaction_time")
            best = _winner(timed, "transaction_time")
            result.update(transaction_time=best["transaction_time"], time_source=best["time_source"])
            return
    if "transaction_time" in result:
        result.update(transaction_time=None, time_source="unknown")


def _fuse(rows: list[dict], source_id: str) -> dict:
    conflicts = [field for field in _FIELDS
                 if any(_value(row, field) != _value(rows[0], field) for row in rows[1:])]
    kind = _winner(rows, "type")["type"]
    typed = [row for row in rows if row["type"] == kind]
    currency = _winner(typed, "currency")["currency"]
    compatible = [row for row in typed if row["currency"] == currency]
    # Preserve item amounts and refund references with their own payment.
    amount = _winner([row for row in compatible if row["amount"]] or compatible, "amount")
    result = dict(amount, id=rows[0]["id"], source_id=source_id,
                  fusion_votes=len(rows), fusion_conflicts=conflicts)
    if "amount" in conflicts or "currency" in conflicts:
        amounts = dict.fromkeys((row["amount"], row["currency"]) for row in rows)
        result["fusion_amounts"] = [list(pair) for pair in amounts]
    if "date" in conflicts:
        result["fusion_dates"] = list(dict.fromkeys(row["date"][:10] for row in rows))
    result["images"] = _winner(rows, "images")["images"]
    _fuse_date_time(rows, compatible, result, conflicts)
    classified = [row for row in typed if row["category_id"] not in (None, "other")]
    primary = _winner(classified or typed, "category_id")["category_id"]
    category = _winner([row for row in typed if row["category_id"] == primary], "additional_category_ids", "tags")
    for field in ("category_id", "additional_category_ids", "tags"):
        result[field] = category[field]
    # A transfer must keep an observed source, destination and exchange amount
    # together. Independent votes could even create a transfer to itself.
    if kind == "transfer":
        same_amount = [row for row in compatible if row["amount"] == amount["amount"]]
        account = _winner(same_amount, "account_id", "to_account_id", "to_amount")
        result["to_amount"] = account["to_amount"]
    else:
        # No evidence is not a vote against a unique existing card. Preserve
        # disagreement safeguards for conflicting suggestions and transfers.
        identified = [row for row in compatible if row["account_id"] or row.get("account_suggestion")]
        account = _winner(identified or compatible, "account_id")
        result["to_amount"] = None
    for side, hint in _HINTS.items():
        result[side] = account[side]
        result.pop(hint, None)
        # Suggestions create accounts on confirmation. A majority alone
        # cannot authorize a disputed card, currency or image attribution.
        if account.get(hint) and not {side, "type", "currency", "images"}.intersection(conflicts):
            result[hint] = account[hint]
    # A synthesized combination may no longer identify the ledger entry that
    # generated the original duplicate hint.
    identity = ("type", "currency", "amount", "date", "account_id", "to_account_id", "to_amount", "title", "merchant")
    result["duplicate_id"] = next((row["duplicate_id"] for row in rows if row.get("duplicate_id")
                                   and row.get("transaction_time") == result.get("transaction_time")
                                   and (result.get("time_source") != "explicit" or row.get("time_source") == "explicit")
                                   and all(_value(row, k) == _value(result, k) for k in identity)), None)
    uncertain = [field for row in rows for field in row["uncertain"]]
    result["uncertain"] = list(dict.fromkeys(uncertain + conflicts))
    return deepcopy(result)


def fuse_candidates(batches: list[list[dict]], task_id: str) -> list[dict]:
    """Fuse successful batches in priority order, regardless of completion time."""
    groups: list[dict[int, dict]] = []
    for model, batch in enumerate(batches):
        _align(groups, batch, model)
    if not groups:
        return []
    first = next(iter(groups[0]))
    accepted = [group for group in groups if first in group]
    for group in groups:
        if first not in group and _confirmed_extra(group, accepted):
            accepted.append(group)
    rows = [_fuse(list(group.values()), f"{task_id}:{index}") for index, group in enumerate(accepted)]
    clear_shared_times(rows)
    return rows
