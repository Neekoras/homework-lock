// Run with the preserved release and a candidate ZIP. Only disposable profiles use fixture grants.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { startMockCanvas } from './mock-canvas.mjs'

const [old, candidate] = process.argv.slice(2)
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
assert.equal(digest(old), '637b5026d99c44d6e87f0a68c391086304451c9d4c30a8e2709475af62911474')
const entries = file => execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' })
assert.equal(entries(candidate), entries(old))
console.log('Candidate', digest(candidate))
const root = mkdtempSync(join(tmpdir(), 'homework-upgrade-'))
const port = Number(process.env.E2E_PORT ?? 19532)
const school = `http://localhost:${port}`
const sites = ['one.test', 'two.test']
const origins = sites.map(site => `*://*.${site}/*`)
const url = site => `http://${site}:${port}/lesson?q=1#notes`
let ctx, dash, server, slow, base
const send = (type, data = {}) => dash.evaluate(msg => chrome.runtime.sendMessage(msg), { type, ...data })
const stored = () => dash.evaluate(() => chrome.storage.local.get(['settings', 'breakState', 'canvas', 'items', 'lastError', 'fetchedAt']))
// Check resolved Chrome API values, not the truthiness of an injected Promise.
async function eventually(check, message, timeout = 7000) {
  const end = Date.now() + timeout
  while (!(await check())) {
    if (Date.now() >= end) assert.fail(message)
    await delay(100)
  }
}
const tab = async address => {
  const page = await ctx.newPage()
  await page.goto(address)
  return page
}
const wall = (page, site, destination = url(site)) => page.waitForURL(`${base}/src/blocked/blocked.html?site=${site}#${destination}`, { timeout: 5000 })

function extract(file, grants) {
  const ext = join(root, grants ? 'fixture' : 'stock')
  execFileSync('unzip', ['-oq', file, '-d', ext])
  const path = join(ext, 'manifest.json')
  const manifest = JSON.parse(readFileSync(path))
  assert.equal(manifest.host_permissions, undefined)
  if (grants) writeFileSync(path, JSON.stringify({ ...manifest, host_permissions: ['http://localhost/*', ...origins] }))
  return { ext, manifest }
}

async function boot(file, grants, restart = false) {
  const { ext, manifest } = extract(file, grants)
  ctx = await chromium.launchPersistentContext(`${ext}-profile`, {
    channel: 'chromium', headless: true, ignoreDefaultArgs: ['--disable-extensions', '--disable-back-forward-cache'],
    args: [`--load-extension=${ext}`, ...(restart ? ['--restore-last-session'] : []), '--no-proxy-server', '--host-resolver-rules=MAP *.test 127.0.0.1, MAP localhost 127.0.0.1, MAP * ~NOTFOUND'],
  })
  ctx.setDefaultTimeout(7000)
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  const origin = new URL(worker.url()).host
  if (restart) assert.equal(base, `chrome-extension://${origin}`)
  base = `chrome-extension://${origin}`
  dash = await tab(`${base}/${manifest.options_ui.page}`)
  assert.equal(await dash.evaluate(() => chrome.runtime.getManifest().version), manifest.version)
}

async function upgrade(grants) {
  await boot(old, grants)
  if (grants) {
    await (await tab(`${school}/login`)).close()
    await dash.getByLabel('Your school’s Canvas address').fill(`localhost:${port}`)
    await dash.getByRole('button', { name: 'Connect Canvas' }).click()
    await dash.getByRole('heading', { name: 'Hello, Alex' }).waitFor()
  } else {
    await send('add-task', { title: 'Local paper', dueAt: new Date().toISOString() })
  }
  const { settings } = await send('get-state')
  await send('save-settings', { settings: { ...settings, sites, breakMinutes: 1, blockStyle: 'block', focusMinutes: 35 } })
  assert.equal((await send('take-break')).lock.reason, 'break')
  const before = await stored()
  assert.equal(before.breakState.used, 1)
  await dash.evaluate(() => chrome.alarms.clear('break-end'))
  // Swapping files and relaunching with --load-extension alone can reuse the old
  // worker even when getManifest() already reports the new build. Reload in place.
  const manager = await tab('chrome://extensions/')
  if (!(await manager.evaluate(async () => (await chrome.developerPrivate.getProfileConfiguration()).inDeveloperMode))) {
    await manager.locator('#devMode').click()
  }
  const { manifest } = extract(candidate, grants)
  assert.equal(manifest.version, '0.4.1')
  const replacement = ctx.waitForEvent('serviceworker', w => w.url().startsWith(base))
  await manager.evaluate(id => chrome.developerPrivate.reload(id), new URL(base).host)
  const worker = await replacement
  const info = await manager.evaluate(id => chrome.developerPrivate.getExtensionInfo(id), new URL(base).host)
  assert.equal(info.version, manifest.version)
  assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version), manifest.version)
  console.log('Reloaded worker, tab listener:', await worker.evaluate(() => chrome.tabs.onUpdated.hasListeners()))
  dash = await tab(`${base}/${manifest.options_ui.page}`)
  await manager.close()
  const after = await stored()
  assert.deepEqual(after.settings, before.settings)
  assert.deepEqual(after.canvas, before.canvas)
  assert.deepEqual(after.items, before.items)
  assert.deepEqual(after.breakState, before.breakState)
  assert.equal((await send('get-state')).lock.reason, 'break')
  await eventually(async () => (await dash.evaluate(() => chrome.alarms.get('break-end')))?.scheduledTime === before.breakState.until, 'original alarm missing')
  console.log('PASS same-ID upgrade, original settings, break count and restored deadline', grants ? 'with Canvas fixture' : 'unmodified archives')
  return before
}

async function exercise() {
  await upgrade(false)
  await ctx.close()
  server = await startMockCanvas(port)
  const before = await upgrade(true)
  assert.equal(before.canvas.baseUrl, school)
  assert.ok(before.items.length)
  await (await tab(`${school}/logout`)).close()
  await dash.getByRole('button', { name: 'Refresh', exact: true }).first().click()
  await eventually(async () => (await stored()).lastError?.kind === 'login', 'login warning missing')
  assert.deepEqual((await stored()).items, before.items)
  const warning = dash.getByRole('alert').filter({ hasText: 'Saved assignments may be out of date' }).first()
  await warning.filter({ hasText: /logged in.*this Chrome profile.*Refresh/ }).waitFor()
  assert.equal(await warning.getByRole('link', { name: 'Sign in to Canvas' }).getAttribute('href'), school)
  await (await tab(`${school}/login`)).close()
  await send('refresh')
  assert.equal((await stored()).lastError, null)
  server.close()
  await send('refresh')
  const offline = await stored()
  assert.equal(offline.lastError.kind, 'network')
  assert.deepEqual(offline.items, before.items)
  await warning.filter({ hasText: /Check your connection, then press Refresh/ }).waitFor()
  server = await startMockCanvas(port)
  await send('refresh')
  assert.equal((await stored()).lastError, null)
  console.log('PASS expired session and offline refresh retain assignments; reconnect clears both errors')

  const settled = await tab(url(sites[0]))
  await settled.locator('#distraction').waitFor()
  const peer = await tab(url(sites[1]))
  const historyUrl = `${url(sites[0])}-history`
  const history = await tab(historyUrl)
  const events = await ctx.newCDPSession(history)
  await events.send('Page.enable')
  let restores = 0
  events.on('Page.frameNavigated', ({ frame, type }) => {
    if (frame.url + (frame.urlFragment ?? '') === historyUrl && type === 'BackForwardCacheRestore') restores++
  })
  events.on('Page.backForwardCacheNotUsed', event => console.log('Cache miss', event.notRestoredExplanations))
  const away = `http://neutral.test:${port}/away`
  await history.goto(away)
  await history.goBack({ waitUntil: 'commit' })
  await history.locator('#distraction').waitFor()
  assert.equal(restores, 1, 'control must restore the original document')
  await history.goto(away)
  const pending = await ctx.newPage()
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  // Hold the HTTP response after Chrome has admitted the request, not before rule matching.
  slow = createServer(async (_req, res) => {
    started.resolve()
    await gate.promise
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<h1>Delayed lesson</h1>')
  })
  await new Promise(resolve => slow.listen(0, '127.0.0.1', resolve))
  const delayed = `http://two.test:${slow.address().port}/lesson?q=1#notes`
  const deadline = before.breakState.until
  const session = await ctx.newCDPSession(dash)
  // Playwright can retain the Worker object across MV3 suspension. Check Chromium itself.
  const stopped = Promise.withResolvers()
  session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    if (versions.some(v => v.scriptURL.startsWith(base) && v.runningStatus === 'stopped')) stopped.resolve()
  })
  await session.send('ServiceWorker.enable')
  await session.send('ServiceWorker.stopAllWorkers')
  await Promise.race([stopped.promise, delay(5000).then(() => assert.fail('Worker did not stop'))])
  console.log('PASS worker stopped; waiting for original deadline', new Date(deadline).toISOString())
  await delay(Math.max(0, deadline - Date.now() - 1800))
  const navigation = pending.goto(delayed, { timeout: 12000 }).catch(error => error)
  await Promise.race([started.promise, navigation.then(() => assert.fail('Navigation never reached the fixture'))])
  assert.ok(Date.now() < deadline)
  await wall(settled, sites[0])
  await wall(peer, sites[1])
  assert.ok(Date.now() >= deadline - 100)
  // A fresh profile's first periodic tick can coincide with its one-minute break.
  // Keep the response pending through that reconciliation as well.
  await delay(3000)
  gate.resolve()
  await navigation
  await wall(await tab(url(sites[0])), sites[0])
  await wall(pending, sites[1], delayed)
  await history.goBack({ waitUntil: 'commit' })
  await wall(history, sites[0], historyUrl)
  console.log('PASS history Back after rule update, simultaneous tabs; cache restores:', restores)
  console.log('PASS worker wake reclaimed settled, in-flight and new navigations')

  const manager = await tab(`chrome://extensions/?id=${base.slice('chrome-extension://'.length)}`)
  const access = async method => {
    await manager.evaluate(([action, id, origin]) => chrome.developerPrivate[action](id, origin), [method, new URL(base).host, origins[0]])
    await eventually(async () => await dash.evaluate(origin => chrome.permissions.contains({ origins: [origin] }), origins[0]) === (method === 'addHostPermission'), 'site permission did not change')
  }
  await access('removeHostPermission')
  const released = await tab(url(sites[0]))
  await released.locator('#distraction').waitFor()
  await wall(await tab(url(sites[1])), sites[1])
  await access('addHostPermission')
  await wall(released, sites[0])
  await wall(await tab(url(sites[0])), sites[0])
  console.log('PASS Chromium site access revoked and regranted; other site stayed blocked')

  const clickBreak = page => page.getByRole('button', { name: 'Take a 1-minute break on all sites' }).dblclick()
  await Promise.all([clickBreak(settled), clickBreak(peer)])
  await eventually(async () => (await stored()).breakState.used === 2, 'break countdown did not complete', 26000)
  const second = await stored()
  assert.equal(second.breakState.used, 2)
  const retries = await Promise.all(Array.from({ length: 6 }, () => send('take-break')))
  for (const view of retries) assert.equal(view.lock.breakUntil, second.breakState.until)
  assert.deepEqual((await stored()).breakState, second.breakState)
  console.log('PASS double clicks from two walls and duplicate messages share one break')
  await manager.evaluate(async ([extensionId, granted]) => {
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, hostAccess: 'ON_CLICK' })
    for (const origin of granted) await chrome.developerPrivate.addHostPermission(extensionId, origin)
  }, [new URL(base).host, ['http://localhost/*', origins[1]]])
  const permissions = () => dash.evaluate(list => Promise.all(list.map(origin => chrome.permissions.contains({ origins: [origin] }))), origins)
  assert.deepEqual(await permissions(), [false, true])
  const restore = sites.map(site => `${url(site)}-restore`)
  for (const address of restore) await (await tab(address)).locator('#distraction').waitFor()
  const cached = await stored()
  server.close()
  await delay(Math.max(0, second.breakState.until - Date.now() - 1500))
  await ctx.close()
  await delay(Math.max(0, second.breakState.until - Date.now() + 50))
  await boot(candidate, true, true)
  assert.deepEqual(await permissions(), [false, true])
  const restored = ctx.pages().find(p => p.url() === restore[0])
  assert.ok(restored, 'Chrome must reopen the original withheld tab')
  const allowed = ctx.pages().find(p => p.url().endsWith(restore[1]))
  assert.ok(allowed, 'Chrome must reopen the original granted tab')
  await allowed.bringToFront()
  await wall(allowed, sites[1], restore[1])
  assert.deepEqual((await stored()).items, cached.items)
  await send('refresh')
  assert.equal((await stored()).lastError.kind, 'network')
  await allowed.locator('.canvas-notice').filter({ hasText: 'Check your connection' }).waitFor()
  const final = await stored()
  assert.deepEqual(final.items, cached.items)
  assert.deepEqual(final.settings, before.settings)
  assert.deepEqual(final.canvas, before.canvas)
  assert.deepEqual(final.breakState, second.breakState)
  assert.equal(final.breakState.used, 2)
  assert.equal((await send('get-state')).lock.reason, 'locked')
  server = await startMockCanvas(port)
  await restored.reload()
  await restored.locator('#distraction').waitFor()
  // Defer opening another wall: refresh-if-stale could clear the warning before retry.
  await (await tab(`${school}/logout`)).close()
  await allowed.getByRole('button', { name: 'Try again' }).click()
  await allowed.getByRole('link', { name: 'Sign in to Canvas' }).waitFor()
  await (await tab(`${school}/login`)).close()
  await allowed.getByRole('button', { name: 'Try again' }).click()
  await allowed.locator('.canvas-notice').waitFor({ state: 'hidden' })
  assert.equal((await stored()).lastError, null)
  await wall(await tab(url(sites[1])), sites[1])
  const assignment = await tab(`${school}/courses/11/assignments/1`)
  assert.equal(new URL(assignment.url()).origin, school)
  const details = await tab('chrome://extensions/')
  const grant = origin => details.evaluate(([id, pattern]) => chrome.developerPrivate.addHostPermission(id, pattern), [new URL(base).host, origin])
  await details.evaluate(([id, pattern]) => chrome.developerPrivate.removeHostPermission(id, pattern), [new URL(base).host, origins[1]])
  // Chrome can restore just this scheme and hostname, not the wildcard requested at setup.
  await grant('http://one.test/*')
  assert.deepEqual(await permissions(), [false, false])
  await wall(restored, sites[0], restore[0])
  const exact = await tab(url(sites[0]))
  await wall(exact, sites[0])
  for (const page of [restored, exact]) await page.getByRole('heading', { name: 'one.test can wait.' }).waitFor()
  await dash.locator('.strip').filter({ hasText: 'Partially blocking' }).waitFor()
  await dash.locator('.setup-card').getByText('Change the sites').click()
  const panel = dash.locator('section[aria-label="Blocked sites"]')
  await panel.getByRole('button', { name: 'Test blocking' }).click()
  await panel.getByRole('status').filter({ hasText: /Partial access: one.test.*Redirect rules verified/ }).waitFor()
  await panel.getByRole('button', { name: 'Allow blocking' }).waitFor()
  console.log('PASS exact-only dashboard and Test blocking report partial access while offering full coverage')
  const subdomain = await tab(url('sub.one.test'))
  await subdomain.locator('#distraction').waitFor()
  await grant(origins[0])
  await wall(subdomain, sites[0], url('sub.one.test'))
  await grant(origins[1])
  console.log('PASS exact regrant reclaims open and fresh destinations without covering a sibling host; wildcard restores subdomain')
  for (const site of sites) await wall(await tab(url(site)), site)
  console.log('PASS offline session restore across expiry, persisted revocation, regrant, cached assignments and school recovery')

  // Updating DNR normally flushes BFCache. Model a late wake before the alarm runs:
  // the stored break has expired but no network rules or tab scan can rescue Back.
  assert.equal((await send('take-break')).lock.reason, 'break')
  const cachedPage = await tab(historyUrl)
  // Observe the restored document itself. storageState() opens additional tabs
  // on the tested origins, which the extension can redirect mid-inspection.
  let restoredUrl
  cachedPage.on('console', message => {
    if (message.text() === `persisted:${historyUrl}`) restoredUrl = historyUrl
  })
  await cachedPage.evaluate(() => {
    addEventListener('pageshow', event => { if (event.persisted) console.log(`persisted:${location.href}`) })
  })
  await cachedPage.goto(away)
  await dash.evaluate(async () => {
    const { breakState } = await chrome.storage.local.get('breakState')
    await chrome.storage.local.set({ breakState: { ...breakState, until: Date.now() - 1 } })
  })
  assert.equal((await send('get-state')).lock.reason, 'locked')
  assert.deepEqual(await dash.evaluate(() => chrome.declarativeNetRequest.getDynamicRules()), [])
  await cachedPage.goBack({ waitUntil: 'commit' })
  await wall(cachedPage, sites[0], historyUrl)
  assert.equal(restoredUrl, historyUrl, 'Back must restore the cached document, not reload it')
  console.log('PASS pageshow.persisted confirmed BFCache hit past simulated expiry before alarm reconciliation')
}

try { await exercise() } finally {
  await ctx?.close()
  slow?.close()
  server?.close()
  rmSync(root, { recursive: true, force: true })
}
