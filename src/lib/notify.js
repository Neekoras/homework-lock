// Working out which reminders to send now. Pure: the background worker does the sending.

import { blockingItems, dayKey, isDone } from './lock.js'
import { todaysSession } from './study.js'

function when(due, now) {
  const hours = (due - now.getTime()) / 3_600_000
  if (hours < 1) return `in ${Math.max(1, Math.round(hours * 60))} minutes`
  if (hours < 20) return `in ${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'}`
  const date = new Date(due)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((midnight(date) - midnight(now)) / 86_400_000)
  if (days <= 0) return `today at ${time}`
  if (days === 1) return `tomorrow at ${time}`
  return `${date.toLocaleDateString([], days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })} at ${time}`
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
      title: item.isTest ? `${item.title} ${when(due, now).startsWith('in ') ? 'starts' : 'is'} ${when(due, now)}` : `Due ${when(due, now)}: ${item.title}`,
      message: [item.course, item.isTest ? 'Time to review.' : 'Still to hand in.'].filter(Boolean).join(': '),
      url: item.url,
      itemId: item.id,
      kind: 'due',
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
          kind: 'summary',
        })
      }
    }
  }
  return out
}

// With no daily summary to go with, study reminders wait until the afternoon, when school is out.
const STUDY_HOUR = 15

/** Whether study reminders are on: notifications at all, and the study switch (kept at the top of settings). */
const studyRemindersOn = (settings) => Boolean(settings.notify?.enabled) && settings.studyReminders !== false && settings.notify?.studyReminders !== false

/**
 * A reminder for each test whose next study session can be done today and hasn't been: "Study session 2 of 3: Unit 5 test".
 * Sent once a day per guide, with the daily summary when that is on, otherwise at the first check after 3 PM.
 * Nothing for a test that is over, done, ticked as studied today, or no longer listed.
 * `clickUrl` is where clicking the notification goes (the study session); `url` stays the test's Canvas page.
 * @param {{ items: object[], guides: Record<string, object>|undefined, settings: object, manualDone: object, sent: Record<string, number>, now: Date, studyUrl?: (itemId: string) => string }} input
 */
export function studyReminders({ items, guides, settings, manualDone, sent, now, studyUrl = (id) => `src/study/study.html?item=${encodeURIComponent(id)}` }) {
  if (!studyRemindersOn(settings) || !guides) return []
  const [h, m] = settings.notify.dailyAt ? settings.notify.dailyAt.split(':').map(Number) : [STUDY_HOUR, 0]
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return []
  const byId = new Map(items.map((item) => [item.id, item]))
  const out = []
  for (const [itemId, entry] of Object.entries(guides)) {
    const key = `study:${itemId}:${dayKey(now)}`
    const item = byId.get(itemId)
    if (sent?.[key] || !item || !entry?.sessions?.length) continue
    if (isDone(item, manualDone, now) || (item.dueAt && new Date(item.dueAt).getTime() <= now.getTime())) continue
    const today = todaysSession(entry, now)
    if (today.state !== 'ready') continue
    out.push({
      key,
      alsoMark: [],
      title: `Study session ${today.index + 1} of ${entry.sessions.length}: ${item.title}`,
      message: item.course ? `${item.course}: about 10 minutes` : 'About 10 minutes',
      url: item.url ?? null,
      clickUrl: studyUrl(itemId),
      itemId,
      kind: 'study',
    })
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
      message: [item.course, event.kind === 'new' ? `Due ${fmt(item.dueAt)}` : `Now due ${fmt(item.dueAt)}`].filter(Boolean).join(': '),
      url: item.url,
      itemId: item.id,
      kind: event.kind,
    }))
}

// ---- the notification center ----------------------------------------------------

const INBOX_MAX = 30

/**
 * Add notifications that were just shown to the notification center's list, newest first.
 * A newer notification about the same piece of work replaces the older one, and there is
 * only ever one summary.
 */
export function addToInbox(inbox, notices, now) {
  const added = notices.map((n) => ({
    id: n.key,
    kind: n.kind ?? 'due',
    itemId: n.itemId ?? null,
    title: n.title,
    message: n.message,
    url: n.url ?? null,
    ...(n.kind === 'study' ? { studyUrl: n.clickUrl ?? null } : {}),
    at: now.getTime(),
  }))
  const cutoff = now.getTime() - 14 * 86_400_000
  const replaced = (old) => added.some((n) => n.id === old.id || (n.itemId && n.itemId === old.itemId) || (n.kind === 'summary' && old.kind === 'summary'))
  return [...added, ...(inbox ?? []).filter((old) => old.at > cutoff && !replaced(old))].slice(0, INBOX_MAX)
}

/**
 * What the notification center shows. A notification about a piece of work follows that work:
 * its wording is written fresh from the due date, and it goes away once the work is done or gone.
 * A study reminder keeps its own wording, opens the session (`studyUrl`), and only lasts the day it was sent:
 * tomorrow's session has a different number.
 * @returns {{ id: string, kind: string, itemId: string|null, title: string, detail: string, url: string|null, studyUrl?: string|null, late: boolean, isTest: boolean, canTick: boolean }[]}
 */
export function inboxView(inbox, items, manualDone, now) {
  const byId = new Map(items.map((item) => [item.id, item]))
  const out = []
  for (const entry of inbox ?? []) {
    if (!entry.itemId) {
      out.push({ id: entry.id, kind: entry.kind, itemId: null, title: entry.title, detail: entry.message, url: entry.url, late: false, isTest: false, canTick: false })
      continue
    }
    const item = byId.get(entry.itemId)
    if (!item || isDone(item, manualDone, now)) continue
    if (entry.kind === 'study') {
      if (dayKey(new Date(entry.at)) !== dayKey(now)) continue
      out.push({ id: entry.id, kind: 'study', itemId: item.id, title: entry.title, detail: entry.message, url: item.url ?? null, studyUrl: entry.studyUrl ?? null, late: false, isTest: Boolean(item.isTest), canTick: false })
      continue
    }
    const due = item.dueAt ? new Date(item.dueAt).getTime() : null
    const late = due !== null && due < now.getTime()
    const timing = due === null ? 'No due date' : late ? 'Late' : `${item.isTest ? 'Test' : 'Due'} ${when(due, now)}`
    const lead = entry.kind === 'new' ? 'New' : entry.kind === 'moved' ? 'Date changed' : null
    out.push({
      id: entry.id,
      kind: entry.kind,
      itemId: item.id,
      title: item.title,
      // "Due in 3 hours (Bio)", "New: late (Bio)", "New: test Friday at 2:45 PM (Bio)". Only the first letter is
      // lowered, so day and month names and AM/PM keep their capitals.
      detail: `${lead ? `${lead}: ${timing[0].toLowerCase()}${timing.slice(1)}` : timing}${item.course ? ` (${item.course})` : ''}`,
      url: item.url ?? null,
      late,
      isTest: Boolean(item.isTest),
      canTick: !item.url,
    })
  }
  return out
}
