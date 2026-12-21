import io
from typing import List
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
import xlwt
from app.models import PersonRecord


HEADERS = [
    "№",
    "F.I.Sh.",
    "Tug'ilgan sanasi",
    "Pasport/Metrika",
    "JShShIR (PINFL)",
]


def export_to_xlsx(records: List[PersonRecord]) -> bytes:
    """Export records to .xlsx styled to match the reference spreadsheet."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Ro'yxat"

    header_fill = PatternFill(start_color="1F1B84", end_color="1F1B84", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    data_font = Font(name="Calibri", size=11, color="000000")

    thin_side = Side(style="thin", color="BFBFBF")
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    center_align = Alignment(horizontal="center", vertical="center")
    left_align = Alignment(horizontal="left", vertical="center")

    # Header row
    ws.append(HEADERS)
    ws.row_dimensions[1].height = 22
    for col_idx in range(1, 6):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align
        cell.border = cell_border

    current_row = 2
    prev_family = None
    person_num = 1

    for rec in records:
        if prev_family is not None and rec.family_group != prev_family:
            # Blank separator row between family groups
            ws.row_dimensions[current_row].height = 18
            current_row += 1

        ws.row_dimensions[current_row].height = 20

        c_num = ws.cell(row=current_row, column=1, value=person_num)
        c_num.alignment = center_align
        c_num.font = data_font
        c_num.border = cell_border

        c_name = ws.cell(row=current_row, column=2, value=rec.full_name)
        c_name.alignment = left_align
        c_name.font = data_font
        c_name.border = cell_border

        c_dob = ws.cell(row=current_row, column=3, value=rec.birth_date)
        c_dob.alignment = center_align
        c_dob.font = data_font
        c_dob.border = cell_border
        c_dob.number_format = "@"

        c_doc = ws.cell(row=current_row, column=4, value=rec.passport_or_metrica)
        c_doc.alignment = center_align
        c_doc.font = data_font
        c_doc.border = cell_border
        c_doc.number_format = "@"

        # Store PINFL explicitly as text so Excel preserves all 14 digits
        c_pinfl = ws.cell(row=current_row, column=5, value=str(rec.pinfl or ""))
        c_pinfl.alignment = center_align
        c_pinfl.font = data_font
        c_pinfl.border = cell_border
        c_pinfl.number_format = "@"
        c_pinfl.data_type = "s"

        prev_family = rec.family_group
        person_num += 1
        current_row += 1

    # Column widths matching the reference layout
    ws.column_dimensions["A"].width = 7
    ws.column_dimensions["B"].width = 36
    ws.column_dimensions["C"].width = 18
    ws.column_dimensions["D"].width = 18
    ws.column_dimensions["E"].width = 22

    # Freeze top header row
    ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_to_xls(records: List[PersonRecord]) -> bytes:
    """Export records to legacy binary .xls format via xlwt."""
    wb = xlwt.Workbook(encoding="utf-8")
    ws = wb.add_sheet("Royxat")

    header_style = xlwt.easyxf(
        "font: name Calibri, height 220, bold on, colour white;"
        "pattern: pattern solid, fore_colour dark_blue;"
        "align: horiz center, vert center;"
        "borders: left thin, right thin, top thin, bottom thin;"
    )
    center_style = xlwt.easyxf(
        "font: name Calibri, height 220;"
        "align: horiz center, vert center;"
        "borders: left thin, right thin, top thin, bottom thin;",
        num_format_str="@",
    )
    left_style = xlwt.easyxf(
        "font: name Calibri, height 220;"
        "align: horiz left, vert center;"
        "borders: left thin, right thin, top thin, bottom thin;",
    )

    for col_idx, title in enumerate(HEADERS):
        ws.write(0, col_idx, title, header_style)

    current_row = 1
    prev_family = None
    person_num = 1

    for rec in records:
        if prev_family is not None and rec.family_group != prev_family:
            current_row += 1

        ws.write(current_row, 0, person_num, center_style)
        ws.write(current_row, 1, rec.full_name, left_style)
        ws.write(current_row, 2, rec.birth_date, center_style)
        ws.write(current_row, 3, rec.passport_or_metrica, center_style)
        ws.write(current_row, 4, str(rec.pinfl or ""), center_style)

        prev_family = rec.family_group
        person_num += 1
        current_row += 1

    # Widths in 1/256th of character width
    ws.col(0).width = 7 * 256
    ws.col(1).width = 36 * 256
    ws.col(2).width = 18 * 256
    ws.col(3).width = 18 * 256
    ws.col(4).width = 22 * 256

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
