"""Notebooks, document sources and grounded chat."""

import sqlite3

from fastapi.testclient import TestClient

from conftest import FakeClient, FakeMessages, FakeTranscriber
from rewind import documents
from rewind.api import create_app
from rewind.blocks import Block, blocks_for_prompt, passages_to_blocks
from rewind.chat import chat_sources, source_letter, valid_citations
from rewind.db import Database
from rewind.documents import read_pdf, read_text
from rewind.ingest import IngestError
from test_api import wait_done

def make_pdf(text: str) -> bytes:
    """Build a minimal valid one-page PDF containing ``text``."""
    stream = f"BT /F1 12 Tf 20 100 Td ({text}) Tj ET".encode()
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
        b"<</Length %d>>stream\n" % len(stream) + stream + b"\nendstream",
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj" % number + body + b"endobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return out


PDF = make_pdf("Mitochondria make ATP.")


def app_client(settings, messages=None):
    return TestClient(create_app(settings=settings, transcriber=FakeTranscriber(), client=FakeClient(messages)))


def test_document_blocks_keep_pages_and_split_long_paragraphs():
    long = " ".join(f"Sentence number {i} is here." for i in range(120))
    blocks = passages_to_blocks([(1, "Intro."), (1, long), (2, "Next page.")], target_chars=400)
    assert blocks[0].page == 1 and blocks[-1].page == 2 and blocks[-1].text == "Next page."
    assert all(len(b.text) <= 800 for b in blocks)
    assert all(b.is_document for b in blocks)
    assert blocks_for_prompt(blocks[:1], prefix="B:").startswith("[B:S1 p.1] ")
    # Plain text has no pages, so blocks are located by paragraph number.
    assert read_text("First paragraph here.\n\nSecond one.")[0].locator == "¶1"


def test_reads_a_pdf(tmp_path):
    path = tmp_path / "bio.pdf"
    path.write_bytes(PDF)
    blocks = read_pdf(path)
    assert [(b.page, b.text) for b in blocks] == [(1, "Mitochondria make ATP.")]


def test_old_sources_are_adopted_into_a_first_notebook(tmp_path):
    path = tmp_path / "old.db"
    db = Database(path)
    conn = sqlite3.connect(path)
    conn.execute(
        "INSERT INTO sources (id, kind, title, status, stage, progress, created_at, updated_at) "
        "VALUES ('old1', 'youtube', 'Old lecture', 'done', 'done', 1, 1, 1)"
    )
    conn.commit()
    conn.close()
    db = Database(path)  # reopening runs the adoption
    notebooks = db.list_notebooks()
    assert [n["title"] for n in notebooks] == ["My lectures"]
    assert db.get_source("old1")["notebook_id"] == notebooks[0]["id"]


def test_notebook_lifecycle_with_mixed_sources(settings, monkeypatch):
    monkeypatch.setattr(
        documents, "fetch_web_page", lambda url: ("Cell biology basics", read_text("Cells have membranes.\n\nRibosomes build proteins."))
    )
    monkeypatch.setattr("rewind.pipeline.fetch_web_page", documents.fetch_web_page)

    def no_network(*args, **kwargs):  # the YouTube job below must not reach the internet in tests
        raise IngestError("offline test")

    monkeypatch.setattr("rewind.pipeline.ingest_youtube", no_network)
    with app_client(settings) as http:
        nb = http.post("/api/notebooks", json={"title": "Biology 101"}).json()
        assert nb["source_count"] == 0

        pdf = http.post("/api/sources/file", files={"file": ("bio.pdf", PDF)}, data={"notebook_id": nb["id"]}).json()
        assert (pdf["kind"], pdf["media_type"], pdf["has_media"]) == ("pdf", "document", False)
        note = http.post(
            "/api/sources/text", json={"notebook_id": nb["id"], "title": "My notes", "text": "The Krebs cycle runs in the matrix."}
        ).json()
        web = http.post("/api/sources/web", json={"notebook_id": nb["id"], "url": "https://example.org/cells"}).json()
        audio = http.post("/api/sources/file", files={"file": ("lec.mp3", b"x")}, data={"notebook_id": nb["id"]}).json()
        for s in (pdf, note, web, audio):
            done = wait_done(http, s["id"])
            assert done["status"] == "done", done["error"]

        pdf_full = http.get(f"/api/sources/{pdf['id']}").json()
        assert pdf_full["blocks"][0]["page"] == 1 and pdf_full["transcript_source"] == "document"
        assert http.get(f"/api/sources/{web['id']}").json()["title"] == "Cell biology basics"

        full = http.get(f"/api/notebooks/{nb['id']}").json()
        assert full["source_count"] == 4
        assert full["kinds"] == ["file", "pdf", "text", "web"]
        assert sorted(s["letter"] for s in full["sources"]) == ["A", "B", "C", "D"]
        assert full["review_today"] > 0
        assert http.get(f"/api/review?notebook={nb['id']}").json()["counts"]["total"] == 8  # card + cloze per source

        assert http.patch(f"/api/notebooks/{nb['id']}", json={"title": "Bio"}).json()["title"] == "Bio"
        assert http.get(f"/api/notebooks/{nb['id']}/export/anki").status_code == 200

        # A YouTube link pasted into "web page" is treated as a video.
        yt = http.post("/api/sources/web", json={"notebook_id": nb["id"], "url": "https://youtu.be/dQw4w9WgXcQ"}).json()
        assert yt["kind"] == "youtube"
        wait_done(http, yt["id"])

        assert http.post("/api/sources/web", json={"url": "ftp://nope.example"}).status_code == 422
        assert http.post("/api/sources/text", json={"title": "x", "text": "short"}).status_code == 422
        assert http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": "missing"}).status_code == 404


def test_deleting_a_notebook_removes_its_sources_and_files(settings):
    with app_client(settings) as http:
        nb = http.post("/api/notebooks", json={"title": "Temp"}).json()
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": nb["id"]}).json()["id"]
        wait_done(http, sid)
        assert http.delete(f"/api/notebooks/{nb['id']}").status_code == 204
        assert http.get(f"/api/sources/{sid}").status_code == 404
        assert http.get(f"/api/notebooks/{nb['id']}").status_code == 404
        assert not any(settings.media_dir.iterdir())


def test_chat_streams_a_grounded_answer_and_saves_it(settings):
    messages = FakeMessages()
    with app_client(settings, messages) as http:
        nb = http.post("/api/notebooks", json={"title": "Calc"}).json()
        assert http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "hi"}).status_code == 409  # no sources yet

        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": nb["id"]}).json()["id"]
        wait_done(http, sid)

        resp = http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "What is a derivative?"})
        assert resp.status_code == 200
        assert resp.text == "A derivative is a rate of change [A:S1]."

        call = messages.stream_calls[0]
        sources_block = call["system"][1]
        assert sources_block["cache_control"] == {"type": "ephemeral"}
        assert '<source id="A" type="recording"' in sources_block["text"]
        assert "[A:S1 0:00] Today we talk about derivatives." in sources_block["text"]
        assert call["messages"] == [{"role": "user", "content": "What is a derivative?"}]

        saved = http.get(f"/api/notebooks/{nb['id']}/chat").json()
        assert [m["role"] for m in saved["messages"]] == ["user", "assistant"]
        assert saved["sources"]["A"]["id"] == sid
        assert saved["sources"]["A"]["blocks"]["S1"]["start"] == 0

        # The follow-up sends the whole conversation.
        http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "Say more"})
        assert [m["role"] for m in messages.stream_calls[1]["messages"]] == ["user", "assistant", "user"]

        assert http.delete(f"/api/notebooks/{nb['id']}/chat").status_code == 204
        assert http.get(f"/api/notebooks/{nb['id']}/chat").json()["messages"] == []


def test_chat_failure_is_reported_in_the_stream_and_not_lost(settings):
    class Broken(FakeMessages):
        def stream(self, **kwargs):
            raise RuntimeError("network down")

    with app_client(settings, Broken()) as http:
        nb = http.post("/api/notebooks", json={"title": "Calc"}).json()
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}, data={"notebook_id": nb["id"]}).json()["id"]
        wait_done(http, sid)
        resp = http.post(f"/api/notebooks/{nb['id']}/chat", json={"message": "hello?"})
        assert "Couldn't finish this answer" in resp.text


def test_citation_helpers():
    assert [source_letter(i) for i in (0, 25, 26, 27)] == ["A", "Z", "AA", "AB"]
    sources = [
        {"id": "new", "created_at": 2, "blocks": [Block("S1", 0, 1, "x").to_dict()]},
        {"id": "old", "created_at": 1, "blocks": [Block("S1", 0, 1, "y").to_dict()]},
        {"id": "pending", "created_at": 0, "blocks": None},
    ]
    entries = chat_sources(sources)
    assert [(e["letter"], e["source"]["id"]) for e in entries] == [("A", "old"), ("B", "new")]
    assert valid_citations("Yes [A:S1], also [B:S9] and [Z:S1] and again [A:S1].", entries) == ["A:S1"]
