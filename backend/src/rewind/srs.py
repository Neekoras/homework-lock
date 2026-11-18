"""Spaced repetition with FSRS, the scheduler Anki uses by default.

Cards come straight from the study kits: flashcards, cloze sentences and
(optionally) key terms. A card has no database row until its first review;
after that its FSRS state and due time are stored. Reviews interleave cards
from every selected source, which is itself a proven study strategy.
"""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone

from fsrs import Card, Rating, Scheduler, State

from .db import Database
from .options import StudyOptions
from .receipts import cloze_filled

KINDS = ("card", "cloze", "term")
RATINGS = {1: Rating.Again, 2: Rating.Hard, 3: Rating.Good, 4: Rating.Easy}


def card_key(source_id: str, kind: str, index: int) -> str:
    return f"{source_id}:{kind}:{index}"


def kit_cards(source: dict, kinds: tuple[str, ...] | list[str] = KINDS) -> list[dict]:
    kit = source.get("kit") or {}
    starts = {b["id"]: b["start"] for b in source.get("blocks") or []}
    out: list[dict] = []

    def add(kind: str, i: int, front: str, back: str, cites: list[str]) -> None:
        cite_start = next((starts[c] for c in cites if c in starts), None)
        out.append(
            {
                "key": card_key(source["id"], kind, i),
                "source_id": source["id"],
                "source_title": (kit.get("title") or source["title"]),
                "youtube_id": source.get("youtube_id"),
                "kind": kind,
                "index": i,
                "front": front,
                "back": back,
                "cites": cites,
                "cite_start": cite_start,
            }
        )

    if "card" in kinds:
        for i, c in enumerate(kit.get("flashcards") or []):
            add("card", i, c["front"], c["back"], c.get("cites", []))
    if "cloze" in kinds:
        for i, c in enumerate(kit.get("cloze") or []):
            add("cloze", i, c["text"], cloze_filled(c["text"]), c.get("cites", []))
    if "term" in kinds:
        for i, t in enumerate(kit.get("key_terms") or []):
            add("term", i, t["term"], t["definition"], t.get("cites", []))
    return out


def _scheduler(study: StudyOptions) -> Scheduler:
    return Scheduler(desired_retention=study.desired_retention)


def _load(state: dict | None) -> Card:
    return Card.from_dict(json.loads(state["fsrs_json"])) if state else Card()


def _start_of_today(now: float) -> float:
    lt = time.localtime(now)
    return time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, 0, 0, -1))


def preview_intervals(card: Card, scheduler: Scheduler, now: float) -> dict[int, float]:
    """Seconds until the card would be due again for each rating, for the button labels."""
    at = datetime.fromtimestamp(now, tz=timezone.utc)
    out = {}
    for value, rating in RATINGS.items():
        nxt, _ = scheduler.review_card(Card.from_dict(card.to_dict()), rating, review_datetime=at)
        out[value] = max(0.0, nxt.due.timestamp() - now)
    return out


def _round_robin(cards: list[dict]) -> list[dict]:
    """Interleave cards from different sources instead of finishing one source first."""
    by_source: dict[str, list[dict]] = {}
    for c in cards:
        by_source.setdefault(c["source_id"], []).append(c)
    lanes = list(by_source.values())
    out: list[dict] = []
    while any(lanes):
        for lane in lanes:
            if lane:
                out.append(lane.pop(0))
    return out


def build_queue(db: Database, sources: list[dict], study: StudyOptions, now: float | None = None) -> dict:
    now = now or time.time()
    cards = [c for s in sources for c in kit_cards(s, study.review_kinds)]
    states = db.card_states([s["id"] for s in sources])
    scheduler = _scheduler(study)

    due = sorted((c for c in cards if c["key"] in states and states[c["key"]]["due"] <= now), key=lambda c: states[c["key"]]["due"])
    new_left = max(0, study.new_cards_per_day - db.count_introduced_since(_start_of_today(now)))
    unseen = [c for c in cards if c["key"] not in states]
    new = _round_robin(unseen)[:new_left]

    queue = []
    for c in due + new:
        card = _load(states.get(c["key"]))
        queue.append({**c, "is_new": c["key"] not in states, "intervals": preview_intervals(card, scheduler, now)})

    learned = sum(1 for c in cards if c["key"] in states)
    upcoming = [states[c["key"]]["due"] for c in cards if c["key"] in states and states[c["key"]]["due"] > now]
    return {
        "queue": queue,
        "counts": {
            "due": len(due),
            "new": len(new),
            "unseen": len(unseen),
            "learned": learned,
            "total": len(cards),
            "next_due": min(upcoming) if upcoming else None,
        },
    }


def review(db: Database, source_id: str, kind: str, index: int, rating: int, study: StudyOptions, now: float | None = None) -> dict:
    if rating not in RATINGS:
        raise ValueError("rating must be 1 (again), 2 (hard), 3 (good) or 4 (easy)")
    now = now or time.time()
    key = card_key(source_id, kind, index)
    states = db.card_states([source_id])
    card = _load(states.get(key))
    was_review = card.state == State.Review
    nxt, _ = _scheduler(study).review_card(card, RATINGS[rating], review_datetime=datetime.fromtimestamp(now, tz=timezone.utc))
    due = nxt.due.timestamp()
    db.save_card_state(key, source_id, json.dumps(nxt.to_dict()), due, lapsed=was_review and rating == 1, now=now)
    return {"key": key, "due": due, "interval": due - now}


def source_progress(db: Database, source: dict, study: StudyOptions, now: float | None = None) -> dict:
    now = now or time.time()
    cards = kit_cards(source, study.review_kinds)
    states = db.card_states([source["id"]])
    seen = [states[c["key"]] for c in cards if c["key"] in states]
    return {
        "total": len(cards),
        "learned": len(seen),
        "due": sum(1 for s in seen if s["due"] <= now),
        "new": len(cards) - len(seen),
    }
