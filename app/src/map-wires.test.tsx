// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// Goal 23 (REQ-0035, decision map_wires): on CAS's Map page, a zoom draws its children as a diagram, thin lines for
// value wires and thick ones for a script's order, which it also lists in words; each stub is a button that zooms to
// where its other end is drawn and focuses that end's node, or the breadcrumb when that end is a capsule with no parent.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { live } from './fixtures/live-connection'
import cas from '../cas-image.json'

vi.mock('./module_bindings', async original => {
  const actual = await original<typeof import('./module_bindings')>()
  const fake = await import('./fixtures/live-connection')
  fake.live.tables = actual.tables
  return { ...actual, DbConnection: fake.DbConnection }
})
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

// jsdom lays nothing out, so a connected capsule counts as drawn unless the test says otherwise.
let undrawn = new Set<string>()
beforeEach(async () => {
  live.reset()
  undrawn = new Set()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (undrawn.has(this.dataset.capsuleId ?? '') ? [] : [{}]) as unknown as DOMRectList
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const MAP = 'cas.pages.map'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => words[key].text
const title = (id: string) => words[(cas as unknown as AppImage).capsules[id].text.title_key]?.text ?? id
const tree = () => document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
const zoomInto = (id: string, image = structuredClone(cas) as unknown as AppImage) => {
  render(<ImageView image={image} pageId={MAP} />)
  fireEvent.change(within(tree()).getByRole('searchbox'), { target: { value: id } })
  const row = tree().querySelector<HTMLElement>(`[data-map-row="${CSS.escape(id)}"]`)!
  fireEvent.focus(row)
  fireEvent.keyDown(row, { key: 'Enter' })
}
const current = () => tree().querySelector('[aria-current="location"]')

test('a script zoom draws its steps with a thin value line and a thick order line, and lists its order in words', () => {
  zoomInto('alerts.log')
  const diagram = tree().querySelector<SVGElement>('[data-map-diagram]')!
  expect(diagram).toHaveAttribute('aria-hidden', 'true')
  expect([...diagram.querySelectorAll('[data-map-line]')].map(line => line.getAttribute('data-map-line'))).toEqual(['value', 'order'])
  expect([...diagram.querySelectorAll('text')].map(text => text.textContent)).toEqual(['alerts.log.end', 'alerts.log.start', 'alerts.log.yes'].map(title))
  const order = within(tree()).getByRole('region', { name: word('cas.map.order') })
  expect(order).toHaveTextContent(word('cas.map.order_edge').replace('{from}', 'alerts.log.start').replace('{to}', 'alerts.log.end').replace('{exit}', 'next'))
  // A zoom with no wire or order between its children draws no diagram.
  cleanup()
  zoomInto('climate.guard.checks')
  expect(tree().querySelector('[data-map-diagram]')).toBeNull()
})

test('a stub zooms to its other end\'s parent and focuses that end\'s node, a focus stop; with no parent, to the end itself', () => {
  zoomInto('climate.guard.checks')
  const check = tree().querySelector<HTMLElement>('[data-map-node="climate.guard.check"]')!
  const stub = within(check).getByRole('button', { name: word('cas.map.stub_in').replace('{port}', 'climate.guard.check.b').replace('{end}', 'climate.guard.pick.out') })
  expect(stub).toHaveAttribute('data-focus-stop')
  fireEvent.click(stub)
  expect(current()).toHaveTextContent(title('climate.guard'))
  const pick = tree().querySelector<HTMLElement>('[data-map-node="climate.guard.pick"]')!
  expect(document.activeElement).toBe(pick)
  expect(pick).toHaveAttribute('data-focus-stop')
  expect(pick).toHaveAccessibleName(title('climate.guard.pick'))
  // Only the node arrived at is a stop; zooming elsewhere leaves none.
  expect(tree().querySelectorAll('[data-map-arrived]')).toHaveLength(1)
  fireEvent.click(within(tree()).getByRole('button', { name: title('climate.app') }))
  expect(tree().querySelectorAll('[data-map-arrived]')).toHaveLength(0)
  // A stub to the zoomed capsule's own port, on a capsule with no parent, has nowhere to go and is words, not a button.
  cleanup()
  zoomInto('follow.min_level')
  const own = tree().querySelector<HTMLElement>('[data-map-node="follow.min_level.cmp"] [data-map-stub]')!
  expect(own).toHaveTextContent(word('cas.map.stub_in').replace('{port}', 'follow.min_level.cmp.a').replace('{end}', 'follow.min_level.level'))
  expect(within(own).queryByRole('button')).toBeNull()
  // A stub to a capsule with no parent zooms into that capsule and focuses its breadcrumb.
  cleanup()
  const planted = structuredClone(cas) as unknown as AppImage
  ;((planted.capsules['climate.guard.checks'].declaration as { wires?: unknown[] }).wires ??= [])
    .push({ from: { capsule: 'alerts.log', port: 'logged' }, to: { capsule: 'climate.guard.check', port: 'b' } })
  zoomInto('climate.guard.checks', planted)
  fireEvent.click(within(tree().querySelector<HTMLElement>('[data-map-node="climate.guard.check"]')!).getByRole('button', {
    name: word('cas.map.stub_in').replace('{port}', 'climate.guard.check.b').replace('{end}', 'alerts.log.logged') }))
  expect(current()).toHaveTextContent(title('alerts.log'))
  expect(document.activeElement).toBe(current())
})

// The diagram's boxes and lines, read from its drawing: each box's rectangle, and each line's straight runs, ends and
// lowest point, from the path's commands.
const drawing = () => {
  const svg = tree().querySelector<SVGElement>('[data-map-diagram]')!
  const boxes = [...svg.querySelectorAll('rect')].map(rect => ({ id: rect.getAttribute('data-map-box')!,
    ...Object.fromEntries(['x', 'y', 'width', 'height'].map(name => [name, Number(rect.getAttribute(name))])) as { x: number; y: number; width: number; height: number } }))
  const lines = [...svg.querySelectorAll('path[data-map-line]')].map(path => {
    const numbers = path.getAttribute('d')!.match(/[A-Z]|-?[\d.]+/g)!
    const runs: { from: number; to: number; y: number }[] = [], ys: number[] = []
    let x = 0, y = 0
    for (let at = 0; at < numbers.length;) {
      const command = numbers[at++], take = (count: number) => numbers.slice(at, at += count).map(Number)
      if (command === 'M') [x, y] = take(2)
      else if (command === 'C') [, , , , x, y] = take(6)
      else if (command === 'H') { const [to] = take(1); runs.push({ from: Math.min(x, to), to: Math.max(x, to), y }); x = to }
      else if (command === 'V') [y] = take(1)
      ys.push(y)
    }
    return { from: path.getAttribute('data-map-from')!, to: path.getAttribute('data-map-to')!, kind: path.getAttribute('data-map-line')!, runs, end: `${x},${y}`, top: Math.min(...ys) }
  })
  return { boxes, lines }
}
// No straight run of any line crosses a box it doesn't start or end at, and no two lines end at the same point.
const clear = () => {
  const { boxes, lines } = drawing()
  for (const line of lines) for (const run of line.runs) for (const box of boxes) {
    if (box.id === line.from || box.id === line.to) continue
    const across = run.from < box.x + box.width && run.to > box.x, inside = run.y > box.y && run.y < box.y + box.height
    expect(across && inside, `${line.kind} ${line.from}>${line.to} runs under ${box.id}`).toBe(false)
  }
  expect(new Set(lines.map(line => line.end)).size).toBe(lines.length)
}

test('a line that skips a column runs between that column\'s boxes, never under one, and each line ends at its own point', () => {
  zoomInto('climate.guard')
  const { boxes, lines } = drawing()
  const skips = lines.filter(line => {
    const from = boxes.find(box => box.id === line.from)!, to = boxes.find(box => box.id === line.to)!
    return boxes.some(box => box.x > from.x && box.x < to.x)
  })
  expect(skips.length).toBeGreaterThan(0)
  for (const line of skips) expect(line.runs.length).toBeGreaterThan(0)
  clear()
})

test('a loop runs back over the top of the boxes and leaves no empty column; a step with no lines still has its box', () => {
  const planted = structuredClone(cas) as unknown as AppImage
  ;((planted.capsules['alerts.log'].declaration as { wires?: unknown[] }).wires ??= [])
    .push({ from: { capsule: 'alerts.log.end', port: 'done' }, to: { capsule: 'alerts.log.start', port: 'again' } })
  // A script entry that isn't an object draws nothing and stops nothing else drawing.
  ;(planted as { scripts: Record<string, unknown> }).scripts['zz.not_a_script'] = null
  zoomInto('alerts.log', planted)
  const { boxes, lines } = drawing()
  expect(boxes.map(box => box.id).sort()).toEqual(['alerts.log.end', 'alerts.log.start', 'alerts.log.yes'])
  // One line of the loop between start and end runs back, over the top.
  const loop = lines.filter(line => [line.from, line.to].sort().join() === 'alerts.log.end,alerts.log.start')
  expect(loop.filter(line => line.top < Math.min(...boxes.map(box => box.y)))).toHaveLength(1)
  const columns = [...new Set(boxes.map(box => box.x))].sort((a, b) => a - b)
  // Every column holds a box: the columns are evenly spaced, with no double gap.
  expect(new Set(columns.slice(1).map((x, index) => x - columns[index])).size).toBeLessThanOrEqual(1)
  clear()
})

test('from the node a stub arrived at, Escape zooms out and Locate says on that node why the shell does not show it', () => {
  zoomInto('climate.guard.checks')
  fireEvent.click(within(tree().querySelector<HTMLElement>('[data-map-node="climate.guard.check"]')!).getByRole('button', {
    name: word('cas.map.stub_in').replace('{port}', 'climate.guard.check.b').replace('{end}', 'climate.guard.pick.out') }))
  const pick = tree().querySelector<HTMLElement>('[data-map-node="climate.guard.pick"]')!
  const locate = within(pick).getByRole('button', { name: word('cas.map.locate') })
  expect(locate).toHaveAttribute('data-focus-stop')
  expect(tree().querySelectorAll('[data-map-node] [data-map-locate]')).toHaveLength(1)
  fireEvent.click(locate)
  // No page or bar holds climate.guard.pick, so Locate says so on its node, and the button points to what it said.
  const said = within(pick).getByRole('alert')
  expect(said).toHaveTextContent(word('cas.map.locate_undrawn'))
  expect(locate).toHaveAccessibleDescription(said.textContent!)
  fireEvent.keyDown(pick, { key: 'Escape' })
  expect(current()).toHaveTextContent(title('climate.app'))
  expect(tree().querySelectorAll('[data-map-arrived]')).toHaveLength(0)
})

test('a stub to the zoomed capsule\'s own port, inside a parent, zooms to the parent and focuses the zoomed capsule; a stub to a capsule the image lacks is words', () => {
  const planted = structuredClone(cas) as unknown as AppImage
  const wires = (planted.capsules['climate.guard.checks'].declaration as { wires?: unknown[] }).wires ??= []
  wires.push({ from: { capsule: 'climate.guard.checks', port: 'limit' }, to: { capsule: 'climate.guard.check', port: 'a' } },
    { from: { capsule: 'nowhere.at_all', port: 'out' }, to: { capsule: 'climate.guard.check', port: 'b' } })
  zoomInto('climate.guard.checks', planted)
  const check = tree().querySelector<HTMLElement>('[data-map-node="climate.guard.check"]')!
  const lost = [...check.querySelectorAll<HTMLElement>('[data-map-stub]')].find(stub => stub.textContent!.includes('nowhere.at_all.out'))!
  expect(within(lost).queryByRole('button')).toBeNull()
  fireEvent.click(within(check).getByRole('button', {
    name: word('cas.map.stub_in').replace('{port}', 'climate.guard.check.a').replace('{end}', 'climate.guard.checks.limit') }))
  expect(current()).toHaveTextContent(title('climate.guard'))
  expect(document.activeElement).toBe(tree().querySelector('[data-map-node="climate.guard.checks"]'))
})
