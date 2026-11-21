"""HTTP API. The React UI talks to these endpoints."""

from __future__ import annotations

import json
import logging
import time
from datetime import date, datetime
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from . import chat as chat_mod
from . import exports, setcheck, srs
from .blocks import Block
from .canvas import CanvasError, CanvasService
from .config import Settings, load_settings
from .db import Database
from .documents import DOC_EXTS
from .explain import explain_feedback
from .ingest import IngestError, Transcriber, WhisperTranscriber, media_type_for, youtube_id
from .options import SETTINGS_KEY, GenerationOptions, load_user_settings
from .options import Settings as UserSettings
from .pipeline import Pipeline
from .plan import build_plan, local_date, plan_view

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
    notebook_id: str | None = None


class WebIn(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    options: GenerationOptions | None = None
    notebook_id: str | None = None


class TextIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=20, max_length=2_000_000)
    options: GenerationOptions | None = None
    notebook_id: str | None = None


class CanvasItemIn(BaseModel):
    """The Canvas test or quiz a prep notebook is for."""

    id: str = Field(min_length=1, max_length=80)
    due_at: str | None = Field(None, max_length=40)
    course: str | None = Field(None, max_length=200)
    course_id: str | None = Field(None, max_length=40)


class NotebookIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    canvas_course_id: str | None = Field(None, max_length=40)
    canvas_item: CanvasItemIn | None = None


class NotebookPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=120)
    # An ISO date-time for the test this notebook is for; an empty string clears it.
    due_at: str | None = Field(None, max_length=40)


class TaskDoneIn(BaseModel):
    done: bool


class CanvasConnectIn(BaseModel):
    url: str = Field(min_length=3, max_length=300)
    token: str = Field(min_length=1, max_length=400)


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=8000)
    # Let the chat search the web for what the notebook's sources don't cover.
    lookup: bool = False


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
    # What the study kit named this material; nicer than a file name or URL in lists.
    out["kit_title"] = (source.get("kit") or {}).get("title")
    out["has_media"] = bool(source.get("media_path")) and source.get("media_type") in ("audio", "video")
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
    canvas_transport: Any = None,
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
    canvas = CanvasService(db, canvas_transport)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        pipeline.resume_unfinished()
        yield
        pipeline.shutdown()

    app = FastAPI(title="Rewind", lifespan=lifespan)
    app.state.db = db
    app.state.canvas = canvas
    app.state.pipeline = pipeline

    def get_or_404(source_id: str) -> dict:
        source = db.get_source(source_id)
        if source is None:
            raise HTTPException(404, "Source not found.")
        return source

    def notebook_or_404(notebook_id: str) -> dict:
        notebook = db.get_notebook(notebook_id)
        if notebook is None:
            raise HTTPException(404, "Notebook not found.")
        return notebook

    def resolve_notebook(notebook_id: str | None) -> str:
        """The notebook a new source goes into: the one named, else the most recent, else a new one."""
        if notebook_id:
            return notebook_or_404(notebook_id)["id"]
        existing = db.list_notebooks()
        return existing[0]["id"] if existing else db.create_notebook("My lectures")["id"]

    def public_notebook(notebook: dict, sources: list[dict] | None = None) -> dict:
        sources = db.list_sources(notebook["id"]) if sources is None else sources
        done = [s for s in sources if s["status"] == "done" and s.get("kit")]
        counts = srs.build_queue(db, done, load_user_settings(db).study)["counts"]
        return {
            **notebook,
            "source_count": len(sources),
            "kinds": sorted({s["kind"] for s in sources}),
            "busy": any(s["status"] in ("queued", "running") for s in sources),
            "review_today": counts["due"] + counts["new"],
        }

    @app.get("/api/notebooks")
    def list_notebooks() -> list[dict]:
        return [public_notebook(n) for n in db.list_notebooks()]

    @app.post("/api/notebooks", status_code=201)
    def create_notebook(body: NotebookIn) -> dict:
        if body.canvas_item:  # one prep notebook per Canvas test: reuse it if it exists
            for existing in db.list_notebooks():
                if existing.get("canvas_item_id") == body.canvas_item.id:
                    return public_notebook(existing)
            item = body.canvas_item
            created = db.create_notebook(body.title.strip(), None, item.id, item.due_at, item.course)
            return public_notebook(created, [])
        if body.canvas_course_id:  # one notebook per Canvas course: reuse it if it exists
            for existing in db.list_notebooks():
                if existing.get("canvas_course_id") == body.canvas_course_id:
                    return public_notebook(existing)
        return public_notebook(db.create_notebook(body.title.strip(), body.canvas_course_id), [])

    # -- Canvas --------------------------------------------------------------------

    @app.get("/api/canvas")
    def canvas_status() -> dict:
        return canvas.status()

    @app.post("/api/canvas/connect")
    def canvas_connect(body: CanvasConnectIn) -> dict:
        try:
            return canvas.connect(body.url, body.token)
        except CanvasError as exc:
            raise HTTPException(422, str(exc)) from exc

    @app.delete("/api/canvas", status_code=204)
    def canvas_disconnect() -> None:
        canvas.disconnect()

    @app.get("/api/canvas/dashboard")
    def canvas_dashboard(refresh: bool = False) -> dict:
        if not canvas.status()["connected"]:
            raise HTTPException(409, "Canvas isn't connected.")
        try:
            data = canvas.dashboard(refresh=refresh)
        except CanvasError as exc:
            raise HTTPException(502, str(exc)) from exc
        notebooks = db.list_notebooks()
        by_course = {n["canvas_course_id"]: n["id"] for n in notebooks if n.get("canvas_course_id")}
        by_item = {n["canvas_item_id"]: n["id"] for n in notebooks if n.get("canvas_item_id")}
        return {
            **data,
            "courses": [{**c, "notebook_id": by_course.get(c["id"])} for c in data["courses"]],
            "items": [
                {**i, "notebook_id": by_course.get(i["course_id"]), "prep_notebook_id": by_item.get(i["id"])}
                for i in data["items"]
            ],
        }

    @app.get("/api/notebooks/{notebook_id}")
    def get_notebook(notebook_id: str) -> dict:
        notebook = notebook_or_404(notebook_id)
        sources = db.list_sources(notebook_id)
        letters = {e["source"]["id"]: e["letter"] for e in chat_mod.chat_sources(sources)}
        out = public_notebook(notebook, sources)
        out["sources"] = [{**public_source(s), "letter": letters.get(s["id"])} for s in sources]
        out["sets"] = [set_summary(x) for x in db.list_study_sets(notebook_id)]
        return out

    # -- study sets made in chat ---------------------------------------------------

    def set_summary(study_set: dict) -> dict:
        statuses = [(i.get("check") or {}).get("status") for i in study_set["items"]]
        return {k: study_set[k] for k in ("id", "notebook_id", "kind", "title", "created_at")} | {
            "count": len(statuses),
            "ok": statuses.count("ok"),
            "flagged": statuses.count("flagged"),
        }

    def set_or_404(set_id: str) -> dict:
        study_set = db.get_study_set(set_id)
        if study_set is None:
            raise HTTPException(404, "Study set not found.")
        return study_set

    def set_refs(study_set: dict) -> dict:
        """Where each cited passage is, keyed "source_id:block_id", so the UI and exports can link to it."""
        sources: dict[str, dict | None] = {}
        refs: dict[str, dict] = {}
        for item in study_set["items"]:
            for cite in item.get("cites", []):
                sid = cite["source_id"]
                if sid not in sources:
                    sources[sid] = db.get_source(sid)
                source = sources[sid]
                block = next((b for b in (source or {}).get("blocks") or [] if b["id"] == cite["block_id"]), None)
                if source and block:
                    refs[f"{sid}:{cite['block_id']}"] = {
                        **block,
                        "source_id": sid,
                        "source_title": (source.get("kit") or {}).get("title") or source["title"],
                        "youtube_id": source.get("youtube_id"),
                    }
        return refs

    @app.get("/api/sets/{set_id}")
    def get_set(set_id: str) -> dict:
        study_set = set_or_404(set_id)
        notebook = db.get_notebook(study_set["notebook_id"])
        return {**study_set, "refs": set_refs(study_set), "notebook_title": notebook["title"] if notebook else None}

    @app.delete("/api/sets/{set_id}/items/{index}")
    def delete_set_item(set_id: str, index: int) -> dict:
        """Remove one card or question the student decided is wrong."""
        study_set = set_or_404(set_id)
        if not 0 <= index < len(study_set["items"]):
            raise HTTPException(404, "Item not found.")
        if len(study_set["items"]) == 1:
            raise HTTPException(409, "That's the last item. Delete the whole set instead.")
        items = study_set["items"][:index] + study_set["items"][index + 1 :]
        db.update_study_set_items(set_id, items)
        return get_set(set_id)

    @app.delete("/api/sets/{set_id}", status_code=204)
    def delete_set(set_id: str) -> None:
        set_or_404(set_id)
        db.delete_study_set(set_id)

    @app.get("/api/sets/{set_id}/export")
    def export_set(set_id: str, format: str = "anki") -> Response:
        study_set = set_or_404(set_id)
        refs = set_refs(study_set)
        name = exports._slug(study_set["title"])
        if format == "anki":
            return download(exports.set_anki_package(study_set, refs), f"{name}.apkg", "application/octet-stream")
        if format == "tsv":
            return download(exports.set_tsv(study_set), f"{name}.txt", "text/plain; charset=utf-8")
        if format == "csv":
            return download(exports.set_csv(study_set, refs), f"{name}.csv", "text/csv; charset=utf-8")
        raise HTTPException(422, "format must be anki, tsv or csv")

    @app.patch("/api/notebooks/{notebook_id}")
    def update_notebook(notebook_id: str, body: NotebookPatch) -> dict:
        notebook_or_404(notebook_id)
        if body.title:
            db.rename_notebook(notebook_id, body.title.strip())
        if body.due_at is not None:
            due = body.due_at.strip() or None
            if due:
                try:
                    datetime.fromisoformat(due.replace("Z", "+00:00"))
                except ValueError as exc:
                    raise HTTPException(422, "That isn't a date and time.") from exc
            db.set_notebook_due(notebook_id, due)
        return public_notebook(db.get_notebook(notebook_id))

    # -- study plan ----------------------------------------------------------------

    def plan_sources(notebook_id: str) -> list[dict]:
        sources = sorted(db.list_sources(notebook_id), key=lambda s: s["created_at"])
        return [{"id": s["id"], "title": (s.get("kit") or {}).get("title") or s["title"], "status": s["status"]} for s in sources]

    def ensure_plan(notebook: dict, rebuild: bool = False) -> dict | None:
        """The stored plan, building it the first time. Rebuilding keeps what was already ticked off."""
        if not notebook.get("due_at"):
            return None
        plan = db.get_plan(notebook["id"])
        if plan is None or rebuild:
            tasks = build_plan(notebook["due_at"], plan_sources(notebook["id"]), date.today())
            kept = [t for t in (plan or {}).get("done", []) if t in {x["id"] for x in tasks}]
            plan = {"tasks": tasks, "done": kept, "built_at": time.time()}
            db.save_plan(notebook["id"], plan)
        return plan

    @app.get("/api/notebooks/{notebook_id}/plan")
    def get_plan(notebook_id: str) -> dict:
        plan = ensure_plan(notebook_or_404(notebook_id))
        if plan is None:
            raise HTTPException(409, "Set a test date to get a study plan.")
        return plan_view(plan, date.today())

    @app.post("/api/notebooks/{notebook_id}/plan/rebuild")
    def rebuild_plan(notebook_id: str) -> dict:
        plan = ensure_plan(notebook_or_404(notebook_id), rebuild=True)
        if plan is None:
            raise HTTPException(409, "Set a test date to get a study plan.")
        return plan_view(plan, date.today())

    @app.post("/api/notebooks/{notebook_id}/plan/tasks/{task_id}")
    def set_task_done(notebook_id: str, task_id: str, body: TaskDoneIn) -> dict:
        plan = ensure_plan(notebook_or_404(notebook_id))
        if plan is None or task_id not in {t["id"] for t in plan["tasks"]}:
            raise HTTPException(404, "Task not found.")
        done = [t for t in plan.get("done", []) if t != task_id] + ([task_id] if body.done else [])
        plan["done"] = done
        db.save_plan(notebook_id, plan)
        return plan_view(plan, date.today())

    @app.get("/api/plan/today")
    def plan_today() -> list[dict]:
        """What to do today across every test: each notebook's next few open tasks."""
        out = []
        for notebook in db.list_notebooks():
            plan = ensure_plan(notebook)
            if plan is None or local_date(notebook["due_at"]) < date.today():
                continue  # no test date, or the test has already happened
            view = plan_view(plan, date.today())
            wanted = set(view["today_ids"])
            for task in view["tasks"]:
                if task["id"] in wanted:
                    out.append({**task, "notebook_id": notebook["id"], "notebook_title": notebook["title"], "due_at": notebook["due_at"]})
        out.sort(key=lambda t: (t["due_at"], t["day"]))
        return out

    @app.delete("/api/notebooks/{notebook_id}", status_code=204)
    def delete_notebook(notebook_id: str) -> None:
        notebook_or_404(notebook_id)
        sources = db.list_sources(notebook_id)
        if any(s["status"] == "running" for s in sources):
            raise HTTPException(409, "Wait for processing to finish before deleting this notebook.")
        for source in sources:
            if source.get("media_path"):
                Path(source["media_path"]).unlink(missing_ok=True)
            db.delete_source(source["id"])
        db.delete_notebook(notebook_id)

    # -- notebook chat -----------------------------------------------------------

    def chat_payload(notebook_id: str) -> dict:
        entries = chat_mod.chat_sources(db.list_sources(notebook_id))
        return {
            "messages": db.get_chat(notebook_id),
            "sets": {x["id"]: set_summary(x) for x in db.list_study_sets(notebook_id)},
            # What the UI needs to turn [A:S12] into a link: where each cited block is.
            "sources": {
                e["letter"]: {
                    "id": e["source"]["id"],
                    "title": (e["source"].get("kit") or {}).get("title") or e["source"]["title"],
                    "kind": e["source"]["kind"],
                    "youtube_id": e["source"].get("youtube_id"),
                    "blocks": {
                        b["id"]: {"start": b["start"], "page": b.get("page"), "is_document": b.get("is_document", False), "text": b["text"][:280]}
                        for b in e["source"]["blocks"]
                    },
                }
                for e in entries
            },
        }

    @app.get("/api/notebooks/{notebook_id}/chat")
    def get_chat(notebook_id: str) -> dict:
        notebook_or_404(notebook_id)
        return chat_payload(notebook_id)

    @app.delete("/api/notebooks/{notebook_id}/chat", status_code=204)
    def clear_chat(notebook_id: str) -> None:
        notebook_or_404(notebook_id)
        db.save_chat(notebook_id, [])

    @app.post("/api/notebooks/{notebook_id}/chat")
    def post_chat(notebook_id: str, body: ChatIn) -> StreamingResponse:
        notebook_or_404(notebook_id)
        entries = chat_mod.chat_sources(db.list_sources(notebook_id))
        if not entries and not body.lookup:
            raise HTTPException(409, "Add a source to this notebook before asking questions, or turn on web lookup.")
        history = db.get_chat(notebook_id) + [{"role": "user", "content": body.message.strip()}]

        def generate():
            answer = ""
            try:
                titles = {x["id"]: x["title"] for x in db.list_study_sets(notebook_id)}
                save = lambda kind, title, items: db.create_study_set(notebook_id, kind, title, items)  # noqa: E731
                # Passages by "source_id:block_id", so the check can read what each item cites.
                refs = {f"{e['source']['id']}:{b['id']}": b for e in entries for b in e["source"]["blocks"]}
                check = lambda kind, items: setcheck.check_items(client, settings.chat_model, kind, items, refs)  # noqa: E731
                for piece in chat_mod.stream_answer(
                    client, settings.chat_model, settings.chat_effort, entries, history, save, titles, body.lookup, check
                ):
                    answer += piece
                    yield piece
            except Exception:  # noqa: BLE001 - the stream has started, so report in-band
                logging.getLogger("rewind").exception("chat failed")
                note = "\n\n[Couldn't finish this answer. Check the API key and connection, then ask again.]"
                answer += note
                yield note
            answer = chat_mod.WORKING_MARKER.sub("\n\n", answer)  # progress notes aren't part of the saved answer
            if answer.strip():
                db.save_chat(notebook_id, history + [{"role": "assistant", "content": answer}])
                db.touch_notebook(notebook_id)

        return StreamingResponse(generate(), media_type="text/plain; charset=utf-8")

    @app.get("/api/notebooks/{notebook_id}/export/anki")
    def export_notebook(notebook_id: str, include: str | None = None) -> Response:
        notebook = notebook_or_404(notebook_id)
        sources = [s for s in db.list_sources(notebook_id) if s["status"] == "done" and s.get("kit")]
        if not sources:
            raise HTTPException(409, "No finished study kits in this notebook yet.")
        name = exports._slug(notebook["title"]) + ".apkg"
        return download(exports.anki_package(sources, parse_include(include)), name, "application/octet-stream")

    # -- sources -----------------------------------------------------------------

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
            notebook_id=resolve_notebook(body.notebook_id),
        )
        pipeline.submit(source["id"])
        return public_source(source)

    @app.post("/api/sources/web", status_code=201)
    def add_web(body: WebIn) -> dict:
        url = body.url.strip()
        if youtube_id(url):
            return add_youtube(YouTubeIn(url=url, options=body.options, notebook_id=body.notebook_id))
        if not url.lower().startswith(("http://", "https://")):
            raise HTTPException(422, "Enter a full web address starting with http:// or https://.")
        source = db.create_source(
            kind="web",
            title=url[:200],
            url=url,
            media_type="document",
            options=body.options.model_dump() if body.options else None,
            notebook_id=resolve_notebook(body.notebook_id),
        )
        pipeline.submit(source["id"])
        return public_source(source)

    @app.post("/api/sources/text", status_code=201)
    def add_text(body: TextIn) -> dict:
        source = db.create_source(
            kind="text",
            title=body.title.strip(),
            media_type="document",
            options=body.options.model_dump() if body.options else None,
            notebook_id=resolve_notebook(body.notebook_id),
        )
        dest = settings.media_dir / f"{source['id']}.txt"
        dest.write_text(body.text, encoding="utf-8")
        db.update_source(source["id"], media_path=str(dest))
        pipeline.submit(source["id"])
        return public_source(db.get_source(source["id"]))

    @app.post("/api/sources/file", status_code=201)
    def add_file(
        file: UploadFile = File(...),
        title: str | None = Form(None),
        options: str | None = Form(None),
        notebook_id: str | None = Form(None),
    ) -> dict:
        filename = file.filename or "upload"
        ext = Path(filename).suffix.lower()
        is_doc = ext in DOC_EXTS
        try:
            media_type = "document" if is_doc else media_type_for(filename)
            parsed_options = GenerationOptions(**json.loads(options)).model_dump() if options else None
        except IngestError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (ValueError, ValidationError) as exc:
            raise HTTPException(422, "Invalid options.") from exc
        kind = "pdf" if ext == ".pdf" else "text" if is_doc else "file"
        source = db.create_source(
            kind=kind,
            title=(title or Path(filename).stem)[:200],
            media_type=media_type,
            options=parsed_options,
            notebook_id=resolve_notebook(notebook_id),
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

    def done_sources(ids: list[str] | None, notebook_id: str | None = None) -> list[dict]:
        sources = [s for s in db.list_sources(notebook_id) if s["status"] == "done" and s.get("kit")]
        if ids:
            sources = [s for s in sources if s["id"] in set(ids)]
        return sources

    @app.get("/api/review")
    def review_queue(source: list[str] | None = Query(None), notebook: str | None = None) -> dict:
        return srs.build_queue(db, done_sources(source, notebook), load_user_settings(db).study)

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
