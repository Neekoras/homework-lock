// Renders icons/icon.svg to the PNG sizes Chrome needs. Run with: npm run icons
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const svg = readFileSync(new URL('../icons/icon.svg', import.meta.url), 'utf8')
const browser = await chromium.launch()
for (const size of [16, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)
  await page.screenshot({ path: new URL(`../icons/${size}.png`, import.meta.url).pathname, omitBackground: true })
  await page.close()
}
await browser.close()
console.log('icons written')
