// Deciding whether distracting sites are blocked right now, and why. Pure functions: no Chrome APIs.

export const DEFAULT_SETTINGS = {
  lockEnabled: true,
  // Work due within this window keeps sites blocked: 'today' (until midnight), '24h' or '48h'.
  window: 'today',
  includeOverdue: true,
  includeTests: true,
  // Only lock during these hours (24h clock, local time). null = all day.
  hours: null,
  sites: ['youtube.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com', 'reddit.com', 'twitch.tv', 'netflix.com'],
  // What a blocked site shows while work is due: 'pause' (a wait that doubles each time it's used that day,
  // then the site opens for a few minutes) or 'block' (a wall until the work is done, with limited breaks).
  // Focus time is always a wall.
  blockStyle: 'pause',
  pauseSeconds: 10,
  passMinutes: 5,
  breakMinutes: 10,
  breaksPerDay: 3,
  // A focus session blocks the sites for this long, then gives a break of this long.
  focusMinutes: 25,
  focusBreakMinutes: 5,
  notify: {
    enabled: true,
    // Tell me when a teacher posts something new or moves a due date.
    newItems: true,
    // Remind this many hours before something is due.
    hoursBefore: [24, 2],
    // A summary of today's work at this local time. null = off.
    dailyAt: '16:00',
  },
}

export function withDefaults(settings) {
  const s = settings ?? {}
  return { ...DEFAULT_SETTINGS, ...s, notify: { ...DEFAULT_SETTINGS.notify, ...(s.notify ?? {}) } }
}

export function dayKey(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const endOfDay = (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)

/** Is the item finished, either in Canvas or because the student marked it done? Marks on tests last one day. */
export function isDone(item, manualDone, now) {
  if (item.status === 'done') return true
  const mark = manualDone?.[item.id]
  if (!mark) return false
  return item.isTest ? mark === dayKey(now) : true
}

/** The open items that count toward the lock right now. */
export function blockingItems(items, settings, manualDone, now) {
  const limit =
    settings.window === '48h'
      ? now.getTime() + 48 * 3_600_000
      : settings.window === '24h'
        ? now.getTime() + 24 * 3_600_000
        : endOfDay(now).getTime()
  return items.filter((item) => {
    if (!item.dueAt || isDone(item, manualDone, now)) return false
    if (item.isTest && !settings.includeTests) return false
    const due = new Date(item.dueAt).getTime()
    if (due < now.getTime()) return settings.includeOverdue && !item.isTest // a test that has passed can't be done late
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
 * @returns {{ locked: boolean, reason: 'focus'|'rest'|'off'|'clear'|'outside-hours'|'break'|'locked', blocking: object[], breakUntil: number|null, focusUntil: number|null, restUntil: number|null }}
 */
export function lockState({ items, settings, manualDone, breakState, focus, pass, now }) {
  const t = now.getTime()
  const blocking = blockingItems(items ?? [], settings, manualDone, now)
  const breakUntil = breakState?.until && breakState.until > t ? breakState.until : null
  const focusUntil = focus?.until && focus.until > t ? focus.until : null
  const restUntil = !focusUntil && focus?.breakUntil && focus.breakUntil > t ? focus.breakUntil : null
  let reason = 'locked'
  if (focusUntil) reason = 'focus'
  else if (restUntil) reason = 'rest'
  else if (!settings.lockEnabled) reason = 'off'
  else if (blocking.length === 0) reason = 'clear'
  else if (!withinHours(settings.hours, now)) reason = 'outside-hours'
  else if (breakUntil) reason = 'break'
  // In pause style, waiting out the pause opens the sites for a few minutes.
  const passUntil = settings.blockStyle === 'pause' && pass?.until > t ? pass.until : null
  if (reason === 'locked' && passUntil) reason = 'pass'
  return { locked: reason === 'locked' || reason === 'focus', reason, blocking, breakUntil, focusUntil, restUntil, passUntil }
}

/** The student waited out the pause: open the sites for a few minutes, and count it. */
export function takePass(pass, settings, now, minutes = settings.passMinutes) {
  const today = dayKey(now)
  const count = pass?.day === today ? pass.count : 0
  const length = Math.max(1, Math.min(30, Math.round(minutes) || settings.passMinutes))
  return { day: today, count: count + 1, until: now.getTime() + length * 60_000 }
}

export const MAX_PAUSE_SECONDS = 300

/** How long the next pause lasts: it doubles every time one has been waited out today, up to five minutes. */
export function pauseWait(settings, pass, now) {
  return Math.min(MAX_PAUSE_SECONDS, settings.pauseSeconds * 2 ** Math.min(passesToday(pass, now), 10))
}

/** How many times the pause has been waited out today. */
export function passesToday(pass, now) {
  return pass?.day === dayKey(now) ? pass.count : 0
}

/** A new focus session: sites blocked until `until`, then a break until `breakUntil`. */
export function startFocus(settings, now, minutes = settings.focusMinutes) {
  const length = Math.max(1, Math.min(180, Math.round(minutes)))
  const until = now.getTime() + length * 60_000
  return { startedAt: now.getTime(), minutes: length, until, breakUntil: until + settings.focusBreakMinutes * 60_000 }
}

/** Add a finished session to today's tally. */
export function logFocus(log, focus, now) {
  const today = log?.day === dayKey(now) ? log : { day: dayKey(now), sessions: 0, minutes: 0 }
  return { day: today.day, sessions: today.sessions + 1, minutes: today.minutes + focus.minutes }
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

/** The short reason shown next to a ranked item. */
export function whyImportant(item, now) {
  if (!item.dueAt) return item.points >= 50 ? `Worth ${item.points} pts` : 'No due date'
  const hours = (new Date(item.dueAt).getTime() - now.getTime()) / 3_600_000
  if (hours < 0) return 'Overdue'
  if (hours < 1) return `Due in ${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 12) return `Due in ${Math.round(hours)} h`
  const sameDay = new Date(item.dueAt).getDate() === now.getDate() && hours < 24
  if (sameDay) return 'Due today'
  if (hours < 48 && item.points >= 50) return `Tomorrow · ${item.points} pts`
  if (hours < 48) return 'Due tomorrow'
  if (item.points >= 50) return `Worth ${item.points} pts`
  return `In ${Math.round(hours / 24)} days`
}

/** Open items, most important first. */
/** A test or quiz whose time has passed. Unlike late homework, it can't be done any more. */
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

/** declarativeNetRequest rules that send blocked sites to the extension's own page. */
export function blockRules(sites, locked) {
  if (!locked) return []
  return sites.map((site, i) => ({
    id: i + 1,
    priority: 1,
    action: { type: 'redirect', redirect: { extensionPath: `/src/blocked/blocked.html?site=${encodeURIComponent(site)}` } },
    condition: { requestDomains: [site], resourceTypes: ['main_frame'] },
  }))
}

/** Group items for display: Overdue, Today, Tomorrow, This week, Later, No date. */
export function groupOf(item, now) {
  if (!item.dueAt) return 'No due date'
  const due = new Date(item.dueAt)
  if (item.status === 'missing' || (item.status === 'todo' && due < now)) return 'Overdue'
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Math.floor((due.getTime() - startOfToday) / 86_400_000)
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
  const todo = ranked(current(items, now), manualDone, now)
    .filter((item) => item.dueAt && new Date(item.dueAt).getTime() <= limit)
    .map((item) => ({ item, minutes: estimate(item, estimates) }))
  const minutes = todo.reduce((sum, row) => sum + row.minutes, 0)
  return { rows: todo, minutes, sessions: Math.ceil(minutes / settings.focusMinutes) }
}
