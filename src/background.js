// The service worker: keeps the list of work fresh, turns blocking on and off, and sends reminders.

import { CanvasError, canvasClient, normalizeBaseUrl, studyIds } from './lib/canvas.js'
import {
  blockRules,
  blockingSite,
  enforcedSites,
  dayKey,
  diffItems,
  lockState,
  logFocus,
  pruneFresh,
  recordFocusHistory,
  startFocus,
  takeBreak,
  markDone,
  nextOccurrence,
  activeItems,
  current,
  REPEATS,
  rollTask,
  takePass,
  beginWait,
  hasWaited,
  withDefaults, blockedPageUrl } from './lib/lock.js'
import { addToInbox, dueReminders, freshNotices, pruneSent, openSummary, studyReminders } from './lib/notify.js'
import { canvasHost, pruneGuides, readAll, siteAccess, siteOrigins, viewOf, write } from './lib/store.js'
import { demoGrades, demoRefresh, demoStudyFile, demoStudyGuide, demoStudyMaterial, disconnectPatch, leaveDemo, startDemo } from './lib/demo.js'
import { DEFAULT_MODEL, MODELS } from './lib/study.js'

const REFRESH_MINUTES = 15
const BLOCKED_PAGE = 'src/blocked/blocked.html'
const STUDY_PAGE = 'src/study/study.html'
const studyUrl = (itemId) => chrome.runtime.getURL(`${STUDY_PAGE}?item=${encodeURIComponent(itemId)}`)

// ---- changeovers ------------------------------------------------------------------
//
// Connecting, disconnecting, deleting everything, and starting or leaving the sample each rewrite storage
// wholesale. Anything that read storage before one of them (a refresh waiting on Canvas, say) must not
// write what it worked out afterwards, or deleted work would come back. So every such write goes through
// a `guardedWriter()`, taken before the read: it writes nothing once a changeover has begun or finished.
// Kept in memory on purpose: if Chrome restarts the worker, whatever was waiting to write dies with it.
let epoch = 0
let changing = 0

async function changeover(rewrite) {
  changing++
  try {
    return await rewrite()
  } finally {
    changing--
    epoch++
  }
}

function guardedWriter() {
  const mine = epoch
  return async (patch) => {
    if (changing || mine !== epoch) return false
    await write(patch)
    return true
  }
}

/** Apply a `{ set, remove }` patch. Set comes first, so the key that marks the old state is the last to go. */
async function rewriteStorage({ set, remove }) {
  if (Object.keys(set).length) await write(set)
  if (remove.length) await chrome.storage.local.remove(remove)
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureAlarms()
  if (reason === 'install') {
    await pullSyncedSettingsIfUnset()
    chrome.runtime.openOptionsPage()
  }
  await apply()
})
chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarms()
  await apply() // Restore enforcement and timers before waiting for Canvas.
  await refresh()
  // Chrome has just been opened: say what's due soon, if that's turned on.
  const save = guardedWriter()
  const state = await readAll()
  if (!state.canvas || state.demo) return
  const summary = openSummary({ items: activeItems(current([...state.items, ...state.customTasks], new Date()), state.settings), settings: state.settings, manualDone: state.manualDone, now: new Date() })
  if (!summary) return
  notify(`open:${Date.now()}`, summary.title, summary.message)
  await save({ inbox: addToInbox(state.inbox, [{ key: 'open', kind: 'summary', ...summary }], new Date()) })
})

async function pullSyncedSettingsIfUnset() {
  try {
    const local = await chrome.storage.local.get('settings')
    if (local.settings) return
    const synced = await chrome.storage.sync?.get('settings')
    if (synced?.settings) await write({ settings: withDefaults(synced.settings) })
  } catch {
    // sync unavailable
  }
}

/** Copy the settings to Chrome sync, if that's on. Never while the sample is showing: nothing done there leaves this browser. */
async function pushSyncedSettings(settings) {
  if (!settings?.syncEnabled) return
  try {
    if ((await chrome.storage.local.get('demo')).demo) return
    await chrome.storage.sync?.set({ settings })
  } catch {
    // ignore quota or unavailable sync
  }
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync' || !changes.settings?.newValue) return
  const state = await readAll()
  const incoming = withDefaults(changes.settings.newValue)
  // While the sample is showing, the real settings are the ones put aside in `beforeDemo`: those are the ones to update.
  if (state.demo && state.beforeDemo) {
    if (withDefaults(state.beforeDemo.settings).syncEnabled) await write({ beforeDemo: { ...state.beforeDemo, settings: incoming } })
    return
  }
  if (!state.settings.syncEnabled) return
  if (JSON.stringify(incoming) === JSON.stringify(state.settings)) return
  await write({ settings: incoming })
  await apply()
})

async function ensureAlarms() {
  // "refresh" talks to Canvas; "tick" only re-checks the clock (lock hours, midnight, reminders).
  if (!(await chrome.alarms.get('refresh'))) chrome.alarms.create('refresh', { periodInMinutes: REFRESH_MINUTES })
  if (!(await chrome.alarms.get('tick'))) chrome.alarms.create('tick', { periodInMinutes: 1 })
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'refresh') await refresh()
  else {
    const lock = await apply()
    if (alarm.name !== 'rest-end' && alarm.name !== 'break-end') return
    const state = await readAll()
    const rest = alarm.name === 'rest-end'
    const until = rest ? state.focus?.breakUntil : state.breakState?.until
    if (!until || until > Date.now() || Date.now() - until > 60_000) return
    if (!lock.locked && !rest) return
    const sites = enforcedSites(state.settings.sites, lock.passSite)
    const { allowedCount: count, partialSites } = await siteAccess(sites, canvasHost(state.canvas))
    const message = !lock.locked ? 'Ready for another focus session?'
      : !sites.length ? 'Add sites in Settings to start blocking.'
      : partialSites.length ? 'Blocking only where Chrome allows access. Finish setup on the dashboard.'
      : !count ? 'Allow blocking on the dashboard to block sites.'
      : count < sites.length ? `${count} of ${sites.length} sites blocked. Allow the rest on the dashboard.`
      : 'Sites are blocked again.'
    notify(alarm.name, rest ? 'Break’s over' : 'Pass over', message)
  }
})

/** Fetch work from Canvas and store it. Errors are stored for the UI, never thrown. */
async function refresh() {
  const save = guardedWriter() // taken before the read: see "changeovers" above
  const state = await readAll()
  if (state.demo) {
    // Sample data: nothing is asked of Canvas. The same work is written again with its dates counted from now.
    await save(demoRefresh(new Date()))
    return apply()
  }
  if (!state.canvas) return apply()
  try {
    const client = canvasClient(state.canvas.baseUrl, { token: state.canvas.token })
    const [items, courses] = await Promise.all([client.items(), client.courses()])
    // Anything Canvas lists now that it didn't before is news; so is a due date that moved.
    const { known, events } = diffItems(state.known, items)
    const now = new Date()
    const fresh = pruneFresh(state.fresh, items, now)
    for (const event of events) fresh[event.id] = { kind: event.kind, at: now.getTime(), ...(event.from !== undefined ? { from: event.from } : {}) }
    const notifUrls = { ...(state.notifUrls ?? {}) }
    const notices = freshNotices(events, items, state.settings)
    for (const notice of notices) notifUrls[notice.key] = notice.url
    // Nothing is written, and nobody is told, if the student disconnected or deleted their data while Canvas was answering.
    const saved = await save({ items, courses, known, fresh, notifUrls, inbox: addToInbox(state.inbox, notices, now), fetchedAt: Date.now(), lastError: null })
    if (saved) for (const notice of notices) notify(notice.key, notice.title, notice.message)
    if (saved) await dropOldGuides(save, [...items, ...state.customTasks], now)
  } catch (error) {
    const known = error instanceof CanvasError
    await save({ lastError: { message: known ? error.message : 'Something went wrong reading Canvas.', kind: known ? error.kind : 'server' } })
  }
  return apply()
}

// ---- study guides -------------------------------------------------------------------
//
// The study page writes guides and progress here; the worker itself never talks to Anthropic.
// Every change reads the stored guides and writes them back, so changes run one at a time:
// two at once (an answer saved while a refresh tidies up) would each write over the other.
let studyQueue = Promise.resolve()

/**
 * Change the stored guides with `change(guides) -> guides`. Returning the same object means "nothing to write".
 * `save` is a `guardedWriter()` taken when the request arrived, so a guide can't land after a disconnect or delete.
 */
function changeGuides(save, change) {
  const run = async () => {
    const { studyGuides = {} } = await chrome.storage.local.get('studyGuides')
    const next = change(studyGuides)
    return next === studyGuides ? true : save({ studyGuides: next })
  }
  studyQueue = studyQueue.then(run, run)
  return studyQueue
}

/** Forget guides for tests that were more than two weeks ago. Read afresh, so nothing saved while Canvas was answering is lost. */
const dropOldGuides = (save, items, now) => changeGuides(save, (guides) => pruneGuides(guides, items, now))

/** The stored piece of work with this id (Canvas work or one of the student's own tasks), with the ids needed to read Canvas about it. */
function findItem(state, id) {
  const item = [...state.items, ...state.customTasks].find((i) => i.id === id)
  return item ? { ...item, ...studyIds(item) } : null
}

/**
 * Mark a test as studied today, exactly as ticking its box does. Once a day is enough, and a repeating task
 * is left alone: ticking one of those moves it on to its next date, which a second call would do again.
 */
async function markStudied(id) {
  const state = await readAll()
  const item = [...state.items, ...state.customTasks].find((i) => i.id === id)
  if (!item || item.repeat || state.manualDone[id] === dayKey(new Date())) return
  await handlers['mark-done']({ id, done: true })
}

const modelOf = (aiModel) => (MODELS.some((model) => model.id === aiModel) ? aiModel : DEFAULT_MODEL)

// Updates run one at a time: two at once could both try to add the same block rule and fail.
let queue = Promise.resolve()
function apply(before) {
  const run = async () => {
    if (before) await before()
    return applyNow()
  }
  queue = queue.then(run, run)
  return queue
}

function currentLock(state, items, now) {
  return lockState({
    items,
    settings: state.settings,
    manualDone: state.manualDone,
    breakState: state.breakState,
    focus: state.focus,
    pass: state.pass,
    now,
  })
}

/** Bring Chrome in line with the current state: block rules, the badge, open tabs, reminders. */
async function applyNow() {
  const save = guardedWriter()
  const state = await readAll()
  const now = new Date()
  await reconcileFocus(state, now, save)
  const allItems = [...state.items, ...state.customTasks]
  const lock = currentLock(state, allItems, now)

  // With sample data the lock is only shown, never applied: no site is really blocked.
  const sites = lock.locked && !state.demo ? enforcedSites(state.settings.sites, lock.passSite) : []
  // Chrome may discard one-shot alarms on restart. Restore the original deadline, never extend it.
  for (const [name, until] of [['pass-end', state.pass?.until], ['break-end', state.breakState?.until]]) {
    if (until > now.getTime() && (await chrome.alarms.get(name))?.scheduledTime !== until) {
      await chrome.alarms.create(name, { when: until })
    }
  }
  const { allowedCount, partialSites } = await siteAccess(sites, canvasHost(state.canvas))
  const blocked = allowedCount > 0 || partialSites.length > 0

  const existing = await chrome.declarativeNetRequest.getDynamicRules()
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    // Chrome gates redirects on host access. Stage rules before the prompt so
    // the very first navigation after a grant is covered, even before onAdded.
    addRules: blockRules(state.settings.sites, lock.locked && !state.demo, chrome.runtime.getURL(BLOCKED_PAGE), canvasHost(state.canvas), lock.passSite),
  })

  // The badge shows minutes left while focusing, otherwise how many things are due.
  // With sample data there is no badge: the count would be made-up work, and nothing is blocked.
  const count = lock.blocking.length
  const badge = state.demo ? '' : lock.focusUntil ? `${Math.max(1, Math.ceil((lock.focusUntil - now.getTime()) / 60_000))}m` : state.canvas && count ? String(count) : ''
  await chrome.action.setBadgeText({ text: badge })
  await chrome.action.setBadgeBackgroundColor({ color: blocked ? '#c2410c' : '#52525b' })

  // Tabs already sitting on a blocked site when the lock comes on don't navigate, so move them.
  // `wasLocked` records whether sites were really blocked, so the sample never leaves it saying they were.
  if (sites.length) await redirectOpenTabs(sites, canvasHost(state.canvas), lock.passSite)
  if (state.wasLocked !== blocked) await save({ wasLocked: blocked })

  await sendReminders(state, allItems, now, save)
  return lock
}

// Recheck on grant and revocation even if the logical lock never changed.
chrome.permissions.onAdded?.addListener(() => apply())
chrome.permissions.onRemoved?.addListener(() => apply())

// A new session or a skipped rest can arrive before a delayed alarm.
function changeFocus(change) {
  const save = guardedWriter()
  return apply(async () => {
    const state = await readAll()
    await reconcileFocus(state, new Date(), save, true)
    await change(state, save)
  })
}

// One-shot alarms may disappear on restart. The stored deadline, not the event,
// determines when a session finishes. Runs on the serialized apply queue.
async function reconcileFocus(state, now, save, replacing = false) {
  const { focus } = state
  if (!focus?.until) return
  if (!focus.logged && focus.until <= now.getTime()) {
    const completed = new Date(focus.until)
    const counted = await save({
      focus: { ...focus, logged: true },
      focusLog: logFocus(state.focusLog, focus, completed),
      focusHistory: recordFocusHistory(state.focusHistory, focus, completed),
    })
    if (!replacing && counted && now.getTime() < focus.breakUntil && now.getTime() - focus.until < 60_000) {
      notify('focus-end', 'Focus done', `Nice work. Take a ${state.settings.focusBreakMinutes}-minute break.`)
    }
  }
  if (replacing) return
  for (const [name, when] of [['focus-end', focus.until], ['rest-end', focus.breakUntil]]) {
    if (when > now.getTime() && (await chrome.alarms.get(name))?.scheduledTime !== when) await chrome.alarms.create(name, { when })
  }
}

// A restored page can fire URL and completion events together. Let only one
// check for that document issue a redirect, without serializing different tabs.
const checkingTabs = new Map()

// A Chrome site-access regrant may cover only this scheme and hostname.
// Match patterns omit ports, even when the destination has a non-default port.
const canRedirect = ({ protocol, hostname }) => chrome.permissions.contains({ origins: [`${protocol}//${hostname}/*`] })

// A request admitted during a break may commit after the expiry scan. Chrome only
// exposes URL changes for granted hosts. Don't replace a newer navigation.
chrome.tabs.onUpdated.addListener(async (id, change, tabInfo) => {
  // A restored document can keep its URL. Only use Chrome's visible URL on those transitions.
  const restored = change.discarded === false || change.status === 'complete'
  const url = change.url ?? (restored ? tabInfo?.url : null)
  if (!url || !/^https?:\/\//i.test(url)) return
  const destination = new URL(url)
  const host = destination.hostname
  const { settings, canvas } = await chrome.storage.local.get(['settings', 'canvas'])
  if (!blockingSite(withDefaults(settings).sites, host, canvasHost(canvas))) return
  const state = await readAll()
  if (state.demo) return
  if (!(await canRedirect(destination)) || checkingTabs.get(id) === url) return
  checkingTabs.set(id, url)
  try {
    const tab = await chrome.tabs.get(id)
    if (tab.pendingUrl || tab.url !== url) return
    const lock = currentLock(state, [...state.items, ...state.customTasks], new Date())
    const site = lock.locked && blockingSite(state.settings.sites, host, canvasHost(state.canvas), lock.passSite)
    if (site) await chrome.tabs.update(id, { url: blockedPageUrl(chrome.runtime.getURL(BLOCKED_PAGE), site, url) })
  } catch {
    // Closed or replaced while the permission check was pending.
  } finally {
    if (checkingTabs.get(id) === url) checkingTabs.delete(id)
  }
})

async function redirectOpenTabs(sites, school, passSite) {
  let tabs = []
  try {
    tabs = await chrome.tabs.query({ url: siteOrigins(sites) })
  } catch {
    return // no permission for those sites yet
  }
  for (const tab of tabs) {
    if (tab.id == null || !tab.url || tab.pendingUrl) continue
    const destination = new URL(tab.url)
    const site = blockingSite(sites, destination.hostname, school, passSite)
    if (site && await canRedirect(destination)) {
      try {
        await chrome.tabs.update(tab.id, { url: blockedPageUrl(chrome.runtime.getURL(BLOCKED_PAGE), site, tab.url) })
      } catch {
        // The tab may have closed since the query.
      }
    }
  }
}

async function sendReminders(state, allItems, now, save) {
  if (!state.canvas || state.demo) return
  const reminders = [
    ...dueReminders({ items: allItems, settings: state.settings, manualDone: state.manualDone, sent: state.sent ?? {}, now }),
    // A study session due today: the click opens the session itself, not Canvas.
    ...studyReminders({ items: allItems, guides: state.studyGuides, settings: state.settings, manualDone: state.manualDone, sent: state.sent ?? {}, now, studyUrl }),
  ]
  if (!reminders.length) return
  const sent = pruneSent(state.sent, now)
  const notifUrls = { ...(state.notifUrls ?? {}) }
  for (const reminder of reminders) {
    sent[reminder.key] = now.getTime()
    for (const key of reminder.alsoMark) sent[key] = now.getTime()
    notifUrls[reminder.key] = reminder.clickUrl ?? reminder.url
  }
  // Recorded first, then shown: a reminder about work that has just been deleted is never sent.
  if (!(await save({ sent, notifUrls, inbox: addToInbox(state.inbox, reminders, now) }))) return
  for (const reminder of reminders) notify(reminder.key, reminder.title, reminder.message)
}

/**
 * Show a notification. Where a click on it goes is recorded by the caller, in `notifUrls`.
 * With sample data nothing is sent, except the test notification the student asks for (`evenInDemo`).
 */
async function notify(id, title, message, { evenInDemo = false } = {}) {
  try {
    if (!evenInDemo && (await chrome.storage.local.get('demo')).demo) return { ok: false, error: 'Reminders are off while you look at sample data.' }
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/128.png'),
      title,
      message: message || ' ',
      priority: 2,
    })
    return { ok: true }
  } catch (error) {
    console.warn('Homework Lock could not show a notification:', error)
    return { ok: false, error: String(error?.message ?? error) }
  }
}

chrome.notifications.onClicked.addListener(async (id) => {
  const { notifUrls } = await chrome.storage.local.get('notifUrls')
  const url = notifUrls?.[id]
  if (url) chrome.tabs.create({ url })
  else chrome.runtime.openOptionsPage()
  chrome.notifications.clear(id)
})

/**
 * If the sample data is on, put storage back to what it held before (see `leaveDemo`) and drop the sample's timers.
 * Only call inside a `changeover`.
 */
async function clearDemo() {
  const raw = await chrome.storage.local.get(null)
  if (!raw.demo) return
  await rewriteStorage(leaveDemo(raw))
  for (const name of ['focus-end', 'rest-end', 'break-end', 'pass-end']) await chrome.alarms.clear(name)
  // A real focus session from before the sample gets its timers back. One that ended meanwhile is counted straight away.
  const { focus } = await chrome.storage.local.get('focus')
  if (!focus || focus.logged || !focus.until) return
  chrome.alarms.create('focus-end', { when: focus.until })
  if (focus.breakUntil > Date.now()) chrome.alarms.create('rest-end', { when: focus.breakUntil })
}

// ---- messages from the popup, dashboard and blocked page ----------------------

// Two walls can finish their countdown before either sees the storage change.
let pendingBreak
async function startBreak() {
  const state = await readAll()
  const view = viewOf(state)
  if (view.lock.reason !== 'locked' || state.settings.blockStyle !== 'block') return view
  const next = takeBreak(state.breakState, state.settings, new Date())
  if (!next) return { ...view, error: 'No breaks left today.' }
  await write({ breakState: next })
  await apply()
  return viewOf(await readAll())
}

const handlers = {
  async 'get-state'() {
    return viewOf(await readAll())
  },

  /** Check the address works with the browser's Canvas session (or a token), then save it. */
  async connect({ url, token }) {
    const baseUrl = normalizeBaseUrl(url)
    const profile = await canvasClient(baseUrl, { token: token || undefined }).profile()
    await changeover(async () => {
      await clearDemo() // nothing from the sample may follow the student into their real account
      await write({ canvas: { baseUrl, ...profile, ...(token ? { token } : {}) }, lastError: null })
    })
    await refresh()
    return viewOf(await readAll())
  },

  /** Fill storage with the sample student's work and grades. Never replaces a real connection. */
  async 'start-demo'() {
    await changeover(async () => {
      const raw = await chrome.storage.local.get(null)
      // One write: the copy of what was there before and the sample go in together, or not at all.
      if (!raw.canvas || raw.demo) await write(startDemo(raw, new Date()))
    })
    await apply()
    return viewOf(await readAll())
  },

  /** Leave the sample: storage goes back to what it held before, and the connect screen comes back. */
  async 'leave-demo'() {
    await changeover(clearDemo)
    await apply()
    return viewOf(await readAll())
  },

  /** Remove everything that came from Canvas; keep the student's own tasks, focus totals, settings and grade choices (see `disconnectPatch`). */
  async disconnect() {
    let settings = null
    await changeover(async () => {
      await clearDemo()
      const patch = disconnectPatch(await chrome.storage.local.get(null))
      await rewriteStorage(patch)
      settings = patch.set.settings
    })
    // The names of hidden Canvas classes leave the synced copy too.
    if (settings) await pushSyncedSettings(withDefaults(settings))
    await apply()
    return viewOf(await readAll())
  },

  /** Delete everything Homework Lock has kept: this browser's copy, the synced settings, and the site access Chrome gave it. */
  async 'erase-all'() {
    await changeover(async () => {
      await chrome.storage.local.clear() // the copy put aside by the sample (`beforeDemo`) goes with everything else
      try {
        await chrome.storage.sync?.remove('settings')
      } catch {
        // sync unavailable
      }
    })
    // Ask Chrome to take back access to Canvas and the blocked sites. Chrome asks again if the student reconnects.
    try {
      const { origins = [] } = await chrome.permissions.getAll()
      if (origins.length) await chrome.permissions.remove({ origins })
    } catch {
      // nothing to hand back
    }
    for (const id of Object.keys(await chrome.notifications.getAll())) chrome.notifications.clear(id)
    // Drop the one-off timers (focus, break, pass), then put back the two that keep the clock checked.
    await chrome.alarms.clearAll()
    await ensureAlarms()
    // With nothing stored, nothing is due, so this takes the block rules and the badge away.
    await apply()
    return viewOf(await readAll())
  },

  /** Ask Canvas again unless it was asked in the last half minute. Pages call this when they open. */
  async 'refresh-if-stale'() {
    const { fetchedAt = 0 } = await chrome.storage.local.get('fetchedAt')
    if (Date.now() - fetchedAt > 30_000) await refresh()
    return viewOf(await readAll())
  },

  async refresh() {
    await refresh()
    return viewOf(await readAll())
  },

  // Adjacent time controls can still belong to the same render. Merge each
  // edit with the latest schedule, not with the snapshot behind that control.
  async 'edit-schedule'({ patch, day }) {
    const save = guardedWriter()
    await apply(async () => {
      const { settings } = await readAll()
      const schedule = { ...settings.schedule, ...patch }
      if (day != null) {
        const days = new Set(schedule.days)
        if (days.has(day)) days.delete(day)
        else days.add(day)
        schedule.days = [...days].sort()
      }
      const next = { ...settings, schedule }
      if (await save({ settings: next })) await pushSyncedSettings(next)
    })
    return viewOf(await readAll())
  },

  async 'save-settings'({ settings }) {
    const next = withDefaults(settings)
    await write({ settings: next })
    await pushSyncedSettings(next)
    await apply()
    return viewOf(await readAll())
  },

  async 'toggle-mute-course'({ course }) {
    const state = await readAll()
    const current = state.settings.mutedCourses ?? []
    const mutedCourses = current.includes(course) ? current.filter((c) => c !== course) : [...current, course]
    const next = { ...state.settings, mutedCourses }
    await write({ settings: next })
    await pushSyncedSettings(next)
    await apply()
    return viewOf(await readAll())
  },

  async 'add-task'({ title, course, dueAt, isTest, estimateMinutes, repeat, repeatDays }) {
    const cleanTitle = (title ?? '').trim()
    if (!cleanTitle) return { ...(viewOf(await readAll())), error: 'Enter a task title.' }
    const repeats = REPEATS[repeat] ? repeat : null
    if (repeats && !dueAt) return { ...(viewOf(await readAll())), error: 'A repeating task needs a first date and time.' }
    const days = repeats === 'custom' ? [...new Set((repeatDays ?? []).map(Number).filter((d) => d >= 0 && d <= 6))].sort() : null
    if (repeats === 'custom' && !days.length) return { ...(viewOf(await readAll())), error: 'Pick at least one day.' }
    // If the first date isn't one of the picked days, start on the next one that is.
    if (days && !days.includes(new Date(dueAt).getDay())) dueAt = nextOccurrence(dueAt, 'custom', new Date(dueAt), days)
    const state = await readAll()
    const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const task = {
      id,
      title: cleanTitle,
      type: 'custom',
      typeLabel: isTest ? 'Study' : 'Task',
      isTest: Boolean(isTest),
      isCustom: true,
      course: (course ?? '').trim() || 'Personal',
      dueAt: dueAt || null,
      repeat: repeats,
      repeatDays: days,
      points: null,
      url: null,
      status: 'todo',
    }
    const estimates = { ...(state.estimates ?? {}) }
    if (estimateMinutes && Number(estimateMinutes) >= 5) estimates[id] = Math.round(Number(estimateMinutes))
    await write({ customTasks: [...state.customTasks, task], estimates })
    await apply()
    return viewOf(await readAll())
  },

  async 'delete-task'({ id }) {
    const state = await readAll()
    const customTasks = state.customTasks.filter((t) => t.id !== id)
    const manualDone = { ...state.manualDone }
    delete manualDone[id]
    await write({ customTasks, manualDone })
    await apply()
    return viewOf(await readAll())
  },

  /** Tick something off by hand: paper homework, or "I studied" for a test (which lasts the day). */
  async 'mark-done'({ id, done }) {
    const { manualDone = {}, customTasks = [] } = await chrome.storage.local.get(['manualDone', 'customTasks'])
    // A repeating task doesn't stay done: ticking it moves it to the next time it comes round.
    const rolled = done ? rollTask(customTasks, id, new Date()) : null
    if (rolled) {
      await write({ customTasks: rolled })
      await apply()
      return viewOf(await readAll())
    }
    const state = await readAll()
    const item = [...state.items, ...state.customTasks].find((i) => i.id === id) ?? { id, status: 'todo' }
    await write(markDone(manualDone, state.doneAt, item, done, new Date()))
    await apply()
    return viewOf(await readAll())
  },

  'take-break'() {
    pendingBreak ??= startBreak().finally(() => { pendingBreak = null })
    return pendingBreak
  },

  /** The pause screen has opened: note when the wait began, so `take-pass` can check it was waited out. */
  async 'begin-wait'() {
    const state = await readAll()
    const next = beginWait(state.pass, state.settings, new Date())
    if (next !== state.pass) await write({ pass: next })
    return viewOf(await readAll())
  },

  /** One timed exception at a time. A stale page cannot grant a broader pass. */
  async 'take-pass'({ minutes, site, host } = {}) {
    const state = await readAll()
    const view = viewOf(state)
    if (typeof host !== 'string' || !site || blockingSite(state.settings.sites, host, canvasHost(state.canvas)) !== site) return view
    if (!(view.lock.reason === 'schedule' || (view.lock.reason === 'locked' && state.settings.blockStyle === 'pause'))) return view
    const now = new Date()
    if (!hasWaited(state.pass, state.settings, now)) return { ...viewOf(state), error: 'Wait out the pause first.' }
    const next = takePass(state.pass, state.settings, now, minutes)
    await write({ pass: { ...next, site } })
    await apply()
    return viewOf(await readAll())
  },

  /** How long the student thinks something will take. Only kept for work that still exists. */
  async 'set-estimate'({ id, minutes }) {
    const state = await readAll()
    const ids = new Set([...state.items, ...state.customTasks].map((i) => i.id))
    const estimates = Object.fromEntries(Object.entries(state.estimates ?? {}).filter(([key]) => ids.has(key)))
    const value = Math.round(Number(minutes))
    if (ids.has(id) && value >= 5 && value <= 600) estimates[id] = value
    await write({ estimates })
    return viewOf(await readAll())
  },

  async 'end-break'() {
    const state = await readAll()
    if (state.breakState) await write({ breakState: { ...state.breakState, until: 0 } })
    await apply()
    return viewOf(await readAll())
  },

  /** Block the sites for a set time, whatever is or isn't due, then give a break. */
  async 'start-focus'({ minutes, taskId, taskTitle }) {
    await changeFocus(async (state, save) => {
      const focus = startFocus(state.settings, new Date(), minutes || state.settings.focusMinutes, taskTitle ? { id: taskId, title: taskTitle } : null)
      await save({ focus })
    })
    return viewOf(await readAll())
  },

  /** Stop a focus session early (no break is earned), or skip the rest of the break after one. */
  async 'end-focus'({ deadline, restUntil } = {}) {
    await changeFocus(async (state, save) => {
      if (restUntil != null && state.focus?.breakUntil !== restUntil) return
      if (deadline != null && state.focus?.until !== deadline) return
      if (!state.focus) return
      const stopped = { ...state.focus, until: 0, breakUntil: 0, logged: true }
      if (!(await save({ focus: stopped }))) return
      await chrome.alarms.clear('focus-end')
      await chrome.alarms.clear('rest-end')
    })
    return viewOf(await readAll())
  },

  /** The student has seen what was posted: clear the "New" marks. */
  async 'clear-fresh'() {
    await write({ fresh: {} })
    return viewOf(await readAll())
  },

  /** One course's categories and scores, for the Grades tab. Kept for ten minutes so flicking between courses is instant. */
  async 'course-grades'({ id, force }) {
    const save = guardedWriter()
    const { canvas, gradeData = {}, courses = [], demo } = await chrome.storage.local.get(['canvas', 'gradeData', 'courses', 'demo'])
    if (demo) {
      const sample = demoGrades(id, new Date())
      return sample ? { grades: { ...sample, at: Date.now() } } : { error: 'That class isn’t in the sample data.' }
    }
    if (!canvas) return { error: 'Connect Canvas first.' }
    const kept = gradeData[id]
    if (kept && !force && Date.now() - kept.at < 10 * 60_000) return { grades: kept }
    // Match the grade on the course list: only the current grading period's work, when the school uses grading periods.
    const gradingPeriodId = courses.find((course) => String(course.id) === String(id))?.gradingPeriodId ?? undefined
    const data = { ...(await canvasClient(canvas.baseUrl, { token: canvas.token }).grades(id, { gradingPeriodId })), at: Date.now() }
    await save({ gradeData: { ...gradeData, [id]: data } })
    return { grades: data }
  },

  // ---- study guides ----
  //
  // A study message that fails answers `{ error, kind }`. The page shows its own words for each kind
  // (the `error` text is only for reading logs), so every failure has one:
  //   'gone'    the test is no longer on the student's list and no saved guide holds a copy of it;
  //             waiting won't bring it back (study-material)
  //   'sample'  the sample is on and this piece of work has no sample guide (study-material)
  //   'bad'     the message itself was malformed: no id, no guide, no progress (study-material,
  //             study-save, study-progress, study-delete)
  //   'login'   Canvas isn't connected, or the student is logged out of it (study-material)
  //   'busy'    Canvas is throttling; trying again in a minute helps (study-material)
  //   'network' Canvas couldn't be reached (study-material)
  //   'permission' Chrome hasn't given access to the file store a PDF comes from (study-file)
  //   'too-big' a PDF over 10 MB; 'not-pdf' a file that isn't one (study-file)
  //   'unavailable' Canvas won't share that file, or keeps it somewhere Homework Lock doesn't read (study-file)
  //   'address', 'server'  Canvas answered with something that isn't Canvas, or with an error of
  //             its own (study-material; rare, and passed on from CanvasError as they are)
  // study-get never fails: a test that isn't there comes back as `item: null`. An error thrown by
  // anything other than Canvas has no kind.

  /** Everything the study page needs to open a test: the test, its saved guide if there is one, and the student's key and model. */
  async 'study-get'({ itemId }) {
    const state = await readAll()
    const saved = state.studyGuides?.[itemId] ?? null
    // In the sample each test comes with a guide already written, so no key is needed and Claude is never asked.
    const entry = saved ?? (state.demo ? demoStudyGuide(itemId, new Date()) : null)
    // A test Canvas no longer lists can still be opened from the copy saved with its guide.
    const item = findItem(state, itemId) ?? saved?.item ?? null
    return { item, entry, aiKey: state.aiKey ?? '', model: modelOf(state.aiModel), demo: Boolean(state.demo) }
  },

  /** What Canvas has about a test and the lessons before it, for writing its guide. Read fresh each time and not kept. */
  async 'study-material'({ itemId }) {
    if (typeof itemId !== 'string' || !itemId) return { error: 'That test couldn’t be read.', kind: 'bad' }
    const state = await readAll()
    const nothing = { sources: [], skipped: [], files: [] }
    if (state.demo) {
      // The student's own tasks stay on the list in the sample, and Canvas has nothing about them there either.
      if (state.customTasks.some((task) => task.id === itemId)) return nothing
      return demoStudyMaterial(itemId, new Date()) ?? { error: 'That test isn’t in the sample data.', kind: 'sample' }
    }
    // A test Canvas has stopped listing can still have its guide remade, from the copy saved with the guide.
    const item = findItem(state, itemId) ?? state.studyGuides?.[itemId]?.item ?? null
    if (!item) return { error: 'That test isn’t on your list any more.', kind: 'gone' }
    // The student's own task, or an event with no class: Canvas has nothing to read about it.
    if (!/^\d+$/.test(String(item.courseId ?? ''))) return nothing
    if (!state.canvas) return { error: 'Connect Canvas first.', kind: 'login' }
    return canvasClient(state.canvas.baseUrl, { token: state.canvas.token }).studyMaterial(item.courseId, item)
  },

  /**
   * One PDF from the test's class, picked by the student from `files`, to send with the guide: `{ name, mediaType, data, size }`
   * with the bytes as base64. Read fresh each time and never kept.
   */
  async 'study-file'({ itemId, fileId }) {
    if (typeof itemId !== 'string' || !itemId || !/^[\w-]+$/.test(String(fileId ?? ''))) return { error: 'That file couldn’t be read.', kind: 'bad' }
    const state = await readAll()
    if (state.demo) return demoStudyFile(itemId, fileId) ?? { error: 'That file isn’t in the sample data.', kind: 'sample' }
    const item = findItem(state, itemId) ?? state.studyGuides?.[itemId]?.item ?? null
    if (!item) return { error: 'That test isn’t on your list any more.', kind: 'gone' }
    if (!/^\d+$/.test(String(item.courseId ?? ''))) return { error: 'That file couldn’t be read.', kind: 'bad' }
    if (!state.canvas) return { error: 'Connect Canvas first.', kind: 'login' }
    const hasOrigins = (origins) => chrome.permissions.contains({ origins })
    try {
      return await canvasClient(state.canvas.baseUrl, { token: state.canvas.token }).studyFile(item.courseId, fileId, { hasOrigins })
    } catch (error) {
      return { error: error instanceof CanvasError ? error.message : 'That file couldn’t be read.', kind: error instanceof CanvasError ? error.kind : 'network' }
    }
  },

  /** Keep a guide the study page has just made. It replaces any older guide for the same test, progress and all. */
  async 'study-save'({ itemId, entry }) {
    const save = guardedWriter()
    if (typeof itemId !== 'string' || !itemId || !entry?.guide) return { error: 'That study guide couldn’t be saved.', kind: 'bad' }
    const listed = findItem(await readAll(), itemId)
    const kept = (item) => ({
      ...entry,
      // Only what each source was is kept ("Built from"), never its text.
      sources: (Array.isArray(entry.sources) ? entry.sources : []).map(({ kind, title }) => ({ kind, title })),
      // A copy of the test, so the guide can be opened and later tidied away once Canvas stops listing it.
      ...(item ? { item } : {}),
    })
    // A guide remade after Canvas stopped listing the test keeps the copy the old guide had.
    return { ok: await changeGuides(save, (guides) => ({ ...guides, [itemId]: kept(listed ?? guides[itemId]?.item ?? null) })) }
  },

  /** Keep how the student is doing on a guide. Finishing a session also ticks the test as studied today. */
  async 'study-progress'({ itemId, progress, studiedToday }) {
    const save = guardedWriter()
    if (typeof itemId !== 'string' || !itemId || !progress || typeof progress !== 'object') return { error: 'That progress couldn’t be saved.', kind: 'bad' }
    // In the sample a ready-made guide is only stored once there is progress to keep with it.
    const { demo } = await chrome.storage.local.get('demo')
    const fallback = demo ? demoStudyGuide(itemId, new Date()) : null
    const ok = await changeGuides(save, (guides) => {
      const entry = guides[itemId] ?? fallback
      return entry ? { ...guides, [itemId]: { ...entry, progress } } : guides
    })
    if (studiedToday && ok) await markStudied(itemId)
    return { ok }
  },

  async 'study-delete'({ itemId }) {
    const save = guardedWriter()
    if (typeof itemId !== 'string' || !itemId) return { error: 'That study guide couldn’t be deleted.', kind: 'bad' }
    const ok = await changeGuides(save, (guides) => {
      if (!(itemId in guides)) return guides
      const { [itemId]: gone, ...rest } = guides
      return rest
    })
    return { ok }
  },

  /** The student's Anthropic key and which model writes guides. Kept in this browser only; an empty key removes it. */
  async 'ai-settings'({ aiKey, aiModel }) {
    const save = guardedWriter() // a key saved while everything is being deleted must not outlive the delete
    const set = {}
    const remove = []
    if (typeof aiKey === 'string') {
      if (aiKey.trim()) set.aiKey = aiKey.trim()
      else remove.push('aiKey')
    }
    if (MODELS.some((model) => model.id === aiModel)) set.aiModel = aiModel
    const { demo, beforeDemo } = await chrome.storage.local.get(['demo', 'beforeDemo'])
    // The key is the student's own, not part of the sample: it is also changed in the copy that leaving the sample puts back.
    if (demo && beforeDemo) {
      set.beforeDemo = { ...beforeDemo, ...set }
      for (const key of remove) delete set.beforeDemo[key]
    }
    const ok = Object.keys(set).length ? await save(set) : true
    if (ok && remove.length) await chrome.storage.local.remove(remove)
    const now = await chrome.storage.local.get(['aiKey', 'aiModel'])
    return { ok, hasKey: Boolean(now.aiKey), model: modelOf(now.aiModel) }
  },

  /** Levels, credits, what-ifs and targets the student set on the Grades tab. */
  async 'save-grade-prefs'({ course, patch }) {
    const { gradePrefs = {} } = await chrome.storage.local.get('gradePrefs')
    await write({ gradePrefs: { ...gradePrefs, [course]: { ...gradePrefs[course], ...patch } } })
    return viewOf(await readAll())
  },

  /** Take one notification out of the notification center, or all of them. */
  async 'dismiss-notice'({ id }) {
    const { inbox = [] } = await chrome.storage.local.get('inbox')
    await write({ inbox: inbox.filter((entry) => entry.id !== id) })
    return viewOf(await readAll())
  },

  async 'clear-notices'() {
    await write({ inbox: [] })
    return viewOf(await readAll())
  },

  async 'test-notification'() {
    // Report what Chrome said, so the settings page can explain a notification that never shows up.
    const result = await notify(`test:${Date.now()}`, 'Reminders are working', 'This is what a Homework Lock reminder looks like.', { evenInDemo: true })
    const level = await chrome.notifications.getPermissionLevel()
    return { ...viewOf(await readAll()), notifyTest: { ...result, level } }
  },
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers[message?.type]
  if (!handler) return false
  handler(message)
    .then(sendResponse)
    .catch((error) => sendResponse({ error: error instanceof CanvasError ? error.message : 'Something went wrong. Try again.', kind: error?.kind }))
  return true // the response is sent asynchronously
})
