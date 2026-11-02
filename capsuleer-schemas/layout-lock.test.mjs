// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// #2248 spec. Expected red: layout.locked is missing, so booleans are unknown
// settings and non-booleans are refused for that reason rather than their type.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, VALID, load, newWorld, meaning, checkChangeSet } from './validate.mjs'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const KEY = 'layout.locked', world = newWorld(), errors = []
load([...BASE, ...VALID], world, errors)
assert.deepEqual([...errors, ...meaning(world)], [], 'unchanged examples remain valid')
function change(value, scope) {
  return { schema: 'capsuleer/change-set@1', id: 'spec.layout_lock', made_by: { kind: 'person', id: 'ann' },
    intent: 'Set the workspace layout lock.', base_world_revision: 0, check_only: true,
    put: [], delete: [], text: {}, reset: [], set: [{ replaces_revision: null, value: {
      schema: 'capsuleer/setting-value@1', capsule: 'rooms.main', setting: KEY, scope, value,
      revision: 1, changed_ms: 1793059200000, changed_by: 'ann', ...(scope === 'personal' ? { person: 'ann' } : {}),
    } }] }
}

test('D1 catalogue: boolean, false default, both scopes, layout group, translated label/help and ledger', () => {
  const definition = read('./catalogue/settings.json').settings.find(s => s.id === KEY)
  assert.ok(definition, 'layout.locked is catalogued')
  assert.deepEqual(definition.value_type, { kind: 'bool' })
  assert.equal(definition.default, false)
  assert.equal(definition.group, 'layout')
  assert.deepEqual([...definition.scopes].sort(), ['personal', 'shared'])
  const words = read('./catalogue/text.en-GB.json').entries
  for (const key of [definition.label_key, definition.help_key])
    assert.ok(typeof words[key] === 'string' && words[key].trim(), `en-GB text for ${key}`)
  assert.equal(read('./catalogue/setting-ledger.json').settings.filter(k => k === KEY).length, 1)
})

for (const scope of ['shared', 'personal']) for (const value of [false, true])
  test(`D1 checker accepts ${scope} ${value}`, () => {
    assert.deepEqual(checkChangeSet(world, change(value, scope), 'layout-lock.json'), [])
  })

for (const value of [0, 1, 'true', 'false', null, [], {}])
  test(`D1 checker refuses non-boolean ${JSON.stringify(value)} as a type error`, () => {
    const refusals = checkChangeSet(world, change(value, 'personal'), 'layout-lock.json')
    assert.equal(refusals.length, 1, refusals.join('\n'))
    assert.match(refusals[0], /bool|true\/false/i)
    assert.doesNotMatch(refusals[0], /unknown setting/i)
  })

test('D1: shipped valid and refused examples exercise the setting', () => {
  // Do not prescribe file names or whether the example is a value or a change set.
  const uses = doc => doc?.setting === KEY ? [doc] : doc && typeof doc === 'object'
    ? [...(doc.values && Object.hasOwn(doc.values, KEY) ? [{ value: doc.values[KEY] }] : []),
      ...Object.values(doc).flatMap(uses)] : []
  const values = folder => readdirSync(new URL(`./examples/${folder}/`, import.meta.url))
    .filter(name => name.endsWith('.json') && name !== 'expect.json')
    .flatMap(name => uses(read(`./examples/${folder}/${name}`)))
  assert.ok(values('valid').some(v => typeof v.value === 'boolean'), 'a valid layout.locked example ships')
  assert.ok(values('invalid').some(v => typeof v.value !== 'boolean'), 'a refused non-boolean example ships')
})
