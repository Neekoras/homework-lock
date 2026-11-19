"""Shared fakes: a fake Claude client and a fake transcriber, so tests run offline."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable

import pytest

from rewind.blocks import Cue
from rewind.config import Settings
from rewind.kit import DrillsPart, NotesPart, PracticePart
from rewind.receipts import VerdictList


def sample_kit(cite: str = "S1") -> dict:
    return {
        "title": "Derivatives",
        "summary": "An intro to derivatives.",
        "sections": [{"heading": "Basics", "points": [{"text": "A derivative is a rate of change.", "cites": [cite]}]}],
        "key_terms": [{"term": "Derivative", "definition": "Instantaneous rate of change.", "cites": [cite]}],
        "flashcards": [{"front": "What is a derivative?", "back": "A rate of change.", "cites": [cite]}],
        "quiz": [
            {
                "question": "A derivative measures?",
                "choices": ["Area", "Rate of change", "Volume", "Mass"],
                "answer_index": 1,
                "explanation": "It is the instantaneous rate of change.",
                "cites": [cite],
            }
        ],
        "highlights": [{"point": "Know the definition.", "signal": "said it will be on the exam", "cites": [cite]}],
        "cloze": [{"text": "A derivative is the {{c1::rate of change}} of a function.", "cites": [cite]}],
        "true_false": [
            {"statement": "A derivative measures area.", "is_true": False, "explanation": "It measures rate of change.", "cites": [cite]}
        ],
        "short_answer": [
            {
                "question": "Explain what a derivative tells you.",
                "model_answer": "How fast a function changes at a point.",
                "key_points": ["rate of change", "at a point"],
                "cites": [cite],
            }
        ],
    }


@dataclass
class FakeMessages:
    kit: dict = field(default_factory=sample_kit)
    # Decides each claim's verdict from its id; default: everything supported.
    judge: Callable[[str], str] = lambda claim_id: "supported"
    calls: list[dict] = field(default_factory=list)
    chat_pieces: list[str] = field(default_factory=lambda: ["A derivative is a rate ", "of change [A:S1]."])
    stream_calls: list[dict] = field(default_factory=list)

    def stream(self, **kwargs: Any):
        self.stream_calls.append(kwargs)
        return FakeStream(list(self.chat_pieces))

    def parse(self, **kwargs: Any):
        self.calls.append(kwargs)
        fmt = kwargs["output_format"]
        if fmt in (NotesPart, PracticePart, DrillsPart):
            fields = {k: v for k, v in self.kit.items() if k in fmt.model_fields}
            return SimpleNamespace(stop_reason="end_turn", parsed_output=fmt(**fields))
        if fmt is VerdictList:
            import re

            ids = re.findall(r'<claim id="([^"]+)">', kwargs["messages"][0]["content"])
            verdicts = [{"id": i, "verdict": self.judge(i), "reason": "test"} for i in ids]
            return SimpleNamespace(stop_reason="end_turn", parsed_output=VerdictList(verdicts=verdicts))
        raise AssertionError(f"unexpected output_format {fmt}")


class FakeStream:
    """Stands in for client.beta.messages.stream(...): a context manager with text_stream."""

    def __init__(self, pieces: list[str]):
        self.text_stream = iter(pieces)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def get_final_message(self):
        return SimpleNamespace(stop_reason="end_turn")


class FakeClient:
    def __init__(self, messages: FakeMessages | None = None):
        self.beta = SimpleNamespace(messages=messages or FakeMessages())


class FakeTranscriber:
    def __init__(self, cues: list[Cue] | None = None):
        self.cues = cues or [
            Cue(0, 10, "Today we talk about derivatives."),
            Cue(10, 25, "A derivative is the rate of change of a function."),
            Cue(25, 40, "This will be on the exam, so know the definition."),
        ]
        self.paths: list[Path] = []

    def transcribe(self, path: Path, on_progress):
        self.paths.append(path)
        on_progress(1.0)
        return self.cues, self.cues[-1].end


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    s = Settings(data_dir=tmp_path / "data")
    s.ensure_dirs()
    return s
