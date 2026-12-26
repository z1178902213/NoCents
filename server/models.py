from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

MAX_MEAL_KCAL = 10_000
MealKcal = Annotated[int, Field(strict=True, gt=0, le=MAX_MEAL_KCAL)]
TRANSACTION_TIME_PATTERN = r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
TransactionTime = Annotated[str, StringConstraints(strip_whitespace=False, pattern=TRANSACTION_TIME_PATTERN)]


def valid_transaction_time(value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(TRANSACTION_TIME_PATTERN, value) is not None


class InputModel(BaseModel):
    model_config = ConfigDict(extra="ignore")


class Category(InputModel):
    id: str
    name: str
    icon: str | None = None
    color: str | None = None
    parent_id: str | None = None


class BookCreate(InputModel):
    name: str
    currency: str = "CNY"
    create_cash_account: bool = False
    description: str = Field(default="", max_length=240)
    icon: Literal["book", "home", "wallet", "travel", "coffee", "heart", "shopping", "briefcase", "leaf", "star"] = "book"
    cover_image: str | None = Field(default=None, max_length=160000)


class BookPatch(InputModel):
    name: str | None = None
    description: str | None = Field(default=None, max_length=240)
    icon: Literal["book", "home", "wallet", "travel", "coffee", "heart", "shopping", "briefcase", "leaf", "star"] | None = None
    cover_image: str | None = Field(default=None, max_length=160000)
    categories: list[Category] | None = None
    tags: list[str] | None = None
    budget: str | None = None


class AccountCreate(InputModel):
    prevent_duplicate: bool = False
    icon: str = Field(default="", pattern=r"^[a-zA-Z0-9_-]{0,64}$")
    name: str
    type: Literal["cash", "bank", "wallet", "credit", "asset"] = "cash"
    currency: str | None = None
    opening_balance: str = "0.00"
    credit_limit: str = "0.00"


class AccountPatch(InputModel):
    icon: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{0,64}$")
    name: str | None = None
    type: Literal["cash", "bank", "wallet", "credit", "asset"] | None = None
    currency: str | None = None
    opening_balance: str | None = None
    credit_limit: str | None = None


class Item(InputModel):
    title: str
    amount: str
    category_id: str | None = None
    tags: list[str] = Field(default_factory=list)


class RecordInput(InputModel):
    fund_flow: Literal["advance", "borrow", "borrow_spend"] | None = None
    advance_party: str | None = Field(default=None, max_length=128)
    meal_kcal: MealKcal | None = None
    id: str | None = None
    type: Literal["expense", "income", "transfer", "refund"] = "expense"
    title: str
    amount: str
    currency: str = "CNY"
    date: str
    transaction_time: TransactionTime | None = None
    account_id: str | None = None
    to_account_id: str | None = None
    to_amount: str | None = None
    category_id: str | None = None
    additional_category_ids: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    items: list[Item] = Field(default_factory=list)
    images: list[str] = Field(default_factory=list)
    merchant: str = ""
    note: str = ""
    refund_of: str | None = None
    source_id: str | None = None
    merged_source_ids: list[str] = Field(default_factory=list)

    def record_payload(self) -> dict:
        # Omission allows a legacy ISO datetime to supply the local time. An explicit null clears it.
        return self.model_dump(exclude={"transaction_time"} - self.model_fields_set)


class RecordPatch(InputModel):
    meal_kcal: MealKcal | None = None
    type: Literal["expense", "income", "transfer", "refund"] | None = None
    title: str | None = None
    amount: str | None = None
    currency: str | None = None
    date: str | None = None
    transaction_time: TransactionTime | None = None
    account_id: str | None = None
    to_account_id: str | None = None
    to_amount: str | None = None
    category_id: str | None = None
    additional_category_ids: list[str] | None = None
    tags: list[str] | None = None
    items: list[Item] | None = None
    images: list[str] | None = None
    merchant: str | None = None
    note: str | None = None
    refund_of: str | None = None
    source_id: str | None = None


class BatchInput(InputModel):
    records: list[RecordInput]


class ReceiptAccountHint(InputModel):
    name: str
    type: Literal["credit", "bank", "wallet", "cash"]


class ReceiptPosting(RecordInput):
    ensure_accounts: dict[Literal["account_id", "to_account_id"], ReceiptAccountHint] = Field(default_factory=dict)


class ReceiptBatch(InputModel):
    records: list[ReceiptPosting]


class SettingsPatch(InputModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model: str | None = None
    ai_fusion_models: list[str] | None = None
    ai_provider: Literal["direct", "magpie"] | None = None
    magpie_url: str | None = None
    magpie_admin_key: str | None = None
    magpie_workbuddy_agent: str | None = None
    clear_key: bool = False
    clear_admin_key: bool = False


class ImportCommit(InputModel):
    session_id: str
    rows: list[RecordInput] | None = None
