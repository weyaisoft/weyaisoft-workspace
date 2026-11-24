// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 REQ-0044 REQ-0045 REQ-0046 ARC-0012 ARC-0013 ARC-0021 IMP-0012 IMP-0015 IMP-0025
import { appsByReach, givenImage, object, setting, type AppImage, type Fields, typedTextBytes } from './image'
import { bindingOf, outputRef } from './content'
import { refusal, type Refusal } from './entries'
import { isState, type Effect, type Kept, type KeptAddress, type Lasting, type LiveReply, type LiveRunInfo, type MachineRun, type Runtime, type RunChain, type RuntimeSession, type ScriptRun, type RuntimeInputs, type RuntimeSnapshot, type StoredRow, type Trace } from './runtime'
import { failure, said, said as say } from './words'

// Each engine mechanic a machine decides (decisions capsules_name_their_machines, drag_and_layout_machines): the setting
// that names its machine and the exact states the app reads. capc checks the same table (resolve.rs MACHINE_SETTINGS).
export type MachineKind = 'show' | 'pop_out' | 'drag' | 'layout'
export type CapsuleStates = Record<string, Partial<Record<MachineKind, string>>>
// A machine run that failed (goal 13): what the capsule says, and the run's trace when the runtime could write it.
export interface MachineFailure { message: string; trace?: Trace }
export type CapsuleFailures = Record<string, Partial<Record<MachineKind, MachineFailure>>>
class RunFailed extends Error { constructor(readonly failure: MachineFailure) { super(failure.message) } }
// Where and why a run failed, read from its failure and the trace step that failed (the last one whose error code is
// the failure's). A trace that stops before that step, because a secret decided the run, names no step.
export function failureMessage(run: MachineRun) {
  if (run.secret) return said('cas.machine.failed.secret')
  const failure = (object(run.failure) ? run.failure : {}) as { code?: unknown; reason?: unknown }
  const code = typeof failure.code === 'string' ? failure.code : undefined
  const step = code === undefined ? undefined : [...run.trace?.steps ?? []].reverse().find(step => step.error_code === code)
  const reason = typeof failure.reason === 'string' ? failure.reason : JSON.stringify(run.failure)
  return said(step ? 'cas.machine.failed.at' : 'cas.machine.failed', { capsule: step?.capsule, reason, code: code ? said('cas.machine.code', { code }) : '' })
}
export const isShown = (state?: string) => state === 'visible'
export const isFloating = (state?: string) => state === 'floating'
export const isDragging = (state?: string) => state === 'dragging'
export const isChoosing = (state?: string) => state === 'choosing'
export const floatingLabel = 'cas.app.floating'
const contracts: Record<MachineKind, string[]> = { show: ['hidden', 'visible'], pop_out: ['docked', 'floating'],
  drag: ['resting', 'dragging'], layout: ['settled', 'choosing'] }
const settings: Record<MachineKind, string> = { show: 'behaviour.show_machine', pop_out: 'behaviour.pop_out_machine',
  drag: 'behaviour.drag_machine', layout: 'behaviour.layout_machine' }
export const kinds = Object.keys(contracts) as MachineKind[]
export const machineStatesFor = (setting: string): string[] | undefined => {
  const kind = kinds.find(k => settings[k] === setting)
  return kind && contracts[kind]
}
// The event that takes a restored machine to the state it had: bar and pop-out as before, a drag back to dragging or
// resting, the layout switch back to choosing or settled.
const reach: Record<MachineKind, (had: string) => string> = {
  show: () => 'gesture.press', pop_out: had => isFloating(had) ? 'menu.pop_out' : 'menu.dock',
  drag: had => isDragging(had) ? 'gesture.grab' : 'gesture.cancel',
  layout: had => isChoosing(had) ? 'layout.hold' : 'layout.cancel',
}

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
// each program with a timed rule, a cycle or a timer, or the clock op or a cache (BRN-0120), in it or in a program it uses,
// runs on a host clock of its own, which every session reads and the app keeps across sessions. It is evaluated at its clock's time
// whenever it is read. While the frame draws its outputs (watch: its status or count, or a content port bound to one),
// it is also evaluated at each of its own steps: its clock's origin plus a whole number of its shortest duration_ms (a
// second for the clock op, which shows the time to the second, and for a cache, whose kept value ages out on that
// second), so the first comes at the next step, not a period after
// the watch began; a change tells only its watchers. Nothing evaluates a program nobody draws. While the program's
// capsule, or a capsule it lives in by home, resolves placement.shown false, its clock runs on when its
// lifecycle.runs_hidden resolves true, so restored it shows where its logic has got to; when that resolves false (the
// catalogue's default) its clock stops, so restored it resumes where it paused. A program whose only time-keeping is the
// clock op or a cache never pauses: what it shows is the time now, and a cached value ages with the data it stands for. A new session (a store refresh's, Hide's and Restore's included)
// first evaluates it at its clock's origin, so a cycle walks on exactly from where it started. A program's own timer
// rule is a lasting value the page keeps on the device (its next due time on the program's clock), so a new session keeps
// its phase, and so does a reload unless its clock had paused (a reload starts the clocks again); it shows due only at its
// program's next step.
// Goal 28d: a script's timer is kept the same way, and woken. Script runs are recorded at the wall clock's time. A timer a script
// starts is a lasting value the page keeps on the device (its next due time, src/lasting.ts), and the session that is on
// screen wakes the script's timer triggers at exactly that time, with a recorded time of the due time or later, so a
// timer keeps its phase across a store refresh, Hide and Restore, a reload and an app restart; one due while the app was
// closed wakes once as the next session starts. Of two pages on the device with it on screen, one wakes it (#608). What the wake leaves is kept, programs read it again, watched timed
// programs are evaluated at once, and the host draws again.
export interface ProgramClock { origin: number; paused: number; since?: number }
// What the page keeps of variables that outlast a run (decision variable_lifetimes, src/lasting.ts): the values to give
// a new session, what each run leaves (with how to run it again), and the kept values a session refused, which the page forgets.
// wake runs a script timer's wake alone among this device's pages, once the page has read the device's values again, and
// tells it whether they changed (#608).
export interface LastingKeeper {
  kept(): Kept[]; record(lasting: Lasting[], again?: Again): void; forget(refused: KeptAddress[]): void
  wake?(timer: string, work: (changed: boolean) => void): Promise<unknown>
}
// A run made again from the values given, in a session of its own: every lasting value it then holds, or undefined when
// it fails, is refused or can't be made again. A save the store refused because a value moved since it was read runs
// what it saves again over the store's newest values (src/lasting.ts).
export type Again = (kept: Kept[]) => Lasting[] | undefined
// effects takes what a live run asks the app to do, with the capsule whose machine ran (decision effect_handlers_in_cas).
// woke: a script's timer woke it, and what the page shows may have changed.
// app: the app the page draws (goal 28f). A script in another app never starts in this session: no button, event or
// timer of its is heard, so one app's scripts and timers never run, or write, while another is open. A loose script is
// the app's its references reach (capc keeps one from tying two apps together, R_APP_REACH); one that reaches none is
// heard as before.
// files: the content a script run's csv_write made, by hash, for a save_file among its effects (goal 28e).
export interface HostClock {
  clocks?: Map<string, ProgramClock>; now?: () => number; lasting?: LastingKeeper
  // run: the live run that handed them over, which waits at an effect that gives an answer until complete (REQ-0013).
  effects?: (effects: Effect[], capsule: string, files?: Record<string, string>, run?: number) => void
  woke?: () => void
  app?: string
}
const TIMED = new Set(['cycle', 'timer'])
// The step of a program that reads the clock op (it shows the time to the second) or keeps a value in a cache (the value
// ages out within a second of its max_age_ms).
const CLOCK_STEP = 1000
const WALL = new Set(['clock', 'cache'])
// The longest wait setTimeout keeps: a longer one fires at once, so a wake further off waits this long and again.
const LONGEST_WAIT = 2 ** 31 - 1

// Each timed program: the shortest step among its timed rules, and whether the clock op or a cache is its only time-keeping.
function timing(image: AppImage): Map<string, { every: number; wall: boolean }> {
  const programs = (image as unknown as { programs?: Record<string, { order?: { capsule: string }[] }> }).programs ?? {}
  const walk = (program: string, seen: Set<string>): { least?: number; ruled: boolean } => {
    if (seen.has(program) || !Object.hasOwn(programs, program)) return { ruled: false }
    seen.add(program)
    let least: number | undefined, ruled = false
    for (const node of programs[program].order ?? []) {
      const op = image.capsules[node.capsule]?.declaration.logic?.op as Fields | undefined
      const every = op?.duration_ms
      let ms: number | undefined
      if (op?.name === 'use' && typeof op.component === 'string') {
        const used = walk(op.component, seen)
        ms = used.least
        ruled ||= used.ruled
      } else if (TIMED.has(op?.name as string) && typeof every === 'number' && Number.isSafeInteger(every) && every >= 1) {
        ms = every
        ruled = true
      } else if (WALL.has(op?.name as string)) ms = CLOCK_STEP
      if (ms !== undefined && (least === undefined || ms < least)) least = ms
    }
    return { least, ruled }
  }
  const timed = new Map<string, { every: number; wall: boolean }>()
  for (const program of Object.keys(programs)) {
    const { least, ruled } = walk(program, new Set())
    if (least !== undefined) timed.set(program, { every: least, wall: !ruled })
  }
  return timed
}
// Each timed program and its step.
export function timedPrograms(image: AppImage): Map<string, number> {
  return new Map([...timing(image)].map(([program, { every }]) => [program, every]))
}
// A timed program the frame pauses while it is hidden: one with a timed rule whose lifecycle.runs_hidden isn't true.
function pausable(image: AppImage, program: string, wall: boolean) {
  return !wall && hiddenIn(image, program) && setting(image.capsules[program], 'lifecycle.runs_hidden') !== true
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
// What a session's machines take from the drawn image rather than the compiled one, which the runtime opens (goal 27d,
// TST-0020): the machine each capsule names for each kind, the bars and pop-outs that bind one, and the timed programs a
// hidden capsule pauses. A new drawn image that leaves this as it was (stored values for anything else) needs no new
// session, so the host keeps the machines on screen.
export function machineInputs(image: AppImage): string {
  const named: Record<string, unknown[]> = {}
  for (const [id, capsule] of Object.entries(image.capsules)) {
    const names = kinds.map(kind => setting(capsule, settings[kind]))
    if (names.some(name => name !== undefined)) named[id] = names
  }
  const paused = [...timing(image)].filter(([program, { wall }]) => pausable(image, program, wall)).map(([program]) => program)
  return JSON.stringify([machineBindings(image), named, paused])
}

// What a session opens from a compiled image (givenImage), as text: the store re-emits its image after every save, the
// same text when the save changed only stored values (a stored layer holds no value) but for the world revision it was
// emitted at, which only a run's trace names, so two compiled images with the same source open the same session (goal
// 27d, TST-0020). A save of a person or world value keeps the session, so what its programs keep (a cache's last value,
// BRN-0120) lasts. Worked out once per compiled image.
const sources = new WeakMap<AppImage, string>()
export function compiledSource(compiled: AppImage): string {
  let source = sources.get(compiled)
  if (source === undefined) {
    const { world_revision: _, ...opened } = givenImage(compiled) as Record<string, unknown>
    sources.set(compiled, source = JSON.stringify(opened))
  }
  return source
}

export interface CapsuleMachines {
  bindings: ReturnType<typeof machineBindings>
  errors: CapsuleStates
  // The last failed run of each capsule's machines, with its trace; a later run of that machine that succeeds clears it.
  failures: CapsuleFailures
  // What the runtime left out of this session, by capsule id, each shown on its own capsule (goal 6).
  leftOut: Record<string, string>
  draw(id: string): boolean
  status(program: string): string | undefined
  count(program: string): number | undefined
  // Goal 28a: the value bound to a content capsule's input port (src/content.ts): a shared variable's, as a run of this
  // session would read it, or a program's interface output, evaluated as its status is. Undefined while it has none.
  input(capsule: string, port: string): unknown
  state(id: string, kind: MachineKind): string | undefined
  states(): CapsuleStates
  press(id: string, kind: MachineKind): void
  // The capsule menu's Pop out or Dock entry (ticket 2529): menu.pop_out or menu.dock into the capsule's pop-out machine.
  // A long press opens the menu; it no longer reaches the machine.
  menuEntry(id: string, entry: 'pop_out' | 'dock'): void
  // An event into the capsule's drag machine, or the app root's layout-switch machine, started from the machine its
  // setting names the first time; allowed is what its guard reads (event.target_matches). Gives the state it left and
  // the state it is in; a refused event leaves both the same. Throws when the machine can't run.
  send(id: string, kind: 'drag' | 'layout', event: string, allowed: boolean): { from: string; to: string }
  // While the frame draws a timed program's outputs: evaluates it at each of its steps and calls notify when they change.
  // Gives the function that stops watching. A program that isn't timed, or is paused, is never stepped.
  watch(program: string, notify: () => void): () => void
  // How many times a watched program's outputs have changed in this session, so a drawing can tell it has moved on.
  stamp(program: string): number
  // A newer session has replaced this one on screen: it stops waking script timers, which the newer one wakes.
  rest(): void
  // The page's kept values changed outside this session's runs (a store read, a reset, a refused save, another page on
  // this device): the session takes exactly them, so a value the page no longer holds goes back to its declared value.
  retake(): void
  // Goal 14 (ARC-0020): runs each script that starts on the catalogued event from the capsule the payload names (its
  // trigger's from, #584), from its trigger step, with the payload, in the step after the host raised it. Its effects
  // reach the app as a machine run's do, under the capsule the payload names; a run that fails or is refused keeps why
  // there, by script, until that script's next run for it finishes.
  // Returns how many scripts it ran, so the host draws again only when something may have changed. Each script's run
  // for the capsule continues the causal chain its last one gave back (decision host_raised_chains), unless fresh says
  // an independent input came first; a person's event to any machine ends every chain.
  // Goal 28e: files is the content of the files the person picked that the runs may read (file.opened's), given with
  // each run and again when a save runs it again, so the run reads the same bytes.
  raise(event: string, payload: { capsule: string } & Record<string, unknown>, fresh?: boolean, files?: string[]): number
  // Goal 28b: gesture.press on a button control runs each script whose button trigger names it, as raise runs an event's
  // scripts, a person's input starting fresh chains. Returns how many it ran.
  pressed(id: string): number
  // IMP-0005: whether a script's button trigger names the capsule, so a press on it runs something.
  pressable(id: string): boolean
  // An input's value, typed or picked: raises input.<kind> with its capsule and value as raise does, a person's input
  // starting fresh chains, once the capsule's props (renderer-contracts.json input) take it; else why they don't, and
  // nothing is raised.
  enter(id: string, value: unknown): Refusal | undefined
  // A switch or value field sets its variable: the session takes it as a value the host keeps (the ABI's keep op), with
  // every other value the page keeps, and the page keeps it where its lifetime says. Throws the runtime's reason when
  // the value doesn't fit the variable.
  setVariable(id: string, value: unknown): void
  scriptFailures: Record<string, Record<string, string>>
  // BRN-0130 O1: the trace of each script's failed run, by capsule then script, beside its failure; none when a secret
  // decided the run, since the trace withholds what the failure would say.
  scriptTraces: Record<string, Record<string, Trace>>
  // BRN-0130: the runs of scripts for the capsule still under way, waiting at a step or queued behind one, oldest first;
  // how many of its triggers were dropped since it was last idle (on_retrigger drop, or a full queue); and cancelling one
  // by its id, as its owner. A runtime without live runs has none.
  runs(capsule: string): LiveRunInfo[]
  dropped(capsule: string): number
  cancel(run: number): void
  complete(run: number, step: string, outputs: Record<string, unknown>): string | undefined
  // Goal 15: the capsule's token from this session against the stored values given, or undefined when the runtime
  // refuses it or the session has closed (decision capsule_signals).
  token(capsule: string, stored: StoredRow[]): string | undefined
  close(): void
}

// One app session, with the capsule id selecting each machine instance. Only these two contracts interpret states.
// Started from the states of the machines on screen (a store refresh's new image), each capsule they drew is drawn again
// and taken to the state it had through its contract's own events; a machine that refuses one keeps its own state.
export function startCapsuleMachines(runtime: Runtime, image: AppImage, locale?: string, compiled = image,
  from: CapsuleStates = {}, host: HostClock = {}): CapsuleMachines {
  const bindings = machineBindings(image), errors: CapsuleStates = {}, failures: CapsuleFailures = {}
  const { clocks = new Map<string, ProgramClock>(), now = Date.now, lasting, effects: handle, woke, app } = host
  // Each timed program's clock, started at its first session; a hidden one whose runs_hidden isn't true stops it.
  const timings = timing(image), timed = timedPrograms(image), paused = new Set<string>(), wall = now()
  // #742: whether any variable's starting value is written as of a day, so programs read it at the time now.
  const dated = Object.values(image.capsules).some(c => c.declaration.logic?.op?.as_of !== undefined)
  for (const [program, { wall: walled }] of timings) {
    let clock = clocks.get(program)
    if (!clock) clocks.set(program, clock = { origin: wall, paused: 0 })
    if (pausable(image, program, walled)) {
      paused.add(program)
      clock.since ??= wall
    } else if (clock.since !== undefined) {
      clock.paused += wall - clock.since
      clock.since = undefined
    }
  }
  const timeOf = (clock: ProgramClock) => (clock.since ?? now()) - clock.paused
  // The page keeps every person-state row the store holds (folds among them); a session is given only the state fields
  // a state_set of its image writes (goal 28c), so what it reports back is what its scripts keep.
  const written = new Set(Object.values(image.capsules).flatMap(capsule => {
    const op = (capsule.declaration as { logic?: { op?: { name?: string; capsule?: string; field?: string } } }).logic?.op
    return op?.name === 'state_set' ? [JSON.stringify([op.capsule, op.field])] : []
  }))
  const keptFor = (kept: Kept[]) => kept.filter(entry => !isState(entry) || written.has(JSON.stringify([entry.capsule, entry.field])))
  const session = runtime.open(givenImage(compiled), locale, keptFor(lasting?.kept() ?? []))
  if (session.keptRefused?.length) lasting?.forget(session.keptRefused)
  // The shared variables' values this session holds beyond their declared ones: what the page kept, then what runs leave.
  const shared = new Map<string, unknown>()
  const hold = (values: (Kept | Lasting)[]) => {
    for (const entry of values) if (!isState(entry) && entry.instance == null) shared.set(entry.variable, entry.value)
  }
  hold(lasting?.kept() ?? [])
  // While machines are taken back to the states they had on screen, what their actions leave isn't kept: the page's
  // values are given back afterwards, so a replayed entry action doesn't count twice.
  let replaying = false
  const active = new Map<string, Partial<Record<MachineKind, string>>>()
  const started = new Set<string>()
  let snapshot: RuntimeSnapshot | undefined
  const machines = (image as unknown as { machines?: Record<string, { states: unknown; nodes: { capsule: string }[];
    transitions?: { event?: string }[] }> }).machines
  // Every run is traced, so a run that fails can show where and why; each gets its own run id.
  let runs = 0
  const traced = () => `cas.run.${++runs}`
  // A run again from the values given, in a session opened from them. Its effects reached the app when it first ran, so
  // none go anywhere now; the runtime reads no clock and draws no random number in a run, so the same trigger, input and
  // recorded time over the same values make the same change.
  const again = (act: (scratch: RuntimeSession, kept: Kept[]) => { failure: unknown; lasting?: Lasting[] } | undefined): Again => kept => {
    let scratch: RuntimeSession | undefined
    try {
      scratch = runtime.open(givenImage(compiled), locale, keptFor(kept))
      const run = act(scratch, keptFor(kept))
      return run && run.failure == null ? run.lasting ?? [] : undefined
    } catch { return undefined } finally { scratch?.close() }
  }
  const checked = (run: MachineRun, id: string, kind: MachineKind, rerun?: Again) => {
    // BRN-0130: its after_ms transitions are woken on the recorded time each run says they fall due, as an app's own
    // machine's are. A failed run reports the due time it kept.
    wakeAt(JSON.stringify([id, kind]), run.due, at => wakeCapsule(id, kind, at))
    if (run.failure != null) {
      const failure = { message: failureMessage(run), ...run.trace && { trace: run.trace } }
      ;(failures[id] ??= {})[kind] = failure
      throw new RunFailed(failure)
    }
    delete failures[id]?.[kind]
    if (!contracts[kind].includes(run.state)) throw failure('cas.machine.state', { kind })
    if (run.lasting && !replaying) commit(run.lasting, rerun)
    // A replayed run already did what it asked when it first ran, so only a live run's effects reach the app.
    if (run.effects?.length && !replaying) handle?.(run.effects, id)
  }
  const inputsFor = (machine: string, id: string, allowed = true) => {
    // Host context is provided at declared ports, without naming a machine's guards or actions.
    const context: Record<string, unknown> = { 'event.target_matches': allowed, 'event.capsule': id }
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
  // Starts the capsule's instance of the machine its setting names; a machine that can't run keeps its error.
  function begin(id: string, kind: MachineKind, machine: unknown) {
    snapshot = undefined
    try {
      const definition = typeof machine === 'string' ? machines?.[machine] : undefined
      if (typeof machine !== 'string' || !definition || !object(definition.states) ||
          Object.keys(definition.states).length !== contracts[kind].length ||
          !contracts[kind].every(state => Object.hasOwn(definition.states as object, state)))
        throw failure('cas.machine.states', { kind, states: contracts[kind].join('/') })
      // Recorded at the wall clock's time, as a script run is; made again, at the same time.
      const at = now()
      checked(session.start(machine, inputsFor(machine, id), id, traced(), at), id, kind,
        again(scratch => scratch.start(machine, inputsFor(machine, id), id, undefined, at)))
      active.set(id, { ...active.get(id), [kind]: machine })
    } catch (cause) { (errors[id] ??= {})[kind] = (cause as Error).message }
  }
  function draw(id: string) {
    if (started.has(id) || !(Object.hasOwn(bindings.show, id) || Object.hasOwn(bindings.popOut, id))) return false
    started.add(id)
    if (Object.hasOwn(bindings.show, id)) begin(id, 'show', bindings.show[id])
    if (Object.hasOwn(bindings.popOut, id)) begin(id, 'pop_out', bindings.popOut[id])
    return true
  }
  // A drag or layout-switch machine starts the first time something happens to it.
  function ready(id: string, kind: 'drag' | 'layout') {
    if (active.get(id)?.[kind] !== undefined || errors[id]?.[kind] !== undefined) return
    if (!Object.hasOwn(image.capsules, id)) (errors[id] ??= {})[kind] = said('cas.machine.no_capsule', { capsule: id, kind })
    else begin(id, kind, setting(image.capsules[id], settings[kind]))
  }
  const state = (id: string, kind: MachineKind) => {
    const machine = active.get(id)?.[kind]
    if (machine === undefined) return undefined
    snapshot ??= session.snapshot()
    return snapshot[machine]?.instances?.[id]?.state
  }
  function event(id: string, kind: MachineKind, event: string, allowed = true) {
    const machine = active.get(id)?.[kind]
    if (errors[id]?.[kind]) throw Error(errors[id][kind])
    if (machine === undefined) throw failure('cas.machine.unbound', { capsule: id, kind })
    // Made again, the machine starts and is taken to the state it had (as a new session's machines are), takes the
    // values given, and then has the event.
    const had = state(id, kind)
    // Refusals and failed runs preserve runtime state and leave the working capsule on screen.
    snapshot = undefined
    // A person's event is an input no raised run caused, so the layout runs after it start fresh chains.
    chains.clear()
    const at = now()
    checked(session.event(machine, event, inputsFor(machine, id, allowed), id, traced(), at), id, kind, again((scratch, kept) => {
      scratch.start(machine, inputsFor(machine, id), id, undefined, at)
      if (had !== undefined && scratch.state(machine, id) !== had) scratch.event(machine, reach[kind](had), inputsFor(machine, id), id, undefined, at)
      if (scratch.state(machine, id) !== had || !scratch.keep) return undefined
      scratch.keep(kept)
      return scratch.event(machine, event, inputsFor(machine, id, allowed), id, undefined, at)
    }))
  }
  // A capsule's machine woken at a due time: a failed wake shows on the capsule as a failed event does.
  function wakeCapsule(id: string, kind: MachineKind, at: number) {
    const machine = active.get(id)?.[kind]
    if (machine === undefined || !session.wake) return
    snapshot = undefined
    try { checked(session.wake(machine, at, inputsFor(machine, id), id, traced()), id, kind) } catch { /* Kept in failures. */ }
  }
  // A program's own interface outputs, evaluated once for this session, or a timed program's once a tick. The app draws
  // the one named status as the capsule's status line and the one named count as its count badge (src/status-line.ts).
  // A refused or failed program has no values and draws neither.
  const evaluations = new Map<string, Record<string, unknown>>(), replayed = new Set<string>()
  const watchers = new Map<string, Set<() => void>>(), steps = new Map<string, ReturnType<typeof setTimeout>>()
  const stamps = new Map<string, number>()
  let closed = false
  // Goal 28d: the wait for each script timer's due time (arm, below), and whether a newer session has taken over waking.
  const wakes = new Map<string, { due: number; wait: ReturnType<typeof setTimeout> }>()
  let resting = false
  const evaluate = (program: string): Record<string, unknown> => {
    try {
      const clock = timed.has(program) ? clocks.get(program) : undefined
      // A program reading a variable with as_of reads it at the time now (#742), so its dates stand where today puts them.
      if (!clock) return session.evaluate(program, {}, dated ? now() : undefined).outputs ?? {}
      if (!replayed.has(program)) { replayed.add(program); session.evaluate(program, {}, clock.origin) }
      const evaluation = session.evaluate(program, {}, timeOf(clock))
      // A program's own timer is kept as a script's is, so a new session or a reload keeps its phase (goal 28d).
      if (evaluation.lasting && !replaying) keep(evaluation.lasting)
      return evaluation.outputs ?? {}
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
  // A run that changed a value programs may read is kept by the page, and programs that aren't timed are read again.
  let held: string | undefined
  // A timed program reads them too: a watched one is evaluated at once and its watchers hear of a change; any other is
  // evaluated afresh when it is next read.
  const reread = () => {
    for (const program of [...evaluations.keys()]) if (!watchers.has(program)) evaluations.delete(program)
    for (const program of [...watchers.keys()]) if (refresh(program)) for (const notify of [...watchers.get(program) ?? []]) notify()
  }
  // The page keeps what the session now holds, with how to make the run again; says whether that changed.
  function keep(values: Lasting[], rerun?: Again) {
    const now = JSON.stringify(values)
    if (now === held) return false
    held = now
    hold(values)
    lasting?.record(values, rerun)
    return true
  }
  function commit(values: Lasting[], rerun?: Again) {
    if (!keep(values, rerun)) return
    reread()
    arm()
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
  // A run reads the last committed value of a variable that outlasts a run, else its declared value (decision
  // variable_lifetimes); a program's output is read as its status is.
  const input = (capsule: string, port: string): unknown => {
    const binding = bindingOf(image.capsules[capsule], port)
    if (binding?.source.kind === 'output') return output(...outputRef(binding.source.ref))
    if (binding?.source.kind !== 'variable') return undefined
    const variable = binding.source.ref
    if (shared.has(variable)) return shared.get(variable)
    const op = image.capsules[variable]?.declaration.logic?.op
    // #742: a starting value written as of a day has its dates moved to today, by the runtime that runs it.
    if (op?.as_of === undefined || !session.starting) return op?.value
    return session.starting([variable], now()).values[variable]
  }
  // Each script that starts on an event, with its trigger step, found once for the session; and each that starts on a
  // button trigger, by the capsule it names. An event trigger hears the event only from the capsules it names (from).
  const listeners = new Map<string, [string, string][]>(), buttons = new Map<string, [string, string][]>()
  const sources = new Map<string, string[]>()
  // Goal 28d: each script's timer triggers, by the timer they wake on.
  const wakers = new Map<string, [string, string][]>()
  // The chain each script's last raised run for a capsule gave back, by capsule and script.
  const chains = new Map<string, Map<string, RunChain>>()
  const scripts = (image as unknown as { scripts?: Record<string, { steps?: { capsule?: unknown }[] }> }).scripts ?? {}
  // A script is its app's: the one it sits in, or for a loose one, the one its references reach (appsByReach).
  const appFor = app === undefined ? undefined : appsByReach(image)
  const elsewhere = (script: string) => { const at = appFor?.(script); return at !== undefined && at !== app }
  for (const [script, body] of Object.entries(scripts)) for (const step of elsewhere(script) ? [] : body?.steps ?? []) {
    const trigger = typeof step?.capsule === 'string' ? step.capsule : undefined
    const op = trigger === undefined ? undefined : image.capsules[trigger]?.declaration.logic?.op
    const heard = op?.name === 'trigger' && typeof op.ref === 'string'
      ? op.on === 'event' ? listeners : op.on === 'button' ? buttons : op.on === 'timer' ? wakers : undefined : undefined
    if (heard) heard.set(op!.ref as string, [...heard.get(op!.ref as string) ?? [], [script, trigger!]])
    if (heard === listeners && Array.isArray(op!.from)) sources.set(trigger!, op!.from)
  }
  const scriptFailures: Record<string, Record<string, string>> = {}
  const scriptTraces: Record<string, Record<string, Trace>> = {}
  // A failure no trace explains (the run was refused, or the app couldn't take its effects) is said without one.
  function untraced(id: string, script: string, told: string) {
    (scriptFailures[id] ??= {})[script] = told
    delete scriptTraces[id]?.[script]
    if (scriptTraces[id] && !Object.keys(scriptTraces[id]).length) delete scriptTraces[id]
  }
  function raise(event: string, payload: { capsule: string } & Record<string, unknown>, fresh = false, files?: string[]) {
    const hearing = (listeners.get(event) ?? []).filter(([, trigger]) => sources.get(trigger)?.includes(payload.capsule) ?? true)
    const delivered = deliver(event, payload)
    return runScripts(hearing, event, payload, fresh, undefined, undefined, files) + delivered + tell(event, payload.capsule)
  }
  // BRN-0130: the runs under way (src/runtime.ts LiveRuns), what each was started with, so one that ends after its call can
  // be made again and its failure said, the triggers each capsule dropped since it was last idle, and the host wake for
  // the earliest waiting run.
  let liveRuns: LiveRunInfo[] = []
  const runStarts = new Map<number, { event: string; inputs: RuntimeInputs; files?: string[] }>()
  const droppedFor: Record<string, number> = {}
  let liveWake: { at: number; wait: ReturnType<typeof setTimeout> } | undefined
  // An event reaches the runs waiting for it, at the time now, before it starts the scripts it triggers. Says whether
  // any run was waiting to hear it.
  function deliver(event: string, payload: Record<string, unknown>) {
    if (!session.live || !liveRuns.some(run => run.waiting)) return 0
    try { settle(session.live.event(event, now(), payload)) } catch { return 0 /* An event of another payload reaches no wait. */ }
    return 1
  }
  // What each run a live call reported did: a waiting run's effects reach the app now; a run that ended is taken as a
  // run is (ended); a dropped or refused trigger is said on the capsule.
  function settle(reply: LiveReply) {
    liveRuns = reply.runs
    for (const report of reply.reports) {
      const id = report.tag, script = report.script, context = runStarts.get(report.id)
      const event = context?.event ?? report.trigger
      // REQ-0014: an event a run's emit raised (one logic may raise, such as agent.continued) reaches the scripts that
      // start on it once this reply is settled, so a run it triggers reads what the run that raised it kept.
      for (const emit of [...report.emits ?? [], ...(report.run?.emits ?? [])]) emitted(emit)
      if (report.state === 'waiting' || report.state === 'queued') {
        if (report.effects.length) {
          try { handle?.(report.effects, id, undefined, report.id) }
          catch (cause) { untraced(id, script, say('cas.script.effects_failed', { script, event, reason: (cause as Error).message })) }
        }
        continue
      }
      runStarts.delete(report.id)
      if (report.state === 'dropped') { droppedFor[id] = (droppedFor[id] ?? 0) + 1; continue }
      if (report.state === 'refused') {
        const reason = report.reason?.reason ?? JSON.stringify(report.reason)
        untraced(id, script, say('cas.script.not_run', { script, event, reason }))
        continue
      }
      const recorded = report.recorded
      ended(id, script, event, report.run ?? undefined, report.chain, reply.lasting, undefined,
        context && recorded ? again(scratch => scratch.run(script, report.trigger, context.inputs, undefined, false, recorded.at, context.files, recorded)) : undefined)
    }
    armLive()
  }
  // An emitted event, raised after the reply that carried it, as the host raises an event: its payload's known values.
  function emitted(emit: unknown) {
    const given = (object(emit) ? emit : {}) as { event?: unknown; payload?: unknown }
    if (typeof given.event !== 'string' || !object(given.payload)) return
    const payload = Object.fromEntries(Object.entries(given.payload).flatMap(([port, value]) =>
      object(value) && value.state === 'known' ? [[port, value.value]] : []))
    if (typeof payload.capsule !== 'string') return
    const event = given.event
    setTimeout(() => { if (!closed && !resting) { raise(event, payload as { capsule: string }); woke?.() } }, 0)
  }
  // The host's clock wakes the earliest waiting run at its wake time; one that fires early on the wall clock waits again.
  function armLive() {
    const next = Math.min(...liveRuns.flatMap(run => run.waiting ? [run.waiting.wake] : []))
    if (liveWake?.at === next) return
    if (liveWake) clearTimeout(liveWake.wait)
    liveWake = undefined
    if (closed || resting || !Number.isFinite(next) || !session.live) return
    liveWake = { at: next, wait: setTimeout(() => {
      liveWake = undefined
      if (closed || resting) return
      if (now() < next) { armLive(); return }
      try { settle(session.live!.time(now())) } catch { /* A refused wake leaves the runs as they were. */ }
      woke?.()
    }, Math.min(LONGEST_WAIT, Math.max(0, next - now()))) }
  }
  // What a run that ended leaves (its chain, lasting values and effects) and what the capsule then says.
  function ended(id: string, script: string, event: string, run: ScriptRun | undefined, chain: RunChain | null | undefined,
    lasting: Lasting[] | undefined, told: string | undefined, rerun: Again | undefined) {
    // A failure, or a success clearing one the app shows, changes the capsule's status signal, so either keeps the
    // chain going (decision capsule_signals). A run the runtime refuses gives back no chain, so the one it was handed
    // is kept: a capsule whose runs are refused and succeed by turns still stops at its chain budget.
    if (chain && typeof chain === 'object') (chains.get(id) ?? chains.set(id, new Map()).get(id)!).set(script, chain)
    else if (run) chains.get(id)?.delete(script)
    if (run?.failure != null) {
      const failure = (object(run.failure) ? run.failure : {}) as { code?: unknown; reason?: unknown }
      told = say('cas.script.failed', { script, event, reason: typeof failure.reason === 'string' ? failure.reason : JSON.stringify(run.failure),
        code: typeof failure.code === 'string' ? say('cas.machine.code', { code: failure.code }) : '' })
    } else if (run) {
      // As a machine run's: the lasting values it leaves are kept, and programs read again what it set. Made again, it
      // has the same input and recorded time, so its clock reads and timers (a wake's due among them) see what they saw.
      if (lasting) commit(lasting, rerun)
      reread()
    }
    // A failed run's effects still reach the app, as its compensations do; an app handler that throws is said apart
    // from the script, which did run.
    if (run?.effects?.length) {
      try { handle?.(run.effects, id, run.files) }
      catch (cause) { told = `${told ? `${told} ` : ''}${say('cas.script.effects_failed', { script, event, reason: (cause as Error).message })}` }
    }
    delete scriptTraces[id]?.[script]
    if (told === undefined) {
      delete scriptFailures[id]?.[script]
      if (scriptFailures[id] && !Object.keys(scriptFailures[id]).length) delete scriptFailures[id]
    } else {
      (scriptFailures[id] ??= {})[script] = told
      if (run?.failure != null && run.trace && !run.secret) (scriptTraces[id] ??= {})[script] = run.trace
    }
    if (scriptTraces[id] && !Object.keys(scriptTraces[id]).length) delete scriptTraces[id]
  }
  // BRN-0130: a machine that lives in this app (by home) and that no capsule's machine setting names is the app's own.
  // It starts with the session, as its default instance, at the time now. Each press on a control and each event the
  // host raises reaches it when one of its transitions names that event, with event.capsule the capsule the event came
  // from; its after_ms transitions are woken on the recorded time each run says they fall due. A machine shows its state
  // through its state variable, read as any variable is. A run that fails or is refused says why on the machine's id,
  // as a script's does, until its next run works.
  const named = new Set(Object.values(image.capsules).flatMap(capsule => kinds.map(kind => setting(capsule, settings[kind]))))
  const own = Object.keys(machines ?? {}).filter(id => image.capsules[id]?.home !== undefined && !named.has(id) && !elsewhere(id))
  const ownWakes = new Map<string, ReturnType<typeof setTimeout>>()
  function ownRun(machine: string, act: () => MachineRun) {
    let said: string | undefined, run: MachineRun | undefined
    try { run = act() } catch (cause) { said = say('cas.machine.not_run', { machine, reason: (cause as Error).message }) }
    if (run?.failure != null) said = failureMessage(run)
    else if (run?.lasting) commit(run.lasting)
    if (run?.effects?.length) handle?.(run.effects, machine)
    if (run) wakeAt(machine, run.due, at => ownRun(machine, () => session.wake!(machine, at, {}, undefined, traced())))
    if (said === undefined) {
      delete scriptFailures[machine]?.[machine]
      if (scriptFailures[machine] && !Object.keys(scriptFailures[machine]).length) delete scriptFailures[machine]
    } else (scriptFailures[machine] ??= {})[machine] = said
  }
  // Waits for a machine's due time, under its own machine id or its capsule and kind, then wakes it at that time or later.
  function wakeAt(key: string, due: number | null | undefined, wake: (at: number) => void) {
    clearTimeout(ownWakes.get(key))
    ownWakes.delete(key)
    if (closed || resting || typeof due !== 'number' || !session.wake) return
    ownWakes.set(key, setTimeout(() => {
      ownWakes.delete(key)
      if (closed || resting) return
      if (now() < due) { wakeAt(key, due, wake); return }
      wake(Math.max(now(), due))
      woke?.()
    }, Math.min(LONGEST_WAIT, Math.max(0, due - now()))))
  }
  // Tells the app's own machines that hear the event; gives how many it told.
  function tell(event: string, capsule: string) {
    const hearing = own.filter(machine => machines?.[machine]?.transitions?.some(t => t.event === event))
    for (const machine of hearing) ownRun(machine, () => session.event(machine, event, inputsFor(machine, capsule), undefined, traced(), now()))
    return hearing.length
  }
  // Each run is recorded at the wall clock's time (a wake's at its timer's due time, if that is later), so the timers
  // and clock reads in a script see the time it ran at.
  function runScripts(scripts: [string, string][], event: string, payload: { capsule: string } & Record<string, unknown>, fresh: boolean,
    inputs: (trigger: string) => RuntimeInputs = trigger => ({ [trigger]: payload }), at = now(), files?: string[]) {
    const id = payload.capsule
    if (fresh) chains.delete(id)
    for (const [script, trigger] of scripts) {
      // BRN-0130: a live run may wait, and the runtime keeps it; settle takes what the call did.
      if (session.live) {
        if (!liveRuns.some(run => run.tag === id)) delete droppedFor[id]
        let reply: LiveReply
        try {
          reply = session.live.run(script, trigger, inputs(trigger), at, id, chains.get(id)?.get(script), scriptFailures[id]?.[script] !== undefined, files, traced())
        } catch (cause) {
          untraced(id, script, say('cas.script.not_run', { script, event, reason: (cause as Error).message }))
          continue
        }
        for (const report of reply.reports) if (!runStarts.has(report.id) && report.trigger === trigger && report.script === script && report.tag === id)
          runStarts.set(report.id, { event, inputs: inputs(trigger), files })
        settle(reply)
        continue
      }
      let told: string | undefined, run: ScriptRun | undefined
      // Every run is traced, as a machine's is, so a failed one can show where and why (BRN-0130 O1).
      try { run = session.run(script, trigger, inputs(trigger), chains.get(id)?.get(script), scriptFailures[id]?.[script] !== undefined, at, files, undefined, traced()) }
      catch (cause) { told = say('cas.script.not_run', { script, event, reason: (cause as Error).message }) }
      ended(id, script, event, run, run?.chain, run?.lasting, told, run ? again(scratch => scratch.run(script, trigger, inputs(trigger), undefined, false, at, files)) : undefined)
    }
    return scripts.length
  }
  replaying = Object.keys(from).length > 0
  for (const [id, had] of Object.entries(from)) {
    draw(id)
    for (const kind of kinds) {
      const was = had[kind]
      if (was === undefined) continue
      if (kind === 'drag' || kind === 'layout') ready(id, kind)
      try {
        if (was !== state(id, kind)) event(id, kind, reach[kind](was))
      } catch { /* A refused or failed event leaves the machine where it started. */ }
    }
  }
  // The session takes exactly the page's values: after a replay, what the replayed actions left is replaced, and a value
  // the page doesn't hold (reset in the store, or refused) goes back to its declared value.
  const retake = () => {
    if (lasting && session.keep) {
      const given = session.keep(keptFor(lasting.kept()))
      if (given.keptRefused.length) lasting.forget(given.keptRefused)
      held = JSON.stringify(given.lasting)
      shared.clear()
      hold(given.lasting)
    }
    reread()
    arm()
  }
  if (replaying) {
    replaying = false
    retake()
  }
  arm()
  for (const machine of own) ownRun(machine, () => session.start(machine, inputsFor(machine, machine), undefined, traced(), now()))
  const pressed = (id: string) => { const delivered = deliver('gesture.press', { capsule: id }); return runScripts(buttons.get(id) ?? [], 'gesture.press', { capsule: id }, true) + delivered + tell('gesture.press', id) }
  // Goal 28d: a wake waits for each script timer's due time, as the values this session holds give it (a timestamp while
  // it runs), and wakes its triggers then: an input no other run caused, under the script's own id, with no payload. A
  // timer whose due time changed, or that stopped, has its wait replaced or cleared. A wake that fires early on the
  // wall clock waits again; one the runtime refuses (the timer had already stopped) says why on the script.
  function arm() {
    for (const [timer, scripts] of wakers) {
      const due = shared.get(timer), had = wakes.get(timer)
      if (had && had.due === due) continue
      if (had) clearTimeout(had.wait)
      wakes.delete(timer)
      if (closed || resting || typeof due !== 'number') continue
      wakes.set(timer, { due, wait: setTimeout(() => {
        wakes.delete(timer)
        if (closed || resting) return
        if (now() < due) { arm(); return }
        // Another page on this device may wake it too (#608): this one takes what the device now holds first, and wakes
        // the timer only if it is still due as this session had it.
        const fire = (changed: boolean) => {
          if (closed || resting) return
          if (changed) retake()
          if (shared.get(timer) === due) {
            runScripts(scripts, 'timer', { capsule: scripts[0][0] }, true, () => ({}), Math.max(now(), due))
            // A wake the runtime refused changed nothing, so it isn't armed again for the same due time.
            if (shared.get(timer) === due) shared.set(timer, null)
            arm()
          } else if (!changed) return
          woke?.()
        }
        if (lasting?.wake) void lasting.wake(timer, fire)
        else fire(false)
      }, Math.min(LONGEST_WAIT, Math.max(0, due - now()))) })
    }
  }
  function enter(id: string, value: unknown): Refusal | undefined {
    const capsule = image.capsules[id]
    if (capsule?.renderer !== 'input') return 'not_input'
    const props = capsule.declaration.content?.props ?? {}
    const why = refusal(props, value, typedTextBytes(image))
    if (why === undefined) raise(`input.${typeof props.kind === 'string' ? props.kind : 'text'}`, { capsule: id, value }, true)
    return why
  }
  function setVariable(id: string, value: unknown) {
    if (!session.keep) throw failure('cas.logic.no_keep')
    const before = keptFor(lasting?.kept() ?? [])
    let given = session.keep([...before.filter(entry => isState(entry) || entry.variable !== id || (entry.instance ?? null) !== null),
      { variable: id, instance: null, value }])
    const refused = given.keptRefused.find(entry => !isState(entry) && entry.variable === id && entry.instance === null)
    // keep forgets a value it refuses, so a refused one gives the session back the values it held, and says why.
    if (refused) given = session.keep(before)
    if (given.keptRefused.length) lasting?.forget(given.keptRefused)
    commit(given.lasting, refused ? undefined : again((scratch, kept) => {
      const set = scratch.keep?.([...kept.filter(entry => isState(entry) || entry.variable !== id || (entry.instance ?? null) !== null),
        { variable: id, instance: null, value }])
      return set && { failure: set.keptRefused.some(entry => !isState(entry) && entry.variable === id && entry.instance === null) || null,
        lasting: set.lasting }
    }))
    if (refused) throw Error(`${refused.code}: ${refused.reason}`)
  }
  return { bindings, errors, failures, leftOut: session.leftOut ?? {}, draw, status, count, input, state, retake, raise, scriptFailures, scriptTraces,
    pressed, pressable: id => buttons.has(id), enter, setVariable,
    runs: capsule => liveRuns.filter(run => run.tag === capsule),
    dropped: capsule => droppedFor[capsule] ?? 0,
    cancel(run) {
      if (!session.live || closed) return
      try { settle(session.live.cancel(run, now())) } catch { /* A run that has ended can't be cancelled. */ }
    },
    // REQ-0013: the answer, or the failure, of the effect a waiting run waits at; why the runtime refused it, if it did
    // (a run that has ended, or an answer not of the call's types), so the host can say so and fail it instead.
    complete(run, step, outputs) {
      if (!session.live || closed) return said('cas.logic.not_open')
      try { settle(session.live.complete(run, step, now(), outputs)); return undefined } catch (cause) { return (cause as Error).message }
    },
    states: () => Object.fromEntries([...active].map(([id, kinds]) => [id,
      Object.fromEntries(Object.keys(kinds).map(kind => [kind, state(id, kind as MachineKind)]))])),
    press: (id, kind) => event(id, kind, 'gesture.press'),
    menuEntry: (id, entry) => event(id, 'pop_out', `menu.${entry}`),
    send(id, kind, name, allowed) {
      ready(id, kind)
      const from = state(id, kind)
      event(id, kind, name, allowed)
      return { from: from!, to: state(id, kind)! }
    },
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
    rest() {
      resting = true
      if (liveWake) clearTimeout(liveWake.wait)
      liveWake = undefined
      for (const { wait } of wakes.values()) clearTimeout(wait)
      wakes.clear()
      for (const wait of ownWakes.values()) clearTimeout(wait)
      ownWakes.clear()
    },
    token(capsule, stored) {
      if (closed) return undefined
      try { return session.token([capsule], stored).tokens[capsule] } catch { return undefined }
    },
    close() {
      closed = true
      if (liveWake) clearTimeout(liveWake.wait)
      liveWake = undefined
      for (const step of steps.values()) clearTimeout(step)
      steps.clear()
      for (const { wait } of wakes.values()) clearTimeout(wait)
      wakes.clear()
      for (const wait of ownWakes.values()) clearTimeout(wait)
      ownWakes.clear()
      session.close()
    },
  }
}
