// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// Ticket 2064 spec: the provenance tag distinguishes the person's value from the capsule's declaration.
// Expected red: six labels are hard-coded, four English labels differ, and CAS has no layer text keys yet.
// The real field and resolver must keep the Design part, its position and the accessible description intact.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { type AppImage, type Layer } from './image'
import { setFixed } from './fixtures/compiled'
import { PROFILE, stored } from './fixtures/store'
import { withStoredValues } from './store'
import cas from '../cas-image.json'
import english from '../../capsuleer-schemas/catalogue/text.en-GB.json'

vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.navigation', FIELD = 'spec.provenance', PAGE = 'cas.pages.settings', SETTING = 'layout.thickness'
const labels = [
  ['catalogue_default', 'Default'], ['type_default', 'Type default'], ['own', 'Set by this capsule'],
  ['shared', 'Shared'], ['personal', 'Yours'], ['global_override', 'Set for everyone'],
] as const satisfies readonly (readonly [Layer, string])[]
const key = (layer: Layer) => `cas.setting.layer.${layer}`
function fixture(layer: Layer) {
  const image = structuredClone(cas) as unknown as AppImage
  const sample = structuredClone(image.capsules['cas.pages.settings.text'])
  image.capsules[FIELD] = { ...sample, declaration: { ...sample.declaration, id: FIELD,
    type: { id: 'setting_field', version: 1 } }, renderer: 'setting_field', settings: {},
    home: { capsule: PAGE, revision: 1, host: 'main' },
    family: { binding: { kind: 'setting', key: `${NAV}/${SETTING}` } } }
  setFixed(image.capsules[FIELD], 'placement.display', 'full')
  const entry = image.capsules[NAV].settings[SETTING]
  entry.layers = { catalogue_default: { value: 280 }, type_default: {}, own: {}, shared: {}, personal: {}, global_override: {} }
  const index = labels.findIndex(([name]) => name === layer), values = [280, 260, 224, 320, 360, 400]
  for (let n = 1; n <= Math.min(index, 2); n++) entry.layers[labels[n][0]] = { value: values[n] }
  const documents = [stored(NAV, SETTING, 'shared', 320), stored(NAV, SETTING, 'personal', 360),
    stored(NAV, SETTING, 'override', 400, { enabled: true })].slice(0, Math.max(0, index - 2))
  const resolved = withStoredValues(image, documents, PROFILE)
  expect(resolved.errors, 'the fixture resolves without refusals').toEqual([])
  return { image: resolved.image, value: values[index] }
}
function show(image: AppImage) {
  const view = render(<ImageView image={image} pageId={PAGE} />)
  const field = view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  expect(field, 'the fixture field is drawn on Settings').not.toBeNull()
  const tag = field.querySelector<HTMLElement>('[data-part="provenance_tag"]')!
  expect(tag, 'the provenance_tag part remains present').not.toBeNull()
  const control = within(field).getByRole('spinbutton', { name: 'Thickness' })
  return { field, tag, control }
}
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test.each(labels)('D1 %s reads its own text key instead of hard-coded English', (layer) => {
  const { image, value } = fixture(layer)
  // Distinct values expose a key accidentally shared by all layers, including layers with unchanged English.
  for (const [name] of labels) image.text['en-GB'][key(name)] = { text: `Text for ${name}` }
  const { tag, control } = show(image)
  expect(control).toHaveValue(value)
  expect(tag.textContent).toBe(`Text for ${layer}`)
  expect(control).toHaveAccessibleDescription(new RegExp(`Text for ${layer}`))
})

test.each(labels)('D1 %s falls back to "%s" when only its text key is missing', (layer, fallback) => {
  const { image, value } = fixture(layer)
  for (const [name] of labels) image.text['en-GB'][key(name)] = { text: `Text for ${name}` }
  delete image.text['en-GB'][key(layer)]
  const { tag, control, field } = show(image)
  expect(control).toHaveValue(value)
  expect(tag.textContent).toBe(fallback)
  expect(control).toHaveAccessibleDescription(new RegExp(fallback))
  expect(within(field).queryByRole('alert')).toBeNull()
})

test.each(labels)('D1 CAS publishes "%s" as "%s" in its source text and emitted table', (layer, expected) => {
  expect((english.entries as Record<string, string>)[key(layer)], 'source text key').toBe(expected)
  expect((cas.text['en-GB'] as Record<string, { text: string }>)[key(layer)]?.text, 'rebuilt CAS text key').toBe(expected)
})

test.each(labels)('D2 %s keeps the tag between value and reset, and in the control description', layer => {
  const { image, value } = fixture(layer), { field, tag, control } = show(image)
  expect(control).toHaveValue(value)
  expect(tag).toHaveAttribute('data-part-of', FIELD)
  expect(tag).toHaveClass('provenance-tag')
  expect(tag.previousElementSibling).toHaveAttribute('data-part', 'value')
  expect(tag.parentElement).toBe(control.closest('.setting-field'))
  expect(tag.parentElement!.querySelector('[data-part="reset_link"]')!.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  const described = control.getAttribute('aria-describedby')!.split(/\s+/)
  expect(tag.id).not.toBe('')
  expect(described.filter(id => id === tag.id)).toHaveLength(1)
  expect(document.getElementById(tag.id)).toBe(tag)
  expect(described.map(id => document.getElementById(id)?.textContent).join(' ')).toContain(tag.textContent)
  expect(control).toBeDisabled()
  expect(control).toHaveAccessibleDescription(/Read-only without a store/)
  expect(within(field).queryByRole('alert')).toBeNull()
})
