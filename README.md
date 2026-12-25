# Homework Lock

A Chrome extension for students on Canvas. It shows your assignments and tests, reminds you about them, and blocks the sites you waste time on until today's work is done.

<!-- TODO: add a short demo GIF here -->

## What it does

- **Shows what's due, most important first.** Homework is ranked by how soon it's due and how much it's worth, with the reason next to each one ("Overdue", "Due in 3 h", "Worth 100 pts"). Tests and quizzes get their own list. Click the toolbar button for a quick look, or open the dashboard.
- **Tells you when something is posted.** New assignments and tests are marked "New" with their due date and you get a notification. The same goes for a due date that moves.
- **A plan for tonight.** Late work plus everything due by the end of tomorrow, with a time estimate for each (a guess from its points, which you can change), the total, and how many focus sessions that is.
- **A pause before distractions.** While work is due, opening a blocked site shows what's due and starts a wait. The wait starts at 5 seconds and doubles each time you take a pass that day (up to five minutes). A pass opens just that site and its subdomains for 5 to 15 minutes, replacing your previous pass. You can switch to a hard block in Settings.
- **Focus time.** Start a focus session (25 minutes by default) and your chosen sites are blocked until the timer ends, then you get a 5-minute break. Ending early takes a 10-second wait.
- **Blocks distractions until you're done.** While something is due today and not submitted, the sites on your list are replaced by a page listing what's left. Submit the work in Canvas (or tick it off) and the block lifts on its own. This part is optional, and the list of sites is yours to edit in Settings.
- **Reminds you.** A notification a day before and two hours before something is due, plus a daily summary. Clicking one opens the assignment.
- **Study guides for tests.** Each upcoming test has a "Study guide" button. It reads what Canvas has for that unit and asks Claude to write a short outline and about 30 practice questions, then spreads them over up to three short sessions before the test. Optional, and it needs your own Anthropic key (see "Study guides" below).
- **A break when you need one.** With the hard block, a pass opens all selected sites after a 20-second countdown you can cancel. By default, you get three 10-minute breaks a day.

No account with us and no server of ours. Everything runs in your browser. Two things can leave it: your settings, through Chrome sync, which you can turn off, and study material sent to Anthropic with your own key when you make a study guide, or ask Claude to check or explain an answer. Nothing else uses AI.

## Install

Install the extension from GitHub in Chrome:

1. Download [Homework-Lock-0.4.1.zip](https://github.com/Neekoras/homework-lock/releases/download/v0.4.1/Homework-Lock-0.4.1.zip) and extract it into a folder you’ll keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder containing `manifest.json`. Check that Chrome shows **Homework Lock 0.4.1**.

**Upgrading from 0.4.0?** Back up the old folder, extract the new files over the same folder and click **Reload** on the existing extension card. Keep the same extension ID. Removing the extension can erase your saved data.

The dashboard opens. Then:

1. Log in to Canvas in the same browser, if you aren't already.
2. Paste your school's Canvas address (a course or login link works too) and click **Connect Canvas**.
3. Click **Allow** when Chrome asks to let the extension read that site.
4. Enter one domain and choose **Block only this site**, or choose **Allow blocking** for the listed suggestions. Confirm Chrome’s prompt. To edit or verify the list, open **Settings → Blocked sites → Test blocking**.

There's no password or access token to enter: it uses the Canvas login your browser already has. If your school signs you in on a different address and that doesn't work, the connect screen has a fallback for a Canvas access token.

## How the lock decides

Sites are blocked while at least one of these is open:

| Counts | Until |
|---|---|
| An assignment due today (or within 24 or 48 hours, if you choose) | It's submitted in Canvas, or you tick it off |
| An overdue assignment | Same |
| A test or quiz due in that window | You tick "studied" that day, or the test passes |

You can turn blocking off, limit it to certain hours, add blocked hours that apply whatever is due, change the list of sites, and change how long and how many passes you get. Ticking something off by hand covers work you hand in on paper.

## Study guides

A test row on the dashboard and in the popup has a **Study guide** button. It opens a page for that test (`src/study/study.html`) that:

- reads what Canvas has for the unit (the test's description, assignment and page text, announcements, matching parts of the syllabus), up to three of the unit's PDFs that you tick, plus any notes you paste in and any PDF or photos of notes you add;
- asks Claude to write a guide from it: 4 to 6 topics, the key terms, and about 30 questions, each with an explanation and the source it came from;
- checks the answer key before saving: a second, faster model answers the multiple-choice questions from the same material without seeing the answers, and any question it answers differently is dropped. Any question can also be flagged "This answer looks wrong" while you practise, and it won't come up again;
- can mark a typed answer ("Check my answer") and explain a question you got wrong ("Explain more"); you can always overrule the mark;
- runs it quiz-first, one question per screen, in up to three sessions on separate days ending the day before the test. A question you miss comes back later in the same session until you get it right once;
- says what the guide was built from, and says so when Canvas had almost nothing and the guide was written from the test's name alone.

To turn it on:

1. Get an API key at [console.anthropic.com](https://console.anthropic.com/). Anthropic bills your account for what you use, usually a few cents per guide.
2. In Settings, under **Study guides**, paste the key and click **Save**. Chrome asks for access to `api.anthropic.com`: click **Allow**. This is a new optional permission, asked for only at this point, and never if you don't use study guides.
3. Pick a model if you want (the most careful one is the default), then click **Study guide** on any test.
4. The first time you tick a Canvas PDF, Chrome asks for access to `inscloudgate.net`, where Canvas keeps its files. This is optional too, and asked for only then.

The model you pick writes the guide. The check pass and "Explain more" use Claude Sonnet 5.5 (Claude Haiku 5.5 if you picked Haiku), and "Check my answer" always uses Claude Haiku 5.5, so they stay quick and cheap. When a session is due, a reminder can send you to it (Settings, Reminders, "Remind me on study session days"), and the blocked page offers today's session as its main button when a test is what's blocking.

The key is kept in `chrome.storage.local` on this device, is never synced, and is sent only to Anthropic. Requests go straight from the study page to Anthropic through the official Anthropic SDK, which is vendored at `src/vendor/anthropic-sdk.js` so nothing is loaded from the network and there is still no build step. The sample data includes ready-made guides, so you can try the study page without a key.

## Privacy

The full plain-words version is in [PRIVACY.md](PRIVACY.md), and inside the extension under Settings, "Canvas & sync".

- It reads your name, classes, work (titles, due dates, points, whether it's handed in), and your scores and grades from Canvas. It only reads: it never submits or changes anything.
- Your data stays in the extension's local storage in this browser. There is no account with us, no server of ours and no analytics.
- One exception, and only when you ask: clicking "Make study guide" sends that test's title, due date, class name, the Canvas text for its unit, the Canvas PDFs you tick and any notes, PDF or photos you add to Anthropic, with your own key, and a second request with the same material checks the answer key. "Check my answer" sends that question and what you typed; "Explain more" sends that question, your choice and the unit text. Your name, grades, scores, other classes, browsing and blocked-site list are never sent, and a typed answer is sent only when you click "Check my answer".
- Your settings (including your blocked sites and the names of classes you've hidden) sync through Chrome sync unless you turn that off. Nothing else is synced.
- "Delete all my data" in Settings removes everything, including the synced settings, your study guides and your Anthropic key.

## Permissions

| Permission | Why |
|---|---|
| `storage` | Keeps your work, ticks and settings in this browser, and syncs settings if that's on. |
| `alarms` | Checks Canvas every 15 minutes, checks the clock every minute, and ends focus sessions and passes on time. |
| `notifications` | Reminders, and news of new work or a moved due date. |
| `declarativeNetRequestWithHostAccess` | Redirects the sites on your list to the blocked page. Only works on sites you've allowed. |
| `activeTab` | Lets the popup offer to block the site you're on when you click the toolbar button. |
| Optional site access (`optional_host_permissions`) | Asked for one site at a time: your Canvas site when you connect ("Read and change your data on..."), each site you add to the blocked list, `api.anthropic.com` when you save an Anthropic key for study guides, and `https://*.inscloudgate.net/*` (Canvas's file storage) the first time you tick a Canvas PDF for a study guide. Nothing is granted at install. |

## How it's built

Plain JavaScript modules, no build step. The one outside library is the Anthropic SDK, vendored as a single file for study guides.

```
src/lib/canvas.js    Canvas API: session auth, pagination, turning planner items into work
src/lib/lock.js      Pure rules: what counts, blocked hours, passes, block rules
src/lib/notify.js    Pure rules: which reminders to send now
src/background.js    Service worker: refreshes every 15 minutes, applies block rules, sends reminders
src/popup            The toolbar popup
src/dashboard        Full list, connecting, settings
src/blocked          The page a blocked site turns into
src/privacy          The plain-words privacy page
src/study            The study page for one test: makes the guide and runs the sessions
src/lib/study.js     Pure rules: the prompt, checking a guide, planning sessions, scoring
src/lib/claude.js    The call to Anthropic, from the study page
src/vendor           anthropic-sdk.js, the official SDK bundle
```

A few decisions worth knowing:

- **It uses your browser's Canvas session, not a token.** Canvas answers API calls from a logged-in browser, with JSON prefixed by `while(1);`, which is stripped. That removes the hardest step for a student: finding and pasting an access token.
- **Blocking is done with `declarativeNetRequest` redirect rules**, added only while the lock is on. Chrome enforces them itself, so there's no content script reading the pages you visit. Tabs already open on a blocked site are moved when the lock comes on.
- **The rules are pure functions.** "Is it locked right now, and why?" takes the items, settings and a clock, and returns an answer. That makes the behaviour easy to test without a browser.
- **Permissions are asked for one site at a time**, when you connect Canvas or add a site, instead of "read and change all your data on all websites" at install.
- **One colour idea.** Two base colours (a pale lilac paper and a deep aubergine ink) and one highlighter pink that marks what matters now: the top of the list, the timer, what's new. Orange means late and nothing else. The typefaces (Bricolage Grotesque, Instrument Sans) are bundled in `fonts/` under the SIL Open Font License, so nothing loads from the network.
- **The off switch is slow on purpose.** A pass needs a 20-second wait, and the wait has no shortcut.
- **A pause rather than a wall, by default.** A field study of the one sec app found that a short wait with a way to back out cut app opens by about half, while hard locks tend to get abandoned. The wait here grows with use instead of being a fixed limit.

## Development

```bash
npm test            # unit tests for the rules (Node's built-in test runner, no dependencies)
npm run e2e         # loads the real extension in Chromium against a fake Canvas (needs: npm install && npx playwright install chromium)
npm run mock-canvas # a fake Canvas on http://localhost:9009 for trying the extension by hand
```

The unit tests cover address cleanup, the `while(1);` prefix, pagination, telling tests from homework, what counts toward the lock, blocked hours across midnight, passes, block rules and reminders.

The end-to-end test connects with a browser session cookie, checks the dashboard, adds a site, visits it and lands on the blocked page, cancels a pass countdown, takes and ends a pass, ticks work off until the site loads, checks that an open tab is moved when the lock returns, and checks reminders and notification links. Its screenshots are written to `.e2e/shots`.

Any page under `src/` can also be opened directly in a browser: outside the extension it loads sample data from `dev/fake-chrome.js`.

## Known limits

- **Only tested against a fake Canvas so far.** Session-cookie access and the planner API behave as Canvas documents them, but this hasn't been run against a real school yet. Schools that use a separate sign-in address may need the token fallback.
- Chrome's permission prompts can't be clicked by a script, so the end-to-end test grants site access up front. The prompts themselves are untested.
- Tests are recognised by Canvas's "quiz" type or by words like test, exam, quiz, midterm and final in the title, which will sometimes be wrong.
- Tests and quizzes are hidden once their time has passed, since they can't be done late. Overdue homework stays until it's handed in or ticked off.
- "New" marks come from comparing each refresh with the last one, so work posted before you connected isn't flagged, and a teacher's edit to anything but the due date isn't noticed.
- The importance ranking is a simple formula (time left, points, test or not). It doesn't know your grades or how long something takes.
- Reminders are checked once a minute while Chrome is running. If Chrome is closed, they arrive when it next opens.
- Chrome only for now.

## Roadmap

- [ ] Publish to the Chrome Web Store
- [x] Grades
- [ ] Missing-work alerts
- [ ] A weekly "what's coming" view by class
- [x] Sync settings across devices with `chrome.storage.sync`
- [ ] Firefox

---

This repository used to hold Rewind, a study app. That code is kept at the `rewind-v1` tag.
