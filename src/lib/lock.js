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
  breakMinutes: 10,
  breaksPerDay: 3,
  notify: {
    enabled: true,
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
 * @returns {{ locked: boolean, reason: 'off'|'clear'|'outside-hours'|'break'|'locked', blocking: object[], breakUntil: number|null }}
 */
export function lockState({ items, settings, manualDone, breakState, now }) {
  const blocking = blockingItems(items ?? [], settings, manualDone, now)
  const breakUntil = breakState?.until && breakState.until > now.getTime() ? breakState.until : null
  let reason = 'locked'
  if (!settings.lockEnabled) reason = 'off'
  else if (blocking.length === 0) reason = 'clear'
  else if (!withinHours(settings.hours, now)) reason = 'outside-hours'
  else if (breakUntil) reason = 'break'
  return { locked: reason === 'locked', reason, blocking, breakUntil }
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
