// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { setting, type AppImage, type Capsule } from './image'

// How a drawn capsule appears. Rail, strip and hidden are a closed bar's forms (hidden draws only the bar's edge
// zone); icon is a dock's unchosen child without tabs.
export type Form = 'full' | 'compact' | 'icon' | 'rail' | 'strip' | 'hidden'
export type Edge = 'top' | 'bottom' | 'left' | 'right'
export interface Bar {
  edge: Edge; order: number; thickness: number; min: number; max: number; resizable: boolean
  show: 'always' | 'slide' | 'hover'; opens: 'selection' | 'manual'; closed: 'rail' | 'strip' | 'hidden'
  push: 'push' | 'float'; phoneHidden: boolean
}

// The frame's live choices: the shown page, open bars, each dock's chosen child and dragged thicknesses.
export interface Frame {
  root: string; pages: string[]; page?: string; phone: boolean
  choosePage: (page: string) => void
  open: Record<string, boolean>; setOpen: (bar: string, open: boolean) => void
  docked: Record<string, string>; chooseDocked: (dock: string, child: string) => void
  thickness: Record<string, number>; resize: (bar: string, px: number) => void
}
export const FrameContext = createContext<Frame | undefined>(undefined)
export function useFrame(): Frame {
  const frame = useContext(FrameContext)
  if (!frame) throw Error('The frame state is missing.')
  return frame
}

export const phoneWidth = 700
const stripPx = 8

export function useFrameState(root: string, pages: string[], pageId?: string): Frame {
  const [phone, setPhone] = useState(() => window.innerWidth < phoneWidth)
  const [chosen, setChosen] = useState<{ from?: string; page: string }>()
  const [open, setOpenState] = useState<Record<string, boolean>>({})
  const [docked, setDocked] = useState<Record<string, string>>({})
  const [thickness, setThickness] = useState<Record<string, number>>({})
  useEffect(() => {
    const measure = () => setPhone(window.innerWidth < phoneWidth)
    // Leaving the window closes every slide and hover bar; bars shown always ignore the open state.
    const close = () => setOpenState(previous => Object.keys(previous).length ? {} : previous)
    window.addEventListener('resize', measure)
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('blur', close) }
  }, [])
  // Stable, so a bar slot's native listeners stay attached across redraws.
  const setOpen = useCallback((bar: string, value: boolean) =>
    setOpenState(previous => previous[bar] === value ? previous : { ...previous, [bar]: value }), [])
  // A new ?page= value replaces a page chosen under the old one.
  const page = chosen && chosen.from === pageId ? chosen.page : pageId ?? pages[0]
  return { root, pages, page, phone,
    choosePage: next => setChosen({ from: pageId, page: next }),
    open, setOpen,
    docked, chooseDocked: (dock, child) => setDocked(previous => ({ ...previous, [dock]: child })),
    thickness, resize: (bar, px) => setThickness(previous => ({ ...previous, [bar]: px })) }
}

function choice<T extends string>(capsule: Capsule, id: string, values: readonly T[], off: T): T {
  const value = setting(capsule, id)
  if (value === undefined) return off
  if (!values.includes(value as T)) throw Error(`${id} must be one of ${values.join(', ')}.`)
  return value as T
}
function whole(capsule: Capsule, id: string, off: number): number {
  const value = setting(capsule, id)
  if (value === undefined) return off
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw Error(`${id} must be a whole number.`)
  return value
}

// A setting the bar's type turns off falls back to the catalogue default.
export function barSettings(capsule: Capsule, phone: boolean): Bar {
  let edge = choice(capsule, 'layout.edge', ['top', 'bottom', 'left', 'right'] as const, 'left')
  const rule = choice(capsule, 'placement.phone', ['keep', 'hide', 'top', 'bottom'] as const, 'keep')
  if (phone && (rule === 'top' || rule === 'bottom')) edge = rule
  const resizable = setting(capsule, 'layout.resizable')
  if (resizable !== undefined && typeof resizable !== 'boolean') throw Error('layout.resizable must be on or off.')
  return { edge, order: whole(capsule, 'layout.edge_order', 1), thickness: whole(capsule, 'layout.thickness', 280),
    min: whole(capsule, 'layout.min_thickness', 52), max: whole(capsule, 'layout.max_thickness', 1200), resizable: resizable === true,
    show: choice(capsule, 'behaviour.show', ['always', 'slide', 'hover'] as const, 'always'),
    opens: choice(capsule, 'behaviour.opens', ['selection', 'manual'] as const, 'manual'),
    closed: choice(capsule, 'behaviour.closed', ['rail', 'strip', 'hidden'] as const, 'rail'),
    push: choice(capsule, 'behaviour.push', ['push', 'float'] as const, 'push'), phoneHidden: phone && rule === 'hide' }
}
export function validBar(capsule: Capsule, phone: boolean): Bar | undefined {
  try { return barSettings(capsule, phone) } catch { return undefined }
}
// A bar shown always never closes; the others start closed.
export const isOpen = (id: string, bar: Bar, frame: Frame) => bar.show === 'always' || frame.open[id] === true
function barForm(id: string, bar: Bar, frame: Frame): Form | undefined {
  if (bar.phoneHidden) return undefined
  return isOpen(id, bar, frame) ? 'full' : bar.closed
}

// The children a host draws and the form of each. Only the selected page, bars the phone rule keeps, and a dock's
// chosen child in full; everything inside a compact, icon, strip or hidden capsule is left out.
export function arrange(image: AppImage, parent: string, form: Form, ids: string[], frame: Frame): { id: string; form: Form }[] {
  if (form !== 'full' && form !== 'rail') return []
  const renderer = image.capsules[parent].renderer
  let shown = ids
  if (renderer === 'app') {
    const pages = ids.filter(child => image.capsules[child].renderer === 'page')
    const page = parent === frame.root ? frame.page : pages[0]
    if (parent === frame.root && page && !pages.includes(page)) throw Error('The selected page is not placed in this app.')
    shown = ids.filter(child => image.capsules[child].renderer !== 'page' || child === page)
  }
  if (form === 'rail') return shown.map(id => ({ id, form: 'compact' }))
  const chosen = renderer === 'dock' ? (ids.includes(frame.docked[parent]) ? frame.docked[parent] : ids[0]) : undefined
  const unchosen: Form = renderer === 'dock' && setting(image.capsules[parent], 'behaviour.tabs') === false ? 'icon' : 'compact'
  return shown.flatMap(id => {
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

const owns = (event: { target: EventTarget; currentTarget: Element }) =>
  event.target instanceof Element && event.target.closest('[data-capsule-id]') === event.currentTarget && !event.target.closest('.bar-grip')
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
  const page = pageTab(capsule, frame)
  if (page) return { 'data-selected': String(page === frame.page), 'aria-current': page === frame.page ? 'page' : undefined,
    onClick: clicked(() => frame.choosePage(page)), onKeyDown: pressed(() => frame.choosePage(page)) }
  if (parent && image.capsules[parent]?.renderer === 'dock')
    return form === 'full' ? { 'data-selected': 'true' } : { 'data-selected': 'false',
      onClick: clicked(() => frame.chooseDocked(parent, id)), onKeyDown: pressed(() => frame.chooseDocked(parent, id)) }
  if (capsule.renderer !== 'bar') return {}
  const bar = barSettings(capsule, frame.phone), open = isOpen(id, bar, frame)
  const across = bar.edge === 'left' || bar.edge === 'right'
  const px = form === 'rail' ? bar.min : form === 'strip' ? stripPx : frame.thickness[id] ?? bar.thickness
  const style: CSSProperties = across ? { width: px } : { height: px }
  const props: HTMLAttributes<HTMLElement> & Record<`data-${string}`, string> = { style, 'data-edge': bar.edge,
    'data-state': open ? 'open' : 'closed', 'data-show': bar.show, 'data-push': bar.push }
  if (bar.show === 'always') return props
  if (bar.opens === 'manual') {
    props.onClick = clicked(() => frame.setOpen(id, !open))
    props.onKeyDown = pressed(() => frame.setOpen(id, !open))
  } else props.onFocus = unconsumed(() => frame.setOpen(id, true))
  // A bar closed to nothing has no handle of its own once open, so it closes when focus leaves it, as a selection
  // bar does. Escape is the slot's (BarSlot).
  if (bar.opens === 'selection' || bar.closed === 'hidden') props.onBlur = unconsumed(event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) frame.setOpen(id, false)
  })
  return props
}

// Every bar sits in a slot at its ordered place on its edge. A bar closed to nothing leaves only its edge zone in the
// slot, so the zone is exactly where the bar opens. The pointer entering the slot opens a hover bar; leaving the slot
// (bar and zone together) closes a slide or hover bar. The slot and zone are the parent's markup.
// The listeners are native: when the zone is swapped for the bar under the pointer, Chrome sends the slot its
// pointerleave without the pointerout that React's synthetic onPointerLeave is built from.
// For the keyboard, the zone is a named button and a focus stop (data-focus-stop, which keys.ts honours). Focus,
// Enter or Space opens the bar and focus moves into it. Escape inside an open bar closes it: the keymap's close
// action when a keymap binds Escape (keys.ts takes the key and raises capsule-dispatch), otherwise the key itself.
// Focus leaving a bar closed to nothing closes it too.
export function BarSlot({ image, id, form, label, children }: { image: AppImage; id: string; form: Form; label?: string; children: ReactNode }) {
  const frame = useFrame()
  const slot = useRef<HTMLDivElement>(null), fromZone = useRef(false)
  const bar = validBar(image.capsules[id], frame.phone)
  const show = bar?.show, closed = bar?.closed, setOpen = frame.setOpen
  useEffect(() => {
    const element = slot.current
    if (!element || show === undefined || show === 'always') return
    const enter = unconsumed(() => setOpen(id, true)), leave = unconsumed(() => setOpen(id, false))
    const shut = () => {
      const section = [...element.children].find(child => child.getAttribute('data-capsule-id') === id)
      if (section?.getAttribute('data-state') !== 'open') return false
      setOpen(id, false)
      // Closed to nothing, the bar is about to go, so focus moves to the capsule around its slot.
      if (closed === 'hidden' && section.contains(document.activeElement))
        element.parentElement?.closest<HTMLElement>('[data-capsule-id]')?.focus()
      return true
    }
    const key = unconsumed((event: KeyboardEvent) => { if (event.key === 'Escape' && shut()) event.preventDefault() })
    // The keymap's close action, raised by keys.ts for the key it consumed.
    const dispatched = unconsumed((event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close') shut()
    })
    if (show === 'hover') element.addEventListener('pointerenter', enter)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('keydown', key)
    element.addEventListener('capsule-dispatch', dispatched)
    return () => {
      element.removeEventListener('pointerenter', enter); element.removeEventListener('pointerleave', leave)
      element.removeEventListener('keydown', key); element.removeEventListener('capsule-dispatch', dispatched)
    }
  }, [id, show, closed, setOpen])
  useEffect(() => {
    if (form === 'hidden' || !fromZone.current) return
    fromZone.current = false
    const section = [...slot.current?.children ?? []].find(child => child.getAttribute('data-capsule-id') === id)
    if (section instanceof HTMLElement) section.focus()
  }, [form, id])
  if (!bar) return children
  const open = () => { fromZone.current = true; setOpen(id, true) }
  return <div ref={slot} className={`bar-slot slot-${bar.edge}`} data-slot-for={id}>
    {form === 'hidden'
      ? <div className={`frame-zone zone-${bar.edge}`} data-zone-for={id} data-focus-stop="" role="button" tabIndex={0}
        aria-label={label} aria-expanded="false" onClick={unconsumed(open)} onFocus={unconsumed(open)} onKeyDown={pressed(open)} />
      : children}
  </div>
}

// The drag handle on an open, resizable bar's inner edge. It is the bar's own markup, so it stays inside the capsule.
export function BarGrip({ id, capsule }: { id: string; capsule: Capsule }) {
  const frame = useFrame()
  const bar = barSettings(capsule, frame.phone)
  if (!bar.resizable || !isOpen(id, bar, frame)) return null
  const start = unconsumed((event: ReactMouseEvent) => {
    event.preventDefault()
    const from = bar.edge === 'left' || bar.edge === 'right' ? event.clientX : event.clientY
    const base = frame.thickness[id] ?? bar.thickness, sign = bar.edge === 'left' || bar.edge === 'top' ? 1 : -1
    const move = (next: MouseEvent) => {
      const at = bar.edge === 'left' || bar.edge === 'right' ? next.clientX : next.clientY
      frame.resize(id, Math.min(bar.max, Math.max(bar.min, base + sign * (at - from))))
    }
    const stop = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', stop) }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', stop)
  })
  return <div className={`bar-grip grip-${bar.edge}`} aria-hidden="true" onMouseDown={start} />
}

// The app's contents when bars are placed in it: bar slots on their edges in edge order, pushing the main area or
// floating over it.
export function FrameHost({ image, host, ids, entries, draw }: {
  image: AppImage; host: string; ids: string[]; entries: { id: string; form: Form }[]; draw: (id: string, form: Form) => ReactNode
}) {
  const frame = useFrame()
  const edges: Edge[] = ['top', 'left', 'right', 'bottom']
  const bars = new Map(ids.flatMap(id => { const bar = image.capsules[id].renderer === 'bar' && validBar(image.capsules[id], frame.phone); return bar ? [[id, bar] as const] : [] }))
  const placed = (edge: Edge, push: Bar['push']) => entries.filter(e => bars.get(e.id)?.edge === edge && bars.get(e.id)!.push === push)
    .sort((a, b) => bars.get(a.id)!.order - bars.get(b.id)!.order).map(e => draw(e.id, e.form))
  return <div className={`capsule-host host-${host} frame`} data-host={host}>
    {edges.map(edge => <div key={edge} className={`frame-edge edge-${edge}`}>{placed(edge, 'push')}</div>)}
    <div className="frame-main">
      {entries.filter(e => !bars.has(e.id)).map(e => draw(e.id, e.form))}
      {edges.map(edge => <div key={edge} className={`frame-float float-${edge}`}>{placed(edge, 'float')}</div>)}
    </div>
  </div>
}
