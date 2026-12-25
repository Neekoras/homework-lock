// Invoked by dev/release.py in a disposable extraction directory.
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'
import { ITEMS, startMockCanvas } from './mock-canvas.mjs'

const [stock, out] = process.argv.slice(2)
const root = dirname(stock)
const port = Number(process.env.E2E_PORT ?? 19321)
const sites = ['one.test', 'two.test']
const origins = sites.map(site => `*://*.${site}/*`)
const manifest = JSON.parse(readFileSync(join(stock, 'manifest.json')))
assert.equal(manifest.host_permissions, undefined)
assert.deepEqual(manifest.optional_host_permissions, ['*://*/*'])
assert.deepEqual(manifest.permissions, ['storage', 'alarms', 'notifications', 'declarativeNetRequestWithHostAccess', 'activeTab'])

async function launch(ext, restart = false) {
  // Install after the first window exists: startup flags alone can race
  // openOptionsPage against Chromium creating its initial blank window.
  const flags = restart ? [`--load-extension=${ext}`] : ['--enable-unsafe-extension-debugging']
  const ctx = await chromium.launchPersistentContext(`${ext}-profile`, {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [...flags, '--no-proxy-server',
      '--host-resolver-rules=MAP *.test 127.0.0.1, MAP localhost 127.0.0.1, MAP * ~NOTFOUND'],
  })
  ctx.setDefaultTimeout(8000)
  return ctx
}

async function installed(ctx, ext) {
  const session = await ctx.browser().newBrowserCDPSession()
  const { id } = await session.send('Extensions.loadUnpacked', { path: ext })
  const base = `chrome-extension://${id}`
  const url = `${base}/${manifest.options_ui.page}`
  for (let i = 0; i < 80 && !ctx.pages().some(p => p.url() === url); i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const dash = ctx.pages().find(p => p.url() === url)
  assert.ok(dash, `Expected ${url}; found ${ctx.pages().map(p => p.url())}, workers ${ctx.serviceWorkers().map(w => w.url())}`)
  await dash.locator('form.connect').waitFor()
  return { base, dash }
}

async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, `${name}.png`), animations: 'disabled' })
}

async function stockInstall() {
  let ctx = await launch(stock)
  try {
    const { base, dash } = await installed(ctx, stock)
    assert.deepEqual(await dash.evaluate(async () => (await chrome.permissions.getAll()).origins), [])
    await dash.getByText('Try it with sample data').click()
    await dash.locator('.next-work').first().waitFor()
    await capture(dash, 'dashboard')
    const popup = await ctx.newPage()
    await popup.goto(`${base}/${manifest.action.default_popup}`)
    await popup.locator('.strip').first().waitFor()
    await dash.locator('.fact-focus').getByRole('button', { name: 'Start focus' }).click()
    await dash.getByRole('dialog').getByRole('button', { name: 'End early' }).waitFor()
    await capture(dash, 'focus')
    const until = await dash.evaluate(async () => {
      await chrome.alarms.clear('focus-end')
      await chrome.alarms.clear('rest-end')
      return (await chrome.storage.local.get('focus')).focus.until
    })
    await ctx.close()
    ctx = await launch(stock, true)
    const page = await ctx.newPage()
    await page.goto(`${base}/${manifest.options_ui.page}`)
    await page.getByRole('region', { name: 'Focus' }).getByRole('button', { name: 'End early' }).waitFor()
    await page.waitForFunction(async () => Boolean(await chrome.alarms.get('rest-end')))
    const [end, rest, rules] = await page.evaluate(async () => [
      (await chrome.alarms.get('focus-end')).scheduledTime,
      (await chrome.alarms.get('rest-end')).scheduledTime,
      await chrome.declarativeNetRequest.getDynamicRules(),
    ])
    assert.equal(end, until)
    assert.ok(rest > until)
    assert.deepEqual(rules, [])
    console.log('PASS stock install, no grants, sample dashboard, popup, focus, restart and both alarms')
  } finally { await ctx.close() }
}

async function redirects(ctx, base, count, homework = false) {
  for (const [i, site] of sites.entries()) {
    const tab = await ctx.newPage()
    await tab.goto(`http://${site}:${port}/`)
    if (i < count) {
      await tab.locator('h1').waitFor()
      assert.ok(tab.url().startsWith(`${base}/src/blocked/blocked.html?site=${site}`), tab.url())
      if (homework && count === 2 && i === 0) {
        await tab.getByRole('button', { name: /Continue to/ }).waitFor()
        await capture(tab, 'blocked')
        await tab.getByRole('checkbox').first().click()
        const undo = tab.getByRole('button', { name: 'Undo', exact: true })
        await undo.waitFor()
        await tab.setViewportSize({ width: 390, height: 700 })
        assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await undo.click()
        await undo.waitFor({ state: 'hidden' })
        await tab.locator('.start-link').click()
        await tab.waitForURL(`http://localhost:${port}/courses/11/assignments/1`)
      }
    } else await tab.locator('#distraction').waitFor()
    await tab.close()
  }
}

async function fixture(count) {
  const ext = join(root, `fixture-${count}`)
  cpSync(stock, ext, { recursive: true })
  const host_permissions = ['http://localhost/*', ...origins.slice(0, count)]
  writeFileSync(join(ext, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions }))
  let ctx = await launch(ext)
  try {
    let { base, dash } = await installed(ctx, ext)
    const address = dash.getByLabel('Your school’s Canvas address')
    const connect = dash.getByRole('button', { name: 'Connect Canvas' })
    await address.fill(`localhost:${port}`)
    let login
    if (count === 0) {
      // Deny only the first request. The retry uses the fixture's localhost grant.
      await dash.evaluate(() => {
        const request = chrome.permissions.request
        chrome.permissions.request = async () => {
          chrome.permissions.request = request
          return false
        }
      })
      await connect.click()
      await dash.getByRole('alert').filter({ hasText: /Chrome didn’t give permission/ }).waitFor()
      assert.equal(await address.inputValue(), `localhost:${port}`)
      await connect.click()
      const opened = ctx.waitForEvent('page')
      await dash.getByRole('link', { name: 'Open Canvas to log in' }).click()
      login = await opened
      await login.waitForURL(`http://localhost:${port}/`)
      assert.equal(await dash.evaluate(async () => (await chrome.storage.local.get('canvas')).canvas), undefined)
    } else login = await ctx.newPage()
    await login.goto(`http://localhost:${port}/login`)
    await login.close()
    assert.equal(await address.inputValue(), `localhost:${port}`)
    await connect.click()
    await dash.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
    if (count === 0) console.log('PASS simulated Canvas permission denial, signed-out retry and login recovery without retyping')
    if (count === 2) {
      const first = dash.getByLabel('First site to block')
      await dash.setViewportSize({ width: 390, height: 700 })
      assert.equal(await dash.locator('.setup-card button.primary').innerText(), 'Block only this site')
      assert.ok((await first.boundingBox()).y < (await dash.locator('.setup-card .sites').boundingBox()).y)
      await first.scrollIntoViewIfNeeded()
      await capture(dash, 'first-site')
      assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await dash.setViewportSize({ width: 1280, height: 800 })
      await dash.evaluate(() => {
        const request = chrome.permissions.request.bind(chrome.permissions)
        window.firstRequests = []
        chrome.permissions.request = async args => {
          window.firstRequests.push(args.origins)
          return window.firstRequests.length > 1 && request(args)
        }
      })
      await first.fill('one.test')
      await first.press('Enter')
      await dash.getByText(/Chrome didn’t grant access/).waitFor()
      assert.equal(await first.inputValue(), 'one.test')
      await first.press('Enter')
      await dash.locator('.setup-card').waitFor({ state: 'hidden' })
      assert.deepEqual(await dash.evaluate(() => window.firstRequests), [[origins[0]], [origins[0]]])
      assert.deepEqual(await dash.evaluate(async () => (await chrome.storage.local.get('settings')).settings.sites), ['one.test'])
      await redirects(ctx, base, 1)
    }
    const configure = async lockEnabled => {
      await dash.evaluate(async ({ sites, lockEnabled }) => {
        const { settings } = await chrome.runtime.sendMessage({ type: 'get-state' })
        await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, sites, lockEnabled } })
      }, { sites, lockEnabled })
      await dash.reload()
      await dash.locator('.next-work').first().waitFor()
    }
    await configure(true)
    const popup = await ctx.newPage()
    await popup.setViewportSize({ width: 380, height: 700 })
    await popup.goto(`${base}/${manifest.action.default_popup}`)
    for (const p of [dash, popup]) {
      const status = await p.locator('.strip').first().innerText()
      assert.ok(status.includes(['Not blocking', '1 of 2 sites blocked', 'Sites blocked'][count]), status)
    }
    if (count < 2) {
      await dash.evaluate(() => {
        window.requests = []
        chrome.permissions.request = async ({ origins }) => { window.requests.push(origins); return false }
      })
      const card = dash.locator('.setup-card')
      await card.getByText('Allow blocking', { exact: true }).click()
      await card.getByRole('alert').filter({ hasText: /Chrome didn’t give permission/ }).waitFor()
      await card.getByText('Change the sites').click()
      const panel = dash.locator('section[aria-label="Blocked sites"]')
      await panel.getByRole('button', { name: 'Allow blocking' }).click()
      await panel.getByRole('alert').filter({ hasText: /Chrome didn’t give permission/ }).waitFor()
      assert.deepEqual(await dash.evaluate(() => window.requests), [origins.slice(count), origins.slice(count)])
      await dash.locator('#tab-overview').click()
    }
    await redirects(ctx, base, count, true)
    if (count === 2) {
      const lesson = await ctx.newPage()
      const url = `http://one.test:${port}/class/video?unit=3#notes`
      await lesson.goto(url)
      const other = await ctx.newPage()
      const secondUrl = `http://two.test:${port}/`
      await other.goto(secondUrl)
      const switchPass = lesson.getByRole('button', { name: 'Continue to one.test', exact: true })
      await switchPass.waitFor({ timeout: 15000 })
      await lesson.locator('#pass-length').focus()
      await other.getByRole('button', { name: 'Continue to two.test', exact: true }).click({ timeout: 15000 })
      await other.waitForURL(secondUrl)
      await lesson.bringToFront()
      await lesson.getByText(/replaces your pass for two.test/).waitFor()
      assert.ok(await lesson.locator('#continue').isDisabled())
      await switchPass.click({ timeout: 15000 })
      await lesson.waitForURL(url)
      await other.waitForURL(`${base}/src/blocked/blocked.html?site=two.test#${secondUrl}`)
      await other.getByText(/replaces your pass for one.test/).waitFor()
      console.log('PASS other open wall restarts its wait; first enabled click switches passes and reclaims previous tab')
      await lesson.reload()
      await lesson.locator('#distraction').waitFor()
      await other.close()
      await lesson.close()
      const until = await dash.evaluate(async () => {
        await chrome.alarms.clear('pass-end')
        return (await chrome.storage.local.get('pass')).pass.until
      })
      await ctx.close()
      ctx = await launch(ext, true)
      dash = await ctx.newPage()
      await dash.goto(`${base}/${manifest.options_ui.page}`)
      await dash.waitForFunction(async time => (await chrome.alarms.get('pass-end'))?.scheduledTime === time, until)
      const reopened = await ctx.newPage()
      await reopened.goto(url)
      await reopened.locator('#distraction').waitFor()
      const second = await ctx.newPage()
      await second.goto(`http://two.test:${port}/`)
      await second.getByText(/replaces your pass for one.test/).waitFor()
      if (process.env.REAL_EXPIRY === '1') {
        console.log('Waiting for original scoped pass deadline', new Date(until).toISOString())
        await reopened.waitForURL(`${base}/src/blocked/blocked.html?site=one.test#${url}`, { timeout: 330000 })
        assert.ok(Date.now() >= until - 1000 && Date.now() < until + 30000)
        assert.ok(second.url().startsWith(`${base}/src/blocked/blocked.html?site=two.test`))
        await redirects(ctx, base, 2)
        console.log('PASS real expiry reclaimed the open lesson and both fresh navigations', new Date().toISOString())
      }
      await second.close()
      await reopened.close()
      console.log('PASS one-site onboarding and timed class link pass; second site still blocked across restart')
      await dash.evaluate(async () => {
        const { settings } = await chrome.runtime.sendMessage({ type: 'get-state' })
        await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, blockStyle: 'block' } })
      })
      const wall = await ctx.newPage()
      await wall.goto(url)
      const takeBreak = wall.getByRole('button', { name: 'Take a 10-minute break on all sites' })
      await takeBreak.click()
      await wall.getByRole('button', { name: 'Never mind' }).waitFor()
      await wall.getByRole('checkbox', { name: /Quiz 3/ }).click()
      await takeBreak.waitFor()
      // Allow the entire original countdown to elapse. A detached timer used to open both sites.
      await wall.waitForTimeout(21500)
      assert.equal(await dash.evaluate(async () => (await chrome.storage.local.get('breakState')).breakState?.used ?? 0), 0)
      await redirects(ctx, base, 2)
      await wall.getByRole('button', { name: 'Undo', exact: true }).click()
      await wall.getByRole('checkbox', { name: /Quiz 3/ }).waitFor()
      console.log('PASS redraw cancels hidden countdown without spending a break or opening either site')
      const peer = await ctx.newPage()
      await peer.goto(secondUrl)
      await takeBreak.click()
      await wall.getByRole('button', { name: 'Never mind' }).waitFor()
      const armedAt = Date.now()
      await peer.getByRole('button', { name: 'Start 25 min focus', exact: true }).click()
      await wall.getByRole('button', { name: 'End focus early' }).waitFor()
      await peer.getByRole('button', { name: 'End focus early' }).click()
      await takeBreak.waitFor({ timeout: 15000 })
      assert.ok(Date.now() - armedAt < 20000, 'Focus ended before the original break countdown')
      await wall.waitForTimeout(Math.max(0, armedAt + 21500 - Date.now()))
      assert.equal(await dash.evaluate(async () => (await chrome.storage.local.get('breakState')).breakState?.used ?? 0), 0)
      await takeBreak.waitFor()
      await peer.getByRole('button', { name: 'Take a 10-minute break on all sites' }).waitFor()
      await redirects(ctx, base, 2)
      await peer.close()
      console.log('PASS starting then ending Focus in a second wall cancels the armed all-sites break')
      await takeBreak.click()
      await wall.waitForURL(url, { timeout: 30000 })
      await redirects(ctx, base, 0)
      const end = await dash.evaluate(async () => {
        await chrome.alarms.clear('break-end')
        return (await chrome.storage.local.get('breakState')).breakState.until
      })
      await ctx.close()
      ctx = await launch(ext, true)
      dash = await ctx.newPage()
      await dash.goto(`${base}/${manifest.options_ui.page}`)
      await dash.waitForFunction(async time => (await chrome.alarms.get('break-end'))?.scheduledTime === time, end)
      await dash.getByRole('button', { name: 'End break', exact: true }).click()
      await dash.getByText('Sites blocked', { exact: true }).first().waitFor()
      await redirects(ctx, base, 2)
      console.log('PASS explicit all-sites break, restart restores alarm, early end re-blocks both')
    }
    await configure(false)
    await redirects(ctx, base, 0)
    await dash.locator('.fact-focus').getByRole('button', { name: 'Start focus' }).click()
    await dash.getByRole('dialog').getByRole('button', { name: 'End early' }).waitFor()
    assert.match(await dash.locator('.fm-note').innerText(), [/No sites are blocked/, /1 of 2 sites blocked/, /Sites are blocked until the timer ends/][count])
    await redirects(ctx, base, count)
    console.log(`PASS ${count}/2 grants: dashboard, popup, homework, off, focus${count < 2 ? ', denial and retry' : ''}`)
  } finally { await ctx.close() }
}

// Use a real hostname hierarchy, but serve both Canvas and its assignments on loopback.
async function schoolFixture() {
  const ext = join(root, 'fixture-school')
  cpSync(stock, ext, { recursive: true })
  const host_permissions = ['*://*.school.test/*', origins[0]]
  writeFileSync(join(ext, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions }))
  const ctx = await launch(ext)
  try {
    const school = 'https://canvas.school.test'
    await ctx.route(`${school}/**`, async route => {
      const { pathname, search } = new URL(route.request().url())
      if (!pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: `<h1>Assignment ${pathname.split('/').pop()}</h1>` })
      const res = await fetch(`http://127.0.0.1:${port}${pathname}${search}`, { headers: { cookie: 'canvas_session=1' } })
      await route.fulfill({ status: res.status, contentType: 'application/json', body: await res.text() })
    })
    const { dash, base } = await installed(ctx, ext)
    await dash.getByLabel('Your school’s Canvas address').fill(school)
    await dash.getByRole('button', { name: 'Connect Canvas' }).click()
    const first = dash.getByLabel('First site to block')
    for (const domain of ['canvas.school.test', 'school.test']) {
      await first.fill(domain)
      await first.press('Enter')
      await dash.getByText(/That includes your Canvas site/).waitFor()
    }
    const setSites = async sites => dash.evaluate(async sites => {
      const { settings } = await chrome.runtime.sendMessage({ type: 'get-state' })
      const next = await chrome.runtime.sendMessage({ type: 'save-settings', settings: { ...settings, sites } })
      if (next.error) throw new Error(next.error)
    }, sites)
    await setSites(['canvas.school.test', 'school.test', 'video.one.test'])
    const tab = await ctx.newPage()
    const lesson = `http://video.one.test:${port}/video?id=3#time`
    await tab.goto(lesson)
    await tab.locator('.start-link').click()
    await tab.getByRole('heading', { name: 'Assignment 1' }).waitFor()
    const wall = await ctx.newPage()
    await wall.goto(lesson)
    await wall.getByRole('checkbox', { name: /Cell respiration/ }).click()
    await wall.locator('.start-link').filter({ hasText: /Quiz 3/ }).click()
    await wall.getByRole('heading', { name: 'Assignment 2' }).waitFor()
    // An unlinked quiz should not make optional paid setup outrank a reachable assignment.
    const quiz = ITEMS.find(item => item.plannable_id === 2)
    const quizUrl = quiz.html_url
    try {
      quiz.html_url = null
      const refreshed = await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' }))
      assert.ok(!refreshed.lastError, JSON.stringify(refreshed.lastError))
      assert.equal(refreshed.items.find(item => item.id === 'quiz-2')?.url, null, 'Canvas fixture must deliver the unlinked quiz')
      await wall.goto(lesson)
      await wall.getByRole('link', { name: /Study guide for Quiz 3/ }).waitFor()
      assert.equal(await wall.locator('a.primary').getAttribute('href'), `${school}/courses/11/assignments/3`)
      await wall.locator('a.primary').click()
      await wall.getByRole('heading', { name: 'Assignment 3' }).waitFor()
    } finally {
      quiz.html_url = quizUrl
      await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'refresh' }))
    }
    await wall.goto(lesson)
    await wall.getByRole('button', { name: /Continue to video.one.test/ }).waitFor()
    await setSites(['school.test', 'one.test'])
    await wall.waitForURL(`${base}/src/blocked/blocked.html?site=one.test#${lesson}`)
    // Slider focus normally defers redraws, but must never preserve a broader pass.
    await wall.getByRole('button', { name: 'Continue to one.test', exact: true }).waitFor({ timeout: 15000 })
    await wall.locator('#pass-length').focus()
    await setSites(['school.test', 'one.test', 'video.one.test'])
    const narrowWall = `${base}/src/blocked/blocked.html?site=video.one.test#${lesson}`
    await wall.waitForURL(narrowWall)
    const fresh = await ctx.newPage()
    await fresh.goto(lesson)
    await fresh.waitForURL(narrowWall)
    await fresh.close()
    await wall.getByRole('button', { name: 'Continue to video.one.test', exact: true }).click({ timeout: 15000 })
    await wall.waitForURL(lesson)
    const sibling = await ctx.newPage()
    const chat = `http://chat.one.test:${port}/`
    await sibling.goto(chat)
    await sibling.waitForURL(`${base}/src/blocked/blocked.html?site=one.test#${chat}`)
    await sibling.close()
    console.log('PASS most specific pass on stale and fresh walls, sibling stays blocked')
    await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'start-focus', minutes: 25 }))
    await wall.waitForURL(narrowWall)
    assert.equal(tab.url(), `${school}/courses/11/assignments/1`)
    await wall.goto(`http://chat.school.test:${port}/`)
    assert.ok(wall.url().startsWith(`${base}/src/blocked/blocked.html?site=school.test`))
    await wall.goto(`${school}/courses/11/assignments/2`)
    await wall.getByRole('heading', { name: 'Assignment 2' }).waitFor()
    console.log('PASS Canvas parent protection, direct quiz, updated wall scope, Focus and sibling enforcement')
  } finally { await ctx.close() }
}

await stockInstall()
const server = await startMockCanvas(port)
try {
  await schoolFixture()
  for (const count of [0, 1, 2]) await fixture(count)
} finally { server.close() }
