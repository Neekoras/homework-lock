import time

from fastapi.testclient import TestClient

from conftest import FakeClient, FakeTranscriber
from rewind.api import create_app


def make_client(settings, transcriber=None, client=None):
    app = create_app(settings=settings, transcriber=transcriber or FakeTranscriber(), client=client or FakeClient())
    return TestClient(app)


def wait_done(http, source_id, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        source = http.get(f"/api/sources/{source_id}").json()
        if source["status"] in ("done", "error"):
            return source
        time.sleep(0.05)
    raise AssertionError("job did not finish")


def test_upload_file_runs_the_whole_pipeline(settings):
    transcriber = FakeTranscriber()
    with make_client(settings, transcriber) as http:
        resp = http.post("/api/sources/file", files={"file": ("calc-lecture.mp3", b"fake audio", "audio/mpeg")})
        assert resp.status_code == 201
        created = resp.json()
        assert created["title"] == "calc-lecture"
        assert created["media_type"] == "audio"

        source = wait_done(http, created["id"])
        assert source["status"] == "done", source.get("error")
        assert source["transcript_source"] == "whisper"
        assert source["blocks"][0]["id"] == "S1"
        assert source["kit"]["flashcards"][0]["front"] == "What is a derivative?"
        assert source["receipt_summary"]["score"] == 1.0
        assert set(source["receipts"]) == {"note.0.0", "term.0", "card.0", "quiz.0", "highlight.0", "cloze.0", "tf.0", "short.0"}
        assert transcriber.paths[0].read_bytes() == b"fake audio"

        media = http.get(f"/api/sources/{created['id']}/media", headers={"Range": "bytes=0-3"})
        assert media.status_code == 206
        assert media.content == b"fake"

        listing = http.get("/api/sources").json()
        assert listing[0]["id"] == created["id"]
        assert "kit" not in listing[0]


def test_rejects_unsupported_files_and_bad_links(settings):
    with make_client(settings) as http:
        assert http.post("/api/sources/file", files={"file": ("setup.exe", b"x")}).status_code == 422
        assert http.post("/api/sources/youtube", json={"url": "https://vimeo.com/1"}).status_code == 422


def test_failed_generation_reports_error_and_retry_reuses_transcript(settings):
    class FailingOnce:
        def __init__(self):
            from conftest import FakeMessages

            self.inner = FakeMessages()
            self.fail = True

        def parse(self, **kwargs):
            if self.fail:
                self.fail = False
                from rewind.kit import GenerationError

                raise GenerationError("boom")
            return self.inner.parse(**kwargs)

    transcriber = FakeTranscriber()
    client = FakeClient()
    client.beta.messages = FailingOnce()
    with make_client(settings, transcriber, client) as http:
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}).json()["id"]
        failed = wait_done(http, sid)
        assert failed["status"] == "error" and failed["error"] == "boom"
        assert failed["blocks"]  # transcript was saved before the failure

        assert http.post(f"/api/sources/{sid}/retry").status_code == 200
        done = wait_done(http, sid)
        assert done["status"] == "done"
        assert len(transcriber.paths) == 1  # retry didn't transcribe again


def test_delete_removes_source_and_media(settings):
    with make_client(settings) as http:
        sid = http.post("/api/sources/file", files={"file": ("a.wav", b"x")}).json()["id"]
        wait_done(http, sid)
        assert http.delete(f"/api/sources/{sid}").status_code == 204
        assert http.get(f"/api/sources/{sid}").status_code == 404
        assert not any(settings.media_dir.iterdir())
