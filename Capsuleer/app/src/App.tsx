// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0017 IMP-0025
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
// trace: REQ-0035 ARC-0016 IMP-0021
import { Component, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { floatingPriorities, keepStacking, movable, MoveContext, MoveGrip, ResizeGrip, StackSurface, stackingPriority, useFloatingGeometry,
  useFloatMoves, useMoved } from './stacking'
import { givenImage, hostsFor, keepsHome, numberSetting, object, opName, placement, readImage, refusedEntriesOf, resolve, rendererContracts, resolveProps, setting, text, type AppImage, type Capsule, type Contract, type Placement } from './image'
import { layoutLocked, shellsOf, withTargets } from './place-in'
import { DockMoveContext, useDockMoves } from './drag-move'
import { capsuleTitle } from './rename'
import { outerPart, renderers, type Renderer } from './renderers'
import { mapRows, type MapRow } from './app-map'
import { activeTheme, capsuleOpacity, capsuleShape, themeShape, designSheet, framelessStyle, opacitySheet, ruleEdges, themeStyle, useColourScheme, useReducedMotion, useThemeClock } from './theme'
import { collapseSequence, drawnForm, flowed } from './forms'
import { attachKeys } from './keys'
import { arrange, BarGrip, BarSlot, barSettings, FrameContext, FrameHost, frameProps, portInput, useFrame, useFrameState, type Form, type Frame } from './frame'
import { useDialog, type DialogAsk } from './dialog'
import { OpenDialog } from './dialog-screens'
// trace: TST-0018
import { FoldContext, foldable, useFolds, type Folds, type FoldStore } from './fold'
import { MenuLayer, useMenu } from './menu'
import { LayoutContext, useLayouts } from './layouts'
import { useBarRuntime, type BarRuntime } from './bar-runtime'
import { floatingLabel } from './capsule-machines'
import { useBarSizes } from './bar-size'
import { useLayoutBoxes } from './spatial'
import { useSignals, type Status } from './signals'
import { useLiveHistory } from './live-history'
import { capsuleState, isEmpty, StoreStateContext, useOverdue, type CapsuleState, type StoreState } from './capsule-state'
import { countBadge, drawsOutputs, statusLine } from './status-line'
import { boundProgram, contentValues, readsPorts } from './content'
import { fittedImage, storedValues, withStoredValues, type StoredValue, type StoredValueError } from './store'
import { RedrawContext, useRedraw, withBanner } from './redraw'
import { BranchContext, branchLabel, type BranchView } from './branches'
import { useKeepFocus, useLiveStore } from './live-store'
import { boundSetting, SettingAnnouncer, SettingEditContext, useSettingEdits } from './setting-field'
import { CommandLineContext, commandPreview, useCommandLines } from './command'
import { acting } from './interact'
import { HistoryContext, useHistoryMemory } from './history'
import { appHref, appTiles, openingApp } from './launcher'
import './fonts.css'
import './style.css'
import './workbench.css'
import { MachineTrace } from './machine-trace'
import { LiveRuns } from './live-runs'
import { useEffectHandlers } from './effect-handlers'
import { useLocate } from './locate'
import { limitHeading } from './platform-limits'
import type { RequestsView } from './requests'
import { sizeStyle } from './sizes'
import { failure, said, word } from './words'

// Whether a capsule's layout.child_gap comes from a layer above the catalogue's default, which a left-out entry is filled
// from (image.ts), so a look can keep its own gap for a capsule that sets none.
const ownGap = (capsule: Capsule) => {
  const entry = capsule.settings?.['layout.child_gap']
  if (!entry || entry.policy === 'off') return false
  const { value, layer } = resolve(entry, undefined)
  return value !== undefined && layer !== 'catalogue_default'
}

type Point = { x: number; y: number }
export interface CapsuleBox {
  id: string
  box: { x: number; y: number; width: number; height: number }
  centre: Point
  corners: { topLeft: Point; topRight: Point; bottomRight: Point; bottomLeft: Point }
}
declare global { interface Window { capsuleBoxes?: () => CapsuleBox[]; capsuleImage?: () => AppImage
  capsuleSnapshot?: () => { image: AppImage; values: StoredValue[]; profile: string } } }

// In document order, so the same drawing always lists the same way, however its elements registered (ticket 2451): a
// capsule that remounts re-registers at the map's end, which used to move it in the list.
export function measureCapsules(elements: ReadonlyMap<string, HTMLElement>): CapsuleBox[] {
  return [...elements].filter(([, element]) => element.isConnected).sort(([, a], [, b]) =>
    a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1).map(([id, element]) => measureCapsule(id, element))
}

// One capsule's box in page pixels, from the top left of the page: the box map's measure for each of its entries.
export function measureCapsule(id: string, element: HTMLElement): CapsuleBox {
  const rect = element.getBoundingClientRect()
  const x = rect.left + window.scrollX, y = rect.top + window.scrollY
  const right = x + rect.width, bottom = y + rect.height
  return { id, box: { x, y, width: rect.width, height: rect.height },
    centre: { x: x + rect.width / 2, y: y + rect.height / 2 },
    corners: { topLeft: { x, y }, topRight: { x: right, y }, bottomRight: { x: right, y: bottom }, bottomLeft: { x, y: bottom } } }
}

// The box map for the app map (goal 14: the map and agents use the same coordinates): a drawn capsule's box by the
// box map's own measure, read live as window.capsuleBoxes is.
export type BoxOf = (id: string) => CapsuleBox['box'] | undefined
const boxOf = (elements: ReadonlyMap<string, HTMLElement>): BoxOf => id => {
  const element = elements.get(id)
  return element?.isConnected ? measureCapsule(id, element).box : undefined
}

// A boundary tries again when its reset prop changes. The image is redrawn in place (drawing), so the update that
// brings a new reset can also be the one that fails: the error is cleared before that render, never after it, and an
// error the new reset's own render throws stays shown.
interface Tried { error?: Error; reset: unknown }
const untried = Symbol('untried')
const retried = (props: { reset: unknown }, state: Tried) => props.reset === state.reset ? null : { reset: props.reset, error: undefined }
const caught = (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) })

// failed tells the capsule's outer element whether the boundary is showing an error, so it can draw in a form the
// alert fits. Below the alert it draws its after prop, the capsule's children (goal 6), in a boundary of their own, so
// a child that can't draw there takes nothing else with it.
class CapsuleBoundary extends Component<{ children: ReactNode; after?: ReactNode; reset: unknown; failed: (failed: boolean) => void }, Tried> {
  state: Tried = { reset: untried }
  static getDerivedStateFromProps = retried
  static getDerivedStateFromError = caught
  componentDidCatch() { this.props.failed(true) }
  componentDidUpdate(_: unknown, previous: Readonly<Tried>) { if (previous.error && !this.state.error) this.props.failed(false) }
  render() {
    return this.state.error ? <><p role="alert" className="capsule-error">{this.state.error.message}</p>
      {this.props.after !== undefined && <QuietBoundary>{this.props.after}</QuietBoundary>}</> : this.props.children
  }
}
// Draws nothing in place of what failed below it: a failed capsule's alert already says why.
class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? null : this.props.children }
}
// Around a child a failed container draws below its alert (Children): one that fails before its own boundary is drawn
// shows its error in its slot, naming it, and takes no sibling with it. It tries again once the child's entry changes.
class ChildBoundary extends Component<{ id: string; reset: unknown; children: ReactNode }, Tried> {
  state: Tried = { reset: untried }
  static getDerivedStateFromProps = retried
  static getDerivedStateFromError = caught
  render() {
    return this.state.error ? <p role="alert" className="capsule-error">{`${this.props.id}: ${this.state.error.message}`}</p>
      : this.props.children
  }
}

// unplaced holds each capsule whose placement is an error and that has no drawable host to show it in (goal 6): its
// home names a capsule that isn't loaded, or a host that capsule doesn't have, or its placement loops back to it
// through its parents. It is never drawn, so ImageView shows its error on the app root, as it does a left-out entry's;
// a loop shows once, under the first capsule in it (the others are in quiet), naming every one, even when that
// capsule's compiled home was left out (looped). notes holds a capsule drawn at home because its placement.target
// looped back; it says so on the capsule as a stored-value error does, outside its boundary.
interface Scene {
  children: Map<string, Map<string, string[]>>; errors: Map<string, string>; unplaced: Map<string, string>; quiet: Set<string>
  looped: Set<string>; notes: Map<string, string>
}
// A capsule in an app's logic host (goal 28f): the app's own scripts, programs, variables and machines, which the app holds
// but never draws, so the frame places them nowhere and says nothing about them.
const heldLogic = (image: AppImage, capsule: Capsule) => capsule.home?.host === 'logic'
  && Object.hasOwn(image.capsules, capsule.home.capsule) && image.capsules[capsule.home.capsule].renderer === 'app'
// The apps the frame can draw as a root, by id: an app capsule with no home, or one whose home places it nowhere (a loop,
// a missing capsule or host, goal 6), which can only be drawn as one, its placement error shown on it.
const rootsIn = (image: AppImage, unplaced: ReadonlyMap<string, string>) => Object.entries(image.capsules)
  .filter(([id, c]) => c.renderer === 'app' && (!c.home || unplaced.has(id))).map(([id]) => id).sort()
export const appRoots = (image: AppImage) => rootsIn(image, scene(image).unplaced)

// The app a page draws: the one the address names (?app=); with none, the one holding the store's launcher
// (src/launcher.tsx). Issue #648: an address naming an app the store doesn't hold, with no refused entry to say why, is
// a link that went stale or was mistyped: the app holding the launcher is drawn, with the cas.app_missing dialog naming
// what was asked (src/dialog-screens.tsx). Closing it puts that app's address in place of the one asked.
export function drawnApp(image: AppImage, refusedFrom: AppImage, locale: string, appId: string | undefined, roots = appRoots(image)) {
  const opening = openingApp(image, locale, roots)
  const asked = appId !== undefined && !roots.includes(appId) && roots.includes(opening)
    && !refusedEntriesOf(refusedFrom).some(entry => entry.id === appId) ? appId : undefined
  return { root: asked !== undefined ? opening : appId ?? opening, asked }
}
function scene(image: AppImage, root?: string): Scene {
  const children: Scene['children'] = new Map(), errors = new Map<string, string>(), unplaced = new Map<string, string>()
  const order = new Map<string, number>(), placed = new Map<string, Placement>(), quiet = new Set<string>()
  // targeted: placed where a capsule-id/host placement.target says, not at home. looped and notes: see Scene.
  const targeted = new Set<string>(), looped = new Set<string>(), notes = new Map<string, string>()
  // A loaded capsule by id: an own entry only, so a target or home naming an inherited property (constructor,
  // toString, __proto__) is a capsule that isn't loaded.
  const loaded = (id: string) => Object.hasOwn(image.capsules, id) ? image.capsules[id] : undefined
  // A host the frame can draw: the capsule is loaded and its type has that host.
  const exists = (id: string, host: string) => { const at = loaded(id); return !!at && hostsFor(at).includes(host) }
  for (const [id, capsule] of Object.entries(image.capsules)) {
    if (setting(capsule, 'placement.shown') === false || heldLogic(image, capsule)) continue
    let where
    try {
      where = placement(capsule)
      if (where) {
        const target = setting(capsule, 'placement.target')
        // A well-formed capsule-id/host target whose place is gone (a stored target that outlived the capsule or
        // host it names) isn't an error: the capsule goes home in its own order, and follows the target again once
        // a later image has that place. Its home is then checked as an explicit home is.
        const gone = !keepsHome(target) && !exists(where.parent, where.host)
          && capsule.home !== undefined
        if (gone) where = { ...where, parent: capsule.home!.capsule, host: capsule.home!.host }
        if (!exists(where.parent, where.host)) throw failure('cas.placement.unknown')
        if ((target === 'home' || gone) && capsule.home?.revision !== loaded(where.parent)!.declaration.revision)
          throw failure('cas.placement.home_revision')
        if (!keepsHome(target) && !gone) targeted.add(id)
      }
    } catch (error) {
      errors.set(id, (error as Error).message)
      // Keep a broken placement's error at its compiled home when that home is a host the frame draws.
      if (capsule.home && exists(capsule.home.capsule, capsule.home.host))
        where = { parent: capsule.home.capsule, host: capsule.home.host, order: 0 }
      else { where = undefined; unplaced.set(id, (error as Error).message) }
    }
    if (where) placed.set(id, where)
  }
  // A capsule whose chain of parents comes back to it is in a loop the root never reaches. Each loop is undone where
  // its placement is wrong, one loop at a time until none is left:
  // - an app capsule in it is drawn as a root whatever its placement says, so only the app is placed nowhere (its
  //   loop shown on it) and every other capsule in the loop stays where it is;
  // - a capsule there by its placement.target (one Move saved before a later image changed homes) goes home, as a
  //   target whose place is gone does, and says so; with no home the frame draws, it is placed nowhere;
  // - otherwise the loop is in the compiled homes, and every capsule in it is placed nowhere.
  const loopOf = (id: string) => {
    const seen = new Set<string>()
    let at: string | undefined = id
    while (at !== undefined && !seen.has(at)) { seen.add(at); at = placed.get(at)?.parent }
    if (at !== id) return undefined
    const loop = [id]
    for (let next = placed.get(id)!.parent; next !== id; next = placed.get(next)!.parent) loop.push(next)
    return loop.sort((a, b) => a.localeCompare(b, 'en'))
  }
  for (let loop; (loop = [...placed.keys()].map(loopOf).find(found => found !== undefined));) {
    const names = loop.join(', ')
    const apps = loop.filter(member => image.capsules[member].renderer === 'app')
    const moved = loop.filter(member => targeted.has(member))
    if (apps.length) for (const member of apps) {
      placed.delete(member); notes.delete(member); unplaced.set(member, said('cas.placement.cycle.named', { names })); looped.add(member)
    } else if (moved.length) for (const member of moved) {
      targeted.delete(member)
      const home = image.capsules[member].home
      if (home && exists(home.capsule, home.host)) {
        placed.set(member, { parent: home.capsule, host: home.host, order: placed.get(member)!.order })
        notes.set(member, said('cas.placement.loop.home', { names }))
      } else {
        const why = said('cas.placement.loop.lost', { names })
        placed.delete(member); errors.set(member, why); unplaced.set(member, why); looped.add(member)
      }
    } else {
      for (const member of loop) {
        placed.delete(member); notes.delete(member)
        errors.set(member, said('cas.placement.cycle')); unplaced.set(member, said('cas.placement.cycle'))
      }
      unplaced.set(loop[0], said('cas.placement.cycle.named', { names }))
      looped.add(loop[0])
      for (const member of loop.slice(1)) quiet.add(member)
    }
  }
  for (const [id, where] of placed) {
    if (unplaced.has(id)) continue
    order.set(id, where.order)
    const hosts = children.get(where.parent) ?? new Map<string, string[]>()
    hosts.set(where.host, [...(hosts.get(where.host) ?? []), id])
    children.set(where.parent, hosts)
  }
  // Issue #659: a shell's contents are drawn in the frame of each app of the same owner while it is open, beside its own
  // and in one order with them. A capsule an app put in one of the shell's hosts (its placement.target) is drawn there
  // only while that app is.
  const shells = root === undefined || !Object.hasOwn(image.capsules, root) ? [] : shellsOf(image, root)
  if (shells.length) {
    const top = (id: string) => { const seen = new Set<string>(); let at = id
      while (!seen.has(at) && Object.hasOwn(image.capsules, at) && image.capsules[at].home) { seen.add(at); at = image.capsules[at].home!.capsule }
      return at }
    const inShell = (id: string) => shells.includes(top(id))
    for (const [parent, hosts] of children) if (inShell(parent))
      for (const [host, ids] of hosts) hosts.set(host, ids.filter(id => inShell(id) || top(id) === root))
    const own = children.get(root!) ?? new Map<string, string[]>()
    own.set('contents', [...own.get('contents') ?? [], ...shells.flatMap(shell => children.get(shell)?.get('contents') ?? [])])
    children.set(root!, own)
  }
  for (const hosts of children.values()) for (const ids of hosts.values())
    ids.sort((a, b) => (order.get(a)! - order.get(b)!) || a.localeCompare(b, 'en'))
  return { children, errors, unplaced, quiet, looped, notes }
}

// The form a drawn capsule takes in the form its host gives it: its placement.display, or full while it shows an alert.
// problem is a bad placement.display, which Content reports inside the capsule's boundary.
function shapeOf(capsule: Capsule, form: Form, alerted: boolean): { shape: Form; problem?: string } {
  try { return { shape: alerted ? 'full' : drawnForm(capsule, form) } }
  catch (error) { return { shape: alerted ? 'full' : form, problem: (error as Error).message } }
}

// The capsules the frame draws before any has mounted (ticket 2668), for the first render's move grips
// (src/drag-move.ts): from the root, each capsule scene() places in a host arrange() draws, so only the shown page and
// what the bars and docks show. A capsule whose placement or display is an error draws in full with its alert, and its
// children below it (Children); a folded one drawn in full draws none (renderers.tsx Surface; app and page, which have
// no heading, can't be made foldable). A host arrange() refuses draws nothing. Nothing else has failed yet, so a capsule
// alerts for its own stored or runtime error, and the root for every stored error.
function framedCapsules(image: AppImage, layout: Scene, root: string, frame: Frame, folds: Folds,
  errors: readonly StoredValueError[]): Set<string> {
  const drawn = new Set<string>()
  const draw = (id: string, form: Form) => {
    if (drawn.has(id)) return
    drawn.add(id)
    const capsule = image.capsules[id]
    const failed = layout.errors.has(id) || shapeOf(capsule, form, false).problem !== undefined
    const alerted = failed || !!frame.machines?.errorFor(id) || errors.some(error => id === root || error.capsule === id)
    const { shape } = shapeOf(capsule, form, alerted)
    if (shape === 'full' && foldable(capsule) && folds.folded(id)) return
    for (const ids of layout.children.get(id)?.values() ?? []) {
      let children
      try { children = arrange(image, id, shape, ids, frame) } catch { continue }
      for (const child of children) draw(child.id, child.form)
    }
  }
  draw(root, 'full')
  return drawn
}

interface ImageViewProps {
  image: AppImage; locale?: string; appId?: string; pageId?: string
  barRuntime?: BarRuntime
  // Stored values the store sent that don't fit their setting, each shown on its capsule (ticket 1596).
  storedErrors?: StoredValueError[]
  // The store the app was started against, which keeps the profile's folds (ticket 1666).
  store?: FoldStore
  // The image as the store emitted it, which the runtime opens: the command bar reads its text against it and draws its
  // preview from it (goal 5, src/command.tsx).
  compiled?: AppImage
  // The live store's notes (ticket 2645), drawn in the app root's flow above its frame, or above what stands in for it.
  notices?: ReactNode
  // Whether the store the app draws from is stale, and when its read under way started (goal 21, src/capsule-state.ts).
  storeState?: StoreState
  registry?: Record<string, Renderer>; contracts?: Record<string, Contract>
}
const noErrors: StoredValueError[] = [], fresh: StoreState = { stale: false }
// What the frame's capsules are drawn through while a command previews (goal 25d): nothing starts in the live session.
const drawNothing = () => {}
export function ImageView({ image: saved, locale = 'en-GB', appId, pageId, barRuntime, storedErrors = noErrors, store, compiled, notices, storeState = fresh, registry = renderers, contracts = rendererContracts }: ImageViewProps) {
  const elements = useRef(new Map<string, HTMLElement>())
  // A command line's text and what it said outlive a store refresh's redraw, as the fields' drafts do (src/command.tsx).
  const commands = useCommandLines(compiled, store, locale, barRuntime?.hand, barRuntime?.press)
  // So does the History page's read, its rollback panel and where its focus was (src/history.tsx).
  const history = useHistoryMemory()
  // While a command line's text reads to steps, the shell draws what saving them would give (goal 5); otherwise, and once
  // the text is cleared, the world as saved. Either way a setting value that hasn't its setting's type is taken out
  // before anything reads it, with an error on its capsule (goal 6, src/store.ts fittedImage).
  const previewed = useMemo(() => commands.preview && compiled && store?.values
    ? commandPreview(compiled, store.values, commands.preview, store.address.profile) : undefined,
  [commands.preview, compiled, store])
  const fitted = useMemo(() => fittedImage(previewed ?? saved), [previewed, saved])
  // Goal 25d (REQ-0048): a command's preview stays in its worldline. While it draws, the signals and layout boxes its
  // drawing would raise never reach the live session's machines and scripts, no live history records it, and a capsule
  // only the preview draws starts no machine in the live session; once the text is cleared or saved, what is drawn then
  // is compared with what the live session was last told, and each capsule drawn then is drawn through it again.
  const previewing = !!previewed
  const raiseLive = previewing ? undefined : barRuntime?.raise
  // The programs whose status or count the live frame has read since the world as saved last changed: while text
  // previews, only those are read or watched through the live session, so a program only the preview draws is never
  // evaluated or stepped. The set starts again only on a frame that isn't previewing, so a runtime redraw or a store
  // refresh during a preview keeps the live capsules' status lines and watches.
  const liveReads = useRef({ saved, programs: new Set<string>() })
  if (!previewing && liveReads.current.saved !== saved) liveReads.current = { saved, programs: new Set<string>() }
  const reads = liveReads.current.programs
  // Watching keeps the runtime's own identity, which holds across its redraws, so a watched capsule isn't subscribed again.
  const liveWatch = barRuntime?.watch
  const watch = useMemo(() => liveWatch && (previewing
    ? (program: string, notify: () => void) => reads.has(program) ? liveWatch(program, notify) : () => {}
    : (program: string, notify: () => void) => { reads.add(program); return liveWatch(program, notify) }), [previewing, liveWatch, reads])
  const frameRuntime = useMemo(() => {
    if (!barRuntime) return barRuntime
    const { status, count, stamp, input } = barRuntime
    const programOf = (capsule: string, port: string) => boundProgram(saved.capsules[capsule], port)
    if (!previewing) return { ...barRuntime, watch,
      status: status && ((program: string) => { reads.add(program); return status(program) }),
      count: count && ((program: string) => { reads.add(program); return count(program) }),
      input: input && ((capsule: string, port: string) => {
        const program = programOf(capsule, port)
        if (program) reads.add(program)
        return input(capsule, port)
      }) }
    // An input's value typed or picked in the preview is raised through enter, a button's press through press and a
    // switch's or value field's set through setVariable, so each is cut off with raise.
    return { ...barRuntime, draw: drawNothing, watch, raise: undefined, enter: undefined, press: undefined, setVariable: undefined,
      status: status && ((program: string) => reads.has(program) ? status(program) : undefined),
      count: count && ((program: string) => reads.has(program) ? count(program) : undefined),
      input: input && ((capsule: string, port: string) => {
        const program = programOf(capsule, port)
        return program && !reads.has(program) ? undefined : input(capsule, port)
      }),
      stamp: stamp && ((program: string) => reads.has(program) ? stamp(program) : 0) }
  }, [previewing, barRuntime, reads, watch, saved])
  const source = fitted.image
  const roots = useMemo(() => appRoots(source), [source])
  const { root, asked } = drawnApp(source, compiled ?? saved, locale, appId, roots)
  const [answered, setAnswered] = useState(false)
  const moved = useFloatMoves(source, root, elements.current, store)
  // Where the person put capsules from their menus this session (ticket 2019) stands in for the stored placement.target,
  // as a new image, so everything redraws in place as it does for a live update.
  const placed = useMemo(() => withTargets(source, moved.targets), [source, moved.targets])
  // Goal 24f (REQ-0046): the image the person's app draws now - the store's image with their stored values fitted in and
  // this session's placements - read as window.capsuleBoxes is, so the screen check can run on what the store-backed shell
  // shows (app/screen-check.mjs takes it as an image file).
  useEffect(() => {
    const read = () => placed
    window.capsuleImage = read
    return () => { if (window.capsuleImage === read) delete window.capsuleImage }
  }, [placed])
  // A named layout previewed from the menu (ticket 2580) draws in place of the person's own values; the menu itself keeps
  // reading the person's own image.
  // Goal 12: the drag and layout-switch machines run in the bar runtime beside the bar and pop-out machines.
  const machines = useMemo(() => barRuntime && {
    drag: { state: (id: string) => barRuntime.machineState(id, 'drag'),
      send: (id: string, event: string, allowed: boolean) => barRuntime.send(id, 'drag', event, allowed) },
    layout: { state: (id: string) => barRuntime.machineState(id, 'layout'),
      send: (id: string, event: string, allowed: boolean) => barRuntime.send(id, 'layout', event, allowed) },
  }, [barRuntime])
  const layouts = useLayouts(placed, root, locale, store, elements.current, machines?.layout)
  const image = layouts.image
  const layout = useMemo(() => scene(image, root), [image, root])
  const folds = useFolds(image, root, elements.current, store)
  // Setting fields save and reset through the store, and show a refused write on the field (ticket 1972).
  const edits = useSettingEdits(store)
  // A bar's dragged thickness is saved for the person and shows a refused save on the bar (ticket 2397).
  const barSizes = useBarSizes(image, root, store)
  // Goal 6 (REQ-0036): a capsule entry the reader left out shows its error on the capsule it would be drawn in (else on
  // the root), and one the runtime left out (a malformed capsule, or a program, script or machine that uses one) on
  // itself. Both then show as a stored-value error does: on the root, naming it, while that capsule isn't drawn.
  const leftOut = barRuntime?.leftOut
  // A capsule scene() could put in no drawable host shows its placement error the same way, under its own id, unless
  // its home is a left-out entry, whose own error already says why.
  const contained = useMemo(() => {
    const refused = refusedEntriesOf(compiled ?? saved)
    const out = (id: string | undefined) => refused.some(entry => entry.id === id)
    return [...refused.map(entry => ({ capsule: entry.place ?? root, setting: '', message: entry.message })),
      // A text or package settings entry the runtime left out (reported under its path, which names it) shows on the root.
      ...Object.entries(leftOut ?? {}).filter(([id]) => !out(id))
        .map(([id, message]) => ({ capsule: id.startsWith('$.') ? root : id, setting: '', message })),
      ...[...layout.unplaced].filter(([id]) => !layout.quiet.has(id) && (layout.looped.has(id) || !out(image.capsules[id].home?.capsule)))
        .map(([id, message]) => ({ capsule: id, setting: '', message })),
      ...[...layout.notes].map(([id, message]) => ({ capsule: id, setting: '', message })), ...fitted.errors]
  }, [compiled, saved, leftOut, root, layout, image, fitted])
  // A fold or a move the store refused shows on its capsule as a stored-value error does.
  // A person or world value the store refused to keep shows under its variable, so on the root (src/lasting.ts).
  const lastingErrors = barRuntime?.lastingErrors
  const given = useMemo(() => folds.errors.length || moved.errors.length || barSizes.errors.length || layouts.errors.length || contained.length ||
    lastingErrors?.length ? [...storedErrors, ...contained, ...folds.errors, ...moved.errors, ...barSizes.errors, ...layouts.errors,
      ...lastingErrors ?? []] : storedErrors,
    [storedErrors, contained, folds.errors, moved.errors, barSizes.errors, layouts.errors, lastingErrors])
  // A stored-value error shows on its capsule while that capsule is drawn. Every capsule the frame doesn't draw now
  // (not shown, on another page, in a folded or closed parent or a form without a body) is unmounted, so its error
  // shows on the app root instead, naming the capsule; no error is lost.
  const [drawn, setDrawn] = useState<ReadonlyMap<string, number>>(new Map())
  const mark = useCallback((id: string, change: number) => setDrawn(previous => {
    const next = new Map(previous), count = (next.get(id) ?? 0) + change
    if (count > 0) next.set(id, count); else next.delete(id)
    return next
  }), [])
  const stored = useMemo(() => ({ errors: given, root, mark, undrawn: given.filter(error => error.capsule !== root && !drawn.has(error.capsule)) }),
    [given, root, mark, drawn])
  // Every page placed in the app, at any depth (IMP-0005: a page inside Viewport), in drawing order.
  const pages = useMemo(() => {
    const found: string[] = [], seen = new Set<string>()
    const walk = (id: string) => {
      if (seen.has(id)) return
      seen.add(id)
      for (const ids of layout.children.get(id)?.values() ?? []) for (const child of ids) {
        if (image.capsules[child].renderer === 'page') found.push(child)
        walk(child)
      }
    }
    walk(root)
    return found
  }, [image, layout, root])
  // A ?page= naming no page this app places shows the first page, as Back to such an entry does (frame.tsx): one whose
  // own entry is broken (left out, or with no drawable home), whose error shows on the root so the rest of the app is
  // still drawn (goal 6), and an address CAS wrote for a page since removed (issue 703).
  // The address names a page by its id or by its name (frame.tsx pageName); useFrameState resolves it.
  const frame = useFrameState(root, pages, pageId, frameRuntime, barSizes)
  // The browser tab is named after the app it shows, as the app names itself (its title in the locale's text table).
  const appTitle = useMemo(() => { try { return capsuleTitle(image, locale, root) } catch { return undefined } }, [image, locale, root])
  useEffect(() => { if (appTitle) document.title = appTitle }, [appTitle])
  // Goal 15: each capsule that switches on a signal is told when it flips (src/signals.ts). A capsule with no client box
  // (display: none, as a hidden form) isn't drawn. Its status is error while the runtime left it out or its alert says a
  // machine or script of it failed, otherwise the state its frame shows (goal 21: stale, loading or empty), or ready.
  const signals = useSignals(image, {
    measure(id) {
      const element = elements.current.get(id)
      return element?.isConnected && element.getClientRects().length ? measureCapsule(id, element).box : undefined
    },
    folded: id => foldable(image.capsules[id]) && folds.folded(id),
    inside: id => elements.current.get(id)?.contains(document.activeElement) ?? false,
    token: barRuntime?.token,
    status: id => barRuntime?.leftOut?.[id] !== undefined || barRuntime?.errorFor(id) !== undefined ? 'error'
      : (elements.current.get(id)?.dataset.capsuleState as Status | undefined) ?? 'ready',
  }, raiseLive)
  // Goal 24e: each capsule that keeps a live history is recorded as it is drawn now - never a redraw of a past revision.
  const redrawing = !!useContext(RedrawContext)?.state?.drawn
  useLiveHistory(image, store?.address, id => {
    const element = elements.current.get(id)
    return element?.isConnected && element.getClientRects().length ? measureCapsule(id, element).box : undefined
  }, id => signals.values(id), redrawing, previewing)
  const states = useMemo(() => ({ ...storeState, changed: signals.refresh }), [storeState, signals])
  // What a live machine run asks the app to do (goal 13): its notices show with the store's own. A live run reads the world
  // as saved, so what it names resolves there, even when it fires (a script timer's wake, goal 28d) while a command previews.
  const handled = useEffectHandlers(barRuntime, saved, locale, pages, frame.choosePage, elements.current, root, signals, store?.address, commands.reread)
  const fileSave = handled.save, webCall = handled.call
  // Issue #659: with a requests capsule drawn in this app, the app's notices and the count of saves waiting are its to
  // draw; without one the notices show above the frame, with the store's own notes. A save itself is always the
  // cas.file_save dialog's (issue 752).
  const asks = useMemo(() => {
    const seen = new Set<string>(), queue = [root]
    for (let at; (at = queue.pop()) !== undefined;) for (const ids of layout.children.get(at)?.values() ?? [])
      for (const id of ids) if (!seen.has(id)) { seen.add(id); queue.push(id) }
    return [...seen].some(id => image.capsules[id]?.renderer === 'requests')
  }, [layout, root, image])
  const requests = useMemo(() => asks ? { waiting: handled.waiting, approved: handled.approved, notices: handled.notices } : undefined,
    [asks, handled.waiting, handled.approved, handled.notices])
  const effectNotices = asks ? undefined : handled.notices
  // The app map's Locate (goal 23): shows a capsule's page and focuses it; its notice shows with the others.
  const located = useLocate(image, locale, pages, frame.choosePage, elements.current, root)
  const shownNotices = effectNotices || located.notice ? <>{notices}{effectNotices}{located.notice}</> : notices
  const dock = useDockMoves(image, locale, root, elements.current, moved.moves, drawn,
    () => framedCapsules(image, layout, root, frame, folds, given), machines?.drag)
  // The drawing components keep their identity while the frame state or the image changes, so choosing a page, tab or
  // bar, or a store read after a save, redraws in place instead of remounting the tree and losing focus and state.
  const Draw = useMemo(() => drawing(registry, contracts, elements.current), [registry, contracts])
  const floatRanks = useMemo(() => floatingPriorities(image), [image])
  // An app_map draws every capsule in this image (src/app-map.tsx); its rows are worked out once per image.
  const map = useMemo(() => { let mapped: MapRow[] | undefined; return () => mapped ??= mapRows(image, locale) }, [image, locale])
  // The app map's coordinates are the box map's (goal 14): the same measure as window.capsuleBoxes and layout.box.
  const boxes = useMemo(() => boxOf(elements.current), [])
  const locate = located.locate
  const drawnNow = useMemo(() => ({ image, layout, locale, floatRanks, map, boxes, locate }), [image, layout, locale, floatRanks, map, boxes, locate])
  useLayoutEffect(() => {
    const element = elements.current.get(root)
    if (element) return keepStacking(image, element, elements.current)
  }, [image, root, Draw])
  useEffect(() => {
    const measure = () => measureCapsules(elements.current)
    window.capsuleBoxes = measure
    // The person's own image, not a previewed layout's (ticket 2618): attaching anew would drop the held keys' preview.
    const detach = attachKeys(placed, elements.current, root)
    return () => { detach(); if (window.capsuleBoxes === measure) delete window.capsuleBoxes }
  }, [placed, root, locale, pageId, registry, contracts])
  // Goal 14: each capsule whose behaviour.spatial is on is told its box after a layout pass or a resize (src/spatial.ts).
  useLayoutBoxes(image, () => measureCapsules(elements.current), raiseLive)
  // The picked theme's tokens are custom properties on the app root, which every capsule's style reads (ticket 2679).
  // Goal 22: it follows the device's light or dark setting and the app's theme rules by page and time of day.
  const scheme = useColourScheme(), now = useThemeClock(useMemo(() => ruleEdges(image, root), [image, root]))
  const theme = useMemo(() => {
    try {
      const active = activeTheme(image, root, { device: scheme, page: frame.page, now })
      return { style: themeStyle(active), shape: themeShape(active) }
    } catch (error) { return { error: (error as Error).message } }
  }, [image, root, scheme, frame.page, now])
  // The drawn app capsule's state.reduced_motion, published on the document root for style.css's motion rules (ticket 2317).
  useReducedMotion(image, root)
  // Goal 24d: while History's redraw shows, its banner (the cas.redraw dialog capsule) is open over the app.
  const redraw = useContext(RedrawContext)
  // A file save waiting for approval (goal 28e) asks first: the cas.file_save dialog shows it, one at a time.
  // REQ-0013: an outside call waiting for approval asks the same way, in the cas.web_call dialog, after any file save.
  const forced: DialogAsk | undefined = fileSave ? { target: 'file_save', subject: root }
    : webCall ? { target: 'web_call', subject: root }
    : redraw?.state?.drawn ? { target: 'redraw', subject: root }
    : asked !== undefined && !answered ? { target: 'missing', subject: root } : undefined
  const dismiss = useCallback(() => {
    if (forced?.target === 'file_save') { fileSave?.dismiss(); return }
    if (forced?.target === 'web_call') { webCall?.dismiss(); return }
    if (forced?.target === 'redraw') { redraw?.back(); return }
    setAnswered(true)
    window.history.replaceState(window.history.state, '', appHref(root))
  }, [forced?.target, redraw, root, fileSave, webCall])
  const dialog = useDialog(image, root, elements.current, forced)
  // The drawn image, so its listeners follow the root a preview draws anew.
  const menu = useMenu(image, root, elements.current)
  if (!root || !roots.includes(root)) {
    // An app entry the reader left out says why, in the one alert (goal 6): the one ?app= names, else each left-out
    // entry that names no home, any of which could have been the root.
    const table = (givenImage(compiled ?? saved) as { capsules: Record<string, unknown> }).capsules
    const raw = (id: string) => { const entry = table[id]; return object(entry) ? entry : undefined }
    const why = refusedEntriesOf(compiled ?? saved).filter(entry => appId !== undefined ? entry.id === appId
      : !object(raw(entry.id)?.home)).map(entry => ` ${entry.message}`).join('')
    return <>{notices}<p role="alert">{said('cas.app.none', { why })}</p></>
  }
  if (theme.error) return <>{notices}<p role="alert">{theme.error}</p></>
  if (setting(image.capsules[root], 'placement.shown') === false)
    return <>{notices}{given.map((error, index) => <p key={index} role="alert">{`${error.capsule}: ${error.message}`}</p>)}</>
  // An open dialog and the right-click menu are the app root's siblings, outside every capsule, so the keymap leaves
  // their keys to them.
  return <FrameContext.Provider value={frame}><FoldContext.Provider value={folds}><MoveContext.Provider value={moved.moves}>
    <StoredContext.Provider value={stored}><SettingEditContext.Provider value={edits}><DockMoveContext.Provider value={dock}>
    <LayoutContext.Provider value={layouts}><NoticeContext.Provider value={shownNotices}><CommandLineContext.Provider value={commands}>
    <HistoryContext.Provider value={history}><DrawnContext.Provider value={drawnNow}><StoreStateContext.Provider value={states}>
    <RequestsContext.Provider value={requests}>
    <ThemeShapeContext.Provider value={theme.shape!}><Draw id={root} ancestors={[]} style={theme.style} />
      {/* BRN-0124: an open dialog capsule (About, Help, Rename, Hide, Save layout, Settings) beside the app root, outside
          every capsule, with its screen (src/dialog.tsx, src/dialog-screens.tsx). */}
      {dialog.open && <OpenDialog key={`${dialog.open.id} ${dialog.open.subject}`} image={image} locale={locale} open={dialog.open}
        frame={frame} style={theme.style} close={dialog.close} root={root} elements={elements.current}
        follow={menu.follow} dismiss={forced ? dismiss : undefined} asked={asked} revision={redraw?.state?.revision} save={fileSave?.screen} call={webCall?.screen}>
        <Draw id={dialog.open.id} ancestors={[root]} /></OpenDialog>}
    </ThemeShapeContext.Provider>
    </RequestsContext.Provider></StoreStateContext.Provider></DrawnContext.Provider></HistoryContext.Provider></CommandLineContext.Provider></NoticeContext.Provider>
    {/* Beside the capsules, so a redraw of them (a new image) never re-inserts what's already been spoken. */}
    <SettingAnnouncer />
    {menu.open && <MenuLayer key={menu.open.serial} image={placed} locale={locale} open={menu.open} style={theme.style}
      elements={elements.current} close={menu.close} follow={menu.follow} />}
  </LayoutContext.Provider></DockMoveContext.Provider></SettingEditContext.Provider></StoredContext.Provider></MoveContext.Provider></FoldContext.Provider></FrameContext.Provider>
}

// The stored-value errors and which capsules are drawn. A context, so errors moving to the root as capsules mount and
// unmount redraw in place rather than rebuilding the drawing components.
const StoredContext = createContext<{ errors: StoredValueError[]; root?: string; mark: (id: string, change: number) => void; undrawn: StoredValueError[] }>(
  { errors: [], mark: () => {}, undrawn: [] })
// The live store's notes the app root draws (ticket 2645).
const NoticeContext = createContext<ReactNode>(undefined)
// The saves and notices a requests capsule draws, while one is drawn in the app (issue #659, src/requests.tsx).
const RequestsContext = createContext<RequestsView | undefined>(undefined)

// The move grip's name (ticket 1901), from the image's text table.
const MOVE_KEY = 'cas.app.move'

// Where a host's children actually landed, read from the browser's own layout: the row each cell was drawn in, and the
// host's column count. A host can lay its children out in a column grid, an auto-fit grid of columns, a bar's row or
// column, a wrapping toolbar or filters row, an inline run's text or the app frame's main area, and the same host can
// change between them with the width. Every gap_before and gap_after override is worked out from these rows, so a side
// always moves the distance to its neighbour in the direction that neighbour was drawn (ticket 2178, review round 2).
interface HostRows { columns: number; row: ReadonlyMap<string, number>; breaks: ReadonlyMap<string, number> }
// Before the first measurement the host is read as a column of one cell per child, the grid it drew with until now.
const columnRows: HostRows = { columns: 1, row: new Map(), breaks: new Map() }

// Keep fractional shares in CSS pixels. Sorting the sum by id makes allocation independent of declaration order.
export function distributeWeight(available: number | undefined,
  children: readonly { id: string; size: number; weight?: number; min: number; max: number }[]): number[] {
  const ordered = [...children].sort((a, b) => a.id.localeCompare(b.id))
  const base = (child: typeof children[number]) => Math.max(child.min, Math.min(child.max, child.size))
  const room = Math.max(0, (available ?? 0) - ordered.reduce((sum, child) => sum + base(child), 0))
  const total = ordered.reduce((sum, child) => sum + (child.weight ?? 1), 0)
  return children.map(child => Math.min(child.max, base(child) + (total ? room * (child.weight ?? 1) / total : 0)))
}

// Ticket 2427: a one-row host (a toolbar or filters row, a top or bottom bar's body) whose children don't fit its width
// has them give way to their icon form, in sequence (collapseSequence, src/forms.tsx), until the row fits or every one
// that can has; as it widens they come back in the reverse order. The host keeps how many have given way, so they are
// always the sequence's first ones. Each measurement takes one step from the children's own widths, never the shares
// the weight gives them: another gives way while the row is wider than the host, and the last one comes back when its
// full width, remembered from before it gave way, fits again. So one width always settles on the same row.
// REQ-0004 (setting catalogue 12): a host's grid tracks from its capsule's layout.columns and layout.place_contents.
// Columns share the width equally, or sit at their own width when the capsule centres what it holds. A capsule whose
// contents fill it shares its height between its rows by each child's layout.weight (a row takes its heaviest child's);
// a weight of 0 keeps a row at its content's height.
const placeContents = (place: unknown) => place === 'centre' || place === 'fill' ? place : undefined
export function hostTracks(owner: Capsule, children: Capsule[]): CSSProperties {
  const columns = Math.max(1, Math.min(12, Math.floor(numberSetting(owner, 'layout.columns', 1))))
  const place = setting(owner, 'layout.place_contents'), style: CSSProperties = {}
  // Issue #659: each column takes its share of the row by the layout.weight of the first row's child in it (a summary
  // beside a wider chart); with every weight 1 they share it equally.
  if (columns > 1) style.gridTemplateColumns = place === 'centre' ? `repeat(${columns}, max-content)`
    : Array.from({ length: columns }, (_, n) => `minmax(0, ${Math.max(1, children[n] ? numberSetting(children[n], 'layout.weight', 1) : 1)}fr)`).join(' ')
  if (place === 'fill' && children.length) {
    const rows: number[] = []
    children.forEach((child, index) => {
      const row = Math.floor(index / columns)
      rows[row] = Math.max(rows[row] ?? 0, numberSetting(child, 'layout.weight', 1))
    })
    style.gridTemplateRows = rows.map(weight => weight > 0 ? `minmax(max-content, ${weight}fr)` : 'max-content').join(' ')
  }
  return style
}

function SpacingHost({ owner, host, gap, structure, image, sequence, framed = false, tracks, children }: { owner: string; host: string; gap: number; structure: string; image: AppImage;
  sequence: readonly string[]; framed?: boolean; tracks?: CSSProperties;
  children: (rows: HostRows, flows: Map<string, CSSProperties>, gave: ReadonlySet<string>) => ReactNode }) {
  const element = useRef<HTMLDivElement>(null), [layout, setLayout] = useState(columnRows)
  const measured = useRef(''), filled = useRef(new Map<HTMLElement, { margin: string; reserved: string }>())
  const [given, setGiven] = useState(0), full = useRef(new Map<string, number>())
  const count = Math.min(given, sequence.length), gave = new Set(sequence.slice(0, count))
  const flows = new Map<string, CSSProperties>()
  const locate = () => {
    // FrameHost must remain directly inside the app capsule. Locate its main area without adding a wrapper or
    // changing its edge slots; it uses the same measurement and spacing calculation as every other host.
    const outer = element.current ?? [...document.querySelectorAll<HTMLElement>('.capsule-host')].find(e =>
      e.dataset.host === host && e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === owner)
    return { outer, container: framed ? outer?.querySelector<HTMLElement>(':scope > .frame-main') : outer }
  }
  // A run's own sides are drawn from the rows the host measured, so they are applied after every render: the
  // layout state that chose their axis can change between commits (ticket 2159, review round 4).
  useLayoutEffect(() => {
    const { outer, container } = locate()
    if (!outer || !container) return
    // flowed() also runs inside FrameHost. Apply the run's margins here so both drawing paths use this calculation.
    for (const run of container.querySelectorAll<HTMLElement>('.capsule-flow')) {
      if (run.closest('.capsule-host') !== outer) continue
      const first = [...run.querySelectorAll<HTMLElement>('[data-capsule-id]')].find(e => e.dataset.floating !== 'true')
      const style = flows.get(first?.dataset.capsuleId ?? '')
      for (const key of ['marginInlineStart', 'marginInlineEnd', 'marginBlockStart', 'marginBlockEnd'] as const)
        run.style[key] = style?.[key] === undefined ? '' : `${style[key]}px`
    }
  })
  useLayoutEffect(() => {
    const { outer, container } = locate()
    if (!outer || !container) return
    const changed = new Map<HTMLElement, { width: string; height: string }>()
    const allocate = () => {
      // Measure content again after any content, store or viewport update, never a previously allocated size.
      for (const [element, style] of changed) { element.style.width = style.width; element.style.height = style.height }
      changed.clear()
      const edge = outer.parentElement?.dataset.edge
      const horizontal = host === 'toolbar' || host === 'filters' || host === 'body' && (edge === 'top' || edge === 'bottom')
      const vertical = host === 'body' && (edge === 'left' || edge === 'right')
      if (!horizontal && !vertical) return
      const style = getComputedStyle(container), box = container.getBoundingClientRect()
      const numeric = (value: string) => Number.parseFloat(value) || 0
      const extent = horizontal ? box.width - numeric(style.paddingLeft) - numeric(style.paddingRight) - numeric(style.borderLeftWidth) - numeric(style.borderRightWidth)
        : box.height - numeric(style.paddingTop) - numeric(style.paddingBottom) - numeric(style.borderTopWidth) - numeric(style.borderBottomWidth)
      const elements = [...container.querySelectorAll<HTMLElement>('[data-capsule-id]')].filter(element =>
        element.closest('.capsule-host') === outer && element.dataset.floating !== 'true' && element.getClientRects().length)
      if (horizontal) {
        const widths = new Map(elements.map(element => [element.dataset.capsuleId!, element.getBoundingClientRect().width]))
        for (const [id, width] of widths) if (!gave.has(id)) full.current.set(id, width)
        const needed = [...widths.values()].reduce((sum, width) => sum + width, 0) + elements.reduce((sum, element) => {
          const css = getComputedStyle(element)
          return sum + numeric(css.marginLeft) + numeric(css.marginRight)
        }, Math.max(0, elements.length - 1) * numeric(style.columnGap))
        const next = sequence[count], back = sequence[count - 1]
        if (needed > extent + 0.5) { if (next !== undefined && widths.has(next)) setGiven(count + 1) }
        else if (back !== undefined) {
          const wide = full.current.get(back), narrow = widths.get(back)
          if (wide !== undefined && narrow !== undefined && needed - narrow + wide <= extent + 0.5) setGiven(count - 1)
        }
        // Ticket 2707: a bar's tabs wrapped to more rows on a phone (style.css) keep their own widths. One row of them
        // is only as wide as they are, so it has no room to share, and wrapping mustn't give them any either.
        if (host === 'body' && style.flexWrap === 'wrap') return
      }
      const rows: HTMLElement[][] = []
      for (const element of elements) {
        const previous = rows.at(-1), rect = element.getBoundingClientRect()
        // Gap overrides can still be on the previous axis during the first spacing pass. Remove that offset,
        // just as the row measurement below does, before deciding which children share a row.
        const top = rect.top - numeric(getComputedStyle(element).marginBlockStart)
        const before = previous?.[0], prior = before?.getBoundingClientRect()
        const priorTop = before && prior ? prior.top - numeric(getComputedStyle(before).marginBlockStart) : 0
        if (vertical || prior && top < priorTop + prior.height - 0.5 && priorTop < top + rect.height - 0.5) {
          if (previous) previous.push(element); else rows.push([element])
        } else rows.push([element])
      }
      for (const row of rows) {
        const axis = horizontal ? 'width' : 'height'
        const spaces = row.reduce((sum, element) => {
          const css = getComputedStyle(element)
          return sum + (horizontal ? numeric(css.marginLeft) + numeric(css.marginRight) : numeric(css.marginTop) + numeric(css.marginBottom))
        }, Math.max(0, row.length - 1) * numeric(horizontal ? style.columnGap : style.rowGap))
        // A child that gave way keeps its icon's size: the room it left goes to the others.
        const inputs = row.map(element => {
          const id = element.dataset.capsuleId!, capsule = image.capsules[id], size = element.getBoundingClientRect()[axis]
          return gave.has(id) ? { id, size, weight: 0, min: 0, max: size }
            : { id, size, weight: numberSetting(capsule, 'layout.weight', 1),
              min: numberSetting(capsule, `layout.min_${axis}`, 0), max: numberSetting(capsule, `layout.max_${axis}`, Infinity) }
        })
        const sizes = distributeWeight(extent - spaces, inputs)
        row.forEach((element, index) => {
          if (Math.abs(sizes[index] - inputs[index].size) < 0.01) return
          changed.set(element, { width: element.style.width, height: element.style.height })
          element.style[axis] = `${sizes[index]}px`
        })
      }
    }
    // Store reservations in the same CSSOM spelling as the applied margin; layout coordinates carry more digits.
    const reservation = document.createElement('div').style
    const measure = () => {
      allocate()
      const style = getComputedStyle(container)
      const tracks = style.display === 'grid' ? style.gridTemplateColumns.split(/\s+/).filter(track => Number.parseFloat(track) > 0) : []
      const hostBox = (style.display === 'contents' ? outer : container).getBoundingClientRect()
      const groups = [container, ...container.querySelectorAll<HTMLElement>('.capsule-flow')].filter(e =>
        e === container || e.closest('.capsule-host') === outer)
      const sizes = groups.some(e => getComputedStyle(e).display === 'flex') ? [...container.querySelectorAll<HTMLElement>('[data-capsule-id]')]
        .filter(e => e.parentElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === owner && e.dataset.floating !== 'true')
        .map(e => `${e.dataset.capsuleId}:${e.offsetWidth}:${e.offsetHeight}`).join() : ''
      const reset = `${hostBox.width}|${style.paddingInlineStart}|${style.paddingInlineEnd}|${sizes}|${structure}`
      if (measured.current !== reset) {
        // A new host width or new settings/content permits a fresh wrap. Release only the empty trailing space
        // reserved below; never change a child's requested gap or its size to get a preferred row count. A rerender
        // (or an inline run's own side) may already have replaced the reservation, and that newer margin stands.
        for (const [cell, { margin, reserved }] of filled.current)
          if (cell.style.marginInlineEnd === reserved) cell.style.marginInlineEnd = margin
        filled.current.clear()
        measured.current = reset
      }
      const row = new Map<string, number>(), breaks = new Map<string, number>()
      for (const group of groups) {
        const groupStyle = getComputedStyle(group)
        const groupBox = group === container ? hostBox : group.getBoundingClientRect()
        const cells: { id: string; at: HTMLElement; box: DOMRect; start: number; top: number; bottom: number }[] = []
        for (const cell of [...group.children]) {
          if (cell.classList.contains('frame-float')) continue
          const capsules = cell.matches('[data-capsule-id]') ? [cell as HTMLElement] : [...cell.querySelectorAll<HTMLElement>('[data-capsule-id]')]
          const capsule = capsules.find(e => e.dataset.floating !== 'true' && e.getClientRects().length > 0)
          // A floating child holds no place in its host, and a hidden one has no box.
          if (!capsule) continue
          const at = (cell.classList.contains('capsule-flow') ? cell : capsule) as HTMLElement, box = at.getBoundingClientRect()
          if (!box.width && !box.height) continue
          // Remove the offsets we already applied on either axis. Even a 200 px side cannot disguise the grid row.
          const css = getComputedStyle(at), block = Number.parseFloat(css.marginBlockStart) || 0
          const start = box.left - (Number.parseFloat(css.marginInlineStart) || 0)
          cells.push({ id: `${cell.classList.contains('capsule-flow') ? 'flow:' : ''}${capsule.dataset.capsuleId!}`,
            at, box, start, top: box.top - block, bottom: box.bottom - block })
        }
        let index = -1
        cells.forEach((cell, i) => {
          const previous = cells[i - 1]
          const same = previous && cell.start > previous.start + 0.5 &&
            cell.top < previous.bottom - 0.5 && previous.top < cell.bottom - 0.5
          if (!same) {
            index++
            if (previous && groupStyle.display === 'flex' && groupStyle.flexWrap === 'wrap') {
              // If an explicit gap caused the wrap, that gap now runs vertically. Reserve the preceding row's
              // unused tail so removing the horizontal margin cannot unwrap the cell and flip the axis forever.
              // This changes no box or inter-capsule distance and is released when the host or its inputs change.
              const tail = Math.max(0, groupBox.right - (Number.parseFloat(groupStyle.paddingInlineEnd) || 0) - previous.box.right)
              breaks.set(previous.id, tail)
              if (!filled.current.has(previous.at)) {
                reservation.marginInlineEnd = `${tail}px`
                filled.current.set(previous.at, { margin: previous.at.style.marginInlineEnd, reserved: reservation.marginInlineEnd })
              }
            }
          }
          row.set(cell.id, index)
        })
      }
      const columns = Math.max(1, tracks.length)
      setLayout(old => old.columns === columns && old.row.size === row.size &&
        [...row].every(([id, at]) => old.row.get(id) === at) && old.breaks.size === breaks.size &&
        [...breaks].every(([id, tail]) => Math.abs((old.breaks.get(id) ?? -1) - tail) < 0.5) ? old : { columns, row, breaks })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(outer)
    observer?.observe(container)
    for (const cell of container.children) observer?.observe(cell)
    for (const cell of container.querySelectorAll('[data-capsule-id]')) observer?.observe(cell)
    window.addEventListener('resize', measure)
    // Issue 812: the children are fixed at their shares, so a web font that arrives after this measurement (Inter, or a
    // theme's other face the first time it draws) changes their text without resizing any box and no observer fires.
    // Allocate again whenever the document's fonts finish loading, from the text's natural widths in the drawn font.
    const fonts = typeof document.fonts?.addEventListener === 'function' ? document.fonts : undefined
    fonts?.addEventListener('loadingdone', measure)
    return () => {
      observer?.disconnect(); window.removeEventListener('resize', measure); fonts?.removeEventListener('loadingdone', measure)
      for (const [element, style] of changed) { element.style.width = style.width; element.style.height = style.height }
    }
  }, [owner, host, gap, structure, image, framed, children, sequence, count])
  return framed ? children(layout, flows, gave) : <div ref={element} className={`capsule-host host-${host}`} data-host={host}
    data-spacing-columns={layout.columns > 1 ? layout.columns : undefined} style={{ ...tracks, gap }}>{children(layout, flows, gave)}</div>
}

// What the drawing components draw from: the image, its scene and locale, and what is worked out once per image. They
// read it from context, so a new image (a store read, a live update, a Move) redraws the tree in place.
interface Drawn {
  image: AppImage; layout: Scene; locale: string; floatRanks: ReturnType<typeof floatingPriorities>; map: () => MapRow[]
  boxes: BoxOf
  locate: (id: string) => string | undefined
}
const DrawnContext = createContext<Drawn | undefined>(undefined)
// The drawn theme's shape token (goal 22), the frame's shape for every capsule that sets none of its own.
const ThemeShapeContext = createContext('rounded')

function drawing(registry: Record<string, Renderer>, contracts: Record<string, Contract>, elements: Map<string, HTMLElement>) {
  function Content({ id, ancestors, form, problem, state, stateId }: { id: string; ancestors: string[]; form: Form; problem?: string
    state?: Exclude<CapsuleState, 'ready' | 'error'>; stateId?: string }) {
    const { image, layout, locale, map, boxes, locate } = useContext(DrawnContext)!
    const frame = useFrame(), folds = useContext(FoldContext), stored = useContext(StoredContext), requests = useContext(RequestsContext)
    const capsule = image.capsules[id]
    // lifecycle.runs_hidden: while this capsule draws its program's status or count, a timed program's steps redraw this
    // capsule alone (src/capsule-machines.ts); nothing watches a program no capsule draws.
    // So do the programs its content ports read (a chip's or a text's bound output, goal 28d): a countdown redraws as it
    // steps. And the programs its children's shown ports read: this capsule draws which children are shown (arrange), so a
    // button shown once a countdown reaches zero appears as the clock moves on, with no script run (FAIL-0118).
    const watch = frame.machines?.watch, stamp = frame.machines?.stamp
    const childShown = [...layout.children.get(id)?.values() ?? []].flat()
      .map(child => boundProgram(image.capsules[child], 'shown'))
    const programs = (watch ? [...new Set([...drawsOutputs(image, capsule, form) ? [id] : [],
      ...(capsule?.ports ?? []).filter(port => port.direction === 'in').map(port => boundProgram(capsule, port.name)), ...childShown]
      .filter((program): program is string => program !== undefined))] : []).join('\n')
    useSyncExternalStore(useCallback((notify: () => void) => {
      const stops = watch && programs ? programs.split('\n').map(program => watch(program, notify)) : []
      return () => { for (const stop of stops) stop() }
    }, [watch, programs]), () => programs ? programs.split('\n').map(program => stamp?.(program) ?? 0).join(',') : '')
    if (ancestors.includes(id)) throw failure('cas.placement.cycle')
    // The root isn't placed anywhere, so a placement error of its own (it shows on it as a stored-value error does) never
    // stands in for what it draws.
    if (ancestors.length > 0 && layout.errors.has(id)) throw Error(layout.errors.get(id))
    if (problem) throw Error(problem)
    // A type with no renderer (a named layout, ticket 2536) is data the shell never draws.
    const renderer = capsule.renderer
    if (renderer === undefined) throw failure('cas.render.none', { capsule: id })
    const RendererComponent = registry[renderer], contract = contracts[renderer]
    if (!Object.hasOwn(registry, renderer) || !RendererComponent || !contract)
      throw failure('cas.render.unknown', { renderer })
    if (!object(capsule.settings) || !object(capsule.declaration.type)) throw failure('cas.render.fields')
    const title = frame.title?.(id, capsuleTitle(image, locale, id)) ?? capsuleTitle(image, locale, id)
    const content = capsule.declaration.content
    if (content !== undefined && !object(content)) throw failure('cas.render.content')
    // As the capsule schema has it: props and nothing else.
    if (content !== undefined && Object.keys(content).some(key => key !== 'props')) throw failure('cas.render.content.props')
    const inputs = resolveProps(renderer, contract, content && Object.hasOwn(content, 'props') ? content.props : {})
    if (!Array.isArray(capsule.ports)) throw failure('cas.render.ports')
    // Each port as a renderer reads it: a name, a direction and a value type (goal 6).
    if (!capsule.ports.every(port => object(port) && typeof port.name === 'string' && typeof port.direction === 'string'
      && object(port.value_type))) throw failure('cas.render.port')
    if (renderer === 'bar') barSettings(capsule, frame.phone)
    // A bad binding throws here, inside this capsule's boundary (ticket 1877).
    const bound = renderer === 'setting_field' ? boundSetting(image, capsule, locale, stored.errors) : undefined
    const hosts: Record<string, ReactNode> = {}
    for (const [host, ids] of layout.children.get(id) ?? []) {
      const entries = arrange(image, id, form, ids, frame)
      if (entries.some(child => child.id === id || ancestors.includes(child.id))) throw failure('cas.placement.cycle')
      const gap = numberSetting(capsule, 'layout.child_gap', 16)
      const floats = (child: string) => setting(image.capsules[child], 'placement.target') === 'float' || !!frame.machines?.floating(child)
      // Floats hold no place, and the app's bar slots keep their own edge spacing. Use the arranged (visible) order.
      const placed = entries.filter(child => !floats(child.id) && child.form !== 'hidden' &&
        !(renderer === 'app' && image.capsules[child.id].renderer === 'bar'))
      const side = (child: string | undefined, key: string) => child === undefined ? -1 : numberSetting(image.capsules[child], key, -1)
      const inline = (child: typeof entries[number] | undefined) => {
        try { return child !== undefined && drawnForm(image.capsules[child.id], child.form) === 'inline' } catch { return false }
      }
      const drawHost = (rows: HostRows, flowSpaces: Map<string, CSSProperties>, gave: ReadonlySet<string>, framed = false) => {
        const spaces = new Map<string, CSSProperties>()
        const margins = (before: number, after: number, previousAfter: number, nextBefore: number, hasPrevious: boolean, hasNext: boolean) => ({
          start: before < 0 ? undefined : hasPrevious && previousAfter >= 0 ? 0 : before - (hasPrevious ? gap : 0),
          end: after < 0 ? undefined : Math.max(after, nextBefore) - (hasNext ? gap : 0),
        })
        // An inline run occupies one host cell. Its children use the same calculation inside that run.
        const cells: typeof placed[] = []
        for (const child of placed) {
          const previous = cells.at(-1)
          if (inline(child) && previous && inline(previous[0])) previous.push(child)
          else cells.push([child])
        }
        // The rows the host drew, as runs of neighbouring cells. A cell measured in a row of its own takes the space
        // above it; a cell beside others takes the space across its row, and the row's outer sides space whole rows.
        const cellSpaces = new Map<string, CSSProperties>()
        // A cell is one placed child, or one inline run. A run's outer sides belong to its first and last capsule, so
        // its endpoint overrides space the run from the host's neighbours instead of padding or indenting its text.
        const spaceCells = (items: { id: string; before?: string; after?: string }[], destination: Map<string, CSSProperties>) => {
          const cellSide = (index: number, key: string) =>
            side(key === 'layout.gap_before' ? items[index]?.before : items[index]?.after, key)
          // A cell the measurement never saw (it had no box yet) keeps a row of its own.
          const rowOf = (index: number) => rows.row.get(items[index].id) ?? 1e6 + index
          const runs: { start: number; end: number }[] = []
          for (let index = 0; index < items.length; index++) {
            const run = runs.at(-1)
            if (run && rowOf(run.start) === rowOf(index)) run.end = index
            else runs.push({ start: index, end: index })
          }
          for (const { start, end } of runs) {
            // Facing explicit sides share the larger request, rather than adding gaps.
            const between = margins(cellSide(start, 'layout.gap_before'), cellSide(end, 'layout.gap_after'),
              cellSide(start - 1, 'layout.gap_after'), cellSide(end + 1, 'layout.gap_before'),
              start > 0, end < items.length - 1)
            // A row with other cells puts its outer sides along the row. A row of one spaces the column.
            const blockStart = start === 0 && end > start ? undefined : between.start
            const blockEnd = end === items.length - 1 && end > start ? undefined : between.end
            for (let index = start; index <= end; index++) {
              const lead = index > start || (start === 0 && end > start) ? cellSide(index, 'layout.gap_before') : -1
              const trail = index < end || (end === items.length - 1 && end > start) ? cellSide(index, 'layout.gap_after') : -1
              const across = margins(lead, trail, index > start ? cellSide(index - 1, 'layout.gap_after') : -1,
                index < end ? cellSide(index + 1, 'layout.gap_before') : -1, index > start, index < end)
              destination.set(items[index].id, { marginInlineStart: across.start,
                marginInlineEnd: rows.breaks.get(items[index].id) ?? across.end, marginBlockStart: blockStart, marginBlockEnd: blockEnd })
            }
          }
        }
        spaceCells(cells.map(cell => inline(cell[0])
          ? { id: `flow:${cell[0].id}`, before: cell[0].id, after: cell[cell.length - 1].id }
          : { id: cell[0].id, before: cell[0].id, after: cell[0].id }), cellSpaces)
        for (const cell of cells) {
          if (inline(cell[0])) {
            flowSpaces.set(cell[0].id, cellSpaces.get(`flow:${cell[0].id}`)!)
            // Inside the run, the first and last capsules have no neighbour on their outer sides; those are the run's.
            spaceCells(cell.map((child, index) => ({ id: child.id,
              before: index > 0 ? child.id : undefined, after: index < cell.length - 1 ? child.id : undefined })), spaces)
          } else spaces.set(cell[0].id, cellSpaces.get(cell[0].id)!)
        }
        // A bar's label is read here, outside its boundary: a title it can't resolve leaves the slot unlabelled, and the
        // bar reports it inside its own boundary, so one capsule's missing text never takes down its host.
        const labelOf = (child: string) => { try { return capsuleTitle(image, locale, child) } catch { return undefined } }
        const draw = (child: string, childForm: Form) => image.capsules[child].renderer === 'bar'
          ? <BarSlot key={child} image={image} id={child} form={childForm}
            showError={!!frame.machines?.errorFor(child) || stored.errors.some(error => error.capsule === child)}
            label={labelOf(child)}>
            <Draw id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} /></BarSlot>
          : gave.has(child) && childForm === 'full'
            ? <Draw key={child} id={child} ancestors={[...ancestors, id]} parent={id} form="icon" gaveWay style={spaces.get(child)} />
            : <Draw key={child} id={child} ancestors={[...ancestors, id]} parent={id} form={childForm} style={spaces.get(child)} />
        // An app host with bars stays a frame while they float or dock (FrameHost draws a floating bar in its main
        // area), so floating or docking the last bar doesn't remount the page and lose its state and focus.
        return framed
          ? <FrameHost image={image} host={host} ids={ids} entries={entries} draw={draw} />
          : flowed(image.capsules, entries, child => draw(child.id, child.form), floats)
      }
      const framed = renderer === 'app' && ids.some(child => image.capsules[child].renderer === 'bar')
      const structure = JSON.stringify([gap, setting(capsule, 'layout.padding'), entries.map(child => [child.id, child.form,
        floats(child.id), side(child.id, 'layout.gap_before'), side(child.id, 'layout.gap_after'),
        setting(image.capsules[child.id], 'layout.padding'), setting(image.capsules[child.id], 'placement.display'),
        image.capsules[child.id].declaration.content, setting(image.capsules[child.id], 'text.name'),
        image.text[locale]?.[image.capsules[child.id].text?.title_key ?? '']?.text])])
      // The placed children that can give way in a one-row host, in the order they do (ticket 2427).
      const sequence = collapseSequence(image.capsules, placed.filter(child => child.form === 'full' &&
        image.capsules[child.id].renderer !== 'bar').map(child => child.id))
      const tracks = hostTracks(capsule, placed.map(child => image.capsules[child.id]))
      hosts[host] = <SpacingHost owner={id} host={host} gap={gap} structure={structure} image={image} sequence={sequence} framed={framed}
        tracks={tracks}>
        {(rows, flows, gave) => drawHost(rows, flows, gave, framed)}</SpacingHost>
    }
    // BRN-0124: a member list inside a dialog (src/dialog.tsx) draws what its dialog's screen lists there (Settings'
    // fields) in its first host.
    const members = frame.members?.(id), first = hostsFor(capsule)[0]
    if (members !== undefined && first !== undefined)
      hosts[first] = <div className={`capsule-host host-${first}`} data-host={first} style={{ display: 'grid',
        gap: `${numberSetting(capsule, 'layout.child_gap', 16)}px` }}>{members}</div>
    const design = designSheet(id, setting(capsule, 'design.parts'), image.theme,
      { part: outerPart(renderer, form), opacity: capsuleOpacity(capsule) })
    // The capsule's own status output, read from its program through the runtime (src/status-line.ts).
    const status = statusLine(image, capsule, program => frame.machines?.status?.(program))
    const count = countBadge(image, capsule, program => frame.machines?.count?.(program))
    // Goal 28a: a version 2 table, chart or text reads its bound input ports, and a table's row selection is raised into
    // the scripts that start on table.row_selected (src/content.ts).
    const values = readsPorts(renderer) ? contentValues(capsule, port => portInput(frame, id, port)) : undefined
    const select = renderer !== 'table' ? undefined : frame.select?.(id) ?? (frame.machines?.raise
      ? (row: number, key: string) => { frame.machines?.raise?.('table.row_selected', { capsule: id, row, key }) } : undefined)
    return <>{design && <style>{design}</style>}
      <RendererComponent title={title} inputs={inputs} hosts={hosts} form={form}
        readSetting={name => setting(capsule, name)} word={key => text(image, locale, key)}
        op={opName(capsule)} ports={capsule.ports} binding={capsule.family?.binding} setting={bound}
        status={status} count={count} values={values} select={select} state={state} stateId={stateId} map={renderer === 'app_map' ? map() : undefined}
        boxes={renderer === 'app_map' ? boxes : undefined}
        locate={renderer === 'app_map' || renderer === 'setting_field' ? locate : undefined}
        world={renderer === 'history' || renderer === 'command' || renderer === 'script_text' || renderer === 'app_map' || renderer === 'setting_field' ? { image, locale } : undefined}
        limits={renderer === 'frame' ? limitHeading(image, id, layout.children) : undefined}
        apps={renderer === 'launcher' ? appTiles(image, locale, frame.root, rootsIn(image, layout.unplaced)) : undefined}
        requests={renderer === 'requests' ? requests : undefined}
        act={renderer === 'control' || renderer === 'input' ? frame.act?.(id) ?? acting(id, capsule, frame.machines) : undefined}
        part={name => ({ 'data-part': name, 'data-part-of': id })}
        folded={folds.folded(id)} fold={foldable(capsule) ? () => folds.toggle(id) : undefined} /></>
  }
  // Goal 6: a capsule whose own content failed still draws its children below its alert, in a plain host of the host's
  // kind, so one container's error never hides what it holds. Each child has its own boundary inside its outer element,
  // and a ChildBoundary around that, so one that fails while drawing its outer element shows why in its slot, naming
  // it, and takes no sibling with it. Its slot is always drawn (the host is), so the alert never needs the root. A host
  // arrange() refuses (its error is the alert), a child already drawn above it and a folded capsule's children are left
  // out.
  function Children({ id, ancestors, form }: { id: string; ancestors: string[]; form: Form }) {
    const { image, layout, locale, floatRanks } = useContext(DrawnContext)!
    const frame = useFrame(), folds = useContext(FoldContext)
    if (form === 'full' && foldable(image.capsules[id]) && folds.folded(id)) return null
    return [...layout.children.get(id) ?? []].map(([host, ids]) => {
      let entries
      try { entries = arrange(image, id, form, ids, frame) } catch { return null }
      const shown = entries.filter(child => child.id !== id && !ancestors.includes(child.id))
      return shown.length ? <div key={host} className={`capsule-host host-${host}`} data-host={host}>
        {shown.map(child => <ChildBoundary key={child.id} id={child.id} reset={image.capsules[child.id]}>
          <Draw id={child.id} ancestors={[...ancestors, id]} parent={id} form={child.form} /></ChildBoundary>)}
      </div> : null
    })
  }
  function Draw({ id, ancestors, parent, form = 'full', gaveWay = false, style }: { id: string; ancestors: string[]; parent?: string; form?: Form;
    gaveWay?: boolean; style?: CSSProperties }) {
    const { image, layout, locale, floatRanks } = useContext(DrawnContext)!
    const frame = useFrame(), context = useContext(StoredContext), { mark } = context
    // Ticket 2618: while Ctrl+Alt is held over the wheel, the app root names the layout being previewed, or why none is.
    const caption = useContext(LayoutContext)?.caption, notices = useContext(NoticeContext)
    const capsule = image.capsules[id]
    const [failed, setFailed] = useState(false)
    useEffect(() => { frame.machines?.draw?.(id) }, [id, frame.machines?.draw])
    const runtimeError = frame.machines?.errorFor(id), runtimeTrace = runtimeError ? frame.machines?.traceFor?.(id) : undefined
    const popOut = useLongPressMenu(id, capsule)
    const floating = frame.machines?.floating(id)
    const floats = floating || setting(capsule, 'placement.target') === 'float'
    const floatStyle = useFloatingGeometry(!!floats, capsule, frame.root, elements, useMoved(id))
    useEffect(() => { mark(id, 1); return () => mark(id, -1) }, [id, mark])
    // Goal 21: the capsule's state (src/capsule-state.ts), told to the signals when it changes.
    const storeState = useContext(StoreStateContext)
    const overdue = useOverdue(storeState.reading, numberSetting(capsule, 'state.loading_after_ms', Number.POSITIVE_INFINITY))
    const stored = [...context.errors.filter(error => error.capsule === id).map(error => error.message),
      ...(id === context.root ? context.undrawn.map(error => `${error.capsule}: ${error.message}`) : [])]
    const alerted = failed || !!runtimeError || stored.length > 0
    // A capsule showing its error draws in full, whatever its form, so no small form clips or hides the alert: a bar
    // closed to a rail, strip or nothing takes its full size so the alert can be read.
    const frameForm: Form = alerted && (form === 'rail' || form === 'strip' || form === 'hidden') ? 'full' : form
    // A capsule in a dialog shows the dialog's values, not the store's, so it is never stale or loading (src/dialog.tsx).
    const state = capsuleState({ error: alerted, stale: !frame.inDialog && storeState.stale, loading: !frame.inDialog && overdue,
      empty: isEmpty(image, capsule, [...layout.children.get(id)?.values() ?? []].flat().length,
        readsPorts(capsule.renderer) ? portInput(frame, id, 'rows') : undefined) })
    useLayoutEffect(() => { storeState.changed?.() }, [state, storeState.changed])
    const shownState = state === 'ready' || state === 'error' ? undefined : state
    // The Loading or Stale word describes the capsule, so moving to it by Tab says so too, not only reading it in order.
    // Some forms and renderers draw no word, so the frame names it only once it is on the page.
    const stateId = useId()
    useLayoutEffect(() => {
      const element = elements.get(id)
      if (!element) return
      if ((shownState === 'loading' || shownState === 'stale') && document.getElementById(stateId)) element.setAttribute('aria-describedby', stateId)
      else element.removeAttribute('aria-describedby')
    })
    let extra: HTMLAttributes<HTMLElement> = {}
    try { extra = frameProps(image, id, frameForm, parent, frame) } catch { /* Content reports the bad setting in place. */ }
    if (alerted && extra.style?.height !== undefined) extra = { ...extra, style: { ...extra.style, height: undefined } }
    let title: string | undefined
    try { title = capsuleTitle(image, locale, id); title = frame.title?.(id, title) ?? title } catch { /* Content reports a missing title inside its boundary. */ }
    // A capsule that gave way to its row's lack of room (ticket 2427) stays its icon: in full it would not fit, so its
    // alerts are still drawn and announced inside the icon.
    const { shape, problem } = shapeOf(capsule, form, alerted && !gaveWay)
    // Goal 22: its own appearance.shape, else the theme's (capsuleShape says which capsules a clipped one frames).
    const outline = capsuleShape(image, id, useContext(ThemeShapeContext), { form: shape, floats: !!floats })
    const opacity = capsuleOpacity(capsule)
    const opacityRule = opacitySheet(id, opacity)
    // Neutral priorities (off, or layer 1 without on_top) preserve the existing order without a stacking
    // context that would trap children beneath the frame's floating bars.
    const priority = floats ? floatRanks.get(id)! : stackingPriority(capsule), zIndex = priority > 1 ? priority : undefined
    useLayoutEffect(() => { elements.get(id)?.dispatchEvent(new Event('capsule-stack-change', { bubbles: true })) }, [id, floats, priority])
    // Issue 679: its layout.width and layout.height and their bounds, for any capsule drawn in full in its host. A
    // floating capsule sizes itself (stacking.tsx), and an alert takes the height it needs.
    const sized = floats || shape !== 'full' ? undefined : sizeStyle(capsule, alerted)
    const surface = <section data-capsule-id={id} data-renderer={capsule.renderer} data-form={shape}
      data-floating={floats ? 'true' : undefined} data-capsule-state={shownState} aria-busy={state === 'loading' ? true : undefined}
      data-frameless={setting(capsule, 'appearance.frameless') === true ? 'true' : undefined} data-shape={outline}
      data-editing={id === frame.root && !layoutLocked(image, id) ? '' : undefined}
      data-place-contents={placeContents(setting(capsule, 'layout.place_contents'))}
      data-part={outerPart(capsule.renderer ?? '', shape)} data-part-of={id} tabIndex={frame.inDialog ? -1 : 0}
      aria-label={floating ? `${title ?? ''} (${word(image, locale, floatingLabel)})` : title} data-pop-out={frame.machines?.popOut(id)} {...extra}
      style={{ ...style, ...sized, ...extra.style, ...framelessStyle(capsule),
        ...(numberSetting(capsule, 'layout.padding', -1) >= 0 ? { padding: numberSetting(capsule, 'layout.padding', -1) } : {}),
        // Issue #659: a capsule's layout.min_height above the catalogue's 40 px floor is the least height it is drawn at.
        ...(numberSetting(capsule, 'layout.min_height', 40) > 40 ? { minHeight: numberSetting(capsule, 'layout.min_height', 40) } : {}),
        ...(zIndex !== undefined ? { position: 'relative', zIndex } : {}), ...floatStyle,
        '--child-gap': `${numberSetting(capsule, 'layout.child_gap', 16)}px`,
        // Only a gap held above the catalogue's default (own, type, shared or personal), never inherited (initial), so a
        // look's own spacing (workbench.css) gives way to it and keeps its own otherwise; setting() alone falls back to 16.
        '--child-gap-set': ownGap(capsule) ? `${numberSetting(capsule, 'layout.child_gap', 16)}px` : 'initial',
        '--capsule-opacity': opacity } as CSSProperties}
      {...popOut}
      onClick={event => { popOut.onClick?.(event); if (!event.defaultPrevented) extra.onClick?.(event) }}
      onKeyDown={event => {
        if (event.defaultPrevented) return
        extra.onKeyDown?.(event)
      }}
      ref={element => { if (element) elements.set(id, element); else elements.delete(id) }}>
      {opacityRule && <style>{opacityRule}</style>}
      {id === frame.root && frame.machines?.error && <p role="alert" className="capsule-error">{frame.machines.error}</p>}
      {/* In the root's flow above its frame, so they cover no capsule or each other at any width (style.css .layout-caption). */}
      {id === frame.root && caption && <p role="status" className="layout-caption" data-layout-caption="">{caption}</p>}
      {id === frame.root && notices}
      <CapsuleBoundary key={locale} reset={capsule} failed={setFailed}
        after={<Children id={id} ancestors={ancestors} form={shape} />}>
        <Content id={id} ancestors={ancestors} form={shape} problem={problem} state={shownState} stateId={stateId} />
        {runtimeError && <p role="alert" className="capsule-error">{runtimeError}</p>}
        {runtimeTrace && <MachineTrace trace={runtimeTrace} word={(key, values) => word(image, locale, key, values)} />}
        {frame.machines?.runsFor && <LiveRuns runs={frame.machines.runsFor(id)} dropped={frame.machines.droppedFor?.(id) ?? 0}
          cancel={run => frame.machines?.cancelRun?.(run)}
          title={step => { try { return capsuleTitle(image, locale, step) } catch { return step } }}
          word={(key, values) => word(image, locale, key, values)} />}
        {floating && <span data-pop-out-marker="" className="pop-out-marker" aria-hidden="true">↗ {word(image, locale, floatingLabel)}</span>}
        {capsule.renderer === 'bar' && <BarGrip id={id} capsule={capsule} />}
      </CapsuleBoundary>
      {/* Outside the boundary, so a capsule whose content fails can still be moved. */}
      {(!floats || movable(capsule)) && <MoveGrip id={id} docked={!floats}
        label={word(image, locale, MOVE_KEY)} />}
      {floats && <ResizeGrip id={id} capsule={capsule} label={word(image, locale, 'cas.app.resize')} />}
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
// Ticket 2529 (REQ-0032): a long press on any capsule opens its menu at the pointer, as a right-click does; Pop out and
// Dock are that menu's entries (src/menu.tsx), so the press no longer reaches a pop-out machine.
function useLongPressMenu(id: string, capsule: Parameters<typeof setting>[0]): HTMLAttributes<HTMLElement> {
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; detach: () => void; pointer: number }>()
  const suppressClick = useRef(false)
  const cancel = () => {
    if (hold.current) { clearTimeout(hold.current.timer); hold.current.detach() }
    hold.current = undefined
  }
  useEffect(() => {
    window.addEventListener('blur', cancel)
    return () => { cancel(); window.removeEventListener('blur', cancel) }
  }, [id, capsule])
  const owns = (event: { target: EventTarget; currentTarget: HTMLElement }) => event.target instanceof Element &&
    event.target.closest('[data-capsule-id]') === event.currentTarget &&
    !event.target.closest('button, input, select, textarea, a[href], [contenteditable], [data-bar-grip]')
  return {
    onPointerDown(event) {
      cancel(); suppressClick.current = false
      if (event.defaultPrevented || event.button !== 0 || !owns(event)) return
      const ms = setting(capsule, 'interaction.long_press_ms')
      if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 0) return
      const element = event.currentTarget, pointer = { x: event.clientX, y: event.clientY }
      // A keymap's long-press dispatch takes precedence over this generic mechanic, just as its click does.
      const consumed = () => { cancel(); element.removeEventListener('capsule-dispatch', consumed) }
      element.addEventListener('capsule-dispatch', consumed, { once: true })
      hold.current = { pointer: event.pointerId,
        detach: () => element.removeEventListener('capsule-dispatch', consumed), timer: setTimeout(() => {
        cancel()
        if (!element.isConnected) return
        suppressClick.current = true
        // The same open_menu the keymap raises (keys.ts), with the press's position, so the menu opens at the pointer.
        element.dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
          detail: { capsule: id, target: { kind: 'action', action: 'open_menu', capsule: id }, pointer } }))
      }, ms) }
    },
    onPointerMove(event) {
      // As in keys.ts, jitter stays a hold; leaving the capsule or the browser's pan cancellation ends it.
      if (hold.current && (event.pointerId !== hold.current.pointer || !owns(event))) cancel()
    },
    onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel, onLostPointerCapture: cancel,
    // The click that ends a long press isn't also a click on the capsule.
    onClick(event) {
      if (owns(event) && suppressClick.current) { suppressClick.current = false; event.preventDefault() }
    },
  }
}

// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 ARC-0015 IMP-0014 TST-0012
const defaultImage = new URL('../cas-image.json', import.meta.url).href
export function App() {
  const given = useMemo(() => new URLSearchParams(window.location.search), [])
  // REQ-0015: the branch of the world the app is drawn on (&branch=, none for the shared world). Showing another reads the
  // store again at that address, drawing what is on screen until it arrives, and puts it in the page's address.
  const [branch, setBranch] = useState(() => given.get('branch'))
  const query = useMemo(() => {
    const at = new URLSearchParams(given)
    if (branch === null) at.delete('branch')
    else at.set('branch', branch)
    return at
  }, [given, branch])
  const showBranch = useCallback((id?: number) => {
    const next = id === undefined ? null : String(id)
    setBranch(next)
    const at = new URLSearchParams(window.location.search)
    if (next === null) at.delete('branch')
    else at.set('branch', next)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${at.size ? `?${at}` : ''}${window.location.hash}`)
  }, [])
  // compiled is the image as the store emitted it, which the runtime opens; image has the stored values in its layers.
  const [loaded, setLoaded] = useState<{ image?: AppImage; compiled?: AppImage; errors?: StoredValueError[]; store?: FoldStore; error?: string }>({})
  // With ?store=, the image, its stored values and the profile's person state come from the store and follow its
  // world_revision live (src/live-store.ts, tickets 1596, 1666 and 1741); a refused address or a failed first read shows
  // its error in place of the frame, and the static image is never drawn instead.
  const live = useLiveStore(query)
  const view = live.active ? { ...live.view, error: live.error } : loaded
  const shownBranch = live.active && branch !== null && /^[1-9][0-9]*$/.test(branch) ? Number(branch) : undefined
  const branches = useMemo((): BranchView | undefined => live.active ? { shown: shownBranch, show: showBranch, list: live.branches } : undefined,
    [live.active, shownBranch, showBranch, live.branches])
  const locale = query.get('locale') ?? 'en-GB'
  // Goal 24d: while a History entry's redraw shows, the app draws the image and values as of its revision in place of now,
  // read-only (src/redraw.tsx); live updates keep reaching now, drawn again on Back.
  const redraw = useRedraw(live.active ? live.view?.store?.address : undefined)
  const then = redraw.state?.drawn
  // The banner over it is the platform's cas.redraw capsule as now has it, which an image from before it may lack.
  const shown = then ? { ...view, image: withBanner(then.image, view.image), compiled: then.compiled, errors: then.errors } : view
  // Goal 28f: the app the page draws, as ImageView picks it, so only that app's scripts start (src/launcher.tsx).
  const opened = useMemo(() => shown.image && drawnApp(shown.image, shown.compiled ?? shown.image, locale, query.get('app') ?? undefined).root,
    [shown.image, shown.compiled, query, locale])
  const barRuntime = useBarRuntime(shown.image, locale, shown.compiled, view.store, opened)
  // Goal 21: the store is stale while its live updates are disconnected or its last read failed.
  const storeState = useMemo(() => ({ stale: !!live.offline || !!live.problem, reading: live.reading }), [live.offline, live.problem, live.reading])
  // Once installed, the frame stays up while a live update's new image opens its session.
  const installed = useRef(false)
  if (barRuntime.ready) installed.current = true
  useKeepFocus(shown.image)
  // Goal 24f (REQ-0046): what the store-backed app draws from - the image as the store emitted it, the profile's stored
  // values and the profile - so the screen check can draw the same (app/screen-check.mjs takes it as a snapshot file, and
  // ?image=&values=&profile= below draws it as this app does).
  useEffect(() => {
    const compiled = view.compiled, store = view.store
    if (!compiled || !store?.values) return
    const values = store.values, read = () => ({ image: compiled, values, profile: store.address.profile })
    window.capsuleSnapshot = read
    return () => { if (window.capsuleSnapshot === read) delete window.capsuleSnapshot }
  }, [view.compiled, view.store])
  useEffect(() => {
    if (live.active) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(query.get('image') ?? defaultImage, { signal: controller.signal })
        if (!response.ok) throw failure('cas.app.load.image', { status: response.status })
        const image = await readImage(await response.json())
        // With ?values= (a list of stored setting values) and ?profile=, the image is drawn with them fitted in, as the
        // store-backed app draws its stored values: the runtime opens the image as given (goal 24f).
        const at = query.get('values')
        if (at === null) { if (!controller.signal.aborted) setLoaded({ image }); return }
        const profile = query.get('profile')
        if (!profile) throw failure('cas.app.load.profile')
        const reply = await fetch(at, { signal: controller.signal })
        if (!reply.ok) throw failure('cas.app.load.values', { status: reply.status })
        const drawn = withStoredValues(image, storedValues(await reply.json(), profile), profile)
        if (!controller.signal.aborted) setLoaded({ image: drawn.image, compiled: image, errors: drawn.errors })
      } catch (error) { if (!controller.signal.aborted) setLoaded({ error: (error as Error).message }) }
    }
    void load()
    return () => controller.abort()
  }, [query, live.active])
  // A branch that can't be read (gone, say) still offers the way back to the shared world.
  if (view.error) return <p role="alert">{view.error}{shownBranch !== undefined && <> <button type="button" className="reset-link"
    onClick={() => showBranch(undefined)}>{said('cas.branch.back')}</button></>}</p>
  // Install the session before exposing interactive controls. A failed load still draws the frame and its error.
  if (!installed.current) return null
  // The app root draws the store's notes in its own flow (ticket 2645), so they lie over no bar or capsule.
  // A newer type version waits for a restart (goal 20): the app keeps drawing what it started on.
  const waiting = live.waiting?.map(({ type, version }) => said('cas.live.waiting.type', { type, version })).join(', ')
  // REQ-0015: drawn on a branch, the app says so above everything, with the way back; one promoted or discarded says it is gone.
  const held = shownBranch === undefined ? undefined : live.branches?.find(b => b.id === shownBranch)
  const onBranch = shownBranch !== undefined && <p role="status" className="live-status branch-status">
    <span>{held ? said('cas.branch.banner', { branch: branchLabel(held) }) : live.branches ? said('cas.branch.gone', { id: shownBranch })
      : said('cas.branch.banner', { branch: shownBranch })}</span>
    <button type="button" className="history-undo" onClick={() => showBranch(undefined)}>{said('cas.branch.back')}</button></p>
  const notices = live.problem || live.offline || waiting || onBranch ? <>
    {onBranch}
    {live.problem && <p role="alert" className="capsule-error live-problem">{live.problem}</p>}
    {live.offline && <p role="status" className="live-status">{said('cas.live.offline')}</p>}
    {waiting && <p role="status" className="live-status live-waiting">{said(live.waiting!.length > 1 ? 'cas.live.waiting.many' : 'cas.live.waiting.one', { types: waiting })}</p>}
  </> : undefined
  return shown.image ? <RedrawContext.Provider value={redraw}><BranchContext.Provider value={branches}>
    <ImageView image={shown.image} locale={locale} barRuntime={barRuntime} storedErrors={shown.errors} store={view.store}
      compiled={shown.compiled} notices={then ? undefined : notices} storeState={live.active ? storeState : undefined}
      appId={query.get('app') ?? undefined} pageId={query.get('page') ?? undefined} />
  </BranchContext.Provider></RedrawContext.Provider> : null
}
