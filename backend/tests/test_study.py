"""Spaced repetition, settings, exports and explain mode."""

import io
import sqlite3
import time
import zipfile

from fastapi.testclient import TestClient

from conftest import FakeClient, FakeMessages, FakeTranscriber
from rewind import srs
from rewind.api import create_app
from rewind.db import Database
from rewind.explain import ExplainFeedback
from rewind.options import StudyOptions
from test_api import wait_done


def done_source(db: Database, sid_suffix: str = "") -> dict:
    from conftest import sample_kit

    s = db.create_source(kind="youtube", title=f"Calc{sid_suffix}", youtube_id="dQw4w9WgXcQ", url="https://youtu.be/x")
    db.update_source(
        s["id"], status="done", stage="done", kit=sample_kit(),
        blocks=[{"id": "S1", "start": 61.0, "end": 80.0, "text": "A derivative is a rate of change."}],
    )
    return db.get_source(s["id"])


def test_kit_cards_cover_selected_kinds(tmp_path):
    db = Database(tmp_path / "t.db")
    source = done_source(db)
    kinds = [c["kind"] for c in srs.kit_cards(source)]
    assert kinds == ["card", "cloze", "term"]
    cloze = srs.kit_cards(source, ["cloze"])[0]
    assert cloze["back"] == "A derivative is the rate of change of a function."


def test_review_schedules_cards_and_limits_new_cards(tmp_path):
    db = Database(tmp_path / "t.db")
    sources = [done_source(db, "a"), done_source(db, "b")]
    study = StudyOptions(new_cards_per_day=3)
    lt = time.localtime()
    now = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 12, 0, 0, 0, 0, -1))  # noon, so +20 min stays "today"

    q = srs.build_queue(db, sources, study, now)
    assert q["counts"]["new"] == 3 and q["counts"]["due"] == 0
    # New cards interleave sources instead of finishing one first.
    assert [c["source_id"] for c in q["queue"][:2]] == [sources[0]["id"], sources[1]["id"]]
    # Button labels: "again" comes back sooner than "easy".
    assert q["queue"][0]["intervals"][1] < q["queue"][0]["intervals"][4]

    first = q["queue"][0]
    again = srs.review(db, first["source_id"], first["kind"], first["index"], 1, study, now)
    assert again["interval"] < 15 * 60  # relearn within minutes

    easy_card = q["queue"][1]
    easy = srs.review(db, easy_card["source_id"], easy_card["kind"], easy_card["index"], 4, study, now)
    assert easy["interval"] > 24 * 3600

    later = srs.build_queue(db, sources, study, now + 20 * 60)
    assert later["counts"]["due"] == 1  # the "again" card is due; the "easy" one isn't
    assert later["counts"]["new"] == 1  # 3 per day, 2 already introduced
    assert later["counts"]["learned"] == 2


def test_settings_round_trip_and_validation(settings):
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient())) as http:
        current = http.get("/api/settings").json()
        assert current["study"]["new_cards_per_day"] == 20
        current["study"]["new_cards_per_day"] = 50
        current["generation"]["difficulty"] = "challenging"
        assert http.put("/api/settings", json=current).status_code == 200
        assert http.get("/api/settings").json()["generation"]["difficulty"] == "challenging"
        current["study"]["desired_retention"] = 2
        assert http.put("/api/settings", json=current).status_code == 422


def test_regenerate_with_options_resets_review_history(settings):
    messages = FakeMessages()
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}).json()["id"]
        wait_done(http, sid)
        assert http.post("/api/review", json={"source_id": sid, "kind": "card", "index": 0, "rating": 3}).status_code == 200
        assert http.get(f"/api/sources/{sid}").json()["progress_srs"]["learned"] == 1

        resp = http.post(f"/api/sources/{sid}/retry", json={"options": {"flashcards": 25, "cloze": 0, "true_false": 0, "short_answer": 0}})
        assert resp.status_code == 200
        source = wait_done(http, sid)
        assert source["options"]["flashcards"] == 25
        assert source["progress_srs"]["learned"] == 0
        last_practice = [c for c in messages.calls if c["output_format"].__name__ == "PracticePart"][-1]
        assert "flashcards: about 25" in last_practice["messages"][0]["content"]

        bad = http.post("/api/review", json={"source_id": sid, "kind": "card", "index": 99, "rating": 3})
        assert bad.status_code == 404


def test_exports(settings):
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient())) as http:
        sid = done_source(http.app.state.db)["id"]

        anki = http.get(f"/api/sources/{sid}/export?format=anki&include=cards,cloze,terms")
        assert anki.status_code == 200
        assert anki.headers["content-disposition"].endswith('.apkg"')
        with zipfile.ZipFile(io.BytesIO(anki.content)) as z:
            db_name = "collection.anki21" if "collection.anki21" in z.namelist() else "collection.anki2"
            path = settings.data_dir / "x.anki2"
            path.write_bytes(z.read(db_name))
        conn = sqlite3.connect(path)
        fields = [r[0] for r in conn.execute("SELECT flds FROM notes")]
        assert len(fields) == 3  # one flashcard, one cloze, one term
        assert any("{{c1::rate of change}}" in f for f in fields)
        assert any("watch?v=dQw4w9WgXcQ&amp;t=61s" in f or "watch?v=dQw4w9WgXcQ&t=61s" in f for f in fields)

        tsv = http.get(f"/api/sources/{sid}/export?format=tsv&include=cards,cloze").text
        assert tsv.splitlines() == [
            "What is a derivative?\tA rate of change.",
            "A derivative is the ____ of a function.\trate of change",
        ]
        csv_text = http.get(f"/api/sources/{sid}/export?format=csv&include=terms").text
        assert "Derivative,Instantaneous rate of change.,term,1:01,https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=61s" in csv_text
        md = http.get(f"/api/sources/{sid}/export?format=md").text
        assert md.startswith("# Derivatives") and "[1:01](https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=61s)" in md

        assert http.get(f"/api/sources/{sid}/export?format=pdf").status_code == 422
        assert http.get(f"/api/sources/{sid}/export?include=bogus").status_code == 422
        assert http.get("/api/export/anki").status_code == 200


def test_explain_returns_feedback_with_valid_citations_only(settings):
    class ExplainMessages(FakeMessages):
        def parse(self, **kwargs):
            from types import SimpleNamespace

            if kwargs["output_format"] is ExplainFeedback:
                self.calls.append(kwargs)
                fb = ExplainFeedback(
                    verdict="partial", summary="Good start.", got_right=["rate of change"],
                    missing=[{"point": "It's at a single point.", "cites": ["S1", "S404"]}],
                    misconceptions=[], follow_up="What's the derivative of a constant?",
                )
                return SimpleNamespace(stop_reason="end_turn", parsed_output=fb)
            return super().parse(**kwargs)

    messages = ExplainMessages()
    with TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages))) as http:
        sid = done_source(http.app.state.db)["id"]
        resp = http.post(f"/api/sources/{sid}/explain", json={"topic": "Derivative", "explanation": "how fast it changes"})
        assert resp.status_code == 200
        assert resp.json()["missing"][0]["cites"] == ["S1"]
        assert "how fast it changes" in messages.calls[0]["messages"][0]["content"]
        assert http.post(f"/api/sources/{sid}/explain", json={"topic": "x", "explanation": ""}).status_code == 422


def test_new_card_allowance_resets_at_midnight(tmp_path):
    db = Database(tmp_path / "t.db")
    sources = [done_source(db)]
    study = StudyOptions(new_cards_per_day=1)
    lt = time.localtime()
    late = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 23, 50, 0, 0, 0, -1))
    card = srs.build_queue(db, sources, study, late)["queue"][0]
    srs.review(db, card["source_id"], card["kind"], card["index"], 3, study, late)
    assert srs.build_queue(db, sources, study, late + 60)["counts"]["new"] == 0
    assert srs.build_queue(db, sources, study, late + 30 * 60)["counts"]["new"] == 1  # next day
