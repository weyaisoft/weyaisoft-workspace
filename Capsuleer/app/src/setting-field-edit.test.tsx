// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// #1972 acceptance: use App, its layer resolver and real store client. Only transport and machine execution are fake.
// Expected red: controls and Reset are disabled; disabled explanations have no text key yet. Existing read-only tests stay.
// trace: REQ-0032 IMP-0018 TST-0016
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { fakeStore, PROFILE, stored, storeQuery, type FakeStore, callOf, refusalReply } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.sidebar', FIELD = 'spec.edit', PAGE = 'cas.pages.settings', THICKNESS = 'layout.thickness'
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 30)))
function imageFor(id = THICKNESS, target = NAV) {
  const image = structuredClone(cas) as unknown as AppImage
  const sample = image.capsules['cas.pages.settings.text']
  image.capsules[FIELD] = { ...structuredClone(sample), declaration: { ...sample.declaration, id: FIELD,
    type: { id: 'setting_field', version: 1 } }, renderer: 'setting_field', settings: {},
    home: { capsule: PAGE, revision: 1, host: 'main' }, family: { binding: { kind: 'setting', key: `${target}/${id}` } } }
  setFixed(image.capsules[FIELD], 'placement.display', 'full')
  // Issue #659 hid the floating note from Home; the opacity test draws it again.
  setFixed(image.capsules['cas.floating'], 'placement.shown', true)
  // The shell's layout is locked by default (issue #659); these tests move capsules, so it is unlocked.
  setFixed(image.capsules['cas.shell'], 'layout.locked', false)
  return image
}

// fakeStore already implements set. Model reset in this test transport only: a successful reducer reply removes
// the addressed row; a refusal/network failure changes no rows. Payload correctness is asserted by the tests.
function transport(source: FakeStore) {
  const fake = fakeStore(source)
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake.fetch(input, init)
    const url = String(input)
    if (url.endsWith('/apply_change_set') && response.ok && typeof init?.body === 'string') {
      const change = JSON.parse(JSON.parse(init.body).args[0].change_set)
      if (!change.check_only) for (const reset of change.reset ?? []) source.values = (source.values ?? []).filter(doc =>
        !(doc.capsule === reset.capsule && doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    return response
  })
  return { ...fake, fetcher }
}
async function open(source: FakeStore = { image: imageFor(), values: [] }, offline = false) {
  window.history.replaceState(null, '', offline ? `/?page=${PAGE}` : storeQuery(`&page=${PAGE}`))
  const fake = transport(source)
  vi.stubGlobal('fetch', offline ? vi.fn(async () => new Response(JSON.stringify(source.image))) : fake.fetcher)
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${FIELD}"]`)).not.toBeNull())
  const field = () => view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  const control = () => field().querySelector<HTMLInputElement | HTMLSelectElement>('input,select')!
  // Exactly Reset: ticket 2029 adds a Reset all link beside it.
  const reset = () => within(field()).getByRole('button', { name: /^Reset$/ })
  return { ...view, fake, source, field, control, reset }
}
function commit(control: HTMLElement, value: string, how: 'blur' | 'Enter') {
  fireEvent.change(control, { target: { value } })
  if (how === 'blur') fireEvent.blur(control)
  else { fireEvent.keyDown(control, { key: 'Enter' }); fireEvent.keyUp(control, { key: 'Enter' }) }
}
function personalSet(change: Record<string, any>, target: string, id: string, value: unknown, revision: number | null) {
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE },
    check_only: false, put: [], delete: [], text: {}, state: [] })
  expect(change.reset ?? []).toEqual([])
  expect(change.set).toEqual([{ replaces_revision: revision, value: {
    schema: 'capsuleer/setting-value@1', capsule: target, setting: id, scope: 'personal', person: PROFILE,
    value, revision: (revision ?? 0) + 1, changed_ms: expect.any(Number), changed_by: PROFILE,
  } }])
}
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

test.each([
  ['switch', 'appearance.show_status_line', 'cas.app', false, 'change'],
  ['number blur', THICKNESS, NAV, 320, 'blur'],
  ['number Enter', THICKNESS, NAV, 8, 'Enter'],
  ['choice', 'layout.edge', NAV, 'right', 'change'],
  ['text blur', 'text.name', NAV, 'My navigation', 'blur'],
  ['text Enter', 'text.name', NAV, '', 'Enter'],
] as const)('D1 %s saves exactly one personal set entry at the revision read', async (_, id, target, value, how) => {
  const old = typeof value === 'boolean' ? true : typeof value === 'number' ? 224 : id === 'layout.edge' ? 'left' : 'Before'
  const source = { image: imageFor(id, target), values: [stored(target, id, 'personal', old, { revision: 7 })] }
  const view = await open(source), control = view.control()
  expect(control).toBeEnabled()
  if (how === 'change') {
    if (typeof value === 'boolean') fireEvent.click(control)
    else fireEvent.change(control, { target: { value } })
  } else {
    fireEvent.change(control, { target: { value: String(value) } })
    expect(view.fake.changeSets()).toEqual([]) // a draft is not a commit
    if (how === 'blur') fireEvent.blur(control)
    else { fireEvent.keyDown(control, { key: 'Enter' }); fireEvent.keyUp(control, { key: 'Enter' }); fireEvent.blur(control) }
  }
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], target, id, value, 7)
  expect(view.fake.changeSets()[0].base_world_revision).toBe(3)
  await waitFor(() => expect(view.field().querySelector('[data-part="provenance_tag"]')).toHaveTextContent(/^Yours$/))
  await settle()
  expect(view.fake.changeSets()).toHaveLength(1) // Enter followed by blur must not submit twice
  expect(source.values.find(doc => doc.capsule === target && doc.setting === id)?.value).toEqual(value)
})

test('D1 first personal value replaces null, never the shared revision', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'shared', 300, { revision: 19 })] })
  expect(view.control()).toBeEnabled()
  commit(view.control(), '1200', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], NAV, THICKNESS, 1200, null)
})

test.each(['7', '1201', '8.5', ''])('D1 invalid integer %j is refused on the field before any write', async value => {
  const view = await open()
  expect(view.control()).toBeEnabled()
  commit(view.control(), value, 'blur')
  await waitFor(() => expect(view.field().querySelector('[data-part="refusal"]')).toHaveTextContent(/\S/))
  expect(view.fake.changeSets()).toEqual([])
  expect(view.source.values).toEqual([])
  expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '248px' })
})

test('D1 text uses its byte bound, not character count; refusal leaves the old value', async () => {
  const source = { image: imageFor('text.name'), values: [stored(NAV, 'text.name', 'personal', 'Before')] }
  const view = await open(source)
  expect(view.control()).toBeEnabled()
  commit(view.control(), 'é'.repeat(21), 'Enter') // 42 UTF-8 bytes against text.name's 40-byte type
  await waitFor(() => expect(view.field().querySelector('[data-part="refusal"]')).toHaveTextContent(/\S/))
  expect(view.fake.changeSets()).toEqual([])
  expect(source.values[0].value).toBe('Before')
})

test('D2 reset has one exact personal address and stored revision; shared and other people survive', async () => {
  const shared = stored(NAV, THICKNESS, 'shared', 300, { revision: 11 })
  const other = stored(NAV, THICKNESS, 'personal', 410, { person: 'someone_else', revision: 21 })
  const view = await open({ image: imageFor(), values: [shared, other, stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  expect(view.reset()).toBeEnabled()
  fireEvent.click(view.reset())
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0]
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE },
    base_world_revision: 3, check_only: false, put: [], delete: [], set: [], state: [], text: {},
    reset: [{ capsule: NAV, setting: THICKNESS, scope: 'personal', person: PROFILE, revision: 7 }] })
  await waitFor(() => expect(view.control()).toHaveValue(300))
  expect(view.field().querySelector('[data-part="provenance_tag"]')).toHaveTextContent(/shared/i)
  expect(view.reset()).toBeDisabled()
  expect(view.source.values).toEqual([shared, other])
})

test.each(['save', 'reset'] as const)('D3 refused %s rolls back and confines the store reason to its field', async action => {
  const before = stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })
  const source: FakeStore = { image: imageFor(), values: [before], reply: { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'Another window changed this setting.' }] }) } } }
  const view = await open(source)
  expect(action === 'save' ? view.control() : view.reset()).toBeEnabled()
  if (action === 'save') commit(view.control(), '420', 'Enter'); else fireEvent.click(view.reset())
  await waitFor(() => expect(view.field().querySelector('[data-part="refusal"]')).toHaveTextContent('Another window changed this setting.'))
  expect(view.control()).toHaveValue(360)
  expect(source.values).toEqual([before])
  expect(view.fake.changeSets()).toHaveLength(1)
  const otherId = Object.entries((source.image as AppImage).capsules).find(([, c]) =>
    c.renderer === 'setting_field' && c.family?.binding.key === 'cas.floating/appearance.opacity')![0]
  const unrelated = view.container.querySelector(`[data-capsule-id="${otherId}"]`)
  expect(unrelated).not.toBeNull()
  expect(unrelated!.querySelector('[data-part="refusal"]')).toBeNull()
  expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '360px' })
})

test.each(['save', 'reset'] as const)('D3 unreachable %s restores the value and reports its failure in the field', async action => {
  const before = stored(NAV, THICKNESS, 'personal', 360)
  const view = await open({ image: imageFor(), values: [before], unreachableWrites: true })
  expect(action === 'save' ? view.control() : view.reset()).toBeEnabled()
  if (action === 'save') commit(view.control(), '420', 'blur'); else fireEvent.click(view.reset())
  await waitFor(() => expect(view.field().querySelector('[data-part="refusal"]')).toHaveTextContent(/fetch|reach|network/i))
  expect(view.control()).toHaveValue(360)
  expect(view.source.values).toEqual([before])
})

test.each(['no store', 'shared only', 'type lock', 'active override'] as const)('D4 %s disables editing and Reset with a text-key explanation', async reason => {
  const image = imageFor(), values = [stored(NAV, THICKNESS, 'personal', 360)]
  if (reason === 'shared only') {
    const entry = structuredClone(image.settings!['content.acme.zoom'])
    ;(entry.definition as typeof entry.definition & { scopes: string[] }).scopes = ['shared']
    entry.layers.personal = { closed: 'scope' }
    image.settings!['content.acme.zoom'] = entry
    image.capsules[FIELD].family!.binding.key = `${NAV}/content.acme.zoom`
    values.length = 0
  }
  if (reason === 'type lock') {
    const entry = image.capsules[NAV].settings[THICKNESS]
    entry.policy = 'locked'
    for (const layer of ['own', 'shared', 'personal', 'global_override'] as const)
      entry.layers![layer] = { closed: 'locked' } as typeof entry.layers extends Record<string, infer V> ? V : never
  }
  if (reason === 'active override') values.push(stored(NAV, THICKNESS, 'override', 400, { enabled: true }))
  const view = await open({ image, values }, reason === 'no store')
  expect(view.control()).toBeDisabled(); expect(view.reset()).toBeDisabled()
  // Do not prescribe the key's spelling. The reason must be a phrase in the image's text table.
  const description = view.control().getAttribute('aria-describedby')?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ') ?? ''
  const provenance = view.field().querySelector('[data-part="provenance_tag"]')!.textContent!
  const phrase = description.replace(provenance, '').trim()
  expect(phrase, 'a short reason besides provenance').not.toBe('')
  expect(Object.values(image.text['en-GB']).some(entry => entry.text === phrase), 'disabled reason comes from a text key').toBe(true)
  expect(view.fake.changeSets()).toEqual([])
})

test('D1 a remote revision supplies the next save\'s stored and world revisions', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  view.fake.writeValue(stored(NAV, THICKNESS, 'personal', 400, { revision: 9 }))
  await act(async () => live.publish(4n, 4n))
  await waitFor(() => expect(view.control()).toHaveValue(400))
  expect(view.control()).toBeEnabled()
  commit(view.control(), '420', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], NAV, THICKNESS, 420, 9)
  expect(view.fake.changeSets()[0].base_world_revision).toBe(4)
})

test('D1 a save the store refuses only because another part of the app moved the world is sent again against it', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 224, { revision: 7 })] })
  // A bar's opening counts saved from this page, before their read reached the field.
  view.fake.world.revision = 4
  commit(view.control(), '320', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2))
  expect(view.fake.changeSets().map(change => change.base_world_revision)).toEqual([3, 4])
  personalSet(view.fake.changeSets()[1], NAV, THICKNESS, 320, 7)
  await settle()
  expect(view.control()).toHaveValue(320)
  expect(view.field()).not.toHaveTextContent(/Not saved/)
  expect(view.source.values!.find(doc => doc.capsule === NAV && doc.setting === THICKNESS)?.value).toBe(320)
})

test('D1 the resend keeps the stored revision the save began with, so a change to the same value since is still refused', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 224, { revision: 7 })] })
  // The world moved, and this same value was changed meanwhile (to revision 8) where this page didn't see it.
  view.fake.world.revision = 9
  Object.assign(view.source.values!.find(doc => doc.capsule === NAV && doc.setting === THICKNESS)!, { value: 410, revision: 8 })
  commit(view.control(), '320', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2))
  expect(view.fake.changeSets().map(change => change.base_world_revision)).toEqual([3, 9])
  personalSet(view.fake.changeSets()[1], NAV, THICKNESS, 320, 7)
  await waitFor(() => expect(view.field()).toHaveTextContent(/Not saved/))
  expect(view.source.values!.find(doc => doc.capsule === NAV && doc.setting === THICKNESS)?.value).toBe(410)
})

test('D1 an inactive override and another person\'s value do not disable editing', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'override', 450, { enabled: false }),
    stored(NAV, THICKNESS, 'personal', 410, { person: 'someone_else' })] })
  expect(view.control()).toBeEnabled()
  expect(view.reset()).toBeDisabled()
  commit(view.control(), '320', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], NAV, THICKNESS, 320, null)
})

test('D2 a compiled own value is not the person\'s layer and cannot be reset', async () => {
  const view = await open()
  expect(view.control()).toBeEnabled()
  expect(view.reset()).toBeDisabled()
})

test('D5 saved thickness redraws locally, follows a remote revision and survives remount', async () => {
  const source = { image: imageFor(), values: [] as ReturnType<typeof stored>[] }
  const view = await open(source)
  expect(view.control()).toBeEnabled()
  commit(view.control(), '320', 'Enter')
  await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '320px' }))
  view.fake.writeValue(stored(NAV, THICKNESS, 'personal', 400, { revision: 2 }))
  await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
  await waitFor(() => expect(view.control()).toHaveValue(400))
  expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '400px' })
  expect(view.fake.changeSets()).toHaveLength(1)
  view.unmount()
  const again = await open({ ...source, revision: view.fake.world.revision })
  expect(again.control()).toHaveValue(400)
  expect(again.fake.changeSets()).toEqual([])
})

test.each([
  ['appearance.show_status_line', 'cas.app', false],
  ['appearance.opacity', 'cas.floating', 45],
] as const)('D5 saving %s changes the corresponding drawn property', async (id, target, value) => {
  const view = await open({ image: imageFor(id, target), values: [] })
  expect(view.control()).toBeEnabled()
  // Lead, 2026-11-01 04:46: the app draws no status line yet, so for show_status_line only the save is checked here;
  // drawing it is a separate ticket. Lead, 05:09: the floating note lives on Home, which isn't drawn while Settings is
  // shown, so its opacity is checked in a window on Home that follows the save live.
  const home = id === 'appearance.opacity' ? (() => {
    window.history.replaceState(null, '', storeQuery(''))
    return render(<App />)
  })() : undefined
  const note = () => home!.container.querySelector(`[data-capsule-id="${target}"]`)
  if (home) await waitFor(() => expect(note()?.getAttribute('style')).toContain('--capsule-opacity: 1'))
  if (typeof value === 'boolean') fireEvent.click(view.control()); else commit(view.control(), String(value), 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const [entry] = view.fake.changeSets()[0].set as { value: { capsule: string; setting: string; value: unknown } }[]
  expect([entry.value.capsule, entry.value.setting, entry.value.value]).toEqual([target, id, value])
  if (home) {
    await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
    await waitFor(() => expect(note()?.getAttribute('style')).toContain('--capsule-opacity: 0.45'))
  }
})

// ---------- implement round 2: regressions for review task 2006 ----------
// Finding 1: a number or text typed and not committed survives a live update that redraws its field, keeps the
// keyboard there without anyone calling focus(), and is saved once when it's committed.
const redrawn = async (view: Awaited<ReturnType<typeof open>>) => {
  const before = view.control()
  const lasting = view.fake.procedures().filter(name => name === 'lasting').length
  view.fake.writeValue(stored('cas.floating', 'appearance.opacity', 'personal', 60))
  await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
  await waitFor(() => expect(view.fake.procedures().filter(name => name === 'lasting').length, 'the live store read the new image')
    .toBeGreaterThan(lasting))
  await settle()
  await waitFor(() => expect(view.control(), 'the live update redrew the field in place').toBe(before))
}
test.each([
  ['number', THICKNESS, 360, '420', 420],
  ['text', 'text.name', 'Before', 'Typed', 'Typed'],
] as const)('Draft: a %s typed but not committed survives a live redraw and is saved once on Enter', async (_, id, old, text, value) => {
  const view = await open({ image: imageFor(id), values: [stored(NAV, id, 'personal', old, { revision: 7 })] })
  act(() => view.control().focus())
  fireEvent.change(view.control(), { target: { value: text } })
  await redrawn(view)
  expect(view.control()).toHaveValue(value)
  expect(document.activeElement, 'the redrawn control has the keyboard').toBe(view.control())
  expect(view.fake.changeSets()).toEqual([])
  const target = document.activeElement as HTMLElement
  fireEvent.keyDown(target, { key: 'Enter' }); fireEvent.keyUp(target, { key: 'Enter' })
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], NAV, id, value, 7)
  await settle()
  expect(view.fake.changeSets()).toHaveLength(1)
})

// Finding 2: a field's message follows its newest action. An earlier write refused after a later one was queued
// leaves no stale refusal once the later write is kept; a value refused on the field while a write is in flight keeps
// its message when that write is kept.
const refuseFirstWrite = () => {
  const real = globalThis.fetch
  let writes = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => callOf(init) === 'apply_change_set' && writes++ === 0
    ? refusalReply({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'First write refused.' }] })
    : real(input, init)))
}
test('Order: a refused write followed by a kept one leaves no refusal on the field', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  refuseFirstWrite()
  commit(view.control(), '420', 'Enter')
  commit(view.control(), '440', 'Enter')
  await waitFor(() => expect(view.source.values?.find(v => v.setting === THICKNESS)?.value).toBe(440))
  await waitFor(() => expect(view.control()).toHaveValue(440))
  await settle()
  expect(view.field().querySelector('[data-part="refusal"]')?.textContent ?? '').toBe('')
  expect(view.fake.changeSets()).toHaveLength(1) // the refused write never reached the store
})
test('Order: a value refused on the field while a write is in flight keeps its message after the write is kept', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  commit(view.control(), '420', 'Enter')
  commit(view.control(), '8.5', 'Enter')
  await waitFor(() => expect(view.source.values?.find(v => v.setting === THICKNESS)?.value).toBe(420))
  await settle()
  expect(view.field().querySelector('[data-part="refusal"]')).toHaveTextContent('not a whole number')
})

// Round 3 (review finding task-2012-finding-1): a capsule is one focus stop, so keys.ts sends focus that lands inside
// it back to the capsule unless the element is a stop of its own (keys.ts:242-244). Native mouse and keyboard editing
// needs the editor and Reset to keep the keyboard; fill() missed this because it sets the value without typing.
test.each(['number', 'reset'] as const)('Focus: an enabled %s keeps the keyboard instead of the field capsule', async kind => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 320, { revision: 7 })] })
  const target: HTMLElement = kind === 'number' ? view.control() : view.reset()
  expect(target).toHaveAttribute('data-focus-stop')
  // A mouse press focuses the capsule first (keys.ts pointerdown), then the browser focuses the control; both must
  // leave the keyboard in the control.
  fireEvent.pointerDown(target)
  target.focus()
  expect(document.activeElement).toBe(target)
  target.blur()
  target.focus()
  expect(document.activeElement).toBe(target)
})

test('Focus: Tab from the field reaches its editor', async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 320, { revision: 7 })] })
  view.field().focus()
  fireEvent.keyDown(document.body, { key: 'Tab' })
  expect(document.activeElement).toBe(view.control())
})

// What the app's assertive live region (setting-field.tsx SettingAnnouncer) says: the page's copy, beside the capsules.
const spokenRefusal = (root: ParentNode = document) => root.querySelector<HTMLElement>('[data-setting-announce="refusal"]')!
test.each(['save refusal', 'not a whole number'] as const)('Spoken: a %s reaches the assertive region', async why => {
  const source: FakeStore = { image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] }
  if (why === 'save refusal') source.reply = { apply_change_set: { status: 530,
    body: JSON.stringify({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'Another window changed this setting.' }] }) } }
  const view = await open(source)
  const region = spokenRefusal(view.container)
  expect(region).toHaveAttribute('aria-live', 'assertive')
  expect(region).toHaveAttribute('aria-atomic', 'true')
  expect(spokenRefusal(view.container).nextElementSibling).toHaveAttribute('aria-atomic', 'true')
  commit(view.control(), why === 'save refusal' ? '420' : '8.5', 'Enter')
  const words = why === 'save refusal' ? 'Another window changed this setting.' : 'Not saved: "8.5" is not a whole number.'
  await waitFor(() => expect(region.textContent!.trim()).toContain(words))
  expect(region.textContent!.trim()).toBe(view.field().querySelector('[data-part="refusal"]')!.textContent)
})
test("Spoken: the same refusal said twice changes the region's text, so it is spoken again", async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  const region = spokenRefusal(view.container)
  commit(view.control(), '8.5', 'Enter')
  await waitFor(() => expect(region.textContent!.trim()).toBe('Not saved: "8.5" is not a whole number.'))
  const first = region.textContent
  commit(view.control(), '8.5', 'Enter')
  await waitFor(() => expect(region.textContent).not.toBe(first))
  expect(region.textContent!.trim()).toBe(first!.trim())
  expect(view.fake.changeSets()).toEqual([])
})
test("Spoken: a write that clears the field's refusal clears the region too, keeping its turn", async () => {
  const view = await open({ image: imageFor(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
  const region = spokenRefusal(view.container)
  commit(view.control(), '8.5', 'Enter')
  await waitFor(() => expect(region.textContent!.trim()).toBe('Not saved: "8.5" is not a whole number.'))
  const first = region.textContent
  commit(view.control(), '420', 'Enter')
  await waitFor(() => expect(view.source.values?.find(v => v.setting === THICKNESS)?.value).toBe(420))
  await settle()
  expect(view.field().querySelector('[data-part="refusal"]')?.textContent ?? '').toBe('')
  expect(region.textContent, 'a resolved refusal is not left in the region').toBe('')
  // The turn is kept: the same refusal said again still differs from what the region said before.
  commit(view.control(), '8.5', 'Enter')
  await waitFor(() => expect(region.textContent!.trim()).toBe('Not saved: "8.5" is not a whole number.'))
  expect(region.textContent).not.toBe(first)
})

// Ticket 2224 spec. Expected red: Settings is still disabled with the generic unavailable reason.
// Use compiled setting_field capsules and the existing store transport; no dialog implementation is mocked.
describe('2224 cog opens compiled setting fields', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
  })
  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })
  function cogImage() {
    const image = imageFor()
    for (const [id, capsule] of Object.entries(image.capsules))
      if (capsule.renderer === 'setting_field' && id !== FIELD) delete image.capsules[id]
    return image
  }
  function drawCog(image = cogImage(), pageId = 'cas.pages.home') {
    return render(<ImageView image={image} appId="cas.app" pageId={pageId} />)
  }
  function settings(container: HTMLElement, target = NAV, route = 'right-click') {
    const owner = container.querySelector<HTMLElement>(`[data-capsule-id="${target}"]`)!
    expect(owner, 'the menu belongs to a drawn capsule').not.toBeNull()
    act(() => owner.focus())
    if (route === 'right-click') fireEvent.contextMenu(owner, { button: 2 })
    else fireEvent.keyDown(owner, { key: route === 'Shift+F10' ? 'F10' : 'ContextMenu', shiftKey: route === 'Shift+F10' })
    return within(screen.getAllByRole('menu')[0]).getByRole('menuitem', { name: /^Settings\b/ })
  }
  function panel(container: HTMLElement, target = NAV, route = 'right-click') {
    const action = settings(container, target, route)
    expect(action, 'a compiled shown field enables Settings even without a store').not.toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(action)
    return screen.getByRole('dialog')
  }
  const inPanel = (dialog: HTMLElement, id = FIELD) => dialog.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  const editor = (dialog: HTMLElement) => within(inPanel(dialog)).getByRole('spinbutton', { name: 'Thickness' }) as HTMLInputElement
  const shut = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: /^Close$/ }))
  const description = (element: HTMLElement) => [element.textContent ?? '', ...(element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '')].join(' ')

  test('D3 emitted CAS has a dedicated no-settings text key', () => {
    expect(Object.entries(cas.text['en-GB']).some(([key, entry]) => key !== 'action.unavailable' &&
      entry.text === 'No settings for this capsule')).toBe(true)
  })
  test.each(['right-click', 'Shift+F10', 'ContextMenu'])('D1 %s reaches a field placed on the inactive Settings page', route => {
    const image = cogImage(), view = drawCog(image)
    expect(view.container.querySelector(`[data-capsule-id="${FIELD}"]`)).toBeNull()
    const dialog = panel(view.container, NAV, route)
    expect(inPanel(dialog)).toHaveAttribute('data-renderer', 'setting_field')
    expect(editor(dialog)).toHaveValue(248)
    expect(dialog).toHaveAccessibleName(new RegExp(image.text['en-GB'][image.capsules[NAV].text.title_key].text))
  })
  test.each(['none', 'hidden', 'ancestor hidden', 'other capsule', 'no binding', 'wrong kind', 'malformed', 'unknown setting',
    'setting turned off', 'unknown capsule', 'prefix only', 'not a setting field', 'outside the app'] as const)('D1 D3 %s cannot enable Settings', how => {
    const image = cogImage(), field = image.capsules[FIELD]
    if (how === 'none') delete image.capsules[FIELD]
    if (how === 'hidden') setFixed(field, 'placement.shown', false)
    if (how === 'ancestor hidden') setFixed(image.capsules[PAGE], 'placement.shown', false)
    if (how === 'other capsule') field.family!.binding.key = 'cas.floating/appearance.opacity'
    if (how === 'no binding') delete field.family
    if (how === 'wrong kind') Object.assign(field.family!.binding, { kind: 'port' })
    if (how === 'malformed') field.family!.binding.key = `${NAV}/${THICKNESS}/extra`
    if (how === 'unknown setting') field.family!.binding.key = `${NAV}/not.a.setting`
    if (how === 'setting turned off') image.capsules[NAV].settings[THICKNESS].policy = 'off'
    if (how === 'unknown capsule') field.family!.binding.key = `missing.capsule/${THICKNESS}`
    if (how === 'prefix only') field.family!.binding.key = `${NAV}.other/${THICKNESS}`
    if (how === 'not a setting field') field.renderer = 'text'
    if (how === 'outside the app') delete field.home
    const view = drawCog(image), action = settings(view.container)
    expect(action).toHaveAttribute('aria-disabled', 'true')
    expect(description(action)).toContain('No settings for this capsule')
    expect(description(action)).not.toContain('Not available yet')
    fireEvent.click(action)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.keyDown(action, { key: 'Enter' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  test('D3 the unavailable explanation reads the new text key rather than hard-coded English', () => {
    const image = cogImage(); delete image.capsules[FIELD]
    const key = Object.entries(image.text['en-GB']).find(([, entry]) => entry.text === 'No settings for this capsule')?.[0]
    expect(key, 'the dedicated reason must exist in the emitted text table').toBeDefined()
    image.text['en-GB'][key!].text = 'There are no bound fields here'
    const action = settings(drawCog(image).container)
    expect(description(action)).toContain('There are no bound fields here')
  })
  test('D1 several fields use placement order then capsule id, and no unrelated field is generated', () => {
    const image = cogImage()
    setFixed(image.capsules[FIELD], 'placement.order', 10)
    for (const [id, order] of [['spec.z', 10], ['spec.early', 0], ['spec.a', 10]] as const) {
      const field = structuredClone(image.capsules[FIELD])
      field.declaration.id = id; setFixed(field, 'placement.order', order); image.capsules[id] = field
    }
    const dialog = panel(drawCog(image).container)
    expect([...dialog.querySelectorAll('[data-renderer="setting_field"]')].map(e => e.getAttribute('data-capsule-id')))
      .toEqual(['spec.early', 'spec.a', FIELD, 'spec.z'])
    expect(within(dialog).getAllByRole('spinbutton')).toHaveLength(4)
    const controls = within(dialog).getAllByRole('spinbutton')
    expect(new Set(controls.map(control => control.id)).size).toBe(4)
    for (const control of controls) expect(control).toHaveAccessibleName('Thickness')
  })
  test.each(['missing target', 'another app', 'cycle'] as const)('Edge: a field placed at %s follows app membership', how => {
    const image = cogImage(), field = image.capsules[FIELD]
    if (how === 'missing target') setFixed(field, 'placement.target', 'missing/main')
    if (how === 'another app') {
      image.capsules['spec.other'] = { ...structuredClone(image.capsules['cas.app']),
        declaration: { ...image.capsules['cas.app'].declaration, id: 'spec.other' } }
      setFixed(field, 'placement.target', 'spec.other/contents')
    }
    if (how === 'cycle') {
      for (const [id, parent] of [['spec.first', 'spec.second'], ['spec.second', 'spec.first']]) {
        image.capsules[id] = { ...structuredClone(field), renderer: 'frame', family: undefined,
          declaration: { ...field.declaration, id, type: { id: 'frame', version: 1 } },
          home: { capsule: parent, host: 'children', revision: 1 } }
      }
      setFixed(field, 'placement.target', 'spec.first/children')
    }
    const view = drawCog(image)
    if (how === 'missing target') expect(editor(panel(view.container))).toHaveValue(248)
    else expect(settings(view.container)).toHaveAttribute('aria-disabled', 'true')
  })
  test.each(['control', 'inline'] as const)('Edge: the compiled %s form and explicit padding reach the dialog', form => {
    const image = cogImage()
    setFixed(image.capsules[FIELD], 'placement.display', form)
    setFixed(image.capsules[FIELD], 'layout.padding', 17)
    const field = inPanel(panel(drawCog(image).container))
    expect(field).toHaveAttribute('data-form', form)
    expect(field).toHaveStyle({ padding: '17px' })
    // Issue #659: the control form is the capsule's title and its editor (Edit layout), so the editor is named by the
    // capsule's title there and by the setting's label inline.
    const name = form === 'control' ? field.querySelector('[data-part="label"]')!.textContent! : 'Thickness'
    expect(within(field).getByRole('spinbutton', { name })).toHaveValue(248)
  })
  test('Edge: removing the last field closes the modal and returns focus to its owner', async () => {
    const image = cogImage(), view = drawCog(image)
    panel(view.container)
    const next = structuredClone(image); delete next.capsules[FIELD]
    view.rerender(<ImageView image={next} appId="cas.app" pageId="cas.pages.home" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(view.container.querySelector(`[data-capsule-id="${NAV}"]`))
  })
  test('Edge: an ignored stored value has the same refusal and next-layer control in the dialog', async () => {
    const view = await open({ image: cogImage(), values: [stored(NAV, THICKNESS, 'personal', 7)] })
    const pageMessage = view.field().querySelector('[data-part="refusal"]')?.textContent
    expect(pageMessage).toMatch(/ignored/)
    const dialog = panel(view.container)
    expect(editor(dialog)).toHaveValue(248)
    expect(inPanel(dialog).querySelector('[data-part="refusal"]')?.textContent).toBe(pageMessage)
  })
  test('D1 the title uses the resolved personal name instead of the capsule title', async () => {
    const view = await open({ image: cogImage(), values: [stored(NAV, 'text.name', 'personal', 'My navigation')] })
    expect(panel(view.container)).toHaveAccessibleName(/My navigation/)
  })
  test('D3 a field for an undrawn owner cannot appear from another capsule', () => {
    const image = cogImage(); setFixed(image.capsules[NAV], 'placement.shown', false)
    const view = drawCog(image)
    expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toBeNull()
    const action = settings(view.container, 'cas.app')
    expect(action).toHaveAttribute('aria-disabled', 'true')
    expect(description(action)).toContain('No settings for this capsule')
    fireEvent.click(action); expect(screen.queryByRole('dialog')).toBeNull()
  })
  test.each(['Close', 'Escape'])('D4 focus enters the dialog and returns to its current owner after %s', how => {
    const view = drawCog(), dialog = panel(view.container)
    expect(dialog.contains(document.activeElement)).toBe(true)
    if (how === 'Close') shut(dialog)
    else fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true })) // native Escape's dialog event
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(view.container.querySelector(`[data-capsule-id="${NAV}"]`))
  })
  test('D2 the dialog saves once through the store, redraws navigation and shares the Settings page field', async () => {
    const view = await open({ image: cogImage(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
    const dialog = panel(view.container)
    expect(editor(dialog)).toHaveValue(360)
    expect(inPanel(dialog).querySelector('[data-part="provenance_tag"]')).toHaveTextContent('Yours')
    commit(editor(dialog), '420', 'Enter')
    await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
    personalSet(view.fake.changeSets()[0], NAV, THICKNESS, 420, 7)
    await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '420px' }))
    shut(screen.getByRole('dialog'))
    await waitFor(() => expect(view.control()).toHaveValue(420))
    expect(document.activeElement, 'Close finds the owner after the save redrew it')
      .toBe(view.container.querySelector(`[data-capsule-id="${NAV}"]`))
  })
  test.each([false, true])('D2 live values redraw an open dialog; preserve a typed draft = %s', async draft => {
    const view = await open({ image: cogImage(), values: [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 })] })
    const dialog = panel(view.container)
    act(() => editor(dialog).focus())
    if (draft) fireEvent.change(editor(dialog), { target: { value: '420' } })
    view.fake.writeValue(stored(NAV, THICKNESS, 'personal', 400, { revision: 9 }))
    await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
    // A draft already equals 420 before the async live read. Observe the kept value arriving before committing it.
    await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '400px' }))
    await waitFor(() => expect(editor(screen.getByRole('dialog'))).toHaveValue(draft ? 420 : 400))
    expect(document.activeElement).toBe(editor(screen.getByRole('dialog')))
    expect(view.fake.changeSets()).toEqual([])
    if (draft) {
      commit(editor(screen.getByRole('dialog')), '420', 'Enter')
      await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
      personalSet(view.fake.changeSets()[0], NAV, THICKNESS, 420, 9)
    }
  })
  test.each(['Reset', 'Reset all'] as const)('D2 %s uses the same personal addresses and revisions as the page', async kind => {
    const values = [stored(NAV, THICKNESS, 'personal', 360, { revision: 7 }),
      stored(NAV, 'text.name', 'personal', 'My nav', { revision: 5 }), stored(NAV, THICKNESS, 'shared', 300),
      stored(NAV, THICKNESS, 'personal', 500, { person: 'someone_else' })]
    const view = await open({ image: cogImage(), values }), dialog = panel(view.container)
    fireEvent.click(within(inPanel(dialog)).getByRole('button', { name: kind === 'Reset' ? /^Reset$/ : /^Reset all \(2\)$/ }))
    await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
    const change = view.fake.changeSets()[0]
    expect(change.set).toEqual([])
    expect(change.reset).toEqual(expect.arrayContaining([{ capsule: NAV, setting: THICKNESS, scope: 'personal', person: PROFILE, revision: 7 }]))
    expect(change.reset).toHaveLength(kind === 'Reset' ? 1 : 2)
    if (kind === 'Reset all') expect(change.reset).toContainEqual({ capsule: NAV, setting: 'text.name', scope: 'personal', person: PROFILE, revision: 5 })
    await waitFor(() => expect(editor(screen.getByRole('dialog'))).toHaveValue(300))
  })
  test.each(['invalid value', 'store refusal'] as const)('D2 %s stays on the dialog field and preserves the drawn value', async why => {
    const source: FakeStore = { image: cogImage(), values: [stored(NAV, THICKNESS, 'personal', 360)] }
    if (why === 'store refusal') source.reply = { apply_change_set: { status: 530,
      body: JSON.stringify({ refusals: [{ code: 'R_REPLACES_REVISION', path: 'settings', message: 'Changed in another window.' }] }) } }
    const view = await open(source), dialog = panel(view.container)
    commit(editor(dialog), why === 'invalid value' ? '7' : '420', 'Enter')
    await waitFor(() => expect(inPanel(screen.getByRole('dialog')).querySelector('[data-part="refusal"]')).toHaveTextContent(/\S/))
    if (why === 'store refusal') {
      expect(inPanel(screen.getByRole('dialog'))).toHaveTextContent('Changed in another window.')
      expect(editor(screen.getByRole('dialog'))).toHaveValue(360)
    }
    else expect(view.fake.changeSets()).toEqual([])
    expect(source.values![0].value).toBe(360)
    expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '360px' })
  })
  test.each(['no store', 'shared only', 'type lock', 'active override'] as const)('D2 %s keeps Settings available with the page read-only reasons', async why => {
    const image = cogImage(), values = [stored(NAV, THICKNESS, 'personal', 360)]
    if (why === 'shared only') {
      const entry = structuredClone(image.settings!['content.acme.zoom'])
      ;(entry.definition as typeof entry.definition & { scopes: string[] }).scopes = ['shared']
      entry.layers.personal = { closed: 'scope' }
      image.settings!['content.acme.zoom'] = entry
      image.capsules[FIELD].family!.binding.key = `${NAV}/content.acme.zoom`
      values.length = 0
    }
    if (why === 'type lock') {
      const entry = image.capsules[NAV].settings[THICKNESS]; entry.policy = 'locked'
      for (const layer of ['own', 'shared', 'personal', 'global_override'])
        (entry.layers as Record<string, unknown>)[layer] = { closed: 'locked' }
    }
    if (why === 'active override') values.push(stored(NAV, THICKNESS, 'override', 400, { enabled: true }))
    const view = await open({ image, values }, why === 'no store')
    const pageReason = description(view.control()), dialog = panel(view.container)
    const control = inPanel(dialog).querySelector<HTMLElement>('input,select')!
    expect(control).toBeDisabled()
    expect(description(control)).toBe(pageReason)
    expect(within(inPanel(dialog)).getByRole('button', { name: /^Reset$/ })).toBeDisabled()
  })
  test('Spoken: a refused value in the open dialog is spoken by an announcer inside the dialog, which opens empty', async () => {
    const view = await open({ image: cogImage(), values: [stored(NAV, THICKNESS, 'personal', 360)] })
    // A refusal on the page first: the dialog's announcer must not open holding it.
    commit(view.control(), '7', 'Enter')
    await waitFor(() => expect(spokenRefusal(view.container).textContent).toMatch(/\S/))
    const dialog = panel(view.container)
    const inside = dialog.querySelector<HTMLElement>('[data-setting-announce="refusal"]')
    expect(inside, 'the dialog draws its own assertive region').not.toBeNull()
    expect(inside).toHaveAttribute('aria-live', 'assertive')
    expect(inside).toHaveAttribute('aria-atomic', 'true')
    expect(inside!.textContent, 'it opens empty').toBe('')
    expect(dialog.querySelector('[data-setting-announce="added"]')!.textContent).toBe('')
    commit(editor(dialog), '8.5', 'Enter')
    await waitFor(() => expect(inside!.textContent!.trim()).toBe('Not saved: "8.5" is not a whole number.'))
    expect(inside!.textContent!.trim()).toBe(inPanel(dialog).querySelector('[data-part="refusal"]')!.textContent)
    shut(dialog)
    expect(document.querySelectorAll('[data-setting-announce]'), "the dialog's copy unmounts when it closes").toHaveLength(2)
  })
})

// TST-0015: a setting field is placed like any capsule. Its Move offers the Place-in list; choosing another capsule
// saves placement.target as the person's value, the field draws there, and editing it there still saves its setting.
test('Placed: a setting field moved into another capsule draws there and still saves its setting', async () => {
  const source = { image: imageFor(), values: [] as ReturnType<typeof stored>[] }
  const view = await open(source)
  const parentOf = () => view.field().parentElement?.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId
  expect(parentOf()).toBe(PAGE)
  fireEvent.contextMenu(view.field(), { button: 2, clientX: 40, clientY: 30 })
  const menu = screen.getAllByRole('menu')[0]
  const move = within(menu).getAllByRole('menuitem').find(item => item.textContent?.startsWith('Move'))!
  expect(move.getAttribute('aria-disabled')).not.toBe('true')
  fireEvent.click(move)
  const places = screen.getAllByRole('menu').at(-1)!
  fireEvent.click(within(places).getAllByRole('menuitem').find(item => item.textContent === 'Side bar: Body')!)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  personalSet(view.fake.changeSets()[0], FIELD, 'placement.target', `${NAV}/body`, null)
  await act(async () => live.publish(BigInt(view.fake.world.revision), BigInt(view.fake.world.revision)))
  await waitFor(() => expect(parentOf()).toBe(NAV))
  // The live read of revision 4 lands before the edit (an edit sent sooner names revision 3; see PRD/triage.md).
  await settle()
  expect(view.field()).not.toHaveTextContent(/refused|Not saved/)
  // Used in its new place: the edit saves the bound setting and redraws the capsule it names.
  expect(view.control()).toBeEnabled()
  commit(view.control(), '320', 'Enter')
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(2))
  personalSet(view.fake.changeSets()[1], NAV, THICKNESS, 320, null)
  await waitFor(() => expect(view.container.querySelector(`[data-capsule-id="${NAV}"]`)).toHaveStyle({ width: '320px' }))
  expect(parentOf()).toBe(NAV)
  expect(source.values.map(doc => [doc.capsule, doc.setting, doc.value])).toEqual([
    [FIELD, 'placement.target', `${NAV}/body`], [NAV, THICKNESS, 320]])
})
