// How pages talk to the background worker. Outside an extension (opening a page
// straight from disk or a dev server), a stand-in with sample data is loaded
// instead, so the screens can be worked on in any browser.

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

export function openDashboard() {
  if (fake) return void (location.href = '../dashboard/dashboard.html')
  chrome.runtime.openOptionsPage()
}
