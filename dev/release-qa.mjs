// Invoked by dev/release.py in a disposable extraction directory.
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'
import { startMockCanvas } from './mock-canvas.mjs'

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
  const ctx = await launch(ext)
  try {
    const { base, dash } = await installed(ctx, ext)
    const login = await ctx.newPage()
    await login.goto(`http://localhost:${port}/login`)
    await login.close()
    await dash.getByLabel('Your school’s Canvas address').fill(`localhost:${port}`)
    await dash.getByRole('button', { name: 'Connect Canvas' }).click()
    await dash.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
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
    await configure(false)
    await redirects(ctx, base, 0)
    await dash.locator('.fact-focus').getByRole('button', { name: 'Start focus' }).click()
    await dash.getByRole('dialog').getByRole('button', { name: 'End early' }).waitFor()
    assert.match(await dash.locator('.fm-note').innerText(), [/No sites are blocked/, /1 of 2 sites blocked/, /Sites are blocked until the timer ends/][count])
    await redirects(ctx, base, count)
    console.log(`PASS ${count}/2 grants: dashboard, popup, homework, off, focus${count < 2 ? ', denial and retry' : ''}`)
  } finally { await ctx.close() }
}

await stockInstall()
const server = await startMockCanvas(port)
try {
  for (const count of [0, 1, 2]) await fixture(count)
} finally { server.close() }
