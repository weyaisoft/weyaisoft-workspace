// Issue 642: tests built the app into the system temp folder and never removed it; 5,177 folders filled the disk.
// Vitest globalSetup. A test run gets one folder of its own under the system temp folder, and every child process
// (test workers, screen checks, Chrome) is pointed at it through TEMP, TMP and TMPDIR. Test files take their folders
// with tempFolder() (test-temp.mjs), which removes them when the file ends. When the run ends, anything still in the
// run's folder fails the run and the folder is removed. A run that dies first is cleared by the next one: its folder
// carries the process id of the Vitest that made it, and is removed once that process is gone.
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RUN = /^capsuleer-test-run-(\d+)-[A-Za-z0-9]{6}$/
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

// Removes run folders whose Vitest has exited, and older checkouts' test leftovers untouched for a day.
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

// Removes the run's folder, and fails naming whatever a test left in it.
export async function finish(folder) {
  const left = await readdir(folder).catch(() => [])
  await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  if (left.length) throw Error(`tests left these in the temp folder (issue 642): ${left.join(', ')}`)
}

// Projects that extend the root config run it again in the same process; only the first call acts.
export default async function setup() {
  if (process.env.CAPSULEER_TEST_TEMP) return
  await clearStale()
  const folder = await mkdtemp(join(tmpdir(), `capsuleer-test-run-${process.pid}-`))
  const saved = Object.fromEntries(['TEMP', 'TMP', 'TMPDIR'].map(key => [key, process.env[key]]))
  Object.assign(process.env, { TEMP: folder, TMP: folder, TMPDIR: folder, CAPSULEER_TEST_TEMP: folder })
  return async () => {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    delete process.env.CAPSULEER_TEST_TEMP
    await finish(folder)
  }
}
