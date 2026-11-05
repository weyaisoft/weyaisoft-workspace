// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010 TST-0008
// Sequential assertions stop at the first failure. capc checks each generated world: node tools/worldgen/test.mjs [CAPC],
// CAPC defaulting to the debug build in target/; it runs hidden, and no other dependency is needed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate, writeWorld, baselineCount } from './generate.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const capc = resolve(process.argv[2] ?? join(repo, 'target/debug', process.platform === 'win32' ? 'capc.exe' : 'capc'))
function run(...args) {
  const result = spawnSync(capc, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 })
  assert.ifError(result.error)
  return result
}

assert.throws(() => generate(baselineCount - 1), /baseline/)
assert.throws(() => generate(500.5), /integer/)
mkdirSync('temp', { recursive: true })
const checked = mkdtempSync('temp/worldgen-check-')
for (const n of [baselineCount, baselineCount + 1, baselineCount + 6, baselineCount + 7, 500, 2000, baselineCount + 4097]) {
  // The world capc reads: its baseline (the catalogue and the valid examples, less their change-set trials) and these.
  const directory = join(checked, String(n)), manifest = writeWorld(directory, n)
  const inputs = readdirSync(directory).filter(f => f.startsWith('package-')).sort().map(f => join(directory, f))
  const image = join(directory, 'image.json'), emitted = run('emit', '--output', image, ...inputs)
  assert.equal(emitted.status, 0, `world of ${n}: ${emitted.stdout}${emitted.stderr}`)
  assert.equal(Object.keys(JSON.parse(readFileSync(image, 'utf8')).capsules).length, n, `the image of ${n} holds every capsule`)
  if (n - baselineCount >= 10) {
    const change = JSON.parse(readFileSync(join(directory, 'change-ten.json'), 'utf8'))
    assert.equal(change.put.length, 10)
    const before = inputs.map(p => readFileSync(p))
    const trial = run('check', ...inputs, join(directory, 'change-ten.json'))
    assert.equal(trial.status, 0, `private trial at ${n}: ${trial.stdout}${trial.stderr}`)
    assert.deepEqual(inputs.map(p => readFileSync(p)), before, 'trial leaves the stored world intact')
    const documents = inputs.map(p => JSON.parse(readFileSync(p, 'utf8')))
    assert(documents.some(d => d.capsules.some(c => c.family)), 'family members are generated')
    for (const profile of ['program', 'script', 'machine', 'secret', 'trace-and-test', 'settings-form']) assert(manifest.profiles[profile] > 0, profile)
  }
  console.log(`PASS generated world and private trial at N=${n}`)
}
const output = mkdtempSync('temp/worldgen-determinism-')
for (const n of [500, 2000]) {
  const left = join(output, `${n}-left`), right = join(output, `${n}-right`)
  writeWorld(left, n, 'repeatable'); writeWorld(right, n, 'repeatable')
  assert.deepEqual(readdirSync(left).sort(), readdirSync(right).sort())
  for (const file of readdirSync(left)) assert.deepEqual(readFileSync(join(left, file)), readFileSync(join(right, file)), `${n}: ${file}`)
  assert.throws(() => writeWorld(left, n, 'repeatable'), /empty/)
}
assert.notDeepEqual(generate(500, 'one').documents, generate(500, 'two').documents)
console.log(`PASS identical file bytes for two generations at 500 and 2000; evidence in ${output} (checked worlds in ${checked})`)
