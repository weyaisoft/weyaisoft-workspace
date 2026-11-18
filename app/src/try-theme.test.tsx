// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 IMP-0019 TST-0017
// Goal 1: from Settings, a person tries a theme from a file. The file is read in the browser and refused at once if it
// isn't JSON or isn't a theme document; otherwise it goes to the store as a check-only change set first. A refused
// theme shows the store's reason, naming the theme and its failing pair, and nothing is saved; an accepted one is saved
// with its name, offered by the Theme field and, picked, restyles the shell. Uses App, the real store client and the
// real Theme field; only the store's transport and the machine runtime are fake.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'
import mint from '../fixtures/themes/mint.json'
import lowContrast from '../fixtures/themes/low-contrast.json'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const FIELD = 'cas.pages.settings.theme', PAGE = 'cas.pages.settings', ROOT = 'cas.app'
// The names the Theme field offers: each theme the image carries, with the text of its label_key, in id order, then any
// theme added to it.
const shipped = (...added: [string, string][]) => [
  ...Object.entries(cas.themes).map(([id, theme]) => [id, (cas.text['en-GB'] as Record<string, { text: string }>)[theme.label_key].text]),
  ...added].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

async function open(source: FakeStore = { image: structuredClone(cas), values: [] }) {
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  const fake = fakeStore(source)
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${FIELD}"]`)).not.toBeNull())
  const field = () => view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  const tryButton = () => within(field()).getByRole('button', { name: 'Try a theme…' })
  const picker = () => field().querySelector<HTMLInputElement>('input[type="file"]')!
  const options = () => (within(field()).getAllByRole('option') as HTMLOptionElement[]).map(o => [o.value, o.textContent])
  const refusal = () => field().querySelector('[data-part="refusal"]')?.textContent ?? ''
  // Picks a file as the browser's file picker hands it over.
  const pick = (name: string, text: string) => act(async () => {
    fireEvent.change(picker(), { target: { files: [new File([text], name, { type: 'application/json' })] } })
  })
  // Round 2 review: what the app's always-drawn live regions say. They sit beside the drawn capsules, so a store
  // update that redraws the capsules leaves them, and what they said, in place.
  const region = (kind: 'refusal' | 'added') => view.container.querySelector<HTMLElement>(`[data-setting-announce="${kind}"]`)!
  const spoken = (kind: 'refusal' | 'added') => region(kind).textContent!.trim()
  // A refusal of what the person just did is spoken by the assertive region and shown as the field's plain text,
  // which is the Try button's description while it's shown; the field itself raises no alert.
  const announced = () => {
    expect(region('refusal')).toHaveAttribute('aria-live', 'assertive')
    expect(region('refusal')).not.toHaveAttribute('role')
    const shown = field().querySelector<HTMLElement>('[data-part="refusal"]')!
    expect(shown).not.toHaveAttribute('role')
    expect(within(field()).queryByRole('alert')).toBeNull()
    expect(tryButton().getAttribute('aria-describedby')?.split(' ')).toContain(shown.id)
    expect(spoken('refusal')).toBe(shown.textContent)
    return spoken('refusal')
  }
  return { ...view, fake, source, field, tryButton, picker, options, refusal, pick, announced, region, spoken }
}

test('Try a theme… is a compact link-style button under the Theme field that opens a .json file picker', async () => {
  const view = await open()
  const button = view.tryButton()
  expect(button).toHaveClass('reset-link')
  expect(button).toBeEnabled()
  const picker = view.picker()
  expect(picker).toHaveAttribute('accept', '.json,application/json')
  expect(picker.tabIndex, 'the button is the keyboard stop, not the hidden input').toBe(-1)
  const opened = vi.spyOn(picker, 'click')
  fireEvent.click(button)
  expect(opened).toHaveBeenCalledOnce()
})

test('a file that is not JSON is refused at once with a reason, and nothing is sent', async () => {
  const view = await open()
  await view.pick('notes.json', 'not { json')
  await waitFor(() => expect(view.refusal()).toBe('Not tried: notes.json is not JSON.'))
  expect(view.announced()).toBe('Not tried: notes.json is not JSON.')
  expect(view.fake.changeSets()).toEqual([])
})

test('a JSON file that is not a theme document is refused at once, and nothing is sent', async () => {
  const view = await open()
  await view.pick('capsule.json', JSON.stringify({ schema: 'capsuleer/capsule@1', id: 'x' }))
  await waitFor(() => expect(view.refusal()).toBe('Not tried: capsule.json is not a theme document.'))
  expect(view.fake.changeSets()).toEqual([])
})

test('the low-contrast theme is refused with its failing pair shown, and no change set is saved', async () => {
  const view = await open()
  const revision = view.fake.world.revision
  await view.pick('low-contrast.json', JSON.stringify(lowContrast))
  await waitFor(() => expect(view.refusal()).toContain('theme low-contrast frame pair text_2 on surface_2'))
  expect(view.refusal()).toBe('Not tried; nothing was saved. The store refused the change: T_CONTRAST: theme low-contrast frame pair ' +
    'text_2 on surface_2: token(text_2) against token(surface_2) is 4.26:1; requires 4.5:1.')
  // Only the check-only run went to the store, carrying the theme and its name.
  expect(view.fake.changeSets()).toHaveLength(1)
  expect(view.fake.changeSets()[0]).toMatchObject({ check_only: true, made_by: { kind: 'person', id: PROFILE },
    themes: [lowContrast], text: { 'en-GB': { 'theme.low-contrast': 'Low-contrast' } } })
  expect(view.fake.world.revision, 'nothing was saved').toBe(revision)
  expect(view.announced()).toContain('theme low-contrast frame pair text_2 on surface_2')
  expect(view.spoken('added')).toBe('')
  expect(view.options()).toEqual(shipped())
})

test('the passing theme is checked, saved with its name, offered by the Theme field, and picking it restyles the shell', async () => {
  const view = await open()
  await view.pick('mint.json', JSON.stringify(mint))
  await waitFor(() => expect(view.options()).toEqual(shipped(['mint', 'Mint'])))
  expect(view.refusal()).toBe('')
  // A screen reader hears that it was added: the app's polite live region says so, and no refusal is spoken.
  expect(view.region('added')).toHaveAttribute('aria-live', 'polite')
  expect(view.spoken('added')).toBe('Mint added to Theme.')
  expect(view.spoken('refusal')).toBe('')
  expect(within(view.field()).queryByRole('alert')).toBeNull()
  const [check, save] = view.fake.changeSets()
  expect(check).toMatchObject({ check_only: true, themes: [mint], text: { 'en-GB': { 'theme.mint': 'Mint' } } })
  expect(save).toMatchObject({ check_only: false, made_by: { kind: 'person', id: PROFILE }, themes: [mint],
    text: { 'en-GB': { 'theme.mint': 'Mint' } }, put: [], delete: [] })
  expect(save.base_world_revision).toBe(check.base_world_revision)
  // FAIL-0015: the tried theme names the default theme as its base, so it keeps any token a later release adds.
  expect(check.themes).toEqual([{ ...mint, based_on: cas.theme.id }])
  expect(save.themes).toEqual([{ ...mint, based_on: cas.theme.id }])
  const root = () => view.container.querySelector<HTMLElement>(`[data-capsule-id="${ROOT}"]`)!
  expect(root().style.getPropertyValue('--theme-surface')).toBe(cas.themes.dark.tokens.surface.value)
  fireEvent.change(within(view.field()).getByRole('combobox'), { target: { value: 'mint' } })
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(3))
  expect(view.fake.changeSets()[2].set).toEqual([expect.objectContaining({ replaces_revision: null,
    value: expect.objectContaining({ capsule: ROOT, setting: 'appearance.theme', scope: 'personal', person: PROFILE, value: 'mint' }) })])
  await waitFor(() => expect(root().style.getPropertyValue('--theme-surface')).toBe(mint.tokens.surface.value))
  expect(root().style.colorScheme).toBe('light')
})

test('a theme that names its own base keeps it (FAIL-0015)', async () => {
  const view = await open()
  await view.pick('mint.json', JSON.stringify({ ...mint, based_on: 'light' }))
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2))
  expect(view.fake.changeSets().map(change => change.themes)).toEqual([[{ ...mint, based_on: 'light' }], [{ ...mint, based_on: 'light' }]])
})

test('a theme whose label_key isn\'t theme.<id> is refused at once, so trying it can\'t rename anything else', async () => {
  const view = await open()
  await view.pick('sneaky.json', JSON.stringify({ ...mint, label_key: 'cas.setting.reset' }))
  await waitFor(() => expect(view.refusal()).toBe('Not tried: the theme\'s label_key must be theme.mint.'))
  expect(view.announced()).toBe('Not tried: the theme\'s label_key must be theme.mint.')
  expect(view.fake.changeSets()).toEqual([])
})

// Round 1 review: a file can't replace a theme the workspace holds, shipped or added, for everyone.
test('a file naming a shipped theme (dark at a newer version) is refused at once, and nothing is sent', async () => {
  const view = await open()
  await view.pick('dark.json', JSON.stringify({ ...cas.themes.dark, version: 3 }))
  await waitFor(() => expect(view.refusal()).toBe('Not tried: theme dark is already in this workspace.'))
  expect(view.announced()).toBe('Not tried: theme dark is already in this workspace.')
  expect(view.fake.changeSets()).toEqual([])
  expect(view.options()).toEqual(shipped())
})

test('a file naming a theme already added (mint, held) is refused at once, and nothing is sent', async () => {
  const image = structuredClone(cas) as typeof cas & { themes: Record<string, unknown> }
  image.themes.mint = mint
  ;(image.text['en-GB'] as Record<string, { text: string }>)['theme.mint'] = { text: 'Mint' }
  const view = await open({ image, values: [] })
  await view.pick('mint.json', JSON.stringify({ ...mint, version: 2 }))
  await waitFor(() => expect(view.refusal()).toBe('Not tried: theme mint is already in this workspace.'))
  expect(view.fake.changeSets()).toEqual([])
})

// Round 2 review: an id that only looks like a held one is no theme id, and is refused before anything is sent.
test.each([['Dark'], [' dark'], ['d\u0430rk']])('a theme id %j is refused at once, and nothing is sent', async id => {
  const view = await open()
  await view.pick('lookalike.json', JSON.stringify({ ...cas.themes.dark, id, label_key: `theme.${id}` }))
  await waitFor(() => expect(view.refusal()).toBe('Not tried: lookalike.json is not a theme document.'))
  expect(view.announced()).toBe('Not tried: lookalike.json is not a theme document.')
  expect(view.fake.changeSets()).toEqual([])
})

// Round 2 review: a store update redraws every capsule; the refusal already spoken isn't spoken again.
test('a refusal is spoken once, and a store update that redraws the capsules doesn\'t speak it again', async () => {
  const view = await open()
  await view.pick('notes.json', 'not { json')
  await waitFor(() => expect(view.spoken('refusal')).toBe('Not tried: notes.json is not JSON.'))
  const region = view.region('refusal'), text = region.firstChild, field = view.field()
  const changes: MutationRecord[] = []
  const watch = new MutationObserver(records => changes.push(...records))
  watch.observe(region, { childList: true, characterData: true, subtree: true })
  // Another person's save reaches the store: a new image revision, which this view reads and redraws in place.
  // Issue #659: CAS's bar is the shell's side bar.
  const navigation = () => view.container.querySelector<HTMLElement>('[data-capsule-id="cas.sidebar"]')!
  expect(navigation().style.width).not.toBe('300px')
  view.fake.writeValue(stored('cas.sidebar', 'layout.thickness', 'personal', 300))
  await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
  await waitFor(() => expect(navigation().style.width, 'the new image is drawn').toBe('300px'))
  expect(view.field(), 'the field is redrawn in place').toBe(field)
  watch.disconnect()
  expect(view.region('refusal'), 'the live region isn\'t re-mounted').toBe(region)
  expect(view.region('refusal').firstChild, 'it keeps the same text node').toBe(text)
  expect(changes, 'its text doesn\'t change, so nothing is spoken again').toEqual([])
  expect(view.refusal(), 'the field still shows the refusal').toBe('Not tried: notes.json is not JSON.')
})

// Round 2 review: a stored value that doesn't fit is the bound capsule's own alert; the field shows it, but speaks it
// no second time.
test('a stored value that does not fit raises one alert, its capsule\'s, and the field speaks nothing', async () => {
  const view = await open({ image: structuredClone(cas), values: [stored('cas.sidebar', 'layout.thickness', 'personal', 99999)] })
  const thickness = () => view.container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.settings.navigation-thickness"]')!
  await waitFor(() => expect(thickness().querySelector('[data-part="refusal"]')?.textContent).toMatch(/99999/))
  expect(thickness().querySelector('[data-part="refusal"]')).not.toHaveAttribute('role')
  const alerts = view.container.querySelectorAll('[role="alert"]')
  expect([...alerts].map(alert => alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'))).toEqual(['cas.sidebar'])
  expect(view.spoken('refusal')).toBe('')
})
