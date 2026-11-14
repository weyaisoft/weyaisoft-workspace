// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// trace: REQ-0040 TST-0025
// Ticket 1596, review round 1: the runtime opens the compiled image, never the drawn copy with stored values; no
// redirect is followed; every value type a setting declares is checked, structured ones included; a stored-value
// error stays visible on a hidden or closed bar and on a capsule the frame doesn't draw; and each value document is
// checked against its schema and the fields its scope needs.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import { object, setting, type AppImage, type Capsule, type Fields } from './image'
import { loadStore, storeAddress, withStoredValues } from './store'
import cas from './fixtures/cas-unlocked'
import demo from '../demo-image.json'
import { DB, PROFILE, STORE, fakeStore, row, storeQuery, stored, type ValueDocument } from './fixtures/store'

// A fake runtime that refuses an image as the real one's schema check does when a store-backed layer carries a value
// (R_SHAPE), and records what it opened and every machine event.
const runtime = vi.hoisted(() => ({ opened: [] as unknown[], events: [] as string[] }))
vi.mock('./runtime', async original => {
  const actual = await original<typeof import('./runtime')>()
  const run = (machine: string, state: string) => ({ machine, event: null, state, transitions: [], actions: [], effects: [], emits: [], failure: null, variables: {} })
  return { ...actual, loadRuntime: async () => ({ open(image: AppImage) {
    for (const [id, capsule] of Object.entries(image.capsules)) for (const [name, entry] of Object.entries(capsule.settings ?? {}))
      for (const layer of Object.values(entry.layers ?? {}))
        if (object(layer) && Object.hasOwn(layer, 'store') && Object.hasOwn(layer, 'value'))
          throw new actual.RuntimeRefusal('R_SHAPE', `not an app image: ${id} ${name} has a value in a store layer`)
    runtime.opened.push(image)
    const states: Record<string, { instances: Record<string, { state: string }> }> = {}
    return {
      start(machine: string, _inputs: unknown, instance: string) {
        const state = (image as AppImage & { machines: Record<string, { initial: string }> }).machines[machine].initial
        ;(states[machine] ??= { instances: {} }).instances[instance] = { state }
        return run(machine, state)
      },
      event(machine: string, event: string, _inputs: unknown, instance: string) {
        runtime.events.push(`${machine} ${event}`)
        const current = states[machine].instances[instance]
        current.state = ['docked', 'floating'].includes(current.state)
          ? event === 'menu.pop_out' ? 'floating' : event === 'menu.dock' ? 'docked' : current.state
          : current.state === 'hidden' ? 'visible' : 'hidden'
        return run(machine, current.state)
      },
      snapshot: () => structuredClone(states), close() {},
    }
  } }) }
})

beforeEach(async () => {
  runtime.opened.length = 0; runtime.events.length = 0
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => 1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

const section = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const alerts = (element: HTMLElement | null) => [...element?.querySelectorAll('[role="alert"]') ?? []].map(alert => alert.textContent ?? '')
const BOTTOM = 'cas.bar.bottom', NAV = 'cas.sidebar'

// The app against the fake store, with the runtime module's fetch answered so the fake runtime above loads.
function startWithRuntime(values: ValueDocument[]) {
  window.history.replaceState(null, '', storeQuery())
  const fake = fakeStore({ image: cas, values })
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) =>
    String(input).includes('capsule_runtime_wasm') ? Promise.resolve(new Response(new ArrayBuffer(8))) : fake.fetch(input, init)))
  return render(<App />)
}

// ---------- finding 1: the runtime opens the compiled image ----------
test('with stored values, the bar runtime opens the store\'s compiled image and its machine still runs', async () => {
  const { container } = startWithRuntime([stored(BOTTOM, 'layout.thickness', 'personal', 60), stored(NAV, 'layout.thickness', 'personal', 260)])
  await waitFor(() => expect(section(container, NAV)?.style.width).toBe('260px'))
  expect(runtime.opened).toHaveLength(1)
  expect(runtime.opened[0]).toEqual(cas)
  expect(alerts(container).filter(text => text.includes('bar logic'))).toEqual([])
  const bar = section(container, BOTTOM)!
  expect(bar.dataset.state).toBe('closed')
  await waitFor(() => expect(window.capsuleMachines?.()[BOTTOM]?.pop_out).toBe('docked'))
  fireEvent.click(bar)
  // Ticket 2529: a press no longer reaches the pop-out machine (its menu's Pop out and Dock do); the show machine still takes it.
  // Goal 12d: CAS's bottom bar shows through cas.machines.bar_count, which also counts its openings.
  expect(runtime.events).toEqual(['cas.machines.bar_count gesture.press'])
  await waitFor(() => expect(section(container, BOTTOM)!.dataset.state).toBe('open'))
  // The drawn bar has the stored thickness.
  expect(section(container, BOTTOM)!.style.minHeight).toBe('60px')
})

test('a static image still opens the runtime with the image itself', async () => {
  window.history.replaceState(null, '', '/?image=/saved-image.json')
  vi.stubGlobal('fetch', vi.fn((input: string) => Promise.resolve(String(input).includes('capsule_runtime_wasm')
    ? new Response(new ArrayBuffer(8)) : new Response(JSON.stringify(cas)))))
  const { container } = render(<App />)
  await waitFor(() => expect(section(container, NAV)).not.toBeNull())
  expect(runtime.opened).toEqual([cas])
})

// ---------- finding 2: no redirect is followed ----------
const address = () => storeAddress(new URLSearchParams({ store: STORE, db: DB, profile: PROFILE }))!
test('every store request refuses redirects', async () => {
  const fake = fakeStore({ image: cas, values: [] })
  await loadStore(address(), fake.fetch)
  expect(fake.fetch.mock.calls.length).toBe(2)
  for (const [, init] of fake.fetch.mock.calls) expect(init?.redirect).toBe('error')
})

test.each<[string, (response: Response) => void]>([
  ['marked redirected', response => Object.defineProperty(response, 'redirected', { value: true })],
  ['answered from another address', response => Object.defineProperty(response, 'url', { value: 'http://127.0.0.2:3000/v1/database/capsules/call/app_image' })],
])('a reply %s is refused, so a fetcher that follows redirects reads nothing from elsewhere', async (_, mark) => {
  const fake = fakeStore({ image: cas, values: [] })
  const fetcher = async (input: string, init: RequestInit) => { const response = await fake.fetch(input, init); mark(response); return response }
  await expect(loadStore(address(), fetcher)).rejects.toThrow(/redirect/)
  expect(fake.procedures()).toEqual(['app_image'])
})

// ---------- finding 3: every declared value type ----------
// Every value capc emitted as a capsule's own value fits its setting when stored in its open shared layer.
function* ownSharedValues(image: AppImage) {
  for (const [id, capsule] of Object.entries(image.capsules)) for (const [name, entry] of Object.entries(capsule.settings ?? {})) {
    const layers = entry.layers as Record<string, Fields> | undefined
    if (entry.policy === 'off' || !layers?.shared || Object.hasOwn(layers.shared, 'closed') || !Object.hasOwn(layers.own ?? {}, 'value')) continue
    yield { id, name, value: layers.own.value }
  }
}

// Ticket 1830: keep the coverage check independent of the traversal the acceptance tests use.
test('both emitted-image checks visit every own value exactly once', () => {
  for (const [label, image] of [['cas', cas as unknown as AppImage], ['demo', demo as unknown as AppImage]] as const) {
    const expected = new Map<string, unknown>()
    for (const [id, capsule] of Object.entries(image.capsules)) for (const [name, entry] of Object.entries(capsule.settings ?? {})) {
      const own = entry.layers?.own as Fields | undefined
      if (own && Object.hasOwn(own, 'value')) expected.set(JSON.stringify([id, name]), own.value)
    }
    const visited = [...ownSharedValues(image)]
    expect(visited.length, `${label}: own-value count`).toBe(expected.size)
    expect(new Map(visited.map(({ id, name, value }) => [JSON.stringify([id, name]), value])),
      `${label}: every capsule, setting and own value`).toEqual(expected)
  }
})

// Ticket 1830: one withStoredValues call with every value, not one per value: each call clones the whole image (about
// 2.8 MB), which timed this test out under full-suite load. Each value has its own capsule and setting and is checked
// against the compiled image, so the values can't affect each other, and an error names the value it is about.
test.each<[string, AppImage]>([['cas', cas as unknown as AppImage], ['demo', demo as unknown as AppImage]])(
  'every own value in the emitted %s image is accepted as a stored shared value', (_, image) => {
    const own = [...ownSharedValues(image)]
    const applied = withStoredValues(image, own.map(({ id, name, value }) => stored(id, name, 'shared', value)), PROFILE)
    expect(applied.errors).toEqual([])
    let checked = 0
    for (const { id, name, value } of own) {
      expect(setting(applied.image.capsules[id], name), `${id} ${name}`).toEqual(value)
      checked++
    }
    expect(checked).toBeGreaterThan(50)
    const ownCount = Object.values(image.capsules).reduce((count, capsule) => count +
      Object.values(capsule.settings ?? {}).filter(entry => Object.hasOwn(entry.layers?.own ?? {}, 'value')).length, 0)
    expect(checked, 'the acceptance loop visits every own value').toBe(ownCount)
  })

const demoImage = demo as unknown as AppImage
const own = (id: string, name: string) => (demoImage.capsules[id].settings[name].layers as Record<string, Fields>).own.value
function refused(id: string, name: string, value: unknown, image = demoImage) {
  const applied = withStoredValues(image, [stored(id, name, 'personal', value)], PROFILE)
  expect(applied.errors).toEqual([expect.objectContaining({ capsule: id, setting: name })])
  return applied.errors[0].message
}
function accepted(id: string, name: string, value: unknown, image = demoImage) {
  const applied = withStoredValues(image, [stored(id, name, 'personal', value)], PROFILE)
  expect(applied.errors).toEqual([])
  expect(setting(applied.image.capsules[id], name)).toEqual(value)
}

test('a stored design.parts map of part styles is checked against the design schema and the theme', () => {
  const heat = 'acme.heatmap.main', parts = 'design.parts'
  accepted(heat, parts, own(heat, parts))
  accepted(heat, parts, { chart: { base: { background: '#102030', padding: 4 }, hover: { text_colour: { token: 'surface' } } } })
  expect(refused(heat, parts, { chart: { glowing: { background: '#102030' } } })).toMatch(/design schema/)
  expect(refused(heat, parts, { chart: { base: { background: 'red' } } })).toMatch(/design schema/)
  expect(refused(heat, parts, { chart: { base: { background: { token: 'missing' } } } })).toMatch(/not in the theme/)
  expect(refused(heat, parts, { 'Not A Part': { base: { background: '#102030' } } })).toMatch(/not a token/)
  expect(refused(heat, parts, [])).toMatch(/keyed entries/)
})

test('a stored menu is checked against the menu schema and offers only known settings', () => {
  const menu = 'menus.layout', items = 'content.menu.items', value = own(menu, items) as Fields
  accepted(menu, items, value)
  expect(refused(menu, items, { ...value, colour: 'red' })).toMatch(/menu schema/)
  expect(refused(menu, items, { items: [{ kind: 'setting', setting: 'no.such.setting' }] })).toMatch(/unknown setting no.such.setting|menu schema/)
  expect(refused(menu, items, 'menu')).toMatch(/menu schema/)
})

test('a stored keymap is checked against the keymap schema and its bindings\' meaning', () => {
  const map = 'keymaps.default', bindings = 'content.keymap.bindings', value = own(map, bindings) as { bindings: Fields[] }
  accepted(map, bindings, value)
  const binding = (trigger: Fields, target: Fields) => ({ bindings: [{ trigger, target, scope: 'focused' }] })
  const chord = (key: string, modifiers?: string[]) => ({ kind: 'chord', chord: { key, ...(modifiers ? { modifiers } : {}) } })
  accepted(map, bindings, binding(chord('h'), { kind: 'action', action: 'help' }))
  expect(refused(map, bindings, binding(chord('w', ['ctrl']), { kind: 'action', action: 'help' }))).toMatch(/kept by the browser/)
  expect(refused(map, bindings, binding(chord('h'), { kind: 'setting', setting: 'layout.thickness', do: 'toggle' }))).toMatch(/not on\/off/)
  expect(refused(map, bindings, binding(chord('h'), { kind: 'setting', setting: 'layout.thickness', do: 'set', value: 'wide' }))).toMatch(/whole number/)
  expect(refused(map, bindings, { bindings: [{ trigger: chord('h'), target: { kind: 'action', action: 'help' } }] })).toMatch(/keymap schema/)
})

test('a stored list of records is checked item by item', () => {
  const rooms = 'rooms.main', sort = 'content.table.sort'
  accepted(rooms, sort, [{ column: 'humidity', desc: true }, { column: 'temperature', desc: false }])
  expect(refused(rooms, sort, [{ column: 'humidity' }])).toMatch(/missing "desc"/)
  expect(refused(rooms, sort, [{ column: 'humidity', desc: true, colour: 'red' }])).toMatch(/unknown field "colour"/)
  expect(refused(rooms, sort, Array.from({ length: 9 }, (_, i) => ({ column: `c${i}`, desc: true })))).toMatch(/more than 8 items/)
})

// A package setting of each other kind capc checks (the retired validate.mjs did too), on a capsule whose layers are
// all open.
const source = { catalogue: 'settings', path: '/settings/x' }
const openLayers: Record<string, Fields> = { catalogue_default: { value: null, source }, type_default: { empty: true }, own: { empty: true },
  shared: { store: 'shared', source }, personal: { store: 'personal', source }, global_override: { store: 'override', source } }
function packaged(types: Record<string, Fields>): AppImage {
  const image = structuredClone(demoImage)
  const bar: Capsule = { declaration: { id: 'pkg.bar', revision: 1, type: { id: 'bar', version: 1 } }, renderer: 'bar', text: { title_key: 'x' },
    ports: [], settings: Object.fromEntries(Object.keys(types).map(id => [id, { policy: 'on', layers: openLayers }])) }
  image.capsules['pkg.bar'] = bar
  image.settings = Object.fromEntries(Object.entries(types).map(([id, value_type]) => [id, { definition: { value_type, default: null }, layers: {} }]))
  return image
}
test.each<[string, Fields, unknown[], unknown[]]>([
  ['map', { kind: 'map', value: { kind: 'text', max_bytes: 64, format: 'token' }, max_entries: 2 }, [{ alarm: 'bell' }, {}],
    [{ alarm: 'Big Bell' }, { 'Bad Key': 'bell' }, { a: 'x', b: 'y', c: 'z' }, ['bell']]],
  ['decimal', { kind: 'decimal', min: '0', max: '10.5' }, ['3.25', '10.5', '0'], [3.25, '10.6', '-1', '01.0', '1.0000000001']],
  ['optional', { kind: 'optional', of: { kind: 'int', min: 0, max: 9 } }, [null, 4], [12, 'x']],
  ['union', { kind: 'union', cases: { on: { kind: 'bool' }, level: { kind: 'int', min: 0, max: 3 } } }, [{ case: 'on', value: true }, { case: 'level', value: 2 }],
    [{ case: 'off', value: true }, { case: 'level', value: 9 }, { case: 'on' }, { case: 'on', value: true, extra: 1 }]],
  ['interval', { kind: 'interval', of: { kind: 'int', min: 0, max: 100 }, with_best: true }, [{ lo: 1, hi: 5 }, { lo: 1, hi: 5, best: 3 }],
    [{ lo: 5, hi: 1 }, { lo: 1, hi: 5, best: 9 }, { lo: 1, hi: 5, lo_inclusive: 'yes' }]],
  ['date', { kind: 'date' }, ['2024-02-29'], ['2023-02-29', '2024-13-01', 20240101]],
  ['time_of_day', { kind: 'time_of_day' }, [0, 86399999], [86400000, -1, 1.5]],
  ['zone', { kind: 'zone' }, ['Europe/London'], ['Europe London', 5]],
  ['length', { kind: 'length', units: ['px', 'auto'], min_px: 10, max_px: 200 }, ['20px', 'auto'], ['5px', '50%', '20', 20]],
  ['timestamp', { kind: 'timestamp' }, [0, 1793059200000], [-1, '0']],
  ['ref to a capsule', { kind: 'ref', to: 'capsule' }, ['acme.heatmap.main'], ['no.such.capsule', 'Bad Id']],
  ['ref to a type', { kind: 'ref', to: 'type' }, ['bar'], ['no.such.type']],
  ['signal', { kind: 'signal' }, [], [true, null]],
  ['secret', { kind: 'secret' }, [], ['hunter2']],
  ['an unknown kind', { kind: 'hologram' }, [], [1]],
])('a package %s setting takes the values its type allows and refuses the rest', (_, type, good, bad) => {
  const image = packaged({ 'content.pkg.v': type })
  for (const value of good) accepted('pkg.bar', 'content.pkg.v', value, image)
  for (const value of bad) refused('pkg.bar', 'content.pkg.v', value, image)
})

test('a stored machine setting names a state machine with exactly the states it needs', () => {
  const image = packaged({})
  image.capsules['pkg.bar'].settings['behaviour.show_machine'] = { policy: 'on', layers: openLayers }
  accepted('pkg.bar', 'behaviour.show_machine', 'casmachines.bar', image)
  expect(refused('pkg.bar', 'behaviour.show_machine', 'casmachines.popout', image)).toMatch(/not exactly hidden, visible/)
  expect(refused('pkg.bar', 'behaviour.show_machine', 'acme.heatmap.main', image)).toMatch(/not a state_machine/)
  expect(refused('pkg.bar', 'behaviour.show_machine', 'no.such.machine', image)).toMatch(/does not exist/)
})

// ---------- finding 4: stored-value errors stay visible ----------
function view(values: ValueDocument[], change?: (image: AppImage) => void, pageId?: string) {
  const image = structuredClone(cas) as unknown as AppImage
  change?.(image)
  const applied = withStoredValues(image, values, PROFILE)
  expect(applied.errors.length).toBeGreaterThan(0)
  const draw = (page?: string) => <ImageView image={applied.image} storedErrors={applied.errors} pageId={page} />
  const rendered = render(draw(pageId))
  return { ...rendered, errors: applied.errors, page: (page: string) => rendered.rerender(draw(page)) }
}
const onRoot = (container: HTMLElement, id: string, setting: string) =>
  alerts(section(container, 'cas.app')).filter(text => text.startsWith(`${id}: ${setting}`)).length
// Sets a capsule's own layer, as if its compiled image said so.
const compiled = (id: string, values: Record<string, unknown>) => (image: AppImage) => {
  for (const [name, value] of Object.entries(values)) image.capsules[id].settings[name] = { policy: 'on', layers: { own: { value } } }
}
test('a stored-value error on a bar closed to nothing shows on the bar, not behind its opener', () => {
  const { container } = view([stored(BOTTOM, 'behaviour.closed', 'personal', 'hidden'), stored(BOTTOM, 'layout.thickness', 'personal', 'wide')])
  expect(container.querySelector(`[data-zone-for="${BOTTOM}"]`)).toBeNull()
  expect(alerts(section(container, BOTTOM)).some(text => text.includes('layout.thickness'))).toBe(true)
  expect(section(container, BOTTOM)!.dataset.form).toBe('full')
})

test('a stored-value error on a bar closed to a strip draws it in full so the alert can be read', () => {
  const { container } = view([stored(BOTTOM, 'layout.thickness', 'personal', 'wide')])
  expect(alerts(section(container, BOTTOM)).some(text => text.includes('layout.thickness'))).toBe(true)
  expect(section(container, BOTTOM)!.dataset.form).toBe('full')
})

const hide = (id: string) => (image: AppImage) => {
  image.capsules[id].settings['placement.shown'] = { policy: 'on', layers: { own: { value: false } } }
}
test('a stored-value error on a capsule the frame doesn\'t draw shows on the app root, naming the capsule', () => {
  const { container } = view([stored('cas.header', 'layout.thickness', 'shared', 'wide')], hide('cas.header'))
  expect(section(container, 'cas.header')).toBeNull()
  expect(alerts(section(container, 'cas.app')).some(text => text.startsWith('cas.header: layout.thickness'))).toBe(true)
})

test('a stored-value error still shows when the app root itself is not shown', () => {
  view([stored(NAV, 'layout.thickness', 'personal', 'wide')], hide('cas.app'))
  expect(screen.getAllByRole('alert').some(alert => alert.textContent?.includes(`${NAV}: layout.thickness`))).toBe(true)
})

test('a stored-value error on an inactive page shows on the app root, and on the page once it is chosen', () => {
  const settings = 'cas.pages.settings'
  const { container, page } = view([stored(settings, 'lifecycle.removable', 'personal', 'yes')], undefined, 'cas.pages.home')
  expect(section(container, settings)).toBeNull()
  expect(onRoot(container, settings, 'lifecycle.removable')).toBe(1)
  page(settings)
  expect(alerts(section(container, settings)).some(text => text.startsWith('lifecycle.removable'))).toBe(true)
  expect(onRoot(container, settings, 'lifecycle.removable')).toBe(0)
  page('cas.pages.home')
  expect(onRoot(container, settings, 'lifecycle.removable')).toBe(1)
})

test('a stored-value error on a capsule inside a closed bar shows on the app root', () => {
  // cas.bar.right is a hover bar closed to nothing, so its dock isn't drawn until it opens.
  const { container } = view([stored('cas.dock', 'behaviour.tabs', 'personal', 'yes')])
  expect(section(container, 'cas.dock')).toBeNull()
  expect(onRoot(container, 'cas.dock', 'behaviour.tabs')).toBe(1)
})

test('a stored-value error on a capsule inside a bar closed to a strip shows on the app root', () => {
  const { container } = view([stored('cas.header.home', 'placement.order', 'shared', 'first')],
    compiled('cas.header', { 'behaviour.show': 'slide', 'behaviour.closed': 'strip' }))
  expect(section(container, 'cas.header')!.dataset.form).toBe('strip')
  expect(section(container, 'cas.header.home')).toBeNull()
  expect(onRoot(container, 'cas.header.home', 'placement.order')).toBe(1)
})

test('a stored-value error shows on a capsule whose content fails', () => {
  const { container } = view([stored(NAV, 'layout.thickness', 'personal', 'wide')], image => {
    (image.capsules[NAV].declaration as Fields).content = 'not an object'
  })
  const shown = alerts(section(container, NAV))
  expect(shown).toContain('Renderer content must be an object.')
  expect(shown.some(text => text.startsWith('layout.thickness'))).toBe(true)
  expect(onRoot(container, NAV, 'layout.thickness')).toBe(0)
})

test('the app shows a stored-value error on a hidden bar it loaded from the store, with its runtime running', async () => {
  const { container } = startWithRuntime([stored(BOTTOM, 'behaviour.closed', 'personal', 'hidden'), stored(BOTTOM, 'layout.thickness', 'personal', 'wide')])
  await waitFor(() => expect(runtime.opened).toHaveLength(1))
  await waitFor(() => expect(alerts(section(container, BOTTOM)).some(text => text.includes('layout.thickness'))).toBe(true))
  expect(alerts(container).filter(text => text.includes('bar logic'))).toEqual([])
})

// ---------- finding 5: each value document is checked whole ----------
const NAV_VALUE = stored(NAV, 'layout.thickness', 'shared', 240)
const replyWith = (...docs: unknown[]) => fakeStore({ image: cas, reply: { setting_values: { body: JSON.stringify(docs.map((doc, i) => ({ ...row(NAV_VALUE, i), body: JSON.stringify(doc) }))) } } })
const without = (doc: ValueDocument, field: keyof ValueDocument) => { const copy: Partial<ValueDocument> = { ...doc }; delete copy[field]; return copy }
test.each<[string, unknown, RegExp]>([
  ['a personal value with no person', without(stored(NAV, 'layout.thickness', 'personal', 260), 'person'), /names no person/],
  ['a personal value with an empty person', stored(NAV, 'layout.thickness', 'personal', 260, { person: '' }), /names no person/],
  ['a locale value with no locale', stored(NAV, 'layout.thickness', 'locale', 260), /names no locale/],
  ['a locale value with a malformed locale', stored(NAV, 'layout.thickness', 'locale', 260, { locale: 'english' }), /not a capsuleer\/setting-value@1/],
  ['an override whose enabled is not a boolean', stored(NAV, 'layout.thickness', 'override', 260, { enabled: 'yes' as unknown as boolean }), /not a capsuleer\/setting-value@1/],
  ['a shared value with enabled', stored(NAV, 'layout.thickness', 'shared', 260, { enabled: true }), /only an override/],
  ['another person\'s personal value', stored(NAV, 'layout.thickness', 'personal', 260, { person: 'person.two' }), /another person/],
  ['a value with no revision', without(NAV_VALUE, 'revision'), /not a capsuleer\/setting-value@1/],
  ['a value with no changed_by', without(NAV_VALUE, 'changed_by'), /not a capsuleer\/setting-value@1/],
  ['a value with an unknown field', { ...NAV_VALUE, note: 'x' }, /not a capsuleer\/setting-value@1/],
  ['a value with an unknown scope', { ...NAV_VALUE, scope: 'team' }, /not a capsuleer\/setting-value@1/],
  ['a value whose capsule is not text', { ...NAV_VALUE, capsule: 7 }, /not a capsuleer\/setting-value@1/],
])('a malformed value document is refused: %s', async (_, doc, reason) => {
  await expect(loadStore(address(), replyWith(NAV_VALUE, doc).fetch)).rejects.toThrow(reason)
})

test('well-formed locale values and overrides with and without enabled load', async () => {
  const docs = [stored(NAV, 'layout.thickness', 'locale', 250, { locale: 'en-GB' }), stored(NAV, 'layout.thickness', 'override', 250, { enabled: false }),
    stored(NAV, 'layout.thickness', 'override', 250), stored(NAV, 'layout.thickness', 'system', 250)]
  const loaded = await loadStore(address(), replyWith(...docs).fetch)
  expect(loaded.values).toEqual(docs)
  // An override applies only when it says it is enabled.
  expect(setting(withStoredValues(loaded.image, loaded.values, PROFILE).image.capsules[NAV], 'layout.thickness')).toBe(248)
})
