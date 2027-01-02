"""Bounded local readers for uploaded binary statements.

Native PDF decoding and workbook parsing run outside the API process. The child
receives bytes on stdin and returns JSON, never a filename to open or a pickle.
"""
from __future__ import annotations

import base64
import io
import json
import math
import re
import struct
import subprocess
import sys
import zipfile
from bisect import bisect_right
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path

if __name__ == "__main__":
    # An isolated interpreter ignores PYTHONPATH and the current directory.
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import statement_files as files


_InvalidDocument = files._DocumentError


def parse_binary(filename: str, data: bytes, mapping: dict) -> dict:
    options = json.dumps([filename, mapping], separators=(",", ":")).encode()
    if len(options) > 512 * 1024:
        raise ValueError("列映射超过限制")
    try:
        child = subprocess.run(
            [sys.executable, "-I", "-B", str(Path(__file__).resolve())],
            input=options + b"\n" + data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=40, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        result = json.loads(child.stdout)
    except subprocess.TimeoutExpired:
        raise ValueError("账单解析超时，请拆分文件后再试") from None
    except (OSError, subprocess.SubprocessError, ValueError):
        raise ValueError("无法安全读取该账单，请检查文件或拆分后再试") from None
    if "error" in result:
        raise ValueError(result["error"])
    for item in result["pages"]:
        item["data"] = base64.b64decode(item["data"], validate=True)
    return result


def _check_xlsx(data: bytes):
    if data.startswith(b"\xd0\xcf\x11\xe0"):
        raise _InvalidDocument("Excel 文件可能已加密，请先在本机解锁并另存为 XLSX")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        if len(members) > 1024 or sum(z.file_size for z in members) > 64 * 1024 * 1024:
            raise _InvalidDocument("Excel 解压大小或文件数超过限制")
        names = set()
        for part in members:
            if part.file_size > 1024 * 1024 and part.file_size > 250 * part.compress_size:
                raise _InvalidDocument("Excel 压缩比例异常，请重新导出账单")
            name = part.filename.replace("\\", "/").lower()
            if (name in names or name.startswith("/") or ".." in name.split("/") or "vbaproject" in name
                    or part.flag_bits & 1 or part.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}):
                raise _InvalidDocument("Excel 文件包含不支持的内容，请另存为普通 XLSX")
            names.add(name)
        if "xl/workbook.xml" not in names:
            raise _InvalidDocument("无法读取 Excel 工作簿")


def _text(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if type(value) in (int, float):
        return files._ExcelNumber(value)
    return str(value)


def _xlsx_value(cell):
    from openpyxl.styles.numbers import is_datetime

    if cell.data_type == "f":
        return "="  # Do not retain or evaluate the expression.
    if cell.data_type == "e":
        return "#ERROR!"
    value = cell.value
    if isinstance(value, datetime) and is_datetime(cell.number_format) == "date":
        value = value.date()
    return _text(value)


def _xlsx_sheets(data: bytes):
    from openpyxl import load_workbook

    _check_xlsx(data)
    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
    try:
        if len(workbook.worksheets) > 64:
            raise _InvalidDocument("工作表数量超过限制")
        for sheet in workbook.worksheets:
            # Some bank exports have stale dimensions. Read only actual cells.
            sheet.reset_dimensions()
            yield sheet.title, workbook.epoch, ([_xlsx_value(cell) for cell in row] for row in sheet.iter_rows())
    finally:
        workbook.close()


def _xls_formulas(book, sheet_index):
    """xlrd exposes cached results as numbers. Identify the original BIFF records first."""
    from xlrd.biffh import XL_EOF, XL_FORMULA_OPCODES

    if book.biff_version < 50 or not book.on_demand:
        raise _InvalidDocument("Excel 版本过旧，请另存为 XLSX")
    pos = book._sh_abs_posn[sheet_index]
    stream = book.mem
    formulas = set()
    while 0 <= pos <= len(stream) - 4:
        code, size = struct.unpack_from("<HH", stream, pos)
        if code == XL_EOF:
            return formulas
        if code in XL_FORMULA_OPCODES:
            formulas.add(struct.unpack_from("<HH", stream, pos + 4))
        pos += size + 4
    raise _InvalidDocument("XLS 工作表不完整")


class _BankTable(HTMLParser):
    """Read HTML-based bank exports as text. No browser, scripting or resources."""

    def __init__(self):
        super().__init__()
        self.lines = []
        self.row = None
        self.cell = False
        self.cells = self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.skip += 1
        elif tag == "tr":
            self.row = []
        elif tag in {"td", "th"} and self.row is not None:
            self.cell = True
            self.row.append("")
            self.cells += 1
            if self.cells > files.MAX_CELLS or len(self.row) > files.MAX_COLUMNS:
                raise _InvalidDocument("账单单元格数超过限制")
        elif tag == "br":
            self.handle_data(" ")

    def handle_data(self, data):
        if self.cell and self.row and not self.skip:
            self.row[-1] += data
            if len(self.row[-1]) > files.MAX_CELL_LENGTH:
                raise _InvalidDocument("单元格长度超过限制")

    def handle_endtag(self, tag):
        if tag in {"script", "style"}:
            self.skip = max(0, self.skip - 1)
        elif tag in {"td", "th"}:
            self.cell = False
        elif tag == "tr" and self.row is not None:
            if len(self.lines) >= files.MAX_ROWS:
                raise _InvalidDocument("账单行数超过限制")
            self.lines.append(files._trim(self.row))
            self.row = None
            self.cell = False


def _xls_sheets(data: bytes):
    import xlrd
    from openpyxl.utils.datetime import MAC_EPOCH, WINDOWS_EPOCH

    book = xlrd.open_workbook(file_contents=data, on_demand=True, ragged_rows=True, logfile=io.StringIO())
    try:
        if book.nsheets > 64:
            raise _InvalidDocument("工作表数量超过限制")
        for index in range(book.nsheets):
            formulas = _xls_formulas(book, index)
            sheet = book.sheet_by_index(index)

            def values(row, sheet=sheet, formulas=formulas):
                for col, cell in enumerate(sheet.row(row)):
                    if (row, col) in formulas:
                        yield "="
                    elif cell.ctype == xlrd.XL_CELL_ERROR:
                        yield "#ERROR!"
                    elif cell.ctype == xlrd.XL_CELL_DATE:
                        stamp = xlrd.xldate_as_datetime(cell.value, book.datemode)
                        yield _text(stamp.time() if cell.value < 1 else stamp.date() if cell.value.is_integer() else stamp)
                    else:
                        yield _text(cell.value)

            epoch = MAC_EPOCH if book.datemode else WINDOWS_EPOCH
            yield sheet.name, epoch, (list(values(row)) for row in range(sheet.nrows))
            book.unload_sheet(index)
    finally:
        book.release_resources()


def _workbook(filename: str, data: bytes, mapping: dict) -> dict:
    if filename.casefold().endswith(".xls") and not data.startswith((b"\xd0\xcf\x11\xe0", b"\x09\x08")):
        text = files._decode_table(data)
        if re.search(r"<table\b", text[:65536], re.I):
            table = _BankTable()
            table.feed(text)
            table.close()
            return files._table(filename, table.lines, mapping)
        if "\t" in text:
            return files._table(filename, files._read_csv(data), mapping)
        raise _InvalidDocument("无法识别 XLS 文件，请另存为普通工作簿")
    sheets = _xlsx_sheets(data) if filename.casefold().endswith(".xlsx") else _xls_sheets(data)
    result = files._empty()
    cells = rows = 0
    for sheet, epoch, records in sheets:
        lines = []
        for record in records:
            cells += len(record)
            rows += 1
            if rows > files.MAX_ROWS or cells > files.MAX_CELLS:
                raise _InvalidDocument("工作簿行数或单元格数超过限制，请分批导入")
            lines.append(files._trim(record))
        table = files._table(filename, lines, mapping, sheet=sheet, epoch=epoch)
        files._merge(result, table)
    return result


def _pdf_lines(text, height: float) -> tuple[list, list]:
    """Reconstruct physical lines from glyphs, including PDFs stored column-first."""
    import pypdfium2.raw as raw

    chars = []
    count = text.count_chars()
    if count > 60_000:
        raise _InvalidDocument("PDF 单页文字过多，请拆分文件")
    for i in range(count):
        char = chr(raw.FPDFText_GetUnicode(text, i))
        if not char.isprintable() or char.isspace():
            continue
        left, bottom, right, top = text.get_charbox(i, loose=True)
        font = top - bottom
        if font > 0:
            chars.append((height - (top + bottom) / 2, left, right, font, char))
    groups = []
    for point in sorted(chars):
        if not groups or point[0] - groups[-1][0][0] > max(1, point[3] * .4):
            groups.append([])
        groups[-1].append(point)
    lines, positions, ranges = [], [], []
    for group in groups:
        line, spans = [], []
        previous = None
        for _, left, right, font, char in sorted(group, key=lambda p: p[1]):
            if previous is None or left - previous > font * .8:
                line.append(char)
                spans.append([left, right])
            else:
                if left - previous > font * .20:
                    line[-1] += " "
                line[-1] += char
                spans[-1][1] = right
            previous = right
        lines.append(files._trim(line))
        ranges.append(spans)
        positions.append(round(max(0, min(1, group[0][0] / height)), 4))
    index, fields = files._find_header(lines)
    if index >= 0 and files._complete(fields):
        # Position is essential in statements with separate debit and credit
        # columns. A flattened list of words loses the empty amount column.
        header = ranges[index]
        cuts = [(a[1] + b[0]) / 2 for a, b in zip(header, header[1:])]
        for i in range(index + 1, len(lines)):
            if len(lines[i]) == len(header) or len(lines[i]) < 2:
                continue
            cells = [""] * len(header)
            for value, (left, right) in zip(lines[i], ranges[i]):
                col = bisect_right(cuts, (left + right) / 2)
                if cells[col]:
                    break
                cells[col] = value
            else:
                lines[i] = files._trim(cells)
    else:
        # Some exported statements consist of a single line of text per row.
        for delimiter in (",", "|", ";", None):
            split = [files._trim(" ".join(line).split(delimiter)) for line in lines]
            if files._complete(files._find_header(split)[1]):
                return split, positions
    return lines, positions


def _render_page(page) -> bytes:
    width, height = page.get_size()
    scale = min(2.5, 3000 / max(width, height), math.sqrt(6_000_000 / (width * height)))
    bitmap = page.render(scale=scale)
    try:
        buf = io.BytesIO()
        bitmap.to_pil().convert("RGB").save(buf, "JPEG", quality=92)
        return buf.getvalue()
    finally:
        bitmap.close()


def _pdf(filename, data, mapping):
    import pypdfium2 as pdf

    if b"%PDF-" not in data[:1024]:
        raise _InvalidDocument("PDF 文件无效")
    try:
        doc = pdf.PdfDocument(data)
    except pdf.PdfiumError as exc:
        if exc.err_code == pdf.raw.FPDF_ERR_PASSWORD:
            raise _InvalidDocument("PDF 需要密码，请先在本机解锁并另存后再导入，无需上传密码") from None
        raise
    result = files._empty()
    rendered_size = 0
    context = {}
    previous_header = None
    with doc:
        if len(doc) > 80:
            raise _InvalidDocument("PDF 超过 80 页，请按账期拆分文件")
        for index in range(len(doc)):
            page = doc[index]
            try:
                width, height = page.get_size()
                if not (1 <= width <= 15_000 and 1 <= height <= 15_000):
                    raise _InvalidDocument("PDF 页面尺寸异常")
                text = page.get_textpage()
                lines, positions = _pdf_lines(text, height)
                text.close()
                for line in lines[:4] + lines[-4:]:
                    footer = "".join(line).replace(" ", "")
                    match = re.search(r"(?:第|page)(\d+)页?(?:[/,，]共?|共|of)(\d+)(?:页|$)", footer, re.I)
                    if match and (int(match[1]) != index + 1 or int(match[2]) != len(doc)):
                        files._warn(result, "PDF 标注的页码或总页数与文件不一致，请检查是否缺页")
                        break
                table = files._table(filename, lines, mapping, page=index + 1, positions=positions, context=context,
                                     previous_header=previous_header)
                samples = table.get("mapping_request", {}).get("sample", [])
                if table["rows"] or any(files._FULL_DATE.search(" ".join(row)) for row in samples):
                    files._merge(result, table)
                    context = {k: table[k] for k in ("period_start", "period_end", "account_text") if k in table}
                    header_index, _ = files._find_header(lines)
                    if header_index >= 0:
                        previous_header = lines[header_index]
                else:
                    # A page is either a structured source or an image, never both.
                    photo = _render_page(page)
                    rendered_size += len(photo)
                    if rendered_size > 32 * 1024 * 1024:
                        raise _InvalidDocument("PDF 扫描页过多，请按账期拆分后导入")
                    result["pages"].append({"page": index + 1, "data": base64.b64encode(photo).decode("ascii")})
                if len(result["rows"]) > files.MAX_ROWS:
                    raise _InvalidDocument("PDF 流水行数超过限制")
            finally:
                page.close()
    if not result["pages"]:
        files._verify_balances(result)
    return result


def _run():
    if sys.platform.startswith("linux"):
        import resource
        for kind, limit in ((resource.RLIMIT_AS, 768 * 1024**2), (resource.RLIMIT_CPU, 35)):
            _, hard = resource.getrlimit(kind)
            resource.setrlimit(kind, (min(hard, limit) if hard >= 0 else limit, hard))
    try:
        filename, mapping = json.loads(sys.stdin.buffer.readline(512 * 1024 + 1))
        data = sys.stdin.buffer.read(files.MAX_FILE_SIZE + 1)
        parser = _pdf if filename.casefold().endswith(".pdf") else _workbook
        result = parser(filename, data, mapping)
    except _InvalidDocument as exc:
        result = {"error": str(exc)}
    except Exception:
        # Third-party parser messages can contain file contents or internal paths.
        result = {"error": "无法解析账单，请检查文件是否损坏或已加密，并在本机另存后重试"}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode())


if __name__ == "__main__":
    _run()
