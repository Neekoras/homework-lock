"""User-tunable settings: how study kits are written, and how studying behaves.

Global defaults live in the settings table; each source can override the
generation options when it's added or regenerated.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Count = int | None  # None = scale with the recording's length; 0 = don't make this type


class GenerationOptions(BaseModel):
    flashcards: Count = Field(None, ge=0, le=100)
    quiz: Count = Field(None, ge=0, le=60)
    cloze: Count = Field(None, ge=0, le=100)
    true_false: Count = Field(None, ge=0, le=60)
    short_answer: Count = Field(None, ge=0, le=40)
    key_terms: Count = Field(None, ge=0, le=60)
    difficulty: Literal["intro", "standard", "challenging"] = "standard"
    detail: Literal["brief", "standard", "detailed"] = "standard"
    focus: str = Field("", max_length=500, description="Extra instructions, e.g. 'focus on formulas'.")
    language: str = Field("", max_length=40, description="Write the kit in this language; blank = transcript's.")


# Items per ~20 minutes of material when a count is left on auto.
AUTO_PER_20_MIN = {"flashcards": 12, "quiz": 6, "cloze": 8, "true_false": 6, "short_answer": 4, "key_terms": 8}


def resolve_counts(options: GenerationOptions, duration_seconds: float) -> dict[str, int]:
    minutes = max(1.0, duration_seconds / 60)
    scale = min(3.0, max(0.5, minutes / 20))
    counts = {}
    for name, base in AUTO_PER_20_MIN.items():
        value = getattr(options, name)
        counts[name] = round(base * scale) if value is None else value
    return counts


class StudyOptions(BaseModel):
    desired_retention: float = Field(0.9, ge=0.7, le=0.99, description="Target recall for spaced repetition.")
    new_cards_per_day: int = Field(20, ge=0, le=500)
    blitz_seconds: int = Field(20, ge=5, le=120)
    match_pairs: int = Field(6, ge=3, le=12)
    test_questions: int = Field(15, ge=3, le=100)
    learn_round_size: int = Field(7, ge=3, le=30)
    review_kinds: list[Literal["card", "cloze", "term"]] = Field(
        default_factory=lambda: ["card", "cloze"], description="Which items go into spaced-repetition review."
    )


class Settings(BaseModel):
    generation: GenerationOptions = GenerationOptions()
    study: StudyOptions = StudyOptions()


SETTINGS_KEY = "user_settings"


def load_user_settings(db) -> Settings:
    raw = db.get_setting(SETTINGS_KEY)
    try:
        return Settings(**raw) if raw else Settings()
    except ValueError:  # stored settings from an older version no longer validate
        return Settings()
