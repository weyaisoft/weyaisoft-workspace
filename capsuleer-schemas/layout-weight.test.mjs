// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
// Ticket 2250 spec. Expected red: layout.weight is absent. Refusals must be about the value, not an unknown setting.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BASE, VALID, load, newWorld, meaning } from './validate.mjs'
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const WEIGHT = 'layout.weight'
test('D1 catalogue has the whole-number weight contract, ledger entry, label and help', () => {
  const definition = read('./catalogue/settings.json').settings.find(s => s.id === WEIGHT)
  assert(definition, 'layout.weight is declared')
  assert.equal(definition.group, 'layout')
  assert.equal(definition.value_type.kind, 'int')
  assert.equal(definition.value_type.min, 0); assert.equal(definition.value_type.max, 100)
  assert.equal(definition.default, 1)
  assert.deepEqual([...definition.scopes].sort(), ['personal', 'shared'])
  assert.equal(read('./catalogue/setting-ledger.json').settings.filter(s => s === WEIGHT).length, 1)
  const words = read('./catalogue/text.en-GB.json').entries
  assert.match(words[definition.label_key], /weight/i)
  assert.match(words[definition.help_key], /\S/)
})
function check(path, change = () => {}) {
  const world = newWorld(), errors = []
  // Isolate each acceptance example; a missing setting in the new valid example must not poison other checks.
  load([...BASE, ...VALID.filter(file => !/[\\/]layout-weight\.json$/.test(file))], world, errors)
  load([fileURLToPath(new URL(path, import.meta.url))], world, errors)
  change(world)
  return [...errors, ...meaning(world)]
}
test('D1 the own-weight example is valid', () => assert.deepEqual(check('./examples/valid/layout-weight.json'), []))
for (const scope of ['shared', 'personal']) for (const spelling of ['0', '1', '100', '1.0', '1e0']) {
  test(`D1 ${scope} accepts integer spelling ${spelling}`, () => {
    const errors = check('./examples/invalid/layout-weight-high.json', world => {
      const doc = world.values.at(-1).doc
      doc.scope = scope; doc.value = JSON.parse(spelling)
      if (scope === 'personal') doc.person = 'ann'
    })
    assert.deepEqual(errors, [])
  })
}
for (const [name, reason] of [['high', /outside 0\.\.100/], ['low', /outside 0\.\.100/],
  ['fraction', /whole number/], ['string', /whole number/]]) test(`D1 refused ${name} example isolates its value refusal`, () => {
  const errors = check(`./examples/invalid/layout-weight-${name}.json`)
  assert.equal(errors.length, 1, errors.join('\n'))
  assert.match(errors[0], /layout\.weight/)
  assert.match(errors[0], reason)
  assert.doesNotMatch(errors[0], /unknown setting|does not exist/)
})
test('D4 CAS declares no own weight values', () => {
  const image = read('../app/cas-image.json')
  // The emitted image also contains the valid-example world, including the deliberate weight-three fixture.
  const folder = fileURLToPath(new URL('../packages/cas/', import.meta.url))
  const capsules = readdirSync(folder, { recursive: true }).filter(path => path.endsWith('.json'))
    .map(path => JSON.parse(readFileSync(join(folder, path), 'utf8')))
    .filter(doc => doc.schema === 'capsuleer/capsule@1')
  assert(capsules.length > 0, 'CAS capsule documents are present')
  for (const doc of capsules) {
    const id = doc.id, capsule = image.capsules[id]
    assert(capsule, `CAS image contains ${id}`)
    assert(!Object.hasOwn(doc.values ?? {}, WEIGHT), id)
    assert(!Object.hasOwn(capsule.declaration.values ?? {}, WEIGHT), id)
    const slot = capsule.settings?.[WEIGHT]
    if (slot?.layers) {
      assert.equal(slot.layers?.own?.value, undefined, id)
      assert.equal(slot.layers?.type_default?.value ?? 1, 1, id)
      assert.equal(slot.layers?.catalogue_default?.value, 1, id)
    }
  }
})
