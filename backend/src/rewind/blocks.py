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
    id: str
    start: float
    end: float
    text: str

    def to_dict(self) -> dict:
        return asdict(self)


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


def blocks_for_prompt(blocks: list[Block]) -> str:
    """Render blocks as the numbered transcript the model reads and cites."""
    return "\n".join(f"[{b.id} {format_timestamp(b.start)}] {b.text}" for b in blocks)
