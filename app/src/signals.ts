// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 15 (REQ-0044, decision capsule_signals): a capsule that switches on any of behaviour.signal_changed,
// signal_moved, signal_visible, signal_focused or signal_status is told when that signal flips. After each layout pass,
// resize, scroll, change of focus or change in the document's size, the app observes each such capsule. From the box
// map: moved is true while its box differs from its baseline box, visible while it is drawn, not hidden or folded and at
// least partly inside the viewport (being covered by another capsule doesn't count), and focused while focus is in it.
// From the engine: changed is true while the token the runtime works out for it differs from its baseline token, and
// status is error while the capsule or a run of its logic failed, otherwise the state its frame shows - stale, loading or
// empty (goal 21) - or ready. The first observation of a signal after it is switched on, or after a reset, sets its baseline and raises
// nothing; afterwards each flip raises signal.<name> with the capsule, the new value and every signal the capsule has
// switched on. Only what a switched-on signal needs is measured or hashed; with every signal off nothing is.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { setting, type AppImage } from './image'
import type { CapsuleBox } from './App'
import { decimal } from './spatial'

export const SIGNALS = ['changed', 'moved', 'visible', 'focused', 'status'] as const
export type Signal = typeof SIGNALS[number]
// The signals the renderer observes from its box map; the engine gives changed (the token) and status.
export const RENDERER_SIGNALS: readonly Signal[] = ['moved', 'visible', 'focused']
// The statuses the app tells (decisions capsule_signals and capsule_states).
export type Status = 'ready' | 'loading' | 'empty' | 'stale' | 'error'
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

// What the app sees of one capsule: its box while drawn, whether it is folded, whether focus is in it, and, while its
// changed or status signal is on, its token (undefined when the runtime can't work one out) and status.
export interface Seen { box?: CapsuleBox['box']; folded: boolean; focused: boolean; token?: string; status?: Status }
export interface Viewport { x: number; y: number; width: number; height: number }
// A capsule's observed signals, and the box and token its moved and changed signals compare with.
export interface Tracked { values: SignalValues; baseline?: string; token?: string }

const boxText = (box: CapsuleBox['box']) => [box.x, box.y, box.width, box.height].map(decimal).join(' ')

// The signals' values now. moved has no value while the capsule isn't drawn, and changed none while it has no token:
// each keeps the one it had.
function values(seen: Seen, entry: Tracked, viewport: Viewport): Record<Signal, boolean | string | undefined> {
  const box = seen.box
  const visible = !!box && !seen.folded && box.width > 0 && box.height > 0 &&
    box.x < viewport.x + viewport.width && box.x + box.width > viewport.x && box.y < viewport.y + viewport.height && box.y + box.height > viewport.y
  return { moved: box && entry.baseline !== undefined ? boxText(box) !== entry.baseline : undefined, visible, focused: seen.focused,
    changed: seen.token !== undefined && entry.token !== undefined ? seen.token !== entry.token : undefined, status: seen.status }
}

// One observation of every capsule with a signal on; seen is asked for what that capsule's switched-on signals need. A
// signal seen for the first time takes its value (moved its baseline box, changed its baseline token) and raises
// nothing; one whose value flipped is raised, and keeps its new value only when raise says a session took it, so it is
// raised again on the next pass otherwise. A capsule with no signal on is forgotten, so it starts afresh when one is
// switched on again. Returns the payloads raised, by event.
export function observe(tracked: Map<string, Tracked>, on: Map<string, Signal[]>, seen: (id: string, names: Signal[]) => Seen,
  viewport: Viewport, raise: (event: string, payload: SignalPayload) => boolean): [string, SignalPayload][] {
  const raised: [string, SignalPayload][] = []
  for (const id of [...tracked.keys()]) if (!on.has(id)) tracked.delete(id)
  for (const [id, names] of on) {
    const entry = tracked.get(id) ?? tracked.set(id, { values: {} }).get(id)!
    for (const name of SIGNALS) if (!names.includes(name)) delete entry.values[name]
    if (!names.includes('moved')) entry.baseline = undefined
    if (!names.includes('changed')) entry.token = undefined
    const look = seen(id, names)
    if (names.includes('moved') && entry.baseline === undefined && look.box) entry.baseline = boxText(look.box)
    if (names.includes('changed') && entry.token === undefined) entry.token = look.token
    const now = values(look, entry, viewport)
    const flipped: Signal[] = []
    for (const name of names) {
      const value = now[name]
      if (value === undefined) continue
      if (entry.values[name] === undefined) entry.values[name] = value
      else if (entry.values[name] !== value) flipped.push(name)
    }
    // Every switched-on signal at once, as this pass leaves them.
    const signals: SignalValues = { ...entry.values }
    for (const name of flipped) signals[name] = now[name]
    for (const name of flipped) {
      const payload = { capsule: id, value: signals[name]!, signals: ordered(signals) }
      if (raise(`signal.${name}`, payload)) { entry.values[name] = payload.value; raised.push([`signal.${name}`, payload]) }
    }
  }
  return raised
}
const ordered = (values: SignalValues): SignalValues =>
  Object.fromEntries(SIGNALS.filter(name => values[name] !== undefined).map(name => [name, values[name]]))

// What the app can tell about a capsule. token is the session on screen's (src/bar-runtime.ts); a new token function
// means a new session or new stored values, so the tokens are worked out again.
export interface Sense {
  measure(id: string): CapsuleBox['box'] | undefined
  folded(id: string): boolean
  inside(id: string): boolean
  token?(id: string): string | undefined
  status?(id: string): Status
}
// What the signals effects do (src/effect-handlers.tsx): reset makes a capsule's next observation take new baselines,
// and retokenise works its token out again at the next observation. values gives a capsule's switched-on signals as the
// last observation left them (goal 24e records them), none while it has no signal on.
export interface SignalControls { reset(capsule: string): void; retokenise(capsule: string): void; refresh(): void
  values(capsule: string): SignalValues | undefined }

// Observes the signals at most once a frame: after each commit of the view that draws image, and, while a renderer
// signal is on, after a window resize, a scroll or a change of focus, and when the document's size changes. A window
// resize, or a key, pointer, wheel or touch since the last pass, is an input no raised run caused, so the runs of the
// pass after it start fresh causal chains (decision host_raised_chains). A commit, a scroll, a change of focus or of the
// document's size can come from a run (a navigate effect focuses a capsule, which can scroll it into view), so on its own
// it continues the chain, and a capsule reacting to its own signals stops at its chain budget. Capsule scripts can't
// make DOM events, so every key, pointer, wheel or touch event is a person's. A capsule's token is worked out once for
// each token function, and again after retokenise. With every signal off nothing is kept, so switching one on again
// starts from new baselines.
export function useSignals(image: AppImage, sense: Sense,
  raise?: (event: string, payload: SignalPayload & Record<string, unknown>, fresh?: boolean) => boolean): SignalControls {
  const on = useMemo(() => signalsOn(image), [image])
  const listening = useMemo(() => [...on.values()].some(names => names.some(name => RENDERER_SIGNALS.includes(name))), [on])
  const tracked = useRef(new Map<string, Tracked>()), pending = useRef<number | undefined>(undefined), input = useRef(false)
  const tokens = useRef<{ from?: Sense['token']; held: Map<string, string | undefined> }>({ held: new Map() })
  const latest = useRef({ on, sense, raise })
  latest.current = { on, sense, raise }
  const schedule = useRef((independent = false) => {
    if (independent) input.current = true
    if (pending.current !== undefined) return
    pending.current = requestAnimationFrame(() => {
      pending.current = undefined
      const { on, sense, raise } = latest.current
      if (!raise) return
      const fresh = input.current
      input.current = false
      if (tokens.current.from !== sense.token) tokens.current = { from: sense.token, held: new Map() }
      const held = tokens.current.held
      const token = (id: string) => {
        if (!held.has(id)) held.set(id, sense.token?.(id))
        return held.get(id)
      }
      const viewport = { x: window.scrollX, y: window.scrollY, width: window.innerWidth, height: window.innerHeight }
      observe(tracked.current, on, (id, names) => {
        const drawn = names.includes('moved') || names.includes('visible')
        return { box: drawn ? sense.measure(id) : undefined, folded: names.includes('visible') && sense.folded(id),
          focused: names.includes('focused') && sense.inside(id), token: names.includes('changed') ? token(id) : undefined,
          status: names.includes('status') ? sense.status?.(id) : undefined }
      }, viewport, (event, payload) => raise(event, payload as SignalPayload & Record<string, unknown>, fresh))
    })
  }).current
  // Without a raise (goal 25d: while a command previews) what is drawn says nothing of the live session's signals, so
  // what it was last told is kept.
  useLayoutEffect(() => {
    if (!raise) return
    if (!on.size) tracked.current.clear()
    else schedule()
  })
  const onResize = useRef(() => schedule(true)).current, onChange = useRef(() => schedule()).current
  const onPerson = useRef(() => { input.current = true }).current
  useEffect(() => {
    if (!listening || !raise) return
    const person = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const
    for (const type of person) window.addEventListener(type, onPerson, { passive: true, capture: true })
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onChange, { passive: true, capture: true })
    document.addEventListener('focusin', onChange)
    document.addEventListener('focusout', onChange)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onChange)
    observer?.observe(document.documentElement)
    return () => {
      for (const type of person) window.removeEventListener(type, onPerson, { capture: true })
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onChange, { capture: true })
      document.removeEventListener('focusin', onChange)
      document.removeEventListener('focusout', onChange)
      observer?.disconnect()
    }
  }, [listening, raise, onResize, onChange, onPerson])
  useEffect(() => () => {
    if (pending.current !== undefined) cancelAnimationFrame(pending.current)
    pending.current = undefined
  }, [])
  return useRef<SignalControls>({
    reset(capsule) { if (tracked.current.delete(capsule) && latest.current.raise) schedule() },
    retokenise(capsule) { tokens.current.held.delete(capsule); schedule() },
    // A capsule's state changed outside a commit of the view (a read became overdue): look again.
    refresh() { if (latest.current.raise && latest.current.on.size) schedule() },
    values(capsule) { const values = tracked.current.get(capsule)?.values; return values ? ordered(values) : undefined },
  }).current
}
