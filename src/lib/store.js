// Everything the extension remembers lives in chrome.storage.local under these keys.
//
//   canvas      { baseUrl, name, shortName, avatarUrl, token? }  the connected school, or absent
//   settings    see DEFAULT_SETTINGS in lock.js
//   items       work fetched from Canvas
//   fetchedAt   when items were last fetched (ms)
//   pass        { day, count, until }  the few minutes of access earned by waiting out a pause
//   estimates   id -> minutes the student thinks an item will take
//   lastError   the last refresh error, shown in the UI: { message, kind }
//   manualDone  { [itemId]: 'YYYY-MM-DD' }  items the student ticked off by hand
//   breakState  { day, used, until }
//   focus       { startedAt, minutes, until, breakUntil }  the current or last focus session
//   focusLog    { day, sessions, minutes }  finished sessions today
//   known       { [itemId]: dueAt }  what Canvas listed at the last refresh, to spot new and moved items
//   fresh       { [itemId]: { kind: 'new'|'moved', at, from? } }  shown as "New" / "Date changed" for two days
//   sent        { [reminderKey]: sentAtMs }
//   notifUrls   { [reminderKey]: url }  where clicking a notification goes

import { breaksLeft, current, dayKey, lockState, passesToday, pauseWait, tonightPlan, withDefaults } from './lock.js'

export async function readAll() {
  const raw = await chrome.storage.local.get(null)
  return { ...raw, settings: withDefaults(raw.settings), items: raw.items ?? [], manualDone: raw.manualDone ?? {} }
}

export const write = (patch) => chrome.storage.local.set(patch)

/** What the pages render: stored data plus the lock decision for right now. */
export function viewOf(state, now = new Date()) {
  const items = current(state.items, now) // tests and quizzes that have already happened are dropped
  const lock = lockState({
    items,
    settings: state.settings,
    manualDone: state.manualDone,
    breakState: state.breakState,
    focus: state.focus,
    pass: state.pass,
    now,
  })
  return {
    connected: Boolean(state.canvas),
    canvas: state.canvas ? { baseUrl: state.canvas.baseUrl, name: state.canvas.name, shortName: state.canvas.shortName } : null,
    settings: state.settings,
    items,
    manualDone: state.manualDone,
    fetchedAt: state.fetchedAt ?? null,
    lastError: state.lastError ?? null,
    lock,
    breaksLeft: breaksLeft(state.breakState, state.settings, now),
    fresh: state.fresh ?? {},
    passesToday: passesToday(state.pass, now),
    pauseWait: pauseWait(state.settings, state.pass, now),
    estimates: state.estimates ?? {},
    plan: tonightPlan({ items, manualDone: state.manualDone, estimates: state.estimates, settings: state.settings, now }),
    focusLog: state.focusLog?.day === dayKey(now) ? state.focusLog : { day: dayKey(now), sessions: 0, minutes: 0 },
  }
}

/** Host-permission patterns: the Canvas site, and each blocked site with its subdomains. */
export const canvasOrigin = (baseUrl) => `${baseUrl}/*`
export const siteOrigins = (sites) => sites.map((site) => `*://*.${site}/*`)
