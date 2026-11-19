"""Export study kits to other tools.

- Anki (.apkg): basic cards, cloze cards and (optionally) key terms, each with a
  link back to the exact moment in the video and the transcript passage it
  came from. Note ids are stable, so re-importing updates cards in place
  instead of duplicating them.
- TSV: "term<TAB>definition" lines, the import format Quizlet and Knowt accept.
- CSV: front, back, type, timestamp, link.
- Markdown: the notes, for Obsidian, Notion or a doc.
"""

from __future__ import annotations

import csv
import hashlib
import html
import io
import re
import tempfile
from pathlib import Path

import genanki

from .blocks import format_timestamp
from .receipts import cloze_filled

# Fixed ids so every export uses the same note types and Anki recognizes them.
BASIC_MODEL_ID = 1_729_384_501
CLOZE_MODEL_ID = 1_729_384_502

_CSS = """
.card { font-family: -apple-system, 'Segoe UI', sans-serif; font-size: 20px; line-height: 1.5;
        color: #1e1b16; background: #fffcf6; text-align: left; max-width: 640px; margin: 0 auto; padding: 8px; }
.cloze { font-weight: 600; color: #d9472b; }
.source { margin-top: 18px; font-size: 14px; color: #6d665b; }
.source a { color: #d9472b; text-decoration: none; }
.quote { margin-top: 8px; font-size: 14px; color: #6d665b; border-left: 3px solid #e2d9c8; padding-left: 10px; }
.night_mode .card { background: #1d1b16; color: #f0eadf; }
"""

BASIC_MODEL = genanki.Model(
    BASIC_MODEL_ID,
    "Rewind Basic",
    fields=[{"name": "Front"}, {"name": "Back"}, {"name": "Source"}, {"name": "Quote"}, {"name": "Key"}],
    templates=[
        {
            "name": "Card 1",
            "qfmt": "{{Front}}",
            "afmt": '{{FrontSide}}<hr id="answer">{{Back}}<div class="source">{{Source}}</div>'
            '{{#Quote}}<div class="quote">{{Quote}}</div>{{/Quote}}',
        }
    ],
    css=_CSS,
    sort_field_index=0,
)

CLOZE_MODEL = genanki.Model(
    CLOZE_MODEL_ID,
    "Rewind Cloze",
    fields=[{"name": "Text"}, {"name": "Source"}, {"name": "Quote"}, {"name": "Key"}],
    templates=[
        {
            "name": "Cloze",
            "qfmt": "{{cloze:Text}}",
            "afmt": '{{cloze:Text}}<div class="source">{{Source}}</div>{{#Quote}}<div class="quote">{{Quote}}</div>{{/Quote}}',
        }
    ],
    css=_CSS,
    model_type=genanki.Model.CLOZE,
)


def _stable_id(text: str) -> int:
    return int(hashlib.sha1(text.encode()).hexdigest()[:12], 16) % (1 << 31)


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "rewind"


class _Context:
    """Turns citations into a link + quote for one source."""

    def __init__(self, source: dict):
        self.source = source
        self.blocks = {b["id"]: b for b in source.get("blocks") or []}
        kit = source.get("kit") or {}
        self.title = kit.get("title") or source["title"]

    def first_block(self, cites: list[str]) -> dict | None:
        return next((self.blocks[c] for c in cites if c in self.blocks), None)

    def link(self, cites: list[str]) -> str:
        block = self.first_block(cites)
        title = html.escape(self.title)
        if not block:
            return title
        stamp = format_timestamp(block["start"])
        if self.source.get("youtube_id"):
            url = f"https://www.youtube.com/watch?v={self.source['youtube_id']}&t={int(block['start'])}s"
            return f'<a href="{url}">▸ {stamp}</a> · {title}'
        return f"{stamp} · {title}"

    def plain_link(self, cites: list[str]) -> tuple[str, str]:
        block = self.first_block(cites)
        if not block:
            return "", ""
        url = (
            f"https://www.youtube.com/watch?v={self.source['youtube_id']}&t={int(block['start'])}s"
            if self.source.get("youtube_id")
            else ""
        )
        return format_timestamp(block["start"]), url

    def quote(self, cites: list[str], limit: int = 280) -> str:
        block = self.first_block(cites)
        if not block:
            return ""
        text = block["text"]
        return html.escape(text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…")


def build_anki_deck(source: dict, include: set[str], deck_name: str | None = None) -> genanki.Deck:
    ctx = _Context(source)
    kit = source.get("kit") or {}
    deck = genanki.Deck(_stable_id(f"rewind-deck:{source['id']}"), deck_name or f"Rewind::{ctx.title}")
    tags = ["rewind", _slug(ctx.title)]

    def basic(kind: str, i: int, front: str, back: str, cites: list[str]) -> None:
        key = f"{source['id']}:{kind}:{i}"
        deck.add_note(
            genanki.Note(
                model=BASIC_MODEL,
                fields=[html.escape(front), html.escape(back), ctx.link(cites), ctx.quote(cites), key],
                tags=tags + [kind],
                guid=genanki.guid_for(key),
            )
        )

    if "cards" in include:
        for i, c in enumerate(kit.get("flashcards") or []):
            basic("card", i, c["front"], c["back"], c.get("cites", []))
    if "terms" in include:
        for i, t in enumerate(kit.get("key_terms") or []):
            basic("term", i, t["term"], t["definition"], t.get("cites", []))
    if "short" in include:
        for i, q in enumerate(kit.get("short_answer") or []):
            basic("short", i, q["question"], q["model_answer"], q.get("cites", []))
    if "cloze" in include:
        for i, c in enumerate(kit.get("cloze") or []):
            key = f"{source['id']}:cloze:{i}"
            text = html.escape(c["text"])  # braces survive escaping, so cloze markers stay intact
            deck.add_note(
                genanki.Note(
                    model=CLOZE_MODEL,
                    fields=[text, ctx.link(c.get("cites", [])), ctx.quote(c.get("cites", [])), key],
                    tags=tags + ["cloze"],
                    guid=genanki.guid_for(key),
                )
            )
    return deck


def anki_package(sources: list[dict], include: set[str]) -> bytes:
    decks = [build_anki_deck(s, include) for s in sources]
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "rewind.apkg"
        genanki.Package(decks).write_to_file(str(path))
        return path.read_bytes()


def qa_rows(source: dict, include: set[str]) -> list[dict]:
    """Front/back pairs for flat formats. Cloze sentences become 'blanked sentence -> answers'."""
    from .receipts import cloze_answers

    ctx = _Context(source)
    kit = source.get("kit") or {}
    rows: list[dict] = []

    def row(kind: str, front: str, back: str, cites: list[str]) -> None:
        stamp, url = ctx.plain_link(cites)
        rows.append({"front": front, "back": back, "type": kind, "timestamp": stamp, "link": url})

    if "cards" in include:
        for c in kit.get("flashcards") or []:
            row("flashcard", c["front"], c["back"], c.get("cites", []))
    if "terms" in include:
        for t in kit.get("key_terms") or []:
            row("term", t["term"], t["definition"], t.get("cites", []))
    if "short" in include:
        for q in kit.get("short_answer") or []:
            row("written", q["question"], q["model_answer"], q.get("cites", []))
    if "cloze" in include:
        for c in kit.get("cloze") or []:
            blanked = re.sub(r"\{\{c\d+::.*?\}\}", "____", c["text"])
            row("cloze", blanked, "; ".join(cloze_answers(c["text"])), c.get("cites", []))
    return rows


def tsv_export(source: dict, include: set[str]) -> str:
    clean = lambda s: re.sub(r"[\t\r\n]+", " ", s).strip()  # noqa: E731
    return "\n".join(f"{clean(r['front'])}\t{clean(r['back'])}" for r in qa_rows(source, include)) + "\n"


def csv_export(source: dict, include: set[str]) -> str:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=["front", "back", "type", "timestamp", "link"])
    writer.writeheader()
    writer.writerows(qa_rows(source, include))
    return buf.getvalue()


def markdown_export(source: dict) -> str:
    ctx = _Context(source)
    kit = source.get("kit") or {}

    def ref(cites: list[str]) -> str:
        stamp, url = ctx.plain_link(cites)
        if not stamp:
            return ""
        return f" ([{stamp}]({url}))" if url else f" ({stamp})"

    lines = [f"# {ctx.title}", ""]
    if source.get("url"):
        lines += [f"Source: {source['url']}", ""]
    lines += [kit.get("summary", ""), ""]
    for section in kit.get("sections") or []:
        lines.append(f"## {section['heading']}")
        lines += [f"- {p['text']}{ref(p.get('cites', []))}" for p in section["points"]]
        lines.append("")
    if kit.get("key_terms"):
        lines.append("## Key terms")
        lines += [f"- **{t['term']}**: {t['definition']}{ref(t.get('cites', []))}" for t in kit["key_terms"]]
        lines.append("")
    if kit.get("highlights"):
        lines.append("## Likely on the test")
        lines += [f"- {h['point']} *({h['signal']})*{ref(h.get('cites', []))}" for h in kit["highlights"]]
        lines.append("")
    if kit.get("cloze"):
        lines.append("## Fill in the blank")
        lines += [f"- {cloze_filled(c['text'])}" for c in kit["cloze"]]
        lines.append("")
    return "\n".join(lines)


def export_filename(source: dict, ext: str) -> str:
    title = (source.get("kit") or {}).get("title") or source["title"]
    return f"{_slug(title)}.{ext}"


# ---- study sets made in chat ------------------------------------------------------


def set_rows(study_set: dict) -> list[dict]:
    """Front/back pairs for a custom flashcard deck or practice test."""
    rows = []
    for item in study_set["items"]:
        if study_set["kind"] == "flashcards":
            front, back = item["front"], item["back"]
        elif item["type"] == "multiple_choice":
            letters = "ABCDEFGH"
            options = "\n".join(f"{letters[i]}. {c}" for i, c in enumerate(item["choices"]))
            front = f"{item['question']}\n{options}"
            back = f"{letters[item['answer_index']]}. {item['choices'][item['answer_index']]}"
        elif item["type"] == "true_false":
            front, back = f"True or false: {item['question']}", "True" if item["is_true"] else "False"
        else:
            front, back = item["question"], item["model_answer"]
        if study_set["kind"] == "test" and item.get("explanation"):
            back = f"{back}\n{item['explanation']}"
        rows.append({"front": front, "back": back, "cites": item.get("cites", [])})
    return rows


def _ref_link(cites: list[dict], refs: dict) -> tuple[str, str, str]:
    """(label, url, quote) for the first citation that still exists."""
    for cite in cites:
        ref = refs.get(f"{cite['source_id']}:{cite['block_id']}")
        if ref:
            where = (f"p.{ref['page']}" if ref.get("page") else "") if ref.get("is_document") else format_timestamp(ref["start"])
            url = (
                f"https://www.youtube.com/watch?v={ref['youtube_id']}&t={int(ref['start'])}s"
                if ref.get("youtube_id") and not ref.get("is_document")
                else ""
            )
            label = " · ".join(x for x in (where, ref["source_title"]) if x)
            return label, url, ref["text"]
    return "", "", ""


def set_anki_package(study_set: dict, refs: dict) -> bytes:
    deck = genanki.Deck(_stable_id(f"rewind-set:{study_set['id']}"), f"Rewind::{study_set['title']}")
    for i, row in enumerate(set_rows(study_set)):
        label, url, quote = _ref_link(row["cites"], refs)
        source = f'<a href="{url}">▸ {html.escape(label)}</a>' if url else html.escape(label)
        quote = html.escape(quote if len(quote) <= 280 else quote[:279].rsplit(" ", 1)[0] + "…")
        key = f"set:{study_set['id']}:{i}"
        deck.add_note(
            genanki.Note(
                model=BASIC_MODEL,
                fields=[html.escape(row["front"]).replace("\n", "<br>"), html.escape(row["back"]).replace("\n", "<br>"), source, quote, key],
                tags=["rewind", _slug(study_set["title"])],
                guid=genanki.guid_for(key),
            )
        )
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "set.apkg"
        genanki.Package([deck]).write_to_file(str(path))
        return path.read_bytes()


def set_tsv(study_set: dict) -> str:
    clean = lambda s: re.sub(r"[\t\r\n]+", " ", s).strip()  # noqa: E731
    return "\n".join(f"{clean(r['front'])}\t{clean(r['back'])}" for r in set_rows(study_set)) + "\n"


def set_csv(study_set: dict, refs: dict) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["front", "back", "where", "link"])
    for row in set_rows(study_set):
        label, url, _ = _ref_link(row["cites"], refs)
        writer.writerow([row["front"], row["back"], label, url])
    return buf.getvalue()
