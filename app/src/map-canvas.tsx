// trace: REQ-0008 ARC-0005 IMP-0012 BRN-0124 BRN-0151
// IMP-0012 (REQ-0008, ARC-0005 points 1, 4 and 5): the app_map renderer's Canvas view, the second view of its zoom. It
// draws the zoomed capsule's children (mapZoom) as boxes on a flat canvas, each at its placement.map_position, or where the
// zoom diagram's columns put it (diagramColumns) while it has none, with its in and out ports, the value wires between them
// thin and a script's running order thick (each exit a row of its own), and every link among them (a text capsule whose
// structure.link_from and structure.link_to are set) as a curve labelled with its structure.link_relation, not as a box.
// With no capsule zoomed into it draws the store's apps. Open on a selected box, a double-click on it or Enter zooms into
// it, and the breadcrumb zooms back out. Dragging a box by its body, with no handle of any kind, saves where it was dropped
// as the person's set_setting (src/map-operations.ts), the change the agent's tool makes, so History lists it as theirs;
// the toolbar's Undo undoes the person's last change (the undo operation, the store's undo_change_set) and History shows
// the History page (the engine's locate). Every word is the text catalogue's (BRN-0124); nothing about the view is saved.
import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as Press, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { diagramColumns, mapZoom, type MapLine } from './app-map'
import { glyphFor } from './forms'
import { setting, type AppImage, type Fields } from './image'
import { runOperation } from './map-operations'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { HISTORY_LIMIT, loadHistory, type HistoryEntry } from './store'
import { isTransient, SHOWN } from './shown'
import { known, word, type Fills } from './words'

export const MAP_POSITION = 'placement.map_position'
export const LINK_FROM = 'structure.link_from', LINK_TO = 'structure.link_to', LINK_RELATION = 'structure.link_relation'
// A position's bounds, as placement.map_position's value type gives them (setting catalogue 14).
const MOST = 10000

export interface CanvasPort { name: string; kind?: string; wired: boolean }
// One drawn box: its capsule's title, type and type's name, its ports in and out, the running-order exits leaving it and
// whether a running-order line arrives at it, and its note (how many capsules it holds, or a text capsule's words).
export interface CanvasBox {
  id: string; title: string; type: string; typeName: string; ins: CanvasPort[]; outs: CanvasPort[]; exits: string[]
  runs: boolean; note?: string; saved?: { x: number; y: number }
}
// A line between two boxes: a value wire from an out port (or the box, when the wire's end lies deeper) to an in port,
// or running order from a step's exit to the next step.
export interface CanvasWire { kind: MapLine['kind']; from: string; to: string; port?: string; into?: string; exit?: string }
export interface CanvasLink { id: string; from: string; to: string; relation: string }
export interface CanvasLevel { id?: string; path: string[]; boxes: CanvasBox[]; wires: CanvasWire[]; links: CanvasLink[]; lines: MapLine[] }

type Say = (key: string, values?: Fills) => string
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const point = (value: unknown): value is { x: number; y: number } =>
  value !== null && typeof value === 'object' && Number.isFinite((value as Fields).x) && Number.isFinite((value as Fields).y)
const home = (image: AppImage, id: string) => {
  const at = image.capsules[id]?.home?.capsule
  return at !== undefined && at !== id && Object.hasOwn(image.capsules, at) ? at : undefined
}
const titleOf = (image: AppImage, locale: string, id: string) => {
  const key = image.capsules[id]?.text?.title_key
  const words = key === undefined ? undefined : image.text[locale]?.[key]?.text
  return typeof words === 'string' && words.trim() ? words : id
}
// The capsule the link names, when it names one: its setting's value is the capsule's id.
const end = (image: AppImage, id: string, name: string) => {
  const value = setting(image.capsules[id], name)
  return typeof value === 'string' && value !== '' ? value : undefined
}

// What the canvas draws at a level: with an id, that capsule's children (mapZoom) less its links, which become curves
// between the boxes holding their two ends; without one, the store's apps (each capsule with no home that the app
// renderer draws). Every box carries its saved map position, if it has one.
export function canvasLevel(image: AppImage, id: string | undefined, locale: string, say: Say): CanvasLevel {
  const typeName = (type: string) => {
    const key = `type.${type}`
    return image.text[locale]?.[key]?.text || known(key) ? word(image, locale, key) : type
  }
  const children = new Map<string, number>()
  for (const each of Object.keys(image.capsules)) {
    const at = home(image, each)
    // A hidden transient capsule is gone for the person (src/shown.ts), so it isn't counted.
    if (at !== undefined && !(setting(image.capsules[each], SHOWN) === false && isTransient(image, image.capsules[each])))
      children.set(at, (children.get(at) ?? 0) + 1)
  }
  const box = (child: string, ports: { in: string[]; out: string[] }, wired: Set<string>, exits: string[], runs: boolean): CanvasBox => {
    const capsule = image.capsules[child], type = capsule.declaration.type.id
    const kind = (name: string, direction: string) => capsule.ports?.find(port => port.name === name && port.direction === direction)?.value_type?.kind
    const count = children.get(child) ?? 0
    const body = (capsule.declaration.content?.props as Fields | undefined)?.body_key
    const note = type === 'text' && typeof body === 'string' ? word(image, locale, body)
      : count > 0 ? say(count === 1 ? 'cas.map.canvas.inside.one' : 'cas.map.canvas.inside.many', { count }) : undefined
    const saved = setting(capsule, MAP_POSITION)
    return { id: child, title: titleOf(image, locale, child), type, typeName: typeName(type), exits, runs,
      ins: ports.in.map(name => ({ name, kind: kind(name, 'in'), wired: wired.has(`in:${name}`) })),
      outs: ports.out.map(name => ({ name, kind: kind(name, 'out'), wired: wired.has(`out:${name}`) })),
      ...note !== undefined && { note }, ...point(saved) && { saved: { x: saved.x, y: saved.y } } }
  }
  if (id === undefined) {
    const apps = Object.keys(image.capsules).sort(compare).filter(each => home(image, each) === undefined && image.capsules[each].renderer === 'app')
    return { path: [], boxes: apps.map(each => box(each, { in: [], out: [] }, new Set(), [], false)), wires: [], links: [], lines: [] }
  }
  const zoom = mapZoom(image, id)
  // A link is a curve, never a box, even when an end isn't on this canvas; it is drawn when both ends are in boxes.
  const isLink = (node: string) => image.capsules[node].declaration.type.id === 'text'
    && end(image, node, LINK_FROM) !== undefined && end(image, node, LINK_TO) !== undefined
  const nodes = zoom.nodes.filter(node => !isLink(node.id)), drawn = new Set(nodes.map(node => node.id))
  // The drawn box that is the capsule or holds it: none for one in a hidden capsule (mapZoom leaves it out) or in a link.
  const holder = (capsule: string) => {
    const seen = new Set<string>()
    for (let at: string | undefined = capsule; at !== undefined && !seen.has(at); at = home(image, at)) {
      if (home(image, at) === id) return drawn.has(at) ? at : undefined
      seen.add(at)
    }
  }
  const links: CanvasLink[] = []
  for (const node of zoom.nodes) {
    if (!isLink(node.id)) continue
    const a = holder(end(image, node.id, LINK_FROM)!), b = holder(end(image, node.id, LINK_TO)!), relation = setting(image.capsules[node.id], LINK_RELATION)
    if (a !== undefined && b !== undefined && a !== b)
      links.push({ id: node.id, from: a, to: b, relation: typeof relation === 'string' ? relation : 'depends_on' })
  }
  const wires: CanvasWire[] = [], wired = new Map<string, Set<string>>()
  const mark = (child: string, port: string) => wired.set(child, (wired.get(child) ?? new Set()).add(port))
  for (const wire of zoom.wires) {
    const from = holder(wire.from.capsule), to = holder(wire.to.capsule)
    if (from === undefined || to === undefined || from === to) continue
    const own = { ...wire.from.capsule === from && { port: wire.from.port }, ...wire.to.capsule === to && { into: wire.to.port } }
    if (own.port) mark(from, `out:${own.port}`)
    if (own.into) mark(to, `in:${own.into}`)
    wires.push({ kind: 'value', from, to, ...own })
  }
  // A binding carries a value too (bind): from a program's output (its ref is program/port) or a variable into a capsule's
  // input, drawn as a thin wire when its two ends are in two different boxes here.
  for (const target of Object.keys(image.capsules).sort(compare)) {
    const bindings = (image.capsules[target].declaration as Fields).bindings
    for (const binding of Array.isArray(bindings) ? bindings : []) {
      const source = (binding as Fields)?.source as Fields | undefined, port = (binding as Fields)?.port
      if (typeof port !== 'string' || typeof source?.ref !== 'string' || (source.kind !== 'output' && source.kind !== 'variable')) continue
      const [capsule, output] = source.kind === 'output' ? source.ref.split('/') : [source.ref, undefined]
      const from = holder(capsule), to = holder(target)
      if (from === undefined || to === undefined || from === to) continue
      const own = { ...output !== undefined && capsule === from && { port: output }, ...target === to && { into: port } }
      if (own.port) mark(from, `out:${own.port}`)
      if (own.into) mark(to, `in:${own.into}`)
      wires.push({ kind: 'value', from, to, ...own })
    }
  }
  const exits = new Map<string, string[]>(), runs = new Set<string>()
  for (const edge of zoom.order) {
    const from = holder(edge.from), to = holder(edge.to)
    if (from === undefined || to === undefined) continue
    const own = edge.from === from
    if (own && !exits.get(from)?.includes(edge.exit)) exits.set(from, [...exits.get(from) ?? [], edge.exit])
    if (edge.to === to) runs.add(to)
    wires.push({ kind: 'order', from, to, ...own && { exit: edge.exit } })
  }
  // The layout's lines: each pair of boxes once per kind, whatever joins them; a link lays its boxes out as a value wire would.
  const joins = [...wires, ...links.map(link => ({ kind: 'value' as const, from: link.from, to: link.to }))]
  const lines = [...new Map(joins.map(join => [`${join.kind}:${join.from}>${join.to}`, { kind: join.kind, from: join.from, to: join.to }])).values()]
  return { id, path: zoom.path, links, lines,
    boxes: nodes.map(node => box(node.id, node.ports, wired.get(node.id) ?? new Set(), exits.get(node.id) ?? [], runs.has(node.id))), wires }
}

// The box's measures, in canvas px: its width, its heading, its body's padding, one port row, and the gaps the automatic
// layout leaves (wider where links run). A column of boxes with no saved position wraps once it would pass WRAP.
export const SIZE = { width: 208, head: 38, pad: 7, row: 24, note: 36, text: 54, gapX: 112, gapY: 44, linkGapX: 180, linkGapY: 64, left: 40, top: 34, wrap: 620, margin: 80 }
const rows = (box: CanvasBox) => Math.max(box.ins.length, box.outs.length + box.exits.length)
// A box's height as drawn: its heading, then its port rows or its note (a text capsule's words take two lines).
export const boxHeight = (box: CanvasBox) => 2 + SIZE.head + (rows(box) > 0 ? 2 * SIZE.pad + 1 + rows(box) * SIZE.row
  : box.note === undefined ? 0 : box.type === 'text' ? SIZE.text : SIZE.note)

// Where each box goes when it has no saved position: the zoom diagram's columns, top to bottom in each, a column wrapping
// into the next when it passes SIZE.wrap.
export function autoPlaces(level: CanvasLevel): Map<string, { x: number; y: number }> {
  const byId = new Map(level.boxes.map(box => [box.id, box]))
  const { columns } = diagramColumns(level.boxes.map(box => box.id), level.lines.filter(line => byId.has(line.from) && byId.has(line.to)))
  const places = new Map<string, { x: number; y: number }>()
  // A level with links leaves room between its boxes for the links' curves and their labels.
  const gapX = level.links.length ? SIZE.linkGapX : SIZE.gapX, gapY = level.links.length ? SIZE.linkGapY : SIZE.gapY
  let column = 0
  for (const slots of columns) {
    let y = SIZE.top
    for (const slot of slots) {
      const box = slot.id === undefined ? undefined : byId.get(slot.id)
      if (!box) continue
      if (y > SIZE.top && y + boxHeight(box) > SIZE.wrap) { column++; y = SIZE.top }
      places.set(box.id, { x: SIZE.left + column * (SIZE.width + gapX), y })
      y += boxHeight(box) + gapY
    }
    column++
  }
  return places
}

// The glyph a type's box shows in its heading; any other type shows the capsule glyph.
const TYPE_GLYPHS: Record<string, ReactNode> = {
  app: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12" /></>,
  group: <path d="M2 4.5h4.5l1.2 1.5H14v6.5H2z" />,
  program: <path d="M6 13c1.5 0 1.6-1.2 1.8-3l.6-5c.2-1.6.6-2.5 2.1-2.5M5.5 7.5h5" />,
  script: <path d="M3 4h7M3 8h10M3 12h6M12 2.5l2 1.5-2 1.5" />,
  text: <path d="M3 4h10M8 4v9M6 13h4" />,
}
const Glyph = ({ children, className }: { children: ReactNode; className?: string }) =>
  <svg className={className ?? 'map-canvas-glyph'} viewBox="0 0 16 16" aria-hidden="true" focusable="false">{children}</svg>
const UNDO = <path d="M4 6h6a3.5 3.5 0 0 1 0 7H6M4 6l3-3M4 6l3 3" />
const CLOCK = <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" /></>
const OPEN = <path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />
const LINK = <path d="M6.5 9.5 9.5 6.5M7 4.5l1.2-1.2a2.8 2.8 0 0 1 4 4L11 8.5M9 11.5l-1.2 1.2a2.8 2.8 0 0 1-4-4L5 7.5" />

// The person's newest change the undo operation would undo (scripts/agent-tool/tools.ts undo): their own, not an undo,
// and not undone by one of theirs since.
export function lastOwnChange(entries: readonly HistoryEntry[], person: string): HistoryEntry | undefined {
  const own = entries.filter(entry => entry.made_by.kind === 'person' && entry.made_by.id === person)
  const undone = new Set(own.map(entry => /^undo\.(\d+)$/.exec(entry.name)?.[1]).filter(Boolean).map(Number))
  return own.find(entry => !/^undo\.\d+$/.test(entry.name) && !undone.has(entry.revision))
}

const clamp = (value: number) => Math.max(0, Math.min(MOST, Math.round(value)))
type Point = { x: number; y: number }

export function Canvas({ view, image, locale, zoom, go }: { view: RendererView; image: AppImage; locale: string; zoom?: string
  go: (id: string | undefined) => void }) {
  const say: Say = useMemo(() => (key, values) => word(image, locale, key, values), [image, locale])
  const level = useMemo(() => canvasLevel(image, zoom, locale, say), [image, zoom, locale, say])
  const auto = useMemo(() => autoPlaces(level), [level])
  const { store } = useContext(SettingEditContext)
  // The box being dragged and where it is now; then where each dropped box was put while its save is out, with the world
  // revision its save made once the store has taken it.
  const [dragging, setDragging] = useState<{ id: string } & Point>()
  const [placed, setPlaced] = useState<ReadonlyMap<string, Point & { revision?: number }>>(new Map())
  const [selected, setSelected] = useState<string>()
  const [alert, setAlert] = useState<string>()
  const [last, setLast] = useState<HistoryEntry>()
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; pointer: number; start: Point; from: Point; moved: boolean; stop: () => void }>()
  const where = (box: CanvasBox): Point => dragging?.id === box.id ? dragging : placed.get(box.id) ?? box.saved ?? auto.get(box.id) ?? { x: 0, y: 0 }
  const address = store?.address, revision = store?.revision
  // The world revision of the image drawn: the store's revision moves on at a commit, its image only once emitted.
  const drawn = store?.image ?? revision
  // A dropped box's own place goes once the image holds it, or once the image is of the world its save made or a newer
  // one, which holds that move or whatever undid or replaced it since.
  useEffect(() => {
    setPlaced(previous => {
      const kept = new Map([...previous].filter(([id, at]) => {
        const box = level.boxes.find(each => each.id === id)
        return box !== undefined && (box.saved?.x !== at.x || box.saved?.y !== at.y)
          && !(at.revision !== undefined && drawn !== undefined && drawn >= at.revision)
      }))
      return kept.size === previous.size ? previous : kept
    })
  }, [level, drawn, placed])
  // A level the person zooms to starts with nothing selected and no message from the one before.
  useEffect(() => { setSelected(undefined); setAlert(undefined) }, [zoom])
  // The person's last change, read again whenever the world's revision moves.
  useEffect(() => {
    if (!address) return setLast(undefined)
    let live = true
    loadHistory(address, HISTORY_LIMIT).then(entries => { if (live) setLast(lastOwnChange(entries, address.profile)) },
      () => { if (live) setLast(undefined) })
    return () => { live = false }
  }, [address, revision])
  // A drag ends with the page it started on: a box left mid-air on a zoom away saves nothing.
  useEffect(() => () => drag.current?.stop(), [zoom])

  const save = async (box: CanvasBox, at: Point) => {
    if (!store) return
    const drop = { ...at }
    setPlaced(previous => new Map(previous).set(box.id, drop))
    setAlert(undefined)
    const refused = (reason: string) => {
      setPlaced(previous => { const next = new Map(previous); next.delete(box.id); return next })
      setAlert(say('cas.map.canvas.move_failed', { title: box.title, reason }))
    }
    try {
      const result = await runOperation(store.address, 'set_setting', { capsule: box.id, setting: MAP_POSITION, value: at }, image, locale)
      if (result.isError) return refused(result.content[0].text)
      // The revision the move made (the operation's result), kept with this drop unless the box was dropped again since.
      const made = (JSON.parse(result.content[0].text) as { revision?: unknown }).revision
      if (typeof made === 'number') setPlaced(previous => previous.get(box.id) === drop ? new Map(previous).set(box.id, { ...drop, revision: made }) : previous)
      await store.refresh?.()
    } catch (error) { refused((error as Error).message) }
  }
  const grab = (box: CanvasBox, event: Press<HTMLElement>) => {
    if (event.button !== 0 || !store || (event.target as HTMLElement).closest('button')) return
    drag.current?.stop()
    const pointer = event.pointerId, start = { x: event.clientX, y: event.clientY }, from = where(box)
    const follow = (move: PointerEvent) => {
      const held = drag.current
      if (move.pointerId !== pointer || !held) return
      const dx = move.clientX - start.x, dy = move.clientY - start.y
      if (!held.moved && Math.hypot(dx, dy) < 4) return
      held.moved = true
      setDragging({ id: box.id, x: clamp(from.x + dx), y: clamp(from.y + dy) })
    }
    const release = (up: PointerEvent) => {
      const held = drag.current
      if (up.pointerId !== pointer || !held) return
      stop()
      setDragging(undefined)
      if (held.moved && up.type === 'pointerup') void save(box, { x: clamp(from.x + up.clientX - start.x), y: clamp(from.y + up.clientY - start.y) })
    }
    // Followed on the window, as a capsule's grip is (src/stacking.tsx), so a live redraw of the box doesn't end the drag.
    const stop = () => {
      removeEventListener('pointermove', follow)
      removeEventListener('pointerup', release)
      removeEventListener('pointercancel', release)
      drag.current = undefined
    }
    addEventListener('pointermove', follow)
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
    drag.current = { id: box.id, pointer, start, from, moved: false, stop: () => { stop(); setDragging(undefined) } }
  }
  const undo = async () => {
    if (!store) return
    setAlert(undefined)
    try {
      const result = await runOperation(store.address, 'undo', {}, image, locale)
      if (result.isError) return setAlert(result.content[0].text)
      await store.refresh?.()
    } catch (error) { setAlert((error as Error).message) }
  }
  // The History page is the page that holds the image's history capsule; the engine's locate shows it.
  const history = useMemo(() => Object.keys(image.capsules).sort(compare).find(id => image.capsules[id].renderer === 'history'), [image])
  const showHistory = () => {
    const reason = history === undefined ? undefined : view.locate?.(history)
    if (reason !== undefined) setAlert(reason)
  }
  // The arrows move between boxes, in the order they are listed; the box with focus is the canvas's one Tab stop.
  const current = level.boxes.some(box => box.id === selected) ? selected : level.boxes[0]?.id
  const keys = (box: CanvasBox, event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter') { event.preventDefault(); go(box.id); return }
    const at = level.boxes.indexOf(box)
    const steps: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: level.boxes.length - 1 }
    if (!Object.hasOwn(steps, event.key)) return
    event.preventDefault()
    const next = level.boxes[Math.max(0, Math.min(level.boxes.length - 1, steps[event.key]))]
    flushSync(() => setSelected(next.id))
    area.current?.querySelector<HTMLElement>(`[data-map-canvas-box="${CSS.escape(next.id)}"]`)?.focus()
  }

  // Each box's place and height, for its wires and links.
  const frames = new Map(level.boxes.map(box => [box.id, { ...where(box), height: boxHeight(box), box }]))
  const width = Math.max(...[...frames.values()].map(at => at.x + SIZE.width), 0) + SIZE.margin
  const height = Math.max(...[...frames.values()].map(at => at.y + at.height), 0) + SIZE.margin
  const portY = (y: number, row: number) => y + 1 + SIZE.head + SIZE.pad + row * SIZE.row + SIZE.row / 2
  const curve = (a: Point, b: Point) => {
    const bend = Math.max(50, Math.abs(b.x - a.x) / 2)
    return `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`
  }
  const wirePath = (wire: CanvasWire) => {
    const from = frames.get(wire.from)!, to = frames.get(wire.to)!, middle = (at: typeof from) => at.y + 1 + SIZE.head / 2
    const outRow = wire.kind === 'order' ? from.box.exits.indexOf(wire.exit ?? '') : from.box.exits.length + from.box.outs.findIndex(port => port.name === wire.port)
    const inRow = wire.kind === 'value' ? to.box.ins.findIndex(port => port.name === wire.into) : -1
    const a = { x: from.x + SIZE.width, y: outRow >= 0 && (wire.kind === 'order' ? wire.exit !== undefined : wire.port !== undefined) ? portY(from.y, outRow) : middle(from) }
    const b = { x: to.x, y: inRow >= 0 ? portY(to.y, inRow) : middle(to) }
    return curve(a, b)
  }
  // A link leaves the side of its first box that faces the second and enters the side of the second facing back; the
  // links meeting one side of a box spread along it, in the order of where their other ends are.
  const centre = (at: { x: number; y: number; height: number }) => ({ x: at.x + SIZE.width / 2, y: at.y + at.height / 2 })
  const sideOf = (link: CanvasLink, start: boolean) => {
    const a = centre(frames.get(start ? link.from : link.to)!), b = centre(frames.get(start ? link.to : link.from)!)
    return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? (b.x > a.x ? 'r' : 'l') : (b.y > a.y ? 'b' : 't')
  }
  const ends = new Map<string, { link: string; start: boolean; toward: Point }[]>()
  for (const link of level.links) for (const start of [true, false]) {
    const key = `${start ? link.from : link.to}:${sideOf(link, start)}`
    ends.set(key, [...ends.get(key) ?? [], { link: link.id, start, toward: centre(frames.get(start ? link.to : link.from)!) }])
  }
  const endAt = (link: CanvasLink, start: boolean) => {
    const at = frames.get(start ? link.from : link.to)!, side = sideOf(link, start), across = side === 'l' || side === 'r'
    const shared = ends.get(`${start ? link.from : link.to}:${side}`)!
      .sort((p, q) => across ? p.toward.y - q.toward.y : p.toward.x - q.toward.x)
    const share = (shared.findIndex(each => each.link === link.id && each.start === start) + 1) / (shared.length + 1)
    return across ? { x: side === 'r' ? at.x + SIZE.width : at.x, y: at.y + at.height * share, dx: side === 'r' ? 1 : -1, dy: 0 }
      : { x: at.x + SIZE.width * share, y: side === 'b' ? at.y + at.height : at.y, dx: 0, dy: side === 'b' ? 1 : -1 }
  }
  const linkPath = (link: CanvasLink) => {
    const p = endAt(link, true), q = endAt(link, false)
    const reach = Math.max(40, Math.hypot(q.x - p.x, q.y - p.y) / 2.5)
    const c1 = { x: p.x + p.dx * reach, y: p.y + p.dy * reach }, c2 = { x: q.x + q.dx * reach, y: q.y + q.dy * reach }
    return { d: `M ${p.x} ${p.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${q.x} ${q.y}`,
      mid: { x: (p.x + 3 * c1.x + 3 * c2.x + q.x) / 8, y: (p.y + 3 * c1.y + 3 * c2.y + q.y) / 8 } }
  }
  const relationWord = (relation: string) => {
    const key = `cas.map.canvas.relation.${relation}`
    return image.text[locale]?.[key]?.text || known(key) ? say(key) : relation
  }
  const chosen = selected === undefined ? undefined : frames.get(selected)
  const here = level.id === undefined ? say('cas.map.all') : titleOf(image, locale, level.id)

  return <div className="map-canvas" data-map-canvas="">
    <div className="map-canvas-bar" role="toolbar" aria-label={say('cas.map.canvas.toolbar')}>
      <nav className="map-canvas-path" aria-label={say('cas.map.path')}><ol>
        <li><button type="button" data-focus-stop="" aria-current={level.id === undefined ? 'location' : undefined}
          onClick={() => go(undefined)}>{say('cas.map.all')}</button></li>
        {level.path.map(id => <li key={id}><button type="button" data-focus-stop="" data-map-crumb={id}
          aria-current={id === level.id ? 'location' : undefined} onClick={() => go(id)}>{titleOf(image, locale, id)}</button></li>)}
      </ol></nav>
      {store && <span className="map-canvas-tool" data-map-canvas-undo="">
        <Glyph>{UNDO}</Glyph><button type="button" className="map-canvas-link" data-focus-stop="" onClick={() => { void undo() }}>
          {say('cas.map.canvas.undo')}</button>
        {last && <b className="map-canvas-last" data-map-canvas-last="">{last.intent || last.name}</b>}</span>}
      {store && history !== undefined && view.locate && <span className="map-canvas-tool" data-map-canvas-history="">
        <Glyph>{CLOCK}</Glyph><button type="button" className="map-canvas-link" data-focus-stop="" onClick={showHistory}>
          {say('cas.map.canvas.history')}</button>
        <span>{say('cas.map.canvas.revision', { revision: store.revision })}</span></span>}
    </div>
    {alert !== undefined && <p role="alert" className="capsule-error map-canvas-alert">{alert}</p>}
    <div ref={area} className="map-canvas-area" role="group" aria-label={say('cas.map.canvas', { title: here })}>
      {level.boxes.length === 0 ? <p className="app-map-none">{say('cas.map.no_children')}</p>
        : <div className="map-canvas-sheet" style={{ width, height }}>
        <svg className="map-canvas-wires" width={width} height={height} aria-hidden="true" focusable="false">
          <defs>{['depends_on', 'part_of'].map(relation => <marker key={relation} id={`map-canvas-arrow-${relation}`} viewBox="0 0 10 10"
            refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className={`map-canvas-arrow-${relation}`} /></marker>)}</defs>
          {level.wires.map((wire, index) => <path key={index} d={wirePath(wire)} className={`map-canvas-${wire.kind}`}
            data-map-canvas-wire={wire.kind} data-map-from={wire.from} data-map-to={wire.to} />)}
          {level.links.map(link => <path key={link.id} d={linkPath(link).d} className={`map-canvas-link-line map-canvas-${link.relation}`}
            markerEnd={`url(#map-canvas-arrow-${link.relation === 'part_of' ? 'part_of' : 'depends_on'})`} data-map-canvas-link={link.id} />)}
        </svg>
        {level.links.map(link => { const { mid } = linkPath(link)
          return <span key={link.id} className={`map-canvas-chip map-canvas-${link.relation}`} data-map-canvas-chip={link.id}
            style={{ left: mid.x, top: mid.y }}><Glyph>{LINK}</Glyph>{relationWord(link.relation)}</span> })}
        {level.boxes.map(box => {
          const at = frames.get(box.id)!
          const outRows: { name: string; kind?: string; wired: boolean; order?: true }[] = [...box.exits.map(exit => ({ name: exit, wired: true, order: true as const })), ...box.outs]
          return <div key={box.id} className="map-canvas-box" data-map-canvas-box={box.id} data-type={box.type}
            data-dragging={dragging?.id === box.id ? '' : undefined} data-selected={box.id === selected ? '' : undefined}
            role="button" aria-label={box.title} aria-roledescription={box.typeName}
            tabIndex={box.id === current ? 0 : -1} {...(box.id === current && { 'data-focus-stop': '' })}
            style={{ left: at.x, top: at.y, ...store && { cursor: 'grab' } }}
            onPointerDown={event => { setSelected(box.id); grab(box, event) }} onFocus={() => setSelected(box.id)}
            onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) go(box.id) }} onKeyDown={event => keys(box, event)}>
            <div className="map-canvas-head">
              {box.runs && <i className="map-canvas-run" />}
              <span className="map-canvas-type"><Glyph>{TYPE_GLYPHS[box.type] ?? glyphFor('capsule')}</Glyph></span>
              <span className="map-canvas-name">{box.title}</span><span className="map-canvas-kind">{box.typeName}</span>
            </div>
            {rows(box) > 0 ? <div className="map-canvas-ports">
              {Array.from({ length: rows(box) }, (_, row) => {
                const into = box.ins[row], out = outRows[row]
                return <div key={row} className="map-canvas-row">
                  {into ? <span className="map-canvas-port map-canvas-in" data-map-canvas-port={`in:${into.name}`}>
                    <i className={into.wired ? 'map-canvas-dot map-canvas-on' : 'map-canvas-dot'} />{into.name}
                    {into.kind && <em>{into.kind}</em>}</span> : <span />}
                  {out ? <span className={`map-canvas-port map-canvas-out${out.order ? ' map-canvas-exit' : ''}`}
                    data-map-canvas-port={`${out.order ? 'exit' : 'out'}:${out.name}`}>
                    {out.kind && <em>{out.kind}</em>}{out.name}
                    <i className={out.order ? 'map-canvas-ex' : out.wired ? 'map-canvas-dot map-canvas-on' : 'map-canvas-dot'} /></span> : <span />}
                </div>
              })}
            </div> : box.note !== undefined && <p className={box.type === 'text' ? 'map-canvas-note map-canvas-words' : 'map-canvas-note'}>{box.note}</p>}
          </div>
        })}
        {chosen && !dragging && <div className="map-canvas-actions" role="toolbar" aria-label={say('cas.map.canvas.actions', { title: chosen.box.title })}
          style={{ left: chosen.x, top: Math.max(0, chosen.y - 40) }}>
          <button type="button" data-focus-stop="" data-map-canvas-open="" onClick={() => go(chosen.box.id)}><Glyph>{OPEN}</Glyph>
            {say('cas.map.canvas.open')}</button>
        </div>}
      </div>}
    </div>
  </div>
}

// The Structure | Canvas switch beside the map's title: which view the map draws. Nothing is saved.
export type MapMode = 'structure' | 'canvas'
export function MapModes({ view, mode, choose }: { view: RendererView; mode: MapMode; choose: (mode: MapMode) => void }) {
  const say = (key: string) => { try { return view.word(key) } catch { return word(undefined, '', key) } }
  return <span className="app-map-modes" role="group" aria-label={say('cas.map.view')}>
    {(['structure', 'canvas'] as const).map(each => <button key={each} type="button" data-focus-stop="" data-map-mode={each}
      aria-pressed={mode === each} onClick={() => choose(each)}>{say(`cas.map.views.${each}`)}</button>)}
  </span>
}

