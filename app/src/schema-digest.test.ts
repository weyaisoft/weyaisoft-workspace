// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 TST-0011 TST-0020
import { expect, test } from 'vitest'
import { imageKinds, installedSchemas, kindSchemas, schemaDigest, schemaIds } from './schema-digest'
import { readImage, type AppImage, type Fields } from './image'
import alerts from '../../capsuleer-schemas/examples/app-image/valid/alerts-and-errors.json'
import damp from '../../capsuleer-schemas/examples/app-image/valid/damp-and-loop.json'

function sample(declaration: Fields = {}, settings: Fields = {}): AppImage {
  return { capsules: { sample: { declaration: { id: 'sample', ...declaration }, settings } } } as unknown as AppImage
}
const value = { bindings: [] }, keymap = { kind: 'keymap' }
const state = (value_type: Fields, defaultValue: unknown) => sample({ state_fields: { example: { value_type, default: defaultValue } } })

test.each([['alerts', alerts], ['damp', damp]] as const)('the %s reference image has the same used-schema digest as this reader', async (_name, fixture) => {
  expect(await readImage(fixture)).toBe(fixture)
})

test.each([
  ['declaration setting', sample({ values: { 'content.keymap.bindings': value } })],
  ['state default', state(keymap, value)],
  ['op value', sample({ logic: { op: { value_type: keymap, value } } })],
  ['compiled catalogue layer', sample({}, { 'content.keymap.bindings': { layers: { catalogue_default: { value } } } })],
  ['compiled type layer', sample({}, { 'content.keymap.bindings': { layers: { type_default: { value } } } })],
  ['compiled own layer', sample({}, { 'content.keymap.bindings': { layers: { own: { value } } } })],
] as const)('%s values contribute schema dependencies', (_name, image) => {
  expect(imageKinds(image)).toEqual(new Set(['keymap']))
})

test.each([
  ['optional', { kind: 'optional', of: keymap }, value],
  ['list', { kind: 'list', item: keymap }, [value]],
  ['map', { kind: 'map', value: keymap }, { named: value }],
  ['object', { kind: 'object', fields: { nested: keymap } }, { nested: value }],
  ['union', { kind: 'union', cases: { keyboard: keymap, other: { kind: 'style' } } }, { case: 'keyboard', value }],
  ['interval', { kind: 'interval', of: keymap }, { lo: value, hi: value, best: value }],
] as const)('%s traverses values by declared type', (kind, type, data) => {
  expect(imageKinds(state(type, data))).toEqual(new Set([kind, 'keymap']))
})

test('keymaps also traverse setting targets by the target setting type', () => {
  const image = state(keymap, { bindings: [{ target: { kind: 'setting', setting: 'content.menu.items', value: { items: [] } } }] })
  expect(imageKinds(image)).toEqual(new Set(['keymap', 'menu']))
})

test('absent values, unselected union cases and type-shaped record data add no dependency', () => {
  const image = state({ kind: 'object', fields: {
    missing: { kind: 'optional', of: keymap }, empty: { kind: 'list', item: keymap },
    choice: { kind: 'union', cases: { text: { kind: 'text' }, keymap } },
    value_type: { kind: 'object', fields: { kind: { kind: 'text' } } },
  } }, { missing: null, empty: [], choice: { case: 'text', value: 'prose' }, value_type: { kind: 'keymap' } })
  expect(imageKinds(image).has('keymap')).toBe(false)
  expect(schemaIds(imageKinds(image))).toEqual(schemaIds(new Set()))
})

test('a new used-schema version changes dependencies, while an unused addition leaves them unchanged', () => {
  const kinds = imageKinds(state(keymap, value)), previous = schemaIds(kinds)
  const unused = new Map(installedSchemas).set('urn:capsuleer:unused:1', { $id: 'urn:capsuleer:unused:1' })
  expect(schemaIds(kinds, unused)).toEqual(previous)
  for (const kind of ['keymap', 'menu', 'style']) {
    const next = `${kindSchemas[kind]}-next`, schemas = new Map(installedSchemas)
    schemas.set(next, { ...schemas.get(kindSchemas[kind])!, $id: next })
    const bumped = { ...kindSchemas, [kind]: next }
    expect(schemaIds(new Set([kind]), schemas, bumped)).not.toEqual(schemaIds(new Set([kind])))
    expect(schemaIds(new Set(), schemas, bumped)).toEqual(schemaIds(new Set()))
  }
})

test('transitive external refs add indexed schemas, including through arrays; local refs and cycles terminate', () => {
  const schemas = new Map(installedSchemas), id = 'urn:capsuleer:capsule:1', next = 'urn:capsuleer:capsule:2'
  schemas.set(id, { ...schemas.get(id)!, allOf: [{ $ref: `${next}#/$defs/Anything` }, { $ref: '#/$defs/Local' }] })
  schemas.set(next, { $id: next, $ref: `${id}#` })
  expect(schemaIds(new Set(), schemas)).toEqual([...schemaIds(new Set()), next].sort())
  schemas.delete(next)
  expect(() => schemaIds(new Set(), schemas)).toThrow(`unindexed schema: ${next}`)
  const missing = new Map(installedSchemas); missing.delete('urn:capsuleer:value-types:1')
  expect(() => schemaIds(new Set(), missing)).toThrow('unindexed schema: urn:capsuleer:value-types:1')
})

test('changing typed values changes the expected digest, and unknown setting definitions fail closed', async () => {
  const plain = sample(), typed = state(keymap, value)
  expect(await schemaDigest(plain)).not.toBe(await schemaDigest(typed))
  const changed = { ...alerts, capsules: typed.capsules,
    built_against: { ...alerts.built_against, schema_index: await schemaDigest(plain) } }
  await expect(readImage(changed)).rejects.toThrow('schema digests differ')
  expect(() => imageKinds(sample({ values: { 'content.unknown.example': 'data' } }))).toThrow('Unknown setting')
  expect(() => imageKinds(state(keymap, { bindings: [{ target: { kind: 'setting', setting: 'content.unknown.example', value: 1 } }] }))).toThrow('Unknown setting')
})
