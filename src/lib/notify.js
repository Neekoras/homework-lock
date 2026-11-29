// Working out which reminders to send now. Pure: the background worker does the sending.

import { blockingItems, dayKey, isDone } from './lock.js'

function when(due, now) {
  const hours = (due - now.getTime()) / 3_600_000
  if (hours < 1) return `in ${Math.max(1, Math.round(hours * 60))} minutes`
  if (hours < 20) return `in ${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'}`
  const date = new Date(due)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return date.getDate() === now.getDate() ? `today at ${time}` : `tomorrow at ${time}`
}

/**
 * @param {{ items: object[], settings: object, manualDone: object, sent: Record<string, number>, now: Date }} input
 * @returns {{ key: string, title: string, message: string, url: string|null }[]} Reminders to show now. `key` goes in `sent`.
 */
export function dueReminders({ items, settings, manualDone, sent, now }) {
  const notify = settings.notify
  if (!notify?.enabled) return []
  const out = []
  const thresholds = [...(notify.hoursBefore ?? [])].sort((a, b) => a - b)

  for (const item of items) {
    if (!item.dueAt || isDone(item, manualDone, now)) continue
    const due = new Date(item.dueAt).getTime()
    const hoursLeft = (due - now.getTime()) / 3_600_000
    if (hoursLeft <= 0) continue
    // The tightest reminder that applies; looser ones are marked sent too, so they don't fire late.
    const hit = thresholds.find((h) => hoursLeft <= h)
    if (hit === undefined) continue
    const key = `${item.id}:${hit}`
    if (sent?.[key]) continue
    out.push({
      key,
      alsoMark: thresholds.filter((h) => h > hit).map((h) => `${item.id}:${h}`),
      title: item.isTest ? `${item.title} is ${when(due, now)}` : `Due ${when(due, now)}: ${item.title}`,
      message: [item.course, item.isTest ? 'Time to review.' : 'Not submitted yet.'].filter(Boolean).join(' · '),
      url: item.url,
    })
  }

  if (notify.dailyAt) {
    const [h, m] = notify.dailyAt.split(':').map(Number)
    const key = `daily:${dayKey(now)}`
    const afterTime = now.getHours() * 60 + now.getMinutes() >= h * 60 + m
    if (afterTime && !sent?.[key]) {
      const today = blockingItems(items, { ...settings, window: 'today' }, manualDone, now)
      if (today.length) {
        const names = today.slice(0, 3).map((i) => i.title).join(', ')
        out.push({
          key,
          alsoMark: [],
          title: `${today.length} thing${today.length === 1 ? '' : 's'} to finish today`,
          message: today.length > 3 ? `${names}, and ${today.length - 3} more` : names,
          url: null,
        })
      }
    }
  }
  return out
}

/**
 * The summary shown when Chrome starts: what's late and what's due in the next two days.
 * @returns {{ title: string, message: string } | null} null when there's nothing to say or it's turned off.
 */
export function openSummary({ items, settings, manualDone, now }) {
  if (!settings.notify?.enabled || !settings.notify?.onOpen) return null
  const soon = now.getTime() + 48 * 3_600_000
  const open = items
    .filter((item) => item.dueAt && !isDone(item, manualDone, now) && new Date(item.dueAt).getTime() <= soon)
    .filter((item) => !(item.isTest && new Date(item.dueAt).getTime() < now.getTime())) // a test that's over isn't news
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
  if (!open.length) return null
  const late = open.filter((item) => new Date(item.dueAt).getTime() < now.getTime()).length
  const names = open.slice(0, 3).map((i) => i.title).join(', ')
  return {
    title: `${open.length} thing${open.length === 1 ? '' : 's'} due soon${late ? `, ${late} late` : ''}`,
    message: open.length > 3 ? `${names}, and ${open.length - 3} more` : names,
  }
}

/** Drop sent-reminder records older than two weeks so storage doesn't grow forever. */
export function pruneSent(sent, now) {
  const cutoff = now.getTime() - 14 * 86_400_000
  return Object.fromEntries(Object.entries(sent ?? {}).filter(([, at]) => at > cutoff))
}

/** Notifications for things a teacher just posted or moved. */
export function freshNotices(events, items, settings) {
  if (!settings.notify?.enabled || !settings.notify?.newItems) return []
  const byId = new Map(items.map((item) => [item.id, item]))
  const fmt = (iso) =>
    iso ? new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'no due date'
  return events
    .map((event) => ({ event, item: byId.get(event.id) }))
    .filter(({ item }) => item)
    .map(({ event, item }) => ({
      key: `${event.kind}:${item.id}:${item.dueAt ?? 'none'}`,
      title: event.kind === 'new' ? `New ${item.isTest ? 'test' : 'assignment'}: ${item.title}` : `Due date changed: ${item.title}`,
      message: [item.course, event.kind === 'new' ? `Due ${fmt(item.dueAt)}` : `Now due ${fmt(item.dueAt)}`].filter(Boolean).join(' · '),
      url: item.url,
    }))
}
