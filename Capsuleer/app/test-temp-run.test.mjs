// @vitest-environment node
// Issues 642 and 660: a test run's temp folder fails the run when a test leaves something in it; the next start of any
// entry point clears what a dead run or an older checkout left, without touching a live run's folder or anything not
// Capsuleer's; and a run interrupted by a signal closes what it opened and removes its folder.
import { describe, expect, test } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { clearStale, startRun } from './temp-runs.mjs'
import { finish } from './test-temp-run.mjs'
import { tempFolder } from './test-temp.mjs'

const root = tempFolder('temp-run-test')
const DAY = 24 * 60 * 60 * 1000

// A run that bails skips the rest of a file's suites, and a skipped suite runs no hooks, so it must make nothing.
let skipped
describe.skip('a skipped suite', () => {
  skipped = tempFolder('skipped-suite')
  test('never runs', () => {})
})
test('a suite Vitest skips makes no folder', () => {
  expect(skipped).toBeTypeOf('string')
  expect(existsSync(skipped)).toBe(false)
})

test('a run folder with something left in it fails the run, naming it, and is removed', async () => {
  const runs = join(root, 'finish')
  await mkdir(runs)
  const left = await startRun('test', { root: runs })
  await mkdir(join(left.folder, 'capsuleer-floating-browser-a1b2c3'))
  await writeFile(join(left.folder, 'float-1440.png'), '')
  await expect(finish(left)).rejects.toThrow('capsuleer-floating-browser-a1b2c3, float-1440.png')
  await expect(finish(await startRun('test', { root: runs }))).resolves.toBeUndefined()
  expect(await readdir(runs)).toEqual([])
})

test('a dead run of any kind and day-old test leftovers are cleared; a live run, recent ones and other tools\' stay', async () => {
  const sweep = join(root, 'sweep'), now = Date.now(), old = new Date(now - DAY - 60000)
  await mkdir(sweep)
  const folders = ['capsuleer-test-run-111-aaaaaa', 'capsuleer-test-run-222-bbbbbb', 'capsuleer-menu-browser-4242',
    'capsuleer-screenshot-run-111-cccccc', 'capsuleer-screen-check-run-111-dddddd', 'capsuleer-screen-check-run-222-eeeeee',
    'capsuleer-frameless-edges-HBctZN', 'capsuleer-opacity-screen-XyZ123', 'capsuleer-model-bench', 'other-tool-folder',
    // Other tools' names shaped like a test's or a run's: only the names Capsuleer's own runs use are cleared.
    'capsuleer-shots-xgKmVu', 'capsuleer-shots-run-111-ffffff', 'capsuleer-model-runs-2026', 'capsuleer-test-run-333-results',
    'playwright_chromiumdev_profile-Ab12Cd', 'frames-1440', 'shot-a1b2c3']
  const files = ['capsuleer-resize-1440-base.png', 'capsuleer-screen-sample.lock', 'capsuleer-chart-1440.png']
  for (const name of folders) await mkdir(join(sweep, name))
  for (const name of files) await writeFile(join(sweep, name), '')
  for (const name of [...folders, ...files].filter(name => !/111|XyZ123/.test(name)))
    await utimes(join(sweep, name), old, old)
  const removed = await clearStale(sweep, now, pid => pid === 222)
  expect(removed.sort()).toEqual(['capsuleer-frameless-edges-HBctZN', 'capsuleer-menu-browser-4242',
    'capsuleer-resize-1440-base.png', 'capsuleer-screen-check-run-111-dddddd', 'capsuleer-screenshot-run-111-cccccc',
    'capsuleer-test-run-111-aaaaaa'])
  expect((await readdir(sweep)).sort()).toEqual(['capsuleer-chart-1440.png', 'capsuleer-model-bench',
    'capsuleer-model-runs-2026', 'capsuleer-opacity-screen-XyZ123', 'capsuleer-screen-check-run-222-eeeeee',
    'capsuleer-screen-sample.lock', 'capsuleer-shots-run-111-ffffff', 'capsuleer-shots-xgKmVu',
    'capsuleer-test-run-222-bbbbbb', 'capsuleer-test-run-333-results', 'frames-1440', 'other-tool-folder',
    'playwright_chromiumdev_profile-Ab12Cd', 'shot-a1b2c3'])
})

// A child Node process that takes a screenshot run folder under `at`, puts a file in it (as Chrome's profile would be)
// and defers a close that records whether the folder was still there, then prints the folder and waits on stdin.
// On a 'SIGTERM' message it raises that signal in itself: Windows can't deliver SIGTERM to another process.
function child(at) {
  const script = `
    import { writeFileSync, existsSync } from 'node:fs'
    import { join } from 'node:path'
    const { startRun } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'temp-runs.mjs')).href)})
    const run = await startRun('screenshot', { root: ${JSON.stringify(at)}, signals: true })
    writeFileSync(join(run.folder, 'profile'), '')
    run.defer(() => writeFileSync(join(${JSON.stringify(at)}, 'closed'), String(existsSync(join(run.folder, 'profile')))))
    process.on('message', signal => process.emit(signal, signal))
    console.log(run.folder)`
  const process_ = spawn(process.execPath, ['--input-type=module', '-e', script],
    { stdio: ['pipe', 'pipe', 'inherit', 'ipc'], windowsHide: true })
  const folder = once(process_.stdout, 'data').then(([data]) => data.toString().trim())
  return { process: process_, folder }
}

test('a run killed outright leaves its folder, and the next start removes it', async () => {
  const at = join(root, 'killed')
  await mkdir(at)
  const killed = child(at), folder = await killed.folder
  killed.process.kill('SIGKILL')
  await once(killed.process, 'exit')
  expect(existsSync(folder)).toBe(true)
  const next = await startRun('screenshot', { root: at })
  expect(existsSync(folder)).toBe(false)
  expect(await readdir(at)).toEqual([next.folder.slice(at.length + 1)])
  await next.end()
  expect(await readdir(at)).toEqual([])
})

test('a run interrupted by a signal closes what it opened, then removes its folder and exits', async () => {
  const at = join(root, 'signalled')
  await mkdir(at)
  const signalled = child(at), folder = await signalled.folder
  if (process.platform === 'win32') signalled.process.send('SIGTERM'); else signalled.process.kill('SIGTERM')
  const [code] = await once(signalled.process, 'exit')
  expect(code).toBe(143)
  expect(existsSync(folder)).toBe(false)
  expect(await readdir(at)).toEqual(['closed'])
  expect(await readFile(join(at, 'closed'), 'utf8'), 'the deferred close ran before the folder went').toBe('true')
})
