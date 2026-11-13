// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011 TST-0020
// @vitest-environment node
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { performance } from 'node:perf_hooks'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { measureFrames, checkFrameResult, withDeadline, storeKey } from './screen-check.mjs'

async function sampleFrames(timestamps) {
  let callback
  const sample = runInNewContext(`(${measureFrames})()`, {
    window: { screenFrameHeartbeat: () => {} },
    requestAnimationFrame: fn => { callback = fn },
  })
  for (const time of timestamps) callback(time)
  return sample
}

// The store refuses the app without its access key, so --store builds the app with the key scripts/dev_store.py derives
// (access_key; scripts/tests/test_dev_store.py's fake admin key gives this one), else every store-backed check fails.
test('--store derives the store access key dev_store sets from the admin key in the store folder', async () => {
  const data = await mkdtemp(join(tmpdir(), 'capsuleer-store-key-'))
  try {
    await mkdir(join(data, 'capsuleer-dev'))
    await writeFile(join(data, 'capsuleer-dev', 'admin_key'), 'capsuleer-dev|not-a-real-admin-key\n')  // pragma: allowlist secret
    assert.equal(await storeKey(data, 'capsuleer-dev'), 'a437f944390b9a9a974161c482e31d5c8e5a2db7fd4f8bb76df773e0dad683b1')
  } finally { await rm(data, { recursive: true, force: true }) }
})

test('late frames cannot make a stalled sample pass', async () => {
  const result = await sampleFrames([...Array.from({ length: 199 }, (_, i) => 100 + i * 20), 60000])
  assert.equal(result.frames, 199)
  assert.equal(result.start, 100)
  assert.equal(result.end, 5100)
  assert.throws(() => checkFrameResult(result), /only 199/)
})

test('a low frame count fails the check wherever it runs, whatever the environment says, as does a broken sample', () => {
  const low = { frames: 141, start: 0, end: 5000 }
  const before = { github: process.env.GITHUB_ACTIONS, floor: process.env.CAPSULEER_SCREEN_FRAME_FLOOR }
  process.env.GITHUB_ACTIONS = 'true'; process.env.CAPSULEER_SCREEN_FRAME_FLOOR = 'report'
  try {
    assert.throws(() => checkFrameResult(low), /only 141/)
    assert.throws(() => checkFrameResult(low, 'report'), /only 141/)
    assert.throws(() => checkFrameResult({ frames: Number.NaN, start: 0, end: 5000 }), /only NaN/)
  } finally {
    for (const [key, name] of [['github', 'GITHUB_ACTIONS'], ['floor', 'CAPSULEER_SCREEN_FRAME_FLOOR']])
      if (before[key] === undefined) delete process.env[name]; else process.env[name] = before[key]
  }
})

test('200 callbacks inside the window pass', async () => {
  const result = await sampleFrames([...Array.from({ length: 200 }, (_, i) => 100 + i * 20), 5100])
  assert.equal(result.frames, 200)
  checkFrameResult(result)
})

test('a frozen browser is stopped by the host deadline', async () => {
  const start = performance.now()
  const sample = runInNewContext(`(${measureFrames})()`, {
    window: { screenFrameHeartbeat: () => {} },
    requestAnimationFrame: () => {},
  })
  await assert.rejects(withDeadline(sample, () => start, 200), /responsiveness: page stalled \(no frames for \d+ ms\)/)
  assert.ok(performance.now() - start < 2000)
})

test('a floating bar with only its decorative shadow fails the focus check', async () => {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['screen-check.mjs', '--faults', 'cas-image.json'], { windowsHide: true })
  assert.doesNotMatch(stderr, /failed to catch|error/i)
  assert.match(stdout, /1440px: caught floating-bar focus fault cas\.bar\.bottom/)
  // On a phone CAS's bottom bar, moved to the top, takes its own space (ticket 2785), so no CAS bar floats at 375 px.
  assert.doesNotMatch(stdout, /375px: caught floating-bar focus fault/)
  // Ticket 1652: allowing declared 0% must retain the CSS-only transparency refusals, on capsules and hosts.
  for (const width of [1440, 375]) for (const fault of ['transparent', 'transparent-ancestor'])
    assert.ok(stdout.includes(`${width}px: caught ${fault} injection`))
})
