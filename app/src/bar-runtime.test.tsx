// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0040 TST-0025 REQ-0047 ARC-0022 TST-0032
// useBarRuntime (src/bar-runtime.ts) across a store refresh, with the runtime module built from crates/capsule-runtime-wasm.
// A refresh's new image keeps the machines on screen until its own have started, and those start from the states the
// machines on screen had: an open bar stays open and a floating capsule stays afloat, through each one's own machine.
// A refresh whose runtime fails to load keeps the machines on screen, with its error beside them.
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { ImageView } from './App'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { givenImage, readImage, type AppImage } from './image'
import { keptTypes } from './live-store'
import { revisedType } from './fixtures/compiled'
import type { FoldStore } from './fold'
import { loadLasting, loadPersonState, withStoredValues, type StoreAddress, type StoredValue } from './store'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'
import { said } from './words'

const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const BOTTOM = 'cas.bar.bottom', NOTES = 'cas.dock.notes'
let module: Uint8Array, compiled: AppImage
const fetches = vi.fn(async () => new Response(module))
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); fetches.mockClear() })

// The image a store refresh draws: the same compiled image with these stored values in its layers.
const refreshed = (values: Partial<StoredValue>[]) => {
  const applied = withStoredValues(compiled, values as StoredValue[], PROFILE)
  expect(applied.errors).toEqual([])
  return applied.image
}
// The image and compiled image of a refresh whose save changed the compiled image (here one more text entry), so a new
// session opens: stored values alone, or the same image re-emitted, keep the machines on screen (goal 27d).
let saves = 0
async function reemitted(values: Partial<StoredValue>[]) {
  const from = await readImage(structuredClone(cas))
  from.text['en-GB'][`goal27d.save.${++saves}`] = { text: 'Saved' }
  const applied = withStoredValues(from, values as StoredValue[], PROFILE)
  expect(applied.errors).toEqual([])
  return { image: applied.image, from }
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

// Goal 27d (TST-0020): stored values that change no machine input (src/capsule-machines.ts machineInputs) reach the
// screen without a new session, as the runtime would open the same one; the machines on screen keep running.
test('stored values that change no machine input keep the machines on screen', async () => {
  const hook = await opened()
  for (const name of ['Begin', 'Again']) {
    hook.rerender({ image: refreshed([stored('cas.header.home', 'text.name', 'personal', name)]), from: compiled })
    await act(async () => {})
  }
  expect(fetches).toHaveBeenCalledTimes(1)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  act(() => hook.result.current.setOpen(BOTTOM, false))
  expect(hook.result.current.isOpen(BOTTOM)).toBe(false)
  // A stored value that changes what a machine binds does open a new session: the bottom bar shows always.
  hook.rerender({ image: refreshed([stored(BOTTOM, 'behaviour.show', 'shared', 'always')]), from: compiled })
  await waitFor(() => expect(fetches).toHaveBeenCalledTimes(2))
  hook.unmount()
})

test('a trace shows each step\'s time in UK time and a log step\'s message in words', async () => {
  const { MachineTrace } = await import('./machine-trace')
  const at = Date.UTC(2026, 10, 15, 9, 30, 5)
  const trace = { schema: 'capsuleer/trace@1', run_id: 'qa.run', target: { capsule: 'qa.s', revision: 1 }, steps: [
    { capsule: 'qa.s.note', op: 'log', exit: 'next', error_code: null, inputs: {}, outputs: {}, at, log: { level: 'info', message_key: 'qa.note' } }] }
  const view = render(<MachineTrace trace={trace}
    word={(key, values) => key === 'qa.note' ? 'Checking the stock' : said(key, values)} />)
  act(() => { view.getByRole('button').click() })
  expect(view.getByRole('list').textContent).toContain('09:30:05 · qa.s.note · log · next')
  expect(view.getByRole('list').textContent).toContain('logged info: Checking the stock')
})

// Goal 27d (TST-0020): the store re-emits its image after every save, so a refresh brings a new compiled image with the
// same source; the machines on screen keep running. A new machine name, or a timed program a hidden capsule now pauses,
// opens a new session.
test('the same image re-emitted keeps the machines; a machine name or a paused program opens a session', async () => {
  const hook = await opened()
  // Re-emitted after a save, the image names the save's world revision (only a trace reads it): the source is the same.
  const again = await readImage({ ...structuredClone(cas), world_revision: ((cas as { world_revision?: number }).world_revision ?? 0) + 1 })
  hook.rerender({ image: withStoredValues(again, [], PROFILE).image, from: again })
  await act(async () => {})
  expect(fetches).toHaveBeenCalledTimes(1)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  hook.unmount()
  // A world whose running capsule's program is compiled to pause while hidden, with a second drag machine.
  const world = await readImage(structuredClone(cas))
  ;(world.capsules[RUNNING].settings!['lifecycle.runs_hidden']!.layers!.own as { value: unknown }).value = false
  world.capsules['machines.drag2'] = structuredClone(world.capsules['machines.drag'])
  world.machines!['machines.drag2'] = structuredClone(world.machines!['machines.drag'])
  const values = (...given: Partial<StoredValue>[]) => {
    const applied = withStoredValues(world, given as StoredValue[], PROFILE)
    expect(applied.errors).toEqual([])
    return applied.image
  }
  const next = renderHook(({ image }) => useBarRuntime(image, 'en-GB', world), { initialProps: { image: world } })
  await waitFor(() => expect(next.result.current.ready).toBe(true))
  expect(fetches).toHaveBeenCalledTimes(2)
  // The bottom bar's drag machine renamed: it binds nothing, but the session reads the name.
  let session = next.result.current.raise
  next.rerender({ image: values(stored(BOTTOM, 'behaviour.drag_machine', 'shared', 'machines.drag2')) })
  await waitFor(() => expect(next.result.current.raise).not.toBe(session))
  expect(fetches).toHaveBeenCalledTimes(3)
  // Hiding the running capsule pauses its program.
  session = next.result.current.raise
  next.rerender({ image: values(stored(BOTTOM, 'behaviour.drag_machine', 'shared', 'machines.drag2'), stored(RUNNING, SHOWN, 'personal', false)) })
  await waitFor(() => expect(next.result.current.raise).not.toBe(session))
  expect(fetches).toHaveBeenCalledTimes(4)
  next.unmount()
})

test('a store refresh leaves an open bar open and a floating capsule afloat', async () => {
  const hook = await opened()
  hook.rerender(await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Begin')]))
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
  // Triage 2026-11-04 (ticket 2653): the capsule menu still offers the docked bar's Pop out and the floating capsule's
  // Dock meanwhile, so End right after a save reaches them (src/menu.tsx).
  for (const [id, floats] of [[BOTTOM, false], [NOTES, true]] as const) {
    expect(hook.result.current.hasPopOut(id)).toBe(true)
    expect(hook.result.current.floating(id)).toBe(floats)
    expect(hook.result.current.errorFor(id, 'pop_out')).toBeUndefined()
  }
  // A bar closed meanwhile starts closed in the new session.
  act(() => hook.result.current.setOpen(BOTTOM, false))
  await act(async () => { release(); await held })
  await waitFor(() => expect(window.capsuleMachines?.()).toEqual({ [BOTTOM]: { show: 'hidden', pop_out: 'docked' },
    [NOTES]: { pop_out: 'floating' } }))
  expect(hook.result.current.isOpen(BOTTOM)).toBe(false)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  hook.unmount()
})

// Triage 2026-11-08 (pop-out binding gap): while a save that newly binds a pop-out machine waits for its own session, the
// session on screen answers for what it binds, so the menu offers no Pop out that nothing can run; once the new session
// has started, Pop out is offered and works.
test('a save that binds a pop-out machine offers Pop out once a session can run it', async () => {
  const FRAME = 'cas.pages.showcase.full'
  const hook = await opened()
  expect(hook.result.current.hasPopOut(FRAME)).toBe(false)
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  fetches.mockImplementationOnce(async () => { await held; return new Response(module) })
  hook.rerender({ image: refreshed([stored(FRAME, 'behaviour.pop_out', 'personal', true)]), from: compiled })
  await act(async () => {})
  expect(hook.result.current.hasPopOut(FRAME)).toBe(false)
  expect(hook.result.current.hasPopOut(NOTES)).toBe(true)
  await act(async () => { release(); await held })
  await waitFor(() => expect(hook.result.current.hasPopOut(FRAME)).toBe(true))
  act(() => hook.result.current.draw(FRAME))
  act(() => hook.result.current.menuEntry(FRAME, 'pop_out'))
  expect(hook.result.current.floating(FRAME)).toBe(true)
  hook.unmount()
})

// And a save that makes a bar always shown draws it shown at once, not through the machine on its way out, so a runtime
// that then fails to load can't leave it closed with no toggle (review of the pop-out binding gap).
test('a save that unbinds a bar\'s show machine stops answering for it at once', async () => {
  const hook = await opened()
  act(() => hook.result.current.setOpen(BOTTOM, false))
  expect(hook.result.current.has(BOTTOM)).toBe(true)
  fetches.mockImplementationOnce(async () => new Response('', { status: 503 }))
  hook.rerender({ image: refreshed([stored(BOTTOM, 'behaviour.show', 'personal', 'always')]), from: compiled })
  expect(hook.result.current.has(BOTTOM)).toBe(false)
  await waitFor(() => expect(hook.result.current.error).toBe('Cannot run capsule logic: Cannot load runtime: HTTP 503.'))
  expect(hook.result.current.has(BOTTOM)).toBe(false)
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
  hook.rerender(await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Begin')]))
  await waitFor(() => expect(hook.result.current.error).toBe('Cannot run capsule logic: Cannot load runtime: HTTP 503.'))
  expect(hook.result.current.ready).toBe(true)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(true)
  expect(window.capsuleMachines?.()).toEqual({ [BOTTOM]: { show: 'visible', pop_out: 'docked' }, [NOTES]: { pop_out: 'floating' } })
  // They still answer, and the next refresh starts from the states they have then.
  act(() => hook.result.current.menuEntry(NOTES, 'dock'))
  hook.rerender(await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Again')]))
  await waitFor(() => expect(hook.result.current.error).toBeUndefined())
  expect(fetches).toHaveBeenCalledTimes(3)
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
  expect(hook.result.current.floating(NOTES)).toBe(false)
  hook.unmount()
})

// BRN-0130 (PR 777 review, #793): a timed machine named in a capsule's machine setting runs at a recorded time and is
// woken when its wait falls due. Here the pop-out machine docks again a second after it floats.
test('a timed machine a capsule names runs and is woken when its wait falls due', async () => {
  const image = structuredClone(compiled) as unknown as { machines: Record<string, { transitions: object[] }> }
  for (const id of ['machines.pop_out', 'casmachines.popout'])
    image.machines[id].transitions.push({ from: 'floating', to: 'docked', after_ms: 1000, priority: 0,
      source: { capsule: id, path: '/machine/transitions/2' } })
  vi.stubGlobal('fetch', fetches)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
  try {
    const given = image as unknown as AppImage
    const hook = renderHook(() => useBarRuntime(given, 'en-GB', given))
    await vi.waitFor(() => expect(hook.result.current.ready).toBe(true))
    act(() => { hook.result.current.draw(NOTES) })
    act(() => { hook.result.current.menuEntry(NOTES, 'pop_out') })
    expect(hook.result.current.errorFor(NOTES)).toBeUndefined()
    expect(hook.result.current.floating(NOTES)).toBe(true)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(hook.result.current.floating(NOTES)).toBe(false)
    hook.unmount()
  } finally { vi.useRealTimers() }
})

// BRN-0130 J5 (PR 769 review): notify has a rate_limit, which a run with no recorded time fails closed on, so a machine
// run is recorded at the time it ran, as a script run is. Here the pop-out machine's action takes notify: the notes dock
// still pops out, with no error.
test('a machine whose action takes a rate-limited effect still runs', async () => {
  const image = structuredClone(compiled) as unknown as { capsules: Record<string, Record<string, any>> }
  const notify = image.capsules['cas.pages.showcase.alerts.raise.tell_urgent'].ports
  for (const id of ['machines.pop_out.open', 'casmachines.popout.open']) {
    const step = image.capsules[id]
    step.execution.op.action = step.declaration.logic.op.action = 'notify'
    // Both ports read the capsule's id, the one context value that is text, so to takes message's dotted-key type.
    step.ports = structuredClone(notify)
    step.ports.find((p: { name: string }) => p.name === 'to').value_type = notify.find((p: { name: string }) => p.name === 'message').value_type
    step.declaration.bindings = ['to', 'message'].map(port => ({ port, source: { kind: 'context', ref: 'event.capsule' } }))
  }
  vi.stubGlobal('fetch', fetches)
  const given = image as unknown as AppImage
  const hook = renderHook(() => useBarRuntime(given, 'en-GB', given))
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  act(() => { hook.result.current.draw(NOTES) })
  act(() => { hook.result.current.menuEntry(NOTES, 'pop_out') })
  expect(hook.result.current.errorFor(NOTES)).toBeUndefined()
  expect(hook.result.current.floating(NOTES)).toBe(true)
  hook.unmount()
})

// Goal 6 (REQ-0036): a malformed capsule (here a source path the app-image schema refuses, which the renderer never
// reads) is left out of the runtime session on its own. Capsule logic keeps running for every other capsule, so the
// bottom bar still opens through its machine, and the runtime's refusal shows on that capsule alone, never on the app.
test('a malformed capsule leaves capsule logic running for the rest, and its error shows on it alone', async () => {
  const TEXT = 'cas.pages.home.text'
  const image = structuredClone(compiled)
  // A malformed compiled entry: source is in the image but not on the app's Capsule type.
  const entry = image.capsules[TEXT] as unknown as { source: Record<string, unknown> }
  entry.source = { ...entry.source, path: 'no-slash' }
  vi.stubGlobal('fetch', fetches)
  let bar!: BarRuntime
  function Shell() { bar = useBarRuntime(image, 'en-GB'); return <ImageView image={image} barRuntime={bar} /> }
  const { container } = render(<Shell />)
  const alerts = (within: Element) => [...within.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)
  const text = () => container.querySelector(`[data-capsule-id="${TEXT}"]`)!
  await waitFor(() => expect(alerts(text())).toHaveLength(1))
  expect(alerts(text())).toEqual(['R_SHAPE: $.capsules.cas.pages.home.text.source matches 0 of oneOf'])
  expect(alerts(container), 'no other capsule, the app included, shows an error').toEqual(alerts(text()))
  expect(bar.error).toBeUndefined()
  expect(bar.errorFor('cas.app')).toBeUndefined()
  // Capsule logic runs for the rest: the bottom bar's own machine opens it.
  expect(window.capsuleMachines?.()[BOTTOM]).toEqual({ show: 'hidden', pop_out: 'docked' })
  act(() => bar.setOpen(BOTTOM, true))
  expect(bar.isOpen(BOTTOM)).toBe(true)
  expect(window.capsuleMachines?.()[BOTTOM]?.show).toBe('visible')
})

// What the runtime leaves out of capsules the frame never draws (a malformed variable, and the program that reads it)
// shows on the app root, naming each, as a stored-value error on an undrawn capsule does.
test('refusals the runtime gives for capsules the frame never draws show on the root', async () => {
  const image = structuredClone(compiled) as unknown as { capsules: Record<string, Record<string, unknown>> }
  delete image.capsules['climate.max_humidity'].ports
  vi.stubGlobal('fetch', fetches)
  let bar!: BarRuntime
  function Shell() { bar = useBarRuntime(image as unknown as AppImage, 'en-GB'); return <ImageView image={image as unknown as AppImage} barRuntime={bar} /> }
  const { container } = render(<Shell />)
  const root = () => container.querySelector('[data-capsule-id="cas.app"]')!
  await waitFor(() => expect(bar.leftOut).toBeDefined())
  expect(Object.keys(bar.leftOut!)).toEqual(['climate.guard', 'climate.max_humidity'])
  const alerts = [...container.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)
  expect(alerts).toEqual([`climate.guard: ${bar.leftOut!['climate.guard']}`, `climate.max_humidity: ${bar.leftOut!['climate.max_humidity']}`])
  expect(root().querySelectorAll(':scope > [role="alert"]')).toHaveLength(2)
  expect(alerts[0]).toMatch(/^climate.guard: R_LEFT_OUT: program climate.guard uses climate.max_humidity, which was left out \(R_SHAPE: /)
  expect(bar.error).toBeUndefined()
})

// Goal 6: a malformed text entry no longer refuses the whole image in the runtime. It is left out under its path, and
// the app root shows that once, as it reads; every capsule still runs and draws.
test('a text entry the runtime leaves out shows once on the root', async () => {
  const image = structuredClone(compiled) as unknown as { text: Record<string, Record<string, Record<string, unknown>>> }
  delete image.text['en-GB']['cas.app.move'].source
  vi.stubGlobal('fetch', fetches)
  let bar!: BarRuntime
  function Shell() { bar = useBarRuntime(image as unknown as AppImage, 'en-GB'); return <ImageView image={image as unknown as AppImage} barRuntime={bar} /> }
  const { container } = render(<Shell />)
  await waitFor(() => expect(bar.leftOut).toBeDefined())
  expect(bar.error).toBeUndefined()
  expect(Object.keys(bar.leftOut!)).toEqual(['$.text.en-GB.cas.app.move'])
  expect([...container.querySelectorAll('[role="alert"]')].map(alert =>
    [alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), alert.textContent]))
    .toEqual([['cas.app', bar.leftOut!['$.text.en-GB.cas.app.move']]])
  expect(bar.leftOut!['$.text.en-GB.cas.app.move']).toMatch(/^R_SHAPE: \$\.text\.en-GB\.cas\.app\.move missing "source"/)
})

// lifecycle.runs_hidden (goal 2, TST-0013): the Gallery's running capsule counts up once a second from a cycle. Each
// timed program's clock lasts across the sessions a store refresh opens, so hidden by a stored placement.shown false, the
// program (its runs_hidden true) runs on, and restored it shows the count its clock reached, not a fresh one. Its steps
// never redraw the hook's whole frame: only a watcher (a capsule drawing it) hears of them, and with no watcher nothing
// is scheduled at all.
const RUNNING = 'cas.pages.showcase.running', SHOWN = 'placement.shown'

test('through a Hide and a Restore a timed program\'s clock runs on', async () => {
  let at = Date.parse('2026-11-08T09:00:00Z')
  vi.spyOn(Date, 'now').mockImplementation(() => at)
  vi.stubGlobal('fetch', fetches)
  try {
    const hook = renderHook(({ image, from }) => useBarRuntime(image, 'en-GB', from), { initialProps: { image: compiled, from: compiled } })
    await waitFor(() => expect(hook.result.current.count?.(RUNNING)).toBe(0))
    at += 2000
    hook.rerender(await reemitted([stored(RUNNING, SHOWN, 'personal', false)]))
    await waitFor(() => expect(fetches).toHaveBeenCalledTimes(2))
    at += 3000
    hook.rerender(await reemitted([stored(RUNNING, SHOWN, 'personal', true)]))
    await waitFor(() => expect(fetches).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(hook.result.current.count?.(RUNNING)).toBe(5))
    hook.unmount()
  } finally { vi.restoreAllMocks() }
})

test('a timed program\'s steps never redraw the frame: unwatched nothing is scheduled, watched only its watcher hears', async () => {
  vi.stubGlobal('fetch', fetches)
  let renders = 0
  const hook = renderHook(({ image, from }) => { renders++; return useBarRuntime(image, 'en-GB', from) },
    { initialProps: { image: compiled, from: compiled } })
  const again = await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Begin')])
  await waitFor(() => expect(hook.result.current.count?.(RUNNING)).toBeTypeOf('number'))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  try {
    // A store refresh's session, started under the fake clock ten seconds on: it reads the count its clock reached.
    vi.setSystemTime(Date.now() + 10_000)
    hook.rerender(again)
    await vi.waitFor(() => expect(hook.result.current.count?.(RUNNING)).toBeGreaterThanOrEqual(10))
    await act(async () => {})
    const before = renders
    act(() => { vi.advanceTimersByTime(5000) })
    expect([renders, vi.getTimerCount()]).toEqual([before, 0])
    let heard = 0
    let stop!: () => void
    act(() => { stop = hook.result.current.watch!(RUNNING, () => { heard++ }) })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(heard).toBe(1)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(heard).toBe(3)
    expect(renders).toBe(before)
    act(() => stop())
    expect(vi.getTimerCount()).toBe(0)
    hook.unmount()
  } finally { vi.useRealTimers() }
})

// Decision variable_lifetimes (12d): CAS's bottom bar counts its openings, through its machine, into a shared count of each
// lasting lifetime, and the showcase's Kept between visits reads them. A refresh replays the open bar without counting it
// again; a restart keeps the device, person and world counts but not the session's; another profile on this device shares
// the device and world counts; another device has only the person and world counts.
// The bottom bar's opening counts (cas.machines.bar_count) on a page over a fake store: each lifetime's count, read from
// the showcase's status line.
const KEPT = 'cas.pages.showcase.kept', COUNT = 'cas.machines.bar_count'
// capsules: what the store's image declares, for the state fields it keeps.
async function barCounts(capsules: Record<string, unknown> = {}) {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  const fake = fakeStore({ image: { capsules } })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => String(url).includes('/api/') ? fake.fetch(url, init!) : new Response(module)))
  const line = (session: number, device: number, person: number, world: number) =>
    `Bottom bar opened ${session} this session, ${device} on this device, ${person} by you, ${world} by everyone`
  const read = (profile = 'ann') => {
    const address: StoreAddress = { store: STORE, db: DB, profile }
    const again = async (): Promise<FoldStore> => ({ address, revision: fake.world.revision, rows: await loadPersonState(address, fake.fetch),
      lasting: await loadLasting(address, fake.fetch), refresh: again })
    return again()
  }
  const page = async (store: FoldStore) => {
    const hook = renderHook(({ image, from, store }) => useBarRuntime(image, 'en-GB', from, store), { initialProps: { image: compiled, from: compiled, store } })
    await waitFor(() => expect(hook.result.current.ready).toBe(true))
    act(() => hook.result.current.draw(BOTTOM))
    return hook
  }
  const press = (hook: { result: { current: BarRuntime } }) => {
    act(() => hook.result.current.setOpen(BOTTOM, false))
    act(() => hook.result.current.setOpen(BOTTOM, true))
  }
  const kept = (person: number, world: number) => expect.arrayContaining([
    expect.objectContaining({ variable: `${COUNT}.opened_person`, profile: 'ann', value: String(person) }),
    expect.objectContaining({ variable: `${COUNT}.opened_world`, profile: '', value: String(world) })])
  return { fake, line, read, page, press, kept }
}

test('the bottom bar counts each opening once through a refresh, and each count lasts as its lifetime says', async () => {
  const { fake, line, read, page, press, kept } = await barCounts()
  try {
    const first = await page(await read())
    expect(first.result.current.status?.(KEPT)).toBe(line(0, 0, 0, 0))
    press(first)
    expect(first.result.current.status?.(KEPT)).toBe(line(1, 1, 1, 1))
    press(first)
    expect(first.result.current.status?.(KEPT)).toBe(line(2, 2, 2, 2))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(2, 2)))
    // A store refresh brings a new image and session, which takes the open bar back to visible without counting it.
    first.rerender({ ...await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Begin')]), store: await read() })
    await waitFor(() => expect(window.capsuleMachines?.()[BOTTOM]?.show).toBe('visible'))
    await act(async () => {})
    expect(first.result.current.isOpen(BOTTOM)).toBe(true)
    expect(first.result.current.status?.(KEPT)).toBe(line(2, 2, 2, 2))
    press(first)
    expect(first.result.current.status?.(KEPT)).toBe(line(3, 3, 3, 3))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(3, 3)))
    first.unmount()
    // An app restart on this device: the session count starts again.
    const restarted = await page(await read())
    expect(restarted.result.current.status?.(KEPT)).toBe(line(0, 3, 3, 3))
    press(restarted)
    expect(restarted.result.current.status?.(KEPT)).toBe(line(1, 4, 4, 4))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(4, 4)))
    restarted.unmount()
    // Another profile on this device shares the device and world counts, not the person count.
    const other = await page(await read('bob'))
    expect(other.result.current.status?.(KEPT)).toBe(line(0, 4, 0, 4))
    other.unmount()
    // Another device: the person and world counts come from the store, the device count starts again.
    window.localStorage.clear()
    const elsewhere = await page(await read())
    expect(elsewhere.result.current.status?.(KEPT)).toBe(line(0, 0, 4, 4))
    elsewhere.unmount()
  } finally { window.localStorage.clear() }
})

test('a press through the frame\'s old handle reaches the session that replaced it, and a value reset in the store stays reset', async () => {
  const { fake, line, read, page, press, kept } = await barCounts()
  try {
    const hook = await page(await read())
    press(hook)
    press(hook)
    expect(hook.result.current.status?.(KEPT)).toBe(line(2, 2, 2, 2))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(2, 2)))
    // Until the screen draws a refresh's new session, the frame still holds the old one's handle: Escape through it
    // must close the bar in the new session, which took the open bar from the old one as it started.
    const old = hook.result.current
    hook.rerender({ ...await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Begin')]), store: await read() })
    // The new image draws first with the old session's machines; then its own session is drawn and the old one closed.
    const drawn = hook.result.current
    await waitFor(() => expect(hook.result.current).not.toBe(drawn))
    act(() => old.setOpen(BOTTOM, false))
    expect(window.capsuleMachines?.()[BOTTOM]?.show).toBe('hidden')
    expect(hook.result.current.isOpen(BOTTOM)).toBe(false)
    act(() => hook.result.current.setOpen(BOTTOM, true))
    expect(hook.result.current.status?.(KEPT)).toBe(line(3, 3, 3, 3))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(3, 3)))
    // A change set resets everyone's count while the bar is open; the refresh's new session replays the open bar, and
    // the count stays reset rather than taking the replayed opening.
    fake.world.lasting = fake.world.lasting.filter(row => row.variable !== `${COUNT}.opened_world`)
    const again = await reemitted([stored('cas.header.home', 'text.name', 'personal', 'Again')])
    hook.rerender({ ...again, store: await read() })
    await waitFor(() => expect(hook.result.current.status?.(KEPT)).toBe(line(3, 3, 3, 0)))
    expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
    // A reset that brings no new image reaches the session on screen too.
    fake.world.lasting = fake.world.lasting.filter(row => row.variable !== `${COUNT}.opened_person`)
    hook.rerender({ ...again, store: await read() })
    await waitFor(() => expect(hook.result.current.status?.(KEPT)).toBe(line(3, 3, 0, 0)))
    // The next opening counts on from the reset values.
    press(hook)
    expect(hook.result.current.status?.(KEPT)).toBe(line(4, 4, 1, 1))
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(1, 1)))
    hook.unmount()
  } finally { window.localStorage.clear() }
})

// Issue #603: two pages that change one stored value at once each make their change; the save the store refuses because
// the value moved is made again over the stored value, so both changes are kept and neither page shows an error.
test('two pages that open the bottom bar at once count both openings', async () => {
  const { fake, read, page, press, kept } = await barCounts()
  try {
    const one = await page(await read()), two = await page(await read())
    press(one)
    press(two)
    await waitFor(() => expect(fake.world.lasting).toEqual(kept(2, 2)))
    expect([one.result.current.lastingErrors, two.result.current.lastingErrors]).toEqual([[], []])
    one.unmount()
    two.unmount()
  } finally { window.localStorage.clear() }
})

test('two pages that each add an item to the shopping list at once keep both items', async () => {
  const SCRIPT = 'cas.pages.shop.list_script', ITEM = 'cas.pages.shop.form.item'
  const { fake, read, page } = await barCounts({ [SCRIPT]: (cas.capsules as Record<string, unknown>)[SCRIPT] })
  const items = () => fake.world.lasting.find(row => row.variable === 'cas.pages.shop.items')?.value
  try {
    const one = await page(await read()), two = await page(await read())
    act(() => { expect(one.result.current.enter?.(ITEM, 'milk')).toBeUndefined() })
    act(() => { expect(two.result.current.enter?.(ITEM, 'eggs')).toBeUndefined() })
    await waitFor(() => expect(items()).toEqual([expect.objectContaining({ id: 1, item: 'milk' }), expect.objectContaining({ id: 2, item: 'eggs' })]))
    expect([one.result.current.lastingErrors, two.result.current.lastingErrors]).toEqual([[], []])
    one.unmount()
    two.unmount()
  } finally { window.localStorage.clear() }
})

// Goal 20c: an image whose machines, machine rules and script steps keep their started type versions while the store
// holds newer ones still runs: every kept entry's revision matches the pins that hold it, in the capsules and in the
// compiled machines, programs and scripts, and a kept machine keeps its own compiled entry, so the runtime leaves
// nothing out.
test('the runtime runs an image whose machines, rules and script steps are kept on their started type versions', async () => {
  vi.stubGlobal('fetch', fetches)
  const { started } = await keptTypes(new Map(), undefined, compiled)
  const raw = structuredClone(givenImage(compiled)) as AppImage
  revisedType(revisedType(revisedType(raw, 'rule', 99), 'step', 99), 'state_machine', 99)
  // The newer machine compiles differently; the kept one runs as it was drawn.
  const machines = (raw as unknown as { machines: Record<string, { initial: string }> }).machines
  for (const entry of Object.values(machines)) entry.initial = 'newer'
  const kept = await keptTypes(started, compiled, await readImage(raw))
  expect(kept.waiting.map(({ type }) => type)).toEqual(['rule', 'state_machine', 'step'])
  const rule = Object.keys(compiled.capsules).find(id => compiled.capsules[id].declaration.type.id === 'rule')!
  expect(kept.compiled.capsules[rule].declaration.type.version).toBe(compiled.capsules[rule].declaration.type.version)
  const before = (givenImage(compiled) as unknown as { machines: Record<string, unknown> }).machines
  expect((givenImage(kept.compiled) as unknown as { machines: Record<string, unknown> }).machines).toEqual(before)
  const hook = renderHook(() => useBarRuntime(kept.compiled, 'en-GB'))
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  expect(hook.result.current.leftOut ?? {}).toEqual({})
  act(() => { hook.result.current.draw(BOTTOM); hook.result.current.setOpen(BOTTOM, true) })
  expect(hook.result.current.isOpen(BOTTOM)).toBe(true)
})

// BRN-0130 O1: a script run that fails shows its failure on the capsule that started it, with the run's trace: the Trace
// panel's Order more logs a note, finds no stock and fails, and its trace lists each step it took, the log step's
// message, the values read and the recorded time.
test('a failed script run keeps its trace beside its failure on the capsule that started it', async () => {
  vi.stubGlobal('fetch', fetches)
  const ORDER = 'cas.pages.showcase.trace.order'
  const hook = renderHook(({ image, from }) => useBarRuntime(image, 'en-GB', from), { initialProps: { image: compiled, from: compiled } })
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  expect(hook.result.current.traceFor?.(ORDER)).toBeUndefined()
  act(() => { hook.result.current.press?.(ORDER) })
  expect(hook.result.current.errorFor(ORDER)).toContain('There is no stock left, so nothing was ordered')
  const trace = hook.result.current.traceFor?.(ORDER)
  expect(trace?.target.capsule).toBe('cas.pages.showcase.trace.run')
  expect(trace?.steps.map(step => [step.capsule.split('.').pop(), step.exit, step.error_code])).toEqual([
    ['pressed', 'next', null], ['note', 'next', null], ['enough', 'else', null], ['refuse', null, 'refused']])
  expect(trace?.steps[1].log).toEqual({ level: 'info', message_key: 'cas.pages.showcase.trace.run.note.message' })
  expect(trace?.steps[2].inputs.when).toMatchObject({ secret: false, value: false })
  expect(trace?.steps.every(step => typeof step.at === 'number')).toBe(true)
  hook.unmount()
})
