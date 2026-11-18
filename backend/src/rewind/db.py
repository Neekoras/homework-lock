"""SQLite storage. One row per source; transcript and study kit stored as JSON."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,              -- youtube | file
    title TEXT NOT NULL,
    url TEXT,                        -- YouTube URL
    youtube_id TEXT,
    media_path TEXT,                 -- local file path, for uploads
    media_type TEXT,                 -- audio | video
    status TEXT NOT NULL,            -- queued | running | done | error
    stage TEXT NOT NULL,             -- queued | fetching | transcribing | writing | checking | done
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    transcript_source TEXT,          -- captions | whisper
    duration REAL,
    blocks_json TEXT,
    kit_json TEXT,
    receipts_json TEXT,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
"""

_JSON_FIELDS = {"blocks_json": "blocks", "kit_json": "kit", "receipts_json": "receipts"}


class Database:
    def __init__(self, path: Path | str):
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    def create_source(self, *, kind: str, title: str, **fields: Any) -> dict:
        now = time.time()
        source_id = uuid.uuid4().hex[:12]
        row = {
            "id": source_id,
            "kind": kind,
            "title": title,
            "status": "queued",
            "stage": "queued",
            "progress": 0.0,
            "created_at": now,
            "updated_at": now,
            **fields,
        }
        cols = ", ".join(row)
        marks = ", ".join("?" for _ in row)
        with self._lock:
            self._conn.execute(f"INSERT INTO sources ({cols}) VALUES ({marks})", list(row.values()))
            self._conn.commit()
        return self.get_source(source_id)  # type: ignore[return-value]

    def update_source(self, source_id: str, **fields: Any) -> None:
        for column, key in _JSON_FIELDS.items():
            if key in fields:
                fields[column] = json.dumps(fields.pop(key))
        fields["updated_at"] = time.time()
        assignments = ", ".join(f"{k} = ?" for k in fields)
        with self._lock:
            self._conn.execute(f"UPDATE sources SET {assignments} WHERE id = ?", [*fields.values(), source_id])
            self._conn.commit()

    def get_source(self, source_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM sources WHERE id = ?", (source_id,)).fetchone()
        return _row_to_dict(row) if row else None

    def list_sources(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM sources ORDER BY created_at DESC").fetchall()
        return [_row_to_dict(r) for r in rows]

    def delete_source(self, source_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
            self._conn.commit()


def _row_to_dict(row: sqlite3.Row) -> dict:
    data = dict(row)
    for column, key in _JSON_FIELDS.items():
        raw = data.pop(column)
        data[key] = json.loads(raw) if raw else None
    return data
