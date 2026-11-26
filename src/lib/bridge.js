// How pages talk to the background worker. Outside an extension (opening a page
// straight from disk or a dev server), a stand-in with sample data is loaded
// instead, so the screens can be worked on in any browser.

import { cleanSite } from './lock.js'

const inExtension = Boolean(globalThis.chrome?.runtime?.id)
const fake = inExtension ? null : await import('../../dev/fake-chrome.js')

/** Ask the background worker to do something; resolves with the new view state (or { error }). */
export function send(type, payload = {}) {
  if (fake) return fake.send(type, payload)
  return chrome.runtime.sendMessage({ type, ...payload })
}

/** Call back whenever stored state changes (a refresh finished, a break ended, another page changed a setting). */
export function onChange(callback) {
  if (fake) return fake.onChange(callback)
  chrome.storage.onChanged.addListener(callback)
}

/** Ask Chrome for access to some sites. Must be called from a click. */
export function requestOrigins(origins) {
  if (fake) return Promise.resolve(true)
  return chrome.permissions.request({ origins })
}

export function hasOrigins(origins) {
  if (fake) return Promise.resolve(true)
  return chrome.permissions.contains({ origins })
}

export function openDashboard(hash = '') {
  if (fake) return void (location.href = `../dashboard/dashboard.html${hash}`)
  chrome.tabs?.create ? chrome.tabs.create({ url: chrome.runtime.getURL(`src/dashboard/dashboard.html${hash}`) }) : chrome.runtime.openOptionsPage()
}

/** Bare domain of the active browser tab (when available via activeTab), or null. */
export async function activeTabSite() {
  if (fake) return fake.activeTabSite()
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.url || !/^https?:/i.test(tab.url)) return null
    return cleanSite(tab.url)
  } catch {
    return null
  }
}
