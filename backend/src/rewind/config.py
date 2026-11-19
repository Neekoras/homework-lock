"""Runtime settings, read from environment variables with sensible defaults."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default)


@dataclass(frozen=True)
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(_env("REWIND_DATA_DIR", "./data")).resolve())
    # Claude model used to write the study kit and to check its receipts.
    model: str = field(default_factory=lambda: _env("REWIND_MODEL", "claude-opus-5-5"))
    # Model for notebook chat and the study sets it makes. Sonnet keeps chat fast and cheap.
    chat_model: str = field(default_factory=lambda: _env("REWIND_CHAT_MODEL", "claude-sonnet-5-5"))
    chat_effort: str = field(default_factory=lambda: _env("REWIND_CHAT_EFFORT", "medium"))
    generate_effort: str = field(default_factory=lambda: _env("REWIND_GENERATE_EFFORT", "medium"))
    verify_effort: str = field(default_factory=lambda: _env("REWIND_VERIFY_EFFORT", "low"))
    # faster-whisper model size: tiny, base, small, medium, large-v3, ...
    whisper_model: str = field(default_factory=lambda: _env("REWIND_WHISPER_MODEL", "small"))
    whisper_device: str = field(default_factory=lambda: _env("REWIND_WHISPER_DEVICE", "auto"))
    whisper_compute_type: str = field(default_factory=lambda: _env("REWIND_WHISPER_COMPUTE", "int8"))
    # Target length of one citable transcript block, in seconds.
    block_seconds: float = field(default_factory=lambda: float(_env("REWIND_BLOCK_SECONDS", "20")))

    @property
    def db_path(self) -> Path:
        return self.data_dir / "rewind.db"

    @property
    def media_dir(self) -> Path:
        return self.data_dir / "media"

    def ensure_dirs(self) -> None:
        self.media_dir.mkdir(parents=True, exist_ok=True)


def load_settings() -> Settings:
    settings = Settings()
    settings.ensure_dirs()
    return settings
