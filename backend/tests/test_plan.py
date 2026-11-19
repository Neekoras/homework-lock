"""Study plans built back from a test date."""

from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient

from conftest import FakeClient, FakeTranscriber
from rewind.api import create_app
from rewind.plan import build_plan, plan_view
from test_api import wait_done

TODAY = date(2026, 11, 2)
SOURCES = [{"id": "a", "title": "Lecture 1", "status": "done"}, {"id": "b", "title": "Chapter 9", "status": "done"}]


def due(days: int) -> str:
    return datetime.combine(TODAY + timedelta(days=days), datetime.min.time().replace(hour=14)).isoformat()


def days_of(tasks, kind):
    return [(date.fromisoformat(t["day"]) - TODAY).days for t in tasks if t["kind"] == kind]


def test_ten_day_plan_spaces_reviews_and_ends_with_a_final_test():
    tasks = build_plan(due(10), SOURCES, TODAY)
    assert [t["kind"] for t in tasks if t["day"] == TODAY.isoformat()] == ["pretest", "learn", "cards"]
    assert days_of(tasks, "learn") == [0, 2]  # sources spread over the first half
    assert days_of(tasks, "review") == [1, 2, 4, 7, 9]  # widening gaps, plus the last study day
    assert days_of(tasks, "practice") == [6] and days_of(tasks, "explain") == [7]
    assert days_of(tasks, "final") == [9]
    assert days_of(tasks, "light") == [10]  # the day of the test: nothing new
    assert len({t["id"] for t in tasks}) == len(tasks)
    assert all(t["minutes"] <= 25 for t in tasks)  # every task is small
    assert tasks == sorted(tasks, key=lambda t: t["day"])


def test_short_notice_plans_still_make_sense():
    tomorrow = build_plan(due(1), SOURCES, TODAY)
    assert [t["kind"] for t in tomorrow] == ["pretest", "learn", "learn", "cards", "final", "light"]
    assert days_of(tomorrow, "final") == [0] and days_of(tomorrow, "light") == [1]

    today = build_plan(due(0), SOURCES, TODAY)
    assert {t["day"] for t in today} == {TODAY.isoformat()}
    assert "final" not in [t["kind"] for t in today]

    empty = build_plan(due(5), [], TODAY)
    assert empty[0]["kind"] == "add" and "learn" not in [t["kind"] for t in empty]

    far = build_plan(due(120), SOURCES, TODAY)  # plans start at most six weeks out
    assert min(days_of(far, "pretest")) == 120 - 42


def test_view_marks_overdue_and_limits_what_today_asks_for():
    tasks = build_plan(due(10), SOURCES, TODAY)
    plan = {"tasks": tasks, "done": ["pretest"]}
    view = plan_view(plan, TODAY + timedelta(days=5))
    assert view["done_count"] == 1 and view["total"] == len(tasks)
    overdue = [t["id"] for t in view["tasks"] if t["overdue"]]
    assert "learn:a" in overdue and "pretest" not in overdue
    # Five days of missed work is more than four tasks; only the oldest four are asked for today.
    assert len(view["today_ids"]) == 4 and view["today_ids"][0] == "learn:a"


def test_plan_endpoints(settings):
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient())) as http:
        nb = http.post("/api/notebooks", json={"title": "Bio final"}).json()
        assert http.get(f"/api/notebooks/{nb['id']}/plan").status_code == 409  # no test date yet
        assert http.get("/api/plan/today").json() == []

        when = (datetime.now().astimezone() + timedelta(days=6)).isoformat()
        assert http.patch(f"/api/notebooks/{nb['id']}", json={"due_at": "next tuesday"}).status_code == 422
        patched = http.patch(f"/api/notebooks/{nb['id']}", json={"due_at": when}).json()
        assert patched["due_at"] == when and patched["title"] == "Bio final"

        plan = http.get(f"/api/notebooks/{nb['id']}/plan").json()
        assert plan["tasks"][0]["kind"] == "add"  # nothing uploaded yet
        assert plan["today_ids"][:2] == ["add", "pretest"]

        today = http.get("/api/plan/today").json()
        assert [t["notebook_title"] for t in today] == ["Bio final"] * len(today) and today[0]["id"] == "add"

        done = http.post(f"/api/notebooks/{nb['id']}/plan/tasks/pretest", json={"done": True}).json()
        assert done["done_count"] == 1
        assert http.post(f"/api/notebooks/{nb['id']}/plan/tasks/nope", json={"done": True}).status_code == 404

        # After adding material, rebuilding swaps "add" for learning that source and keeps what was done.
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": nb["id"]}).json()["id"]
        wait_done(http, sid)
        assert http.get(f"/api/notebooks/{nb['id']}/plan").json()["tasks"][0]["kind"] == "add"  # stored plan is stable
        rebuilt = http.post(f"/api/notebooks/{nb['id']}/plan/rebuild").json()
        kinds = [t["kind"] for t in rebuilt["tasks"]]
        assert "add" not in kinds and f"learn:{sid}" in [t["id"] for t in rebuilt["tasks"]]
        assert next(t for t in rebuilt["tasks"] if t["id"] == "pretest")["done"] is True

        undone = http.post(f"/api/notebooks/{nb['id']}/plan/tasks/pretest", json={"done": False}).json()
        assert undone["done_count"] == 0

        # Changing the date makes a fresh plan; clearing it removes the plan.
        http.patch(f"/api/notebooks/{nb['id']}", json={"due_at": ""})
        assert http.get(f"/api/notebooks/{nb['id']}/plan").status_code == 409
        assert http.get(f"/api/notebooks/{nb['id']}").json()["due_at"] is None


def test_past_tests_drop_out_of_today(settings):
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient())) as http:
        nb = http.post("/api/notebooks", json={"title": "Old quiz"}).json()
        past = (datetime.now().astimezone() - timedelta(days=3)).isoformat()
        http.patch(f"/api/notebooks/{nb['id']}", json={"due_at": past})
        assert http.get("/api/plan/today").json() == []
