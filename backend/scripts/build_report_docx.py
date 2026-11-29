#!/usr/bin/env python3
"""Render the report Markdown into a strict black-and-white thesis DOCX.

Layout follows the common undergraduate thesis convention used by the client
report: A4, body in SimSun 小四 with 1.5 line spacing, chapter titles in SimHei
三号, section titles in SimHei 四号, centred tables, and no colour anywhere.
Tables wider than seven columns are placed on landscape pages so every column
stays readable instead of being chopped into header-less fragments.
"""

from __future__ import annotations

import re
import json
import sys
import unicodedata
from pathlib import Path
from PIL import Image

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

MARKDOWN = Path(sys.argv[1]).resolve()
OUTPUT = Path(sys.argv[2]).resolve()

BODY_FONT = "SimSun"
HEADING_FONT = "SimHei"
LATIN_FONT = "Times New Roman"
INK = "000000"
WHITE = "FFFFFF"

BODY_SIZE = 12           # 小四
CHAPTER_SIZE = 16        # 三号
SECTION_SIZE = 14        # 四号
TABLE_SIZE = 10.5
LANDSCAPE_MIN_COLUMNS = 8

PORTRAIT = (Cm(21), Cm(29.7))
LANDSCAPE = (Cm(29.7), Cm(21))
MARGINS = dict(top=Cm(2.5), bottom=Cm(2.5), left=Cm(3.0), right=Cm(2.5))
LANDSCAPE_MARGINS = dict(top=Cm(2.2), bottom=Cm(2.2), left=Cm(1.8), right=Cm(1.8))


# ------------------------------------------------------------------ run/format

def set_run(run, size=BODY_SIZE, bold=False, color=INK, italic=False, font=BODY_FONT):
    run.font.name = LATIN_FONT
    rpr = run._element.get_or_add_rPr()
    rpr.rFonts.set(qn("w:eastAsia"), font)
    rpr.rFonts.set(qn("w:ascii"), LATIN_FONT)
    rpr.rFonts.set(qn("w:hAnsi"), LATIN_FONT)
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = RGBColor.from_string(color)


def strip_inline(value: str) -> str:
    value = value.replace("\\|", "|")
    value = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", value)
    value = value.replace("**", "").replace("__", "").replace("`", "")
    return value.strip()


def add_paragraph(doc, text, *, size=BODY_SIZE, bold=False, color=INK, italic=False,
                  align=None, font=BODY_FONT, indent=True, space_after=0, keep=False,
                  line_spacing=1.5, left_indent=None):
    paragraph = doc.add_paragraph()
    if align is not None:
        paragraph.alignment = align
    fmt = paragraph.paragraph_format
    fmt.space_after = Pt(space_after)
    fmt.line_spacing = line_spacing
    fmt.keep_with_next = keep
    fmt.widow_control = True
    if left_indent is not None:
        fmt.left_indent = left_indent
    value = strip_inline(text)
    if value:
        run = paragraph.add_run(value)
        set_run(run, size=size, bold=bold, color=color, italic=italic, font=font)
    if indent:
        fmt.first_line_indent = Pt(24)
    return paragraph


def add_heading_text(doc, text, size, *, align=None, keep=True, space_before=12, space_after=8):
    paragraph = doc.add_paragraph(style=None)
    if align is not None:
        paragraph.alignment = align
    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(space_before)
    fmt.space_after = Pt(space_after)
    fmt.line_spacing = 1.5
    fmt.keep_with_next = keep
    run = paragraph.add_run(strip_inline(text))
    set_run(run, size=size, bold=True, font=HEADING_FONT)
    return paragraph


def style_heading(doc, paragraph, level, size):
    """Give an out-of-the-box paragraph the built-in heading style for the TOC."""
    paragraph.style = doc.styles[f"Heading {level}"]
    for run in paragraph.runs:
        set_run(run, size=size, bold=True, font=HEADING_FONT)
    fmt = paragraph.paragraph_format
    fmt.first_line_indent = Cm(0)
    fmt.line_spacing = 1.5
    fmt.keep_with_next = True
    return paragraph


# -------------------------------------------------------------------- tables

def set_cell_shading(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = tc_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        tc_pr.append(shading)
    shading.set(qn("w:val"), "clear")
    shading.set(qn("w:color"), "auto")
    shading.set(qn("w:fill"), fill)


def set_cell_border(cell, color=INK, size="6"):
    tc_pr = cell._tc.get_or_add_tcPr()
    borders = tc_pr.first_child_found_in("w:tcBorders")
    if borders is None:
        borders = OxmlElement("w:tcBorders")
        tc_pr.append(borders)
    for edge in ("top", "left", "bottom", "right"):
        tag = qn(f"w:{edge}")
        node = borders.find(tag)
        if node is None:
            node = OxmlElement(f"w:{edge}")
            borders.append(node)
        node.set(qn("w:val"), "single")
        node.set(qn("w:sz"), size)
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), color)


def set_cell_margins(cell, top=20, start=60, bottom=20, end=60):
    tc_pr = cell._tc.get_or_add_tcPr()
    margins = tc_pr.first_child_found_in("w:tcMar")
    if margins is None:
        margins = OxmlElement("w:tcMar")
        tc_pr.append(margins)
    for name, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = margins.find(qn(f"w:{name}"))
        if node is None:
            node = OxmlElement(f"w:{name}")
            margins.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def repeat_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.append(header)


def cant_split(row):
    tr_pr = row._tr.get_or_add_trPr()
    tr_pr.append(OxmlElement("w:cantSplit"))


def display_width(text: str) -> int:
    """Width in half-width units so CJK columns are not starved of space."""
    return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in str(text))


def column_widths(headers, rows, available):
    """Give every column at least the width its longest entry needs.

    Columns are sized from their longest entry (counted in half-width units),
    then any leftover width is shared out in proportion to the same measure.
    This keeps numeric/key columns from wrapping mid-token.
    """
    longest = []
    for index, header in enumerate(headers):
        values = [header] + [row[index] if index < len(row) else "" for row in rows]
        longest.append(max(display_width(value) for value in values))
    if len(headers) <= 7:
        # Long explanations wrap; short labels still need room for whole words.
        weights = [max(10, min(36, count)) ** 0.65 for count in longest]
        return [available * weight / sum(weights) for weight in weights]
    required = [count * TABLE_UNIT_CM + TABLE_PAD_CM for count in longest]
    total = sum(required)
    if total <= available:
        surplus = available - total
        unit = sum(longest) or 1
        return [need + surplus * count / unit for need, count in zip(required, longest)]
    scale = available / total
    return [need * scale for need in required]


TWIPS_PER_CM = 1440 / 2.54
TABLE_UNIT_CM = 0.185   # 五号(10.5pt) 半角字符宽度
TABLE_PAD_CM = 0.22     # 单元格左右内边距合计

THEME_COLOR_SLOTS = ("dk2", "lt2", "accent1", "accent2", "accent3",
                     "accent4", "accent5", "accent6", "hlink", "folHlink")


def shrink_section_breaks(doc):
    """Keep the section-break paragraph from spilling onto its own page.

    A section break is stored as a real paragraph carrying ``w:sectPr``. When the
    preceding table fills the page, that paragraph flows onto the next page and
    the section ends with a blank page, so its mark is reduced to 1pt.
    """
    for paragraph in doc.element.body.iter(qn("w:p")):
        ppr = paragraph.find(qn("w:pPr"))
        if ppr is None or ppr.find(qn("w:sectPr")) is None:
            continue
        spacing = ppr.find(qn("w:spacing"))
        if spacing is None:
            spacing = OxmlElement("w:spacing")
            ppr.insert(0, spacing)
        for key, value in (("w:before", "0"), ("w:after", "0"),
                           ("w:line", "20"), ("w:lineRule", "exact")):
            spacing.set(qn(key), value)
        rpr = ppr.find(qn("w:rPr"))
        if rpr is None:
            rpr = OxmlElement("w:rPr")
            ppr.append(rpr)
        for tag in ("w:sz", "w:szCs"):
            for node in rpr.findall(qn(tag)):
                rpr.remove(node)
            node = OxmlElement(tag)
            node.set(qn("w:val"), "2")
            rpr.append(node)


def sanitize_package(path):
    """Remove every non black/white colour left in the OOXML package.

    The body only ever uses black and white, but python-docx seeds the file with
    the full built-in style gallery (blue Heading styles, accent-coloured table
    styles) and a themed colour scheme. Those unused definitions would still
    fail a strict "black and white only" review, so they are neutralised here.
    """
    import shutil
    import tempfile
    import zipfile

    def clean_color_tags(xml: str) -> str:
        # Borders/shadings carry the colour as an attribute, text colours as
        # ``<w:color w:val="…">``; both forms have to go.
        xml = re.sub(r'\sw:color="[0-9A-Fa-f]{6}"', ' w:color="000000"', xml)
        xml = re.sub(r'(<w:color\b[^>]*?)\sw:val="[0-9A-Fa-f]{6}"', r'\1 w:val="000000"', xml)
        xml = re.sub(r'\sw:fill="[0-9A-Fa-f]{6}"', ' w:fill="FFFFFF"', xml)
        xml = re.sub(
            r'\sw:(?:themeColor|themeTint|themeShade|themeFill|themeFillTint|themeFillShade)="[^"]*"',
            '', xml)
        return xml

    def clean_theme(xml: str) -> str:
        for slot in THEME_COLOR_SLOTS:
            pattern = re.compile(rf"<a:{slot}>.*?</a:{slot}>", re.DOTALL)

            def repl(match):
                block = match.group(0)
                block = re.sub(r'<a:srgbClr val="[0-9A-Fa-f]{6}"',
                               '<a:srgbClr val="000000"', block)
                block = re.sub(r'<a:sysClr[^>]*/>', '<a:srgbClr val="000000"/>', block)
                return block

            xml = pattern.sub(repl, xml)
        return xml

    source = zipfile.ZipFile(path)
    buffer = tempfile.NamedTemporaryFile(suffix=".docx", delete=False)
    buffer.close()
    with zipfile.ZipFile(buffer.name, "w", zipfile.ZIP_DEFLATED) as target:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename in ("word/styles.xml", "word/stylesWithEffects.xml"):
                data = clean_color_tags(data.decode("utf-8")).encode("utf-8")
            elif item.filename == "word/theme/theme1.xml":
                data = clean_theme(data.decode("utf-8")).encode("utf-8")
            target.writestr(item, data)
    source.close()
    shutil.move(buffer.name, path)


def fix_table_grid(table, widths):
    """Pin the table layout.

    python-docx only writes ``w:tcW`` per cell; LibreOffice keeps autofitting
    from ``w:tblGrid`` unless the grid, the total width and a fixed layout are
    all written explicitly.
    """
    tbl = table._tbl
    tbl_pr = tbl.tblPr
    for tag in ("w:tblLayout", "w:tblW"):
        for node in tbl_pr.findall(qn(tag)):
            tbl_pr.remove(node)
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    tbl_pr.append(layout)
    total = OxmlElement("w:tblW")
    total.set(qn("w:type"), "dxa")
    total.set(qn("w:w"), str(int(round(sum(widths) * TWIPS_PER_CM))))
    tbl_pr.append(total)
    grid = tbl.find(qn("w:tblGrid"))
    if grid is not None:
        for column, width in zip(grid.findall(qn("w:gridCol")), widths):
            column.set(qn("w:w"), str(int(round(width * TWIPS_PER_CM))))


def add_table(doc, headers, rows, available):
    headers = [strip_inline(value) for value in headers]
    rows = [[strip_inline(value) for value in row] for row in rows]
    is_plot_factor_table = headers[:2] == ["序号", "建设单位"] and "平均海拔" in headers and "亩均蓄积" in headers
    is_survey = headers[:2] == ["序号", "乡镇（场）"] and headers[-2:] == ["合计图斑数（个）", "合计面积（亩）"]
    is_layout = headers[:2] == ["序号", "乡镇（场）"] and headers[-2:] == ["总计", "占比（%）"]
    is_financial_annex = len(headers) >= 22 and ("投资额" in headers or "其他费用" in headers)
    table_font_size = 7 if is_plot_factor_table or is_financial_annex else (9 if is_layout or is_survey or len(headers) >= 8 else TABLE_SIZE)
    cell_margin = (8, 24, 8, 24) if is_plot_factor_table or is_financial_annex else ((20, 60, 20, 60) if len(headers) >= 8 else (50, 70, 50, 70))
    table = doc.add_table(rows=3 if is_survey else (2 if is_plot_factor_table or is_layout else 1), cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    widths = column_widths(headers, rows, available)
    if is_financial_annex:
        # Reserve the complete numeric token width; allow labels to wrap.
        minimums = []
        for index, header in enumerate(headers):
            tokens = [row[index] for row in rows if index < len(row) and re.fullmatch(r"-?\d+(?:\.\d+)?", row[index])]
            numeric_width = max((len(value) for value in tokens), default=0) * 0.132 + 0.12
            minimums.append(max(0.5, numeric_width))
        spare = available - sum(minimums)
        if spare >= 0:
            weights = [max(0.1, width - minimum) for width, minimum in zip(widths, minimums)]
            widths = [minimum + spare * weight / sum(weights) for minimum, weight in zip(minimums, weights)]
    if is_survey:
        widths = [0.8, 2.8] + [(available - 3.6) / (len(headers) - 2)] * (len(headers) - 2)
    fix_table_grid(table, widths)

    def fill(cells, values, bold):
        for index, cell in enumerate(cells):
            cell.width = Cm(widths[index])
            cell.text = ""
            paragraph = cell.paragraphs[0]
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            if not bold and len(headers) <= 7 and display_width(values[index] if index < len(values) else "") > 28:
                paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
            fmt = paragraph.paragraph_format
            fmt.space_after = Pt(0)
            fmt.space_before = Pt(0)
            fmt.line_spacing = 1.0
            fmt.first_line_indent = Cm(0)
            run = paragraph.add_run(values[index] if index < len(values) else "")
            set_run(run, size=table_font_size, bold=bold)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            set_cell_shading(cell, WHITE)
            set_cell_border(cell)
            set_cell_margins(cell, *cell_margin)

    if is_survey:
        category_starts = list(range(2, len(headers) - 2, 2))
        oil = next(index for index in category_starts if headers[index].startswith("油茶抚育改造"))
        top = ["" for _ in headers]
        mid = ["" for _ in headers]
        bottom = ["序号", "乡镇（场）"] + ["图斑数（个）", "面积（亩）"] * ((len(headers) - 2) // 2)
        for index in category_starts:
            mid[index] = headers[index].removesuffix("图斑数（个）")
        top[2] = "森林质量提升"
        top[oil] = "木本油料提质增效"
        top[-2] = "合计"
        fill(table.rows[0].cells, top, True)
        fill(table.rows[1].cells, mid, True)
        fill(table.rows[2].cells, bottom, True)
        merged_values = []
        merged_values.append((table.cell(0, 2).merge(table.cell(0, oil - 1)), "森林质量提升"))
        merged_values.append((table.cell(0, oil).merge(table.cell(0, oil + 1)), "木本油料提质增效"))
        merged_values.append((table.cell(0, len(headers)-2).merge(table.cell(1, len(headers)-1)), "合计"))
        for index in category_starts:
            merged_values.append((table.cell(1, index).merge(table.cell(1, index+1)), mid[index]))
        for index in [0, 1]:
            merged_values.append((table.cell(0, index).merge(table.cell(2, index)), headers[index]))
        for cell, value in merged_values:
            cell.text = value
            paragraph = cell.paragraphs[0]
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.first_line_indent = Cm(0)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.line_spacing = 1.0
            for run in paragraph.runs:
                set_run(run, size=table_font_size, bold=True)
        for header_row in table.rows[:3]:
            repeat_header(header_row)
            cant_split(header_row)
            header_row.height = Pt(26)
            header_row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
    elif is_layout:
        top = ["" for _ in headers]
        top[2] = "森林质量提升"
        low = headers.index("低产改造")
        top[low] = "木本油料提质增效"
        fill(table.rows[0].cells, top, True)
        fill(table.rows[1].cells, headers, True)
        merged = table.cell(0, 2).merge(table.cell(0, low - 1))
        merged.text = "森林质量提升"
        merged_cells = [merged]
        for column in [0, 1, len(headers)-2, len(headers)-1]:
            merged = table.cell(0, column).merge(table.cell(1, column))
            merged.text = headers[column]
            merged_cells.append(merged)
        for cell in merged_cells:
            paragraph = cell.paragraphs[0]
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.first_line_indent = Cm(0)
            paragraph.paragraph_format.line_spacing = 1.0
            for run in paragraph.runs:
                set_run(run, size=table_font_size, bold=True)
        table.rows[0].height = Pt(28)
        table.rows[1].height = Pt(20)
        for header_row in table.rows[:2]:
            repeat_header(header_row)
            cant_split(header_row)
    elif is_plot_factor_table:
        site_start = headers.index("平均海拔")
        forest_start = headers.index("树种组成")
        forest_end = headers.index("亩均蓄积")
        top_headers = ["" for _ in headers]
        top_headers[site_start] = "立地因子"
        top_headers[forest_start] = "林分因子"
        fill(table.rows[0].cells, top_headers, True)
        fill(table.rows[1].cells, headers, True)
        table.rows[0].height = Pt(15)
        table.rows[0].height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        table.rows[1].height = Pt(30)
        table.rows[1].height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        for column in list(range(site_start)) + list(range(forest_end + 1, len(headers))):
            table.cell(0, column).merge(table.cell(1, column))
        table.cell(0, site_start).merge(table.cell(0, forest_start - 1))
        table.cell(0, forest_start).merge(table.cell(0, forest_end))
        repeat_header(table.rows[0])
        repeat_header(table.rows[1])
        cant_split(table.rows[0])
        cant_split(table.rows[1])
    else:
        fill(table.rows[0].cells, headers, True)
        repeat_header(table.rows[0])
        cant_split(table.rows[0])
    for row in rows:
        cells = table.add_row().cells
        fill(cells, row, False)
        cant_split(table.rows[-1])
        if is_layout or is_survey:
            table.rows[-1].height = Pt(20)
            table.rows[-1].height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
    if (is_layout or is_survey) and rows and rows[-1][1] == "合计":
        cell = table.cell(len(table.rows)-1, 0).merge(table.cell(len(table.rows)-1, 1))
        cell.text = "合计"
        cell.paragraphs[0].paragraph_format.first_line_indent = Cm(0)
        cell.paragraphs[0].paragraph_format.space_after = Pt(0)
        cell.paragraphs[0].paragraph_format.line_spacing = 1.0
        cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
        for run in cell.paragraphs[0].runs:
            set_run(run, size=table_font_size, bold=True)
    if headers[:3] == ["立地类型编号", "立地类型", "立地类型组"] and len(rows) == 9:
        data_offset = 1
        for first, last in ((0, 1), (2, 5), (6, 8)):
            for row_index in range(data_offset + first + 1, data_offset + last + 1):
                table.cell(row_index, 2).text = ""
            table.cell(data_offset + first, 2).merge(table.cell(data_offset + last, 2))
    # Keep all header tiers with the first data row, without binding the whole table.
    header_count = len(table.rows) - len(rows)
    for header_row in table.rows[:header_count]:
        for cell in header_row.cells:
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.keep_with_next = True
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(6)
    spacer.paragraph_format.line_spacing = Pt(1)
    spacer.paragraph_format.first_line_indent = Pt(0)
    set_run(spacer.add_run(), size=1)
    return table


def add_image(doc, markdown_path, relative_path, caption, available):
    path = (markdown_path.parent / relative_path).resolve()
    if not path.exists():
        return
    paragraph = doc.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_before = Pt(6)
    paragraph.paragraph_format.space_after = Pt(2)
    paragraph.paragraph_format.first_line_indent = Pt(0)
    paragraph.paragraph_format.keep_with_next = True
    paragraph.add_run().add_picture(str(path), width=Cm(min(available, 15.0)))
    add_paragraph(doc, caption, size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER,
                  indent=False, space_after=8, line_spacing=1.0)


# ------------------------------------------------------- sections and fields

def add_pageref_field(paragraph, bookmark, roman=False):
    run = paragraph.add_run()
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = f"PAGEREF {bookmark} \\h" + (r" \* ROMAN" if roman else "")
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    placeholder = OxmlElement("w:t")
    placeholder.text = "0"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run._r.extend([begin, instruction, separate, placeholder, end])
    set_run(run, size=BODY_SIZE)


def add_bookmark(paragraph, name, bookmark_id):
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(bookmark_id))
    start.set(qn("w:name"), name)
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(bookmark_id))
    paragraph._p.insert(0, start)
    paragraph._p.append(end)


def add_static_toc(doc, entries):
    for entry in entries:
        paragraph = doc.add_paragraph()
        fmt = paragraph.paragraph_format
        fmt.first_line_indent = Cm(0)
        fmt.left_indent = Cm(0.74 if entry["level"] == 2 else 0)
        fmt.space_after = Pt(2)
        fmt.line_spacing = 1.5
        fmt.alignment = WD_ALIGN_PARAGRAPH.LEFT
        fmt.tab_stops.add_tab_stop(Cm(text_width(doc.sections[-1])), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
        run = paragraph.add_run(entry["text"])
        set_run(run, size=10.5 if entry["level"] == 2 else BODY_SIZE,
                bold=entry["level"] == 1)
        paragraph.add_run("\t")
        add_pageref_field(paragraph, entry["bookmark"], roman=entry["text"] == "前言")


def add_page_field(paragraph):
    run = paragraph.add_run()
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = "PAGE"
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run._r.extend([begin, instruction, separate, end])
    set_run(run, size=9)


def apply_page_setup(section, landscape=False):
    width, height = LANDSCAPE if landscape else PORTRAIT
    margins = LANDSCAPE_MARGINS if landscape else MARGINS
    section.orientation = WD_ORIENT.LANDSCAPE if landscape else WD_ORIENT.PORTRAIT
    section.page_width = width
    section.page_height = height
    section.top_margin = margins["top"]
    section.bottom_margin = margins["bottom"]
    section.left_margin = margins["left"]
    section.right_margin = margins["right"]
    section.header_distance = Cm(1.2)
    section.footer_distance = Cm(1.2)


def text_width(section, landscape=False):
    width = LANDSCAPE[0] if landscape else PORTRAIT[0]
    margins = LANDSCAPE_MARGINS if landscape else MARGINS
    return (width - margins["left"] - margins["right"]) / 360000


def clear_header_footer(section):
    section.header.is_linked_to_previous = False
    section.footer.is_linked_to_previous = False
    for paragraph in list(section.header.paragraphs):
        paragraph.text = ""
    for paragraph in list(section.footer.paragraphs):
        paragraph.text = ""


def set_page_numbering(section, *, start=None, number_format="decimal"):
    page_number = section._sectPr.find(qn("w:pgNumType"))
    if page_number is None:
        page_number = OxmlElement("w:pgNumType")
        section._sectPr.append(page_number)
    page_number.set(qn("w:fmt"), number_format)
    page_number.attrib.pop(qn("w:start"), None)
    if start is not None:
        page_number.set(qn("w:start"), str(start))


def set_running_header(section, *, number_format="decimal"):
    # Each numbered part has an empty header and an independent footer.
    clear_header_footer(section)
    set_page_numbering(section, start=1, number_format=number_format)
    footer = section.footer.paragraphs[0]
    footer.text = ""
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    footer.paragraph_format.first_line_indent = Pt(0)
    footer.paragraph_format.space_before = Pt(0)
    add_page_field(footer)


# --------------------------------------------------------------- document

def configure_styles(doc):
    settings = doc.settings._element
    update_fields = settings.find(qn("w:updateFields"))
    if update_fields is None:
        update_fields = OxmlElement("w:updateFields")
        settings.append(update_fields)
    update_fields.set(qn("w:val"), "true")

    normal = doc.styles["Normal"]
    normal.font.name = LATIN_FONT
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), BODY_FONT)
    normal.font.size = Pt(BODY_SIZE)
    normal.font.color.rgb = RGBColor.from_string(INK)
    normal.paragraph_format.line_spacing = 1.5
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.first_line_indent = Pt(24)
    normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    normal.paragraph_format.widow_control = True
    for name, size in (("Heading 1", CHAPTER_SIZE), ("Heading 2", SECTION_SIZE),
                       ("Heading 3", BODY_SIZE), ("Heading 4", BODY_SIZE)):
        style = doc.styles[name]
        style.font.name = HEADING_FONT
        style._element.rPr.rFonts.set(qn("w:eastAsia"), HEADING_FONT)
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor.from_string(INK)
        style.paragraph_format.space_before = Pt(12 if name == "Heading 1" else 8)
        style.paragraph_format.space_after = Pt(6)
        style.paragraph_format.line_spacing = 1.5
        style.paragraph_format.first_line_indent = Cm(0)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.keep_together = True
        style.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
    title = doc.styles["Title"]
    borders = title._element.find("w:pPr/w:pBdr", title._element.nsmap)
    if borders is not None:
        borders.getparent().remove(borders)
    title.paragraph_format.first_line_indent = Pt(0)
    title.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    for name in ("List Bullet", "List Number"):
        style = doc.styles[name]
        style.font.name = BODY_FONT
        style._element.rPr.rFonts.set(qn("w:eastAsia"), BODY_FONT)
        style.font.size = Pt(BODY_SIZE)
        style.font.color.rgb = RGBColor.from_string(INK)
        style.paragraph_format.line_spacing = 1.5


def render():
    lines = MARKDOWN.read_text(encoding="utf-8").splitlines()
    broken_page_markers = [number + 1 for number, line in enumerate(lines) if line.strip() == "ewpage"]
    if broken_page_markers:
        raise ValueError(f"报告源稿包含损坏的分页标记 ewpage，行号：{broken_page_markers}")
    image_pattern = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)(?:\{[^}]*\})?")
    expected_images = sum(1 for line in lines if image_pattern.fullmatch(line.strip()) or line.strip().startswith(r'\mapplate{'))
    has_toc = any(line.strip() == r"\tableofcontents" for line in lines)
    toc_entries = []
    heading_bookmarks = {}
    for line_index, source_line in enumerate(lines):
        if source_line.strip().startswith(r'\mapplate{'):
            plate = json.loads(source_line.strip()[len(r'\mapplate{'):-1])
            bookmark = f'report_heading_{len(toc_entries) + 1}'
            heading_bookmarks[line_index] = (bookmark, len(toc_entries) + 1)
            toc_entries.append({'level': 1, 'text': plate['title'], 'bookmark': bookmark})
            continue
        match = re.match(r"^(#{2,3})\s+(.+)$", source_line.strip())
        if not match:
            continue
        level = len(match.group(1)) - 1
        text = strip_inline(match.group(2))
        bookmark = f"report_heading_{len(toc_entries) + 1}"
        heading_bookmarks[line_index] = (bookmark, len(toc_entries) + 1)
        toc_entries.append({"level": level, "text": text, "bookmark": bookmark})
    doc = Document()
    configure_styles(doc)

    first = doc.sections[0]
    apply_page_setup(first)
    clear_header_footer(first)

    available = text_width(first)
    landscape = False
    cover_mode = False
    body_started = False
    frontmatter_started = False
    cover_title_started = False
    explicit_break = False
    fresh_page = False
    index = 0

    def wide_table_columns(start):
        """Column count if a table starts at ``start``, else 0."""
        probe = start
        # A table heading is followed by a unit note before the Markdown table.
        # Skip those short metadata lines so the heading and unit note stay on
        # the same landscape page as a wide appendix table.
        skipped = 0
        while probe < len(lines):
            candidate = lines[probe].strip()
            if candidate.startswith("|"):
                break
            if candidate:
                skipped += 1
            if skipped > 1:
                break
            probe += 1
        if probe + 1 >= len(lines):
            return 0
        head = lines[probe].strip()
        divider = lines[probe + 1].strip()
        if not head.startswith("|") or not re.fullmatch(r"\|[\s:|-]+\|", divider):
            return 0
        return len(head.strip("|").split("|"))

    pending_portrait = False

    def drop_trailing_blanks():
        """Drop empty paragraphs sitting just before a section break.

        ``add_table`` appends an empty spacer so that two consecutive tables do
        not merge into one. When a section break follows instead, that spacer is
        pointless and, on a full page, is exactly what produces a blank page.
        """
        body = doc.element.body
        index = len(body) - 1
        # ``_Body.get_or_add_sectPr`` keeps a sentinel ``w:sectPr`` as the last
        # child of the body, so skip it before looking for trailing paragraphs.
        if index >= 0 and body[index].tag == qn("w:sectPr"):
            index -= 1
        while index >= 0:
            node = body[index]
            if node.tag != qn("w:p"):
                break
            if "".join(text.text or "" for text in node.iter(qn("w:t"))).strip():
                break
            if node.find('.//w:drawing', namespaces=node.nsmap) is not None:
                break
            if node.find("w:pPr/w:sectPr", namespaces=node.nsmap) is not None:
                break
            body.remove(node)
            index -= 1

    def switch_to(target_landscape):
        nonlocal available, landscape, fresh_page, pending_portrait
        drop_trailing_blanks()
        section = doc.add_section(WD_SECTION.NEW_PAGE)
        apply_page_setup(section, landscape=target_landscape)
        # python-docx copies sectPr, including a numbering restart, to new sections.
        set_page_numbering(section)
        landscape = target_landscape
        available = text_width(section, landscape=target_landscape)
        fresh_page = True
        pending_portrait = False

    def ensure_portrait():
        """Leave landscape only once we know portrait content really follows."""
        if pending_portrait:
            switch_to(False)

    while index < len(lines):
        line = lines[index]
        stripped = line.strip()

        if not stripped:
            index += 1
            continue
        if stripped == "---":
            index += 1
            continue
        if stripped.startswith(r'\mapplate{'):
            plate = json.loads(stripped[len(r'\mapplate{'):-1])
            switch_to(True)
            title = add_heading_text(doc, plate['title'], 14, align=WD_ALIGN_PARAGRAPH.CENTER,
                                     space_before=0, space_after=6)
            style_heading(doc, title, 1, 14)
            bookmark, bookmark_id = heading_bookmarks[index]
            add_bookmark(title, bookmark, bookmark_id)
            image_path = (MARKDOWN.parent / plate['image']).resolve()
            if not image_path.is_file():
                raise ValueError(f'附图文件缺失：{image_path}')
            paragraph = doc.add_paragraph()
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(4)
            paragraph.paragraph_format.first_line_indent = Pt(0)
            paragraph.paragraph_format.keep_with_next = bool(plate.get('headers'))
            with Image.open(image_path) as bitmap:
                image_width = min(available, (11.2 if plate.get('headers') else 15.0) * bitmap.width / bitmap.height)
            paragraph.add_run().add_picture(str(image_path), width=Cm(image_width))
            if plate.get('headers'):
                add_table(doc, plate['headers'], [[str(value) if value is not None else '' for value in plate['row']]], available)
                add_paragraph(doc, plate.get('note', ''), size=7, indent=False,
                              space_after=0, line_spacing=1.0)
            pending_portrait = False
            fresh_page = False
            explicit_break = False
            index += 1
            continue
        if stripped == r"\newpage":
            if fresh_page:
                fresh_page = False
            else:
                doc.add_page_break()
            explicit_break = True
            index += 1
            continue
        if stripped == r"\tableofcontents":
            title = add_heading_text(doc, "目录", CHAPTER_SIZE, align=WD_ALIGN_PARAGRAPH.CENTER,
                                     space_before=0, space_after=18)
            add_static_toc(doc, toc_entries)
            index += 1
            continue
        if stripped == r"\vfill":
            spacer = doc.add_paragraph()
            spacer.paragraph_format.space_after = Pt(0)
            spacer.paragraph_format.line_spacing = Pt(144)
            spacer.paragraph_format.first_line_indent = Pt(0)
            set_run(spacer.add_run(), size=1)
            index += 1
            continue
        if stripped.startswith(r"\fronttitle{"):
            if not frontmatter_started:
                drop_trailing_blanks()
                section = doc.add_section(WD_SECTION.NEW_PAGE)
                apply_page_setup(section)
                set_running_header(section, number_format="upperRoman")
                frontmatter_started = True
            label = stripped[len(r"\fronttitle{"):].rstrip("}")
            if label.endswith("编制人员"):
                add_paragraph(doc, label[:-4], size=12, align=WD_ALIGN_PARAGRAPH.CENTER,
                              indent=False, space_after=12)
                label = "编制人员"
            add_heading_text(doc, label, CHAPTER_SIZE, align=WD_ALIGN_PARAGRAPH.CENTER,
                             space_before=0, space_after=14)
            index += 1
            continue
        if stripped == r"\begin{center}":
            cover_mode = True
            index += 1
            continue
        if stripped == r"\end{center}":
            cover_mode = False
            index += 1
            continue
        if re.fullmatch(r"\\(thispagestyle|pagestyle|nopagebreak)\{[^}]*\}", stripped) \
                or stripped.startswith(r"\vspace") or re.fullmatch(r"\\Needspace\{[^}]+\}", stripped):
            index += 1
            continue

        if stripped.startswith("单位："):
            paragraph = add_paragraph(doc, stripped, size=10.5,
                                      align=WD_ALIGN_PARAGRAPH.RIGHT,
                                      indent=False, space_after=4,
                                      line_spacing=1.0)
            paragraph.paragraph_format.keep_with_next = True
            fresh_page = False
            index += 1
            continue

        if cover_mode and stripped.startswith("{\\"):
            size = BODY_SIZE
            if r"\Huge" in stripped:
                size = 25
            elif r"\LARGE" in stripped:
                size = 19
            elif r"\Large" in stripped:
                size = 16
            elif r"\large" in stripped:
                size = 12
            elif r"\small" in stripped:
                size = 9
            text = stripped[1:] if stripped.startswith("{") else stripped
            while True:
                macro = re.match(r"^\\(Huge|LARGE|Large|large|small|normalsize|bfseries|itshape)\s*", text)
                if not macro:
                    break
                text = text[macro.end():]
            text = re.sub(r"\}+\s*$", "", text).strip()
            if text:
                paragraph = add_paragraph(doc, text, size=size, bold=r"\bfseries" in stripped,
                              align=WD_ALIGN_PARAGRAPH.CENTER, indent=False,
                              space_after=12, line_spacing=1.5)
                if size >= 19:
                    paragraph.style = doc.styles["Title"]
                    paragraph.paragraph_format.keep_with_next = True
                    if not cover_title_started:
                        paragraph.paragraph_format.space_before = Pt(72)
                        cover_title_started = True
                    for run in paragraph.runs:
                        set_run(run, size=22, bold=True, font=HEADING_FONT)
            index += 1
            continue

        image_match = image_pattern.fullmatch(stripped)
        if image_match:
            ensure_portrait()
            add_image(doc, MARKDOWN, image_match.group(2), image_match.group(1), available)
            fresh_page = False
            index += 1
            continue

        subheading = re.match(r"^(#{4,5})\s+(.+)$", stripped)
        if subheading:
            if landscape:
                switch_to(False)
            level = len(subheading.group(1)) - 1
            paragraph = add_heading_text(doc, strip_inline(subheading.group(2)), BODY_SIZE,
                                         space_before=10, space_after=6)
            style_heading(doc, paragraph, level, BODY_SIZE)
            index += 1
            continue
        heading = re.match(r"^(#{2,3})\s+(.+)$", stripped)
        if heading:
            level = len(heading.group(1)) - 1
            text = strip_inline(heading.group(2))
            is_chapter = bool(re.match(r"^(\d+[\s.、]|附录)", text))
            follows_wide_table = wide_table_columns(index + 1) >= LANDSCAPE_MIN_COLUMNS
            if follows_wide_table:
                if pending_portrait:
                    pending_portrait = False
                if not landscape:
                    # Keep the heading on the same page as its wide table.
                    switch_to(True)
            else:
                ensure_portrait()
            if level == 1 and is_chapter:
                if not body_started:
                    drop_trailing_blanks()
                    section = doc.add_section(WD_SECTION.NEW_PAGE)
                    apply_page_setup(section)
                    set_running_header(section)
                    available = text_width(section)
                    body_started = True
                    fresh_page = True
                elif not follows_wide_table and not explicit_break:
                    doc.add_page_break()
                paragraph = add_heading_text(doc, text, CHAPTER_SIZE,
                                             align=WD_ALIGN_PARAGRAPH.CENTER,
                                             space_before=0, space_after=14)
                style_heading(doc, paragraph, 1, CHAPTER_SIZE)
                fresh_page = False
            elif level == 1:
                paragraph = add_heading_text(doc, text, CHAPTER_SIZE,
                                             align=WD_ALIGN_PARAGRAPH.CENTER,
                                             space_before=0, space_after=14)
                style_heading(doc, paragraph, 1, CHAPTER_SIZE)
            else:
                paragraph = add_heading_text(doc, text, SECTION_SIZE,
                                             space_before=10, space_after=6)
                style_heading(doc, paragraph, 2, SECTION_SIZE)
            bookmark, bookmark_id = heading_bookmarks[index]
            add_bookmark(paragraph, bookmark, bookmark_id)
            explicit_break = False
            index += 1
            continue

        if stripped.startswith("|") and index + 1 < len(lines):
            divider = lines[index + 1].strip()
            if re.fullmatch(r"\|[\s:|-]+\|", divider):
                headers = [cell for cell in stripped.strip("|").split("|")]
                index += 2
                rows = []
                while index < len(lines) and lines[index].strip().startswith("|"):
                    rows.append([cell for cell in lines[index].strip().strip("|").split("|")])
                    index += 1
                wide = len(headers) >= LANDSCAPE_MIN_COLUMNS and [strip_inline(h) for h in headers[-2:]] != ["总计", "占比（%）"]
                if not wide:
                    ensure_portrait()
                if wide and not landscape:
                    switch_to(True)
                add_table(doc, headers, rows, available)
                fresh_page = False
                if wide:
                    pending_portrait = True
                continue

        bullet = re.match(r"^[-*]\s+(.+)$", stripped)
        if bullet:
            ensure_portrait()
            paragraph = add_paragraph(doc, bullet.group(1), indent=False,
                                      left_indent=Cm(0.85), space_after=0)
            paragraph.style = doc.styles["List Bullet"]
            for run in paragraph.runs:
                set_run(run, size=BODY_SIZE)
            paragraph.paragraph_format.first_line_indent = Cm(-0.35)
            paragraph.paragraph_format.left_indent = Cm(0.85)
            fresh_page = False
            index += 1
            continue

        numbered = re.match(r"^\d+[.、]\s+(.+)$", stripped)
        if numbered:
            ensure_portrait()
            add_paragraph(doc, numbered.group(0), indent=True, space_after=0)
            fresh_page = False
            index += 1
            continue

        block = [stripped]
        index += 1
        while index < len(lines):
            candidate = lines[index].strip()
            if (not candidate or candidate == r"\newpage" or candidate.startswith("|")
                    or candidate.startswith("#") or re.match(r"^[-*]\s+", candidate)
                    or re.match(r"^\d+[.、]\s+", candidate)
                    or image_pattern.fullmatch(candidate)
                    or candidate.startswith(r"\fronttitle{") or candidate.startswith("\\")):
                break
            block.append(candidate)
            index += 1
        text = " ".join(block)
        if re.match(r"^表\s*\d", text) and wide_table_columns(index) >= LANDSCAPE_MIN_COLUMNS:
            if not landscape:
                switch_to(True)
        elif not (landscape and text.startswith("注：图斑数")):
            ensure_portrait()
        is_caption = bool(re.match(r"^表\s*\d", text))
        is_note = text.startswith(("注：", "说明："))
        paragraph = add_paragraph(doc, text, size=10.5 if is_caption or is_note else BODY_SIZE,
                                  indent=not (is_caption or is_note), space_after=6 if is_caption else 0)
        if is_caption:
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.space_before = Pt(6)
            paragraph.paragraph_format.keep_with_next = True
        fresh_page = False

    if has_toc and not toc_entries:
        raise ValueError("报告要求生成目录，但正文没有可加入目录的标题。")
    if len(doc.inline_shapes) != expected_images:
        raise ValueError(f"报告图片插入不完整：应插入 {expected_images} 张，实际插入 {len(doc.inline_shapes)} 张。")

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    body = doc.element.body
    pending_break = False
    for node in list(body):
        if node.tag != qn("w:p"):
            continue
        if node.find("w:pPr/w:sectPr", namespaces=node.nsmap) is not None:
            pending_break = False
            continue
        if not "".join(node.itertext()).strip() and node.find('.//w:br[@w:type="page"]', namespaces=node.nsmap) is not None:
            body.remove(node)
            pending_break = True
            continue
        if pending_break:
            ppr = node.find(qn("w:pPr"))
            if ppr is None:
                ppr = OxmlElement("w:pPr")
                node.insert(0, ppr)
            ppr.append(OxmlElement("w:pageBreakBefore"))
            pending_break = False
    shrink_section_breaks(doc)
    doc.save(OUTPUT)
    sanitize_package(OUTPUT)


if __name__ == "__main__":
    render()
