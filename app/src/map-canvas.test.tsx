// trace: REQ-0008 ARC-0005 IMP-0012 IMP-0013 BRN-0124
// IMP-0012: on CAS's Map page the map's Structure | Canvas switch shows the zoom as boxes at their placement.map_position,
// or where the zoom diagram's columns put them, with ports, thin value wires, thick running order and links as labelled
// curves. Open, a double-click or Enter goes inside a box and the breadcrumb comes back out. Dragging a box saves its
// position as the person (set_setting); the toolbar's Undo runs the person's undo and History shows the History page.
// IMP-0013: New capsule makes a capsule where the person pointed, Move puts a box into another capsule, Delete removes it
// and the side card edits its intent and description, each shown at once and held until the image of its revision.
// The operations themselves are proved against a real store in app/convex/agent-tool.test.ts; here the store's side of
// runOperation is the boundary, so what the canvas sends is checked. The order tests (issue 895) run the real runOperation
// and operations against a store stand-in that answers a save when the test says.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { live } from './fixtures/live-connection'
import { autoPlaces, boxHeight, canvasLevel, lastOwnChange, makeable, SIZE } from './map-canvas'
import { StoreRefused } from './store'
import { word, type Fills } from './words'
import cas from '../cas-image.json'
import demo from '../demo-image.json'

const run = vi.hoisted(() => vi.fn())
const storeCall = vi.hoisted(() => vi.fn())
vi.mock('./map-operations', () => ({ runOperation: run }))
vi.mock('./store', async original => ({ ...await original<typeof import('./store')>(), callStore: storeCall }))
vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(async () => {
  live.reset()
  run.mockReset()
  storeCall.mockReset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const MAP = 'cas.pages.map', TEA = 'tea.app', SCRIPT = 'cas.pages.tea.brew_script', GUIDE = 'tea.pages.guide'
const image = () => structuredClone(cas) as unknown as AppImage
const say = (key: string, values?: Fills) => word(cas as unknown as AppImage, 'en-GB', key, values)
const tree = () => document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
const box = (id: string) => tree().querySelector<HTMLElement>(`[data-map-canvas-box="${CSS.escape(id)}"]`)!
// A capsule's own value of a setting, as capc compiles a declaration's values (its own layer); capc lists a setting on a
// capsule only where some layer gives it a value.
const own = (drawn: AppImage, id: string, setting: string, value: unknown) => {
  const entry = drawn.capsules[id].settings[setting] ??= { policy: 'on', layers: {} }
  entry.layers = { ...entry.layers, own: { value } }
}
// A store the canvas saves through; its address names the person.
const store = { address: { store: 'http://store.test', db: 'dev', profile: 'person.one' }, revision: 14, rows: [], values: [],
  refresh: vi.fn(async () => undefined) }
const canvas = (drawn = image(), withStore = false) => {
  const view = render(<ImageView image={drawn} pageId={MAP} {...withStore && { store }} />)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.views.canvas') }))
  return view
}
// jsdom has no PointerEvent, so a pointer event is a mouse event carrying its pointerId, as the browser's does.
const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }), { pointerId })
const press = (id: string, pointerId: number, x: number, y: number) => fireEvent(box(id), pointer('pointerdown', pointerId, x, y))
const follow = (type: string, pointerId: number, x: number, y: number) => act(async () => { window.dispatchEvent(pointer(type, pointerId, x, y)) })
const open = (id: string) => { fireEvent.focus(box(id)); fireEvent.keyDown(box(id), { key: 'Enter' }) }

test('the switch sits in the map\'s heading; Canvas draws the store\'s apps as boxes and Structure the tree again', () => {
  render(<ImageView image={image()} pageId={MAP} />)
  const switcher = within(tree()).getByRole('group', { name: say('cas.map.view') })
  expect(switcher.closest('.capsule-heading')).not.toBeNull()
  expect(within(switcher).getByRole('button', { name: say('cas.map.views.structure') })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(within(switcher).getByRole('button', { name: say('cas.map.views.canvas') }))
  expect(tree().querySelector('[role="tree"]')).toBeNull()
  const apps = [...tree().querySelectorAll('[data-map-canvas-box]')].map(each => each.getAttribute('data-map-canvas-box')!)
  expect(apps).toContain(TEA)
  expect(apps).toContain('cas.app')
  // Beside the apps, only the world's Platform settings (REQ-0010 step 5).
  expect(apps.every(id => (cas as unknown as AppImage).capsules[id].renderer === 'app' || id === 'platform.settings')).toBe(true)
  expect(apps.filter(id => (cas as unknown as AppImage).capsules[id].renderer !== 'app')).toEqual(['platform.settings'])
  expect(box(TEA)).toHaveTextContent(say('cas.map.canvas.inside.many', { count: 4 }))
  fireEvent.click(within(switcher).getByRole('button', { name: say('cas.map.views.structure') }))
  expect(tree().querySelector('[role="tree"]')).not.toBeNull()
})

test('a box with a map position is drawn there; one without is placed by the diagram\'s columns', () => {
  const drawn = image()
  own(drawn, SCRIPT, 'placement.map_position', { x: 640, y: 300 })
  canvas(drawn)
  open(TEA)
  expect(box(SCRIPT)).toHaveStyle({ left: '640px', top: '300px' })
  const places = autoPlaces(canvasLevel(drawn, TEA, 'en-GB', say))
  expect(box(GUIDE)).toHaveStyle({ left: `${places.get(GUIDE)!.x}px`, top: `${places.get(GUIDE)!.y}px` })
  expect(places.get(GUIDE)!.x).toBe(SIZE.left)
})

test('a map position shipped in the CAS or demo world draws its box clear of every other box (IMP-0017 review)', () => {
  // Jot's example position once sat on CAS's own app box (and the climate app's in the demo world) on the top level.
  for (const shipped of [cas, demo] as unknown as AppImage[]) {
    for (const at of [undefined, 'pair.jot.app']) {
      const level = canvasLevel(shipped, at, 'en-GB', say), auto = autoPlaces(level)
      const drawn = level.boxes.map(each => ({ id: each.id, saved: each.saved !== undefined, h: boxHeight(each), ...each.saved ?? auto.get(each.id)! }))
      expect(drawn.some(each => each.saved)).toBe(true)
      for (const a of drawn.filter(each => each.saved)) for (const b of drawn) if (a.id !== b.id)
        expect(a.x < b.x + SIZE.width && b.x < a.x + SIZE.width && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} over ${b.id}`).toBe(false)
    }
  }
})

test('Enter, a double-click or Open goes inside a box; the breadcrumb and Escape come back out', () => {
  canvas()
  open(TEA)
  expect(tree().querySelector(`[data-map-crumb="${TEA}"]`)).toHaveAttribute('aria-current', 'location')
  fireEvent.doubleClick(box(SCRIPT))
  expect(tree().querySelector(`[data-map-crumb="${SCRIPT}"]`)).toHaveAttribute('aria-current', 'location')
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'Escape' })
  expect(tree().querySelector(`[data-map-crumb="${TEA}"]`)).toHaveAttribute('aria-current', 'location')
  press(SCRIPT, 1, 0, 0)
  const actions = within(tree()).getByRole('toolbar', { name: say('cas.map.canvas.actions', { title: box(SCRIPT).getAttribute('aria-label')! }) })
  fireEvent.click(within(actions).getByRole('button', { name: say('cas.map.canvas.open') }))
  expect(tree().querySelector(`[data-map-crumb="${SCRIPT}"]`)).toHaveAttribute('aria-current', 'location')
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.all') }))
  expect(box(TEA)).toBeInTheDocument()
})

test('a script\'s canvas draws thin value wires, thick running order from each exit, and its ports; no handles anywhere', () => {
  canvas()
  open(TEA)
  open(SCRIPT)
  const wires = [...tree().querySelectorAll<SVGPathElement>('[data-map-canvas-wire]')]
  expect(wires.some(each => each.dataset.mapCanvasWire === 'value' && each.classList.contains('map-canvas-value'))).toBe(true)
  expect(wires.some(each => each.dataset.mapCanvasWire === 'order' && each.classList.contains('map-canvas-order'))).toBe(true)
  const level = canvasLevel(cas as unknown as AppImage, SCRIPT, 'en-GB', say)
  const step = level.boxes.find(each => each.exits.length > 0)!
  for (const exit of step.exits) expect(box(step.id).querySelector(`[data-map-canvas-port="exit:${exit}"]`)).toHaveTextContent(exit)
  const ported = level.boxes.find(each => each.outs.length > 0)!
  expect(box(ported.id).querySelector(`[data-map-canvas-port="out:${ported.outs[0].name}"]`)).not.toBeNull()
  expect(tree().querySelector('[data-map-canvas] :is([data-docked-grip], [class*="handle"], [class*="grip"])')).toBeNull()
})

test('a link is a curve labelled with its relation between the boxes it joins, not a box', () => {
  const drawn = image()
  const idea = (id: string) => {
    drawn.capsules[id] = structuredClone(drawn.capsules[GUIDE])
    Object.assign(drawn.capsules[id], { declaration: { ...drawn.capsules[id].declaration, id, type: { id: 'text', version: 1 } },
      home: { capsule: TEA, revision: 1, host: 'contents' }, renderer: 'text', ports: [] })
  }
  for (const id of ['plan.form', 'plan.slots', 'plan.link']) idea(id)
  own(drawn, 'plan.link', 'structure.link_from', 'plan.form')
  own(drawn, 'plan.link', 'structure.link_to', 'plan.slots')
  own(drawn, 'plan.link', 'structure.link_relation', 'part_of')
  canvas(drawn)
  open(TEA)
  expect(box('plan.link')).toBeNull()
  expect(tree().querySelector('[data-map-canvas-link="plan.link"]')).toHaveClass('map-canvas-part_of')
  expect(tree().querySelector('[data-map-canvas-chip="plan.link"]')).toHaveTextContent(say('cas.map.canvas.relation.part_of'))
  // The layout puts the link's two ends in columns one after the other.
  expect(Number.parseInt(box('plan.slots').style.left)).toBeGreaterThan(Number.parseInt(box('plan.form').style.left))
})

test('a link or binding whose end is in a hidden capsule, or is another link, draws no line, and the canvas still draws', () => {
  const drawn = image()
  const idea = (id: string) => {
    drawn.capsules[id] = structuredClone(drawn.capsules[GUIDE])
    Object.assign(drawn.capsules[id], { declaration: { ...drawn.capsules[id].declaration, id, type: { id: 'text', version: 1 } },
      home: { capsule: TEA, revision: 1, host: 'contents' }, renderer: 'text', ports: [] })
  }
  for (const id of ['plan.form', 'plan.gone', 'plan.link', 'plan.meta', 'plan.hidden_link']) idea(id)
  // A transient capsule the person hid (src/shown.ts): gone for them, so the map draws no box for it.
  for (const [name, value] of [['lifecycle.transient', true], ['placement.shown', false], ['lifecycle.removable', true], ['lifecycle.protected', false]] as const)
    drawn.capsules['plan.gone'].settings[name] = { policy: 'on', layers: { own: { value } } } as never
  own(drawn, 'plan.hidden_link', 'structure.link_from', 'plan.form')
  own(drawn, 'plan.hidden_link', 'structure.link_to', 'plan.gone')
  own(drawn, 'plan.link', 'structure.link_from', 'plan.form')
  own(drawn, 'plan.link', 'structure.link_to', GUIDE)
  own(drawn, 'plan.meta', 'structure.link_from', 'plan.form')
  own(drawn, 'plan.meta', 'structure.link_to', 'plan.link')
  ;(drawn.capsules[GUIDE].declaration as Record<string, unknown>).bindings = [{ port: 'x', source: { kind: 'variable', ref: 'plan.gone' } }]
  canvas(drawn)
  open(TEA)
  expect(box('plan.form')).toBeInTheDocument()
  expect(box('plan.gone')).toBeNull()
  expect(tree().querySelector('[data-map-canvas-link="plan.link"]')).not.toBeNull()
  expect(tree().querySelector('[data-map-canvas-link="plan.hidden_link"]')).toBeNull()
  expect(tree().querySelector('[data-map-canvas-link="plan.meta"]')).toBeNull()
})

test('dragging a box by its body saves where it was dropped as the person\'s set_setting, and a refusal puts it back', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] })
  canvas(image(), true)
  open(TEA)
  const start = { x: Number.parseInt(box(SCRIPT).style.left), y: Number.parseInt(box(SCRIPT).style.top) }
  press(SCRIPT, 7, 100, 100)
  await follow('pointermove', 7, 230, 160)
  expect(box(SCRIPT)).toHaveStyle({ left: `${start.x + 130}px`, top: `${start.y + 60}px` })
  await follow('pointerup', 7, 240, 170)
  const at = { x: start.x + 140, y: start.y + 70 }
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: SCRIPT, setting: 'placement.map_position', value: at },
    expect.anything(), 'en-GB')
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  expect(box(SCRIPT)).toHaveStyle({ left: `${at.x}px`, top: `${at.y}px` })
  // A press that doesn't move is a selection, not a move.
  run.mockClear()
  press(GUIDE, 8, 10, 10)
  await follow('pointerup', 8, 11, 11)
  expect(run).not.toHaveBeenCalled()
  expect(box(GUIDE)).toHaveAttribute('data-selected')
  // Refused: the box goes back and the reason shows on the canvas.
  run.mockResolvedValue({ content: [{ type: 'text', text: 'Nothing was written.' }], isError: true })
  const guide = { left: box(GUIDE).style.left, top: box(GUIDE).style.top }
  press(GUIDE, 9, 0, 0)
  await follow('pointermove', 9, 50, 50)
  await follow('pointerup', 9, 50, 50)
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent('Nothing was written.'))
  expect(box(GUIDE)).toHaveStyle(guide)
})

// The store gives out a commit's image a while after it: the canvas keeps a dropped box where it was dropped until it
// draws a world at least as new as the move's own revision, and from then draws what that world holds, even when that
// never shows the dropped place (an Undo, or another position given to the box, before the move's image arrived).
test.each([
  ['an Undo puts the box back', undefined],
  ['another position is given to the box', { x: 900, y: 40 }],
])('a dropped box goes where the image says once the image is of its move\'s world or newer: %s', async (_, after) => {
  run.mockImplementation(async (_address: unknown, action: string) => ({ content: [{ type: 'text',
    text: JSON.stringify(action === 'undo' ? { undid: 15, intent: 'Set' } : { revision: 15, intent: 'Set', capsule: SCRIPT }) }] }))
  const view = canvas(image(), true)
  open(TEA)
  const start = { left: box(SCRIPT).style.left, top: box(SCRIPT).style.top }
  press(SCRIPT, 4, 100, 100)
  await follow('pointermove', 4, 200, 150)
  await follow('pointerup', 4, 200, 150)
  const dropped = { left: `${Number.parseInt(start.left) + 100}px`, top: `${Number.parseInt(start.top) + 50}px` }
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  // An image of the world from before the move doesn't send the box back while the move's image is still to come.
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 14 }} />)
  expect(box(SCRIPT)).toHaveStyle(dropped)
  if (!after) fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(run).toHaveBeenCalledTimes(after ? 1 : 2))
  // The next image is of the world after the Undo (or the other change): it never held the dropped place.
  const next = image()
  if (after) own(next, SCRIPT, 'placement.map_position', after)
  view.rerender(<ImageView image={next} pageId={MAP} store={{ ...store, revision: 16 }} />)
  expect(box(SCRIPT)).toHaveStyle(after ? { left: `${after.x}px`, top: `${after.y}px` } : start)
})

// The store's revision moves on at the move's commit, its image (which holds a capsule's own values) only once emitted:
// a read in between draws the old image at the move's world revision, and the box stays where it was dropped.
test('a dropped box stays where it was dropped while the store is at its move\'s revision but its image is older', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({ revision: 15, intent: 'Set', capsule: SCRIPT }) }] })
  const view = canvas(image(), true)
  open(TEA)
  const start = { left: box(SCRIPT).style.left, top: box(SCRIPT).style.top }
  press(SCRIPT, 5, 100, 100)
  await follow('pointermove', 5, 200, 150)
  await follow('pointerup', 5, 200, 150)
  const dropped = { left: `${Number.parseInt(start.left) + 100}px`, top: `${Number.parseInt(start.top) + 50}px` }
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 15, image: 14 }} />)
  expect(box(SCRIPT)).toHaveStyle(dropped)
  const moved = image()
  own(moved, SCRIPT, 'placement.map_position', { x: Number.parseInt(dropped.left), y: Number.parseInt(dropped.top) })
  view.rerender(<ImageView image={moved} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(box(SCRIPT)).toHaveStyle(dropped)
})

test('a box dragged past the canvas top left saves 0, 0, the least placement.map_position takes', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] })
  canvas(image(), true)
  open(TEA)
  press(SCRIPT, 3, 500, 500)
  await follow('pointermove', 3, -900, -900)
  await follow('pointerup', 3, -900, -900)
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: SCRIPT, setting: 'placement.map_position', value: { x: 0, y: 0 } },
    expect.anything(), 'en-GB')
})

test('the toolbar\'s Undo runs the person\'s undo, and History shows the History page', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: '{}' }] })
  canvas(image(), true)
  const bar = within(tree()).getByRole('toolbar', { name: say('cas.map.canvas.toolbar') })
  expect(bar).toHaveTextContent(say('cas.map.canvas.revision', { revision: 14 }))
  fireEvent.click(within(bar).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(run).toHaveBeenCalledWith(store.address, 'undo', {}, expect.anything(), 'en-GB'))
  fireEvent.click(within(bar).getByRole('button', { name: say('cas.map.canvas.history') }))
  await waitFor(() => expect(document.querySelector('[data-capsule-id="cas.pages.revisions.list"]')).not.toBeNull())
})

test('the last own change is the person\'s newest that no undo of theirs has undone', () => {
  const entry = (revision: number, name: string, id = 'p') => ({ revision, name, made_by: { kind: 'person', id }, saved_ms: 0, intent: name,
    counts: {} as never })
  expect(lastOwnChange([entry(5, 'undo.4'), entry(4, 'set'), entry(3, 'set', 'q'), entry(2, 'move')], 'p')?.revision).toBe(2)
  expect(lastOwnChange([entry(1, 'undo.1')], 'p')).toBeUndefined()
})

// A store stand-in for the order tests (issue 895): it holds the world's revision and History, gives client_world with the
// dragged capsule and the setting it takes, and refuses a change set whose base revision the world has moved on from, as
// the store does. A change set waits for answer() before it is taken, as a save that takes a while to reach the store;
// with moveFirst the agent's change lands while the first one waits.
type Line = { revision: number; name: string; made_by: { kind: string; id: string }; intent: string }
function standIn(moveFirst = false) {
  const me = { kind: 'person', id: store.address.profile }
  const world = { revision: 14, history: [{ revision: 13, name: 'person.set_setting', made_by: me, intent: 'Set' }] as Line[], undid: [] as number[] }
  let answer = () => {}, sets = 0
  const answered = new Promise<void>(resolve => { answer = resolve })
  const doc = (value: unknown) => JSON.stringify(value)
  storeCall.mockImplementation(async (_address: unknown, name: string, args: Record<string, unknown>) => {
    if (name === 'client_world') return doc({ world_revision: world.revision, documents: [
      ['capsule', doc({ schema: 'capsuleer/capsule@1', id: SCRIPT, revision: 1, type: { id: 'script', version: 1 } })],
      ['settings', doc({ schema: 'capsuleer/setting-catalogue@1', settings: [{ id: 'placement.map_position' }] })]] })
    if (name === 'history') return [...world.history].reverse()
    if (name === 'undo_change_set') {
      world.undid.push(args.revision as number)
      world.history.push({ revision: ++world.revision, name: `undo.${String(args.revision)}`, made_by: me, intent: 'Undo' })
      return null
    }
    if (name !== 'apply_change_set') throw new Error(name)
    await answered
    if (moveFirst && sets++ === 0) world.history.push({ revision: ++world.revision, name: 'agent.set_setting', made_by: { kind: 'agent', id: 'agent.claude' }, intent: 'Set' })
    const set = JSON.parse(args.change_set as string) as { base_world_revision: number; made_by: Line['made_by']; intent: string }
    if (set.base_world_revision !== world.revision) throw new StoreRefused('{"refusals":[{"code":"R_WORLD_REVISION"}]}',
      `R_WORLD_REVISION: the change set is based on revision ${set.base_world_revision}; the world is at ${world.revision}`)
    world.history.push({ revision: ++world.revision, name: args.name as string, made_by: set.made_by, intent: set.intent })
    return null
  })
  return { world, answer }
}
const realOperations = async () => {
  store.refresh.mockClear()
  run.mockImplementation((await vi.importActual<typeof import('./map-operations')>('./map-operations')).runOperation)
}
const dragScript = async (pointerId: number) => {
  press(SCRIPT, pointerId, 100, 100)
  await follow('pointermove', pointerId, 200, 150)
  await follow('pointerup', pointerId, 200, 150)
}

test('an Undo pressed while a drag\'s save is still out undoes that drag once it lands, and the drag is not refused', async () => {
  await realOperations()
  const { world, answer } = standIn()
  canvas(image(), true)
  open(TEA)
  await dragScript(11)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(world.undid).toEqual([])
  answer()
  await waitFor(() => expect(world.undid).toEqual([15]))
  expect(world.history.map(line => [line.revision, line.name])).toEqual([[13, 'person.set_setting'], [15, 'person.set_setting'], [16, 'undo.15']])
  expect(within(tree()).queryByRole('alert')).toBeNull()
})

test('a drag whose world moved on before its save arrived is made again on the newer world, not refused', async () => {
  await realOperations()
  const { world, answer } = standIn(true)
  canvas(image(), true)
  open(TEA)
  const start = { x: Number.parseInt(box(SCRIPT).style.left), y: Number.parseInt(box(SCRIPT).style.top) }
  answer()
  await dragScript(12)
  await waitFor(() => expect(world.revision).toBe(16))
  expect(world.history.at(-1)).toMatchObject({ revision: 16, name: 'person.set_setting', made_by: { kind: 'person', id: store.address.profile } })
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  expect(within(tree()).queryByRole('alert')).toBeNull()
  expect(box(SCRIPT)).toHaveStyle({ left: `${start.x + 100}px`, top: `${start.y + 50}px` })
})

// IMP-0013: building on the canvas. A capsule the image doesn't hold yet, as the store's next image would draw it.
const sheet = () => tree().querySelector<HTMLElement>('.map-canvas-sheet')!
const crumb = (id: string) => tree().querySelector(`[data-map-crumb="${CSS.escape(id)}"]`)!.textContent!
const reply = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
const NO = 'Nothing was written. R_TEST: no'
function addCapsule(drawn: AppImage, id: string, type: string, title: string, at?: { x: number; y: number }) {
  drawn.capsules[id] = structuredClone(drawn.capsules[GUIDE])
  Object.assign(drawn.capsules[id], { declaration: { ...drawn.capsules[id].declaration, id, type: { id: type, version: 1 } },
    home: { capsule: TEA, revision: 1, host: 'contents' }, renderer: type, ports: [], text: { title_key: `${id}.title` } })
  drawn.text['en-GB'][`${id}.title`] = { text: title }
  if (at) own(drawn, id, 'placement.map_position', at)
}

test('the types New capsule offers are those the viewed capsule\'s hosts accept, each with the operation that makes it', () => {
  const types = (id?: string) => makeable(image(), id)
  expect(types(undefined)).toEqual([])
  const app = types(TEA)
  expect(app.slice(0, 5).map(each => each.type)).toEqual(['app', 'group', 'program', 'script', 'text'])
  expect(app).toEqual(expect.arrayContaining([{ type: 'group', op: 'create' }, { type: 'script', op: 'add_script' }, { type: 'variable', op: 'add_variable' }]))
  expect(app.some(each => ['step', 'rule', 'cell', 'use', 'secret', 'layout'].includes(each.type))).toBe(false)
  expect(types(SCRIPT)).toEqual([{ type: 'step', op: 'add_step' }, { type: 'rule', op: 'add_rule' }])
})

test('New capsule makes a group where the person pointed: drawn there at once, selected, held until the image of its revision', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Create', capsule: 'tea.plan', host: 'contents' }))
  const view = canvas(image(), true)
  open(TEA)
  fireEvent.doubleClick(sheet(), { clientX: 700, clientY: 320 })
  const card = within(tree()).getByRole('dialog', { name: say('cas.map.canvas.new.title', { title: crumb(TEA) }) })
  expect(card).toHaveTextContent(say('cas.map.canvas.new.at', { x: 700, y: 320 }))
  expect(within(card).getByRole('radio', { name: say('type.group') })).toHaveAttribute('aria-checked', 'true')
  // A name is needed: Create without one says so and makes nothing.
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  expect(within(card).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.new.empty'))
  expect(run).not.toHaveBeenCalled()
  fireEvent.change(within(card).getByRole('textbox', { name: say('cas.map.canvas.new.name') }), { target: { value: 'Plan' } })
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  const why = { name: 'Plan', type: say('type.group'), parent: crumb(TEA) }
  expect(run).toHaveBeenCalledWith(store.address, 'create', { type: 'group', parent: TEA, name: 'Plan', intent: say('cas.map.canvas.made.intent', why),
    description: say('cas.map.canvas.made.description', why), settings: { 'placement.map_position': { x: 700, y: 320 } } }, expect.anything(), 'en-GB')
  await waitFor(() => expect(box('tea.plan')).toHaveStyle({ left: '700px', top: '320px' }))
  expect(box('tea.plan')).toHaveAttribute('data-selected')
  expect(box('tea.plan')).toHaveTextContent('Plan')
  // Selected, it shows its bar and side card, and no handle of any kind.
  expect(within(within(tree()).getByRole('toolbar', { name: say('cas.map.canvas.actions', { title: 'Plan' }) })).getAllByRole('button').map(each => each.textContent))
    .toEqual([say('cas.map.canvas.open'), say('cas.map.canvas.move'), say('cas.map.canvas.delete')])
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: 'Plan' }) })
  expect(side).toHaveTextContent(say('cas.map.canvas.side.at', { x: 700, y: 320 }))
  expect(within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') })).toHaveValue(say('cas.map.canvas.made.intent', why))
  expect(tree().querySelector('[data-map-canvas] :is([data-docked-grip], [class*="handle"], [class*="grip"])')).toBeNull()
  // An image from before the create doesn't take the box away; the image of its revision draws it as the world holds it.
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 15, image: 14 }} />)
  expect(box('tea.plan')).toHaveStyle({ left: '700px', top: '320px' })
  const made = image()
  addCapsule(made, 'tea.plan', 'group', 'Plan', { x: 700, y: 320 })
  view.rerender(<ImageView image={made} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(box('tea.plan')).toHaveStyle({ left: '700px', top: '320px' })
  expect(box('tea.plan')).not.toHaveAttribute('data-pending')
  // From then on the canvas draws what the world holds: a newer image without it has it gone.
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 16, image: 16 }} />)
  expect(box('tea.plan')).toBeNull()
})

test('N opens New capsule; in a script it offers a step and a rule, and a refused create adds nothing and shows the reason', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: NO }], isError: true })
  canvas(image(), true)
  open(TEA)
  open(SCRIPT)
  const before = tree().querySelectorAll('[data-map-canvas-box]').length
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'n' })
  const card = within(tree()).getByRole('dialog', { name: say('cas.map.canvas.new.title', { title: crumb(SCRIPT) }) })
  expect(within(card).getAllByRole('radio').filter(each => each.hasAttribute('data-map-canvas-make')).map(each => each.textContent))
    .toEqual([say('type.step'), say('type.rule')])
  fireEvent.click(within(card).getByRole('radio', { name: say('cas.map.canvas.new.do.show') }))
  fireEvent.change(within(card).getByRole('combobox', { name: say('cas.map.canvas.new.target') }), { target: { value: GUIDE } })
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  expect(run).toHaveBeenCalledWith(store.address, 'add_step', { script: SCRIPT, step: { do: 'show', capsule: GUIDE },
    settings: { 'placement.map_position': expect.objectContaining({ y: SIZE.top }) } }, expect.anything(), 'en-GB')
  const shipped = cas as unknown as AppImage, guide = shipped.text['en-GB'][shipped.capsules[GUIDE].text.title_key].text
  const title = say('cas.operation.made.step.show.title', { capsule: guide })
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.new.failed', { name: title, reason: NO })))
  expect(tree().querySelectorAll('[data-map-canvas-box]')).toHaveLength(before)
  // Escape closes the card without leaving the level.
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'n' })
  expect(within(tree()).getByRole('dialog')).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(within(tree()).queryByRole('dialog')).toBeNull()
  expect(tree().querySelector(`[data-map-crumb="${SCRIPT}"]`)).toHaveAttribute('aria-current', 'location')
})

// Review of PR 902: add_step answers with the script as well as the step, and the made box took the script's id, so a
// Delete pressed on it before its image arrived deleted the whole script.
test('a step made on a script\'s canvas is held as the step add_step made, not its script', async () => {
  const step = `${SCRIPT}.show-guide`
  run.mockImplementation(async (_address: unknown, action: string) => reply(action === 'add_step'
    ? { revision: 15, intent: 'Add a step', script: SCRIPT, step } : { revision: 16, intent: 'Delete', deleted: [step] }))
  canvas(image(), true)
  open(TEA)
  open(SCRIPT)
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'n' })
  const card = within(tree()).getByRole('dialog')
  fireEvent.change(within(card).getByRole('combobox', { name: say('cas.map.canvas.new.target') }), { target: { value: GUIDE } })
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  await waitFor(() => expect(box(step)).toHaveAttribute('data-selected'))
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  await waitFor(() => expect(run).toHaveBeenCalledWith(store.address, 'delete', { capsule: step }, expect.anything(), 'en-GB'))
})

test('Move puts a box into a capsule the person picks and Delete removes one, each gone at once; Undo of the delete brings it back', async () => {
  run.mockImplementation(async (_address: unknown, action: string) => reply(action === 'move' ? { revision: 15, intent: 'Move', capsule: GUIDE }
    : action === 'delete' ? { revision: 16, intent: 'Delete', deleted: [SCRIPT] } : { undid: 16, intent: 'Delete' }))
  canvas(image(), true)
  open(TEA)
  press(GUIDE, 1, 0, 0)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.move') }))
  const list = within(tree()).getByRole('dialog', { name: say('cas.map.canvas.move.title', { title: box(GUIDE).getAttribute('aria-label')! }) })
  // Only a capsule whose host takes a page is offered: never the script, whose steps hold none.
  expect(list.querySelector(`[data-map-canvas-into="${SCRIPT}"]`)).toBeNull()
  const into = list.querySelector<HTMLElement>('[data-map-canvas-into]')!
  fireEvent.click(into)
  expect(run).toHaveBeenCalledWith(store.address, 'move', { capsule: GUIDE, into: into.dataset.mapCanvasInto }, expect.anything(), 'en-GB')
  expect(box(GUIDE)).toBeNull()
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  expect(box(GUIDE)).toBeNull()
  const at = { left: box(SCRIPT).style.left, top: box(SCRIPT).style.top }
  press(SCRIPT, 2, 0, 0)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  expect(box(SCRIPT)).toBeNull()
  await waitFor(() => expect(run).toHaveBeenCalledWith(store.address, 'delete', { capsule: SCRIPT }, expect.anything(), 'en-GB'))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(box(SCRIPT)).toHaveStyle(at))
  expect(box(GUIDE)).toBeNull()
})

// Found live: an Undo pressed after the image of the delete had arrived waited for the next image before the box came back.
test('Undo of a delete whose image has arrived brings the box back at once, before the image of the Undo', async () => {
  run.mockImplementation(async (_address: unknown, action: string) => reply(action === 'delete' ? { revision: 15, intent: 'Delete', deleted: [SCRIPT] }
    : { undid: 15, intent: 'Delete' }))
  const view = canvas(image(), true)
  open(TEA)
  const at = { left: box(SCRIPT).style.left, top: box(SCRIPT).style.top }
  press(SCRIPT, 1, 0, 0)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  const without = image()
  delete without.capsules[SCRIPT]
  view.rerender(<ImageView image={without} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(box(SCRIPT)).toBeNull()
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(box(SCRIPT)).toHaveStyle(at))
  // Held until the image of the Undo's revision, then drawn as the world holds it.
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 16, image: 16 }} />)
  expect(box(SCRIPT)).toHaveStyle(at)
})

test('a refused move or delete puts the box back with the reason', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: NO }], isError: true })
  canvas(image(), true)
  open(TEA)
  const script = box(SCRIPT).getAttribute('aria-label')!, guide = box(GUIDE).getAttribute('aria-label')!
  press(SCRIPT, 1, 0, 0)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.delete_failed', { title: script, reason: NO })))
  expect(box(SCRIPT)).toBeInTheDocument()
  press(GUIDE, 2, 0, 0)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.move') }))
  fireEvent.click(tree().querySelector<HTMLElement>('[data-map-canvas-into]')!)
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.move_failed', { title: guide, reason: NO })))
  expect(box(GUIDE)).toBeInTheDocument()
})

test('a box made a moment ago can be deleted before the store has answered: the delete waits for its id', async () => {
  let answer: (value: unknown) => void = () => {}
  run.mockImplementation((_address: unknown, action: string) => action === 'create' ? new Promise(resolve => { answer = resolve })
    : Promise.resolve(reply({ revision: 16, intent: 'Delete', deleted: ['tea.plan'] })))
  canvas(image(), true)
  open(TEA)
  fireEvent.doubleClick(sheet(), { clientX: 700, clientY: 320 })
  fireEvent.change(within(tree()).getByRole('textbox', { name: say('cas.map.canvas.new.name') }), { target: { value: 'Plan' } })
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  expect(tree().querySelector('[data-map-canvas-box][data-pending]')).toHaveTextContent('Plan')
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  expect(tree().querySelector('[data-map-canvas-box][data-pending]')).toBeNull()
  expect(run).toHaveBeenCalledTimes(1)
  await act(async () => { answer(reply({ revision: 15, intent: 'Create', capsule: 'tea.plan', host: 'contents' })) })
  await waitFor(() => expect(run).toHaveBeenCalledWith(store.address, 'delete', { capsule: 'tea.plan' }, expect.anything(), 'en-GB'))
  expect(box('tea.plan')).toBeNull()
})

test('the side card shows a box\'s type, position and ports, and saves its intent as the person\'s set_setting on leaving the field', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Set', capsule: GUIDE }))
  canvas(image(), true)
  open(TEA)
  press(GUIDE, 1, 0, 0)
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: box(GUIDE).getAttribute('aria-label')! }) })
  expect(side).toHaveTextContent(say('type.page'))
  expect(side).toHaveTextContent(say('cas.map.canvas.side.laid_out'))
  const intent = within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') })
  expect(intent).toHaveValue('Say how long each tea steeps.')
  fireEvent.change(intent, { target: { value: 'Say how long each kind of tea steeps.' } })
  fireEvent.blur(intent)
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: GUIDE, setting: 'text.intent', value: 'Say how long each kind of tea steeps.' },
    expect.anything(), 'en-GB')
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  expect(within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') })).toHaveValue('Say how long each kind of tea steeps.')
  // Leaving a field unchanged saves nothing.
  run.mockClear()
  fireEvent.blur(within(side).getByRole('textbox', { name: say('cas.map.canvas.side.description') }))
  expect(run).not.toHaveBeenCalled()
})

// The app's keys (src/keys.ts) send focus back to the capsule from anything inside it that is not a focus stop, so a
// field that is not one can't be typed in (PR 902 final review).
test('the fields of the New capsule card and of the side card keep the focus a person gives them', () => {
  canvas(image(), true)
  open(TEA)
  fireEvent.doubleClick(sheet(), { clientX: 700, clientY: 320 })
  const card = within(tree()).getByRole('dialog', { name: say('cas.map.canvas.new.title', { title: crumb(TEA) }) })
  for (const each of [within(card).getByRole('textbox', { name: say('cas.map.canvas.new.name') }), ...within(card).getAllByRole('radio')]) {
    each.focus()
    expect(document.activeElement).toBe(each)
  }
  fireEvent.keyDown(card, { key: 'Escape' })
  press(GUIDE, 1, 0, 0)
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: box(GUIDE).getAttribute('aria-label')! }) })
  for (const each of within(side).getAllByRole('textbox')) {
    each.focus()
    expect(document.activeElement).toBe(each)
  }
})

// A press on another box leaves the side card's field first (src/keys.ts moves focus to the pressed capsule), so what was
// typed is saved before the selection changes; the field must be a focus stop for that to hold (PR 902 review).
test('a side card edit is saved when another box is pressed before the field is left', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Set', capsule: GUIDE }))
  canvas(image(), true)
  open(TEA)
  press(GUIDE, 1, 0, 0)
  await follow('pointerup', 1, 0, 0)
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: box(GUIDE).getAttribute('aria-label')! }) })
  const intent = within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') })
  intent.focus()
  fireEvent.change(intent, { target: { value: 'Say how long each kind of tea steeps.' } })
  const other = [...tree().querySelectorAll<HTMLElement>('[data-map-canvas-box]')].find(each => each.dataset.mapCanvasBox !== GUIDE)!
  fireEvent(other, pointer('pointerdown', 2, 0, 0))
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: GUIDE, setting: 'text.intent', value: 'Say how long each kind of tea steeps.' },
    expect.anything(), 'en-GB')
  await follow('pointerup', 2, 0, 0)
})

// IMP-0014: joining on the canvas. In the brew script a rule's out port is dragged to a step's in port (wire) and a step's
// exit to another step (order); the dashed line follows the pointer, letting go runs the operation as the person, and
// what was joined shows at once, held until the image of its change's revision, as a made box is.
const STEP = (name: string) => `${SCRIPT}.${name}`
const TRUE_RULE = STEP('yes'), FALSE_RULE = STEP('no'), NOW = STEP('now'), RESTED = STEP('set_rested'), SAID = STEP('set_said'), POTS = STEP('set_pots'), BUSY = STEP('busy')
const port = (id: string, key: string) => box(id).querySelector<HTMLElement>(`[data-map-canvas-port="${key}"]`)!
const corner = (id: string) => ({ x: Number.parseInt(box(id).style.left), y: Number.parseInt(box(id).style.top) })
// Where a box's in port row is on the sheet (its left half), and a point on the box's heading; jsdom puts the sheet at 0, 0.
const inAt = (id: string, row: number) => ({ x: corner(id).x + 30, y: corner(id).y + 1 + SIZE.head + SIZE.pad + row * SIZE.row + SIZE.row / 2 })
const headAt = (id: string) => ({ x: corner(id).x + 100, y: corner(id).y + 18 })
const startAt = (id: string, key: string, pointerId: number) => fireEvent(port(id, key), pointer('pointerdown', pointerId, 0, 0))
const wire = (from: string, to: string, kind = 'value') => tree().querySelector(`[data-map-canvas-wire="${kind}"][data-map-from="${CSS.escape(from)}"][data-map-to="${CSS.escape(to)}"]`)
const inScript = (withStore = true) => { const view = canvas(image(), withStore); open(TEA); open(SCRIPT); return view }

test('a step shows every exit its op leaves by, so one with no line yet can be joined; a box\'s body still drags it', () => {
  const level = canvasLevel(cas as unknown as AppImage, SCRIPT, 'en-GB', say)
  const exits = (id: string) => level.boxes.find(each => each.id === id)!.exits
  expect(exits(BUSY)).toEqual(['then', 'else'])
  expect(exits(SAID)).toEqual(['next'])
  expect(exits(STEP('end'))).toEqual([])
  expect(level.boxes.find(each => each.id === TRUE_RULE)!.exits).toEqual([])
  // Only a port or exit is dragged from: each that can be joined says so, and no handle of any kind is drawn.
  inScript()
  expect(port(TRUE_RULE, 'out:out')).toHaveAttribute('data-map-canvas-join')
  expect(port(BUSY, 'exit:then')).toHaveAttribute('data-map-canvas-join')
  expect(port(RESTED, 'in:value')).not.toHaveAttribute('data-map-canvas-join')
  expect(tree().querySelector('[data-map-canvas] :is([data-docked-grip], [class*="handle"], [class*="grip"])')).toBeNull()
})

test('a drag from a rule\'s out port to a step\'s in port draws a dashed wire to the pointer and wires them as the person, held until the image of its revision', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Wire', script: SCRIPT }))
  const view = inScript()
  const before = corner(TRUE_RULE)
  startAt(TRUE_RULE, 'out:out', 3)
  const to = inAt(RESTED, 0)
  await follow('pointermove', 3, to.x, to.y)
  expect(tree().querySelector('[data-map-canvas-drawing="wire"]')).not.toBeNull()
  expect(port(RESTED, 'in:value')).toHaveAttribute('data-aim', 'target')
  expect(port(TRUE_RULE, 'out:out')).toHaveAttribute('data-aim', 'source')
  expect(tree().querySelector('[data-map-canvas-tip]')).toHaveTextContent(say('cas.map.canvas.join.tip', { from: 'out', to: 'value' }))
  await follow('pointerup', 3, to.x, to.y)
  expect(run).toHaveBeenCalledWith(store.address, 'wire', { script: SCRIPT, from: { capsule: TRUE_RULE, port: 'out' }, to: { capsule: RESTED, port: 'value' } },
    expect.anything(), 'en-GB')
  // At once: the new wire, in place of the one the port held, and the rule's box neither moved nor drawing any more.
  expect(wire(TRUE_RULE, RESTED)).not.toBeNull()
  expect(wire(FALSE_RULE, RESTED)).toBeNull()
  expect(tree().querySelector('[data-map-canvas-drawing]')).toBeNull()
  expect(corner(TRUE_RULE)).toEqual(before)
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  // An image from before the wire keeps it; the image of its revision draws what the world holds.
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 15, image: 14 }} />)
  expect(wire(TRUE_RULE, RESTED)).not.toBeNull()
  view.rerender(<ImageView image={image()} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(wire(TRUE_RULE, RESTED)).toBeNull()
  expect(wire(FALSE_RULE, RESTED)).not.toBeNull()
})

test('a drag from a step\'s exit to another step joins them by order at once; a refused one goes back with the operation\'s reason', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Order', script: SCRIPT }))
  inScript()
  startAt(SAID, 'exit:next', 4)
  const to = headAt(POTS)
  await follow('pointermove', 4, to.x, to.y)
  expect(tree().querySelector('[data-map-canvas-drawing="order"]')).not.toBeNull()
  expect(box(POTS)).toHaveAttribute('data-aim', 'target')
  expect(tree().querySelector('[data-map-canvas-tip]')).toHaveTextContent(say('cas.map.canvas.join.order_tip', { exit: 'next', to: box(POTS).getAttribute('aria-label')! }))
  await follow('pointerup', 4, to.x, to.y)
  expect(run).toHaveBeenCalledWith(store.address, 'order', { script: SCRIPT, from: { step: SAID, exit: 'next' }, to: POTS }, expect.anything(), 'en-GB')
  expect(wire(SAID, POTS, 'order')).not.toBeNull()
  expect(wire(SAID, STEP('end'), 'order')).toBeNull()
  // Refused by the store: the line goes back and the reason shows.
  run.mockResolvedValue({ content: [{ type: 'text', text: 'The store refused this change; nothing was written.' }], isError: true })
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  startAt(BUSY, 'exit:then', 5)
  const said = headAt(SAID)
  await follow('pointermove', 5, said.x, said.y)
  await follow('pointerup', 5, said.x, said.y)
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.join.failed', { port: 'then',
    from: box(BUSY).getAttribute('aria-label')!, to: box(SAID).getAttribute('aria-label')!, reason: 'The store refused this change; nothing was written.' })))
  expect(wire(BUSY, SAID, 'order')).toBeNull()
  expect(wire(BUSY, STEP('end'), 'order')).not.toBeNull()
})

test('a wire between unlike value types: the tip says so, the port dims, and letting go is refused in the operation\'s words with nothing changed', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: 'The store refused this change; nothing was written.\nwire joins different value types or units' }], isError: true })
  inScript()
  startAt(NOW, 'out:out', 6)
  const to = inAt(RESTED, 0)
  await follow('pointermove', 6, to.x, to.y)
  expect(port(RESTED, 'in:value')).toHaveAttribute('data-aim', 'dim')
  expect(tree().querySelector('[data-map-canvas-tip]')).toHaveTextContent(say('cas.map.canvas.join.unlike', { to: 'value', takes: 'bool', gives: 'timestamp' }))
  await follow('pointerup', 6, to.x, to.y)
  expect(run).toHaveBeenCalledWith(store.address, 'wire', { script: SCRIPT, from: { capsule: NOW, port: 'out' }, to: { capsule: RESTED, port: 'value' } },
    expect.anything(), 'en-GB')
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent('wire joins different value types or units'))
  expect(wire(NOW, RESTED)).toBeNull()
  expect(wire(FALSE_RULE, RESTED)).not.toBeNull()
  // Let go on empty space: nothing is asked of the store, and the canvas says where a wire may end.
  run.mockClear()
  startAt(NOW, 'out:out', 7)
  await follow('pointermove', 7, 5, 5)
  await follow('pointerup', 7, 5, 5)
  expect(run).not.toHaveBeenCalled()
  expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.join.nowhere', { port: 'out' }))
})

test('a drag from a program\'s output to a drawn capsule\'s input binds it, outside a script', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Bind', capsule: 'cas.pages.tea.countdown', port: 'left' }))
  const POT = 'cas.pages.tea.pot', COUNTDOWN = 'cas.pages.tea.countdown', SIDE = 'cas.pages.tea.side'
  // Issue #659's Tea page holds The pot in its While it steeps group and Time left on the Steep card; this canvas draws
  // Time left beside The pot, in the group, so a drag joins them on one level.
  const given = image()
  given.capsules[COUNTDOWN].home = { ...given.capsules[COUNTDOWN].home!, capsule: SIDE, host: 'members' }
  canvas(given, true)
  open(TEA)
  open('cas.pages.tea')
  open(SIDE)
  expect(port(POT, 'out:left')).toHaveAttribute('data-map-canvas-join')
  startAt(POT, 'out:left', 9)
  const to = inAt(COUNTDOWN, 0)
  await follow('pointermove', 9, to.x, to.y)
  expect(port(COUNTDOWN, 'in:left')).toHaveAttribute('data-aim', 'target')
  await follow('pointerup', 9, to.x, to.y)
  expect(run).toHaveBeenCalledWith(store.address, 'bind', { capsule: COUNTDOWN, port: 'left', output: `${POT}/left` }, expect.anything(), 'en-GB')
  expect(wire(POT, COUNTDOWN)).not.toBeNull()
})

test('Undo of a wire whose image has arrived takes it away at once and brings back the wire it replaced', async () => {
  run.mockImplementation(async (_address: unknown, action: string) => reply(action === 'wire' ? { revision: 15, intent: 'Wire', script: SCRIPT } : { undid: 15, intent: 'Wire' }))
  const view = inScript()
  startAt(TRUE_RULE, 'out:out', 8)
  const to = inAt(RESTED, 0)
  await follow('pointermove', 8, to.x, to.y)
  await follow('pointerup', 8, to.x, to.y)
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  // The image of the wire's revision holds it in place of the old one.
  const wired = image(), wires = (wired.capsules[SCRIPT].declaration as unknown as { wires: { from: { capsule: string }; to: { capsule: string; port: string } }[] }).wires
  wires.splice(wires.findIndex(each => each.from.capsule === FALSE_RULE), 1, { from: { capsule: TRUE_RULE, port: 'out' }, to: { capsule: RESTED, port: 'value' } } as never)
  view.rerender(<ImageView image={wired} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(wire(TRUE_RULE, RESTED)).not.toBeNull()
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(wire(TRUE_RULE, RESTED)).toBeNull())
  expect(wire(FALSE_RULE, RESTED)).not.toBeNull()
})

// PR 902's live check, each fault as a person met it with real typing (evidence/IMP-0013/README.md).
// The rules of app/src/style.css that match an element, in sheet order: jsdom doesn't lay out or cascade, so the last
// matching rule that sets a property decides it.
async function withSheet(check: (last: (element: Element, property: string) => string | undefined) => void) {
  const { readFileSync } = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
  const style = document.createElement('style')
  style.textContent = readFileSync('src/style.css', 'utf8')
  document.head.append(style)
  try {
    check((element, property) => [...style.sheet!.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && element.matches(r.selectorText))
      .map(r => r.style.getPropertyValue(property)).filter(Boolean).at(-1))
  } finally { style.remove() }
}

test('a step made on a script\'s canvas is held with an intent that names it, before its image arrives', async () => {
  run.mockImplementation(() => new Promise(() => {}))
  canvas(image(), true)
  open(TEA)
  open(SCRIPT)
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'n' })
  const card = within(tree()).getByRole('dialog')
  fireEvent.change(within(card).getByRole('combobox', { name: say('cas.map.canvas.new.target') }), { target: { value: GUIDE } })
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.create') }))
  const shipped = cas as unknown as AppImage, guide = shipped.text['en-GB'][shipped.capsules[GUIDE].text.title_key].text
  const title = say('cas.operation.made.step.open.title', { capsule: guide })
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title }) })
  expect(within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') }))
    .toHaveValue(say('cas.map.canvas.made.intent', { name: title, type: say('type.step'), parent: crumb(SCRIPT) }))
})

test('a rule New capsule makes offers only what it works out with nothing fed into it, as the card wires nothing', () => {
  canvas(image(), true)
  open(TEA)
  open(SCRIPT)
  fireEvent.keyDown(tree().querySelector<HTMLElement>('[data-map-canvas-box]')!, { key: 'n' })
  const card = within(tree()).getByRole('dialog')
  fireEvent.click(within(card).getByRole('radio', { name: say('type.rule') }))
  const ops = within(card).getByRole('combobox', { name: say('cas.map.canvas.new.works_out') })
  expect([...ops.querySelectorAll('option')].map(each => each.getAttribute('value'))).toEqual(['clock'])
})

test('the side card is a column beside the canvas\'s area, not drawn over its boxes or cards', async () => {
  canvas(image(), true)
  open(TEA)
  press(GUIDE, 1, 0, 0)
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: box(GUIDE).getAttribute('aria-label')! }) })
  expect(side.previousElementSibling).toHaveClass('map-canvas-area')
  await withSheet(last => {
    expect(last(side.parentElement!, 'display')).toBe('flex')
    expect(last(side, 'position')).toBeUndefined()
  })
})

test('a press inside the side card\'s field while typing leaves the field focused and saves nothing (issue 905)', () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Set', capsule: GUIDE }))
  canvas(image(), true)
  open(TEA)
  press(GUIDE, 1, 0, 0)
  const side = within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: box(GUIDE).getAttribute('aria-label')! }) })
  const intent = within(side).getByRole('textbox', { name: say('cas.map.canvas.side.intent') })
  intent.focus()
  fireEvent.change(intent, { target: { value: 'Say how long' } })
  fireEvent(intent, pointer('pointerdown', 2, 0, 0))
  expect(document.activeElement).toBe(intent)
  expect(run).not.toHaveBeenCalled()
})

test('N opens New capsule after a press on empty canvas, which gives the keyboard to the capsule drawing it', () => {
  canvas(image(), true)
  open(TEA)
  fireEvent(sheet(), pointer('pointerdown', 1, 700, 320))
  expect(document.activeElement).not.toBe(document.body)
  fireEvent.keyDown(document.activeElement!, { key: 'n' })
  expect(within(tree()).getByRole('dialog', { name: say('cas.map.canvas.new.title', { title: crumb(TEA) }) })).toBeInTheDocument()
})

test('New capsule\'s type names and choices show whole: the types wrap to their width and a choice keeps one line', async () => {
  canvas(image(), true)
  open(TEA)
  fireEvent.doubleClick(sheet(), { clientX: 700, clientY: 320 })
  const card = within(tree()).getByRole('dialog')
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.new.more') }))
  fireEvent.click(within(card).getByRole('radio', { name: say('type.variable') }))
  const types = card.querySelector('.map-canvas-types')!, choice = within(card).getByRole('radio', { name: say('cas.map.canvas.new.kind.int') })
  await withSheet(last => {
    expect([last(types, 'display'), last(types, 'flex-wrap')]).toEqual(['flex', 'wrap'])
    expect(last(choice, 'white-space')).toBe('nowrap')
  })
})

// IMP-0015: links on the canvas, the plan of ideas. Three ideas (text capsules) at known places on Tea's canvas; jsdom
// puts the sheet at 0, 0, so a press at a point on the sheet is a press there in the page.
const IDEAS = { form: { x: 100, y: 100 }, slots: { x: 500, y: 100 }, pay: { x: 100, y: 400 } }
const ideaId = (name: keyof typeof IDEAS) => `tea.plan_${name}`
const ideaTitle = (name: keyof typeof IDEAS) => `Idea ${name}`
function plan(links: [string, keyof typeof IDEAS, keyof typeof IDEAS, string][] = []) {
  const drawn = image()
  for (const name of Object.keys(IDEAS) as (keyof typeof IDEAS)[]) addCapsule(drawn, ideaId(name), 'text', ideaTitle(name), IDEAS[name])
  for (const [id, from, to, relation] of links) {
    addCapsule(drawn, id, 'text', `${ideaTitle(from)} ${relation} ${ideaTitle(to)}`)
    own(drawn, id, 'structure.link_from', ideaId(from))
    own(drawn, id, 'structure.link_to', ideaId(to))
    own(drawn, id, 'structure.link_relation', relation)
  }
  return drawn
}
const pressAt = (id: string, pointerId: number, at: { x: number; y: number }) => fireEvent(box(id), pointer('pointerdown', pointerId, at.x, at.y))
const chip = (id: string) => tree().querySelector<HTMLElement>(`[data-map-canvas-chip="${CSS.escape(id)}"]`)
const linkSide = (title: string) => within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title }) })
const linkArgs = (from: keyof typeof IDEAS, to: keyof typeof IDEAS, relation: string) => {
  const names = { from: ideaTitle(from), to: ideaTitle(to), relation: say(`cas.map.canvas.relation.${relation}`), parent: crumb(TEA) }
  return { type: 'text', parent: TEA, name: say('cas.map.canvas.link.name', names), intent: say('cas.map.canvas.link.intent', names),
    description: say('cas.map.canvas.link.description', names),
    settings: { 'structure.link_from': ideaId(from), 'structure.link_to': ideaId(to), 'structure.link_relation': relation } }
}

test('Link in the toolbar: a press on one box then another asks how they relate and makes a link text capsule, drawn at once and held until its image', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Create', capsule: 'tea.link', host: 'contents' }))
  const view = canvas(plan(), true)
  open(TEA)
  const tool = within(tree()).getByRole('button', { name: say('cas.map.canvas.link.tool') })
  expect(within(tree()).getByRole('note', { name: say('cas.map.canvas.link.legend') })).toHaveTextContent(say('cas.map.canvas.link.edge'))
  fireEvent.click(tool)
  expect(tool).toHaveAttribute('aria-pressed', 'true')
  expect(within(tree()).getByRole('note')).toHaveTextContent(say('cas.map.canvas.link.pick_from'))
  // A press with Link on picks where the link starts: the box is tagged From and is not moved or selected.
  pressAt(ideaId('form'), 1, { x: 200, y: 120 })
  await follow('pointerup', 1, 200, 120)
  expect(box(ideaId('form'))).toHaveAttribute('data-link-end', 'from')
  expect(box(ideaId('form'))).not.toHaveAttribute('data-selected')
  expect(within(tree()).getByRole('note')).toHaveTextContent(say('cas.map.canvas.link.pick_to', { title: ideaTitle('form') }))
  pressAt(ideaId('slots'), 2, { x: 600, y: 120 })
  await follow('pointerup', 2, 600, 120)
  const card = within(tree()).getByRole('dialog', { name: say('cas.map.canvas.link.title', { from: ideaTitle('form'), to: ideaTitle('slots') }) })
  expect(within(card).getAllByRole('button').map(each => each.textContent)).toEqual([say('cas.map.canvas.relation.depends_on'), say('cas.map.canvas.relation.part_of')])
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(within(card).getByRole('button', { name: say('cas.map.canvas.relation.depends_on') }))
  expect(run).toHaveBeenCalledWith(store.address, 'create', linkArgs('form', 'slots', 'depends_on'), expect.anything(), 'en-GB')
  // Drawn at once as a labelled curve, selected, its side card naming its ends.
  expect(tree().querySelector('[data-map-canvas-link][data-selected]')).toHaveClass('map-canvas-depends_on')
  await waitFor(() => expect(chip('tea.link')).toHaveTextContent(say('cas.map.canvas.relation.depends_on')))
  const side = linkSide(linkArgs('form', 'slots', 'depends_on').name)
  expect(within(side).getByRole('combobox', { name: say('cas.map.canvas.link.relation') })).toHaveValue('depends_on')
  expect(side.querySelector('[data-map-canvas-link-from]')).toHaveTextContent(ideaTitle('form'))
  expect(side.querySelector('[data-map-canvas-link-to]')).toHaveTextContent(ideaTitle('slots'))
  // Held until the image of its revision, then drawn as the world holds it.
  view.rerender(<ImageView image={plan()} pageId={MAP} store={{ ...store, revision: 15, image: 14 }} />)
  expect(chip('tea.link')).not.toBeNull()
  view.rerender(<ImageView image={plan([['tea.link', 'form', 'slots', 'depends_on']])} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(chip('tea.link')).not.toHaveAttribute('data-pending')
  view.rerender(<ImageView image={plan()} pageId={MAP} store={{ ...store, revision: 16, image: 16 }} />)
  expect(chip('tea.link')).toBeNull()
})

test('a drag from a box\'s edge to another box makes a link; a drag by its body still moves it, and one let go on no box makes none', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Create', capsule: 'tea.link', host: 'contents' }))
  canvas(plan(), true)
  open(TEA)
  // From the bottom edge of Idea form to Idea pay: a dashed line follows the pointer, Idea pay is tagged To.
  pressAt(ideaId('form'), 1, { x: 200, y: 138 })
  await follow('pointermove', 1, 200, 420)
  expect(tree().querySelector('[data-map-canvas-drawing="link"]')).not.toBeNull()
  expect(box(ideaId('pay'))).toHaveAttribute('data-link-end', 'to')
  await follow('pointerup', 1, 200, 420)
  expect(box(ideaId('form'))).toHaveStyle({ left: '100px', top: '100px' })
  fireEvent.click(within(within(tree()).getByRole('dialog')).getByRole('button', { name: say('cas.map.canvas.relation.part_of') }))
  expect(run).toHaveBeenCalledWith(store.address, 'create', linkArgs('form', 'pay', 'part_of'), expect.anything(), 'en-GB')
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  // From an edge to empty canvas: no link, and the canvas says where to let go. While it is drawn, From and To mark the
  // boxes of the link being drawn, not those of the link still selected (found live).
  run.mockClear()
  pressAt(ideaId('slots'), 2, { x: 501, y: 120 })
  await follow('pointermove', 2, 200, 420)
  expect([ideaId('slots'), ideaId('pay'), ideaId('form')].map(id => box(id).getAttribute('data-link-end'))).toEqual(['from', 'to', null])
  await follow('pointermove', 2, 900, 700)
  await follow('pointerup', 2, 900, 700)
  expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.link.nowhere', { title: ideaTitle('slots') }))
  expect(within(tree()).queryByRole('dialog')).toBeNull()
  // A drag by the body moves the box, as before.
  pressAt(ideaId('slots'), 3, { x: 600, y: 120 })
  await follow('pointermove', 3, 650, 170)
  await follow('pointerup', 3, 650, 170)
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: ideaId('slots'), setting: 'placement.map_position', value: { x: 550, y: 150 } },
    expect.anything(), 'en-GB')
})

test('a selected link\'s Relation changes its label at once (set_setting), Undo puts it back, and Delete removes it at once until Undo', async () => {
  const LINK = 'tea.link'
  run.mockImplementation(async (_address: unknown, action: string, args: { capsule?: string }) => reply(action === 'set_setting'
    ? { revision: 15, intent: 'Set', capsule: args.capsule } : action === 'delete' ? { revision: 17, intent: 'Delete', deleted: [LINK] }
    : { undid: run.mock.calls.filter(call => call[1] === 'undo').length === 1 ? 15 : 17, intent: 'Undo' }))
  const view = canvas(plan([[LINK, 'form', 'slots', 'depends_on']]), true)
  open(TEA)
  fireEvent.click(chip(LINK)!)
  const title = `${ideaTitle('form')} depends_on ${ideaTitle('slots')}`
  expect(box(ideaId('form'))).toHaveAttribute('data-link-end', 'from')
  expect(box(ideaId('slots'))).toHaveAttribute('data-link-end', 'to')
  fireEvent.change(within(linkSide(title)).getByRole('combobox', { name: say('cas.map.canvas.link.relation') }), { target: { value: 'part_of' } })
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: LINK, setting: 'structure.link_relation', value: 'part_of' }, expect.anything(), 'en-GB')
  expect(chip(LINK)).toHaveTextContent(say('cas.map.canvas.relation.part_of'))
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  // An image from before the change keeps the new label; Undo puts the old one back at once.
  view.rerender(<ImageView image={plan([[LINK, 'form', 'slots', 'depends_on']])} pageId={MAP} store={{ ...store, revision: 15, image: 14 }} />)
  expect(chip(LINK)).toHaveTextContent(say('cas.map.canvas.relation.part_of'))
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(chip(LINK)).toHaveTextContent(say('cas.map.canvas.relation.depends_on')))
  // Delete goes at once and stays gone while the image lags; Undo brings it back at once.
  fireEvent.click(chip(LINK)!)
  fireEvent.click(within(linkSide(title)).getByRole('button', { name: say('cas.map.canvas.delete') }))
  expect(chip(LINK)).toBeNull()
  await waitFor(() => expect(run).toHaveBeenCalledWith(store.address, 'delete', { capsule: LINK }, expect.anything(), 'en-GB'))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  expect(chip(LINK)).toBeNull()
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(chip(LINK)).toHaveTextContent(say('cas.map.canvas.relation.depends_on')))
})

test('a deleted idea takes its link at once, and Undo brings both back at once', async () => {
  const LINK = 'tea.link'
  run.mockImplementation(async (_address: unknown, action: string) => reply(action === 'delete'
    ? { revision: 15, intent: 'Delete', deleted: [ideaId('form'), LINK] } : { undid: 15, intent: 'Undo' }))
  const view = canvas(plan([[LINK, 'form', 'slots', 'part_of']]), true)
  open(TEA)
  pressAt(ideaId('form'), 1, { x: 200, y: 120 })
  await follow('pointerup', 1, 200, 120)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.delete') }))
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  const without = plan()
  delete without.capsules[ideaId('form')]
  view.rerender(<ImageView image={without} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect([box(ideaId('form')), chip(LINK)]).toEqual([null, null])
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.undo') }))
  await waitFor(() => expect(chip(LINK)).toHaveTextContent(say('cas.map.canvas.relation.part_of')))
  expect(box(ideaId('form'))).toHaveStyle({ left: '100px', top: '100px' })
})

test('a refused link adds no curve and says why; Escape turns Link off', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: NO }], isError: true })
  canvas(plan(), true)
  open(TEA)
  fireEvent.click(within(tree()).getByRole('button', { name: say('cas.map.canvas.link.tool') }))
  pressAt(ideaId('form'), 1, { x: 200, y: 120 })
  await follow('pointerup', 1, 200, 120)
  pressAt(ideaId('slots'), 2, { x: 600, y: 120 })
  await follow('pointerup', 2, 600, 120)
  fireEvent.click(within(within(tree()).getByRole('dialog')).getByRole('button', { name: say('cas.map.canvas.relation.depends_on') }))
  await waitFor(() => expect(within(tree()).getByRole('alert')).toHaveTextContent(say('cas.map.canvas.link.failed',
    { from: ideaTitle('form'), to: ideaTitle('slots'), reason: NO })))
  expect(tree().querySelector('[data-map-canvas-chip]')).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(within(tree()).getByRole('button', { name: say('cas.map.canvas.link.tool') })).toHaveAttribute('aria-pressed', 'false')
})

test('a box\'s side card has a Shown switch that keeps it off the app\'s pages (set_setting placement.shown) while the canvas still draws it', async () => {
  run.mockResolvedValue(reply({ revision: 15, intent: 'Set', capsule: 'tea.plans' }))
  const drawn = plan()
  addCapsule(drawn, 'tea.plans', 'group', 'Plans', { x: 500, y: 400 })
  // addCapsule clones a page, whose type makes lifecycle.removable false; a group's is the catalogue's true.
  own(drawn, 'tea.plans', 'lifecycle.removable', true)
  const view = canvas(drawn, true)
  open(TEA)
  pressAt('tea.plans', 1, { x: 600, y: 420 })
  await follow('pointerup', 1, 600, 420)
  const shown = within(within(tree()).getByRole('complementary', { name: say('cas.map.canvas.side', { title: 'Plans' }) }))
    .getByRole('switch', { name: say('cas.map.canvas.side.shown') })
  expect(shown).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(shown)
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: 'tea.plans', setting: 'placement.shown', value: false }, expect.anything(), 'en-GB')
  expect(shown).toHaveAttribute('aria-checked', 'false')
  expect(shown.parentElement).toHaveTextContent(say('cas.map.canvas.side.shown.off'))
  await waitFor(() => expect(store.refresh).toHaveBeenCalled())
  const hidden = structuredClone(drawn)
  hidden.capsules['tea.plans'].settings['placement.shown'] = { policy: 'on', layers: { own: { value: false } } } as never
  view.rerender(<ImageView image={hidden} pageId={MAP} store={{ ...store, revision: 15, image: 15 }} />)
  expect(box('tea.plans')).toBeInTheDocument()
  expect(within(tree()).getByRole('switch', { name: say('cas.map.canvas.side.shown') })).toHaveAttribute('aria-checked', 'false')
  // A script, drawn on no page, has no switch.
  pressAt(SCRIPT, 2, { x: 0, y: 0 })
  await follow('pointerup', 2, 0, 0)
  expect(within(tree()).queryByRole('switch', { name: say('cas.map.canvas.side.shown') })).toBeNull()
})

test('the Shown switch never switches off a capsule Hide refuses, such as a protected one like the Map tab', async () => {
  const drawn = plan()
  addCapsule(drawn, 'tea.plans', 'group', 'Plans', { x: 500, y: 400 })
  own(drawn, 'tea.plans', 'lifecycle.protected', true)
  canvas(drawn, true)
  open(TEA)
  pressAt('tea.plans', 1, { x: 600, y: 420 })
  await follow('pointerup', 1, 600, 420)
  const shown = within(tree()).getByRole('switch', { name: say('cas.map.canvas.side.shown') })
  expect(shown).toHaveAttribute('aria-checked', 'true')
  expect(shown).toBeDisabled()
  fireEvent.click(shown)
  expect(run).not.toHaveBeenCalledWith(store.address, 'set_setting', expect.objectContaining({ setting: 'placement.shown' }), expect.anything(), 'en-GB')
})

test('the Shown switch never switches off a capsule whose lifecycle.removable is false, which Hide refuses', async () => {
  const drawn = plan()
  addCapsule(drawn, 'tea.plans', 'group', 'Plans', { x: 500, y: 400 })
  own(drawn, 'tea.plans', 'lifecycle.removable', false)
  canvas(drawn, true)
  open(TEA)
  pressAt('tea.plans', 1, { x: 600, y: 420 })
  await follow('pointerup', 1, 600, 420)
  const shown = within(tree()).getByRole('switch', { name: say('cas.map.canvas.side.shown') })
  expect(shown).toBeDisabled()
  fireEvent.click(shown)
  expect(run).not.toHaveBeenCalledWith(store.address, 'set_setting', expect.objectContaining({ setting: 'placement.shown' }), expect.anything(), 'en-GB')
})
