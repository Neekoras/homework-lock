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
from .options import GenerationOptions, resolve_counts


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


class ClozeCard(BaseModel):
    text: str = Field(
        description="A sentence from the material with key words hidden in Anki cloze syntax, "
        "e.g. 'The {{c1::sigmoid}} squishes numbers into the range {{c2::0 to 1}}.'"
    )
    cites: list[str]


class TrueFalse(BaseModel):
    statement: str
    is_true: bool
    explanation: str = Field(description="Why it's true or false, in one sentence.")
    cites: list[str]


class ShortAnswer(BaseModel):
    question: str = Field(description="An open question that needs a sentence or two to answer.")
    model_answer: str
    key_points: list[str] = Field(description="The two to four points a good answer must mention.")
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


class DrillsPart(BaseModel):
    cloze: list[ClozeCard]
    true_false: list[TrueFalse]
    short_answer: list[ShortAnswer]


class StudyKit(NotesPart, PracticePart, DrillsPart):
    """The full kit the app stores: all parts merged."""


SYSTEM_PROMPT = """You turn source material (transcripts of lectures, talks and videos, or documents such as readings and slides) into study material for a student.

The source is split into numbered blocks like "[S12 4:31] text" for recordings or "[S12 p.3] text" for documents. Every item you write must list, in `cites`, the ids of the blocks it comes from. A student will click that citation to jump to that moment or passage and check it, so:
- Cite the block(s) where the idea is actually said, usually one or two. Never cite a block that doesn't support the item.
- Only include what the transcript says. Don't add facts from outside it, even true ones; if the speaker leaves something unexplained, leave it out rather than filling the gap.
- Transcripts come from captions or speech recognition and contain errors. Correct obvious mis-hearings of technical terms when the context makes the intended word clear.
- Skip filler such as greetings, logistics and sponsor messages unless they matter for studying (e.g. exam dates).
- Spread items across the whole transcript, start to end, rather than clustering on the opening."""

DIFFICULTY = {
    "intro": "Pitch everything at a student meeting this material for the first time: test core definitions and the main ideas.",
    "standard": "Mix recall of definitions with questions that check understanding of how ideas connect.",
    "challenging": "Favor questions that need understanding over recall: applying ideas to new cases, comparing concepts, explaining why. Wrong choices should be subtle.",
}
DETAIL = {
    "brief": "Keep notes short: the essential points only.",
    "standard": "Notes should cover every substantive point once, concisely.",
    "detailed": "Notes should be thorough: include examples, numbers, steps and caveats the speaker gives.",
}


def _count_line(name: str, n: int, how: str) -> str:
    if n <= 0:
        return f"- {name}: leave this list empty."
    return f"- {name}: about {n} (fewer only if the material is very thin, never zero). {how}"


def build_tasks(counts: dict[str, int], options: GenerationOptions) -> dict[str, str]:
    notes = "\n".join(
        [
            "Write the notes part of the study kit:",
            f"- sections: notes grouped by topic, in teaching order. Points are specific (formulas, definitions, steps, examples), not vague ('the speaker discusses X'). {DETAIL[options.detail]}",
            _count_line("key_terms", counts["key_terms"], "Terms a student must know, defined the way the speaker defines them."),
            "- highlights: moments the speaker or author explicitly stressed, such as saying something will be on the test, repeating a point, calling something important, or warning about a common mistake. Only real signals; an empty list is fine.",
        ]
    )
    practice = "\n".join(
        [
            "Write the practice part of the study kit.",
            DIFFICULTY[options.difficulty],
            _count_line("flashcards", counts["flashcards"], "Each tests one idea; fronts are questions, backs are short answers."),
            _count_line("quiz", counts["quiz"], "Multiple choice with exactly four choices; wrong choices are plausible misunderstandings, not jokes."),
        ]
    )
    drills = "\n".join(
        [
            "Write the drills part of the study kit.",
            DIFFICULTY[options.difficulty],
            _count_line(
                "cloze",
                counts["cloze"],
                "Fill-in-the-blank sentences in Anki cloze syntax ({{c1::hidden words}}); hide the words that matter, one to three blanks per sentence, and keep each sentence understandable on its own.",
            ),
            _count_line("true_false", counts["true_false"], "About half true and half false; false ones change one important detail."),
            _count_line("short_answer", counts["short_answer"], "Questions that make the student explain in their own words, with a model answer and the key points it must hit."),
        ]
    )
    extra = []
    if options.focus.strip():
        extra.append(f"The student asked: {options.focus.strip()}")
    if options.language.strip():
        extra.append(f"Write everything in {options.language.strip()}.")
    suffix = ("\n\n" + "\n".join(extra)) if extra else ""
    return {"notes": notes + suffix, "practice": practice + suffix, "drills": drills + suffix}


def material_seconds(blocks: list[Block]) -> float:
    """How much material this is. Documents have no duration, so estimate one at speaking pace (150 wpm)."""
    if not blocks:
        return 0.0
    if blocks[-1].end:
        return blocks[-1].end
    return sum(len(b.text.split()) for b in blocks) / 150 * 60


def build_user_message(title: str, blocks: list[Block], task: str) -> str:
    duration = blocks[-1].end if blocks else 0
    return (
        f"Title: {title}\n"
        + (f"Length: {format_timestamp(duration)}\n\n" if duration else "\n")
        + f"<transcript>\n{blocks_for_prompt(blocks)}\n</transcript>\n\n"
        f"{task}"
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
        raise GenerationError("The study kit was too long to finish. Try smaller counts or a shorter recording.")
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


def generate_kit(
    client: Any,
    model: str,
    effort: str,
    title: str,
    blocks: list[Block],
    options: GenerationOptions | None = None,
) -> dict:
    """Write the kit as parallel calls (notes, practice, drills) and merge them into one dict."""
    options = options or GenerationOptions()
    counts = resolve_counts(options, material_seconds(blocks))
    tasks = build_tasks(counts, options)
    jobs: list[tuple[type[BaseModel], str, tuple[str, ...]]] = [(NotesPart, tasks["notes"], ("sections",))]
    practice_required = tuple(k for k in ("flashcards", "quiz") if counts[k] > 0)
    drills_required = tuple(k for k in ("cloze", "true_false", "short_answer") if counts[k] > 0)
    if practice_required:
        jobs.append((PracticePart, tasks["practice"], practice_required))
    if drills_required:
        jobs.append((DrillsPart, tasks["drills"], drills_required))

    merged: dict = {"flashcards": [], "quiz": [], "cloze": [], "true_false": [], "short_answer": []}
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = [
            pool.submit(_call_until_complete, client, model, effort, build_user_message(title, blocks, task), fmt, req)
            for fmt, task, req in jobs
        ]
        for future in futures:
            merged.update(future.result().model_dump())
    return StudyKit(**merged).model_dump()
