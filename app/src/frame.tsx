// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
// trace: REQ-0033 IMP-0019
// trace: REQ-0029 IMP-0015
// trace: REQ-0034 IMP-0020
// trace: REQ-0040
// trace: REQ-0030 ARC-0015 IMP-0017
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import type { Act } from './interact'
import { dialogTarget, setting, type AppImage, type Capsule } from './image'
import { drawsBody, flowed, type Display } from './forms'
import type { BarRuntime } from './bar-runtime'
import { MoveContext } from './stacking'
import type { BarSizes } from './bar-size'
import { controls, focusStop } from './keys'
import { appOf, openApp } from './launcher'
import { failure } from './words'

// How a drawn capsule appears: one of the display forms (src/forms.tsx), or a closed bar's rail, strip or hidden
// (hidden draws only the bar's edge zone). The frame chooses compact for a dock's unchosen tab and a rail's children,
// and icon for a dock's unchosen child without tabs; otherwise a capsule takes its own placement.display.
export type Form = Display | 'rail' | 'strip' | 'hidden'
export type Edge = 'top' | 'bottom' | 'left' | 'right'
export interface Bar {
  edge: Edge; order: number; thickness: number; min: number; max: number; resizable: boolean
  show: 'always' | 'slide' | 'hover'; opens: 'selection' | 'manual'; closed: 'rail' | 'strip' | 'hidden'
  push: 'push' | 'float'; phoneHidden: boolean
  // The phone rule moved a side bar to the top or bottom. Its thicknesses are widths, so open it fits its contents in
  // a row, and it doesn't resize.
  fitted: boolean
}

// The frame's live choices: the shown page, open bars, each dock's chosen child and dragged thicknesses.
export interface Frame {
  machines?: BarRuntime
  root: string; pages: string[]; page?: string; phone: boolean
  choosePage: (page: string) => void
  open: Record<string, boolean>; setOpen: (bar: string, open: boolean) => void
  docked: Record<string, string>; chooseDocked: (dock: string, child: string) => void
  thickness: Record<string, number>; resize: (bar: string, px: number) => void
  // Ticket 2397: a released drag saves the bar's thickness for the person (src/bar-size.ts), which puts a refused save
  // back at the thickness the store confirmed. Absent, the drag lasts for the session.
  saveThickness?: (bar: string, px: number) => void
  // The bar whose opener just got focus back from a close; its next focus event must not reopen it.
  quiet: { current?: string }
  close: { current: Record<string, () => void> }
  // BRN-0124: inside an open dialog (src/dialog.tsx), the value of an input port as its capsule reads it: the dialog's
  // own ports, and its capsules' context bindings to them, come from the dialog's subject; every other port from the
  // machines.
  input?: (capsule: string, port: string) => unknown
  // BRN-0124: inside a dialog, what a control or input bound to one of the dialog's ports does, a capsule's title with
  // the dialog's values filled in, and the capsules a member list draws (src/dialog.tsx).
  act?: (capsule: string) => Act | undefined
  title?: (capsule: string, title: string) => string
  members?: (capsule: string) => ReactNode | undefined
  select?: (capsule: string) => ((row: number, key: string) => void) | undefined
  // Inside a dialog (src/dialog.tsx) a capsule is not a focus stop of its own: Tab goes from control to control.
  inDialog?: boolean
}
// The value bound to a capsule's input port: the open dialog's, else the machines'.
export const portInput = (frame: Frame, capsule: string, port: string) =>
  frame.input ? frame.input(capsule, port) : frame.machines?.input?.(capsule, port)
export const FrameContext = createContext<Frame | undefined>(undefined)
export function useFrame(): Frame {
  const frame = useContext(FrameContext)
  if (!frame) throw failure('cas.frame.missing')
  return frame
}

export const phoneWidth = 700
const stripPx = 8

// A page's name in the address (?page=): the shortest end of its id, in whole dot-separated parts, that no other page of
// the app ends with, so the address reads as the app does (?page=today, ?page=settings) rather than its world's ids. Its
// full id when every shorter end is shared.
export function pageName(pages: readonly string[], id: string): string {
  const parts = id.split('.')
  for (let n = 1; n < parts.length; n++) {
    const name = parts.slice(-n).join('.')
    if (pages.filter(page => page === name || page.endsWith(`.${name}`)).length === 1) return name
  }
  return id
}
// The page an address names: by its full id (as addresses CAS wrote before page names, and links made by hand), or by
// the name pageName gives it; none when it names no page of the app.
export function pageNamed(pages: readonly string[], asked: string | null | undefined): string | undefined {
  if (asked === null || asked === undefined) return undefined
  return pages.includes(asked) ? asked : pages.find(page => pageName(pages, page) === asked)
}

// pageId is the address's ?page= value as given. It is resolved against the pages here, not by the caller, so a page the
// address named that a new image removes is still seen as the shown page, and dropped, rather than showing again if it returns.
export function useFrameState(root: string, pages: string[], pageId?: string, machines?: BarRuntime, sizes?: BarSizes): Frame {
  const [phone, setPhone] = useState(() => window.innerWidth < phoneWidth)
  const [chosen, setChosen] = useState<{ from?: string; page?: string }>()
  const [previousPages, setPreviousPages] = useState(pages)
  const [open, setOpenState] = useState<Record<string, boolean>>({})
  const [docked, setDocked] = useState<Record<string, string>>({})
  const [thickness, setThickness] = useState<Record<string, number>>({})
  const quiet = useRef<string>()
  const close = useRef<Record<string, () => void>>({})
  useEffect(() => {
    const measure = () => setPhone(window.innerWidth < phoneWidth)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  // Stable, so a bar slot's native listeners stay attached across redraws.
  const setOpen = useCallback((bar: string, value: boolean) => {
    if (machines?.has(bar)) { machines.setOpen(bar, value); return }
    setOpenState(previous => previous[bar] === value ? previous : { ...previous, [bar]: value })
  }, [machines])
  // A new ?page= value replaces a page chosen under the old one.
  // An address naming no page of the app shows the first page (App.tsx).
  const shownIn = (among: readonly string[]) => chosen && chosen.from === pageId ? chosen.page ?? among[0] : pageNamed(among, pageId) ?? among[0]
  const page = shownIn(pages)
  if (previousPages !== pages) {
    setPreviousPages(pages)
    // Drop a page removed by a new image, including one selected through ?page=; it must not return on its own.
    const before = shownIn(previousPages)
    if (before && !pages.includes(before))
      setChosen({ from: pageId, page: pageNamed(pages, pageId) ?? pages[0] })
  }
  // Issue 703: the shown page is a page change in the address, as in a web app. Choosing another page records its name
  // (pageName) as ?page= in a new history entry (the parameter the app opens on, so a reload or a shared link shows it), and the
  // browser's Back and Forward show the page their entry names, or the first page for an entry with none.
  const now = useRef({ page, pageId, pages })
  now.current = { page, pageId, pages }
  useEffect(() => {
    const returned = () => {
      const { pageId: from, pages: shown } = now.current
      setChosen({ from, page: pageNamed(shown, new URLSearchParams(window.location.search).get('page')) ?? shown[0] })
    }
    window.addEventListener('popstate', returned)
    return () => window.removeEventListener('popstate', returned)
  }, [])
  const choosePage = useCallback((next: string) => {
    if (next !== now.current.page) {
      const address = new URL(window.location.href)
      address.searchParams.set('page', pageName(now.current.pages, next))
      window.history.pushState(window.history.state, '', address)
    }
    setChosen({ from: now.current.pageId, page: next })
  }, [])
  return { root, pages, page, phone, machines, choosePage,
    open, setOpen,
    docked, chooseDocked: (dock, child) => setDocked(previous => ({ ...previous, [dock]: child })),
    thickness: sizes?.thickness ?? thickness, resize: sizes?.resize ?? ((bar, px) => setThickness(previous => ({ ...previous, [bar]: px }))),
    saveThickness: sizes?.save, quiet, close }
}
// Takes the quiet mark for this bar, if it is set: the focus event was the one a close gave back to the opener.
const hushed = (frame: Frame, id: string) => {
  if (frame.quiet.current !== id) return false
  frame.quiet.current = undefined
  return true
}

function choice<T extends string>(capsule: Capsule, id: string, values: readonly T[], off: T): T {
  const value = setting(capsule, id)
  if (value === undefined) return off
  if (!values.includes(value as T)) throw failure('cas.frame.choice', { setting: id, values: values.join(', ') })
  return value as T
}
function whole(capsule: Capsule, id: string, off: number): number {
  const value = setting(capsule, id)
  if (value === undefined) return off
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw failure('cas.frame.whole', { setting: id })
  return value
}

// A setting the bar's type turns off falls back to the catalogue default.
export function barSettings(capsule: Capsule, phone: boolean): Bar {
  const declared = choice(capsule, 'layout.edge', ['top', 'bottom', 'left', 'right'] as const, 'left')
  const rule = choice(capsule, 'placement.phone', ['keep', 'hide', 'top', 'bottom'] as const, 'keep')
  const edge = phone && (rule === 'top' || rule === 'bottom') ? rule : declared
  const fitted = edge !== declared && (declared === 'left' || declared === 'right')
  const resizable = setting(capsule, 'layout.resizable')
  if (resizable !== undefined && typeof resizable !== 'boolean') throw failure('cas.frame.resizable')
  // A bar the phone rule moves to the top or bottom takes its own space there: floating across the phone's width, it
  // would cover the page (ticket 2785). A bar the rule keeps on its edge floats as it is set to.
  const push = choice(capsule, 'behaviour.push', ['push', 'float'] as const, 'push')
  return { edge, order: whole(capsule, 'layout.edge_order', 1), thickness: whole(capsule, 'layout.thickness', 280),
    min: whole(capsule, 'layout.min_thickness', 52), max: whole(capsule, 'layout.max_thickness', 1200), resizable: resizable === true && !fitted,
    fitted,
    show: choice(capsule, 'behaviour.show', ['always', 'slide', 'hover'] as const, 'always'),
    opens: choice(capsule, 'behaviour.opens', ['selection', 'manual'] as const, 'manual'),
    closed: choice(capsule, 'behaviour.closed', ['rail', 'strip', 'hidden'] as const, 'rail'),
    push: edge !== declared ? 'push' : push, phoneHidden: phone && rule === 'hide' }
}
export function validBar(capsule: Capsule, phone: boolean): Bar | undefined {
  try { return barSettings(capsule, phone) } catch { return undefined }
}
// A bar shown always never closes; the others start closed.
export const isOpen = (id: string, bar: Bar, frame: Frame) =>
  frame.machines?.has(id) ? frame.machines.isOpen(id) : bar.show === 'always' || frame.open[id] === true
function barForm(id: string, bar: Bar, frame: Frame): Form | undefined {
  if (bar.phoneHidden) return undefined
  return isOpen(id, bar, frame) ? 'full' : bar.closed
}

// Whether page `page` is `id` or lives in it by home.
function holds(image: AppImage, id: string, page: string | undefined) {
  for (let at = page, steps = 0; at !== undefined && Object.hasOwn(image.capsules, at) && steps < 1024; at = image.capsules[at].home?.capsule, steps++)
    if (at === id) return true
  return false
}
// The children a host draws and the form of each. Only the selected page, bars the phone rule keeps, and a dock's
// chosen child in full; everything inside a capsule whose form draws no body (compact, icon, inline, control, line,
// strip, hidden) is left out. Pages may sit in any capsule (IMP-0005: a page inside Viewport reuses the banner beside
// it): each capsule holding pages draws one of them, the selected page or the one holding it, else its first, so what
// sits beside the pages (a banner and its tabs) stays drawn whichever page is open.
export function arrange(image: AppImage, parent: string, form: Form, ids: string[], frame: Frame): { id: string; form: Form }[] {
  if (!drawsBody(form)) return []
  const renderer = image.capsules[parent].renderer
  // IMP-0005: a capsule whose shown port is bound to a variable is drawn while that variable is true, so a script's set
  // step shows or hides it.
  // A dialog is drawn only over the frame, while it is open (src/dialog.tsx).
  let shown = ids.filter(child => portInput(frame, child, 'shown') !== false && !dialogTarget(image.capsules[child]))
  if (parent === frame.root && frame.page && !frame.pages.includes(frame.page)) throw failure('cas.frame.page')
  const pages = shown.filter(child => image.capsules[child].renderer === 'page')
  if (pages.length) {
    const page = pages.find(each => holds(image, each, frame.page)) ?? pages[0]
    // A floating page draws over the frame whichever docked page is selected (by its target or its pop-out machine).
    shown = shown.filter(child => image.capsules[child].renderer !== 'page' || child === page ||
      setting(image.capsules[child], 'placement.target') === 'float' || !!frame.machines?.floating(child))
  }
  if (form === 'rail') return shown.map(id => ({ id, form: 'compact' }))
  const chosen = renderer === 'dock' ? (ids.includes(frame.docked[parent]) ? frame.docked[parent] : ids[0]) : undefined
  const unchosen: Form = renderer === 'dock' && setting(image.capsules[parent], 'behaviour.tabs') === false ? 'icon' : 'compact'
  return shown.flatMap(id => {
    if (setting(image.capsules[id], 'placement.target') === 'float' || frame.machines?.floating(id))
      return [{ id, form: 'full' as Form }]
    // A bar inside a dock is one of its children like any other: chosen in full, otherwise a tab.
    if (image.capsules[id].renderer === 'bar' && chosen === undefined) {
      // A bar with a bad setting draws in full, so its own boundary reports the setting.
      const bar = validBar(image.capsules[id], frame.phone), shape = bar ? barForm(id, bar, frame) : 'full'
      return shape ? [{ id, form: shape }] : []
    }
    return [{ id, form: chosen === undefined || id === chosen ? 'full' : unchosen }]
  })
}

// The record key of a tab bound to a page placed in the root app; such a tab switches the shown page.
export function pageTab(capsule: Capsule, frame: Frame): string | undefined {
  const binding = capsule.family?.binding
  return capsule.renderer === 'tab' && binding?.kind === 'record' && frame.pages.includes(binding.key) ? binding.key : undefined
}

// Goal 28f: the root a tab is bound to when it names another app the store holds (an app capsule with no home); such a
// tab opens that app at its own address (src/launcher.tsx).
export function appTab(image: AppImage, capsule: Capsule, frame: Frame): string | undefined {
  const binding = capsule.family?.binding
  if (capsule.renderer !== 'tab' || binding?.kind !== 'record' || binding.key === frame.root) return undefined
  const target = Object.hasOwn(image.capsules, binding.key) ? image.capsules[binding.key] : undefined
  return target?.renderer === 'app' && !target.home ? binding.key : undefined
}

// Issue #659: the app and page a tab is bound to when it names a page of another app the store holds; such a tab (a
// shell's Help, drawn in every app) opens that app on that page.
export function otherAppPage(image: AppImage, capsule: Capsule, frame: Frame): { app: string; page: string } | undefined {
  const binding = capsule.family?.binding
  if (capsule.renderer !== 'tab' || binding?.kind !== 'record' || frame.pages.includes(binding.key)) return undefined
  const page = Object.hasOwn(image.capsules, binding.key) ? image.capsules[binding.key] : undefined
  if (page?.renderer !== 'page') return undefined
  const app = appOf(image, binding.key)
  return app !== undefined && app !== frame.root ? { app, page: binding.key } : undefined
}

const owns = (event: { target: EventTarget; currentTarget: Element }) =>
  event.target instanceof Element && event.target.closest('[data-capsule-id]') === event.currentTarget
// Every frame action runs through this. An event a keymap binding in keys.ts already consumed (a bound key, a pending
// sequence, a hold + click, the click that ends a long press) has its default prevented, and the frame leaves it alone.
export const unconsumed = <E extends { defaultPrevented: boolean }>(run: (event: E) => void) =>
  (event: E) => { if (!event.defaultPrevented) run(event) }
// A click on the element's own markup, not a child capsule's.
const clicked = (run: () => void) => unconsumed((event: ReactMouseEvent<HTMLElement>) => { if (owns(event)) run() })
// Enter or Space on the element itself.
const pressed = (run: () => void) => unconsumed((event: ReactKeyboardEvent<HTMLElement>) => {
  if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault(); run()
})

// Extra attributes and handlers for a capsule's outer element: bar edge, size and opening, page tabs and dock tabs.
export function frameProps(image: AppImage, id: string, form: Form, parent: string | undefined, frame: Frame): HTMLAttributes<HTMLElement> & Record<`data-${string}`, string> {
  const capsule = image.capsules[id]
  const app = appTab(image, capsule, frame)
  if (app) { const open = () => openApp(app); return { 'data-app-tab': app, onClick: clicked(open), onKeyDown: pressed(open) } }
  const away = otherAppPage(image, capsule, frame)
  if (away) { const open = () => openApp(away.app, away.page); return { 'data-app-tab': away.app, onClick: clicked(open), onKeyDown: pressed(open) } }
  const page = pageTab(capsule, frame), dock = parent && image.capsules[parent]?.renderer === 'dock' ? parent : undefined
  // A page tab inside a dock is both: activating it chooses it in the dock, then shows its page.
  if (page || dock) {
    const choose = () => { if (dock) frame.chooseDocked(dock, id); if (page) frame.choosePage(page) }
    return { 'data-selected': String(dock ? form === 'full' : page === frame.page),
      ...(page ? { 'aria-current': page === frame.page ? 'page' : undefined } : {}),
      onClick: clicked(choose), onKeyDown: pressed(choose) }
  }
  // IMP-0005: a capsule a script's button trigger names takes a press, a click on its own markup or Enter or Space on
  // it, whatever its type; a button control presses through its own renderer (src/interact.tsx).
  if (capsule.renderer !== 'control' && capsule.renderer !== 'bar' && frame.machines?.pressable?.(id)) {
    const press = () => { frame.machines?.press?.(id) }
    return { 'data-pressable': 'true', onClick: clicked(press), onKeyDown: pressed(press) }
  }
  if (capsule.renderer !== 'bar') return {}
  const bar = barSettings(capsule, frame.phone), open = isOpen(id, bar, frame)
  const across = bar.edge === 'left' || bar.edge === 'right'
  // CSS overrides this thickness only for the final icon form.
  const px = form === 'rail' ? bar.min : form === 'strip' ? stripPx : bar.fitted ? undefined : frame.thickness[id] ?? bar.thickness
  // An open top or bottom bar's thickness is the least height it takes: it grows to hold what it draws, so nothing in it
  // is clipped, such as a phone's tabs wrapped to more rows (ticket 2707) or a command line's status and choices
  // (ticket 2785). A bar that slides open animates to that height (style.css).
  const grows = !across && form === 'full'
  const style: CSSProperties = px === undefined ? {} : across ? { width: px } : grows ? { minHeight: px } : { height: px }
  const props: HTMLAttributes<HTMLElement> & Record<`data-${string}`, string> = { style, 'data-edge': bar.edge,
    'data-state': open ? 'open' : 'closed', 'data-show': bar.show, 'data-push': bar.push }
  if (bar.show === 'always') return props
  if (bar.opens === 'manual') {
    const toggle = () => { if (open) frame.close.current[id]?.(); else frame.setOpen(id, true) }
    props.onClick = clicked(toggle)
    props.onKeyDown = pressed(toggle)
  } else props.onFocus = unconsumed(event => { if (!(event.target === event.currentTarget && hushed(frame, id))) frame.setOpen(id, true) })
  // Every way of closing it (pointer leaving, focus leaving, Escape, the keymap's close action) is the slot's shut().
  return props
}

// Every bar sits in a slot at its ordered place on its edge. A bar closed to nothing leaves only its edge zone in the
// slot, so the zone is exactly where the bar opens. The pointer entering the slot opens a hover bar; leaving the slot
// (bar and zone together) closes a slide or hover bar. The slot and zone are the parent's markup.
// The listeners are native: when the zone is swapped for the bar under the pointer, Chrome sends the slot its
// pointerleave without the pointerout that React's synthetic onPointerLeave is built from.
// For the keyboard, the zone is a named button and a focus stop (data-focus-stop, which keys.ts honours). Focus,
// Enter or Space opens the bar and focus moves into it: to the bar itself, or to its last stop when Shift+Tab brought
// focus there, so going backwards walks the bar's controls in reverse as Tab walks them forward. A bar that opens on
// focus and is closed to a strip does the same when Shift+Tab reaches the strip. Escape inside an open bar closes it:
// the keymap's close action when a keymap binds Escape (keys.ts takes the key and raises capsule-dispatch), otherwise
// the key itself.
// Focus leaving a selection bar or a bar closed to nothing closes it, as does the window losing focus.
// Every close goes through shut(). When focus was inside the bar, it goes back to the bar's opener once the bar has
// closed: its zone when closed to nothing, otherwise the bar itself (rail or strip). That focus doesn't reopen it.
export function BarSlot({ image, id, form, label, children, showError }: { image: AppImage; id: string; form: Form; label?: string; children: ReactNode; showError?: boolean }) {
  const frame = useFrame()
  const floating = setting(image.capsules[id], 'placement.target') === 'float' || frame.machines?.floating(id)
  const slot = useRef<HTMLDivElement>(null), refocus = useRef<'bar' | 'last' | 'opener'>()
  // Whether the key press moving focus right now is Shift+Tab: set as the key goes down, before keys.ts or the browser
  // moves focus, and cleared when a key comes up or a pointer goes down.
  const backward = useRef(false)
  const bar = validBar(image.capsules[id], frame.phone)
  const show = bar?.show, closed = bar?.closed, opens = bar?.opens, setOpen = frame.setOpen
  // An edge opener represents a drawn bar even while its capsule body is absent.
  useEffect(() => { if (form === 'hidden') frame.machines?.draw?.(id) }, [id, form, frame.machines?.draw])
  useEffect(() => {
    const element = slot.current
    if (!element || show === undefined || show === 'always') return
    const section = () => [...element.querySelectorAll('[data-capsule-id]')].find(child => child.getAttribute('data-capsule-id') === id)
    const shut = (holdsFocus = !!section()?.contains(document.activeElement)) => {
      if (section()?.getAttribute('data-state') !== 'open') return false
      if (holdsFocus) refocus.current = 'opener'
      setOpen(id, false)
      return true
    }
    frame.close.current[id] = shut
    // A dialog over the frame (data-over-frame: the Help panel, src/help.tsx) holds it still. The pointer or focus
    // moving into the dialog, or the window losing focus, closes no bar behind it, so focus can come back. The same
    // holds while the dialog hands focus back as it goes (data-focus-returning, src/dialog.tsx).
    const covered = () => !!element.ownerDocument.querySelector('[data-over-frame], [data-focus-returning]')
    const enter = unconsumed(() => setOpen(id, true)), leave = unconsumed(() => { if (!covered()) shut() })
    const key = unconsumed((event: KeyboardEvent) => { if (event.key === 'Escape' && shut()) event.preventDefault() })
    // The keymap's close action, raised by keys.ts for the key it consumed.
    const dispatched = unconsumed((event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close') shut()
    })
    // Focus moving elsewhere in the page stays where it went; focus going nowhere comes back to the opener.
    const out = unconsumed((event: FocusEvent) => {
      if ((opens !== 'selection' && closed !== 'hidden') || covered()) return
      if (!section()?.contains(event.target as Node) || element.contains(event.relatedTarget as Node | null)) return
      shut(event.relatedTarget === null)
    })
    const away = unconsumed(() => { if (!covered()) shut() })
    const view = element.ownerDocument.defaultView ?? window
    const press = (event: KeyboardEvent) => {
      backward.current = event.key === 'Tab' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
    }
    const lift = () => { backward.current = false }
    // Shift+Tab arriving in a closed bar that opens on focus (on the bar, or on a rail's small child, whose opened bar
    // draws more stops after it) opens it, and focus then goes to its last stop.
    const arrive = (event: FocusEvent) => {
      const bar = section()
      if (bar && backward.current && opens !== 'manual' && bar.getAttribute('data-state') !== 'open' &&
        !element.contains(event.relatedTarget as Node | null)) refocus.current = 'last'
    }
    // Focus moving out of the slot before the bar opened (a focus the opener's quiet mark held shut) drops that wish.
    // The zone going away as the bar opens takes focus nowhere, which keeps it.
    const left = (event: FocusEvent) => {
      if (refocus.current === 'last' && event.relatedTarget instanceof Node && !element.contains(event.relatedTarget))
        refocus.current = undefined
    }
    view.addEventListener('keydown', press, true); view.addEventListener('keyup', lift, true)
    view.addEventListener('pointerdown', lift, true); view.addEventListener('blur', lift)
    element.addEventListener('focusin', arrive); element.addEventListener('focusout', left)
    if (show === 'hover') element.addEventListener('pointerenter', enter)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('keydown', key)
    element.addEventListener('capsule-dispatch', dispatched)
    element.addEventListener('focusout', out)
    window.addEventListener('blur', away)
    return () => {
      delete frame.close.current[id]
      element.removeEventListener('pointerenter', enter); element.removeEventListener('pointerleave', leave)
      element.removeEventListener('keydown', key); element.removeEventListener('capsule-dispatch', dispatched)
      element.removeEventListener('focusout', out); window.removeEventListener('blur', away)
      view.removeEventListener('keydown', press, true); view.removeEventListener('keyup', lift, true)
      view.removeEventListener('pointerdown', lift, true); view.removeEventListener('blur', lift)
      element.removeEventListener('focusin', arrive); element.removeEventListener('focusout', left)
    }
  }, [id, show, closed, opens, setOpen, frame.close])
  // After the bar opens from its zone, focus moves into it (to its last stop going backwards); after a close that held
  // focus, back to its opener.
  useEffect(() => {
    const want = refocus.current, element = slot.current
    if (!want || !element || (want === 'opener' ? form === 'full' : form !== 'full')) return
    refocus.current = undefined
    const bar = [...element.querySelectorAll('[data-capsule-id]')].find(child => child.getAttribute('data-capsule-id') === id)
    const target = form === 'hidden' ? element.querySelector('[data-zone-for]')
      : want === 'last' && bar instanceof HTMLElement ? lastStop(bar) : bar
    if (!(target instanceof HTMLElement) || document.activeElement === target) return
    if (want === 'opener') frame.quiet.current = id
    target.focus()
  }, [form, id, frame.quiet])
  if (!bar) return children
  const open = (to: 'bar' | 'last' = 'bar') => { refocus.current = to; setOpen(id, true) }
  return <div ref={slot} className={`bar-slot slot-${bar.edge}`} data-slot-for={id} style={floating ? { display: 'contents' } : undefined}>
    {form === 'hidden' && !showError
      ? <div className={`frame-zone zone-${bar.edge}`} data-zone-for={id} data-focus-stop="" role="button" tabIndex={0}
        aria-label={label} aria-expanded="false" onClick={unconsumed(() => open())} onKeyDown={pressed(() => open())}
        onFocus={unconsumed(() => { if (!hushed(frame, id)) open(backward.current ? 'last' : 'bar') })} />
      : children}
  </div>
}

// An open bar's last Tab stop, by the rule keys.ts moves focus with (focusStop): the last drawn capsule or focus stop
// inside it, or the bar itself when it holds none.
export function lastStop(bar: HTMLElement): HTMLElement {
  const drawn = (e: HTMLElement) => {
    if (e.closest('[hidden], [inert]')) return false
    for (let p: HTMLElement | null = e; p && p !== bar; p = p.parentElement) {
      const style = getComputedStyle(p)
      if (style.display === 'none' || style.visibility === 'hidden') return false
    }
    return true
  }
  const stops = [...bar.querySelectorAll<HTMLElement>(`[data-capsule-id], [data-focus-stop], ${controls}`)]
    .filter(e => (e.hasAttribute('data-capsule-id') || focusStop(e)) && drawn(e))
  return stops[stops.length - 1] ?? bar
}

// The drag handle on an open, resizable bar's inner edge. It is the bar's own markup, so it stays inside the capsule.
export function BarGrip({ id, capsule }: { id: string; capsule: Capsule }) {
  const frame = useFrame()
  const locked = useContext(MoveContext).locked
  const currentLock = useRef(locked); currentLock.current = locked
  const cancel = useRef<() => void>()
  const dragged = useRef(false)
  const bar = barSettings(capsule, frame.phone)
  useLayoutEffect(() => { if (locked) cancel.current?.() }, [locked])
  useEffect(() => () => cancel.current?.(), [])
  if (locked || !bar.resizable || !isOpen(id, bar, frame)) return null
  const start = unconsumed((event: ReactMouseEvent) => {
    if (currentLock.current) return
    cancel.current?.()
    event.preventDefault()
    dragged.current = false
    const across = bar.edge === 'left' || bar.edge === 'right', from = across ? event.clientX : event.clientY
    // Ticket 2707, issue 811: a top or bottom bar whose tabs wrap is drawn taller than its thickness (its least
    // height), at any width, so a drag starts from the height drawn.
    const drawn = !across ? (event.currentTarget as HTMLElement).closest('[data-capsule-id]')?.getBoundingClientRect().height : undefined
    const prior = frame.thickness[id] ?? bar.thickness, base = Math.max(prior, Math.round(drawn ?? 0))
    const sign = bar.edge === 'left' || bar.edge === 'top' ? 1 : -1
    let last = base
    const move = (next: MouseEvent) => {
      if (currentLock.current) { cancel.current?.(); return }
      const at = bar.edge === 'left' || bar.edge === 'right' ? next.clientX : next.clientY
      if (at !== from) dragged.current = true
      last = Math.min(bar.max, Math.max(bar.min, base + sign * (at - from)))
      frame.resize(id, last)
    }
    const stop = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', release)
      cancel.current = undefined
    }
    // Ticket 2397: letting go of a drag that changed the thickness saves it for the person.
    const release = () => {
      stop()
      if (dragged.current && last !== base && !currentLock.current) frame.saveThickness?.(id, last)
    }
    cancel.current = () => { stop(); frame.resize(id, prior) }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', release)
  })
  // The grip is a control of its own: a press or click on it is not a bar press. Only a drag consumes the following click.
  // data-bar-grip keeps the grip out of the bar's pop-out gestures (App.tsx usePopOutGestures): a drag held longer than
  // interaction.long_press_ms otherwise popped the bar out mid-drag, which unmounted the grip and dropped the drag and
  // its save without a word (ticket 2549).
  return <div className={`bar-grip grip-${bar.edge}`} aria-hidden="true" data-bar-grip="" onMouseDown={start}
    onClick={event => { if (dragged.current) event.preventDefault() }} />
}

// The app's contents when bars are placed in it: bar slots on their edges in edge order, pushing the main area or
// floating over it.
export function FrameHost({ image, host, ids, entries, draw }: {
  image: AppImage; host: string; ids: string[]; entries: { id: string; form: Form }[]; draw: (id: string, form: Form) => ReactNode
}) {
  const frame = useFrame()
  const edges: Edge[] = ['top', 'left', 'right', 'bottom']
  // A bar placed to float, or whose pop-out machine floats it, leaves its edge and draws in the main area.
  const floats = (id: string) => setting(image.capsules[id], 'placement.target') === 'float' || !!frame.machines?.floating(id)
  const bars = new Map(ids.flatMap(id => { const bar = image.capsules[id].renderer === 'bar' && !floats(id) && validBar(image.capsules[id], frame.phone); return bar ? [[id, bar] as const] : [] }))
  const placed = (edge: Edge, push: Bar['push']) => entries.filter(e => bars.get(e.id)?.edge === edge && bars.get(e.id)!.push === push)
    .sort((a, b) => bars.get(a.id)!.order - bars.get(b.id)!.order).map(e => draw(e.id, e.form))
  return <div className={`capsule-host host-${host} frame${bars.size ? '' : ' frame-undocked'}`} data-host={host}>
    {edges.map(edge => <div key={edge} className={`frame-edge edge-${edge}`}>{placed(edge, 'push')}</div>)}
    <div className="frame-main">
      {flowed(image.capsules, entries.filter(e => !bars.has(e.id)), e => draw(e.id, e.form), floats)}
      {edges.map(edge => <div key={edge} className={`frame-float float-${edge}`}>{placed(edge, 'float')}</div>)}
    </div>
  </div>
}
