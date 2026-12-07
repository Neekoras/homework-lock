# Design

Every page follows this file. Change it here first when the direction changes, then update the pages.
The values live in `src/ui.css` (shared) and `src/dashboard/dashboard.css` (dashboard only).

## Direction

- **Product:** a Chrome extension for school students: it lists their Canvas homework and blocks distracting sites while work is due or during a timed focus session.
- **Mood:** "Night": calm, dark, deep navy, like doing homework in the evening; plain and honest.
- **References:** no outside site; the existing pages are the reference. New screens copy the dashboard's cards, hairlines and type rather than bringing in an outside look.
- **Signature elements:**
  - The to-do list grouped by when it's due (Overdue, Today, Tomorrow, This week, Later), each group headed by a dot in its urgency colour (red to green); each row says why in that colour ("Due in 4 h") beside the time. No coloured edge, no filled pill.
  - The concentric progress rings, one per course: every ring a full 11px band (the track in `--sunken`, the done arc in the course colour on top), 14px apart, in a 256px figure.
  - Slow, cancellable off-switches ("End early in 8s … Never mind").
  - In focus mode, the sun or moon that crosses the sky as the session runs (see "Focus mode").
  - In the dark theme, a faint field of still dots (the night sky) behind the top of every page, fading out by 480px.

## Typography

- **Display font:** Bricolage Grotesque (variable, 200–800, bundled in `fonts/`), used at 700 for headings and big figures.
- **Body font:** Instrument Sans (variable, 400–700, bundled), 400 / 500 / 600.
- **Mono font:** the system mono stack (`ui-monospace, 'SF Mono', Menlo, Consolas`) for dates, times and small counts.

| Role | Size / line-height | Weight | Tracking | Used for |
|---|---|---|---|---|
| Focus-mode timer | clamp(88px, 22vw, 168px) / 0.95 | 700 display | -0.03em | Time left in focus mode |
| Page title | 26px / 1.15 | 700 display | -0.02em | "Hello, Alex" |
| Card title | 20px / 1.15 | 700 display | -0.02em | "To do", a tab's heading ("What’s coming"), Settings panels, the class picker in Grades, focus-mode task |
| Stat figure | 22px / 1.15 (Tonight: 30px / 1.1, 26px under 720px) | 700 display | -0.02em | Tonight figures, progress % |
| Row title | 14.5px / 1.35 | 600 body | -0.005em | To-do rows, a course card's name, "Nothing due" |
| Body | 13.5px / 1.45 | 400 body | 0 | Everything else |
| Small | 12–12.5px | 400–500 body | 0 | Meta lines, hints, small buttons |
| Label | 11px / 1.45 | 600 body, uppercase | 0.06em | Group labels, "Tonight" |
| Tag | 11px | 600 body | 0.01em | "New", "Personal", "Blocks sites" |
| Date | 11–11.5px | 400 mono | 0 | Due dates and times |
| Long-form (privacy page) | body 16px / 1.6; lede 18px; title clamp(28px, 5vw, 36px); section heading 20px; note 15px; footer and "Back" link 14px | 400 body, 700 display for headings | 0, headings -0.02em | `src/privacy/`: one 64ch column that is read, not scanned |

Numbers use `font-variant-numeric: tabular-nums` wherever they line up or change (timers, stat figures, counts, grades).
A countdown in a sentence (the blocked page's "44:12 left") is in the display face with tabular figures, like focus mode's timer.
In Grades the GPA is the 40px figure; the bonus figure beside it is second, at stat-figure size (22px), standing on the same line.

## Color

Tokens are CSS variables on `:root` in `src/ui.css`. **Dark ("Night") is the default**: the `theme` setting defaults to `'dark'`,
which sets `data-theme='dark'`. A student can pick Light or System in Settings; light is designed separately (a cool blue-white),
and dark also applies under `prefers-color-scheme: dark` when the setting is System.

```css
:root {            /* light: cool blue-white */
  --bg: #f3f5fa;          --surface: #ffffff;       --sunken: #e8ecf4;   --hover: #eef1f7;
  --ink: #0f172a;         --ink-2: #475569;         --ink-3: #56647c;
  --line: #dfe4ee;        --line-strong: #c7cfdd;   --control-border: #7b879c;
  --accent: #2160e6;      --accent-hover: #1a4fc4;  --accent-soft: #e6eefd;  --accent-ink: #ffffff;
  --late: #c2410c;        --late-soft: #fff1eb;     /* overdue, errors */
  --ok: #15803d;          --ok-soft: #eaf7ef;       /* clear, done */
  --warn: #b45309;        --warn-soft: #fef5e7;     /* date changed */
  --u0 … --u4, --u0-soft … --u4-soft                /* urgency, green to red */
  --c1 … --c7, --c-none                             /* one per course, by its place A to Z; grey for no course */
}

/* dark, "Night" (the default): deep navy */
  --bg: #0b1120;  --surface: #111a2e;  --sunken: #18233b;  --hover: #16203a;
  --ink: #e8eefb;  --ink-2: #a3b0c9;  --ink-3: #8e9cb8;  --line: #1d2942;  --line-strong: #2b3a5a;  --control-border: #62749a;
  --accent: #5c9dff;  --accent-hover: #7cb1ff;  --accent-soft: #13284d;  --accent-ink: #071022;
  --late: #fb923c;  --ok: #4ade80;  --warn: #fbbf24;   /* soft fills are navy-tinted: #2e1c19, #0f2a26, #2b2416 */
```

**Six palettes** (Settings → Look): the default (id `paper` in the code, shown as "Night" in Settings) is the Night / blue-white pair above. The other five set `data-palette` on `:root` and define two
hues and a chroma: `--ph` (page hue), `--ah` (accent hue), `--ac` (accent chroma). Surfaces and the accent are then rebuilt in
OKLCH through the same lightness steps, in light and dark.

| Palette | `--ph` | `--ah` | `--ac` |
|---|---|---|---|
| Paper | not set (neutral paper, cobalt accent) | | |
| Ocean | 225 | 220 | 0.11 |
| Forest | 145 | 150 | 0.13 |
| Sunset | 65 | 45 | 0.16 |
| Rose | 10 | 5 | 0.19 |
| Grape | 295 | 295 | 0.20 |

The default does not define the hue variables, so anything that reads them needs a fallback: `var(--ph, 250)` (a blue night sky), `var(--ah, 265)`, `var(--ac, 0.2)`.

Ink and the status colours (`--late`, `--ok`, `--warn`, urgency) are the same in every palette.
**Course colours** (`--c1` to `--c7`) have a light and a dark value, each at least 3:1 against `--surface`, `--bg`, `--sunken` and
`--hover` in every palette. The script only ever names the token (`courseColor()` returns `var(--c3)`), and uses it where `var()`
works: an inline `background` or `stroke` style, never an SVG attribute.

Contrast: body and muted text on `--bg`, `--surface` and `--sunken` are at least 4.5:1; control edges (`--control-border`) are 3:1.
The second half of a tinted status strip is the strip's colour mixed a quarter towards `--ink`, at full opacity (6:1 or better).

**Disabled and set-back text:** never put `opacity` on text that has to be read. A control that can't be pressed yet but still
says something (the blocked page's "Continue to … in 4s") is drawn in `--ink-2` on `--sunken`, at full opacity. A hidden course
card is `--sunken` with its name in `--ink-2`, not a faded card. `opacity` is only for a control whose label doesn't matter
while it is off.

## Layout

- **Spacing:** 4px based. In use: 2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 px; cards pad 14–16px, columns sit 20px apart.
- **Shell (dashboard):** a 232px sidebar and the page beside it, 40px apart, in a 1240px-wide frame with 24px side padding.
  The sidebar (sticky, full height, a hairline on its right) holds, top to bottom: the lock mark and "Homework Lock", "+ New task",
  the five sections as a vertical tab list (icon, name, and the open count beside "To do"), "Classes" (pick one to filter the list),
  and the Focus box at the foot. The page holds the greeting (h1, 30px) with Refresh and the bell, then the tab's content.
  On the To do tab the right column is 280px and holds only the progress rings.
- **Under 880px** the sidebar opens up into the page (`display: contents`): brand and "+ New task" on one row, the sections as a
  bar across, then the page, then Classes and Focus at the foot.
- **Pop-up** (392px): header, status, then Tonight as two figures (work due by tomorrow, focus sessions), then the same grouped
  list as the dashboard (the first six rows, "See all" for the rest), then Focus as a band at the foot above the status line.
  The header carries the same bell and Notification Center as the dashboard (`src/lib/inbox.js`, styles in `ui.css`); in the
  pop-up the panel hangs from the header across its width, over the list, at most 470px tall.
- **Blocked page:** from 900px, two columns in a 1040px frame: left is what to do (headline at up to 64px, the sentence, the
  buttons, the wait, the quote); right is a 440px column with what's due and the note under it. Under 900px they stack with the
  list straight after the sentence and before the buttons. The focus and clear states keep one column. The one primary button
  goes to the most urgent blocking item; when that is a test, it is "Start today's study session" (a guide with today's session
  ready) or "Make a study guide" (no guide yet), opening the study page in the same tab. A test whose session is done for today,
  or not due yet, keeps the usual "Start:" link.
- **Study page:** from 960px the guide's overview is two columns in a 1040px frame: left is today's session (padding 28px,
  heading 26px, as tall as the plan) and "What's on it"; right is a 380px column with the plan and progress. Question screens and
  every other state keep the one 680px reading column.
- **Tonight** is a stat strip on the page, not a card: no fill or border, three figures at clamp(22px, 2.5vw, 30px) (26px under 720px) split by hairlines, one hairline under it. The to-do list is the first card.
- **Grid:** the To do tab is the grouped list plus the 280px rings column; one column under 880px.
- **Breakpoints:** checked at 375 / 768 / 1280. Rules switch at 560, 720 and 880px.
- **Rows on a phone (under 560px):** a list row that carries a "Takes…" menu (Upcoming, the blocked page) puts the menu, the
  date and the delete cross on their own line under the title and the meta line, starting where the title starts, so the title
  has the full row width. Rows without the menu (To do, the pop-up, the focus list) keep the due column on the right.
- **"Study guide" on a test's row:** a `.btn.small` link, never primary, on every test that is still to come and not handed in
  (the dashboard, the pop-up and the blocked page; not the focus list or the Notification Center). Its label stays "Study guide"
  whatever the session state: the blocked page's main button is where a ready session is called out. From 561px it sits in the
  right-hand cluster, to the left of the "Takes…" menu and the due pill. Under 560px, and in the pop-up, it goes on its own line
  under the title, the meta line and "Tick when you've studied today", starting where the title starts; the due column stays
  where that list already puts it. On the Tonight card it is the Next test tile's button, placed like "Start focus".
- **Tabs on a phone and tablet (under 880px):** the five sections share a bar across the page equally at 12.5px, names only, and all show; the bar never scrolls.
- **No sideways scrolling:** at 375px no page is wider than the screen. Flex rows wrap and grid children get `min-width: 0`.

## Touch

Anything you press has a tap area of at least 44 by 44px on a phone-sized or touch screen: `@media (max-width: 720px), (pointer: coarse)`.
`src/ui.css` sets `--tap: 44px` there (0 otherwise) and controls read it, so one variable turns the rule on.

- **Grow the tap area, not the control,** where the control is small on purpose. Tick boxes (18px), switches (32 by 18), the ×
  buttons (22px), the dismiss circle (24px), text links, the tab bar (29px) and the "Takes…" menu (24px) look the same; an
  unseen `::before`/`::after` overlay, the wrapping `<label>`, or (for the menu, which can't hold an overlay) a see-through
  border takes the tap.
- **Buttons, text boxes, menus, chips and list rows are really 44px tall** on touch (`min-height: var(--tap)`), so a box and
  the button beside it stay the same height.
- **Tap areas never overlap.** An overlay stops at the next control; where there was no room the layout gives way instead
  (blocked-site chips are 38px tall, a notification's button sits 14px further in).
- **Every width:** the blocked page's action buttons and the connect screen's box and buttons are 44px tall on a computer too.
- **Exception: the toolbar pop-up.** It only opens on a computer, at 392px wide, so `popup.css` sets `--tap: 0px` and it keeps
  the small sizes (28px buttons, 18px tick boxes).
- Check it with a script that walks each control with `elementFromPoint`, not by reading the CSS.

## Shape and depth

- **Radius:** 8px (`--radius`) for controls, 12px (`--radius-lg`) for cards; pills are fully round.
- **Borders:** 1px hairlines in `--line`; buttons and chips use `--line-strong`. A box you type or pick in (text boxes, menus,
  the "Takes…" menu) has a `--control-border` edge, 3:1 against the card, because its edge is how it is found.
- **Number boxes** hold one to three digits and are 120px wide, not the width of their column.
- **Shadows:** two levels only: `--shadow-sm` (cards, buttons) and `--shadow-md` (pop-ups). No glows.

## Components

- **Base library:** none. Plain ES modules build the DOM with `el(tag, attrs, ...children)` from `src/lib/render.js`; styles are hand-written CSS. No build step, no remote assets.
- **Buttons:** `.btn` (32px, surface), `.btn.primary` (accent, one per view), `.btn.ghost`, `.btn.small` (28px), `.btn.danger` (words in `--late`: "Delete all my data"), `.linklike` (text link button). All 44px on touch (see "Touch").
- **Two-way switch:** `.tabs` with `aria-pressed` buttons ("By day / By class") looks like the tab bar: the pill sits behind the pressed one.
- **Empty list:** `.empty-state`: a row-title line, one muted line, one plain button, left-aligned where the rows would start.
- **Message slots:** an empty `.error` takes no room (`:empty { display: none }`).
- **Cards:** `.card` on `--surface` with a hairline and `--shadow-sm`.
- **Slow button:** `slowButton()` for off-switches: a visible countdown that can be cancelled.
- **Icons:** drawn inline as SVG (`ICONS` in `dashboard.js`): 24px grid, shown at 18px, `stroke-width: 2`, round caps and joins, `currentColor`. One style; no emoji.
- **Charts:** the progress rings and the 7-day focus bars, drawn in SVG and CSS.

## Motion

- **Library:** none. CSS transitions and keyframes, plus the Web Animations API for exits. `src/lib/motion.js` keeps motion alive across redraws (`data-tick`, `data-slide`, `data-appear`, the tab pill, and `positions()` / `flip()`).
- **Durations:** hover and press 80–150ms; UI transitions 150–300ms; exits 120–240ms, always faster than the entrance.
- **Easing:** in `cubic-bezier(0.16, 1, 0.3, 1)`; out `cubic-bezier(0.7, 0, 0.84, 0)`; moving `cubic-bezier(0.65, 0, 0.35, 1)`; linear only for progress.
- **Page-load reveal:** cards rise 8px and fade in once per page load (`#app.enter`), rows following a few at a time, and the progress rings draw. Never on a redraw, and never on a change of tab.
- **Changing tab:** the pill slides to the new tab and the content under the bar fades in once, 150ms ease-out. Nothing else replays.
- **A row that leaves** (a ticked to-do, a dismissed notification) fades and slides 24–28px right in 150ms, is taken out, and what
  was under it glides up in 200ms (`positions()` before the redraw, `flip()` after: `translateY` only). Height is never animated.
- **Hover** is for things you can press. A plain list row doesn't change under the pointer.
- **Clocks stop when nothing needs them:** `startTicker()` runs only while a countdown is on the page and the tab is in view (hidden,
  it keeps one wake-up for the moment the countdown ends, so the chime is on time); the blocked page's wait stops once the button unlocks.
- **`prefers-reduced-motion`:** a blanket rule in `ui.css` turns every animation and transition off, and the JS helpers check it too.
- Only `transform` and `opacity` move. The focus bar is a full-width fill scaled with `scaleX()` from its left edge. (The rings'
  one-time draw on page load is the exception: an SVG stroke can't be drawn any other way.)

## Focus mode

A full-screen view inside the dashboard page (`src/dashboard/focus-mode.js`, styles at the end of `dashboard.css`), opened from the
"Focused today" tile or the Focus card, kept at `#focus`. It is a modal dialog named "Focus mode", not a tab.

- **Layout:** a sky on top and the nearest hill underneath. Everything you read or press sits on that nearest hill, which is one
  flat colour, so the text never crosses the sun, the clouds or a hill edge.
- **The scene:** inline SVG and CSS only. Five layered hills that step from hazy (far) to deep (near), a large sky, a sun by day and
  at dusk or dawn, a moon and a sparse field of still stars at night. Flat fills with soft tonal steps; no gradients, glows or glass.
- **Colour:** only the product's tokens and palette variables. The sky uses the page hue (`--ph`), the hills use the accent hue and
  chroma (`--ah`, `--ac`) at fixed OKLCH lightness steps, the sun is `--warn` (day) or `--late` (dusk). Each colour is written once
  as `light-dark(light, dark)`, so it follows the theme setting and the system.
- **Time of day:** `skyState()` reads the local clock: day 7:30–17:30, dusk or dawn 5:30–7:30 and 17:30–20:00, night otherwise. It sets `data-sky`.
- **Signature:** the sun or moon is the progress indicator. It starts high on the left, crosses a shallow arc and reaches the
  horizon on the right when time is up. Its position comes from `progressPercent()`, the same sum as the dashboard's focus bar.
- **Text:** `--fm-ink` on `--fm-ground`, at least 4.5:1 in every palette, theme and time of day (measured; see the comment in the CSS).
- **Controls:** 44px tall. Outline buttons in the scene's own ink; the one primary button ("Start focus") is filled with it.
- **Motion:** one entrance (the view fades in, hills settle up a few px 20ms apart, the text fades in last; about 300ms), a 150ms
  exit, two or three clouds drifting at 70–112s a pass. The sun moves on each tick, linearly. With reduced motion there is no
  entrance and no drift, and the sun moves in steps.
- **Screen readers:** the scene is `aria-hidden`; the timer is `role="timer"` with `aria-live="off"`; one polite status line says
  when a session starts, when 5 minutes are left and when it is done.

## Study page

One test's study guide (`src/study/`), opened from the "Study guide" button on a test's row. It is a page of its own, not a tab.

- **Quiz-first:** practice questions are the page. The outline (4 to 6 topics, the key terms) is short and sits behind the questions; there is no long summary to reread.
- **One question per screen:** the prompt, the answer control and one primary button. After answering, the explanation and what it was based on take the same place.
- **The session plan:** up to three sessions on separate days, ending the day before the test (learn, relearn, mock). The page opens on today's session and says when the next one is. A missed question comes back later in the same session until it is answered right once.
- **Honest about sources:** "Built from" lists what Canvas gave, and the page says so when the guide was written from the test's name alone.
- **Honest about the answer key:** a second model checks the multiple-choice answers before the guide is saved, and every question has a quiet "This answer looks wrong" button. Both are said in quiet lines, never as warnings.
- **No game mechanics:** no streaks, lives, timers or locked content.
- **Follows this file:** the same tokens, cards, hairlines, type roles, buttons, 44px tap areas and motion rules as the dashboard. Nothing new is defined for it here.

## Do not use

- Gradients, glows, glassmorphism or drop shadows in the focus scene.
- Colours typed in by hand outside the tokens and palette variables.
- Emoji as icons, or a second icon style.
- `opacity` to show that readable text is disabled or hidden.
- A control with a tap area under 44px on a phone or touch screen (the toolbar pop-up excepted).
- A second primary button in one view.
- Animation that restarts on a redraw: anything that moves must survive `render()` replacing the page.
