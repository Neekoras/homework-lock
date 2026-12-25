// The worker's side of study guides, run against a stand-in for Chrome and the fake Canvas from dev/.

import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { startMockCanvas } from '../dev/mock-canvas.mjs'
import { canvasClient } from '../src/lib/canvas.js'
import { demoItems } from '../src/lib/demo.js'
import { dayKey } from '../src/lib/lock.js'
import { pruneGuides } from '../src/lib/store.js'
import { DEFAULT_MODEL } from '../src/lib/study.js'

const DAY = 86_400_000
const PORT = 19417
const CANVAS = `http://localhost:${PORT}`

// ---- a stand-in for the parts of Chrome the worker uses --------------------------------

let stored = {}
const copy = (value) => structuredClone(value)
const pick = (keys) => {
  if (keys == null) return copy(stored)
  const wanted = typeof keys === 'string' ? [keys] : keys
  return copy(Object.fromEntries(wanted.filter((key) => key in stored).map((key) => [key, stored[key]])))
}
const listener = () => ({ addListener() {} })
let onAlarm, onStartup, onAdded, onRemoved, onUpdated
let onMessage
let onClicked
const logged = []
for (const level of ['log', 'info', 'warn', 'error', 'debug']) console[level] = (...args) => logged.push(args.map(String).join(' '))

globalThis.chrome = {
  runtime: { onInstalled: listener(), onStartup: { addListener: (fn) => (onStartup = fn) }, onMessage: { addListener: (fn) => (onMessage = fn) }, getURL: (path) => `chrome-extension://test/${path}`, openOptionsPage() {} },
  storage: {
    local: {
      get: async (keys) => pick(keys),
      set: async (patch) => void Object.assign(stored, copy(patch)),
      remove: async (keys) => void [keys].flat().forEach((key) => delete stored[key]),
      clear: async () => void (stored = {}),
    },
    sync: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    onChanged: listener(),
  },
  alarms: { get: async () => null, create() {}, clear: async () => true, clearAll: async () => true, onAlarm: { addListener: (fn) => (onAlarm = fn) } },
  notifications: { create: async () => {}, clear() {}, getAll: async () => ({}), getPermissionLevel: async () => 'granted', onClicked: { addListener: (fn) => (onClicked = fn) } },
  declarativeNetRequest: { getDynamicRules: async () => [], updateDynamicRules: async () => {} },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  tabs: { query: async () => [], get() {}, update() {}, create() {}, onUpdated: { addListener: fn => (onUpdated = fn) } },
  permissions: {
    onAdded: { addListener: (fn) => (onAdded = fn) },
    onRemoved: { addListener: (fn) => (onRemoved = fn) },
    getAll: async () => ({ origins: [] }), remove: async () => true, contains: async () => true },
}

// The fake Canvas wants its session cookie, as a browser would send it.
const realFetch = globalThis.fetch
const withSession = (url, init = {}) => realFetch(url, { ...init, headers: { ...init.headers, Cookie: 'canvas_session=1' } })
globalThis.fetch = withSession

const mock = await startMockCanvas(PORT)
after(() => mock.close())
await import('../src/background.js')

/** Send the worker a message, as a page does. */
const send = (type, payload = {}) => new Promise((resolve) => onMessage({ type, ...payload }, {}, resolve))

const KEY = 'not-a-real-key-0000'
const guide = () => ({ basis: 'material', topics: ['Trig'], terms: [], questions: [{ id: 'q1', topic: 'Trig', kind: 'recall', prompt: 'p', options: [], answer: 'a', explanation: 'e', basedOn: '' }] })
const entryOf = (extra = {}) => ({
  guide: guide(), sessions: [], madeAt: new Date().toISOString(), model: DEFAULT_MODEL,
  sources: [{ kind: 'test', title: 'Unit 5 test', text: 'the text is not kept' }], skipped: [], usedNotes: false, progress: { answers: {}, sessionsDone: {} }, ...extra,
})

/** A student connected to the fake Canvas, with its work fetched. */
async function connected() {
  stored = {}
  await send('connect', { url: CANVAS })
  assert.equal(stored.lastError, null)
  return stored.items.find((item) => item.title === 'Unit 5 test')
}

// ---- reading the fake Canvas ------------------------------------------------------------

test('the fake Canvas answers what a study guide asks: the test, its module, an announcement and the syllabus', async () => {
  const item = { id: 'assignment-6', type: 'assignment', title: 'Unit 5 test', dueAt: new Date(Date.now() + 4 * DAY).toISOString(), courseId: 11, plannableId: 6 }
  const { sources, skipped } = await canvasClient(CANVAS, { fetch: withSession }).studyMaterial(11, item)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.map((s) => [s.kind, s.title]), [
    ['test', 'Unit 5 test'],
    ['assignment', 'Problem set 6: Trig identities'],
    ['page', '5.2 Graphing sine and cosine'],
    ['page', '5.1 The unit circle'],
    ['page', 'Files in this unit'],
    ['announcement', 'Unit 5 test: what to review'],
    ['syllabus', 'Syllabus'],
  ])
  assert.match(sources[0].text, /^Covers sections 5\.1 to 5\.4/)
  assert.match(sources[3].text, /π\/6: \(√3\/2, 1\/2\)/)
  // The unit's PDF can be picked; its slides are only named.
  const { files } = await canvasClient(CANVAS, { fetch: withSession }).studyMaterial(11, item)
  assert.deepEqual(files.map(({ id, name }) => [id, name]), [['77', 'Unit 5 formula sheet.pdf']])
  assert.match(sources.find((s) => s.title === 'Files in this unit').text, /Unit 5 slides\.pptx/)
  assert.equal(sources.at(-1).text, 'Unit 5: Trigonometric functions. The unit circle, graphs of sine and cosine, identities, equations.')
  // A quiz the fake Canvas knows nothing more about: not an error, just nothing to go on but the news and syllabus.
  const quiz = { id: 'quiz-2', type: 'quiz', title: 'Quiz 3: Neural network structure', dueAt: item.dueAt, courseId: 11, plannableId: 2 }
  const thin = await canvasClient(CANVAS, { fetch: withSession }).studyMaterial(11, quiz)
  assert.deepEqual(thin.skipped, ['test'])
  // Logged out, it says so.
  await assert.rejects(canvasClient(CANVAS, { fetch: realFetch }).studyMaterial(11, item), (e) => e.kind === 'login')
})

// ---- the worker's messages ----------------------------------------------------------------

test('study-get: the test with its ids, no guide yet, the key and the model', async () => {
  const item = await connected()
  assert.equal(item.courseId, 11)
  assert.equal(item.plannableId, 6)
  assert.deepEqual(await send('study-get', { itemId: item.id }), { item, entry: null, aiKey: '', model: DEFAULT_MODEL, demo: false })
  assert.deepEqual(await send('study-get', { itemId: 'assignment-nope' }), { item: null, entry: null, aiKey: '', model: DEFAULT_MODEL, demo: false })

  // Work stored before the ids were kept gets them from its link; the student's own tasks can be tests too.
  const { courseId, plannableId, ...old } = item
  stored.items = stored.items.map((i) => (i.id === item.id ? old : i))
  stored.customTasks = [{ id: 'custom-1', title: 'Study for the SAT', type: 'custom', isTest: true, isCustom: true, course: 'Personal', dueAt: null, url: null, status: 'todo' }]
  assert.deepEqual((await send('study-get', { itemId: item.id })).item, { ...old, courseId: 11, plannableId: '6' })
  assert.equal((await send('study-get', { itemId: 'custom-1' })).item.courseId, null)
  // Nothing in Canvas to read about the student's own task, and Canvas isn't asked.
  assert.deepEqual(await send('study-material', { itemId: 'custom-1' }), { sources: [], skipped: [], files: [] })
})

test('study-material reads Canvas, and reports problems the way course-grades does', async () => {
  const item = await connected()
  const { sources, skipped } = await send('study-material', { itemId: item.id })
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.slice(0, 2).map((s) => s.title), ['Unit 5 test', 'Problem set 6: Trig identities'])
  assert.deepEqual(await send('study-material', { itemId: 'assignment-nope' }), { error: 'That test isn’t on your list any more.', kind: 'gone' })
  // Logged out of Canvas.
  globalThis.fetch = realFetch
  const failed = await send('study-material', { itemId: item.id })
  globalThis.fetch = withSession
  assert.equal(failed.kind, 'login')
  assert.match(failed.error, /logged in/)
  stored = {}
  assert.deepEqual(await send('study-material', { itemId: item.id }), { error: 'That test isn’t on your list any more.', kind: 'gone' })
})

test('every study failure says what kind it is, so the page never tells a student to wait for something waiting won’t fix', async () => {
  const item = await connected()
  // Malformed messages.
  for (const [type, payload] of [
    ['study-material', {}],
    ['study-material', { itemId: 6 }],
    ['study-save', { itemId: item.id, entry: {} }],
    ['study-save', { itemId: '', entry: entryOf() }],
    ['study-progress', { itemId: item.id }],
    ['study-progress', { itemId: item.id, progress: 'half' }],
    ['study-progress', { progress: { answers: {}, sessionsDone: {} } }],
    ['study-delete', {}],
  ]) {
    const answer = await send(type, payload)
    assert.equal(answer.kind, 'bad', `${type} ${JSON.stringify(payload)}`)
    assert.equal(typeof answer.error, 'string')
  }
  assert.deepEqual(stored.studyGuides ?? {}, {})
  // A test that isn't on the list, with no saved guide to fall back on.
  assert.equal((await send('study-material', { itemId: 'assignment-nope' })).kind, 'gone')
  // Canvas work on the list but Canvas no longer connected: the student has to connect, not wait.
  delete stored.canvas
  assert.deepEqual(await send('study-material', { itemId: item.id }), { error: 'Connect Canvas first.', kind: 'login' })
  // The student's own task needs no Canvas at all.
  stored.customTasks = [{ id: 'custom-1', title: 'Study for the SAT', type: 'custom', isTest: true, isCustom: true, course: 'Personal', dueAt: null, url: null, status: 'todo' }]
  assert.deepEqual(await send('study-material', { itemId: 'custom-1' }), { sources: [], skipped: [], files: [] })
})

test('a test Canvas has stopped listing can still have its guide remade, from the copy saved with the guide', async () => {
  const item = await connected()
  await send('study-save', { itemId: item.id, entry: entryOf() })
  stored.items = stored.items.filter((i) => i.id !== item.id)
  assert.deepEqual((await send('study-get', { itemId: item.id })).item, item)
  const { sources, skipped, error } = await send('study-material', { itemId: item.id })
  assert.equal(error, undefined)
  assert.deepEqual(skipped, [])
  assert.deepEqual(sources.slice(0, 2).map((s) => s.title), ['Unit 5 test', 'Problem set 6: Trig identities'])
  // The remade guide replaces the old one and keeps the copy of the test, so it can be opened and remade again.
  assert.deepEqual(await send('study-save', { itemId: item.id, entry: entryOf({ usedNotes: true }) }), { ok: true })
  assert.equal(stored.studyGuides[item.id].usedNotes, true)
  assert.deepEqual(stored.studyGuides[item.id].item, item)
  assert.equal((await send('study-material', { itemId: item.id })).error, undefined)
  // Once the guide is deleted there is nothing left to go on.
  await send('study-delete', { itemId: item.id })
  assert.equal((await send('study-material', { itemId: item.id })).kind, 'gone')
})

test('saving a guide, its progress and "studied today", then deleting it', async () => {
  const item = await connected()
  assert.deepEqual(await send('study-save', { itemId: item.id, entry: entryOf() }), { ok: true })
  const { entry } = await send('study-get', { itemId: item.id })
  assert.deepEqual(entry.sources, [{ kind: 'test', title: 'Unit 5 test' }]) // what it was built from, never the text
  assert.deepEqual(entry.item, item)
  assert.deepEqual(entry.guide, guide())

  const progress = { answers: { q1: { right: 1, wrong: 0, lastDay: dayKey(new Date()), sure: 'knew' } }, sessionsDone: {} }
  assert.deepEqual(await send('study-progress', { itemId: item.id, progress }), { ok: true })
  assert.deepEqual(stored.studyGuides[item.id].progress, progress)
  assert.equal(stored.manualDone?.[item.id], undefined)
  // Finishing a session ticks the test as studied today, exactly as its box does.
  const done = { ...progress, sessionsDone: { 0: dayKey(new Date()) } }
  await send('study-progress', { itemId: item.id, progress: done, studiedToday: true })
  assert.equal(stored.manualDone[item.id], dayKey(new Date()))
  const ticked = copy({ manualDone: stored.manualDone, doneAt: stored.doneAt })
  stored.manualDone = {}
  stored.doneAt = {}
  await send('mark-done', { id: item.id, done: true })
  assert.deepEqual(Object.keys(stored.manualDone), Object.keys(ticked.manualDone))
  assert.equal(stored.manualDone[item.id], ticked.manualDone[item.id])
  // Progress for a guide that doesn't exist is not kept.
  await send('study-progress', { itemId: 'assignment-nope', progress })
  assert.deepEqual(Object.keys(stored.studyGuides), [item.id])
  assert.equal((await send('study-save', { itemId: item.id, entry: {} })).ok, undefined)

  // A new guide for the same test replaces the old one, progress and all.
  await send('study-save', { itemId: item.id, entry: entryOf({ usedNotes: true }) })
  assert.deepEqual(stored.studyGuides[item.id].progress, { answers: {}, sessionsDone: {} })
  assert.equal(stored.studyGuides[item.id].usedNotes, true)
  assert.deepEqual(await send('study-delete', { itemId: item.id }), { ok: true })
  assert.deepEqual(stored.studyGuides, {})
})

test('a repeating task of the student’s own is not moved on by studying for it', async () => {
  await connected()
  const dueAt = new Date(Date.now() + 2 * DAY).toISOString()
  stored.customTasks = [{ id: 'custom-9', title: 'Vocab test', type: 'custom', isTest: true, isCustom: true, course: 'Personal', dueAt, repeat: 'weekly', repeatDays: null, url: null, status: 'todo' }]
  await send('study-save', { itemId: 'custom-9', entry: entryOf() })
  await send('study-progress', { itemId: 'custom-9', progress: { answers: {}, sessionsDone: {} }, studiedToday: true })
  assert.equal(stored.customTasks[0].dueAt, dueAt)
})

test('answers saved at the same moment for two tests both land', async () => {
  const item = await connected()
  await send('study-save', { itemId: item.id, entry: entryOf() })
  await Promise.all([
    send('study-save', { itemId: 'quiz-2', entry: entryOf() }),
    send('study-progress', { itemId: item.id, progress: { answers: { q1: { right: 1 } }, sessionsDone: {} } }),
    send('refresh'),
  ])
  assert.deepEqual(Object.keys(stored.studyGuides).sort(), [item.id, 'quiz-2'].sort())
  assert.deepEqual(stored.studyGuides[item.id].progress.answers, { q1: { right: 1 } })
})

test('ai-settings keeps the key in this browser only, and never logs it', async () => {
  await connected()
  assert.deepEqual(await send('ai-settings', { aiKey: `  ${KEY} `, aiModel: 'claude-sonnet-5-5' }), { ok: true, hasKey: true, model: 'claude-sonnet-5-5' })
  assert.equal(stored.aiKey, KEY)
  const got = await send('study-get', { itemId: 'x' })
  assert.equal(got.aiKey, KEY)
  assert.equal(got.model, 'claude-sonnet-5-5')
  // Only one of them given: the other is left alone. A model that isn't on the list is ignored.
  assert.deepEqual(await send('ai-settings', { aiModel: 'made-up-model' }), { ok: true, hasKey: true, model: 'claude-sonnet-5-5' })
  assert.deepEqual(await send('ai-settings', { aiModel: 'claude-haiku-5-5' }), { ok: true, hasKey: true, model: 'claude-haiku-5-5' })
  assert.equal(stored.aiKey, KEY)
  // The view every page gets never carries the key.
  assert.ok(!JSON.stringify(await send('get-state')).includes(KEY))
  // An empty key removes it.
  assert.deepEqual(await send('ai-settings', { aiKey: '' }), { ok: true, hasKey: false, model: 'claude-haiku-5-5' })
  assert.ok(!('aiKey' in stored))
  assert.ok(!logged.some((line) => line.includes(KEY)))
})

test('disconnect removes the guides and keeps the key; delete all my data removes both', async () => {
  const item = await connected()
  await send('ai-settings', { aiKey: KEY, aiModel: 'claude-sonnet-5-5' })
  await send('study-save', { itemId: item.id, entry: entryOf() })
  await send('disconnect')
  assert.ok(!('studyGuides' in stored))
  assert.equal(stored.aiKey, KEY)
  assert.equal(stored.aiModel, 'claude-sonnet-5-5')

  await connected()
  await send('ai-settings', { aiKey: KEY, aiModel: 'claude-sonnet-5-5' })
  await send('study-save', { itemId: item.id, entry: entryOf() })
  await send('erase-all')
  for (const key of ['aiKey', 'aiModel', 'studyGuides']) assert.ok(!(key in stored), key)
})

test('the sample: ready-made guides, no Canvas and no key needed, and the student’s own guides put back on leaving', async () => {
  const item = await connected()
  await send('ai-settings', { aiKey: KEY })
  await send('study-save', { itemId: item.id, entry: entryOf() })
  const mine = copy(stored.studyGuides)
  await send('disconnect') // the sample never replaces a real connection
  stored.studyGuides = copy(mine)

  await send('start-demo')
  assert.deepEqual(stored.studyGuides, {})
  let asked = 0
  globalThis.fetch = () => (asked++, Promise.reject(new Error('no requests in the sample')))
  const sampleTest = demoItems(new Date()).find((i) => i.title === 'Unit 5 test')
  const got = await send('study-get', { itemId: sampleTest.id })
  assert.equal(got.demo, true)
  assert.equal(got.item.title, 'Unit 5 test')
  assert.equal(got.entry.guide.questions.length, 12)
  assert.deepEqual(got.entry.sessions, [])
  assert.equal((await send('study-get', { itemId: 'assignment-demo-2' })).entry, null) // homework has no guide
  const material = await send('study-material', { itemId: sampleTest.id })
  assert.equal(material.sources[0].kind, 'test')
  assert.deepEqual(await send('study-material', { itemId: 'assignment-demo-2' }), { error: 'That test isn’t in the sample data.', kind: 'sample' })
  assert.equal((await send('study-material', { itemId: 'assignment-nope' })).kind, 'sample')
  // The student's own test has no Canvas course in the sample either: nothing to read, and no error.
  stored.customTasks = [...(stored.customTasks ?? []), { id: 'custom-7', title: 'Study for the SAT', type: 'custom', isTest: true, isCustom: true, course: 'Personal', dueAt: null, url: null, status: 'todo' }]
  assert.deepEqual(await send('study-material', { itemId: 'custom-7' }), { sources: [], skipped: [], files: [] })
  stored.customTasks = stored.customTasks.filter((task) => task.id !== 'custom-7')
  // Progress on the ready-made guide is kept while the sample is on.
  const progress = { answers: { q1: { right: 1, wrong: 0, lastDay: dayKey(new Date()), sure: 'knew' } }, sessionsDone: { 0: dayKey(new Date()) } }
  assert.deepEqual(await send('study-progress', { itemId: sampleTest.id, progress, studiedToday: true }), { ok: true })
  assert.deepEqual((await send('study-get', { itemId: sampleTest.id })).entry.progress, progress)
  assert.equal(stored.manualDone[sampleTest.id], dayKey(new Date()))
  await send('refresh')
  assert.deepEqual(Object.keys(stored.studyGuides), [sampleTest.id])
  // A key changed while looking at the sample is the student's own, so it is still theirs afterwards.
  await send('ai-settings', { aiKey: `${KEY}-new`, aiModel: 'claude-haiku-5-5' })
  assert.equal(asked, 0)
  globalThis.fetch = withSession

  await send('leave-demo')
  assert.deepEqual(stored.studyGuides, mine)
  assert.equal(stored.aiKey, `${KEY}-new`)
  assert.equal(stored.aiModel, 'claude-haiku-5-5')
  assert.ok(!stored.manualDone?.[sampleTest.id])
  assert.ok(!logged.some((line) => line.includes(KEY)))
})

// ---- tidying up -------------------------------------------------------------------------------

test('guides are dropped two weeks after their test, whether or not Canvas still lists it', () => {
  const now = new Date(2026, 10, 18, 15, 0)
  const ago = (days) => new Date(now.getTime() - days * DAY).toISOString()
  const guides = {
    upcoming: { madeAt: ago(1) },
    recent: { madeAt: ago(20), item: { dueAt: ago(13) } },
    old: { madeAt: ago(30), item: { dueAt: ago(15) } },
    moved: { madeAt: ago(30), item: { dueAt: ago(20) } }, // the teacher moved the test: the date listed now counts
    undatedListed: { madeAt: ago(60) },
    undatedGone: { madeAt: ago(15) },
    undatedNew: { madeAt: ago(2) },
  }
  const items = [{ id: 'upcoming', dueAt: ago(-3) }, { id: 'moved', dueAt: ago(-2) }, { id: 'undatedListed', dueAt: null }]
  assert.deepEqual(Object.keys(pruneGuides(guides, items, now)), ['upcoming', 'recent', 'moved', 'undatedListed', 'undatedNew'])
  // Nothing to drop: the very same object comes back, so nothing is written.
  const fresh = { upcoming: guides.upcoming }
  assert.equal(pruneGuides(fresh, items, now), fresh)
  assert.deepEqual(pruneGuides(undefined, items, now), {})
})

test('a refresh tidies old guides away and leaves the rest', async () => {
  const item = await connected()
  await send('study-save', { itemId: item.id, entry: entryOf() })
  stored.studyGuides['assignment-777'] = { ...entryOf(), item: { id: 'assignment-777', dueAt: new Date(Date.now() - 15 * DAY).toISOString() } }
  await send('refresh')
  assert.deepEqual(Object.keys(stored.studyGuides), [item.id])
})

// ---- PDFs, the study map and study reminders -----------------------------------------------------

test('study-file downloads a PDF the unit lists, following Canvas’s redirect, and refuses what it can’t read', async () => {
  const item = await connected()
  const { files } = await send('study-material', { itemId: item.id })
  const file = await send('study-file', { itemId: item.id, fileId: files[0].id })
  assert.equal(file.name, 'Unit 5 formula sheet.pdf')
  assert.equal(file.mediaType, 'application/pdf')
  assert.equal(file.size, files[0].size)
  assert.equal(Buffer.from(file.data, 'base64').subarray(0, 4).toString(), '%PDF')
  // Slides are not a PDF; an unknown file isn't Canvas's to share; nonsense is refused before Canvas is asked.
  assert.equal((await send('study-file', { itemId: item.id, fileId: '78' })).kind, 'not-pdf')
  assert.equal((await send('study-file', { itemId: item.id, fileId: '79' })).kind, 'unavailable')
  assert.equal((await send('study-file', { itemId: item.id, fileId: '../x' })).kind, 'bad')
  assert.equal((await send('study-file', { itemId: 'assignment-nope', fileId: '77' })).kind, 'gone')
  // Logged out of Canvas.
  globalThis.fetch = realFetch
  const failed = await send('study-file', { itemId: item.id, fileId: '77' })
  globalThis.fetch = withSession
  assert.equal(failed.kind, 'login')
  assert.equal(typeof failed.error, 'string')
  // Nothing about the file is kept.
  assert.ok(!JSON.stringify(stored).includes(file.data.slice(0, 40)))
})

test('the sample hands over its own small PDF, without asking anyone', async () => {
  await connected()
  await send('disconnect')
  await send('start-demo')
  let asked = 0
  globalThis.fetch = () => (asked++, Promise.reject(new Error('no requests in the sample')))
  const sampleTest = demoItems(new Date()).find((i) => i.title === 'Unit 5 test')
  const { files } = await send('study-material', { itemId: sampleTest.id })
  assert.equal(files.length, 1)
  const file = await send('study-file', { itemId: sampleTest.id, fileId: files[0].id })
  assert.equal(file.mediaType, 'application/pdf')
  assert.equal(Buffer.from(file.data, 'base64').subarray(0, 4).toString(), '%PDF')
  assert.equal((await send('study-file', { itemId: sampleTest.id, fileId: '77' })).kind, 'sample')
  assert.equal(asked, 0)
  globalThis.fetch = withSession
  await send('leave-demo')
})

test('get-state carries where each guide is today, and a study day sends one reminder that opens the session', async () => {
  const item = await connected()
  const today = dayKey(new Date())
  const sessions = [{ day: today, kind: 'learn', questionIds: ['q1'] }, { day: dayKey(new Date(Date.now() + 2 * DAY)), kind: 'mock', questionIds: ['q1'] }]
  await send('study-save', { itemId: item.id, entry: entryOf({ sessions }) })
  assert.deepEqual((await send('get-state')).study, { [item.id]: { state: 'ready', index: 0, total: 2, kind: 'learn' } })

  const shown = []
  chrome.notifications.create = async (id, options) => void shown.push({ id, ...options })
  const opened = []
  chrome.tabs.create = ({ url }) => void opened.push(url)
  // A summary time of midnight, so the reminder is due whatever time the test runs.
  const settings = (await send('get-state')).settings
  await send('save-settings', { settings: { ...settings, notify: { ...settings.notify, dailyAt: '00:00' } } })
  await send('refresh')
  const study = shown.filter((n) => n.id.startsWith('study:'))
  assert.equal(study.length, 1)
  assert.equal(study[0].title, 'Study session 1 of 2: Unit 5 test')
  assert.equal(study[0].message, `${item.course}: about 10 minutes`)
  assert.ok(stored.inbox.some((entry) => entry.id === study[0].id && entry.kind === 'study'))
  await send('refresh')
  assert.equal(shown.filter((n) => n.id.startsWith('study:')).length, 1) // once a day
  await onClicked(study[0].id)
  assert.deepEqual(opened, [`chrome-extension://test/src/study/study.html?item=${encodeURIComponent(item.id)}`])

  // Turned off: nothing tomorrow either.
  stored.sent = {}
  await send('save-settings', { settings: { ...stored.settings, studyReminders: false } })
  await send('refresh')
  assert.equal(shown.filter((n) => n.id.startsWith('study:')).length, 1)
  chrome.notifications.create = async () => {}
  chrome.tabs.create = () => {}
})

test('restart restores timers; stale alarms and old end buttons cannot finish the replacement; wake counts once', async (t) => {
  stored = { settings: { lockEnabled: false } }
  const alarms = new Map()
  t.mock.method(chrome.alarms, 'create', (name, { when }) => alarms.set(name, when))
  await send('start-focus', { minutes: 5 })
  const deadline = stored.focus.until
  await send('start-focus', { minutes: 10 })
  const replacement = stored.focus.until
  alarms.clear()
  await onStartup()
  assert.equal(alarms.get('focus-end'), replacement)
  assert.equal(alarms.get('rest-end'), stored.focus.breakUntil)
  await onAlarm({ name: 'focus-end' })
  await send('end-focus', { deadline })
  assert.equal(stored.focus.until, replacement)
  assert.equal(stored.focusLog, undefined)
  stored.focus.until = Date.now() - 600_000
  stored.focus.breakUntil = Date.now() - 300_000
  await Promise.all([onAlarm({ name: 'tick' }), onAlarm({ name: 'focus-end' })])
  assert.equal(stored.focusLog.sessions, 1)
  assert.equal(stored.focusLog.minutes, 10)
  assert.equal(stored.focus.logged, true)
})

test('existing school-wide blocks leave Canvas open during focus but still cover sibling sites', async (t) => {
  const sites = ['school.test', 'canvas.school.test', 'otherschool.test']
  stored = { canvas: { baseUrl: 'https://canvas.school.test' }, settings: { sites } }
  let rules
  const moves = []
  t.mock.method(chrome.declarativeNetRequest, 'updateDynamicRules', async ({ addRules }) => { rules = addRules })
  t.mock.method(chrome.tabs, 'query', async () => ['canvas.school.test', 'chat.school.test', 'otherschool.test'].map((host, id) => ({ id, url: `https://${host}/` })))
  t.mock.method(chrome.tabs, 'update', async id => moves.push(id))
  const view = await send('start-focus', { minutes: 5 })
  assert.deepEqual(moves, [1, 2])
  assert.deepEqual(view.settings.sites, ['school.test', 'otherschool.test'])
  assert.deepEqual(rules[0].condition.excludedRequestDomains, ['canvas.school.test'])
  assert.equal(rules[1].condition.excludedRequestDomains, undefined)
  assert.deepEqual(stored.settings.sites, sites, 'reading settings must not rewrite a synced list')
})

test('a stale all-sites countdown cannot spend a break during Focus, scheduled hours or pause mode', async () => {
  stored = { settings: { blockStyle: 'block' }, customTasks: [{ id: 'task', title: 'Lab', dueAt: new Date().toISOString() }] }
  await send('start-focus', { minutes: 5 })
  assert.equal((await send('take-break')).lock.reason, 'focus')
  assert.equal(stored.breakState, undefined)
  stored.focus = null
  const hour = new Date().getHours()
  stored.settings.schedule = { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], start: hour < 12 ? '00:00' : '12:00', end: hour < 12 ? '12:00' : '00:00' }
  assert.equal((await send('take-break')).lock.reason, 'schedule')
  assert.equal(stored.breakState, undefined)
  stored.settings = { blockStyle: 'pause' }
  assert.equal((await send('take-break')).lock.reason, 'locked')
  assert.equal(stored.breakState, undefined)
  stored.settings.blockStyle = 'block'
  assert.equal((await send('take-break')).lock.reason, 'break')
  await send('take-break')
  assert.equal(stored.breakState.used, 1)
})

test('a ready parent wall cannot grant a broader pass after a more specific site is added', async () => {
  const site = 'one.test'
  const host = 'video.one.test'
  stored = { settings: { sites: [site] }, customTasks: [{ id: 'task', title: 'Paper', dueAt: new Date().toISOString() }] }
  await send('begin-wait')
  stored.pass.waitFrom -= 6000
  stored.settings.sites = [site, host]
  await send('take-pass', { site, host })
  assert.equal(stored.pass.count, 0)
  await send('take-pass', { site })
  assert.equal(stored.pass.count, 0)
  await send('take-pass', { site: host, host })
  assert.equal(stored.pass.site, host)
})

test('a site pass survives another wait, but not Focus or expiry; sibling tabs stay blocked', async t => {
  const sites = ['class.test', 'other.test']
  stored = { settings: { sites }, customTasks: [{ id: 'task', title: 'Paper', dueAt: new Date().toISOString() }] }
  let rules
  const moved = []
  t.mock.method(chrome.declarativeNetRequest, 'updateDynamicRules', async ({ addRules }) => { rules = addRules })
  t.mock.method(chrome.tabs, 'query', async () => sites.map((host, id) => ({ id, url: `https://${host}/` })))
  t.mock.method(chrome.tabs, 'update', async id => moved.push(id))
  await send('begin-wait')
  stored.pass.waitFrom -= 6000
  await send('take-pass', { site: 'unknown.test', host: 'unknown.test' })
  assert.equal(stored.pass.count, 0)
  const view = await send('take-pass', { site: sites[0], host: `video.${sites[0]}` })
  assert.equal(view.lock.passSite, sites[0])
  assert.deepEqual(moved, [1])
  assert.equal(rules.length, 1)
  await send('begin-wait')
  assert.equal(stored.pass.site, sites[0])
  await send('start-focus', { minutes: 5 })
  assert.equal(rules.length, 2)
  stored.focus = null
  stored.pass.until = Date.now() - 1
  await onAlarm({ name: 'pass-end' })
  assert.equal(rules.length, 2)
  assert.deepEqual(moved.slice(-2), [0, 1])
})

test('simultaneous break requests share one write and the original deadline', async t => {
  stored = { settings: { blockStyle: 'block' }, customTasks: [{ id: 'paper', title: 'Paper', dueAt: new Date().toISOString() }] }
  const writes = t.mock.method(chrome.storage.local, 'set')
  const views = await Promise.all(Array.from({ length: 8 }, () => send('take-break')))
  assert.equal(writes.mock.calls.filter(c => c.arguments[0].breakState).length, 1)
  assert.equal(stored.breakState.used, 1)
  for (const view of views) assert.equal(view.lock.breakUntil, stored.breakState.until)
})

test('late commits respect the current break, permission, school and newer navigation', async t => {
  const url = 'https://video.one.test/lesson?q=1#notes'
  const tab = { id: 4, url }
  const moves = []
  let granted = true
  stored = { settings: { sites: ['one.test'], blockStyle: 'block' }, canvas: { baseUrl: 'https://school.one.test' },
    customTasks: [{ id: 'paper', title: 'Paper', dueAt: new Date().toISOString() }], breakState: { until: Date.now() + 60000 } }
  t.mock.method(chrome.permissions, 'contains', async () => granted)
  t.mock.method(chrome.tabs, 'get', async () => tab)
  t.mock.method(chrome.tabs, 'update', async (_, change) => moves.push(change.url))
  await onUpdated(4, { url })
  stored.breakState.until = Date.now() - 1
  tab.url = 'https://school.one.test/assignment'
  await onUpdated(4, { url: tab.url })
  await onUpdated(4, { url })
  tab.url = url
  tab.pendingUrl = 'https://school.one.test/'
  await onUpdated(4, { url })
  delete tab.pendingUrl
  granted = false
  await onUpdated(4, { url })
  assert.deepEqual(moves, [])
  granted = true
  await onUpdated(4, { url })
  assert.deepEqual(moves, [`chrome-extension://test/src/blocked/blocked.html?site=one.test#${url}`])
  moves.length = 0
  await onUpdated(4, { discarded: false }, tab)
  await onUpdated(5, { status: 'complete' }, { id: 5 }) // withheld URL
  assert.equal(moves.length, 1)
  moves.length = 0
  await onUpdated(4, { status: 'complete' }, tab)
  assert.equal(moves.length, 1)
  moves.length = 0
  await Promise.all([onUpdated(4, { url }), onUpdated(4, { status: 'complete' }, tab)])
  assert.equal(moves.length, 1, 'one BFCache restore must not abort its own redirect')
})

test('grant during focus moves already-open matching tabs and revocation updates enforcement and reminders', async (t) => {
  stored = { settings: { sites: ['one.test', 'two.test'] } }
  const allowed = new Set()
  let rules = []
  t.mock.method(chrome.declarativeNetRequest, 'updateDynamicRules', async ({ addRules }) => { rules = addRules })
  const moves = []
  const messages = []
  t.mock.method(chrome.permissions, 'contains', async ({ origins }) => origins.every((origin) => allowed.has(origin)))
  t.mock.method(chrome.tabs, 'query', async () => ['sub.one.test', 'notone.test', 'two.test'].map((host, id) => ({ id, url: `https://${host}/watch` })))
  t.mock.method(chrome.tabs, 'update', async (id, { url }) => moves.push([id, url]))
  t.mock.method(chrome.notifications, 'create', async (_, { message }) => messages.push(message))
  await send('start-focus', { minutes: 5 })
  assert.equal(stored.wasLocked, false)
  assert.equal(rules.length, 2, 'redirects are already installed before the grant')
  allowed.add('https://sub.one.test/*')
  t.mock.method(chrome.permissions, 'getAll', async () => ({ origins: [...allowed] }))
  await onAdded()
  assert.equal(stored.wasLocked, true)
  assert.deepEqual(moves, [[0, 'chrome-extension://test/src/blocked/blocked.html?site=one.test#https://sub.one.test/watch']])
  stored.breakState = { until: Date.now() - 1000 }
  await onAlarm({ name: 'break-end' })
  assert.match(messages.at(-1), /only where Chrome allows access/)
  moves.length = 0
  allowed.add('*://*.one.test/*')
  await onAdded()
  assert.equal(stored.wasLocked, true)
  assert.deepEqual(moves, [[0, 'chrome-extension://test/src/blocked/blocked.html?site=one.test#https://sub.one.test/watch']])
  stored.breakState = { until: Date.now() - 1000 }
  await onAlarm({ name: 'break-end' })
  assert.match(messages.at(-1), /1 of 2 sites blocked/)
  allowed.clear()
  await onRemoved()
  assert.equal(stored.wasLocked, false)
  await onAlarm({ name: 'break-end' })
  assert.match(messages.at(-1), /Allow blocking/)
})

test('skip or restart immediately after sleep preserves the completed session; stale skip cannot end the next one', async () => {
  const finished = () => ({ minutes: 15, until: Date.now() - 120_000, breakUntil: Date.now() + 180_000 })
  stored = { focus: finished() }
  await send('end-focus', { restUntil: stored.focus.breakUntil })
  assert.equal(stored.focusLog.minutes, 15)
  stored.focus = finished()
  const restUntil = stored.focus.breakUntil
  await send('start-focus', { minutes: 25 })
  assert.equal(stored.focusLog.minutes, 30)
  await send('end-focus', { restUntil })
  assert.ok(stored.focus.until > Date.now())
  assert.equal(stored.focus.minutes, 25)
})

test('rapid blocked-hours edits keep both times and all selected days', async () => {
  stored = {}
  await Promise.all([
    send('edit-schedule', { patch: { enabled: true } }),
    send('edit-schedule', { patch: { start: '14:21' } }),
    send('edit-schedule', { patch: { end: '16:21' } }),
    send('edit-schedule', { day: 0 }),
    send('edit-schedule', { day: 6 }),
  ])
  assert.deepEqual(stored.settings.schedule, { enabled: true, start: '14:21', end: '16:21', days: [0, 1, 2, 3, 4, 5, 6] })
})

test('deleting data cancels a queued focus start, including its assignment title', async (t) => {
  stored = {}
  const busy = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const erased = Promise.withResolvers()
  t.mock.method(chrome.declarativeNetRequest, 'getDynamicRules', async () => {
    busy.resolve()
    await resume.promise
    return []
  })
  t.mock.method(chrome.alarms, 'clearAll', async () => erased.resolve())
  const tick = onAlarm({ name: 'tick' })
  await busy.promise
  const start = send('start-focus', { taskTitle: 'Private assignment', minutes: 25 })
  const erase = send('erase-all')
  await erased.promise
  resume.resolve()
  const [, , result] = await Promise.all([tick, start, erase])
  assert.equal(result.error, undefined)
  assert.equal(stored.focus, undefined)
})
