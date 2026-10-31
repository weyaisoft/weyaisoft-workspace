// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
// Ticket 1624 spec. Run: node --test capsuleer-schemas/state-changes.test.mjs
// Cases and diagnostic fragments are shared with state_changes.rs. On the base, state/state_reset are unknown
// change-set properties: acceptance and specific semantic refusals fail before the new feature can run.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, ROOT, add, load, newWorld, meaning, structure, checkChangeSet } from './validate.mjs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const fixture = read(new URL('../crates/capsule-compiler/tests/state-change-cases.json', import.meta.url))
const label = 'spec.state.json'
function change(state = [], state_reset = []) {
  return { schema: 'capsuleer/change-set@1', id: 'spec.state', made_by: { kind: 'agent', id: 'builder' },
    intent: 'Check one local profile\'s state changes.', base_world_revision: 0, check_only: true,
    put: [], delete: [], text: {}, state: structuredClone(state), state_reset: structuredClone(state_reset) }
}
function world() {
  const result = newWorld(), errors = []
  load(BASE, result, errors)
  assert.deepEqual(structure(fixture.capsule, 'stateprobe.panel.json'), [])
  add(result, structuredClone(fixture.capsule), errors, 'stateprobe.panel.json')
  assert.deepEqual([...errors, ...meaning(result)], [], 'the declared test state is valid, without a logic override')
  return result
}
function prepared(c) {
  const current = world(), doc = change(c.state, c.state_reset), capsule = structuredClone(fixture.capsule)
  if (c.prepare === 'create') {
    current.capsules.delete(capsule.id)
    doc.put.push({ capsule, replaces_revision: null })
  }
  if (c.prepare === 'replace-field') {
    capsule.revision = 2
    capsule.state_fields.folded = { ...capsule.state_fields.count }
    doc.put.push({ capsule, replaces_revision: 1 })
  }
  if (c.prepare === 'second-capsule') {
    capsule.id = 'stateprobe.other'
    add(current, capsule, [], 'stateprobe.other.json')
  }
  if (c.prepare === 'delete') doc.delete.push({ id: capsule.id, revision: 1 })
  if (c.prepare === 'failed-put') {
    current.capsules.delete(capsule.id)
    delete capsule.owner
    doc.put.push({ capsule, replaces_revision: null })
  }
  return { current, doc }
}

for (const c of fixture.cases) test(`person state: ${c.name}`, () => {
  const { current, doc } = prepared(c), before = structuredClone(current)
  const errors = checkChangeSet(current, doc, label)
  assert.deepEqual(current, before, 'a check never writes the input world')
  if (c.reason === null) assert.deepEqual(errors, [], c.name)
  else {
    const entry = errors.find(error => error.includes(c.path) && c.reason.every(choices =>
      choices.some(fragment => error.toLowerCase().includes(fragment.toLowerCase()))))
    assert(entry, `${c.name}: expected ${c.path} with ${JSON.stringify(c.reason)}, got ${errors.join('; ')}`)
    assert(!/unknown field "state(?:_reset)?"/.test(errors.join('; ')), 'an envelope refusal is not the specified state refusal')
  }
})

test('state arrays are optional, but both write and reset entries have strict shapes', () => {
  const empty = change(); delete empty.state; delete empty.state_reset
  assert.deepEqual(structure(empty, label), [], 'old change sets stay valid')
  const write = fixture.cases[0].state[0]
  const reset = { capsule: write.capsule, field: write.field, profile: write.profile, revision: 1 }
  assert.deepEqual(structure(change([write], [reset]), label), [], 'both optional arrays are recognised')
  for (const [key, entry, required] of [['state', write, ['capsule', 'field', 'profile', 'value', 'replaces_revision']],
    ['state_reset', reset, ['capsule', 'field', 'profile', 'revision']]]) {
    for (const field of required) {
      const bad = structuredClone(entry); delete bad[field]
      const doc = change(); doc[key] = [bad]
      assert(structure(doc, label).some(error => error.includes(`${key}[0]`) && error.includes(field)), `${key}: missing ${field}`)
    }
    for (const profile of ['', 'Ann', 'person.one', 'two people', 'a'.repeat(65), 7, null]) {
      const doc = change(); doc[key] = [{ ...entry, profile }]
      assert(structure(doc, label).some(error => error.includes(`${key}[0].profile`)), `profile ${JSON.stringify(profile)} must be a Token`)
    }
    for (const revision of [0, -1, 1.5, '1']) {
      const field = key === 'state' ? 'replaces_revision' : 'revision', doc = change()
      doc[key] = [{ ...entry, [field]: revision }]
      assert(structure(doc, label).some(error => error.includes(`${key}[0].${field}`)), `${key}: invalid ${field} ${revision}`)
    }
    const doc = change(); doc[key] = [{ ...entry, other: true }]
    assert(structure(doc, label).some(error => error.includes(`${key}[0]`) && error.includes('other')), 'unknown entry fields are refused')
  }
})

test('check_only true and false both check person state without writing the reference world', () => {
  const current = world(), before = structuredClone(current)
  for (const check_only of [true, false]) {
    const doc = change(fixture.cases[0].state); doc.check_only = check_only
    assert.deepEqual(checkChangeSet(current, doc, label), [])
    assert.deepEqual(current, before)
  }
})

test('change-set descriptions and README explain state, state_reset and local profiles', () => {
  const schema = read(new URL('./schemas/change-set.schema.json', import.meta.url))
  for (const key of ['state', 'state_reset']) {
    assert.equal(schema.properties[key]?.type, 'array', key)
    assert(!schema.required.includes(key), `${key} is optional`)
    assert.match(schema.properties[key]?.description ?? '', /state|profile/i, `${key} has a useful description`)
  }
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8')
  for (const word of ['state_reset', 'replaces_revision', 'profile']) assert(readme.includes(word), `README explains ${word}`)
})

test('the example corpus covers state writes, resets and each semantic refusal with expect.json reasons', () => {
  const examples = kind => readdirSync(`${ROOT}/examples/${kind}`).filter(name => name.endsWith('.json') && name !== 'expect.json')
    .map(name => ({ name, doc: read(`${ROOT}/examples/${kind}/${name}`) }))
  const valid = examples('valid').filter(({ doc }) => doc.schema === 'capsuleer/change-set@1')
  assert(valid.some(({ doc }) => doc.state?.length), 'a valid state write example')
  assert(valid.some(({ doc }) => doc.state_reset?.length), 'a valid state reset example')
  const expected = read(`${ROOT}/examples/invalid/expect.json`)
  const refused = examples('invalid').filter(({ doc }) => doc.schema === 'capsuleer/change-set@1' && (doc.state?.length || doc.state_reset?.length))
  for (const reason of [/unknown capsule|does not exist/i, /undeclared|unknown state field|not declared|does not declare/i,
    /person/i, /expected|outside|out of range/i, /duplicate|occurs more than once/i])
    assert(refused.some(({ name }) => reason.test(expected[name] ?? '')), `a refused example and specific expect.json reason for ${reason}`)
})
