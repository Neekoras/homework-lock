# Rewind

**Watch it once. Study it for real.**

Rewind turns a YouTube lecture, a class recording or a podcast into a study kit (notes, key terms, flashcards, fill-in-the-blanks, quizzes, written questions, and the moments the speaker said would be on the test), then gives you eight ways to study it, built on the techniques learning research rates most effective. Every item links back to the second it was said, and every item carries a **receipt**: a separate check that the transcript at that moment actually says it.

<!-- TODO: add a demo GIF here -->

## Why

AI study tools are everywhere, and they share two problems: you can't tell when the notes are made up, and they charge a subscription to transcribe audio your laptop can transcribe for free. Rewind fixes both:

- **Receipts, not vibes.** Notes cite transcript blocks. Click any citation and the video jumps there. A second pass grades every item as *backed*, *partly backed* or *not backed* by what it cites, and the app shows the score.
- **Private and free where it can be.** Uploaded files are transcribed on your machine with Whisper; the audio never leaves it, and only the transcript text goes to Claude. YouTube videos use their own captions when they have them, so they're processed in seconds.
- **Study, not just summaries.** Flashcards you can flip with the keyboard, and a quiz where a wrong answer offers to replay the part of the video that explains it.

## Features

**Notebooks:** one per class or topic, like NotebookLM. Each holds any mix of sources: YouTube videos, audio and video files (MP3, M4A, WAV, MP4, MOV, …), PDFs, web pages, and pasted text or Markdown.

**Home dashboard with Canvas:** connect your school's Canvas (its address plus a personal access token) and the home page greets you by name and lists everything due across your classes, grouped as overdue, today, tomorrow, this week and later, with submitted work crossed off. Each item has a Study button that opens that class's notebook, creating it the first time. Rewind only reads from Canvas; the token stays in the local database and is never sent to the browser.

**Test prep:** the dashboard lists tests and quizzes separately from homework. Open one and it gets its own study space with a countdown: add your notes, slides, readings and lectures, then work with the chat. Ask it for flashcards or a practice test and it saves a set you can study in Flashcards, Learn or Test mode and export to Anki, Quizlet or a spreadsheet. Every card and question links to the passage it came from.

**Study plans:** give a notebook a test date (it comes from Canvas for a test, or set it yourself) and Rewind builds a day-by-day plan back from that date: a cold practice test first, each source learned over the first half of the time, cards reviewed on widening gaps, a practice test mid-way, a final test the day before, and only light review on the day. Each task is 5 to 25 minutes and starts with one click. The home page shows today's tasks across all your tests, and a missed day adds at most a few tasks rather than a pile.

**MCP server:** `rewind mcp` lets Claude or any MCP client list your notebooks, read a source's notes, search your transcripts and documents, and see upcoming Canvas work.

**Chat with your sources:** ask questions across everything in a notebook. A globe button turns on web lookup for when your material doesn't cover something: the chat then searches the web, links each page it used, and keeps what it looked up apart from what your sources say. With lookup off (the default), answers come only from your sources, and every claim carries a citation mark: a timestamp for recordings (`A 10:57`) or a page for documents (`B p.3`). Clicking one opens the source at that moment or passage.

**What gets written for each source:** notes by topic, key terms, flashcards, fill-in-the-blank (Anki cloze) sentences, multiple choice, true/false, written questions with model answers and key points, and **On the test**: moments the speaker or author stressed. Receipts on every item, with an overall "% backed" score.

**Eight study modes**

| Mode | What you do | Technique |
|---|---|---|
| Review | Anki-style cards (Again / Hard / Good / Easy) scheduled with FSRS, mixed across a notebook or your whole library | Spaced repetition, interleaving |
| Learn | Recognize each idea (multiple choice), then recall it (type it) until it's mastered; misses come back | Retrieval practice, mastery learning |
| Test | A practice exam: pick question types, count and a time limit; graded at the end with links to rewatch | Practice testing, interleaving |
| Flashcards | Flip cards, shuffle, answer-first, sort into "know it" / "still learning" | Retrieval practice |
| Explain it | Explain a topic in your own words; Claude points out what you got right, missed or got wrong, with timestamps | Self-explanation (Feynman technique) |
| Quiz | The lecture's multiple-choice questions with instant explanations | Retrieval with feedback |
| Blitz | Timed questions, points for speed, streak multipliers, a redemption round for misses | Game-based retrieval |
| Match | Pair terms with definitions against the clock | Game-based recall |

**Customizable:** per recording or as defaults, set how many of each item type (or auto, scaled to length; 0 turns a type off), difficulty (intro / standard / challenging), notes detail, output language, and free-text focus ("focus on formulas, skip the history"). Study settings cover new cards per day, target recall, which items go into review, and per-mode options.

**Exports:** per source or per notebook: an Anki deck (`.apkg`) whose cards link back to the moment in the video and quote the transcript (stable note ids, so re-importing updates instead of duplicating), Quizlet/Knowt import text, CSV, and Markdown notes. Plus a one-click Anki package of your whole library.

## The study science

Rewind leans on testing and spacing because the research does. A large review of ten common techniques ([Dunlosky et al., 2013](https://doi.org/10.1177/1529100612453266)) rated **practice testing** and **distributed (spaced) practice** as the only two "high utility" techniques, effective across ages, subjects and test formats. **Interleaved practice**, **self-explanation** and **elaborative interrogation** rated moderate. **Rereading, highlighting and summarizing**, what most students actually do, rated low.

- **Retrieval beats review.** Learn, Test, Blitz and Review all make you produce answers rather than reread them. Learn moves from recognition (multiple choice) to recall (typing), the harder and more durable kind.
- **Spacing makes it last.** Review schedules each card with [FSRS](https://github.com/open-spaced-repetition/fsrs4anki), the algorithm Anki uses by default, aiming at a target recall you choose (90% by default).
- **Mixing helps.** Review interleaves cards from every lecture; Test mixes question types instead of blocking them.
- **Explaining exposes gaps.** Explain it asks for your own words and checks them against the lecture.
- **Plans are built on the same evidence.** A plan starts with a cold test because pretesting helps you remember what it asked about ([St. Hilaire et al., 2023](https://doi.org/10.3758/s13423-023-02353-8)); brings cards back on several days because recalling correctly and then again later raised exam scores by at least ten percentage points in classroom experiments ([Janes et al., 2020](https://doi.org/10.1002/acp.3699)); and widens the gap between reviews when the test is further away ([Cepeda et al., 2008](https://pubmed.ncbi.nlm.nih.gov/19076480/)). The plan is rule-based, with no model call.
- **Feedback comes with the source.** Every answer links to the moment in the recording, so a wrong answer turns into a 20-second rewatch rather than a guess.

## How it works

```
YouTube link ──► yt-dlp ──► human captions? ──yes──► captions ─┐
                    │                                           │
                    └──no──► audio only ──► faster-whisper ─────┤
Uploaded file ─────────────────────────────► faster-whisper ────┤
                                                                ▼
                                     cues ──► ~20 s blocks (S1, S2, …)
                                                                │
                              Claude (structured output) ◄──────┘
                              writes the kit; every item cites block ids
                                                                │
                              receipts: drop invalid ids, then a separate
                              Claude pass judges each item against the
                              blocks it cites (+ neighbours for context)
                                                                │
                              SQLite ──► FastAPI ──► React UI ──┘
```

Documents skip transcription: PDFs are read page by page with pypdf, web pages are reduced to their article text with trafilatura, and both become blocks cited by page or paragraph instead of by timestamp.

**Notebook chat** gives each source a letter and shows the model every block as `[A:S12 4:31] text`. The model cites inline as `[A:S12]`, and the UI turns each citation into a link to that moment or passage; citations to blocks that don't exist are dropped rather than shown. A whole notebook fits in Claude's 1M-token context, so there is no retrieval step to miss things, and the sources are prompt-cached between turns.

**Chat that makes study sets.** Notebook chat runs on Claude Sonnet (set `REWIND_CHAT_MODEL` to change it) with two tools, `create_flashcards` and `create_practice_test`. The tool input is validated before saving: a multiple-choice question without a valid answer, for example, goes back to the model as an error to fix, and citations to passages that don't exist are dropped. The chat is prompted as a tutor rather than an answer machine: it answers questions about the material directly, but when the student is practicing it asks one question at a time and gives a hint before the answer. That follows the evidence that unguided chatbot help raises practice scores and lowers later exam scores, while guided tutoring avoids the harm ([Bastani et al., 2025](https://www.pnas.org/doi/10.1073/pnas.2422633122)), and that feedback which explains beats feedback which only marks right or wrong ([Van der Kleij et al., 2015](https://doi.org/10.3102/0034654314564881)).

**Chat-made sets are checked before they're saved.** A second pass reads each item next to the passages it cites and, for multiple-choice and true/false questions, works out the answer itself without being shown the key. The comparison happens in code: if the passage doesn't support the item, or the checker's answer differs from the key, the item is removed; if it is only partly supported or gives its answer away (the right choice is the longest, or copies the source's wording), it is kept but flagged. The set page lists what was flagged and why, and the student can remove any item. This targets the known weak points of model-written questions: wrong keys, and questions that are too easy to guess ([Law et al., 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC11806894/)). If the check itself fails, the set is saved as unchecked rather than lost.

**Frontend:** React 19, Tailwind v4 and shadcn/ui, with animated components from [Arc UI](https://uiarc.dev) (segmented control, confirm button, file upload, counters, empty states). The one loud color, highlighter yellow, is reserved for citations.

### Design decisions

- **Kits are written in parallel parts.** Notes, practice questions and drills are three structured-output calls that run at once and merge. Smaller outputs keep every list filled (in testing, one combined call once returned notes with empty flashcard and quiz lists), and a part that comes back with a required list empty is retried once before failing with a clear message.
- **Blocks instead of raw caption lines.** Caption cues are 2–5 seconds and often cut mid-sentence; Whisper segments vary. Merging cues into ~20-second blocks that end on sentence boundaries gives the model units big enough to hold an idea and small enough that a citation lands you close to the moment. Unpunctuated captions still split at 2× the target, so blocks stay bounded.
- **Two-layer receipts.** The cheap, deterministic layer removes citations to blocks that don't exist; an item left with none is marked unsupported without spending a model call. The grounding layer runs in batches of 30 items in parallel. Items the checker skips are marked *unchecked*, never guessed, and the score counts only items that were checked.
- **The checker sees neighbouring blocks, marked as context.** Ideas run across block boundaries; without the neighbours, correct items get flagged.
- **Captions first for YouTube.** Human captions are more accurate than Whisper on technical vocabulary and take seconds, not minutes. Auto-generated captions are skipped by default (no punctuation, more errors), so videos without human captions fall back to Whisper.
- **One job at a time.** Whisper already uses every CPU core; two transcriptions at once just make both slower. Jobs queue, survive a server restart, and report their stage and progress.
- **Local web app first, desktop app later.** A hosted site can't reliably download from YouTube (datacenter IPs get blocked) and would pay for every minute of transcription. Running locally keeps it free and private; the React UI can be wrapped with Tauri without a rewrite.

## Run it

You need Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 20+, and an [Anthropic API key](https://console.anthropic.com/).

```bash
git clone <this repo> && cd rewind
cd frontend && npm install && npm run build && cd ..
cd backend && uv sync
export ANTHROPIC_API_KEY=sk-ant-...
uv run rewind serve
```

Open http://127.0.0.1:8000. The first transcription downloads the Whisper model (~500 MB for `small`).

For frontend development with hot reload, run `uv run rewind serve` in `backend/` and `npm run dev` in `frontend/` (Vite proxies `/api` to port 8000).

### Command line

```bash
uv run rewind kit "https://www.youtube.com/watch?v=aircAruvnKk" > kit.json
uv run rewind kit lecture.m4a > kit.json
```

Prints the study kit and receipts as JSON; the receipt summary goes to stderr.

### Connect Canvas

On the home page choose **Connect Canvas**, then enter your school's Canvas address (for example `school.instructure.com`) and an access token. To make a token: in Canvas open Account → Settings, and under Approved Integrations choose New Access Token. Signing in "with Canvas" isn't offered because that needs a developer key issued by each school's Canvas admin. Some schools turn personal tokens off; if yours has, this won't work there.

### Use it from Claude (MCP)

```bash
claude mcp add rewind -- uv run --directory /path/to/rewind/backend rewind mcp
```

Tools: `list_notebooks`, `get_notes`, `search_sources`, `upcoming_assignments`. All read-only.

### Configuration

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | (required) | Claude API key |
| `REWIND_MODEL` | `claude-opus-5-5` | Model that writes the kit and checks receipts |
| `REWIND_CHAT_MODEL` | `claude-sonnet-5-5` | Model for notebook chat and the sets it makes |
| `REWIND_GENERATE_EFFORT` | `medium` | Effort for writing the kit |
| `REWIND_VERIFY_EFFORT` | `low` | Effort for checking receipts |
| `REWIND_WHISPER_MODEL` | `small` | `tiny`, `base`, `small`, `medium`, `large-v3`, … |
| `REWIND_WHISPER_DEVICE` | `auto` | `cpu`, `cuda`, `auto` |
| `REWIND_BLOCK_SECONDS` | `20` | Target length of a citable block |
| `REWIND_DATA_DIR` | `./data` | Where the database and uploads live |

## Tests

```bash
cd backend && uv run pytest
```

The tests run offline with a fake Claude client and a fake transcriber. They cover caption parsing (including YouTube's rolling auto-captions), block merging, URL parsing, citation cleanup, receipt scoring, kit generation (parallel parts, empty-list retry, options in the prompt), FSRS scheduling (interleaving, daily new-card limits, the midnight reset), settings validation, Anki/TSV/CSV/Markdown exports (the `.apkg` is opened and its notes read back), explain-mode citation filtering, and notebooks (creation, adoption of older sources, deletion), PDF, web and text sources, the Canvas connection against a fake Canvas (bad tokens, non-Canvas addresses, the token never being returned, due-date ordering, course notebooks), the MCP tools, study plans (spacing, short-notice plans, overdue handling, rebuilding without losing progress), the check on chat-made sets (the checker never sees the answer key; wrong keys are removed, giveaways flagged, a failed check saves the set as unchecked), study sets made through chat tools (validation, retry on bad input, exports, prep notebooks per test), grounded chat (streaming, saved history, the cached sources block, failures mid-stream), and the full API flow: upload → transcribe → kit → receipts, failure and retry, regeneration with new options, range requests for media, and deletion. CI runs them and builds the frontend on every push.

## Roadmap

- [ ] `rewind eval`: run a set of lectures and report the receipt score over time, to measure prompt changes
- [ ] Slide sync: detect slide changes in video frames and attach slide images to notes
- [ ] Watch-along mode: a quick question every few minutes, with a replay of the last 30 seconds on a wrong answer
- [ ] Topic explorer: type a topic, get a path of real, checked resources
- [ ] Practice tests from an uploaded past test or study guide, matching its format
- [ ] Rewrite flagged questions instead of only flagging them, and measure difficulty from your answers
- [ ] Spaced review of sets made in chat, spaced by the test date
- [ ] Mind maps and audio overviews
- [ ] OCR for scanned PDFs
- [ ] Review history and streak stats
- [ ] Live recording from the microphone
- [ ] Desktop app with Tauri

## Notes

Downloading from YouTube with yt-dlp is for personal study. It is against YouTube's terms of service, so Rewind is a tool you run yourself, not a hosted service. Rewind prefers a video's captions and only downloads the audio when there are none.
