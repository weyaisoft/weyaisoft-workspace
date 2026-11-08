// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 TST-0011 TST-0020
import { expect, test } from 'vitest'
// trace: REQ-0024 REQ-0026 ARC-0011 IMP-0009 TST-0009
import { imageKinds, installedSchemas, kindSchemas, schemaDigests, schemaIds } from './schema-digest'
import { readImage, type AppImage, type Fields } from './image'
import alerts from '../../capsuleer-schemas/examples/app-image/valid/alerts-and-errors.json'
import damp from '../../capsuleer-schemas/examples/app-image/valid/damp-and-loop.json'
import demo from '../demo-image.json'

// One capsule with the fields the image reader needs to draw it (src/image.ts), plus the typed values under test.
function sample(declaration: Fields = {}, settings: Fields = {}): AppImage {
  return { capsules: { sample: { declaration: { id: 'sample', type: { id: 'text', version: 1 }, ...declaration },
    text: { title_key: 'capsule.sample.title' }, settings } } } as unknown as AppImage
}
const value = { bindings: [] }, keymap = { kind: 'keymap' }
const state = (value_type: Fields, defaultValue: unknown) => sample({ state_fields: { example: { value_type, default: defaultValue } } })
const envelope = (image: AppImage, schema_index: string) => ({ ...alerts, ...image,
  built_against: { ...alerts.built_against, schema_index } })

test('a shared package default contributes its exact schema dependency', async () => {
  const image = { ...sample(), settings: { 'interaction.probe.keys': {
    definition: { value_type: keymap, default: value }, layers: { catalogue_default: { value } },
  } } } as unknown as AppImage
  expect(imageKinds(image)).toEqual(new Set(['keymap']))
  const expected = await schemaDigests(state(keymap, value))
  expect(await schemaDigests(image)).toEqual(expected)
  expect(expected.size).toBe(1)
  await expect(readImage(envelope(image, [...expected][0]))).resolves.toBeDefined()
  const [withoutKeymap] = await schemaDigests(sample())
  await expect(readImage(envelope(image, withoutKeymap))).rejects.toThrow('schema digests differ')
})

test.each(['capsule layer', 'keymap target'])('package definitions type a %s value', async location => {
  const type = { kind: 'optional', of: { kind: 'menu' } }, menu = { items: [] }, id = 'content.probe.menu'
  const image = location === 'capsule layer' ? sample({}, { [id]: { layers: { own: { value: menu } } } })
    : state(keymap, { bindings: [{ target: { kind: 'setting', setting: id, value: menu } }] })
  Object.assign(image, { settings: { [id]: { definition: { value_type: type, default: null },
    layers: { catalogue_default: { value: null } } } } })
  expect(imageKinds(image)).toEqual(new Set(location === 'capsule layer' ? ['optional', 'menu'] : ['keymap', 'optional', 'menu']))
  expect((await schemaDigests(image)).size).toBe(1)
})

test('ordinary capc output with package settings loads without blocking its core app', async () => {
  expect(Object.hasOwn(demo.capsules['acme.heatmap.main'].declaration.values, 'content.acme.zoom')).toBe(true)
  expect(demo.capsules['climate.app'].renderer).toBe('app')
  expect(await readImage(demo)).toBe(demo)
})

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

test('changing known typed values changes the exact expected digest', async () => {
  const plain = sample(), typed = state(keymap, value)
  const digests = await schemaDigests(plain)
  expect(digests.size).toBe(1)
  expect(await schemaDigests(typed)).not.toEqual(digests)
  await expect(readImage(envelope(typed, [...digests][0]))).rejects.toThrow('schema digests differ')
})

test.each([
  ['declaration', sample({ values: { 'content.extension.setting': { value_type: { kind: 'keymap' }, value: 'ordinary data' } } })],
  ['compiled layer', sample({}, { 'content.extension.setting': { layers: { own: { value: 12 } } } })],
  ['keymap setting target', state(keymap, { bindings: [{ target: { kind: 'setting', setting: 'content.extension.setting', value: { items: [] } } }] })],
] as const)('an unavailable %s type permits only compatible schema closures', async (_name, image) => {
  const candidates = await schemaDigests(image), known = imageKinds(image)
  // An extension value may use any combination of the three schema-dependent kinds, including
  // inside containers or another keymap setting target. Its shape cannot tell us which.
  for (let mask = 0; mask < 8; mask++) {
    const fields: Fields = {}
    for (const [i, kind] of ['keymap', 'menu', 'style'].entries())
      if (known.has(kind) || (mask & (1 << i))) fields[kind] = { value_type: { kind }, default: {} }
    const [expected] = await schemaDigests(sample({ state_fields: fields }))
    expect(candidates.has(expected)).toBe(true)
    await expect(readImage(envelope(image, expected))).resolves.toBeDefined()
  }
  await expect(readImage(envelope(image, '0'.repeat(64)))).rejects.toThrow('schema digests differ')
  const foreignDependencies = [
    [...schemaIds(known), 'urn:capsuleer:incompatible:2'].sort(),
    schemaIds(new Set([...known, 'keymap'])).map(id => id === kindSchemas.keymap ? 'urn:capsuleer:keymap:2' : id).sort(),
  ]
  for (const ids of foreignDependencies) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(ids)))
    const foreignDigest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
    await expect(readImage(envelope(image, foreignDigest))).rejects.toThrow('schema digests differ')
  }
})

test('unavailable types cannot remove dependencies from known typed fields', async () => {
  const image = sample({ state_fields: { known: { value_type: keymap, default: value } }, values: { 'content.extension.setting': 12 } })
  const [withoutKeymap] = await schemaDigests(sample())
  await expect(readImage(envelope(image, withoutKeymap))).rejects.toThrow('schema digests differ')
})

test('absent package values do not create uncertain schema dependencies', async () => {
  const image = sample({ values: { 'content.extension.setting': null } }, { 'content.extension.other': { policy: 'off' } })
  expect(await schemaDigests(image)).toEqual(await schemaDigests(sample()))
})
