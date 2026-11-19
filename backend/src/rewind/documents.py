"""Read documents (PDF, web pages, plain text and Markdown) into citable blocks."""

from __future__ import annotations

import re
from pathlib import Path

from .blocks import Block, passages_to_blocks
from .ingest import IngestError

DOC_EXTS = {".pdf", ".txt", ".md", ".markdown"}
_PARAGRAPH = re.compile(r"\n\s*\n")


def _paragraphs(text: str) -> list[str]:
    return [p for p in _PARAGRAPH.split(text.replace("\r\n", "\n")) if p.strip()]


def read_text(text: str) -> list[Block]:
    blocks = passages_to_blocks([(None, p) for p in _paragraphs(text)])
    if not blocks:
        raise IngestError("There's no text here to study.")
    return blocks


def read_pdf(path: Path) -> list[Block]:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(str(path))
        passages: list[tuple[int | None, str]] = []
        for number, page in enumerate(reader.pages, start=1):
            text = page.extract_text() or ""
            # PDFs break lines mid-sentence; treat blank lines as paragraph breaks and rejoin the rest.
            for paragraph in _paragraphs(text) or [text]:
                passages.append((number, paragraph.replace("-\n", "").replace("\n", " ")))
    except (PyPdfError, OSError, ValueError) as exc:
        raise IngestError(f"Couldn't read this PDF ({exc}).") from exc
    blocks = passages_to_blocks(passages)
    if not blocks:
        raise IngestError("This PDF has no selectable text. Scanned PDFs need OCR, which Rewind doesn't do yet.")
    return blocks


def read_file(path: Path) -> list[Block]:
    if path.suffix.lower() == ".pdf":
        return read_pdf(path)
    try:
        return read_text(path.read_text(encoding="utf-8", errors="replace"))
    except OSError as exc:
        raise IngestError(f"Couldn't read this file ({exc}).") from exc


def fetch_web_page(url: str) -> tuple[str, list[Block]]:
    """Download a web page and keep its main article text. Returns (title, blocks)."""
    import trafilatura

    if not re.match(r"^https?://", url, re.I):
        raise IngestError("Enter a full web address starting with http:// or https://.")
    html = trafilatura.fetch_url(url)
    if not html:
        raise IngestError("Couldn't load that page. It may be down or blocking automated readers.")
    text = trafilatura.extract(html, include_comments=False, include_tables=True, favor_recall=True)
    if not text:
        raise IngestError("Couldn't find readable article text on that page.")
    meta = trafilatura.extract_metadata(html)
    title = (meta.title if meta and meta.title else url)[:200]
    return title, read_text(text.replace("\n", "\n\n"))
