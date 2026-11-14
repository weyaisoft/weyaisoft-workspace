// @vitest-environment node
// Issue 642: a test run's temp folder fails the run when a test leaves something in it, and the next run clears
// what a dead run or an older checkout left, without touching a live run's folder or anything not Capsuleer's.
import { describe, expect, test } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clearStale, finish } from './test-temp-run.mjs'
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
  const folder = join(root, 'left'), empty = join(root, 'empty')
  await mkdir(join(folder, 'capsuleer-floating-browser-a1b2c3'), { recursive: true })
  await writeFile(join(folder, 'float-1440.png'), '')
  await mkdir(empty)
  await expect(finish(folder)).rejects.toThrow('capsuleer-floating-browser-a1b2c3, float-1440.png')
  await expect(finish(empty)).resolves.toBeUndefined()
  expect(await readdir(root)).toEqual([])
})

test('a dead run and day-old test leftovers are cleared; a live run, recent ones and other tools\' stay', async () => {
  const now = Date.now(), old = new Date(now - DAY - 60000)
  const folders = ['capsuleer-test-run-111-aaaaaa', 'capsuleer-test-run-222-bbbbbb', 'capsuleer-menu-browser-4242',
    'capsuleer-frameless-edges-HBctZN', 'capsuleer-opacity-screen-XyZ123', 'capsuleer-model-bench', 'other-tool-folder',
    // Other tools' names shaped like a test's: only the names Capsuleer's tests used are cleared.
    'capsuleer-shots-xgKmVu', 'capsuleer-model-runs-2026', 'capsuleer-test-run-333-results']
  const files = ['capsuleer-resize-1440-base.png', 'capsuleer-screen-sample.lock', 'capsuleer-chart-1440.png']
  for (const name of folders) await mkdir(join(root, name))
  for (const name of files) await writeFile(join(root, name), '')
  for (const name of [...folders, ...files].filter(name => !/111|XyZ123/.test(name)))
    await utimes(join(root, name), old, old)
  const removed = await clearStale(root, now, pid => pid === 222)
  expect(removed.sort()).toEqual(['capsuleer-frameless-edges-HBctZN', 'capsuleer-menu-browser-4242',
    'capsuleer-resize-1440-base.png', 'capsuleer-test-run-111-aaaaaa'])
  expect((await readdir(root)).sort()).toEqual(['capsuleer-chart-1440.png', 'capsuleer-model-bench',
    'capsuleer-model-runs-2026', 'capsuleer-opacity-screen-XyZ123', 'capsuleer-screen-sample.lock', 'capsuleer-shots-xgKmVu',
    'capsuleer-test-run-222-bbbbbb', 'capsuleer-test-run-333-results', 'other-tool-folder'])
})
