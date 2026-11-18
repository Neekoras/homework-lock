"""HTTP API. The React UI talks to these endpoints."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from . import exports, srs
from .blocks import Block
from .config import Settings, load_settings
from .db import Database
from .explain import explain_feedback
from .ingest import IngestError, Transcriber, WhisperTranscriber, media_type_for, youtube_id
from .options import SETTINGS_KEY, GenerationOptions, load_user_settings
from .options import Settings as UserSettings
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
    options: GenerationOptions | None = None


class RegenerateIn(BaseModel):
    options: GenerationOptions | None = None


class ReviewIn(BaseModel):
    source_id: str
    kind: str
    index: int
    rating: int = Field(ge=1, le=4)


class ExplainIn(BaseModel):
    topic: str = Field(min_length=1, max_length=300)
    explanation: str = Field(min_length=1, max_length=6000)


EXPORT_INCLUDE = {"cards", "cloze", "terms", "short"}


def public_source(source: dict, full: bool = False) -> dict:
    """Shape a DB row for the client; list views skip the heavy fields."""
    out = {k: v for k, v in source.items() if k not in ("media_path", "blocks", "kit", "receipts", "options")}
    out["has_media"] = bool(source.get("media_path"))
    if source.get("receipts"):
        out["receipt_summary"] = source["receipts"]["summary"]
    if full:
        out["blocks"] = source.get("blocks") or []
        out["kit"] = source.get("kit")
        out["receipts"] = (source.get("receipts") or {}).get("verdicts")
        out["options"] = source.get("options")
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
        source = get_or_404(source_id)
        out = public_source(source, full=True)
        if source.get("kit"):
            out["progress_srs"] = srs.source_progress(db, source, load_user_settings(db).study)
        return out

    @app.get("/api/settings")
    def get_settings() -> dict:
        return load_user_settings(db).model_dump()

    @app.put("/api/settings")
    def put_settings(body: UserSettings) -> dict:
        db.set_setting(SETTINGS_KEY, body.model_dump())
        return body.model_dump()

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
            options=body.options.model_dump() if body.options else None,
        )
        pipeline.submit(source["id"])
        return public_source(source)

    @app.post("/api/sources/file", status_code=201)
    def add_file(
        file: UploadFile = File(...), title: str | None = Form(None), options: str | None = Form(None)
    ) -> dict:
        filename = file.filename or "upload"
        try:
            media_type = media_type_for(filename)
            parsed_options = GenerationOptions(**json.loads(options)).model_dump() if options else None
        except IngestError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (ValueError, ValidationError) as exc:
            raise HTTPException(422, "Invalid options.") from exc
        source = db.create_source(
            kind="file", title=(title or Path(filename).stem)[:200], media_type=media_type, options=parsed_options
        )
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
    def retry(source_id: str, body: RegenerateIn | None = None) -> dict:
        """Run the job again. With new options, rewrites the kit (the transcript is reused)."""
        source = get_or_404(source_id)
        if source["status"] in ("queued", "running"):
            raise HTTPException(409, "This source is already being processed.")
        fields: dict[str, Any] = {"status": "queued", "stage": "queued", "progress": 0.0, "error": None}
        if body and body.options:
            fields["options"] = body.options.model_dump()
        db.update_source(source_id, **fields)
        pipeline.submit(source_id)
        return public_source(db.get_source(source_id))

    # -- studying ----------------------------------------------------------------

    def done_sources(ids: list[str] | None) -> list[dict]:
        sources = [s for s in db.list_sources() if s["status"] == "done" and s.get("kit")]
        if ids:
            sources = [s for s in sources if s["id"] in set(ids)]
        return sources

    @app.get("/api/review")
    def review_queue(source: list[str] | None = Query(None)) -> dict:
        return srs.build_queue(db, done_sources(source), load_user_settings(db).study)

    @app.post("/api/review")
    def review(body: ReviewIn) -> dict:
        source = get_or_404(body.source_id)
        valid = {c["key"] for c in srs.kit_cards(source)}
        if srs.card_key(body.source_id, body.kind, body.index) not in valid:
            raise HTTPException(404, "Card not found.")
        return srs.review(db, body.source_id, body.kind, body.index, body.rating, load_user_settings(db).study)

    @app.post("/api/sources/{source_id}/explain")
    def explain(source_id: str, body: ExplainIn) -> dict:
        source = get_or_404(source_id)
        if not source.get("blocks"):
            raise HTTPException(409, "This source has no transcript yet.")
        blocks = [Block(**b) for b in source["blocks"]]
        try:
            return explain_feedback(
                client, settings.model, settings.generate_effort, blocks, body.topic, body.explanation
            )
        except RuntimeError as exc:
            raise HTTPException(502, str(exc)) from exc

    # -- exports -----------------------------------------------------------------

    def parse_include(include: str | None) -> set[str]:
        chosen = {p.strip() for p in (include or "cards,cloze,terms").split(",") if p.strip()}
        if not chosen <= EXPORT_INCLUDE:
            raise HTTPException(422, f"include must be a subset of {sorted(EXPORT_INCLUDE)}")
        return chosen

    def download(content: bytes | str, filename: str, media_type: str) -> Response:
        body = content.encode() if isinstance(content, str) else content
        return Response(body, media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.get("/api/sources/{source_id}/export")
    def export(source_id: str, format: str = "anki", include: str | None = None) -> Response:
        source = get_or_404(source_id)
        if not source.get("kit"):
            raise HTTPException(409, "This source has no study kit yet.")
        chosen = parse_include(include)
        if format == "anki":
            return download(exports.anki_package([source], chosen), exports.export_filename(source, "apkg"), "application/octet-stream")
        if format == "tsv":
            return download(exports.tsv_export(source, chosen), exports.export_filename(source, "txt"), "text/plain; charset=utf-8")
        if format == "csv":
            return download(exports.csv_export(source, chosen), exports.export_filename(source, "csv"), "text/csv; charset=utf-8")
        if format == "md":
            return download(exports.markdown_export(source), exports.export_filename(source, "md"), "text/markdown; charset=utf-8")
        raise HTTPException(422, "format must be anki, tsv, csv or md")

    @app.get("/api/export/anki")
    def export_all(include: str | None = None) -> Response:
        sources = done_sources(None)
        if not sources:
            raise HTTPException(409, "No finished study kits to export yet.")
        return download(exports.anki_package(sources, parse_include(include)), "rewind-library.apkg", "application/octet-stream")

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
