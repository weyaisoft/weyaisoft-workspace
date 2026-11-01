// trace: REQ-0030 IMP-0017
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
// trace: REQ-0033 IMP-0019
// trace: REQ-0029 IMP-0015
// trace: REQ-0034 IMP-0020
// trace: REQ-0040
// trace: REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: ARC-0015
// trace: REQ-0031 IMP-0016
// trace: TST-0014
// trace: REQ-0032 IMP-0018
import { cloneElement, Component, createContext, isValidElement, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { floatingPriorities, keepStacking, movable, MoveContext, MoveGrip, StackSurface, stackingPriority, useFloatingGeometry,
  useFloatMoves, useMoved } from './stacking'
import { hostsFor, object, opName, placement, readImage, rendererContracts, resolveProps, setting, text, type AppImage, type Contract } from './image'
import { withTargets } from './place-in'
import { DockMoveContext, useDockMoves } from './drag-move'
import { capsuleTitle } from './rename'
import { outerPart, renderers, type Renderer } from './renderers'
import { capsuleOpacity, designSheet, framelessStyle, opacitySheet, themeStyle } from './theme'
import { drawnForm, flowed } from './forms'
import { attachKeys } from './keys'
import { arrange, BarGrip, BarSlot, barSettings, FrameContext, FrameHost, frameProps, useFrame, useFrameState, type Form } from './frame'
import { HelpPanel, useHelp } from './help'
import { AboutPanel } from './about'
// trace: TST-0018
import { FoldContext, foldable, useFolds, type FoldStore } from './fold'
import { MenuLayer, useMenu } from './menu'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { floatingLabel } from './capsule-machines'
import { type StoredValueError } from './store'
import { useKeepFocus, useLiveStore } from './live-store'
import { boundSetting, SettingEditContext, useSettingEdits } from './setting-field'
import './style.css'

type Point = { x: number; y: number }
export interface CapsuleBox {
  id: string
  box: { x: number; y: number; width: number; height: number }
  centre: Point
  corners: { topLeft: Point; topRight: Point; bottomRight: Point; bottomLeft: Point }
}
declare global { interface Window { capsuleBoxes?: () => CapsuleBox[] } }

export function measureCapsules(elements: ReadonlyMap<string, HTMLElement>): CapsuleBox[] {
  return [...elements].filter(([, element]) => element.isConnected).map(([id, element]) => {
    const rect = element.getBoundingClientRect()
    const x = rect.left + window.scrollX, y = rect.top + window.scrollY
    const right = x + rect.width, bottom = y + rect.height
    return { id, box: { x, y, width: rect.width, height: rect.height },
      centre: { x: x + rect.width / 2, y: y + rect.height / 2 },
      corners: { topLeft: { x, y }, topRight: { x: right, y }, bottomRight: { x: right, y: bottom }, bottomLeft: { x, y: bottom } } }
  })
}

// failed tells the capsule's outer element whether the boundary is showing an error, so it can draw in a form the
// alert fits.
class CapsuleBoundary extends Component<{ children: ReactNode; reset: unknown; failed: (failed: boolean) => void }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: unknown) { return { error: error instanceof Error ? error : new Error(String(error)) } }
  componentDidCatch() { this.props.failed(true) }
  componentDidUpdate(previous: Readonly<{ children: ReactNode; reset: unknown }>) {
    if (previous.reset !== this.props.reset && this.state.error) { this.setState({ error: undefined }); this.props.failed(false) }
  }
  render() { return this.state.error ? <p role="alert" className="capsule-error">{this.state.error.message}</p> : this.props.children }
}

interface Scene { children: Map<string, Map<string, string[]>>; errors: Map<string, string> }
function scene(image: AppImage): Scene {
  const children: Scene['children'] = new Map(), errors = new Map<string, string>()
  const order = new Map<string, number>()
  // A loaded capsule by id: an own entry only, so a target or home naming an inherited property (constructor,
  // toString, __proto__) is a capsule that isn't loaded.
  const loaded = (id: string) => Object.hasOwn(image.capsules, id) ? image.capsules[id] : undefined
  for (const [id, capsule] of Object.entries(image.capsules)) {
    if (setting(capsule, 'placement.shown') === false) continue
    let where
    try {
      where = placement(capsule)
      if (where) {
        const target = setting(capsule, 'placement.target')
        const exists = (id: string, host: string) => { const at = loaded(id); return !!at && hostsFor(at).includes(host) }
        // A well-formed capsule-id/host target whose place is gone (a stored target that outlived the capsule or
        // host it names) isn't an error: the capsule goes home in its own order, and follows the target again once
        // a later image has that place. Its home is then checked as an explicit home is.
        const gone = target !== 'home' && target !== 'float' && target !== undefined && !exists(where.parent, where.host)
          && capsule.home !== undefined
        if (gone) where = { ...where, parent: capsule.home!.capsule, host: capsule.home!.host }
        const parent = loaded(where.parent)
        if (!parent || !hostsFor(parent).includes(where.host)) throw Error('Placement names an unknown capsule or host.')
        if ((target === 'home' || gone) && capsule.home?.revision !== parent.declaration.revision)
          throw Error('The compiled home revision does not match its capsule.')
      }
    } catch (error) {
      errors.set(id, (error as Error).message)
      // Keep a broken placement's error at its compiled home when that home still exists.
      if (capsule.home && loaded(capsule.home.capsule))
        where = { parent: capsule.home.capsule, host: capsule.home.host, order: 0 }
      else where = undefined
    }
    if (!where) continue
    order.set(id, where.order)
    const hosts = children.get(where.parent) ?? new Map<string, string[]>()
    hosts.set(where.host, [...(hosts.get(where.host) ?? []), id])
    children.set(where.parent, hosts)
  }
  for (const hosts of children.values()) for (const ids of hosts.values())
    ids.sort((a, b) => (order.get(a)! - order.get(b)!) || a.localeCompare(b, 'en'))
  return { children, errors }
}

interface ImageViewProps {
  image: AppImage; locale?: string; appId?: string; pageId?: string
  barRuntime?: BarRuntime
  // Stored values the store sent that don't fit their setting, each shown on its capsule (ticket 1596).
  storedErrors?: StoredValueError[]
  // The store the app was started against, which keeps the profile's folds (ticket 1666).
  store?: FoldStore
  registry?: Record<string, Renderer>; contracts?: Record<string, Contract>
}
const noErrors: StoredValueError[] = []
export function ImageView({ image: source, locale = 'en-GB', appId, pageId, barRuntime, storedErrors = noErrors, store, registry = renderers, contracts = rendererContracts }: ImageViewProps) {
  const elements = useRef(new Map<string, HTMLElement>())
  const roots = Object.entries(source.capsules).filter(([, c]) => c.renderer === 'app' && !c.home).map(([id]) => id).sort()
  const root = appId ?? roots[0]
  const moved = useFloatMoves(source, root, elements.current, store)
  // Where the person put capsules from their menus this session (ticket 2019) stands in for the stored placement.target,
  // as a new image, so everything redraws and re-attaches as it does for a live update.
  const image = useMemo(() => withTargets(source, moved.targets), [source, moved.targets])
  const layout = useMemo(() => scene(image), [image])
  const folds = useFolds(image, root, elements.current, store)
  // Setting fields save and reset through the store, and show a refused write on the field (ticket 1972).
  const edits = useSettingEdits(store)
  // A fold or a move the store refused shows on its capsule as a stored-value error does.
  const given = useMemo(() => folds.errors.length || moved.errors.length ? [...storedErrors, ...folds.errors, ...moved.errors] : storedErrors,
    [storedErrors, folds.errors, moved.errors])
  // A stored-value error shows on its capsule while that capsule is drawn. Every capsule the frame doesn't draw now
  // (not shown, on another page, in a folded or closed parent or a form without a body) is unmounted, so its error
  // shows on the app root instead, naming the capsule; no error is lost.
  const [drawn, setDrawn] = useState<ReadonlyMap<string, number>>(new Map())
  const dock = useDockMoves(image, locale, root, elements.current, moved.moves, drawn)
  const mark = useCallback((id: string, change: number) => setDrawn(previous => {
    const next = new Map(previous), count = (next.get(id) ?? 0) + change
    if (count > 0) next.set(id, count); else next.delete(id)
    return next
  }), [])
  const stored = useMemo(() => ({ errors: given, root, mark, undrawn: given.filter(error => error.capsule !== root && !drawn.has(error.capsule)) }),
    [given, root, mark, drawn])
  const pages = useMemo(() => [...layout.children.get(root)?.values() ?? []].flat()
    .filter(id => image.capsules[id].renderer === 'page'), [image, layout, root])
  const frame = useFrameState(root, pages, pageId, barRuntime)
  // The drawing components keep their identity while the frame state changes, so choosing a page, tab or bar
  // redraws in place instead of remounting the tree and losing focus.
  const Draw = useMemo(() => drawing(image, layout, locale, registry, contracts, elements.current),
    [image, layout, locale, registry, contracts])
  useLayoutEffect(() => {
    const element = elements.current.get(root)
    if (element) return keepStacking(image, element, elements.current)
  }, [image, root, Draw])
  useEffect(() => {
    const measure = () => measureCapsules(elements.current)
    window.capsuleBoxes = measure
    const detach = attachKeys(image, elements.current, root)
    return () => { detach(); if (window.capsuleBoxes === measure) delete window.capsuleBoxes }
  }, [image, root, locale, pageId, registry, contracts])
  // The theme's tokens are custom properties on the app root, which every capsule's style reads.
  const theme = useMemo(() => { try { return { style: themeStyle(image.theme) } } catch (error) { return { error: (error as Error).message } } },
    [image.theme])
  const help = useHelp(image, root, elements.current)
  const menu = useMenu(image, root, elements.current)
  if (!root || !roots.includes(root)) return <p role="alert">The image has no matching app capsule.</p>
  if (theme.error) return <p role="alert">{theme.error}</p>
  if (setting(image.capsules[root], 'placement.shown') === false)
    return given.length ? <>{given.map((error, index) => <p key={index} role="alert">{`${error.capsule}: ${error.message}`}</p>)}</> : null
  // The Help panel and the right-click menu are the app root's siblings, outside every capsule, so the keymap leaves
  // their keys to them.
  return <FrameContext.Provider value={frame}><FoldContext.Provider value={folds}><MoveContext.Provider value={moved.moves}>
    <StoredContext.Provider value={stored}><SettingEditContext.Provider value={edits}><DockMoveContext.Provider value={dock}>
    <Draw id={root} ancestors={[]} style={theme.style} />
    {menu.open && <MenuLayer key={menu.open.serial} image={image} locale={locale} open={menu.open} style={theme.style}
      elements={elements.current} close={menu.close} />}
    {help.shown && <HelpPanel image={image} locale={locale} capsule={help.shown} style={theme.style} close={help.close} />}
    <AboutPanel image={image} locale={locale} root={root} elements={elements.current} style={theme.style} />
  </DockMoveContext.Provider></SettingEditContext.Provider></StoredContext.Provider></MoveContext.Provider></FoldContext.Provider></FrameContext.Provider>
}

// The stored-value errors and which capsules are drawn. A context, so errors moving to the root as capsules mount and
// unmount redraw in place rather than rebuilding the drawing components.
const StoredContext = createContext<{ errors: StoredValueError[]; root?: string; mark: (id: string, change: number) => void; undrawn: StoredValueError[] }>(
  { errors: [], mark: () => {}, undrawn: [] })

// The move grip's name (ticket 1901), from the image's text table.
const MOVE_KEY = 'cas.app.move'

// Where a host's children actually landed, read from the browser's own layout: the row each cell was drawn in, and the
// host's column count. A host can lay its children out in a column grid, an auto-fit grid of columns, a bar's row or
// column, a wrapping toolbar or filters row, an inline run's text or the app frame's main area, and the same host can
// change between them with the width. Every gap_before and gap_after override is worked out from these rows, so a side
// always moves the distance to its neighbour in the direction that neighbour was drawn (ticket 2178, review round 2).
interface HostRows { columns: number; row: ReadonlyMap<string, number> }
// Before the first measurement the host is read as a column of one cell per child, the grid it drew with until now.
const columnRows: HostRows = { columns: 1, row: new Map() }

function SpacingHost({ host, gap, structure, children }: { host: string; gap: number; structure: string;
  children: (rows: HostRows) => ReactNode }) {
  const element = useRef<HTMLDivElement>(null), [layout, setLayout] = useState(columnRows)
  const seen = useRef(new Set<string>()), drawn = useRef(''), drawnWidth = useRef(-1)
  useLayoutEffect(() => {
    const measure = () => {
      const style = getComputedStyle(element.current!)
      const tracks = style.display === 'grid' ? style.gridTemplateColumns.split(/\s+/).filter(track => Number.parseFloat(track) > 0) : []
      const row = new Map<string, number>()
      let index = -1, left: number | undefined
      for (const cell of [...element.current!.children]) {
        const capsule = (cell.matches('[data-capsule-id]') ? cell : cell.querySelector('[data-capsule-id]')) as HTMLElement | null
        // A floating child holds no place in its host, and a hidden one has no box.
        if (!capsule || capsule.dataset.floating === 'true') continue
        const at = cell.classList.contains('capsule-flow') ? cell : capsule, box = at.getBoundingClientRect()
        if (!box.width && !box.height) continue
        // A cell that doesn't start further right than the one before it begins the next row: a wrap returns to the
        // row's left edge, and a column of cells all share a left. The margin already applied is taken off, so rows read
        // as the host lays them out without the overrides (a side moves its cell, never the reading direction).
        const start = box.left - (Number.parseFloat(getComputedStyle(at).marginInlineStart) || 0)
        if (left === undefined || !(start > left + 0.5)) index++
        left = start
        row.set(capsule.dataset.capsuleId!, index)
      }
      const columns = Math.max(1, tracks.length)
      // A side's own space can carry its cell onto the next row, which moves that side back across; never go back to rows
      // this host has already drawn at its current width, so a cell at a wrap boundary settles instead of flipping
      // between two. A new width is a new layout and reads afresh.
      const width = Math.round(element.current!.getBoundingClientRect().width)
      if (drawnWidth.current !== width) { drawnWidth.current = width; seen.current = new Set() }
      const key = `${width}|${[...row].map(([id, at]) => `${id}:${at}`).join()}`
      if (seen.current.has(key)) return
      seen.current.add(key)
      setLayout(old => old.columns === columns && old.row.size === row.size &&
        [...row].every(([id, at]) => old.row.get(id) === at) ? old : { columns, row })
    }
    // A different set of children or gap is a new layout; the same ones keep what has already been read at this width.
    if (drawn.current !== `${gap}|${structure}`) { drawn.current = `${gap}|${structure}`; seen.current = new Set() }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element.current!)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [gap, structure, children])
  return <div ref={element} className={`capsule-host host-${host}`} data-host={host}
    data-spacing-columns={layout.columns > 1 ? layout.columns : undefined} style={{ gap }}>{children(layout)}</div>
}

function drawing(image: AppImage, layout: Scene, locale: string, registry: Record<string, Renderer>,
  contracts: Record<string, Contract>, elements: Map<string, HTMLElement>) {
  const floatRanks = floatingPriorities(image)
  function Content({ id, ancestors, form, problem }: { id: string; ancestors: string[]; form: Form; problem?: string }) {
    const frame = useFrame(), folds = useContext(FoldContext), stored = useContext(StoredContext)
    const capsule = image.capsules[id]
    if (ancestors.includes(id)) throw Error('Placement contains a cycle.')
    if (layout.errors.has(id)) throw Error(layout.errors.get(id))
    if (problem) throw Error(problem)
    const RendererComponent = registry[capsule.renderer], contract = contracts[capsule.renderer]
    if (!Object.hasOwn(registry, capsule.renderer) || !RendererComponent || !contract)
      throw Error(`Unknown renderer: ${capsule.renderer}.`)
    if (!object(capsule.settings) || !object(capsule.declaration.type)) throw Error('The compiled capsule fields have not arrived.')
    const title = capsuleTitle(image, locale, id)
    const content = capsule.declaration.content
    if (content !== undefined && !object(content)) throw Error('Renderer content must be an object.')
    const inputs = resolveProps(capsule.renderer, contract, content && Object.hasOwn(content, 'props') ? content.props : {})
    if (!Array.isArray(capsule.ports)) throw Error('The compiled ports have not arrived.')
    if (capsule.renderer === 'bar') barSettings(capsule, frame.phone)
    // A bad binding throws here, inside this capsule's boundary (ticket 1877).
    const bound = capsule.renderer === 'setting_field' ? boundSetting(image, capsule, locale, stored.errors) : undefined
    const hosts: Record<string, ReactNode> = {}
    for (const [host, ids] of layout.children.get(id) ?? []) {
      const entries = arrange(image, id, form, ids, frame)
      if (entries.some(child => child.id === id || ancestors.includes(child.id))) throw Error('Placement contains a cycle.')
      const gap = Number(setting(capsule, 'layout.child_gap') ?? 16)
      const floats = (child: string) => setting(image.capsules[child], 'placement.target') === 'float' || !!frame.machines?.floating(child)
      // Floats hold no place, and the app's bar slots keep their own edge spacing. Use the arranged (visible) order.
      const placed = entries.filter(child => !floats(child.id) && child.form !== 'hidden' &&
        !(capsule.renderer === 'app' && image.capsules[child.id].renderer === 'bar'))
      const side = (child: string | undefined, key: string) => child === undefined ? -1 : Number(setting(image.capsules[child], key) ?? -1)
      const inline = (child: typeof entries[number] | undefined) => {
        try { return child !== undefined && drawnForm(image.capsules[child.id], child.form) === 'inline' } catch { return false }
      }
      const drawHost = (rows: HostRows, framed = false) => {
        const spaces = new Map<string, CSSProperties>()
        const margins = (before: number, after: number, previousAfter: number, nextBefore: number, hasPrevious: boolean, hasNext: boolean) => ({
          start: before < 0 ? undefined : hasPrevious && previousAfter >= 0 ? 0 : before - (hasPrevious ? gap : 0),
          end: after < 0 ? undefined : Math.max(after, nextBefore) - (hasNext ? gap : 0),
        })
        // An inline run occupies one cell, just as flowed groups it below. Its internal gaps stay in text flow.
        const cells: typeof placed[] = []
        for (const child of placed) {
          const previous = cells.at(-1)
          if (inline(child) && previous && inline(previous[0])) previous.push(child)
          else cells.push([child])
        }
        const cellSide = (index: number, key: string) => inline(cells[index]?.[0]) ? -1 : side(cells[index]?.[0].id, key)
        // The rows the host drew, as runs of neighbouring cells. A cell measured in a row of its own takes the space
        // above it; a cell beside others takes the space across its row, and the row's outer sides space whole rows.
        const cellSpaces = new Map<string, CSSProperties>(), flowSpaces = new Map<string, CSSProperties>()
        // A cell the measurement never saw (it had no box yet) keeps a row of its own.
        const rowOf = (index: number) => rows.row.get(cells[index][0].id) ?? 1e6 + index
        const runs: { start: number; end: number }[] = []
        for (let index = 0; index < cells.length; index++) {
          const run = runs.at(-1)
          if (run && rowOf(run.start) === rowOf(index)) run.end = index
          else runs.push({ start: index, end: index })
        }
        for (const { start, end } of runs) {
          // Facing explicit sides share the larger request, rather than adding gaps.
          const between = margins(cellSide(start, 'layout.gap_before'), cellSide(end, 'layout.gap_after'),
            cellSide(start - 1, 'layout.gap_after'), cellSide(end + 1, 'layout.gap_before'),
            start > 0, end < cells.length - 1)
          // A row with other cells in it puts its outer sides inside the host along the row, where its neighbours on
          // that side are; a row of one cell puts them above and below, as a column does.
          const blockStart = start === 0 && end > start ? undefined : between.start
          const blockEnd = end === cells.length - 1 && end > start ? undefined : between.end
          for (let index = start; index <= end; index++) {
            const lead = index > start || (start === 0 && end > start) ? cellSide(index, 'layout.gap_before') : -1
            const trail = index < end || (end === cells.length - 1 && end > start) ? cellSide(index, 'layout.gap_after') : -1
            const across = margins(lead, trail, index > start ? cellSide(index - 1, 'layout.gap_after') : -1,
              index < end ? cellSide(index + 1, 'layout.gap_before') : -1, index > start, index < end)
            const style = { marginInlineStart: across.start, marginInlineEnd: across.end,
              marginBlockStart: blockStart, marginBlockEnd: blockEnd }
            if (inline(cells[index][0])) flowSpaces.set(cells[index][0].id, style)
            else cellSpaces.set(cells[index][0].id, style)
          }
        }
        placed.forEach((child, index) => {
          const flow = inline(child), previous = placed[index - 1], next = placed[index + 1]
          if (!flow) { const style = cellSpaces.get(child.id); if (style) spaces.set(child.id, style); return }
          // Inline children flow in their run's text, where the host's gap doesn't reach, so the run draws it itself.
          const hasPrevious = inline(previous), hasNext = inline(next)
          const before = side(child.id, 'layout.gap_before'), after = side(child.id, 'layout.gap_after')
          const previousAfter = hasPrevious ? side(previous.id, 'layout.gap_after') : -1
          const nextBefore = hasNext ? side(next.id, 'layout.gap_before') : -1
          const { start, end } = margins(before, after, previousAfter, nextBefore, hasPrevious, hasNext)
          spaces.set(child.id, { marginInlineStart: hasPrevious ? gap + (start ?? 0) : start, marginInlineEnd: end })
        })
        const draw = (child: string, childForm: Form) => image.capsules[child].renderer === 'bar'
          ? <BarSlot key={child} image={image} id={child} form={childForm}
            showError={!!frame.machines?.errorFor(child) || stored.errors.some(error => error.capsule === child)}
            label={capsuleTitle(image, locale, child)}>
            <Draw id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} /></BarSlot>
          : <Draw key={child} id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} style={spaces.get(child)} />
        // An app host with bars stays a frame while they float or dock (FrameHost draws a floating bar in its main
        // area), so floating or docking the last bar doesn't remount the page and lose its state and focus.
        return framed
          ? <FrameHost image={image} host={host} ids={ids} entries={entries} draw={draw} />
          : flowed(image.capsules, entries, child => draw(child.id, child.form), floats).map(node => {
            if (!isValidElement<{ className?: string; children?: ReactNode[]; style?: CSSProperties }>(node) || node.props.className !== 'capsule-flow') return node
            const first = node.props.children?.find(child => isValidElement<{ id: string }>(child) && !floats(child.props.id))
            const style = isValidElement<{ id: string }>(first) ? flowSpaces.get(first.props.id) : undefined
            return style ? cloneElement(node, { style }) : node
          })
      }
      hosts[host] = capsule.renderer === 'app' && ids.some(child => image.capsules[child].renderer === 'bar')
        ? drawHost(columnRows, true) : <SpacingHost host={host} gap={gap} structure={entries.map(child => child.id).join()}>
          {rows => drawHost(rows)}</SpacingHost>
    }
    const design = designSheet(id, setting(capsule, 'design.parts'), image.theme,
      { part: outerPart(capsule.renderer, form), opacity: capsuleOpacity(capsule) })
    return <>{design && <style>{design}</style>}
      <RendererComponent title={title} inputs={inputs} hosts={hosts} form={form}
        readSetting={name => setting(capsule, name)} word={key => text(image, locale, key)}
        op={opName(capsule)} ports={capsule.ports} binding={capsule.family?.binding} setting={bound}
        part={name => ({ 'data-part': name, 'data-part-of': id })}
        folded={folds.folded(id)} fold={foldable(capsule) ? () => folds.toggle(id) : undefined} /></>
  }
  function Draw({ id, ancestors, parent, form = 'full', style }: { id: string; ancestors: string[]; parent?: string; form?: Form; style?: CSSProperties }) {
    const frame = useFrame(), context = useContext(StoredContext), { mark } = context
    const capsule = image.capsules[id]
    const [failed, setFailed] = useState(false)
    useEffect(() => { frame.machines?.draw?.(id) }, [id, frame.machines?.draw])
    const runtimeError = frame.machines?.errorFor(id)
    const popOut = usePopOutGestures(id, capsule, frame.machines)
    const floating = frame.machines?.floating(id)
    const floats = floating || setting(capsule, 'placement.target') === 'float'
    const floatStyle = useFloatingGeometry(!!floats, capsule, frame.root, elements, useMoved(id))
    useEffect(() => { mark(id, 1); return () => mark(id, -1) }, [id, mark])
    const stored = [...context.errors.filter(error => error.capsule === id).map(error => error.message),
      ...(id === context.root ? context.undrawn.map(error => `${error.capsule}: ${error.message}`) : [])]
    const alerted = failed || !!runtimeError || stored.length > 0
    // A capsule showing its error draws in full, whatever its form, so no small form clips or hides the alert: a bar
    // closed to a rail, strip or nothing takes its full size so the alert can be read.
    const frameForm: Form = alerted && (form === 'rail' || form === 'strip' || form === 'hidden') ? 'full' : form
    let extra: HTMLAttributes<HTMLElement> = {}, shape: Form = form, problem: string | undefined
    try { extra = frameProps(image, id, frameForm, parent, frame) } catch { /* Content reports the bad setting in place. */ }
    if (alerted && extra.style?.height !== undefined) extra = { ...extra, style: { ...extra.style, height: undefined } }
    // A bad placement.display draws the capsule in full, with the error inside its own boundary.
    try { shape = drawnForm(capsule, form) } catch (error) { problem = (error as Error).message }
    let title: string | undefined
    try { title = capsuleTitle(image, locale, id) } catch { /* Content reports a missing title inside its boundary. */ }
    if (alerted) shape = 'full'
    const opacity = capsuleOpacity(capsule)
    const opacityRule = opacitySheet(id, opacity)
    // Neutral priorities (off, or layer 1 without on_top) preserve the existing order without a stacking
    // context that would trap children beneath the frame's floating bars.
    const priority = floats ? floatRanks.get(id)! : stackingPriority(capsule), zIndex = priority > 1 ? priority : undefined
    useLayoutEffect(() => { elements.get(id)?.dispatchEvent(new Event('capsule-stack-change', { bubbles: true })) }, [id, floats, priority])
    const surface = <section data-capsule-id={id} data-renderer={capsule.renderer} data-form={shape}
      data-floating={floats ? 'true' : undefined}
      data-frameless={setting(capsule, 'appearance.frameless') === true ? 'true' : undefined}
      data-part={outerPart(capsule.renderer, shape)} data-part-of={id} tabIndex={0}
      aria-label={floating ? `${title ?? ''} (${floatingLabel})` : title} data-pop-out={frame.machines?.popOut(id)} {...extra}
      style={{ ...style, ...extra.style, ...framelessStyle(capsule),
        ...(Number(setting(capsule, 'layout.padding') ?? -1) >= 0 ? { padding: Number(setting(capsule, 'layout.padding')) } : {}),
        ...(zIndex !== undefined ? { position: 'relative', zIndex } : {}), ...floatStyle,
        '--child-gap': `${setting(capsule, 'layout.child_gap') ?? 16}px`, '--capsule-opacity': opacity } as CSSProperties}
      {...popOut}
      onClick={event => { popOut.onClick?.(event); if (!event.defaultPrevented) extra.onClick?.(event) }}
      onKeyDown={event => {
        if (event.defaultPrevented) return
        popOut.onKeyDown?.(event)
        extra.onKeyDown?.(event)
        if (popOut.onKeyDown && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
      }}
      ref={element => { if (element) elements.set(id, element); else elements.delete(id) }}>
      {opacityRule && <style>{opacityRule}</style>}
      {id === frame.root && frame.machines?.error && <p role="alert" className="capsule-error">{frame.machines.error}</p>}
      <CapsuleBoundary key={locale} reset={capsule} failed={setFailed}>
        <Content id={id} ancestors={ancestors} form={shape} problem={problem} />
        {runtimeError && <p role="alert" className="capsule-error">{runtimeError}</p>}
        {floating && <span data-pop-out-marker="" className="pop-out-marker" aria-hidden="true">↗ {floatingLabel}</span>}
        {capsule.renderer === 'bar' && <BarGrip id={id} capsule={capsule} />}
      </CapsuleBoundary>
      {/* Outside the boundary, so a capsule whose content fails can still be moved. */}
      {(!floats || movable(capsule)) && <MoveGrip id={id} docked={!floats}
        label={image.text[locale]?.[MOVE_KEY]?.text ?? 'Move'} />}
      {/* Outside the boundary, so a capsule whose content fails still shows its stored-value errors. */}
      {stored.map((message, index) => <p key={index} role="alert" className="capsule-error">{message}</p>)}
    </section>
    // Keep the native subtree stable when a machine starts, floats or docks. Neutral wrappers have no boxes.
    return id === frame.root ? surface : <StackSurface id={id}>{surface}</StackSurface>
  }
  return Draw
}

// A held pointer is one long press, without the click on release also becoming a press. Child capsules and native
// controls own their gestures. Keymaps run first (keys.ts, capture phase); consumed events never reach a machine.
function usePopOutGestures(id: string, capsule: Parameters<typeof setting>[0], machines?: BarRuntime): HTMLAttributes<HTMLElement> {
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; detach: () => void; pointer: number }>()
  const suppressClick = useRef(false)
  const cancel = () => {
    if (hold.current) { clearTimeout(hold.current.timer); hold.current.detach() }
    hold.current = undefined
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => { cancel(); window.removeEventListener('blur', cancel) }
  }, [id, capsule, machines?.ready])
  if (!machines?.hasPopOut(id) || machines.errorFor(id, 'pop_out')) return {}
  const owns = (event: { target: EventTarget; currentTarget: HTMLElement }) => event.target instanceof Element &&
    event.target.closest('[data-capsule-id]') === event.currentTarget &&
    !event.target.closest('button, input, select, textarea, a[href], [contenteditable], [data-bar-grip]')
  return {
    onPointerDown(event) {
      cancel(); suppressClick.current = false
      if (event.defaultPrevented || event.button !== 0 || !owns(event)) return
      const ms = setting(capsule, 'interaction.long_press_ms')
      if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return
      const element = event.currentTarget
      // A keymap's long-press dispatch takes precedence over this generic mechanic, just as its click does.
      const consumed = () => { cancel(); element.removeEventListener('capsule-dispatch', consumed) }
      element.addEventListener('capsule-dispatch', consumed, { once: true })
      hold.current = { pointer: event.pointerId,
        detach: () => element.removeEventListener('capsule-dispatch', consumed), timer: setTimeout(() => {
        cancel()
        if (!element.isConnected) return
        suppressClick.current = true
        machines.longPress(id)
      }, ms) }
    },
    onPointerMove(event) {
      // As in keys.ts, jitter stays a hold; leaving the capsule or the browser's pan cancellation ends it.
      if (hold.current && (event.pointerId !== hold.current.pointer || !owns(event))) cancel()
    },
    onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel, onLostPointerCapture: cancel,
    onClick(event) {
      if (!owns(event)) return
      if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); return }
      if (!event.defaultPrevented) machines.press(id)
    },
    onKeyDown(event) {
      if (!event.defaultPrevented && event.target === event.currentTarget && !event.repeat && (event.key === 'Enter' || event.key === ' '))
        machines.press(id)
    },
  }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 ARC-0015 IMP-0014 TST-0012
const defaultImage = new URL('../cas-image.json', import.meta.url).href
export function App() {
  const query = useMemo(() => new URLSearchParams(window.location.search), [])
  // compiled is the image as the store emitted it, which the runtime opens; image has the stored values in its layers.
  const [loaded, setLoaded] = useState<{ image?: AppImage; compiled?: AppImage; errors?: StoredValueError[]; store?: FoldStore; error?: string }>({})
  // With ?store=, the image, its stored values and the profile's person state come from the store and follow its
  // world_revision live (src/live-store.ts, tickets 1596, 1666 and 1741); a refused address or a failed first read shows
  // its error in place of the frame, and the static image is never drawn instead.
  const live = useLiveStore(query)
  const view = live.active ? { ...live.view, error: live.error } : loaded
  const locale = query.get('locale') ?? 'en-GB'
  const barRuntime = useBarRuntime(view.image, locale, view.compiled)
  // Once installed, the frame stays up while a live update's new image opens its session.
  const installed = useRef(false)
  if (barRuntime.ready) installed.current = true
  useKeepFocus(view.image)
  useEffect(() => {
    if (live.active) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(query.get('image') ?? defaultImage, { signal: controller.signal })
        if (!response.ok) throw Error(`Cannot load app image: HTTP ${response.status}.`)
        const image = await readImage(await response.json())
        if (!controller.signal.aborted) setLoaded({ image })
      } catch (error) { if (!controller.signal.aborted) setLoaded({ error: (error as Error).message }) }
    }
    void load()
    return () => controller.abort()
  }, [query, live.active])
  if (view.error) return <p role="alert">{view.error}</p>
  // Install the session before exposing interactive controls. A failed load still draws the frame and its error.
  if (!installed.current) return null
  return view.image ? <>
    {live.problem && <p role="alert" className="capsule-error live-problem">{live.problem}</p>}
    {live.offline && <p role="status" className="live-status">The store's live updates are disconnected; reconnecting.</p>}
    <ImageView image={view.image} locale={locale} barRuntime={barRuntime} storedErrors={view.errors} store={view.store}
      appId={query.get('app') ?? undefined} pageId={query.get('page') ?? undefined} />
  </> : null
}
