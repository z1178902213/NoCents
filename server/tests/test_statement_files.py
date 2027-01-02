"""Synthetic exports only. Never load a user's statements in this test suite."""
import io
import struct
import zipfile
from datetime import date, datetime, time

import pytest
from openpyxl import Workbook
from PIL import Image

from server.statement_files import parse_statement


def _csv(text, *, encoding="utf-8-sig", mapping=None):
    return parse_statement("明细.csv", text.encode(encoding), mapping)


def test_wechat_export_preserves_time_status_ids_and_duplicate_payments():
    header = "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\n"
    result = _csv(
        "微信支付账单明细,,,,,\n起始时间：[2026-12-01 00:00:00] 终止时间：[2026-12-31 23:59:59]\n"
        "共4笔记录\n收入：1笔 3.50元\n支出：2笔 20.00元\n中性交易：1笔 8.00元\n" + header
        + '2026-12-28 08:03:23,商户消费,小店,"早餐,咖啡",支出,¥10.00,零钱,支付成功,0012\t,0022,/\n'
        + header
        + "2026-12-28 08:04:11,商户消费,小店,早餐,支出,￥10.00,招商银行(1122),已退款(￥3.50),0013,0022,/\n"
        "2026-12-29 08:04:11,商户退款,小店,早餐,收入,￥3.50,招商银行(1122),退款成功,0014,0022,/\n"
        "2026-12-30 08:04:11,转账,钱包,转账,/,￥8.00,零钱,已转入零钱,0015,0022,/\n"
    )
    rows = result["rows"]
    assert [r["row"] for r in rows] == [8, 10, 11, 12]
    assert [r["type"] for r in rows] == ["expense", "expense", "refund", "transfer"]
    assert [r["reference"] for r in rows] == ["0012", "0013", "0014", "0015"]
    assert (rows[0]["title"], rows[0]["merchant"]) == ("早餐,咖啡", "小店")
    assert rows[0]["account_text"] == "微信零钱"
    assert rows[0]["transaction_time"] == "08:03" and rows[2]["amount"] == "3.50"
    assert rows[-1]["direction"] == "in" and rows[-1]["channel"] == "微信支付"
    assert (result["period_start"], result["period_end"]) == ("2026-12-01", "2026-12-31")
    assert not result["partial"] and not result["warnings"]


@pytest.mark.parametrize("encoding", ["gb18030", "utf-16", "utf-8"])
def test_alipay_ignores_failed_pending_and_cancelled_rows(encoding):
    result = _csv(
        "支付宝交易记录明细查询\n以下为交易记录明细列表\n"
        "交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,\n"
        "2026/12/31 21:05:00,餐饮,小店,123,饺子,支出,\"1,000.01\",余额,交易成功,00001122\t,001,晚餐,\n"
        "2026/12/31 21:07:00,信用借还,花呗,,花呗还款,不计收支,50.00,余额宝,还款成功,T2,,,\n"
        "2026/12/31 21:09:00,购物,小店,,商品,支出,20.00,余额,交易关闭,T3,,,\n"
        "2026/12/31 21:11:00,购物,小店,,商品,支出,3.00,余额,支付失败,T4,,,\n"
        "2026/12/31 21:12:00,购物,小店,,商品,支出,4.00,余额,等待买家付款,T5,,,\n"
        "2027/1/1 07:02,工资,公司,,工资,收入,500,余额,交易成功,T6,,,\n"
        "---------------------------------交易记录明细列表结束--------------------------------------\n",
        encoding=encoding,
    )
    rows = result["rows"]
    assert [r["type"] for r in rows] == ["expense", "transfer", "ignore", "ignore", "ignore", "income"]
    assert (rows[0]["amount"], rows[0]["reference"], rows[0]["note"]) == ("1000.01", "00001122", "晚餐")
    assert rows[0]["account_text"] == "支付宝余额" and rows[0]["channel"] == "支付宝"
    assert rows[1]["direction"] == "out"
    assert all(row["reason"] for row in rows[2:5])
    assert not result["partial"]


def test_bank_debit_credit_balances_posting_period_and_short_dates():
    result = _csv(
        "某银行活期交易明细\n账户：招商银行储蓄卡（1122）\n账单周期：2026/12/25 至 2027/01/24\n"
        "期初余额：100.00\n交易日期\t交易时间\t入账日期\t币种\t摘要\t借方发生额\t贷方发生额\t余额\t对方户名\t流水号\n"
        "12月31日\t23:57:59\t01/01\t人民币\t转账汇款\t125\t0\t-25.00\t小明\t00032\n"
        "01月01日\t00:00\t01/02\t人民币\t转账转入\t\t30\t5.00\t小明\t00033\n"
        "合计\t\t\t\t\t125\t30\t\t\t\n期末余额：5.00"
    )
    assert result["channel"] == "银行"
    assert (result["opening"], result["closing"]) == ("100.00", "5.00")
    assert result["account_text"] == "招商银行储蓄卡（1122）"
    assert not result["partial"] and not result["warnings"]
    a, b = result["rows"]
    assert (a["date"], a["posted_date"], a["transaction_time"]) == ("2026-12-31", "2027-01-01", "23:57")
    assert (b["date"], b["posted_date"], b["transaction_time"]) == ("2027-01-01", "2027-01-02", "00:00")
    assert (a["amount"], a["balance"], a["type"], a["direction"]) == ("125.00", "-25.00", "transfer", "out")
    assert (b["amount"], b["balance"], b["type"], b["direction"]) == ("30.00", "5.00", "transfer", "in")
    assert (a["currency"], a["merchant"], a["reference"]) == ("CNY", "小明", "00032")


def test_signed_descending_foreign_bank_rows_and_absent_balances():
    result = _csv(
        "交易日期;记账日;交易金额;账户余额;摘要;币别\n"
        "20270102;20270103;+0.01;(20.01);利息;美元\n"
        "20270101;20270101;-20.02;-20.02;咖啡;USD"
    )
    a, b = result["rows"]
    assert (a["date"], a["posted_date"], a["amount"], a["balance"], a["type"]) == (
        "2027-01-02", "2027-01-03", "0.01", "-20.01", "income"
    )
    assert (b["currency"], b["type"], b["amount"]) == ("USD", "expense", "20.02")
    assert not result.get("opening") and not result.get("closing") and not result["partial"]


def test_report_bad_count_subtotal_and_one_cent_balance_gap_without_inventing_row():
    result = _csv(
        "共3笔记录\n期初余额,20.00\n日期,收入金额,支出金额,余额,摘要\n"
        "2027-01-01,,1.50,18.50,早餐\n2027-01-01,2.00,,20.49,利息\n"
        "合计,2.00,2.00,,\n期末余额,20.49\n"
    )
    assert result["partial"] and len(result["rows"]) == 2
    assert any("笔" in w for w in result["warnings"])
    assert any("合计" in w for w in result["warnings"])
    assert any("余额" in w and "5" in w for w in result["warnings"])


def test_unknown_layout_reuses_header_key_across_files_without_guessing_columns():
    first = _csv("自制报表\n业务日,用途,数字,币种\n2026-12-31,早餐,-12.00,HKD")
    request = first["mapping_request"]
    assert first["rows"] == [] and first["partial"]
    assert request["headers"] == ["业务日", "用途", "数字", "币种"]
    assert request["sample"] == [["2026-12-31", "早餐", "-12.00", "HKD"]]
    assert request["suggested"]["currency"] == 3
    mapping = {"date": 0, "title": 1, "amount": 2, "currency": 3}
    keyed = {request["key"]: mapping}
    text = "业务日,用途,数字,币种\n2027-01-01,地铁,-5.20,HKD"
    second = _csv(text, mapping=keyed)
    assert second["rows"] == _csv(text, mapping=mapping)["rows"]
    assert [(r["title"], r["amount"], r["currency"]) for r in second["rows"]] == [("地铁", "5.20", "HKD")]
    assert _csv("数字,用途,业务日,币种\n-5.20,地铁,2027-01-01,HKD", mapping=keyed)["mapping_request"]
    for index in (-1, 0, 10, True, "2"):
        with pytest.raises(ValueError, match="列"):
            _csv(text, mapping=dict(mapping, amount=index))


def test_invalid_rows_warn_without_leaking_raw_values_or_importing_formulas():
    result = _csv(
        "日期,金额,类型,摘要\n2026-12-31,30,支出,某店\n2026-02-30,3,支出,隐私内容\n"
        "2026-12-31,1e99999999,收入,隐私内容\n2026-12-31,=私密公式,收入,隐私内容\n"
        "2026-12-31,NaN,收入,隐私内容\n2026-12-31,0.00,收入,隐私内容\n"
    )
    assert len(result["rows"]) == 1 and result["partial"]
    assert "隐私" not in str(result["warnings"]) and "私密" not in str(result["warnings"])
    assert any("公式" in warning for warning in result["warnings"])


def _workbook(workbook):
    data = io.BytesIO()
    workbook.save(data)
    return data.getvalue()


def test_multiple_xlsx_sheets_separate_clock_formulas_repeated_header_and_real_dates():
    book = Workbook()
    book.active.title = "说明"
    book.active.append(["本表为模拟数据"])
    first = book.create_sheet("12月")
    first.append(["日期", "交易时间", "金额", "类型", "商品名称"])
    first.append([date(2026, 12, 30), time(0, 3), 0.01, "支出", "小票"])
    first.append([date(2026, 12, 31), None, "=A2+B2", "支出", "公式行"])
    first.append([date(2026, 12, 31), None, 2, "收入", "零花钱"])
    second = book.create_sheet("1月")
    second.append(["交易时间", "交易金额", "收/支", "商品"])
    second.append([datetime(2027, 1, 1, 0, 0), 15, "支出", "晚餐"])
    result = parse_statement("月度账单.xlsx", _workbook(book))
    assert [(r["sheet"], r["row"], r["date"], r.get("transaction_time") or None) for r in result["rows"]] == [
        ("12月", 2, "2026-12-30", "00:03"), ("12月", 4, "2026-12-31", None), ("1月", 2, "2027-01-01", "00:00")
    ]
    assert result["partial"] and any("公式" in w and "12月" in w and "3" in w for w in result["warnings"])


def _biff8(*, include_formula=False):
    """Small BIFF8 workbook stream using inline LABEL records, no external writer."""
    def record(code, data=b""):
        return struct.pack("<HH", code, len(data)) + data

    def bof(kind):
        return record(0x809, struct.pack("<HHHHII", 0x600, kind, 0xDBB, 1997, 0, 6))

    def sheet(name, offset):
        return record(0x85, struct.pack("<IBBBB", offset, 0, 0, len(name), 0) + name)

    def label(row, col, value):
        return record(0x204, struct.pack("<HHHHB", row, col, 0, len(value), 0) + value)

    eof = record(10)
    header = bof(5) + record(0x42, struct.pack("<H", 1200))
    offset = len(header + sheet(b"Dec", 0) + sheet(b"Jan", 0) + eof)
    columns = bof(0x10) + label(0, 0, b"Date") + label(0, 1, b"Amount")
    dec = columns + label(1, 0, b"2026-12-31") + label(1, 1, b"-50.01") + eof
    jan = columns + label(1, 0, b"2027-01-01") + label(1, 1, b"+5")
    if include_formula:
        jan += label(2, 0, b"2027-01-02")
        jan += record(6, struct.pack("<HHHdHIH", 2, 1, 0, 99.0, 0, 0, 3) + b"\x1e\x63\x00")
    jan += eof
    return header + sheet(b"Dec", offset) + sheet(b"Jan", offset + len(dec)) + eof + dec + jan


def test_legacy_xls_reads_every_sheet():
    rows = parse_statement("账单.xls", _biff8())["rows"]
    assert [(r["sheet"], r["type"], r["amount"]) for r in rows] == [
        ("Dec", "expense", "50.01"), ("Jan", "income", "5.00")
    ]


def _pdf(*pages):
    """Generate simple text and raster-only pages without relying on installed fonts."""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count %d /Kids [ " % len(pages)
        + b" ".join(b"%d 0 R" % (4 + index * 2) for index in range(len(pages))) + b" ] >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    ]
    for index, lines in enumerate(pages):
        stream = b"BT /F1 12 Tf 30 780 Td 19 TL "
        stream += b" ".join(b"(" + line.encode() + b") Tj T*" for line in lines) + b" ET"
        if not lines:
            stream = b"q 100 0 0 100 200 500 cm BI /W 1 /H 1 /CS /RGB /BPC 8 ID \x30\x40\x50 EI Q"
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] "
            b"/Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>" % (5 + 2 * index)
        )
        objects.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    data = b"%PDF-1.4\n"
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += b"%d 0 obj\n" % i + obj + b"\nendobj\n"
    xref = len(data)
    data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    data += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return data + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, xref)


def test_pdf_sends_only_scanned_pages_to_vision_and_preserves_physical_pages():
    result = parse_statement("账单.pdf", _pdf(
        ["Date           Description        Amount        Balance", "2026-12-31     Lunch              -15.50        84.50"],
        [],
        ["Date           Description        Amount        Balance", "2027-01-01     Coffee             -5.00         79.50"],
    ))
    assert [(r["page"], r["title"], r["amount"]) for r in result["rows"]] == [
        (1, "Lunch", "15.50"), (3, "Coffee", "5.00")
    ]
    assert [p["page"] for p in result["pages"]] == [2]
    with Image.open(io.BytesIO(result["pages"][0]["data"])) as image:
        assert image.width >= 600 and image.height >= 800


@pytest.mark.parametrize(("filename", "data"), [
    ("空.csv", b""), ("乱码.csv", b"\x00\x01\xff\x00"), ("坏.xlsx", b"PK\x03\x04broken"),
    ("坏.xls", b"not a workbook"), ("坏.pdf", b"%PDF-1.4\nbad"), ("未知.exe", b"date,amount\n20260101,1"),
    ("账单.zip", b"PK"), ("空表.csv", b"date,amount\n"), ("错误.csv", b'date,amount\n"20260101,1'),
])
def test_unreadable_document_fails_explicitly(filename, data):
    with pytest.raises(ValueError):
        parse_statement(filename, data)


def test_rejects_large_files_and_excessive_xlsx_expansion_before_decoding():
    with pytest.raises(ValueError, match="大小|超过|过大"):
        parse_statement("大文件.csv", b"x" * (20 * 1024 * 1024 + 1))
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/worksheets/sheet1.xml", b"0" * 2_000_000)
    with pytest.raises(ValueError, match="压缩|解压"):
        parse_statement("展开.xlsx", data.getvalue())


def test_old_alipay_uses_payment_time_and_ignores_owner_identity_and_footer():
    result = _csv(
        "支付宝交易记录明细查询\n账号：[private@example.invalid]\n"
        "交易号,商户订单号,交易创建时间,付款时间,最近修改时间,交易来源地,类型,交易对方,商品名称,金额（元）,收/支,交易状态,"
        "服务费（元）,成功退款（元）,备注,资金状态,\n"
        "000003\t,000004\t,2026-12-31 22:15,2027-01-01 10:20,2027-01-01 10:45,其他,消费,小卖部,零食,3.50,支出,交易成功,0,0,,已支出,\n"
        "------------------------------交易记录明细列表结束------------------------------\n"
        "共1笔记录\n已收入：0笔 合计：0.00元\n已支出：1笔 合计：3.50元\n"
        "注：上述统计数据仅供参考\n1、余额宝收益不计入收支统计。\n"
    )
    row, = result["rows"]
    assert (row["date"], row["transaction_time"], row["reference"]) == ("2027-01-01", "10:20", "000003")
    assert "private" not in str(result) and not result["partial"]


def test_account_number_is_masked_and_owner_is_not_an_account():
    result = _csv(
        "某银行明细\n卡号：6212 0000 0000 9999\n户名：模拟户主\n"
        "记账日期,交易时间,交易币,借/贷,发生金额,交易摘要\n"
        "2026-12-31,14:03:55,HKD,借,10.01,储蓄消费\n"
        "2027-01-01,010203,港币,贷,5.00,结息\n"
    )
    assert result["account_text"] == "****9999"
    assert "模拟户主" not in str(result)
    assert [(r["date"], r["transaction_time"], r["type"], r["currency"]) for r in result["rows"]] == [
        ("2026-12-31", "14:03", "expense", "HKD"), ("2027-01-01", "01:02", "income", "HKD")
    ]


def test_duplicate_amount_aliases_require_explicit_selection_and_do_not_hide_blank_column():
    first = _csv("日期,金额,金额,来源\n2026-12-31,-1.00,-7.10,现金")
    request = first["mapping_request"]
    assert "amount" not in request["suggested"]
    second = _csv("日期,金额,金额,来源\n2027-01-01,-2.00,-14.20,现金",
                  mapping={request["key"]: {"date": 0, "amount": 2}})
    assert second["rows"][0]["amount"] == "14.20"


def test_direction_refund_and_transfer_alone_are_material_evidence():
    result = _csv(
        "日期,收支,摘要,金额\n"
        "2027-01-01,退款,早餐,5.25 USD\n"
        "2027-01-01,转入,工资卡,HK$20.00\n"
        "2027-01-01,转出,生活费,60.0元\n"
        "2027-01-02,支出,话费充值,￥ 15.00\n"
        "2027-01-02,支出,还款提醒服务订阅,2.00\n"
    )
    assert [(r["type"], r["direction"], r["currency"]) for r in result["rows"]] == [
        ("refund", "in", "USD"), ("transfer", "in", "HKD"), ("transfer", "out", "CNY"),
        ("expense", "out", "CNY"), ("expense", "out", "CNY")
    ]


def test_multiple_valid_subtotals_are_scoped_to_their_own_rows():
    result = _csv(
        "交易日,借方金额,贷方金额,摘要\n"
        "2026-12-01,2.00,,早餐\n2026-12-01,1.00,,地铁\n"
        "小计,3.00,0,\n2026-12-02,,25.00,利息\n小计,0,25.00,\n"
        "合计,3.00,25.00,\n"
    )
    assert len(result["rows"]) == 3 and not result["partial"]


def test_missing_year_requires_context_and_single_full_posted_day_can_anchor_cross_year():
    result = _csv(
        "交易日,记账日,摘要,交易金额\n"
        "12/31,2027-01-01,消费,-12.00\n"
        "01/02,01/03,消费,-25.00\n"
        "2027-01-02,01/03,消费,-25.00\n"
    )
    assert [(r["date"], r["posted_date"]) for r in result["rows"]] == [
        ("2026-12-31", "2027-01-01"), ("2027-01-02", "2027-01-03")
    ]
    assert result["partial"] and any("年份" in w for w in result["warnings"])


def test_ambiguous_single_amount_direction_is_not_a_definite_bank_deposit():
    result = _csv("交易日,记账日期,摘要,交易金额\n2027-01-02,2027-01-03,某商店,35.00")
    row, = result["rows"]
    assert row["uncertain"] and row["reason"]


def test_monthly_statement_rejects_conflicting_currency_and_keeps_disputed_amounts_local():
    result = _csv(
        "交易日期,原币金额,原币币种,入账金额,入账币种,交易摘要\n"
        "2027-01-02,-10.00,USD,-69.00,CNY,超市\n"
        "2027-01-03,-23.00,USD,-159.00,CNY,出行\n"
    )
    request = result["mapping_request"]
    assert "amount" not in request["suggested"] and "currency" not in request["suggested"]


def test_pdf_locked_locally_never_becomes_a_recognition_request():
    data = _pdf(["Date Amount", "20260101 -15.00"])
    # Dummy encryption metadata makes PDFium request authentication. No real
    # password or protected document is included in the repository.
    guard = (b"/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <" + b"8" * 64
             + b"> /U <" + b"7" * 64 + b"> >> /ID [<" + b"0" * 32 + b"> <" + b"0" * 32 + b">] ")
    with pytest.raises(ValueError, match="本机解锁"):
        parse_statement("带密码.pdf", data.replace(b"/Root 1 0 R", guard + b"/Root 1 0 R"))


def test_pdf_continuation_uses_previous_header_and_warns_about_a_missing_page():
    result = parse_statement("账单.pdf", _pdf(
        ["Date           Description       Amount", "2026-12-31     First             -3.00", "Page 1 of 3"],
        ["2027-01-02     Last              -2.00", "Page 3 of 3"],
    ))
    assert [(r["page"], r["row"], r["title"]) for r in result["rows"]] == [(1, 2, "First"), (2, 1, "Last")]
    assert result["pages"] == [] and result["partial"] and any("页" in w for w in result["warnings"])


def test_renamed_wechat_export_has_same_source_channel_and_reference():
    data = (
        "交易时间,交易对方,商品,收/支,金额(元),支付方式,交易状态,交易单号\n"
        "2027-01-02 10:05:33,小店,午餐,支出,19,零钱,支付成功,00123456789"
    ).encode()
    original = parse_statement("微信支付账单.csv", data)
    assert original["rows"] == parse_statement("重新保存.csv", data)["rows"]


def test_shifted_csv_rows_cannot_turn_a_thousands_separator_into_the_wrong_amount():
    result = _csv("日期,金额,摘要\n2026-12-01,-1,000.00,房租\n2026-12-02,-10,早餐\n")
    assert result["partial"] and len(result["rows"]) == 1 and result["rows"][0]["amount"] == "10.00"


def test_quoted_description_does_not_override_the_header_delimiter():
    result = _csv('日期;金额;摘要\n2027-01-01;-1;"foo,bar,baz,quux,abc,def,123,456"\n')
    assert result["rows"][0]["title"] == "foo,bar,baz,quux,abc,def,123,456"


def test_grouped_days_handle_clocks_across_the_new_year():
    rows = _csv(
        "交易时间,金额,摘要\n2026-12-31\n23:59:05,-5,零食\n2027-01-01\n00:01,-5,零食\n"
    )["rows"]
    assert [(r["date"], r["transaction_time"]) for r in rows] == [("2026-12-31", "23:59"), ("2027-01-01", "00:01")]


def test_xls_does_not_trust_cached_formula_result():
    result = parse_statement("旧账单.xls", _biff8(include_formula=True))
    assert result["partial"] and len(result["rows"]) == 2
    assert any("公式" in w and "Jan" in w for w in result["warnings"])


def test_references_with_lost_precision_do_not_link_unrelated_transfers():
    book = Workbook()
    sheet = book.active
    sheet.append(["交易日期", "支出金额", "流水号"])
    sheet.append(["20270101", 2, 1234567890123456789])
    sheet.append(["20270101", 2, "1.23E+19"])
    sheet.append(["20270101", 2, "001234567890123456789"])
    result = parse_statement("流水.xlsx", _workbook(book))
    assert [r["reference"] for r in result["rows"]] == ["", "", "001234567890123456789"]
    assert any("流水号" in w for w in result["warnings"])


def test_xlsx_serial_dates_and_fractional_clocks_are_not_fabricated_for_csv():
    book = Workbook()
    sheet = book.active
    sheet.append(["交易日期", "交易时间", "收入金额", "交易摘要"])
    sheet.append([46000, .5, 100, "奖金"])
    row, = parse_statement("流水.xlsx", _workbook(book))["rows"]
    assert (row["date"], row["transaction_time"]) == ("2025-12-09", "12:00")
    with pytest.raises(ValueError):
        _csv("日期,金额\n46000,-50.00")


def test_unknown_text_pdf_layout_can_be_mapped_without_sending_an_image():
    data = _pdf(["When           Shop             Price", "2026-12-31     TeaHouse         -3.25"])
    result = parse_statement("新格式.pdf", data)
    assert result["pages"] == [] and result["mapping_request"]["headers"] == ["When", "Shop", "Price"]
    parsed = parse_statement("新格式.pdf", data, {result["mapping_request"]["key"]: {"date": 0, "title": 1, "amount": 2}})
    assert parsed["rows"][0]["title"] == "TeaHouse"


def test_pdf_preserves_empty_credit_and_debit_cells_by_column_position():
    result = parse_statement("分列.pdf", _pdf([
        "Date           Description      Debit       Credit       Balance",
        "2026-12-31     Tea House        1.25                     18.75",
        "2027-01-02     Salary                       5.00         23.75",
    ]))
    assert not result["pages"] and not result["partial"]
    assert [(r["type"], r["title"], r["amount"]) for r in result["rows"]] == [
        ("expense", "Tea House", "1.25"), ("income", "Salary", "5.00")
    ]


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16-be"])
def test_bomless_tabbed_xls_uses_export_content_without_forcing_the_xls_binary_reader(encoding):
    data = "交易日期\t支出金额\t摘要\n2026/12/01\t10\t早餐\n".encode(encoding)
    result = parse_statement("银行明细.xls", data)
    assert result["rows"][0]["title"] == "早餐" and result["rows"][0]["amount"] == "10.00"


def test_html_disguised_as_xls_reads_cells_without_executing_scripts_or_loading_resources():
    html = """
    <html><head><script>window.location='https://invalid.invalid';</script></head><body>
    <table>
      <tr><th>交易日期</th><th>收入金额</th><th>摘要</th></tr>
      <tr><td>2027-01-01</td><td>17.50</td><td>工资&nbsp;补贴<img src='https://invalid.invalid'></td></tr>
    </table></body></html>
    """
    result = parse_statement("导出.xls", html.encode("gb18030"))
    row, = result["rows"]
    assert row["amount"] == "17.50" and "工资" in row["title"] and "invalid" not in str(result)


def test_unsigned_bank_direction_requires_consistent_complete_balance_chain():
    def statement(end):
        return _csv(
            "期初余额,100.00\n日期,交易金额,余额,交易摘要\n"
            f"2026-12-31,5.00,105.00,返利\n2027-01-01,12.34,92.66,早餐\n期末余额,{end}\n"
        )
    verified = statement("92.66")
    assert not verified["partial"]
    assert [(r["type"], r["direction"], r["uncertain"]) for r in verified["rows"]] == [
        ("income", "in", False), ("expense", "out", False)
    ]
    disputed = statement("92.65")
    assert disputed["partial"] and all(row["uncertain"] for row in disputed["rows"])


def test_neutral_non_transfer_is_ignored_but_counted_in_the_source_summary():
    result = _csv(
        "微信支付账单明细\n共1笔记录\n中性交易：1笔 3.50元\n"
        "交易时间,交易类型,收/支,金额(元),当前状态\n"
        "2027-01-01 12:01,其他,/,3.50,已完成\n"
    )
    assert result["rows"][0]["type"] == "ignore" and not result["partial"]


def test_malformed_account_limits_do_not_poison_the_batch_or_silently_balance():
    result = _csv(
        "期初余额：99999999999999999.99\n日期,类型,金额,摘要\n"
        "2026-12-30,支出,10,零食\n"
        "2026-12-31,支出,99999999999999999,错误数值\n"
    )
    assert result.get("opening") is None and result["partial"] and len(result["rows"]) == 1


def test_invalid_sheet_mapping_reports_actionable_column_error():
    workbook = Workbook()
    workbook.active.append(["时刻", "数值"])
    workbook.active.append(["2027-01-01", 2])
    data = _workbook(workbook)
    with pytest.raises(ValueError, match="列"):
        parse_statement("映射.xlsx", data, {"date": 0, "amount": 5})


@pytest.mark.parametrize(("suffix", "delimiter", "encoding"), [
    (".tsv", "\t", "utf-16-le"), (".TXT", "|", "gb18030"), (".txt", ";", "utf-8-sig"), (".txt", ",", "utf-8")
])
def test_delimited_text_uses_same_mapping_and_decimal_checks_as_csv(suffix, delimiter, encoding):
    data = "日期,摘要,支出金额,流水号\n2027-01-01,早餐,12.10,00012345".replace(",", delimiter).encode(encoding)
    row, = parse_statement("银行" + suffix, data)["rows"]
    assert (row["date"], row["title"], row["amount"], row["reference"]) == ("2027-01-01", "早餐", "12.10", "00012345")
    with pytest.raises(ValueError):
        parse_statement("纯说明" + suffix, "这是一份说明文档。".encode(encoding))


def test_thousand_row_month_with_opening_summary_per_line_balances_and_closing_totals():
    lines = [
        "银行月度流水", "账单周期：2026年12月1日至2026年12月31日", "共1000笔记录", "期初余额：1000.00",
        "交易时间|交易摘要|支出金额|收入金额|余额|流水号",
    ]
    cents = 100_000
    for n in range(1000):
        stamp = f"2026-12-{1 + n // 48:02d} {n // 2 % 24:02d}:{n % 2 * 30:02d}:00"
        cents += -10 if n % 2 == 0 else 20
        columns = "早餐|0.10|" if n % 2 == 0 else "补贴||0.20"
        lines.append(f"{stamp}|{columns}|{cents // 100}.{cents % 100:02d}|SN{n:07d}")
    lines.extend(["合计||50.00|100.00||", "支出：500笔 合计：50.00元", "收入：500笔 合计：100.00元", "期末余额：1050.00"])
    result = parse_statement("月度流水.txt", "\r\n".join(lines).encode("gb18030"))
    assert not result["warnings"] and not result["partial"]
    assert (result["period_start"], result["period_end"]) == ("2026-12-01", "2026-12-31")
    assert (result["opening"], result["closing"]) == ("1000.00", "1050.00")
    rows = result["rows"]
    assert len(rows) == len({r["reference"] for r in rows}) == 1000
    assert (rows[0]["row"], rows[0]["balance"], rows[-1]["row"], rows[-1]["balance"]) == (6, "999.90", 1005, "1050.00")


def test_invalid_group_header_clears_previous_day_and_does_not_reassign_following_rows():
    result = _csv(
        "交易时间,金额,摘要\n2027-02-27\n15:01,-1,第一组\n"
        "2027-02-29\n15:02,-2,日期缺失\n2027-03-01\n15:03,-3,第三组"
    )
    assert result["partial"] and [(r["row"], r["date"]) for r in result["rows"]] == [
        (3, "2027-02-27"), (7, "2027-03-01")
    ]


def test_rounded_card_number_is_never_presented_as_a_matchable_tail():
    book = Workbook()
    book.active.append(["日期", "支出金额", "账号", "摘要"])
    book.active.append(["2027-01-01", 1, 6212345678901234567, "早餐"])
    book.active.append(["2027-01-02", 2, "6212345678901234567", "晚餐"])
    book.active.append(["2027-01-03", 3, "1.2345E+18", "地铁"])
    result = parse_statement("银行卡.xlsx", _workbook(book))
    a, b, c = result["rows"]
    assert not a["account_text"] and a["uncertain"]
    assert b["account_text"] == "****4567" and not b["uncertain"]
    assert not c["account_text"] and c["uncertain"]
    assert "621234" not in str(result)
    disputed = _csv("期初余额,20\n日期,金额,余额,账号\n2027-01-03,3,17,1.2345E+18\n期末余额,17\n")
    assert disputed["rows"][0]["uncertain"] and disputed["partial"]


def test_repeated_headers_in_a_different_order_never_swap_balance_and_amount():
    result = _csv(
        "期初余额,100.00\n日期,交易金额,余额,摘要\n2027-01-01,-2.00,98.00,早餐\n"
        "日期,余额,交易金额,摘要\n2027-01-02,95.00,-3.00,晚餐\n期末余额,95.00"
    )
    assert [(r["amount"], r["balance"]) for r in result["rows"]] == [("2.00", "98.00"), ("3.00", "95.00")]
    assert not result["partial"]


def test_invalid_balance_suffix_cannot_be_parsed_as_a_valid_monetary_prefix():
    bad = _csv("期初余额:1e18\n日期,支出金额\n2027-01-02,2")
    assert not bad.get("opening") and bad["partial"]
    ok = _csv("期初余额：100.00，期末余额：98.00\n日期,支出金额\n2027-01-02,2")
    assert ok["opening"] == "100.00" and ok["closing"] == "98.00" and not ok["partial"]
