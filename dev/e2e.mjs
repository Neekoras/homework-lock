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
import { startMockCanvas } from './mock-canvas.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = path.join(root, '.e2e')
const ext = path.join(work, 'ext')
const shots = path.join(work, 'shots')
rmSync(work, { recursive: true, force: true })
mkdirSync(shots, { recursive: true })
for (const entry of ['manifest.json', 'src', 'icons', 'dev']) cpSync(path.join(root, entry), path.join(ext, entry), { recursive: true })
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

const results = []
const step = async (name, fn) => {
  try {
    await fn()
    results.push(`ok    ${name}`)
  } catch (error) {
    results.push(`FAIL  ${name}\n      ${String(error.message).split('\n')[0]}`)
    process.exitCode = 1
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
    await dash.getByText('not logged in to Canvas').waitFor()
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
    assert.equal(s.items.length, 6) // six pieces of work; the announcement is dropped
  })

  await step('the dashboard splits tests from assignments and shows the lock', async () => {
    await dash.getByRole('status').filter({ hasText: 'Locked' }).first().waitFor()
    const tests = dash.getByLabel('Tests and quizzes')
    await tests.getByText('Quiz 3: Neural network structure').waitFor()
    await tests.getByText('Unit 5 test').waitFor()
    const work = dash.getByLabel('Assignments')
    await work.getByText('Cell respiration lab report').waitFor()
    assert.equal(await work.getByText('Quiz 3').count(), 0)
    await dash.screenshot({ path: path.join(shots, '2-dashboard.png'), fullPage: true })
  })

  await step('the toolbar badge counts what is blocking', async () => {
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '3') // overdue lab, quiz today, DBQ today
  })

  await step('a site can be added to the block list from the dashboard', async () => {
    await dash.getByLabel('Site to block').fill(`https://www.${SITE}/feed`)
    await dash.getByRole('button', { name: 'Add' }).click()
    await dash.locator('.sites li', { hasText: SITE }).waitFor()
    assert.ok((await state()).settings.sites.includes(SITE))
  })

  const tab = await context.newPage()
  await step('a blocked site is replaced by the blocked page, which lists the work', async () => {
    await tab.goto(`http://${SITE}:9009/`)
    assert.match(tab.url(), /blocked\.html\?site=distraction\.test/)
    await tab.getByRole('heading', { name: `${SITE} can wait.` }).waitFor()
    await tab.getByText('3 things are due first').waitFor()
    await tab.screenshot({ path: path.join(shots, '3-blocked.png') })
  })

  await step('the break button counts down first and can be cancelled', async () => {
    await tab.getByRole('button', { name: 'Take a 10-minute break' }).click()
    await tab.getByText('Break starts in').waitFor()
    await tab.getByRole('button', { name: 'Never mind' }).click()
    assert.equal(await tab.getByText('Break starts in').count(), 0)
    assert.equal((await state()).breakState, undefined) // nothing was used
  })

  await step('a break unblocks the site, and ending it blocks again', async () => {
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'take-break' }))
    await tab.goto(`http://${SITE}:9009/`)
    await tab.locator('#distraction').waitFor()
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'end-break' }))
    await tab.goto(`http://${SITE}:9009/`)
    assert.match(tab.url(), /blocked\.html/)
    assert.equal((await state()).breakState.used, 1)
  })

  await step('ticking the work off clears the lock and the site loads', async () => {
    for (const title of ['Cell respiration lab report', 'Quiz 3: Neural network structure', 'DBQ: Causes of the Civil War']) {
      await tab.getByLabel(new RegExp(`: ${title}$`)).check()
    }
    await tab.getByRole('heading', { name: 'You’re clear.' }).waitFor()
    await tab.screenshot({ path: path.join(shots, '4-clear.png') })
    await tab.getByRole('link', { name: `Go to ${SITE}` }).waitFor()
    await tab.goto(`http://${SITE}:9009/`)
    await tab.locator('#distraction').waitFor()
    assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '')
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

  await step('the popup lists this week and the lock state', async () => {
    const popup = await context.newPage()
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.goto(page('popup'))
    await popup.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
    await popup.getByText('DBQ: Causes of the Civil War').waitFor()
    await popup.screenshot({ path: path.join(shots, '5-popup.png') })
    await popup.close()
  })

  await step('turning blocking off unblocks; disconnecting clears the data', async () => {
    await dash.reload()
    await dash.getByLabel('Block sites until my work is done').uncheck()
    await dash.getByRole('status').filter({ hasText: 'Blocking is off' }).first().waitFor()
    await tab.goto(`http://${SITE}:9009/`)
    await tab.locator('#distraction').waitFor()
    await dash.getByRole('button', { name: 'Disconnect' }).click()
    await dash.getByRole('heading', { name: 'Connect your Canvas' }).waitFor()
    const s = await state()
    assert.equal(s.canvas, undefined)
    assert.equal(s.items, undefined)
  })
} finally {
  console.log(results.join('\n'))
  await context.close()
  server.close()
}
