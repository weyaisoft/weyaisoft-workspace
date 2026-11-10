// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 ARC-0021 IMP-0025
// Goal 15 (REQ-0044, decision capsule_signals): a capsule that switches on behaviour.signal_moved, signal_visible or
// signal_focused is told when that signal flips. After each layout pass, resize, scroll, change of focus or change in the
// document's size, the renderer observes each such capsule from the box map: moved is true while its box differs from
// its baseline box, visible while it is drawn, not hidden or folded and at least partly inside the viewport (being
// covered by another capsule doesn't count), and focused while focus is in it. The first observation of a signal after
// it is switched on, or after a reset, sets its baseline and raises nothing; afterwards each flip raises signal.<name>
// with the capsule, the new value and every signal the capsule has switched on. With every signal off it does nothing.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { setting, type AppImage } from './image'
import type { CapsuleBox } from './App'
import { decimal } from './spatial'

export const SIGNALS = ['changed', 'moved', 'visible', 'focused', 'status'] as const
export type Signal = typeof SIGNALS[number]
// The signals the renderer observes; the engine raises changed and status.
export const RENDERER_SIGNALS: readonly Signal[] = ['moved', 'visible', 'focused']
export type SignalValues = Partial<Record<Signal, boolean | string>>
export interface SignalPayload { capsule: string; value: boolean | string; signals: SignalValues }

// Each capsule's switched-on signals, in SIGNALS order, for capsules with at least one on.
export function signalsOn(image: AppImage): Map<string, Signal[]> {
  const on = new Map<string, Signal[]>()
  for (const [id, capsule] of Object.entries(image.capsules)) {
    const names = SIGNALS.filter(name => setting(capsule, `behaviour.signal_${name}`) === true)
    if (names.length) on.set(id, names)
  }
  return on
}

// What the renderer sees of one capsule: its box while drawn, whether it is folded, and whether focus is in it.
export interface Seen { box?: CapsuleBox['box']; folded: boolean; focused: boolean }
export interface Viewport { x: number; y: number; width: number; height: number }
// A capsule's observed signals, and the box its moved signal compares with.
export interface Tracked { values: SignalValues; baseline?: string }

const boxText = (box: CapsuleBox['box']) => [box.x, box.y, box.width, box.height].map(decimal).join(' ')

// The renderer signals' values now. moved has no value while the capsule isn't drawn, and keeps the one it had.
function values(seen: Seen, baseline: string | undefined, viewport: Viewport) {
  const box = seen.box
  const visible = !!box && !seen.folded && box.width > 0 && box.height > 0 &&
    box.x < viewport.x + viewport.width && box.x + box.width > viewport.x && box.y < viewport.y + viewport.height && box.y + box.height > viewport.y
  return { moved: box && baseline !== undefined ? boxText(box) !== baseline : undefined, visible, focused: seen.focused }
}

// One observation of every capsule with a renderer signal on. A signal seen for the first time takes its value (and
// moved its baseline box) and raises nothing; one whose value flipped is raised, and keeps its new value only when raise
// says a session took it, so it is raised again on the next pass otherwise. A capsule with no renderer signal on is
// forgotten, so it starts afresh when one is switched on again. Returns the payloads raised, by event.
export function observe(tracked: Map<string, Tracked>, on: Map<string, Signal[]>, seen: (id: string) => Seen, viewport: Viewport,
  raise: (event: string, payload: SignalPayload) => boolean): [string, SignalPayload][] {
  const raised: [string, SignalPayload][] = []
  for (const id of [...tracked.keys()]) if (!on.get(id)?.some(name => RENDERER_SIGNALS.includes(name))) tracked.delete(id)
  for (const [id, names] of on) {
    const watched = names.filter(name => RENDERER_SIGNALS.includes(name))
    if (!watched.length) continue
    const entry = tracked.get(id) ?? tracked.set(id, { values: {} }).get(id)!
    for (const name of RENDERER_SIGNALS) if (!watched.includes(name)) delete entry.values[name]
    if (!watched.includes('moved')) entry.baseline = undefined
    const look = seen(id)
    if (watched.includes('moved') && entry.baseline === undefined && look.box) entry.baseline = boxText(look.box)
    const now = values(look, entry.baseline, viewport)
    const flipped: Signal[] = []
    for (const name of watched) {
      const value = now[name as 'moved' | 'visible' | 'focused']
      if (value === undefined) continue
      if (entry.values[name] === undefined) entry.values[name] = value
      else if (entry.values[name] !== value) flipped.push(name)
    }
    // Every switched-on signal at once, as this pass leaves them.
    const signals: SignalValues = { ...entry.values }
    for (const name of flipped) signals[name] = now[name as 'moved' | 'visible' | 'focused']
    for (const name of names) if (signals[name] === undefined) delete signals[name]
    for (const name of flipped) {
      const payload = { capsule: id, value: signals[name]!, signals: ordered(signals) }
      if (raise(`signal.${name}`, payload)) { entry.values[name] = payload.value; raised.push([`signal.${name}`, payload]) }
    }
  }
  return raised
}
const ordered = (values: SignalValues): SignalValues =>
  Object.fromEntries(SIGNALS.filter(name => values[name] !== undefined).map(name => [name, values[name]]))

// Observes the renderer signals at most once a frame: after each commit of the view that draws image, after a window
// resize, a scroll or a change of focus, and when the document's size changes. A resize, scroll or change of focus is an
// input no raised run caused, so the runs of the pass after it start fresh causal chains (decision host_raised_chains);
// a layout pass or a change in the document's size can come from a run, so it doesn't. Returns reset, which makes a
// capsule's next observation take new baselines (the reset_signals effect).
export function useRendererSignals(image: AppImage, measure: (id: string) => CapsuleBox['box'] | undefined,
  folded: (id: string) => boolean, inside: (id: string) => boolean,
  raise?: (event: string, payload: SignalPayload & Record<string, unknown>, fresh?: boolean) => boolean): (capsule: string) => void {
  const on = useMemo(() => signalsOn(image), [image])
  const watching = useMemo(() => [...on.values()].some(names => names.some(name => RENDERER_SIGNALS.includes(name))), [on])
  const tracked = useRef(new Map<string, Tracked>()), pending = useRef<number | undefined>(undefined), input = useRef(false)
  const latest = useRef({ on, measure, folded, inside, raise })
  latest.current = { on, measure, folded, inside, raise }
  const schedule = useRef((independent = false) => {
    if (independent) input.current = true
    if (pending.current !== undefined) return
    pending.current = requestAnimationFrame(() => {
      pending.current = undefined
      const { on, measure, folded, inside, raise } = latest.current
      if (!raise) return
      const fresh = input.current
      input.current = false
      const viewport = { x: window.scrollX, y: window.scrollY, width: window.innerWidth, height: window.innerHeight }
      observe(tracked.current, on, id => ({ box: measure(id), folded: folded(id), focused: inside(id) }), viewport,
        (event, payload) => raise(event, payload as SignalPayload & Record<string, unknown>, fresh))
    })
  }).current
  useLayoutEffect(() => { if (watching && raise) schedule() })
  const onInput = useRef(() => schedule(true)).current, onDocument = useRef(() => schedule()).current
  useEffect(() => {
    if (!watching || !raise) return
    window.addEventListener('resize', onInput)
    window.addEventListener('scroll', onInput, { passive: true, capture: true })
    document.addEventListener('focusin', onInput)
    document.addEventListener('focusout', onInput)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onDocument)
    observer?.observe(document.documentElement)
    schedule()
    return () => {
      window.removeEventListener('resize', onInput)
      window.removeEventListener('scroll', onInput, { capture: true })
      document.removeEventListener('focusin', onInput)
      document.removeEventListener('focusout', onInput)
      observer?.disconnect()
      if (pending.current !== undefined) cancelAnimationFrame(pending.current)
      pending.current = undefined
    }
  }, [watching, raise, schedule, onInput, onDocument])
  return useRef((capsule: string) => { tracked.current.delete(capsule); schedule() }).current
}
