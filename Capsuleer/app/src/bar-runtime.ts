// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 REQ-0044 REQ-0045 REQ-0046 ARC-0012 ARC-0013 ARC-0021 IMP-0012 IMP-0015 IMP-0025
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FoldStore } from './fold'
import { type AppImage } from './image'
import type { Refusal } from './entries'
import { LastingHost } from './lasting'
import { loadRuntime, type Effect, type LiveRunInfo, type Trace } from './runtime'
import { storedRows, type StoredValueError } from './store'
import { compiledSource, isFloating, isShown, kinds, machineBindings, machineInputs, startCapsuleMachines, type CapsuleMachines, type CapsuleStates, type MachineKind,
  type ProgramClock } from './capsule-machines'
import { said } from './words'

// The page's device storage; none where the browser refuses it, so device values last as long as the page.
function deviceStorage(): Storage | undefined {
  try { return window.localStorage } catch { return undefined }
}
const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href

export interface BarRuntime {
  ready: boolean
  hasBindings: boolean
  has(id: string): boolean
  draw(id: string): void
  // A capsule program's interface output named status, or undefined when it has none (src/status-line.ts).
  status?(program: string): string | undefined
  // Its interface output named count, a whole number of at least 0, or undefined (src/status-line.ts).
  count?(program: string): number | undefined
  // Goal 28a: the value bound to a content capsule's input port (src/capsule-machines.ts input).
  input?(capsule: string, port: string): unknown
  // While a capsule draws a timed program's status or count: notify at each step that changes them, until the returned
  // function stops it; stamp counts those changes (src/capsule-machines.ts).
  watch?(program: string, notify: () => void): () => void
  stamp?(program: string): number
  isOpen(id: string): boolean
  setOpen(id: string, open: boolean): void
  error?: string
  // What the runtime left out of its session, by capsule id, as "CODE: reason" (goal 6); the frame shows each on its
  // capsule, or on the root while that capsule isn't drawn (src/App.tsx).
  leftOut?: Record<string, string>
  // With a kind, why that machine can't run; without, what the capsule's alert says: why any of its machines can't run,
  // where and why its last failed run failed (goal 13), and why a script it raised an event for failed (goal 14).
  errorFor(id: string, kind?: MachineKind): string | undefined
  // Goal 14: raises a catalogued event (layout.box) into the scripts that start on it, with the payload naming its capsule.
  // False when no session is open to take it. One raise per session: a caller that sees a new raise knows the session is
  // new and hasn't been told anything yet.
  // fresh: an independent input (a window resize) came since the last raise, so no run before it caused this one.
  // Goal 28e: files is the content of the files the person picked that the runs may read (file.opened's).
  raise?(event: string, payload: { capsule: string } & Record<string, unknown>, fresh?: boolean, files?: string[]): boolean
  // Goal 28b: a button control pressed runs the scripts whose button triggers name it; false when no session is open.
  press?(id: string): boolean
  // IMP-0005: whether a script's button trigger names the capsule (src/capsule-machines.ts pressable).
  pressable?(id: string): boolean
  // An input's value typed or picked (src/capsule-machines.ts enter): why its capsule doesn't take it, or undefined once
  // its event is raised; not_started when no session is open.
  enter?(id: string, value: unknown): Refusal | 'not_started' | undefined
  // A switch flipped or a value field changed sets its variable: the reason it was refused, or undefined once it is set.
  setVariable?(id: string, value: unknown): string | undefined
  // Goal 15: a capsule's token, worked out by the session on screen against the stored values the image's layers take
  // (decision capsule_signals), or undefined while no session is open or the runtime refuses it. A new session or new
  // stored values give a new function, so a caller holding tokens knows to work them out again (src/signals.ts).
  token?(capsule: string): string | undefined
  // The trace of a capsule's failed machine run, which its alert offers to show (goal 13).
  traceFor?(id: string): Trace | undefined
  // BRN-0130: the capsule's script runs under way, its triggers dropped since it was idle, and cancelling a run.
  runsFor?(id: string): LiveRunInfo[]
  droppedFor?(id: string): number
  cancelRun?(run: number): void
  // REQ-0013: the answer or failure of the effect a waiting live run waits at (src/web-effects.tsx); why it was refused.
  complete?(run: number, step: string, outputs: Record<string, unknown>): string | undefined
  // REQ-0014: the store's image revision the machines on screen run (store.image when they started, or when a new image
  // kept them), so a host that changed the world can wait until an event it raises reaches the session that shows it.
  imageRevision?(): number | undefined
  popOut(id: string): string | undefined
  floating(id: string): boolean
  hasPopOut(id: string): boolean
  // The capsule menu's Pop out (docked) or Dock (floating) entry, into the capsule's pop-out machine (ticket 2529).
  menuEntry(id: string, entry: 'pop_out' | 'dock'): void
  // A capsule's drag machine or the app root's layout-switch machine (decision drag_and_layout_machines): its state, and
  // an event into it with what its guard reads. send gives the state left and the state reached, or nothing while no
  // machines run or when the machine can't run (its error then shows on the capsule).
  machineState(id: string, kind: 'drag' | 'layout'): string | undefined
  send(id: string, kind: 'drag' | 'layout', event: string, allowed: boolean): { from: string; to: string } | undefined
  // A person or world value the store refused to keep, under its variable's id (src/lasting.ts).
  lastingErrors?: StoredValueError[]
  // Each effect a live machine run hands the app, with the capsule whose machine ran, until the returned function stops
  // it (src/effect-handlers.tsx, goal 13).
  onEffect?(take: (effect: HandedEffect) => void): () => void
  // Hands effects to everyone onEffect has given them to, as a run of the capsule's machine does: how a command's effect
  // runs once the person approves it (goal 25c).
  // request names the effect request the person approved, when the effect is one (goal 28e's file save runs on it).
  hand?(effects: Effect[], capsule: string, files?: Record<string, string>, request?: number, run?: number): void
}
// files: the content the run's csv_write made, by hash (goal 28e); request: the approved request it carries out; run: the
// live run that handed it over, which waits at an effect that gives an answer (REQ-0013).
export type HandedEffect = Effect & { capsule: string; files?: Record<string, string>; request?: number; run?: number }

// One session per loaded image. React requests redraws; state comes from the capsule's runtime instance.
// Stored settings affect bindings; the runtime still opens the unmodified compiled image (ticket 1596).
// A new image, such as the one a store refresh brings after every save, keeps the machines on screen until its own have
// started, and those start from the states the machines on screen had, so an open bar stays open.
// Timed programs (lifecycle.runs_hidden, src/capsule-machines.ts) keep one clock each across every session of the page.
// Their steps redraw only the capsules that watch them, never the whole frame.
// Variables that outlast a run keep their values across every session of the page, and beyond it as their lifetimes say
// (src/lasting.ts): store is where person and world values are kept.
// app: the app the page draws, whose scripts alone start (goal 28f, src/capsule-machines.ts HostClock).
export function useBarRuntime(image: AppImage | undefined, locale: string, compiled: AppImage | undefined = image, store?: FoldStore,
  app?: string): BarRuntime {
  const bindings = useMemo(() => image ? machineBindings(image) : { show: {}, popOut: {} }, [image])
  const [loaded, setLoaded] = useState<{ machines?: CapsuleMachines; error?: string }>({})
  // The machines on screen, which the next session's machines start from and replace.
  const installed = useRef<CapsuleMachines | undefined>(undefined)
  const clocks = useRef(new Map<string, ProgramClock>())
  const [lastingErrors, setLastingErrors] = useState<StoredValueError[]>([])
  const lasting = useRef<LastingHost | undefined>(undefined)
  const [version, redraw] = useState(0)
  const takers = useRef(new Set<(effect: HandedEffect) => void>())
  // REQ-0014: the store as this render has it, and the image revision of the machines on screen.
  const storeNow = useRef(store)
  storeNow.current = store
  const installedImage = useRef<number | undefined>(undefined)
  const hand = useCallback((effects: Effect[], capsule: string, files?: Record<string, string>, request?: number, run?: number) => {
    for (const effect of effects) for (const take of [...takers.current])
      take({ ...effect, capsule, ...files && { files }, ...request !== undefined && { request }, ...run !== undefined && { run } })
  }, [])
  const onEffect = useCallback((take: (effect: HandedEffect) => void) => {
    takers.current.add(take)
    return () => { takers.current.delete(take) }
  }, [])
  lasting.current ??= new LastingHost(deviceStorage(), setLastingErrors, () => {
    if (installed.current) { installed.current.retake(); redraw(previous => previous + 1) }
  })
  // Before a new image's session opens, so it starts from the newest store rows. When the rows change the page's values
  // without a new image (a reset, a refused save, another page's write), the session on screen takes them, as it does
  // when a save reads the store first (src/lasting.ts taken).
  useEffect(() => { lasting.current!.adopt(store) }, [store])
  // Issue #935: while a change is not yet settled in the store, the browser asks before the page is left (in its own
  // words), since closing the browser itself would lose it on every other browser and device.
  useEffect(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (!lasting.current?.unsettled) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', leaving)
    return () => window.removeEventListener('beforeunload', leaving)
  }, [])
  const { machines, error } = loaded
  useEffect(() => {
    const read = () => installed.current?.states() ?? {}
    window.capsuleMachines = read
    return () => { installed.current = undefined; if (window.capsuleMachines === read) delete window.capsuleMachines }
  }, [])
  // Machines close once the screen draws their replacement, or none, so nothing drawn reaches a closed session.
  useEffect(() => () => machines?.close(), [machines])
  // The compiled image's source (compiledSource), locale and machine inputs (machineInputs) of the machines on screen: a
  // new image that changes none of them (a live update of other stored values, or the store's image re-emitted after it)
  // keeps those machines, as the runtime would open the same session (goal 27d, TST-0020: on the CAS world a new session
  // took most of each update's time). After a failure the next image tries again.
  const opening = useRef<{ compiled?: AppImage; locale?: string; inputs: string; app?: string }>(undefined)
  useEffect(() => {
    if (!image) return
    const inputs = machineInputs(image)
    const on = opening.current
    if (installed.current && on && on.locale === locale && on.inputs === inputs && on.app === app
      && (on.compiled === compiled || (on.compiled && compiled && compiledSource(on.compiled) === compiledSource(compiled)))) {
      installedImage.current = storeNow.current?.image
      return
    }
    const opensFor = storeNow.current?.image
    const controller = new AbortController()
    let cancelled = false, opened: CapsuleMachines | undefined
    void (async () => {
      try {
        const runtime = await loadRuntime(await fetch(runtimeUrl, { signal: controller.signal }))
        if (cancelled) return
        opened = startCapsuleMachines(runtime, image, locale, compiled, installed.current?.states(),
          { clocks: clocks.current, lasting: lasting.current, effects: (effects, capsule, files, run) => hand(effects, capsule, files, undefined, run),
            woke: () => redraw(previous => previous + 1), app })
        // The new session wakes script timers from now on; the one it replaces stops (goal 28d).
        installed.current?.rest()
        installed.current = opened; opening.current = { compiled, locale, inputs, app }; setLoaded({ machines: opened }); opened = undefined
        installedImage.current = opensFor
      } catch (cause) {
        opened?.close(); opened = undefined
        if (!cancelled) opening.current = undefined
        // A failure keeps the machines on screen, if any, and their states for the next image, with its error beside them.
        if (!cancelled) setLoaded({ machines: installed.current, error: said('cas.logic.failed', { reason: (cause as Error).message }) })
      }
    })()
    return () => { cancelled = true; controller.abort(); opened?.close() }
  }, [image, compiled, locale, app])
  const watch = useCallback((program: string, notify: () => void) => machines?.watch(program, notify) ?? (() => {}), [machines])
  const draw = useCallback((id: string) => {
    if (machines?.draw(id)) redraw(previous => previous + 1)
  }, [machines])
  // What the machines on screen bind, so the frame and the menu offer only what they can run; until a new image's own
  // machines have started, its bindings aren't theirs (triage 2026-11-08, pop-out binding gap). With none, the image's.
  const bound = machines?.bindings ?? bindings
  // A raised event goes to the machines on screen, whose identity raise keeps: one raise, one session, so a caller that
  // sees a new raise knows the session is new and tells it everything (src/spatial.ts). Machines on their way out may take
  // one more, which their replacement doesn't inherit. Any script that ran may have set what capsules show, or what the
  // capsule's alert says, so the frame draws again; an event no script starts on draws nothing.
  const raise = useCallback((event: string, payload: { capsule: string } & Record<string, unknown>, fresh?: boolean, files?: string[]) => {
    if (!machines) return false
    if (machines.raise(event, payload, fresh, files) > 0) redraw(previous => previous + 1)
    return true
  }, [machines])
  // A press or a set changes what the page shows (a script's outputs, a variable a chip reads), so the frame draws again.
  const press = useCallback((id: string) => {
    if (!machines) return false
    machines.pressed(id)
    redraw(previous => previous + 1)
    return true
  }, [machines])
  const enter = useCallback((id: string, value: unknown) => {
    if (!machines) return 'not_started' as const
    try { return machines.enter(id, value) } finally { redraw(previous => previous + 1) }
  }, [machines])
  const setVariable = useCallback((id: string, value: unknown) => {
    if (!machines) return said('cas.logic.not_open')
    try { machines.setVariable(id, value); return undefined } catch (cause) { return (cause as Error).message }
    finally { redraw(previous => previous + 1) }
  }, [machines])
  const rows = useMemo(() => store?.values ? storedRows(store.values, store.address.profile, locale) : [], [store, locale])
  const token = useCallback((capsule: string) => machines?.token(capsule, rows), [machines, rows])
  // Events go to the newest machines. A replacement takes its states from the machines on screen as it starts, so an
  // event that reached those after that, before the screen draws the replacement, would be lost (a store refresh while
  // a bar is open opens a new session, and Escape then left the bar open).
  const run = (act: (current: CapsuleMachines) => void) => {
    const current = installed.current ?? machines
    if (!current) return
    try { act(current) } catch { /* Refused events leave the screen unchanged. */ }
    finally { redraw(previous => previous + 1) }
  }
  return useMemo(() => ({
    ready: !!machines || error !== undefined,
    hasBindings: Object.keys(bound.show).length + Object.keys(bound.popOut).length > 0,
    // A bar the new image no longer binds draws as that image says (always shown) rather than through a machine on its way out.
    has: id => Object.hasOwn(bound.show, id) && Object.hasOwn(bindings.show, id),
    draw,
    status: program => machines?.status(program),
    count: program => machines?.count(program),
    input: (capsule, port) => machines?.input(capsule, port),
    watch,
    stamp: program => machines?.stamp(program) ?? 0,
    isOpen: id => isShown(machines?.state(id, 'show')),
    setOpen(id, open) { run(current => { current.draw(id); if (isShown(current.state(id, 'show')) !== open) current.press(id, 'show') }) },
    error,
    leftOut: machines?.leftOut,
    errorFor(id, kind) {
      if (kind) return machines?.errors[id]?.[kind]
      const said = [...kinds.map(k => machines?.errors[id]?.[k] ?? machines?.failures[id]?.[k]?.message),
        ...Object.values(machines?.scriptFailures[id] ?? {})]
      return [...new Set(said.filter(Boolean))].join(' ') || undefined
    },
    raise,
    press,
    pressable: id => machines?.pressable(id) ?? false,
    enter,
    setVariable,
    token,
    traceFor: id => kinds.map(kind => machines?.failures[id]?.[kind]?.trace).find(Boolean)
      ?? Object.values(machines?.scriptTraces[id] ?? {})[0],
    runsFor: id => machines?.runs(id) ?? [],
    droppedFor: id => machines?.dropped(id) ?? 0,
    cancelRun: id => run(current => current.cancel(id)),
    complete(id, step, outputs) {
      const current = installed.current ?? machines
      if (!current) return said('cas.logic.not_open')
      try { return current.complete(id, step, outputs) } finally { redraw(previous => previous + 1) }
    },
    imageRevision: () => installedImage.current,
    popOut: id => machines?.state(id, 'pop_out'),
    floating: id => isFloating(machines?.state(id, 'pop_out')),
    hasPopOut: id => !!machines && Object.hasOwn(bound.popOut, id),
    menuEntry: (id, entry) => run(current => current.menuEntry(id, entry)),
    machineState: (id, kind) => machines?.state(id, kind),
    send(id, kind, event, allowed) {
      let moved: { from: string; to: string } | undefined
      run(current => { moved = current.send(id, kind, event, allowed) })
      return moved
    },
    lastingErrors,
    onEffect,
    hand,
  }), [bindings, bound, machines, error, draw, watch, raise, press, enter, setVariable, token, version, lastingErrors, onEffect, hand])
}

declare global { interface Window { capsuleMachines?: () => CapsuleStates } }
