// Issue 642: a test file's temporary folder, under the run's temp folder (test-temp-run.mjs). It is made before the
// file's own beforeAll hooks and removed after its afterAll hooks, even when a test failed. A suite Vitest skips
// (bail, a filter) runs neither, so it makes nothing to leave behind.
import { afterAll, beforeAll } from 'vitest'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let made = 0
export function tempFolder(name) {
  const directory = join(tmpdir(), `capsuleer-${name}-${process.pid}-${++made}`)
  beforeAll(() => mkdir(directory))
  afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))
  return directory
}
