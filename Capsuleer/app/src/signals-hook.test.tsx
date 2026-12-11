// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025 TST-0029
// Goal 15 (REQ-0044, decision capsule_signals): when the app observes the signals (src/signals.ts useSignals). At most
// once a frame after a commit and, while a renderer signal is on, a resize, a scroll, a change of focus or a change in
// the document's size. A resize, or a person's key, pointer, wheel or touch since the last pass, starts fresh causal
// chains; a commit, scroll or change of focus on its own continues the chain, since a run can cause it (decision
// host_raised_chains). Reset takes new baselines; switching every signal off forgets them; tokens are worked out once
// per token function and again after retokenise; no listener is added while no renderer signal is on. Then the app
// itself, with the bar runtime and the built runtime module: ImageView raises signal.focused when focus moves into a
// capsule that switched it on, and signal.changed when a new image changes the capsule's resolved state.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { ImageView } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { readImage, type AppImage } from './image'
import { useSignals, type Sense, type Status } from './signals'
import { setFixed } from './fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
let module: Uint8Array, compiled: AppImage
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})

const capsule = (on: string[]) => ({
  declaration: { id: 'a', revision: 1, type: { id: 'panel', version: 1 } }, text: { title_key: 'a.title' }, ports: [],
  settings: Object.fromEntries(on.map(name => [`behaviour.signal_${name}`, { policy: 'on', layers: { own: { value: true } } }])),
})
const imageWith = (on: string[]) => ({ capsules: { a: capsule(on) } }) as unknown as AppImage

let frames = new Map<number, FrameRequestCallback>(), next = 0
const flush = () => act(() => { const due = [...frames.values()]; frames = new Map(); for (const frame of due) frame(0) })
beforeEach(() => {
  frames = new Map()
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++next, frame); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function hooked(on: string[], raise = vi.fn((_event: string, _payload: unknown, _fresh?: boolean) => true)) {
  const state = { y: 10, focused: false, token: 'one', status: 'ready' as Status }
  const measure = vi.fn(() => ({ x: 0, y: state.y, width: 100, height: 50 }))
  const token = vi.fn((_id: string) => state.token)
  const sense = (token: Sense['token']): Sense => ({ measure, folded: () => false, inside: () => state.focused, token, status: () => state.status })
  const hook = renderHook(({ image, token }) => useSignals(image, sense(token), raise),
    { initialProps: { image: imageWith(on), token: token as Sense['token'] } })
  flush()
  // A commit of the view with these signals on, and the token function given (the same one unless named).
  const commit = (on: string[], next: Sense['token'] = token) => { hook.rerender({ image: imageWith(on), token: next }); flush() }
  return { hook, raise, state, measure, token, commit }
}
const person = (type: string) => act(() => { window.dispatchEvent(new Event(type)) })

test('a layout pass that moves the capsule raises signal.moved once, continuing the chain', () => {
  const { raise, state, commit } = hooked(['moved'])
  expect(raise).not.toHaveBeenCalled()
  state.y = 20
  commit(['moved'])
  expect(raise.mock.calls).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }, false]])
  commit(['moved'])
  expect(raise).toHaveBeenCalledTimes(1)
})

test('a scroll or change of focus continues the chain; after a person\'s input, or a resize, the pass is fresh', () => {
  const { raise, state } = hooked(['moved', 'focused'])
  const last = () => raise.mock.calls.at(-1)
  // A run that focuses a capsule (a navigate effect), which scrolls it into view: no person input came, so the chain goes on.
  state.y = 30
  act(() => { window.dispatchEvent(new Event('scroll')) })
  flush()
  expect(last()).toEqual(['signal.moved', { capsule: 'a', value: true, signals: { moved: true, focused: false } }, false])
  state.focused = true
  act(() => { document.dispatchEvent(new FocusEvent('focusin')) })
  flush()
  expect(last()).toEqual(['signal.focused', { capsule: 'a', value: true, signals: { moved: true, focused: true } }, false])
  // A person's key, pointer, wheel or touch before the change makes the pass after it fresh, once.
  for (const [type, y] of [['keydown', 10], ['pointerdown', 30], ['wheel', 10], ['touchstart', 30]] as const) {
    person(type)
    state.y = y
    act(() => { window.dispatchEvent(new Event('scroll')) })
    flush()
    expect(last()?.[2], type).toBe(true)
  }
  state.y = 10
  act(() => { window.dispatchEvent(new Event('scroll')) })
  flush()
  expect(last()?.[2], 'the input went with the pass after it').toBe(false)
  state.y = 30
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(last()?.[2]).toBe(true)
  // A scroll inside a scrolling element reaches it too.
  state.y = 10
  const count = raise.mock.calls.length, inner = document.body.appendChild(document.createElement('div'))
  act(() => { inner.dispatchEvent(new Event('scroll')) })
  flush()
  expect(raise.mock.calls.length).toBe(count + 1)
  inner.remove()
})

test('reset takes new baselines at the next observation and raises nothing', () => {
  const { hook, raise, state } = hooked(['moved'])
  state.y = 25
  act(() => hook.result.current.reset('a'))
  flush()
  expect(raise).not.toHaveBeenCalled()
  state.y = 10
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(raise.mock.calls).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }, true]])
  // A reset of a capsule nothing tracks has nothing to forget, so it asks for no pass.
  act(() => hook.result.current.reset('elsewhere'))
  expect(frames.size).toBe(0)
})

test('switching every signal off forgets the baselines, so switching one on again raises nothing at first', () => {
  const { raise, state, commit } = hooked(['moved'])
  state.y = 20
  commit([])
  state.y = 30
  commit(['moved'])
  expect(raise).not.toHaveBeenCalled()
  state.y = 40
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(raise.mock.calls).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }, true]])
})

test('with only the engine signals on nothing is listened for or measured; a commit reads the token and status', () => {
  const listen = vi.spyOn(window, 'addEventListener')
  const { raise, state, measure, token, commit } = hooked(['changed', 'status'])
  expect(listen).not.toHaveBeenCalledWith('scroll', expect.anything(), expect.anything())
  expect(listen).not.toHaveBeenCalledWith('keydown', expect.anything(), expect.anything())
  expect(measure).not.toHaveBeenCalled()
  expect(token).toHaveBeenCalledTimes(1)
  state.status = 'error'
  commit(['changed', 'status'])
  expect(raise.mock.calls).toEqual([['signal.status', { capsule: 'a', value: 'error', signals: { changed: false, status: 'error' } }, false]])
  expect(token, 'the token was worked out once for this token function').toHaveBeenCalledTimes(1)
  listen.mockRestore()
})

test('a new token function, or retokenise, works the token out again; changed flips when it differs', () => {
  const { hook, raise, state, token, commit } = hooked(['changed'])
  state.token = 'two'
  commit(['changed'])
  expect(raise).not.toHaveBeenCalled()
  // retokenise asks again, and the new token differs from the baseline.
  act(() => hook.result.current.retokenise('a'))
  flush()
  expect(token).toHaveBeenCalledTimes(2)
  expect(raise.mock.calls).toEqual([['signal.changed', { capsule: 'a', value: true, signals: { changed: true } }, false]])
  // A new session (a new token function) is asked afresh; the baseline token stays.
  state.token = 'one'
  const other = vi.fn((_id: string) => state.token)
  commit(['changed'], other)
  expect(other).toHaveBeenCalledTimes(1)
  expect(raise.mock.calls[1]).toEqual(['signal.changed', { capsule: 'a', value: false, signals: { changed: false } }, false])
  // Reset takes the token now as the baseline.
  state.token = 'three'
  act(() => { hook.result.current.retokenise('a'); hook.result.current.reset('a') })
  flush()
  expect(raise).toHaveBeenCalledTimes(2)
})

// The app with the bar runtime and the built runtime module, raising through raise and recording what it was given.
function app(first: AppImage) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(module)))
  const raised: string[] = []
  let bar!: BarRuntime
  function Shell({ image }: { image: AppImage }) {
    bar = useBarRuntime(image, 'en-GB')
    const { raise } = bar
    const counted = useMemo(() => raise && ((event: string, payload: { capsule: string; value?: unknown } & Record<string, unknown>,
      fresh?: boolean) => {
      const took = raise(event, payload, fresh)
      raised.push(`${event} ${payload.capsule} ${String(payload.value)} ${String(fresh)} ${String(took)}`)
      return took
    }), [raise])
    return <ImageView image={image} barRuntime={{ ...bar, raise: counted }} />
  }
  const view = render(<Shell image={first} />)
  return { view, raised, bar: () => bar, show: (image: AppImage) => view.rerender(<Shell image={image} />) }
}
const TEXT = 'cas.pages.home.text'
const switched = (on: Record<string, unknown>) => {
  const image = structuredClone(compiled)
  for (const [key, value] of Object.entries(on)) setFixed(image.capsules[TEXT], key, value)
  return image
}

test('the app raises signal.focused when focus moves into a capsule that switched it on, and again when it leaves', async () => {
  const { view, raised, bar } = app(switched({ 'behaviour.signal_focused': true }))
  await waitFor(() => expect(bar().ready).toBe(true))
  flush()
  expect(raised).toEqual([])
  const surface = view.container.querySelector<HTMLElement>(`[data-capsule-id="${TEXT}"]`)!
  const inside = surface.appendChild(document.createElement('button'))
  // A person tabs in: fresh.
  person('keydown')
  act(() => inside.focus())
  flush()
  expect(raised).toEqual([`signal.focused ${TEXT} true true true`])
  // Focus moving outside the capsule with no person input (as a run's navigate does) continues the chain.
  const outside = document.body.appendChild(document.createElement('button'))
  act(() => outside.focus())
  flush()
  expect(raised).toEqual([`signal.focused ${TEXT} true true true`, `signal.focused ${TEXT} false false true`])
  expect(bar().errorFor(TEXT)).toBeUndefined()
  inside.remove()
  outside.remove()
})

test('the app raises signal.changed when a new image changes the capsule\'s resolved state, and not for another capsule\'s', async () => {
  const on = { 'behaviour.signal_changed': true, 'behaviour.signal_status': true }
  const { raised, bar, show } = app(switched(on))
  await waitFor(() => expect(bar().ready).toBe(true))
  flush()
  expect(raised).toEqual([])
  const first = bar().raise
  // Another capsule's setting changes: a new session, the same token for this one.
  const other = switched(on)
  setFixed(other.capsules['cas.floating'], 'appearance.opacity', 60)
  show(other)
  await waitFor(() => expect(bar().raise).not.toBe(first))
  flush()
  expect(raised).toEqual([])
  const second = bar().raise
  show(switched({ ...on, 'appearance.show_title': false }))
  await waitFor(() => expect(bar().raise).not.toBe(second))
  flush()
  expect(raised).toEqual([`signal.changed ${TEXT} true false true`])
})
