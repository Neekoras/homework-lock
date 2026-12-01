# Design

Every page follows this file. Change it here first when the direction changes, then update the pages.
The values live in `src/ui.css` (shared) and `src/dashboard/dashboard.css` (dashboard only).

## Direction

- **Product:** a Chrome extension for school students: it lists their Canvas homework and blocks distracting sites while work is due or during a timed focus session.
- **Mood:** plain, calm, paper-like, honest, a little warm.
- **References:** the existing pages are the reference. New screens copy the dashboard's cards, hairlines and type rather than bringing in an outside look.
- **Signature elements:**
  - The to-do list coloured from green (plenty of time) to red (due now), with the same thing said in words on a pill.
  - The concentric progress rings, one per course.
  - Slow, cancellable off-switches ("End early in 8s … Never mind").
  - In focus mode, the sun or moon that crosses the sky as the session runs (see "Focus mode").

## Typography

- **Display font:** Bricolage Grotesque (variable, 200–800, bundled in `fonts/`), used at 700 for headings and big figures.
- **Body font:** Instrument Sans (variable, 400–700, bundled), 400 / 500 / 600.
- **Mono font:** the system mono stack (`ui-monospace, 'SF Mono', Menlo, Consolas`) for dates, times and small counts.

| Role | Size / line-height | Weight | Tracking | Used for |
|---|---|---|---|---|
| Focus-mode timer | clamp(88px, 22vw, 168px) / 0.95 | 700 display | -0.03em | Time left in focus mode |
| Page title | 26px / 1.15 | 700 display | -0.02em | "Hello, Alex" |
| Card title | 20px / 1.15 | 700 display | -0.02em | "To do", focus-mode task |
| Stat figure | 22px / 1.15 | 700 display | -0.02em | Tonight tiles, progress % |
| Row title | 14.5px / 1.35 | 600 body | -0.005em | To-do rows |
| Body | 13.5px / 1.45 | 400 body | 0 | Everything else |
| Small | 12–12.5px | 400–500 body | 0 | Meta lines, hints, small buttons |
| Label | 11px / 1.45 | 600 body, uppercase | 0.06em | Group labels, "Tonight" |
| Date | 11–11.5px | 400 mono | 0 | Due dates and times |

Numbers use `font-variant-numeric: tabular-nums` wherever they line up or change (timers, stat figures, counts, grades).

## Color

Tokens are CSS variables on `:root` in `src/ui.css`. Light is the default; dark is designed separately and applies under
`prefers-color-scheme: dark` or `data-theme='dark'` (`data-theme='light'` forces light).

```css
:root {            /* light, "paper" palette */
  --bg: #f6f5f2;          --surface: #ffffff;       --sunken: #eeece7;   --hover: #f3f1ec;
  --ink: #18181b;         --ink-2: #5a5a62;         --ink-3: #696972;
  --line: #e4e2dc;        --line-strong: #cfccc4;   --control-border: #8d8a83;
  --accent: #2454e8;      --accent-hover: #1d44c2;  --accent-soft: #eaf0fe;  --accent-ink: #ffffff;
  --late: #c2410c;        --late-soft: #fff1eb;     /* overdue, errors */
  --ok: #15803d;          --ok-soft: #eaf7ef;       /* clear, done */
  --warn: #b45309;        --warn-soft: #fef5e7;     /* date changed */
  --u0 … --u4, --u0-soft … --u4-soft                /* urgency, green to red */
}

/* dark */
  --bg: #111113;  --surface: #18181b;  --sunken: #222227;  --ink: #f2f2f4;  --ink-2: #a0a0ab;  --ink-3: #8a8a93;
  --line: #27272d;  --line-strong: #3a3a44;  --accent: #5b8af7;  --accent-ink: #0c1222;
  --late: #fb923c;  --ok: #4ade80;  --warn: #fbbf24;
```

**Six palettes** (Settings → Look): Paper is the default above. The other five set `data-palette` on `:root` and define two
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

Paper does not define the hue variables, so anything that reads them needs a fallback: `var(--ph, 85)`, `var(--ah, 265)`, `var(--ac, 0.2)`.

Ink and the status colours (`--late`, `--ok`, `--warn`, urgency) are the same in every palette.
Contrast: body and muted text on `--bg` and `--surface` are at least 4.5:1; control edges (`--control-border`) are 3:1.

## Layout

- **Spacing:** 4px based. In use: 2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 px; cards pad 14–16px, columns sit 20px apart.
- **Max content width:** 1080px, centred, 20px side padding.
- **Grid:** the To do tab is a list column plus a 320px column of at-a-glance cards; one column under 880px.
- **Breakpoints:** checked at 375 / 768 / 1280. Rules switch at 560, 720 and 880px.

## Shape and depth

- **Radius:** 8px (`--radius`) for controls, 12px (`--radius-lg`) for cards; pills are fully round.
- **Borders:** 1px hairlines in `--line`; controls use `--line-strong`.
- **Shadows:** two levels only: `--shadow-sm` (cards, buttons) and `--shadow-md` (pop-ups). No glows.

## Components

- **Base library:** none. Plain ES modules build the DOM with `el(tag, attrs, ...children)` from `src/lib/render.js`; styles are hand-written CSS. No build step, no remote assets.
- **Buttons:** `.btn` (32px, surface), `.btn.primary` (accent, one per view), `.btn.ghost`, `.btn.small` (28px), `.linklike` (text link button).
- **Cards:** `.card` on `--surface` with a hairline and `--shadow-sm`.
- **Slow button:** `slowButton()` for off-switches: a visible countdown that can be cancelled.
- **Icons:** drawn inline as SVG (`ICONS` in `dashboard.js`): 24px grid, shown at 18px, `stroke-width: 2`, round caps and joins, `currentColor`. One style; no emoji.
- **Charts:** the progress rings and the 7-day focus bars, drawn in SVG and CSS.

## Motion

- **Library:** none. CSS transitions and keyframes, plus the Web Animations API for exits. `src/lib/motion.js` keeps motion alive across redraws (`data-tick`, `data-slide`, `data-appear`, the tab pill).
- **Durations:** hover and press 80–150ms; UI transitions 150–300ms; exits 120–240ms, always faster than the entrance.
- **Easing:** in `cubic-bezier(0.16, 1, 0.3, 1)`; out `cubic-bezier(0.7, 0, 0.84, 0)`; moving `cubic-bezier(0.65, 0, 0.35, 1)`; linear only for progress.
- **Page-load reveal:** cards rise 8px and fade in once per page load or tab change (`#app.enter`), rows following a few at a time. Never on a redraw.
- **`prefers-reduced-motion`:** a blanket rule in `ui.css` turns every animation and transition off, and the JS helpers check it too.
- Only `transform` and `opacity` move (the old focus bar's width is the one exception).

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

## Do not use

- Gradients, glows, glassmorphism or drop shadows in the focus scene.
- Colours typed in by hand outside the tokens and palette variables.
- Emoji as icons, or a second icon style.
- A second primary button in one view.
- Animation that restarts on a redraw: anything that moves must survive `render()` replacing the page.
