"""MCP server: lets Claude (or any MCP client) read your Rewind notebooks and Canvas homework.

Run with ``rewind mcp``. It speaks MCP over stdio and reads the same local
database as the app. Everything here is read-only.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone

from .blocks import Block
from .canvas import CanvasError, CanvasService
from .config import load_settings
from .db import Database


def _title(source: dict) -> str:
    return (source.get("kit") or {}).get("title") or source["title"]


class RewindTools:
    """The tool implementations, kept separate from MCP wiring so they can be tested directly."""

    def __init__(self, db: Database, canvas: CanvasService):
        self.db = db
        self.canvas = canvas

    def list_notebooks(self) -> list[dict]:
        """List every notebook with its sources."""
        out = []
        for nb in self.db.list_notebooks():
            sources = self.db.list_sources(nb["id"])
            out.append(
                {
                    "id": nb["id"],
                    "title": nb["title"],
                    "sources": [{"id": s["id"], "title": _title(s), "kind": s["kind"], "status": s["status"]} for s in sources],
                }
            )
        return out

    def get_notes(self, source_id: str) -> str:
        """Get the study notes for one source as Markdown, with timestamps or page numbers."""
        from .exports import markdown_export

        source = self.db.get_source(source_id)
        if not source or not source.get("kit"):
            return "No study kit found for that source id. Use list_notebooks to see valid ids."
        return markdown_export(source)

    def search_sources(self, query: str, notebook_id: str | None = None, limit: int = 8) -> list[dict]:
        """Search the text of your sources (transcripts and documents). Returns matching passages with where they are."""
        words = [w for w in re.findall(r"\w+", query.lower()) if len(w) > 2]
        if not words:
            return []
        hits = []
        for source in self.db.list_sources(notebook_id):
            for raw in source.get("blocks") or []:
                block = Block(**raw)
                text = block.text.lower()
                score = sum(text.count(w) for w in words)
                matched = sum(1 for w in words if w in text)
                if matched:
                    hits.append((matched, score, source, block))
        hits.sort(key=lambda h: (h[0], h[1]), reverse=True)
        return [
            {"source_id": s["id"], "source": _title(s), "where": b.locator, "text": b.text}
            for _, _, s, b in hits[: max(1, min(limit, 25))]
        ]

    def upcoming_assignments(self, days: int = 14) -> list[dict] | str:
        """List Canvas assignments, quizzes and other work that is missing or due in the next ``days`` days."""
        if not self.canvas.status()["connected"]:
            return "Canvas isn't connected. Connect it in Rewind's settings first."
        try:
            data = self.canvas.dashboard()
        except CanvasError as exc:
            return str(exc)
        now = datetime.now(timezone.utc)
        out = []
        for item in data["items"]:
            if item["status"] == "done":
                continue
            due = item["due_at"]
            if due:
                try:
                    delta = (datetime.fromisoformat(due.replace("Z", "+00:00")) - now).days
                except ValueError:
                    delta = 0
                if delta > days:
                    continue
            out.append({k: item[k] for k in ("title", "type_label", "course", "due_at", "points", "status", "url")})
        return out


def build_server():
    from mcp.server.mcpserver import MCPServer

    settings = load_settings()
    db = Database(settings.db_path)
    tools = RewindTools(db, CanvasService(db))
    server = MCPServer("rewind", instructions="Read the user's Rewind study notebooks and their Canvas homework. Read-only.")
    for fn in (tools.list_notebooks, tools.get_notes, tools.search_sources, tools.upcoming_assignments):
        server.tool()(fn)
    return server


def main() -> None:
    build_server().run()
