import pytest

from rewind.ingest import IngestError, media_type_for, youtube_id


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
        "https://youtu.be/dQw4w9WgXcQ?si=abc",
        "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        "https://www.youtube.com/embed/dQw4w9WgXcQ",
        "https://www.youtube.com/live/dQw4w9WgXcQ",
    ],
)
def test_youtube_id_variants(url):
    assert youtube_id(url) == "dQw4w9WgXcQ"


@pytest.mark.parametrize(
    "url", ["https://vimeo.com/123", "https://www.youtube.com/watch?v=short", "not a url", "https://www.youtube.com/@channel"]
)
def test_youtube_id_rejects_non_videos(url):
    assert youtube_id(url) is None


def test_media_type_for():
    assert media_type_for("lecture.MP3") == "audio"
    assert media_type_for("class.mov") == "video"
    with pytest.raises(IngestError):
        media_type_for("setup.exe")
