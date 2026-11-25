// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024
// Ticket 2707: the app_map renderer's structure view (ARC-0016). It draws the image's compiled capsules, not a host:
// one row for every capsule in the image, as a tree by its home, each with its title (from its text key, or its id
// when it has none) and its id. Its search field keeps the rows whose title or id contains the typed text, ignoring
// case, and their ancestors; an empty field shows every row. The tree is one Tab stop (a focus stop keys.ts honours)
// and the arrow keys, Home and End move between its rows, so a map of hundreds of capsules doesn't swallow Tab.
// Ticket 2745: a row whose capsule resolves placement.shown to false is marked Hidden (cas.map.hidden) and offers
// Restore, which saves the person's own placement.shown = true (src/shown.ts), so the capsule is drawn again in its
// place. Restore is disabled with the store's, the layout lock's or the setting's reason, as the menu's Hide is, and a
// refused save shows on its row. The focused row's Restore is the Tab stop after it; the others are reached by the arrows.
// lifecycle.transient (goal 2): a hidden transient capsule (src/shown.ts) is gone for the person, so it and everything in
// it have no rows, are no zoom's nodes, and no wire to or from any of them is drawn or stubbed.
// Ticket 2763: Enter on a row, or its Zoom in (the Tab stop after the row and its Restore or Move up), zooms to that capsule: its direct
// children, each with its ports, the wires its declaration draws between them, and on each child a stub for every wire
// in the image that crosses the zoomed capsule's edge there (mapZoom). Breadcrumbs above it zoom to any capsule it lives
// in, or back to the whole tree, and Escape zooms out one level. Nothing is saved.
// Goal 3: every wire shows in some zoom. A wire whose ends lie in two different children, at any depth below them, is
// drawn in the zoom between those children, wherever it is declared; a capsule's own pass-through wire (both ends on its
// own ports) is a self-wire on its node in its parent's zoom, and in its own zoom, so a capsule with no home shows it too.
// Goal 20 (decision use_revision_latest): a use running an earlier revision of its component, held for its exact pin,
// says the revision now available (cas.map.offer) and offers Move up (cas.map.move_up), which saves the use pinning that
// revision (store.ts moveUp). Move up is disabled with the store's or the layout lock's reason, and a refusal shows on its row.
// Goal 14: the focused row of a capsule drawn on screen gives its box (cas.map.box), from the measure agents read
// (window.capsuleBoxes) and layout.box reports, in the same decimals. It reads that one box each frame while it shows,
// so it equals what an agent reads at that moment, whatever moved the capsule.
// Goal 23 (decision map_layers): a Layer choice above the search keeps the rows of one layer (mapLayer) with their lines,
// and the focused row's Locate shows its capsule in the shell (the engine's locate, src/locate.tsx) or says on the row why
// it can't.
// Goal 23 (decision map_wires): a zoom also draws its children as a diagram (aria-hidden; the words below it say the
// same), its value wires thin and a script's order thick, and lists the order in words. Each stub is a button that zooms
// to where its other end is drawn, its parent's zoom, and focuses that end's node there.
// Goal 23 (decision map_minimap): a minimap above the tree draws every shown row as a bar, taller the nearer the root,
// marks the current row and shades the rows on screen; it stays at the top of the window as the page scrolls, and a click
// there makes the nearest row current, shows and focuses it. It is a picture and a pointer shortcut (aria-hidden); the
// tree's keys reach every row.
import { Fragment, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { LAYERS, object, resolve, resolvedSetting, setting, type AppImage, type Capsule, type Fields } from './image'
import { LayoutContext } from './layouts'
import { moveReason } from './place-in'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { moveUp } from './store'
import { failure, said } from './words'
import { isFinal, isTransient, saveShown, SHOWN, shownReason } from './shown'
import { decimal } from './spatial'
import { MoveContext } from './stacking'
import { Canvas, type MapMode } from './map-canvas'

// hidden is set where the capsule resolves placement.shown to false, with refused when that setting can't take the
// person's value, and final when its lifecycle.restorable resolves false, so the row offers no Restore and says why.
export interface MapRow { id: string; title: string; depth: number; parent?: string; hidden?: true; refused?: string; final?: true; offer?: number }

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

// A capsule's home, when the image holds it and it isn't the capsule itself.
const parentIn = (image: AppImage) => (id: string) => {
  const home = image.capsules[id]?.home?.capsule
  return home !== undefined && home !== id && Object.hasOwn(image.capsules, home) ? home : undefined
}

// A hidden transient capsule: it is gone for the person (src/shown.ts).
const gone = (image: AppImage, id: string) => setting(image.capsules[id], SHOWN) === false && isTransient(image, image.capsules[id])

// Every capsule in the image once, in tree order: each root (no home, or a home the image doesn't hold), then its
// children by id under it. A capsule on a home cycle has no root, so it starts a tree of its own rather than be lost.
export function mapRows(image: AppImage, locale: string): MapRow[] {
  const ids = Object.keys(image.capsules).sort(compare)
  const parentOf = parentIn(image)
  const titleOf = (id: string) => {
    const key = image.capsules[id].text?.title_key
    const words = key === undefined ? undefined : image.text[locale]?.[key]?.text
    return typeof words === 'string' ? words : id
  }
  const children = new Map<string | undefined, string[]>()
  for (const id of ids) children.set(parentOf(id), [...children.get(parentOf(id)) ?? [], id])
  const rows: MapRow[] = [], seen = new Set<string>()
  // A gone capsule's subtree is seen without rows, so none of it starts a tree of its own below.
  const drop = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    for (const child of children.get(id) ?? []) drop(child)
  }
  const visit = (id: string, depth: number) => {
    if (seen.has(id)) return
    const hidden = setting(image.capsules[id], SHOWN) === false
    if (gone(image, id)) return drop(id)
    seen.add(id)
    const row: MapRow = { id, title: titleOf(id), depth, parent: parentOf(id) }
    const offer = image.capsules[id].offer?.revision
    if (typeof offer === 'number') row.offer = offer
    if (hidden)
      Object.assign(row, { hidden: true, refused: moveReason(image, image.capsules[id], locale, SHOWN),
        ...isFinal(image, image.capsules[id]) && { final: true } })
    rows.push(row)
    for (const child of children.get(id) ?? []) visit(child, depth + 1)
  }
  for (const id of children.get(undefined) ?? []) visit(id, 0)
  for (const id of ids) visit(id, 0)
  return rows
}

// The ids of the rows a search keeps: those whose title or id contains the text, ignoring case, and their ancestors.
// Given a layer's items (only), a row must also be one of them; its ancestors are kept to show where it lives.
export function mapMatches(rows: readonly MapRow[], query: string, only?: ReadonlySet<string>): Set<string> {
  if (query === '' && !only) return new Set(rows.map(row => row.id))
  const needle = query.toLowerCase(), byId = new Map(rows.map(row => [row.id, row])), kept = new Set<string>()
  for (const row of rows) {
    if (only && !only.has(row.id)) continue
    if (!row.title.toLowerCase().includes(needle) && !row.id.toLowerCase().includes(needle)) continue
    for (let at: MapRow | undefined = row; at && !kept.has(at.id); at = at.parent === undefined ? undefined : byId.get(at.parent))
      kept.add(at.id)
  }
  return kept
}

// Goal 23 (REQ-0035, decision map_layers): the tree shows one layer at a time. Structure is every capsule. Logic is
// each program, script, machine or test (a logic_graph) with its type, parts and wires, a machine's states, and each step
// (a logic_node) with its op. Bindings is each capsule with an input bound to a table field, setting, context value or
// variable, or a family member standing for a page, setting, row or record. Settings is each capsule with a setting
// above the catalogue default, its value and the layer it comes from, and the image's own (package) settings. A
// confidential setting's value is never shown. A layer's items are its rows' lines, by capsule id; the rest of the tree
// is kept only as their ancestors. The image's own settings are listed by setting, which search narrows as it does rows.
export const MAP_LAYERS = ['structure', 'logic', 'bindings', 'settings'] as const
export type MapLayer = typeof MAP_LAYERS[number]
export interface MapLayerView { lines: Map<string, string[]>; settings: { setting: string; line: string }[] }
type Say = (key: string, gaps?: Record<string, string>) => string

const valueWords = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)

export function mapLayer(image: AppImage, layer: MapLayer, say: Say): MapLayerView | undefined {
  if (layer === 'structure') return undefined
  const lines = new Map<string, string[]>(), settings: MapLayerView['settings'] = []
  const add = (id: string, line: string) => lines.set(id, [...lines.get(id) ?? [], line])
  const ids = Object.keys(image.capsules).sort(compare)
  const confidential = new Set(image.confidential_settings ?? [])
  const shown = (setting: string, value: unknown) => confidential.has(setting) ? say('cas.map.confidential') : valueWords(value)
  const layerWord = (name: string) => (LAYERS as readonly string[]).includes(name) ? say(`cas.map.from_${name}`) : name
  if (layer === 'logic') {
    const parts = new Map<string, number>()
    for (const id of ids) { const home = image.capsules[id].home?.capsule; if (home !== undefined) parts.set(home, (parts.get(home) ?? 0) + 1) }
    for (const id of ids) {
      const capsule = image.capsules[id]
      if (capsule.renderer === 'logic_graph') {
        add(id, say('cas.map.logic_graph', { type: capsule.declaration.type.id, parts: String(parts.get(id) ?? 0), wires: String(wiresOf(image, id).length) }))
        const states = image.machines?.[id]?.states
        if (object(states)) add(id, say('cas.map.logic_states', { list: Object.keys(states).join(', ') }))
      } else if (capsule.renderer === 'logic_node') {
        const op = capsule.declaration.logic?.op?.name
        add(id, say('cas.map.logic_step', { op: typeof op === 'string' ? op : capsule.declaration.type.id }))
      }
    }
  } else if (layer === 'bindings') {
    for (const id of ids) {
      const capsule = image.capsules[id], bindings = (capsule.declaration as Fields).bindings
      for (const binding of Array.isArray(bindings) ? bindings : [])
        if (object(binding) && typeof binding.port === 'string' && object(binding.source) &&
          typeof binding.source.kind === 'string' && typeof binding.source.ref === 'string')
          add(id, say('cas.map.binding', { port: binding.port, kind: binding.source.kind, ref: binding.source.ref }))
      const family = capsule.family?.binding
      if (family) add(id, say('cas.map.stands_for', { kind: family.kind, key: family.key }))
    }
  } else {
    for (const id of ids) {
      const capsule = image.capsules[id]
      for (const setting of Object.keys(capsule.settings ?? {}).sort(compare)) {
        const resolved = resolvedSetting(image, capsule, setting)
        if (resolved && resolved.layer !== 'catalogue_default')
          add(id, say('cas.map.setting', { setting, value: shown(setting, resolved.value), layer: layerWord(resolved.layer) }))
      }
    }
    for (const [id, entry] of Object.entries(image.settings ?? {}).sort(([a], [b]) => compare(a, b))) {
      // In the order layers resolve (image.ts resolve), whatever order the image keeps them in.
      const { value, layer: from } = resolve(entry as unknown as Capsule['settings'][string], entry.definition.default)
      settings.push({ setting: id, line: say('cas.map.setting', { setting: id, value: shown(id, value), layer: layerWord(from) }) })
    }
  }
  return { lines, settings }
}

export interface MapEnd { capsule: string; port: string }
export interface MapWire { from: MapEnd; to: MapEnd }
// A wire with one end inside the zoomed capsule and one outside it: out when the inside end is its from end.
export interface MapStub { direction: 'in' | 'out'; inside: MapEnd; outside: MapEnd }
// A capsule's own pass-through wire, by its two port names.
export interface MapSelf { from: string; to: string }
export interface MapNode { id: string; ports: { in: string[]; out: string[] }; stubs: MapStub[]; self: MapSelf[] }
// One step of a script's order to the next, on its exit, by the steps' capsule ids.
export interface MapOrder { from: string; to: string; exit: string }
// A line the zoom's diagram draws between two of its children: thin for value wires, thick for a script's order.
export interface MapLine { from: string; to: string; kind: 'value' | 'order' }
// path runs from the zoomed capsule's root down to it; self holds the zoomed capsule's own pass-through wires.
export interface MapZoom { id: string; path: string[]; nodes: MapNode[]; wires: MapWire[]; self: MapSelf[]; order: MapOrder[]; lines: MapLine[] }

const end = (value: unknown): value is MapEnd => object(value) && typeof value.capsule === 'string' && typeof value.port === 'string'
// A capsule's declared wires; an entry that isn't a wire between two ports draws nothing.
const wiresOf = (image: AppImage, id: string): MapWire[] => {
  const wires = (image.capsules[id].declaration as Fields).wires
  return Array.isArray(wires) ? wires.filter((wire): wire is MapWire => object(wire) && end(wire.from) && end(wire.to)) : []
}
// A script's order edges; an entry that isn't an edge between two steps on an exit draws nothing.
const edgesOf = (entry: { edges?: unknown }): MapOrder[] => (Array.isArray(entry.edges) ? entry.edges : []).flatMap(edge =>
  object(edge) && object(edge.from) && object(edge.to) && typeof edge.from.capsule === 'string' &&
    typeof edge.to.capsule === 'string' && typeof edge.exit === 'string'
    ? [{ from: edge.from.capsule, to: edge.to.capsule, exit: edge.exit }] : [])

// What a zoom into the capsule draws, from the image alone: its direct children by id, each with its port names, in and
// out, by name; every wire declared anywhere in the image whose two ends are in, or held by, two different children; one
// stub for every wire with exactly one end in the capsule's descendants, on the child that is or holds that end; and each
// child's and the capsule's own pass-through wires. The capsule's own ports count as outside it, so a wire from one of
// them to a child is a stub on that child. Wires keep the order of their declaring capsules by id, then declaration.
// order is every script edge whose two steps are in, or held by, two different children, by script id then edge; lines
// joins those children once per kind, for the diagram.
export function mapZoom(image: AppImage, id: string): MapZoom {
  const parentOf = parentIn(image)
  const path = [id]
  for (let at = parentOf(id); at !== undefined && !path.includes(at); at = parentOf(at)) path.unshift(at)
  const ids = Object.keys(image.capsules).sort(compare)
  const children = ids.filter(other => parentOf(other) === id && !gone(image, other))
  // The capsule is gone, or lives in one that is, at any depth.
  const inGone = (capsule: string) => {
    const seen = new Set<string>()
    for (let at: string | undefined = capsule; at !== undefined && !seen.has(at); at = parentOf(at)) {
      if (Object.hasOwn(image.capsules, at) && gone(image, at)) return true
      seen.add(at)
    }
    return false
  }
  // The child that is the capsule or holds it, when it is one of the zoomed capsule's descendants.
  const holder = (capsule: string) => {
    const seen = new Set<string>()
    for (let at: string | undefined = capsule; at !== undefined && at !== id && !seen.has(at); at = parentOf(at)) {
      if (parentOf(at) === id) return at
      seen.add(at)
    }
  }
  const nodes = new Map(children.map(child => {
    const names = (direction: string) => (image.capsules[child].ports ?? []).filter(port => port.direction === direction)
      .map(port => port.name).sort(compare)
    return [child, { id: child, ports: { in: names('in'), out: names('out') }, stubs: [] as MapStub[], self: [] as MapSelf[] }]
  }))
  const wires: MapWire[] = [], self: MapSelf[] = [], seenWires = new Set<string>()
  for (const owner of ids) for (const wire of wiresOf(image, owner)) {
    // A wire two capsules both declare is still one wire.
    const wireKey = `${wire.from.capsule}.${wire.from.port}>${wire.to.capsule}.${wire.to.port}`
    if (seenWires.has(wireKey) || inGone(wire.from.capsule) || inGone(wire.to.capsule)) continue
    seenWires.add(wireKey)
    const from = holder(wire.from.capsule), to = holder(wire.to.capsule)
    if (from !== undefined && to === undefined) nodes.get(from)!.stubs.push({ direction: 'out', inside: wire.from, outside: wire.to })
    if (from === undefined && to !== undefined) nodes.get(to)!.stubs.push({ direction: 'in', inside: wire.to, outside: wire.from })
    if (from !== undefined && to !== undefined && from !== to) wires.push(wire)
    if (wire.from.capsule !== wire.to.capsule) continue
    const passes = { from: wire.from.port, to: wire.to.port }
    if (wire.from.capsule === id) self.push(passes)
    else nodes.get(wire.from.capsule)?.self.push(passes)
  }
  const order: MapOrder[] = [], lines: MapLine[] = [], seenLines = new Set<string>()
  const line = (from: string | undefined, to: string | undefined, kind: MapLine['kind']) => {
    if (from === undefined || to === undefined || from === to || seenLines.has(`${kind}:${from}>${to}`)) return
    seenLines.add(`${kind}:${from}>${to}`)
    lines.push({ from, to, kind })
  }
  for (const wire of wires) line(holder(wire.from.capsule), holder(wire.to.capsule), 'value')
  for (const [, entry] of Object.entries(image.scripts ?? {}).sort(([a], [b]) => compare(a, b))) for (const edge of object(entry) ? edgesOf(entry) : []) {
    if (inGone(edge.from) || inGone(edge.to)) continue
    const from = holder(edge.from), to = holder(edge.to)
    if (from === undefined || to === undefined || from === to) continue
    order.push(edge)
    line(from, to, 'order')
  }
  return { id, path, nodes: [...nodes.values()], wires, self, order, lines }
}

export function AppMap({ view, mode = 'structure' }: { view: RendererView; mode?: MapMode }) {
  const rows = view.map ?? []
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>()
  const tree = useRef<HTMLUListElement>(null)
  // A Restore the store kept brings a new image, which redraws the Map in place (App.tsx's drawing); the restored row
  // takes focus back once that image shows it, when focus was in the Map and is still on that row or its Restore (or
  // fell to the page when Restore went); focus the person has moved anywhere else, the search box included, stays.
  const refocus = useRef<string>()
  const latest = useRef(rows)
  useLayoutEffect(() => {
    latest.current = rows
    const id = refocus.current
    if (!id) return
    const target = tree.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(id)}"]`)
    const here = document.activeElement
    if (here && here !== document.body && !target?.contains(here)) {
      refocus.current = undefined
      return
    }
    if (rows.find(each => each.id === id)?.hidden !== true && target) {
      refocus.current = undefined
      target.focus()
    }
  }, [rows])
  // The zoomed capsule, drawn from the image the engine draws (the layout context's), while the image holds it.
  const image = useContext(LayoutContext)?.image
  const [layer, setLayer] = useState<MapLayer>('structure')
  const say = useMemo(() => mapSay(view.word), [view.word])
  const layered = useMemo(() => image && mapLayer(image, layer, say), [image, layer, say])
  const kept = useMemo(() => mapMatches(rows, query, layered && new Set(layered.lines.keys())), [rows, query, layered])
  const shown = useMemo(() => rows.filter(row => kept.has(row.id)), [rows, kept])
  const appSettings = layered?.settings.filter(each => each.setting.toLowerCase().includes(query.toLowerCase())) ?? []
  // The row Tab reaches: the last one focused while it's shown, or the first shown row.
  const current = shown.some(row => row.id === active) ? active : shown[0]?.id
  // A refused Locate shows on its row until that row's next Locate.
  const [unlocated, setUnlocated] = useState<{ id: string; reason: string }>()
  const locate = (id: string) => {
    const reason = view.locate?.(id)
    setUnlocated(reason === undefined ? undefined : { id, reason })
  }
  const [zoom, setZoom] = useState<string>()
  const zoomed = useMemo(() => image && zoom !== undefined && Object.hasOwn(image.capsules, zoom) ? mapZoom(image, zoom) : undefined,
    [image, zoom])
  // The current row's box while its capsule is drawn and the tree shows (not zoomed in): one box read each frame,
  // redrawn only when its words change.
  const [box, setBox] = useState<string>()
  const { boxes, word } = view
  const zoomedIn = zoomed !== undefined
  useLayoutEffect(() => {
    if (current === undefined || !boxes || zoomedIn) return setBox(undefined)
    const words = boxTemplate(word)
    let frame = 0
    const read = () => {
      const found = boxes(current)
      setBox(found && boxWords(words, found))
      frame = requestAnimationFrame(read)
    }
    read()
    return () => cancelAnimationFrame(frame)
  }, [current, boxes, word, zoomedIn])
  const titles = useMemo(() => new Map(rows.map(row => [row.id, row.title])), [rows])
  const body = useRef<HTMLDivElement>(null)
  // Zooming moves focus to the breadcrumb of where it went, or to the node a stub arrived at; back on the tree, to the
  // row of the capsule it left.
  const focusAfter = useRef(false)
  const [arrived, setArrived] = useState<string>()
  const zoomTo = (id: string | undefined, arrive?: string) => {
    if (id === zoom && arrive === arrived) return
    focusAfter.current = true
    if (id === undefined && zoom !== undefined) setActive(zoom)
    // A refused Locate's reason belongs to the view it was pressed in.
    setUnlocated(undefined)
    setArrived(arrive)
    setZoom(id)
  }
  // A stub's other end is drawn as a node in its parent's zoom; a capsule with no parent is drawn by its own zoom, so a
  // stub to the zoomed capsule's own port, when it has no parent, goes nowhere and is no button.
  const reach = (capsule: string) => {
    if (!image || !Object.hasOwn(image.capsules, capsule)) return undefined
    const parent = parentIn(image)(capsule)
    if (parent === undefined && capsule === zoom) return undefined
    return () => zoomTo(parent ?? capsule, parent === undefined ? undefined : capsule)
  }
  useLayoutEffect(() => {
    if (!focusAfter.current) return
    focusAfter.current = false
    body.current?.querySelector<HTMLElement>(zoom === undefined ? '[data-map-row][tabindex="0"]'
      : arrived !== undefined ? '[data-map-arrived]' : '[aria-current="location"]')?.focus()
  }, [zoom, arrived])
  const zoomOut = () => { if (zoomed) zoomTo(zoomed.path.at(-2)) }
  // Escape zooms out one level: the keymap's close action, raised on the Map for the key it consumed, or the key itself
  // when no keymap took it.
  const out = useRef(zoomOut)
  out.current = zoomOut
  useEffect(() => {
    const element = body.current?.closest('[data-capsule-id]')
    if (!element) return
    const dispatched = (event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close') out.current()
    }
    element.addEventListener('capsule-dispatch', dispatched)
    return () => element.removeEventListener('capsule-dispatch', dispatched)
  }, [])
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement
    if (event.key === 'Enter' && target.dataset.mapRow !== undefined && image) {
      event.preventDefault()
      zoomTo(target.dataset.mapRow)
      return
    }
    const at = shown.findIndex(row => row.id === target.dataset.mapRow)
    const steps: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.length - 1 }
    if (at < 0 || !Object.hasOwn(steps, event.key)) return
    const next = steps[event.key]
    event.preventDefault()
    const row = shown[Math.max(0, Math.min(shown.length - 1, next))]
    // The row becomes the focus stop before it takes focus: keys.ts hands focus on anything else back to the capsule.
    flushSync(() => setActive(row.id))
    tree.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(row.id)}"]`)?.focus()
  }
  // The minimap's pick: the row becomes the focus stop, then shows and takes focus, as an arrow key moves it.
  const pick = (id: string) => {
    flushSync(() => setActive(id))
    const row = tree.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(id)}"]`)
    row?.scrollIntoView?.({ block: 'center' })
    row?.focus()
  }
  const { store } = useContext(SettingEditContext)
  const { locked } = useContext(MoveContext)
  const prefix = useId()
  // One Restore at a time; a refused one shows on its row until that row's next Restore.
  const restoring = useRef(false)
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  // A refusal goes once its row is no longer hidden, however it was restored (another page, a command), and one that
  // comes back after the row was restored that way isn't shown.
  // A refused Move up stays on its row while the row still has an offer, through any other live update, until Move up is
  // pressed again.
  const [refusals, setRefusals] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    const hidden = new Set(rows.filter(row => row.hidden).map(row => row.id))
    const offered = new Set(rows.filter(row => row.offer !== undefined).map(row => row.id))
    setFailures(previous => [...previous.keys()].every(id => hidden.has(id)) ? previous
      : new Map([...previous].filter(([id]) => hidden.has(id))))
    setRefusals(previous => [...previous.keys()].every(id => offered.has(id)) ? previous
      : new Map([...previous].filter(([id]) => offered.has(id))))
  }, [rows])
  const restore = async (id: string) => {
    if (restoring.current || !store) return
    restoring.current = true
    setFailures(previous => { const next = new Map(previous); next.delete(id); return next })
    // The row stays and loses its mark; focus in the Map goes back to it.
    if (tree.current?.closest('[data-capsule-id]')?.contains(document.activeElement)) refocus.current = id
    setActive(id)
    try {
      await saveShown(store, id, true)
    } catch (error) {
      refocus.current = undefined
      if (latest.current.find(row => row.id === id)?.hidden)
        setFailures(previous => new Map(previous).set(id, said('cas.map.restore.failed', { reason: (error as Error).message })))
    } finally { restoring.current = false }
  }
  // One Move up at a time, as Restore; the new image drops the row's offer, and focus in the Map stays on its row.
  const moveUse = async (id: string, revision: number) => {
    const declaration = image?.capsules[id]?.declaration
    if (restoring.current || !store || !declaration) return
    restoring.current = true
    setRefusals(previous => { const next = new Map(previous); next.delete(id); return next })
    if (tree.current?.closest('[data-capsule-id]')?.contains(document.activeElement)) refocus.current = id
    setActive(id)
    try {
      await moveUp(store.address, store.revision, declaration as Fields, revision)
      if (store.refresh && !await store.refresh()) throw failure('cas.store.unread_after')
    } catch (error) {
      refocus.current = undefined
      setRefusals(previous => new Map(previous).set(id, said('cas.map.move_up.failed', { reason: (error as Error).message })))
    } finally { restoring.current = false }
  }
  const escape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !zoomed) return
    event.preventDefault()
    zoomOut()
  }
  // IMP-0012: the Canvas view draws the same zoom as boxes (src/map-canvas.tsx); Escape and the breadcrumb zoom it out.
  if (mode === 'canvas' && image) return <div ref={body} className="app-map" onKeyDown={escape}>
    <Canvas view={view} image={image} locale={view.world?.locale ?? 'en-GB'} zoom={zoomed?.id} go={zoomTo} /></div>
  return <div ref={body} className="app-map" onKeyDown={escape}>{zoomed
    ? <Zoom view={view} zoom={zoomed} title={id => titles.get(id) ?? id} go={zoomTo} reach={reach} arrived={arrived}
      locate={view.locate && locate} unlocated={unlocated} />
    : <>
    {image && <label className="app-map-layer">{say('cas.map.layer')}{' '}
      <select value={layer} data-focus-stop="" data-map-layer="" onChange={event => setLayer(event.currentTarget.value as MapLayer)}>
        {MAP_LAYERS.map(each => <option key={each} value={each}>{say(`cas.map.layers.${each}`)}</option>)}
      </select></label>}
    <label className="app-map-search">{view.word('cas.map.search')}
      <input type="search" value={query} data-focus-stop="" data-map-search="" autoComplete="off" spellCheck={false}
        onChange={event => setQuery(event.currentTarget.value)} /></label>
    {appSettings.length > 0 && <section className="app-map-wires" aria-label={say('cas.map.app_settings')}>
      <p className="app-map-wires-title">{say('cas.map.app_settings')}</p>
      <ul>{appSettings.map(each => <li key={each.setting} data-map-setting="">{each.line}</li>)}</ul>
    </section>}
    {shown.length === 0 && appSettings.length === 0 && <p className="app-map-none">{say(query === '' && layered ? 'cas.map.layer_none' : 'cas.map.none')}</p>}
    {shown.length > 1 && <Minimap rows={shown} current={current} tree={tree} pick={pick} />}
    <ul ref={tree} className="app-map-tree" role="tree" aria-label={view.title} onKeyDown={move}>
      {shown.map(row => <li key={row.id} role="treeitem" aria-level={row.depth + 1} aria-selected={row.id === current}
        data-map-row={row.id} tabIndex={row.id === current ? 0 : -1} {...(row.id === current && { 'data-focus-stop': '' })}
        style={{ paddingInlineStart: row.depth * 16 }} onFocus={() => setActive(row.id)}>
        <span className="app-map-title">{row.title}</span> <code className="app-map-id">{row.id}</code>
        {row.hidden && <Restore id={`${prefix}-${row.id}`} current={row.id === current} view={view} final={row.final}
          reason={shownReason(view.word, store, locked, row.refused)} restore={() => { void restore(row.id) }} />}
        {row.offer !== undefined && <MoveUp id={`${prefix}-${row.id}-up`} current={row.id === current} view={view}
          revision={row.offer} reason={shownReason(view.word, store, locked, undefined)} move={() => { void moveUse(row.id, row.offer!) }} />}
        {row.id === current && image && <> <button type="button" className="app-map-zoom" data-focus-stop=""
          onClick={() => zoomTo(row.id)}>{view.word('cas.map.zoom_in')}</button></>}
        {row.id === current && view.locate && <> <button type="button" className="app-map-locate" data-focus-stop="" data-map-locate=""
          aria-describedby={unlocated?.id === row.id ? `${prefix}-${row.id}-unlocated` : undefined}
          onClick={() => locate(row.id)}>{say('cas.map.locate')}</button></>}
        {row.id === current && box && <> <span className="app-map-box" data-map-box="">{box}</span></>}
        {layered?.lines.get(row.id)?.map((line, index) => <p key={index} className="app-map-ports" data-map-line="">{line}</p>)}
        {unlocated?.id === row.id && <p role="alert" id={`${prefix}-${row.id}-unlocated`} className="capsule-error">{unlocated.reason}</p>}
        {failures.has(row.id) && <p role="alert" className="capsule-error">{failures.get(row.id)}</p>}
        {refusals.has(row.id) && <p role="alert" className="capsule-error">{refusals.get(row.id)}</p>}
      </li>)}
    </ul></>}
  </div>
}

// A zoom level: the breadcrumbs from the whole tree down to the zoomed capsule, then its children, each a box with its
// title, id, ports and stubs (the node a stub arrived at with its Locate), then the wires between them. Each line of words
// is one text-table word, so ids and port names fill its gaps.
function Zoom({ view, zoom, title, go, reach, arrived, locate, unlocated }: { view: RendererView; zoom: MapZoom; title: (id: string) => string
  go: (id: string | undefined) => void; reach: (capsule: string) => (() => void) | undefined; arrived?: string
  locate?: (id: string) => void; unlocated?: { id: string; reason: string } }) {
  const prefix = useId()
  const name = (at: MapEnd) => `${at.capsule}.${at.port}`
  const fill = (key: string, gaps: Record<string, string>) =>
    Object.entries(gaps).reduce((words, [gap, value]) => words.replaceAll(`{${gap}}`, value), view.word(key))
  let selfWord = said('cas.map.self_wire')
  try { const words = view.word('cas.map.self_wire'); if (words.trim()) selfWord = words } catch { /* The image predates the key. */ }
  const passes = (wire: MapSelf, index: number) => <p key={index} className="app-map-ports" data-map-self="">
    {selfWord.replaceAll('{from}', () => wire.from).replaceAll('{to}', () => wire.to)}</p>
  return <>
    <nav className="app-map-path" aria-label={view.word('cas.map.path')}><ol>
      <li><button type="button" data-focus-stop="" onClick={() => go(undefined)}>{view.word('cas.map.all')}</button></li>
      {zoom.path.map(id => <li key={id}><button type="button" data-focus-stop="" data-map-crumb={id}
        aria-current={id === zoom.id ? 'location' : undefined} onClick={() => go(id)}>{title(id)}</button></li>)}
    </ol></nav>
    {zoom.self.map(passes)}
    {zoom.nodes.length === 0 ? <p className="app-map-none">{view.word('cas.map.no_children')}</p>
      : <>{zoom.lines.length > 0 && <Diagram key={zoom.id} zoom={zoom} title={title} label={mapSay(view.word)('cas.map.diagram')} />}
      <ul className="app-map-nodes" aria-label={title(zoom.id)}>{zoom.nodes.map(node => <li key={node.id} className="app-map-node" data-map-node={node.id}
        {...(node.id === arrived && { tabIndex: -1, 'data-focus-stop': '', 'data-map-arrived': '', 'aria-label': title(node.id) })}>
        <span className="app-map-title">{title(node.id)}</span> <code className="app-map-id">{node.id}</code>
        {node.id === arrived && locate && <> <button type="button" className="app-map-locate" data-focus-stop="" data-map-locate=""
          aria-describedby={unlocated?.id === node.id ? `${prefix}-unlocated` : undefined}
          onClick={() => locate(node.id)}>{view.word('cas.map.locate')}</button></>}
        {node.id === arrived && unlocated?.id === node.id && <p role="alert" id={`${prefix}-unlocated`} className="capsule-error">{unlocated.reason}</p>}
        {node.ports.in.length > 0 && <p className="app-map-ports">{fill('cas.map.in', { ports: node.ports.in.join(', ') })}</p>}
        {node.ports.out.length > 0 && <p className="app-map-ports">{fill('cas.map.out', { ports: node.ports.out.join(', ') })}</p>}
        {node.self.map(passes)}
        {node.stubs.length > 0 && <ul className="app-map-stubs">{node.stubs.map((stub, index) => {
          const words = fill(stub.direction === 'in' ? 'cas.map.stub_in' : 'cas.map.stub_out', { port: name(stub.inside), end: name(stub.outside) })
          const there = reach(stub.outside.capsule)
          return <li key={index} data-map-stub={stub.direction}>{there
            ? <button type="button" className="app-map-stub" data-focus-stop="" data-map-stub-go="" onClick={there}>{words}</button> : words}</li>
        })}</ul>}
      </li>)}</ul></>}
    {zoom.wires.length > 0 && <section className="app-map-wires" aria-label={view.word('cas.map.wires')}>
      <p className="app-map-wires-title">{view.word('cas.map.wires')}</p>
      <ul>{zoom.wires.map((wire, index) => <li key={index} data-map-wire="">
        {fill('cas.map.wire', { from: name(wire.from), to: name(wire.to) })}</li>)}</ul>
    </section>}
    {zoom.order.length > 0 && <section className="app-map-wires" aria-label={view.word('cas.map.order')}>
      <p className="app-map-wires-title">{view.word('cas.map.order')}</p>
      <ul>{zoom.order.map((edge, index) => <li key={index} data-map-order="">
        {fill('cas.map.order_edge', { from: edge.from, to: edge.to, exit: edge.exit })}</li>)}</ul>
    </section>}
  </>
}

// The minimap: one bar per shown row, left to right in tree order, its height by depth (a root the full height); the
// current row's bar is wide and full height with a mark of fixed size above it, and the rows on screen (below the minimap,
// which stays at the top of the window) are shaded and outlined behind. It reads the rows' places once per frame after a
// scroll, a resize or a change in the tree's size. A click makes the row under it current.
function Minimap({ rows, current, tree, pick }: { rows: readonly MapRow[]; current?: string
  tree: { current: HTMLUListElement | null }; pick: (id: string) => void }) {
  const [seen, setSeen] = useState<[number, number]>()
  const [across, setAcross] = useState(0)
  const strip = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const items = tree.current ? [...tree.current.querySelectorAll<HTMLElement>(':scope > [data-map-row]')] : []
      const own = strip.current?.getBoundingClientRect(), top = Math.max(0, own?.bottom ?? 0)
      let first = -1, last = -1
      items.forEach((item, index) => {
        const box = item.getBoundingClientRect()
        if (box.height > 0 && box.bottom > top && box.top < innerHeight) { if (first < 0) first = index; last = index }
      })
      setSeen(old => first < 0 ? undefined : old?.[0] === first && old[1] === last ? old : [first, last])
      setAcross(own?.width ?? 0)
    }
    const later = () => { if (!frame) frame = requestAnimationFrame(read) }
    read()
    addEventListener('scroll', later, true)
    addEventListener('resize', later)
    const watch = typeof ResizeObserver === 'undefined' || !tree.current ? undefined : new ResizeObserver(later)
    if (watch && tree.current) watch.observe(tree.current)
    return () => { removeEventListener('scroll', later, true); removeEventListener('resize', later); watch?.disconnect(); cancelAnimationFrame(frame) }
  }, [rows, tree])
  const deepest = Math.max(...rows.map(row => row.depth)) + 1, at = rows.findIndex(row => row.id === current)
  const tall = (depth: number) => 4 + 28 * (deepest - depth) / deepest
  const bars = rows.map((row, index) => `M ${index + 0.15} 40 v ${-tall(row.depth)} h 0.7 v ${tall(row.depth)} z`).join(' ')
  const choose = (event: { clientX: number; currentTarget: SVGSVGElement }) => {
    const box = event.currentTarget.getBoundingClientRect()
    const index = Math.floor((event.clientX - box.left) / box.width * rows.length)
    pick(rows[Math.max(0, Math.min(rows.length - 1, index))].id)
  }
  // The drawing stretches to the strip's width, so the current row's bar (at least 4px) and its mark (12px across) are
  // sized in rows per pixel, and keep their size whatever the row count.
  const perPixel = across > 0 ? rows.length / across : 1 / 8
  const wide = Math.max(1, 4 * perPixel), mark = 6 * perPixel
  return <svg ref={strip} className="app-map-minimap" viewBox={`0 0 ${rows.length} 40`} preserveAspectRatio="none" aria-hidden="true"
    focusable="false" data-map-minimap="" onClick={choose}>
    {seen && <rect className="app-map-minimap-seen" x={seen[0]} y="0.5" width={seen[1] - seen[0] + 1} height="39" data-map-minimap-seen="" />}
    <path className="app-map-minimap-rows" d={bars} />
    {at >= 0 && <g data-map-minimap-current={current}>
      <rect className="app-map-minimap-current" x={at + 0.5 - wide / 2} y="6" width={wide} height="34" />
      <path className="app-map-minimap-current" d={`M ${at + 0.5 - mark} 0 h ${mark * 2} l ${-mark} 5 z`} data-map-minimap-mark="" />
    </g>}
  </svg>
}

// The zoom's children as boxes in columns, each a column further along its wires and order than the ones it follows, joined
// by thin value lines and thick order lines, each ending in an arrow at its target. A line that skips columns takes a slot
// of its own in each column it crosses, so it runs between boxes, never under one; a line back (a loop, found by a walk in
// node order) runs over the top of the boxes in a lane of its own, turning down through the gaps on tracks of its own, clear
// of the arrows there. Each line leaves and enters at its own point on its box's edge, at least an arrow apart (a box grows
// to fit its lines), and lands on a straight run (BOX.land) so lines into one box part before their arrows; every gap widens
// to the steepest climb across any of them, so climbing lines don't bunch and the columns stay evenly spaced. Arrows keep one size whatever the line's weight. The picture shrinks to fit down to MIN_SCALE of its size, then scrolls
// in its own box (a focus stop while it scrolls), never the page. It is for the eye only: the node list, wires and order
// around it say the same in words. Box widths come from the drawn titles' measured length, or before that (and where
// nothing is laid out) from BOX.char, a little over the 12px font's mean glyph.
const BOX = { height: 36, pass: 8, gapX: 56, gapY: 16, pad: 8, char: 7, lane: 10, step: 12, turn: 18, track: 6, land: 14 }
const ARROW = { value: 7, order: 10 }
const MIN_SCALE = 0.8
type Slot = { key: string; id?: string; prev: string[] }
const lineKey = (line: MapLine) => `${line.kind}:${line.from}>${line.to}`
// The diagram's columns (IMP-0012: the canvas places a box with no map position by them too): each box a column further
// along its lines than the ones it follows, a line that skips columns taking a pass slot in each column it crosses, and
// each column after the first ordered by where its slots' lines come from, so lines cross less. A line back (a loop,
// found by a walk in node order) takes no part in the columns.
export function diagramColumns(ids: readonly string[], lines: readonly MapLine[]) {
  const key = lineKey
  const out = new Map(ids.map(id => [id, [] as MapLine[]])), state = new Map<string, 'open' | 'done'>(), back = new Set<MapLine>()
  for (const line of lines) out.get(line.from)?.push(line)
  const walk = (id: string) => {
    state.set(id, 'open')
    for (const line of out.get(id)!) {
      if (state.get(line.to) === 'open') back.add(line)
      else if (!state.has(line.to)) walk(line.to)
    }
    state.set(id, 'done')
  }
  for (const id of ids) if (!state.has(id)) walk(id)
  const forward = lines.filter(line => !back.has(line)), rank = new Map(ids.map(id => [id, 0]))
  for (let changed = true; changed;) {
    changed = false
    for (const line of forward) if (rank.get(line.from)! + 1 > rank.get(line.to)!) { rank.set(line.to, rank.get(line.from)! + 1); changed = true }
  }
  const columns: Slot[][] = Array.from({ length: Math.max(...rank.values()) + 1 }, () => []), slots = new Map<string, Slot>()
  const add = (slot: Slot, column: number) => { slots.set(slot.key, slot); columns[column].push(slot) }
  for (const id of ids) add({ key: `box:${id}`, id, prev: [] }, rank.get(id)!)
  const chains = new Map<MapLine, string[]>()
  for (const line of forward) {
    const chain = [`box:${line.from}`]
    for (let column = rank.get(line.from)! + 1; column < rank.get(line.to)!; column++) {
      add({ key: `pass:${key(line)}:${column}`, prev: [chain.at(-1)!] }, column)
      chain.push(`pass:${key(line)}:${column}`)
    }
    slots.get(`box:${line.to}`)!.prev.push(chain.at(-1)!)
    chains.set(line, [...chain, `box:${line.to}`])
  }
  // Each column after the first is ordered by where its slots' lines come from in the column before, so lines cross less.
  const place = new Map<string, number>()
  columns.forEach((column, index) => {
    const mean = (slot: Slot) => {
      const from = slot.prev.map(each => place.get(each)!)
      return from.length ? from.reduce((sum, each) => sum + each, 0) / from.length : Infinity
    }
    if (index > 0) column.sort((a, b) => mean(a) === mean(b) ? 0 : mean(a) < mean(b) ? -1 : 1)
    column.forEach((slot, row) => place.set(slot.key, row))
  })
  return { columns, chains, back, forward, rank }
}
function Diagram({ zoom, title, label }: { zoom: MapZoom; title: (id: string) => string; label: string }) {
  const marker = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const holder = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  const [fit, setFit] = useState(0)
  const ids = zoom.nodes.map(node => node.id), key = lineKey
  const { columns, chains, back, forward, rank } = diagramColumns(ids, zoom.lines)
  // A loop turns down through the gap after its start's column and the gap before its end's: starts on tracks from the
  // gap's left, ends on tracks from its right, so each vertical run has an x of its own and the gaps widen to fit them.
  const lanes = [...back], starts = columns.map(() => 0).concat(0), ends = columns.map(() => 0).concat(0)
  const track = new Map<MapLine, { out: number; into: number }>()
  for (const line of lanes) track.set(line, { out: starts[rank.get(line.from)! + 1]++, into: ends[rank.get(line.to)!]++ })
  const loopGap = Math.max(BOX.gapX, ...starts.slice(1, -1).map((count, index) => 2 * BOX.turn + BOX.track * (count + ends[index + 1])))
  const left = BOX.pad + (ends[0] ? BOX.turn + BOX.track * ends[0] : 0), right = BOX.pad + (starts.at(-1)! ? BOX.turn + BOX.track * starts.at(-1)! : 0)
  const width = Math.max(96, fit, ...ids.map(id => title(id).length * BOX.char + 16)), top = BOX.pad + back.size * BOX.lane
  const endsOf = (id: string) => Math.max(zoom.lines.filter(line => line.from === id).length, zoom.lines.filter(line => line.to === id).length)
  const at = new Map<string, { x: number; y: number; height: number }>()
  let deepest = 0
  columns.forEach((column, index) => {
    let y = top
    for (const slot of column) {
      const height = slot.id === undefined ? BOX.pass : Math.max(BOX.height, (endsOf(slot.id) + 1) * BOX.step)
      at.set(slot.key, { x: index, y, height })
      y += height + BOX.gapY
    }
    deepest = Math.max(deepest, y - BOX.gapY)
  })
  const middle = (slot: string) => at.get(slot)!.y + at.get(slot)!.height / 2
  // Each line's own point on the edge it leaves and the edge it enters, in the order of where the line goes or comes from.
  const leave = new Map<MapLine, number>(), enter = new Map<MapLine, number>()
  const spread = (lines: MapLine[], end: Map<MapLine, number>, box: string, toward: (line: MapLine) => number) => {
    const { y, height } = at.get(box)!
    lines.sort((a, b) => toward(a) - toward(b)).forEach((line, index) => end.set(line, y + height * (index + 1) / (lines.length + 1)))
  }
  for (const id of ids) {
    spread(zoom.lines.filter(line => line.from === id), leave, `box:${id}`, line => back.has(line) ? -Infinity : middle(chains.get(line)![1]))
    spread(zoom.lines.filter(line => line.to === id), enter, `box:${id}`, line => back.has(line) ? -Infinity : middle(chains.get(line)!.at(-2)!))
  }
  // Each column's x once the gap is known: wide enough for the loops' tracks and for the steepest climb across a gap.
  const climb = Math.max(0, ...forward.map(line => {
    const ys = [leave.get(line)!, ...chains.get(line)!.slice(1, -1).map(middle), enter.get(line)!]
    return Math.max(...ys.slice(1).map((y, index) => Math.abs(y - ys[index])))
  }))
  const gap = Math.max(loopGap, Math.ceil(2 * BOX.land + climb / 3))
  for (const spot of at.values()) spot.x = left + spot.x * (width + gap)
  const total = { x: left + columns.length * width + (columns.length - 1) * gap + right, y: deepest + BOX.pad }
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const bend = (x2 - BOX.land - x1) / 2
    return ` C ${x1 + bend} ${y1}, ${x2 - BOX.land - bend} ${y2}, ${x2 - BOX.land} ${y2} H ${x2}`
  }
  const path = (line: MapLine) => {
    const from = at.get(`box:${line.from}`)!, to = at.get(`box:${line.to}`)!, y1 = leave.get(line)!, y2 = enter.get(line)!
    if (back.has(line)) {
      const { out: first, into: last } = track.get(line)!, y = BOX.pad + lanes.indexOf(line) * BOX.lane
      return `M ${from.x + width} ${y1} H ${from.x + width + BOX.turn + first * BOX.track} V ${y} H ${to.x - BOX.turn - last * BOX.track} V ${y2} H ${to.x}`
    }
    let d = `M ${from.x + width} ${y1}`, x = from.x + width, y = y1
    for (const pass of chains.get(line)!.slice(1, -1)) {
      const { x: start } = at.get(pass)!, mid = middle(pass)
      d += curve(x, y, start, mid) + ` H ${start + width}`
      x = start + width
      y = mid
    }
    return d + curve(x, y, to.x, y2)
  }
  // The titles as drawn may run longer than the estimate; the boxes then widen to the longest.
  useLayoutEffect(() => {
    const longest = Math.max(0, ...[...holder.current?.querySelectorAll<SVGTextElement>('text') ?? []]
      .map(text => text.getComputedTextLength?.() ?? 0))
    if (Math.ceil(longest) + 16 > width) setFit(Math.ceil(longest) + 16)
  })
  // Whether the box scrolls, after each draw and whenever the box changes size.
  const measure = () => { const box = holder.current; if (box) setScrolls(box.scrollWidth > box.clientWidth) }
  useLayoutEffect(measure)
  useEffect(() => {
    const box = holder.current
    if (!box) return
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    return () => watch.disconnect()
  }, [])
  return <div ref={holder} className="app-map-diagram-box" data-map-diagram-box=""
    {...(scrolls && { tabIndex: 0, role: 'img', 'aria-label': label, 'data-focus-stop': '' })}>
    <svg className="app-map-diagram" viewBox={`0 0 ${total.x} ${total.y}`} width={total.x} style={{ minWidth: total.x * MIN_SCALE }}
      aria-hidden="true" focusable="false" data-map-diagram="">
      <defs>{(['value', 'order'] as const).map(kind => <marker key={kind} id={`${marker}-${kind}`} viewBox="0 0 10 10" refX="10" refY="5"
        markerUnits="userSpaceOnUse" markerWidth={ARROW[kind]} markerHeight={ARROW[kind]} orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" className={`app-map-arrow-${kind}`} /></marker>)}</defs>
      {ids.map(id => <g key={id}>
        <rect x={at.get(`box:${id}`)!.x} y={at.get(`box:${id}`)!.y} width={width} height={at.get(`box:${id}`)!.height} rx="4" data-map-box={id} />
        <text x={at.get(`box:${id}`)!.x + 8} y={middle(`box:${id}`)} dominantBaseline="central">{title(id)}</text>
      </g>)}
      {zoom.lines.map(line => <path key={key(line)} d={path(line)} className={`app-map-line-${line.kind}`}
        data-map-line={line.kind} data-map-from={line.from} data-map-to={line.to} markerEnd={`url(#${marker}-${line.kind})`} />)}
    </svg>
  </div>
}

// Goal 16 (REQ-0050, decision matrix_in_app_map): an app_map whose view input is types draws the capability matrix
// (capsuleer-schemas/matrix), generated from the same schemas the image was built and checked against, so it agrees with
// the image readImage accepted. One row per capsule type, a disclosure that opens to its renderer, forms, parts, what
// each host can hold, the setting groups it has, the events it can raise, the actions it accepts (the actions the command
// bar offers for its capsules) and the abilities it can switch on (BRN-0136: its on/off settings, such as
// behaviour.spatial or the behaviour.signal_* settings), a line for each setting group, each saying whether it starts on.
// The matrix loads on first draw, in its own chunk.
export interface Ability { setting: string; on: boolean }
export interface TypeRow {
  id: string; renderer?: string; forms: string[]; parts: string[]; hosts: { name: string; accepts: string[] }[]
  groups: string[]; events: string[]; actions: string[]; abilities: Ability[]
}
interface MatrixTypes { types: { id: string; renderer?: string; forms: string[]; setting_groups?: string[]; events_raised: string[]
  actions_accepted: string[]; switchable_abilities?: { setting: string; default: unknown }[] }[] }
interface MatrixContains { types: { type: string; parts: { name: string }[]; hosts: { name: string; accepts: string[] }[] }[] }
export function typeRows(types: MatrixTypes, contains: MatrixContains): TypeRow[] {
  const held = new Map(contains.types.map(each => [each.type, each]))
  return types.types.map(each => {
    const inside = held.get(each.id)
    return { id: each.id, ...(each.renderer === undefined ? {} : { renderer: each.renderer }), forms: each.forms,
      parts: inside?.parts.map(part => part.name) ?? [], hosts: inside?.hosts.map(host => ({ name: host.name, accepts: host.accepts })) ?? [],
      groups: each.setting_groups ?? [], events: each.events_raised, actions: each.actions_accepted,
      abilities: (each.switchable_abilities ?? []).map(ability => ({ setting: ability.setting, on: ability.default === true })) }
  })
}
// A type's abilities by setting group, in the order they come: [group, the abilities in it].
export function abilityGroups(abilities: readonly Ability[]): [group: string, abilities: Ability[]][] {
  const groups = new Map<string, Ability[]>()
  for (const ability of abilities) {
    const at = ability.setting.indexOf('.')
    const group = at > 0 ? ability.setting.slice(0, at) : ''
    groups.set(group, [...groups.get(group) ?? [], ability])
  }
  return [...groups]
}
export const loadTypeRows = () => Promise.all([import('../../capsuleer-schemas/matrix/types.json'),
  import('../../capsuleer-schemas/matrix/contains.json')]).then(([types, contains]) => typeRows(types.default, contains.default))
export const fillWords = (words: string, gaps: Record<string, string>) =>
  Object.entries(gaps).reduce((text, [gap, value]) => text.replaceAll(`{${gap}}`, () => value), words)

export function MapTypes({ view, load = loadTypeRows }: { view: RendererView; load?: () => Promise<TypeRow[]> }) {
  const [rows, setRows] = useState<TypeRow[]>()
  const [failed, setFailed] = useState<string>()
  useEffect(() => {
    let live = true
    load().then(found => { if (live) setRows(found) }, (error: Error) => { if (live) setFailed(error.message) })
    return () => { live = false }
  }, [load])
  const say = useMemo(() => mapSay(view.word), [view.word])
  if (failed !== undefined) return <p role="alert" className="capsule-error">{`${view.word('cas.map.types_failed')} ${failed}`}</p>
  if (!rows) return <p role="status" className="app-map-none">{view.word('cas.map.types_loading')}</p>
  const none = view.word('cas.map.type_none')
  const line = (key: string, list: readonly string[], gaps: Record<string, string> = {}) =>
    <p className="app-map-ports">{say(key, { ...gaps, list: list.length > 0 ? list.join(', ') : none })}</p>
  // An ability's name within its group, marked when it starts on.
  const ability = (group: string, each: Ability) => {
    const name = group ? each.setting.slice(group.length + 1) : each.setting
    return each.on ? say('cas.map.type_ability_on', { name }) : name
  }
  return <ul className="app-map-types" aria-label={view.title}>{rows.map(row => <li key={row.id} data-map-type={row.id}>
    <details><summary data-focus-stop=""><code>{row.id}</code></summary>
      {line('cas.map.type_renderer', row.renderer === undefined ? [] : [row.renderer])}
      {line('cas.map.type_forms', row.forms)}
      {line('cas.map.type_parts', row.parts)}
      {row.hosts.map(host => <Fragment key={host.name}>{line('cas.map.type_host', host.accepts, { host: host.name })}</Fragment>)}
      {line('cas.map.type_groups', row.groups)}
      {line('cas.map.type_events', row.events)}
      {line('cas.map.type_actions', row.actions)}
      {row.abilities.length === 0 ? line('cas.map.type_abilities_none', [])
        : abilityGroups(row.abilities).map(([group, list]) => <p key={group} className="app-map-ports" data-map-abilities={group}>
          {say('cas.map.type_abilities', { group, list: list.map(each => ability(group, each)).join(', ') })}</p>)}
    </details></li>)}</ul>
}

// Goal 23 (REQ-0035, REQ-0050, decision map_drives): an app_map whose view input is drives draws the matrix's drives file
// (capsuleer-schemas/matrix/drives.json): each event with what raises it, the capsule types that can, the scripts it
// starts, the script types that can take it and what it carries; each op (what a step does) with what it takes and gives,
// where its other ports come from, its exits, its settings, whether it can be a script step and whether it keeps state;
// each effect with its handler, ports, approval, money and how long a request waits; and each value type that joins
// ports, with the op ports that give it and the ones that take it. Each is a closed row in its section, which opens to
// its lines. It loads in its own chunk, as the Types view does. The witnesses of a port group (the test capsules that prove
// a pairing) are evidence for the checker and are not drawn.
// BRN-0136: the matrix's dead-end report (report.json's discovery gaps) comes first, a row each for an event nothing
// listens to or an action nothing can trigger, opening to what it is and, for an event, the capsule types that raise it.
// A port's type: a value type, a type variable's name, a rule for working it out ({from}), or a list of a type variable.
type PortType = Record<string, unknown> | string
interface TypeVar { kinds?: string[]; kinds_when?: { kinds?: string[]; param?: string; values?: string[] }; unit?: string; unit_param?: string }
interface MatrixDrives {
  events: { id: string; payload: { name: string; value_type: PortType }[]; producer_types: string[]; raised_by: string[]; receivers: string[]; script_types: string[] }[]
  ops: { name: string; purpose: string; stateful: boolean; step?: boolean; exits?: string[]; exits_from?: string; params: Record<string, string>
    type_vars?: Record<string, TypeVar>; ports_from?: { source: string; direction?: string }
    ports: { direction: string; name: string; many?: boolean; only_when?: Record<string, string>; type: PortType }[] }[]
  effects: { id: string; purpose: string; handler: string; needs_approval: boolean; moves_money: boolean; request_lifetime_ms?: number
    ports: { name: string; value_type: PortType }[] }[]
  port_groups: { value_type: PortType; inputs: { op: string; port: string }[]; outputs: { op: string; port: string }[] }[]
  discovery_gaps?: { kind: string; id: string }[]
}
export interface DriveRow { id: string; purpose?: string; lines: [key: string, list: string[]][] }
export interface DriveSection { key: 'dead_ends' | 'events' | 'ops' | 'effects' | 'values'; rows: DriveRow[] }
// The kinds of dead end the report names; each has a word, and one it doesn't know says so.
const GAPS = ['event_without_receiver', 'action_without_trigger']
// A port's type in short words: its kind and what sets it apart - the names it is made of (an object's fields, a union's
// cases, a choice's values), its unit, format, target, bounds, size limits and whether it is unique or carries its best -
// then what it holds (a list's item, an optional's or interval's value, a map's values), so each detail sits by the kind it
// belongs to. A type variable says the kinds it may be (and when, if only for some settings) and its unit; a {from} type
// says the rule that works it out (core.schema.json's port type). A shape or rule it doesn't know says so rather than guess.
const NUMBER = /^-?\d+(\.\d+)?$/
// Where an op's further exits come from (exits_from), as core.schema.json's rules say; each has a word.
const EXITS_FROM = ['branch_arms']
const FROM = ['value_type', 'variable', 'inner', 'field', 'case_value', 'optional_case', 'optional_inner', 'list_result',
  'filtered_list', 'groups', 'result_type', 'state_field', 'list_item', 'optional_item', 'map_value', 'optional_map_value', 'map_keys',
  'interval_width']
export function kindWords(say: Say, type: unknown, vars: Record<string, TypeVar> = {}): string {
  if (typeof type === 'string') {
    const found = vars[type] ?? {}, when = found.kinds_when
    const kinds = found.kinds ?? []
    const head = kinds.length > 0 ? say('cas.map.drive_kind_var', { name: type, list: kinds.join(', ') })
      : when?.kinds?.length && when.param && when.values?.length ? say('cas.map.drive_kind_when', { name: type, list: when.kinds.join(', '),
        param: when.param, values: when.values.join(', ') })
      : say('cas.map.drive_kind_any', { name: type })
    const unit = found.unit ? say('cas.map.drive_unit', { list: found.unit }) : found.unit_param ? say('cas.map.drive_unit_param', { param: found.unit_param }) : undefined
    return unit ? say('cas.map.drive_kind_names', { kind: head, list: unit }) : head
  }
  if (!type || typeof type !== 'object') return say('cas.map.drive_kind_unknown')
  const shape = type as Record<string, unknown>
  if (typeof shape.list_of === 'string') return say('cas.map.drive_kind_of', { kind: 'list', of: kindWords(say, shape.list_of, vars) })
  if (shape.from !== undefined && shape.kind === undefined) return typeof shape.from === 'string' && FROM.includes(shape.from)
    ? say(`cas.map.drive_from_${shape.from}`) : say('cas.map.drive_kind_unknown')
  if (typeof shape.kind !== 'string') return say('cas.map.drive_kind_unknown')
  const inner = shape.of ?? shape.item ?? shape.value
  const count = (key: string, value: unknown) => typeof value === 'number' || (typeof value === 'string' && NUMBER.test(value)) ? [say(key, { n: String(value) })] : []
  // An object names its fields with their kinds: once for all when they share one, else each its own.
  const fields = shape.fields && typeof shape.fields === 'object' ? Object.entries(shape.fields as Record<string, unknown>)
    .map(([name, field]) => [name, kindWords(say, field, vars)] as const) : []
  const each = fields.length > 1 && fields.every(([, kind]) => kind === fields[0][1])
  const names = fields.length > 0 ? (each ? [fields.map(([name]) => name).join(', '), say('cas.map.drive_each', { kind: fields[0][1] })]
    : [fields.map(([name, kind]) => say('cas.map.drive_field', { name, kind })).join(', ')])
    : shape.cases && typeof shape.cases === 'object' ? [Object.keys(shape.cases).join(', ')] : Array.isArray(shape.values) ? [shape.values.map(String).join(', ')] : []
  const details = [
    ...names,
    // A secret names its purpose, so two secret port groups (status_api, web_credential) read apart.
    ...(typeof shape.purpose === 'string' ? [shape.purpose] : []),
    ...(typeof shape.unit === 'string' ? [say('cas.map.drive_unit', { list: shape.unit })] : []),
    ...(Array.isArray(shape.units) ? [say('cas.map.drive_unit', { list: shape.units.join(', ') })] : []),
    ...(typeof shape.format === 'string' ? [say('cas.map.drive_format', { list: shape.format })] : []),
    ...(typeof shape.to === 'string' ? [say('cas.map.drive_to', { list: shape.to })] : []),
    ...count('cas.map.drive_min', shape.min), ...count('cas.map.drive_max', shape.max),
    ...count('cas.map.drive_min_ms', shape.min_ms), ...count('cas.map.drive_max_ms', shape.max_ms),
    ...count('cas.map.drive_max_bytes', shape.max_bytes), ...count('cas.map.drive_min_items', shape.min_items),
    ...count('cas.map.drive_max_items', shape.max_items), ...count('cas.map.drive_max_entries', shape.max_entries),
    ...(shape.unique === true ? [say('cas.map.drive_unique')] : []), ...(shape.with_best === true ? [say('cas.map.drive_with_best')] : []),
  ]
  const head = details.length > 0 ? say('cas.map.drive_kind_names', { kind: shape.kind, list: details.join('; ') }) : shape.kind
  return inner !== undefined ? say('cas.map.drive_kind_of', { kind: head, of: kindWords(say, inner, vars) }) : head
}
// A wait in the largest whole unit it fills: hours, minutes, seconds, else milliseconds.
function waitWords(say: Say, ms: number): string {
  for (const [unit, size] of [['hours', 3600000], ['minutes', 60000], ['seconds', 1000]] as const)
    if (ms >= size && ms % size === 0) return say(`cas.map.drive_${unit}`, { n: String(ms / size) })
  return say('cas.map.drive_ms', { n: String(ms) })
}
export function driveSections(drives: MatrixDrives, say: Say): DriveSection[] {
  const yes = (on: boolean | undefined) => [say(on ? 'cas.map.drive_yes' : 'cas.map.drive_no')]
  // A port that exists only for some settings says which, so two ports of one name read as alternatives.
  const port = (name: string, type: unknown, many = false, vars: Record<string, TypeVar> = {}, only?: Record<string, string>) => {
    const said = say(many ? 'cas.map.drive_port_many' : 'cas.map.drive_port', { name, kind: kindWords(say, type, vars) })
    return only && Object.keys(only).length > 0 ? say('cas.map.drive_only_when', { port: said,
      list: Object.entries(only).map(([setting, value]) => say('cas.map.drive_is', { setting, value })).join(', ') }) : said
  }
  const ends = (list: { op: string; port: string }[]) => [...new Set(list.map(end => `${end.op}.${end.port}`))]
  const source = (from: { source: string; direction?: string } | undefined) => from === undefined ? []
    : [from.direction === undefined ? from.source : say('cas.map.drive_source', { source: from.source,
      direction: say(from.direction === 'in' ? 'cas.map.drive_inputs' : 'cas.map.drive_outputs') })]
  const raisers = new Map(drives.events.map(event => [event.id, event.producer_types]))
  return [
    { key: 'dead_ends', rows: (drives.discovery_gaps ?? []).map(gap => ({ id: gap.id, lines: [
      ['cas.map.drive_gap', [say(GAPS.includes(gap.kind) ? `cas.map.drive_gap_${gap.kind}` : 'cas.map.drive_gap_unknown')]],
      ...(gap.kind === 'event_without_receiver' ? [['cas.map.drive_producers', raisers.get(gap.id) ?? []] as [string, string[]]] : [])] })) },
    { key: 'events', rows: drives.events.map(event => ({ id: event.id, lines: [['cas.map.drive_raised_by', event.raised_by],
      ['cas.map.drive_producers', event.producer_types], ['cas.map.drive_receivers', event.receivers],
      ['cas.map.drive_script_types', event.script_types], ['cas.map.drive_payload', event.payload.map(each => port(each.name, each.value_type))]] })) },
    { key: 'ops', rows: drives.ops.map(op => ({ id: op.name, purpose: op.purpose, lines: [
      ['cas.map.drive_takes', op.ports.filter(each => each.direction === 'in').map(each => port(each.name, each.type, each.many, op.type_vars, each.only_when))],
      ['cas.map.drive_gives', op.ports.filter(each => each.direction === 'out').map(each => port(each.name, each.type, each.many, op.type_vars, each.only_when))],
      ...(op.ports_from ? [['cas.map.drive_ports_from', source(op.ports_from)] as [string, string[]]] : []),
      // Listed exits, then the ones a setting adds (branch's cases or ranges); an unknown source is refused, not guessed.
      ...(op.exits || op.exits_from ? [['cas.map.drive_exits', [...(op.exits ?? []), ...(op.exits_from === undefined ? []
        : [say(EXITS_FROM.includes(op.exits_from) ? `cas.map.drive_exits_from_${op.exits_from}` : 'cas.map.drive_exits_unknown')])]] as [string, string[]]] : []),
      ['cas.map.drive_params', Object.keys(op.params)], ['cas.map.drive_step', yes(op.step)], ['cas.map.drive_stateful', yes(op.stateful)]] })) },
    { key: 'effects', rows: drives.effects.map(effect => ({ id: effect.id, purpose: effect.purpose, lines: [
      ['cas.map.drive_handler', [effect.handler]], ['cas.map.drive_ports', effect.ports.map(each => port(each.name, each.value_type))],
      ['cas.map.drive_approval', yes(effect.needs_approval)], ['cas.map.drive_money', yes(effect.moves_money)],
      ...(effect.request_lifetime_ms === undefined ? [] : [['cas.map.drive_lifetime', [waitWords(say, effect.request_lifetime_ms)]] as [string, string[]]])] })) },
    { key: 'values', rows: drives.port_groups.map(group => ({ id: kindWords(say, group.value_type), lines: [
      ['cas.map.drive_from', ends(group.outputs)], ['cas.map.drive_into', ends(group.inputs)]] })) },
  ]
}
export const loadDrives = () => Promise.all([import('../../capsuleer-schemas/matrix/drives.json'), import('../../capsuleer-schemas/matrix/report.json')])
  .then(([drives, report]) => ({ ...drives.default, discovery_gaps: report.default.discovery_gaps }) as unknown as MatrixDrives)

export function MapDrives({ view, load = loadDrives }: { view: RendererView; load?: () => Promise<MatrixDrives> }) {
  const [drives, setDrives] = useState<MatrixDrives>()
  const [failed, setFailed] = useState<string>()
  const say = useMemo(() => mapSay(view.word), [view.word])
  useEffect(() => {
    let live = true
    // A file without the four lists is refused with a reason rather than drawn half or thrown inside a render.
    load().then(found => {
      if (!live) return
      const lists = found && typeof found === 'object' ? [found.events, found.ops, found.effects, found.port_groups, found.discovery_gaps ?? []] : []
      if (lists.length === 5 && lists.every(Array.isArray)) setDrives(found)
      else setFailed(view.word('cas.map.drive_shape'))
    }, (error: Error) => { if (live) setFailed(error.message) })
    return () => { live = false }
  }, [load, view.word])
  const sections = useMemo(() => drives && driveSections(drives, say), [drives, say])
  if (failed !== undefined) return <p role="alert" className="capsule-error">{`${view.word('cas.map.types_failed')} ${failed}`}</p>
  if (!sections) return <p role="status" className="app-map-none">{view.word('cas.map.types_loading')}</p>
  const none = view.word('cas.map.type_none')
  return <div className="app-map-drives">{sections.map(section => <section key={section.key} aria-label={say(`cas.map.drive_${section.key}`)}
    data-map-drives={section.key}>
    <p className="app-map-wires-title" role="heading" aria-level={3}>{say(`cas.map.drive_${section.key}`)}</p>
    {section.rows.length === 0 ? <p className="app-map-none">{none}</p>
      : <ul className="app-map-types">{section.rows.map((row, at) => <li key={`${at}:${row.id}`} data-map-drive={row.id}>
        <details><summary data-focus-stop=""><code>{row.id}</code></summary>
          {row.purpose && <p className="app-map-ports">{row.purpose}</p>}
          {row.lines.map(([key, list]) => <p key={key} className="app-map-ports">{say(key, { list: list.length > 0 ? list.join(', ') : none })}</p>)}
        </details></li>)}</ul>}
  </section>)}</div>
}

// The map's words for a key with its gaps filled. An image built before goal 23's words existed shows the key itself
// rather than failing the whole map.
export function mapSay(word: RendererView['word']): Say {
  return (key, gaps = {}) => {
    let words = key
    try { words = word(key) } catch { /* The image predates the key. */ }
    return fillWords(words, gaps)
  }
}

// The map's words for a box, from its text table; an image built before the word existed keeps the English.
export function boxTemplate(word: RendererView['word']) {
  try { const found = word('cas.map.box'); if (found.trim()) return found } catch { /* The image predates the key. */ }
  return said('cas.map.box')
}

// A box in those words, each value as layout.box gives it.
export function boxWords(words: string, box: { x: number; y: number; width: number; height: number }) {
  return words.replaceAll('{x}', () => decimal(box.x)).replaceAll('{y}', () => decimal(box.y))
    .replaceAll('{width}', () => decimal(box.width)).replaceAll('{height}', () => decimal(box.height))
}

// A use's offer and its Move up button, focusable and saying why when refused, as Restore is.
function MoveUp({ id, current, view, revision, reason, move }: {
  id: string; current: boolean; view: RendererView; revision: number; reason?: string; move: () => void
}) {
  return <> <span className="app-map-offer">{fillWords(view.word('cas.map.offer'), { revision: String(revision) })}</span>{' '}
    <button type="button" className="app-map-move-up" tabIndex={current ? 0 : -1} {...(current && { 'data-focus-stop': '' })}
      aria-disabled={reason ? true : undefined} aria-describedby={reason ? `${id}-reason` : undefined}
      onClick={() => { if (!reason) move() }}>{view.word('cas.map.move_up')}</button>
    {reason && <> <span id={`${id}-reason`} className="app-map-reason">{reason}</span></>}</>
}

// A hidden row's mark and its Restore button. A refused Restore stays focusable and says why, as a menu entry does. A
// final row (lifecycle.restorable false) has the mark and its reason, and no Restore.
function Restore({ id, current, view, reason, restore, final }: {
  id: string; current: boolean; view: RendererView; reason?: string; restore: () => void; final?: true
}) {
  if (final) return <> <span className="app-map-hidden">{view.word('cas.map.hidden')}</span>
    {' '}<span className="app-map-reason">{view.word('cas.map.final')}</span></>
  return <> <span className="app-map-hidden">{view.word('cas.map.hidden')}</span>
    <button type="button" className="app-map-restore" tabIndex={current ? 0 : -1} {...(current && { 'data-focus-stop': '' })}
      aria-disabled={reason ? true : undefined} aria-describedby={reason ? `${id}-reason` : undefined}
      onClick={() => { if (!reason) restore() }}>{view.word('action.restore.label')}</button>
    {reason && <span id={`${id}-reason`} className="app-map-reason">{reason}</span>}</>
}
