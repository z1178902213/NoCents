"""Read statements into review candidates. This module neither persists nor sends data."""
from __future__ import annotations

import calendar
import csv
import hashlib
import io
import json
import re
from collections import Counter
from datetime import date
from decimal import Decimal
from pathlib import Path

from .money import money_text
from .statement_file_values import account_label, amount_value, date_clock, normalized, transaction


MAX_FILE_SIZE = 20 * 1024 * 1024
MAX_ROWS = 30_000
MAX_COLUMNS = 128
MAX_CELLS = 600_000
MAX_CELL_LENGTH = 8192


class _DocumentError(ValueError):
    """Only application-authored messages may cross the binary reader boundary."""


class _ExcelNumber(str):
    """Retain numeric cell provenance after conversion to a printable value."""


def _lost_precision(value: str) -> bool:
    return (isinstance(value, _ExcelNumber) and len(value) > 15
            or bool(re.fullmatch(r"[0-9]+(?:\.[0-9]+)?[eE][+-]?[0-9]+", value)))


def _excel_dates(cells: dict, epoch):
    from openpyxl.utils.datetime import from_excel

    for key in ("date", "posted_date", "transaction_time"):
        value = cells.get(key)
        if not isinstance(value, _ExcelNumber):
            continue
        number = float(value)
        if key == "transaction_time" and 0 <= number < 1:
            cells[key] = from_excel(number, epoch).isoformat()
        elif key != "transaction_time" and 10_000 <= number < 100_000:
            stamp = from_excel(number, epoch)
            cells[key] = stamp.date().isoformat() if number.is_integer() else stamp.isoformat()


def _label(text: str) -> str:
    return re.sub(r"[\s_/\\()·:.,\-—]+", "", normalized(text)).casefold()


# Order aliases within each field by preference. A transaction number takes
# priority over a merchant's order number, for example.
_FIELDS = {
    "date": "交易日期 交易日 发生日期 发生日 日期 交易年月日 付款时间 交易创建时间 交易日期时间 日期时间 交易时间戳 "
            "支付时间 交易发生时间 创建时间 时间日期 transactiondate tradedate datetime timestamp date",
    "transaction_time": "交易时间 交易时分 交易时刻 时分 时间 transactiontime time",
    "posted_date": "入账日期 入账日 记账日期 记账日 记帐日期 记帐日 入帐日期 入帐日 账务日期 入账时间 "
                   "记账时间 过账日 过账日期 到账时间 postingdate posteddate posted valuedate",
    "amount": "交易金额 交易金额元 金额 金额元 实际金额 发生额 发生金额 交易额 收支金额 消费额 交易金额人民币 "
              "交易金额人民币元 人民币金额 记账金额 入账金额 原币金额 交易金额收支 交易额元 amount transactionamount value",
    "expense_amount": "支出金额 支出金额元 支出 支出元 借方发生额 借方金额 借方 借方金额元 取款金额 转出金额 "
                      "支出发生额 付出金额 debit debitamount expense expenseamount withdrawal",
    "income_amount": "收入金额 收入金额元 收入 收入元 贷方发生额 贷方金额 贷方 贷方金额元 存款金额 转入金额 "
                     "收入发生额 存入金额 credit creditamount income incomeamount deposit",
    "currency": "交易币种 交易币 原币币种 入账币种 入账币 币种 币别 货币 货币种类 交易币别 currency ccy",
    "direction": "收支 收支方向 收支类型 收付 收付标志 收付方向 收支标志 借贷 借贷方向 借贷标志 借贷标识 "
                 "借贷记标志 存取标志 借贷方 收支类别 交易方向 direction drcr",
    "type": "交易类型 交易分类 交易种类 业务类型 交易类别 类型 分类 type transactiontype category",
    "title": "商品说明 商品名称 商品 交易摘要 交易说明 交易描述 摘要 标题 名称 用途 交易内容 业务摘要 "
             "交易名称 附言 交易详情 账目名称 title description item summary details",
    "merchant": "交易对方 对方户名 对方账户名称 对方账号户名 对手户名 对方名称 收款方 交易商户 商户名称 "
                "商家名称 商户 商家 对手名称 交易对手 交易对手名称 merchant payee counterparty",
    "account_text": "收付款方式 支付方式 付款方式 收款方式 支付账户 付款账户 交易账户 本方账号 本方卡号 "
                    "收支账户 转出账户 账户名称 账户 账号 卡号 account accounttext paymentmethod",
    "to_account_text": "转入账户 到账账户 收款账户 目标账户 toaccount toaccounttext",
    "channel": "渠道 交易渠道 支付渠道 channel",
    "reference": "交易单号 交易订单号 交易号 交易流水号 交易流水 流水号 流水编号 交易编号 交易序号 凭证号 "
                 "订单号 商户单号 商家订单号 商户订单号 reference ref transactionid orderid",
    "balance": "余额 余额元 账户余额 交易余额 交易后余额 账户余额元 交易后余额元 账面余额 当前余额 "
               "联机余额 本次余额 可用余额 balance runningbalance",
    "status": "交易状态 当前状态 支付状态 状态 资金状态 status",
    "note": "备注 备注信息 交易备注 说明 注释 note notes memo",
    "tags": "标签 项目标签 tags",
}
_ALIASES = {name: names.split() for name, names in _FIELDS.items()}
_KNOWN_LABELS = {alias for aliases in _ALIASES.values() for alias in aliases}
_DATES = {"date", "posted_date"}
_DATE_HEADERS = {name for field in _DATES | {"transaction_time"} for name in _ALIASES[field]}
_AMOUNTS = {"amount", "income_amount", "expense_amount"}
_SUMMARY = re.compile(r"^(?:本页|本期|本月|本日|当日|累计|交易)?(?:小计|总计|合计|汇总|总额|总笔数|总收入|总支出)")
_FULL_DATE = re.compile(r"(?<!\d)(\d{4}[./年-]\d{1,2}[./月-]\d{1,2}日?|\d{8})(?!\d)")
_COUNT = re.compile(r"(?:共计?|合计|总计|记录总数|交易笔数|总笔数)\s*:?\s*(\d+)\s*笔")
_TOTALS = re.compile(r"已?(收入|支出|中性交易|不计收支)\s*:?\s*(\d+)\s*笔\s*[,，]?\s*(?:合计|总计|共)?[:\s]*([¥+\-\d,.]+)?")


def _columns(headers: list[str]) -> dict:
    keys = [_label(text) for text in headers]
    indexed = {}
    for field, names in _ALIASES.items():
        for name in names:
            if name in keys:
                indexed[field] = keys.index(name)
                break
    # WeChat and Alipay use 交易时间 for one combined date and time column.
    if "date" not in indexed and "transaction_time" in indexed:
        if "posted_date" not in indexed or keys[indexed["transaction_time"]] in {"交易时间", "transactiontime"}:
            indexed["date"] = indexed.pop("transaction_time")
    if "amount" in indexed:
        indexed.pop("expense_amount", None)
        indexed.pop("income_amount", None)
    # A foreign-card export may show original and settled currencies side by
    # side. Let the owner select the pair, never turn one currency into another.
    for field in ("amount", "income_amount", "expense_amount", "currency"):
        if sum(key in _ALIASES[field] for key in keys) > 1:
            indexed.pop(field, None)
            if field == "currency":
                for amount in _AMOUNTS:
                    indexed.pop(amount, None)
    return indexed


def _complete(fields: dict) -> bool:
    return bool(_DATES.intersection(fields) and _AMOUNTS.intersection(fields))


def _find_header(lines: list[list[str]]) -> tuple[int, dict]:
    best = (-1, -1)
    candidate = None
    for i, line in enumerate(lines[:200]):
        if len(line) < 2 or sum(bool(c) for c in line) < 2:
            continue
        fields = _columns(line)
        if _complete(fields):
            return i, fields
        if any(_FULL_DATE.search(c) for c in line) or _SUMMARY.match(line[0]):
            continue
        score = (len(fields), sum(bool(c) for c in line))
        if score > best:
            best, candidate = score, (i, fields)
    return candidate if candidate else (-1, {})


def _mapping(headers: list[str], fields: dict, mapping: dict, sample: list) -> tuple[dict, dict | None]:
    layout = json.dumps([_label(c) for c in headers], ensure_ascii=False)
    key = hashlib.sha256(layout.encode()).hexdigest()[:24]
    manual = mapping.get(key)
    if manual is None and mapping.keys() & _FIELDS.keys():
        manual = mapping
    if manual is not None:
        if (not isinstance(manual, dict) or not _complete(manual)
                or not manual.keys() <= _FIELDS.keys()
                or any(type(n) is not int or not 0 <= n < len(headers) for n in manual.values())
                or len(set(manual.values())) != len(manual)
                or ("amount" in manual and len(_AMOUNTS.intersection(manual)) > 1)):
            raise _DocumentError("请检查日期列、金额列和重复的列映射")
        return manual, None
    if _complete(fields):
        return fields, None
    return {}, {
        "key": key, "headers": [c[:96] for c in headers], "suggested": fields,
        "sample": [[account_label(c, "") for c in line[:len(headers)]] for line in sample[:3]],
    }


def _channel(text: str, fields: dict) -> str:
    if "微信" in text or ("交易单号" in text and ("当前状态" in text or "支付方式" in text)):
        return "微信支付"
    if "支付宝" in text or "收/付款方式" in text or "商家订单号" in text:
        return "支付宝"
    if "银行" in text or fields.keys() & {"balance", "posted_date", "income_amount", "expense_amount"}:
        return "银行"
    return "账单"


def _metadata(lines: list[list[str]], channel: str) -> dict:
    meta = {"channel": channel}
    for line in lines:
        if not line:
            continue
        original = " ".join(c for c in line if c)[:1024]
        text = normalized(original)
        for key, label in (("opening", "期初余额|上期余额|起始余额|初始余额|opening balance"),
                           ("closing", "期末余额|本期余额|终止余额|截止余额|closing balance")):
            found = re.search(rf"(?:{label})\s*(?:\(元\))?[:\s]*(\S+?)(?=\s|[,;](?=\D)|$)", text, flags=re.I)
            if found:
                try:
                    meta[key] = money_text(amount_value(found[1]))
                except ValueError:
                    meta["invalid_balance"] = True
        if channel not in {"支付宝", "微信支付"}:
            match = re.match(r"^(?:账户名称|账户|账号|卡号|银行卡号|交易账号|本方账号|账单账户|Account)[:：\s]+(.+)", original, re.I)
            if match and any(_lost_precision(c) for c in line):
                meta["invalid_account"] = True
            elif match:
                meta["account_text"] = account_label(match[1].strip(), channel)
        dates = _FULL_DATE.findall(text)
        try:
            if len(dates) == 2 and re.search(r"账期|账单|区间|周期|起始|时间|日期|期间|范围|至|[~—]|period", text, re.I):
                meta["period_start"] = date_clock(dates[0], {})[0]
                meta["period_end"] = date_clock(dates[1], {})[0]
            elif len(dates) == 1 and re.search("起始|开始|终止|截止|结束", text):
                key = "period_start" if re.search("起始|开始", text) else "period_end"
                meta[key] = date_clock(dates[0], {})[0]
            elif not dates and (match := re.search(r"(?:账单月份|账期|账单月)[:\s]*(\d{4})[年/-](\d{1,2})", text)):
                year, month = int(match[1]), int(match[2])
                meta["period_start"] = date(year, month, 1).isoformat()
                meta["period_end"] = date(year, month, calendar.monthrange(year, month)[1]).isoformat()
        except ValueError:
            meta["invalid_period"] = True
    return meta


def _where(sheet: str, page: int | None, index: int) -> str:
    return (f"「{sheet}」" if sheet else f"第{page}页" if page else "") + f"第{index}行"


def _warn(result: dict, message: str):
    result["partial"] = True
    if len(result["warnings"]) < 50:
        result["warnings"].append(message)
    elif len(result["warnings"]) == 50:
        result["warnings"].append("还有更多异常行，请检查原文件")


def _resolve_directions(ordered, opening, closing):
    """Use a complete, exact balance chain as evidence for unsigned amounts."""
    if opening is None or closing is None or any("balance" not in r for r in ordered):
        return
    running = opening
    resolved = []
    for row in ordered:
        balance = Decimal(row["balance"])
        delta = balance - running
        direction = "in" if delta > 0 else "out"
        if abs(delta) != Decimal(row["amount"]) or row["direction"] not in ("", direction):
            return
        if not row["direction"]:
            resolved.append((row, direction))
        running = balance
    if running == closing:
        for row, direction in resolved:
            if row["type"] != "transfer":
                row["type"] = "income" if direction == "in" else "expense"
            row.update(direction=direction, uncertain=False, reason="期初、逐笔及期末余额一致")


def _verify_balances(result: dict):
    rows = [r for r in result["rows"] if r["type"] != "ignore"]
    if not rows or not (result.get("opening") or result.get("closing") or any("balance" in r for r in rows)):
        return
    if len({(r["currency"], r["account_text"]) for r in rows}) > 1:
        _warn(result, "账单包含多个账户或币种，请分开核对余额")
        return
    start = Decimal(result["opening"]) if result.get("opening") else None
    end = Decimal(result["closing"]) if result.get("closing") else None

    def gap(ordered):
        running = start
        for row in ordered:
            delta = Decimal(row["amount"]) * (1 if row["direction"] == "in" else -1)
            if running is not None:
                running += delta
            if "balance" in row:
                if running is not None and running != Decimal(row["balance"]):
                    return _where(row.get("sheet", ""), row.get("page"), row["row"]) + "余额与流水不符"
                running = Decimal(row["balance"])
        if end is not None and running is not None and running != end:
            return "期末余额与流水不符"
        return ""

    def ledger_key(row):
        return row["posted_date"] or row["date"], row["date"], row["transaction_time"] or ""

    first, last = ledger_key(rows[0]), ledger_key(rows[-1])
    if not result["partial"] and any(not r["direction"] for r in rows):
        _resolve_directions(rows[::-1] if first > last else rows, start, end)
    if not all(r["direction"] and not r["uncertain"] for r in rows):
        _warn(result, "部分交易方向不明，请核对余额")
        return
    mismatch = gap(reversed(rows) if first > last else rows)
    if mismatch and (first != last or gap(reversed(rows))):
        _warn(result, mismatch)


def _verify_summary(result: dict, summaries: list, fields: dict, flows: list[str], start=0):
    if not summaries:
        return
    rows = result["rows"][start:]
    groups = {}
    for flow, row in zip(flows[start:], rows):
        if flow in {"/", "中性交易", "不计收支", "不计入收支"}:
            group = "中性交易"
        elif row["type"] == "ignore":
            continue
        else:
            group = "收入" if row["direction"] == "in" else "支出"
        groups.setdefault(group, []).append(Decimal(row["amount"]))
    sums = {label: sum(amounts) for label, amounts in groups.items()}
    for line in summaries:
        text = normalized(" ".join(c for c in line if c)[:1024])
        if match := _COUNT.search(text):
            if int(match[1]) != len(rows):
                _warn(result, f"原账单共{match[1]}笔，已读取{len(rows)}笔，请核对是否漏行")
        for match in _TOTALS.finditer(text):
            label = "中性交易" if match[1] == "不计收支" else match[1]
            amounts = groups.get(label, [])
            try:
                valid = len(amounts) == int(match[2]) and (not match[3] or sums.get(label, 0) == amount_value(match[3]))
            except ValueError:
                valid = False
            if not valid:
                _warn(result, label + "笔数或合计金额与流水不符")
        if not _SUMMARY.match(text):
            continue
        for field, label in (("income_amount", "收入"), ("expense_amount", "支出"), ("amount", "")):
            col = fields.get(field)
            if col is None or col >= len(line) or not line[col] or _SUMMARY.match(line[col]):
                continue
            try:
                amount = amount_value(line[col])
                totals = {sums.get(label, 0)} if label else {
                    sum(sums.values()), sums.get("收入", 0) - sums.get("支出", 0),
                }
            except ValueError:
                _warn(result, "合计金额格式无效")
            else:
                if amount not in totals:
                    _warn(result, label + "合计金额与流水不符")


def _empty() -> dict:
    return {"rows": [], "warnings": [], "pages": [], "partial": False}


def _table(filename: str, lines: list[list[str]], mapping: dict, *, sheet="", page=None, positions=None,
           context=None, previous_header=None, epoch=None) -> dict:
    result = _empty()
    index, fields = _find_header(lines)
    if index == -1 and not previous_header:
        return result
    if index == -1:
        headers = previous_header
        fields = _columns(headers)
    else:
        headers = lines[index]
    sample = [line for line in lines[index + 1:index + 6] if any(line)]
    if not sample:
        return result
    fields, request = _mapping(headers, fields, mapping, sample)
    if request:
        result.update(mapping_request=request, partial=True)
        return result
    prefix = " ".join(" ".join(line) for line in lines[:index + 1])
    channel = _channel(filename + " " + prefix, fields)
    metadata = lines[:max(index, 0)] + [line for line in lines[index + 1:] if line and re.match(
        r"^(?:期末余额|期初余额|本期余额|截止余额|上期余额|closing balance|opening balance)", line[0], re.I
    )]
    meta = {**(context or {}), **_metadata(metadata, channel)}
    if meta.pop("invalid_balance", False):
        _warn(result, "余额格式无效")
    if meta.pop("invalid_account", False):
        _warn(result, "账号可能已丢失精度，请核对付款账户")
    if meta.pop("invalid_period", False) or meta.get("period_start", "") > meta.get("period_end", "9999-12-31"):
        _warn(result, "账单周期无效")
    result.update(meta)
    flows = []
    summaries = lines[:max(index, 0)]
    subtotal_start = 0
    footer = False
    for n, line in enumerate(lines[index + 1:], index + 2):
        if not any(line) or line == headers:
            continue
        start = next(c for c in line if c)
        if "交易记录明细列表结束" in start:
            footer = True
            continue
        if re.match(r"^(?:小计|本页合计|当日合计|本日合计)", start):
            _verify_summary(result, [line], fields, flows, subtotal_start)
            subtotal_start = len(flows)
            continue
        if _SUMMARY.match(start) or _TOTALS.match(normalized(start)) or _COUNT.match(normalized(start)):
            summaries.append(line)
            continue
        if footer or re.match(r"^(?:[=_*—-]{3,}|期末余额|期初余额|本期余额|截止余额|上期余额|说明[:：]|注[:：]|温馨提示|"
                    r"第\s*\d+\s*页|closing balance|opening balance|page\s+\d+)", start, re.I):
            continue
        if sum(bool(c) for c in line) == 1 and _FULL_DATE.fullmatch(start):
            meta.pop("group_date", None)
            try:
                meta["group_date"] = date_clock(start, meta)[0]
            except ValueError:
                _warn(result, _where(sheet, page, n) + "分组日期无效")
            continue
        if (not _FULL_DATE.search(start) and any(_label(c) in _DATE_HEADERS for c in line)
                and _complete(updated := _columns(line))):
            # A later statement section may reorder the same headers.
            headers = line
            keyed = {} if mapping.keys() & _FIELDS.keys() else mapping
            fields, _ = _mapping(headers, updated, keyed, [])
            meta.pop("group_date", None)
            continue
        cells = {name: line[i] if i < len(line) else "" for name, i in fields.items()}
        try:
            if len(line) > len(headers):
                raise ValueError("列数多于表头，请检查分隔符")
            if any(cell.startswith("=") for cell in cells.values()):
                raise ValueError("包含公式，未执行")
            if any(c == "#ERROR!" for c in cells.values()):
                raise ValueError("单元格包含错误")
            if epoch:
                _excel_dates(cells, epoch)
            if _lost_precision(cells.get("reference", "")):
                cells["reference"] = ""
                _warn(result, _where(sheet, page, n) + "流水号可能已丢失精度，未用于匹配")
            lost_account = [key for key in ("account_text", "to_account_text") if _lost_precision(cells.get(key, ""))]
            for key in lost_account:
                cells[key] = ""
            for key, text in cells.items():
                if text in {"/", "-", "--", "—", "无"} and key != "direction":
                    cells[key] = ""
            row = transaction(cells, meta)
            if lost_account:
                row.update(uncertain=True, reason="账号可能已丢失精度，请核对付款账户")
                _warn(result, _where(sheet, page, n) + row["reason"])
        except ValueError as exc:
            _warn(result, _where(sheet, page, n) + str(exc) + "，已跳过")
            continue
        row["row"] = n
        if sheet:
            row["sheet"] = sheet
        if page:
            row["page"] = page
            if positions:
                row["position"] = positions[n - 1]
        result["rows"].append(row)
        flows.append(cells.get("direction", ""))
    if not page:
        _verify_balances(result)
    _verify_summary(result, summaries, fields, flows)
    return result


def _merge(result: dict, table: dict):
    if table.get("mapping_request") and not result.get("mapping_request"):
        result["mapping_request"] = table["mapping_request"]
    result["partial"] |= table["partial"]
    for warning in table["warnings"]:
        _warn(result, warning)
    result["rows"].extend(table["rows"])
    for key in ("opening", "closing", "account_text", "channel", "period_start", "period_end"):
        if key not in table:
            continue
        if key not in result:
            result[key] = table[key]
        elif result[key] != table[key]:
            if key in {"opening", "closing", "account_text"}:
                result[key] = None
                _warn(result, "多张表的账户或余额不同，请分开核对")
            elif key == "channel":
                result[key] = "账单"
            elif key == "period_start":
                result[key] = min(table[key], result[key])
            elif key == "period_end":
                result[key] = max(table[key], result[key])


def _trim(line: list[str]) -> list[str]:
    if len(line) > MAX_COLUMNS or any(len(text) > MAX_CELL_LENGTH for text in line):
        raise _DocumentError("账单列数或单元格长度超过限制")
    line = [c if isinstance(c, _ExcelNumber) else c.strip().strip("\ufeff") for c in line]
    while line and not line[-1]:
        line.pop()
    return line


def _decode_table(data: bytes) -> str:
    codecs = ("utf-16",) if data.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030")
    if len(codecs) > 1 and b"\0" in data[:65536]:
        even, odd = data[:65536:2].count(0), data[1:65536:2].count(0)
        if max(even, odd) >= 3 and max(even, odd) > 3 * min(even, odd):
            codecs = ("utf-16-le" if odd > even else "utf-16-be",)
    for encoding in codecs:
        try:
            text = data.decode(encoding)
            break
        except UnicodeError:
            continue
    else:
        raise _DocumentError("无法读取账单编码，请另存为 UTF-8 CSV")
    if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text):
        raise _DocumentError("表格中含有无效字符")
    return text


def _read_csv(data: bytes) -> list[list[str]]:
    text = _decode_table(data)
    sample = text[:65536].splitlines()[:200]
    # Trust known columns ahead of punctuation in descriptions and order IDs.
    def score(delimiter):
        counts = Counter(line.count(delimiter) for line in sample if delimiter in line)
        recognized = 0
        if counts:
            for line in csv.reader(sample, delimiter=delimiter):
                if 2 <= len(line) <= MAX_COLUMNS:
                    recognized = max(recognized, sum(_label(c) in _KNOWN_LABELS for c in line))
                    if recognized >= 2:
                        break
        return recognized, max((freq * min(count, 32) for count, freq in counts.items()), default=0)

    def checked_lines():
        for line in io.StringIO(text, newline=""):
            if len(line) > MAX_COLUMNS * (MAX_CELL_LENGTH + 3):
                raise ValueError("CSV 单行内容过长")
            yield line

    delimiter = max((",", "\t", ";", "|"), key=score)
    lines = []
    cells = 0
    try:
        for line in csv.reader(checked_lines(), delimiter=delimiter, strict=True, skipinitialspace=True):
            cells += len(line)
            if len(lines) >= MAX_ROWS or cells > MAX_CELLS:
                raise ValueError("账单行数或单元格数超过限制，请分批导入")
            lines.append(_trim(line))
    except csv.Error:
        raise ValueError("CSV 格式错误，请检查引号和分隔符") from None
    return lines


def parse_statement(filename: str, data: bytes, mapping: dict | None = None) -> dict:
    """Parse in memory. Columns are zero-based, physical source rows/pages are one-based."""
    if not data:
        raise ValueError("账单文件为空")
    if len(data) > MAX_FILE_SIZE:
        raise ValueError("单个账单文件大小不能超过 20 MB，请分批导入")
    if mapping is not None and not isinstance(mapping, dict):
        raise ValueError("列映射格式无效")
    suffix = Path(filename).suffix.casefold()
    if suffix in (".csv", ".tsv", ".txt"):
        result = _table(filename, _read_csv(data), mapping or {})
    elif suffix in (".xls", ".xlsx", ".pdf"):
        from .statement_file_readers import parse_binary
        result = parse_binary(filename, data, mapping or {})
    elif suffix == ".zip":
        raise ValueError("请先在本机解压 ZIP 账单")
    else:
        raise ValueError("暂不支持该账单文件格式")
    if not (result["rows"] or result["pages"] or result.get("mapping_request")):
        raise ValueError(result["warnings"][0] if result["warnings"] else "未找到可读取的账单流水")
    return result
