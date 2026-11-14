// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useFloatResizes, type FloatSize } from './float-resize'
import { gripBoxes } from './stacking'
import type { FoldStore } from './fold'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import cas from './fixtures/cas-unlocked'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })
function harness(save = vi.fn<(id: string, size: FloatSize) => Promise<void>>().mockResolvedValue(undefined), auto = false) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const image = structuredClone(cas) as unknown as AppImage, id = 'cas.floating', element = document.createElement('section')
  for (const [key, value] of Object.entries({ 'layout.resize_x': true, 'layout.width': auto ? -1 : 300,
    'layout.max_width': auto ? 300 : 4000 })) setFixed(image.capsules[id], key, value)
  element.dataset.floating = 'true'
  const elements = new Map([[id, element]])
  const store = { address: { store: 'http://localhost', database: 'capsules', profile: 'ann' }, revision: 3 } as unknown as FoldStore
  const view = renderHook(() => useFloatResizes(image, elements, store, save))
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => ({ width: view.result.current.resize.at(id)?.width ?? 300,
    height: 200 }) as DOMRect)
  const step = async () => { act(() => view.result.current.resize.step(id, 10, 0)); await act(() => vi.advanceTimersByTimeAsync(600)) }
  return { ...view, id, element, save, step }
}

test('Edge: growing an auto size at its maximum keeps auto sizing and saves nothing', async () => {
  const view = harness(undefined, true)
  await view.step()
  expect(view.result.current.resize.at(view.id)).toBeUndefined()
  expect(view.save).not.toHaveBeenCalled()
})

test('Edge: a failed save drops already queued resizes, then a new gesture can succeed', async () => {
  let refuse!: (error: Error) => void
  const save = vi.fn<(id: string, size: FloatSize) => Promise<void>>()
    .mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject })).mockResolvedValue(undefined)
  const view = harness(save)
  await view.step(); await view.step()
  await act(async () => { refuse(Error('Size refused')) })
  expect(save).toHaveBeenCalledTimes(1)
  expect(view.result.current.resize.at(view.id)).toBeUndefined()
  expect(view.result.current.errors[0]?.message).toContain('Size refused')
  await view.step()
  expect(save).toHaveBeenCalledTimes(2)
  expect(view.result.current.resize.at(view.id)).toEqual({ width: 310 })
  expect(view.result.current.errors).toEqual([])
})

test('Edge: a failed second gesture restores the last accepted session size', async () => {
  const save = vi.fn<(id: string, size: FloatSize) => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Offline'))
  const view = harness(save)
  await view.step(); await view.step()
  expect(view.result.current.resize.at(view.id)).toEqual({ width: 310 })
  expect(save.mock.calls.map(([, size]) => size)).toEqual([{ width: 310 }, { width: 320 }])
})

test('Edge: a key during a held drag rebases from the new size before React draws it', () => {
  const view = harness()
  // A React event batches the DOM update until after step() returns.
  vi.mocked(view.element.getBoundingClientRect).mockReturnValue({ width: 300, height: 200 } as DOMRect)
  const event = { button: 0, pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent
  act(() => view.result.current.resize.grab(view.id, event))
  act(() => view.result.current.resize.step(view.id, 10, 0))
  const move = Object.assign(new MouseEvent('pointermove', { clientX: 120, clientY: 100 }), { pointerId: 1 })
  act(() => window.dispatchEvent(move))
  expect(view.result.current.resize.at(view.id)).toEqual({ width: 330 })
  act(() => view.result.current.resize.cancel(view.id))
})

// Review round 1: at the smallest allowed height the two grips used to draw in the same corner, so Resize covered Move
// and a person dragging Move resized (and saved) the capsule instead of moving it.
test('Edge: the Move and Resize grips never overlap at any drawn size, and each stays inside the capsule', () => {
  for (const [width, height] of [[40, 40], [280, 40], [280, 38], [280, 37], [280, 20], [260, 180], [40, 4000], [400, 64], [400, 63]] as const) {
    const left = 100, top = 50, grip = gripBoxes(left, top, width, height)
    const box = (x: number, y: number) => ({ l: x, t: y, r: x + grip.size, b: y + grip.size })
    const move = box(grip.moveLeft, grip.moveTop), resize = box(grip.resizeLeft, grip.resizeTop)
    expect(move.r <= resize.l || resize.r <= move.l || move.b <= resize.t || resize.b <= move.t,
      `the grips stay apart in ${width}x${height}`).toBe(true)
    // The capsule's focus ring is drawn 3 px inside its edge, so 7 px in leaves the grip 4 px clear of it. Below a
    // 26 px auto height no 12 px grip can sit 7 px from both edges; those grips only have to stay inside and apart.
    const edge = height >= 26 ? 7 : 0
    for (const [name, one] of [['Move', move], ['Resize', resize]] as const) {
      expect(one.l - left, `${name} is inside the left edge in ${width}x${height}`).toBeGreaterThanOrEqual(edge)
      expect(one.t - top, `${name} is inside the top edge in ${width}x${height}`).toBeGreaterThanOrEqual(edge)
      expect(left + width - one.r, `${name} is inside the right edge in ${width}x${height}`).toBeGreaterThanOrEqual(edge)
      expect(top + height - one.b, `${name} is inside the bottom edge in ${width}x${height}`).toBeGreaterThanOrEqual(edge)
    }
  }
})

test('Edge: the smallest allowed height stacks both grips in the right column without covering either', () => {
  const grip = gripBoxes(0, 0, 280, 40)
  expect([grip.size, grip.moveLeft, grip.moveTop, grip.resizeLeft, grip.resizeTop]).toEqual([12, 261, 7, 261, 21])
})

test('Edge: an ordinary floating capsule keeps Move top right and Resize bottom right at 24 px', () => {
  expect(gripBoxes(0, 0, 260, 180)).toEqual({ size: 24, icon: 16, moveLeft: 228, moveTop: 8, resizeLeft: 228, resizeTop: 148 })
})
