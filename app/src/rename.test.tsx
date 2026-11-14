// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 ARC-0015 IMP-0018 TST-0016
// Ticket 2104 spec. Expected red: text.name is ignored, Rename has the generic unavailable reason, no dialog opens,
// and CAS has no Rename words. Read-only controls may already be disabled, but their specific reason must be shown.
// Helper contract for the new rename.tsx module: capsuleTitle(image, locale, capsuleId): string. Import inside each
// test keeps the absent module an ordinary expected-red assertion rather than a test-file collection error.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { text, type AppImage, type Fields } from './image'
import { placesFor, stepsFor, swapsFor } from './place-in'
import { schemaDigests } from './schema-digest'
import { setFixed } from './fixtures/compiled'
import { live } from './fixtures/live-connection'
import { stored, storeQuery, type FakeStore, PROFILE, callOf } from './fixtures/store'
import { swapFixture } from './fixtures/swap'
import { NAME, TAB, RENAME_WORDS, nameLayer, renameFixture, renameTransport } from './fixtures/rename'
import cas from '../cas-image.json'
import demo from '../demo-image.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})
const at = (container: HTMLElement, id = TAB) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const heading = (container: HTMLElement, id = TAB) => at(container, id).querySelector<HTMLElement>(':scope > .capsule-heading')!
function menu(container: HTMLElement, id = TAB) { fireEvent.contextMenu(at(container, id), { button: 2 }); return screen.getAllByRole('menu')[0] }
function renameItem(container: HTMLElement, id = TAB) { return within(menu(container, id)).getByRole('menuitem', { name: /^Rename\b/ }) }
function dialog(container: HTMLElement, id = TAB) {
  const item = renameItem(container, id)
  expect(item, 'Rename accepts a personal name with a store').not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(item)
  return screen.getByRole('dialog', { name: 'Rename' })
}
async function open(source: FakeStore = { image: renameFixture(), values: [] }) {
  const image = source.image as AppImage
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = renameTransport(source)
  window.history.replaceState(null, '', storeQuery()); vi.stubGlobal('fetch', fake.fetcher)
  const view = render(<App />)
  await waitFor(() => expect(at(view.container)).not.toBeNull())
  return { ...view, fake, source }
}
const save = (panel: HTMLElement, value: string) => {
  fireEvent.change(within(panel).getByRole('textbox', { name: 'Name' }), { target: { value } })
  fireEvent.click(within(panel).getByRole('button', { name: 'Save' }))
}

// Ticket 2141 spec. capsuleLabel(image, locale, id) is the shared short-label helper beside capsuleTitle.
// Expected red: the helper is absent and every naming consumer still uses the full title. Drawn titles and
// Rename's full initial value are passing controls; shortening must not change what a capsule says about itself.
function titleText(image: AppImage, id: string, value: string) {
  const key = image.capsules[id].text.title_key
  image.text['en-GB'][key] = { ...image.text['en-GB'][key], text: value }
}
const LONG_TITLE = 'Home is the starting point for your workspace. Use the header tabs or navigation to find Settings and Help.'
const SHORT_TITLE = 'Home is the starting point for your…'

test.each([
  ['39 characters', 'a'.repeat(34) + ' word', 'a'.repeat(34) + ' word'],
  ['40 characters', 'a'.repeat(35) + ' word', 'a'.repeat(35) + ' word'],
  ['41 characters, last word boundary', 'a'.repeat(36) + ' word', 'a'.repeat(36) + '…'],
  ['a word ends at position 40', 'a'.repeat(35) + ' word more', 'a'.repeat(35) + ' word…'],
  ['one long word', 'x'.repeat(41), 'x'.repeat(40) + '…'],
  ['first word itself exceeds the budget', 'x'.repeat(41) + ' rest', 'x'.repeat(40) + '…'],
  ['characters rather than UTF-8 bytes', 'é'.repeat(40), 'é'.repeat(40)],
  ['40 Unicode characters', '😀'.repeat(40), '😀'.repeat(40)],
  ['41 Unicode characters without splitting one', '😀'.repeat(41), '😀'.repeat(40) + '…'],
  ['empty title', '', ''],
  ['CAS paragraph', LONG_TITLE, SHORT_TITLE],
])('2141 D1 shared label helper: %s', async (_, full, expected) => {
  const image = renameFixture(); titleText(image, TAB, full)
  const module = await vi.importActual<{ capsuleLabel?: (image: AppImage, locale: string, id: string) => string }>('./rename')
  expect(module.capsuleLabel, 'export the one capsule label helper beside capsuleTitle').toBeTypeOf('function')
  expect(module.capsuleLabel!(image, 'en-GB', TAB)).toBe(expected)
  expect((await import('./rename')).capsuleTitle(image, 'en-GB', TAB)).toBe(full)
})
test('2141 D1 the label helper uses the resolved personal title before shortening', async () => {
  const image = renameFixture(); titleText(image, TAB, LONG_TITLE)
  nameLayer(image, TAB, 'personal', 'My Home')
  const module = await vi.importActual<{ capsuleLabel?: (image: AppImage, locale: string, id: string) => string }>('./rename')
  expect(module.capsuleLabel).toBeTypeOf('function')
  expect(module.capsuleLabel!(image, 'en-GB', TAB)).toBe('My Home')
})
test('2141 D1/D2 menu titles and linked submenu labels/titles use the same short name', () => {
  const image = renameFixture(), linked = 'spec.linked'
  image.capsules[linked] = structuredClone(image.capsules['menus.default'])
  image.capsules[linked].declaration.id = linked
  image.capsules[linked].text.title_key = 'spec.linked.title'
  titleText(image, 'menus.default', LONG_TITLE); titleText(image, linked, LONG_TITLE)
  image.text['en-GB']['spec.explicit'] = { text: 'Explicit wording' }
  setFixed(image.capsules[linked], 'content.menu.items', { items: [{ kind: 'action', action: 'help' }] })
  setFixed(image.capsules['menus.default'], 'content.menu.items', { items: [
    { kind: 'menu', menu: linked }, { kind: 'menu', menu: linked, label_key: 'spec.explicit' }] })
  const { container } = render(<ImageView image={image} />), top = menu(container)
  expect.soft(top).toHaveAccessibleName(SHORT_TITLE)
  const item = within(top).getAllByRole('menuitem')[0]
  expect.soft(item.querySelector('.menu-label')).toHaveTextContent(SHORT_TITLE)
  expect.soft(item).toHaveAccessibleName(SHORT_TITLE)
  expect(within(top).getByRole('menuitem', { name: 'Explicit wording' })).toBeInTheDocument()
  fireEvent.click(item)
  expect(screen.getAllByRole('menu').at(-1)).toHaveAccessibleName(SHORT_TITLE)
})
test('2141 D1/D2 Move/Place-in destinations and Swap partners shorten each capsule title, retaining host words', () => {
  const image = swapFixture(), drawn = new Set(Object.keys(image.capsules))
  titleText(image, 'right', LONG_TITLE); titleText(image, 'beta', LONG_TITLE)
  expect.soft(placesFor(image, 'alpha', 'en-GB', drawn)!.find(p => p.target === 'right/members')!.label)
    .toBe(`${SHORT_TITLE}: Members`)
  expect.soft(swapsFor(image, 'alpha', 'en-GB', drawn).map(s => s.label))
    .toEqual([`${SHORT_TITLE} (${SHORT_TITLE}: Members)`])
  // Earlier/Later are action words, not the neighbouring capsules' names, even when those names are long.
  titleText(image, 'before', LONG_TITLE); titleText(image, 'after', LONG_TITLE)
  expect(stepsFor(image, 'alpha', 'en-GB', drawn).map(s => s.label)).toEqual(['Earlier', 'Later'])
  const { container } = render(<ImageView image={image} />)
  fireEvent.click(within(menu(container, 'alpha')).getByRole('menuitem', { name: 'Move' }))
  const places = screen.getAllByRole('menu').at(-1)!
  for (const word of ['Earlier', 'Later']) {
    const item = within(places).getByRole('menuitem', { name: word })
    expect(item.querySelector('.menu-label')).toHaveTextContent(word)
  }
  const destination = within(places).getAllByRole('menuitem').find(item => item.textContent?.endsWith(': Members'))!
  expect.soft(destination.querySelector('.menu-label')).toHaveTextContent(`${SHORT_TITLE}: Members`)
  expect.soft(destination).toHaveAccessibleName(`${SHORT_TITLE}: Members`)
  fireEvent.click(within(places).getByRole('menuitem', { name: 'Swap with' }))
  // Ticket 2287 draws Back first in every submenu, so the partner is the first entry that isn't Back.
  const partner = within(screen.getAllByRole('menu').at(-1)!).getAllByRole('menuitem').find(item => item.dataset.index !== '-1')!
  expect.soft(partner.querySelector('.menu-label')).toHaveTextContent(`${SHORT_TITLE} (${SHORT_TITLE}: Members)`)
  expect(partner).toHaveAccessibleName(`${SHORT_TITLE} (${SHORT_TITLE}: Members)`)
})
test('2141 D2 shortening leaves the drawn heading/content and Rename field full and editable', async () => {
  const image = renameFixture(); titleText(image, TAB, LONG_TITLE)
  const view = await open({ image, values: [] })
  expect(heading(view.container)).toHaveTextContent(LONG_TITLE)
  expect(at(view.container, 'cas.pages.home.text')).toHaveTextContent(LONG_TITLE)
  const panel = dialog(view.container), field = within(panel).getByRole('textbox', { name: 'Name' })
  expect(field).toHaveValue(LONG_TITLE)
  save(panel, 'My short name')
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(/^My short name$/))
  expect(view.fake.changeSets()).toHaveLength(1)
})
test('2141 D3 the brand name contains its full drawn title, not the menu abbreviation', () => {
  const image = renameFixture(); titleText(image, 'cas.header', LONG_TITLE)
  image.text['en-GB']['cas.about.open_named'] = { text: 'About {name}' }
  const { container } = render(<ImageView image={image} />)
  const brand = at(container, 'cas.header').querySelector<HTMLElement>('[data-about-brand]')!
  expect(brand).toHaveTextContent(LONG_TITLE)
  expect(brand).toHaveAccessibleName(`About ${LONG_TITLE}`)
})
test.each([true, false])('2141 D3 brand name follows a real Rename (named words present: %s)', async named => {
  const image = renameFixture()
  if (named) image.text['en-GB']['cas.about.open_named'] = { text: 'Details about {name}' }
  else delete image.text['en-GB']['cas.about.open_named']
  const view = await open({ image, values: [] })
  const brand = () => at(view.container, 'cas.header').querySelector<HTMLElement>('[data-about-brand]')!
  expect.soft(brand()).toHaveAccessibleName(named ? 'Details about Capsuleer' : 'About Capsuleer')
  const panel = dialog(view.container, 'cas.header')
  save(panel, 'My workspace')
  await waitFor(() => expect(brand()).toHaveTextContent(/^My workspace$/))
  expect(brand()).toHaveAccessibleName(named ? 'Details about My workspace' : 'About My workspace')
  expect(view.fake.changeSets()).toHaveLength(1)
})

test.each([
  ['omitted setting', undefined, undefined, undefined, 'Home'],
  ['empty default', '', undefined, undefined, 'Home'],
  ['own name', 'Own title', undefined, undefined, 'Own title'],
  ['shared beats own', 'Own title', 'Team title', undefined, 'Team title'],
  ['personal beats shared', 'Own title', 'Team title', 'My title', 'My title'],
  ['empty personal masks shared and falls back', '', 'Team title', '', 'Home'],
] as const)('D1 title helper: %s', async (_, own, shared, personal, expected) => {
  const image = renameFixture()
  delete image.capsules[TAB].settings[NAME]
  if (own !== undefined) nameLayer(image, TAB, 'own', own)
  if (shared !== undefined) nameLayer(image, TAB, 'shared', shared)
  if (personal !== undefined) nameLayer(image, TAB, 'personal', personal)
  const module = await vi.importActual<{ capsuleTitle: (image: AppImage, locale: string, id: string) => string }>('./rename')
  expect(module.capsuleTitle(image, 'en-GB', TAB)).toBe(expected)
})

test.each(['cas.navigation', TAB] as const)('D1 heading and accessible title use resolved text.name for %s', id => {
  const image = renameFixture(); nameLayer(image, id, 'personal', 'My capsule')
  const { container } = render(<ImageView image={image} />)
  expect(heading(container, id)).toHaveTextContent(/^My capsule$/)
  expect(at(container, id)).toHaveAccessibleName('My capsule')
})
test('D1 a closed bar edge uses the renamed bar title', () => {
  const image = renameFixture(); nameLayer(image, 'cas.bar.right', 'personal', 'My tools')
  const { container } = render(<ImageView image={image} />)
  expect(container.querySelector('[data-zone-for="cas.bar.right"]')).toHaveAccessibleName('My tools')
})
test('D1 menu title and linked menu label/title use names; an explicit item label still wins', () => {
  const image = renameFixture(), linked = 'spec.linked'
  image.capsules[linked] = structuredClone(image.capsules['menus.default'])
  image.capsules[linked].declaration.id = linked
  nameLayer(image, 'menus.default', 'personal', 'My actions'); nameLayer(image, linked, 'personal', 'My linked actions')
  image.text['en-GB']['spec.explicit'] = { text: 'Explicit wording' }
  setFixed(image.capsules[linked], 'content.menu.items', { items: [{ kind: 'action', action: 'help' }] })
  setFixed(image.capsules['menus.default'], 'content.menu.items', { items: [
    { kind: 'menu', menu: linked }, { kind: 'menu', menu: linked, label_key: 'spec.explicit' }] })
  const { container } = render(<ImageView image={image} />)
  const top = menu(container)
  expect(top).toHaveAccessibleName('My actions')
  expect(within(top).getByRole('menuitem', { name: 'Explicit wording' })).toBeInTheDocument()
  fireEvent.click(within(top).getByRole('menuitem', { name: 'My linked actions' }))
  expect(screen.getAllByRole('menu').at(-1)).toHaveAccessibleName('My linked actions')
})
test('D1 Place-in and Swap with use renamed host and partner titles; Earlier/Later keep their action words', () => {
  const image = swapFixture(), drawn = new Set(Object.keys(image.capsules))
  nameLayer(image, 'right', 'personal', 'My destination'); nameLayer(image, 'beta', 'personal', 'My partner')
  const destination = placesFor(image, 'alpha', 'en-GB', drawn)!.find(p => p.target === 'right/members')!
  expect(destination.label).toBe('My destination: Members')
  expect(swapsFor(image, 'alpha', 'en-GB', drawn).map(s => s.label)).toEqual(['My partner (My destination: Members)'])
  expect(stepsFor(image, 'alpha', 'en-GB', drawn).map(s => s.label)).toEqual(['Earlier', 'Later'])
})

test('D2 Rename opens a named modal with the shown title, focus in its labelled field, Save, Reset and Cancel', async () => {
  const view = await open({ image: renameFixture(), values: [stored(TAB, NAME, 'personal', 'Already mine')] })
  const panel = dialog(view.container), field = within(panel).getByRole('textbox', { name: 'Name' })
  expect(field).toHaveValue('Already mine'); expect(field).toHaveFocus()
  expect(panel.hasAttribute('data-over-frame')).toBe(true)
  expect(panel.closest('[data-capsule-id]')).toBeNull()
  for (const name of ['Save', 'Reset', 'Cancel']) expect(within(panel).getByRole('button', { name })).toBeEnabled()
  expect(view.fake.changeSets()).toEqual([])
})
test.each(['Escape', 'Cancel'] as const)('D2 %s discards the draft, writes nothing and returns capsule focus', async how => {
  const view = await open(), panel = dialog(view.container)
  fireEvent.change(within(panel).getByRole('textbox'), { target: { value: 'Not saved' } })
  if (how === 'Escape') fireEvent(panel, new Event('cancel', { cancelable: true }))
  else fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(at(view.container)).toHaveFocus(); expect(heading(view.container)).toHaveTextContent(/^Home$/)
  expect(view.fake.changeSets()).toEqual([])
})

test.each([
  ['type lock', 'locked', 'cas.setting.locked'], ['personal lock', 'personal-lock', 'cas.setting.locked'],
  ['off', 'off', 'cas.setting.not_personal'], ['closed personal scope', 'closed', 'cas.setting.not_personal'],
  ['absent personal scope', 'absent', 'cas.setting.not_personal'], ['active override', 'override', 'cas.setting.overridden'],
] as const)('D2 Rename unavailable for %s with the setting reason and no dialog', async (_, mode, key) => {
  const image = renameFixture(); nameLayer(image, TAB, 'own', '')
  const entry = image.capsules[TAB].settings[NAME]
  if (mode === 'locked' || mode === 'off') entry.policy = mode
  if (mode === 'personal-lock' || mode === 'closed') entry.layers!.personal = { closed: mode === 'personal-lock' ? 'locked' : 'scope' } as Fields
  if (mode === 'absent') delete entry.layers!.personal
  if (mode === 'override') entry.layers!.global_override = { value: 'Pinned' }
  const view = await open({ image, values: [] }), item = renameItem(view.container)
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(`${item.textContent} ${item.getAttribute('aria-description') ?? ''}`).toContain(text(image, 'en-GB', key))
  fireEvent.click(item); expect(screen.queryByRole('dialog')).toBeNull(); expect(view.fake.changeSets()).toEqual([])
})
test('D3 without a store Rename has the field no-store reason, and cannot open', () => {
  const image = renameFixture(), { container } = render(<ImageView image={image} />), item = renameItem(container)
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(item).toHaveTextContent(text(image, 'en-GB', 'cas.setting.no_store'))
  fireEvent.click(item); expect(screen.queryByRole('dialog')).toBeNull()
})
test('D2 omitted default text.name entry is writable; Reset is disabled without a personal row', async () => {
  const image = renameFixture(); delete image.capsules[TAB].settings[NAME]
  const view = await open({ image, values: [] }), panel = dialog(view.container)
  expect(within(panel).getByRole('textbox')).toHaveValue('Home')
  expect(within(panel).getByRole('button', { name: 'Reset' })).toBeDisabled()
})
test('D2 dialog labels come from Rename keys, not fixed English', async () => {
  const image = renameFixture()
  const names = ['Retitle', 'Your title', 'Keep title', 'Use default', 'Discard']
  Object.keys(RENAME_WORDS).forEach((key, i) => { image.text['en-GB'][key] = { text: names[i] } })
  const view = await open({ image, values: [] }), item = renameItem(view.container)
  expect(item).not.toHaveAttribute('aria-disabled', 'true'); fireEvent.click(item)
  const panel = screen.getByRole('dialog', { name: names[0] })
  expect(within(panel).getByRole('textbox', { name: names[1] })).toHaveFocus()
  for (const name of names.slice(2)) expect(within(panel).getByRole('button', { name })).toBeInTheDocument()
})

test.each([null, 7] as const)('D3 Save trims and writes one personal set at revision %s, then the name survives remount', async revision => {
  const shared = stored(TAB, NAME, 'shared', 'Team home', { revision: 19 })
  const source = { image: renameFixture(), values: [shared, ...(revision ? [stored(TAB, NAME, 'personal', 'Before', { revision })] : [])] }
  const view = await open(source), panel = dialog(view.container)
  save(panel, '  My home  ')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Record<string, any>
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE },
    base_world_revision: 3, check_only: false, put: [], delete: [], text: {}, state: [] })
  expect(change.reset ?? []).toEqual([])
  expect(change.set).toEqual([{ replaces_revision: revision, value: { schema: 'capsuleer/setting-value@1', capsule: TAB,
    setting: NAME, scope: 'personal', person: PROFILE, value: 'My home', revision: (revision ?? 0) + 1,
    changed_ms: expect.any(Number), changed_by: PROFILE } }])
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(/^My home$/))
  expect(at(view.container)).toHaveAccessibleName('My home'); expect(source.values).toContainEqual(shared)
  view.unmount()
  const again = await open(source)
  expect(heading(again.container)).toHaveTextContent(/^My home$/); expect(again.fake.changeSets()).toEqual([])
})
test.each(['x'.repeat(41), 'é'.repeat(21), '😀'.repeat(11)])('D3 over 40 UTF-8 bytes is refused locally: %j', async value => {
  const before = stored(TAB, NAME, 'personal', 'Before'), view = await open({ image: renameFixture(), values: [before] })
  const panel = dialog(view.container); save(panel, value)
  await waitFor(() => expect(panel).toHaveTextContent(/40/))
  expect(panel).toHaveTextContent(/byte/i); expect(screen.getByRole('dialog')).toBe(panel)
  expect(view.fake.changeSets()).toEqual([]); expect(view.source.values).toEqual([before])
  expect(heading(view.container)).toHaveTextContent(/^Before$/)
})
test.each(['x'.repeat(40), 'é'.repeat(20), '😀'.repeat(10)])('D3 exactly 40 UTF-8 bytes after trimming is accepted: %j', async value => {
  const view = await open(), panel = dialog(view.container); save(panel, `  ${value}  `)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  expect((view.fake.changeSets()[0].set as any[])[0].value.value).toBe(value)
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(value))
})
test('D3 whitespace-only Save writes empty text, masks shared text and restores the key title', async () => {
  const view = await open({ image: renameFixture(), values: [stored(TAB, NAME, 'shared', 'Team name')] })
  const panel = dialog(view.container); save(panel, '   ')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  expect((view.fake.changeSets()[0].set as any[])[0].value.value).toBe('')
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(/^Home$/))
})
test('D3 Reset removes only this person\'s name at its stored revision and reveals the shared title', async () => {
  const shared = stored(TAB, NAME, 'shared', 'Team title', { revision: 11 })
  const other = stored(TAB, NAME, 'personal', 'Someone else', { person: 'someone_else', revision: 21 })
  const view = await open({ image: renameFixture(), values: [shared, other, stored(TAB, NAME, 'personal', 'Mine', { revision: 7 })] })
  fireEvent.click(within(dialog(view.container)).getByRole('button', { name: 'Reset' }))
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  expect(view.fake.changeSets()[0]).toMatchObject({ base_world_revision: 3, put: [], delete: [], set: [], text: {}, state: [],
    reset: [{ capsule: TAB, setting: NAME, scope: 'personal', person: PROFILE, revision: 7 }] })
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(/^Team title$/))
  expect(view.source.values).toEqual([shared, other])
})
test.each(['save refusal', 'reset refusal', 'unreachable save'] as const)('D3 %s keeps the previous name and shows the reason in the dialog', async mode => {
  const before = stored(TAB, NAME, 'personal', 'Before', { revision: 7 })
  const source: FakeStore = { image: renameFixture(), values: [before], ...(mode === 'unreachable save' ? { unreachableWrites: true } : {
    reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'name',
      message: 'Another window changed this name.' }] }) } } }) }
  const view = await open(source), panel = dialog(view.container)
  if (mode === 'reset refusal') fireEvent.click(within(panel).getByRole('button', { name: 'Reset' }))
  else save(panel, 'After')
  await waitFor(() => expect(panel).toHaveTextContent(mode === 'unreachable save' ? 'Cannot reach the store' : 'Another window changed this name.'))
  expect(screen.getByRole('dialog')).toBe(panel); expect(source.values).toEqual([before])
  expect(heading(view.container)).toHaveTextContent(/^Before$/); expect(view.fake.changeSets()).toHaveLength(1)
})
test('D4 a remote live name update redraws title and accessible name without reloading the page', async () => {
  const view = await open(), page = document.documentElement
  view.fake.writeValue(stored(TAB, NAME, 'personal', 'Remote title'))
  await act(async () => live.publish(BigInt(view.fake.world.revision), 3n))
  await waitFor(() => expect(heading(view.container)).toHaveTextContent(/^Remote title$/))
  expect(at(view.container)).toHaveAccessibleName('Remote title'); expect(document.documentElement).toBe(page)
  expect(view.fake.changeSets()).toEqual([])
})
test('D5 CAS publishes the Rename dialog words and its emitted image carries them', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: string) => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../capsuleer-schemas/catalogue/text.en-GB.json', 'utf8'))
  for (const key of Object.keys(RENAME_WORDS)) {
    expect(source.entries[key], `${key} is in the catalogue text`).toMatch(/\S/)
    expect((cas as unknown as AppImage).text['en-GB'][key]?.text).toBe(source.entries[key])
  }
})

test.each(['Save', 'Reset'] as const)('a cancelled pending %s cannot close a newer Rename dialog', async action => {
  const view = await open({ image: renameFixture(), values: [stored(TAB, NAME, 'personal', 'Before')] })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (callOf(init) === 'apply_change_set') await gate
    return view.fake.fetcher(input, init)
  })
  vi.stubGlobal('fetch', send)
  const first = dialog(view.container)
  if (action === 'Save') save(first, 'Saved before cancelling')
  else fireEvent.click(within(first).getByRole('button', { name: 'Reset' }))
  try {
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    fireEvent.click(within(first).getByRole('button', { name: 'Cancel' }))
    const next = dialog(view.container)
    fireEvent.change(within(next).getByRole('textbox'), { target: { value: 'Next draft' } })
    await act(async () => release())
    await waitFor(() => expect(heading(view.container)).toHaveTextContent(action === 'Save' ? /^Saved before cancelling$/ : /^Home$/))
    expect(screen.getByRole('dialog', { name: 'Rename' })).toBe(next)
    expect(within(next).getByRole('textbox')).toHaveValue('Next draft')
  } finally { release() }
})

test('D2 the demo without its Rename words opens, saves and resets with fallback labels (task-2125-finding-1)', async () => {
  // The demo carries the platform's Rename words since issue 696; an image without them still gets usable labels.
  const image = structuredClone(demo) as unknown as AppImage, id = 'climate.app'
  const renameKeys = Object.keys(image.text['en-GB']).filter(key => key.startsWith('cas.rename.'))
  expect(renameKeys.sort()).toEqual(Object.keys(RENAME_WORDS).sort())
  for (const key of renameKeys) delete image.text['en-GB'][key]
  const original = text(image, 'en-GB', image.capsules[id].text.title_key)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source = { image, values: [] }, fake = renameTransport(source)
  window.history.replaceState(null, '', storeQuery()); vi.stubGlobal('fetch', fake.fetcher)
  const view = render(<App />)
  await waitFor(() => expect(at(view.container, id)).not.toBeNull())
  let panel = dialog(view.container, id)
  expect(within(panel).getByRole('textbox', { name: 'Name' })).toHaveValue(original)
  expect(within(panel).getByRole('textbox')).toHaveFocus()
  expect(within(panel).getByRole('button', { name: 'Reset' })).toBeDisabled()
  fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }))
  expect(at(view.container, id)).toHaveFocus()
  panel = dialog(view.container, id); save(panel, 'My demo page')
  await waitFor(() => expect(heading(view.container, id)).toHaveTextContent(/^My demo page$/))
  panel = dialog(view.container, id)
  fireEvent.click(within(panel).getByRole('button', { name: 'Reset' }))
  await waitFor(() => expect(heading(view.container, id)).toHaveTextContent(original))
  expect(screen.queryByRole('dialog')).toBeNull(); expect(at(view.container, id)).toHaveFocus()
  expect(fake.changeSets()).toHaveLength(2)
})

test.each(Object.keys(RENAME_WORDS) as (keyof typeof RENAME_WORDS)[])(
  'D2 missing %s falls back while other Rename labels keep supplied text (task-2125-finding-1)', async missing => {
    const image = renameFixture(), expected = { ...RENAME_WORDS }
    for (const key of Object.keys(expected) as (keyof typeof RENAME_WORDS)[]) {
      if (key === missing) delete image.text['en-GB'][key]
      else image.text['en-GB'][key] = { text: expected[key] = `Custom ${expected[key]}` }
    }
    const view = await open({ image, values: [stored(TAB, NAME, 'personal', 'Before')] })
    fireEvent.click(renameItem(view.container))
    const panel = screen.getByRole('dialog', { name: expected['cas.rename.title'] })
    expect(within(panel).getByRole('textbox', { name: expected['cas.rename.name'] })).toHaveFocus()
    for (const key of ['cas.rename.save', 'cas.rename.reset', 'cas.rename.cancel'] as const)
      expect(within(panel).getByRole('button', { name: expected[key] })).toBeEnabled()
    fireEvent.click(within(panel).getByRole('button', { name: expected['cas.rename.cancel'] }))
    expect(screen.queryByRole('dialog')).toBeNull(); expect(at(view.container)).toHaveFocus()
    expect(view.fake.changeSets()).toEqual([])
  })

test.each(['', ' \t ', null])('D2 unusable Rename text %j uses all five fallback labels (task-2125-finding-1)', async value => {
  const image = renameFixture()
  for (const key of Object.keys(RENAME_WORDS)) image.text['en-GB'][key] = { text: value as unknown as string }
  const view = await open({ image, values: [stored(TAB, NAME, 'personal', 'Before')] }), panel = dialog(view.container)
  expect(within(panel).getByRole('textbox', { name: 'Name' })).toHaveFocus()
  for (const name of ['Save', 'Reset', 'Cancel']) expect(within(panel).getByRole('button', { name })).toBeEnabled()
  fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull(); expect(at(view.container)).toHaveFocus()
})
