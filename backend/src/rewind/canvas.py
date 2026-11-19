"""Canvas LMS connection: who the student is, their courses, and what's due.

Students connect with their school's Canvas address and a personal access
token (Canvas: Account > Settings > New Access Token). The token is stored only
in the local database and is never sent back to the browser. Signing in "with
Canvas" (OAuth) needs a developer key issued by each school's admin, so it
isn't an option for an app a student runs themselves.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

SETTINGS_KEY = "canvas"
CACHE_SECONDS = 300
# Planner item types worth showing as work to do.
WORK_TYPES = {"assignment", "quiz", "discussion_topic", "planner_note", "wiki_page", "calendar_event"}
TYPE_LABELS = {
    "assignment": "Assignment",
    "quiz": "Quiz",
    "discussion_topic": "Discussion",
    "planner_note": "To-do",
    "wiki_page": "Page",
    "calendar_event": "Event",
}


# Graded work that students prepare for, as opposed to homework they complete.
_TEST_WORDS = re.compile(r"\b(test|exam|quiz|midterm|final|assessment|frq|unit\s+\d+\s+(test|exam))\b", re.I)


def is_test(kind: str | None, title: str) -> bool:
    return kind == "quiz" or bool(_TEST_WORDS.search(title or ""))


class CanvasError(Exception):
    """A problem the student can act on (bad address, bad token, Canvas down)."""


def normalize_base_url(raw: str) -> str:
    """Accept whatever the student pastes ("school.instructure.com", a login link, a course page) and keep the site."""
    raw = raw.strip()
    if not raw:
        raise CanvasError("Enter your school's Canvas address, like school.instructure.com.")
    if not re.match(r"^https?://", raw, re.I):
        raw = "https://" + raw
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    if not host or "." not in host and host != "localhost":
        raise CanvasError("That doesn't look like a web address. It should look like school.instructure.com.")
    local = host in ("localhost", "127.0.0.1")
    if parsed.scheme != "https" and not local:
        raise CanvasError("Canvas addresses must start with https://.")
    port = f":{parsed.port}" if parsed.port else ""
    return f"{parsed.scheme}://{host}{port}"


class CanvasClient:
    def __init__(self, base_url: str, token: str, transport: httpx.BaseTransport | None = None):
        self.base_url = base_url
        self._http = httpx.Client(
            base_url=base_url,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            timeout=15,
            transport=transport,
            follow_redirects=False,
        )

    def _get(self, path: str, params: dict | None = None) -> Any:
        try:
            response = self._http.get(path, params=params)
        except httpx.HTTPError as exc:
            raise CanvasError("Couldn't reach Canvas. Check the address and your connection.") from exc
        if response.status_code == 401:
            raise CanvasError("Canvas didn't accept that access token. Make a new one in Canvas and try again.")
        if response.status_code in (301, 302, 303, 307, 308, 404):
            raise CanvasError("That address doesn't look like a Canvas site. Use the address you see when you open Canvas.")
        if response.status_code >= 400:
            raise CanvasError(f"Canvas returned an error ({response.status_code}). Try again in a moment.")
        try:
            return response.json()
        except ValueError as exc:
            raise CanvasError("That address doesn't look like a Canvas site.") from exc

    def profile(self) -> dict:
        me = self._get("/api/v1/users/self")
        if not isinstance(me, dict) or "id" not in me:
            raise CanvasError("That address doesn't look like a Canvas site.")
        return {
            "id": str(me["id"]),
            "name": me.get("name") or "",
            "short_name": me.get("short_name") or me.get("name") or "",
            "avatar_url": me.get("avatar_url"),
        }

    def courses(self) -> list[dict]:
        data = self._get("/api/v1/courses", {"enrollment_state": "active", "per_page": 100})
        return [
            {"id": str(c["id"]), "name": c.get("name") or c.get("course_code") or "Course", "code": c.get("course_code")}
            for c in data
            if isinstance(c, dict) and c.get("name")
        ]

    def planner_items(self, start: datetime, end: datetime) -> list[dict]:
        data = self._get(
            "/api/v1/planner/items",
            {"start_date": start.isoformat(), "end_date": end.isoformat(), "per_page": 100},
        )
        return [normalize_item(i, self.base_url) for i in data if isinstance(i, dict) and i.get("plannable_type") in WORK_TYPES]


def normalize_item(item: dict, base_url: str) -> dict:
    plannable = item.get("plannable") or {}
    submission = item.get("submissions") if isinstance(item.get("submissions"), dict) else {}
    override = item.get("planner_override") or {}
    if submission.get("submitted") or submission.get("graded") or submission.get("excused") or override.get("marked_complete"):
        status = "done"
    elif submission.get("missing"):
        status = "missing"
    else:
        status = "todo"
    url = item.get("html_url") or ""
    if url.startswith("/"):
        url = base_url + url
    kind = item.get("plannable_type")
    title = plannable.get("title") or plannable.get("name") or "Untitled"
    return {
        "id": f"{kind}-{item.get('plannable_id')}",
        "title": title,
        "is_test": is_test(kind, title),
        "type": kind,
        "type_label": TYPE_LABELS.get(kind, "Item"),
        "course_id": str(item["course_id"]) if item.get("course_id") else None,
        "course": item.get("context_name"),
        "due_at": plannable.get("due_at") or plannable.get("todo_date") or item.get("plannable_date"),
        "points": plannable.get("points_possible"),
        "url": url if url.startswith("https://") or url.startswith("http://localhost") or url.startswith("http://127.0.0.1") else None,
        "status": status,
        "late": bool(submission.get("late")),
    }


class CanvasService:
    """Connection state plus a short cache, so the dashboard doesn't hit Canvas on every page load."""

    def __init__(self, db, transport: httpx.BaseTransport | None = None):
        self.db = db
        self._transport = transport
        self._cache: tuple[float, dict] | None = None

    def _saved(self) -> dict | None:
        return self.db.get_setting(SETTINGS_KEY)

    def status(self) -> dict:
        saved = self._saved()
        if not saved:
            return {"connected": False}
        return {
            "connected": True,
            "school": urlparse(saved["base_url"]).hostname,
            "name": saved["name"],
            "short_name": saved["short_name"],
            "avatar_url": saved.get("avatar_url"),
        }

    def connect(self, raw_url: str, token: str) -> dict:
        token = token.strip()
        if len(token) < 10:
            raise CanvasError("Paste the full access token from Canvas.")
        base_url = normalize_base_url(raw_url)
        profile = CanvasClient(base_url, token, self._transport).profile()  # proves the address and token work
        self.db.set_setting(SETTINGS_KEY, {"base_url": base_url, "token": token, **profile})
        self._cache = None
        return self.status()

    def disconnect(self) -> None:
        self.db.set_setting(SETTINGS_KEY, None)
        self._cache = None

    def dashboard(self, refresh: bool = False, now: datetime | None = None) -> dict:
        saved = self._saved()
        if not saved:
            raise CanvasError("Canvas isn't connected.")
        if self._cache and not refresh and time.time() - self._cache[0] < CACHE_SECONDS:
            return self._cache[1]
        now = now or datetime.now(timezone.utc)
        client = CanvasClient(saved["base_url"], saved["token"], self._transport)
        items = client.planner_items(now - timedelta(days=14), now + timedelta(days=28))
        # Old finished work is noise; keep what's open, plus anything due from today on.
        today = now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        items = [i for i in items if i["status"] != "done" or (i["due_at"] or "") >= today]
        items.sort(key=lambda i: i["due_at"] or "9999")
        data = {"courses": client.courses(), "items": items, "fetched_at": time.time()}
        self._cache = (time.time(), data)
        return data
