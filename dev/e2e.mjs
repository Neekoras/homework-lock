// End-to-end check: loads the real extension into Chromium, connects it to the
// fake Canvas, and checks that blocking, ticking work off, breaks and reminders
// actually work. Run with: npm run e2e   (screenshots land in .e2e/shots)
//
// One difference from a real install: Chrome's permission prompt can't be
// clicked by a script, so the test copy of the manifest is granted site access
// up front. Everything else is the shipped code.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { chromium } from 'playwright'
import { ITEMS, item, startMockCanvas } from './mock-canvas.mjs'
import { demoStudyGuide } from '../src/lib/demo.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = path.join(root, '.e2e')
const ext = path.join(work, 'ext')
const shots = path.join(work, 'shots')
rmSync(work, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
for (const entry of ['manifest.json', 'src', 'icons', 'fonts', 'dev']) cpSync(path.join(root, entry), path.join(ext, entry), { recursive: true })
const manifest = JSON.parse(readFileSync(path.join(ext, 'manifest.json'), 'utf8'))
manifest.host_permissions = ['<all_urls>']
writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2))

const CANVAS = 'http://localhost:9009'
const SITE = 'distraction.test' // resolves to the fake server below; stands in for a blocked site
const server = await startMockCanvas(9009)
const context = await chromium.launchPersistentContext(path.join(work, 'profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1180, height: 820 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, `--host-resolver-rules=MAP ${SITE} 127.0.0.1`],
})

// Open the stand-in distracting site. The extension may be moving the tab at the same moment
// (to or from the blocked page), which cancels a page load, so try again when that happens.
async function visit(tab) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await tab.goto(`http://${SITE}:9009/`)
    } catch (error) {
      if (attempt >= 3 || !/interrupted by another navigation/.test(String(error.message))) throw error
      await new Promise((r) => setTimeout(r, 500))
    }
  }
}

// ---- a stand-in for Claude --------------------------------------------------------------
// The study page calls api.anthropic.com itself. Nothing here leaves the machine: every request to
// that address is answered below, and kept so the steps can check what would have been sent.
const KEY = 'test-key-not-real'
const RAW_ERROR = 'RAW-ERROR-TEXT-7731' // only ever in an error reply: it must never reach the page
const GUIDE = demoStudyGuide('assignment-demo-9').guide // a valid 12-question guide on the mock test's own unit
const claude = { mode: 'guide', calls: [], seen: 0 }

/** A Messages stream as the API sends it (the same events as `sse()` in tests/claude.test.js). */
function sse(text) {
  const half = Math.ceil(text.length / 2)
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
    ['ping', { type: 'ping' }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: text.slice(0, half) } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: text.slice(half) } }],
    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } }],
    ['message_stop', { type: 'message_stop' }],
  ]
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('')
}

await context.route('https://api.anthropic.com/**', async (route) => {
  const request = route.request()
  claude.seen++
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': '*' }
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
  let body = null
  try {
    body = request.postDataJSON()
  } catch {
    // not JSON: kept as text only
  }
  claude.calls.push({ method: request.method(), url: request.url(), headers: await request.allHeaders().catch(() => request.headers()), raw: request.postData() ?? '', body })
  if (claude.mode === 'guide') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse(JSON.stringify(GUIDE)) })
  const type = claude.mode === 401 ? 'authentication_error' : 'overloaded_error'
  return route.fulfill({ status: claude.mode, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type, message: `${RAW_ERROR} ${type}` } }) })
})

const pad = (n) => String(n).padStart(2, '0')
/** Today as the extension writes a day: local time, YYYY-MM-DD. */
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** Read something until it is as wanted (answers are saved a moment after the click). */
async function until(read, ok, what, ms = 5000) {
  let value
  for (const end = Date.now() + ms; ; ) {
    value = await read()
    if (ok(value)) return value
    if (Date.now() > end) assert.fail(`${what}: last saw ${JSON.stringify(value)}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

const results = []
const step = async (name, fn) => {
  try {
    await fn()
    results.push(`ok    ${name}`)
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${String(error.message).split("\n").slice(0, 12).join(' | ')}`)
    process.exitCode = 1
    // A picture of each open page at the moment it went wrong.
    for (const [i, page] of context.pages().entries()) await page.screenshot({ path: path.join(shots, `fail-${results.length}-${i}.png`) }).catch(() => {})
  }
}

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  const page = (name) => `chrome-extension://${id}/src/${name}/${name}.html`
  const state = () => worker.evaluate(() => chrome.storage.local.get(null))

  // Installing opens the dashboard in a tab; use our own page instead.
  const dash = await context.newPage()
  await dash.goto(page('dashboard'))

  await step('before logging in to Canvas, connecting explains what to do', async () => {
    await dash.getByLabel('Your school’s Canvas address').fill('localhost:9009/courses/5')
    await dash.getByRole('button', { name: 'Connect Canvas' }).click()
    await dash.getByText("couldn't read Canvas at").waitFor()
    await dash.screenshot({ path: path.join(shots, '1-connect-not-logged-in.png') })
  })

  await step('after logging in, it connects with the browser session and greets by name', async () => {
    const login = await context.newPage()
    await login.goto(`${CANVAS}/login`)
    await login.close()
    await dash.getByRole('button', { name: 'Connect Canvas' }).click()
    await dash.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
    const s = await state()
    assert.equal(s.canvas.baseUrl, CANVAS)
    assert.equal(s.canvas.token, undefined) // no token involved
    // The default is a pause before a blocked site; the next steps check the stricter wall, so switch to it.
    await dash.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings')
      await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'block' } })
    })
    assert.equal(s.settings?.blockStyle ?? 'pause', 'pause')
    assert.equal(s.items.length, 7) // seven pieces of work; the announcement is dropped
  })

  await step('the dashboard shows one list, most urgent first and coloured by urgency, and shows the lock', async () => {
    await dash.getByRole('status').filter({ hasText: 'Sites blocked' }).first().waitFor()
    const rows = dash.locator('section.todo-card ol.todo > li')
    await rows.first().waitFor()
    const order = await rows.evaluateAll((list) => list.map((li) => ({ text: li.textContent, urgency: li.dataset.urgency })))
    const row = (name) => order.findIndex((r) => r.text.includes(name))
    assert.match(order[0].text, /Cell respiration lab report.*Overdue/s) // overdue first
    assert.equal(order[0].urgency, '4')
    assert.ok(row('Quiz 3: Neural network structure') >= 0 && row('Unit 5 test') >= 0, 'tests are in the same list')
    assert.ok(row('DBQ') < row('Problem set 4'), 'due today comes before due in three days')
    assert.equal(order[row('DBQ')].urgency, '4')
    assert.ok(Number(order[row('Problem set 4')].urgency) < 4, 'work days away is not red')
    assert.equal(await dash.getByText('Quiz 2: Unit circle').count(), 0) // a quiz that already happened isn't listed
    assert.equal(await dash.locator('.tag.new').count(), 0) // connecting for the first time isn't news
    // Every course is listed, including one with nothing due, and the circle counts what's done.
    const courses = dash.getByLabel('Courses', { exact: true })
    await courses.getByRole('button', { name: /Beginning Band.*Nothing due/ }).waitFor()
    await courses.getByRole('button', { name: /AP Biology.*1 to do, 1 late/ }).waitFor()
    await dash.getByRole('button', { name: /^All courses: \d+ of \d+ done/ }).waitFor()
    await courses.getByRole('button', { name: /Beginning Band/ }).click()
    await dash.getByText('Nothing due for Beginning Band.').waitFor()
    await courses.getByRole('button', { name: /All courses/ }).click()
    await rows.first().waitFor()
    assert.equal(await dash.getByText('Sophomores').count(), 0) // a year-group page isn't a class
    // Picking a ring shows just that course, in the middle of the circle and in the list.
    await dash.getByRole('button', { name: /^AP Biology: 1 of 2 done/ }).press('Enter') // a ring is hollow, so use the keyboard here
    await dash.locator('.progress-center').getByText('50%').waitFor()
    await dash.locator('.progress-center').getByText('1 of 2 done').waitFor()
    assert.equal(await rows.count(), 1)
    await dash.waitForTimeout(800) // let numbers finish counting and rows finish arriving
    await dash.screenshot({ path: path.join(shots, '2c-ring-picked.png'), fullPage: true })
    // And with the mouse, on the ring's line itself (the top of the outer ring).
    const box = await dash.locator('.progress-ring').boundingBox()
    await dash.mouse.click(box.x + box.width / 2, box.y + box.height * (7 / 220))
    await dash.waitForFunction(() => document.querySelectorAll('section.todo-card ol.todo > li').length > 1)
    await dash.waitForTimeout(800) // let numbers finish counting and rows finish arriving
    await dash.screenshot({ path: path.join(shots, '2-dashboard.png'), fullPage: true })
    await dash.emulateMedia({ colorScheme: 'dark' })
    await dash.waitForTimeout(600) // colours fade between light and dark
    await dash.screenshot({ path: path.join(shots, '2-dashboard-dark.png'), fullPage: true })
    await dash.emulateMedia({ colorScheme: 'light' })
  })

  await step('a corrected time for a piece of work is kept', async () => {
    await dash.getByRole('tab', { name: 'Upcoming' }).click()
    await dash.getByLabel('Time for DBQ: Causes of the Civil War').first().selectOption('90')
    await dash.waitForFunction(async () => (await chrome.storage.local.get('estimates')).estimates?.['assignment-3'] === 90)
    await dash.screenshot({ path: path.join(shots, '2b-upcoming.png'), fullPage: true })
    await dash.getByRole('tab', { name: 'To do' }).click()
  })

  await step('the toolbar badge counts what is blocking', async () => {
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '3') // overdue lab, quiz today, DBQ today
  })

  await step('a site can be added to the block list from the dashboard', async () => {
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByLabel('Site to block').fill(`https://www.${SITE}/feed`)
    await dash.getByRole('button', { name: 'Add' }).click()
    await dash.locator('.sites li', { hasText: SITE }).waitFor()
    assert.ok((await state()).settings.sites.includes(SITE))
    await dash.screenshot({ path: path.join(shots, '6-settings.png'), fullPage: true })
    await dash.getByRole('tab', { name: 'To do' }).click()
  })

  const tab = await context.newPage()
  for (const [name, page] of [['dashboard', dash], ['tab', tab]]) page.on('pageerror', (error) => results.push(`      page error on ${name}: ${error.message}`))
  await step('a blocked site is replaced by the blocked page, which lists the work', async () => {
    await visit(tab)
    assert.match(tab.url(), /blocked\.html\?site=distraction\.test/)
    await tab.getByRole('heading', { name: `${SITE} can wait.` }).waitFor()
    await tab.getByText('3 things are due first').waitFor()
    await tab.screenshot({ path: path.join(shots, '3-blocked.png') })
  })

  await step('the break button counts down first and can be cancelled', async () => {
    await tab.getByRole('button', { name: 'Take a 10-minute pass' }).click()
    await tab.getByText('Take a 10-minute pass in').waitFor()
    await tab.getByRole('button', { name: 'Never mind' }).click()
    assert.equal(await tab.getByText('Take a 10-minute pass in').count(), 0)
    assert.equal((await state()).breakState, undefined) // nothing was used
  })

  await step('a break unblocks the site, and ending it blocks again', async () => {
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'take-break' }))
    await visit(tab)
    await tab.locator('#distraction').waitFor()
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'end-break' }))
    await visit(tab)
    assert.match(tab.url(), /blocked\.html/)
    assert.equal((await state()).breakState.used, 1)
  })

  await step('ticking the work off clears the lock and the site loads', async () => {
    // Open one particular page of the site: once clear, the link goes back to that page, not the home page.
    await tab.goto(`http://${SITE}:9009/watch?v=42`).catch(() => {})
    assert.match(tab.url(), /blocked\.html\?site=distraction\.test#http:\/\/distraction\.test:9009\/watch\?v=42$/)
    for (const title of ['Cell respiration lab report', 'Quiz 3: Neural network structure', 'DBQ: Causes of the Civil War']) {
      await tab.getByLabel(new RegExp(`: ${title}$`)).check()
    }
    await tab.getByRole('heading', { name: 'You’re clear.' }).waitFor()
    await tab.screenshot({ path: path.join(shots, '4-clear.png') })
    await tab.getByRole('link', { name: `Go to ${SITE}` }).waitFor()
    assert.equal(await tab.getByRole('link', { name: `Go to ${SITE}` }).getAttribute('href'), `http://${SITE}:9009/watch?v=42`)
    await visit(tab)
    await tab.locator('#distraction').waitFor()
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '')
  })

  await step('focus time blocks the site with nothing due, then the break lets it through', async () => {
    await dash.reload()
    await dash.getByLabel('Focus length').selectOption('45')
    await dash.getByRole('region', { name: 'Focus', exact: true }).getByRole('button', { name: 'Start focus' }).click()
    await dash.getByRole('status').filter({ hasText: 'Focusing' }).first().waitFor()
    await tab.waitForURL(/blocked\.html/) // the open tab is moved off the site
    await tab.getByText('Focus time.').waitFor()
    assert.match(await worker.evaluate(() => chrome.action.getBadgeText({})), /^4[45]m$/)
    await tab.screenshot({ path: path.join(shots, '7-focus-blocked.png') })
    await dash.waitForTimeout(800) // let numbers finish counting and rows finish arriving
    await dash.screenshot({ path: path.join(shots, '8-dashboard-focus.png'), fullPage: true })
    // Jump to the end of the session instead of waiting 45 minutes.
    await worker.evaluate(async () => {
      const { focus } = await chrome.storage.local.get('focus')
      const now = Date.now()
      await chrome.storage.local.set({ focus: { ...focus, until: now - 1000, breakUntil: now + 5 * 60_000 } })
    })
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' })) // stands in for the timer alarm, which re-applies the rules
    await dash.reload()
    await dash.getByRole('status').filter({ hasText: 'On a break' }).first().waitFor()
    await visit(tab)
    await tab.locator('#distraction').waitFor()
    await dash.getByRole('button', { name: 'Skip break' }).click()
    await dash.getByRole('region', { name: 'Focus', exact: true }).getByRole('button', { name: 'Start focus' }).waitFor()
    assert.equal((await state()).focus.until, 0) // the session is over
  })

  await step('the Tonight card starts a session and opens focus mode, a calm scene with the time left', async () => {
    await dash.locator('.fact-focus').getByRole('button', { name: 'Start focus' }).click()
    const mode = dash.getByRole('dialog', { name: 'Focus mode' })
    await mode.waitFor()
    await mode.getByRole('timer', { name: 'Time left' }).waitFor()
    await mode.getByText('Sites are blocked until the timer ends.').waitFor()
    assert.ok((await state()).focus.until > Date.now(), 'a session is running')
    await dash.waitForTimeout(900)
    await dash.screenshot({ path: path.join(shots, '18-focus-mode.png') })
    await dash.emulateMedia({ colorScheme: 'dark' })
    await dash.waitForTimeout(600)
    await dash.screenshot({ path: path.join(shots, '18-focus-mode-dark.png') })
    await dash.emulateMedia({ colorScheme: 'light' })
    // Back to the dashboard: the session keeps running, and the tile reopens it.
    await mode.getByRole('button', { name: 'Back to dashboard' }).click()
    await mode.waitFor({ state: 'hidden' })
    await dash.waitForTimeout(700)
    await dash.screenshot({ path: path.join(shots, '18-focus-tile.png'), fullPage: true })
    await dash.locator('.fact-focus').getByRole('button', { name: 'Open focus mode' }).click()
    await mode.waitFor()
    // It survives a reload, and Escape closes it.
    await dash.reload()
    await mode.waitFor()
    await dash.keyboard.press('Escape')
    await mode.waitFor({ state: 'hidden' })
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'end-focus' }))
    await dash.reload()
    const skip = dash.getByRole('button', { name: 'Skip break' })
    if (await skip.count()) await skip.first().click()
    await dash.getByRole('region', { name: 'Focus', exact: true }).getByRole('button', { name: 'Start focus' }).waitFor()
  })

  await step('newly posted work is flagged with its due date and announced once', async () => {
    ITEMS.push(item(8, 'assignment', 'Precalculus', 'Worksheet 5.3: Trig identities', new Date(Date.now() + 30 * 3_600_000).toISOString(), 15))
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' }))
    await dash.reload()
    const todo = dash.locator('section.todo-card')
    await todo.locator('li', { hasText: 'Worksheet 5.3: Trig identities' }).getByText('New', { exact: true }).waitFor()
    const s = await state()
    assert.equal(s.fresh['assignment-8'].kind, 'new')
    const shown = Object.keys(await worker.evaluate(() => chrome.notifications.getAll()))
    assert.equal(shown.filter((k) => k.startsWith('new:assignment-8:')).length, 1, `notifications were ${shown}`)
    await dash.waitForTimeout(800) // let numbers finish counting and rows finish arriving
    await dash.screenshot({ path: path.join(shots, '9-just-posted.png'), fullPage: true })
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' }))
    assert.equal(Object.keys(await worker.evaluate(() => chrome.notifications.getAll())).filter((k) => k.startsWith('new:')).length, 1) // not announced again
    await todo.getByRole('button', { name: 'Mark all as seen' }).click()
    await todo.locator('.tag.new').waitFor({ state: 'detached' })
  })

  await step('pause style waits, then lets the site through for a few minutes', async () => {
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'mark-done', id: 'assignment-3', done: false }))
    await dash.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings')
      await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'pause', pauseSeconds: 5 } })
    })
    await visit(tab)
    assert.match(tab.url(), /blocked\.html/)
    await tab.getByText('Take a breath.').waitFor()
    const go = tab.getByRole('button', { name: /Continue to distraction\.test/ })
    assert.equal(await go.isDisabled(), true) // no shortcut through the wait
    await tab.screenshot({ path: path.join(shots, '10-pause.png') })
    await tab.getByText('The wait doubles each time.').waitFor()
    assert.ok(await tab.locator('.quote blockquote').textContent())
    await tab.getByLabel('Pass length in minutes').fill('10')
    await tab.getByText('for 10 min').waitFor()
    const before = Date.now()
    await tab.getByRole('button', { name: 'Continue to distraction.test', exact: true }).click({ timeout: 15_000 })
    // It then sends you on to the real (https) site, which doesn't exist here, so check what was recorded instead.
    let pass
    for (let i = 0; i < 50 && !pass; i++) {
      pass = (await state()).pass
      if (!pass) await new Promise((r) => setTimeout(r, 100))
    }
    assert.equal(pass.count, 1)
    await tab.waitForURL((url) => !String(url).includes('blocked.html'), { waitUntil: 'commit', timeout: 10_000 }).catch(() => {})
    assert.ok(Math.abs(pass.until - before - 10 * 60_000) < 15_000, 'let in for the ten minutes picked')
    await visit(tab)
    await tab.locator('#distraction').waitFor() // still let in
    // Jump to the end of the pass: the pause comes back.
    await worker.evaluate(async () => {
      const { pass } = await chrome.storage.local.get('pass')
      await chrome.storage.local.set({ pass: { ...pass, until: Date.now() - 1000 } })
    })
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' }))
    await visit(tab)
    assert.match(tab.url(), /blocked\.html/)
    await tab.getByText('You’ve taken 1 pass today.').waitFor()
    await tab.getByRole('button', { name: /Continue to distraction\.test in (10|[6-9])s/ }).waitFor() // the wait doubled from 5s to 10s
    await dash.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings')
      await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'block' } })
    })
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'mark-done', id: 'assignment-3', done: true }))
  })

  await step('a tab already on a blocked site is moved when the lock comes back', async () => {
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'mark-done', id: 'assignment-3', done: false }))
    await tab.waitForURL(/blocked\.html/)
  })

  await step('reminders were sent for work due soon, once', async () => {
    const s = await state()
    assert.ok(s.sent['quiz-2:2'], 'two-hour reminder for the quiz')
    assert.ok(s.sent['quiz-2:24'], 'the day-before reminder is retired with it')
    assert.ok(s.sent['assignment-3:24'], 'day-before reminder for the DBQ')
    assert.equal(s.sent['assignment-4:24'], undefined, 'nothing for work already submitted')
    const shown = await worker.evaluate(() => chrome.notifications.getAll())
    assert.ok(Object.keys(shown).includes('quiz-2:2'))
    assert.equal(s.notifUrls['quiz-2:2'], `${CANVAS}/courses/11/assignments/2`, `notification link was ${JSON.stringify(s.notifUrls)}`)
  })

  await step('the notification center lists what was sent; one can be dismissed, or all cleared', async () => {
    await dash.reload()
    const bell = dash.getByRole('button', { name: /^Notifications, \d+ waiting$/ })
    await bell.click()
    const center = dash.getByRole('dialog', { name: 'Notification Center' })
    await center.waitFor()
    const cards = center.locator('.notice-card')
    const before = await cards.count()
    assert.ok(before >= 2, `expected the quiz and the DBQ, saw ${before}`)
    const dbq = cards.filter({ has: dash.locator('strong', { hasText: 'DBQ: Causes of the Civil War' }) })
    assert.match(await dbq.locator('.notice-text span').textContent(), /^Due .* \(/)
    assert.equal(await dbq.getByRole('link', { name: 'Open in Canvas' }).getAttribute('href'), `${CANVAS}/courses/11/assignments/3`)
    await dash.waitForTimeout(500) // let the opening animation finish for the picture
    await dash.screenshot({ path: path.join(shots, '5a-notifications.png') })
    await dbq.getByRole('button', { name: /^Dismiss/ }).click()
    await dbq.waitFor({ state: 'detached' })
    assert.equal(await cards.count(), before - 1)
    assert.ok(!(await state()).inbox.some((n) => n.itemId === 'assignment-3'))
    await center.getByRole('button', { name: 'Clear All' }).click()
    await center.getByText('You’re all caught up').waitFor()
    assert.deepEqual((await state()).inbox, [])
    await dash.keyboard.press('Escape')
    await center.waitFor({ state: 'detached' })
    await dash.getByRole('button', { name: 'Notifications', exact: true }).waitFor()
  })

  await step('a colour theme can be picked, and it holds in light and dark', async () => {
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByRole('radio', { name: 'Ocean' }).click()
    await dash.locator('html[data-palette="ocean"]').waitFor()
    assert.equal((await state()).settings.palette, 'ocean')
    await dash.getByRole('tab', { name: 'To do' }).click()
    await dash.waitForTimeout(700)
    await dash.screenshot({ path: path.join(shots, '5b-ocean.png') })
    await dash.emulateMedia({ colorScheme: 'dark' })
    await dash.getByRole('button', { name: /^Notifications/ }).click()
    await dash.waitForTimeout(600) // colours fade between light and dark
    await dash.screenshot({ path: path.join(shots, '5c-ocean-dark.png') })
    await dash.keyboard.press('Escape')
    await dash.emulateMedia({ colorScheme: 'light' })
    for (const name of ['Sunset', 'Grape']) {
      await dash.getByRole('tab', { name: 'Settings' }).click()
      await dash.getByRole('radio', { name }).click()
      await dash.locator(`html[data-palette="${name.toLowerCase()}"]`).waitFor()
      await dash.screenshot({ path: path.join(shots, `5d-${name.toLowerCase()}.png`) })
    }
    await dash.getByRole('radio', { name: 'Night' }).click()
    await dash.locator('html:not([data-palette])').waitFor()
    await dash.getByRole('tab', { name: 'To do' }).click()
  })

  await step('the Grades tab shows GPA, the grade worked out from Canvas, and what a target needs', async () => {
    await dash.getByRole('tab', { name: 'Grades' }).click()
    const gpa = dash.getByRole('region', { name: 'GPA' })
    // A- (AP), A, B+ (AP), B, and Physics, where Canvas says an 81 is an A: 3.7 + 4 + 3.3 + 3 + 4 over 5,
    // and a point more for each AP class.
    await gpa.getByText('3.60', { exact: true }).waitFor()
    await gpa.getByText('4.00', { exact: true }).waitFor()
    const card = dash.getByRole('region', { name: 'Class grade' })
    await card.getByLabel('Class').selectOption({ label: 'AP Biology' })
    // Canvas's own grade leads; the visible scores add up to less (tests 90.5 x 50, labs 46.7 x 30, homework 95 x 20).
    await card.getByText('92.4%', { exact: true }).waitFor()
    await card.getByText('A-', { exact: true }).waitFor()
    await card.getByText(/^From the scores you can see, the grade works out to 78\.3%/).waitFor()
    await card.getByRole('button', { name: 'B', exact: true }).click()
    await card.getByRole('status').filter({ hasText: 'B (80.0%)' }).first().waitFor()
    await card.getByRole('list', { name: 'What each piece of work needs' }).getByText('Final exam').waitFor()
    // Old work that was never graded starts left out; anything can be unticked or ticked back.
    const needList = card.getByRole('list', { name: 'What each piece of work needs' })
    assert.equal(await needList.getByLabel('Count Summer reading check').isChecked(), false)
    await needList.getByLabel('Count Photosynthesis lab').uncheck()
    await needList.locator('li.is-out').filter({ hasText: 'Photosynthesis lab' }).getByText('Left out').waitFor()
    assert.equal((await state()).gradePrefs['AP Biology'].left[203], false)
    await needList.getByLabel('Count Photosynthesis lab').check()
    await needList.locator('li:not(.is-out)').filter({ hasText: 'Photosynthesis lab' }).waitFor()
    await card.getByLabel('One piece of work').selectOption({ label: 'Final exam' })
    await card.getByText(/^You need [\d.]+% \([\d.]+\/200\) on Final exam\./).waitFor()
    assert.equal((await state()).gradePrefs['AP Biology'].target, 'B')
    await card.getByText('Tests', { exact: true }).click()
    await dash.waitForTimeout(700)
    await dash.screenshot({ path: path.join(shots, '5e-grades.png'), fullPage: true })
    // A what-if grade moves the GPA, and can be put back.
    await gpa.getByLabel('What if Precalculus were').selectOption('A')
    await gpa.getByText('3.80', { exact: true }).waitFor()
    await gpa.getByRole('button', { name: 'Back to real grades' }).click()
    await gpa.getByText('3.60', { exact: true }).waitFor()
    // A course graded on points.
    await card.getByLabel('Class').selectOption({ label: 'Intro to Machine Learning' })
    await card.getByText('96.2%', { exact: true }).waitFor()
    await card.getByText(/^From the scores you can see, the grade works out to 84\.0%/).waitFor()
    // A class with its own letters: Canvas's A stands, and no letter cutoffs are guessed.
    await card.getByLabel('Class').selectOption({ label: 'Physics' })
    await card.getByText('81.0%', { exact: true }).waitFor()
    await card.locator('.gr-letter').getByText('A', { exact: true }).waitFor()
    await card.getByText(/has its own letter scale/).waitFor()
    assert.equal(await card.locator('.gr-chip').count(), 0)
    await dash.screenshot({ path: path.join(shots, '5f-own-scale.png'), fullPage: true })
    await dash.getByRole('tab', { name: 'To do' }).click()
  })

  await step('the popup lists this week and the lock state', async () => {
    const popup = await context.newPage()
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.goto(page('popup'))
    await popup.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
    await popup.getByText('DBQ: Causes of the Civil War').waitFor()
    await popup.screenshot({ path: path.join(shots, '5-popup.png') })
    // The bell opens the same Notification Center as the dashboard's, and Escape closes it.
    await popup.getByRole('button', { name: /^Notifications/ }).click()
    await popup.getByRole('dialog', { name: 'Notification Center' }).waitFor()
    await popup.screenshot({ path: path.join(shots, '5-popup-notifications.png') })
    await popup.keyboard.press('Escape')
    await popup.getByRole('dialog', { name: 'Notification Center' }).waitFor({ state: 'detached' })
    await popup.close()
  })

  await step('work handed in on Canvas is noticed when a blocked page opens', async () => {
    await dash.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings')
      await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'block' } })
      await chrome.runtime.sendMessage({ type: 'mark-done', id: 'assignment-3', done: false })
    })
    await visit(tab)
    await tab.getByRole('heading', { name: `${SITE} can wait.` }).waitFor()
    // The student hands the DBQ in on Canvas. The extension last asked Canvas a while ago.
    ITEMS.find((i) => i.plannable_id === 3).submissions = { submitted: true }
    await worker.evaluate(() => chrome.storage.local.set({ fetchedAt: Date.now() - 5 * 60_000 }))
    await visit(tab) // no Refresh pressed: opening the blocked page is enough
    await tab.locator('#distraction, h1:has-text("You’re clear.")').first().waitFor()
    assert.equal((await state()).items.find((i) => i.id === 'assignment-3').status, 'done')
  })

  await step('the test notification button shows one and says what to check', async () => {
    await dash.reload()
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByRole('button', { name: 'Send a test notification' }).click()
    await dash.getByText('Sent. If nothing appeared').waitFor()
    const shown = Object.keys(await worker.evaluate(() => chrome.notifications.getAll()))
    assert.ok(shown.some((k) => k.startsWith('test:')), `notifications were ${shown}`)
  })

  await step('focus hours block the site at set times and use the pause, even in wall style', async () => {
    const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const start = hhmm(new Date(Date.now() - 3_600_000))
    const end = hhmm(new Date(Date.now() + 3_600_000))
    await dash.reload()
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByLabel('Blocked hours: block at set times, even when nothing is due').check()
    await dash.getByLabel('Blocked hours start').fill(start)
    await dash.getByLabel('Blocked hours start').blur()
    await dash.getByLabel('Blocked hours end').fill(end)
    await dash.getByLabel('Blocked hours end').blur()
    for (const day of ['Sunday', 'Saturday']) {
      const chip = dash.getByRole('button', { name: day, exact: true })
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click()
      await dash.getByRole('button', { name: day, exact: true }).and(dash.locator('[aria-pressed="true"]')).waitFor()
    }
    await dash.waitForFunction(async ([s, e]) => {
      const { settings } = await chrome.storage.local.get('settings')
      return settings.schedule?.enabled && settings.schedule.start === s && settings.schedule.end === e && settings.schedule.days.length === 7
    }, [start, end])
    await dash.screenshot({ path: path.join(shots, '13-focus-hours.png'), fullPage: true })
    await dash.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings')
      await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'block' } })
      await chrome.storage.local.remove('pass')
      await chrome.runtime.sendMessage({ type: 'refresh' })
    })
    assert.equal((await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'get-state' }))).lock.reason, 'schedule')
    await visit(tab)
    assert.match(tab.url(), /blocked\.html/)
    await tab.getByText(/Blocked hours until/).waitFor()
    assert.equal(await tab.getByText('null', { exact: true }).count(), 0)
    await tab.getByLabel('Pass length in minutes').fill('15')
    await tab.getByText('for 15 min').waitFor()
    assert.equal(await tab.getByRole('button', { name: /Continue to distraction\.test/ }).isDisabled(), true)
    await tab.screenshot({ path: path.join(shots, '14-focus-hours-pause.png') })
    await dash.getByRole('tab', { name: 'To do' }).click()
    await dash.getByRole('status').filter({ hasText: 'Blocked hours' }).first().waitFor()
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByLabel('Blocked hours: block at set times, even when nothing is due').uncheck()
    await dash.waitForFunction(async () => (await chrome.storage.local.get('settings')).settings.schedule.enabled === false)
  })

  await step('done work lists the latest tick first, and anything in it can be unticked', async () => {
    await dash.reload()
    await dash.getByRole('tab', { name: 'To do' }).click()
    const todo = dash.locator('section.todo-card ol.todo')
    const done = dash.locator('section.todo-card ul.work')
    await todo.locator('li', { hasText: 'Problem set 4' }).getByRole('checkbox').check()
    await dash.waitForTimeout(200)
    await dash.screenshot({ path: path.join(shots, '15-ticked.png') })
    await todo.locator('li', { hasText: 'Problem set 4' }).waitFor({ state: 'detached' })
    await dash.getByRole('button', { name: /Done today/ }).click()
    assert.match(await done.locator('li').first().textContent(), /Problem set 4/) // the latest tick is on top
    // Untick it: back on the list.
    await done.locator('li', { hasText: 'Problem set 4' }).getByRole('checkbox').uncheck()
    await todo.locator('li', { hasText: 'Problem set 4' }).waitFor()
    // Work Canvas calls submitted can be put back too, and ticked again.
    await done.locator('li', { hasText: 'Reading notes: Chapter 9' }).getByRole('checkbox').uncheck()
    await todo.locator('li', { hasText: 'Reading notes: Chapter 9' }).waitFor()
    await todo.locator('li', { hasText: 'Reading notes: Chapter 9' }).getByRole('checkbox').check()
    await done.locator('li', { hasText: 'Reading notes: Chapter 9' }).waitFor()
    assert.equal((await state()).manualDone['assignment-4'], undefined)
    await dash.getByRole('button', { name: /Done today/ }).click()
  })

  await step('a personal task can repeat every week, and ticking it moves it to next week', async () => {
    await dash.reload()
    // The form is a pop-up, so it opens from any tab; a task can repeat on picked days.
    await dash.getByRole('tab', { name: 'Courses' }).click()
    await dash.getByRole('button', { name: '+ New task' }).click()
    await dash.getByRole('dialog', { name: 'New task' }).waitFor()
    await dash.getByLabel('Task title').fill('Practice trumpet')
    await dash.getByLabel('Repeats').selectOption('custom')
    const soon = new Date(Date.now() + 86_400_000)
    soon.setHours(18, 0, 0, 0)
    await dash.getByLabel('Due date').fill(new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16))
    await dash.getByRole('button', { name: 'Save task' }).click()
    await dash.getByText('Pick at least one day.').waitFor()
    await dash.getByRole('button', { name: 'Monday', exact: true }).click()
    await dash.getByRole('button', { name: 'Thursday', exact: true }).click()
    await dash.screenshot({ path: path.join(shots, '16-new-task.png') })
    await dash.getByRole('button', { name: 'Save task' }).click()
    await dash.getByRole('dialog').waitFor({ state: 'detached' })
    const trumpet = (await state()).customTasks.find((t) => t.title === 'Practice trumpet')
    assert.deepEqual(trumpet.repeatDays, [1, 4])
    assert.ok([1, 4].includes(new Date(trumpet.dueAt).getDay()), 'starts on a picked day')
    await dash.evaluate((id) => chrome.runtime.sendMessage({ type: 'delete-task', id }), trumpet.id)
    await dash.getByRole('tab', { name: 'To do' }).click()
    await dash.getByRole('button', { name: '+ New task' }).click()
    await dash.getByLabel('Task title').fill('Do the dishes')
    await dash.getByLabel('Repeats').selectOption('weekly')
    await dash.getByRole('button', { name: 'Save task' }).click()
    await dash.getByText('Pick the first date and time for a repeating task.').waitFor()
    const first = new Date(Date.now() + 3 * 86_400_000)
    first.setHours(17, 0, 0, 0)
    const local = new Date(first.getTime() - first.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    await dash.getByLabel('Due date').fill(local)
    await dash.getByRole('button', { name: 'Save task' }).click()
    const row = dash.locator('section.todo-card ol.todo > li', { hasText: 'Do the dishes' })
    await row.getByText('Every week').waitFor()
    await dash.getByLabel('Courses', { exact: true }).getByRole('button', { name: /Personal.*1 to do/ }).waitFor()
    await dash.screenshot({ path: path.join(shots, '11-personal-task.png'), fullPage: true })
    await row.getByRole('checkbox').check()
    await dash.waitForTimeout(110)
    await dash.screenshot({ path: path.join(shots, '12-confetti.png') })
    await dash.waitForFunction(async (was) => {
      const { customTasks } = await chrome.storage.local.get('customTasks')
      const task = customTasks?.find((t) => t.title === 'Do the dishes')
      return task && new Date(task.dueAt).getTime() === was + 7 * 86_400_000
    }, first.getTime())
    await row.waitFor() // still on the list, for next week
    await row.getByRole('button', { name: 'Delete Do the dishes' }).click()
    await row.waitFor({ state: 'detached' })
  })

  // ---- study guides ----
  const TEST = { id: 'assignment-6', title: 'Unit 5 test' } // the one test the fake Canvas has material for
  const studyUrl = `${page('study')}?item=${TEST.id}`
  const posts = () => claude.calls.filter((call) => call.method === 'POST' && new URL(call.url).pathname === '/v1/messages')
  const guideOf = async (itemId) => (await state()).studyGuides?.[itemId]

  /**
   * Answer the question on screen, right or wrong, the way a student would: pick an option, or for a
   * written one "Show answer" then "Got it". Leaves a choice question on its answer (press Next after).
   */
  async function answerQuestion(study, guide, how) {
    const prompt = await study.locator('#prompt').textContent()
    const q = guide.questions.find((one) => one.prompt === prompt)
    assert.ok(q, `the question on screen is from the guide: ${prompt}`)
    if (q.kind === 'choice') {
      const pick = how === 'wrong' ? q.options.find((option) => option !== q.answer) : q.answer
      await study.getByRole('group', { name: 'Answers' }).getByRole('button', { name: pick, exact: true }).click()
      await study.locator('#verdict').getByText(how === 'wrong' ? `Not quite. The answer is: ${q.answer}` : 'Right', { exact: true }).waitFor()
    } else {
      await study.getByRole('button', { name: 'Show answer' }).click()
      assert.equal(await study.locator('.run-answer').textContent(), q.answer)
      await study.getByRole('button', { name: how === 'wrong' ? 'Missed it' : 'Got it' }).click() // moves on by itself
    }
    return q
  }
  const nextQuestion = (study) => study.getByRole('button', { name: /^(Next|Finish session)$/ }).click()

  await step('a test gets a study guide made from Canvas and the student’s notes, and a session can be worked through', async () => {
    const MARKER = 'zebrafinch4417'
    const today = dayKey()
    await dash.goto(page('dashboard'))
    const link = dash.getByRole('link', { name: `Study guide for ${TEST.title}`, exact: true })
    await link.first().waitFor()
    assert.equal((await state()).manualDone?.[TEST.id], undefined) // not ticked as studied yet
    await link.first().click()
    await dash.waitForURL((url) => String(url) === studyUrl)
    await dash.getByRole('heading', { name: TEST.title, level: 1 }).waitFor()

    // No key yet: it says so and points at Settings.
    await dash.getByRole('heading', { name: 'Add a key to make study guides' }).waitFor()
    assert.equal(await dash.getByRole('button', { name: 'Make study guide' }).count(), 0)
    await dash.waitForTimeout(800)
    await dash.screenshot({ path: path.join(shots, '19-study-no-key.png'), fullPage: true })
    await dash.getByRole('link', { name: 'Add a key in Settings' }).click()
    await dash.waitForURL(/dashboard\.html#settings$/)
    const panel = dash.getByRole('region', { name: 'Study guides' })
    await panel.locator('#ai-key').fill(KEY)
    await panel.getByRole('button', { name: 'Save', exact: true }).click()
    await panel.getByText('Key saved on this device.').waitFor()
    await panel.getByRole('button', { name: 'Remove key' }).waitFor()
    assert.equal((await state()).aiKey, KEY)
    const synced = await worker.evaluate(() => chrome.storage.sync.get(null))
    assert.ok(!JSON.stringify(synced).includes(KEY), 'the key is not in chrome.storage.sync')
    assert.equal(synced.aiKey, undefined)
    assert.equal(claude.seen, 0, 'saving a key asks Anthropic nothing')

    // Back on the study page, with notes.
    await dash.getByRole('tab', { name: 'To do' }).click()
    await link.first().click()
    await dash.waitForURL((url) => String(url) === studyUrl)
    await dash.getByRole('heading', { name: 'Make a study guide' }).waitFor()
    await dash.getByLabel('Your notes (optional)').fill(`From class on Tuesday. ${MARKER}: cofunction pairs will be on part 2.`)
    await dash.getByRole('button', { name: 'Make study guide' }).click()
    await dash.getByRole('heading', { name: 'Session 1 of 3: learn' }).waitFor({ timeout: 30_000 })
    await dash.getByText(/^Built from \d+ things in Canvas and your notes$/).waitFor()
    await dash.waitForTimeout(800)
    await dash.screenshot({ path: path.join(shots, '19-study-guide.png'), fullPage: true })

    // What was sent to Anthropic: the key in its header, and only the test, the unit's material and the notes.
    assert.equal(posts().length, 1, `one request to Claude, saw ${claude.calls.map((c) => `${c.method} ${c.url}`)}`)
    const sent = posts()[0]
    // The vendored SDK (1.4.0) sends an API key as "Authorization: Bearer <key>", not as x-api-key.
    const auth = Object.entries(sent.headers).filter(([, value]) => value.includes(KEY))
    assert.equal(auth.length, 1, `the key is in one header only: ${auth.map(([name]) => name)}`)
    assert.ok(auth[0][0] === 'x-api-key' ? auth[0][1] === KEY : auth[0][0] === 'authorization' && auth[0][1] === `Bearer ${KEY}`, `the key is sent as the API's key header: ${auth[0][0]}`)
    assert.ok(!sent.url.includes(KEY))
    assert.equal(sent.body.model, 'claude-opus-5-5')
    assert.equal(sent.body.stream, true)
    assert.equal(sent.body.messages.length, 1)
    const content = sent.body.messages[0].content
    const user = typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('\n')
    assert.ok(user.includes(TEST.title), 'the test’s title is in the request')
    assert.ok(user.includes('A negative a flips the graph over its midline'), 'text from a Canvas page in the test’s unit is in the request')
    assert.ok(user.includes(MARKER), 'the student’s notes are in the request')
    assert.ok(!sent.raw.includes(KEY), 'the key is not in the body')
    assert.ok(!/Alex|Rivera/.test(sent.raw), 'the student’s name is not in the body')

    // What was kept.
    const entry = await guideOf(TEST.id)
    assert.ok(entry, 'the guide is stored under the test’s id')
    assert.equal(entry.guide.questions.length, GUIDE.questions.length)
    assert.equal(entry.sessions.length, 3)
    assert.equal(entry.sessions[0].day, today)
    assert.equal(entry.usedNotes, true)
    assert.equal(entry.model, 'claude-opus-5-5')
    assert.ok(entry.sources.length >= 3, `sources were ${JSON.stringify(entry.sources)}`)
    assert.ok(entry.sources.every((source) => !('text' in source)), 'no source text is stored')
    assert.ok(!JSON.stringify(entry).includes(MARKER), 'the notes themselves are not stored')
    assert.deepEqual(entry.progress, { answers: {}, sessionsDone: {} })

    // Today's session: the first question wrong, the rest right. The miss comes back later.
    await dash.getByRole('button', { name: /^Start today.s session$/ }).click()
    const planned = entry.sessions[0].questionIds
    const asked = [] // question ids, in the order they came up
    const mine = {} // what storage should hold: { [id]: { right, wrong } }
    for (let turn = 0; turn < 30 && !(await dash.getByRole('heading', { name: 'Session done' }).count()); turn++) {
      const how = turn === 0 ? 'wrong' : 'right'
      const again = dash.getByText('You missed this one earlier. Try it again.')
      const wasAgain = (await again.count()) > 0
      const q = await answerQuestion(dash, entry.guide, how)
      assert.equal(wasAgain, asked.includes(q.id), `"${q.prompt}" ${asked.includes(q.id) ? 'is' : 'is not'} a second try`)
      asked.push(q.id)
      mine[q.id] = { right: (mine[q.id]?.right ?? 0) + (how === 'right' ? 1 : 0), wrong: (mine[q.id]?.wrong ?? 0) + (how === 'wrong' ? 1 : 0) }
      if (turn === 0) {
        assert.equal(q.kind, 'choice', 'the first question of this guide is multiple choice')
        await dash.getByText(`From: ${q.basedOn}`, { exact: true }).waitFor() // every answer says what it was based on
        await dash.waitForTimeout(800)
        await dash.screenshot({ path: path.join(shots, '19-study-answered.png'), fullPage: true })
      }
      if (turn === 2) {
        // One multiple-choice wrong, one written "Got it" and one multiple-choice right, as storage has them.
        const kinds = asked.map((id) => entry.guide.questions.find((one) => one.id === id).kind)
        assert.deepEqual([kinds[0], kinds.slice(1).includes('choice'), kinds.slice(1).some((kind) => kind !== 'choice')], ['choice', true, true], `kinds were ${kinds}`)
        const tally = (answers = {}) => Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, { right: a.right, wrong: a.wrong }]))
        const saved = await until(async () => (await guideOf(TEST.id)).progress.answers, (answers) => Object.keys(answers).length >= 3, 'answers in storage after three questions')
        assert.deepEqual(tally(saved), mine)
        for (const a of Object.values(saved)) assert.equal(a.lastDay, today)
      }
      if (q.kind === 'choice') await nextQuestion(dash)
    }
    await dash.getByRole('heading', { name: 'Session done' }).waitFor()
    const first = asked[0]
    assert.equal(asked.filter((id) => id === first).length, 2, `the missed question was asked again: ${asked}`)
    assert.ok(asked.lastIndexOf(first) >= 3, `and not straight away: ${asked}`)
    assert.deepEqual([...new Set(asked)].sort(), [...planned].sort(), 'every question planned for today was asked')
    await dash.getByText(`${planned.length - 1} of ${planned.length} right first time.`).waitFor()
    await dash.waitForTimeout(800)
    await dash.screenshot({ path: path.join(shots, '19-study-session-done.png'), fullPage: true })

    // The session is recorded, and the test is ticked as studied today, as its tick box would do.
    const after = await until(() => state(), (s) => s.studyGuides?.[TEST.id]?.progress?.sessionsDone?.[0] && s.manualDone?.[TEST.id], 'the finished session in storage')
    const progress = after.studyGuides[TEST.id].progress
    assert.equal(progress.sessionsDone[0], today)
    assert.deepEqual({ right: progress.answers[first].right, wrong: progress.answers[first].wrong }, { right: 1, wrong: 1 })
    assert.equal(Object.keys(progress.answers).length, planned.length)
    assert.equal(after.manualDone[TEST.id], today)
    assert.equal(typeof after.doneAt[TEST.id], 'number')
    assert.equal(posts().length, 1, 'a session asks Claude nothing')
    await dash.getByRole('button', { name: 'Back to guide' }).click()
    await dash.getByRole('heading', { name: 'Done for today' }).waitFor()
    await dash.goto(page('dashboard'))
    await dash.getByRole('button', { name: /Done today/ }).click()
    assert.equal(await dash.locator('section.todo-card ul.work').getByLabel(`Studied today: ${TEST.title}`).isChecked(), true)
    // The guide is left in place: the Disconnect step checks that it goes and the key stays.
  })

  await step('a rejected key and a busy Claude each end on a screen that says what to do, and the old guide is kept', async () => {
    await dash.goto(studyUrl)
    await dash.getByRole('button', { name: 'Remake guide' }).click()
    await dash.getByRole('group', { name: 'Remake guide' }).getByRole('button', { name: 'Remake', exact: true }).click()
    await dash.getByRole('heading', { name: 'Make a new study guide' }).waitFor()
    const before = posts().length
    const nothingRaw = async () => {
      const html = await dash.content()
      for (const raw of [KEY, RAW_ERROR, 'authentication_error', 'overloaded_error']) assert.ok(!html.includes(raw), `"${raw}" is not on the page`)
    }
    try {
      claude.mode = 401
      await dash.getByRole('button', { name: 'Make study guide' }).click()
      await dash.getByRole('heading', { name: 'Anthropic didn’t accept your key' }).waitFor({ timeout: 30_000 })
      assert.match(await dash.getByRole('link', { name: 'Open Settings' }).getAttribute('href'), /dashboard\.html#settings$/)
      await dash.getByRole('button', { name: 'Try again' }).waitFor()
      await nothingRaw()
      assert.equal(posts().length, before + 1, 'a rejected key is not tried twice')
      await dash.waitForTimeout(800)
      await dash.screenshot({ path: path.join(shots, '19-study-key-rejected.png'), fullPage: true })

      claude.mode = 529
      await dash.getByRole('button', { name: 'Try again' }).click()
      await dash.getByRole('heading', { name: 'Claude is busy right now' }).waitFor({ timeout: 60_000 })
      await dash.getByRole('button', { name: 'Try again' }).waitFor()
      assert.equal(await dash.getByRole('link', { name: 'Open Settings' }).count(), 0)
      await nothingRaw()
      await dash.waitForTimeout(800)
      await dash.screenshot({ path: path.join(shots, '19-study-busy.png'), fullPage: true })
    } finally {
      claude.mode = 'guide'
    }
    // Neither failure touched the guide that was already there.
    await dash.getByRole('button', { name: 'Go back' }).click()
    await dash.getByRole('heading', { name: 'Done for today' }).waitFor()
    const entry = await guideOf(TEST.id)
    assert.equal(entry.progress.sessionsDone[0], dayKey())
    assert.equal(entry.guide.questions.length, GUIDE.questions.length)
  })

  await step('turning blocking off unblocks; disconnecting clears the data', async () => {
    await dash.goto(page('dashboard')) // the steps before may have left this tab on the study page
    // Disconnecting must take the study guides with it and leave the student's own key. If the steps
    // above did not get that far, put one of each there so this is still checked.
    const had = await state()
    if (!had.studyGuides?.[TEST.id]) await worker.evaluate(([id, guide]) => chrome.storage.local.set({ studyGuides: { [id]: { guide, sessions: [], sources: [], skipped: [], usedNotes: false, progress: { answers: {}, sessionsDone: {} } } } }), [TEST.id, GUIDE])
    if (had.aiKey !== KEY) await worker.evaluate((aiKey) => chrome.storage.local.set({ aiKey }), KEY)
    assert.ok((await guideOf(TEST.id))?.guide, 'a study guide is stored before disconnecting')
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByLabel('Block while work is due').uncheck()
    await dash.getByText('Saved').waitFor()
    await dash.getByRole('tab', { name: 'To do' }).click()
    await dash.getByRole('status').filter({ hasText: 'turned off in Settings' }).first().waitFor()
    await visit(tab)
    await tab.locator('#distraction').waitFor()
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByRole('button', { name: 'Disconnect' }).click()
    await dash.getByRole('heading', { name: 'Connect your Canvas' }).waitFor()
    const s = await state()
    assert.equal(s.canvas, undefined)
    assert.equal(s.items, undefined)
    assert.deepEqual(Object.keys(s.studyGuides ?? {}), [], 'study guides go with the Canvas data')
    assert.equal(s.aiKey, KEY, 'the Anthropic key is the student’s own and stays')
  })

  await step('sample data can be tried without Canvas, blocks nothing, and leaves nothing behind', async () => {
    await dash.getByRole('button', { name: 'Try it with sample data' }).click()
    await dash.getByRole('heading', { name: 'Hello, Sam' }).waitFor()
    await dash.getByText('You’re looking at sample data.').waitFor()
    // Nothing is really blocked while looking at the sample.
    await visit(tab)
    await tab.locator('#distraction').waitFor()
    // Every sample class has a gradebook.
    await dash.getByRole('tab', { name: 'Grades' }).click()
    const card = dash.getByRole('region', { name: 'Class grade' })
    const classes = await card.getByLabel('Class').locator('option').allTextContents()
    assert.equal(classes.length, 5)
    for (const name of classes) {
      await card.getByLabel('Class').selectOption({ label: name })
      await card.getByText('Categories', { exact: true }).waitFor()
    }
    await dash.waitForTimeout(800)
    await dash.screenshot({ path: path.join(shots, '17-sample-grades.png'), fullPage: true })
    await dash.getByRole('tab', { name: 'To do' }).click()
    // A sample test comes with a guide already written: no key is asked for and Claude is never called.
    const SAMPLE = 'assignment-demo-9'
    const seen = claude.seen
    await dash.getByRole('link', { name: 'Study guide for Unit 5 test', exact: true }).first().click()
    await dash.waitForURL((url) => String(url) === `${page('study')}?item=${SAMPLE}`)
    await dash.getByText('Sample guide', { exact: true }).waitFor()
    await dash.getByRole('heading', { name: /^Session 1 of \d: learn$/ }).waitFor()
    assert.equal(await dash.getByRole('button', { name: /Remake guide|Delete guide|Make study guide/ }).count(), 0) // a sample guide isn't the student's to remake
    await dash.getByRole('button', { name: /^Start today.s session$/ }).click()
    const sampleGuide = demoStudyGuide(SAMPLE).guide
    const answered = await answerQuestion(dash, sampleGuide, 'right')
    await dash.waitForTimeout(800)
    await dash.screenshot({ path: path.join(shots, '20-sample-study.png'), fullPage: true })
    await until(async () => (await guideOf(SAMPLE))?.progress?.answers?.[answered.id]?.right, (right) => right === 1, 'the sample answer in storage')
    assert.equal(claude.seen, seen, 'the sample asks Anthropic nothing')
    await dash.goto(page('dashboard'))
    await dash.getByRole('heading', { name: 'Hello, Sam' }).waitFor()
    await dash.getByRole('checkbox').first().check()
    await dash.waitForTimeout(1200)
    await dash.screenshot({ path: path.join(shots, '17-sample-data.png'), fullPage: true })
    // Leaving clears every trace of the sample.
    await dash.getByRole('button', { name: 'Connect Canvas' }).first().click()
    await dash.getByRole('heading', { name: 'Connect your Canvas' }).waitFor()
    let s = await state()
    for (const key of ['demo', 'canvas', 'items', 'courses', 'gradeData', 'inbox']) assert.equal(s[key], undefined, `${key} is gone`)
    assert.deepEqual(Object.keys(s.manualDone ?? {}), [])
    assert.deepEqual(Object.keys(s.studyGuides ?? {}), [], 'nothing of the sample guide is left')
    assert.equal(s.aiKey, KEY, 'the student’s own key is still there after the sample')
    // "Delete all my data" empties storage altogether.
    await dash.getByRole('button', { name: 'Try it with sample data' }).click()
    await dash.getByRole('heading', { name: 'Hello, Sam' }).waitFor()
    // Give it a key, a picked model and a guide with progress to delete.
    await dash.evaluate((itemId) => chrome.runtime.sendMessage({ type: 'study-progress', itemId, progress: { answers: { q1: { right: 1, wrong: 0, lastDay: '2000-01-01', sure: null } }, sessionsDone: {} }, studiedToday: false }), SAMPLE)
    await dash.getByRole('tab', { name: 'Settings' }).click()
    await dash.getByRole('region', { name: 'Study guides' }).getByLabel('Model').selectOption('claude-sonnet-5-5')
    s = await until(() => state(), (now) => now.aiModel === 'claude-sonnet-5-5', 'the picked model in storage')
    assert.equal(s.aiKey, KEY)
    assert.equal(s.aiModel, 'claude-sonnet-5-5')
    assert.ok(s.studyGuides?.[SAMPLE], 'a guide is stored before deleting everything')
    await dash.waitForTimeout(600)
    await dash.screenshot({ path: path.join(shots, '17-sample-settings.png'), fullPage: true })
    await dash.getByRole('button', { name: 'Delete all my data' }).click()
    await dash.getByRole('heading', { name: 'Connect your Canvas' }).waitFor({ timeout: 30_000 })
    s = await state()
    // Only blank housekeeping may be left: nothing of the student's.
    const left = Object.keys(s).filter((key) => !['settings', 'syncedAt', 'fetchedAt', 'wasLocked'].includes(key) && JSON.stringify(s[key]) !== '{}' && JSON.stringify(s[key]) !== '[]' && s[key] != null)
    assert.deepEqual(left, [])
    for (const key of ['aiKey', 'aiModel']) assert.equal(s[key], undefined, `${key} is gone`)
    assert.deepEqual(Object.keys(s.studyGuides ?? {}), [])
    assert.ok(!JSON.stringify(s).includes(KEY), 'the key is nowhere in storage')
    assert.ok(!JSON.stringify(await worker.evaluate(() => chrome.storage.sync.get(null))).includes(KEY), 'nor in synced storage')
  })
} finally {
  console.log(results.join('\n'))
  await context.close()
  server.close()
}
