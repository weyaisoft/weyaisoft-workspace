// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 ARC-0021 IMP-0025 TST-0029
// Goal 15 (REQ-0044, decision capsule_signals): when the renderer observes its signals (src/signals.ts useRendererSignals).
// At most once a frame after a layout pass, a resize, a scroll, a change of focus or a change in the document's size;
// a resize, scroll or change of focus starts fresh causal chains and a layout pass doesn't (decision host_raised_chains);
// reset takes new baselines; nothing runs while no capsule has a renderer signal on. Then the app itself: ImageView with
// the bar runtime and the built runtime module raises signal.focused when focus moves into a capsule that switched it on.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { ImageView } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { readImage, type AppImage } from './image'
import { useRendererSignals } from './signals'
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
  const state = { y: 10, focused: false }
  const hook = renderHook(({ image }) => useRendererSignals(image, () => ({ x: 0, y: state.y, width: 100, height: 50 }),
    () => false, () => state.focused, raise), { initialProps: { image: imageWith(on) } })
  flush()
  return { hook, raise, state }
}

test('a layout pass that moves the capsule raises signal.moved once, continuing the chain', () => {
  const { hook, raise, state } = hooked(['moved'])
  expect(raise).not.toHaveBeenCalled()
  state.y = 20
  hook.rerender({ image: imageWith(['moved']) })
  flush()
  expect(raise.mock.calls).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }, false]])
  hook.rerender({ image: imageWith(['moved']) })
  flush()
  expect(raise).toHaveBeenCalledTimes(1)
})

test('a scroll, a resize or a change of focus is a fresh input', () => {
  const { raise, state } = hooked(['moved', 'focused'])
  state.y = 30
  act(() => { window.dispatchEvent(new Event('scroll')) })
  flush()
  expect(raise.mock.calls[0]).toEqual(['signal.moved', { capsule: 'a', value: true, signals: { moved: true, focused: false } }, true])
  state.focused = true
  act(() => { document.dispatchEvent(new FocusEvent('focusin')) })
  flush()
  expect(raise.mock.calls[1]).toEqual(['signal.focused', { capsule: 'a', value: true, signals: { moved: true, focused: true } }, true])
  state.y = 10
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(raise.mock.calls[2]).toEqual(['signal.moved', { capsule: 'a', value: false, signals: { moved: false, focused: true } }, true])
  // A scroll inside a scrolling element reaches it too.
  state.y = 40
  const inner = document.body.appendChild(document.createElement('div'))
  act(() => { inner.dispatchEvent(new Event('scroll')) })
  flush()
  expect(raise.mock.calls[3]?.[2]).toBe(true)
  inner.remove()
})

test('reset takes new baselines at the next observation and raises nothing', () => {
  const { hook, raise, state } = hooked(['moved'])
  state.y = 25
  act(() => hook.result.current('a'))
  flush()
  expect(raise).not.toHaveBeenCalled()
  state.y = 10
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(raise.mock.calls).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }, true]])
})

test('nothing is observed or listened for while no capsule has a renderer signal on', () => {
  const listen = vi.spyOn(window, 'addEventListener')
  const { raise, state } = hooked(['changed', 'status'])
  expect(listen).not.toHaveBeenCalledWith('scroll', expect.anything(), expect.anything())
  expect(frames.size).toBe(0)
  state.y = 99
  act(() => { window.dispatchEvent(new Event('resize')) })
  flush()
  expect(raise).not.toHaveBeenCalled()
  listen.mockRestore()
})

test('the app raises signal.focused when focus moves into a capsule that switched it on, and again when it leaves', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(module)))
  const TEXT = 'cas.pages.home.text', image = structuredClone(compiled), raised: string[] = []
  setFixed(image.capsules[TEXT], 'behaviour.signal_focused', true)
  let bar!: BarRuntime
  function Shell() {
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
  const view = render(<Shell />)
  await waitFor(() => expect(bar.ready).toBe(true))
  flush()
  expect(raised).toEqual([])
  const surface = view.container.querySelector<HTMLElement>(`[data-capsule-id="${TEXT}"]`)!
  const inside = surface.appendChild(document.createElement('button'))
  act(() => inside.focus())
  flush()
  expect(raised).toEqual([`signal.focused ${TEXT} true true true`])
  // Focus moving outside the capsule (to a control elsewhere on the page) flips it back.
  const outside = document.body.appendChild(document.createElement('button'))
  act(() => outside.focus())
  flush()
  expect(raised).toEqual([`signal.focused ${TEXT} true true true`, `signal.focused ${TEXT} false true true`])
  expect(bar.errorFor(TEXT)).toBeUndefined()
  inside.remove()
  outside.remove()
})
