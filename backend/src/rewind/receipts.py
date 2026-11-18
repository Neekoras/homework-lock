"""Receipts: check that every item in a study kit is backed by what it cites.

Two layers:
1. Structural (free, deterministic): every item must cite at least one block id
   that exists. Invalid ids are removed; items left with none are unsupported.
2. Grounding (one Claude call per batch): a separate pass reads each claim next
   to the transcript blocks it cites and judges whether they actually say it.

The result is a verdict per item plus an overall score, shown in the UI and
reported by ``rewind eval``.
"""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel

from .blocks import Block

Verdict = Literal["supported", "partial", "unsupported"]
BATCH_SIZE = 30


@dataclass
class Claim:
    id: str
    text: str
    cites: list[str]


def extract_claims(kit: dict) -> list[Claim]:
    """Flatten a study kit into checkable claims with stable ids."""
    claims: list[Claim] = []
    for i, section in enumerate(kit.get("sections", [])):
        for j, point in enumerate(section.get("points", [])):
            claims.append(Claim(f"note.{i}.{j}", point["text"], point.get("cites", [])))
    for k, term in enumerate(kit.get("key_terms", [])):
        claims.append(Claim(f"term.{k}", f"{term['term']}: {term['definition']}", term.get("cites", [])))
    for k, card in enumerate(kit.get("flashcards", [])):
        claims.append(Claim(f"card.{k}", f"Q: {card['front']}\nA: {card['back']}", card.get("cites", [])))
    for k, q in enumerate(kit.get("quiz", [])):
        choices = q.get("choices", [])
        idx = q.get("answer_index", -1)
        answer = choices[idx] if 0 <= idx < len(choices) else "(missing)"
        claims.append(Claim(f"quiz.{k}", f"Q: {q['question']}\nCorrect answer: {answer}", q.get("cites", [])))
    for k, h in enumerate(kit.get("highlights", [])):
        claims.append(Claim(f"highlight.{k}", f"The speaker stressed: {h['point']} ({h['signal']})", h.get("cites", [])))
    for k, c in enumerate(kit.get("cloze") or []):
        claims.append(Claim(f"cloze.{k}", cloze_filled(c["text"]), c.get("cites", [])))
    for k, t in enumerate(kit.get("true_false") or []):
        verdict = "TRUE" if t["is_true"] else "FALSE"
        claims.append(Claim(f"tf.{k}", f"Statement: {t['statement']}\nThis statement is {verdict}. {t['explanation']}", t.get("cites", [])))
    for k, q in enumerate(kit.get("short_answer") or []):
        claims.append(Claim(f"short.{k}", f"Q: {q['question']}\nModel answer: {q['model_answer']}", q.get("cites", [])))
    return claims


_CLOZE = re.compile(r"\{\{c\d+::(.*?)(?:::(.*?))?\}\}")


def cloze_filled(text: str) -> str:
    """'The {{c1::sigmoid::function}} ...' -> 'The sigmoid ...'"""
    return _CLOZE.sub(lambda m: m.group(1), text)


def cloze_answers(text: str) -> list[str]:
    return [m.group(1) for m in _CLOZE.finditer(text)]


def sanitize_citations(kit: dict, valid_ids: set[str]) -> int:
    """Remove citations to blocks that don't exist, in place. Returns how many were removed."""
    removed = 0

    def clean(item: dict) -> None:
        nonlocal removed
        cites = item.get("cites", [])
        kept = [c.strip() for c in cites if c.strip() in valid_ids]
        removed += len(cites) - len(kept)
        item["cites"] = list(dict.fromkeys(kept))

    for section in kit.get("sections", []):
        for point in section.get("points", []):
            clean(point)
    for key in ("key_terms", "flashcards", "quiz", "highlights", "cloze", "true_false", "short_answer"):
        for item in kit.get(key) or []:
            clean(item)
    return removed


class ClaimVerdict(BaseModel):
    id: str
    verdict: Verdict
    reason: str


class VerdictList(BaseModel):
    verdicts: list[ClaimVerdict]


JUDGE_PROMPT = """You check study notes against the transcript they cite.

For each claim you get the transcript blocks it cites (and the blocks just before and after, marked as context, since an idea can run across a block boundary). Judge only whether the cited transcript supports the claim:
- supported: the transcript says this, or it follows directly from what is said.
- partial: the gist is there, but the claim adds a detail, number or conclusion the transcript doesn't state, or overstates it.
- unsupported: the cited transcript doesn't say this, contradicts it, or is about something else.

Transcripts contain speech-recognition errors; don't penalize a claim for correcting an obvious mis-hearing. Don't use outside knowledge: a true fact the transcript doesn't state is not supported. Give a short reason (one sentence) for every verdict, and return exactly one verdict per claim id."""


def _render_batch(claims: list[Claim], by_id: dict[str, Block], order: list[str]) -> str:
    parts: list[str] = []
    for claim in claims:
        cited = set(claim.cites)
        shown: list[str] = []
        for cid in claim.cites:
            idx = order.index(cid)
            for n in (idx - 1, idx, idx + 1):
                if 0 <= n < len(order) and order[n] not in shown:
                    shown.append(order[n])
        shown.sort(key=order.index)
        lines = [
            f"  [{bid}{'' if bid in cited else ' context'}] {by_id[bid].text}" for bid in shown
        ]
        parts.append(f"<claim id=\"{claim.id}\">\n{claim.text}\nTranscript:\n" + "\n".join(lines) + "\n</claim>")
    return "\n\n".join(parts)


def _judge_batch(client: Any, model: str, effort: str, claims: list[Claim], by_id, order) -> dict[str, dict]:
    response = client.beta.messages.parse(
        model=model,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort},
        system=JUDGE_PROMPT,
        messages=[{"role": "user", "content": _render_batch(claims, by_id, order)}],
        output_format=VerdictList,
    )
    result: dict[str, dict] = {}
    parsed = response.parsed_output if response.stop_reason not in ("refusal", "max_tokens") else None
    if parsed is not None:
        wanted = {c.id for c in claims}
        for v in parsed.verdicts:
            if v.id in wanted:
                result[v.id] = {"verdict": v.verdict, "reason": v.reason}
    for c in claims:  # anything the judge skipped stays unchecked rather than guessed
        result.setdefault(c.id, {"verdict": "unchecked", "reason": "The checker didn't return a verdict."})
    return result


def summarize(verdicts: dict[str, dict]) -> dict:
    counts = {"supported": 0, "partial": 0, "unsupported": 0, "unchecked": 0}
    for v in verdicts.values():
        counts[v["verdict"]] = counts.get(v["verdict"], 0) + 1
    checked = counts["supported"] + counts["partial"] + counts["unsupported"]
    return {
        "total": len(verdicts),
        **counts,
        # Share of checked claims fully backed by their citation.
        "score": round(counts["supported"] / checked, 4) if checked else None,
    }


def check_receipts(client: Any, model: str, effort: str, kit: dict, blocks: list[Block]) -> dict:
    """Sanitize citations in ``kit`` (in place) and return verdicts plus a summary."""
    by_id = {b.id: b for b in blocks}
    order = [b.id for b in blocks]
    sanitize_citations(kit, set(by_id))
    claims = extract_claims(kit)

    verdicts: dict[str, dict] = {}
    to_judge: list[Claim] = []
    for claim in claims:
        if not claim.cites:
            verdicts[claim.id] = {"verdict": "unsupported", "reason": "No valid citation."}
        else:
            to_judge.append(claim)

    batches = [to_judge[i : i + BATCH_SIZE] for i in range(0, len(to_judge), BATCH_SIZE)]
    if batches:
        with ThreadPoolExecutor(max_workers=min(4, len(batches))) as pool:
            for result in pool.map(lambda b: _judge_batch(client, model, effort, b, by_id, order), batches):
                verdicts.update(result)

    return {"verdicts": verdicts, "summary": summarize(verdicts)}
