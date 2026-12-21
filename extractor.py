import asyncio
import io
import logging
import os
from typing import Callable, List, Optional, Tuple

from google import genai
from google.genai import types
from PIL import Image, ImageOps

from app.models import ExtractedPageLLM, PersonRecord
from app.validator import validate_record

logger = logging.getLogger(__name__)

EXTRACTION_PROMPT = """Siz telefon kamerasi orqali olingan rasmdan aholi ro'yxati jadvalini aniq o'qib, tuzilmali JSON shaklida qaytaruvchi mutaxassissiz.

Rasmda odatda 12-15 nafar insonning ma'lumotlari jadval yoki daftar shaklida berilgan bo'ladi.
Har bir inson uchun quyidagi maydonlarni ajrating:
1. full_name: F.I.Sh. (Familiya, Ism, Sharif — o'zbek lotin alifbosida, agar kirillda bo'lsa ham o'zbek lotiniga o'girib bering, masalan: Шодмонов -> Shodmonov, ўғли -> o'g'li).
2. birth_date: Tug'ilgan sanasi (DD.MM.YYYY formatida, masalan: 04.10.1977).
3. passport_or_metrica: Pasport yoki metrika seriyasi va raqami (masalan: AB 9642605, I-QD 0287032, T 45014584, T51263978). Agar bo'sh bo'lsa "" qoldiring.
4. pinfl: JShShIR (PINFL) — 14 xonali raqam (masalan: 30410772680051). Raqamlarni juda diqqat bilan o'qing, adashtirmang. Agar yo'q bo'lsa "" qoldiring.

Qoidalar:
- Agar rasmda odamlar oilalar (xonadonlar) bo'yicha bo'sh qator yoki chiziq bilan ajratilgan bo'lsa, har bir oilani alohida `families` elementi sifatida qaytaring.
- Agar oilaviy ajratish ko'rinmasa, barcha odamlarni bitta `families` elementi ichida tartib bilan bering.
- Hech bir qatorni tashlab ketmang, o'zingizdan ma'lumot to'qimang. O'qish imkonsiz bo'lgan maydonni "" qoldiring.
"""


def preprocess_image(image_bytes: bytes, max_dim: int = 2200) -> Tuple[bytes, str]:
    """Auto-orient phone photo using EXIF and resize if oversized while keeping text crisp."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        w, h = img.size
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            img = img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=92, optimize=True)
        return out.getvalue(), "image/jpeg"


async def extract_single_image(
    client: genai.Client,
    model_name: str,
    image_bytes: bytes,
    filename: str,
    family_offset: int,
    max_retries: int = 3,
) -> List[PersonRecord]:
    """Extract and validate PersonRecord list from a single image with retries."""
    processed_bytes, mime_type = await asyncio.to_thread(preprocess_image, image_bytes)

    last_err: Optional[Exception] = None
    for attempt in range(max_retries):
        try:
            response = await asyncio.to_thread(
                client.models.generate_content,
                model=model_name,
                contents=[
                    types.Part.from_bytes(data=processed_bytes, mime_type=mime_type),
                    EXTRACTION_PROMPT,
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ExtractedPageLLM,
                    temperature=0.0,
                ),
            )
            parsed: ExtractedPageLLM = response.parsed
            if parsed is None:
                parsed = ExtractedPageLLM.model_validate_json(response.text)

            results: List[PersonRecord] = []
            for idx, fam in enumerate(parsed.families):
                group_id = family_offset + idx
                for member in fam.members:
                    rec = PersonRecord(
                        full_name=member.full_name,
                        birth_date=member.birth_date,
                        passport_or_metrica=member.passport_or_metrica,
                        pinfl=member.pinfl,
                        family_group=group_id,
                        source_image=filename,
                    )
                    results.append(validate_record(rec))
            return results
        except Exception as exc:
            last_err = exc
            logger.warning("Attempt %d failed for %s: %s", attempt + 1, filename, exc)
            if attempt < max_retries - 1:
                await asyncio.sleep(1.5 * (2**attempt))

    raise RuntimeError(f"{filename} rasmini o'qishda xatolik: {last_err}")


async def extract_batch(
    images: List[Tuple[str, bytes]],
    api_key: str,
    model_name: str = "gemini-2.5-flash",
    max_concurrency: int = 5,
    progress_callback: Optional[Callable[[int, int, str, int], None]] = None,
) -> Tuple[List[PersonRecord], List[str]]:
    """Process a batch of phone photos concurrently while preserving image order."""
    client = genai.Client(api_key=api_key)
    semaphore = asyncio.Semaphore(max_concurrency)
    total = len(images)
    completed = 0
    errors: List[str] = []

    async def worker(idx: int, filename: str, data: bytes) -> Tuple[int, List[PersonRecord]]:
        nonlocal completed
        async with semaphore:
            # Give each image a distinct family_group namespace (idx * 1000)
            family_offset = (idx + 1) * 1000
            try:
                recs = await extract_single_image(
                    client=client,
                    model_name=model_name,
                    image_bytes=data,
                    filename=filename,
                    family_offset=family_offset,
                )
            except Exception as exc:
                errors.append(str(exc))
                recs = []
            completed += 1
            if progress_callback:
                progress_callback(completed, total, filename, len(recs))
            return idx, recs

    tasks = [worker(i, name, data) for i, (name, data) in enumerate(images)]
    ordered_chunks = await asyncio.gather(*tasks)
    ordered_chunks.sort(key=lambda item: item[0])

    all_records: List[PersonRecord] = []
    # Re-number family_group sequentially 1, 2, 3... across the whole batch
    next_family_id = 1
    seen_map = {}
    for _, chunk in ordered_chunks:
        for rec in chunk:
            if rec.family_group not in seen_map:
                seen_map[rec.family_group] = next_family_id
                next_family_id += 1
            rec.family_group = seen_map[rec.family_group]
            all_records.append(rec)

    return all_records, errors
