// trace: BRN-0026 REQ-0047 REQ-0048 ARC-0022 TST-0033
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// Goal 25d (REQ-0048): a command's preview stays in its worldline. While the shell draws what saving the text would give,
// the signals and layout boxes that drawing would raise never reach the live session; Escape leaves the live session
// exactly as it was, and once the command is saved the live session is told about the world as saved. Nor does a capsule
// only the preview draws start its machines in the live session.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { ImageView } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import type { FoldStore } from './fold'
import { readImage, type AppImage } from './image'
import { loadStoredValues, withStoredValues } from './store'
import { machineStub } from './fixtures/machines'
import { setFixed } from './fixtures/compiled'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const TEXT = 'cas.pages.home.text', address = { store: STORE, db: DB, profile: PROFILE }
let module: Uint8Array, compiled: AppImage
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const frames = async () => { for (let i = 0; i < 3; i += 1) await act(() => new Promise(resolve => requestAnimationFrame(resolve))) }

test('a preview raises no signal or layout box into the live session; Escape leaves it as it was and a save tells it', async () => {
  // The live world has the home page's text spatial and watching whether it moved.
  const fake = fakeStore({ image: structuredClone(cas), revision: 3, values: [stored(TEXT, 'behaviour.spatial', 'personal', true),
    stored(TEXT, 'behaviour.signal_moved', 'personal', true)] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  // jsdom lays nothing out: every element has one client box, as wide as `width` says, so a test can move the drawing.
  let width = 200
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [new DOMRect(0, 0, width, 40)] as unknown as DOMRectList)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 40))
  const raised: string[] = []
  const bar: BarRuntime = { ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw() {}, isOpen: () => true, setOpen() {},
    errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {},
    ...machineStub(), token: () => undefined,
    raise: (event, payload) => { raised.push(`${event} ${payload.capsule}`); return true } }
  const storeAt = async (revision: number): Promise<FoldStore> =>
    ({ address, revision, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) })
  let store = await storeAt(3)
  const shell = () => <ImageView image={withStoredValues(compiled, [...store.values ?? []], PROFILE).image} compiled={compiled} store={store}
    barRuntime={bar} />
  const view = render(shell())
  const input = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  await waitFor(async () => { await frames(); expect(raised).toEqual([`layout.box ${TEXT}`]) })
  raised.length = 0
  // While text previews, the shell draws the capsule moved (here the drawing's width), yet the live session is told
  // neither its new box nor that it moved, after a pass or a resize.
  const command = `${TEXT} set setting behaviour.signal_visible value true`
  type(' '); type('')
  await waitFor(() => { type(command); expect(status()).toContain('Preview') })
  width = 120
  await frames()
  fireEvent(window, new Event('resize'))
  await frames()
  expect(raised).toEqual([])
  // Escape clears the text; the world as saved is drawn where it was, which the live session already knows.
  fireEvent.keyDown(input, { key: 'Escape' })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).toHaveValue('')
  width = 200
  await frames()
  fireEvent(window, new Event('resize'))
  await frames()
  expect(raised).toEqual([])
  // Saved, the world as saved draws the capsule moved: the live session is told its box and that it moved, once each.
  type(command)
  await waitFor(() => expect(status()).toContain('Preview'))
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  store = await storeAt(4)
  width = 120
  view.rerender(shell())
  await waitFor(async () => { await frames(); expect([...raised].sort()).toEqual([`layout.box ${TEXT}`, `signal.moved ${TEXT}`]) })
})

test('an input used while a preview shows sends nothing to the live session; with the preview cleared it does', async () => {
  const fake = fakeStore({ image: structuredClone(cas), revision: 3 })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const entered: string[] = []
  const bar: BarRuntime = { ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw() {}, isOpen: () => true, setOpen() {},
    errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {},
    ...machineStub(), token: () => undefined, raise: () => true,
    enter: (id, value) => { entered.push(`${id} ${String(value)}`); return undefined } }
  const store: FoldStore = { address, revision: 3, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) }
  const view = render(<ImageView image={withStoredValues(compiled, [...store.values ?? []], PROFILE).image} compiled={compiled} store={store}
    barRuntime={bar} pageId="cas.pages.tally" />)
  const command = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => command.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const group = () => within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.tally.add.group"]')!).getByRole('textbox')
  const send = (text: string) => { fireEvent.change(group(), { target: { value: text } }); fireEvent.keyDown(group(), { key: 'Enter' }) }
  fireEvent.change(command, { target: { value: ' ' } }); fireEvent.change(command, { target: { value: '' } })
  await waitFor(() => {
    fireEvent.change(command, { target: { value: `${TEXT} set setting behaviour.signal_visible value true` } })
    expect(status()).toContain('Preview')
  })
  send('4')
  expect(entered).toEqual([])
  fireEvent.keyDown(command, { key: 'Escape' })
  fireEvent.keyDown(command, { key: 'Escape' })
  await waitFor(() => expect(command).toHaveValue(''))
  send('4')
  expect(entered).toEqual(['cas.pages.tally.add.group 4'])
})

test('a button pressed or a switch flipped while a preview shows reaches nothing live; with the preview cleared it does', async () => {
  const fake = fakeStore({ image: structuredClone(cas), revision: 3 })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const acted: string[] = []
  const bar: BarRuntime = { ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw() {}, isOpen: () => true, setOpen() {},
    errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {},
    ...machineStub(), token: () => undefined, raise: () => true,
    press: id => { acted.push(`press ${id}`); return true },
    setVariable: (id, value) => { acted.push(`set ${id} ${String(value)}`); return undefined } }
  const store: FoldStore = { address, revision: 3, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) }
  const view = render(<ImageView image={withStoredValues(compiled, [...store.values ?? []], PROFILE).image} compiled={compiled} store={store}
    barRuntime={bar} pageId="cas.pages.tally" />)
  const command = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => command.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const act = () => {
    fireEvent.click(within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.tally.check_in"]')!).getByRole('button', { name: 'Check one in' }))
    fireEvent.click(within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.pages.tally.open"]')!).getByRole('switch'))
  }
  fireEvent.change(command, { target: { value: ' ' } }); fireEvent.change(command, { target: { value: '' } })
  await waitFor(() => {
    fireEvent.change(command, { target: { value: `${TEXT} set setting behaviour.signal_visible value true` } })
    expect(status()).toContain('Preview')
  })
  act()
  expect(acted).toEqual([])
  fireEvent.keyDown(command, { key: 'Escape' })
  fireEvent.keyDown(command, { key: 'Escape' })
  await waitFor(() => expect(command).toHaveValue(''))
  act()
  expect(acted.map(line => line.split(' ')[0])).toEqual(['press', 'set'])
})

test('a capsule only the preview draws starts no machine in the live session; once saved it does', async () => {
  // The live world has the home page's text hidden.
  const fake = fakeStore({ image: structuredClone(cas), revision: 3, values: [stored(TEXT, 'placement.shown', 'personal', false)] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const drawn: string[] = []
  const bar: BarRuntime = { ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw: id => { drawn.push(id) },
    isOpen: () => true, setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false,
    menuEntry() {}, ...machineStub() }
  const storeAt = async (revision: number): Promise<FoldStore> =>
    ({ address, revision, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) })
  let store = await storeAt(3)
  const shell = () => <ImageView image={withStoredValues(compiled, [...store.values ?? []], PROFILE).image} compiled={compiled} store={store}
    barRuntime={bar} />
  const view = render(shell())
  const shown = () => view.container.querySelector(`[data-capsule-id="${TEXT}"]`)
  const input = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  await frames()
  expect(shown()).toBeNull()
  expect(drawn).not.toContain(TEXT)
  // The preview draws it; the live session is not asked to start its machines.
  const command = `${TEXT} set setting placement.shown value true`
  type(' '); type('')
  await waitFor(() => { type(command); expect(status()).toContain('Preview') })
  await waitFor(() => expect(shown()).not.toBeNull())
  await frames()
  expect(drawn).not.toContain(TEXT)
  // Escape: it is gone again, and was never started.
  fireEvent.keyDown(input, { key: 'Escape' })
  if ((input as HTMLInputElement).value) fireEvent.keyDown(input, { key: 'Escape' })
  await waitFor(() => expect(shown()).toBeNull())
  await frames()
  expect(drawn).not.toContain(TEXT)
  // Saved, the world as saved draws it, through the live session.
  type(command)
  await waitFor(() => expect(status()).toContain('Preview'))
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  store = await storeAt(4)
  view.rerender(shell())
  await waitFor(() => expect(drawn).toContain(TEXT))
})

test('a program only the preview draws is never read, watched or stepped through the live session', async () => {
  // The status-line example's panel, placed in the app with a status output from its own program; the live world hides it.
  const PANEL = 'statusline.panel.main'
  const source = structuredClone(cas) as unknown as AppImage
  source.capsules[PANEL].home = { capsule: 'cas.app', host: 'contents', revision: source.capsules['cas.app'].declaration.revision }
  setFixed(source.capsules[PANEL], 'placement.target', 'home'); setFixed(source.capsules[PANEL], 'placement.order', 90)
  const placed = await readImage(source)
  const fake = fakeStore({ image: structuredClone(source), revision: 3, values: [stored(PANEL, 'placement.shown', 'personal', false)] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const read: string[] = []
  const bar: BarRuntime = { ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw() {}, isOpen: () => true,
    setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, menuEntry() {},
    ...machineStub(),
    status: program => { read.push(`status ${program}`); return 'Ready' },
    count: program => { read.push(`count ${program}`); return undefined },
    watch: program => { read.push(`watch ${program}`); return () => {} },
    stamp: program => { read.push(`stamp ${program}`); return 0 } }
  const storeAt = async (revision: number): Promise<FoldStore> =>
    ({ address, revision, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) })
  let store = await storeAt(3)
  const shell = () => <ImageView image={withStoredValues(placed, [...store.values ?? []], PROFILE).image} compiled={placed} store={store}
    barRuntime={bar} />
  const view = render(shell())
  const shown = () => view.container.querySelector(`[data-capsule-id="${PANEL}"]`)
  const input = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  await frames()
  expect(shown()).toBeNull()
  // The preview draws the panel, but its program is not evaluated in the live session for a status line or count, nor
  // watched, so no step timer starts for it there.
  const command = `${PANEL} set setting placement.shown value true`
  type(' '); type('')
  await waitFor(() => { type(command); expect(status()).toContain('Preview') })
  await waitFor(() => expect(shown()).not.toBeNull())
  await frames()
  expect(read.filter(call => call.endsWith(PANEL))).toEqual([])
  fireEvent.keyDown(input, { key: 'Escape' })
  if ((input as HTMLInputElement).value) fireEvent.keyDown(input, { key: 'Escape' })
  await waitFor(() => expect(shown()).toBeNull())
  await frames()
  expect(read.filter(call => call.endsWith(PANEL))).toEqual([])
  // Saved, the world as saved draws the panel, and its status is read through the live session.
  type(command)
  await waitFor(() => expect(status()).toContain('Preview'))
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(fake.changeSets()).toHaveLength(1))
  store = await storeAt(4)
  view.rerender(shell())
  await waitFor(() => expect(read).toContain(`status ${PANEL}`))
})

test('a capsule the live world draws keeps its status line and watch while a preview shows', async () => {
  // The status-line example's panel, placed in the app and drawn live, its status read from its own program.
  const PANEL = 'statusline.panel.main'
  const source = structuredClone(cas) as unknown as AppImage
  source.capsules[PANEL].home = { capsule: 'cas.app', host: 'contents', revision: source.capsules['cas.app'].declaration.revision }
  setFixed(source.capsules[PANEL], 'placement.target', 'home'); setFixed(source.capsules[PANEL], 'placement.order', 90)
  const placed = await readImage(source)
  const fake = fakeStore({ image: structuredClone(source), revision: 3, values: [] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const read: string[] = []
  let version = 0
  const runtime = (): BarRuntime => ({ ready: true, hasBindings: false, has: id => id === 'cas.bar.bottom', draw() {},
    isOpen: () => true, setOpen() {}, errorFor: () => undefined, popOut: () => undefined, floating: () => false,
    hasPopOut: () => false, menuEntry() {}, ...machineStub(),
    status: program => { read.push(`status ${program}`); return `Ready ${version}` },
    count: () => undefined, watch, stamp: () => version })
  const watch = (program: string) => { read.push(`watch ${program}`); return () => {} }
  let bar = runtime()
  const store: FoldStore = { address, revision: 3, rows: [], values: await loadStoredValues(address, fake.fetch),
    refresh: vi.fn(async () => undefined) }
  const shell = () => <ImageView image={withStoredValues(placed, [...store.values ?? []], PROFILE).image} compiled={placed} store={store}
    barRuntime={bar} />
  const view = render(shell())
  const line = () => view.container.querySelector(`[data-capsule-id="${PANEL}"] [data-part="status_line"]`)?.textContent
  const input = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  await waitFor(() => expect(line()).toBe('Ready 0'))
  // While another capsule's change previews, the panel's status is still read through the live session.
  type(' '); type('')
  await waitFor(() => { type(`${TEXT} set setting placement.shown value false`); expect(status()).toContain('Preview') })
  read.length = 0
  // A runtime redraw during the preview, as a timed program's step brings, keeps it read and drawn.
  version = 1; bar = runtime()
  view.rerender(shell())
  await waitFor(() => expect(line()).toBe('Ready 1'))
  expect(read).toContain(`status ${PANEL}`)
  // Watching keeps the runtime's own function, so the redraw subscribed the panel again for nothing.
  expect(read).not.toContain(`watch ${PANEL}`)
})

// TST-0033: clearing the text leaves every token and the live session as they were. The bar runtime here is the real one
// on the built module, so its tokens are the live session's, worked out against the stored values.
test('a preview that changes a capsule\'s state, once cleared, leaves every token and the live session as they were', async () => {
  const fake = fakeStore({ image: structuredClone(cas), revision: 3, values: [stored(TEXT, 'behaviour.signal_changed', 'personal', true)] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const store: FoldStore = { address, revision: 3, rows: [], values: await loadStoredValues(address, fake.fetch), refresh: vi.fn(async () => undefined) }
  const image = withStoredValues(compiled, [...store.values ?? []], PROFILE).image
  const raised: string[] = []
  let bar!: BarRuntime
  function Shell() {
    bar = useBarRuntime(image, 'en-GB', compiled, store)
    const { raise } = bar
    const counted = useMemo(() => raise && ((event: string, payload: { capsule: string } & Record<string, unknown>, fresh?: boolean) => {
      raised.push(`${event} ${payload.capsule}`); return raise(event, payload, fresh) }), [raise])
    return <ImageView image={image} compiled={compiled} store={store} barRuntime={{ ...bar, raise: counted }} />
  }
  const view = render(<Shell />)
  await waitFor(() => expect(bar.ready).toBe(true))
  await waitFor(() => expect(bar.token?.(TEXT)).toBeDefined())
  // The bottom bar, where the command line lives, starts closed; the person opens it.
  act(() => bar.setOpen('cas.bar.bottom', true))
  await waitFor(() => expect(view.container.querySelector('[data-capsule-id="cas.bar.bottom.command"]')).not.toBeNull())
  const ids = Object.keys(compiled.capsules)
  const tokens = () => Object.fromEntries(ids.map(id => [id, bar.token?.(id)]))
  const before = tokens(), session = bar.raise, token = bar.token
  // What the preview would save changes the text capsule's resolved state, which gives it a new token once saved
  // (signals-hook.test.tsx, 'the app raises signal.changed when a new image changes the capsule's resolved state').
  const input = within(view.container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom.command"]')!).getByRole('combobox')
  const status = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  type(' '); type('')
  await waitFor(() => { type(`${TEXT} set setting appearance.show_title value false`); expect(status()).toContain('Preview') })
  await frames()
  const heading = () => view.container.querySelector<HTMLElement>(`[data-capsule-id="${TEXT}"] > header.capsule-heading`)!
  expect(heading().hidden, 'the preview draws the title hidden').toBe(true)
  expect(tokens(), 'the live session keeps its tokens while the preview draws').toEqual(before)
  // Cleared by deleting the text, then by Escape: the tokens, the session and its token function are the ones before.
  type('')
  await frames()
  expect(tokens()).toEqual(before)
  type(`${TEXT} set setting appearance.show_title value false`)
  await waitFor(() => expect(status()).toContain('Preview'))
  fireEvent.keyDown(input, { key: 'Escape' }); fireEvent.keyDown(input, { key: 'Escape' })
  expect(input).toHaveValue('')
  await frames()
  expect(tokens()).toEqual(before)
  expect(bar.raise).toBe(session)
  expect(bar.token).toBe(token)
  expect(raised.filter(event => event.startsWith('signal.changed'))).toEqual([])
  expect(fake.changeSets()).toEqual([])
  expect(heading().hidden, 'the title draws again').toBe(false)
})
