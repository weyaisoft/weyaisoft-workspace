// Issue 642: a test file's temporary folder, made under the run's temp folder (test-temp-run.mjs) and removed when the
// file ends, after the file's own afterAll hooks (Vitest runs them last-registered first), even when a test failed.
import { afterAll } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function tempFolder(name) {
  const directory = mkdtempSync(join(tmpdir(), `capsuleer-${name}-`))
  afterAll(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))
  return directory
}
