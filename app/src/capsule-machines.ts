// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012 IMP-0015
import { givenImage, object, setting, type AppImage, type Fields } from './image'
import { type MachineRun, type Runtime, type RuntimeInputs, type RuntimeSnapshot } from './runtime'

export type MachineKind = 'show' | 'pop_out'
export type CapsuleStates = Record<string, Partial<Record<MachineKind, string>>>
export const isShown = (state?: string) => state === 'visible'
export const isFloating = (state?: string) => state === 'floating'
export const floatingLabel = 'Floating'
const contracts = { show: ['hidden', 'visible'], pop_out: ['docked', 'floating'] }
export const machineStatesFor = (setting: string) => setting === 'behaviour.show_machine' ? contracts.show :
  setting === 'behaviour.pop_out_machine' ? contracts.pop_out : undefined

export function machineBindings(image: AppImage) {
  const show: Record<string, string> = {}, popOut: Record<string, string> = {}
  for (const [id, capsule] of Object.entries(image.capsules)) {
    if (capsule.renderer === 'bar' && (setting(capsule, 'behaviour.show') ?? 'always') !== 'always' &&
        (setting(capsule, 'behaviour.opens') ?? 'manual') === 'manual')
      show[id] = setting(capsule, 'behaviour.show_machine') as string
    if (setting(capsule, 'behaviour.pop_out') === true)
      popOut[id] = setting(capsule, 'behaviour.pop_out_machine') as string
  }
  return { show, popOut }
}

// lifecycle.runs_hidden (goal 2, TST-0013): the runtime reads no clock; a run's recorded time is the host's to give. So
// each program the app reads (an output named status or count) with a timed rule, a cycle or a timer, in it or in a
// program it uses, runs on a host clock of its own, which every session reads and the app keeps across sessions. It is
// evaluated at its clock's time whenever it is read. While the frame draws its status or count (watch), it is also
// evaluated at each of its own steps: its clock's origin plus a whole number of its shortest duration_ms, so the first
// comes at the next step, not a period after the watch began; a change tells only its watchers. Nothing evaluates a
// program nobody draws. While the program's capsule, or a capsule it lives in by home, resolves placement.shown false,
// its clock runs on when its lifecycle.runs_hidden resolves true, so restored it shows where its logic has got to; when
// that resolves false (the catalogue's default) its clock stops, so restored it resumes where it paused. A new session (a
// store refresh's, Hide's and Restore's included) first evaluates it at its clock's origin, so a cycle walks on exactly
// from where it started. A timer's state is the session's own, and the app gives a program no start signal of its own:
// in a new session a timer starts again from its next start, so its phase restarts. Steps fall on the shortest period's
// points, so a timer due between them (one started at an evaluation, or a longer period that isn't a multiple of the
// shortest) shows up to one step late.
export interface ProgramClock { origin: number; paused: number; since?: number }
export interface HostClock { clocks?: Map<string, ProgramClock>; now?: () => number }
const TIMED = new Set(['cycle', 'timer'])

// Each program the app reads with a timed rule, and the shortest duration_ms among its timed rules.
export function timedPrograms(image: AppImage): Map<string, number> {
  const programs = (image as unknown as { programs?: Record<string, { order?: { capsule: string }[] }> }).programs ?? {}
  const shortest = (program: string, seen: Set<string>): number | undefined => {
    if (seen.has(program) || !Object.hasOwn(programs, program)) return undefined
    seen.add(program)
    let least: number | undefined
    for (const node of programs[program].order ?? []) {
      const op = image.capsules[node.capsule]?.declaration.logic?.op as Fields | undefined
      const every = op?.duration_ms
      const ms = op?.name === 'use' && typeof op.component === 'string' ? shortest(op.component, seen)
        : TIMED.has(op?.name as string) && typeof every === 'number' && Number.isSafeInteger(every) && every >= 1 ? every
          : undefined
      if (ms !== undefined && (least === undefined || ms < least)) least = ms
    }
    return least
  }
  const timed = new Map<string, number>()
  for (const program of Object.keys(programs)) {
    if (!(image.capsules[program]?.ports ?? []).some(port => port.direction === 'out' && ['status', 'count'].includes(port.name)))
      continue
    const ms = shortest(program, new Set())
    if (ms !== undefined) timed.set(program, ms)
  }
  return timed
}

// The capsule, or a capsule it lives in by home, resolves placement.shown false.
function hiddenIn(image: AppImage, id: string): boolean {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at !== undefined && Object.hasOwn(image.capsules, at) && !seen.has(at);
    at = image.capsules[at].home?.capsule) {
    seen.add(at)
    if (setting(image.capsules[at], 'placement.shown') === false) return true
  }
  return false
}

export interface CapsuleMachines {
  bindings: ReturnType<typeof machineBindings>
  errors: CapsuleStates
  // What the runtime left out of this session, by capsule id, each shown on its own capsule (goal 6).
  leftOut: Record<string, string>
  draw(id: string): boolean
  status(program: string): string | undefined
  count(program: string): number | undefined
  state(id: string, kind: MachineKind): string | undefined
  states(): CapsuleStates
  press(id: string, kind: MachineKind): void
  // The capsule menu's Pop out or Dock entry (ticket 2529): menu.pop_out or menu.dock into the capsule's pop-out machine.
  // A long press opens the menu; it no longer reaches the machine.
  menuEntry(id: string, entry: 'pop_out' | 'dock'): void
  // While the frame draws a timed program's outputs: evaluates it at each of its steps and calls notify when they change.
  // Gives the function that stops watching. A program that isn't timed, or is paused, is never stepped.
  watch(program: string, notify: () => void): () => void
  // How many times a watched program's outputs have changed in this session, so a drawing can tell it has moved on.
  stamp(program: string): number
  close(): void
}

// One app session, with the capsule id selecting each machine instance. Only these two contracts interpret states.
// Started from the states of the machines on screen (a store refresh's new image), each capsule they drew is drawn again
// and taken to the state it had through its contract's own events; a machine that refuses one keeps its own state.
export function startCapsuleMachines(runtime: Runtime, image: AppImage, locale?: string, compiled = image,
  from: CapsuleStates = {}, host: HostClock = {}): CapsuleMachines {
  const bindings = machineBindings(image), errors: CapsuleStates = {}
  const { clocks = new Map<string, ProgramClock>(), now = Date.now } = host
  // Each timed program's clock, started at its first session; a hidden one whose runs_hidden isn't true stops it.
  const timed = timedPrograms(image), paused = new Set<string>(), wall = now()
  for (const program of timed.keys()) {
    let clock = clocks.get(program)
    if (!clock) clocks.set(program, clock = { origin: wall, paused: 0 })
    if (hiddenIn(image, program) && setting(image.capsules[program], 'lifecycle.runs_hidden') !== true) {
      paused.add(program)
      clock.since ??= wall
    } else if (clock.since !== undefined) {
      clock.paused += wall - clock.since
      clock.since = undefined
    }
  }
  const timeOf = (clock: ProgramClock) => (clock.since ?? now()) - clock.paused
  const session = runtime.open(givenImage(compiled), locale)
  const active = new Map<string, Partial<Record<MachineKind, string>>>()
  const started = new Set<string>()
  let snapshot: RuntimeSnapshot | undefined
  const machines = (image as unknown as { machines?: Record<string, { states: unknown; nodes: { capsule: string }[] }> }).machines
  const checked = (run: MachineRun, kind: MachineKind) => {
    if (run.failure != null) throw Error(`The capsule machine failed: ${JSON.stringify(run.failure)}`)
    if (!contracts[kind].includes(run.state)) throw Error(`The ${kind} machine returned an invalid state.`)
  }
  const inputsFor = (machine: string, id: string) => {
    // Host context is provided at declared ports, without naming a machine's guards or actions.
    const context: Record<string, unknown> = { 'event.target_matches': true, 'event.capsule': id }
    const inputs: RuntimeInputs = {}
    for (const node of machines?.[machine]?.nodes ?? []) {
      const declaration = image.capsules[node.capsule]?.declaration as unknown as { bindings?: {
        port: string; source: { kind: string; ref: string }
      }[] }
      for (const binding of declaration?.bindings ?? []) {
        if (binding.source.kind === 'context' && Object.hasOwn(context, binding.source.ref))
          (inputs[node.capsule] ??= {})[binding.port] = context[binding.source.ref]
      }
    }
    return inputs
  }
  function draw(id: string) {
    if (started.has(id) || !(Object.hasOwn(bindings.show, id) || Object.hasOwn(bindings.popOut, id))) return false
    started.add(id)
    snapshot = undefined
    for (const kind of ['show', 'pop_out'] as const) {
      const map = kind === 'show' ? bindings.show : bindings.popOut
      if (!Object.hasOwn(map, id)) continue
      const machine = map[id]
      try {
        const definition = machines?.[machine]
        if (typeof machine !== 'string' || !definition || !object(definition.states) ||
            Object.keys(definition.states).length !== contracts[kind].length ||
            !contracts[kind].every(state => Object.hasOwn(definition.states as object, state)))
          throw Error(`The ${kind} machine must have exactly ${contracts[kind].join('/')} states.`)
        checked(session.start(machine, inputsFor(machine, id), id), kind)
        active.set(id, { ...active.get(id), [kind]: machine })
      } catch (cause) { (errors[id] ??= {})[kind] = (cause as Error).message }
    }
    return true
  }
  const state = (id: string, kind: MachineKind) => {
    const machine = active.get(id)?.[kind]
    if (machine === undefined) return undefined
    snapshot ??= session.snapshot()
    return snapshot[machine]?.instances?.[id]?.state
  }
  function event(id: string, kind: MachineKind, event: string) {
    const machine = active.get(id)?.[kind]
    if (errors[id]?.[kind]) throw Error(errors[id][kind])
    if (machine === undefined) throw Error(`No ${kind} machine is bound to ${id}.`)
    // Refusals and failed runs preserve runtime state and leave the working capsule on screen.
    snapshot = undefined
    checked(session.event(machine, event, inputsFor(machine, id), id), kind)
  }
  // A program's own interface outputs, evaluated once for this session, or a timed program's once a tick. The app draws
  // the one named status as the capsule's status line and the one named count as its count badge (src/status-line.ts).
  // A refused or failed program has no values and draws neither.
  const evaluations = new Map<string, Record<string, unknown>>(), replayed = new Set<string>()
  const watchers = new Map<string, Set<() => void>>(), steps = new Map<string, ReturnType<typeof setTimeout>>()
  const stamps = new Map<string, number>()
  let closed = false
  const evaluate = (program: string): Record<string, unknown> => {
    try {
      const clock = timed.has(program) ? clocks.get(program) : undefined
      if (!clock) return session.evaluate(program).outputs ?? {}
      if (!replayed.has(program)) { replayed.add(program); session.evaluate(program, {}, clock.origin) }
      return session.evaluate(program, {}, timeOf(clock)).outputs ?? {}
    } catch { return {} /* A refused program has no outputs. */ }
  }
  // Evaluates the program now and says whether its outputs changed since its last evaluation.
  const refresh = (program: string) => {
    const before = evaluations.get(program), after = evaluate(program)
    evaluations.set(program, after)
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(after)) return false
    stamps.set(program, (stamps.get(program) ?? 0) + 1)
    return true
  }
  // Waits for the program's next step on its own clock, then evaluates it, tells its watchers of a change and waits again.
  const schedule = (program: string) => {
    const clock = clocks.get(program), every = timed.get(program)
    if (closed || !clock || every === undefined || paused.has(program)) return
    const elapsed = Math.max(0, timeOf(clock) - clock.origin)
    steps.set(program, setTimeout(() => {
      steps.delete(program)
      if (refresh(program)) for (const notify of [...watchers.get(program) ?? []]) notify()
      // A watcher that left, or a first one that arrived, inside notify has already stopped or started the chain.
      if (watchers.has(program) && !steps.has(program)) schedule(program)
    }, every - elapsed % every))
  }
  const output = (program: string, name: string) => {
    if (!evaluations.has(program)) evaluations.set(program, evaluate(program))
    const value = evaluations.get(program)![name] as { state?: string; value?: unknown } | undefined
    return value?.state === 'known' ? value.value : undefined
  }
  const status = (program: string) => {
    const text = output(program, 'status')
    return typeof text === 'string' && text !== '' ? text : undefined
  }
  const count = (program: string) => {
    const value = output(program, 'count')
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
  }
  for (const [id, kinds] of Object.entries(from)) {
    if (!draw(id)) continue
    for (const kind of ['show', 'pop_out'] as const) {
      const had = kinds[kind]
      try {
        if (had !== undefined && had !== state(id, kind))
          event(id, kind, kind === 'show' ? 'gesture.press' : isFloating(had) ? 'menu.pop_out' : 'menu.dock')
      } catch { /* A refused or failed event leaves the machine where it started. */ }
    }
  }
  return { bindings, errors, leftOut: session.leftOut ?? {}, draw, status, count, state,
    states: () => Object.fromEntries([...active].map(([id, kinds]) => [id,
      Object.fromEntries(Object.keys(kinds).map(kind => [kind, state(id, kind as MachineKind)]))])),
    press: (id, kind) => event(id, kind, 'gesture.press'),
    menuEntry: (id, entry) => event(id, 'pop_out', `menu.${entry}`),
    watch(program, notify) {
      if (!timed.has(program) || closed) return () => {}
      let watching = watchers.get(program)
      if (!watching) {
        watchers.set(program, watching = new Set())
        // A value read before the watch began may be a step behind: bring it up to date, then wait for the next step.
        refresh(program)
        schedule(program)
      }
      const mine = watching
      mine.add(notify)
      return () => {
        mine.delete(notify)
        if (mine.size || watchers.get(program) !== mine) return
        watchers.delete(program)
        clearTimeout(steps.get(program))
        steps.delete(program)
      }
    },
    stamp: program => stamps.get(program) ?? 0,
    close() {
      closed = true
      for (const step of steps.values()) clearTimeout(step)
      steps.clear()
      session.close()
    },
  }
}
