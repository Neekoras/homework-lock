# Homework Lock

A Chrome extension for students on Canvas. It shows your assignments and tests, reminds you about them, and blocks the sites you waste time on until today's work is done.

<!-- TODO: add a short demo GIF here -->

## What it does

- **Shows what's due, most important first.** Homework is ranked by how soon it's due and how much it's worth, with the reason next to each one ("Overdue", "Due in 3 h", "Worth 100 pts"). Tests and quizzes get their own list. Click the toolbar button for a quick look, or open the dashboard.
- **Tells you when something is posted.** New assignments and tests are marked "New" with their due date and you get a notification. The same goes for a due date that moves.
- **A plan for tonight.** Late work plus everything due by the end of tomorrow, with a time estimate for each (a guess from its points, which you can change), the total, and how many focus sessions that is.
- **A pause before distractions.** While work is due, opening a blocked site shows what's due, a short line to think about, and a wait. The wait starts at 10 seconds and doubles each time you go through that day (up to five minutes), then lets you in for the few minutes you pick. You can switch this to a hard block in Settings.
- **Focus time.** Start a focus session (25 minutes by default) and your chosen sites are blocked until the timer ends, then you get a 5-minute break. Ending early takes a 10-second wait.
- **Blocks distractions until you're done.** While something is due today and not submitted, the sites on your list are replaced by a page listing what's left. Submit the work in Canvas (or tick it off) and the block lifts on its own. This part is optional, and the list of sites is yours to edit in Settings.
- **Reminds you.** A notification a day before and two hours before something is due, plus a daily summary. Clicking one opens the assignment.
- **Lets you take a real break.** A 10-minute break is one click away, after a 20-second countdown you can cancel, and there are three a day by default.

No account, no server, no AI. Everything runs in your browser and nothing leaves it.

## Install

It isn't on the Chrome Web Store yet, so load it from this folder:

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder.

The dashboard opens. Then:

1. Log in to Canvas in the same browser, if you aren't already.
2. Paste your school's Canvas address (a course or login link works too) and click **Connect Canvas**.
3. Click **Allow** when Chrome asks to let the extension read that site.
4. In **Blocking**, click **Allow blocking** so Chrome lets it block the sites on your list.

There's no password or access token to enter: it uses the Canvas login your browser already has. If your school signs you in on a different address and that doesn't work, the connect screen has a fallback for a Canvas access token.

## How the lock decides

Sites are blocked while at least one of these is open:

| Counts | Until |
|---|---|
| An assignment due today (or within 24 or 48 hours, if you choose) | It's submitted in Canvas, or you tick it off |
| An overdue assignment | Same |
| A test or quiz due in that window | You tick "studied" that day, or the test passes |

You can turn blocking off, limit it to certain hours, change the list of sites, and change how long and how many breaks you get. Ticking something off by hand covers work you hand in on paper.

## Privacy

- It reads three things from Canvas: your name, and your planner items (titles, classes, due dates, and whether they're submitted). It never submits or changes anything.
- It only asks Chrome for access to your Canvas site and the sites you choose to block, not every site.
- Your data stays in the extension's local storage. There is no server and no analytics.

## How it's built

Plain JavaScript modules, no build step, no dependencies in the extension itself.

```
src/lib/canvas.js    Canvas API: session auth, pagination, turning planner items into work
src/lib/lock.js      Pure rules: what counts, lock hours, breaks, block rules
src/lib/notify.js    Pure rules: which reminders to send now
src/background.js    Service worker: refreshes every 15 minutes, applies block rules, sends reminders
src/popup            The toolbar popup
src/dashboard        Full list, connecting, settings
src/blocked          The page a blocked site turns into
```

A few decisions worth knowing:

- **It uses your browser's Canvas session, not a token.** Canvas answers API calls from a logged-in browser, with JSON prefixed by `while(1);`, which is stripped. That removes the hardest step for a student: finding and pasting an access token.
- **Blocking is done with `declarativeNetRequest` redirect rules**, added only while the lock is on. Chrome enforces them itself, so there's no content script reading the pages you visit. Tabs already open on a blocked site are moved when the lock comes on.
- **The rules are pure functions.** "Is it locked right now, and why?" takes the items, settings and a clock, and returns an answer. That makes the behaviour easy to test without a browser.
- **Permissions are asked for one site at a time**, when you connect Canvas or add a site, instead of "read and change all your data on all websites" at install.
- **One colour idea.** Two base colours (a pale lilac paper and a deep aubergine ink) and one highlighter pink that marks what matters now: the top of the list, the timer, what's new. Orange means late and nothing else. The typefaces (Bricolage Grotesque, Instrument Sans) are bundled in `fonts/` under the SIL Open Font License, so nothing loads from the network.
- **The off switch is slow on purpose.** A break needs a 20-second wait, and the wait has no shortcut.
- **A pause rather than a wall, by default.** A field study of the one sec app found that a short wait with a way to back out cut app opens by about half, while hard locks tend to get abandoned. The wait here grows with use instead of being a fixed limit.

## Development

```bash
npm test            # unit tests for the rules (Node's built-in test runner, no dependencies)
npm run e2e         # loads the real extension in Chromium against a fake Canvas (needs: npm install && npx playwright install chromium)
npm run mock-canvas # a fake Canvas on http://localhost:9009 for trying the extension by hand
```

The unit tests cover address cleanup, the `while(1);` prefix, pagination, telling tests from homework, what counts toward the lock, lock hours across midnight, breaks, block rules and reminders.

The end-to-end test connects with a browser session cookie, checks the dashboard, adds a site, visits it and lands on the blocked page, cancels a break countdown, takes and ends a break, ticks work off until the site loads, checks that an open tab is moved when the lock returns, and checks reminders and notification links. Its screenshots are written to `.e2e/shots`.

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
- [ ] Grades and missing-work alerts
- [ ] A weekly "what's coming" view by class
- [ ] Sync settings across devices with `chrome.storage.sync`
- [ ] Firefox

---

This repository used to hold Rewind, a study app. That code is kept at the `rewind-v1` tag.
