// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 REQ-0030 REQ-0032 ARC-0012 ARC-0015 IMP-0017 TST-0016
// trace: BRN-0015 BRN-0017
// Ticket 2003 D2: machine patience must not change the product's 600 ms arrow-key drop.
// Positive controls: these should already pass before the scheduling fix, even on a loaded host.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useFloatMoves } from './stacking'
import { saveSettings } from './store'
import type { FoldStore } from './fold'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import cas from './fixtures/cas-unlocked'

vi.mock('./store', async original => ({ ...await original<typeof import('./store')>(), saveSettings: vi.fn(async () => {}) }))
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

function start() {
  vi.useFakeTimers()
  const image = structuredClone(cas) as unknown as AppImage, id = 'cas.floating'
  setFixed(image.capsules[id], 'placement.float_x', 100)
  setFixed(image.capsules[id], 'placement.float_y', 100)
  const store: FoldStore = { address: { store: 'http://localhost:3000', db: 'capsules', profile: 'ann' },
    revision: 3, rows: [], values: [] }
  const { result } = renderHook(() => useFloatMoves(image, 'cas.app', new Map(), store))
  const step = (dx: number, dy: number) => act(() => result.current.moves.step(id, dx, dy))
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  return { id, store, step, advance }
}

test('D2 no save at 599 ms; exactly one two-setting save at 600 ms', async () => {
  const { id, store, step, advance } = start()
  step(10, 0)
  await advance(599)
  expect(saveSettings).not.toHaveBeenCalled()
  await advance(1)
  expect(saveSettings).toHaveBeenCalledExactlyOnceWith(store.address, 3, [
    { capsule: id, setting: 'placement.float_x', value: 110, replaces_revision: null },
    { capsule: id, setting: 'placement.float_y', value: 100, replaces_revision: null },
  ], `Move ${id}`)
  await advance(600)
  expect(saveSettings).toHaveBeenCalledTimes(1)
})

test('D2 another arrow resets the 600 ms clock without splitting the change set', async () => {
  const { id, store, step, advance } = start()
  step(10, 0)
  await advance(400)
  step(0, 50)
  await advance(599)
  expect(saveSettings).not.toHaveBeenCalled()
  await advance(1)
  expect(saveSettings).toHaveBeenCalledExactlyOnceWith(store.address, 3, [
    { capsule: id, setting: 'placement.float_x', value: 110, replaces_revision: null },
    { capsule: id, setting: 'placement.float_y', value: 150, replaces_revision: null },
  ], `Move ${id}`)
})
