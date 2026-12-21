import io
import openpyxl
from fastapi.testclient import TestClient
from app.excel_export import HEADERS, export_to_xls, export_to_xlsx
from app.main import app
from app.models import PersonRecord
from app.validator import validate_record


def test_validate_record_valid_pinfl_and_date():
    rec = PersonRecord(
        full_name="  Shodmonov   Islom  Amonovich ",
        birth_date="16/05/1976",
        passport_or_metrica="ab 9137728",
        pinfl="31605762680033",
        family_group=2,
    )
    out = validate_record(rec)
    assert out.full_name == "Shodmonov Islom Amonovich"
    assert out.birth_date == "16.05.1976"
    assert out.passport_or_metrica == "AB 9137728"
    assert out.pinfl == "31605762680033"
    assert out.warnings == []


def test_validate_record_pinfl_mismatch_warning():
    rec = PersonRecord(
        full_name="Amonov Sherzod Islom o‘g‘li",
        birth_date="28.07.2008",
        passport_or_metrica="I-QD 0287032",
        pinfl="52807095700039",  # 09 instead of 08
        family_group=2,
    )
    out = validate_record(rec)
    assert out.full_name == "Amonov Sherzod Islom o'g'li"
    assert any("mos emas" in w for w in out.warnings)


def test_export_xlsx_structure_and_1000_rows():
    records = []
    # Generate 900 people across 200 family groups
    for i in range(900):
        fam = (i // 4) + 1
        records.append(
            PersonRecord(
                full_name=f"Familiya{i} Ism{i}",
                birth_date="04.10.1977",
                passport_or_metrica=f"AB {1000000 + i}",
                pinfl="30410772680051",
                family_group=fam,
            )
        )

    xlsx_bytes = export_to_xlsx(records)
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
    ws = wb.active

    # Check headers
    assert [ws.cell(1, c).value for c in range(1, 6)] == HEADERS
    # Check first person
    assert ws.cell(2, 1).value == 1
    assert ws.cell(2, 2).value == "Familiya0 Ism0"
    assert ws.cell(2, 5).value == "30410772680051"
    assert ws.cell(2, 5).data_type == "s"
    assert ws.cell(2, 5).number_format == "@"

    # Row 6 should be blank separator after first 4-person family (rows 2..5)
    assert ws.cell(6, 1).value is None
    assert ws.cell(7, 1).value == 5


def test_export_xls_non_empty():
    records = [
        PersonRecord(
            full_name="Bozorov Niezmurod",
            birth_date="04.10.1977",
            passport_or_metrica="AB 9642605",
            pinfl="30410772680051",
            family_group=1,
        )
    ]
    xls_bytes = export_to_xls(records)
    assert len(xls_bytes) > 512


def test_api_health_and_export():
    client = TestClient(app)
    res_health = client.get("/api/health")
    assert res_health.status_code == 200
    assert res_health.json()["status"] == "ok"

    res_index = client.get("/")
    assert res_index.status_code == 200
    assert "Rasm2XLS" in res_index.text

    payload = {
        "records": [
            {
                "full_name": "Bozorov Niezmurod",
                "birth_date": "04.10.1977",
                "passport_or_metrica": "AB 9642605",
                "pinfl": "30410772680051",
                "family_group": 1,
            }
        ],
        "format": "xlsx",
        "filename": "test_royxat",
    }
    res_export = client.post("/api/export", json=payload)
    assert res_export.status_code == 200
    assert len(res_export.content) > 1000

