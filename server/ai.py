from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import re
import sqlite3
import struct
import threading
import uuid
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import httpx
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from .config import get_raw_settings
from .db import get_connection, utc_now
from .ledger import (
    accounts_with_balances,
    book_to_dict,
    image_path,
    normalize_currency,
    record_to_dict,
    require_book,
    task_to_dict,
)
from .models import MAX_MEAL_KCAL
from .money import decimal_value, money_text
from .receipt_accounts import resolve_receipt_account
from .receipt_categories import decode_category_keys, prompt_catalog, receipt_categories, suggested_tags
from .receipt_dates import clear_shared_times, parse_date_context, resolve_receipt_date, resolve_receipt_time

router = APIRouter()


def normalize_base_url(url: str) -> str:
    base = url.strip().rstrip("/")
    for suffix in ("/chat/completions", "/models"):
        if base.endswith(suffix):
            base = base[: -len(suffix)].rstrip("/")
    if base and not base.endswith("/v1"):
        base += "/v1"
    return base


def ai_endpoint(settings: dict[str, Any] | None = None, *, require_model: bool = True) -> tuple[str, str, str, str]:
    raw = settings or get_raw_settings()
    model = raw["ai_model"].strip()
    if require_model and not model:
        raise ValueError("请先在设置中配置支持图片的 AI 模型")
    base = normalize_base_url(raw["magpie_url"] if raw["ai_provider"] == "magpie" else raw["ai_base_url"])
    if not base:
        raise ValueError("请先配置 AI 接口地址")
    return base, raw["ai_api_key"], model, raw["ai_provider"]


def _headers(api_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {api_key}"} if api_key else {}


def _model_plan(settings: dict[str, Any]) -> str:
    """A queued receipt must not silently follow later changes to the model list."""
    provider = settings["ai_provider"]
    url = settings["magpie_url"] if provider == "magpie" else settings["ai_base_url"]
    plan = [provider, normalize_base_url(url), settings["ai_model"], *settings.get("ai_fusion_models", [])]
    return hashlib.sha256(json.dumps(plan, ensure_ascii=False).encode()).hexdigest()


def fetch_models() -> list[str]:
    base, key, _, _ = ai_endpoint(require_model=False)
    try:
        response = httpx.get(f"{base}/models", headers=_headers(key), timeout=20)
        response.raise_for_status()
        payload = response.json()
    except httpx.HTTPStatusError as error:
        raise ValueError(f"模型列表接口返回 HTTP {error.response.status_code}") from None
    except (httpx.HTTPError, json.JSONDecodeError) as error:
        raise ValueError(f"无法读取模型列表：{type(error).__name__}") from None
    rows = payload.get("data", payload.get("models", [])) if isinstance(payload, dict) else payload
    models: list[str] = []
    if isinstance(rows, list):
        for row in rows:
            value = row.get("id") if isinstance(row, dict) else row
            if isinstance(value, str) and value:
                models.append(value)
    return models


def _vision_token_limit(provider: str, model: str) -> int:
    # WorkBuddy counts DeepSeek reasoning against the JSON completion budget.
    if provider == "magpie" and model.lower() == "workbuddy/deepseek-v4.1-flash":
        return 16384
    return 4096


def _response_content(response: httpx.Response) -> str:
    try:
        response.raise_for_status()
        payload = response.json()
        choice = payload["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ValueError("模型输出被截断，请重试或提高输出上限")
        content = choice["message"]["content"]
    except httpx.HTTPStatusError as error:
        if error.response.status_code == 502 and "whole output spent on reasoning" in error.response.text.lower():
            raise ValueError("模型推理耗尽了输出额度，请减少图片数量后重试") from None
        raise ValueError(f"识别接口返回 HTTP {error.response.status_code}") from None
    except (json.JSONDecodeError, KeyError, IndexError, TypeError):
        raise ValueError("模型响应不是标准 OpenAI chat completion") from None
    if isinstance(content, list):
        content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
    if not isinstance(content, str) or not content.strip():
        raise ValueError("模型没有返回可解析的 JSON 内容")
    return content


def _parse_json_content(content: str) -> list[dict[str, Any]]:
    text = content.strip()
    fenced = re.search(r"```(?:json)?\s*(.*?)\s*```", text, re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            try:
                payload = json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                payload = None
        else:
            start = text.find("[")
            end = text.rfind("]")
            if start >= 0 and end > start:
                try:
                    payload = json.loads(text[start : end + 1])
                except json.JSONDecodeError:
                    payload = None
            else:
                payload = None
        if payload is None:
            raise ValueError("模型返回内容不是有效 JSON，请重试") from None
    rows = payload.get("records", payload.get("candidates")) if isinstance(payload, dict) else payload
    if rows is None and isinstance(payload, dict) and "amount" in payload:
        rows = [payload]
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("模型 JSON 必须包含 records 数组")
    return rows


def _candidate_images(raw: dict[str, Any], sources: list[str]) -> list[str]:
    """Only a single source is unambiguous without a model attribution."""
    if len(sources) <= 1:
        return sources
    indices = raw.get("image_indices")
    if isinstance(indices, list):
        selected = [sources[i - 1] for i in indices if type(i) is int and 1 <= i <= len(sources)]
    else:
        # Older providers may return exact task URLs. Never trust arbitrary paths.
        urls = raw.get("images")
        selected = [url for url in urls if url in sources] if isinstance(urls, list) else []
    return list(dict.fromkeys(selected))


def _candidate(
    connection: sqlite3.Connection,
    task: sqlite3.Row,
    raw: dict[str, Any],
    index: int,
    *,
    date_context: dict[str, Any] | None = None,
    multi_payment: bool = False,
) -> dict[str, Any]:
    book = require_book(connection, task["book_id"])
    taxonomy = json.loads(book["categories_json"])
    categories = {item["id"] for item in taxonomy}
    valid_tags = set(json.loads(book["tags_json"]))
    task_images = json.loads(task["images_json"])
    fields = raw.get("uncertain")
    uncertain = [item for item in fields if isinstance(item, str)] if isinstance(fields, list) else []

    def uncertain_field(name: str) -> None:
        if name not in uncertain:
            uncertain.append(name)

    kind = raw.get("type", "expense")
    if kind not in ("expense", "income", "transfer", "refund"):
        kind = "expense"
        uncertain_field("type")
    raw_amount = raw.get("amount", "")
    amount = ""
    if raw_amount not in (None, ""):
        try:
            amount = money_text(decimal_value(raw_amount, positive=True))
        except ValueError:
            uncertain_field("amount")
    else:
        uncertain_field("amount")

    category_id, additional_categories, invalid_category = receipt_categories(
        connection, task["book_id"], taxonomy, raw, kind,
    )
    if invalid_category:
        uncertain_field("category_id")
    currency = book["currency"]
    if raw.get("currency"):
        try:
            currency = normalize_currency(raw["currency"])
        except HTTPException:
            uncertain_field("currency")

    images = _candidate_images(raw, task_images)
    # Resolve ambiguous whole-batch attribution before using dates, calories or duplicate hints.
    if multi_payment and len(images) > 1 and set(images) == set(task_images):
        images = []
    if task_images and not images:
        uncertain_field("images")
    indices = [i for i, url in enumerate(task_images, 1) if url in images] if "images" not in uncertain else []
    date, date_source, review_date = resolve_receipt_date(raw, indices, date_context)
    transaction_time, time_source = resolve_receipt_time(raw, indices, date_context)
    if review_date:
        uncertain_field("date")
    accounts = connection.execute(
        "SELECT id,name,type,currency FROM accounts WHERE book_id=? AND type NOT IN ('receivable','payable')",
        (task["book_id"],),
    ).fetchall()
    account_id, suggestion = resolve_receipt_account(
        accounts, raw, currency, attributed=bool(indices) and "account_text" not in uncertain,
    )
    if not account_id:
        uncertain_field("account_id")
    to_account_id = to_suggestion = None
    if kind == "transfer":
        to_account_id, to_suggestion = resolve_receipt_account(
            accounts, raw, currency, attributed=bool(indices) and "to_account_text" not in uncertain, target=True,
        )
        if to_account_id == account_id and to_suggestion == suggestion:
            to_account_id = to_suggestion = None
        if not to_account_id:
            uncertain_field("to_account_id")
    tags = raw.get("tags") if isinstance(raw.get("tags"), list) else []
    cleaned_tags = list(dict.fromkeys(tag for tag in tags if isinstance(tag, str) and tag in valid_tags))
    if any(not isinstance(tag, str) or tag not in valid_tags for tag in tags):
        uncertain_field("tags")
    if kind == "expense":
        inferred = suggested_tags(taxonomy, valid_tags, [category_id, *additional_categories],
                                  str(raw.get("title") or ""), str(raw.get("merchant") or ""), str(raw.get("note") or ""))
        cleaned_tags.extend(tag for tag in inferred if tag not in cleaned_tags)

    items = raw.get("items") if isinstance(raw.get("items"), list) else []
    cleaned_items = []
    for item in items:
        if not isinstance(item, dict):
            continue
        try:
            item_amount = money_text(decimal_value(item.get("amount"), "商品金额", positive=True))
        except ValueError:
            uncertain_field("items")
            continue
        item_category = item.get("category_id") or None
        if not isinstance(item_category, str) or item_category not in categories:
            item_category = None
        cleaned_items.append(
            {
                "title": str(item.get("title") or "").strip() or "商品",
                "amount": item_amount,
                "category_id": item_category,
                "tags": [tag for tag in item["tags"] if isinstance(tag, str) and tag in valid_tags]
                if isinstance(item.get("tags"), list) else [],
            }
        )
    if cleaned_items and amount and sum(decimal_value(item["amount"]) for item in cleaned_items) != decimal_value(amount):
        # Keep the original amounts visible for editing. They are not an allocation yet.
        uncertain_field("items")
    to_amount = None
    if raw.get("to_amount") not in (None, ""):
        try:
            to_amount = money_text(decimal_value(raw["to_amount"], "转入金额", positive=True))
        except ValueError:
            uncertain_field("to_amount")

    meal_kcal = raw.get("meal_kcal")
    if (kind != "expense" or type(meal_kcal) is not int or not 1 <= meal_kcal <= MAX_MEAL_KCAL
            or {"meal_kcal", "images", "type"}.intersection(uncertain)):
        meal_kcal = None

    merchant = str(raw.get("merchant") or "").strip()
    title = str(raw.get("title") or "").strip() or merchant
    # A screenshot may be taken well after payment. Only a transaction clock rules out a match.
    paid_at = transaction_time if time_source == "explicit" else None
    duplicate_id = raw.get("duplicate_id") or None
    if duplicate_id and not connection.execute(
        "SELECT 1 FROM records WHERE id=? AND book_id=? "
        "AND (? IS NULL OR transaction_time IS NULL OR transaction_time=?)",
        (duplicate_id, task["book_id"], paid_at, paid_at),
    ).fetchone():
        duplicate_id = None
    if not duplicate_id and amount and date:
        # Duplicate hints come from this book's records, not model-invented IDs.
        # This only flags a possible match; the user decides whether to attach images.
        existing = connection.execute(
            "SELECT id FROM records WHERE book_id=? AND type=? AND amount=? AND currency=? "
            "AND substr(date,1,10)=? AND account_id IS ? "
            "AND (? IS NULL OR transaction_time IS NULL OR transaction_time=?) "
            "AND ((?<>'' AND TRIM(title)=?) OR (?<>'' AND TRIM(merchant)=?)) "
            "ORDER BY (transaction_time=?) DESC,created_at DESC LIMIT 1",
            (task["book_id"], kind, amount, currency, date[:10], account_id, paid_at, paid_at,
             title, title, merchant, merchant, paid_at),
        ).fetchone()
        if existing:
            duplicate_id = existing["id"]
    return {
        "id": str(uuid.uuid4()),
        "type": kind,
        "title": title or "待补充",
        "amount": amount,
        "currency": currency,
        "date": date,
        "date_source": date_source,
        "transaction_time": transaction_time,
        "time_source": time_source,
        "account_id": account_id,
        "to_account_id": to_account_id,
        **({"account_suggestion": suggestion} if suggestion else {}),
        **({"to_account_suggestion": to_suggestion} if to_suggestion else {}),
        "to_amount": to_amount,
        "category_id": category_id,
        "additional_category_ids": additional_categories,
        "tags": cleaned_tags,
        "items": cleaned_items,
        "images": images,
        "merchant": merchant,
        "meal_kcal": meal_kcal,
        "note": str(raw.get("note") or ""),
        "refund_of": raw.get("refund_of") or None,
        "source_id": f"{task['id']}:{index}",
        "uncertain": uncertain,
        "duplicate_id": duplicate_id,
    }


def _image_parts(images: list[str], book_id: str) -> list[dict[str, Any]]:
    parts = []
    prefix = f"/api/files/{book_id}/"
    for number, url in enumerate(images, start=1):
        filename = url.removeprefix(prefix)
        path = image_path(book_id, filename)
        if not path.is_file():
            raise ValueError("任务图片已丢失，请重新上传")
        media_type = mimetypes.guess_type(path.name)[0] or "image/jpeg"
        encoded = base64.b64encode(path.read_bytes()).decode("ascii")
        parts.append({"type": "text", "text": f"来源图 {number}"})
        parts.append({"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{encoded}"}})
    return parts


def _complete(base: str, key: str, model: str, provider: str, content: list[dict]) -> str:
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "response_format": {"type": "json_object"},
        "max_tokens": _vision_token_limit(provider, model),
        "temperature": 0,
    }
    try:
        response = httpx.post(f"{base}/chat/completions", headers=_headers(key), json=payload, timeout=90)
    except httpx.HTTPError as error:
        raise ValueError(f"无法连接识别接口：{type(error).__name__}，请检查地址和网络") from None
    return _response_content(response)


def recognize_task(connection: sqlite3.Connection, task: sqlite3.Row) -> list[dict[str, Any]]:
    settings = get_raw_settings()
    base, key, model, provider = ai_endpoint(settings)
    models = [model, *settings.get("ai_fusion_models", [])]
    plan = task["model_plan"]
    if (plan and plan != _model_plan(settings)) or (not plan and len(models) > 1):
        raise ValueError("排队期间模型配置已变更，请确认当前模型后重新识别")
    book = book_to_dict(require_book(connection, task["book_id"]))
    accounts = accounts_with_balances(connection, task["book_id"])
    images = json.loads(task["images_json"])
    date_context = parse_date_context(task["date_context_json"], len(images))
    groups, category_keys = prompt_catalog(book["categories"])
    context = {
        "book": {"currency": book["currency"], "categories": groups, "tags": book["tags"]},
        "accounts": [
            {"id": row["id"], "name": row["name"], "type": row["type"], "currency": row["currency"]}
            for row in accounts if row["type"] not in ("receivable", "payable")
        ],
    }
    if date_context:
        context["local_day"] = date_context["local_day"]
    instructions = (
        "你是记账信息提取器。把同一笔付款的支付截图和商品照片关联成一条，不得重复计算。"
        "只提取有依据的信息，不猜金额、账户、日期或没有依据的用途，不计算账户余额。"
        "标签按商品可判断的属性匹配给定列表，例如运动鞋可匹配日常和运动；送礼、工作、旅行等用途缺少说明或图片依据时不贴。"
        "title 取具体商品或服务，未写商品时用明确的商户简称。金额取实际支付或到账金额，排除余额、原价和优惠。"
        "金额必须是正十进制字符串；看不清就填空字符串并在 uncertain 中列出。"
        "有凭据的字段直接填好，只有缺失或相互矛盾的关键信息才在 uncertain 列出，正常填空数组。"
        "支出取付款日，收入取到账日，退款取退款日，排除下单、发货等无关日期。"
        "date_text 只抄本笔日期原文，保留今天、昨天、前天或缺年份的月日，勿自行换算或补年。"
        "date 仅在有完整年月日时填 YYYY-MM-DD，其他情况留空。没有日期时两项都填空字符串。"
        "transaction_time 只填本笔实际支付、转账成功、到账或退款成功时间，按24小时制 HH:mm，秒数舍去。"
        "排除下单、发货、预计到账等无关时间，退款不取原付款时间。"
        "请留意截图左上角状态栏，它只有时间没有日期。把清晰可见的时分单独填入 status_bar_time，"
        "仅供缺少实际交易时间和截图或照片拍摄时间时参考，不得填入 transaction_time、date 或 date_text。"
        "不要跨图、跨笔借用时间，一图多笔不填状态栏时间。两项时间各自无依据时填 null，勿补当前时间或默认零点。"
        "local_day 是手机发起识别时的当地日期，只用于理解补充文字，不能代替截图中的交易日期。"
        "账户只能使用给定 ID，标签只能使用给定标签。不同付款分别输出。"
        "book.categories 包含当前账本全部可选分类，空键列出顶层，其余键给出该父类的子类列表。"
        "先按商品、服务、明细和补充说明定位大类，再沿子类逐层选择证据支持的最具体一项。"
        "能判断大类但无法细分时选该大类，支出不用收入类。"
        "金额 amount 以实际扣款或到账为准。items 只填写有明确分摊依据的商品实付小计，合计必须等于 amount。"
        "不要把原价、优惠、订单合计或重复截图再算作一项。无法对齐时返回空数组，不猜测分摊。"
        "每个分类字符串本身就是分类ID，原样填写，包含括号，不输出路径或自创名称。"
        "按商品或服务本身匹配最合适的主分类 category_id。若还有其他明确用途或消费场景，"
        "把对应分类 ID 放进 additional_category_ids 数组，去重并排除主分类，不重复列父子分类。"
        "例如一笔咖啡外卖可以同时属于咖啡茶饮和外卖，并给 tags 填入饮品和外卖。"
        "可选多个互补标签。没有凭证依据时不推测谁使用、能否报销、出差或送礼。仅有支付渠道、银行名或金额不能判断用途。"
        "分类与商品分拆相互独立，不因多分类复制交易或分摊金额。无依据时主分类为空，关联分类留空数组。"
        "account_text 只摘录图中本人实际收付款账户原文，支出取付款方式，收入和退款取本人到账账户。"
        "只有本人账户之间的转账才填写 to_account_text，此时两项分别是转出和转入账户。"
        "保留银行和卡种或钱包产品名，只保留明确可见的末四位。严禁输出完整卡号、姓名、余额或额度。"
        "仅有发卡行或尾号也要照录。交行即交通银行，借记卡即储蓄卡，贷记卡即信用卡。"
        "核对币种、发卡行和卡种，同一银行多张卡优先匹配确切尾号。卡种或尾号冲突时不选该账户。"
        "付款方式分为多行时，请连读银行卡下方的发卡机构和信用卡、储蓄卡等卡种，勿只写银行卡。"
        "没有明确卡尾号时不补数字。不得用支付平台、商户或对方账户推测本人账户。"
        "即使列表中没有也要抄录明确的账户原文，无依据留空，匹配不到唯一已有账户时对应 ID 填 null。"
        "每笔必须给出 image_indices，填入直接证明该笔交易的来源图编号（从1开始的整数数组）。"
        "同笔付款的截图与商品照片可填多个编号；一张图有多笔时可重复引用该编号。"
        "不要把整批图片分配给每笔交易。无法确认来源时填空数组并在 uncertain 加入 images。"
        "仅当单笔餐饮支出的菜品与个人份量有明确凭据时，在 meal_kcal 粗估这一餐的总热量（正整数千卡）。"
        "只有支付金额、仅有商户名、信息看不清、非餐饮、多人分量不明或混合消费，均填 null。"
        "不得按金额推断热量，不要将同一餐重复估算或将其他凭证的菜品算在本笔。"
        "仅返回 JSON 对象：{\"records\":[{\"type\":\"expense|income|transfer|refund\","
        "\"title\":\"\",\"amount\":\"\",\"currency\":\"\",\"date\":\"\",\"date_text\":\"\","
        "\"transaction_time\":null,\"status_bar_time\":null,"
        "\"account_id\":null,\"account_text\":\"\",\"to_account_id\":null,\"to_account_text\":\"\","
        "\"to_amount\":null,\"category_id\":null,\"additional_category_ids\":[],"
        "\"tags\":[],\"items\":[],\"image_indices\":[],\"meal_kcal\":null,\"merchant\":\"\",\"note\":\"\",\"uncertain\":[]}]}。"
    )
    user_content: list[dict[str, Any]] = [
        {"type": "text", "text": instructions + "\n账本上下文：" + json.dumps(context, ensure_ascii=False, separators=(",", ":")) + "\n补充文字：" + task["note"]}
    ]
    user_content.extend(_image_parts(images, task["book_id"]))

    def request_rows(name: str) -> list[dict]:
        return _parse_json_content(_complete(base, key, name, provider, user_content))

    def normalize(rows: list[dict]) -> list[dict]:
        for row in rows:
            decode_category_keys(row, category_keys)
        candidates = [
            _candidate(connection, task, raw, index, date_context=date_context, multi_payment=len(rows) > 1)
            for index, raw in enumerate(rows)
        ]
        clear_shared_times(candidates)
        return candidates

    if len(models) == 1:
        return normalize(request_rows(model))

    from .receipt_fusion import fuse_candidates

    runs: list[dict] = [{"model": name, "status": "running"} for name in models]
    batches: dict[int, list[dict]] = {}

    def progress() -> None:
        connection.execute(
            "UPDATE recognition_tasks SET model_runs_json=?,updated_at=? WHERE id=? AND status='processing'",
            (json.dumps(runs, ensure_ascii=False), utc_now(), task["id"]),
        )
        connection.commit()

    progress()
    # Only HTTP and JSON parsing are parallel. SQLite stays on its owning thread.
    with ThreadPoolExecutor(max_workers=len(models), thread_name_prefix="receipt-vision") as pool:
        futures = {pool.submit(request_rows, name): i for i, name in enumerate(models)}
        for future in as_completed(futures):
            i = futures[future]
            try:
                rows = future.result()
            except ValueError as error:
                runs[i].update(status="failed", error=str(error)[:150])
            except (AttributeError, TypeError, KeyError, IndexError):
                runs[i].update(status="failed", error="模型响应格式异常")
            else:
                try:
                    batches[i] = normalize(rows)
                except (ValueError, TypeError, AttributeError, KeyError, IndexError, OverflowError):
                    runs[i].update(status="failed", error="模型返回的账目字段无效")
                else:
                    runs[i].update(status="done", count=len(rows))
            progress()
    if not batches:
        raise ValueError("所选模型均识别失败，请检查供应商登录状态或更换模型")
    return fuse_candidates([batches[i] for i in sorted(batches)], task["id"])


class AIWorker:
    def __init__(self):
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="account-ai")
        self._queued: set[str] = set()
        self._lock = threading.Lock()

    def enqueue(self, task_id: str) -> None:
        with self._lock:
            if task_id in self._queued:
                return
            self._queued.add(task_id)
        try:
            self._executor.submit(self._run, task_id)
        except RuntimeError:
            with self._lock:
                self._queued.discard(task_id)

    def _run(self, task_id: str) -> None:
        try:
            with get_connection() as connection:
                task = connection.execute("SELECT * FROM recognition_tasks WHERE id=?", (task_id,)).fetchone()
                if task is None or task["status"] not in {"queued", "processing"}:
                    return
                connection.execute(
                    "UPDATE recognition_tasks SET status='processing',model_runs_json=NULL,error=NULL,updated_at=? WHERE id=?",
                    (utc_now(), task_id),
                )
                connection.commit()
                try:
                    result = recognize_task(connection, task)
                except Exception as error:
                    message = str(error) if isinstance(error, ValueError) else "识别失败，请稍后重试"
                    connection.execute(
                        "UPDATE recognition_tasks SET status='failed',result_json='[]',error=?,updated_at=? WHERE id=?",
                        (message[:500], utc_now(), task_id),
                    )
                else:
                    connection.execute(
                        "UPDATE recognition_tasks SET status='done',result_json=?,no_candidates=?,error=NULL,updated_at=? WHERE id=?",
                        (json.dumps(result, ensure_ascii=False), not result, utc_now(), task_id),
                    )
                connection.commit()
        finally:
            with self._lock:
                self._queued.discard(task_id)
            try:
                with get_connection() as connection:
                    queued = connection.execute(
                        "SELECT 1 FROM recognition_tasks WHERE id=? AND status='queued'", (task_id,)
                    ).fetchone()
                if queued:
                    self.enqueue(task_id)
            except sqlite3.Error:
                pass

    def recover(self) -> None:
        with get_connection() as connection:
            connection.execute("UPDATE recognition_tasks SET status='queued' WHERE status='processing'")
            connection.commit()
            rows = connection.execute("SELECT id FROM recognition_tasks WHERE status='queued'").fetchall()
        for row in rows:
            self.enqueue(row["id"])

    def shutdown(self) -> None:
        self._executor.shutdown(wait=True, cancel_futures=True)


async def save_uploads(book_id: str, files: list[UploadFile] | None) -> list[str]:
    directory = image_path(book_id, "placeholder").parent
    directory.mkdir(parents=True, exist_ok=True)
    images = []
    for file in files or []:
        suffix = Path(file.filename or "").suffix.lower()
        if suffix not in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic", ".heif"}:
            suffix = ".img"
        filename = f"{uuid.uuid4().hex}{suffix}"
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="不能上传空文件")
        (directory / filename).write_bytes(content)
        images.append(f"/api/files/{book_id}/{filename}")
    return images


def validate_existing_images(book_id: str, images: Any) -> list[str]:
    if not isinstance(images, list):
        raise HTTPException(status_code=400, detail="images 必须是 JSON 数组")
    prefix = f"/api/files/{book_id}/"
    result = []
    for url in images:
        if not isinstance(url, str) or not url.startswith(prefix):
            raise HTTPException(status_code=400, detail="识别图片必须属于当前账本")
        path = image_path(book_id, url.removeprefix(prefix))
        if not path.is_file():
            raise HTTPException(status_code=400, detail="所选图片不存在")
        result.append(url)
    return result


@router.post("/books/{book_id}/uploads")
async def upload_images(book_id: str, files: list[UploadFile] | None = File(default=None)):
    with get_connection() as connection:
        require_book(connection, book_id)
    images = await save_uploads(book_id, files)
    if not images:
        raise HTTPException(status_code=400, detail="请选择图片")
    return {"images": images}


@router.post("/books/{book_id}/recognize")
async def recognize(
    request: Request,
    book_id: str,
    files: list[UploadFile] | None = File(default=None),
    note: str = Form(default=""),
    images: str = Form(default="[]"),
    date_context: str = Form(default=""),
):
    with get_connection() as connection:
        require_book(connection, book_id)
    try:
        existing = validate_existing_images(book_id, json.loads(images or "[]"))
    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="images 必须是有效 JSON 数组") from None
    uploaded = await save_uploads(book_id, files)
    all_images = existing + [url for url in uploaded if url not in existing]
    if not all_images:
        raise HTTPException(status_code=400, detail="请至少选择一张图片")
    context = parse_date_context(date_context, len(all_images))
    task_id = str(uuid.uuid4())
    now = utc_now()
    with get_connection() as connection:
        connection.execute(
            "INSERT INTO recognition_tasks (id,book_id,status,images_json,note,result_json,error,created_at,updated_at,date_context_json,model_plan) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (task_id, book_id, "queued", json.dumps(all_images), note, "[]", None, now, now,
             json.dumps(context) if context else None, _model_plan(get_raw_settings())),
        )
        connection.commit()
        task = task_to_dict(connection.execute("SELECT * FROM recognition_tasks WHERE id=?", (task_id,)).fetchone())
    request.app.state.ai_worker.enqueue(task_id)
    return task


@router.get("/books/{book_id}/tasks")
def list_tasks(book_id: str):
    with get_connection() as connection:
        require_book(connection, book_id)
        rows = connection.execute(
            "SELECT * FROM recognition_tasks WHERE book_id=? ORDER BY created_at DESC,id DESC", (book_id,)
        ).fetchall()
        return [task_to_dict(row) for row in rows]


@router.get("/books/{book_id}/tasks/{task_id}")
def get_task(book_id: str, task_id: str):
    with get_connection() as connection:
        row = connection.execute(
            "SELECT * FROM recognition_tasks WHERE id=? AND book_id=?", (task_id, book_id)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="识别任务不存在")
        return task_to_dict(row)


@router.post("/books/{book_id}/tasks/{task_id}/retry")
def retry_task(request: Request, book_id: str, task_id: str):
    with get_connection() as connection:
        row = connection.execute(
            "SELECT * FROM recognition_tasks WHERE id=? AND book_id=?", (task_id, book_id)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="识别任务不存在")
        if row["status"] == "processing":
            return task_to_dict(row)
        connection.execute(
            "UPDATE recognition_tasks SET status='queued',result_json='[]',no_candidates=0,error=NULL,updated_at=?,"
            "model_plan=?,model_runs_json=NULL WHERE id=?",
            (utc_now(), _model_plan(get_raw_settings()), task_id),
        )
        connection.commit()
        result = task_to_dict(connection.execute("SELECT * FROM recognition_tasks WHERE id=?", (task_id,)).fetchone())
    request.app.state.ai_worker.enqueue(task_id)
    return result


@router.get("/files/{book_id}/{filename}")
def get_file(book_id: str, filename: str):
    with get_connection() as connection:
        require_book(connection, book_id)
    path = image_path(book_id, filename)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(path)


@router.get("/ai/models")
def list_models():
    try:
        return {"models": fetch_models()}
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from None


VISION_PROBE = "6428"
_DIGITS = {
    "2": ["01110", "11001", "00001", "00010", "00100", "01000", "11111"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "6": ["01110", "11000", "10000", "11110", "11001", "11001", "01110"],
    "8": ["01110", "11001", "11001", "01110", "11001", "11001", "01110"],
}


def synthetic_png() -> bytes:
    scale = 4
    width, height = 128, 44
    pixels = bytearray(b"\xff" * (width * height * 3))
    for digit_index, digit in enumerate(VISION_PROBE):
        for row_index, row in enumerate(_DIGITS[digit]):
            for column, bit in enumerate(row):
                if bit != "1":
                    continue
                for y in range(8 + row_index * scale, 8 + (row_index + 1) * scale):
                    for x in range(
                        8 + (digit_index * 7 + column) * scale,
                        8 + (digit_index * 7 + column + 1) * scale,
                    ):
                        offset = (y * width + x) * 3
                        pixels[offset : offset + 3] = b"\x00\x00\x00"
    raw = b"".join(
        b"\x00" + bytes(pixels[y * width * 3 : (y + 1) * width * 3]) for y in range(height)
    )

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def _probe_value(content: str) -> str:
    text = content.strip()
    fenced = re.search(r"```(?:json)?\s*(.*?)\s*```", text, re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        try:
            payload = json.loads(text[text.find("{") : text.rfind("}") + 1])
        except json.JSONDecodeError:
            payload = None
    probe = payload.get("probe") if isinstance(payload, dict) else None
    if not isinstance(probe, str) or not re.fullmatch(r"\d{4}", probe):
        raise ValueError("模型未返回测试图中的四位数字，视觉能力未验证")
    return probe


@router.post("/ai/test")
def test_ai(payload: dict[str, Any] | None = None):
    vision = bool((payload or {}).get("vision"))
    try:
        if not vision:
            models = fetch_models()
            return {"ok": True, "message": f"连接成功，可用模型 {len(models)} 个", "models": models}
        settings = get_raw_settings()
        base, key, model, provider = ai_endpoint(settings)
        models = [model, *settings.get("ai_fusion_models", [])]
        encoded = base64.b64encode(synthetic_png()).decode("ascii")
        content = [
            {"type": "text", "text": "这是服务器生成的测试图，不是用户账单。读取图片中的四位数字，仅返回 {\"probe\":\"图中数字\"}。"},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{encoded}"}},
        ]

        def probe(name: str) -> str:
            try:
                if _probe_value(_complete(base, key, name, provider, content)) != VISION_PROBE:
                    return "模型读错测试图数字，视觉能力未验证"
            except ValueError as error:
                return str(error)
            except (AttributeError, TypeError, KeyError, IndexError):
                return "模型响应格式异常"
            return ""

        with ThreadPoolExecutor(max_workers=len(models)) as pool:
            errors = list(pool.map(probe, models))
        probes = [not error for error in errors]
        message = (errors[0] or "多模态图片识别测试成功") if len(models) == 1 else (
            f"{sum(probes)}/{len(models)} 个模型通过图片测试" + ("" if all(probes) else "，请检查未通过的模型")
        )
        return {"ok": all(probes), "message": message, "probes": probes}
    except ValueError as error:
        return {"ok": False, "message": str(error)}
