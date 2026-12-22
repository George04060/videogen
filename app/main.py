"""Serverul web: pagina, crearea joburilor, starea lor și fișierele rezultate.

Rulare locală:  .venv/Scripts/python -m uvicorn app.main:app --port 8000
Variabile de mediu:
  VIDEOGEN_DATA   folderul cu joburi (implicit ./data)
  VIDEOGEN_TOKEN  dacă e setat, pagina și API-ul cer acest token (?t=... o dată, apoi cookie)
"""

from __future__ import annotations

import os
import re
import secrets
import shutil
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .jobs import Job, JobRequest, new_job_id, submit

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("VIDEOGEN_DATA", ROOT.parent / "data")).resolve()
TOKEN = os.environ.get("VIDEOGEN_TOKEN", "")

MAX_CLIPS = 5
MAX_PHOTOS, MAX_PHOTO_MB = 20, 20
MAX_VIDEOS, MAX_VIDEO_MB = 6, 300
PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp"}
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm"}
JOB_ID = re.compile(r"^[A-Za-z0-9]{8,24}$")
OUTPUT_FILE = re.compile(r"^reclama-\d+\.(mp4|jpg|txt)$")

app = FastAPI(title="VideoGen", docs_url=None, redoc_url=None)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.middleware("http")
async def require_token(request: Request, call_next):
    """Linkul public nu trebuie să poată consuma resursele oricui: cu VIDEOGEN_TOKEN setat, cerem tokenul."""
    if not TOKEN:
        return await call_next(request)
    given = request.query_params.get("t") or request.cookies.get("vg_token") or ""
    if not secrets.compare_digest(given, TOKEN):
        return JSONResponse({"detail": "Link invalid sau expirat"}, status_code=401)
    response = await call_next(request)
    if request.query_params.get("t"):
        response.set_cookie("vg_token", TOKEN, httponly=True, samesite="lax", secure=request.url.scheme == "https")
    return response


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html")


async def save_upload(upload: UploadFile, target: Path, max_mb: int) -> None:
    limit, size = max_mb * 1024 * 1024, 0
    with target.open("wb") as out:
        while chunk := await upload.read(1024 * 1024):
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, f"Fișierul {upload.filename} depășește {max_mb} MB")
            out.write(chunk)


def extension(upload: UploadFile, allowed: set[str], kind: str) -> str:
    ext = Path(upload.filename or "").suffix.lower()
    if ext not in allowed:
        raise HTTPException(400, f"{upload.filename}: {kind} acceptate: {', '.join(sorted(allowed))}")
    return ext


@app.post("/api/jobs")
async def create_job(
    count: Annotated[int, Form()] = 1,
    url: Annotated[str, Form()] = "",
    photos: Annotated[list[UploadFile] | None, File()] = None,
    videos: Annotated[list[UploadFile] | None, File()] = None,
    product_file: Annotated[UploadFile | None, File()] = None,
):
    photos = [p for p in photos or [] if p.filename]
    videos = [v for v in videos or [] if v.filename]
    product_file = product_file if product_file and product_file.filename else None
    url = url.strip()

    if not (url or photos or videos or product_file):
        raise HTTPException(400, "Pune linkul produsului sau încarcă poze / clipuri.")
    if not 1 <= count <= MAX_CLIPS:
        raise HTTPException(400, f"Numărul de clipuri trebuie să fie între 1 și {MAX_CLIPS}.")
    if len(photos) > MAX_PHOTOS or len(videos) > MAX_VIDEOS:
        raise HTTPException(400, f"Maximum {MAX_PHOTOS} poze și {MAX_VIDEOS} clipuri.")

    job = Job(DATA / "jobs" / new_job_id())
    uploads = job.folder / "uploads"
    uploads.mkdir(parents=True)
    try:
        request = JobRequest(url=url or None, count=count)
        for i, p in enumerate(photos, 1):
            target = uploads / f"photo-{i:02d}{extension(p, PHOTO_EXT, 'poze')}"
            await save_upload(p, target, MAX_PHOTO_MB)
            request.photos.append(target)
        for i, v in enumerate(videos, 1):
            target = uploads / f"video-{i:02d}{extension(v, VIDEO_EXT, 'clipuri')}"
            await save_upload(v, target, MAX_VIDEO_MB)
            request.videos.append(target)
        if product_file:
            target = uploads / "product.json"
            await save_upload(product_file, target, 60)
            request.product_file = target
    except HTTPException:
        shutil.rmtree(job.folder, ignore_errors=True)
        raise

    submit(job, request)
    return {"id": job.id}


def job_or_404(job_id: str) -> Job:
    job = Job(DATA / "jobs" / job_id)
    if not JOB_ID.match(job_id) or not job.status_path.exists():
        raise HTTPException(404, "Job inexistent")
    return job


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    return job_or_404(job_id).read()


@app.get("/files/{job_id}/{name}")
def job_file(job_id: str, name: str, download: bool = False):
    job = job_or_404(job_id)
    if not OUTPUT_FILE.match(name):
        raise HTTPException(404, "Fișier inexistent")
    path = job.folder / "output" / name
    if not path.exists():
        raise HTTPException(404, "Fișier inexistent")
    return FileResponse(path, filename=name if download else None)
