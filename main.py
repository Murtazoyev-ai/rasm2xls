import asyncio
import json
import os
import uuid
from pathlib import Path
from typing import Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from app.excel_export import export_to_xls, export_to_xlsx
from app.extractor import extract_batch
from app.models import ExportRequest, PersonRecord
from app.validator import validate_record

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(title="Rasm2XLS - Rasmdan Excel yaratish servisi", version="1.0.0")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

# In-memory job store for streaming progress on large batches (60-80+ photos)
JOBS: Dict[str, dict] = {}


@app.get("/")
async def index():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "has_env_api_key": bool(os.getenv("GEMINI_API_KEY")),
        "default_model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
    }


@app.post("/api/extract")
async def start_extraction(
    files: List[UploadFile] = File(...),
    api_key: Optional[str] = Form(None),
    model: Optional[str] = Form(None),
):
    resolved_key = (api_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not resolved_key or resolved_key == "your_gemini_api_key_here":
        raise HTTPException(
            status_code=400,
            detail="GEMINI_API_KEY topilmadi. Iltimos, API kalitini kiriting yoki .env faylga yozing.",
        )

    if not files:
        raise HTTPException(status_code=400, detail="Hech qanday rasm yuklanmadi.")

    model_name = (model or "").strip() or os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    max_concurrency = int(os.getenv("MAX_CONCURRENT_REQUESTS", "5"))

    images = []
    for f in files:
        content = await f.read()
        if content:
            images.append((f.filename or "image.jpg", content))

    if not images:
        raise HTTPException(status_code=400, detail="Yuklangan fayllar bo'sh.")

    job_id = str(uuid.uuid4())
    queue: asyncio.Queue = asyncio.Queue()
    JOBS[job_id] = {"queue": queue, "status": "running"}

    async def run_job():
        def on_progress(done: int, total: int, filename: str, count: int):
            queue.put_nowait(
                {
                    "type": "progress",
                    "done": done,
                    "total": total,
                    "filename": filename,
                    "extracted_count": count,
                }
            )

        try:
            records, errors = await extract_batch(
                images=images,
                api_key=resolved_key,
                model_name=model_name,
                max_concurrency=max_concurrency,
                progress_callback=on_progress,
            )
            queue.put_nowait(
                {
                    "type": "done",
                    "records": [r.model_dump() for r in records],
                    "errors": errors,
                }
            )
            JOBS[job_id]["status"] = "done"
        except Exception as exc:
            queue.put_nowait({"type": "error", "message": str(exc)})
            JOBS[job_id]["status"] = "error"

    asyncio.create_task(run_job())
    return {"job_id": job_id, "total_images": len(images)}


@app.get("/api/jobs/{job_id}/events")
async def stream_job_events(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Jarayon topilmadi.")

    queue: asyncio.Queue = job["queue"]

    async def event_generator():
        while True:
            event = await queue.get()
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            if event.get("type") in ("done", "error"):
                JOBS.pop(job_id, None)
                break

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/api/validate")
async def validate_records(records: List[PersonRecord]):
    return [validate_record(r).model_dump() for r in records]


@app.post("/api/export")
async def export_excel(payload: ExportRequest):
    if not payload.records:
        raise HTTPException(status_code=400, detail="Eksport qilish uchun ma'lumot yo'q.")

    safe_name = "".join(c for c in (payload.filename or "royxat") if c.isalnum() or c in "-_") or "royxat"

    if payload.format == "xls":
        content = export_to_xls(payload.records)
        media_type = "application/vnd.ms-excel"
        ext = "xls"
    else:
        content = export_to_xlsx(payload.records)
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ext = "xlsx"

    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.{ext}"'},
    )
