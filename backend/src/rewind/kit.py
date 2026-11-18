"""Study kit schema and generation with Claude.

The model reads the transcript as numbered blocks (``[S12 4:31] ...``) and must
cite the block ids every item comes from. Those citations become the clickable
timestamps in the UI and are what ``receipts.py`` checks.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from typing import Any

from pydantic import BaseModel, Field

from .blocks import Block, blocks_for_prompt, format_timestamp


class NotePoint(BaseModel):
    text: str = Field(description="One concise note in plain language.")
    cites: list[str] = Field(description="Block ids (like S12) that this note comes from.")


class NoteSection(BaseModel):
    heading: str
    points: list[NotePoint]


class KeyTerm(BaseModel):
    term: str
    definition: str
    cites: list[str]


class Flashcard(BaseModel):
    front: str = Field(description="A question or prompt that tests one idea.")
    back: str = Field(description="The answer, short enough to check at a glance.")
    cites: list[str]


class QuizQuestion(BaseModel):
    question: str
    choices: list[str] = Field(description="Exactly four answer choices.")
    answer_index: int = Field(description="Index (0-3) of the correct choice.")
    explanation: str = Field(description="Why the correct answer is right, in one or two sentences.")
    cites: list[str]


class Highlight(BaseModel):
    point: str = Field(description="The idea the speaker stressed, stated clearly.")
    signal: str = Field(
        description="How they stressed it, e.g. 'said this will be on the exam', "
        "'repeated it three times', 'called it a common mistake'."
    )
    cites: list[str]


class NotesPart(BaseModel):
    title: str = Field(description="A short, descriptive title for this material.")
    summary: str = Field(description="Two or three sentences on what this covers.")
    sections: list[NoteSection]
    key_terms: list[KeyTerm]
    highlights: list[Highlight]


class PracticePart(BaseModel):
    flashcards: list[Flashcard]
    quiz: list[QuizQuestion]


class StudyKit(NotesPart, PracticePart):
    """The full kit the app stores: both parts merged."""


SYSTEM_PROMPT = """You turn transcripts of lectures, talks and videos into study material for a student.

The transcript is split into numbered blocks like "[S12 4:31] text". Every item you write must list, in `cites`, the ids of the blocks it comes from. A student will click that citation to jump to the moment in the recording and check it, so:
- Cite the block(s) where the idea is actually said, usually one or two. Never cite a block that doesn't support the item.
- Only include what the transcript says. Don't add facts from outside it, even true ones; if the speaker leaves something unexplained, leave it out rather than filling the gap.
- Transcripts come from captions or speech recognition and contain errors. Correct obvious mis-hearings of technical terms when the context makes the intended word clear.
- Skip filler such as greetings, logistics and sponsor messages unless they matter for studying (e.g. exam dates)."""

NOTES_TASK = """Write the notes part of the study kit:
- sections: notes grouped by topic, in the order the material is taught. Points are concise and specific (formulas, definitions, steps, examples), not vague ("the speaker discusses X"). Cover the whole transcript, start to end.
- key_terms: about {terms} terms a student must know (fewer if the material is thin), defined the way the speaker defines them.
- highlights: moments the speaker explicitly stressed, such as saying something will be on the test, repeating a point, calling something important, or warning about a common mistake. Only include real signals from the transcript; an empty list is fine."""

PRACTICE_TASK = """Write the practice part of the study kit:
- flashcards: about {flashcards} cards (fewer only if the material is very thin, never zero). Each tests one idea; fronts are questions, backs are short answers.
- quiz: about {quiz} multiple-choice questions (never zero), each with exactly four choices. Wrong choices should be plausible misunderstandings, not jokes. Spread questions across the whole transcript."""


def _targets(duration_seconds: float) -> dict[str, int]:
    minutes = max(1.0, duration_seconds / 60)
    scale = min(3.0, max(0.5, minutes / 20))  # ~20-minute video = baseline
    return {
        "flashcards": round(12 * scale),
        "quiz": round(6 * scale),
        "terms": round(8 * scale),
    }


def build_user_message(title: str, blocks: list[Block], task: str) -> str:
    duration = blocks[-1].end if blocks else 0
    return (
        f"Title: {title}\n"
        f"Length: {format_timestamp(duration)}\n\n"
        f"<transcript>\n{blocks_for_prompt(blocks)}\n</transcript>\n\n"
        f"{task.format(**_targets(duration))}"
    )


class GenerationError(Exception):
    pass


def _call(client: Any, model: str, effort: str, user_message: str, fmt: type[BaseModel]) -> BaseModel:
    response = client.beta.messages.parse(
        model=model,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort},
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_message}],
        output_format=fmt,
    )
    if response.stop_reason == "refusal":
        raise GenerationError("Claude declined to write a study kit for this material.")
    if response.stop_reason == "max_tokens":
        raise GenerationError("The study kit was too long to finish. Try a shorter recording.")
    if response.parsed_output is None:
        raise GenerationError("Claude's reply couldn't be read as a study kit.")
    return response.parsed_output


def _call_until_complete(client, model, effort, message, fmt, required: tuple[str, ...], attempts: int = 2):
    """Models occasionally return a valid object with a required list left empty; retry once."""
    for _ in range(attempts):
        part = _call(client, model, effort, message, fmt)
        if all(getattr(part, name) for name in required):
            return part
    missing = ", ".join(name for name in required if not getattr(part, name))
    raise GenerationError(f"Claude left part of the study kit empty ({missing}). Retry to try again.")


def generate_kit(client: Any, model: str, effort: str, title: str, blocks: list[Block]) -> dict:
    """Write the kit as two parallel calls (notes, practice) and merge them into one dict."""
    notes_msg = build_user_message(title, blocks, NOTES_TASK)
    practice_msg = build_user_message(title, blocks, PRACTICE_TASK)
    with ThreadPoolExecutor(max_workers=2) as pool:
        notes = pool.submit(_call_until_complete, client, model, effort, notes_msg, NotesPart, ("sections",))
        practice = pool.submit(
            _call_until_complete, client, model, effort, practice_msg, PracticePart, ("flashcards", "quiz")
        )
        merged = {**notes.result().model_dump(), **practice.result().model_dump()}
    return StudyKit(**merged).model_dump()
