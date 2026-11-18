// Fails if package-lock.json is missing a package that another locked package depends on.
//
// Why this exists: running `npm install <pkg>` on macOS can drop lock entries that only
// other platforms need (for example the WebAssembly fallback of Vite's bundler). The
// install still works on the Mac, but `npm ci` on Linux CI rejects the lock file. This
// check does the same walk `npm ci` does, on any platform, so it fails here first.
// Fix a failure with: rm -rf node_modules package-lock.json && npm install
import { readFileSync } from 'node:fs'

const lockPath = process.argv[2] ?? new URL('../package-lock.json', import.meta.url)
const { packages } = JSON.parse(readFileSync(lockPath, 'utf8'))

function resolves(fromPath, name) {
  // Node resolution: look in this package's node_modules, then each parent's.
  let base = fromPath
  for (;;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`
    if (packages[candidate]) return true
    if (!base) return false
    const cut = base.lastIndexOf('/node_modules/')
    base = cut === -1 ? '' : base.slice(0, cut)
  }
}

const missing = []
for (const [path, pkg] of Object.entries(packages)) {
  const optionalPeers = pkg.peerDependenciesMeta ?? {}
  const required = {
    ...pkg.dependencies,
    ...Object.fromEntries(Object.entries(pkg.peerDependencies ?? {}).filter(([name]) => !optionalPeers[name]?.optional)),
  }
  // optionalDependencies of the root or of a package may be absent on purpose (platform builds).
  for (const [name, range] of Object.entries(required)) {
    if (!resolves(path, name)) missing.push(`${name}@${range} (needed by ${path || 'the project'})`)
  }
}

if (missing.length) {
  console.error(`package-lock.json is missing ${missing.length} package(s) that npm ci will require:`)
  for (const m of missing) console.error(`  - ${m}`)
  console.error('\nRegenerate it: rm -rf node_modules package-lock.json && npm install')
  process.exit(1)
}
console.log('package-lock.json is complete.')
