// Issue 642: tests built the app into the system temp folder and never removed it; 5,177 folders filled the disk.
// Vitest globalSetup. A test run gets one folder of its own under the system temp folder (temp-runs.mjs), and every
// child process (test workers, screen checks, Chrome) is pointed at it through TEMP, TMP and TMPDIR. Test files take
// their folders with tempFolder() (test-temp.mjs), which removes them when the file ends. When the run ends, anything
// still in the run's folder fails the run and the folder is removed. A run that dies first is cleared by the next start
// of any entry point that takes a run folder (issue 660).
import { readdir } from 'node:fs/promises'
import { startRun } from './temp-runs.mjs'

// Names whatever a test left in the run's folder, then ends the run (removing the folder) and fails if anything was left.
export async function finish(run) {
  const left = await readdir(run.folder).catch(() => [])
  await run.end()
  if (left.length) throw Error(`tests left these in the temp folder (issue 642): ${left.join(', ')}`)
}

// Projects that extend the root config run it again in the same process; only the first call acts.
export default async function setup() {
  if (process.env.CAPSULEER_TEST_TEMP) return
  const run = await startRun('test')
  process.env.CAPSULEER_TEST_TEMP = run.folder
  run.defer(() => { delete process.env.CAPSULEER_TEST_TEMP })
  return () => finish(run)
}
