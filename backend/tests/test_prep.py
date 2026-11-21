"""Test-prep spaces: study sets made in chat, their exports, and Canvas tests."""

import io
import sqlite3
import zipfile

import httpx
from fastapi.testclient import TestClient

from conftest import FakeClient, FakeMessages, FakeTranscriber
from rewind.api import create_app
from rewind.canvas import is_test
from rewind.chat import build_set, history_for_model
from test_api import wait_done
from test_canvas import TOKEN, fake_canvas

CARDS = {
    "title": "Derivatives deck",
    "cards": [
        {"front": "What is a derivative?", "back": "A rate of change.", "cites": ["A:S1", "A:S99", "Z:S1"]},
        {"front": "Why does it matter?", "back": "It will be on the exam.", "cites": ["[A:S1]"]},
    ],
}
TEST = {
    "title": "Practice test 1",
    "questions": [
        {"type": "multiple_choice", "question": "A derivative measures?", "choices": ["Area", "Rate of change", "Mass", "Volume"],
         "answer_index": 1, "explanation": "It is a rate of change.", "cites": ["A:S1"]},
        {"type": "true_false", "question": "A derivative measures area.", "is_true": False, "explanation": "No, rate of change.", "cites": ["A:S1"]},
        {"type": "short_answer", "question": "Explain a derivative.", "model_answer": "How fast a function changes.",
         "key_points": ["rate", "change"], "explanation": "See the definition.", "cites": ["A:S1"]},
    ],
}


def notebook_with_source(http, title="Calc"):
    nb = http.post("/api/notebooks", json={"title": title}).json()
    sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": nb["id"]}).json()["id"]
    wait_done(http, sid)
    return nb, sid


def test_chat_makes_a_flashcard_deck_with_sonnet(settings):
    messages = FakeMessages(rounds=[(["Sure. "], ("create_flashcards", CARDS)), (["Made 2 cards. Try Learn mode."], None)])
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        nb, sid = notebook_with_source(http)
        text = http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "make flashcards"}).text

        sets = http.get(f"/api/notebooks/{nb['id']}").json()["sets"]
        assert [(x["kind"], x["title"], x["count"]) for x in sets] == [("flashcards", "Derivatives deck", 2)]
        set_id = sets[0]["id"]
        assert "[[making:flashcards]]" in text and f"[[set:{set_id}]]" in text and text.endswith("Try Learn mode.")

        first, second = messages.stream_calls
        assert first["model"] == "claude-sonnet-5-5"
        assert {t["name"] for t in first["tools"]} == {"create_flashcards", "create_practice_test"}
        # The second round carries the tool call and its result back to the model.
        assert second["messages"][-1]["content"][0]["type"] == "tool_result"
        assert "Saved" in second["messages"][-1]["content"][0]["content"]

        saved = http.get(f"/api/notebooks/{nb['id']}/chat").json()
        assert "[[making:" not in saved["messages"][1]["content"]  # progress notes aren't saved
        assert saved["sets"][set_id]["title"] == "Derivatives deck"

        full = http.get(f"/api/sets/{set_id}").json()
        # Citations to blocks that don't exist are dropped; real ones resolve to the passage.
        assert full["items"][0]["cites"] == [{"source_id": sid, "block_id": "S1"}]
        assert full["refs"][f"{sid}:S1"]["text"].startswith("Today we talk")
        assert full["notebook_title"] == "Calc"

        # The next question tells the model, in words, that the set exists.
        http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "thanks"})
        history = messages.stream_calls[-1]["messages"]
        assert 'I saved the study set "Derivatives deck" here.' in history[1]["content"]

        assert http.delete(f"/api/sets/{set_id}").status_code == 204
        assert http.get(f"/api/sets/{set_id}").status_code == 404


def test_invalid_tool_input_is_sent_back_for_a_retry(settings):
    bad = {"title": "Broken", "questions": [{"type": "multiple_choice", "question": "Q?", "choices": ["a", "b"], "answer_index": 5, "explanation": "", "cites": []}]}
    messages = FakeMessages(rounds=[([], ("create_practice_test", bad)), ([], ("create_practice_test", TEST)), (["Done."], None)])
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        nb, _ = notebook_with_source(http)
        http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "practice test please"})
        retry_result = messages.stream_calls[1]["messages"][-1]["content"][0]
        assert retry_result["is_error"] is True and "answer_index" in retry_result["content"]
        sets = http.get(f"/api/notebooks/{nb['id']}").json()["sets"]
        assert [(x["kind"], x["count"]) for x in sets] == [("test", 3)]  # only the valid one was saved


def test_set_exports(settings):
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient())) as http:
        nb, sid = notebook_with_source(http)
        db = http.app.state.db
        entries = [{"letter": "A", "source": db.get_source(sid)}]
        deck = db.create_study_set(nb["id"], *build_set("create_flashcards", CARDS, entries))
        test = db.create_study_set(nb["id"], *build_set("create_practice_test", TEST, entries))

        tsv = http.get(f"/api/sets/{deck['id']}/export?format=tsv").text
        assert tsv.splitlines()[0] == "What is a derivative?\tA rate of change."
        csv_text = http.get(f"/api/sets/{test['id']}/export?format=csv").text
        assert "A. Area" in csv_text and "B. Rate of change" in csv_text and "True or false: A derivative measures area." in csv_text

        anki = http.get(f"/api/sets/{test['id']}/export?format=anki")
        assert anki.headers["content-disposition"].endswith('practice-test-1.apkg"')
        with zipfile.ZipFile(io.BytesIO(anki.content)) as z:
            name = "collection.anki21" if "collection.anki21" in z.namelist() else "collection.anki2"
            path = settings.data_dir / "set.anki2"
            path.write_bytes(z.read(name))
        notes = [r[0] for r in sqlite3.connect(path).execute("SELECT flds FROM notes")]
        assert len(notes) == 3 and any("Today we talk about derivatives." in n for n in notes)  # the quoted passage
        assert http.get(f"/api/sets/{deck['id']}/export?format=pdf").status_code == 422

        # Deleting the notebook removes its sets.
        http.delete(f"/api/notebooks/{nb['id']}")
        assert http.get(f"/api/sets/{deck['id']}").status_code == 404


def test_history_markers_and_test_detection():
    history = [{"role": "assistant", "content": "Here.\n\n[[set:abc123]]\n\nEnjoy."}, {"role": "assistant", "content": "[[set:ffff]]"}]
    out = history_for_model(history, {"abc123": "Deck"})
    assert out[0]["content"] == 'Here.\n\n(I saved the study set "Deck" here.)\n\nEnjoy.'
    assert "since deleted it" in out[1]["content"] and "untitled" not in out[1]["content"]
    assert is_test("quiz", "Chapter 3") and is_test("assignment", "Unit 4 Exam") and is_test("assignment", "Midterm")
    assert not is_test("assignment", "Lab report") and not is_test("assignment", "Protest essay")


def test_a_canvas_test_gets_its_own_prep_notebook(settings):
    app = create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(), canvas_transport=httpx.MockTransport(fake_canvas))
    with TestClient(app) as http:
        http.post("/api/canvas/connect", json={"url": "school.instructure.com", "token": TOKEN})
        items = http.get("/api/canvas/dashboard").json()["items"]
        quiz = next(i for i in items if i["title"] == "Mitosis quiz")
        lab = next(i for i in items if i["title"] == "Cell lab report")
        assert quiz["is_test"] is True and lab["is_test"] is False and quiz["prep_notebook_id"] is None

        body = {"title": quiz["title"], "canvas_item": {"id": quiz["id"], "due_at": quiz["due_at"], "course": quiz["course"], "course_id": quiz["course_id"]}}
        nb = http.post("/api/notebooks", json=body).json()
        assert (nb["title"], nb["course_name"], nb["due_at"]) == ("Mitosis quiz", "Biology 101", quiz["due_at"])
        assert http.post("/api/notebooks", json=body).json()["id"] == nb["id"]  # one prep space per test

        again = http.get("/api/canvas/dashboard").json()["items"]
        assert next(i for i in again if i["id"] == quiz["id"])["prep_notebook_id"] == nb["id"]


def test_web_lookup_is_opt_in_and_works_without_sources(settings):
    messages = FakeMessages()
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        nb, _ = notebook_with_source(http)
        http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "what is a derivative?"})
        plain = messages.stream_calls[-1]
        assert "web_search" not in {t["name"] for t in plain["tools"]}
        assert "turned on web lookup" not in plain["system"][0]["text"]
        # With lookup off, the model is told so, and told that earlier web answers were real.
        assert "Web lookup is off for this message" in plain["system"][0]["text"]
        assert "that search really happened" in plain["system"][0]["text"]

        http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "who invented calculus?", "lookup": True})
        looked = messages.stream_calls[-1]
        assert {t["name"] for t in looked["tools"]} == {"create_flashcards", "create_practice_test", "web_search"}
        assert "turned on web lookup" in looked["system"][0]["text"]
        assert "Web lookup is off" not in looked["system"][0]["text"]
        assert looked["system"][1]["text"] == plain["system"][1]["text"]  # sources block unchanged, so it stays cached

        empty = http.post("/api/notebooks", json={"title": "Empty"}).json()
        assert http.post(f"/api/notebooks/{empty['id']}/chat", json={"message": "hi"}).status_code == 409
        ok = http.post(f"/api/notebooks/{empty['id']}/chat", json={"message": "what is ATP?", "lookup": True})
        assert ok.status_code == 200 and "no sources yet" in messages.stream_calls[-1]["system"][1]["text"]


def test_a_paused_web_search_is_continued(settings):
    from types import SimpleNamespace

    from conftest import FakeStream

    class Pausing(FakeMessages):
        def stream(self, **kwargs):
            self.stream_calls.append({**kwargs, "messages": list(kwargs["messages"])})
            if len(self.stream_calls) == 1:
                stream = FakeStream(["Searching. "])
                stream.get_final_message = lambda: SimpleNamespace(stop_reason="pause_turn", content=[SimpleNamespace(type="text", text="Searching. ")])
                return stream
            return FakeStream(["Found it."])

    messages = Pausing()
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        nb, _ = notebook_with_source(http)
        text = http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "look this up", "lookup": True}).text
        assert text == "Searching. Found it."
        assert messages.stream_calls[1]["messages"][-1]["role"] == "assistant"  # the paused turn was sent back
