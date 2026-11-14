// Issues 642 and 660: Capsuleer's runs filled the disk with folders in the system temp folder. Every entry point that
// makes temp files (the Vitest run, screen-check.mjs run directly, shots.mjs) takes one run folder from here, points
// TEMP, TMP and TMPDIR at it so its children (Vite, Chrome and Playwright's profile) write there too, and removes it
// when it ends. A run killed before it can clean up leaves its folder behind: the folder carries the process id of the
// run that made it, and the next start of any of these entry points removes it once that process is gone.
// No Vitest dependency: plain Node scripts use this.
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'

export const KINDS = ['test', 'screen-check', 'screenshot']
const RUN = new RegExp(`^capsuleer-(?:${KINDS.join('|')})-run-(\\d+)-[A-Za-z0-9]{6}$`)
// What an older checkout's tests left outside a run folder, by the exact names they used: capsuleer-<test>-<process
// id>, capsuleer-<test>-<mkdtemp's six characters>, and two tests' screenshots. Other tools also name things
// capsuleer-* (capsuleer-model-bench, capsuleer-shots-*), so nothing outside these names is touched.
const BY_PID = ['about-browser', 'bar-icon', 'bar-size', 'broken-capsule-browser', 'capsule-machines', 'collapse-order',
  'command-browser', 'drag-move', 'float-move-browser', 'float-resize', 'floating-browser', 'fold-device', 'fold-store',
  'forms-browser', 'frame-browser', 'frameless-browser', 'gallery-browser', 'grip-overlap', 'help-browser',
  'hide-restore', 'history-browser', 'keyboard-pass', 'keyboard-reach', 'layout-lock', 'layout-spacing', 'layout-switch',
  'layouts', 'live-notices', 'live-store', 'make-default', 'map-browser', 'map-types-browser', 'map-zoom-browser',
  'menu-browser', 'motion-browser', 'opacity-browser', 'place-in', 'placement-home', 'reduced-motion', 'rename',
  'reorder', 'reset-all', 'rollback-browser', 'runtime-browser', 'runtime-edges', 'setting-edit', 'setting-field',
  'signals-browser', 'stacking', 'status-line', 'swap', 'theme', 'try-theme', 'weight']
const BY_MKDTEMP = ['frameless-edges', 'frameless-screen', 'layouts', 'opacity-screen', 'patience', 'rollback-screen',
  'rounded-corners', 'screen', 'screen-isolation', 'store-key', 'text-keys-screen']
const LEGACY = new RegExp(`^capsuleer-(?:(?:${BY_PID.join('|')})-\\d+|(?:${BY_MKDTEMP.join('|')})-[A-Za-z0-9]{6}`
  + `|resize-\\d+-[\\w.-]+\\.png|rollback-(?:panel|after)-\\d+\\.png)$`)
// A day is longer than any test run, so an entry untouched that long is no longer in use.
const STALE_MS = 24 * 60 * 60 * 1000

function running(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

// Removes run folders whose process has exited, and older checkouts' test leftovers untouched for a day.
export async function clearStale(root = tmpdir(), now = Date.now(), alive = running) {
  const removed = []
  for (const name of await readdir(root).catch(() => [])) {
    const path = join(root, name), run = name.match(RUN)
    const stale = run ? !alive(Number(run[1])) : LEGACY.test(name)
      && await stat(path).then(entry => now - entry.mtimeMs > STALE_MS, () => false)
    if (stale && await rm(path, { recursive: true, force: true, maxRetries: 5 }).then(() => true, () => false))
      removed.push(name)
  }
  return removed
}

const ENV = ['TEMP', 'TMP', 'TMPDIR']

// Clears dead runs' folders, makes this run's and points TEMP, TMP and TMPDIR at it. end() runs what was deferred
// (newest first: close the browser before its profile is removed), puts the variables back and removes the folder.
// With signals, SIGINT, SIGTERM, SIGBREAK and SIGHUP end the run the same way before the process exits, and an exit
// that skips end() still removes the folder if nothing holds it open. Only a hard kill leaves it, for the next start.
export async function startRun(kind, { root = tmpdir(), signals = false } = {}) {
  if (!KINDS.includes(kind)) throw Error(`unknown run kind ${kind}`)
  await clearStale(root)
  const folder = await mkdtemp(join(root, `capsuleer-${kind}-run-${process.pid}-`))
  const saved = Object.fromEntries(ENV.map(key => [key, process.env[key]]))
  for (const key of ENV) process.env[key] = folder
  const deferred = [], names = signals ? ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] : []
  const onExit = () => { try { rmSync(folder, { recursive: true, force: true }) } catch { /* the next start clears it */ } }
  const onSignal = signal => { end().finally(() => process.exit(128 + (constants.signals[signal] ?? 1))) }
  let ending
  // Every close runs even if one fails; the first failure is thrown once the folder is gone, so it isn't hidden.
  const end = () => ending ??= (async () => {
    let failure
    for (const close of deferred.reverse()) await Promise.resolve().then(close).catch(error => { failure ??= error })
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value
    await rm(folder, { recursive: true, force: true, maxRetries: 5 })
    process.off('exit', onExit)
    for (const name of names) process.off(name, onSignal)
    if (failure) throw failure
  })()
  process.on('exit', onExit)
  for (const name of names) process.on(name, onSignal)
  return { folder, defer: close => { deferred.push(close) }, end }
}
