// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0036 TST-0020
// Goal 21 (REQ-0036, decision capsule_states): a capsule shows stale, loading and empty as stated, driven by the store's
// state, state.loading_after_ms and state.show_empty, and a capsule with behaviour.signal_status on raises signal.status
// as each state comes and goes. The app is drawn from the CAS image with the bar runtime and the built runtime module.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { ImageView } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { capsuleState, isEmpty, useOverdue, type StoreState } from './capsule-state'
import { givenImage, readImage, type AppImage } from './image'
import { setFixed } from './fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
let module: Uint8Array, compiled: AppImage
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
let frames = new Map<number, FrameRequestCallback>(), next = 0
const flush = () => act(() => { const due = [...frames.values()]; frames = new Map(); for (const frame of due) frame(0) })
beforeEach(() => {
  frames = new Map()
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++next, frame); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const TEXT = 'cas.pages.home.text', ROOMS = 'rooms.main'
// The app with the bar runtime, drawing from a store in the state given, recording each signal raised.
function app(image: AppImage, storeState: StoreState | undefined, view: { pageId?: string; appId?: string } = {}) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(module)))
  const raised: string[] = []
  let bar!: BarRuntime
  function Shell({ storeState }: { storeState?: StoreState }) {
    bar = useBarRuntime(image, 'en-GB')
    const { raise } = bar
    const counted = useMemo(() => raise && ((event: string, payload: { capsule: string; value?: unknown } & Record<string, unknown>,
      fresh?: boolean) => { const took = raise(event, payload, fresh); raised.push(`${event} ${payload.capsule} ${String(payload.value)}`); return took }), [raise])
    return <ImageView image={image} barRuntime={{ ...bar, raise: counted }} storeState={storeState} {...view} />
  }
  const drawn = render(<Shell storeState={storeState} />)
  const surface = (id: string) => drawn.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  const word = (id: string) => surface(id).querySelector(':scope > .capsule-heading > .capsule-state')?.textContent
  return { drawn, raised, bar: () => bar, surface, word, show: (next?: StoreState) => drawn.rerender(<Shell storeState={next} />) }
}

test('a capsule is in one state at a time: error, then stale, loading, empty and ready', () => {
  expect(capsuleState({ error: true, stale: true, loading: true, empty: true })).toBe('error')
  expect(capsuleState({ error: false, stale: true, loading: true, empty: true })).toBe('stale')
  expect(capsuleState({ error: false, stale: false, loading: true, empty: true })).toBe('loading')
  expect(capsuleState({ error: false, stale: false, loading: false, empty: true })).toBe('empty')
  expect(capsuleState({ error: false, stale: false, loading: false, empty: false })).toBe('ready')
})

test('a read is still seen overdue when its timer fires before the deadline', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { result } = renderHook(() => useOverdue(1000, 300))
    expect(result.current).toBe(false)
    // The timer fires on time by its own clock, while performance.now still reads a millisecond short.
    now = 1299
    act(() => { vi.advanceTimersByTime(300) })
    expect(result.current).toBe(false)
    now = 1300
    act(() => { vi.advanceTimersByTime(1) })
    expect(result.current).toBe(true)
  } finally { vi.useRealTimers(); vi.restoreAllMocks() }
})

test('a table, chart, menu or logic graph with nothing to show is empty; a text capsule never is', () => {
  const { capsules } = compiled
  expect(isEmpty(compiled, capsules[ROOMS], 0)).toBe(true)
  expect(isEmpty(compiled, capsules[ROOMS], 1)).toBe(false)
  expect(isEmpty(compiled, capsules['acme.heatmap.main'], 0)).toBe(true)
  // A menu capsule draws the items of its own content.menu.items.
  const menu = structuredClone(capsules['menus.default'])
  expect(isEmpty(compiled, menu, 0)).toBe(true)
  setFixed(menu, 'content.menu.items', { items: [{ kind: 'action', label_key: 'cas.trace.show' }] })
  expect(isEmpty(compiled, menu, 0)).toBe(false)
  setFixed(menu, 'content.menu.items', { items: [{ kind: 'separator' }] })
  expect(isEmpty(compiled, menu, 0)).toBe(true)
  expect(isEmpty(compiled, capsules[TEXT], 0)).toBe(false)
  expect(isEmpty(compiled, capsules['cas.dock.notes'], 0)).toBe(false)
  expect(isEmpty(compiled, capsules['cas.pages.home'], 0)).toBe(false)
})

test('every capsule drawn from a stale store is marked stale in words, and the mark goes when the store is back', async () => {
  const { bar, surface, word, show } = app(compiled, { stale: true }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  expect(surface(TEXT).dataset.capsuleState).toBe('stale')
  expect(surface('cas.app').dataset.capsuleState).toBe('stale')
  expect(word(TEXT)).toBe('Stale')
  expect(surface(TEXT).getAttribute('aria-busy')).toBeNull()
  // The word describes the capsule, for someone moving to it by Tab.
  expect(document.getElementById(surface(TEXT).getAttribute('aria-describedby')!)?.textContent).toBe('Stale')
  // A capsule whose form or renderer draws no word names none, rather than an id that isn't on the page.
  const stale = [...document.querySelectorAll<HTMLElement>('[data-capsule-state="stale"]')]
  const named = stale.filter(element => element.hasAttribute('aria-describedby'))
  for (const element of named) expect(document.getElementById(element.getAttribute('aria-describedby')!)?.textContent).toBe('Stale')
  expect(named.length).toBeGreaterThan(0)
  expect(named.length).toBeLessThan(stale.length)
  show({ stale: false })
  expect(surface(TEXT).dataset.capsuleState).toBeUndefined()
  expect(word(TEXT)).toBeUndefined()
  expect(surface(TEXT).getAttribute('aria-describedby')).toBeNull()
  // A static image (no store) is never stale.
  show(undefined)
  expect(surface(TEXT).dataset.capsuleState).toBeUndefined()
})

test('the state words come from the frame\'s text table, and an image without the keys keeps the English', async () => {
  const image = structuredClone(compiled)
  image.text['en-GB']['cas.state.stale'] = { text: 'Out of date' }
  const { bar, word } = app(image, { stale: true }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  expect(word(TEXT)).toBe('Out of date')
  cleanup()
  const older = structuredClone(compiled)
  delete older.text['en-GB']['cas.state.stale']
  const second = app(older, { stale: true }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(second.bar().ready).toBe(true))
  expect(second.word(TEXT)).toBe('Stale')
})

test('a read shows loading only once it has lasted longer than the capsule\'s state.loading_after_ms', async () => {
  const image = structuredClone(compiled)
  setFixed(image.capsules['cas.pages.home'], 'state.loading_after_ms', 10000)
  const { bar, surface, word, show } = app(image, { stale: false }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  show({ stale: false, reading: performance.now() })
  // Quicker than the default 300 ms nothing is marked.
  expect(surface(TEXT).dataset.capsuleState).toBeUndefined()
  await waitFor(() => expect(surface(TEXT).dataset.capsuleState).toBe('loading'), { timeout: 3000 })
  expect(word(TEXT)).toBe('Loading')
  expect(document.getElementById(surface(TEXT).getAttribute('aria-describedby')!)?.textContent).toBe('Loading')
  expect(surface(TEXT).getAttribute('aria-busy')).toBe('true')
  // The page waits ten seconds before it shows loading.
  expect(surface('cas.pages.home').dataset.capsuleState).toBeUndefined()
  // Stale comes before loading.
  show({ stale: true, reading: performance.now() - 1000 })
  expect(surface(TEXT).dataset.capsuleState).toBe('stale')
  show({ stale: false })
  expect(surface(TEXT).dataset.capsuleState).toBeUndefined()
  expect(surface(TEXT).getAttribute('aria-busy')).toBeNull()
})

// The CAS image with the rooms table, which holds no rows or children, placed on the home page beside its text.
async function withTable(change?: (image: AppImage) => void) {
  const given = structuredClone(givenImage(compiled)) as AppImage & { capsules: Record<string, { home?: unknown }> }
  given.capsules[ROOMS].home = structuredClone(given.capsules[TEXT].home)
  const image = await readImage(given)
  change?.(image)
  return image
}

test('an empty table says so in its body while state.show_empty is on, and stays empty without the words when it is off', async () => {
  const { bar, surface } = app(await withTable(), undefined, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  expect(surface(ROOMS).dataset.capsuleState).toBe('empty')
  expect(surface(ROOMS).querySelector('.capsule-empty')?.textContent).toBe('Nothing here yet')
  expect(surface(TEXT).dataset.capsuleState).toBeUndefined()
  cleanup()
  const quiet = await withTable(image => setFixed(image.capsules[ROOMS], 'state.show_empty', false))
  const second = app(quiet, undefined, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(second.bar().ready).toBe(true))
  expect(second.surface(ROOMS).dataset.capsuleState).toBe('empty')
  expect(second.surface(ROOMS).querySelector('.capsule-empty')).toBeNull()
})

test('a capsule with behaviour.signal_status on raises signal.status as stale and loading come and go', async () => {
  const image = structuredClone(compiled)
  setFixed(image.capsules[TEXT], 'behaviour.signal_status', true)
  const { bar, raised, show } = app(image, { stale: false }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  flush()
  expect(raised).toEqual([])
  show({ stale: true })
  flush()
  expect(raised).toEqual([`signal.status ${TEXT} stale`])
  show({ stale: false })
  flush()
  expect(raised).toEqual([`signal.status ${TEXT} stale`, `signal.status ${TEXT} ready`])
  // A read that becomes overdue between commits of the view is still seen.
  show({ stale: false, reading: performance.now() })
  flush()
  expect(raised).toHaveLength(2)
  await waitFor(() => { flush(); expect(raised).toEqual([`signal.status ${TEXT} stale`, `signal.status ${TEXT} ready`, `signal.status ${TEXT} loading`]) },
    { timeout: 3000 })
  // The read ends: ready again.
  show({ stale: false })
  flush()
  expect(raised.at(-1)).toBe(`signal.status ${TEXT} ready`)
  expect(raised).toHaveLength(4)
})

test('a bar, whose frame says whether it is open, raises its capsule state as its status, never open or closed', async () => {
  const image = structuredClone(compiled)
  setFixed(image.capsules['cas.header'], 'behaviour.signal_status', true)
  const { bar, raised, show, surface } = app(image, { stale: false }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  flush()
  show({ stale: true })
  flush()
  expect(surface('cas.header').dataset.capsuleState).toBe('stale')
  show({ stale: false })
  flush()
  expect(raised).toEqual(['signal.status cas.header stale', 'signal.status cas.header ready'])
})

test('an empty table raises signal.status empty when it comes back from stale', async () => {
  const image = await withTable(image => setFixed(image.capsules[ROOMS], 'behaviour.signal_status', true))
  const { bar, raised, show } = app(image, { stale: false }, { pageId: 'cas.pages.home' })
  await waitFor(() => expect(bar().ready).toBe(true))
  flush()
  show({ stale: true })
  flush()
  expect(raised).toEqual([`signal.status ${ROOMS} stale`])
  show({ stale: false })
  flush()
  expect(raised).toEqual([`signal.status ${ROOMS} stale`, `signal.status ${ROOMS} empty`])
})
