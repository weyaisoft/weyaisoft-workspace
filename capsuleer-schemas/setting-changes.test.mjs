// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
// Ticket 1211: each shared case is also checked by the compiler's setting_changes.rs tests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, VALID, load, newWorld, meaning, checkChangeSet } from './validate.mjs'

const cases = JSON.parse(readFileSync(new URL('../crates/capsule-compiler/tests/setting-change-cases.json', import.meta.url)))
const world = newWorld(), errors = []
load([...BASE, ...VALID], world, errors)
// The shipped catalogue has no locale-enabled setting. Add that legal scope to the test world only.
world.settings.get('layout.width').scopes.push('locale')
assert.deepEqual([...errors, ...meaning(world)], [], 'the test world itself is valid')

const sameAddress = (a, b) => ['capsule', 'setting', 'scope', 'person', 'locale'].every(key => a[key] === b[key])
test('valid cases have valid standalone values and the stated base revisions', () => {
  for (const name of ['system-replacement', 'shared-new', 'personal-new', 'locale-new', 'override-disabled']) {
    const c = cases.find(entry => entry.name === name), entry = c.set[0], trial = structuredClone(world)
    const current = trial.values.find(item => sameAddress(item.doc, entry.value))
    assert.equal(current?.doc.revision ?? null, entry.replaces_revision, name)
    assert.equal(entry.value.revision, (entry.replaces_revision ?? 0) + 1, name)
    trial.values = trial.values.filter(item => !sameAddress(item.doc, entry.value))
    trial.values.push({ doc: structuredClone(entry.value), label: name })
    assert.deepEqual(meaning(trial), [], name)
  }
  const reset = cases.find(entry => entry.name === 'reset-existing').reset[0]
  assert.equal(world.values.find(item => sameAddress(item.doc, reset))?.doc.revision, reset.revision)
})

test('standalone invalid values isolate their intended refusal', () => {
  for (const name of ['wrong-type', 'out-of-range', 'locked-setting', 'personal-missing-person',
    'locale-missing-locale', 'enabled-non-override', 'unknown-capsule', 'unknown-setting']) {
    const c = cases.find(entry => entry.name === name), trial = structuredClone(world)
    trial.values.push({ doc: structuredClone(c.set[0].value), label: name })
    const found = meaning(trial)
    assert.equal(found.length, 1, `${name}: ${found.join('; ')}`)
    assert(found[0].toLowerCase().includes(c.reason.toLowerCase()), `${name}: ${found[0]}`)
  }
})

for (const c of cases) test(`setting change: ${c.name}`, () => {
  const doc = { schema: 'capsuleer/change-set@1', id: 'spec.settings', made_by: { kind: 'agent', id: 'builder' },
    intent: 'Check a setting change.', base_world_revision: 0, check_only: true, put: [], delete: [], text: {},
    set: structuredClone(c.set), reset: structuredClone(c.reset) }
  const refusals = checkChangeSet(world, doc, 'spec.settings.json')
  if (c.reason === null) assert.deepEqual(refusals, [], c.name)
  else {
    assert.equal(refusals.length, 1, `${c.name}: ${refusals.join('; ')}`)
    assert(refusals[0].includes(c.path), `${c.name}: ${refusals[0]}`)
    const alternatives = Array.isArray(c.reason) ? c.reason : [c.reason]
    assert(alternatives.some(reason => refusals[0].toLowerCase().includes(reason.toLowerCase())), `${c.name}: ${refusals[0]}`)
  }
})

test('a setting for a structurally failed put is named unchecked', () => {
  const capsule = JSON.parse(readFileSync(new URL('./examples/valid/contrast-edges.json', import.meta.url)))
  capsule.id = 'spec.dependent'
  delete capsule.owner
  const value = structuredClone(cases.find(c => c.name === 'personal-new').set[0].value)
  value.capsule = capsule.id
  const doc = { schema: 'capsuleer/change-set@1', id: 'spec.dependencies', made_by: { kind: 'agent', id: 'builder' },
    intent: 'Check an unchecked dependency.', base_world_revision: 0, check_only: true,
    put: [{ capsule, replaces_revision: null }], delete: [], text: {}, set: [{ value, replaces_revision: null }], reset: [] }
  const refusals = checkChangeSet(world, doc, 'spec.dependencies.json').join('\n')
  assert(refusals.includes('put[0]'), refusals)
  assert(refusals.includes('set[0]') && /unchecked/i.test(refusals), refusals)
})
