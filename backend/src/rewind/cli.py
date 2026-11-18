"""Command line: ``rewind serve`` runs the app, ``rewind kit`` processes one input."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def _serve(args: argparse.Namespace) -> None:
    import uvicorn

    uvicorn.run("rewind.api:default_app", factory=True, host=args.host, port=args.port, reload=args.reload)


def _kit(args: argparse.Namespace) -> None:
    """Process one YouTube link or file and print the study kit and receipt score as JSON."""
    import anthropic

    from .blocks import merge_into_blocks
    from .config import load_settings
    from .ingest import WhisperTranscriber, ingest_youtube, youtube_id
    from .kit import generate_kit
    from .receipts import check_receipts

    s = load_settings()
    transcriber = WhisperTranscriber(s.whisper_model, s.whisper_device, s.whisper_compute_type)
    say = lambda msg: print(msg, file=sys.stderr)  # noqa: E731

    if youtube_id(args.input):
        result = ingest_youtube(args.input, s.media_dir, transcriber, on_stage=say, on_progress=lambda _: None)
        title, cues = result.title, result.cues
        say(f"transcript from {result.transcript_source}")
    else:
        path = Path(args.input)
        say("transcribing...")
        cues, _ = transcriber.transcribe(path, lambda _: None)
        title = path.stem

    blocks = merge_into_blocks(cues, s.block_seconds)
    client = anthropic.Anthropic()
    say(f"{len(blocks)} blocks; writing study kit...")
    kit = generate_kit(client, s.model, s.generate_effort, title, blocks)
    say("checking receipts...")
    receipts = check_receipts(client, s.model, s.verify_effort, kit, blocks)
    say(f"receipts: {json.dumps(receipts['summary'])}")
    json.dump({"title": title, "kit": kit, "receipts": receipts}, sys.stdout, indent=2)
    print()


def main() -> None:
    parser = argparse.ArgumentParser(prog="rewind")
    sub = parser.add_subparsers(dest="command", required=True)

    serve = sub.add_parser("serve", help="Run the web app")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--reload", action="store_true")
    serve.set_defaults(func=_serve)

    kit = sub.add_parser("kit", help="Make a study kit from a YouTube link or media file")
    kit.add_argument("input")
    kit.set_defaults(func=_kit)

    mcp = sub.add_parser("mcp", help="Run the MCP server (stdio) so Claude can read your notebooks and homework")
    mcp.set_defaults(func=lambda _args: __import__("rewind.mcp_server", fromlist=["main"]).main())

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
