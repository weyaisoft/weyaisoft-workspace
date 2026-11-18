// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// Ticket 1877, read-only slice of TST-0015. Expected red: the renderer only draws the capsule title.
// Use the real ImageView and layer resolver; only the live transport and unrelated machine runtime are replaced.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { setting, type AppImage, type Capsule } from './image'
import { withStoredValues, type StoredValue } from './store'
import { setFixed } from './fixtures/compiled'
import { fakeStore, PROFILE, stored, storeQuery } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from './fixtures/cas-unlocked'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.sidebar', FIELD = 'spec.setting', PAGE = 'cas.pages.settings', THICKNESS = 'layout.thickness'
const layers = ['catalogue_default', 'type_default', 'own', 'shared', 'personal', 'global_override'] as const
// Ticket 2064: the tag's words, as capsuleer-schemas/catalogue/text.en-GB.json's cas.setting.layer.* keys carry them. The layer
// ids no longer match these words, so each maps to its expected word. Only the words changed here, as the lead authorised.
const layerWords: Record<string, string> = { catalogue_default: 'Default', type_default: 'Type default',
  own: 'Set by this capsule', shared: 'Shared', personal: 'Yours', global_override: 'Set for everyone' }
const layerName = (layer: string) => new RegExp(layerWords[layer], 'i')
const part = (field: HTMLElement, name: string) => {
  const element = field.querySelector<HTMLElement>(`[data-part="${name}"]`)
  expect(element, `setting_field part ${name}`).not.toBeNull()
  expect(element).toHaveAttribute('data-part-of', field.dataset.capsuleId)
  return element!
}
function addField(image: AppImage, id: string, key: string) {
  const sample = structuredClone(image.capsules['cas.pages.settings.text'])
  image.capsules[id] = { ...sample, declaration: { ...sample.declaration, id, type: { id: 'setting_field', version: 1 } },
    renderer: 'setting_field', text: { title_key: `${id}.title` }, settings: {},
    home: { capsule: PAGE, revision: 1, host: 'main' }, family: { binding: { kind: 'setting', key } } }
  // Deliberately unlike the setting label: the label must come from the bound definition.
  image.text['en-GB'][`${id}.title`] = { text: 'A capsule title, not the setting label' }
  setFixed(image.capsules[id], 'placement.display', 'full')
}
function fixture(settingId = THICKNESS, target = NAV) {
  const image = structuredClone(cas) as unknown as AppImage
  addField(image, FIELD, `${target}/${settingId}`)
  return image
}
function show(image: AppImage, values: StoredValue[] = []) {
  const resolved = withStoredValues(image, values, PROFILE)
  const view = render(<ImageView image={resolved.image} storedErrors={resolved.errors} pageId={PAGE} />)
  const field = view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  expect(field, 'fixture field was placed on Settings').not.toBeNull()
  return { ...view, field, resolved }
}
// Ticket 1972: with a store, a setting that takes a personal value is editable, so its control is enabled there.
function number(field: HTMLElement, value: number, layer: string, editable = false) {
  const control = within(field).getByRole('spinbutton', { name: 'Thickness' })
  expect(control).toHaveValue(value)
  if (editable) expect(control).toBeEnabled()
  else expect(control).toBeDisabled()
  expect(control).toHaveAccessibleDescription(layerName(layer))
  expect(part(field, 'provenance_tag')).toHaveTextContent(layerName(layer))
  return control
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

// D1/D2: each native control, accessible label/description, all Design parts, disabled reset.
test.each([
  ['appearance.show_status_line', true, 'switch', 'cas.app'],
  ['appearance.show_status_line', false, 'switch', 'cas.app'],
  [THICKNESS, 8, 'spinbutton', NAV],
  [THICKNESS, 1200, 'spinbutton', NAV],
  ['layout.edge', 'right', 'combobox', NAV],
  ['text.name', '', 'textbox', NAV],
  ['text.name', '<b>plain text</b>', 'textbox', NAV],
] as const)('D1/D2 %s=%s draws its disabled %s from the definition', (id, value, role, target) => {
  const image = fixture(id, target), definition = catalogue.settings.find(s => s.id === id)!
  setFixed(image.capsules[target], id, value)
  const { field } = show(image), label = image.text['en-GB'][definition.label_key].text
  expect(field).toHaveAttribute('data-part', 'field')
  expect(part(field, 'label')).toHaveTextContent(label)
  const control = within(field).getByRole(role, { name: label })
  expect(control).toBeDisabled()
  expect(control).toHaveAccessibleDescription(layerName('own'))
  expect(part(field, 'value').contains(control)).toBe(true)
  expect(part(field, 'provenance_tag')).toHaveTextContent(layerName('own'))
  if (role === 'switch') {
    if (value) expect(control).toBeChecked()
    else expect(control).not.toBeChecked()
  }
  else expect(control).toHaveValue(value)
  if (role === 'spinbutton') {
    expect(control).toHaveAttribute('type', 'number')
    expect(control).toHaveAttribute('min', '8'); expect(control).toHaveAttribute('max', '1200')
  }
  if (role === 'combobox') expect(within(control).getAllByRole('option').map(o => (o as HTMLOptionElement).value))
    .toEqual(['top', 'bottom', 'left', 'right'])
  const reset = part(field, 'reset_link')
  // A native disabled button or an inert aria-disabled link both meet the read-only contract.
  expect(reset.matches(':disabled,[aria-disabled="true"]')).toBe(true)
  expect(reset).toHaveAccessibleName(/reset/i)
  expect(within(field).queryByRole('alert')).toBeNull()
})

// D1: every winner is different; populated lower layers must not override it.
test.each(layers)('D1 resolved value and provenance from %s', layer => {
  const image = fixture(), entry = image.capsules[NAV].settings[THICKNESS]
  entry.layers = { catalogue_default: { value: 280 }, type_default: {}, own: {},
    shared: {}, personal: {}, global_override: {} }
  const values = [280, 260, 224, 320, 360, 400]
  for (const [index, name] of layers.entries()) if (index < 3 && index <= layers.indexOf(layer)) entry.layers[name] = { value: values[index] }
  const documents = [stored(NAV, THICKNESS, 'shared', 320), stored(NAV, THICKNESS, 'personal', 360),
    stored(NAV, THICKNESS, 'override', 400, { enabled: true })].slice(0, Math.max(0, layers.indexOf(layer) - 2))
  const { field } = show(image, documents)
  number(field, values[layers.indexOf(layer)], layer)
})

test('D1 a type lock wins; inactive overrides and another person cannot claim provenance', () => {
  const image = fixture(), target = image.capsules[NAV]
  // capc closes the upper layers when locked is the setting policy.
  target.settings[THICKNESS] = { policy: 'locked', layers: {
    catalogue_default: { value: 280 }, type_default: { value: 260 },
    ...Object.fromEntries(['own', 'shared', 'personal', 'global_override'].map(name => [name, { closed: 'locked' }])),
  } } as Capsule['settings'][string]
  const { field, resolved } = show(image, [stored(NAV, THICKNESS, 'shared', 320),
    stored(NAV, THICKNESS, 'personal', 360, { person: 'person.two' }), stored(NAV, THICKNESS, 'override', 400, { enabled: false })])
  expect(resolved.errors).toEqual([])
  number(field, 260, 'type_default')
})

test('D1 inactive override and another profile leave the open shared layer visible', () => {
  const { field } = show(fixture(), [stored(NAV, THICKNESS, 'shared', 320),
    stored(NAV, THICKNESS, 'personal', 360, { person: 'person.two' }), stored(NAV, THICKNESS, 'override', 400, { enabled: false })])
  number(field, 320, 'shared')
})

test('D1/D5 refused stored value is on its field; valid fallback and unrelated field survive', () => {
  const image = fixture()
  addField(image, 'spec.other', 'cas.floating/appearance.opacity')
  setFixed(image.capsules['cas.floating'], 'appearance.opacity', 100)
  const { field, container, resolved } = show(image, [stored(NAV, THICKNESS, 'shared', 320), stored(NAV, THICKNESS, 'personal', 'wide')])
  expect(resolved.errors).toHaveLength(1)
  number(field, 320, 'shared')
  expect(part(field, 'refusal')).toHaveTextContent(resolved.errors[0].message)
  const other = container.querySelector<HTMLElement>('[data-capsule-id="spec.other"]')!
  expect(within(other).getByRole('spinbutton', { name: 'Opacity' })).toHaveValue(100)
  expect(within(other).queryByRole('alert')).toBeNull()
})

// Round 2 (review finding task-1915-finding-1): capc leaves out a setting a capsule's type has on with no own or type
// value. Its field resolves the definition's default layers, and a stored value reaches them, for package and catalogue
// settings alike; the image's shared package-setting table is never changed.
test('a left-out package setting shows its package default as the catalogue default', () => {
  const image = fixture('content.acme.zoom')
  expect(Object.hasOwn(image.capsules[NAV].settings, 'content.acme.zoom')).toBe(false)
  const { field } = show(image)
  const control = within(field).getByRole('spinbutton', { name: 'Zoom' })
  expect(control).toHaveValue(5)
  expect(control).toHaveAttribute('min', '1'); expect(control).toHaveAttribute('max', '20')
  expect(part(field, 'provenance_tag')).toHaveTextContent(layerName('catalogue_default'))
})

test.each([
  ['a left-out catalogue setting', 'appearance.show_status_line', 'Show status line'],
  ['a left-out package setting', 'content.acme.zoom', 'Zoom'],
] as const)('%s takes stored values in its default layers', (_, id, label) => {
  const image = fixture(id)
  addField(image, 'spec.other', `cas.floating/${id}`)
  const value = id === 'content.acme.zoom' ? 7 : false
  const { field, container, resolved } = show(image, [stored(NAV, id, 'shared', value)])
  expect(resolved.errors).toEqual([])
  const control = within(field).getByLabelText(label)
  if (typeof value === 'boolean') expect(control).not.toBeChecked(); else expect(control).toHaveValue(value)
  expect(part(field, 'provenance_tag')).toHaveTextContent(layerName('shared'))
  // The other capsule's left-out entry and the compiled image keep the default.
  const other = container.querySelector<HTMLElement>('[data-capsule-id="spec.other"]')!
  expect(part(other, 'provenance_tag')).toHaveTextContent(layerName('catalogue_default'))
  expect(Object.hasOwn(image.capsules[NAV].settings, id)).toBe(false)
  expect(resolved.image.settings?.['content.acme.zoom'].layers.shared).not.toHaveProperty('value')
  expect(setting(resolved.image.capsules[NAV], id)).toEqual(value)
})

test('a left-out setting keeps its definition\'s closed scopes: a personal value for a shared-only setting is ignored', () => {
  const image = fixture('content.observability.confidential')
  const { field, resolved } = show(image, [stored(NAV, 'content.observability.confidential', 'personal', true)])
  expect(resolved.errors).toEqual([])
  expect(within(field).getByRole('switch', { name: 'Confidential example' })).not.toBeChecked()
  expect(part(field, 'provenance_tag')).toHaveTextContent(layerName('catalogue_default'))
})

test.each(['missing capsule', 'missing setting', 'off', 'malformed key', 'wrong binding kind', 'missing binding'])('D3 contains one error for %s', kind => {
  const image = fixture()
  if (kind === 'missing capsule') image.capsules[FIELD].family!.binding.key = 'absent.capsule/layout.thickness'
  if (kind === 'missing setting') image.capsules[FIELD].family!.binding.key = `${NAV}/absent.setting`
  if (kind === 'off') {
    // setting_field really turns thickness off. Do not corrupt a bar's own layout to make this fixture.
    image.capsules[FIELD].family!.binding.key = `${FIELD}/${THICKNESS}`
    image.capsules[FIELD].settings[THICKNESS] = { policy: 'off' }
  }
  if (kind === 'malformed key') image.capsules[FIELD].family!.binding.key = NAV
  if (kind === 'wrong binding kind') image.capsules[FIELD].family!.binding.kind = 'record'
  if (kind === 'missing binding') delete image.capsules[FIELD].family
  addField(image, 'spec.good', 'cas.floating/appearance.opacity')
  setFixed(image.capsules['cas.floating'], 'appearance.opacity', 100)
  const { field, container } = show(image)
  const alerts = within(field).getAllByRole('alert')
  expect(alerts).toHaveLength(1)
  expect(alerts[0].textContent?.trim()).not.toBe('')
  expect(screen.getAllByRole('alert')).toEqual(alerts)
  expect(within(field).queryByRole('spinbutton')).toBeNull()
  const good = container.querySelector<HTMLElement>('[data-capsule-id="spec.good"]')!
  expect(within(good).getByRole('spinbutton', { name: 'Opacity' })).toHaveValue(100)
})

test('D5 without a store App shows the image value', async () => {
  const image = fixture()
  window.history.replaceState(null, '', `/?page=${PAGE}`)
  const fetch = vi.fn(async () => new Response(JSON.stringify(image)))
  vi.stubGlobal('fetch', fetch)
  const { container } = render(<App />)
  await waitFor(() => expect(container.querySelector(`[data-capsule-id="${FIELD}"]`)).not.toBeNull())
  number(container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!, 248, 'own')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('D5 stored value follows a remote revision and reset, clears refusals, and sends no writes', async () => {
  const source = { image: fixture(), values: [stored(NAV, THICKNESS, 'shared', 320), stored(NAV, THICKNESS, 'personal', 'wide')] }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  const { container } = render(<App />)
  const field = () => container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  await waitFor(() => expect(field()).not.toBeNull())
  number(field(), 320, 'shared', true)
  expect(part(field(), 'refusal')).toHaveTextContent(/wide/)
  source.values = [stored(NAV, THICKNESS, 'personal', 360)]
  fake.world.revision = 4
  act(() => live.publish(4n, 3n)) // same image revision: the setting-values read itself must refresh
  await waitFor(() => number(field(), 360, 'personal', true))
  expect(field().querySelector('[data-part="refusal"]')?.textContent ?? '').toBe('')
  source.values = []
  fake.world.revision = 5
  act(() => live.publish(5n, 3n))
  await waitFor(() => number(field(), 248, 'own', true))
  expect(fake.changeSets()).toEqual([])
  expect(setting(source.image.capsules[NAV], THICKNESS)).toBe(248)
})

// Issue #659: "Editing the layout" is a capsule of its own, the shell's setting field drawn as a toolbar and bound to its
// layout.locked, not something the Edit layout switch draws. It shows only while the layout is unlocked, in its own words.
const EDITING = 'cas.shell.editing', LOCK = 'cas.sidebar.foot.lock'
const bar = (container: HTMLElement) => container.querySelector<HTMLElement>(`[data-capsule-id="${EDITING}"] .editing-bar`)
test('the editing bar is its own capsule, drawn while the setting it is bound to is on and with its own words', () => {
  const unlocked = structuredClone(cas) as unknown as AppImage
  const { container } = render(<ImageView image={unlocked} />)
  expect(bar(container)).toHaveTextContent(unlocked.text['en-GB']['cas.shell.editing.title'].text)
  expect(bar(container)).toHaveTextContent(unlocked.text['en-GB']['cas.shell.editing.hint'].text)
  expect(container.querySelector(`[data-capsule-id="${LOCK}"] .editing-bar`), 'the switch draws no bar of its own').toBeNull()
  cleanup()
  const locked = structuredClone(cas) as unknown as AppImage
  setFixed(locked.capsules['cas.shell'], 'layout.locked', true)
  const again = render(<ImageView image={locked} />)
  expect(again.container.querySelector(`[data-capsule-id="${EDITING}"]`), 'the capsule is still drawn').not.toBeNull()
  expect(bar(again.container), 'locked, it draws nothing').toBeNull()
})

test('a setting field drawn as a toolbar needs an on or off setting, and says so on itself', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const image = structuredClone(cas) as unknown as AppImage
  image.capsules[EDITING].family = { ...image.capsules[EDITING].family, binding: { kind: 'setting', key: `${NAV}/${THICKNESS}` } }
  const { container } = render(<ImageView image={image} />)
  expect(within(container.querySelector<HTMLElement>(`[data-capsule-id="${EDITING}"]`)!).getByRole('alert'))
    .toHaveTextContent('A setting field drawn as a toolbar needs an on or off setting, not int.')
})

test('Done on the editing bar saves the value that turns it off, as the person\'s own, and the bar goes', async () => {
  const fake = fakeStore({ image: structuredClone(cas) as unknown as AppImage, values: [] })
  window.history.replaceState(null, '', storeQuery())
  vi.stubGlobal('fetch', fake.fetch)
  const { container } = render(<App />)
  await waitFor(() => expect(bar(container)).not.toBeNull())
  fireEvent.click(within(bar(container)!).getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  const [entry] = fake.changeSets()[0].set as { value: { capsule: string; setting: string; scope: string; value: unknown } }[]
  expect([entry.value.capsule, entry.value.setting, entry.value.scope, entry.value.value]).toEqual(['cas.shell', 'layout.locked', 'personal', true])
  await waitFor(() => expect(bar(container)).toBeNull())
})
