// trace: REQ-0008 ARC-0005 IMP-0012 IMP-0013 IMP-0014 BRN-0124 BRN-0151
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
// IMP-0013 (ARC-0005 points 3 and 4): the person builds on it. New capsule (the toolbar, N, or a double-click on empty
// space) offers the types the viewed capsule's hosts accept and makes one where they pointed, by the operation that type
// takes (create; add_script and add_variable in an app; add_rule and add_step in a script or program), with its map
// position and an intent and description from the text catalogue; a selected box's bar opens, moves (into a capsule the
// person picks) or deletes it, and its side card shows its type, position and ports and edits its intent and description
// (set_setting). Each is one checked change set made by the person (runOperation), one History entry, undone by Undo. What
// they did shows at once and is held until the store's image of that change's revision or newer is drawn (Held), as a
// dropped position is; a refusal puts it back and shows the reason.
// IMP-0014 (ARC-0005 point 3): the person joins on it. A drag from an out port or a step's exit draws a dashed line to the
// pointer and letting go on an in port (or a step) runs wire, bind or order as the person; what they joined is held the
// same way. A step shows every exit its op leaves by (stepExits), so one with no line yet can be joined.
// IMP-0015 (ARC-0005 points 2 and 3): the person links capsules on it, the plan of ideas. Link in the toolbar (press the
// box a link starts from, then the one it goes to) or a drag from a box's edge to another box asks how they relate (the
// relations structure.link_relation's catalogue entry lists) and makes a link text capsule in the viewed capsule with
// structure.link_from, structure.link_to and structure.link_relation (create), drawn at once as a labelled curve and held
// like a box. Selecting a link (its label or its curve) shows its side card with From, To and Relation; Relation changes
// it (set_setting) and Delete removes it (delete), each held until the image of its change and undone at once by Undo. A
// box's side card has a Shown switch (set_setting placement.shown, memory topic map-plan-home), so a plan's group can be
// kept off the app's pages while the canvas still draws it.
import { useContext, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent as Press, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import core from '../../capsuleer-schemas/catalogue/core.json'
import settingsCatalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { diagramColumns, mapZoom, type MapLine } from './app-map'
import { glyphFor } from './forms'
import { PLATFORM, resolvedSetting, setting, type AppImage, type Capsule, type Fields } from './image'
import { LIMITS, tally, worldSet } from './platform-limits'
import { runOperation } from './map-operations'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { HISTORY_LIMIT, loadHistory, type HistoryEntry } from './store'
import { isTransient, REMOVABLE, SHOWN } from './shown'
import { known, word, type Fills } from './words'

export const MAP_POSITION = 'placement.map_position'
export const LINK_FROM = 'structure.link_from', LINK_TO = 'structure.link_to', LINK_RELATION = 'structure.link_relation'
// A position's bounds, as placement.map_position's value type gives them (setting catalogue 14).
const MOST = 10000
// The relations a link may give, as structure.link_relation's value type lists them, its default first.
const RELATION_SETTING = (settingsCatalogue as unknown as { settings: { id: string; default?: unknown; value_type: { values?: string[] } }[] }).settings
  .find(each => each.id === LINK_RELATION)
export const RELATIONS: readonly string[] = RELATION_SETTING?.value_type.values ?? []
const FIRST_RELATION = typeof RELATION_SETTING?.default === 'string' ? RELATION_SETTING.default : RELATIONS[0]

export interface CanvasPort { name: string; kind?: string; wired: boolean }
// One drawn box: its capsule's title, type and type's name, its ports in and out, the running-order exits leaving it and
// whether a running-order line arrives at it, and its note (how many capsules it holds, or a text capsule's words).
export interface CanvasBox {
  id: string; title: string; type: string; typeName: string; ins: CanvasPort[]; outs: CanvasPort[]; exits: string[]
  runs: boolean; note?: string; saved?: { x: number; y: number }
  // REQ-0010 step 5: the world's Platform settings box shows how many of its limits each kind of evidence holds.
  chips?: { kind: string; words: string }[]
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

// The exits a step's op leaves by, as the compiler reads them (crates/capsule-compiler/src/logic.rs exits): a branch's
// then and else, or its default and its cases' or ranges' exits; any other op's from the core catalogue. A box shows each
// but catch and finally, which it shows once a line leaves by them, so each exit a person may join is there to drag from.
type CoreOp = { name: string; exits?: string[]; exits_from?: string; ports?: { direction: string; required?: boolean }[] }
const OPS = new Map((core as unknown as { ops: CoreOp[] }).ops.map(op => [op.name, op]))
const QUIET_EXITS = new Set(['catch', 'finally'])
export function stepExits(capsule: Capsule | undefined): string[] {
  const op = capsule?.declaration.logic?.op as Fields | undefined, entry = typeof op?.name === 'string' ? OPS.get(op.name) : undefined
  if (!op || !entry) return []
  const arms = (op.cases ?? op.ranges) as Fields[] | undefined
  const exits = entry.exits_from !== 'branch_arms' ? entry.exits ?? []
    : typeof op.kind !== 'string' ? ['then', 'else'] : ['default', ...(Array.isArray(arms) ? arms : []).map(arm => arm?.exit).filter((exit): exit is string => typeof exit === 'string')]
  return exits.filter(exit => !QUIET_EXITS.has(exit))
}

// A type's name in the person's words (type.group: Group), else its id.
const typeWord = (image: AppImage, locale: string, type: string) => {
  const key = `type.${type}`
  return image.text[locale]?.[key]?.text || known(key) ? word(image, locale, key) : type
}

// What the canvas draws at a level: with an id, that capsule's children (mapZoom) less its links, which become curves
// between the boxes holding their two ends; without one, the store's apps (each capsule with no home that the app
// renderer draws). Every box carries its saved map position, if it has one.
export function canvasLevel(image: AppImage, id: string | undefined, locale: string, say: Say): CanvasLevel {
  const typeName = (type: string) => typeWord(image, locale, type)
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
    // The store's apps, and after them the world's Platform settings (REQ-0010 step 5), listed as the agent's group is:
    // a group kept off every page, whose box says how many limits it holds and how many of each kind of evidence. It
    // comes last, so the apps keep the places the canvas lays them out in.
    const apps = [...Object.keys(image.capsules).sort(compare).filter(each => home(image, each) === undefined && image.capsules[each].renderer === 'app'),
      ...Object.hasOwn(image.capsules, PLATFORM) && home(image, PLATFORM) === undefined ? [PLATFORM] : []]
    return { path: [], boxes: apps.map(each => {
      const drawn = box(each, { in: [], out: [] }, new Set(), [], false)
      if (each !== PLATFORM) return drawn
      const counts = tally(image)
      return { ...drawn, note: say('cas.limit.map.note', { count: LIMITS.length }),
        chips: (['measured', 'source', 'unproven'] as const).filter(kind => counts[kind] > 0)
          .map(kind => ({ kind, words: say(`cas.limit.tally.${kind}`, { count: counts[kind] }) })) }
    }), wires: [], links: [], lines: [] }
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
  // In a script each step shows every exit it may leave by (stepExits), then any other exit a line leaves it by.
  const script = image.capsules[id]?.declaration.logic?.op?.name === 'script'
  const exitsOf = (node: string) => {
    const used = exits.get(node) ?? [], all = script && image.capsules[node].declaration.type.id === 'step' ? stepExits(image.capsules[node]) : []
    return [...all, ...used.filter(exit => !all.includes(exit))]
  }
  return { id, path: zoom.path, links, lines: linesOf(wires, links),
    boxes: nodes.map(node => box(node.id, node.ports, wired.get(node.id) ?? new Set(), exitsOf(node.id), runs.has(node.id))), wires }
}
// The layout's lines: each pair of boxes once per kind, whatever joins them; a link lays its boxes out as a value wire would.
const linesOf = (wires: readonly CanvasWire[], links: readonly CanvasLink[]): MapLine[] => {
  const joins = [...wires, ...links.map(link => ({ kind: 'value' as const, from: link.from, to: link.to }))]
  return [...new Map(joins.map(join => [`${join.kind}:${join.from}>${join.to}`, { kind: join.kind, from: join.from, to: join.to }])).values()]
}

// The box's measures, in canvas px: its width, its heading, its body's padding, one port row, and the gaps the automatic
// layout leaves (wider where links run). A column of boxes with no saved position wraps once it would pass WRAP.
export const SIZE = { width: 208, wide: 250, head: 38, pad: 7, row: 24, note: 36, text: 54, gapX: 112, gapY: 44, linkGapX: 180, linkGapY: 64, left: 40, top: 34, wrap: 620, margin: 80 }
// A box with evidence chips (the Platform settings box) is drawn wider, as its title and its chips need; it has no ports,
// wires or links, so only the canvas's extent reads its width.
export const boxWidth = (box: CanvasBox) => box.chips ? SIZE.wide : SIZE.width
const rows = (box: CanvasBox) => Math.max(box.ins.length, box.outs.length + box.exits.length)
// A box's height as drawn: its heading, then its port rows or its note (a text capsule's words take two lines).
export const boxHeight = (box: CanvasBox) => 2 + SIZE.head + (rows(box) > 0 ? 2 * SIZE.pad + 1 + rows(box) * SIZE.row
  : box.note === undefined ? 0 : box.type === 'text' || box.chips ? SIZE.text : SIZE.note) + (box.chips ? SIZE.row : 0)

// Where each box goes when it has no saved position: the zoom diagram's columns, top to bottom in each, a column wrapping
// into the next when it passes SIZE.wrap. A box that would cover a box drawn at its saved position goes on below it, so no
// box is laid out over one the person or a world placed (REQ-0010 step 5: the Platform settings box joins the top level).
export function autoPlaces(level: CanvasLevel): Map<string, { x: number; y: number }> {
  const byId = new Map(level.boxes.map(box => [box.id, box]))
  const { columns } = diagramColumns(level.boxes.map(box => box.id), level.lines.filter(line => byId.has(line.from) && byId.has(line.to)))
  const places = new Map<string, { x: number; y: number }>()
  // A level with links leaves room between its boxes for the links' curves and their labels.
  const gapX = level.links.length ? SIZE.linkGapX : SIZE.gapX, gapY = level.links.length ? SIZE.linkGapY : SIZE.gapY
  const kept = level.boxes.filter(box => box.saved).map(box => ({ ...box.saved!, width: boxWidth(box), height: boxHeight(box) }))
  const covers = (box: CanvasBox, x: number, y: number) => kept.find(at => x < at.x + at.width && at.x < x + boxWidth(box)
    && y < at.y + at.height && at.y < y + boxHeight(box))
  let column = 0
  for (const slots of columns) {
    let y = SIZE.top
    for (const slot of slots) {
      const box = slot.id === undefined ? undefined : byId.get(slot.id)
      if (!box) continue
      for (let tries = 0; ; tries++) {
        if (y > SIZE.top && y + boxHeight(box) > SIZE.wrap) { column++; y = SIZE.top }
        const under = box.saved || tries > kept.length ? undefined : covers(box, SIZE.left + column * (SIZE.width + gapX), y)
        if (!under) break
        y = under.y + under.height + gapY
      }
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
const PLUS = <path d="M8 3v10M3 8h10" />
const MOVE = <path d="M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" />
const TRASH = <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" />
const DOWN = <path d="m4 6 4 4 4-4" />
const UP = <path d="m4 10 4-4 4 4" />
const glyphOf = (type: string) => TYPE_GLYPHS[type] ?? glyphFor('capsule')

// The person's newest change the undo operation would undo (scripts/agent-tool/tools.ts undo): their own, not an undo,
// and not undone by one of theirs since.
export function lastOwnChange(entries: readonly HistoryEntry[], person: string): HistoryEntry | undefined {
  const own = entries.filter(entry => entry.made_by.kind === 'person' && entry.made_by.id === person)
  const undone = new Set(own.map(entry => /^undo\.(\d+)$/.exec(entry.name)?.[1]).filter(Boolean).map(Number))
  return own.find(entry => !/^undo\.\d+$/.test(entry.name) && !undone.has(entry.revision))
}

const clamp = (value: number) => Math.max(0, Math.min(MOST, Math.round(value)))
// How near a box's border, in canvas px, a press starts a link rather than a move.
const EDGE = 8
type Point = { x: number; y: number }

// The core types as the shipped catalogue gives them, as the app reads every type's hosts (src/image.ts hostsFor).
type CoreType = { id: string; renderer?: string | null; hosts?: { name: string; accepts?: string[] }[]; policy?: Record<string, string> }
const TYPES = core.types as unknown as CoreType[]
const typeOf = (id: string) => TYPES.find(type => type.id === id)
/** The operation a capsule of a type is made by on the canvas (ARC-0005 point 3). */
export type MakeOperation = 'create' | 'add_script' | 'add_variable' | 'add_rule' | 'add_step'
export interface Making { type: string; op: MakeOperation }
// The types New capsule shows before More, in this order when the viewed capsule takes them (the approved mockup's).
const FIRST = ['app', 'group', 'program', 'script', 'text', 'variable', 'step', 'rule']
// A logic capsule no operation makes: each needs an op of its own the canvas can't give it.
const UNMADE = new Set(['cell', 'use', 'secret'])
const isScript = (capsule?: Capsule) => capsule?.declaration.logic?.op?.name === 'script'
const isProgram = (capsule?: Capsule) => capsule?.declaration.type.id === 'program'
/** The types a person can make inside a capsule on its canvas: each drawable type one of its hosts accepts, with the
 * operation that puts it there. A script and a variable go in an app's logic (add_script, add_variable), a step in a
 * script (add_step), a rule in a script or program (add_rule); every other drawable type is made by create. */
export function makeable(image: AppImage, zoom: string | undefined): Making[] {
  const viewed = zoom === undefined ? undefined : image.capsules[zoom]
  if (!viewed) return []
  const kind = viewed.declaration.type.id
  const accepted = new Set((typeOf(kind)?.hosts ?? []).flatMap(host => host.accepts?.includes('*') ? TYPES.map(type => type.id) : host.accepts ?? []))
  const operation = (type: string): MakeOperation | undefined => {
    if (UNMADE.has(type) || typeof typeOf(type)?.renderer !== 'string') return
    if (type === 'script') return kind === 'app' ? 'add_script' : undefined
    if (type === 'variable') return kind === 'app' ? 'add_variable' : undefined
    if (type === 'step') return isScript(viewed) ? 'add_step' : undefined
    if (type === 'rule') return isScript(viewed) || isProgram(viewed) ? 'add_rule' : undefined
    return 'create'
  }
  const rank = (type: string) => FIRST.includes(type) ? FIRST.indexOf(type) : FIRST.length
  return [...accepted].flatMap(type => { const op = operation(type); return op ? [{ type, op }] : [] })
    .sort((a, b) => rank(a.type) - rank(b.type) || compare(a.type, b.type))
}
// The ops a rule a person makes may work out: those that need nothing but their name (capsule.schema.json).
export const RULE_OPS = ['clock', 'not', 'all', 'any', 'is_known', 'latch', 'sample', 'peak', 'clamp'] as const
// Of those, the ones New capsule offers: an op with an input the core catalogue marks required is refused while nothing
// feeds it (the compiler's L_INPUT_REQUIRED), and the card makes a rule with nothing wired or bound into it.
export const MADE_RULE_OPS = RULE_OPS.filter(op => !OPS.get(op)?.ports?.some(port => port.direction === 'in' && port.required))
// What a step a person makes does, and what a variable they make holds, with the value type and starting value it gets.
export const STEP_DOES = ['open', 'show', 'hide'] as const
export const VARIABLE_KINDS = { bool: { type: { kind: 'bool' }, value: false }, int: { type: { kind: 'int', min: 0, max: 1000000 }, value: 0 },
  text: { type: { kind: 'text', max_bytes: 200, format: 'plain' }, value: '' } } as const
type Kind = keyof typeof VARIABLE_KINDS

// The app a capsule is in: the capsule the app renderer draws that holds it.
const appHolding = (image: AppImage, id: string) => {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at !== undefined && !seen.has(at); at = home(image, at)) {
    if (image.capsules[at]?.renderer === 'app') return at
    seen.add(at)
  }
}
// A box's id before the operation that makes it answers: the canvas draws it under this key, and swaps in its id after.
const PENDING = 'pending:'

// What the person did that the image the canvas draws doesn't show yet (map-canvas-pending): each capsule they made here,
// at the point they made it, and each box they deleted or moved into another capsule, gone, until an image of the world
// its change made, or a newer one, is drawn. revision is that world's once the store has taken the change; a held
// capsule keeps what it was, so an Undo of its change shows at once too.
export interface Made { key: string; id?: string; parent?: string; box: CanvasBox; intent: string; description: string; revision?: number; mark?: object }
// A box or link gone: a box keeps what it was, a link its ends and relation, so an Undo brings either back at once.
export interface Gone { box?: CanvasBox; link?: CanvasLink; parent?: string; intent: string; description: string; revision?: number; mark?: object }
// What one of the person's changes on this canvas did, by the revision it made, so an Undo of it shows at once: the
// capsule it made, the boxes it took away, and the boxes it placed with where each was before (none: laid out); the
// line it joined, the link it made, or the relation a link had before it changed it.
interface Done {
  made?: Made; gone?: [string, Gone][]; placed?: [string, Point | undefined][]; joined?: { wire: CanvasWire; parent?: string; replaced: CanvasWire[] }
  linked?: { link: CanvasLink; parent?: string }; related?: [string, string]
}
// A wire or running-order line the person joined on the canvas at zoom parent (IMP-0014), or with cut one held away (an
// Undo of a join shows at once).
export interface Joined { wire: CanvasWire; parent?: string; cut?: boolean; revision?: number; mark?: object }
// A link the person made on the canvas at zoom parent (IMP-0015), or with cut one held away; and a link's relation as
// they set it from its side card.
export interface Linked { link: CanvasLink; parent?: string; cut?: boolean; revision?: number; mark?: object }
export interface Related { relation: string; revision?: number; mark?: object }
export interface Held { made: readonly Made[]; gone: ReadonlyMap<string, Gone>; joined: readonly Joined[]; linked: readonly Linked[]; related: ReadonlyMap<string, Related> }
const NOTHING_HELD: Held = { made: [], gone: new Map(), joined: [], linked: [], related: new Map() }
const sameWire = (a: CanvasWire, b: CanvasWire) => a.kind === b.kind && a.from === b.from && a.to === b.to && a.port === b.port && a.into === b.into && a.exit === b.exit
/** Whether wire a gives way to b: it is b, or b takes its place, since an in port takes one wire or binding (wire's rewire,
 * bind) and a step's exit leads to one step (order). */
export const givesWay = (a: CanvasWire, b: CanvasWire) => sameWire(a, b) || a.kind === b.kind
  && (b.kind === 'order' ? b.exit !== undefined && a.from === b.from && a.exit === b.exit : b.into !== undefined && a.to === b.to && a.into === b.into)

/** The level as the person left it: less each box they deleted or moved away (and any line to it), with each capsule
 * they made here that the image doesn't hold yet, and each wire or line they joined here (in place of the one it
 * replaces) or took away by an Undo. */
export function withHeld(level: CanvasLevel, held: Held, zoom: string | undefined): CanvasLevel {
  if (!held.made.length && !held.gone.size && !held.joined.length && !held.linked.length && !held.related.size) return level
  const boxes = level.boxes.filter(box => !held.gone.has(box.id)), present = new Set(boxes.map(box => box.id))
  for (const made of held.made) {
    const id = made.id ?? made.key
    if (made.parent === zoom && !present.has(id) && !held.gone.has(id)) { boxes.push({ ...made.box, id }); present.add(id) }
  }
  const kept = (join: { from: string; to: string }) => present.has(join.from) && present.has(join.to)
  let links = level.links.filter(link => kept(link) && !held.gone.has(link.id))
  // Each link made here (in place of the image's own, by id) or held away by an Undo, then each relation set here.
  const linked = held.linked.filter(each => each.parent === zoom)
  for (const each of linked) {
    links = links.filter(link => link.id !== each.link.id)
    if (!each.cut && kept(each.link) && !held.gone.has(each.link.id)) links.push(each.link)
  }
  if (held.related.size) links = links.map(link => held.related.has(link.id) ? { ...link, relation: held.related.get(link.id)!.relation } : link)
  let wires = level.wires.filter(kept)
  const joined = held.joined.filter(each => each.parent === zoom)
  if (!joined.length) return { ...level, boxes, wires, lines: linked.length ? linesOf(wires, links) : level.lines.filter(kept), links }
  for (const each of joined) {
    wires = wires.filter(wire => !(each.cut ? sameWire(wire, each.wire) : givesWay(wire, each.wire)))
    if (!each.cut && kept(each.wire)) wires.push(each.wire)
  }
  // Each box's ports and exits as these wires leave them: a port a wire meets is wired, a step a line arrives at runs.
  const drawn = boxes.map(box => ({ ...box,
    ins: box.ins.map(port => ({ ...port, wired: wires.some(wire => wire.kind === 'value' && wire.to === box.id && wire.into === port.name) })),
    outs: box.outs.map(port => ({ ...port, wired: wires.some(wire => wire.kind === 'value' && wire.from === box.id && wire.port === port.name) })),
    exits: [...box.exits, ...wires.flatMap(wire => wire.kind === 'order' && wire.from === box.id && wire.exit !== undefined && !box.exits.includes(wire.exit) ? [wire.exit] : [])],
    runs: wires.some(wire => wire.kind === 'order' && wire.to === box.id) }))
  return { ...level, boxes: drawn, wires, links, lines: linesOf(wires, links) }
}
// What the person's change gave back: the revision it made, and the capsule it made when it made one (add_step names its
// script as well as the step it made, so the step is read first).
// A wire or line being drawn: the operation it takes, the box and port (or exit) it leaves, where it starts and the pointer.
type Wiring = { kind: 'wire' | 'bind' | 'order'; from: string; port: string; start: Point; at: Point }
// Where a drawn wire would end: a box, the in port under the pointer (for a value wire), and whether the canvas expects
// the operation to take it (the operation and the compiler still judge it on the drop).
type Aim = { box: CanvasBox; port?: string; fit: boolean; wiring: Wiring }
type Frame = Point & { height: number; box: CanvasBox }
const answer = (text: string): { revision?: number; id?: string; deleted?: string[]; undid?: number } => {
  const reply = JSON.parse(text) as Fields
  const id = [reply.step, reply.capsule, reply.rule, reply.variable, reply.script].find(each => typeof each === 'string') as string | undefined
  return { ...typeof reply.revision === 'number' && { revision: reply.revision }, ...id !== undefined && { id },
    ...Array.isArray(reply.deleted) && { deleted: reply.deleted.filter((each): each is string => typeof each === 'string') },
    ...typeof reply.undid === 'number' && { undid: reply.undid } }
}
const declared = (image: AppImage, id: string, field: 'intent' | 'description') => {
  const value = ((image.capsules[id]?.declaration as Fields | undefined)?.text as Fields | undefined)?.[field]
  return typeof value === 'string' ? value : undefined
}

export function Canvas({ view, image, locale, zoom, go }: { view: RendererView; image: AppImage; locale: string; zoom?: string
  go: (id: string | undefined) => void }) {
  const say: Say = useMemo(() => (key, values) => word(image, locale, key, values), [image, locale])
  const { store } = useContext(SettingEditContext)
  // What the person did that the image drawn doesn't show yet: capsules made and boxes gone (Held), dropped positions,
  // and intents and descriptions saved from the side card (by capsule and field), each with the revision its change made
  // once the store has taken it.
  const [held, setHeld] = useState<Held>(NOTHING_HELD)
  const base = useMemo(() => canvasLevel(image, zoom, locale, say), [image, zoom, locale, say])
  const level = useMemo(() => withHeld(base, held, zoom), [base, held, zoom])
  const auto = useMemo(() => autoPlaces(level), [level])
  // The box being dragged and where it is now; then where each dropped box was put while its save is out, with the world
  // revision its save made once the store has taken it, and where it was before (which an Undo of it puts back).
  const [dragging, setDragging] = useState<{ id: string } & Point>()
  const [placed, setPlaced] = useState<ReadonlyMap<string, Point & { revision?: number; from?: Point; mark?: object }>>(new Map())
  const [edits, setEdits] = useState<ReadonlyMap<string, { value: string; revision?: number }>>(new Map())
  const [selected, setSelected] = useState<string>()
  const [alert, setAlert] = useState<string>()
  const [last, setLast] = useState<HistoryEntry>()
  // New capsule's card, at the point the new box goes, and the capsule-to-move-into list of the selected box.
  const [making, setMaking] = useState<{ at: Point; type?: string; more?: boolean; does: typeof STEP_DOES[number]; op: string; kind: Kind; problem?: string }>()
  const [moving, setMoving] = useState<string>()
  // A wire or running-order line the person is drawing from a port or exit, to the pointer (IMP-0014).
  const [wiring, setWiring] = useState<Wiring>()
  // Linking (IMP-0015): whether the toolbar's Link is on, the box a link starts from once pressed with it on, a link
  // being drawn from a box to the pointer, and the two boxes a link is about to join while the person picks how they
  // relate. Then each box's Shown as set from its side card, while its change is out.
  const [linking, setLinking] = useState(false)
  const [linkFrom, setLinkFrom] = useState<string>()
  const [drawingLink, setDrawingLink] = useState<{ from: string; start: Point; at: Point }>()
  const [relating, setRelating] = useState<{ from: string; to: string; at: Point }>()
  const [shownEdits, setShownEdits] = useState<ReadonlyMap<string, { value: boolean; revision?: number }>>(new Map())
  // The name each link made here was given, for its side card before the image holds its title.
  const [linkTitles, setLinkTitles] = useState<ReadonlyMap<string, string>>(new Map())
  // The box whose edge the pointer is over, where a press starts a link.
  const [edgeBox, setEdgeBox] = useState<string>()
  const linkFromRef = useRef(linkFrom)
  linkFromRef.current = linkFrom
  const framesRef = useRef(new Map<string, Frame>())
  const root = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const pointerAt = useRef<Point>()
  const drag = useRef<{ id: string; pointer: number; start: Point; from: Point; moved: boolean; stop: () => void }>()
  // Each made box's id, once the operation making it answers (undefined if it was refused): what is done to the box before
  // then waits for it.
  const creations = useRef(new Map<string, Promise<string | undefined>>())
  const counter = useRef(0)
  const done = useRef(new Map<number, Done>())
  const heldRef = useRef(held), placedRef = useRef(placed)
  heldRef.current = held
  placedRef.current = placed
  const where = (box: CanvasBox): Point => dragging?.id === box.id ? dragging : placed.get(box.id) ?? box.saved ?? auto.get(box.id) ?? { x: 0, y: 0 }
  const address = store?.address, revision = store?.revision
  // The world revision of the image drawn: the store's revision moves on at a commit, its image only once emitted.
  const drawn = store?.image ?? revision
  // A dropped box's own place goes once the image holds it, or once the image is of the world its save made or a newer
  // one, which holds that move or whatever undid or replaced it since; so does each other held change.
  useEffect(() => {
    const due = (at: { revision?: number }) => at.revision !== undefined && drawn !== undefined && drawn >= at.revision
    setPlaced(previous => {
      const kept = new Map([...previous].filter(([id, at]) => {
        const box = level.boxes.find(each => each.id === id)
        return box !== undefined && (box.saved?.x !== at.x || box.saved?.y !== at.y) && !due(at)
      }))
      return kept.size === previous.size ? previous : kept
    })
    setHeld(previous => {
      const made = previous.made.filter(each => !due(each)), gone = new Map([...previous.gone].filter(([, each]) => !due(each)))
      const joined = previous.joined.filter(each => !due(each)), linked = previous.linked.filter(each => !due(each))
      const related = new Map([...previous.related].filter(([, each]) => !due(each)))
      return made.length === previous.made.length && gone.size === previous.gone.size && joined.length === previous.joined.length
        && linked.length === previous.linked.length && related.size === previous.related.size ? previous : { made, gone, joined, linked, related }
    })
    setEdits(previous => {
      const kept = new Map([...previous].filter(([, each]) => !due(each)))
      return kept.size === previous.size ? previous : kept
    })
    setShownEdits(previous => {
      const kept = new Map([...previous].filter(([, each]) => !due(each)))
      return kept.size === previous.size ? previous : kept
    })
  }, [level, drawn, placed, held, edits, shownEdits])
  // A level the person zooms to starts with nothing selected, no card open and no message from the one before.
  useEffect(() => {
    setSelected(undefined); setAlert(undefined); setMaking(undefined); setMoving(undefined)
    setLinking(false); setLinkFrom(undefined); setRelating(undefined)
  }, [zoom])
  useEffect(() => { setMoving(undefined) }, [selected])
  // A selected box where the side card's column now takes the area's right edge is scrolled back into view: a box made
  // here at once, and a pressed one once it is let go (not while it may be dragged).
  const reveal = (id: string) => requestAnimationFrame(() => area.current?.querySelector(`[data-map-canvas-box="${CSS.escape(id)}"]`)
    ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }))
  useEffect(() => { if (selected !== undefined && !drag.current) reveal(selected) }, [selected])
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
  // Escape closes an open card, or the link being made and then Link, before the keymap (which listens on the document)
  // takes it to zoom out.
  useEffect(() => {
    if (!making && !moving && !relating && !linking) return
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setMaking(undefined)
      setMoving(undefined)
      if (relating || linkFromRef.current !== undefined) { setRelating(undefined); setLinkFrom(undefined) } else setLinking(false)
    }
    window.addEventListener('keydown', close, { capture: true })
    return () => window.removeEventListener('keydown', close, { capture: true })
  }, [making, moving, relating, linking])
  // A made card scrolls into view where it opened.
  useEffect(() => { area.current?.querySelector<HTMLElement>('[data-map-canvas-new]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [making?.at])

  const failed = (error: unknown) => (error as Error).message
  const refreshed = async () => { await store?.refresh?.() }

  const save = async (box: CanvasBox, at: Point, from: Point) => {
    if (!store) return
    const drop = { ...at, from }
    setPlaced(previous => new Map(previous).set(box.id, drop))
    setAlert(undefined)
    const refused = (id: string, reason: string) => {
      setPlaced(previous => { const next = new Map(previous); next.delete(id); return next })
      setAlert(say('cas.map.canvas.move_failed', { title: box.title, reason }))
    }
    const id = box.id.startsWith(PENDING) ? await creations.current.get(box.id) : box.id
    if (id === undefined) return
    try {
      const result = await runOperation(store.address, 'set_setting', { capsule: id, setting: MAP_POSITION, value: at }, image, locale)
      if (result.isError) return refused(id, result.content[0].text)
      // The revision the move made (the operation's result), kept with this drop unless the box was dropped again since.
      const made = answer(result.content[0].text).revision
      if (made !== undefined) {
        setPlaced(previous => previous.get(id) === drop ? new Map(previous).set(id, { ...drop, revision: made }) : previous)
        done.current.set(made, { placed: [[id, from]] })
      }
      await refreshed()
    } catch (error) { refused(id, failed(error)) }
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
      if (held.moved && up.type === 'pointerup') void save(box, { x: clamp(from.x + up.clientX - start.x), y: clamp(from.y + up.clientY - start.y) }, from)
      else if (up.type === 'pointerup') reveal(box.id)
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

  // An Undo of a change the person made on this canvas shows at once, before the store has answered: what the change
  // made goes, what it deleted or moved away comes back and a dropped box goes back where it was (from the record of
  // that change, done). Its holds carry a mark until the store answers; then each is held until the image of the Undo's
  // own revision (settle), or taken away again if the store undid something else or refused (cancel), and the holds of
  // the change itself come back.
  const reverse = (target: number) => {
    const change = done.current.get(target)
    if (!change) return undefined
    const mark = {}, before = heldRef.current, placedBefore = placedRef.current
    const kept = (each: { revision?: number }) => each.revision !== target
    setHeld(previous => {
      const made = previous.made.filter(kept), gone = new Map([...previous.gone].filter(([, each]) => kept(each)))
      // A join undone: its wire goes at once and the one it replaced comes back.
      const joined = previous.joined.filter(kept)
      if (change.joined) joined.push({ wire: change.joined.wire, parent: change.joined.parent, cut: true, mark },
        ...change.joined.replaced.map(wire => ({ wire, parent: change.joined!.parent, mark })))
      // A link made goes at once; a link deleted comes back; a relation changed goes back to what it was.
      const linked = previous.linked.filter(kept), related = new Map([...previous.related].filter(([, each]) => kept(each)))
      if (change.linked) linked.push({ link: change.linked.link, parent: change.linked.parent, cut: true, mark })
      if (change.related) related.set(change.related[0], { relation: change.related[1], mark })
      if (change.made?.id !== undefined) gone.set(change.made.id, { box: change.made.box, parent: change.made.parent, intent: change.made.intent,
        description: change.made.description, mark })
      for (const [id, each] of change.gone ?? []) {
        if (each.box) made.push({ key: id, id, parent: each.parent, box: each.box, intent: each.intent, description: each.description, mark })
        else if (each.link) linked.push({ link: each.link, parent: each.parent, mark })
        else continue
        gone.delete(id)
      }
      return { made, gone, joined, linked, related }
    })
    setPlaced(previous => {
      const next = new Map([...previous].filter(([, each]) => kept(each)))
      for (const [id, from] of change.placed ?? []) if (from) next.set(id, { ...from, mark }); else next.delete(id)
      return next
    })
    const marked = <T extends { mark?: object }>(each: T) => each.mark === mark
    return {
      settle: (at: number) => {
        const settled = <T extends { mark?: object; revision?: number }>(each: T): T => marked(each) ? { ...each, mark: undefined, revision: at } : each
        setHeld(previous => ({ made: previous.made.map(settled), gone: new Map([...previous.gone].map(([id, each]) => [id, settled(each)])),
          joined: previous.joined.map(settled), linked: previous.linked.map(settled),
          related: new Map([...previous.related].map(([id, each]) => [id, settled(each)])) }))
        setPlaced(previous => new Map([...previous].map(([id, each]) => [id, settled(each)])))
      },
      cancel: () => {
        setHeld(previous => ({ made: [...previous.made.filter(each => !marked(each)), ...before.made.filter(each => !kept(each))],
          gone: new Map([...[...previous.gone].filter(([, each]) => !marked(each)), ...[...before.gone].filter(([, each]) => !kept(each))]),
          joined: [...previous.joined.filter(each => !marked(each)), ...before.joined.filter(each => !kept(each))],
          linked: [...previous.linked.filter(each => !marked(each)), ...before.linked.filter(each => !kept(each))],
          related: new Map([...[...previous.related].filter(([, each]) => !marked(each)), ...[...before.related].filter(([, each]) => !kept(each))]) }))
        setPlaced(previous => new Map([...[...previous].filter(([, each]) => !marked(each)), ...[...placedBefore].filter(([, each]) => !kept(each))]))
      },
    }
  }
  const undo = async () => {
    if (!store) return
    setAlert(undefined)
    // The change the undo operation undoes is the person's last own change (lastOwnChange, read from History).
    const expected = last?.revision, shown = expected === undefined ? undefined : reverse(expected)
    try {
      const result = await runOperation(store.address, 'undo', {}, image, locale)
      if (result.isError) { shown?.cancel(); return setAlert(result.content[0].text) }
      const { undid } = answer(result.content[0].text)
      const reversed = undid === expected ? shown : (shown?.cancel(), undid === undefined ? undefined : reverse(undid))
      if (reversed && undid !== undefined) {
        // The Undo's own revision, from History; the one after the change it undid if History can't be read.
        let at: number | undefined
        try { at = (await loadHistory(store.address, 20)).find(entry => entry.name === `undo.${undid}`)?.revision } catch { at = undefined }
        reversed.settle(at ?? undid + 1)
      }
      await refreshed()
    } catch (error) { shown?.cancel(); setAlert(failed(error)) }
  }

  // New capsule: the types the viewed capsule takes, and the point the new box goes (where the person pointed, else clear
  // of every box).
  const makes = useMemo(() => makeable(image, zoom), [image, zoom])
  const canMake = !!store && zoom !== undefined && makes.length > 0
  const sheetPoint = (event: { clientX: number; clientY: number }): Point => {
    const box = sheet.current?.getBoundingClientRect()
    return { x: clamp(event.clientX - (box?.left ?? 0)), y: clamp(event.clientY - (box?.top ?? 0)) }
  }
  const clearPoint = (): Point => {
    const right = Math.max(...level.boxes.map(box => where(box).x + boxWidth(box)), SIZE.left - SIZE.gapX)
    return { x: clamp(right + SIZE.gapX), y: SIZE.top }
  }
  const startMaking = (at: Point = pointerAt.current ?? clearPoint()) => {
    if (!canMake) return
    setMoving(undefined)
    // Group first where it can be made (the owner's check makes one), else a script's step or a rule, else the first.
    const type = ['group', 'step', 'rule'].find(each => makes.some(make => make.type === each)) ?? makes[0].type
    setMaking({ at, type, does: 'open', op: MADE_RULE_OPS[0], kind: 'bool' })
  }
  // A step acts on a capsule in its script's app (one drawn, not logic), chosen from them by title.
  const targets = useMemo(() => {
    if (!making || making.type !== 'step' || zoom === undefined) return []
    const app = appHolding(image, zoom)
    return Object.keys(image.capsules).filter(id => id !== app && appHolding(image, id) === app
      && !['logic_node', 'logic_graph'].includes(image.capsules[id].renderer ?? ''))
      .map(id => ({ id, title: titleOf(image, locale, id) })).sort((a, b) => compare(a.title, b.title) || compare(a.id, b.id))
  }, [making, image, zoom, locale])
  const make = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!store || !making || zoom === undefined) return
    const form = new FormData(event.currentTarget), type = making.type ?? makes[0].type, op = makes.find(each => each.type === type)?.op ?? 'create'
    const name = String(form.get('name') ?? '').trim(), target = String(form.get('target') ?? '')
    if (op === 'add_step' ? !target : !name) return setMaking({ ...making, problem: say(op === 'add_step' ? 'cas.map.canvas.new.no_target' : 'cas.map.canvas.new.empty') })
    const at = making.at, settings = { [MAP_POSITION]: at }, typeName = typeWord(image, locale, type)
    const title = op === 'add_step' ? say(`cas.operation.made.step.${making.does}.title`, { capsule: titleOf(image, locale, target) }) : name
    // A step has no name field: what it is called (its title) names it in the intent it is held with.
    const why = { name: title, type: typeName, parent: titleOf(image, locale, zoom) }
    const intent = say('cas.map.canvas.made.intent', why), description = say('cas.map.canvas.made.description', why)
    const kind = VARIABLE_KINDS[making.kind]
    const args = op === 'add_step' ? { script: zoom, step: { do: making.does, capsule: target }, settings }
      : op === 'add_rule' ? { [isProgram(image.capsules[zoom]) ? 'program' : 'script']: zoom, name, op: { name: making.op }, intent, description, settings }
      : op === 'add_variable' ? { name, attach_to: zoom, value_type: kind.type, value: kind.value, intent, description, settings }
      : op === 'add_script' ? { name, steps: [], attach_to: zoom, intent, description, settings }
      : { type, parent: zoom, name, intent, description, settings }
    // Drawn at once where the person pointed, selected, under a key until the store gives its id.
    const key = `${PENDING}${++counter.current}`
    const box: CanvasBox = { id: key, title, type, typeName, ins: [], outs: [], exits: [], runs: false, saved: at }
    let given: (id: string | undefined) => void = () => {}
    creations.current.set(key, new Promise(resolve => { given = resolve }))
    setHeld(previous => ({ ...previous, made: [...previous.made, { key, parent: zoom, box, intent, description }] }))
    setMaking(undefined)
    setSelected(key)
    setAlert(undefined)
    const refused = (reason: string) => {
      given(undefined)
      setHeld(previous => ({ ...previous, made: previous.made.filter(each => each.key !== key), gone: new Map([...previous.gone].filter(([id]) => id !== key)) }))
      setSelected(current => current === key ? undefined : current)
      setAlert(say('cas.map.canvas.new.failed', { name: title, reason }))
    }
    try {
      const result = await runOperation(store.address, op, args, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const { id, revision: made } = answer(result.content[0].text)
      if (id === undefined) return refused('')
      // The key becomes the id everywhere the box is held: what was done to it while it had none stays done.
      setHeld(previous => {
        const gone = new Map([...previous.gone].map(([each, what]) => [each === key ? id : each, what]))
        return { ...previous, gone, made: previous.made.map(each => each.key === key ? { ...each, id, revision: made, box: { ...each.box, id } } : each) }
      })
      setPlaced(previous => { const at = previous.get(key); if (!at) return previous; const next = new Map(previous); next.delete(key); return next.set(id, at) })
      setSelected(current => current === key ? id : current)
      if (made !== undefined) done.current.set(made, { made: { key, id, parent: zoom, box: { ...box, id }, intent, description } })
      given(id)
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }

  // Move into another capsule and Delete: the box goes at once, held gone until the image of the change's revision.
  const takeAway = async (box: CanvasBox, action: 'move' | 'delete', args: (id: string) => Fields, words: string) => {
    if (!store) return
    const before: Gone = { box: { ...box, saved: where(box) }, parent: zoom, intent: textOf(box.id, 'intent'), description: textOf(box.id, 'description') }
    setHeld(previous => ({ ...previous, gone: new Map(previous.gone).set(box.id, before) }))
    setSelected(undefined)
    setMoving(undefined)
    setAlert(undefined)
    const refused = (id: string, reason: string) => {
      setHeld(previous => ({ ...previous, gone: new Map([...previous.gone].filter(([each, what]) => !(what === before && (each === id || each === box.id)))) }))
      setAlert(say(words, { title: box.title, reason }))
    }
    const id = box.id.startsWith(PENDING) ? await creations.current.get(box.id) : box.id
    if (id === undefined) return
    try {
      const result = await runOperation(store.address, action, args(id), image, locale)
      if (result.isError) return refused(id, result.content[0].text)
      const { revision: made, deleted = [] } = answer(result.content[0].text)
      // A delete takes what is inside the box and the links naming it: a link drawn here goes with it, and keeps its ends
      // and relation so an Undo brings it back at once.
      const taken = (each: string): Gone => {
        const link = level.links.find(drawn => drawn.id === each)
        return { intent: '', description: '', ...link && { link, parent: zoom } }
      }
      setHeld(previous => {
        const gone = new Map(previous.gone)
        if (gone.get(id) === before) gone.set(id, { ...before, revision: made })
        for (const each of deleted) if (each !== id && !gone.has(each)) gone.set(each, { ...taken(each), revision: made })
        return { ...previous, gone }
      })
      if (made !== undefined) done.current.set(made, { gone: [[id, { ...before, box: before.box && { ...before.box, id } }],
        ...deleted.filter(each => each !== id).map(each => [each, taken(each)] as [string, Gone])] })
      await refreshed()
    } catch (error) { refused(id, failed(error)) }
  }
  const remove = (box: CanvasBox) => takeAway(box, 'delete', id => ({ capsule: id }), 'cas.map.canvas.delete_failed')
  const moveInto = (box: CanvasBox, into: string) => takeAway(box, 'move', id => ({ capsule: id, into }), 'cas.map.canvas.move_failed')

  // Joining (IMP-0014, ARC-0005 point 3): a drag from an out port or a step's exit draws a wire or a running-order line to
  // the pointer, and letting go joins them by the operation that takes it: wire, from a rule's or trigger's out port to an
  // in port inside the script or program being viewed; bind, from a program's output to a drawn capsule's input; order,
  // from a step's exit to a step of the script. Letting go on an in port (on a step, for a line) runs the operation, which
  // with the compiler judges it, so a refusal is in their words; letting go anywhere else changes nothing and says where a
  // wire may end. What was joined shows at once and is held until the image of its change's revision (Held).
  const viewed = zoom === undefined ? undefined : image.capsules[zoom]
  function joinKind(box: CanvasBox, exit: boolean): Wiring['kind'] | undefined {
    if (!store || box.id.startsWith(PENDING)) return
    if (exit) return isScript(viewed) && box.type === 'step' ? 'order' : undefined
    if (isScript(viewed) || isProgram(viewed)) return 'wire'
    return box.type === 'program' ? 'bind' : undefined
  }
  const portType = (id: string, name: string, direction: string) => image.capsules[id]?.ports?.find(port => port.name === name && port.direction === direction)?.value_type
  // The pre-judge: a box the operation may join to, and value types alike in kind and unit (as the compiler's L_WIRE_TYPE asks).
  const takesFrom = (wiring: Wiring, box: CanvasBox) => box.id !== wiring.from && !box.id.startsWith(PENDING) && (wiring.kind === 'order'
    ? box.type === 'step' && image.capsules[box.id]?.declaration.logic?.op?.name !== 'trigger'
    : wiring.kind === 'bind' ? !['logic_node', 'logic_graph'].includes(image.capsules[box.id]?.renderer ?? 'logic_node') : true)
  const alike = (wiring: Wiring, to: string, into: string) => {
    const a = portType(wiring.from, wiring.port, 'out'), b = portType(to, into, 'in')
    return !a || !b || (a.kind === b.kind && a.unit === b.unit)
  }
  function fitsHere(aim: Aim, into: string) { return takesFrom(aim.wiring, aim.box) && alike(aim.wiring, aim.box.id, into) }
  // The box (and in port) under a point on the sheet: the top one, its port row from where the point is down it, an in
  // port in its left half.
  const aimAt = (wiring: Wiring, at: Point): Aim | undefined => {
    for (const frame of [...framesRef.current.values()].reverse()) {
      if (at.x < frame.x || at.x > frame.x + SIZE.width || at.y < frame.y || at.y > frame.y + frame.height) continue
      if (wiring.kind === 'order') return { box: frame.box, fit: takesFrom(wiring, frame.box), wiring }
      const row = Math.floor((at.y - (frame.y + 1 + SIZE.head + SIZE.pad)) / SIZE.row)
      const port = at.x < frame.x + SIZE.width / 2 && row >= 0 ? frame.box.ins[row]?.name : undefined
      return port === undefined ? undefined : { box: frame.box, port, fit: takesFrom(wiring, frame.box) && alike(wiring, frame.box.id, port), wiring }
    }
  }
  const join = async (wiring: Wiring) => {
    if (!store || zoom === undefined) return
    const aim = aimAt(wiring, wiring.at)
    if (!aim) return setAlert(say(wiring.kind === 'order' ? 'cas.map.canvas.join.order_nowhere' : 'cas.map.canvas.join.nowhere', { port: wiring.port }))
    setAlert(undefined)
    const to = aim.box.id.startsWith(PENDING) ? await creations.current.get(aim.box.id) : aim.box.id
    if (to === undefined) return
    const wire: CanvasWire = wiring.kind === 'order' ? { kind: 'order', from: wiring.from, to, exit: wiring.port }
      : { kind: 'value', from: wiring.from, to, port: wiring.port, into: aim.port }
    const replaced = level.wires.filter(each => givesWay(each, wire) && !sameWire(each, wire))
    const entry: Joined = { wire, parent: zoom }
    setHeld(previous => ({ ...previous, joined: [...previous.joined, entry] }))
    const refused = (reason: string) => {
      setHeld(previous => ({ ...previous, joined: previous.joined.filter(each => each !== entry) }))
      setAlert(say('cas.map.canvas.join.failed', { port: wiring.port, from: titleOf(image, locale, wiring.from), to: aim.box.title, reason }))
    }
    const args = wiring.kind === 'order' ? { script: zoom, from: { step: wiring.from, exit: wiring.port }, to }
      : wiring.kind === 'wire' ? { [isProgram(viewed) ? 'program' : 'script']: zoom, from: { capsule: wiring.from, port: wiring.port }, to: { capsule: to, port: aim.port! } }
      : { capsule: to, port: aim.port!, output: `${wiring.from}/${wiring.port}` }
    try {
      const result = await runOperation(store.address, wiring.kind, args, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const made = answer(result.content[0].text).revision
      setHeld(previous => ({ ...previous, joined: previous.joined.map(each => each === entry ? { ...entry, revision: made } : each) }))
      if (made !== undefined) done.current.set(made, { joined: { wire, parent: zoom, replaced } })
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }
  // A press on a port or exit that can be joined starts drawing from it, followed on the window as a box's drag is; a
  // press that doesn't move draws nothing.
  const startJoin = (box: CanvasBox, row: number, port: string, exit: boolean, event: Press<HTMLElement>) => {
    const kind = joinKind(box, exit), frame = framesRef.current.get(box.id)
    if (event.button !== 0 || !kind || !frame) return
    event.stopPropagation()
    event.preventDefault()
    drag.current?.stop()
    const pointer = event.pointerId, origin = { x: event.clientX, y: event.clientY }
    const start = { x: frame.x + SIZE.width, y: frame.y + 1 + SIZE.head + SIZE.pad + row * SIZE.row + SIZE.row / 2 }
    let moved = false
    const follow = (move: PointerEvent) => {
      if (move.pointerId !== pointer) return
      if (!moved && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < 4) return
      moved = true
      setWiring({ kind, from: box.id, port, start, at: sheetPoint(move) })
    }
    const release = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return
      stop()
      setWiring(undefined)
      if (moved && up.type === 'pointerup') void join({ kind, from: box.id, port, start, at: sheetPoint(up) })
    }
    const stop = () => {
      removeEventListener('pointermove', follow)
      removeEventListener('pointerup', release)
      removeEventListener('pointercancel', release)
      drag.current = undefined
    }
    addEventListener('pointermove', follow)
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
    drag.current = { id: box.id, pointer, start: origin, from: start, moved: false, stop: () => { stop(); setWiring(undefined) } }
  }
  // Linking (IMP-0015, ARC-0005 point 3): a link is a text capsule made in the viewed capsule, so links are made where
  // it takes a text capsule by create. With Link on a press on a box picks where the link starts and a press on another
  // picks where it goes; with it off a press within EDGE px of a box's border starts one. Either way a drag to another
  // box ends it there. Then the person picks how the two relate, and the link is made.
  const canLink = !!store && zoom !== undefined && makes.some(each => each.type === 'text' && each.op === 'create')
  const atEdge = (box: CanvasBox, at: Point) => {
    const frame = framesRef.current.get(box.id)
    if (!frame) return false
    const dx = at.x - frame.x, dy = at.y - frame.y
    return dx >= 0 && dy >= 0 && dx <= SIZE.width && dy <= frame.height && Math.min(dx, dy, SIZE.width - dx, frame.height - dy) < EDGE
  }
  const boxAt = (at: Point) => [...framesRef.current.values()].reverse()
    .find(frame => at.x >= frame.x && at.x <= frame.x + SIZE.width && at.y >= frame.y && at.y <= frame.y + frame.height)?.box
  const linkable = (box: CanvasBox) => !box.id.startsWith(PENDING) && Object.hasOwn(image.capsules, box.id)
  // A press on a box that starts or ends a link: true when it is the link's, so the box is neither selected nor dragged.
  const startLink = (box: CanvasBox, event: Press<HTMLElement>) => {
    if (event.button !== 0 || !canLink || (event.target as HTMLElement).closest('button')) return false
    const from = sheetPoint(event)
    if (!linking && !atEdge(box, from)) return false
    event.preventDefault()
    drag.current?.stop()
    if (!linkable(box)) return true
    setMoving(undefined)
    setRelating(undefined)
    setAlert(undefined)
    const pointer = event.pointerId, origin = { x: event.clientX, y: event.clientY }
    let moved = false
    const follow = (move: PointerEvent) => {
      if (move.pointerId !== pointer) return
      if (!moved && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < 4) return
      moved = true
      setDrawingLink({ from: box.id, start: from, at: sheetPoint(move) })
    }
    const release = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return
      stop()
      setDrawingLink(undefined)
      if (up.type !== 'pointerup') return
      const at = sheetPoint(up), picked = linkFromRef.current
      if (moved) {
        const to = boxAt(at)
        if (!to || to.id === box.id || !linkable(to)) return setAlert(say('cas.map.canvas.link.nowhere', { title: box.title }))
        setLinkFrom(undefined)
        return setRelating({ from: box.id, to: to.id, at })
      }
      if (!linking) { setSelected(box.id); return reveal(box.id) }
      if (picked === undefined || picked === box.id) return setLinkFrom(picked === box.id ? undefined : box.id)
      setLinkFrom(undefined)
      setRelating({ from: picked, to: box.id, at })
    }
    const stop = () => {
      removeEventListener('pointermove', follow)
      removeEventListener('pointerup', release)
      removeEventListener('pointercancel', release)
      drag.current = undefined
    }
    addEventListener('pointermove', follow)
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
    drag.current = { id: box.id, pointer, start: origin, from, moved: false, stop: () => { stop(); setDrawingLink(undefined) } }
    return true
  }
  // The link a person made: a text capsule here, named by its two ends and how they relate, with the three link settings;
  // drawn at once, selected, under a key until the store gives its id, and held until the image of its revision.
  const makeLink = async (from: string, to: string, relation: string) => {
    if (!store || zoom === undefined) return
    setRelating(undefined)
    setAlert(undefined)
    const names = { from: titleOf(image, locale, from), to: titleOf(image, locale, to), relation: relationWord(relation), parent: titleOf(image, locale, zoom) }
    const name = say('cas.map.canvas.link.name', names)
    const intent = say('cas.map.canvas.link.intent', names), description = say('cas.map.canvas.link.description', names)
    const key = `${PENDING}${++counter.current}`, link: CanvasLink = { id: key, from, to, relation }
    let given: (id: string | undefined) => void = () => {}
    creations.current.set(key, new Promise(resolve => { given = resolve }))
    const entry: Linked = { link, parent: zoom }
    setHeld(previous => ({ ...previous, linked: [...previous.linked, entry] }))
    setLinkTitles(previous => new Map(previous).set(key, name))
    setSelected(key)
    const refused = (reason: string) => {
      given(undefined)
      setHeld(previous => ({ ...previous, linked: previous.linked.filter(each => each.link.id !== key) }))
      setSelected(current => current === key ? undefined : current)
      setAlert(say('cas.map.canvas.link.failed', { ...names, reason }))
    }
    try {
      const result = await runOperation(store.address, 'create', { type: 'text', parent: zoom, name, intent, description,
        settings: { [LINK_FROM]: from, [LINK_TO]: to, [LINK_RELATION]: relation } }, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const { id, revision: made } = answer(result.content[0].text)
      if (id === undefined) return refused('')
      const real = { ...link, id }
      setHeld(previous => ({ ...previous, linked: previous.linked.map(each => each.link.id === key ? { ...each, link: real, revision: made } : each),
        gone: new Map([...previous.gone].map(([each, what]) => [each === key ? id : each, what])) }))
      setLinkTitles(previous => new Map(previous).set(id, name))
      setSelected(current => current === key ? id : current)
      if (made !== undefined) done.current.set(made, { linked: { link: real, parent: zoom } })
      given(id)
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }
  // A link's relation, changed from its side card (set_setting), shown at once and held until the image of its change.
  const relate = async (link: CanvasLink, relation: string) => {
    if (!store || link.id.startsWith(PENDING) || relation === link.relation) return
    const was = link.relation, entry: Related = { relation }
    setHeld(previous => ({ ...previous, related: new Map(previous.related).set(link.id, entry) }))
    setAlert(undefined)
    const refused = (reason: string) => {
      setHeld(previous => previous.related.get(link.id) !== entry ? previous
        : { ...previous, related: new Map([...previous.related].filter(([id]) => id !== link.id)) })
      setAlert(say('cas.map.canvas.link.not_changed', { title: linkTitle(link), reason }))
    }
    try {
      const result = await runOperation(store.address, 'set_setting', { capsule: link.id, setting: LINK_RELATION, value: relation }, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const made = answer(result.content[0].text).revision
      setHeld(previous => previous.related.get(link.id) !== entry ? previous
        : { ...previous, related: new Map(previous.related).set(link.id, { ...entry, revision: made }) })
      if (made !== undefined) done.current.set(made, { related: [link.id, was] })
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }
  // A link deleted from its side card goes at once and is held gone until the image of its delete.
  const unlink = async (link: CanvasLink) => {
    if (!store) return
    const before: Gone = { link, parent: zoom, intent: '', description: '' }, title = linkTitle(link)
    setHeld(previous => ({ ...previous, gone: new Map(previous.gone).set(link.id, before) }))
    setSelected(undefined)
    setAlert(undefined)
    const refused = (id: string, reason: string) => {
      setHeld(previous => ({ ...previous, gone: new Map([...previous.gone].filter(([each, what]) => !(what === before && (each === id || each === link.id)))) }))
      setAlert(say('cas.map.canvas.delete_failed', { title, reason }))
    }
    const id = link.id.startsWith(PENDING) ? await creations.current.get(link.id) : link.id
    if (id === undefined) return
    try {
      const result = await runOperation(store.address, 'delete', { capsule: id }, image, locale)
      if (result.isError) return refused(id, result.content[0].text)
      const made = answer(result.content[0].text).revision
      setHeld(previous => {
        const gone = new Map(previous.gone)
        gone.delete(link.id)
        return { ...previous, gone: gone.set(id, { ...before, revision: made }) }
      })
      if (made !== undefined) done.current.set(made, { gone: [[id, { ...before, link: { ...link, id } }]] })
      await refreshed()
    } catch (error) { refused(id, failed(error)) }
  }
  // Each box's Shown, switched from its side card (set_setting placement.shown, shared): the canvas still draws it, and
  // the app's pages leave it out. A box can be switched when its type lets the setting be set and its renderer draws it
  // on a page (not a logic capsule).
  const switchable = (box: CanvasBox) => {
    const capsule = image.capsules[box.id], type = capsule && typeOf(capsule.declaration.type.id), policy = type?.policy ?? {}
    return !!type && !['logic_node', 'logic_graph'].includes(capsule.renderer ?? '')
      && (policy[SHOWN] ?? policy['group:placement'] ?? policy['*'] ?? 'on') === 'on'
  }
  // A capsule Hide refuses to hide because it is protected (src/shown.ts; the Map's own tabs are, so the Map can't be lost)
  // or its lifecycle.removable resolves false, or that hidden is gone for the person (transient), is never switched off
  // here; one already off can still be switched on.
  const keptOn = (id: string) => {
    const capsule = image.capsules[id]
    return !!capsule && (resolvedSetting(image, capsule, 'lifecycle.protected')?.value === true
      || resolvedSetting(image, capsule, REMOVABLE)?.value === false || isTransient(image, capsule))
  }
  const isShown = (id: string) => shownEdits.get(id)?.value ?? (image.capsules[id] === undefined || setting(image.capsules[id], SHOWN) !== false)
  const toggleShown = async (box: CanvasBox) => {
    if (!store || box.id.startsWith(PENDING)) return
    const value = !isShown(box.id), edit = { value }
    if (!value && keptOn(box.id)) return
    setShownEdits(previous => new Map(previous).set(box.id, edit))
    setAlert(undefined)
    const refused = (reason: string) => {
      setShownEdits(previous => { if (previous.get(box.id) !== edit) return previous; const next = new Map(previous); next.delete(box.id); return next })
      setAlert(say('cas.map.canvas.side.shown_failed', { title: box.title, reason }))
    }
    try {
      const result = await runOperation(store.address, 'set_setting', { capsule: box.id, setting: SHOWN, value }, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const made = answer(result.content[0].text).revision
      setShownEdits(previous => previous.get(box.id) === edit ? new Map(previous).set(box.id, { ...edit, revision: made }) : previous)
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }
  // Where the selected box can go: each box here, or the capsule above this level, whose type has a host that takes it.
  const takes = (holder: string, type: string) => {
    const capsule = image.capsules[holder]
    return !!capsule && (typeOf(capsule.declaration.type.id)?.hosts ?? []).some(host => host.accepts?.includes('*') || host.accepts?.includes(type))
  }
  const above = level.path.at(-2)
  const destinations = (box: CanvasBox) => [
    ...level.boxes.filter(each => each.id !== box.id && !each.id.startsWith(PENDING) && takes(each.id, box.type)).map(each => ({ id: each.id, title: each.title, type: each.type, above: false })),
    ...above !== undefined && takes(above, box.type) ? [{ id: above, title: titleOf(image, locale, above), type: image.capsules[above].declaration.type.id, above: true }] : [],
  ]

  // The side card's intent and description: as saved from it, else as the image holds them, else as the canvas made them.
  function textOf(id: string, field: 'intent' | 'description') {
    return edits.get(`${id}:${field}`)?.value ?? declared(image, id, field) ?? held.made.find(each => (each.id ?? each.key) === id)?.[field] ?? ''
  }
  const saveText = async (box: CanvasBox, field: 'intent' | 'description', value: string) => {
    if (!store || box.id.startsWith(PENDING) || value.trim() === textOf(box.id, field).trim()) return
    const key = `${box.id}:${field}`, edit = { value }
    setEdits(previous => new Map(previous).set(key, edit))
    setAlert(undefined)
    const refused = (reason: string) => {
      setEdits(previous => { if (previous.get(key) !== edit) return previous; const next = new Map(previous); next.delete(key); return next })
      setAlert(say('cas.map.canvas.side.not_saved', { field: say(`cas.map.canvas.side.${field}`), title: box.title, reason }))
    }
    try {
      const result = await runOperation(store.address, 'set_setting', { capsule: box.id, setting: `text.${field}`, value }, image, locale)
      if (result.isError) return refused(result.content[0].text)
      const made = answer(result.content[0].text).revision
      setEdits(previous => previous.get(key) === edit ? new Map(previous).set(key, { ...edit, revision: made }) : previous)
      await refreshed()
    } catch (error) { refused(failed(error)) }
  }

  // The History page is the page that holds the image's history capsule; the engine's locate shows it.
  const history = useMemo(() => Object.keys(image.capsules).sort(compare).find(id => image.capsules[id].renderer === 'history'), [image])
  const showHistory = () => {
    const reason = history === undefined ? undefined : view.locate?.(history)
    if (reason !== undefined) setAlert(reason)
  }
  // A box opens once the image holds its capsule.
  const opens = (id: string) => Object.hasOwn(image.capsules, id)
  // The arrows move between boxes, in the order they are listed; the box with focus is the canvas's one Tab stop.
  const current = level.boxes.some(box => box.id === selected) ? selected : level.boxes[0]?.id
  const keys = (box: CanvasBox, event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter') { event.preventDefault(); if (opens(box.id)) go(box.id); return }
    const at = level.boxes.indexOf(box)
    const steps: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: level.boxes.length - 1 }
    if (!Object.hasOwn(steps, event.key)) return
    event.preventDefault()
    const next = level.boxes[Math.max(0, Math.min(level.boxes.length - 1, steps[event.key]))]
    flushSync(() => setSelected(next.id))
    area.current?.querySelector<HTMLElement>(`[data-map-canvas-box="${CSS.escape(next.id)}"]`)?.focus()
  }
  // N opens New capsule where the pointer is, or clear of the boxes, unless the person is typing.
  const canvasKeys = (event: globalThis.KeyboardEvent) => {
    if (event.key.toLowerCase() !== 'n' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
    if (!canMake) return
    event.preventDefault()
    startMaking()
  }
  // N reaches the canvas from inside it and from the capsule that draws it: a press on empty canvas gives the keyboard to
  // that capsule (src/keys.ts), outside the canvas's own elements.
  const keysNow = useRef(canvasKeys)
  keysNow.current = canvasKeys
  useEffect(() => {
    const canvas = root.current
    if (!canvas) return
    const host = canvas.parentElement?.closest<HTMLElement>('[data-capsule-id]'), on = host ?? canvas
    const listen = (event: globalThis.KeyboardEvent) => { if (event.target === host || canvas.contains(event.target as Node)) keysNow.current(event) }
    on.addEventListener('keydown', listen)
    return () => on.removeEventListener('keydown', listen)
  }, [])
  const onEmpty = (target: EventTarget) => !(target as HTMLElement).closest('.map-canvas-box, .map-canvas-pop, .map-canvas-actions, .map-canvas-chip')

  // Each box's place and height, for its wires and links.
  const frames = new Map<string, Frame>(level.boxes.map(box => [box.id, { ...where(box), height: boxHeight(box), box }]))
  framesRef.current = frames
  // Where the wire being drawn would end, and what its tip says: that letting go joins them, or that the two value types differ.
  const aim = wiring && aimAt(wiring, wiring.at)
  const tip = !aim ? undefined : aim.fit ? (wiring!.kind === 'order' ? say('cas.map.canvas.join.order_tip', { exit: wiring!.port, to: aim.box.title })
    : say('cas.map.canvas.join.tip', { from: wiring!.port, to: aim.port! }))
    : aim.port !== undefined && takesFrom(aim.wiring, aim.box) ? say('cas.map.canvas.join.unlike', { to: aim.port,
      takes: portType(aim.box.id, aim.port, 'in')?.kind ?? '', gives: portType(aim.wiring.from, aim.wiring.port, 'out')?.kind ?? '' }) : undefined
  const POP = { width: 320, height: 300, ghost: 64, gap: 12, lead: 34 }
  const RELATE_WIDTH = 260, RELATE_HEIGHT = 96
  const width = Math.max(...[...frames.values()].map(at => at.x + boxWidth(at.box)), making ? making.at.x + Math.max(SIZE.width, POP.width) : 0,
    relating ? relating.at.x + RELATE_WIDTH : 0, 0) + SIZE.margin
  const height = Math.max(...[...frames.values()].map(at => at.y + at.height), making ? making.at.y + POP.ghost + POP.gap + POP.height : 0,
    relating ? relating.at.y + POP.gap + RELATE_HEIGHT : 0, 0) + SIZE.margin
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
  function relationWord(relation: string) {
    const key = `cas.map.canvas.relation.${relation}`
    return image.text[locale]?.[key]?.text || known(key) ? say(key) : relation
  }
  // A link's name: its capsule's title, or the name it was made with while the image doesn't hold it.
  function linkTitle(link: CanvasLink) {
    return Object.hasOwn(image.capsules, link.id) ? titleOf(image, locale, link.id) : linkTitles.get(link.id) ?? relationWord(link.relation)
  }
  const chosen = selected === undefined ? undefined : frames.get(selected)
  const chosenLink = selected === undefined || chosen ? undefined : level.links.find(link => link.id === selected)
  // The two ends a link being made joins, else those of the chosen link, each marked From or To on its box.
  const linkEnds = new Map<string, 'from' | 'to'>()
  if (relating) linkEnds.set(relating.from, 'from').set(relating.to, 'to')
  else if (drawingLink) {
    linkEnds.set(drawingLink.from, 'from')
    const to = boxAt(drawingLink.at)
    if (to && to.id !== drawingLink.from && linkable(to)) linkEnds.set(to.id, 'to')
  } else if (linkFrom !== undefined) linkEnds.set(linkFrom, 'from')
  else if (chosenLink) linkEnds.set(chosenLink.from, 'from').set(chosenLink.to, 'to')
  const here = level.id === undefined ? say('cas.map.all') : titleOf(image, locale, level.id)
  const typeChip = (type: string) => <span className="map-canvas-type" data-type={type}><Glyph>{glyphOf(type)}</Glyph></span>

  // New capsule's card: the ghost of the box it makes where it goes, the types (the first few, the rest under More), what
  // the chosen type needs (a name; a step's action and capsule; a rule's op; what a variable holds), and Create.
  const newCard = () => {
    if (!making) return null
    const type = making.type ?? makes[0]?.type, op = makes.find(each => each.type === type)?.op
    const shown = making.more ? makes : makes.slice(0, 5)
    const chosenShown = shown.some(each => each.type === type) ? shown : [...shown, ...makes.filter(each => each.type === type)]
    const [lead, tail] = say('cas.map.canvas.new.hint', { key: '\u0000' }).split('\u0000')
    const segmented = <T extends string>(label: string, options: readonly T[], value: T, words: (option: T) => string, pick: (option: T) => void) =>
      <div className="map-canvas-segments" role="radiogroup" aria-label={label}>{options.map(option =>
        <button key={option} type="button" role="radio" data-focus-stop="" aria-checked={option === value} onClick={() => pick(option)}>{words(option)}</button>)}</div>
    return <>
      <div className="map-canvas-ghost" aria-hidden="true" style={{ left: making.at.x, top: making.at.y, width: SIZE.width, height: POP.ghost }}>
        <Glyph>{PLUS}</Glyph>{say('cas.map.canvas.new.here')}</div>
      <form className="map-canvas-pop" role="dialog" aria-label={say('cas.map.canvas.new.title', { title: here })} data-map-canvas-new=""
        style={{ left: Math.max(0, making.at.x - POP.lead), top: making.at.y + POP.ghost + POP.gap, width: POP.width }}
        onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onSubmit={event => { void make(event) }}>
        <h3>{say('cas.map.canvas.new.title', { title: here })} <small>{say('cas.map.canvas.new.at', { x: making.at.x, y: making.at.y })}</small></h3>
        <div className="map-canvas-types" role="radiogroup" aria-label={say('cas.map.canvas.new.types')}>
          {chosenShown.map(each => <button key={each.type} type="button" role="radio" data-focus-stop="" aria-checked={each.type === type} data-map-canvas-make={each.type}
            onClick={() => setMaking({ ...making, type: each.type, problem: undefined })}>{typeChip(each.type)}<span>{typeWord(image, locale, each.type)}</span></button>)}
          {makes.length > 5 && <button type="button" className="map-canvas-more" data-focus-stop="" aria-expanded={!!making.more} onClick={() => setMaking({ ...making, more: !making.more })}>
            {say(making.more ? 'cas.map.canvas.new.fewer' : 'cas.map.canvas.new.more')}<Glyph>{making.more ? UP : DOWN}</Glyph></button>}
        </div>
        {op === 'add_step' ? <>
          {segmented(say('cas.map.canvas.new.does'), STEP_DOES, making.does, each => say(`cas.map.canvas.new.do.${each}`), does => setMaking({ ...making, does }))}
          <select key="target" name="target" data-focus-stop="" className="map-canvas-field" aria-label={say('cas.map.canvas.new.target')} defaultValue="" autoFocus>
            <option value="" disabled>{say('cas.map.canvas.new.target.choose')}</option>
            {targets.map(each => <option key={each.id} value={each.id}>{each.title}</option>)}
          </select>
        </> : <>
          <input key="name" name="name" data-focus-stop="" className="map-canvas-field" aria-label={say('cas.map.canvas.new.name')} placeholder={say('cas.map.canvas.new.name')}
            autoComplete="off" maxLength={200} autoFocus />
          {op === 'add_rule' && <select name="op" data-focus-stop="" className="map-canvas-field" aria-label={say('cas.map.canvas.new.works_out')} value={making.op}
            onChange={event => setMaking({ ...making, op: event.target.value })}>
            {MADE_RULE_OPS.map(each => <option key={each} value={each}>{say(`cas.map.canvas.new.op.${each}`)}</option>)}</select>}
          {op === 'add_variable' && segmented(say('cas.map.canvas.new.holds'), Object.keys(VARIABLE_KINDS) as Kind[], making.kind,
            each => say(`cas.map.canvas.new.kind.${each}`), kind => setMaking({ ...making, kind }))}
        </>}
        {making.problem && <p className="map-canvas-problem" role="alert">{making.problem}</p>}
        <div className="map-canvas-pop-foot"><span>{lead}<kbd>{say('cas.map.canvas.new.key')}</kbd>{tail}</span>
          <button type="submit" className="map-canvas-create" data-focus-stop="">{say('cas.map.canvas.new.create')}</button></div>
      </form>
    </>
  }
  const moveCard = (at: NonNullable<typeof chosen>) => {
    const places = destinations(at.box)
    return <div className="map-canvas-pop map-canvas-moves" role="dialog" aria-label={say('cas.map.canvas.move.title', { title: at.box.title })}
      style={{ left: at.x, top: Math.max(0, at.y - 40) + 38, width: POP.width }} onPointerDown={event => event.stopPropagation()}>
      <h3>{say('cas.map.canvas.move.title', { title: at.box.title })}</h3>
      {places.length ? <ul>{places.map(place => <li key={place.id}><button type="button" data-map-canvas-into={place.id} data-focus-stop=""
        onClick={() => { void moveInto(at.box, place.id) }}>{typeChip(place.type)}<span className="map-canvas-into-name">{place.title}</span>
        <small>{place.above ? say('cas.map.canvas.move.above') : typeWord(image, locale, place.type)}</small></button></li>)}</ul>
        : <p>{say('cas.map.canvas.move.none', { title: at.box.title })}</p>}
    </div>
  }
  // REQ-0010 step 5: the world's Platform settings box's card: what it is, how many limits are measured, from a source and
  // unproven and how many this world set, which limits are at their ceilings, and Open in Settings (the section that holds
  // the setting fields bound to it) and History.
  const settingsAt = useMemo(() => {
    const field = Object.keys(image.capsules).sort(compare).find(each => image.capsules[each].renderer === 'setting_field'
      && image.capsules[each].family?.binding?.key?.startsWith(`${PLATFORM}/`))
    // The section's whole panel: the field's highest holder that is still inside the page.
    let at = field
    while (at !== undefined) {
      const up = home(image, at)
      if (up === undefined || image.capsules[up].renderer === 'page') break
      at = up
    }
    return at
  }, [image])
  const limitsCard = (box: CanvasBox) => {
    const counts = tally(image)
    const full = LIMITS.filter(limit => (worldSet(image, limit.id) ?? limit.default) >= limit.max)
      .map(limit => word(image, locale, limit.label_key))
    const row = (kind: 'measured' | 'source' | 'unproven' | 'world') => <><dt><i className="limit-dot" data-evidence={kind} />{say(`cas.limit.map.${kind}`)}</dt>
      <dd data-map-canvas-limits={kind}>{counts[kind]}</dd></>
    const open = () => {
      const reason = settingsAt === undefined ? undefined : view.locate?.(settingsAt)
      if (reason !== undefined) setAlert(reason)
    }
    return <aside className="map-canvas-side map-canvas-limits" aria-label={say('cas.map.canvas.side', { title: box.title })} data-map-canvas-side={box.id}
      onPointerDown={event => event.stopPropagation()}>
      <div className="map-canvas-side-head">{typeChip(box.type)}<b>{box.title}</b><small>{box.typeName}</small></div>
      <p className="map-canvas-limits-help">{say('cas.limit.map.help')}</p>
      <dl>{row('measured')}{counts.source > 0 && row('source')}{row('unproven')}{row('world')}</dl>
      {full.length > 0 && <p className="map-canvas-limits-full"><b>{say('cas.limit.map.ceilings')}</b> {full.join(', ')}</p>}
      <div className="map-canvas-side-actions">
        <button type="button" data-focus-stop="" data-map-canvas-settings="" disabled={settingsAt === undefined || !view.locate} onClick={open}>
          <Glyph>{OPEN}</Glyph>{say('cas.limit.map.open')}</button>
        {history !== undefined && view.locate && <button type="button" data-focus-stop="" onClick={showHistory}><Glyph>{CLOCK}</Glyph>
          {say('cas.map.canvas.history')}</button>}
      </div>
    </aside>
  }
  const sideCard = (at: NonNullable<typeof chosen>) => {
    if (at.box.id === PLATFORM) return limitsCard(at.box)
    const box = at.box, ports = (list: CanvasPort[]) => list.length ? list.map(port => port.name).join(', ') : say('cas.map.canvas.side.no_ports')
    const fixed = dragging?.id === box.id ? dragging : placed.get(box.id) ?? box.saved
    const editable = !!store && !box.id.startsWith(PENDING)
    const field = (name: 'intent' | 'description') => {
      const value = textOf(box.id, name), label = say(`cas.map.canvas.side.${name}`)
      const props = { name, defaultValue: value, 'aria-label': label, readOnly: !editable, className: 'map-canvas-field', 'data-focus-stop': '',
        onBlur: (event: { currentTarget: HTMLTextAreaElement }) => { void saveText(box, name, event.currentTarget.value) },
        onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
          if (event.key === 'Escape') { event.currentTarget.value = value; event.currentTarget.blur() }
          else if (event.key === 'Enter' && name === 'intent') { event.preventDefault(); event.currentTarget.blur() }
        } }
      const kept = `${box.id}:${name}:${value}`
      return <><dt className="map-canvas-side-text">{label}</dt><dd><textarea key={kept} {...props} rows={name === 'intent' ? 2 : 4} maxLength={name === 'intent' ? 160 : 1000} /></dd></>
    }
    const shown = isShown(box.id)
    // The card is a column of its own at the canvas's right, beside the area the boxes scroll in, so it covers no box and
    // no other card.
    return <aside className="map-canvas-side" aria-label={say('cas.map.canvas.side', { title: box.title })} data-map-canvas-side={box.id}
      onPointerDown={event => event.stopPropagation()}>
      <div className="map-canvas-side-head">{typeChip(box.type)}<b>{box.title}</b><small>{box.typeName}</small></div>
      <dl>
        <dt>{say('cas.map.canvas.side.position')}</dt>
        <dd data-map-canvas-position="">{fixed ? say('cas.map.canvas.side.at', { x: fixed.x, y: fixed.y }) : say('cas.map.canvas.side.laid_out')}</dd>
        <dt>{say('cas.map.canvas.side.in')}</dt><dd>{ports(box.ins)}</dd>
        <dt>{say('cas.map.canvas.side.out')}</dt><dd>{ports(box.outs)}</dd>
        {switchable(box) && <><dt>{say('cas.map.canvas.side.shown')}</dt><dd className="map-canvas-shown">
          <button type="button" role="switch" className="map-canvas-switch" data-map-canvas-shown="" data-focus-stop="" aria-checked={shown}
            aria-label={say('cas.map.canvas.side.shown')} disabled={!editable || (shown && keptOn(box.id))} onClick={() => { void toggleShown(box) }}><i /></button>
          <span>{say(shown ? 'cas.map.canvas.side.shown.on' : 'cas.map.canvas.side.shown.off')}</span></dd></>}
        {field('intent')}
        {field('description')}
      </dl>
      <p>{say('cas.map.canvas.side.help')}</p>
    </aside>
  }
  // A link's side card, in the same column: its relation, its two ends, Relation to change it, and Open and Delete.
  const linkCard = (link: CanvasLink) => {
    const editable = !!store && !link.id.startsWith(PENDING), title = linkTitle(link)
    const end = (id: string) => {
      const type = image.capsules[id]?.declaration.type.id ?? 'text'
      return <span className="map-canvas-ref">{typeChip(type)}<span>{titleOf(image, locale, id)}</span></span>
    }
    return <aside className="map-canvas-side" aria-label={say('cas.map.canvas.side', { title })} data-map-canvas-side={link.id}
      onPointerDown={event => event.stopPropagation()}>
      <div className="map-canvas-side-head"><span className="map-canvas-type" data-type="link"><Glyph>{LINK}</Glyph></span>
        <b>{relationWord(link.relation)}</b><small>{say('cas.map.canvas.link.kind', { type: typeWord(image, locale, 'text') })}</small></div>
      <dl>
        <dt>{say('cas.map.canvas.link.from')}</dt><dd data-map-canvas-link-from="">{end(link.from)}</dd>
        <dt>{say('cas.map.canvas.link.to')}</dt><dd data-map-canvas-link-to="">{end(link.to)}</dd>
        <dt>{say('cas.map.canvas.link.relation')}</dt>
        <dd><select className="map-canvas-field" data-focus-stop="" aria-label={say('cas.map.canvas.link.relation')} value={link.relation} disabled={!editable}
          onChange={event => { void relate(link, event.target.value) }}>
          {[...RELATIONS, ...RELATIONS.includes(link.relation) ? [] : [link.relation]].map(each =>
            <option key={each} value={each}>{relationWord(each)}</option>)}</select></dd>
      </dl>
      <p>{say('cas.map.canvas.link.help')}</p>
      <div className="map-canvas-side-actions">
        <button type="button" data-focus-stop="" data-map-canvas-open="" disabled={!opens(link.id)} onClick={() => go(link.id)}><Glyph>{OPEN}</Glyph>
          {say('cas.map.canvas.open')}</button>
        {store && <button type="button" className="map-canvas-delete" data-focus-stop="" data-map-canvas-delete="" onClick={() => { void unlink(link) }}>
          <Glyph>{TRASH}</Glyph>{say('cas.map.canvas.delete')}</button>}
      </div>
    </aside>
  }
  // How two boxes about to be joined relate: one press on a relation makes the link.
  const relateCard = () => {
    if (!relating) return null
    const names = { from: titleOf(image, locale, relating.from), to: titleOf(image, locale, relating.to) }
    return <div className="map-canvas-pop map-canvas-relate" role="dialog" aria-label={say('cas.map.canvas.link.title', names)} data-map-canvas-relate=""
      style={{ left: relating.at.x, top: relating.at.y + POP.gap, width: RELATE_WIDTH }} onPointerDown={event => event.stopPropagation()}>
      <h3>{say('cas.map.canvas.link.title', names)}</h3>
      <div className="map-canvas-relations" role="group" aria-label={say('cas.map.canvas.link.relation')}>
        {RELATIONS.map(each => <button key={each} type="button" data-focus-stop="" data-map-canvas-relation={each} className={`map-canvas-${each}`}
          autoFocus={each === FIRST_RELATION} onClick={() => { void makeLink(relating.from, relating.to, each) }}>
          <svg className="map-canvas-sample" viewBox="0 0 28 10" aria-hidden="true" focusable="false"><path d="M1 5h26" /></svg>{relationWord(each)}</button>)}
      </div>
    </div>
  }

  return <div ref={root} className="map-canvas" data-map-canvas="">
    <div className="map-canvas-bar" role="toolbar" aria-label={say('cas.map.canvas.toolbar')}>
      <nav className="map-canvas-path" aria-label={say('cas.map.path')}><ol>
        <li><button type="button" data-focus-stop="" aria-current={level.id === undefined ? 'location' : undefined}
          onClick={() => go(undefined)}>{say('cas.map.all')}</button></li>
        {level.path.map(id => <li key={id}><button type="button" data-focus-stop="" data-map-crumb={id}
          aria-current={id === level.id ? 'location' : undefined} onClick={() => go(id)}>{titleOf(image, locale, id)}</button></li>)}
      </ol></nav>
      {canMake && <button type="button" className="map-canvas-chiptool" data-focus-stop="" data-map-canvas-new-tool="" aria-pressed={!!making}
        onClick={() => making ? setMaking(undefined) : startMaking(clearPoint())}><Glyph>{PLUS}</Glyph>{say('cas.map.canvas.new')}</button>}
      {canLink && <button type="button" className="map-canvas-chiptool" data-focus-stop="" data-map-canvas-link-tool="" aria-pressed={linking}
        onClick={() => { setLinking(!linking); setLinkFrom(undefined); setRelating(undefined); setMaking(undefined) }}><Glyph>{LINK}</Glyph>{say('cas.map.canvas.link.tool')}</button>}
      {canMake && <span className="map-canvas-rule" aria-hidden="true" />}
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
    <div className="map-canvas-stage">
    <div ref={area} className="map-canvas-area" role="group" aria-label={say('cas.map.canvas', { title: here })}
      onPointerMove={event => { pointerAt.current = onEmpty(event.target) ? sheetPoint(event) : undefined }}
      onPointerLeave={() => { pointerAt.current = undefined }}>
      {level.boxes.length === 0 && !making ? <p className="app-map-none">{say('cas.map.no_children')}</p> : null}
      <div ref={sheet} className="map-canvas-sheet" style={{ width, height }}
        onPointerDown={event => { if (event.target === event.currentTarget || onEmpty(event.target)) { setMaking(undefined); setMoving(undefined) } }}
        onDoubleClick={event => { if (onEmpty(event.target)) startMaking(sheetPoint(event)) }}>
        <svg className="map-canvas-wires" width={width} height={height} aria-hidden="true" focusable="false">
          <defs>{['depends_on', 'part_of', 'selected'].map(relation => <marker key={relation} id={`map-canvas-arrow-${relation}`} viewBox="0 0 10 10"
            refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" className={`map-canvas-arrow-${relation}`} /></marker>)}</defs>
          {level.wires.map((wire, index) => <path key={index} d={wirePath(wire)} className={`map-canvas-${wire.kind}`}
            data-map-canvas-wire={wire.kind} data-map-from={wire.from} data-map-to={wire.to} />)}
          {level.links.map(link => <path key={link.id} d={linkPath(link).d} className={`map-canvas-link-line map-canvas-${link.relation}`}
            data-selected={link.id === selected ? '' : undefined}
            markerEnd={`url(#map-canvas-arrow-${link.id === selected ? 'selected' : link.relation === 'part_of' ? 'part_of' : 'depends_on'})`} data-map-canvas-link={link.id} />)}
          {/* A wider line along each link, unseen, that a press selects it by. */}
          {level.links.map(link => <path key={`hit:${link.id}`} d={linkPath(link).d} className="map-canvas-link-hit" data-map-canvas-link-hit={link.id}
            onPointerDown={event => { if (event.button === 0) { setSelected(link.id); setMaking(undefined); setMoving(undefined) } }} />)}
        </svg>
        {/* The line being drawn goes over the boxes, so it stays in sight wherever the pointer takes it; the tip sits right of
            the pointer, or left of it in the right part of what shows, so the canvas's edge never cuts it. */}
        {wiring && <svg className="map-canvas-wires map-canvas-drawn" width={width} height={height} aria-hidden="true" focusable="false">
          <path d={curve(wiring.start, wiring.at)} className={`map-canvas-drawing map-canvas-drawing-${wiring.kind === 'order' ? 'order' : 'value'}`}
            data-map-canvas-drawing={wiring.kind} /></svg>}
        {drawingLink && <svg className="map-canvas-wires map-canvas-drawn" width={width} height={height} aria-hidden="true" focusable="false">
          <path d={`M ${drawingLink.start.x} ${drawingLink.start.y} L ${drawingLink.at.x} ${drawingLink.at.y}`} className="map-canvas-drawing map-canvas-drawing-link"
            data-map-canvas-drawing="link" /></svg>}
        {wiring && tip !== undefined && <span className="map-canvas-tip" data-map-canvas-tip=""
          data-side={area.current && wiring.at.x > area.current.scrollLeft + area.current.clientWidth / 2 ? 'left' : 'right'}
          style={{ left: wiring.at.x, top: wiring.at.y + 22 }}>{tip}</span>}
        {level.links.map(link => { const { mid } = linkPath(link)
          return <button key={link.id} type="button" className={`map-canvas-chip map-canvas-${link.relation}`} data-map-canvas-chip={link.id}
            data-focus-stop="" aria-label={linkTitle(link)} aria-pressed={link.id === selected} data-selected={link.id === selected ? '' : undefined}
            data-pending={link.id.startsWith(PENDING) ? '' : undefined} style={{ left: mid.x, top: mid.y }}
            onPointerDown={event => event.stopPropagation()}
            onClick={() => { setSelected(link.id); setMaking(undefined); setMoving(undefined) }}><Glyph>{LINK}</Glyph>{relationWord(link.relation)}</button> })}
        {level.boxes.map(box => {
          const at = frames.get(box.id)!
          const outRows: { name: string; kind?: string; wired: boolean; order?: true }[] = [...box.exits.map(exit => ({ name: exit, wired: true, order: true as const })), ...box.outs]
          return <div key={box.id} className="map-canvas-box" data-map-canvas-box={box.id} data-type={box.type}
            data-dragging={dragging?.id === box.id ? '' : undefined} data-selected={box.id === selected ? '' : undefined}
            data-pending={box.id.startsWith(PENDING) || !opens(box.id) ? '' : undefined}
            data-aim={wiring?.kind === 'order' && aim?.box.id === box.id && aim.fit ? 'target' : undefined}
            data-link-end={linkEnds.get(box.id)} data-edge={edgeBox === box.id || (linking && linkable(box)) ? '' : undefined}
            role="button" aria-label={box.title} aria-roledescription={box.typeName}
            tabIndex={box.id === current ? 0 : -1} {...(box.id === current && { 'data-focus-stop': '' })}
            style={{ left: at.x, top: at.y, ...box.chips && { width: boxWidth(box) }, ...store && { cursor: 'grab' } }}
            onPointerMove={event => { if (canLink && !drag.current) { const edge = atEdge(box, sheetPoint(event)) ? box.id : undefined; if (edge !== edgeBox) setEdgeBox(edge) } }}
            onPointerLeave={() => { if (edgeBox === box.id) setEdgeBox(undefined) }}
            onPointerDown={event => { setMaking(undefined); if (startLink(box, event)) return; setSelected(box.id); grab(box, event) }} onFocus={() => setSelected(box.id)}
            onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button') && opens(box.id)) go(box.id) }} onKeyDown={event => keys(box, event)}>
            {linkEnds.has(box.id) && <span className="map-canvas-end">{say(`cas.map.canvas.link.${linkEnds.get(box.id)}`)}</span>}
            <div className="map-canvas-head">
              {box.runs && <i className="map-canvas-run" />}
              <span className="map-canvas-type"><Glyph>{glyphOf(box.type)}</Glyph></span>
              <span className="map-canvas-name">{box.title}</span><span className="map-canvas-kind">{box.typeName}</span>
            </div>
            {rows(box) > 0 ? <div className="map-canvas-ports">
              {Array.from({ length: rows(box) }, (_, row) => {
                const into = box.ins[row], out = outRows[row]
                return <div key={row} className="map-canvas-row">
                  {into ? <span className="map-canvas-port map-canvas-in" data-map-canvas-port={`in:${into.name}`}
                    data-aim={aim?.box.id === box.id && wiring?.kind !== 'order' ? (aim.port === into.name && aim.fit ? 'target' : fitsHere(aim, into.name) ? undefined : 'dim') : undefined}>
                    <i className={into.wired ? 'map-canvas-dot map-canvas-on' : 'map-canvas-dot'} />{into.name}
                    {into.kind && <em>{into.kind}</em>}</span> : <span />}
                  {out ? <span className={`map-canvas-port map-canvas-out${out.order ? ' map-canvas-exit' : ''}`}
                    data-map-canvas-port={`${out.order ? 'exit' : 'out'}:${out.name}`}
                    data-map-canvas-join={joinKind(box, !!out.order) ? '' : undefined}
                    data-aim={wiring?.from === box.id && wiring.port === out.name && (wiring.kind === 'order') === !!out.order ? 'source' : undefined}
                    onPointerDown={joinKind(box, !!out.order) ? event => startJoin(box, row, out.name, !!out.order, event) : undefined}>
                    {out.kind && <em>{out.kind}</em>}{out.name}
                    <i className={out.order ? 'map-canvas-ex' : out.wired ? 'map-canvas-dot map-canvas-on' : 'map-canvas-dot'} /></span> : <span />}
                </div>
              })}
            </div> : box.note !== undefined && <p className={box.type === 'text' || box.chips ? 'map-canvas-note map-canvas-words' : 'map-canvas-note'}>{box.note}</p>}
            {box.chips && <div className="map-canvas-chips">{box.chips.map(chip => <span key={chip.kind} className="limit-chip" data-evidence={chip.kind}>{chip.words}</span>)}</div>}
          </div>
        })}
        {chosen && !dragging && <div className="map-canvas-actions" role="toolbar" aria-label={say('cas.map.canvas.actions', { title: chosen.box.title })}
          style={{ left: chosen.x, top: Math.max(0, chosen.y - 40) }} onPointerDown={event => event.stopPropagation()}>
          <button type="button" data-focus-stop="" data-map-canvas-open="" disabled={!opens(chosen.box.id)} onClick={() => go(chosen.box.id)}><Glyph>{OPEN}</Glyph>
            {say('cas.map.canvas.open')}</button>
          {/* The world's Platform settings is never moved or deleted from here: Settings' Platform limits section binds to it. */}
          {store && chosen.box.id !== PLATFORM && <button type="button" data-focus-stop="" data-map-canvas-move="" aria-expanded={moving === chosen.box.id}
            onClick={() => setMoving(moving === chosen.box.id ? undefined : chosen.box.id)}><Glyph>{MOVE}</Glyph>{say('cas.map.canvas.move')}</button>}
          {store && chosen.box.id !== PLATFORM && <button type="button" className="map-canvas-delete" data-focus-stop="" data-map-canvas-delete=""
            onClick={() => { void remove(chosen.box) }}><Glyph>{TRASH}</Glyph>{say('cas.map.canvas.delete')}</button>}
        </div>}
        {chosen && !dragging && moving === chosen.box.id && moveCard(chosen)}
        {newCard()}
        {relateCard()}
      </div>
    </div>
    {chosen && !dragging && sideCard(chosen)}
    {chosenLink && linkCard(chosenLink)}
    {(canLink || level.links.length > 0) && <div className="map-canvas-legend" role="note" aria-label={say('cas.map.canvas.link.legend')} data-map-canvas-legend="">
      {RELATIONS.map(each => <span key={each} className={`map-canvas-${each}`}><svg className="map-canvas-sample" viewBox="0 0 28 10" aria-hidden="true" focusable="false">
        <path d="M1 5h26" /></svg>{relationWord(each)}</span>)}
      {canLink && <span data-map-canvas-link-hint="">{!linking ? say('cas.map.canvas.link.edge') : linkFrom === undefined ? say('cas.map.canvas.link.pick_from')
        : say('cas.map.canvas.link.pick_to', { title: titleOf(image, locale, linkFrom) })}</span>}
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

