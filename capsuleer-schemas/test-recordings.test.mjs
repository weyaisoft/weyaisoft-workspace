// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0026
// Ticket 1278: validate.mjs checks a test capsule's recording. The cases are shared with the compiler's
// crates/capsule-compiler/tests/test_recordings.rs, so both checkers give the same verdict on each (done line 2).
// Each case puts a copy of scriptchecks.case_2 (or the test its `base` names) under a new id with the case's
// recording and stub completion times.
// Expected red on main: test.schema.json has no `recording` or stub `at`; the case with neither passes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, VALID, load, newWorld, meaning, checkChangeSet } from './validate.mjs'

const cases = JSON.parse(readFileSync(new URL('../crates/capsule-compiler/tests/test-recording-cases.json', import.meta.url)))
const world = newWorld(), errors = []
load([...BASE, ...VALID], world, errors)
assert.deepEqual([...errors, ...meaning(world)], [], 'the corpus world itself is valid')
// A case's base test is scriptchecks.case_2 unless it names another valid example's test.
const declared = VALID.flatMap(file => JSON.parse(readFileSync(file, 'utf8')).capsules ?? [])

function probe(c) {
  const id = c.base ?? 'scriptchecks.case_2'
  const capsule = structuredClone(declared.find(d => d.id === id))
  assert(capsule, `the valid corpus has ${id}`)
  capsule.id = 'spec.timed_case'
  if (c.recording === null) delete capsule.test.recording
  else capsule.test.recording = structuredClone(c.recording)
  for (const response of capsule.test.effects.responses) {
    if (c.stub_at[response.capsule] !== undefined) response.at = c.stub_at[response.capsule]
    else delete response.at
  }
  return { schema: 'capsuleer/change-set@1', id: 'spec.timed', made_by: { kind: 'agent', id: 'builder' },
    intent: "Check a test capsule's recording.", base_world_revision: 0, check_only: true,
    put: [{ capsule, replaces_revision: null }], delete: [], text: {} }
}

for (const c of cases) test(`test recording: ${c.name}`, () => {
  const refusals = checkChangeSet(structuredClone(world), probe(c), 'spec.timed.json')
  if (c.reason === null) assert.deepEqual(refusals, [], c.name)
  else {
    assert.equal(refusals.length, 1, `${c.name}: refused for its reason alone: ${refusals.join('; ')}`)
    assert(refusals[0].includes(c.path), `${c.name}: names the ${c.path}: ${refusals[0]}`)
    assert(c.reason.some(reason => refusals[0].toLowerCase().includes(reason.toLowerCase())), `${c.name}: ${refusals[0]}`)
  }
})
