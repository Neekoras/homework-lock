"""Turn an input (YouTube link or local media file) into transcript cues.

YouTube: use the video's human-made captions when it has them (instant, free),
otherwise download only the audio and transcribe it locally with Whisper.
Files: transcribe locally with Whisper (faster-whisper decodes audio and video
containers itself through PyAV).
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol
from urllib.parse import parse_qs, urlparse

from .blocks import Cue
from .captions import parse_vtt

ProgressFn = Callable[[float], None]

AUDIO_EXTS = {".mp3", ".m4a", ".wav", ".aac", ".flac", ".ogg", ".opus", ".wma"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}

_YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


class IngestError(Exception):
    """A user-facing problem with the input (bad link, no audio, ...)."""


def youtube_id(url: str) -> str | None:
    """Extract the 11-character video id from the common YouTube URL shapes."""
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return None
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    candidate: str | None = None
    if host == "youtu.be":
        candidate = parsed.path.lstrip("/").split("/")[0]
    elif host in {"youtube.com", "music.youtube.com", "youtube-nocookie.com"}:
        if parsed.path == "/watch":
            candidate = parse_qs(parsed.query).get("v", [None])[0]
        else:
            parts = parsed.path.strip("/").split("/")
            if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
                candidate = parts[1]
    return candidate if candidate and _YT_ID.match(candidate) else None


def media_type_for(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in VIDEO_EXTS:
        return "video"
    raise IngestError(f"Unsupported file type '{ext}'. Use audio, video, PDF, text or Markdown.")


class Transcriber(Protocol):
    def transcribe(self, path: Path, on_progress: ProgressFn) -> tuple[list[Cue], float]: ...


class WhisperTranscriber:
    """Local speech-to-text with faster-whisper. The model loads once, lazily."""

    def __init__(self, model_size: str, device: str = "auto", compute_type: str = "int8"):
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        with self._lock:
            if self._model is None:
                from faster_whisper import WhisperModel

                self._model = WhisperModel(self.model_size, device=self.device, compute_type=self.compute_type)
        return self._model

    def transcribe(self, path: Path, on_progress: ProgressFn) -> tuple[list[Cue], float]:
        model = self._load()
        try:
            segments, info = model.transcribe(str(path), vad_filter=True, beam_size=5)
        except Exception as exc:  # PyAV raises a variety of decode errors
            raise IngestError(f"Couldn't read audio from this file ({exc}).") from exc
        duration = float(info.duration or 0)
        cues: list[Cue] = []
        for seg in segments:  # a generator: transcription happens while iterating
            cues.append(Cue(start=float(seg.start), end=float(seg.end), text=seg.text))
            if duration:
                on_progress(min(1.0, seg.end / duration))
        if not cues:
            raise IngestError("No speech was found in this audio.")
        return cues, duration


@dataclass
class YouTubeResult:
    title: str
    duration: float
    cues: list[Cue]
    transcript_source: str  # captions | whisper


def _pick_caption_url(tracks: dict, prefer: tuple[str, ...]) -> str | None:
    for lang in prefer:
        for key, formats in tracks.items():
            if key == lang or (lang == "en" and key.startswith("en-") and key != "en-orig"):
                for fmt in formats or []:
                    if fmt.get("ext") == "vtt" and fmt.get("url"):
                        return fmt["url"]
    return None


def ingest_youtube(
    url: str,
    media_dir: Path,
    transcriber: Transcriber,
    on_stage: Callable[[str], None],
    on_progress: ProgressFn,
    use_auto_captions: bool = False,
) -> YouTubeResult:
    import yt_dlp

    video_id = youtube_id(url)
    if not video_id:
        raise IngestError("That doesn't look like a YouTube video link.")
    canonical = f"https://www.youtube.com/watch?v={video_id}"

    opts = {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True}
    with yt_dlp.YoutubeDL(opts) as ydl:
        try:
            info = ydl.extract_info(canonical, download=False)
        except yt_dlp.utils.DownloadError as exc:
            raise IngestError(f"YouTube wouldn't share this video: {exc}") from exc
        title = info.get("title") or canonical
        duration = float(info.get("duration") or 0)

        caption_url = _pick_caption_url(info.get("subtitles") or {}, ("en",))
        if not caption_url and use_auto_captions:
            caption_url = _pick_caption_url(info.get("automatic_captions") or {}, ("en-orig", "en"))
        if caption_url:
            vtt = ydl.urlopen(caption_url).read().decode("utf-8", errors="replace")
            cues = parse_vtt(vtt)
            if cues:
                on_progress(1.0)
                return YouTubeResult(title, duration, cues, "captions")

    # No usable captions: download the audio track only and transcribe locally.
    on_stage("fetching")
    out_template = str(media_dir / f"yt-{video_id}.%(ext)s")

    def hook(d: dict) -> None:
        total = d.get("total_bytes") or d.get("total_bytes_estimate")
        if d.get("status") == "downloading" and total:
            on_progress(min(1.0, d.get("downloaded_bytes", 0) / total))

    dl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "format": "bestaudio/best",
        "outtmpl": out_template,
        "progress_hooks": [hook],
    }
    with yt_dlp.YoutubeDL(dl_opts) as ydl:
        try:
            info = ydl.extract_info(canonical, download=True)
        except yt_dlp.utils.DownloadError as exc:
            raise IngestError(f"Couldn't download the audio: {exc}") from exc
        audio_path = Path(ydl.prepare_filename(info))

    on_stage("transcribing")
    on_progress(0.0)
    try:
        cues, whisper_duration = transcriber.transcribe(audio_path, on_progress)
    finally:
        audio_path.unlink(missing_ok=True)  # the YouTube player streams the video; no need to keep audio
    return YouTubeResult(title, duration or whisper_duration, cues, "whisper")
