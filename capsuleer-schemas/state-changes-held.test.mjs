// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
// Ticket 1624 round 2: held rows constrain only touched declarations; resets remove rows atomically.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, add, load, newWorld, meaning, checkChangeSet } from './validate.mjs'

const fixture = JSON.parse(readFileSync(new URL('../crates/capsule-compiler/tests/state-change-cases.json', import.meta.url))).capsule
const row = (field = 'folded', profile = 'ann', value = true) => ({ capsule: fixture.id, field, profile, value, revision: 1 })
function world(rows = [row()]) {
  const current = newWorld(1, rows), errors = []
  load(BASE, current, errors)
  add(current, structuredClone(fixture), errors, 'stateprobe.panel.json')
  assert.deepEqual([...errors, ...meaning(current)], [])
  return current
}
function change(kind, reset) {
  const capsule = structuredClone(fixture); capsule.revision = 2
  const doc = { schema: 'capsuleer/change-set@1', id: 'cs.held_state',
    made_by: { kind: 'agent', id: 'builder' }, intent: 'Check held person state after a declaration edit.',
    base_world_revision: 1, check_only: true, put: [], delete: [], text: {} }
  if (kind === 'delete') doc.delete = [{ id: fixture.id, revision: 1 }]
  else {
    if (kind === 'field') delete capsule.state_fields.folded
    if (kind === 'lifetime') capsule.state_fields.folded.lifetime = 'device'
    if (kind === 'type') capsule.state_fields.folded = { value_type: { kind: 'int', min: 0, max: 9 }, default: 0, lifetime: 'person', audience: 'local' }
    doc.put = [{ capsule, replaces_revision: 1 }]
  }
  if (reset) doc.state_reset = [row()].map(({ value, ...reset }) => reset)
  return doc
}
for (const kind of ['delete', 'field', 'lifetime', 'type']) for (const reset of [false, true])
  test('held ' + kind + (reset ? ' with reset is accepted' : ' without reset is refused'), () => {
    const current = world(), before = structuredClone(current), doc = change(kind, reset)
    const errors = checkChangeSet(current, doc, 'edit.json')
    assert.deepEqual(current, before, 'a check never edits held rows or declarations')
    if (reset) assert.deepEqual(errors, [])
    else assert(errors.some(e => e.includes('stateprobe.panel/folded/ann')), errors.join('; '))
  })

test('deletion requires each profile and field reset, with the stored revision', () => {
  const current = world([row(), row('folded', 'ben', false), row('count', 'ann', 5)])
  const doc = change('delete', true), errors = checkChangeSet(current, doc, 'partial.json')
  for (const name of ['stateprobe.panel/folded/ben', 'stateprobe.panel/count/ann'])
    assert(errors.some(e => e.includes(name)), errors.join('; '))
  doc.state_reset.push(row('folded', 'ben'), row('count', 'ann'))
  doc.state_reset = doc.state_reset.map(({ value, ...reset }) => reset)
  doc.state_reset[0].revision = 2
  assert(checkChangeSet(current, doc, 'stale.json').some(e => e.includes('resets revision 2, current revision 1')))
  doc.state_reset[0].revision = 1
  assert.deepEqual(checkChangeSet(current, doc, 'all.json'), [])
})

test('a compatible put preserves held rows, but a replacement cannot hide an incompatible held value', () => {
  const current = world()
  assert.deepEqual(checkChangeSet(current, change('compatible', false), 'compatible.json'), [])
  const doc = change('type', false)
  doc.state = [{ capsule: fixture.id, field: 'folded', profile: 'ann', value: 7, replaces_revision: 1 }]
  assert(checkChangeSet(current, doc, 'replace.json').some(e => e.includes('stateprobe.panel/folded/ann')))
})

test('only held rows for changed capsules are checked', () => {
  const current = world([row(), { ...row(), capsule: 'unrelated.panel', field: 'absent' }])
  assert.deepEqual(checkChangeSet(current, change('compatible', false), 'compatible.json'), [])
})

test('one-sided integer bounds name the existing limit', () => {
  for (const [remove, value, reason] of [['min', 10, 'above 9'], ['max', -1, 'below 0']]) {
    // Probe the value helper with a partial type, as the native integer-spelling unit tests do.
    const current = world(), doc = change('compatible', false)
    doc.put = []
    delete current.capsules.get(fixture.id).state_fields.count.value_type[remove]
    doc.state = [{ capsule: fixture.id, field: 'count', profile: 'ann', value, replaces_revision: null }]
    const errors = checkChangeSet(current, doc, 'bounds.json')
    assert(errors.some(e => e.includes(reason) && !/null|undefined/.test(e)), errors.join('; '))
  }
})
