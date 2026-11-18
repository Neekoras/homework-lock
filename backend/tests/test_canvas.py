"""Canvas connection and homework dashboard, against a fake Canvas."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from conftest import FakeClient, FakeTranscriber
from rewind.api import create_app
from rewind.canvas import CanvasError, normalize_base_url, normalize_item

TOKEN = "canvas-test-token-123"
NOW = datetime.now(timezone.utc)


def iso(days: float) -> str:
    return (NOW + timedelta(days=days)).isoformat()


def fake_canvas(request: httpx.Request) -> httpx.Response:
    if request.url.host != "school.instructure.com":
        return httpx.Response(404, text="not canvas")
    if request.headers.get("authorization") != f"Bearer {TOKEN}":
        return httpx.Response(401, json={"errors": [{"message": "Invalid access token."}]})
    path = request.url.path
    if path == "/api/v1/users/self":
        return httpx.Response(200, json={"id": 7, "name": "Dana Lee", "short_name": "Dana", "avatar_url": "https://school.instructure.com/a.png"})
    if path == "/api/v1/courses":
        return httpx.Response(200, json=[{"id": 11, "name": "Biology 101", "course_code": "BIO101"}, {"id": 12, "access_restricted_by_date": True}])
    if path == "/api/v1/planner/items":
        return httpx.Response(
            200,
            json=[
                {"plannable_type": "assignment", "plannable_id": 1, "course_id": 11, "context_name": "Biology 101",
                 "html_url": "/courses/11/assignments/1", "submissions": {"submitted": False, "missing": True},
                 "plannable": {"title": "Cell lab report", "due_at": iso(-2), "points_possible": 20}},
                {"plannable_type": "quiz", "plannable_id": 2, "course_id": 11, "context_name": "Biology 101",
                 "html_url": "/courses/11/quizzes/2", "submissions": False,
                 "plannable": {"title": "Mitosis quiz", "due_at": iso(1), "points_possible": 10}},
                {"plannable_type": "assignment", "plannable_id": 3, "course_id": 11, "context_name": "Biology 101",
                 "html_url": "/courses/11/assignments/3", "submissions": {"submitted": True},
                 "plannable": {"title": "Old finished homework", "due_at": iso(-5)}},
                {"plannable_type": "assignment", "plannable_id": 4, "course_id": 11, "context_name": "Biology 101",
                 "html_url": "/courses/11/assignments/4", "submissions": {"submitted": True},
                 "plannable": {"title": "Reading response", "due_at": iso(2)}},
                {"plannable_type": "announcement", "plannable_id": 5, "plannable": {"title": "Welcome"}},
            ],
        )
    return httpx.Response(404)


@pytest.fixture
def http(settings):
    app = create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(), canvas_transport=httpx.MockTransport(fake_canvas))
    with TestClient(app) as client:
        yield client


def test_normalize_base_url():
    assert normalize_base_url("School.Instructure.com/login/canvas") == "https://school.instructure.com"
    assert normalize_base_url("https://canvas.uni.edu/courses/5?x=1") == "https://canvas.uni.edu"
    for bad in ("", "http://school.instructure.com", "not a url"):
        with pytest.raises(CanvasError):
            normalize_base_url(bad)


def test_connect_shows_name_and_never_returns_the_token(http):
    assert http.get("/api/canvas").json() == {"connected": False}
    assert http.get("/api/canvas/dashboard").status_code == 409

    resp = http.post("/api/canvas/connect", json={"url": "school.instructure.com/login", "token": TOKEN})
    assert resp.status_code == 200
    status = http.get("/api/canvas").json()
    assert status == {
        "connected": True, "school": "school.instructure.com", "name": "Dana Lee", "short_name": "Dana",
        "avatar_url": "https://school.instructure.com/a.png",
    }
    assert TOKEN not in resp.text and TOKEN not in http.get("/api/canvas").text

    assert http.delete("/api/canvas").status_code == 204
    assert http.get("/api/canvas").json() == {"connected": False}


def test_connect_errors_are_specific(http):
    bad_token = http.post("/api/canvas/connect", json={"url": "school.instructure.com", "token": "wrong-token-000"})
    assert bad_token.status_code == 422 and "access token" in bad_token.json()["detail"]
    not_canvas = http.post("/api/canvas/connect", json={"url": "https://example.com", "token": TOKEN})
    assert not_canvas.status_code == 422 and "Canvas site" in not_canvas.json()["detail"]
    assert http.get("/api/canvas").json() == {"connected": False}


def test_dashboard_lists_open_work_and_links_course_notebooks(http):
    http.post("/api/canvas/connect", json={"url": "school.instructure.com", "token": TOKEN})
    data = http.get("/api/canvas/dashboard").json()

    assert [c["name"] for c in data["courses"]] == ["Biology 101"]  # the restricted course has no name
    titles = [i["title"] for i in data["items"]]
    assert titles == ["Cell lab report", "Mitosis quiz", "Reading response"]  # by due date; old finished work dropped
    lab, quiz, reading = data["items"]
    assert (lab["status"], quiz["status"], reading["status"]) == ("missing", "todo", "done")
    assert lab["url"] == "https://school.instructure.com/courses/11/assignments/1"
    assert quiz["type_label"] == "Quiz" and quiz["points"] == 10
    assert lab["notebook_id"] is None

    nb = http.post("/api/notebooks", json={"title": "Biology 101", "canvas_course_id": "11"}).json()
    again = http.post("/api/notebooks", json={"title": "Biology 101", "canvas_course_id": "11"}).json()
    assert again["id"] == nb["id"]  # one notebook per course
    linked = http.get("/api/canvas/dashboard").json()
    assert linked["courses"][0]["notebook_id"] == nb["id"]
    assert linked["items"][0]["notebook_id"] == nb["id"]


def test_item_links_only_point_at_the_canvas_site():
    item = normalize_item({"plannable_type": "assignment", "plannable_id": 1, "html_url": "javascript:alert(1)", "plannable": {}}, "https://x.instructure.com")
    assert item["url"] is None and item["title"] == "Untitled"


def test_mcp_tools_read_notebooks_sources_and_homework(http):
    from rewind.mcp_server import RewindTools
    from test_study import done_source

    db = http.app.state.db
    tools = RewindTools(db, http.app.state.canvas)
    assert "isn't connected" in tools.upcoming_assignments()

    source = done_source(db)
    db.update_source(source["id"], notebook_id=db.create_notebook("Calc")["id"])
    notebooks = tools.list_notebooks()
    assert notebooks[0]["sources"][0] == {"id": source["id"], "title": "Derivatives", "kind": "youtube", "status": "done"}
    assert tools.get_notes(source["id"]).startswith("# Derivatives")
    assert "No study kit" in tools.get_notes("missing")

    hits = tools.search_sources("what is a derivative rate")
    assert hits[0]["where"] == "1:01" and "rate of change" in hits[0]["text"]
    assert tools.search_sources("zzzz") == []

    http.post("/api/canvas/connect", json={"url": "school.instructure.com", "token": TOKEN})
    upcoming = tools.upcoming_assignments(days=14)
    assert [u["title"] for u in upcoming] == ["Cell lab report", "Mitosis quiz"]  # finished work is left out
    assert upcoming[0]["status"] == "missing"
