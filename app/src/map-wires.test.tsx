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
