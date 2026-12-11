// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// Ticket 2763: the Map's zoom level (mapZoom in src/app-map.tsx), on the example world's program capsules in the real CAS
// image. A zoom draws the capsule's direct children with their ports, the wires its declaration draws between two of
// them, and one stub per wire anywhere in the image with exactly one end inside it, on the child that is or holds that
// end; a wire wholly inside or wholly outside gives none. The capsule's own ports are outside it.
// Goal 3: a wire whose ends lie in two different children, at any depth, is drawn in that zoom wherever it is declared,
// a capsule's own pass-through wire is a self-wire on its node and in its own zoom, and every wire in the image shows.
import { expect, test } from 'vitest'
import casImage from '../cas-image.json'
import { mapZoom } from './app-map'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'

const cas = () => structuredClone(casImage) as unknown as AppImage
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  ({ from: { capsule: from, port: fromPort }, to: { capsule: to, port: toPort } })
const declared = (image: AppImage, id: string) => (image.capsules[id].declaration as unknown as { wires: unknown[] }).wires
const byId = (zoom: ReturnType<typeof mapZoom>) => Object.fromEntries(zoom.nodes.map(node => [node.id, node]))

test('a program capsule zooms to its direct children, their ports by name and the wires between them', () => {
  const zoom = mapZoom(cas(), 'climate.guard')
  expect(zoom.id).toBe('climate.guard')
  expect(zoom.path).toEqual(['climate.app', 'climate.guard'])
  expect(zoom.nodes.map(node => node.id)).toEqual(['climate.guard.checks', 'climate.guard.default', 'climate.guard.limit',
    'climate.guard.pick', 'climate.guard.tight'])
  const nodes = byId(zoom)
  expect(nodes['climate.guard.limit'].ports).toEqual({ in: ['otherwise', 'value'], out: ['out'] })
  expect(nodes['climate.guard.pick'].ports).toEqual({ in: ['else', 'then', 'when'], out: ['out'] })
  expect(nodes['climate.guard.checks'].ports).toEqual({ in: [], out: [] })
  expect(zoom.wires).toEqual([wire('climate.guard.default', 'out', 'climate.guard.limit', 'otherwise'),
    wire('climate.guard.limit', 'out', 'climate.guard.pick', 'then'), wire('climate.guard.tight', 'out', 'climate.guard.pick', 'else'),
    wire('climate.guard.pick', 'out', 'climate.guard.check', 'b')])
  // Every other wire in the image is wholly outside it.
  expect(zoom.nodes.flatMap(node => node.stubs)).toEqual([])
})

test('a wire between a child and another child\'s grandchild is drawn in the zoom whose two children hold its ends', () => {
  // climate.guard declares pick.out into climate.guard.check.b; check lives in climate.guard.checks, so the wire runs
  // between the children pick and checks.
  expect(declared(cas(), 'climate.guard')).toContainEqual(wire('climate.guard.pick', 'out', 'climate.guard.check', 'b'))
  expect(mapZoom(cas(), 'climate.guard').wires).toContainEqual(wire('climate.guard.pick', 'out', 'climate.guard.check', 'b'))
  // Declared elsewhere, the same wire is still drawn here, and only as a wire, never also a stub.
  const image = cas()
  declared(image, 'climate.guard').pop()
  declared(image, 'monitor.damp').push(wire('climate.guard.pick', 'out', 'climate.guard.check', 'b'))
  const zoom = mapZoom(image, 'climate.guard')
  expect(zoom.wires).toContainEqual(wire('climate.guard.pick', 'out', 'climate.guard.check', 'b'))
  expect(zoom.nodes.flatMap(node => node.stubs)).toEqual([])
})

test('a capsule\'s own pass-through wire is a self-wire on its node in its parent\'s zoom, and in its own zoom', () => {
  // relayuse.pass wires its own key port to its own passed port; it has no home in the image, so its own zoom shows it.
  expect(declared(cas(), 'relayuse.pass')).toEqual([wire('relayuse.pass', 'key', 'relayuse.pass', 'passed')])
  expect(mapZoom(cas(), 'relayuse.pass')).toEqual({ id: 'relayuse.pass', path: ['relayuse.pass'], nodes: [], wires: [], order: [], lines: [],
    self: [{ from: 'key', to: 'passed' }] })
  // Given a home, it is also a self-wire on its node there, and no wire or stub.
  const image = cas()
  image.capsules['relayuse.pass'].home = { capsule: 'lib.min_level', revision: 1, host: 'main' } as never
  const zoom = mapZoom(image, 'lib.min_level')
  expect(byId(zoom)['relayuse.pass']).toEqual({ id: 'relayuse.pass', ports: { in: ['key'], out: ['passed'] }, stubs: [],
    self: [{ from: 'key', to: 'passed' }] })
  expect(zoom.wires).not.toContainEqual(wire('relayuse.pass', 'key', 'relayuse.pass', 'passed'))
})

test('a wire from outside into a child is a stub on that child, naming the outside end', () => {
  const zoom = mapZoom(cas(), 'climate.guard.checks')
  expect(zoom.path).toEqual(['climate.app', 'climate.guard', 'climate.guard.checks'])
  expect(zoom.nodes).toEqual([{ id: 'climate.guard.check', ports: { in: ['a', 'b'], out: ['out'] },
    stubs: [{ direction: 'in', inside: { capsule: 'climate.guard.check', port: 'b' }, outside: { capsule: 'climate.guard.pick', port: 'out' } }], self: [] }])
  // pick lies outside climate.guard.checks, so here the wire is a stub on check, not a wire.
  expect(zoom.wires).toEqual([])
})

test('stubs go both ways: the capsule\'s own ports are outside it, in to a child and out from one', () => {
  const zoom = mapZoom(cas(), 'lib.min_level')
  expect(zoom.path).toEqual(['lib.min_level'])
  expect(zoom.nodes.map(node => node.id)).toEqual(['lib.min_level.cmp', 'lib.min_level.floor'])
  expect(zoom.wires).toEqual([wire('lib.min_level.floor', 'out', 'lib.min_level.cmp', 'b')])
  const nodes = byId(zoom)
  expect(nodes['lib.min_level.cmp'].ports).toEqual({ in: ['a', 'b'], out: ['out'] })
  expect(nodes['lib.min_level.cmp'].stubs).toEqual([
    { direction: 'in', inside: { capsule: 'lib.min_level.cmp', port: 'a' }, outside: { capsule: 'lib.min_level', port: 'level' } },
    { direction: 'out', inside: { capsule: 'lib.min_level.cmp', port: 'out' }, outside: { capsule: 'lib.min_level', port: 'ok' } }])
  expect(nodes['lib.min_level.floor'].stubs).toEqual([])
})

test('a wire from a deeper descendant is a stub on the child that holds it, wherever the wire is declared', () => {
  // A wire monitor.damp declares from climate.guard.check (climate.app > climate.guard > checks > check) into its gate.
  const image = cas()
  declared(image, 'monitor.damp').push(wire('climate.guard.check', 'out', 'monitor.damp.gate', 'b'))
  const out = { direction: 'out', inside: { capsule: 'climate.guard.check', port: 'out' }, outside: { capsule: 'monitor.damp.gate', port: 'b' } }
  expect(byId(mapZoom(image, 'climate.app'))['climate.guard'].stubs).toEqual([out])
  expect(byId(mapZoom(image, 'climate.guard'))['climate.guard.checks'].stubs).toEqual([out])
  expect(byId(mapZoom(image, 'climate.guard.checks'))['climate.guard.check'].stubs).toContainEqual(out)
  expect(byId(mapZoom(image, 'monitor.damp'))['monitor.damp.gate'].stubs).toEqual([{ direction: 'in',
    inside: { capsule: 'monitor.damp.gate', port: 'b' }, outside: { capsule: 'climate.guard.check', port: 'out' } }])
  // Both of monitor.damp's own wires are between its children, cells.humidity being one.
  expect(mapZoom(image, 'monitor.damp').wires).toEqual([wire('cells.humidity', 'value', 'monitor.damp.gate', 'a'),
    wire('monitor.damp.minimum', 'out', 'monitor.damp.gate', 'b')])
})

test('a capsule with no children draws no node, wire or stub', () => {
  const zoom = mapZoom(cas(), 'climate.guard.pick')
  expect(zoom).toEqual({ id: 'climate.guard.pick', path: ['climate.app', 'climate.guard', 'climate.guard.pick'], nodes: [], wires: [], self: [], order: [], lines: [] })
})

test('every capsule in the CAS image zooms to exactly the capsules whose home it is', () => {
  const image = cas()
  for (const id of Object.keys(image.capsules)) {
    const zoom = mapZoom(image, id)
    expect(zoom.nodes.map(node => node.id), id).toEqual(Object.keys(image.capsules)
      .filter(other => other !== id && image.capsules[other].home?.capsule === id).sort())
    expect(zoom.path.at(-1)).toBe(id)
  }
})

// A wire appears when a zoom draws it, shows it as a self-wire, or shows it as a stub between a child and the zoomed
// capsule's own port, where both its ends are on screen.
test('every wire in the CAS image appears in some zoom', () => {
  const image = cas()
  const zooms = Object.keys(image.capsules).map(id => mapZoom(image, id))
  const key = (from: unknown, to: unknown) => JSON.stringify([from, to])
  let count = 0
  for (const owner of Object.keys(image.capsules)) for (const each of (declared(image, owner) ?? []) as ReturnType<typeof wire>[]) {
    count += 1
    const target = key(each.from, each.to)
    const appears = zooms.some(zoom => zoom.wires.some(drawn => key(drawn.from, drawn.to) === target)
      || [...zoom.self.map(self => [zoom.id, self] as const), ...zoom.nodes.flatMap(node => node.self.map(self => [node.id, self] as const))]
        .some(([capsule, self]) => key({ capsule, port: self.from }, { capsule, port: self.to }) === target)
      || zoom.nodes.some(node => node.stubs.some(stub => stub.outside.capsule === zoom.id
        && (stub.direction === 'out' ? key(stub.inside, stub.outside) : key(stub.outside, stub.inside)) === target)))
    expect(appears, `${owner}: ${target}`).toBe(true)
  }
  expect(count).toBeGreaterThan(0)
})

test('a malformed wire, a wire to a capsule the image lacks, missing ports and a home cycle draw nothing wrong', () => {
  const capsule = (id: string, home?: string, wires?: unknown): [string, unknown] => [id, { declaration: { id, ...(wires === undefined ? {} : { wires }) },
    ...(home === undefined ? {} : { home: { capsule: home, revision: 1, host: 'main' } }) }]
  const image = { capsules: Object.fromEntries([
    capsule('a', undefined, [null, 'wire', { from: { capsule: 'a.x' }, to: { capsule: 'a.y', port: 'in' } },
      wire('a.x', 'out', 'a.y', 'in'), wire('a.x', 'out', 'gone', 'in'), wire('a', 'out', 'a', 'in')]),
    capsule('a.x', 'a'), capsule('a.y', 'a', 'not a list'), capsule('b', 'c'), capsule('c', 'b')]), text: {} } as unknown as AppImage
  const zoom = mapZoom(image, 'a')
  expect(zoom.nodes).toEqual([{ id: 'a.x', ports: { in: [], out: [] }, stubs: [{ direction: 'out', inside: { capsule: 'a.x', port: 'out' },
    outside: { capsule: 'gone', port: 'in' } }], self: [] }, { id: 'a.y', ports: { in: [], out: [] }, stubs: [], self: [] }])
  expect(zoom.wires).toEqual([wire('a.x', 'out', 'a.y', 'in')])
  // a's wire from its own out port to its own in port is a self-wire in its own zoom.
  expect(zoom.self).toEqual([{ from: 'out', to: 'in' }])
  expect(mapZoom(image, 'b')).toEqual({ id: 'b', path: ['c', 'b'], nodes: [{ id: 'c', ports: { in: [], out: [] }, stubs: [], self: [] }],
    wires: [], self: [], order: [], lines: [] })
})

// lifecycle.transient (goal 2): a hidden transient capsule is gone for the person (src/shown.ts), so a zoom leaves it and
// everything in it out, with every wire or stub to or from any of them, as the tree leaves out their rows.
test('a hidden transient capsule and everything in it leave the zoom, with every wire to or from them', () => {
  const LIMIT = 'climate.guard.limit', GUARD = 'climate.guard'
  const touches = (zoom: ReturnType<typeof mapZoom>, prefix: string) => [...zoom.wires, ...zoom.nodes.flatMap(node =>
    node.stubs.map(stub => ({ from: stub.inside, to: stub.outside })))].filter(w => [w.from.capsule, w.to.capsule]
    .some(capsule => capsule === prefix || capsule.startsWith(`${prefix}.`)))
  const gone = (id: string, shown = false) => {
    const image = cas()
    setFixed(image.capsules[id], 'lifecycle.transient', true)
    setFixed(image.capsules[id], 'placement.shown', shown)
    return image
  }
  expect(touches(mapZoom(cas(), GUARD), LIMIT)).not.toEqual([])
  const without = mapZoom(gone(LIMIT), GUARD)
  expect(without.nodes.map(node => node.id)).not.toContain(LIMIT)
  expect(touches(without, LIMIT)).toEqual([])
  // Shown, a transient capsule is in its zoom as any capsule is.
  expect(mapZoom(gone(LIMIT, true), GUARD)).toEqual(mapZoom(cas(), GUARD))
  // Gone with all it holds: its parent's zoom has no node for it and no wire or stub into anything inside it.
  const app = mapZoom(gone(GUARD), 'climate.app')
  expect(app.nodes.map(node => node.id)).not.toContain(GUARD)
  expect(touches(app, GUARD)).toEqual([])
})

// Goal 23 (decision map_wires): a zoom lists each script edge between two of its children as order, and joins its
// children once per kind for the diagram: value for a wire, order for a script edge.
test('a script zooms to its steps with its order, and the diagram joins them by value and by order', () => {
  const zoom = mapZoom(cas(), 'alerts.log')
  expect(zoom.order).toEqual([{ from: 'alerts.log.start', to: 'alerts.log.end', exit: 'next' }])
  expect(zoom.lines).toEqual([{ from: 'alerts.log.yes', to: 'alerts.log.end', kind: 'value' },
    { from: 'alerts.log.start', to: 'alerts.log.end', kind: 'order' }])
  // Given a home, one level up the script holds both steps, so its edges are no order there.
  const homed = cas()
  homed.capsules['alerts.log'].home = { capsule: 'alerts.count', revision: 1, host: 'main' } as never
  expect(mapZoom(homed, 'alerts.count').nodes.map(node => node.id)).toEqual(['alerts.log'])
  expect(mapZoom(homed, 'alerts.count').order).toEqual([])
})

test('every script edge between two steps shows as order in exactly one zoom; a malformed edge or a gone step shows none', () => {
  const image = cas()
  const zooms = Object.keys(image.capsules).map(id => mapZoom(image, id))
  const edges = Object.values(image.scripts ?? {}).flatMap(entry => (entry.edges as { from: { capsule: string }; to: { capsule: string }; exit: string }[])
    .map(edge => ({ from: edge.from.capsule, to: edge.to.capsule, exit: edge.exit })))
  expect(edges.length).toBeGreaterThan(40)
  for (const edge of edges) expect(zooms.filter(zoom => zoom.order.some(each => JSON.stringify(each) === JSON.stringify(edge))), JSON.stringify(edge)).toHaveLength(1)
  image.scripts!['alerts.log'].edges = [{ from: 'alerts.log.start', to: { capsule: 'alerts.log.end' }, exit: 'next' },
    { from: { capsule: 'alerts.log.start' }, to: { capsule: 'alerts.log.end' } }, 'bad']
  expect(mapZoom(image, 'alerts.log').order).toEqual([])
  const hidden = cas()
  setFixed(hidden.capsules['alerts.log.start'], 'lifecycle.transient', true)
  setFixed(hidden.capsules['alerts.log.start'], 'placement.shown', false)
  expect(mapZoom(hidden, 'alerts.log').order).toEqual([])
  expect(mapZoom(hidden, 'alerts.log').lines.filter(line => line.kind === 'order')).toEqual([])
})
