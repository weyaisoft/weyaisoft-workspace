// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0038 BRN-0039 REQ-0043 ARC-0020 IMP-0024 TST-0028
// Goal 14 (REQ-0043, ARC-0020): when the renderer raises layout.box (src/spatial.ts useLayoutBoxes). Once after a layout
// pass and again after a resize that changes a payload, never for an unchanged one (a redraw of the bar runtime
// included), nothing while no capsule is spatial, and afresh for a new session; a window resize's pass starts fresh
// causal chains and a change in the document's size doesn't (decision host_raised_chains). Then the app itself:
// ImageView with the bar runtime and the built runtime module raises it for a drawn spatial capsule.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { ImageView, type CapsuleBox } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { readImage, type AppImage } from './image'
import { useLayoutBoxes } from './spatial'
import { setFixed } from './fixtures/compiled'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
let module: Uint8Array, compiled: AppImage
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
// Frames run only when the test says, so each pass is counted.
let frames = new Map<number, FrameRequestCallback>(), next = 0
const flush = () => act(() => { const due = [...frames.values()]; frames = new Map(); for (const frame of due) frame(0) })
beforeEach(() => {
  frames = new Map()
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++next, frame); return next })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
})
// A raise of one session, which takes what it is given (false: none open yet).
const taking = (open: boolean) => vi.fn((_event: string, _payload: { capsule: string }, _fresh?: boolean) => open)
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

const TEXT = 'cas.pages.home.text'
const spatial = (on = true) => {
  const image = structuredClone(compiled)
  setFixed(image.capsules[TEXT], 'behaviour.spatial', on)
  return image
}
const box = (width: number): CapsuleBox => ({ id: TEXT, box: { x: 0, y: 0, width, height: 50 }, centre: { x: 0, y: 0 },
  corners: { topLeft: { x: 0, y: 0 }, topRight: { x: 0, y: 0 }, bottomRight: { x: 0, y: 0 }, bottomLeft: { x: 0, y: 0 } } })
function hooked(image: AppImage, raise: (event: string, payload: { capsule: string }) => boolean) {
  return renderHook(({ image, raise, width }) => useLayoutBoxes(image, () => [box(width)], raise),
    { initialProps: { image, raise, width: 300 } })
}
const resize = (width: number) => act(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
})

test('a layout pass raises layout.box once for a spatial capsule; an identical pass raises nothing', () => {
  const raise = taking(true), image = spatial()
  const hook = hooked(image, raise)
  flush()
  expect(raise).toHaveBeenCalledTimes(1)
  expect(raise.mock.calls[0]).toMatchObject(['layout.box', { capsule: TEXT, box: { width: '300', height: '50' } }, false])
  hook.rerender({ image, raise, width: 300 })
  flush()
  expect(raise).toHaveBeenCalledTimes(1)
  // A pass that moves the capsule raises its new box.
  hook.rerender({ image, raise, width: 320 })
  flush()
  expect(raise).toHaveBeenCalledTimes(2)
  expect(raise.mock.calls[1][1]).toMatchObject({ box: { width: '320' } })
})

test('a resize that changes the fractions raises again; one that changes nothing does not', () => {
  const raise = taking(true)
  resize(1440)
  hooked(spatial(), raise)
  flush()
  resize(1440)
  flush()
  expect(raise).toHaveBeenCalledTimes(1)
  resize(375)
  flush()
  expect(raise).toHaveBeenCalledTimes(2)
  expect(raise.mock.calls[1][1]).toMatchObject({ fraction: { width: '0.8' }, screen: { width: '375' } })
})

test("a window resize starts the pass's chains fresh; a change in the document's size or a commit does not", () => {
  let observed: ResizeObserverCallback | undefined
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { observed = callback } observe() {} disconnect() {} })
  let width = 300
  const raise = taking(true), image = spatial()
  const hook = renderHook(() => useLayoutBoxes(image, () => [box(width)], raise))
  flush()
  width = 310
  act(() => observed!([], {} as ResizeObserver))
  flush()
  width = 320
  resize(1000)
  flush()
  // The next pass, after the document's size changed again, is not fresh: the flag went with the resize's pass.
  width = 330
  act(() => observed!([], {} as ResizeObserver))
  flush()
  width = 340
  hook.rerender()
  flush()
  expect(raise.mock.calls.map(call => [(call[1] as unknown as { box: { width: string } }).box.width, call[2]])).toEqual(
    [['300', false], ['310', false], ['320', true], ['330', false], ['340', false]])
})

test('with no capsule spatial nothing is raised, after a pass or a resize', () => {
  const raise = taking(true)
  hooked(spatial(false), raise)
  flush()
  resize(800)
  flush()
  expect(frames.size).toBe(0)
  expect(raise).not.toHaveBeenCalled()
})

test('a new session is told again; a payload no session took is raised on the next pass', () => {
  const image = spatial(), first = taking(false)
  const hook = hooked(image, first)
  flush()
  expect(first).toHaveBeenCalledTimes(1)
  hook.rerender({ image, raise: first, width: 300 })
  flush()
  expect(first, 'nothing took it, so it is raised again').toHaveBeenCalledTimes(2)
  const second = taking(true)
  hook.rerender({ image, raise: second, width: 300 })
  flush()
  hook.rerender({ image, raise: second, width: 300 })
  flush()
  expect(second).toHaveBeenCalledTimes(1)
  const third = taking(true)
  hook.rerender({ image, raise: third, width: 300 })
  flush()
  expect(third, 'a new session has not been told').toHaveBeenCalledTimes(1)
  // A new session whose first pass finds the capsule moved is told once, the new box.
  const fourth = taking(true)
  hook.rerender({ image, raise: fourth, width: 320 })
  flush()
  flush()
  expect(fourth).toHaveBeenCalledTimes(1)
  expect(fourth.mock.calls[0][1]).toMatchObject({ box: { width: '320' } })
})

test('the app raises layout.box for a drawn spatial capsule, and a bar runtime redraw raises nothing more', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(module)))
  const image = spatial(), raised: string[] = []
  let bar!: BarRuntime
  function Shell() {
    bar = useBarRuntime(image, 'en-GB')
    const { raise } = bar
    const counted = useMemo(() => raise && ((event: string, payload: { capsule: string } & Record<string, unknown>) => {
      raised.push(`${event} ${payload.capsule}`)
      return raise(event, payload)
    }), [raise])
    return <ImageView image={image} barRuntime={{ ...bar, raise: counted }} />
  }
  render(<Shell />)
  await waitFor(() => expect(bar.ready).toBe(true))
  const raiseBefore = bar.raise
  await waitFor(() => { flush(); expect(raised).toEqual([`layout.box ${TEXT}`]) })
  // Opening the bottom bar redraws the bar runtime; the capsule's box is unchanged, so nothing is raised.
  act(() => { bar.draw('cas.bar.bottom'); bar.setOpen('cas.bar.bottom', true) })
  flush()
  flush()
  expect(bar.raise, 'raise keeps its identity across redraws of one session').toBe(raiseBefore)
  expect(raised).toEqual([`layout.box ${TEXT}`])
  expect(bar.errorFor(TEXT)).toBeUndefined()
})
