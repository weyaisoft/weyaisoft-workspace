// trace: BRN-0033 REQ-0043 ARC-0020 IMP-0024 TST-0028
// Goal 14 (REQ-0043): the layout.box payload the renderer builds for a capsule whose behaviour.spatial is on, from the
// box map's measured boxes (src/spatial.ts). Values are exact decimal strings in px, fractions of the viewport, and
// relations only to the capsules it is connected to or names.
import { expect, test } from 'vitest'
import type { CapsuleBox } from './App'
import type { AppImage } from './image'
import { decimal, deliver, layoutBoxes, neighbours, relation, spatialCapsules, type Sent } from './spatial'

const capsule = (id: string, extra: Record<string, unknown> = {}, spatial?: boolean) => ({
  declaration: { id, revision: 1, type: { id: 'panel', version: 1 } }, text: { title_key: `${id}.title` }, ports: [],
  settings: spatial === undefined ? {} : { 'behaviour.spatial': { policy: 'on', layers: { own: { value: spatial } } } },
  ...extra,
})
// a is spatial, homed in page, names c in a pin and is wired to d; b is spatial but not drawn; e is drawn but unrelated.
const image = {
  capsules: {
    page: capsule('page'), a: capsule('a', { home: { capsule: 'page', revision: 1, host: 'main' },
      pins: { '/declaration/content/props/link': { capsule: 'c', revision: 1 } } }, true),
    b: capsule('b', {}, true), c: capsule('c', {}, false), d: capsule('d'), e: capsule('e'),
  },
  programs: { p: { wires: [{ from: { capsule: 'a', port: 'out' }, to: { capsule: 'd', port: 'in' } }] } },
} as unknown as AppImage
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const drawn = (id: string, box: ReturnType<typeof rect>): CapsuleBox => ({ id, box,
  centre: { x: 0, y: 0 }, corners: { topLeft: { x: 0, y: 0 }, topRight: { x: 0, y: 0 }, bottomRight: { x: 0, y: 0 }, bottomLeft: { x: 0, y: 0 } } })

test('decimals are exact strings of at most nine places, with no trailing zeros or negative zero', () => {
  expect([decimal(0), decimal(-0), decimal(12), decimal(0.5), decimal(1 / 3), decimal(-2.25)]).toEqual(['0', '0', '12', '0.5', '0.333333333', '-2.25'])
  expect(() => decimal(Number.NaN)).toThrow()
})

test('only capsules whose behaviour.spatial resolves true are spatial; off is the default', () => {
  expect(spatialCapsules(image).sort()).toEqual(['a', 'b'])
})

test('a capsule\'s relations are its home, the capsules it names and those it is wired to, never all pairs', () => {
  expect(neighbours(image, 'a')).toEqual(['c', 'd', 'page'])
  expect(neighbours(image, 'd')).toEqual(['a'])
  expect(neighbours(image, 'e')).toEqual([])
})

test('relations compare edges: left of and above end at or before the edge, inside, overlapping, and the nearest-point gap', () => {
  const own = rect(100, 100, 100, 100)
  expect(relation('x', own, rect(0, 0, 100, 100))).toMatchObject({ left_of: true, above: true, inside: false, overlapping: false, distance: '0' })
  expect(relation('x', own, rect(0, 300, 50, 50))).toMatchObject({ left_of: true, above: false, overlapping: false, distance: '111.803398875' })
  expect(relation('x', own, rect(120, 120, 10, 10))).toMatchObject({ left_of: false, above: false, inside: true, overlapping: true, distance: '0' })
  expect(relation('x', own, rect(150, 50, 100, 100))).toMatchObject({ inside: false, overlapping: true, distance: '0' })
  expect(relation('x', own, rect(260, 100, 10, 10)).box).toEqual({ x: '260', y: '100', width: '10', height: '10' })
})

test('the payload: box, centre and corners in px, fractions of the viewport, its size, and relations to drawn neighbours', () => {
  const boxes = [drawn('page', rect(0, 0, 1440, 2000)), drawn('a', rect(360, 900, 720, 450)), drawn('d', rect(0, 1400, 100, 100)), drawn('e', rect(0, 0, 10, 10))]
  const [payload, ...rest] = layoutBoxes(image, boxes, { width: 1440, height: 900 })
  expect(rest).toEqual([])
  expect(payload).toMatchObject({
    capsule: 'a', box: { x: '360', y: '900', width: '720', height: '450' }, centre: { x: '720', y: '1125' },
    corners: { top_left: { x: '360', y: '900' }, top_right: { x: '1080', y: '900' }, bottom_left: { x: '360', y: '1350' }, bottom_right: { x: '1080', y: '1350' } },
    fraction: { x: '0.25', y: '1', width: '0.5', height: '0.5' }, screen: { width: '1440', height: '900' },
  })
  // c isn't drawn, so it is no one's relation; the page holds a, and d ends left of it and further down.
  expect(payload.relations.map(r => [r.capsule, r.inside, r.overlapping, r.left_of, r.above])).toEqual([
    ['d', false, false, true, false], ['page', false, true, false, false]])
  // d's nearest corner is 260 px left of a and 50 px below it.
  expect(payload.relations[0].distance).toBe('264.764045897')
})

test('a resize changes the fractions; only payloads that changed are raised again, and a capsule that leaves is forgotten', () => {
  const boxes = [drawn('a', rect(0, 0, 375, 100))]
  const sent: Sent = { boxes: new Map() }, raised: string[] = [], session = {}
  const take = (payload: { capsule: string }) => { raised.push(payload.capsule); return session }
  expect(deliver(sent, layoutBoxes(image, boxes, { width: 1440, height: 900 }), take)).toHaveLength(1)
  expect(deliver(sent, layoutBoxes(image, boxes, { width: 1440, height: 900 }), take)).toEqual([])
  const [narrow] = deliver(sent, layoutBoxes(image, boxes, { width: 375, height: 667 }), take)
  expect(narrow.fraction.width).toBe('1')
  expect(deliver(sent, layoutBoxes(image, [], { width: 375, height: 667 }), take)).toEqual([])
  expect(sent.boxes.size).toBe(0)
  expect(deliver(sent, layoutBoxes(image, boxes, { width: 375, height: 667 }), take)).toHaveLength(1)
  expect(raised).toEqual(['a', 'a', 'a'])
})

test('a payload no session took is raised again on the next pass', () => {
  const payloads = layoutBoxes(image, [drawn('a', rect(0, 0, 10, 10))], { width: 1440, height: 900 })
  const sent: Sent = { boxes: new Map() }
  expect(deliver(sent, payloads, () => undefined)).toEqual([])
  expect(sent.boxes.size).toBe(0)
  expect(deliver(sent, payloads, () => ({}))).toHaveLength(1)
})

test('a new session is told every payload, those told to the session before included', () => {
  const both = { ...image, capsules: { ...image.capsules, e: capsule('e', {}, true) } } as AppImage
  const payloads = layoutBoxes(both, [drawn('a', rect(0, 0, 10, 10)), drawn('e', rect(0, 0, 20, 20))], { width: 1440, height: 900 })
  const sent: Sent = { boxes: new Map() }, old = {}, fresh = {}
  expect(deliver(sent, payloads, () => old).map(p => p.capsule)).toEqual(['a', 'e'])
  // a moved, so the pass raises it first, and the session that takes it is new: e goes to it too.
  const moved = layoutBoxes(both, [drawn('a', rect(5, 0, 10, 10)), drawn('e', rect(0, 0, 20, 20))], { width: 1440, height: 900 })
  const raised: string[] = []
  expect(deliver(sent, moved, payload => { raised.push(payload.capsule); return fresh }).map(p => p.capsule)).toEqual(['a', 'e'])
  expect(raised).toEqual(['a', 'e'])
  expect(sent.session).toBe(fresh)
  expect(deliver(sent, moved, () => fresh)).toEqual([])
})
