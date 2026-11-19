"""Day-by-day study plans, built back from a test date.

The plan is rule-based (no model call), so it is instant, free and testable.
The rules follow what the learning research supports:

- Practice testing beats rereading (Yang et al., 2021), so every plan is built
  around tests: a cold one first (pretesting helps what it asks about:
  St. Hilaire et al., 2023), one mid-way, and a final one near the end.
- Recalling something correctly and then again on later days raises exam
  scores (successive relearning: Rawson et al., 2013; Janes et al., 2020), so
  cards come back on several days rather than once.
- The best gap between reviews grows with the time left before the test
  (Cepeda et al., 2008), so review days spread out: 1, 2, 4, 7, 11... days in.
- The day of the test is for a light look at what was missed, nothing new.

Each task is small and names one thing to do in the app, because the most
common problem students report is not knowing where to start.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

# Days after the first study day on which cards come back. Gaps widen as the test gets further away.
REVIEW_OFFSETS = (1, 2, 4, 7, 11, 16, 22, 29)
MAX_PLAN_DAYS = 42


def local_date(iso: str) -> date:
    """The calendar day of an ISO timestamp in this computer's time zone."""
    stamp = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (stamp.astimezone() if stamp.tzinfo else stamp).date()


def _task(day: date, kind: str, title: str, detail: str, minutes: int, action: dict, key: str = "") -> dict:
    return {
        "id": f"{kind}:{key}" if key else kind,
        "day": day.isoformat(),
        "kind": kind,
        "title": title,
        "detail": detail,
        "minutes": minutes,
        "action": action,
    }


def build_plan(due_at: str, sources: list[dict], today: date) -> list[dict]:
    """Return the tasks for a test due at ``due_at``, starting ``today``.

    ``sources`` are the notebook's sources (id, title, status). Tasks are
    ordered by day, then in the order to do them.
    """
    test_day = local_date(due_at)
    start = max(today, test_day - timedelta(days=MAX_PLAN_DAYS))
    n = max(0, (test_day - start).days)  # full study days before the day of the test
    day = lambda offset: start + timedelta(days=min(offset, n))  # noqa: E731
    ready = [s for s in sources if s.get("status") == "done"]
    tasks: list[dict] = []

    ask = lambda prompt: {"type": "ask", "prompt": prompt}  # noqa: E731

    if not sources:
        tasks.append(
            _task(
                day(0), "add", "Add your material",
                "Notes, slides, the study guide, a lecture. Everything else in this plan is built from it.",
                5, {"type": "add"},
            )
        )

    tasks.append(
        _task(
            day(0), "pretest", "Take a cold practice test",
            "Before studying, to find what you don't know yet. Guessing wrong now helps you remember the right answer later.",
            15, ask("Write a 10-question practice test from my material, mixing question types."),
        )
    )

    # Learn each source, spread over the first half of the time available.
    learn_days = max(1, (n + 1) // 2)
    for i, source in enumerate(ready):
        offset = min(i * learn_days // max(1, len(ready)), max(0, n - 1)) if n else 0
        tasks.append(
            _task(
                day(offset), "learn", f"Learn: {source['title']}",
                "Use Learn mode until every item is mastered. It makes you recall each answer, not just recognize it.",
                20, {"type": "source", "source_id": source["id"]}, source["id"],
            )
        )

    tasks.append(
        _task(
            day(0), "cards", "Make your flashcards",
            "One deck for everything you need to know. You'll come back to it on later days.",
            5, ask("Make flashcards for everything I need to know for this test."),
        )
    )

    # Spaced reviews: the same cards again on widening gaps, always including the last study day.
    review_offsets = sorted({o for o in REVIEW_OFFSETS if o < n} | ({n - 1} if n >= 2 else set()))
    for offset in review_offsets:
        tasks.append(
            _task(
                day(offset), "review", "Review your cards",
                "Recall each answer before you flip. Cards you miss come back sooner.",
                10, {"type": "review"}, str(offset),
            )
        )

    if n >= 3:
        mid = max(1, round(n * 0.55))
        tasks.append(
            _task(
                day(mid), "practice", "Take a practice test",
                "Closed notes. Afterwards, open the citation on each question you missed.",
                20, ask("Write a new 10-question practice test from my material. Use different questions from before and include some that make me apply ideas."),
            )
        )
        tasks.append(
            _task(
                day(min(mid + 1, n - 1)), "explain", "Explain what you missed",
                "Pick the ideas you got wrong and explain each in your own words. The chat will check you against your material.",
                15, ask("Quiz me one question at a time on the ideas I'm most likely to get wrong, and make me explain my answers."),
            )
        )

    if n >= 1:
        tasks.append(
            _task(
                day(n - 1), "final", "Final practice test",
                "Treat it like the real thing: timed, no notes. Then fix what you missed and stop for the day.",
                25, ask("Write a full practice test from my material that covers everything, like the real test would."),
            )
        )
        tasks.append(
            _task(
                test_day, "light", "Light review only",
                "Skim the cards and questions you missed. Nothing new today.",
                10, {"type": "review"},
            )
        )

    order = {t["id"]: i for i, t in enumerate(tasks)}
    tasks.sort(key=lambda t: (t["day"], order[t["id"]]))
    return tasks


def plan_view(plan: dict, today: date) -> dict:
    """Shape a stored plan for the UI: each task gets ``done`` and whether it's ``overdue``."""
    done = set(plan.get("done", []))
    tasks = [
        {**t, "done": t["id"] in done, "overdue": t["day"] < today.isoformat() and t["id"] not in done}
        for t in plan["tasks"]
    ]
    todo_today = [t for t in tasks if not t["done"] and t["day"] <= today.isoformat()]
    return {
        "tasks": tasks,
        "today": today.isoformat(),
        "done_count": sum(t["done"] for t in tasks),
        "total": len(tasks),
        # Missed days shouldn't pile up into an impossible list: suggest the oldest few first.
        "today_ids": [t["id"] for t in todo_today[:4]],
        "built_at": plan.get("built_at"),
    }
