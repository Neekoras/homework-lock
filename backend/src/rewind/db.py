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
    kind TEXT NOT NULL,              -- youtube | file | pdf | text | web
    title TEXT NOT NULL,
    url TEXT,                        -- YouTube URL
    youtube_id TEXT,
    media_path TEXT,                 -- local file path, for uploads
    media_type TEXT,                 -- audio | video | document
    status TEXT NOT NULL,            -- queued | running | done | error
    stage TEXT NOT NULL,             -- queued | fetching | transcribing | reading | writing | checking | done
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    transcript_source TEXT,          -- captions | whisper
    duration REAL,
    blocks_json TEXT,
    kit_json TEXT,
    receipts_json TEXT,
    options_json TEXT,               -- generation options this kit was written with
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS notebooks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

-- One saved conversation per notebook.
CREATE TABLE IF NOT EXISTS chats (
    notebook_id TEXT PRIMARY KEY,
    messages_json TEXT NOT NULL
);

-- Flashcard decks and practice tests the student asked the chat to make.
CREATE TABLE IF NOT EXISTS study_sets (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL,
    kind TEXT NOT NULL,              -- flashcards | test
    title TEXT NOT NULL,
    items_json TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

-- Spaced-repetition state, one row per card that has been reviewed at least once.
CREATE TABLE IF NOT EXISTS cards (
    key TEXT PRIMARY KEY,            -- {source_id}:{kind}:{index}
    source_id TEXT NOT NULL,
    fsrs_json TEXT NOT NULL,
    due REAL NOT NULL,               -- unix seconds
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    first_review REAL NOT NULL,
    last_review REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_source ON cards(source_id);
"""

# Columns added after the first release; created on old databases at startup.
MIGRATIONS = [
    ("sources", "options_json", "TEXT"),
    ("sources", "notebook_id", "TEXT"),
    ("notebooks", "canvas_course_id", "TEXT"),  # the Canvas course this notebook is for, if any
    # A notebook made to prepare for one Canvas test or quiz:
    ("notebooks", "canvas_item_id", "TEXT"),
    ("notebooks", "due_at", "TEXT"),
    ("notebooks", "course_name", "TEXT"),
    ("notebooks", "plan_json", "TEXT"),  # the study plan for this notebook's test: tasks plus which are done
]

_JSON_FIELDS = {"blocks_json": "blocks", "kit_json": "kit", "receipts_json": "receipts", "options_json": "options"}


class Database:
    def __init__(self, path: Path | str):
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            for table, column, kind in MIGRATIONS:
                existing = {r[1] for r in self._conn.execute(f"PRAGMA table_info({table})")}
                if column not in existing:
                    self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
            self._conn.commit()
        self._adopt_orphan_sources()

    def _adopt_orphan_sources(self) -> None:
        """Sources from before notebooks existed go into a first notebook."""
        with self._lock:
            orphans = self._conn.execute("SELECT COUNT(*) FROM sources WHERE notebook_id IS NULL").fetchone()[0]
        if orphans:
            notebook = self.create_notebook("My lectures")
            with self._lock:
                self._conn.execute("UPDATE sources SET notebook_id = ? WHERE notebook_id IS NULL", (notebook["id"],))
                self._conn.commit()

    # -- notebooks ---------------------------------------------------------------

    def create_notebook(
        self,
        title: str,
        canvas_course_id: str | None = None,
        canvas_item_id: str | None = None,
        due_at: str | None = None,
        course_name: str | None = None,
    ) -> dict:
        now = time.time()
        notebook = {
            "id": uuid.uuid4().hex[:12],
            "title": title,
            "created_at": now,
            "updated_at": now,
            "canvas_course_id": canvas_course_id,
            "canvas_item_id": canvas_item_id,
            "due_at": due_at,
            "course_name": course_name,
        }
        with self._lock:
            self._conn.execute(
                "INSERT INTO notebooks (id, title, created_at, updated_at, canvas_course_id, canvas_item_id, due_at, course_name) "
                "VALUES (:id, :title, :created_at, :updated_at, :canvas_course_id, :canvas_item_id, :due_at, :course_name)",
                notebook,
            )
            self._conn.commit()
        return notebook

    @staticmethod
    def _notebook_row(row: sqlite3.Row) -> dict:
        data = dict(row)
        data["has_plan"] = bool(data.pop("plan_json", None))
        return data

    def get_notebook(self, notebook_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM notebooks WHERE id = ?", (notebook_id,)).fetchone()
        return self._notebook_row(row) if row else None

    def list_notebooks(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM notebooks ORDER BY updated_at DESC").fetchall()
        return [self._notebook_row(r) for r in rows]

    def rename_notebook(self, notebook_id: str, title: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE notebooks SET title = ?, updated_at = ? WHERE id = ?", (title, time.time(), notebook_id))
            self._conn.commit()

    def set_notebook_due(self, notebook_id: str, due_at: str | None) -> None:
        with self._lock:
            # A new date means a new plan; the old one no longer fits.
            self._conn.execute(
                "UPDATE notebooks SET due_at = ?, plan_json = NULL, updated_at = ? WHERE id = ?",
                (due_at, time.time(), notebook_id),
            )
            self._conn.commit()

    def get_plan(self, notebook_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT plan_json FROM notebooks WHERE id = ?", (notebook_id,)).fetchone()
        return json.loads(row[0]) if row and row[0] else None

    def save_plan(self, notebook_id: str, plan: dict | None) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE notebooks SET plan_json = ? WHERE id = ?", (json.dumps(plan) if plan else None, notebook_id)
            )
            self._conn.commit()

    def touch_notebook(self, notebook_id: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE notebooks SET updated_at = ? WHERE id = ?", (time.time(), notebook_id))
            self._conn.commit()

    def delete_notebook(self, notebook_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM notebooks WHERE id = ?", (notebook_id,))
            self._conn.execute("DELETE FROM chats WHERE notebook_id = ?", (notebook_id,))
            self._conn.execute("DELETE FROM study_sets WHERE notebook_id = ?", (notebook_id,))
            self._conn.commit()

    # -- study sets made in chat -------------------------------------------------

    def create_study_set(self, notebook_id: str, kind: str, title: str, items: list[dict]) -> dict:
        row = {
            "id": uuid.uuid4().hex[:12],
            "notebook_id": notebook_id,
            "kind": kind,
            "title": title,
            "items_json": json.dumps(items),
            "created_at": time.time(),
        }
        with self._lock:
            self._conn.execute(
                "INSERT INTO study_sets VALUES (:id, :notebook_id, :kind, :title, :items_json, :created_at)", row
            )
            self._conn.commit()
        return self.get_study_set(row["id"])  # type: ignore[return-value]

    @staticmethod
    def _set_row(row: sqlite3.Row) -> dict:
        data = dict(row)
        data["items"] = json.loads(data.pop("items_json"))
        return data

    def get_study_set(self, set_id: str) -> dict | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM study_sets WHERE id = ?", (set_id,)).fetchone()
        return self._set_row(row) if row else None

    def list_study_sets(self, notebook_id: str) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM study_sets WHERE notebook_id = ? ORDER BY created_at DESC", (notebook_id,)
            ).fetchall()
        return [self._set_row(r) for r in rows]

    def update_study_set_items(self, set_id: str, items: list[dict]) -> None:
        with self._lock:
            self._conn.execute("UPDATE study_sets SET items_json = ? WHERE id = ?", (json.dumps(items), set_id))
            self._conn.commit()

    def delete_study_set(self, set_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM study_sets WHERE id = ?", (set_id,))
            self._conn.commit()

    def get_chat(self, notebook_id: str) -> list[dict]:
        with self._lock:
            row = self._conn.execute("SELECT messages_json FROM chats WHERE notebook_id = ?", (notebook_id,)).fetchone()
        return json.loads(row[0]) if row else []

    def save_chat(self, notebook_id: str, messages: list[dict]) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO chats (notebook_id, messages_json) VALUES (?, ?) "
                "ON CONFLICT(notebook_id) DO UPDATE SET messages_json = excluded.messages_json",
                (notebook_id, json.dumps(messages)),
            )
            self._conn.commit()

    # -- sources -----------------------------------------------------------------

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
        for column, key in _JSON_FIELDS.items():
            if key in row:
                value = row.pop(key)
                row[column] = json.dumps(value) if value is not None else None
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

    def list_sources(self, notebook_id: str | None = None) -> list[dict]:
        query, args = "SELECT * FROM sources", ()
        if notebook_id:
            query, args = query + " WHERE notebook_id = ?", (notebook_id,)
        with self._lock:
            rows = self._conn.execute(query + " ORDER BY created_at DESC", args).fetchall()
        return [_row_to_dict(r) for r in rows]

    def delete_source(self, source_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM sources WHERE id = ?", (source_id,))
            self._conn.execute("DELETE FROM cards WHERE source_id = ?", (source_id,))
            self._conn.commit()

    # -- settings --------------------------------------------------------------

    def get_setting(self, key: str) -> Any:
        with self._lock:
            row = self._conn.execute("SELECT value_json FROM settings WHERE key = ?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def set_setting(self, key: str, value: Any) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO settings (key, value_json) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                (key, json.dumps(value)),
            )
            self._conn.commit()

    # -- spaced repetition -----------------------------------------------------

    def card_states(self, source_ids: list[str]) -> dict[str, dict]:
        if not source_ids:
            return {}
        marks = ", ".join("?" for _ in source_ids)
        with self._lock:
            rows = self._conn.execute(f"SELECT * FROM cards WHERE source_id IN ({marks})", source_ids).fetchall()
        return {r["key"]: dict(r) for r in rows}

    def save_card_state(self, key: str, source_id: str, fsrs_json: str, due: float, lapsed: bool, now: float) -> None:
        with self._lock:
            self._conn.execute(
                """INSERT INTO cards (key, source_id, fsrs_json, due, reps, lapses, first_review, last_review)
                   VALUES (?, ?, ?, ?, 1, ?, ?, ?)
                   ON CONFLICT(key) DO UPDATE SET fsrs_json = excluded.fsrs_json, due = excluded.due,
                     reps = reps + 1, lapses = lapses + excluded.lapses, last_review = excluded.last_review""",
                (key, source_id, fsrs_json, due, int(lapsed), now, now),
            )
            self._conn.commit()

    def count_introduced_since(self, since: float) -> int:
        with self._lock:
            return self._conn.execute("SELECT COUNT(*) FROM cards WHERE first_review >= ?", (since,)).fetchone()[0]

    def reset_cards(self, source_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM cards WHERE source_id = ?", (source_id,))
            self._conn.commit()


def _row_to_dict(row: sqlite3.Row) -> dict:
    data = dict(row)
    for column, key in _JSON_FIELDS.items():
        raw = data.pop(column)
        data[key] = json.loads(raw) if raw else None
    return data
