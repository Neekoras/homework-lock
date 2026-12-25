# Homework Lock 0.4.1 · Release and Chrome Web Store handoff

Build from the [v0.4.1 release](https://github.com/Neekoras/homework-lock/releases/tag/v0.4.1). The release notes include the ZIP checksum.

## Rebuild and check

Keep the release tooling in this checkout. From its root, with Git, Python 3.9+, Node 24, npm and the existing Playwright 1.65.1 Chromium installation:

1. Check `git rev-parse HEAD` against `git rev-parse v0.4.1^{commit}`. Run `npm test` and `npm run e2e` (the latter replaces its disposable `.e2e` directory and uses synthetic services and a pregranted manifest).
2. `npm run release:qa` builds, extracts and tests the ZIP before placing it and three screenshots in `dist/`. Use an unused loopback port (default 19321, override with `E2E_PORT`). The browser profiles are temporary. Use `npm run release` for packaging alone; this does not refresh screenshots.
3. `npm run release -- --out dist/rebuild` then `cmp dist/Homework-Lock-0.4.1.zip dist/rebuild/Homework-Lock-0.4.1.zip` and `shasum -a 256 dist/Homework-Lock-0.4.1.zip`. The ZIP stores sorted, fixed-metadata Git blobs without compression. The build rejects dirty runtime paths, checks MV3 entry points and rereads every entry. It contains only `manifest.json`, `src/`, `fonts/` and `icons/` (45 files including bundled licenses). Only the ZIP is the upload package. Screenshots use live sample dates and timers; their bytes can vary.
4. Run `node dev/upgrade-qa.mjs /path/to/Homework-Lock-0.4.0.zip dist/Homework-Lock-0.4.1.zip` with the original release archive. This uses disposable profiles and fake Canvas.

## Native checks

1. In a test profile, deny the requested school permission once, retry, approve it, finish school sign-in and press **Refresh**. Open an assignment.
2. Approve two test sites and run **Settings → Blocked sites → Test blocking**. With work due, withhold one site during a break and sleep past expiry. Check the granted site is blocked and Canvas still opens normally. Restore the other grant and confirm its open tab reblocks. An exact-address grant should show partial access.

The stock install uses Chromium’s browser-level unpacked installer in a fresh profile. Check automatic setup, zero granted origins, sample dashboard, popup document, Focus and recovery of both cleared alarms after closing and reopening the browser. Sample mode deliberately installs no redirects. Separate copies change **only** the manifest to grant localhost Canvas and 0, 1 or 2 of two synthetic domains. Denials are simulated in the dashboard; retry must ask only for missing sites. Verify dashboard, popup and Focus coverage against actual local HTTP navigations (0/1/2 redirects for homework and Focus, none with both off). These are independent permission states, not a native prompt acceptance. No live accounts, physical sleep, toolbar chrome or interactive prompts are needed.

## Listing copy

**Name:** Homework Lock

**Summary:** Plan Canvas homework, get reminders, make study guides and pause distracting sites while work is due or during Focus.

**Description:**

See what’s due, choose a task and put distracting sites on hold. Connect your school’s Canvas site with your existing browser login, or try the dashboard with sample assignments. Sample mode won’t block sites.

- Plan your next step with due dates, time estimates, grades and personal tasks. Set reminders for work you want to finish.
- Start with one site or allow the suggested list. By default, homework blocking starts with a short wait. A timed pass opens just that site and its subdomains, replacing any previous pass. The stricter homework setting offers limited all-site breaks. Focus sessions don’t offer passes.
- Use Settings → Blocked sites → Test blocking to check access and redirect rules without opening those sites.
- When you hit a block, see what needs doing and jump back to your work. Ticking an item here doesn’t submit it to Canvas.
- Optional AI study guides use your own Anthropic API key and may incur charges. Only request them for material you can share with Anthropic. You can use the planner and blocking without a key.

Homework Lock keeps work in your browser. Chrome can sync settings, including your blocked sites and hidden classes. You can turn this off in Settings → Canvas & sync. See the privacy policy for what leaves your browser when you use study tools.

**Assets:** `icons/128.png` (store icon); 1280 × 800 RGB PNGs: `dist/dashboard.png` (sample data and next task), `dist/blocked.png` (synthetic site and assignments), `dist/focus.png` (sample timer). No real student data.

## Privacy practices and permission justifications

**Single purpose:** Help students finish Canvas coursework by organizing due work and reducing distractions while they study.

| Declaration | Why the extension needs it |
|---|---|
| storage | Keep coursework, tasks, progress, credentials and preferences locally; optionally sync settings via Chrome. |
| alarms | Refresh Canvas, update schedules and reminders, and restore focus, rest and pass deadlines. |
| notifications | Show reminders and let a click open the relevant work. |
| activeTab | On toolbar invocation, read the current URL to offer “Block this site”; keep the domain only if added. |
| declarativeNetRequestWithHostAccess | Redirect main-frame requests to the local blocked page on permitted sites. Matching already-open tabs can also be moved there using site access. |
| Optional `*://*/*` | Schools and user-selected domains vary. Request the Canvas origin at connection, selected domains including subdomains for blocking, `api.anthropic.com` for opt-in AI and `*.inscloudgate.net` for selected Canvas PDFs. A request can group several sites. No blanket install grant. |
| Web-accessible resource | `<all_urls>` allows navigations to the bundled `src/blocked/blocked.html` redirect target. It does not grant page access. |
| Remote code | No remote executable code. Extension scripts, SDK and fonts ship locally; service responses are data. |

**Data inventory for dashboard review:** Do not claim “no data use.” Compare the live form with [the policy](PRIVACY.md) and its bundled counterpart `src/privacy/privacy.html` before certifying.

- **Personally identifiable information and authentication:** Canvas name and avatar URL are local; existing Canvas sessions are used without reading passwords. Optional Canvas token and Anthropic key are stored locally in plain text and sent only to their respective services. No credential sync.
- **Website content and personal communications:** Canvas assignments, grades, planner data and course material support the dashboard and study tools. On explicit AI actions, Anthropic receives relevant test details, course text (including announcements and discussion content), selected PDFs, added notes/photos and the key. Material may contain names. An answer-key check can resend the material with generated questions. Practice checks and explanations send the relevant question, answer context and applicable typed or selected answer. No automatic grade or student profile export to Anthropic.
- **Web history and activity review:** The popup uses the active URL; blocking matches approved domains and open tabs locally. No browsing log, page-content scraping of distractions or analytics. Chrome sync, enabled by default when available, can transmit chosen domains, hidden class names, schedules and preferences to the user's Google account. Tasks, focus progress and study results remain local. Turning sync off stops future copies; Delete all my data also requests removal of the synced copy and revocation of grants.
- No developer backend, sale, advertising, credit decisions or unrelated transfers. Disclose functional transfers to Canvas, Chrome sync and Anthropic. Review the Limited Use certifications against the actual policy and handling, including user-provided content.

## Manual publisher gates

Confirm publisher access and that 0.4.1 is newer than any uploaded version. Use the [public privacy policy](https://github.com/Neekoras/homework-lock/blob/v0.4.1/PRIVACY.md), supply a working support contact and verify the listing’s Support section. Confirm the live data categories, permission explanations, consent and certifications, audience, distribution, reviewer instructions and rendered assets. Reviewers can open the extension and select **Try it with sample data** without credentials; actual blocking requires a connected Canvas account and allowed sites. Arrange approved test access separately if requested. No submission is part of this build.

References: [assets](https://developer.chrome.com/docs/webstore/images), [privacy practices](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy), [preparation](https://developer.chrome.com/docs/webstore/prepare).
