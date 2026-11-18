"""HTTP API. The React UI talks to these endpoints."""

from __future__ import annotations

import logging
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .config import Settings, load_settings
from .db import Database
from .ingest import IngestError, Transcriber, WhisperTranscriber, media_type_for, youtube_id
from .pipeline import Pipeline

MAX_UPLOAD_BYTES = 2 * 1024**3  # 2 GB

# Browser-friendly types; Python's mimetypes guesses odd ones for some (e.g. .m4a).
MEDIA_TYPES = {
    ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".aac": "audio/aac",
    ".ogg": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
}


class YouTubeIn(BaseModel):
    url: str


def public_source(source: dict, full: bool = False) -> dict:
    """Shape a DB row for the client; list views skip the heavy fields."""
    out = {k: v for k, v in source.items() if k not in ("media_path", "blocks", "kit", "receipts")}
    out["has_media"] = bool(source.get("media_path"))
    if source.get("receipts"):
        out["receipt_summary"] = source["receipts"]["summary"]
    if full:
        out["blocks"] = source.get("blocks") or []
        out["kit"] = source.get("kit")
        out["receipts"] = (source.get("receipts") or {}).get("verdicts")
    return out


def create_app(
    settings: Settings | None = None,
    transcriber: Transcriber | None = None,
    client: Any = None,
    static_dir: Path | None = None,
) -> FastAPI:
    settings = settings or load_settings()
    settings.ensure_dirs()
    db = Database(settings.db_path)
    if transcriber is None:
        transcriber = WhisperTranscriber(settings.whisper_model, settings.whisper_device, settings.whisper_compute_type)
    if client is None:
        import anthropic

        client = anthropic.Anthropic()
    pipeline = Pipeline(db, settings, transcriber, client)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        pipeline.resume_unfinished()
        yield
        pipeline.shutdown()

    app = FastAPI(title="Rewind", lifespan=lifespan)
    app.state.db = db
    app.state.pipeline = pipeline

    def get_or_404(source_id: str) -> dict:
        source = db.get_source(source_id)
        if source is None:
            raise HTTPException(404, "Source not found.")
        return source

    @app.get("/api/sources")
    def list_sources() -> list[dict]:
        return [public_source(s) for s in db.list_sources()]

    @app.get("/api/sources/{source_id}")
    def get_source(source_id: str) -> dict:
        return public_source(get_or_404(source_id), full=True)

    @app.post("/api/sources/youtube", status_code=201)
    def add_youtube(body: YouTubeIn) -> dict:
        vid = youtube_id(body.url)
        if not vid:
            raise HTTPException(422, "That doesn't look like a YouTube video link.")
        source = db.create_source(
            kind="youtube",
            title="YouTube video",
            url=f"https://www.youtube.com/watch?v={vid}",
            youtube_id=vid,
            media_type="video",
        )
        pipeline.submit(source["id"])
        return public_source(source)

    @app.post("/api/sources/file", status_code=201)
    def add_file(file: UploadFile = File(...), title: str | None = Form(None)) -> dict:
        filename = file.filename or "upload"
        try:
            media_type = media_type_for(filename)
        except IngestError as exc:
            raise HTTPException(422, str(exc)) from exc
        source = db.create_source(kind="file", title=(title or Path(filename).stem)[:200], media_type=media_type)
        dest = settings.media_dir / f"{source['id']}{Path(filename).suffix.lower()}"
        written = 0
        with dest.open("wb") as out:
            while chunk := file.file.read(1024 * 1024):
                written += len(chunk)
                if written > MAX_UPLOAD_BYTES:
                    out.close()
                    dest.unlink(missing_ok=True)
                    db.delete_source(source["id"])
                    raise HTTPException(413, "That file is over 2 GB.")
                out.write(chunk)
        db.update_source(source["id"], media_path=str(dest))
        pipeline.submit(source["id"])
        return public_source(db.get_source(source["id"]))

    @app.post("/api/sources/{source_id}/retry")
    def retry(source_id: str) -> dict:
        source = get_or_404(source_id)
        if source["status"] in ("queued", "running"):
            raise HTTPException(409, "This source is already being processed.")
        db.update_source(source_id, status="queued", stage="queued", progress=0.0, error=None)
        pipeline.submit(source_id)
        return public_source(db.get_source(source_id))

    @app.delete("/api/sources/{source_id}", status_code=204)
    def delete(source_id: str) -> None:
        source = get_or_404(source_id)
        if source["status"] == "running":
            raise HTTPException(409, "Wait for processing to finish before deleting.")
        if source.get("media_path"):
            Path(source["media_path"]).unlink(missing_ok=True)
        db.delete_source(source_id)

    @app.get("/api/sources/{source_id}/media")
    def media(source_id: str):
        source = get_or_404(source_id)
        path = source.get("media_path")
        if not path or not Path(path).exists():
            raise HTTPException(404, "No local media for this source.")
        # Starlette handles Range requests, so seeking works.
        return FileResponse(path, media_type=MEDIA_TYPES.get(Path(path).suffix.lower()))

    if static_dir and static_dir.exists():
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="ui")

    return app


def default_app() -> FastAPI:
    """Entry point for ``uvicorn rewind.api:default_app --factory``."""
    logging.basicConfig(level=logging.INFO)
    static = Path(__file__).resolve().parents[3] / "frontend" / "dist"
    return create_app(static_dir=static)
