import re
from datetime import datetime
from typing import List, Optional, Tuple
from app.models import PersonRecord


_APOSTROPHES_RE = re.compile(r"[`’‘ʼʻ´]")
_DATE_SEP_RE = re.compile(r"[-/,\s]+")


def normalize_text(value: str) -> str:
    """Normalize whitespace and apostrophes in Uzbek names."""
    if not value:
        return ""
    cleaned = _APOSTROPHES_RE.sub("'", value.strip())
    return re.sub(r"\s+", " ", cleaned)


def normalize_date(value: str) -> Tuple[str, Optional[datetime]]:
    """Normalize birth date to DD.MM.YYYY and return parsed datetime if valid."""
    if not value:
        return "", None
    raw = _DATE_SEP_RE.sub(".", value.strip())
    raw = re.sub(r"\.{2,}", ".", raw).strip(".")
    for fmt in ("%d.%m.%Y", "%Y.%m.%d", "%d.%m.%y"):
        try:
            dt = datetime.strptime(raw, fmt)
            return dt.strftime("%d.%m.%Y"), dt
        except ValueError:
            continue
    return value.strip(), None


def normalize_document(value: str) -> str:
    """Normalize Passport / Metrika numbers (uppercase, clean spaces)."""
    if not value:
        return ""
    cleaned = re.sub(r"\s+", " ", value.strip().upper())
    return cleaned


def normalize_pinfl(value: str) -> str:
    """Extract digits from PINFL string."""
    if not value:
        return ""
    return re.sub(r"\D", "", value.strip())


def validate_record(record: PersonRecord) -> PersonRecord:
    """Normalize fields and populate validation warnings for human review."""
    warnings: List[str] = []

    full_name = normalize_text(record.full_name)
    if not full_name:
        warnings.append("F.I.Sh. bo'sh")

    birth_date, parsed_dt = normalize_date(record.birth_date)
    if record.birth_date and parsed_dt is None:
        warnings.append(f"Sana noto'g'ri formatda: {record.birth_date}")
    elif not birth_date:
        warnings.append("Tug'ilgan sana kiritilmagan")

    doc = normalize_document(record.passport_or_metrica)

    pinfl = normalize_pinfl(record.pinfl)
    if pinfl:
        if len(pinfl) != 14:
            warnings.append(f"JShShIR 14 ta raqam bo'lishi kerak ({len(pinfl)} ta)")
        elif parsed_dt is not None:
            expected_ddmmyy = parsed_dt.strftime("%d%m%y")
            if pinfl[1:7] != expected_ddmmyy:
                warnings.append(
                    f"JShShIR ({pinfl[1:7]}) va tug'ilgan sana ({expected_ddmmyy}) mos emas"
                )
    else:
        warnings.append("JShShIR kiritilmagan")

    return PersonRecord(
        full_name=full_name,
        birth_date=birth_date,
        passport_or_metrica=doc,
        pinfl=pinfl,
        family_group=record.family_group,
        warnings=warnings,
        source_image=record.source_image,
    )
