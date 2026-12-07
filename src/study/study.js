// The study page: one test's study guide. It asks Claude to write the guide (with the student's own
// key), shows the plan, and runs the sessions one question at a time. Like the other pages it keeps a
// little state and redraws the whole page from it on every change.

import { onChange, requestOrigins, send } from '../lib/bridge.js'
import { applyTheme, dueLabel, el } from '../lib/render.js'
import { dayKey, daysAway, groupOf, whyImportant } from '../lib/lock.js'
import { holdFocus } from '../lib/focus.js'
import { settle } from '../lib/motion.js'
import { confetti } from '../lib/confetti.js'
import { FILES_ORIGINS } from '../lib/canvas.js'
import {
  ATTACH_LIMITS,
  acceptCheck,
  answerRun,
  buildCheckPrompt,
  buildExplainPrompt,
  buildMarkPrompt,
  buildPrompt,
  checkGuide,
  dropFromRun,
  finishSession,
  flagQuestion,
  mastery,
  planSessions,
  recordAnswer,
  startRun,
  todaysSession,
  trimSources,
  usableAttachments,
} from '../lib/study.js'

const app = document.getElementById('app')
const itemId = new URLSearchParams(location.search).get('item') ?? ''
const inExtension = Boolean(globalThis.chrome?.runtime?.id)
const ANTHROPIC = ['https://api.anthropic.com/*']
// Files and photos together stay well under what one request to Anthropic can carry (32 MB, and base64 adds a third).
const TOTAL_BYTES = 20_000_000
const SETTINGS = '../dashboard/dashboard.html#settings'
const DASHBOARD = '../dashboard/dashboard.html'
const WHAT_IS_SENT = '../privacy/privacy.html#study-guides'

let data = null // what `study-get` sent: { item, entry, aiKey, model, demo }
// Which screen is up, and what it needs. mode: 'home' | 'form' | 'making' | 'error' | 'run' | 'mark' | 'end' | 'failed'
let ui = { mode: 'home' }
let notes = '' // what is in the notes box, kept across a failed try
let asking = null // the inline question on the guide: 'remake' | 'delete' | null
let maker = null // the AbortController of the guide being made
let firstDraw = true
let unsaved = false // the last try at saving progress failed
const opened = new Map() // which disclosures are open, so a redraw doesn't shut them
// For the make form. What Canvas has is asked for when the form opens, so its PDFs can be listed, and
// the same answer is used when the guide is made.
let material = null // { promise, result } of `study-material`
let picked = null // the ids of the Canvas PDFs that are ticked; null until the list arrives
// Files the student added: { id, kind: 'pdf'|'image', name, mediaType, size, data } (data is null while
// it is being read). Only ever in this page's memory, for the guide being made; never stored.
let uploads = []
let preparing = new Set() // the promises of files still being read
let attachNote = [] // why files weren't added, one sentence each

// ---- small pieces ---------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg'
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  node.append(...children)
  return node
}
// The dashboard's icon style: a 24px grid, 2px round strokes, the colour of the words beside it.
const icon = (...paths) =>
  svg('svg', { class: 'icon', viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, ...paths.map((d) => svg('path', { d })))
const ICONS = {
  check: () => icon('M5 12.5l4.5 4.5L19 7.5'),
  cross: () => icon('M6 6l12 12M18 6L6 18'),
  partly: () => icon('M6 12h12'),
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const dateOf = (day) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d)
}
/** A session's day as the end of a sentence: "today", "tomorrow", "on Thursday", "on 12 Dec". */
function dayInSentence(day, now) {
  const away = daysAway(dateOf(day), now)
  if (away <= 0) return 'today'
  if (away === 1) return 'tomorrow'
  if (away < 7) return `on ${dateOf(day).toLocaleDateString([], { weekday: 'long' })}`
  return `on ${dateOf(day).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
}

const KIND_WORDS = { learn: 'Learn', relearn: 'Go over misses', mock: 'Practice test' }
const SOURCE_WORDS = { test: 'The test', page: 'Pages', assignment: 'Assignments', announcement: 'Announcements', syllabus: 'Syllabus', discussion: 'Discussions', file: 'PDFs from Canvas', upload: 'Your files', notes: 'Your notes' }
const SKIPPED_WORDS = { modules: 'modules', pages: 'pages', page: 'pages', announcements: 'announcements', assignments: 'assignments', discussions: 'discussions', syllabus: 'the syllabus', files: 'files', quiz: 'the quiz questions', test: 'the test’s own page' }
const COUNT_WORDS = ['', 'the session', 'both sessions', 'all three sessions']

const questionsOf = (entry) => entry?.guide?.questions ?? []
const byId = (entry) => new Map(questionsOf(entry).map((q) => [q.id, q]))
// Entries from before `lastRight` was recorded only have counts to go on (the same rule lib/study.js uses).
const lastRight = (a) => a?.lastRight ?? (a ? a.right > 0 && a.wrong === 0 : false)
const isFlagged = (entry, id) => Boolean(entry?.progress?.flagged?.[id])
/** The questions still in play: one the student flagged as wrong is never asked again. */
const askable = (entry) => questionsOf(entry).filter((q) => !isFlagged(entry, q.id))
/** Questions answered at least once whose last answer was wrong. */
const missedIds = (entry) => askable(entry).filter((q) => entry.progress?.answers?.[q.id] && !lastRight(entry.progress.answers[q.id])).map((q) => q.id)

/** "a", "a and b", "a, b and c". */
const listWords = (parts) => (parts.length < 3 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)
const MB = 1_000_000
const sizeLabel = (bytes) => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`)

/** A bar that is filled by scaling, as the focus bar is. Decoration: the words beside it say the same. */
const bar = (share, cls = '') => el('div', { class: `focus-progress study-bar ${cls}`.trim(), 'aria-hidden': 'true' }, el('span', { style: `transform:scaleX(${Math.max(0, Math.min(1, share)).toFixed(3)})` }))

/** A disclosure that stays as the student left it across redraws. */
function disclosure(name, label, openAtFirst, ...children) {
  const open = opened.get(name) ?? openAtFirst
  return el('details', { class: 'study-more', open, ontoggle: (e) => opened.set(name, e.target.open) }, el('summary', {}, el('span', { text: label })), el('div', { class: 'study-more-body' }, children))
}

const backLink = () => el('a', { class: 'linklike', href: DASHBOARD, text: 'Back to Homework Lock' })
/** What making a guide sends, in one line, with the full list a click away. `notesWords` is how this screen names the notes. */
const sentLine = (cls, lead, notesWords) => el('p', { class: `${cls} study-sent` }, `${lead}Sent to Anthropic: this test’s title, date and points, the course name, what Canvas has for this unit, and ${notesWords}. `, el('a', { class: 'linklike', href: WHAT_IS_SENT, text: 'What gets sent' }))

function header() {
  const item = data.item
  const now = new Date()
  const when = item.dueAt ? [whyImportant({ ...item, points: 0 }, now), dueLabel(item, groupOf(item, now), now)].filter(Boolean) : ['No date yet']
  const meta = [item.course, when[0], when[1], item.points ? `${item.points} pts` : null].filter(Boolean)
  return el(
    'header',
    { class: 'study-head' },
    el('p', { class: 'back' }, backLink()),
    el('h1', { text: item.title }),
    el('p', { class: 'study-meta' }, meta.flatMap((part, i) => [i ? el('span', { class: 'sep', 'aria-hidden': 'true', text: '·' }) : null, el('span', { text: part })])),
    data.demo ? el('p', { class: 'study-sample', text: 'Sample guide' }) : null,
  )
}

// ---- loading and drawing --------------------------------------------------------

/** Ask the worker for this test. A worker that was asleep can drop the first message, so that is asked once more. */
async function getStudy() {
  try {
    const first = await send('study-get', { itemId })
    if (first) return first
  } catch {
    // Asked again below.
  }
  await new Promise((done) => setTimeout(done, 250))
  return send('study-get', { itemId })
}

async function load() {
  let next = await getStudy()
  // The test is no longer in the list: that has its own screen. Anything else is a failed load.
  if (next?.error && next.kind === 'gone') next = { item: null }
  if (!next || next.error) throw new Error('study-get')
  // On sample data the worker hands over the same ready-made guide every time, so what was answered
  // on this page is kept here instead.
  if (next.demo && data?.entry) next.entry = data.entry
  if (next.entry && !next.entry.sessions?.length) next.entry = { ...next.entry, sessions: planSessions(next.entry.guide, next.item?.dueAt ?? null, new Date()) }
  if (next.entry) next.entry.progress = { ...next.entry.progress, answers: next.entry.progress?.answers ?? {}, sessionsDone: next.entry.progress?.sessionsDone ?? {} }
  data = next
  skipEmptySessions()
}

/**
 * A stored guide can hold a session with nothing to ask. It is marked finished so the next one comes
 * up; on a day before today, so it doesn't use up today's one session.
 */
function skipEmptySessions() {
  const entry = data?.entry
  if (!entry) return
  const now = new Date()
  const today = dayKey(now)
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const sessionsDone = { ...entry.progress.sessionsDone }
  let skipped = false
  for (let i = 0; i < entry.sessions.length; i++) {
    if (sessionsDone[i]) continue
    if (startRun(entry, i).queue.length) break
    const day = entry.sessions[i].day
    sessionsDone[i] = typeof day === 'string' && day < today ? day : yesterday
    skipped = true
  }
  if (skipped) keep({ ...entry.progress, sessionsDone })
}

/** While a guide is being made, closing the tab would throw it away, so Chrome asks first. Only then. */
const holdTab = (event) => {
  event.preventDefault()
  event.returnValue = ''
}
function guardTab() {
  if (ui.mode === 'making') addEventListener('beforeunload', holdTab)
  else removeEventListener('beforeunload', holdTab)
}

/** Redraw. `focus: true` moves keyboard focus to the screen's own heading (a new question, a new screen). */
function render({ focus = false, top = false } = {}) {
  guardTab()
  const page = ui.mode === 'failed' ? loadFailed() : !data?.item ? unknown() : SCREENS[screen()]()
  const refocus = focus ? null : holdFocus(app)
  app.classList.toggle('enter-soft', firstDraw)
  app.replaceChildren(...page.filter(Boolean))
  settle(app, { enter: firstDraw })
  firstDraw = false
  if (!focus) return refocus()
  const target = app.querySelector('[data-focus]')
  target?.focus({ preventScroll: true })
  // A new screen or question starts at the top; an answer shown under a question is only brought into view.
  if (top) scrollTo({ top: 0, behavior: 'instant' })
  else target?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}

function screen() {
  if (['making', 'error', 'run', 'mark', 'end'].includes(ui.mode)) return ui.mode
  if (ui.mode === 'form' && (data.aiKey || !inExtension)) return 'form'
  if (data.entry) return 'home'
  return data.aiKey ? 'form' : 'nokey'
}

const go = (next, options = { focus: true, top: true }) => {
  ui = next
  render(options)
}

// ---- 1. unknown test, 2. no key ----------------------------------------------------

/** The worker didn't answer, or answered with something other than "that test is gone". */
function loadFailed() {
  return [
    el('header', { class: 'study-head' }, el('p', { class: 'back' }, backLink()), el('h1', { text: 'Study guide' })),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'failed-title' },
      el('h2', { id: 'failed-title', tabindex: -1, 'data-focus': true, text: 'Couldn’t load this guide' }),
      el('p', { text: 'Homework Lock didn’t answer. Anything you had saved is still there.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Try again', onclick: () => openPage({ focus: true, top: true }) })),
    ),
  ]
}

function unknown() {
  return [
    el('header', { class: 'study-head' }, el('h1', { tabindex: -1, 'data-focus': true, text: 'Study guide' })),
    el('section', { class: 'card study-card' }, el('p', { text: 'This test isn’t in your list any more.' }), el('div', { class: 'actions' }, el('a', { class: 'btn primary', href: DASHBOARD, text: 'Back to Homework Lock' }))),
  ]
}

function noKey() {
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'nokey-title' },
      el('h2', { id: 'nokey-title', tabindex: -1, 'data-focus': true, text: 'Add a key to make study guides' }),
      el('p', { text: 'Study guides are written by Claude, using your own Anthropic key. Each guide costs a few cents, billed to you by Anthropic.' }),
      sentLine('muted', '', 'any notes or files you add'),
      el('div', { class: 'actions' }, el('a', { class: 'btn primary', href: SETTINGS, 'data-primary': true, text: 'Add a key in Settings' })),
    ),
  ]
}

// ---- 3. ready to make ---------------------------------------------------------------

/** What Canvas has for this test, asked for once per form. A failed ask is forgotten, so making the guide asks again. */
function askMaterial() {
  if (material) return material.promise
  const mine = (material = { promise: null, result: null })
  mine.promise = Promise.resolve()
    .then(() => send('study-material', { itemId }))
    .then(
      (result) => {
        if (material !== mine) return result
        mine.result = result
        // The two nearest the test are ticked to start with: enough to help, small enough to send quickly.
        if (picked === null) {
          // Each one only if it fits under the PDF count and the size limit with what is already there.
          picked = new Set()
          for (const file of canvasFiles().slice(0, 2)) {
            if (pdfCount() < ATTACH_LIMITS.pdfs && bytesSoFar() + (file.size || 0) <= TOTAL_BYTES) picked.add(file.id)
          }
        }
        if (ui.mode === 'form' || screen() === 'form') render()
        return result
      },
      () => {
        if (material === mine) material = null
        return null
      },
    )
  return mine.promise
}

const canvasFiles = () => (Array.isArray(material?.result?.files) ? material.result.files : [])
const tickedFiles = () => canvasFiles().filter((file) => picked?.has(file.id))
const pdfCount = () => tickedFiles().length + uploads.filter((file) => file.kind === 'pdf').length
const bytesSoFar = () => tickedFiles().reduce((sum, file) => sum + (file.size || 0), 0) + uploads.reduce((sum, file) => sum + (file.size || 0), 0)

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const isHeic = (file) => /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
const isPdf = (file) => file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name))

/** Base64 of a file, a piece at a time with a pause between, so a 10 MB PDF doesn't freeze the page. */
async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const PIECE = 3 * 256 * 1024 // a multiple of 3, so the pieces join without padding in the middle
  const parts = []
  for (let start = 0; start < bytes.length; start += PIECE) {
    const piece = bytes.subarray(start, start + PIECE)
    let binary = ''
    for (let i = 0; i < piece.length; i += 0x8000) binary += String.fromCharCode.apply(null, piece.subarray(i, i + 0x8000))
    parts.push(btoa(binary))
    await new Promise((done) => setTimeout(done, 0))
  }
  return parts.join('')
}

/** A photo made smaller before it is sent: at most 1600 px on its long edge, as a JPEG. Enough to read notes. */
async function photoData(file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, ATTACH_LIMITS.imageEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const paint = canvas.getContext('2d')
  // A see-through PNG would turn black as a JPEG: it goes on white paper first.
  paint.fillStyle = 'white'
  paint.fillRect(0, 0, canvas.width, canvas.height)
  paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise((done, fail) => canvas.toBlob((made) => (made ? done(made) : fail(new Error('photo'))), 'image/jpeg', 0.85))
  return { mediaType: 'image/jpeg', size: blob.size, data: await base64(blob) }
}

async function pdfData(file) {
  const start = new Uint8Array(await file.slice(0, 5).arrayBuffer())
  if (String.fromCharCode(...start).slice(0, 4) !== '%PDF') throw new Error('not-pdf')
  return { mediaType: 'application/pdf', size: file.size, data: await base64(file) }
}

let uploadCount = 0
/** Files picked with "Add files". Anything that can't be sent is refused here with a sentence saying what to do. */
function addFiles(list) {
  const notes = []
  for (const file of list) {
    const pdf = isPdf(file)
    const photo = PHOTO_TYPES.includes(file.type)
    if (isHeic(file)) notes.push(`${file.name} is a HEIC photo, which can’t be read here. Save it as a JPEG or PNG, then add it again.`)
    else if (!pdf && !photo) notes.push(`${file.name} isn’t a PDF or a photo. Add a PDF, JPEG, PNG or WebP file.`)
    else if (pdf && file.size > ATTACH_LIMITS.pdfBytes) notes.push(`${file.name} is over 10 MB. Add a smaller PDF, or save just the pages you need.`)
    else if (pdf && pdfCount() >= ATTACH_LIMITS.pdfs) notes.push(`${file.name} wasn’t added: a guide can use ${ATTACH_LIMITS.pdfs} PDFs at most, counting the ones from Canvas. Remove or untick one first.`)
    else if (photo && uploads.filter((u) => u.kind === 'image').length >= ATTACH_LIMITS.images) notes.push(`${file.name} wasn’t added: a guide can use ${ATTACH_LIMITS.images} photos at most.`)
    // A photo's size is only known once it is made smaller, so only a PDF is counted against the total here.
    else if (pdf && bytesSoFar() + file.size > TOTAL_BYTES) notes.push(`${file.name} wasn’t added: the files together would be over 20 MB. Remove or untick one first.`)
    else {
      const upload = { id: `u${++uploadCount}`, kind: pdf ? 'pdf' : 'image', name: file.name, mediaType: '', size: pdf ? file.size : 0, data: null }
      uploads = [...uploads, upload]
      const job = (pdf ? pdfData(file) : photoData(file)).then(
        (ready) => {
          if (!uploads.includes(upload)) return
          if (bytesSoFar() - upload.size + ready.size > TOTAL_BYTES) {
            uploads = uploads.filter((u) => u !== upload)
            attachNote = [...attachNote, `${file.name} wasn’t added: the files together would be over 20 MB. Remove or untick one first.`]
          } else Object.assign(upload, ready)
        },
        () => {
          uploads = uploads.filter((u) => u !== upload)
          attachNote = [...attachNote, pdf ? `${file.name} couldn’t be read as a PDF. Try saving it again as a PDF.` : `${file.name} couldn’t be opened as a photo. Try saving it again as a JPEG.`]
        },
      )
      preparing.add(job)
      job.finally(() => {
        preparing.delete(job)
        if (screen() === 'form') render()
      })
    }
  }
  attachNote = notes
  render()
}

function removeUpload(upload) {
  uploads = uploads.filter((u) => u !== upload)
  attachNote = []
  render()
  // The row is gone: the student carries on from the button that adds files.
  document.getElementById('add-files')?.focus()
}

function tick(file, on, box) {
  if (on && pdfCount() >= ATTACH_LIMITS.pdfs) {
    box.checked = false
    attachNote = [`A guide can use ${ATTACH_LIMITS.pdfs} PDFs at most, counting the ones you added. Untick or remove one first.`]
    return render()
  }
  if (on && bytesSoFar() + (file.size || 0) > TOTAL_BYTES) {
    box.checked = false
    attachNote = ['The files together would be over 20 MB. Untick or remove one first.']
    return render()
  }
  picked = new Set(picked)
  if (on) picked.add(file.id)
  else picked.delete(file.id)
  attachNote = []
  render()
}

function canvasPicker() {
  const files = canvasFiles()
  if (!files.length) return null
  return el(
    'fieldset',
    { class: 'study-pick', 'aria-describedby': 'pick-hint' },
    el('legend', { text: 'PDFs from Canvas' }),
    el(
      'ul',
      { class: 'study-files' },
      files.map((file) =>
        el(
          'li',
          { 'data-key': file.id },
          el(
            'label',
            { class: 'file-row' },
            el('input', { type: 'checkbox', checked: Boolean(picked?.has(file.id)), onchange: (e) => tick(file, e.target.checked, e.target) }),
            el('span', { class: 'file-name', text: file.name }),
            el('span', { class: 'file-size num', text: sizeLabel(file.size || 0) }),
          ),
        ),
      ),
    ),
    el('p', { id: 'pick-hint', class: 'muted', text: 'Chrome may ask for permission to read files from Canvas.' }),
  )
}

function ownFiles() {
  const input = el('input', { type: 'file', id: 'attach', multiple: true, hidden: true, accept: 'application/pdf,image/jpeg,image/png,image/webp', 'aria-label': 'Add files', onchange: (e) => (addFiles([...e.target.files]), (e.target.value = '')) })
  return el(
    'div',
    { class: 'study-field study-attach', role: 'group', 'aria-labelledby': 'attach-label' },
    el('p', { id: 'attach-label', class: 'field-label', text: 'Your files (optional)' }),
    el('p', { id: 'attach-hint', class: 'muted', text: `A PDF or photos of your notes, as JPEG, PNG or WebP. Up to ${ATTACH_LIMITS.pdfs} PDFs in all, 10 MB each, and ${ATTACH_LIMITS.images} photos.` }),
    uploads.length
      ? el(
          'ul',
          { class: 'study-files' },
          uploads.map((upload) =>
            el(
              'li',
              { class: 'file-row', 'data-key': upload.id },
              el('span', { class: 'file-name', text: upload.name }),
              el('span', { class: 'file-size num', text: upload.data ? sizeLabel(upload.size) : 'Getting it ready' }),
              el('button', { class: 'btn ghost small', type: 'button', 'aria-label': `Remove ${upload.name}`, text: 'Remove', onclick: () => removeUpload(upload) }),
            ),
          ),
        )
      : null,
    input,
    el('div', { class: 'actions' }, el('button', { class: 'btn', id: 'add-files', type: 'button', 'aria-describedby': 'attach-hint', text: 'Add files', onclick: () => input.click() })),
  )
}

function form() {
  askMaterial()
  const remaking = Boolean(data.entry)
  const box = el('textarea', { id: 'notes', rows: 7, 'aria-describedby': 'notes-hint', oninput: (e) => (notes = e.target.value) })
  box.value = notes
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'form-title' },
      el('h2', { id: 'form-title', tabindex: -1, 'data-focus': true, text: remaking ? 'Make a new study guide' : 'Make a study guide' }),
      el('p', { text: 'Reads what your class has posted for this unit in Canvas, then writes practice questions spread over the days before the test.' }),
      remaking ? el('p', { class: 'study-note', text: 'A new guide replaces the one you have and clears your progress on it.' }) : null,
      el('div', { class: 'field study-field' }, el('label', { for: 'notes', text: 'Your notes (optional)' }), box, el('p', { id: 'notes-hint', class: 'muted', text: 'Paste class notes or a study sheet. The guide follows them first.' })),
      canvasPicker(),
      ownFiles(),
      attachNote.length ? el('div', { class: 'study-note', role: 'status' }, attachNote.map((line) => el('p', { text: line }))) : null,
      el(
        'div',
        { class: 'actions' },
        el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Make study guide', onclick: make }),
        remaking ? el('button', { class: 'btn', type: 'button', text: 'Keep this guide', onclick: () => go({ mode: 'home' }) }) : null,
      ),
      sentLine('muted study-small', 'Uses your Anthropic key. ', 'the notes, PDFs and photos you pick here'),
    ),
  ]
}

// ---- 4. making ----------------------------------------------------------------------

/** How full the bar is after `chars` of the reply: it grows quickly, then ever more slowly, and never reaches the end. */
const written = (chars) => 0.04 + 0.88 * (1 - Math.exp(-chars / 5000))

const STEP_SAYS = { read: 'Reading Canvas', write: 'Reading Canvas is done. Writing questions.', check: 'Writing questions is done. Checking answers.' }

function making() {
  const reading = ui.step === 'read'
  const checking = ui.step === 'check'
  const step = (label, state, extra = null) =>
    el(
      'li',
      { class: `study-step is-${state}` },
      el('span', { class: 'step-mark', 'aria-hidden': 'true' }, state === 'done' ? ICONS.check() : null),
      el('div', { class: 'step-text' }, el('span', { class: 'step-name', text: label }), el('span', { class: 'step-state', text: state === 'done' ? 'Done' : state === 'now' ? 'Working' : 'Waiting' }), extra),
    )
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'making-title' },
      el('h2', { id: 'making-title', tabindex: -1, 'data-focus': true, text: 'Making your study guide' }),
      el(
        'ol',
        { class: 'study-steps' },
        step('Reading Canvas', reading ? 'now' : 'done'),
        step('Writing questions', reading ? 'wait' : checking ? 'done' : 'now', ui.step === 'write' ? el('div', { class: 'focus-progress study-bar', role: 'progressbar', 'aria-label': 'Writing questions' }, el('span', { id: 'write-bar', style: `transform:scaleX(${written(ui.chars ?? 0).toFixed(3)})` })) : null),
        step('Checking answers', checking ? 'now' : 'wait'),
      ),
      el('p', { class: 'muted', text: 'This takes about a minute. Keep this tab open while the guide is made.' }),
      el('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite', text: STEP_SAYS[ui.step] ?? STEP_SAYS.read }),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: cancelMaking })),
    ),
  ]
}

function cancelMaking() {
  maker?.abort()
  maker = null
  go({ mode: 'form' })
}

/** The worker's errors arrive as `{ error, kind }`. Only the kind is used; one it doesn't name gets the plain screen. */
const WORKER_PROBLEMS = { login: 'canvas-login', address: 'canvas-login', network: 'offline', busy: 'canvas-busy', gone: 'gone', sample: 'sample' }
const workerProblem = (kind) => WORKER_PROBLEMS[kind] ?? 'wrong'

/**
 * Every request to Claude goes through here. It is also the one seam for working on this page outside
 * the extension: the stand-in worker (dev/fake-chrome.js) answers with canned replies, so no key is
 * needed and nothing is sent.
 */
async function claude(call, args) {
  if (!inExtension) return send('study-fake', { call, ...args })
  const lib = await import('../lib/claude.js')
  return lib[call]({ apiKey: data.aiKey, ...args })
}

/** What Canvas has, from the form's earlier ask when that worked, or asked for now. */
async function readMaterial() {
  const first = await askMaterial()
  if (first && !first.error) return first
  material = null
  return askMaterial()
}

async function make() {
  const mine = (maker = new AbortController())
  const stopped = () => mine.signal.aborted
  const fail = (kind) => stopped() || go({ mode: 'error', kind })
  try {
    const fromCanvas = tickedFiles()
    // Asked for on this click, both at once (a second ask would come too late to count as the click's).
    // Chrome answers straight away when the access is already there.
    const allowed = await requestOrigins(fromCanvas.length ? [...ANTHROPIC, ...FILES_ORIGINS] : ANTHROPIC).catch(() => false)
    if (!allowed) return fail(fromCanvas.length ? 'permission-files' : 'permission')
    go({ mode: 'making', step: 'read', chars: 0 })

    const found = await readMaterial()
    if (stopped()) return
    if (!found || found.error || !Array.isArray(found.sources)) return fail(workerProblem(found?.kind))
    // A Canvas PDF that can't be fetched is left out, and named on the guide afterwards.
    const fetched = []
    const unread = []
    for (const file of fromCanvas) {
      const got = await Promise.resolve()
        .then(() => send('study-file', { itemId, fileId: file.id }))
        .catch(() => null)
      if (stopped()) return
      if (got && !got.error && typeof got.data === 'string') fetched.push({ kind: 'pdf', name: got.name || file.name, mediaType: 'application/pdf', data: got.data, from: 'canvas' })
      else unread.push(file.name)
    }
    await Promise.all(preparing)
    if (stopped()) return
    const added = uploads.filter((u) => u.data).map(({ kind, name, mediaType, data: base }) => ({ kind, name, mediaType, data: base, from: 'upload' }))
    // Only what will really be sent, so "Built from" says what Claude saw.
    const attachments = usableAttachments([...fetched, ...added])
    for (const a of [...fetched, ...added]) if (!attachments.some((b) => b.name === a.name && b.from === a.from)) unread.push(a.name)

    const pasted = notes.trim()
    // Trimmed here, notes first, so what is saved as "Built from" is what was really sent.
    const sources = trimSources([...(pasted ? [{ kind: 'notes', title: 'Your notes', date: null, text: pasted }] : []), ...found.sources])
    const now = new Date()
    const model = data.model
    const { system, user, content } = buildPrompt({ item: data.item, sources, attachments, now })
    go({ mode: 'making', step: 'write', chars: 0 }, { focus: false })

    const onProgress = (chars) => {
      ui.chars = chars
      const fill = document.getElementById('write-bar')
      if (fill) fill.style.transform = `scaleX(${written(chars).toFixed(3)})`
    }
    const raw = await claude('makeGuide', { model, system, user, content, onProgress, signal: mine.signal })
    if (stopped()) return
    let guide = checkGuide(raw)

    // A second, cheaper model answers the multiple-choice questions from the same material. Any it
    // answers differently are dropped: a wrong key would otherwise mark the student wrong for being right.
    go({ mode: 'making', step: 'check' }, { focus: false })
    const choices = guide.questions.filter((q) => q.kind === 'choice').length
    let checked = { ran: true, dropped: 0, choices }
    if (choices) {
      try {
        const ask = buildCheckPrompt({ guide, sources, attachments })
        const answers = await claude('checkAnswers', { model, system: ask.system, content: ask.content, signal: mine.signal })
        if (stopped()) return
        // A reply that answers too little, or a check that would leave too few questions, isn't used:
        // the guide is kept unchecked, and the guide says so.
        const result = acceptCheck(guide, answers)
        guide = result.guide
        checked = { ran: result.ran, dropped: result.dropped.length, choices }
      } catch (error) {
        if (stopped() || error?.name === 'AbortError') return
        // The guide is still worth having: it is kept unchecked, and the guide says so.
        checked = { ran: false, dropped: 0, choices }
      }
    }

    const entry = {
      guide,
      sessions: planSessions(guide, data.item.dueAt ?? null, now),
      madeAt: now.toISOString(),
      model,
      sources: [
        ...sources.filter((source) => source.kind !== 'notes').map(({ kind, title }) => ({ kind, title })),
        ...attachments.map((a) => ({ kind: a.from === 'canvas' ? 'file' : 'upload', title: a.name })),
      ],
      skipped: found.skipped ?? [],
      unreadFiles: unread,
      usedNotes: sources.some((source) => source.kind === 'notes'),
      checked,
      progress: { answers: {}, sessionsDone: {} },
    }
    const saved = await send('study-save', { itemId, entry })
    if (stopped()) return
    if (saved?.error) return fail(saved.kind === 'gone' ? 'gone' : 'save')
    data = { ...data, entry }
    notes = ''
    material = null
    picked = null
    uploads = []
    attachNote = []
    maker = null
    opened.clear()
    go({ mode: 'home' })
  } catch (error) {
    // Only the kind of failure is read. The message is never shown: it could carry anything.
    // A 413 is the request being over Anthropic's size limit: the files picked are too big together.
    const kind = error?.status === 413 ? 'too-big' : (error?.kind ?? (error?.message === 'empty' ? 'empty' : navigator.onLine === false ? 'offline' : 'bad'))
    fail(kind)
  }
}

// ---- 5. errors ----------------------------------------------------------------------

const PROBLEMS = {
  key: ['Anthropic didn’t accept your key', 'Check the key in Settings, then try again.'],
  busy: ['Claude is busy right now', 'Wait a minute, then try again.'],
  offline: ['No internet connection', 'Check your connection, then try again.'],
  refused: ['Claude wouldn’t write a guide for this test', 'Try again, or add your notes so it has more to work from.'],
  unfinished: ['The guide came back unfinished', 'Try again. Nothing was saved, and a second try usually works.'],
  'too-big': ['Those files are too big to send together', 'Untick one and try again.'],
  'canvas-login': ['Canvas needs you to sign in again', 'Open Canvas in another tab and sign in, then try again.'],
  'canvas-busy': ['Canvas didn’t answer', 'Wait a minute, then try again.'],
  permission: ['Chrome needs your OK to reach Anthropic', 'Press Try again, then choose Allow when Chrome asks.'],
  'permission-files': ['Chrome needs your OK to reach Anthropic and read your PDFs', 'Press Try again, then choose Allow when Chrome asks. Or go back and untick the PDFs from Canvas.'],
  save: ['The guide couldn’t be saved', 'Try again. Nothing was kept from this try.'],
  gone: ['This test isn’t in your list any more', 'Canvas no longer lists it, so there is nothing to read for a guide.'],
  sample: ['There’s no sample guide for this test', 'The sample data has guides for its own tests only.'],
  wrong: ['Something went wrong', 'Try again. Nothing was saved from this try.'],
}
// Trying again can't help with these.
const NO_RETRY = ['gone', 'sample']
// Sending the same thing again can't work: the way on is back to the form to change it.
const BACK_FIRST = ['too-big']

function problem() {
  const [title, todo] = PROBLEMS[ui.kind] ?? PROBLEMS.unfinished
  const retry = !NO_RETRY.includes(ui.kind) && !BACK_FIRST.includes(ui.kind)
  const back = { class: retry ? 'btn ghost' : 'btn primary', type: 'button', ...(retry ? {} : { 'data-primary': true }) }
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'error-title' },
      el('h2', { id: 'error-title', tabindex: -1, 'data-focus': true, text: title }),
      el('p', { text: todo }),
      el(
        'div',
        { class: 'actions' },
        retry ? el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Try again', onclick: make }) : null,
        ui.kind === 'key' ? el('a', { class: 'btn', href: SETTINGS, text: 'Open Settings' }) : null,
        // With nothing to go back to on this page, the way out is the list.
        NO_RETRY.includes(ui.kind) && !data.entry
          ? el('a', { class: 'btn primary', href: DASHBOARD, 'data-primary': true, text: 'Back to Homework Lock' })
          : el('button', { ...back, text: ui.kind === 'refused' ? 'Add notes' : 'Go back', onclick: () => go({ mode: data.entry && !['refused', 'permission-files', ...BACK_FIRST].includes(ui.kind) ? 'home' : 'form' }) }),
      ),
    ),
  ]
}

// ---- 6. the guide -------------------------------------------------------------------

function builtFrom(entry) {
  const sources = entry.sources ?? []
  const inCanvas = sources.filter((s) => s.kind !== 'upload').length
  const things = inCanvas ? `${plural(inCanvas, 'thing')} in Canvas` : ''
  const label = `Built from ${listWords([things, entry.usedNotes ? 'your notes' : '', sources.some((s) => s.kind === 'upload') ? 'your files' : ''].filter(Boolean)) || 'the test’s title'}`
  if (!sources.length) return el('p', { class: 'study-quiet', text: label })
  const kinds = [...new Set(sources.map((s) => s.kind))]
  return disclosure(
    'sources',
    label,
    false,
    el(
      'dl',
      { class: 'study-sources' },
      kinds.map((kind) => el('div', {}, el('dt', { text: SOURCE_WORDS[kind] ?? 'Other' }), sources.filter((s) => s.kind === kind).map((s) => el('dd', { text: s.title || 'Untitled' })))),
      entry.usedNotes ? el('div', {}, el('dt', { text: SOURCE_WORDS.notes }), el('dd', { text: 'What you pasted when you made this guide' })) : null,
    ),
  )
}

function todayCard(entry, today, now) {
  const sessions = entry.sessions
  const head = (text) => el('h2', { id: 'today-title', tabindex: -1, 'data-focus': true, text })
  const misses = missedIds(entry)
  const practise = (label) => el('button', { class: 'btn', type: 'button', text: label, onclick: () => beginPractice() })
  if (today.state === 'ready') {
    const session = today.session
    const answers = entry.progress.answers
    const begun = session.questionIds.some((id) => answers[id]?.lastDay === dayKey(now))
    // The count is the plan's, as the Plan row says it. A later session also opens with a few from before.
    const planned = session.questionIds.filter((id) => !isFlagged(entry, id)).length
    const extra = startRun(entry, today.index).queue.filter((id) => !session.questionIds.includes(id)).length
    const count = `${plural(planned, 'question')}${extra ? `, plus ${extra} to go over from last time` : ''}.`
    const what = {
      learn: 'One question at a time. A missed one comes back until you get it right.',
      relearn: extra ? 'Starts with the ones you missed or weren’t sure of, then the rest.' : '',
      mock: 'Like the real thing: no answers until the end.',
    }[session.kind]
    return el(
      'section',
      { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
      head(`Session ${today.index + 1} of ${sessions.length}: ${KIND_WORDS[session.kind].toLowerCase()}`),
      el('p', {}, el('span', { class: 'num', text: count }), what ? ` ${what}` : null),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: begun ? 'Continue' : 'Start today’s session', onclick: () => beginSession(today.index, begun) })),
    )
  }
  if (today.state === 'finished') {
    return el(
      'section',
      { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
      head(`You’ve finished ${COUNT_WORDS[sessions.length] ?? 'every session'}.`),
      el('p', { text: misses.length ? `${plural(misses.length, 'question')} still to get right. The score by topic is below.` : 'Nothing left that you missed. The score by topic is below.' }),
      misses.length ? el('div', { class: 'actions' }, practise('Practice misses')) : null,
    )
  }
  const when = dayInSentence(today.session.day, now)
  return el(
    'section',
    { class: 'card study-card study-today', 'aria-labelledby': 'today-title' },
    head(today.state === 'done' ? 'Done for today' : today.index === 0 ? `Your first session is ${when}` : 'Nothing to do today'),
    el('p', { text: `${today.state === 'later' && today.index === 0 ? '' : `Next session ${when}. `}Spacing them out is what makes it stick.` }),
    // Before its day a session can still be started (nothing else was done today); after today's, only practice is offered.
    el('div', { class: 'actions' }, today.state === 'later' ? el('button', { class: 'btn', type: 'button', text: 'Start it now', onclick: () => beginSession(today.index, false) }) : practise('Practice anyway')),
  )
}

function plan(entry, today) {
  const done = entry.progress.sessionsDone
  return el(
    'section',
    { class: 'card study-card', 'aria-labelledby': 'plan-title' },
    el('h2', { id: 'plan-title', text: 'Plan' }),
    el(
      'ol',
      { class: 'study-plan' },
      entry.sessions.map((session, i) => {
        const isDone = Boolean(done[i])
        const isNow = today.state === 'ready' && today.index === i
        return el(
          'li',
          { class: isDone ? 'is-done' : isNow ? 'is-now' : null },
          el('span', { class: 'plan-day num', text: dateOf(session.day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) }),
          el('span', { class: 'plan-what' }, el('span', { class: 'plan-kind', text: KIND_WORDS[session.kind] ?? 'Session' }), el('span', { class: 'plan-count num', text: plural(session.questionIds.filter((id) => !isFlagged(entry, id)).length, 'question') })),
          isDone ? el('span', { class: 'plan-state is-done' }, ICONS.check(), 'Done') : isNow ? el('span', { class: 'plan-state is-now', text: 'Today' }) : el('span', { class: 'plan-state' }),
        )
      }),
    ),
  )
}

function topicRows(rows) {
  return el(
    'ul',
    { class: 'study-topics' },
    rows.map((row) => el('li', {}, el('span', { class: 'topic-name', text: row.topic }), el('span', { class: 'topic-count num', text: `${row.known} of ${row.total}` }), bar(row.total ? row.known / row.total : 0))),
  )
}

function progressCard(entry) {
  const m = mastery(entry)
  return el(
    'section',
    { class: 'card study-card', 'aria-labelledby': 'progress-title' },
    el('h2', { id: 'progress-title', text: 'Progress' }),
    el('p', { class: 'study-known' }, 'Known ', el('strong', { class: 'num', text: String(m.known) }), ` of ${m.total}`),
    bar(m.total ? m.known / m.total : 0, 'is-main'),
    m.byTopic.length ? topicRows(m.byTopic) : null,
  )
}

function outline(entry) {
  const { topics = [], terms = [] } = entry.guide
  if (!topics.length && !terms.length) return null
  const untouched = !Object.keys(entry.progress.sessionsDone).length
  return el(
    'section',
    { class: 'card study-card study-fold' },
    disclosure(
      'outline',
      'What’s on it',
      untouched,
      topics.length ? el('h3', { text: 'Topics' }) : null,
      topics.length ? el('ul', { class: 'study-list' }, topics.map((topic) => el('li', { text: topic }))) : null,
      terms.length ? el('h3', { text: 'Key terms' }) : null,
      terms.length ? el('dl', { class: 'study-terms' }, terms.map((t) => el('div', {}, el('dt', { text: t.term }), el('dd', { text: t.meaning })))) : null,
    ),
  )
}

function guideActions() {
  // A sample guide isn't the student's to remake or delete.
  if (data.demo) return null
  // The question opens with focus on the safe answer; answering "keep" puts focus back on the button that asked.
  const ask = (name) => () => {
    const from = asking
    asking = name
    render()
    const buttons = app.querySelectorAll('.study-ask .btn')
    buttons[name ? buttons.length - 1 : from === 'delete' ? 1 : 0]?.focus()
  }
  if (asking === 'remake') {
    return el(
      'div',
      { class: 'study-ask', role: 'group', 'aria-label': 'Remake guide' },
      el('p', { text: 'Remaking clears your progress on this guide.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Remake', onclick: () => ((asking = null), go({ mode: 'form' })) }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep this guide', onclick: ask(null) })),
    )
  }
  if (asking === 'delete') {
    return el(
      'div',
      { class: 'study-ask', role: 'group', 'aria-label': 'Delete guide' },
      el('p', { text: 'Delete this guide and your progress on it? This can’t be undone.' }),
      el('div', { class: 'actions' }, el('button', { class: 'btn danger', type: 'button', text: 'Delete guide', onclick: removeGuide }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep it', onclick: ask(null) })),
    )
  }
  return el('div', { class: 'study-ask actions', role: 'group', 'aria-label': 'This guide' }, el('button', { class: 'btn ghost', type: 'button', text: 'Remake guide', onclick: ask('remake') }), el('button', { class: 'btn ghost', type: 'button', text: 'Delete guide', onclick: ask('delete') }))
}

/** One quiet line about the second model's check, only when there is something to say. */
function checkLine(entry) {
  const checked = entry.checked
  if (!checked) return null
  if (!checked.ran) return el('p', { class: 'study-quiet', text: 'Answers weren’t double-checked this time.' })
  if (!checked.dropped) return null
  const many = checked.choices && checked.dropped > checked.choices / 2
  return el('p', { class: 'study-quiet', text: `Checked by a second model: ${plural(checked.dropped, 'question')} removed.${many ? ' Check the rest against your notes.' : ''}` })
}

function unflag(id) {
  const { [id]: _back, ...flagged } = data.entry.progress.flagged ?? {}
  keep({ ...data.entry.progress, flagged })
  render()
}

/** The questions the student said have a wrong answer, each with a way to put it back. */
function flaggedList(entry) {
  const flagged = questionsOf(entry).filter((q) => isFlagged(entry, q.id))
  if (!flagged.length) return null
  return disclosure(
    'flagged',
    `Flagged as wrong: ${flagged.length}`,
    false,
    el('p', { class: 'study-quiet', text: 'These don’t come up in your sessions. Undo puts one back.' }),
    el(
      'ul',
      { class: 'study-flagged' },
      flagged.map((q) =>
        el(
          'li',
          { 'data-key': q.id },
          el('div', { class: 'flag-text' }, el('p', { class: 'flag-prompt', text: q.prompt }), el('p', { class: 'study-quiet', text: `Answer it gave: ${q.answer}` })),
          el('button', { class: 'btn small', type: 'button', 'aria-label': `Undo flag: ${q.prompt.slice(0, 80)}`, text: 'Undo', onclick: () => unflag(q.id) }),
        ),
      ),
    ),
  )
}

async function removeGuide() {
  asking = null
  await send('study-delete', { itemId })
  data = { ...data, entry: null }
  opened.clear()
  go({ mode: 'home' })
}

function home() {
  const entry = data.entry
  const now = new Date()
  const today = todaysSession(entry, now)
  const skipped = (entry.skipped ?? []).map((name) => SKIPPED_WORDS[name] ?? String(name).toLowerCase().replace(/[^a-z ]+/g, ' ').trim()).filter(Boolean)
  const thin = entry.guide.basis === 'title'
  return [
    header(),
    thin
      ? el(
          'div',
          { class: 'study-note', role: 'note' },
          el('p', { text: 'Canvas had almost nothing for this test, so this guide covers the usual material for the topic. Check it against your notes.' }),
          data.demo ? null : el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Add notes and remake', onclick: () => go({ mode: 'form' }) })),
        )
      : null,
    todayCard(entry, today, now),
    plan(entry, today),
    progressCard(entry),
    outline(entry),
    el(
      'footer',
      { class: 'study-foot' },
      thin ? null : builtFrom(entry),
      skipped.length ? el('p', { class: 'study-quiet', text: `Couldn’t read: ${skipped.join(', ')}` }) : null,
      entry.unreadFiles?.length ? el('p', { class: 'study-quiet', text: `Couldn’t use these files: ${entry.unreadFiles.join(', ')}` }) : null,
      checkLine(entry),
      flaggedList(entry),
      guideActions(),
    ),
  ]
}

// ---- 7. a session -------------------------------------------------------------------

/** Keep the student's progress here and in the worker. Cheap, and it survives a closed tab. */
function keep(progress, studiedToday = false) {
  data.entry = { ...data.entry, progress }
  // A failed save doesn't stop the session: the runner says so quietly until a later save goes through.
  const saved = (ok) => {
    unsaved = !ok
    const line = document.getElementById('unsaved')
    if (line) line.textContent = unsaved ? UNSAVED : ''
  }
  Promise.resolve()
    .then(() => send('study-progress', { itemId, progress, studiedToday }))
    .then((result) => saved(Boolean(result) && !result.error && result.ok !== false), () => saved(false))
}
const UNSAVED = 'Couldn’t save that answer. Your progress may be missing next time.'

function beginSession(index, resume) {
  let run = startRun(data.entry, index)
  if (resume) {
    // Picking a session back up: what was already answered right today isn't asked again.
    const answers = data.entry.progress.answers
    const today = dayKey(new Date())
    const left = run.queue.filter((id) => !(answers[id]?.lastDay === today && lastRight(answers[id])))
    // Everything was answered right before the tab was closed: the session is over, not starting again.
    if (run.queue.length && !left.length) {
      ui = { mode: 'run', run: { ...run, queue: [] }, index, results: new Map() }
      return endRun()
    }
    run = { ...run, queue: left }
  }
  startRunning(run, index)
}

/** A run outside the plan: what was missed, or a short mix when nothing was. Never counts as a session. */
function beginPractice() {
  const misses = missedIds(data.entry)
  const queue = misses.length ? misses : askable(data.entry).slice(0, 10).map((q) => q.id)
  startRunning({ kind: 'practice', queue, asked: 0, right: 0, missed: [] }, null)
}

function startRunning(run, index) {
  if (!run.queue.length) {
    // Nothing to ask. A session like that is marked finished, and the guide shows what comes next.
    skipEmptySessions()
    return go({ mode: 'home' })
  }
  go({ mode: 'run', run, index, total: new Set(run.queue).size, turn: 0, ...FRESH_TURN, leaving: false, results: new Map(), explained: new Set() })
}

const currentQuestion = () => byId(data.entry).get(ui.run.queue[0])
/** What a new question starts with. `marking` is Claude's mark of a written answer, `explain` the "Explain more" panel. */
const FRESH_TURN = { shown: null, typed: '', picked: null, sure: null, before: null, marking: null, checker: null, typedSent: false, explain: null, notice: '' }

/** An answer to the question on screen. `chosen` is the option picked, for a choice question. */
function answer(right, chosen = null) {
  const q = currentQuestion()
  const before = data.entry.progress
  keep(recordAnswer(before, q.id, right, null, new Date()))
  ui.results.set(q.id, { right, chosen, typed: ui.typed.trim() })
  ui.run = answerRun(ui.run, q.id, right)
  return { q, before }
}

function choose(option) {
  const q = currentQuestion()
  if (!q || ui.shown) return
  if (ui.run.kind === 'mock') {
    // A practice test gives nothing away: the pick can change until Next.
    ui.picked = option
    return render()
  }
  const { before } = answer(option === q.answer, option)
  ui.shown = { q, right: option === q.answer, chosen: option }
  ui.before = before
  render({ focus: true })
}

function reveal() {
  ui.shown = { q: currentQuestion(), revealed: true }
  render({ focus: true })
}

/** "Got it" moves on. "Missed it" stays, so the student can ask for more on it before going on. */
function selfMark(right) {
  if (!ui.shown?.revealed || ui.shown.marked != null) return
  stopChecking()
  answer(right)
  if (right) return next()
  ui.shown = { ...ui.shown, marked: false }
  render({ focus: true })
}

/** "This answer looks wrong": the question is flagged, leaves this run and every later one, and the next comes up. */
function flagWrong() {
  const q = ui.shown?.q
  if (!q) return
  stopExplaining()
  keep(flagQuestion(data.entry.progress, q.id, new Date()))
  ui.results.delete(q.id)
  ui.run = dropFromRun(ui.run, q.id)
  ui.total = Math.max(0, ui.total - 1)
  stopChecking()
  const notice = 'Removed. It won’t come up again.'
  if (!ui.run.queue.length) {
    ui.notice = notice
    return finishRun()
  }
  go({ ...ui, turn: ui.turn + 1, ...FRESH_TURN, notice })
}

const MARKS = {
  right: { words: 'Right', icon: ICONS.check, cls: 'is-right' },
  partly: { words: 'Partly right', icon: ICONS.partly, cls: 'is-partly' },
  wrong: { words: 'Not right', icon: ICONS.cross, cls: 'is-wrong' },
}

/** "Check my answer": Claude marks what the student typed. They can still mark it either way. */
async function checkMine() {
  const shown = ui.shown
  const typed = ui.typed.trim()
  if (!shown?.revealed || !typed || ui.marking || !canAsk()) return
  const controller = new AbortController()
  ui.marking = 'busy'
  ui.checker = controller
  // From here what they typed has been sent, so "Explain more" may send it too.
  ui.typedSent = true
  render()
  let marking = 'failed'
  try {
    const ask = buildMarkPrompt({ question: shown.q, answerText: typed })
    const result = await claude('markAnswer', { system: ask.system, user: ask.user, signal: controller.signal })
    if (MARKS[result?.verdict]) marking = { verdict: result.verdict, feedback: String(result.feedback ?? '').trim() }
  } catch {
    // Said on the page as "Couldn't check it": the student marks it themselves, as without a key.
  }
  if (ui.checker === controller) ui.checker = null
  if (controller.signal.aborted || ui.mode !== 'run' || ui.shown !== shown) return
  ui.marking = marking
  render({ focus: true })
}

function stopExplaining() {
  ui.explain?.controller?.abort()
}

/** Stops a "Check my answer" still on its way: on leave, next, or once the student marks it themself. */
function stopChecking() {
  ui.checker?.abort()
  ui.checker = null
  if (ui.marking === 'busy') ui.marking = null
}

/** "Explain more" after a miss: Claude's longer explanation streams into the answer panel. Once per question per run. */
async function explainMore() {
  const shown = ui.shown
  const q = shown?.q
  if (!q || !canAsk() || ui.explained.has(q.id) || ui.explain?.busy) return
  ui.explained.add(q.id)
  const mine = { text: '', busy: true, failed: false, controller: new AbortController() }
  ui.explain = mine
  render()
  const show = (text) => {
    mine.text = text
    const box = document.getElementById('explain-text')
    if (box && ui.explain === mine) box.textContent = text
  }
  try {
    // A typed answer goes only if "Check my answer" already sent it; the privacy page promises no more.
    const ask = buildExplainPrompt({ question: q, chosen: shown.chosen ?? (ui.typedSent ? ui.typed.trim() : ''), sources: data.entry.sources ?? [] })
    const text = await claude('explainQuestion', { model: data.entry.model ?? data.model, system: ask.system, user: ask.user, onText: show, signal: mine.controller.signal })
    if (typeof text === 'string' && text) mine.text = text
  } catch (error) {
    // Stopped by the student: what came is kept. A failure that left nothing can be tried again.
    if (!mine.controller.signal.aborted && error?.name !== 'AbortError') {
      mine.failed = true
      if (!mine.text) ui.explained.delete(q.id)
    }
  }
  mine.busy = false
  if (ui.mode === 'run' && ui.explain === mine) render()
}

/** "How sure were you?": the answer is recorded again from the progress before it, this time with the rating. */
function rate(sure) {
  ui.sure = sure
  keep(recordAnswer(ui.before, ui.shown.q.id, true, sure, new Date()))
  render()
}

function next() {
  stopExplaining()
  stopChecking()
  if (ui.run.kind === 'mock' && !ui.shown) {
    const q = currentQuestion()
    if (q.kind === 'choice') {
      if (ui.picked == null) return
      answer(ui.picked === q.answer, ui.picked)
    } else {
      // Written answers in a practice test are marked by the student at the end.
      ui.results.set(q.id, { right: null, chosen: null, typed: ui.typed.trim() })
      ui.run = { ...ui.run, queue: ui.run.queue.slice(1) }
    }
  }
  if (!ui.run.queue.length) return finishRun()
  go({ ...ui, turn: ui.turn + 1, ...FRESH_TURN })
}

function finishRun() {
  const unmarked = [...ui.results].filter(([, result]) => result.right === null)
  if (unmarked.length) return go({ ...ui, mode: 'mark' })
  endRun()
}

function endRun() {
  const session = ui.index != null
  keep(session ? finishSession(data.entry.progress, ui.index, new Date()) : data.entry.progress, true)
  go({ ...ui, mode: 'end' })
  if (session) {
    const at = app.querySelector('[data-focus]')?.getBoundingClientRect()
    if (at) confetti(at.left + Math.min(at.width, 160) / 2, at.top + at.height / 2)
  }
}

function leave() {
  stopExplaining()
  stopChecking()
  go({ mode: 'home' })
}

function leaveBar() {
  if (!ui.leaving) return el('p', { class: 'run-leave' }, el('button', { class: 'linklike', type: 'button', text: 'Leave session', onclick: () => ((ui.leaving = true), render({ focus: false }), app.querySelector('.run-leave .btn')?.focus()) }))
  return el(
    'div',
    { class: 'run-leave is-asking', role: 'group', 'aria-label': 'Leave session' },
    el('p', { text: 'Leave session? Your answers are saved.' }),
    el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', text: 'Leave', onclick: leave }), el('button', { class: 'btn ghost', type: 'button', text: 'Keep going', onclick: () => ((ui.leaving = false), render({ focus: true })) })),
  )
}

/** The explanation and where it came from, under an answer. */
const because = (q) => [q.explanation ? el('p', { class: 'run-why', text: q.explanation }) : null, q.basedOn ? el('p', { class: 'run-from', text: `From: ${q.basedOn}` }) : null]

function options(q) {
  const shown = ui.shown
  if (!shown) {
    return el(
      'div',
      { class: 'run-options', role: 'group', 'aria-label': 'Answers' },
      q.options.map((option, i) =>
        el('button', { class: 'run-option', type: 'button', 'aria-pressed': ui.run.kind === 'mock' ? String(ui.picked === option) : null, 'aria-keyshortcuts': String(i + 1), onclick: () => choose(option) }, el('span', { class: 'option-key', 'aria-hidden': 'true', text: String(i + 1) }), el('span', { class: 'option-text', text: option })),
      ),
    )
  }
  // Locked: each option says what it was in words and with a mark, never by colour alone.
  return el(
    'ul',
    { class: 'run-options is-locked', 'aria-label': 'Answers' },
    q.options.map((option) => {
      const right = option === q.answer
      const mine = option === shown.chosen
      const words = right ? (mine ? 'Your answer, and it’s right' : 'Right answer') : mine ? 'Your answer' : null
      return el('li', { class: `run-option ${right ? 'is-right' : mine ? 'is-wrong' : ''}`.trim() }, el('span', { class: 'option-key', 'aria-hidden': 'true' }, right ? ICONS.check() : mine ? ICONS.cross() : null), el('span', { class: 'option-text' }, option, words ? el('span', { class: 'option-says', text: words }) : null))
    }),
  )
}

function sureRow() {
  return el(
    'div',
    { class: 'run-sure', role: 'group', 'aria-labelledby': 'sure-label' },
    el('span', { id: 'sure-label', class: 'muted', text: 'How sure were you?' }),
    el('div', { class: 'tabs' }, [['guessed', 'Guessed'], ['unsure', 'Unsure'], ['knew', 'Knew it']].map(([value, label]) => el('button', { type: 'button', 'aria-pressed': String(ui.sure === value), text: label, onclick: () => rate(value) }))),
  )
}

/** Claude's longer explanation, inside the answer panel. The text is replaced as it streams in. */
function explainPanel() {
  const ex = ui.explain
  if (!ex) return null
  const stopped = !ex.busy && !ex.failed && ex.controller.signal.aborted
  return el(
    'div',
    { class: 'run-explain' },
    el('p', { class: 'run-label', text: 'More on this' }),
    el('p', { id: 'explain-text', class: 'run-explain-text', 'aria-live': 'polite', text: ex.text }),
    // Hidden by the stylesheet as soon as the first words arrive, without a redraw.
    ex.busy ? el('p', { class: 'study-quiet explain-wait', text: 'Writing an explanation…' }) : null,
    ex.failed ? el('p', { class: 'study-quiet', text: ex.text ? 'The rest didn’t come through.' : 'Couldn’t explain it right now. Try again in a minute.' }) : null,
    stopped ? el('p', { class: 'study-quiet', text: 'Stopped.' }) : null,
    ex.busy ? el('div', {}, el('button', { class: 'btn small', type: 'button', text: 'Stop', onclick: stopExplaining })) : null,
  )
}

/** Whether Claude can be asked about a question. Not without a key, as in the sample data: the student marks it themself. */
const canAsk = () => Boolean(data.aiKey)

/** "Explain more", once per question per run, while the answer is wrong on screen. */
const explainButton = (q) => (!canAsk() || ui.explained.has(q.id) ? null : el('button', { class: 'btn', type: 'button', text: 'Explain more', onclick: explainMore }))

/** The quiet way out for a question whose answer is itself wrong. Never the main button. */
const flagRow = () => el('p', { class: 'run-flag' }, el('button', { class: 'linklike', type: 'button', text: 'This answer looks wrong', onclick: flagWrong }))

/** Claude's mark of a typed answer, in words and a mark, never colour alone. */
function markingNote() {
  const marking = ui.marking
  if (!marking || marking === 'busy') return null
  if (marking === 'failed') return el('p', { class: 'run-check', id: 'check-says', tabindex: -1, 'data-focus': true, role: 'status', text: 'Couldn’t check it. Mark it yourself.' })
  const mark = MARKS[marking.verdict]
  return el(
    'div',
    { class: `run-check ${mark.cls}`, role: 'status' },
    el('p', { class: 'run-verdict', id: 'check-says', tabindex: -1, 'data-focus': true }, mark.icon(), `Claude’s mark: ${mark.words}`),
    marking.feedback ? el('p', { text: marking.feedback }) : null,
  )
}

function run() {
  const kind = ui.run.kind
  const mock = kind === 'mock'
  const shown = ui.shown
  const q = shown?.q ?? currentQuestion()
  // A missed question comes back, so the number is how many different questions have come up: it never
  // passes the total. The bar is how many are finished with.
  const left = new Set(ui.run.queue).size
  const answeredNow = shown && (!shown.revealed || shown.marked != null)
  const doneCount = ui.total - left
  const number = Math.min(ui.total, new Set([...ui.results.keys(), q.id]).size)
  const again = ui.results.has(q.id) && !answeredNow
  const last = answeredNow ? !ui.run.queue.length : mock && ui.run.queue.length === 1
  const open = q.kind !== 'choice'
  const typedBox = () => {
    const box = el('textarea', { id: 'typed', rows: 4, 'aria-describedby': 'typed-hint', oninput: (e) => (ui.typed = e.target.value) })
    box.value = ui.typed
    const hint = mock || !canAsk() ? 'Only for you. It isn’t checked or sent anywhere.' : 'Stays on this device unless you press Check my answer.'
    return el('div', { class: 'field study-field' }, el('label', { for: 'typed', text: 'Your answer (optional)' }), box, el('p', { id: 'typed-hint', class: 'muted', text: hint }))
  }
  const nextButton = (disabled = false) => el('button', { class: 'btn primary', type: 'button', 'data-primary': true, disabled, text: last ? (mock ? 'Finish test' : 'Finish session') : 'Next', onclick: next })

  let body
  if (!open && !shown) {
    body = [options(q), mock ? el('div', { class: 'actions' }, nextButton(ui.picked == null)) : null]
  } else if (!open) {
    body = [
      options(q),
      el(
        'div',
        { class: `run-result ${shown.right ? 'is-right' : 'is-wrong'}`, 'data-appear': `result:${ui.turn}` },
        el('p', { class: 'run-verdict', id: 'verdict', tabindex: -1, 'data-focus': true }, shown.right ? ICONS.check() : ICONS.cross(), shown.right ? 'Right' : `Not quite. The answer is: ${q.answer}`),
        because(q),
        explainPanel(),
      ),
      shown.right ? sureRow() : null,
      el('div', { class: 'actions' }, nextButton(), shown.right ? null : explainButton(q)),
      flagRow(),
    ]
  } else if (mock) {
    body = [typedBox(), el('div', { class: 'actions' }, nextButton())]
  } else if (!shown) {
    body = [typedBox(), el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Show answer', onclick: reveal }))]
  } else {
    const typed = ui.typed.trim()
    const marked = shown.marked === false
    // Claude's mark picks the button the student would most likely press; either can still be pressed.
    const suggest = ui.marking?.verdict ? (ui.marking.verdict === 'right' ? 'got' : 'missed') : null
    const markButton = (which, right, label, key) =>
      el('button', { class: suggest === which ? 'btn primary' : 'btn', type: 'button', 'data-primary': suggest === which || null, 'aria-keyshortcuts': key, onclick: () => selfMark(right) }, el('span', { class: 'option-key', 'aria-hidden': 'true', text: key }), label)
    const noteFocus = ui.marking && ui.marking !== 'busy'
    body = [
      typed
        ? el(
            'div',
            { class: 'run-mine' },
            el('p', { class: 'run-label', text: 'You wrote' }),
            el('p', { class: 'run-typed', text: typed }),
            canAsk() && (!ui.marking || ui.marking === 'busy') ? el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', disabled: ui.marking === 'busy', text: ui.marking === 'busy' ? 'Checking…' : 'Check my answer', onclick: checkMine })) : null,
            markingNote(),
          )
        : null,
      el(
        'div',
        { class: 'run-result', 'data-appear': `answer:${ui.turn}` },
        el('p', { class: 'run-label', id: 'verdict', tabindex: -1, 'data-focus': noteFocus || marked ? null : true, text: 'Answer' }),
        el('p', { class: 'run-answer', text: q.answer }),
        because(q),
        explainPanel(),
      ),
      marked
        ? el(
            'div',
            { class: 'run-mark' },
            el('p', { class: 'run-verdict', id: 'marked', tabindex: -1, 'data-focus': true }, ICONS.cross(), 'Marked as missed. It comes back later in this session.'),
            el('div', { class: 'actions' }, nextButton(), explainButton(q)),
          )
        : el(
            'div',
            { class: 'run-mark', role: 'group', 'aria-labelledby': 'mark-label' },
            el('p', { id: 'mark-label', class: 'muted', text: 'How did you do?' }),
            el('div', { class: 'actions' }, markButton('got', true, 'Got it', '1'), markButton('missed', false, 'Missed it', '2')),
          ),
      flagRow(),
    ]
  }

  return [
    header(),
    el(
      'section',
      { class: 'card study-card run-card', 'aria-label': kind === 'practice' ? 'Practice' : KIND_WORDS[kind] },
      el('div', { class: 'run-top' }, el('p', { class: 'run-count num', text: `Question ${number} of ${ui.total}` }), el('p', { class: 'run-topic', text: q.topic })),
      bar(ui.total ? doneCount / ui.total : 0),
      el('p', { class: 'study-quiet run-unsaved', id: 'unsaved', role: 'status', text: unsaved ? UNSAVED : '' }),
      ui.notice ? el('p', { class: 'study-quiet', role: 'status', text: ui.notice }) : null,
      mock ? el('p', { class: 'study-quiet', text: 'Practice test: answers at the end' }) : again ? el('p', { class: 'study-quiet', text: 'You missed this one earlier. Try it again.' }) : null,
      el('h2', { class: `run-prompt${q.prompt.length > 180 ? ' is-long' : ''}`, id: 'prompt', tabindex: -1, 'data-focus': shown ? null : true, 'data-appear': `q:${ui.turn}`, text: q.prompt }),
      body,
    ),
    leaveBar(),
  ]
}

/** After a practice test: the student marks what they wrote against the model answers. */
function mark() {
  const questions = byId(data.entry)
  const waiting = [...ui.results].filter(([, result]) => result.right === null || result.marked)
  const set = (id, right) => () => {
    ui.results.set(id, { ...ui.results.get(id), right, marked: true })
    render()
  }
  const finish = () => {
    for (const [id, result] of ui.results) {
      if (!(result.right === null || result.marked)) continue
      const right = result.right === true
      keep(recordAnswer(data.entry.progress, id, right, null, new Date()))
      ui.results.set(id, { ...result, right, marked: false })
      ui.run = { ...ui.run, asked: ui.run.asked + 1, right: ui.run.right + (right ? 1 : 0), missed: right ? ui.run.missed : [...ui.run.missed, id] }
    }
    endRun()
  }
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'mark-title' },
      el('h2', { id: 'mark-title', tabindex: -1, 'data-focus': true, text: 'Check your written answers' }),
      el('p', { class: 'muted', text: 'Compare what you wrote with the answer, then mark each one. Anything you don’t mark counts as missed.' }),
      el(
        'ol',
        { class: 'study-review' },
        waiting.map(([id, result]) => {
          const q = questions.get(id)
          return el(
            'li',
            { 'data-key': id },
            el('p', { class: 'review-prompt', text: q.prompt }),
            el('p', { class: 'run-label', text: 'You wrote' }),
            el('p', { class: 'run-typed', text: result.typed || 'Nothing' }),
            el('p', { class: 'run-label', text: 'Answer' }),
            el('p', { class: 'run-answer', text: q.answer }),
            because(q),
            el('div', { class: 'tabs', role: 'group', 'aria-label': `How did you do on ${q.prompt.slice(0, 60)}` }, el('button', { type: 'button', 'aria-pressed': String(result.right === true), text: 'Got it', onclick: set(id, true) }), el('button', { type: 'button', 'aria-pressed': String(result.right === false), text: 'Missed it', onclick: set(id, false) })),
          )
        }),
      ),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'See your score', onclick: finish })),
    ),
  ]
}

function end() {
  const entry = data.entry
  const now = new Date()
  const kind = ui.run.kind
  const m = mastery(entry)
  const questions = byId(entry)
  const asked = [...ui.results.keys()]
  const missed = asked.filter((id) => ui.run.missed.includes(id))
  const firstTime = asked.length - missed.length
  const today = todaysSession(entry, now)
  const upNext =
    today.state === 'finished'
      ? kind === 'practice'
        ? ''
        : `That was the last session. ${data.item.dueAt ? `The test is ${dayInSentence(dayKey(new Date(data.item.dueAt)), now)}.` : ''}`.trim()
      : `Next session ${dayInSentence(today.session.day > dayKey(now) ? today.session.day : dayKey(new Date(now.getTime() + 86_400_000)), now)}: ${KIND_WORDS[today.session.kind].toLowerCase()}.`
  const topics = [...new Set(asked.map((id) => questions.get(id).topic))].map((topic) => {
    const ids = asked.filter((id) => questions.get(id).topic === topic)
    return { topic, total: ids.length, known: ids.filter((id) => !missed.includes(id)).length }
  })
  return [
    header(),
    el(
      'section',
      { class: 'card study-card', 'aria-labelledby': 'end-title' },
      el('h2', { id: 'end-title', tabindex: -1, 'data-focus': true, text: kind === 'practice' ? 'Practice done' : 'Session done' }),
      ui.notice ? el('p', { class: 'study-quiet', role: 'status', text: ui.notice }) : null,
      // Nothing was asked in this sitting when a session is picked back up with every answer already in.
      !asked.length
        ? null
        : kind === 'mock'
          ? el('p', { class: 'study-known' }, 'Score ', el('strong', { class: 'num', text: String(firstTime) }), ` of ${asked.length}`)
          : el('p', {}, el('span', { class: 'num', text: `${firstTime} of ${asked.length}` }), ' right first time.'),
      kind === 'mock' && topics.length ? topicRows(topics) : null,
      el('p', { class: 'num', text: `Known ${m.known} of ${m.total} in the whole guide.` }),
      upNext ? el('p', { class: 'muted', text: upNext }) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', 'data-primary': true, text: 'Back to guide', onclick: () => go({ mode: 'home' }) })),
    ),
    kind === 'mock' && missed.length
      ? el(
          'section',
          { class: 'card study-card', 'aria-labelledby': 'missed-title' },
          el('h2', { id: 'missed-title', text: 'What you missed' }),
          el(
            'ol',
            { class: 'study-review' },
            missed.map((id) => {
              const q = questions.get(id)
              const result = ui.results.get(id)
              const yours = result.chosen ?? result.typed
              return el('li', {}, el('p', { class: 'review-prompt', text: q.prompt }), yours ? el('p', { class: 'run-label', text: 'You answered' }) : null, yours ? el('p', { class: 'run-typed', text: yours }) : null, el('p', { class: 'run-label', text: 'Answer' }), el('p', { class: 'run-answer', text: q.answer }), because(q))
            }),
          ),
        )
      : null,
  ]
}

const SCREENS = { nokey: noKey, form, making, error: problem, home, run, mark, end }

// ---- keyboard -----------------------------------------------------------------------

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey) return
  const typing = ['TEXTAREA', 'INPUT', 'SELECT'].includes(event.target?.tagName)
  const inRun = ui.mode === 'run'
  if (event.key === 'Escape' && inRun) {
    event.preventDefault()
    ui.leaving = !ui.leaving
    render({ focus: !ui.leaving })
    if (ui.leaving) app.querySelector('.run-leave .btn')?.focus()
    return
  }
  if (event.key === 'Enter') {
    // Enter on a button, link or disclosure is that control's own. In a text box it is a new line, unless held with Ctrl or Cmd.
    const own = event.target?.closest?.('button, a, summary')
    if (own || (typing && !(event.metaKey || event.ctrlKey))) return
    const primary = app.querySelector('[data-primary]:not(:disabled)')
    if (!primary) return
    event.preventDefault()
    primary.click()
    return
  }
  if (!inRun || typing || event.metaKey || event.ctrlKey || ui.leaving) return
  const n = Number(event.key)
  if (!Number.isInteger(n) || n < 1) return
  const q = currentQuestion()
  if (!ui.shown && q?.kind === 'choice' && n <= q.options.length) {
    event.preventDefault()
    choose(q.options[n - 1])
    if (ui.run.kind === 'mock') app.querySelectorAll('.run-option')[n - 1]?.focus()
  } else if (ui.shown?.revealed && n <= 2) {
    event.preventDefault()
    selfMark(n === 1)
  }
})

// ---- start --------------------------------------------------------------------------

try {
  applyTheme((await send('get-state'))?.settings)
} catch {
  // No settings to read: the page follows the computer's light or dark mode.
}

/** Load the test and draw it; a load that fails gets its own screen with a way to try again. */
async function openPage(options) {
  try {
    await load()
    ui = { mode: 'home' }
  } catch {
    ui = { mode: 'failed' }
  }
  if (data?.item) document.title = `Study guide: ${data.item.title} – Homework Lock`
  render(options)
}
await openPage()

// Another page changed something (a key was added in Settings, the list was refreshed). Not while
// a session or a guide is in progress, and not under someone typing.
onChange(async () => {
  if (ui.mode !== 'home' || asking || document.activeElement?.tagName === 'TEXTAREA') return
  try {
    await load()
    applyTheme((await send('get-state'))?.settings)
  } catch {
    return
  }
  if (ui.mode === 'home') render()
})
