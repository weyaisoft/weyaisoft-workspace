// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010 TST-0008
// Sequential assertions stop at the first failure; no child processes or external dependencies.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { generate, writeWorld, baselineCount } from './generate.mjs'
import { BASE, VALID, newWorld, load, add, structure, checkWorld, checkChangeSet } from '../../capsuleer-schemas/validate.mjs'

assert.throws(() => generate(baselineCount - 1), /baseline/)
assert.throws(() => generate(500.5), /integer/)
for (const n of [baselineCount, baselineCount + 1, baselineCount + 6, baselineCount + 7, 500, 2000, baselineCount + 4097]) {
  const result = generate(n), world = newWorld(), errors = []
  load([...BASE, ...VALID], world, errors)
  world.changeSets = []
  for (const doc of result.documents) {
    errors.push(...structure(doc, 'generated'))
    assert.deepEqual(errors, [])
    add(world, doc, errors, 'generated')
  }
  assert.equal(world.capsules.size, n)
  assert.deepEqual([...errors, ...checkWorld(world)], [], `world of ${n}`)
  if (n - baselineCount >= 10) {
    assert.equal(result.change.put.length, 10)
    assert.deepEqual(structure(result.change, 'change'), [])
    const revisions = [...world.capsules].map(([id, c]) => [id, c.revision])
    assert.deepEqual(checkChangeSet(world, result.change, 'change'), [])
    assert.deepEqual([...world.capsules].map(([id, c]) => [id, c.revision]), revisions, 'trial leaves stored revisions intact')
    assert(result.documents.some(d => d.capsules.some(c => c.family)), 'family members are generated')
    for (const profile of ['program', 'script', 'machine', 'secret', 'trace-and-test', 'settings-form']) assert(result.manifest.profiles[profile] > 0, profile)
  }
  console.log(`PASS generated world and private trial at N=${n}`)
}
mkdirSync('temp', { recursive: true })
const output = mkdtempSync('temp/worldgen-determinism-')
for (const n of [500, 2000]) {
  const left = join(output, `${n}-left`), right = join(output, `${n}-right`)
  writeWorld(left, n, 'repeatable'); writeWorld(right, n, 'repeatable')
  assert.deepEqual(readdirSync(left).sort(), readdirSync(right).sort())
  for (const file of readdirSync(left)) assert.deepEqual(readFileSync(join(left, file)), readFileSync(join(right, file)), `${n}: ${file}`)
  assert.throws(() => writeWorld(left, n, 'repeatable'), /empty/)
}
assert.notDeepEqual(generate(500, 'one').documents, generate(500, 'two').documents)
console.log(`PASS identical file bytes for two generations at 500 and 2000; evidence in ${output}`)
