"""The processing pipeline: ingest -> blocks -> study kit -> receipts.

Jobs run one at a time on a background worker (Whisper uses all CPU cores, so
running two transcriptions at once only makes both slower). Progress is written
to the database, and the UI polls it.
"""

from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import anthropic

from .blocks import Block, merge_into_blocks
from .config import Settings
from .db import Database
from .documents import fetch_web_page, read_file, read_text
from .ingest import IngestError, Transcriber, ingest_youtube
from .kit import GenerationError, generate_kit
from .options import GenerationOptions, load_user_settings
from .receipts import check_receipts

log = logging.getLogger("rewind")


class Pipeline:
    def __init__(self, db: Database, settings: Settings, transcriber: Transcriber, client: Any):
        self.db = db
        self.settings = settings
        self.transcriber = transcriber
        self.client = client
        self._pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="rewind-job")

    def submit(self, source_id: str):
        return self._pool.submit(self.process, source_id)

    def resume_unfinished(self) -> None:
        """Re-queue jobs that were cut off by a restart."""
        for source in self.db.list_sources():
            if source["status"] in ("queued", "running"):
                self.db.update_source(source["id"], status="queued", stage="queued", progress=0.0)
                self.submit(source["id"])

    def shutdown(self) -> None:
        self._pool.shutdown(wait=False, cancel_futures=True)

    # -- one job -----------------------------------------------------------

    def process(self, source_id: str) -> None:
        source = self.db.get_source(source_id)
        if source is None:
            return
        self.db.update_source(source_id, status="running", error=None)
        progress = _ProgressWriter(self.db, source_id)
        try:
            blocks = [Block(**b) for b in source["blocks"]] if source.get("blocks") else None
            if blocks is None:
                blocks = self._transcribe(source, progress)
            self._write_kit(source_id, blocks, progress)
        except (IngestError, GenerationError) as exc:
            self._fail(source_id, str(exc))
        except anthropic.AuthenticationError:
            self._fail(source_id, "Claude rejected the API key. Set ANTHROPIC_API_KEY and retry.")
        except anthropic.RateLimitError:
            self._fail(source_id, "Claude's rate limit was hit. Wait a minute and retry.")
        except anthropic.APIStatusError as exc:
            self._fail(source_id, f"Claude returned an error ({exc.status_code}). Retry in a moment.")
        except anthropic.APIConnectionError:
            self._fail(source_id, "Couldn't reach Claude. Check your internet connection and retry.")
        except Exception:  # noqa: BLE001 - last resort so a job never hangs in "running"
            log.exception("job %s failed", source_id)
            self._fail(source_id, "Something went wrong while processing. See the server log for details.")

    def _read_document(self, source: dict, progress: "_ProgressWriter") -> list[Block]:
        sid = source["id"]
        progress.stage("reading")
        if source["kind"] == "web":
            title, blocks = fetch_web_page(source["url"])
            self.db.update_source(sid, title=title)
        elif source["kind"] == "text":
            blocks = read_text(Path(source["media_path"]).read_text(encoding="utf-8"))
        else:
            blocks = read_file(Path(source["media_path"]))
        self.db.update_source(sid, blocks=[b.to_dict() for b in blocks], transcript_source="document")
        return blocks

    def _transcribe(self, source: dict, progress: "_ProgressWriter") -> list[Block]:
        sid = source["id"]
        if source["kind"] in ("pdf", "text", "web"):
            return self._read_document(source, progress)
        if source["kind"] == "youtube":
            progress.stage("fetching")
            result = ingest_youtube(
                source["url"],
                self.settings.media_dir,
                self.transcriber,
                on_stage=progress.stage,
                on_progress=progress.update,
            )
            cues, duration, transcript_source = result.cues, result.duration, result.transcript_source
            self.db.update_source(sid, title=result.title)
        else:
            progress.stage("transcribing")
            cues, duration = self.transcriber.transcribe(Path(source["media_path"]), progress.update)
            transcript_source = "whisper"

        blocks = merge_into_blocks(cues, self.settings.block_seconds)
        if not blocks:
            raise IngestError("The transcript came out empty.")
        self.db.update_source(
            sid,
            blocks=[b.to_dict() for b in blocks],
            duration=duration or blocks[-1].end,
            transcript_source=transcript_source,
        )
        return blocks

    def _write_kit(self, source_id: str, blocks: list[Block], progress: "_ProgressWriter") -> None:
        source = self.db.get_source(source_id)
        progress.stage("writing")
        s = self.settings
        options = (
            GenerationOptions(**source["options"])
            if source.get("options")
            else load_user_settings(self.db).generation
        )
        kit = generate_kit(self.client, s.model, s.generate_effort, source["title"], blocks, options)
        progress.stage("checking")
        receipts = check_receipts(self.client, s.model, s.verify_effort, kit, blocks)
        # Card indexes change with a new kit, so old review history no longer applies.
        self.db.reset_cards(source_id)
        self.db.update_source(
            source_id,
            kit=kit,
            receipts=receipts,
            options=options.model_dump(),
            status="done",
            stage="done",
            progress=1.0,
        )

    def _fail(self, source_id: str, message: str) -> None:
        self.db.update_source(source_id, status="error", error=message)


class _ProgressWriter:
    """Writes stage and progress to the DB, throttled so Whisper doesn't hammer SQLite."""

    def __init__(self, db: Database, source_id: str, interval: float = 0.5):
        self.db = db
        self.source_id = source_id
        self.interval = interval
        self._last = 0.0

    def stage(self, name: str) -> None:
        self.db.update_source(self.source_id, stage=name, progress=0.0)
        self._last = time.monotonic()

    def update(self, fraction: float) -> None:
        now = time.monotonic()
        if now - self._last >= self.interval or fraction >= 1.0:
            self.db.update_source(self.source_id, progress=round(fraction, 4))
            self._last = now
