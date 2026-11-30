// The privacy page is plain HTML. This only gives it the light/dark mode and colours picked in Settings.

import { send } from '../lib/bridge.js'
import { applyTheme } from '../lib/render.js'

try {
  applyTheme((await send('get-state'))?.settings)
} catch {
  // No settings to read: the page follows the computer's light or dark mode.
}
