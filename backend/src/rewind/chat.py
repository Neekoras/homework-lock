"""Notebook chat: answers grounded in every source in a notebook, with citations.

Each source gets a short letter id (A, B, ...). Its blocks are shown to the
model as ``[A:S12 4:31] text`` and the model cites them inline as ``[A:S12]``.
The UI turns those into highlighter marks that jump to the moment or passage.
With a 1M-token context window, a whole notebook fits in the prompt, so there
is no retrieval step to get wrong; the sources block is cached between turns.

The chat can also make study sets on request (flashcard decks and practice
tests) through two tools. A saved set shows up in the stream as a
``[[set:<id>]]`` marker, which the UI draws as a card.
"""

from __future__ import annotations

import re
from typing import Any, Callable, Iterator, Literal

from pydantic import BaseModel, Field, ValidationError, model_validator

from .blocks import Block, blocks_for_prompt
from .setcheck import report_sentence

CITATION = re.compile(r"\[([A-Z]{1,2}):(S\d+)\]")
SET_MARKER = re.compile(r"\[\[set:([0-9a-f]+)\]\]")
WORKING_MARKER = re.compile(r"\n*\[\[making:\w+\]\]\n*")
MAX_TOOL_ROUNDS = 4

SYSTEM = """You are a study partner helping a student learn from the sources in their notebook, often to prepare for a specific test.

Each source has a letter id and is split into numbered blocks, shown as "[A:S12 4:31] text" for recordings or "[B:S3 p.2] text" for documents.

Answering questions:
- Answer only from the sources. If they don't cover the question, say so plainly and say what they do cover that's closest. Don't fill gaps from outside knowledge.
- Cite as you go: after each claim, put the block ids it comes from in square brackets, like [A:S12] or [A:S12][B:S3]. Cite the specific blocks that say it, never a block that doesn't support the claim. The student clicks these to check you.
- When sources disagree or add to each other, say which source says what.
- Write the way a good tutor talks: direct, concrete, short paragraphs. Use a list only for steps or parallel items. Keep answers as short as the question allows.

Helping them learn, not just handing over answers:
- When the student asks you to explain or look something up, explain it directly.
- When the student is practicing (they asked to be quizzed, or they're working a problem), ask one question at a time and wait for their answer. If they're wrong, say what's off and give a hint before the answer; give the full answer when they ask for it or after a second miss.
- After explaining something hard, offer one quick check question rather than asking "does that make sense?".

Making study sets:
- When the student asks for flashcards, a deck, Anki cards, a practice test, a quiz to take later, or similar, call the matching tool. Don't write the cards or questions out in your reply; the student gets a card in the chat that opens the set.
- Build sets only from the sources, and give every card and question the block ids it comes from in `cites` (like "A:S12"). Spread items across all the relevant material, not just the start.
- Flashcards: one idea per card, a question on the front, a short answer on the back. Prefer "why" and "how" cards over bare definitions where the material allows.
- Practice tests: mix question types unless asked otherwise. Wrong choices must be plausible misunderstandings, never jokes or obviously shorter/longer than the right answer. Include questions that make the student apply or compare ideas, not only recall them. Every question needs an explanation of the right answer.
- If the student names a number of items, use it; otherwise about 12 flashcards or 10 questions.
- After a tool call, say in one or two lines what you made and suggest how to use it. Don't repeat its contents."""

HISTORY_NOTE = """

About earlier messages:
Your earlier replies in this conversation are an accurate record, so don't retract or doubt them. The student can turn web lookup on and off for each message: if an earlier reply cites web pages, that search really happened, even if you can't search right now. A note that you saved a study set means it was saved, and a note that the student deleted one means only that."""

NO_LOOKUP = """
Web lookup is off for this message. If the student asks for something their sources don't cover, say the sources don't cover it and that they can turn on web lookup with the globe button next to the message box."""

LOOKUP = """

Looking things up:
The student has turned on web lookup for this message, so you may search the web for information their sources don't cover.
- Use their sources first, and cite them with block ids as usual. Search when the sources don't answer the question, or when the student asks for something outside them.
- Keep the two kinds of information apart: say which parts come from their material and which you looked up.
- After each fact from the web, give the page as a Markdown link, like [Khan Academy](https://www.khanacademy.org/...). Only link pages you actually read in the search results. Never use a block id for web information.
- Prefer reliable pages: textbooks, universities, official documentation, well-known reference sites. If good sources disagree, say so.
- Study sets are still built only from the student's own sources."""

# Anthropic-hosted web search. Results come back inside the same response; nothing runs on this machine.
WEB_SEARCH_TOOL = {"type": "web_search_20260209", "name": "web_search", "max_uses": 4}

KIND_LABELS = {"youtube": "video", "file": "recording", "pdf": "PDF", "web": "web page", "text": "notes"}

_CITES = {"type": "array", "items": {"type": "string"}, "description": 'Block ids this comes from, like "A:S12".'}

TOOLS = [
    {
        "name": "create_flashcards",
        "description": "Save a deck of flashcards for the student, built from the notebook's sources. "
        "Use when they ask for flashcards, a deck, or Anki cards.",
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "A short name for the deck."},
                "cards": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"front": {"type": "string"}, "back": {"type": "string"}, "cites": _CITES},
                        "required": ["front", "back", "cites"],
                    },
                },
            },
            "required": ["title", "cards"],
        },
    },
    {
        "name": "create_practice_test",
        "description": "Save a practice test for the student, built from the notebook's sources. "
        "Use when they ask for a practice test, mock exam, or a quiz to take later.",
        "eager_input_streaming": True,
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "A short name for the test."},
                "questions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string", "enum": ["multiple_choice", "true_false", "short_answer"]},
                            "question": {"type": "string"},
                            "choices": {"type": "array", "items": {"type": "string"}, "description": "multiple_choice only: exactly four choices."},
                            "answer_index": {"type": "integer", "description": "multiple_choice only: index (0-3) of the correct choice."},
                            "is_true": {"type": "boolean", "description": "true_false only."},
                            "model_answer": {"type": "string", "description": "short_answer only: a model answer in one to three sentences."},
                            "key_points": {"type": "array", "items": {"type": "string"}, "description": "short_answer only: points a good answer must mention."},
                            "explanation": {"type": "string", "description": "Why the right answer is right."},
                            "cites": _CITES,
                        },
                        "required": ["type", "question", "explanation", "cites"],
                    },
                },
            },
            "required": ["title", "questions"],
        },
    },
]


class CardIn(BaseModel):
    front: str = Field(min_length=1)
    back: str = Field(min_length=1)
    cites: list[str] = []


class FlashcardsIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    cards: list[CardIn] = Field(min_length=1, max_length=120)


class QuestionIn(BaseModel):
    type: Literal["multiple_choice", "true_false", "short_answer"]
    question: str = Field(min_length=1)
    choices: list[str] | None = None
    answer_index: int | None = None
    is_true: bool | None = None
    model_answer: str | None = None
    key_points: list[str] = []
    explanation: str = ""
    cites: list[str] = []

    @model_validator(mode="after")
    def _complete_for_type(self):
        if self.type == "multiple_choice":
            if not self.choices or len(self.choices) < 2 or self.answer_index is None:
                raise ValueError("multiple_choice needs choices and answer_index")
            if not 0 <= self.answer_index < len(self.choices):
                raise ValueError("answer_index is outside choices")
        elif self.type == "true_false" and self.is_true is None:
            raise ValueError("true_false needs is_true")
        elif self.type == "short_answer" and not self.model_answer:
            raise ValueError("short_answer needs model_answer")
        return self


class PracticeTestIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    questions: list[QuestionIn] = Field(min_length=1, max_length=80)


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


def resolve_cites(cites: list[str], entries: list[dict]) -> list[dict]:
    """Turn "A:S12" into a stable reference, dropping anything that doesn't exist."""
    by_letter = {e["letter"]: e["source"] for e in entries}
    out: list[dict] = []
    for cite in cites:
        match = re.fullmatch(r"\[?([A-Z]{1,2}):(S\d+)\]?", cite.strip())
        if not match:
            continue
        source = by_letter.get(match[1])
        if source and any(b["id"] == match[2] for b in source["blocks"]):
            ref = {"source_id": source["id"], "block_id": match[2]}
            if ref not in out:
                out.append(ref)
    return out


def build_set(name: str, raw: Any, entries: list[dict]) -> tuple[str, str, list[dict]]:
    """Validate a tool call and return (kind, title, items) ready to store. Raises ValidationError."""
    if name == "create_flashcards":
        deck = FlashcardsIn.model_validate(raw)
        items = [{"front": c.front, "back": c.back, "cites": resolve_cites(c.cites, entries)} for c in deck.cards]
        return "flashcards", deck.title, items
    test = PracticeTestIn.model_validate(raw)
    items = []
    for q in test.questions:
        item = q.model_dump(exclude_none=True)
        item["cites"] = resolve_cites(q.cites, entries)
        items.append(item)
    return "test", test.title, items


def history_for_model(history: list[dict], set_titles: dict[str, str]) -> list[dict]:
    """Saved chat text -> API messages. Set markers become a plain note the model can read."""

    def clean(text: str) -> str:
        text = WORKING_MARKER.sub("\n", text)

        def note(m: re.Match) -> str:
            title = set_titles.get(m[1])
            if title is None:  # saying "untitled" here makes the model doubt it ever made the set
                return "(I saved a study set here. The student has since deleted it.)"
            return f'(I saved the study set "{title}" here.)'

        return SET_MARKER.sub(note, text).strip()

    return [{"role": m["role"], "content": clean(m["content"]) or "(no text)"} for m in history]


SaveSet = Callable[[str, str, list[dict]], dict]
# (kind, items) -> (items to keep, each with a "check"; a report with ok/flagged/unchecked/removed counts)
CheckSet = Callable[[str, list[dict]], tuple[list[dict], dict]]


def stream_answer(
    client: Any,
    model: str,
    effort: str,
    entries: list[dict],
    history: list[dict],
    save_set: SaveSet,
    set_titles: dict[str, str] | None = None,
    lookup: bool = False,
    check_set: CheckSet | None = None,
) -> Iterator[str]:
    """Yield the answer as it is written. ``history`` ends with the student's new message.

    When the model calls a tool, the set is saved through ``save_set(kind, title, items)``
    and a ``[[set:<id>]]`` marker is yielded in its place. With ``lookup``, the model may
    also search the web for what the sources don't cover.
    """
    messages: list[dict] = history_for_model(history, set_titles or {})
    sources_text = render_sources(entries) or "(The notebook has no sources yet.)"
    system = [
        {"type": "text", "text": SYSTEM + HISTORY_NOTE + (LOOKUP if lookup else NO_LOOKUP)},
        # Stable across turns, so follow-up questions read it from the cache.
        {"type": "text", "text": sources_text, "cache_control": {"type": "ephemeral"}},
    ]
    tools = TOOLS + ([WEB_SEARCH_TOOL] if lookup else [])
    for _ in range(MAX_TOOL_ROUNDS):
        with client.beta.messages.stream(
            model=model,
            max_tokens=32000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": effort},
            system=system,
            tools=tools,
            messages=messages,
        ) as stream:
            for event in stream:
                if event.type == "content_block_delta" and event.delta.type == "text_delta":
                    yield event.delta.text
                elif event.type == "content_block_start" and event.content_block.type == "tool_use":
                    kind = "test" if event.content_block.name == "create_practice_test" else "flashcards"
                    yield f"\n\n[[making:{kind}]]\n\n"
                elif event.type == "content_block_start" and event.content_block.type == "server_tool_use":
                    yield "\n\n[[making:search]]\n\n"
            final = stream.get_final_message()

        if final.stop_reason == "refusal":
            yield "\n\nI can't help with that one."
            return
        if final.stop_reason == "max_tokens":
            yield "\n\n[That got cut off because it was too long. Ask for a smaller set.]"
            return
        if final.stop_reason == "pause_turn":
            # A long web search paused the turn; send it back as-is and the model carries on.
            messages.append({"role": "assistant", "content": final.content})
            continue
        if final.stop_reason != "tool_use":
            return

        results = []
        for block in final.content:
            if block.type != "tool_use":
                continue
            try:
                kind, title, items = build_set(block.name, block.input, entries)
            except ValidationError as exc:
                problem = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:5])
                results.append({"type": "tool_result", "tool_use_id": block.id, "is_error": True, "content": f"Invalid input, fix and call again: {problem}"})
                continue
            checked = ""
            if check_set is not None:
                yield "\n\n[[making:check]]\n\n"
                items, report = check_set(kind, items)
                checked = " " + report_sentence(report)
            saved = save_set(kind, title, items)
            yield f"\n\n[[set:{saved['id']}]]\n\n"
            results.append(
                {
                    "type": "tool_result",
                    "tool_use_id": block.id,
                    "content": f'Saved "{title}" with {len(items)} items. The student now sees a card for it in the chat.{checked}',
                }
            )
        messages.append({"role": "assistant", "content": final.content})
        messages.append({"role": "user", "content": results})


def valid_citations(text: str, entries: list[dict]) -> list[str]:
    known = {(e["letter"], b["id"]) for e in entries for b in e["source"]["blocks"]}
    return list(dict.fromkeys(f"{a}:{b}" for a, b in CITATION.findall(text) if (a, b) in known))
