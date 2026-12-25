// Deciding whether distracting sites are blocked right now, and why. Pure functions: no Chrome APIs.

export const SITE_PRESETS = {
  Social: ['instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'reddit.com', 'threads.net'],
  Video: ['youtube.com', 'twitch.tv', 'netflix.com', 'hulu.com'],
  Gaming: ['discord.com', 'store.steampowered.com', 'roblox.com', 'chess.com'],
}

/** Colour themes. `swatch` is [page, accent] for the picker; the real colours are in ui.css. */
export const PALETTES = {
  paper: { name: 'Night', swatch: ['#0b1120', '#5c9dff'] }, // the default; its id stays 'paper' so saved settings keep working
  ocean: { name: 'Ocean', swatch: ['#eef4f8', '#0b7c9c'] },
  forest: { name: 'Forest', swatch: ['#f0f5ef', '#2c7a43'] },
  sunset: { name: 'Sunset', swatch: ['#faf2ea', '#c2500f'] },
  rose: { name: 'Rose', swatch: ['#faf0f1', '#c7305e'] },
  grape: { name: 'Grape', swatch: ['#f4f1fa', '#7b44d6'] },
}

export const DEFAULT_SETTINGS = {
  lockEnabled: true,
  // Work due within this window keeps sites blocked: 'today' (until midnight), '24h' or '48h'.
  window: 'today',
  includeOverdue: true,
  includeTests: true,
  // Only lock during these hours (24h clock, local time). null = all day.
  hours: null,
  sites: ['youtube.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'reddit.com', 'twitch.tv', 'netflix.com'],
  // Courses excluded from blocking and default views (e.g. "Homeroom").
  mutedCourses: [],
  // What a blocked site shows while work is due: 'pause' (a wait that doubles each time it's used that day,
  // then the site opens for a few minutes) or 'block' (a wall until the work is done, with limited breaks).
  // Focus time is always a wall.
  blockStyle: 'pause',
  pauseSeconds: 5,
  passMinutes: 5,
  breakMinutes: 10,
  breaksPerDay: 3,
  // A focus session blocks the sites for this long, then gives a break of this long.
  focusMinutes: 25,
  focusBreakMinutes: 5,
  focusSound: true,
  // Focus hours: block the sites at set times on set days, whatever is due. Days are 0 (Sunday) to 6.
  // A blocked site opened in these hours gets the pause: a growing wait, then a few minutes in.
  schedule: { enabled: false, start: '16:00', end: '22:00', days: [1, 2, 3, 4, 5] },
  theme: 'dark', // 'system' | 'light' | 'dark': dark (Night) unless the student picks otherwise
  palette: 'paper', // one of PALETTES: the colours the pages are drawn in, in light and dark
  syncEnabled: true,
  notify: {
    enabled: true,
    // Tell me when a teacher posts something new or moves a due date.
    newItems: true,
    // Remind this many hours before something is due.
    hoursBefore: [24, 2],
    // A summary of what's due soon each time Chrome starts.
    onOpen: true,
    // A summary of today's work at this local time. null = off.
    dailyAt: '16:00',
  },
  // On a day a study guide has a session to do, say so (with the daily summary, or after 3 PM). Needs `notify.enabled`.
  studyReminders: true,
}

export function withDefaults(settings) {
  const s = settings ?? {}
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    mutedCourses: Array.isArray(s.mutedCourses) ? s.mutedCourses : DEFAULT_SETTINGS.mutedCourses,
    sites: Array.isArray(s.sites) ? s.sites : DEFAULT_SETTINGS.sites,
    schedule: { ...DEFAULT_SETTINGS.schedule, ...(s.schedule ?? {}), days: Array.isArray(s.schedule?.days) ? s.schedule.days : DEFAULT_SETTINGS.schedule.days },
    notify: { ...DEFAULT_SETTINGS.notify, ...(s.notify ?? {}) },
  }
}

export function dayKey(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const endOfDay = (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)

/**
 * A Canvas "course" that is really a year-group page (Sophomores, Class of 2028), not a class.
 * These are left out everywhere: they never have real homework and shouldn't block anything.
 */
export function isShellCourse(name) {
  return /^\s*(\d+\s*-\s*)?(class\s+of\s+\d{4}|(freshm[ae]n|sophomores?|juniors?|seniors?)(\s+class)?(\s+(of\s+)?\d{4})?)\s*$/i.test(name ?? '')
}

export function isMutedCourse(item, settings) {
  const muted = settings?.mutedCourses
  if (isShellCourse(item?.course)) return true
  return Boolean(item?.course && Array.isArray(muted) && muted.includes(item.course))
}

/** Items that aren't in a muted course. */
export function activeItems(items, settings) {
  return (items ?? []).filter((item) => !isMutedCourse(item, settings))
}

/** Is the item finished, either in Canvas or because the student marked it done? Marks on tests last one day. */
/** The mark on something Canvas calls submitted that the student has put back on their list. */
export const REOPENED = 'open'

export function isDone(item, manualDone, now) {
  const mark = manualDone?.[item.id]
  if (mark === REOPENED) return false
  if (item.status === 'done') return true
  if (!mark) return false
  return item.isTest ? mark === dayKey(now) : true
}

/** The open items that count toward the lock right now. */
/**
 * Tick an item off or put it back, and note when, so the done list can show the latest first.
 * Unticking something Canvas calls submitted marks it reopened; ticking it again clears that.
 * @returns {{ manualDone: object, doneAt: object }}
 */
export function markDone(manualDone, doneAt, item, done, now) {
  const marks = { ...(manualDone ?? {}) }
  const times = { ...(doneAt ?? {}) }
  const inCanvas = item.status === 'done'
  if (done) {
    if (inCanvas) delete marks[item.id]
    else marks[item.id] = dayKey(now)
    times[item.id] = now.getTime()
  } else {
    if (inCanvas) marks[item.id] = REOPENED
    else delete marks[item.id]
    delete times[item.id]
  }
  return { manualDone: marks, doneAt: times }
}

/** Done items, the most recently ticked first; ones with no recorded time (handed in on Canvas) after them. */
export function recentFirst(items, doneAt) {
  return [...items].sort((a, b) => (doneAt?.[b.id] ?? 0) - (doneAt?.[a.id] ?? 0))
}

// Homework more than this many days late stops blocking. It stays on the lists; it just no longer locks the sites.
export const OVERDUE_BLOCK_DAYS = 7

export function blockingItems(items, settings, manualDone, now) {
  const limit =
    settings.window === '48h'
      ? now.getTime() + 48 * 3_600_000
      : settings.window === '24h'
        ? now.getTime() + 24 * 3_600_000
        : endOfDay(now).getTime()
  return items.filter((item) => {
    if (isMutedCourse(item, settings)) return false
    if (!item.dueAt || isDone(item, manualDone, now)) return false
    if (item.isTest && !settings.includeTests) return false
    const due = new Date(item.dueAt).getTime()
    if (due < now.getTime()) {
      if (item.isTest) return false // a test that has passed can't be done late
      return settings.includeOverdue && now.getTime() - due <= OVERDUE_BLOCK_DAYS * 86_400_000
    }
    return due <= limit
  })
}

export function withinHours(hours, now) {
  if (!hours) return true
  const minutes = now.getHours() * 60 + now.getMinutes()
  const toMinutes = (hhmm) => {
    const [h, m] = hhmm.split(':').map(Number)
    return h * 60 + m
  }
  const start = toMinutes(hours.start)
  const end = toMinutes(hours.end)
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end // overnight ranges wrap
}

/**
 * Why the sites are or aren't blocked right now.
 *
 * A focus session comes first: it blocks no matter what is due, and the break
 * after it unblocks no matter what is due. Otherwise the due-work rules apply.
 *
 * @returns {{ locked: boolean, reason: 'focus'|'rest'|'off'|'clear'|'outside-hours'|'break'|'locked'|'pass', blocking: object[], breakUntil: number|null, focusUntil: number|null, restUntil: number|null, passUntil: number|null, focusTask: string|null, focusTaskId: string|null }}
 */
/**
 * When the focus hours that are running now end, as a timestamp, or null if they aren't running.
 * Hours that run past midnight (9pm to 1am) belong to the day they started on.
 */
export function scheduleUntil(schedule, now) {
  if (!schedule?.enabled || !schedule.start || !schedule.end || schedule.start === schedule.end) return null
  const days = schedule.days ?? []
  const at = (hhmm, dayOffset) => {
    const [h, m] = hhmm.split(':').map(Number)
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m).getTime()
  }
  const overnight = schedule.end < schedule.start
  for (const offset of overnight ? [0, -1] : [0]) {
    const start = at(schedule.start, offset)
    const end = at(schedule.end, offset + (overnight ? 1 : 0))
    if (days.includes(new Date(start).getDay()) && now.getTime() >= start && now.getTime() < end) return end
  }
  return null
}

/** How long a focus session lasts from start to finish, in ms, or null if it didn't record that. */
export function focusLength(focus) {
  const span = focus?.until - focus?.startedAt
  if (span > 0) return span
  return focus?.minutes > 0 ? focus.minutes * 60_000 : null
}

/** How far through a countdown of `totalMs` ending at `until` we are, from 0 to 100. */
export function progressPercent(until, totalMs, nowMs) {
  if (!(totalMs > 0)) return 0
  return Math.max(0, Math.min(100, ((totalMs - Math.max(0, until - nowMs)) / totalMs) * 100))
}

/**
 * Should this row say "Blocks sites"? It means: this is one of the things keeping the sites blocked,
 * now or as soon as a pass, a break or the hours outside the blocking hours are over. So it stays
 * through those, and is never shown with blocking switched off or on sample data, where nothing is blocked.
 * @param {Set<string>} blockingIds  ids of `lock.blocking`, which is `blockingItems`
 */
export function showsBlocksChip(item, view, blockingIds) {
  if (view?.demo || view?.settings?.lockEnabled === false) return false
  return blockingIds.has(item.id)
}

export function lockState({ items, settings, manualDone, breakState, focus, pass, now }) {
  const t = now.getTime()
  const blocking = blockingItems(items ?? [], settings, manualDone, now)
  const breakUntil = breakState?.until && breakState.until > t ? breakState.until : null
  const focusUntil = focus?.until && focus.until > t ? focus.until : null
  const restUntil = !focusUntil && focus?.breakUntil && focus.breakUntil > t ? focus.breakUntil : null
  const scheduledUntil = scheduleUntil(settings.schedule, now)
  let reason = 'locked'
  if (focusUntil) reason = 'focus'
  else if (restUntil) reason = 'rest'
  else if (scheduledUntil) reason = 'schedule'
  else if (!settings.lockEnabled) reason = 'off'
  else if (blocking.length === 0) reason = 'clear'
  else if (!withinHours(settings.hours, now)) reason = 'outside-hours'
  else if (breakUntil) reason = 'break'
  // In pause style, waiting out the pause opens the sites for a few minutes.
  // Focus hours always use the pause, whatever the style for homework is.
  const passUntil = (settings.blockStyle === 'pause' || scheduledUntil) && pass?.until > t ? pass.until : null
  const passing = (reason === 'locked' || reason === 'schedule') && passUntil
  // Old profiles may have a short-lived all-sites pass with no domain.
  if (passing && !pass.site) reason = 'pass'
  return {
    locked: reason === 'locked' || reason === 'focus' || reason === 'schedule',
    reason,
    blocking,
    breakUntil,
    focusUntil,
    restUntil,
    passUntil,
    passSite: passing && settings.sites.includes(pass.site) ? pass.site : null,
    scheduleUntil: scheduledUntil,
    // How long the running session is in all, so its progress bar is measured against itself.
    focusTotalMs: focusUntil ? focusLength(focus) : null,
    focusTask: focusUntil ? focus?.taskTitle ?? null : null,
    // Which item that is, so a page can open exactly it and not another with the same title.
    focusTaskId: focusUntil ? focus?.taskId ?? null : null,
  }
}

// After the pause, the site opens for between this many minutes and this many.
export const PASS_MIN_MINUTES = 5
export const PASS_MAX_MINUTES = 15

/** A pass length the student may have: what they picked (or the setting), kept within the allowed range. */
export function passLength(minutes, settings) {
  return Math.max(PASS_MIN_MINUTES, Math.min(PASS_MAX_MINUTES, Math.round(minutes) || settings.passMinutes))
}

/**
 * The student waited out the pause: count it. The caller attaches the chosen site.
 * The pass belongs to the day it is taken on, so one taken just after midnight is the new day's first.
 */
export function takePass(pass, settings, now, minutes = settings.passMinutes) {
  const today = dayKey(now)
  const count = pass?.day === today ? pass.count : 0
  return { day: today, count: count + 1, until: now.getTime() + passLength(minutes, settings) * 60_000 }
}

export const MAX_PAUSE_SECONDS = 300
// A click can land a moment before the full wait by the background's clock; allow that much.
export const WAIT_SLACK_MS = 1000
// A finished wait can be used for this long. After that it has gone stale and has to be waited out again.
export const WAIT_GRACE_MS = 2 * 60_000

/** How long the wait that is running has to last, in ms: judged by the day and the count when it began. */
const waitNeeded = (pass, settings) => pauseWait(settings, pass, new Date(pass.waitFrom)) * 1000

/** Is there a wait that can still be used: begun, and not left so long ago that it has expired? */
export function waitIsLive(pass, settings, now) {
  if (!pass?.waitFrom) return false
  const age = now.getTime() - pass.waitFrom
  return age >= 0 && age <= waitNeeded(pass, settings) + WAIT_GRACE_MS
}

/**
 * The pause screen has opened: note when, in `pass.waitFrom`, so the wait can be checked later.
 * A wait that is still live is kept, so a second tab or a redraw can't push it back.
 * One left behind (a page opened and closed hours ago) has expired, and a fresh one starts.
 */
export function beginWait(pass, settings, now) {
  if (waitIsLive(pass, settings, now)) return pass
  const today = dayKey(now)
  return { day: today, count: pass?.day === today ? pass.count : 0, until: pass?.until ?? 0, ...(pass?.site ? { site: pass.site } : {}), waitFrom: now.getTime() }
}

/**
 * Has the pause (the doubling wait) really been waited out since it began, and recently enough to count?
 * A wait begun just before midnight still counts just after it: it is judged by the day it began on.
 */
export function hasWaited(pass, settings, now) {
  if (!waitIsLive(pass, settings, now)) return false
  return now.getTime() - pass.waitFrom >= waitNeeded(pass, settings) - WAIT_SLACK_MS
}

/** How long the next pause lasts: it doubles every time one has been waited out today, up to five minutes. */
export function pauseWait(settings, pass, now) {
  return Math.min(MAX_PAUSE_SECONDS, settings.pauseSeconds * 2 ** Math.min(passesToday(pass, now), 10))
}

/** How many times the pause has been waited out today. */
export function passesToday(pass, now) {
  return pass?.day === dayKey(now) ? pass.count : 0
}

/** A new focus session: sites blocked until `until`, then a break until `breakUntil`. */
export function startFocus(settings, now, minutes = settings.focusMinutes, task = null) {
  const length = Math.max(1, Math.min(180, Math.round(minutes)))
  const until = now.getTime() + length * 60_000
  return {
    startedAt: now.getTime(),
    minutes: length,
    until,
    breakUntil: until + settings.focusBreakMinutes * 60_000,
    ...(task?.id ? { taskId: task.id } : {}),
    ...(task?.title ? { taskTitle: task.title } : {}),
  }
}

/** Add a finished session to today's tally. */
export function logFocus(log, focus, now) {
  const today = log?.day === dayKey(now) ? log : { day: dayKey(now), sessions: 0, minutes: 0 }
  return { day: today.day, sessions: today.sessions + 1, minutes: today.minutes + focus.minutes }
}

/** Record a finished session into a rolling 14-day history map. */
export function recordFocusHistory(history, focus, now) {
  const today = dayKey(now)
  const cutoff = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13))
  const next = Object.fromEntries(Object.entries(history ?? {}).filter(([d]) => d >= cutoff))
  const prev = next[today] ?? { sessions: 0, minutes: 0 }
  next[today] = { sessions: prev.sessions + 1, minutes: prev.minutes + focus.minutes }
  return next
}

/** Build the last 7 days of focus minutes (oldest to newest) for charts. */
export function weekFocusSeries(history, now) {
  const out = []
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
    const key = dayKey(d)
    const entry = history?.[key] ?? { sessions: 0, minutes: 0 }
    out.push({
      day: key,
      label: offset === 0 ? 'Today' : d.toLocaleDateString([], { weekday: 'short' }),
      sessions: entry.sessions ?? 0,
      minutes: entry.minutes ?? 0,
    })
  }
  return out
}

// ---- what to work on first ---------------------------------------------------

/**
 * How important an open item is right now: higher comes first. Urgency matters
 * most (overdue, then how soon it's due); how much it's worth and whether it's
 * a test break ties and lift big things up the list.
 */
export function importance(item, now) {
  const worth = Math.min(Number(item.points) || 0, 200) * 0.5 + (item.isTest ? 50 : 0)
  if (!item.dueAt) return worth
  const hours = (new Date(item.dueAt).getTime() - now.getTime()) / 3_600_000
  if (hours < 0) return 1000 + worth // overdue: above everything, biggest first
  return 500 / (1 + hours / 24) + worth
}

/**
 * The short reason shown next to a ranked item. A test says "Test" where homework says "Due", which
 * is why it sits higher than homework due the same day. Days are counted on the calendar, the way
 * `groupOf` does, so "tomorrow" is only ever tomorrow's date.
 */
export function whyImportant(item, now) {
  if (!item.dueAt) return item.points >= 50 ? `Worth ${item.points} pts` : 'No due date'
  const lead = item.isTest ? 'Test' : 'Due'
  const hours = (new Date(item.dueAt).getTime() - now.getTime()) / 3_600_000
  const group = groupOf(item, now)
  if (hours < 0 || group === 'Overdue') return 'Overdue'
  if (hours < 1) return `${lead} in ${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 12) return `${lead} in ${Math.round(hours)} h`
  if (group === 'Today') return `${lead} today`
  if (group === 'Tomorrow') return item.points >= 50 ? `${item.isTest ? 'Test tomorrow' : 'Tomorrow'}, ${item.points} pts` : `${lead} tomorrow`
  if (item.points >= 50) return `Worth ${item.points} pts`
  return `${item.isTest ? 'Test in' : 'In'} ${daysAway(item.dueAt, now)} days`
}

/** A test or quiz whose time has passed. Unlike late homework, it can't be done any more. */
export const REPEATS = { daily: 'Every day', weekly: 'Every week', custom: 'On days I pick' }

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Every week", or "Every Mon, Thu" for a task on picked days. */
export function repeatLabel(task) {
  if (task?.repeat === 'custom') return `Every ${[...(task.repeatDays ?? [])].sort().map((d) => DAY_SHORT[d]).join(', ')}`
  return REPEATS[task?.repeat] ?? null
}

/**
 * When a repeating task comes round next: the first time after `now` that falls on its schedule.
 * Steps by calendar days, so "5pm every week" stays at 5pm across a clock change.
 */
export function nextOccurrence(dueAt, repeat, now, days = []) {
  const picked = repeat === 'custom' ? days.filter((d) => d >= 0 && d <= 6) : null
  const step = repeat === 'weekly' ? 7 : repeat === 'daily' || picked?.length ? 1 : 0
  if (!step || !dueAt) return dueAt ?? null
  const next = new Date(dueAt)
  do next.setDate(next.getDate() + step)
  while (next.getTime() <= now.getTime() || (picked && !picked.includes(next.getDay())))
  return next.toISOString()
}

/**
 * Tick off a personal task that repeats: instead of staying done, it moves to its next time.
 * Returns the new task list, or null if the task isn't a repeating one.
 */
export function rollTask(customTasks, id, now) {
  const task = customTasks.find((t) => t.id === id)
  if (!task?.repeat || !REPEATS[task.repeat] || !task.dueAt) return null
  return customTasks.map((t) => (t.id === id ? { ...t, dueAt: nextOccurrence(t.dueAt, t.repeat, now, t.repeatDays) } : t))
}

export function hasPassed(item, now) {
  return Boolean(item.isTest && item.dueAt && new Date(item.dueAt).getTime() < now.getTime())
}

/** What's worth showing: everything except tests and quizzes that have already happened. */
export function current(items, now) {
  return items.filter((item) => !hasPassed(item, now))
}

export function ranked(items, manualDone, now) {
  return items.filter((item) => !isDone(item, manualDone, now)).sort((a, b) => importance(b, now) - importance(a, now))
}

/**
 * How pressing an item is, from 0 (plenty of time) to 4 (overdue or due within a day).
 * A test counts one step sooner than homework due at the same time, because studying takes days.
 */
export function urgency(item, now) {
  if (!item.dueAt) return 0
  const hours = (new Date(item.dueAt).getTime() - now.getTime()) / 3_600_000
  const base = hours < 24 ? 4 : hours < 48 ? 3 : hours < 96 ? 2 : hours < 168 ? 1 : 0
  return Math.min(4, base + (item.isTest && hours < 336 ? 1 : 0))
}

/** Open items, most urgent first; within the same urgency, the most important first. */
export function byUrgency(items, manualDone, now) {
  return ranked(items, manualDone, now).sort((a, b) => urgency(b, now) - urgency(a, now))
}

// ---- noticing what teachers post -------------------------------------------------

/**
 * Compare a fresh list from Canvas with what was known before.
 * @param {Record<string, string|null>|undefined} known  id -> due date at the last refresh; undefined on the very first one
 * @returns {{ known: Record<string, string|null>, events: { id: string, kind: 'new'|'moved', from?: string|null }[] }}
 */
export function diffItems(known, items) {
  const next = Object.fromEntries(items.map((item) => [item.id, item.dueAt ?? null]))
  if (!known) return { known: next, events: [] } // first load: everything is "known", nothing is news
  const events = []
  for (const item of items) {
    if (item.status === 'done') continue
    if (!(item.id in known)) events.push({ id: item.id, kind: 'new' })
    else if (known[item.id] !== (item.dueAt ?? null)) events.push({ id: item.id, kind: 'moved', from: known[item.id] })
  }
  return { known: next, events }
}

/** Keep "new" and "moved" marks for two days, and only for items that still exist. */
export function pruneFresh(fresh, items, now) {
  const ids = new Set(items.map((i) => i.id))
  const cutoff = now.getTime() - 48 * 3_600_000
  return Object.fromEntries(Object.entries(fresh ?? {}).filter(([id, mark]) => ids.has(id) && mark.at > cutoff))
}

/** How many breaks are left today, and the state after taking one. */
export function breaksLeft(breakState, settings, now) {
  const used = breakState?.day === dayKey(now) ? breakState.used ?? 0 : 0
  return Math.max(0, settings.breaksPerDay - used)
}

export function takeBreak(breakState, settings, now) {
  if (breaksLeft(breakState, settings, now) === 0) return null
  const used = breakState?.day === dayKey(now) ? breakState.used ?? 0 : 0
  return { day: dayKey(now), used: used + 1, until: now.getTime() + settings.breakMinutes * 60_000 }
}

/** A site the student typed ("https://www.YouTube.com/feed") -> the domain to block ("youtube.com"), or null. */
export function cleanSite(raw) {
  const value = (raw ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]
  return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(value) ? value : null
}

export const coversHost = (site, host) => Boolean(site && host && (host === site || host.endsWith(`.${site}`)))

// Mirror Chrome's domain exception for already-open tabs and stale block pages.
export const blocksHost = (site, host, school, passSite) => coversHost(site, host) && !coversHost(passSite, host) && !(coversHost(site, school) && coversHost(school, host))

// Matching domains are nested suffixes. Prefer the narrowest pass regardless of list order.
export function blockingSite(sites, host, school, passSite) {
  let match = null
  for (const site of sites) {
    if ((!match || site.length > match.length) && blocksHost(site, host, school, passSite)) match = site
  }
  return match
}

export const enforcedSites = (sites, passSite) => sites.filter(site => !coversHost(passSite, site))

function exceptions(site, school, passSite) {
  const excludedRequestDomains = [school, passSite].filter(host => coversHost(site, host))
  return excludedRequestDomains.length ? { excludedRequestDomains } : {}
}

/**
 * One redirect rule per site. The address that was being opened is carried along after the "#",
 * so the blocked page can send the student on to that exact page (a video, a post) rather than the home page.
 * @param {string} page  full address of the blocked page (chrome-extension://…/blocked.html)
 */
export function blockRules(sites, locked, page, school, passSite) {
  if (!locked) return []
  return enforcedSites(sites, passSite).map((site, i) => ({
    id: i + 1,
    priority: site.length, // Same most-specific match as blockingSite for open tabs.
    action: { type: 'redirect', redirect: { regexSubstitution: `${page}?site=${encodeURIComponent(site)}#\\0` } },
    condition: {
      regexFilter: `^https?://([^/?#]*\\.)?${site.replace(/[.\\-]/g, '\\$&')}(:\\d+)?([/?#].*)?$`,
      resourceTypes: ['main_frame'],
      // A synced parent domain can cover Canvas as well as unrelated sites.
      ...exceptions(site, school, passSite),
    },
  }))
}

/** Where the blocked page should link to: the full address being blocked. */
export function blockedPageUrl(page, site, url) {
  return `${page}?site=${encodeURIComponent(site)}${url ? `#${url}` : ''}`
}

/**
 * The page the student was trying to open, if it really is a page on the blocked site.
 * This comes from the address bar, so anything else (another site, a script address) is refused.
 */
export function returnUrl(raw, site) {
  if (!raw || !site) return null
  let url
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  if (host !== site && !host.endsWith(`.${site}`)) return null
  if (url.username || url.password) return null
  return url.href
}

/** How many calendar days from today a time falls on, by the local date: 0 today, 1 tomorrow, -1 yesterday. */
export function daysAway(when, now) {
  const due = new Date(when)
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((midnight(due) - midnight(now)) / 86_400_000) // rounded: a day is 23 or 25 hours when the clocks change
}

/** Group items for display: Overdue, Today, Tomorrow, This week, Later, No date. */
export function groupOf(item, now) {
  if (!item.dueAt) return 'No due date'
  const due = new Date(item.dueAt)
  if (item.status === 'missing' || (item.status === 'todo' && due < now)) return 'Overdue'
  const days = daysAway(due, now)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days < 7) return 'This week'
  return 'Later'
}

export const GROUPS = ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No due date']

// ---- planning tonight --------------------------------------------------------------

export const ESTIMATE_CHOICES = [15, 30, 45, 60, 90, 120]

/** Minutes an item will probably take: the student's own number, or a guess from its size. */
export function estimate(item, estimates) {
  const own = estimates?.[item.id]
  if (own) return own
  if (item.isTest) return 45 // studying
  const points = item.points ?? 0
  if (!points) return 30
  if (points <= 10) return 15
  if (points <= 30) return 30
  if (points <= 60) return 45
  return 60
}

/**
 * What to get through tonight: late homework plus everything due by the end of tomorrow,
 * most important first, with how long it should take and how many focus sessions that is.
 */
export function tonightPlan({ items, manualDone, estimates, settings, now }) {
  const limit = endOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)).getTime()
  const todo = ranked(current(activeItems(items, settings), now), manualDone, now)
    .filter((item) => item.dueAt && new Date(item.dueAt).getTime() <= limit)
    .map((item) => ({ item, minutes: estimate(item, estimates) }))
  const minutes = todo.reduce((sum, row) => sum + row.minutes, 0)
  return { rows: todo, minutes, sessions: Math.ceil(minutes / settings.focusMinutes) }
}

/** Summarize each course with grades, open/overdue/done counts, and mute state. */
export function courseSummaries(items, courses, manualDone, settings, now) {
  const map = new Map()
  for (const c of courses ?? []) {
    if (!c?.name || isShellCourse(c.name)) continue
    map.set(c.name, {
      id: c.id ?? null,
      name: c.name,
      courseCode: c.courseCode ?? null,
      score: c.hideTotals ? null : (c.score ?? null),
      grade: c.hideTotals ? null : (c.grade ?? null),
      // Canvas's grade is for this grading period (null: the whole course).
      gradingPeriodId: c.gradingPeriodId ?? null,
      // The school doesn't show students a total for this class, so the pages don't either.
      hideTotals: Boolean(c.hideTotals),
      open: 0,
      overdue: 0,
      done: 0,
      muted: Boolean(settings?.mutedCourses?.includes(c.name)),
    })
  }
  for (const item of items ?? []) {
    const name = item.course || 'Personal'
    if (isShellCourse(name)) continue
    if (!map.has(name)) {
      map.set(name, {
        id: null,
        name,
        courseCode: null,
        score: null,
        grade: null,
        gradingPeriodId: null,
        hideTotals: false,
        open: 0,
        overdue: 0,
        done: 0,
        muted: Boolean(settings?.mutedCourses?.includes(name)),
      })
    }
    const row = map.get(name)
    if (isDone(item, manualDone, now)) row.done += 1
    else {
      row.open += 1
      if (groupOf(item, now) === 'Overdue') row.overdue += 1
    }
  }
  return [...map.values()].sort((a, b) => Number(a.muted) - Number(b.muted) || b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name))
}

/** Group open items into a 7-day rolling schedule + Overdue + Later/Unscheduled. */
export function weeklySchedule(items, manualDone, estimates, settings, now) {
  const visible = activeItems(items, settings).filter((i) => !isDone(i, manualDone, now))
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const buckets = new Map()
  const add = (key, label, item, isOverdue = false) => {
    if (!buckets.has(key)) buckets.set(key, { key, label, isOverdue, items: [], minutes: 0 })
    const b = buckets.get(key)
    const mins = estimate(item, estimates)
    b.items.push({ item, minutes: mins })
    b.minutes += mins
  }

  for (const item of visible) {
    if (!item.dueAt) {
      add('no-date', 'No due date', item)
      continue
    }
    const due = new Date(item.dueAt)
    if (item.status === 'missing' || due < now) {
      add('overdue', 'Overdue', item, true)
      continue
    }
    const dayOffset = Math.floor((due.getTime() - startOfToday) / 86_400_000)
    if (dayOffset <= 0) add('day-0', 'Today', item)
    else if (dayOffset === 1) add('day-1', 'Tomorrow', item)
    else if (dayOffset < 7) {
      const label = due.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
      add(`day-${dayOffset}`, label, item)
    } else {
      add('later', 'Later (7+ days)', item)
    }
  }

  const order = ['overdue', 'day-0', 'day-1', 'day-2', 'day-3', 'day-4', 'day-5', 'day-6', 'later', 'no-date']
  return order.filter((k) => buckets.has(k)).map((k) => buckets.get(k))
}
