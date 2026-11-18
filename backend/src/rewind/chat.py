"""Notebook chat: answers grounded in every source in a notebook, with citations.

Each source gets a short letter id (A, B, ...). Its blocks are shown to the
model as ``[A:S12 4:31] text`` and the model cites them inline as ``[A:S12]``.
The UI turns those into highlighter marks that jump to the moment or passage.
With a 1M-token context window, a whole notebook fits in the prompt, so there
is no retrieval step to get wrong; the sources block is cached between turns.
"""

from __future__ import annotations

import re
from typing import Any, Iterator

from .blocks import Block, blocks_for_prompt

CITATION = re.compile(r"\[([A-Z]{1,2}):(S\d+)\]")

SYSTEM = """You are a study partner answering questions about the sources in a student's notebook.

Each source has a letter id and is split into numbered blocks, shown as "[A:S12 4:31] text" for recordings or "[B:S3 p.2] text" for documents.

Rules:
- Answer only from the sources. If they don't cover the question, say so plainly and say what they do cover that's closest. Don't fill gaps from outside knowledge.
- Cite as you go: after each claim, put the block ids it comes from in square brackets, like [A:S12] or [A:S12][B:S3]. Cite the specific blocks that say it, never a block that doesn't support the claim. The student clicks these to check you.
- When sources disagree or add to each other, say which source says what.
- Write the way a good tutor talks: direct, concrete, short paragraphs. Use a list only for steps or parallel items. Keep answers as short as the question allows.
- If the student asks to be quizzed or to have something explained more simply, do it, still grounded in the sources."""

KIND_LABELS = {"youtube": "video", "file": "recording", "pdf": "PDF", "web": "web page", "text": "notes"}


def source_letter(index: int) -> str:
    """0 -> A, 25 -> Z, 26 -> AA."""
    return chr(65 + index) if index < 26 else chr(64 + index // 26) + chr(65 + index % 26)


def chat_sources(sources: list[dict]) -> list[dict]:
    """Sources that can be chatted with, oldest first so letters stay stable as sources are added."""
    usable = [s for s in sources if s.get("blocks")]
    usable.sort(key=lambda s: s["created_at"])
    return [{"letter": source_letter(i), "source": s} for i, s in enumerate(usable)]


def render_sources(entries: list[dict]) -> str:
    parts = []
    for entry in entries:
        s = entry["source"]
        title = (s.get("kit") or {}).get("title") or s["title"]
        blocks = [Block(**b) for b in s["blocks"]]
        parts.append(
            f'<source id="{entry["letter"]}" type="{KIND_LABELS.get(s["kind"], s["kind"])}" title="{title}">\n'
            f'{blocks_for_prompt(blocks, prefix=entry["letter"] + ":")}\n</source>'
        )
    return "\n\n".join(parts)


def stream_answer(client: Any, model: str, effort: str, entries: list[dict], history: list[dict]) -> Iterator[str]:
    """Yield the answer's text as it is written. ``history`` ends with the student's new message."""
    with client.beta.messages.stream(
        model=model,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort},
        system=[
            {"type": "text", "text": SYSTEM},
            # Stable across turns, so follow-up questions read it from the cache.
            {"type": "text", "text": render_sources(entries), "cache_control": {"type": "ephemeral"}},
        ],
        messages=[{"role": m["role"], "content": m["content"]} for m in history],
    ) as stream:
        yield from stream.text_stream
        final = stream.get_final_message()
    if final.stop_reason == "refusal":
        yield "\n\nI can't help with that one."


def valid_citations(text: str, entries: list[dict]) -> list[str]:
    known = {(e["letter"], b["id"]) for e in entries for b in e["source"]["blocks"]}
    return list(dict.fromkeys(f"{a}:{b}" for a, b in CITATION.findall(text) if (a, b) in known))
