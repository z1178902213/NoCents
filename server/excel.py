from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sqlite3
import uuid
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from openpyxl import Workbook, load_workbook
from openpyxl.styles.numbers import is_datetime
from openpyxl.utils.datetime import from_excel

from .config import get_data_dir
from .db import get_connection
from .ledger import book_to_dict, list_records, normalize_currency, require_book, save_batch
from .money import decimal_value, money_text, normalize_date
from .models import ImportCommit, MAX_MEAL_KCAL, valid_transaction_time

router = APIRouter()

HEADER_ALIASES = {
    "date": {"日期", "记账日期", "交易日期", "date", "datetime"},
    "transaction_time": {"时间", "交易时间", "交易时分", "时分", "time", "transaction_time"},
    "type": {"类型", "收支类型", "交易类型", "收支", "收/支", "收支类别", "type"},
    "account": {"账户", "收支账户", "付款账户", "支付账户", "支出账户", "账号", "转出账户", "account"},
    "to_account": {"转入账户", "到账账户", "收款账户", "目标账户", "toaccount"},
    "category": {"分类", "商品类别", "类别", "主分类", "一级分类", "category"},
    "additional_categories": {"关联分类", "附加分类", "additional_category_ids"},
    "title": {"商品名称", "名称", "摘要", "标题", "账目名称", "title", "item"},
    "amount": {"金额", "交易金额", "实际金额", "消费额", "金额(元)", "金额（元）", "amount"},
    "income_amount": {"收入金额", "收入", "income"},
    "expense_amount": {"支出金额", "支出", "expense"},
    "to_amount": {"转入金额", "到账金额", "toamountvalue"},
    "currency": {"币种", "货币", "currency"},
    "tags": {"标签", "项目", "项目标签", "tags"},
    "merchant": {"商家", "商户", "交易对方", "merchant"},
    "meal_kcal": {"餐食热量（千卡）", "热量（千卡）", "餐食热量", "meal_kcal"},
    "note": {"备注", "说明", "注释", "note"},
    "refund_of": {"退款原记录", "退款原记录id"},
    "source_id": {"来源id", "sourceid"},
    "id": {"账目id", "记录id"},
}


def _normalized_header(value: Any) -> str:
    return re.sub(r"[\s_\-—/\\（）()]+", "", str(value or "").strip()).casefold()


NORMALIZED_ALIASES = {
    key: {_normalized_header(alias) for alias in aliases} for key, aliases in HEADER_ALIASES.items()
}


def _import_directory(book_id: str) -> Path:
    path = get_data_dir() / "imports" / book_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def _readable_workbook_path(workbook_path: Path) -> Path:
    """Normalize empty style fills in a separate reading copy only."""
    namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    with zipfile.ZipFile(workbook_path, "r") as source:
        try:
            styles = ET.fromstring(source.read("xl/styles.xml"))
        except KeyError:
            return workbook_path
        fills = styles.find(f"{{{namespace}}}fills")
        empty_fills = [] if fills is None else [fill for fill in fills if len(fill) == 0]
        if not empty_fills:
            return workbook_path
        for fill in empty_fills:
            fill.append(ET.Element(f"{{{namespace}}}patternFill", {"patternType": "none"}))
        styles_bytes = ET.tostring(styles, encoding="utf-8", xml_declaration=True)
        readable_path = workbook_path.with_suffix(".readable.xlsx")
        with zipfile.ZipFile(readable_path, "w") as target:
            for info in source.infolist():
                data = styles_bytes if info.filename == "xl/styles.xml" else source.read(info)
                target.writestr(info, data)
    return readable_path


def _session_paths(book_id: str, session_id: str) -> tuple[Path, Path]:
    if Path(session_id).name != session_id or not re.fullmatch(r"[a-f0-9-]{36}", session_id):
        raise HTTPException(status_code=400, detail="导入会话无效")
    directory = _import_directory(book_id)
    return directory / f"{session_id}.json", directory / f"{session_id}.xlsx"


def _find_header(rows: list[Any]) -> tuple[int, dict[str, int]]:
    best = (-1, {})
    best_score = 0
    for index, row in enumerate(rows[:30]):
        mapping: dict[str, int] = {}
        for column, cell in enumerate(row):
            header = _normalized_header(cell.value)
            if not header:
                continue
            for key, aliases in NORMALIZED_ALIASES.items():
                if header in aliases and key not in mapping:
                    mapping[key] = column
        # Older spreadsheets used a single 时间 / 交易时间 column for the whole datetime.
        if "date" not in mapping and "transaction_time" in mapping:
            mapping["date"] = mapping.pop("transaction_time")
        score = len(mapping) + 3 * int("date" in mapping) + 3 * int(
            "amount" in mapping or "income_amount" in mapping or "expense_amount" in mapping
        )
        if score > best_score:
            best = (index, mapping)
            best_score = score
    return best


def _cell_text(row: Any, mapping: dict[str, int], key: str) -> str:
    if key not in mapping or mapping[key] >= len(row):
        return ""
    value = row[mapping[key]].value
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat(sep=" ", timespec="seconds")
    if isinstance(value, date):
        return value.isoformat()
    return str(value).strip()


def _parse_excel_date(cell: Any, epoch: datetime) -> str:
    value = cell.value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = from_excel(value, epoch=epoch)
    # Excel usually represents a date-only cell as a datetime at midnight.
    if isinstance(value, datetime) and value.time() == time.min and is_datetime(cell.number_format.lower()) != "datetime":
        return value.date().isoformat()
    return normalize_date(value)


def _parse_excel_time(value: Any) -> str | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value < 1:
        value = from_excel(value)
    if isinstance(value, time):
        return value.isoformat(timespec="minutes")
    text = str(value).strip()
    return text if valid_transaction_time(text) else None


def _parse_amount(value: Any) -> Decimal:
    if value is None or value == "":
        raise ValueError("金额为空")
    text = str(value).strip().replace(",", "").replace("¥", "").replace("￥", "")
    negative = text.startswith("(") and text.endswith(")")
    if negative:
        text = text[1:-1]
    amount = decimal_value(text)
    return -amount if negative else amount


def _kind(value: str, income: Decimal | None, expense: Decimal | None) -> str:
    normalized = value.strip().casefold()
    if normalized in {"收入", "收", "income", "进账", "收款"}:
        return "income"
    if normalized in {"转账", "还款", "信用卡还款", "transfer", "转出"}:
        return "transfer"
    if normalized in {"退款", "退货", "refund"}:
        return "refund"
    if normalized in {"支出", "支", "expense", "消费", "付款"}:
        return "expense"
    if normalized:
        raise ValueError(f"无法识别收支类型“{value}”")
    if income is not None and (expense is None or income != 0):
        return "income"
    return "expense"


def _account_map(connection: sqlite3.Connection, book_id: str) -> dict[str, str]:
    rows = connection.execute("SELECT id,name FROM accounts WHERE book_id=?", (book_id,)).fetchall()
    return {row["name"].strip().casefold(): row["id"] for row in rows}


def _category_maps(book: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
    categories = book["categories"]
    by_id = {item["id"]: item for item in categories}
    counts = Counter(item["name"].strip().casefold() for item in categories)
    lookup = {item["name"].strip().casefold(): item["id"] for item in categories}
    labels: dict[str, str] = {}
    for item in categories:
        lookup[item["id"].casefold()] = item["id"]
        names = [item["name"]]
        parent = item.get("parent_id")
        seen = {item["id"]}
        while parent in by_id and parent not in seen:
            names.append(by_id[parent]["name"])
            seen.add(parent)
            parent = by_id[parent].get("parent_id")
        path = "/".join(reversed(names))
        lookup[path.casefold()] = item["id"]
        # Only qualify duplicate labels so ordinary exports keep their original names.
        labels[item["id"]] = path if counts[item["name"].strip().casefold()] > 1 else item["name"]
    return lookup, labels


def _tags(value: str) -> list[str]:
    return [part.strip() for part in re.split(r"[,，、;；|]+", value) if part.strip()]


def _category_names(value: str) -> list[str]:
    if value.startswith("["):
        try:
            names = json.loads(value)
            if isinstance(names, list) and all(isinstance(name, str) for name in names):
                return names
        except (ValueError, RecursionError):
            pass
    return _tags(value)


def _category_cell(names: list[str]) -> str:
    # Keep ordinary cells readable and preserve names that contain separators verbatim.
    text = "、".join(names)
    if text.startswith(("[", "=", "+", "-", "@")) or _tags(text) != names:
        return json.dumps(names, ensure_ascii=False)
    return text


def parse_sheet(
    connection: sqlite3.Connection,
    book_id: str,
    workbook_path: Path,
    sheet_name: str,
    digest: str,
) -> dict[str, Any]:
    book = book_to_dict(require_book(connection, book_id))
    workbook = load_workbook(workbook_path, read_only=True, data_only=False)
    try:
        if sheet_name not in workbook.sheetnames:
            raise HTTPException(status_code=400, detail="工作表不存在")
        sheet = workbook[sheet_name]
        epoch = workbook.epoch
        rows = list(sheet.iter_rows())
    finally:
        workbook.close()
    if not rows:
        return {"rows": [], "warnings": [], "errors": [{"row": 1, "error": "工作表为空"}]}
    header_index, mapping = _find_header(rows)
    if "date" not in mapping or not ({"amount", "income_amount", "expense_amount"} & set(mapping)):
        return {
            "rows": [],
            "warnings": [],
            "errors": [{"row": header_index + 1, "error": "缺少必要列映射：日期和金额"}],
        }
    accounts = _account_map(connection, book_id)
    categories, _ = _category_maps(book)
    parsed_rows: list[dict[str, Any]] = []
    id_map: dict[str, str] = {}
    warnings: list[str] = []
    errors: list[dict[str, Any]] = []
    if "type" not in mapping and not ({"income_amount", "expense_amount"} & set(mapping)):
        warnings.append("未找到收支类型列，默认按支出导入")
    if "title" not in mapping:
        warnings.append("未找到商品名称列，使用“未命名账目”占位")

    for index in range(header_index + 1, len(rows)):
        row = rows[index]
        row_number = index + 1
        values = [cell.value for cell in row]
        if not any(value not in {None, ""} for value in values):
            continue
        if any(getattr(row[column], "data_type", None) == "f" for column in set(mapping.values()) if column < len(row)):
            warnings.append(f"第{row_number}行导入字段含公式，未求值并已跳过")
            continue
        text_values = [str(value).strip() for value in values if value is not None]
        date_value = row[mapping["date"]].value
        if not date_value and any(re.search(r"合计|总计|小计", value) for value in text_values):
            continue
        try:
            normalized_date = _parse_excel_date(row[mapping["date"]], epoch)
            transaction_time = normalized_date[11:16] or None
            if _cell_text(row, mapping, "transaction_time"):
                clock = _parse_excel_time(row[mapping["transaction_time"]].value)
                if clock is None:
                    warnings.append(f"第{row_number}行交易时间无效，已忽略该单元格")
                elif clock != transaction_time:
                    normalized_date = normalized_date[:10]
                    transaction_time = clock
            income_value = row[mapping["income_amount"]].value if "income_amount" in mapping else None
            expense_value = row[mapping["expense_amount"]].value if "expense_amount" in mapping else None
            income = _parse_amount(income_value) if income_value not in {None, ""} else None
            expense = _parse_amount(expense_value) if expense_value not in {None, ""} else None
            kind = _kind(_cell_text(row, mapping, "type"), income, expense)
            if "amount" in mapping:
                amount = _parse_amount(row[mapping["amount"]].value)
            elif kind == "income":
                amount = income if income is not None else Decimal("0")
            else:
                amount = expense if expense is not None else Decimal("0")
            amount = abs(amount)
            if amount <= 0:
                raise ValueError("金额必须大于0")
            account_name = _cell_text(row, mapping, "account")
            account_id = accounts.get(account_name.casefold()) if account_name else None
            if account_name and not account_id:
                warnings.append(f"第{row_number}行账户“{account_name}”未匹配，保留为未指定")
            to_account_name = _cell_text(row, mapping, "to_account")
            to_account_id = accounts.get(to_account_name.casefold()) if to_account_name else None
            if kind == "transfer" and (not account_id or not to_account_id):
                raise ValueError("转账需要匹配转出和转入账户")
            category_name = _cell_text(row, mapping, "category")
            category_id = categories.get(category_name.casefold()) if category_name else None
            if category_name and not category_id:
                warnings.append(f"第{row_number}行分类“{category_name}”未匹配")
            additional = []
            for name in _category_names(_cell_text(row, mapping, "additional_categories")):
                linked_id = categories.get(name.strip().casefold())
                if not linked_id:
                    warnings.append(f"第{row_number}行关联分类“{name}”未匹配，已忽略")
                elif not category_id:
                    category_id = linked_id
                elif linked_id != category_id and linked_id not in additional:
                    additional.append(linked_id)
            title = _cell_text(row, mapping, "title") or "未命名账目"
            currency = normalize_currency(_cell_text(row, mapping, "currency") or book["currency"])
            to_amount_text = _cell_text(row, mapping, "to_amount")
            to_amount = money_text(abs(_parse_amount(to_amount_text))) if to_amount_text else None
            source_id = f"excel:{digest}:{sheet_name}:{row_number}"
            new_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{book_id}:{source_id}"))
            exported_id = _cell_text(row, mapping, "id")
            if exported_id:
                id_map[exported_id] = new_id
            kcal_text = _cell_text(row, mapping, "meal_kcal")
            meal_kcal = None
            if kind == "expense" and kcal_text:
                if re.fullmatch(r"[0-9]{1,5}", kcal_text) and 1 <= int(kcal_text) <= MAX_MEAL_KCAL:
                    meal_kcal = int(kcal_text)
                else:
                    warnings.append(f"第{row_number}行餐食热量无效，已留空")
            record = {
                "id": new_id,
                "meal_kcal": meal_kcal,
                "type": kind,
                "title": title,
                "amount": money_text(amount),
                "currency": currency,
                "date": normalized_date,
                "transaction_time": transaction_time,
                "account_id": account_id,
                "to_account_id": to_account_id,
                "to_amount": to_amount,
                "category_id": category_id,
                "additional_category_ids": additional,
                "tags": _tags(_cell_text(row, mapping, "tags")),
                "items": [],
                "images": [],
                "merchant": _cell_text(row, mapping, "merchant"),
                "note": _cell_text(row, mapping, "note"),
                "refund_of": _cell_text(row, mapping, "refund_of") or None,
                "source_id": _cell_text(row, mapping, "source_id") or source_id,
            }
            parsed_rows.append(record)
        except (ValueError, TypeError, HTTPException) as error:
            detail = error.detail if isinstance(error, HTTPException) else str(error)
            errors.append({"row": row_number, "error": detail or "该行无法解析"})
    for record in parsed_rows:
        if record["refund_of"] in id_map:
            record["refund_of"] = id_map[record["refund_of"]]
    return {
        "rows": parsed_rows,
        "warnings": list(dict.fromkeys(warnings)),
        "errors": errors,
        "id_map": id_map,
    }


@router.post("/books/{book_id}/imports/preview")
async def import_preview(
    book_id: str,
    file: UploadFile = File(...),
    sheet: str | None = Form(default=None),
):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Excel 文件为空")
    digest = hashlib.sha256(content).hexdigest()
    session_id = str(uuid.uuid4())
    metadata_path, workbook_path = _session_paths(book_id, session_id)
    workbook_path.write_bytes(content)
    try:
        readable_path = _readable_workbook_path(workbook_path)
        workbook = load_workbook(readable_path, read_only=True, data_only=False)
        sheets = workbook.sheetnames
        workbook.close()
        selected = sheet or (sheets[0] if sheets else "")
        with get_connection() as connection:
            require_book(connection, book_id)
            parsed = parse_sheet(connection, book_id, readable_path, selected, digest)
    except HTTPException:
        workbook_path.unlink(missing_ok=True)
        raise
    except Exception:
        workbook_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="无法读取 Excel 文件，请选择有效的 .xlsx 工作簿") from None
    metadata = {
        "session_id": session_id,
        "book_id": book_id,
        "sheet": selected,
        "sheets": sheets,
        "digest": digest,
        "committed": False,
        **parsed,
    }
    metadata_path.write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
    return {
        "session_id": session_id,
        "sheets": sheets,
        "sheet": selected,
        "rows": parsed["rows"],
        "warnings": parsed["warnings"],
        "errors": parsed["errors"],
    }


@router.post("/books/{book_id}/imports/commit")
def import_commit(book_id: str, payload: ImportCommit):
    metadata_path, workbook_path = _session_paths(book_id, payload.session_id)
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        raise HTTPException(status_code=404, detail="导入会话不存在或已失效") from None
    if metadata.get("book_id") != book_id or not workbook_path.is_file():
        raise HTTPException(status_code=404, detail="导入会话不属于当前账本")
    rows = [row.record_payload() for row in payload.rows] if payload.rows is not None else metadata["rows"]
    id_map = metadata.get("id_map", {})
    for row in rows:
        if row.get("refund_of") in id_map:
            row["refund_of"] = id_map[row["refund_of"]]
    ordered_rows = [row for row in rows if row.get("type") != "refund"] + [
        row for row in rows if row.get("type") == "refund"
    ]
    with get_connection() as connection:
        require_book(connection, book_id)
        _, imported = save_batch(connection, book_id, ordered_rows)
    skipped = len(ordered_rows) - imported
    warnings = [] if metadata.get("committed") else metadata.get("warnings", [])
    metadata["committed"] = True
    metadata_path.write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
    return {"imported": imported, "skipped": skipped, "warnings": warnings}


EXPORT_HEADERS = [
    "日期", "收支类型", "收支账户", "转入账户", "商品类别", "商品名称", "金额", "转入金额",
    "币种", "标签", "商家", "备注", "退款原记录", "来源ID", "账目ID", "图片", "商品明细",
    "餐食热量（千卡）", "关联分类", "交易时间",
]


def _safe_cell(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _export_rows(connection: sqlite3.Connection, book_id: str) -> list[list[Any]]:
    accounts = {
        row["id"]: row["name"]
        for row in connection.execute("SELECT id,name FROM accounts WHERE book_id=?", (book_id,)).fetchall()
    }
    _, categories = _category_maps(book_to_dict(require_book(connection, book_id)))
    kind_names = {"expense": "支出", "income": "收入", "transfer": "转账", "refund": "退款"}
    rows = []
    for record in reversed(list_records(connection, book_id)):
        rows.append([
            record["date"], kind_names[record["type"]], accounts.get(record["account_id"], ""),
            accounts.get(record["to_account_id"], ""), categories.get(record["category_id"], ""),
            record["title"], record["amount"], record["to_amount"] or "", record["currency"],
            ",".join(record["tags"]), record["merchant"], record["note"], record["refund_of"] or "",
            record["source_id"] or "", record["id"], json.dumps(record["images"], ensure_ascii=False),
            json.dumps(record["items"], ensure_ascii=False), record["meal_kcal"],
            _category_cell([categories.get(key, key) for key in record["additional_category_ids"]]),
            record["transaction_time"] or "",
        ])
    return [[_safe_cell(value) for value in row] for row in rows]


@router.get("/books/{book_id}/export")
def export_book(book_id: str, format: str = "xlsx"):
    with get_connection() as connection:
        rows = _export_rows(connection, book_id)
    if format == "xlsx":
        workbook = Workbook(write_only=True)
        sheet = workbook.create_sheet("账目")
        sheet.append(EXPORT_HEADERS)
        for row in rows:
            sheet.append(row)
        buffer = io.BytesIO()
        workbook.save(buffer)
        content = buffer.getvalue()
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        extension = "xlsx"
    elif format == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(EXPORT_HEADERS)
        writer.writerows(rows)
        content = ("﻿" + buffer.getvalue()).encode("utf-8")
        media_type = "text/csv; charset=utf-8"
        extension = "csv"
    else:
        raise HTTPException(status_code=400, detail="导出格式仅支持 xlsx 或 csv")
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename=jianzhang-{book_id}.{extension}"},
    )
