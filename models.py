from typing import List, Optional
from pydantic import BaseModel, Field


class PersonRecord(BaseModel):
    """Single person extracted from a photo or edited in the UI."""

    full_name: str = Field(..., description="F.I.Sh. (Familiya Ism Sharif)")
    birth_date: str = Field("", description="Tug'ilgan sanasi (DD.MM.YYYY)")
    passport_or_metrica: str = Field("", description="Pasport yoki Metrika raqami")
    pinfl: str = Field("", description="14 xonali JShShIR (PINFL)")
    family_group: int = Field(1, description="Oila guruhi raqami (bo'sh qator bilan ajratish uchun)")
    warnings: List[str] = Field(default_factory=list, description="Tekshiruv ogohlantirishlari")
    source_image: str = Field("", description="Qaysi rasm faylidan olingan")


class ExtractedFamily(BaseModel):
    """Structured output schema for a family block on a page."""

    members: List[PersonRecord] = Field(default_factory=list)


class ExtractedPageLLM(BaseModel):
    """Structured output schema expected from the Vision LLM for one image."""

    families: List[ExtractedFamily] = Field(
        default_factory=list,
        description=(
            "Rasmdagi oilalar ro'yxati. Agar odamlar bo'sh qator bilan guruhlangan bo'lsa, "
            "har bir guruh alohida family bo'lsin; agar guruhlanmagan bo'lsa bitta family ichida bering."
        ),
    )


class ExportRequest(BaseModel):
    """Payload sent from UI to export reviewed records into .xlsx or .xls."""

    records: List[PersonRecord]
    format: str = Field("xlsx", pattern="^(xlsx|xls)$")
    filename: Optional[str] = "royxat"
