// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0040 TST-0025 REQ-0047 ARC-0022 TST-0032
// useBarRuntime (src/bar-runtime.ts) across a store refresh, with the runtime module built from crates/capsule-runtime-wasm.
// A refresh's new image keeps the machines on screen until its own have started, and those start from the states the
// machines on screen had: an open bar stays open and a floating capsule stays afloat, through each one's own machine.
// A refresh whose runtime fails to load keeps the machines on screen, with its error beside them.
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { useBarRuntime } from './bar-runtime'
import { readImage, type AppImage } from './image'
import { withStoredValues, type StoredValue } from './store'
import { PROFILE, stored } from './fixtures/store'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const BOTTOM = 'cas.bar.bottom', NOTES = 'cas.dock.notes'
let module: Uint8Array, compiled: AppImage
const fetches = vi.fn(async () => new Response(module))
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
afterEach(() => { vi.unstubAllGlobals(); fetches.mockClear() })

// The image a store refresh draws: the same compiled image with these stored values in its layers.
const refreshed = (values: Partial<StoredValue>[]) => {
  const applied = withStoredValues(compiled, values as StoredValue[], PROFILE)
  expect(applied.errors).toEqual([])
  return applied.image
}
// The bottom bar opened and the notes dock popped out, through their machines.
async function opened() {
  vi.stubGlobal('fetch', fetches)
  const hook = renderHook(({ image, from }) => useBarRuntime(image, 'en-GB', from), { initialProps: { image: compiled, from: compiled } })
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  act(() => { hook.result.current.draw(BOTTOM); hook.result.current.draw(NOTES) })
  act(() => { hook.result.current.setOpen(BOTTOM, true); hook.result.current.menuEntry(NOTES, 'pop_out') })
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  return hook
}

test('a store refresh leaves an open bar open and a floating capsule afloat', async () => {
  const hook = await opened()
  hook.rerender({ image: refreshed([stored('cas.header.home', 'text.name', 'personal', 'Begin')]), from: compiled })
  // On the render that brings the refresh, the machines on screen still answer.
  expect(hook.result.current.ready).toBe(true)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  // Once the refresh's own machines have started, they hold the same states.
  await waitFor(() => expect(fetches).toHaveBeenCalledTimes(2))
  await act(async () => {})
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  expect(window.capsuleMachines?.()).toEqual({ [BOTTOM]: { show: 'visible', pop_out: 'docked' }, [NOTES]: { pop_out: 'floating' } })
  // The new machines drive the bar from there.
  act(() => hook.result.current.setOpen(BOTTOM, false))
  expect(hook.result.current.isOpen(BOTTOM)).toBe(false)
  hook.unmount()
  expect(window.capsuleMachines).toBeUndefined()
})

test('a new image keeps the machines on screen until its own have started', async () => {
  const hook = await opened()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  fetches.mockImplementationOnce(async () => { await held; return new Response(module) })
  const next = await readImage(structuredClone(cas))
  hook.rerender({ image: next, from: next })
  await act(async () => {})
  expect(hook.result.current.ready).toBe(true)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  // A bar closed meanwhile starts closed in the new session.
  act(() => hook.result.current.setOpen(BOTTOM, false))
  await act(async () => { release(); await held })
  await waitFor(() => expect(window.capsuleMachines?.()).toEqual({ [BOTTOM]: { show: 'hidden', pop_out: 'docked' },
    [NOTES]: { pop_out: 'floating' } }))
  expect(hook.result.current.isOpen(BOTTOM)).toBe(false)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  hook.unmount()
})

test('a bar a stored value binds to another machine stays open through that machine', async () => {
  const hook = await opened()
  hook.rerender({ image: refreshed([stored(BOTTOM, 'behaviour.show_machine', 'shared', 'customshow.machine')]), from: compiled })
  await waitFor(() => expect(fetches).toHaveBeenCalledTimes(2))
  await act(async () => {})
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.errorFor(BOTTOM)).toBeUndefined()
  hook.unmount()
})

test('a refresh whose runtime fails to load keeps the machines on screen, and the next starts from them', async () => {
  const hook = await opened()
  fetches.mockImplementationOnce(async () => new Response('', { status: 503 }))
  hook.rerender({ image: refreshed([stored('cas.header.home', 'text.name', 'personal', 'Begin')]), from: compiled })
  await waitFor(() => expect(hook.result.current.error).toBe('Cannot run capsule logic: Cannot load runtime: HTTP 503.'))
  expect(hook.result.current.ready).toBe(true)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  expect(window.capsuleMachines?.()).toEqual({ [BOTTOM]: { show: 'visible', pop_out: 'docked' }, [NOTES]: { pop_out: 'floating' } })
  // They still answer, and the next refresh starts from the states they have then.
  act(() => hook.result.current.menuEntry(NOTES, 'dock'))
  hook.rerender({ image: refreshed([stored('cas.header.home', 'text.name', 'personal', 'Again')]), from: compiled })
  await waitFor(() => expect(hook.result.current.error).toBeUndefined())
  expect(fetches).toHaveBeenCalledTimes(3)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(false)
  hook.unmount()
})
