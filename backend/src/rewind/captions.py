"""Parse WebVTT captions (what YouTube serves) into cues.

YouTube's auto-generated captions repeat each line across overlapping cues
("rolling" captions) and embed per-word timing tags. We strip tags and drop
text that the previous cue already showed, so each word appears once.
"""

from __future__ import annotations

import html
import re

from .blocks import Cue, clean_text

_TIMING = re.compile(
    r"(?P<start>(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})\s+-->\s+(?P<end>(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})"
)
_TAG = re.compile(r"<[^>]+>")


def parse_timestamp(value: str) -> float:
    value = value.replace(",", ".")
    parts = value.split(":")
    seconds = float(parts[-1])
    minutes = int(parts[-2]) if len(parts) >= 2 else 0
    hours = int(parts[-3]) if len(parts) >= 3 else 0
    return hours * 3600 + minutes * 60 + seconds


def parse_vtt(text: str) -> list[Cue]:
    cues: list[Cue] = []
    lines = text.replace("\r\n", "\n").split("\n")
    i = 0
    seen_lines: list[str] = []  # lines shown by the previous cue, for de-duplication
    while i < len(lines):
        match = _TIMING.search(lines[i])
        if not match:
            i += 1
            continue
        start, end = parse_timestamp(match["start"]), parse_timestamp(match["end"])
        i += 1
        payload: list[str] = []
        # A cue ends at an empty line. YouTube's auto captions put whitespace-only
        # lines inside cues, so only a truly empty line counts.
        while i < len(lines) and lines[i] != "" and not _TIMING.search(lines[i]):
            payload.append(lines[i])
            i += 1
        cue_lines = [clean_text(html.unescape(_TAG.sub("", line))) for line in payload]
        cue_lines = [line for line in cue_lines if line]
        new_lines = [line for line in cue_lines if line not in seen_lines]
        seen_lines = cue_lines
        new_text = clean_text(" ".join(new_lines))
        # Rolling captions emit ~10ms "bridge" cues that only repeat text.
        if new_text and end - start > 0.05:
            cues.append(Cue(start=start, end=end, text=new_text))
    return cues
