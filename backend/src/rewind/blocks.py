"""Transcript cues and citable blocks.

Every input (YouTube captions, Whisper output) becomes a list of short timed
``Cue`` objects. Cues are then merged into ``Block``s of roughly
``block_seconds`` each. Blocks get stable ids (``S1``, ``S2``, ...) that the
model cites, and the UI seeks to a block's start time when a citation is
clicked.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass

_SENTENCE_END = re.compile(r"[.!?…][\"')\]]*$")
_SPACES = re.compile(r"\s+")


@dataclass(frozen=True)
class Cue:
    start: float
    end: float
    text: str


@dataclass(frozen=True)
class Block:
    """One citable passage. Recordings use start/end seconds; documents use page (or neither)."""

    id: str
    start: float
    end: float
    text: str
    page: int | None = None
    is_document: bool = False

    def to_dict(self) -> dict:
        return asdict(self)

    @property
    def locator(self) -> str:
        """Human-readable position: a timestamp, a page, or a paragraph number."""
        if not self.is_document:
            return format_timestamp(self.start)
        return f"p.{self.page}" if self.page else f"¶{self.id.lstrip('S')}"


def clean_text(text: str) -> str:
    return _SPACES.sub(" ", text).strip()


def merge_into_blocks(cues: list[Cue], target_seconds: float = 20.0) -> list[Block]:
    """Merge cues into blocks of about ``target_seconds``.

    A block closes once it reaches the target length and the current cue ends a
    sentence, or once it reaches twice the target length regardless, so that
    unpunctuated captions still produce bounded blocks.
    """
    blocks: list[Block] = []
    buf: list[Cue] = []

    def flush() -> None:
        if not buf:
            return
        text = clean_text(" ".join(c.text for c in buf))
        if text:
            blocks.append(Block(id=f"S{len(blocks) + 1}", start=buf[0].start, end=buf[-1].end, text=text))
        buf.clear()

    for cue in sorted(cues, key=lambda c: c.start):
        text = clean_text(cue.text)
        if not text:
            continue
        buf.append(Cue(cue.start, cue.end, text))
        length = buf[-1].end - buf[0].start
        if (length >= target_seconds and _SENTENCE_END.search(text)) or length >= 2 * target_seconds:
            flush()
    flush()
    return blocks


def format_timestamp(seconds: float) -> str:
    seconds = int(max(0, seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def blocks_for_prompt(blocks: list[Block], prefix: str = "") -> str:
    """Render blocks as the numbered transcript the model reads and cites."""
    return "\n".join(f"[{prefix}{b.id} {b.locator}] {b.text}" for b in blocks)


def passages_to_blocks(passages: list[tuple[int | None, str]], target_chars: int = 900) -> list[Block]:
    """Turn document text into citable blocks.

    ``passages`` are (page, paragraph) pairs in reading order. Paragraphs are
    merged up to about ``target_chars`` without crossing a page, and very long
    paragraphs are split at sentence ends.
    """
    blocks: list[Block] = []
    buf: list[str] = []
    buf_page: int | None = None

    def flush() -> None:
        text = clean_text(" ".join(buf))
        if text:
            blocks.append(Block(id=f"S{len(blocks) + 1}", start=0.0, end=0.0, text=text, page=buf_page, is_document=True))
        buf.clear()

    for page, paragraph in passages:
        paragraph = clean_text(paragraph)
        if not paragraph:
            continue
        pieces = [paragraph]
        if len(paragraph) > 2 * target_chars:
            pieces, current = [], ""
            for sentence in re.split(r"(?<=[.!?…])\s+", paragraph):
                if current and len(current) + len(sentence) > target_chars:
                    pieces.append(current)
                    current = sentence
                else:
                    current = f"{current} {sentence}".strip()
            if current:
                pieces.append(current)
        for piece in pieces:
            if buf and (page != buf_page or sum(map(len, buf)) + len(piece) > target_chars):
                flush()
            if not buf:
                buf_page = page
            buf.append(piece)
    flush()
    return blocks
