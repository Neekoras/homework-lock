"""Check a study set the chat wrote before the student sees it.

Model-written questions have known problems: a share have a wrong or
unsupported answer, and many give the answer away (Law et al., 2025; Rios &
Albano, 2026). So a second pass reads each item next to the passages it cites
and, for questions with a key, works out the answer itself *without being shown
the key*. The comparison happens in code:

- the passage doesn't support the item, or the checker's answer differs from
  the key  -> the item is removed
- partly supported, or the question gives its answer away -> kept, but flagged
- otherwise -> marked ok

If the check itself fails (network, refusal), items are saved as "unchecked"
rather than blocking the student.
"""

from __future__ import annotations

import logging
from typing import Any, Literal

from pydantic import BaseModel, Field

log = logging.getLogger("rewind")


class ItemReview(BaseModel):
    index: int
    supported: Literal["yes", "partly", "no"] = Field(description="Do the cited passages back this item's answer?")
    chosen_index: int | None = Field(None, description="Multiple choice only: the index of the choice the passages support.")
    chosen_true: bool | None = Field(None, description="True/false only: whether the passages make the statement true.")
    flaw: str = Field("", description="A problem that gives the answer away or makes the item unfair, in a few words. Empty if none.")


class SetReview(BaseModel):
    reviews: list[ItemReview]


PROMPT = """You check study questions against the passages they were written from. A student will rely on these, so be strict.

For each item you get the passages it cites, and the question. You are NOT told which answer the author marked correct.

For every item, report:
- supported: "yes" if the passages state or directly imply the answer; "partly" if the gist is there but the item adds a detail, number or conclusion the passages don't give; "no" if the passages don't cover it or contradict it. For flashcards and written questions, judge the answer shown. Use only the passages, not outside knowledge.
- chosen_index (multiple choice): work the question out from the passages and give the index of the choice they support. If no choice or more than one choice is supported, give the best one and describe the problem in `flaw`.
- chosen_true (true/false): whether the passages make the statement true.
- flaw: leave empty unless something would let a student get it right without knowing the material, or makes it unfair: one choice much longer or more detailed than the rest, joke or absurd choices, "all of the above", two defensible answers, wording copied so closely that the answer is obvious, or a question about trivia rather than an idea. A few words is enough.

Return exactly one review per item index."""


def _passages(item: dict, refs: dict[str, dict]) -> list[str]:
    out = []
    for cite in item.get("cites", []):
        ref = refs.get(f"{cite['source_id']}:{cite['block_id']}")
        if ref:
            out.append(ref["text"])
    return out


def _render(kind: str, items: list[dict], refs: dict[str, dict]) -> str:
    parts = []
    for i, item in enumerate(items):
        passages = "\n".join(f"  - {p}" for p in _passages(item, refs)) or "  (none)"
        if kind == "flashcards":
            body = f"Type: flashcard\nFront: {item['front']}\nBack: {item['back']}"
        elif item["type"] == "multiple_choice":
            choices = "\n".join(f"  {n}. {c}" for n, c in enumerate(item["choices"]))
            body = f"Type: multiple choice\nQuestion: {item['question']}\nChoices:\n{choices}"
        elif item["type"] == "true_false":
            body = f"Type: true/false\nStatement: {item['question']}"
        else:
            body = f"Type: written\nQuestion: {item['question']}\nModel answer: {item.get('model_answer', '')}"
        parts.append(f'<item index="{i}">\n{body}\nPassages:\n{passages}\n</item>')
    return "\n\n".join(parts)


def judge(item: dict, review: ItemReview | None, has_passages: bool) -> tuple[str, str]:
    """Decide what happens to one item: ("ok" | "flagged" | "removed" | "unchecked", note)."""
    if not has_passages:
        return "flagged", "It doesn't cite a passage from your sources, so it couldn't be checked."
    if review is None:
        return "unchecked", "The check didn't return a result for this item."
    if review.supported == "no":
        return "removed", "The cited passage didn't back the answer."
    kind = item.get("type")
    if kind == "multiple_choice" and review.chosen_index is not None and review.chosen_index != item["answer_index"]:
        return "removed", "The marked answer didn't match what the source says."
    if kind == "true_false" and review.chosen_true is not None and review.chosen_true != item["is_true"]:
        return "removed", "The marked answer didn't match what the source says."
    notes = []
    if review.supported == "partly":
        notes.append("Only partly backed by the cited passage.")
    if review.flaw.strip():
        notes.append(f"Possible giveaway: {review.flaw.strip().rstrip('.')}.")
    return ("flagged", " ".join(notes)) if notes else ("ok", "")


def check_items(client: Any, model: str, kind: str, items: list[dict], refs: dict[str, dict]) -> tuple[list[dict], dict]:
    """Return (items to save, each with a ``check``; a report of what happened)."""
    reviews: dict[int, ItemReview] = {}
    failed = False
    try:
        response = client.beta.messages.parse(
            model=model,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "low"},
            system=PROMPT,
            messages=[{"role": "user", "content": _render(kind, items, refs)}],
            output_format=SetReview,
        )
        if response.stop_reason not in ("refusal", "max_tokens") and response.parsed_output is not None:
            reviews = {r.index: r for r in response.parsed_output.reviews}
        else:
            failed = True
    except Exception:  # noqa: BLE001 - a failed check must not lose the student's set
        log.exception("set check failed")
        failed = True

    kept: list[dict] = []
    removed: list[str] = []
    for i, item in enumerate(items):
        if failed:
            status, note = "unchecked", "The check couldn't run, so this wasn't verified."
        else:
            status, note = judge(item, reviews.get(i), bool(_passages(item, refs)))
        if status == "removed":
            removed.append(note)
            continue
        kept.append({**item, "check": {"status": status, "note": note}})

    if not kept:  # never hand back an empty set; keep everything, clearly flagged
        kept = [{**item, "check": {"status": "flagged", "note": "The check couldn't confirm this against your sources."}} for item in items]
        removed = []

    report = {
        "ok": sum(1 for k in kept if k["check"]["status"] == "ok"),
        "flagged": sum(1 for k in kept if k["check"]["status"] == "flagged"),
        "unchecked": sum(1 for k in kept if k["check"]["status"] == "unchecked"),
        "removed": len(removed),
    }
    return kept, report


def report_sentence(report: dict) -> str:
    """One line for the model to relay to the student."""
    if report["unchecked"] and not (report["ok"] or report["flagged"]):
        return "The automatic check couldn't run, so the items are unverified; tell the student to open the citations to check them."
    parts = [f"{report['ok']} passed a check against the student's sources"]
    if report["flagged"]:
        parts.append(f"{report['flagged']} kept but flagged for the student to look at")
    if report["removed"]:
        parts.append(f"{report['removed']} removed because the answer didn't hold up against the source")
    return "A separate check ran: " + ", ".join(parts) + ". Mention this in one short sentence."
