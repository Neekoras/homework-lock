// Everything the extension remembers lives in chrome.storage.local under these keys.
//
//   canvas        { baseUrl, name, shortName, avatarUrl, token? }  the connected school, or absent
//   demo          true while the student is looking at sample data instead of their own Canvas (see demo.js)
//   settings      see DEFAULT_SETTINGS in lock.js
//   items         work fetched from Canvas
//   courses       active courses + grades fetched from Canvas
//   customTasks   manual/non-Canvas tasks added by the student
//   fetchedAt     when items were last fetched (ms)
//   pass          { day, count, until }  the few minutes of access earned by waiting out a pause
//   estimates     id -> minutes the student thinks an item will take
//   lastError     the last refresh error, shown in the UI: { message, kind }
//   manualDone    { [itemId]: 'YYYY-MM-DD' }  items the student ticked off by hand
//   breakState    { day, used, until }
//   focus         { startedAt, minutes, until, breakUntil, taskId?, taskTitle? }  the current or last focus session
//   focusLog      { day, sessions, minutes }  finished sessions today
//   focusHistory  { [YYYY-MM-DD]: { sessions, minutes } }  rolling 14-day focus log
//   known         { [itemId]: dueAt }  what Canvas listed at the last refresh, to spot new and moved items
//   fresh         { [itemId]: { kind: 'new'|'moved', at, from? } }  shown as "New" / "Date changed" for two days
//   sent          { [reminderKey]: sentAtMs }
//   notifUrls     { [reminderKey]: url }  where clicking a notification goes
//   gradeData     { [courseId]: { at, groups, weighted, scheme } }  a course's scores, kept for ten minutes
//   beforeDemo    a copy of everything as it was before the sample data, put back exactly on leaving
//   gradePrefs    { [courseName]: { level, credits, skip, whatIf, target } }  the student's Grades tab choices
//   inbox         [{ id, kind, itemId, title, message, url, at }]  the notification center's list, newest first
//   aiKey         the student's own Anthropic key, used by the study page. Only ever here: never synced, never logged
//   aiModel       which Claude model writes study guides (see MODELS in study.js)
//   studyGuides   { [itemId]: { guide, sessions, madeAt, model, sources, skipped, usedNotes, progress, item } }
//                 a study guide per test; `item` is the test as it was when the guide was saved

import {
  activeItems,
  blocksHost,
  breaksLeft,
  coversHost,
  courseSummaries,
  current,
  dayKey,
  isDone,
  lockState,
  passesToday,
  pauseWait,
  tonightPlan,
  weekFocusSeries,
  weeklySchedule,
  withDefaults,
  recentFirst,
} from './lock.js'
import { inboxView } from './notify.js'
import { planSessions, todaysSession } from './study.js'
import { demoStudyGuide } from './demo.js'

export async function readAll() {
  const raw = await chrome.storage.local.get(null)
  const settings = withDefaults(raw.settings)
  // A previously saved Canvas entry isn't a distraction or a missing grant.
  const host = canvasHost(raw.canvas)
  if (host) settings.sites = settings.sites.filter(site => site !== host)
  return {
    ...raw,
    settings,
    items: raw.items ?? [],
    courses: raw.courses ?? [],
    customTasks: raw.customTasks ?? [],
    manualDone: raw.manualDone ?? {},
  }
}

export const write = (patch) => chrome.storage.local.set(patch)

/** What the pages render: stored data plus the lock decision for right now. */
export function viewOf(state, now = new Date()) {
  const settings = withDefaults(state.settings)
  const allRaw = [...(state.items ?? []), ...(state.customTasks ?? [])]
  const allItems = current(allRaw, now) // tests and quizzes that have already happened are dropped
  const items = activeItems(allItems, settings)
  const lock = lockState({
    items: allItems,
    settings,
    manualDone: state.manualDone,
    breakState: state.breakState,
    focus: state.focus,
    pass: state.pass,
    now,
  })
  const today = dayKey(now)
  const focusHistory = { ...(state.focusHistory ?? {}) }
  if (state.focusLog?.day === today && !focusHistory[today]) {
    focusHistory[today] = { sessions: state.focusLog.sessions, minutes: state.focusLog.minutes }
  }
  const doneToday = recentFirst(items.filter((item) => isDone(item, state.manualDone, now)), state.doneAt)
  return {
    connected: Boolean(state.canvas),
    // Sample data is showing: nothing is read from Canvas, no site is really blocked, no reminders are sent.
    demo: Boolean(state.demo),
    canvas: state.canvas ? { baseUrl: state.canvas.baseUrl, name: state.canvas.name, shortName: state.canvas.shortName } : null,
    settings,
    items,
    allItems,
    doneToday,
    manualDone: state.manualDone,
    fetchedAt: state.fetchedAt ?? null,
    lastError: state.lastError ?? null,
    lock,
    breaksLeft: breaksLeft(state.breakState, settings, now),
    fresh: state.fresh ?? {},
    passesToday: passesToday(state.pass, now),
    pauseWait: pauseWait(settings, state.pass, now),
    estimates: state.estimates ?? {},
    plan: tonightPlan({ items: allItems, manualDone: state.manualDone, estimates: state.estimates, settings, now }),
    courses: courseSummaries(allItems, state.courses, state.manualDone, settings, now),
    weekly: weeklySchedule(allItems, state.manualDone, state.estimates, settings, now),
    focusLog: state.focusLog?.day === today ? state.focusLog : { day: today, sessions: 0, minutes: 0 },
    focusWeek: weekFocusSeries(focusHistory, now),
    gradePrefs: state.gradePrefs ?? {},
    inbox: inboxView(state.inbox, allItems, state.manualDone, now),
    study: studyView(state, allRaw, now),
  }
}

/**
 * Where each study guide is today, for the pages that point at it: `{ [itemId]: { state, index, total, kind } }`.
 * `state` and `index` are `todaysSession`'s ('ready'|'done'|'later'|'finished', 0-based, -1 when finished),
 * `total` is how many sessions there are and `kind` the next one's ('learn'|'relearn'|'mock', null when finished).
 * Never any of the guide itself. In the sample, each sample test counts as having its ready-made guide.
 */
export function studyView(state, items, now = new Date()) {
  const guides = { ...(state.studyGuides ?? {}) }
  if (state.demo) {
    for (const item of items ?? []) if (item?.isTest && !guides[item.id]) {
      const sample = demoStudyGuide(item.id, now)
      if (sample) guides[item.id] = sample
    }
  }
  const dueOf = new Map((items ?? []).map((item) => [item.id, item.dueAt ?? null]))
  const out = {}
  for (const [id, entry] of Object.entries(guides)) {
    if (!entry?.guide) continue
    // A sample guide is planned by the study page when it opens, from the test's date: plan it the same way here.
    const sessions = entry.sessions?.length ? entry.sessions : planSessions(entry.guide, dueOf.get(id) ?? entry.item?.dueAt ?? null, now)
    const today = todaysSession({ sessions, progress: entry.progress }, now)
    out[id] = { state: today.state, index: today.index, total: sessions.length, kind: today.session?.kind ?? null }
  }
  return out
}

/** Host-permission patterns: the Canvas site, and each blocked site with its subdomains. */
export const canvasHost = canvas => canvas?.baseUrl ? new URL(canvas.baseUrl).hostname : null
export const canvasOrigin = (baseUrl) => `${baseUrl}/*`
export const siteOrigins = (sites) => sites.map((site) => `*://*.${site}/*`)

// Chrome's site controls can grant one scheme or subdomain. Keep those sites in
// the full-access request, but don't describe their covered addresses as open.
export async function siteAccess(sites, school) {
  const full = await Promise.all(sites.map(site => chrome.permissions.contains({ origins: siteOrigins([site]) })))
  const missingSites = sites.filter((_, i) => !full[i])
  const grants = missingSites.length ? (await chrome.permissions.getAll()).origins ?? [] : []
  const partialSites = missingSites.filter(site => grants.some(pattern => {
    const match = /^(?:https?|\*):\/\/(\*\.)?([^/]+)\//.exec(pattern)
    if (!match) return false
    const [, wildcard, host] = match
    return blocksHost(site, host, school) || (wildcard && coversHost(host, site) && blocksHost(site, site, school))
  }))
  return { missingSites, partialSites, allowedCount: sites.length - missingSites.length }
}

// A study guide is kept for two weeks after its test, then dropped.
const GUIDE_DAYS = 14

/**
 * The study guides worth keeping: every one except those whose test was more than two weeks ago.
 * The date comes from the work as it is listed now, or (once Canvas stops listing it) from the copy saved with the guide.
 * A guide with no date at all goes two weeks after its test leaves the list, counted from when it was made.
 * Returns the same object when nothing is dropped, so the caller can tell there is nothing to write.
 */
export function pruneGuides(guides, items, now = new Date()) {
  const cutoff = now.getTime() - GUIDE_DAYS * 86_400_000
  const listed = new Map((items ?? []).map((item) => [item.id, item]))
  const keep = ([id, entry]) => {
    const item = listed.get(id)
    const dueAt = (item ?? entry?.item)?.dueAt
    if (dueAt) return new Date(dueAt).getTime() >= cutoff
    return Boolean(item) || !(new Date(entry?.madeAt ?? 0).getTime() < cutoff)
  }
  const all = Object.entries(guides ?? {})
  const kept = all.filter(keep)
  return kept.length === all.length ? (guides ?? {}) : Object.fromEntries(kept)
}
