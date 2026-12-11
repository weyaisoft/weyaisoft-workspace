// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 REQ-0044 REQ-0045 REQ-0046 ARC-0012 ARC-0013 ARC-0021 IMP-0012 IMP-0015 IMP-0025
// trace: REQ-0047 ARC-0022 IMP-0026
// trace: REQ-0048 REQ-0050
import { failure } from './words'
export type RuntimeInputs = Record<string, Record<string, unknown>>
export interface MachineRun {
  machine: string; event: string | null; state: string; transitions: [string, string][]
  actions: string[]; effects: Effect[]; emits: unknown[]; failure: unknown; variables: Record<string, unknown>
  // BRN-0130: the recorded time the machine's next after_ms transition falls due, for the host to wake it then; null
  // when nothing waits.
  due?: number | null
  // Every value the session holds for a variable that outlasts a run, after this run (decision variable_lifetimes).
  lasting?: Lasting[]
  // A traced run's trace (capsuleer/trace@1), or why the runtime could not write it; the run happened either way.
  // A traced run says whether a secret decided it; its failure is then not shown, since the trace withheld it.
  trace?: Trace; trace_refused?: { code: string; reason: string }; secret?: boolean
}
// A script's run from one of its triggers (the ABI's run op): its outputs, the effects it asks the host to carry out, and
// its failure, null when it finished.
export interface ScriptRun {
  script: string; trigger: string; steps: string[]; outputs: Record<string, unknown>; effects: Effect[]; emits: unknown[]
  failure: unknown; lasting?: Lasting[]
  // The causal chain as the run spent it, to hand to a run it causes, or null when it changed nothing
  // (decision host_raised_chains); a failure counts as a change, as does a success the run was told clears a failure the
  // host shows. The host passes it back as it came.
  chain?: RunChain | null
  // Goal 28e: the content csv_write made in the run, by the SHA-256 of its bytes, for a save_file that names it.
  files?: Record<string, string>
  // BRN-0130 O1: a traced run's trace, as a machine run's is.
  trace?: Trace; trace_refused?: { code: string; reason: string }; secret?: boolean
}
export type RunChain = Record<string, unknown>
// BRN-0130 (crates/capsule-runtime/src/live.rs): a script run as things happen. A run waits at a wait, debounce or duration
// wait until the host records the event it waits for or its clock reaches wake; the runtime keeps it, and the host tells
// it the events (event) and the time (time) and may cancel it. A trigger during a run follows the script's on_retrigger.
export interface LiveWaiting { step: string; wake: number }
// What a run that waited recorded, so the host can make the same run again (run's recorded).
export interface Recorded {
  at: number
  events: { event: string; at: number; payload: Record<string, unknown> }[]
  completions: { step: string; at: number; outputs: Record<string, unknown> }[]; until: number
}
export interface LiveReport {
  id: number; script: string; trigger: string; tag: string
  state: 'finished' | 'waiting' | 'queued' | 'dropped' | 'cancelled' | 'refused'
  waiting: LiveWaiting | null
  // A finished or cancelled run, its effects only those not handed over while it waited; recorded says how to make it again.
  run: ScriptRun | null
  // What a waiting run asked for before its wait, handed over now.
  effects: Effect[]; emits: unknown[]
  chain: RunChain | null; reason: RuntimeValue | null; recorded: Recorded | null
}
export interface LiveRunInfo { id: number; script: string; trigger: string; tag: string; waiting: LiveWaiting | null }
export interface LiveReply { reports: LiveReport[]; runs: LiveRunInfo[]; lasting: Lasting[] }
export interface LiveRuns {
  // Starts a run at at, the host's time, labelled with tag (the app gives the capsule it runs for). A run given a trace id
  // carries its trace when it ends, as a traced run does (BRN-0130 O1).
  run(script: string, trigger: string, inputs: RuntimeInputs | undefined, at: number, tag: string, chain?: RunChain,
    failedBefore?: boolean, files?: string[], trace?: string): LiveReply
  event(event: string, at: number, payload: Record<string, unknown>): LiveReply
  time(at: number): LiveReply
  cancel(run: number, at: number): LiveReply
  // REQ-0013: the host carried out the effect a waiting run waits at (an outside call): outputs is its answer, an object
  // of the action's answer ports, or {error_code, error_reason}, the failure it met, which the step's catch exit takes.
  complete(run: number, step: string, at: number, outputs: Record<string, unknown>): LiveReply
}
// What a run asks the host to do: its action, the fixed handler that carries it out (notice, navigate or request) and the
// step's inputs, each as the runtime gives a value (decision effect_handlers_in_cas).
export interface Effect {
  step: string; action: string; handler: string; ports: Record<string, RuntimeValue>
  moves_money: boolean; needs_approval: boolean; compensation_of: string | null
}
// A value the trace hides because a secret decided it.
export interface Hidden { secret: true }
// One port's record in a trace step: its value, or hidden with where it came from.
export type TraceValue = { secret: false; source: unknown; value: unknown } | { secret: true; source: unknown }
// One step of a run's trace, in the order it ran; a run that failed ends at the step that failed.
export interface TraceStep {
  capsule: string; op: string; exit: string | null | Hidden; error_code: string | null | Hidden
  inputs: Record<string, TraceValue>; outputs: Record<string, TraceValue>
  // The run's recorded time when the step was taken (BRN-0130 D5), and a log step's level and message key.
  at?: number; log?: { level: string; message_key: string }
}
export interface Trace { schema: string; run_id: string; target: { capsule: string; revision: number }; steps: TraceStep[] }
// A value for a variable that outlasts a run, which the host keeps where its lifetime says and gives back when it opens a
// session: session values for the page, device values on this device, person and world values in the store.
export type Lifetime = 'session' | 'device' | 'person' | 'world'
export interface LastingVariable { variable: string; instance: string | null; lifetime: Lifetime; value: unknown }
// A capsule's session, device or person state field that a script's state_set wrote (goal 28c), kept the same way; person
// state goes to the store's person-state rows.
export interface LastingState { capsule: string; field: string; lifetime: Exclude<Lifetime, 'world'>; value: unknown }
export type Lasting = LastingVariable | LastingState
export type Kept = { variable: string; instance?: string | null; value: unknown } | { capsule: string; field: string; value: unknown }
export const isState = <T extends object>(entry: T): entry is Extract<T, { capsule: string }> => 'capsule' in entry
// A kept entry as the ABI takes it.
export const keptEntry = (entry: Kept) => isState(entry) ? { capsule: entry.capsule, field: entry.field, value: entry.value }
  : { variable: entry.variable, instance: entry.instance ?? null, value: entry.value }
export type KeptAddress = { variable: string; instance: string | null } | { capsule: string; field: string }
export type KeptRefusal = KeptAddress & { code: string; reason: string }
// One interface port's value, as the ABI's Runtime::to_json reports it: known with a value, or unknown/error with a reason.
export interface RuntimeValue { state: string; value?: unknown; reason?: string }
// One program's evaluation (the ABI's Evaluation::to_json), including its interface outputs.
export interface Evaluation {
  program: string; values: Record<string, RuntimeValue>; outputs: Record<string, RuntimeValue>
  verdict: RuntimeValue | null; emits: unknown[]; failure: unknown; nodes: number; wires: number
  // What the session then holds for values that outlast a run, as a run reports: a program's own timer is one (goal 28d).
  lasting?: Lasting[]
}
export type RuntimeSnapshot = Record<string, { state?: string; instances?: Record<string, { state: string }> }>
// Ticket 2785: a strict command's reply (crates/capsule-runtime/src/command.rs): its steps, or where and why it was
// refused, with the valid choices there. stored rows are [store, capsule, setting, value], the only values it reads.
// Goal 25a: focus names the capsule that has focus, which a first step may then leave unnamed; on is the capsule the
// text is on (the last one it reached, else the focused one), with its title.
export type CommandOn = { capsule: string; title: string }
// Goal 25c: an effect a command names, one of the core catalogue's with a request lifetime, with each port's value (a
// capsule's id, or text). Saving the command asks for its approval; nothing runs before then.
export type CommandEffect = { effect: string; ports: Record<string, string> }
// A step sets or resets a setting, or is an order (BRN-0135, core 24: focus, hide, show, press, rename, move) with its
// arguments by the word each was given.
export type CommandReplyStep = { capsule: string; action: string; setting: string; value?: unknown }
  | { capsule: string; action: string; arguments: Record<string, unknown> }
export type CommandReply = ({ steps: CommandReplyStep[]; effects?: CommandEffect[] }
  | { refused: { at: number; reason: string; choices: string[] } }) & { on?: CommandOn }
export type StoredRow = [string, string, string, unknown]
export interface TokenReply { tokens: Record<string, string>; refused: Record<string, { code: string; reason: string }> }
export interface RuntimeSession {
  // trace names the run (a dotted id) when the reply should carry its trace. at is the run's recorded time, in ms since
  // 1970, as a script run's is: an action with a rate_limit is counted by it, and a run without one is refused it; a
  // machine with after_ms transitions needs it on every run.
  start(machine: string, inputs?: RuntimeInputs, instance?: string, trace?: string, at?: number): MachineRun
  event(machine: string, event: string, inputs?: RuntimeInputs, instance?: string, trace?: string, at?: number): MachineRun
  // BRN-0130: wakes the machine at the recorded time at, taking each after_ms transition due by then.
  wake?(machine: string, at: number, inputs?: RuntimeInputs, instance?: string, trace?: string): MachineRun
  // Runs the script from its trigger step, whose payload ports inputs gives under the trigger's id (goal 14, layout.box).
  // failedBefore says the host shows this script's last failure, so a success clears it (decision capsule_signals).
  // at is the run's recorded time, in ms since 1970: what its timers and clock reads see, and when a timer trigger's
  // timer must be due (goal 28d).
  // files is the content of each file the person picked that the run may read (goal 28e): csv_read reads one only through
  // a handle with its hash, and the run records them with its other inputs.
  // recorded is what a live run that waited recorded (BRN-0130), to make the same run again.
  run(script: string, trigger: string, inputs?: RuntimeInputs, chain?: RunChain, failedBefore?: boolean, at?: number, files?: string[],
    recorded?: Recorded, trace?: string): ScriptRun
  live?: LiveRuns
  // at is the run's recorded time, in ms since 1970, which a program's time-keeping rules (cycle, timer) read.
  evaluate(program: string, inputs?: RuntimeInputs, at?: number, trace?: string): Evaluation
  command(text: string, stored?: StoredRow[], focus?: string): CommandReply
  // Goal 15 (decision capsule_signals): each named capsule's token, the hash of its resolved state against the stored
  // values given, or why it has none. The session keeps nothing.
  token(capsules: string[], stored?: StoredRow[]): TokenReply
  // #742: each variable's starting value read at at (ms since 1970); one with as_of has its dates moved to that day.
  starting?(variables: string[], at: number): { values: Record<string, unknown>; refused: Record<string, { code: string; reason: string }> }
  state(machine: string, instance?: string): string | undefined
  states(instance?: string): Record<string, string>
  snapshot(): RuntimeSnapshot
  // Gives the session the values the host holds after runs, replacing what those runs left (as after a replay); gives the
  // entries it refused and every lasting value it then holds.
  keep?(kept: Kept[]): { keptRefused: NonNullable<RuntimeSession['keptRefused']>; lasting: Lasting[] }
  close(): void
  // Goal 6 (REQ-0036): what loading left out, by capsule id, as "CODE: reason": each malformed capsule, and each
  // program, script or machine that uses one. The rest of the image runs.
  leftOut?: Record<string, string>
  // Each kept value the session refused (a variable or state field the image no longer has, or a value that no longer fits it).
  keptRefused?: KeptRefusal[]
}
export interface Runtime { open(image: unknown, locale?: string, kept?: Kept[]): RuntimeSession }

// The code is a field set in the constructor, not a parameter property, so Node's type stripping loads this module too
// (the agent tool's server runs the runtime in Node, scripts/agent-tool/capsules.ts).
export class RuntimeRefusal extends Error {
  readonly code: string
  constructor(code: string, reason: string) { super(`${code}: ${reason}`); this.code = code; this.name = 'RuntimeRefusal' }
}
interface RuntimeExports {
  memory: WebAssembly.Memory
  capr_alloc(length: number): number
  capr_call(pointer: number, length: number): number
  capr_free(pointer: number, length: number): void
  capr_free_result(pointer: number): void
}

export async function loadRuntime(source: BufferSource | Response): Promise<Runtime> {
  if (source instanceof Response) {
    if (!source.ok) throw failure('cas.runtime.load', { status: source.status })
    source = await source.arrayBuffer()
  }
  const { instance } = await WebAssembly.instantiate(source, {})
  const exports = instance.exports
  if (!(exports.memory instanceof WebAssembly.Memory) ||
      ['capr_alloc', 'capr_call', 'capr_free', 'capr_free_result'].some(name => typeof exports[name] !== 'function'))
    throw failure('cas.runtime.abi')
  const api = exports as unknown as RuntimeExports
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true })
  function call<T>(request: Record<string, unknown>): T {
    const bytes = encoder.encode(JSON.stringify(request)), pointer = api.capr_alloc(bytes.length)
    let result: number
    try {
      new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes)
      result = api.capr_call(pointer, bytes.length)
    } finally { api.capr_free(pointer, bytes.length) }
    try {
      // Calls may grow memory. Reacquire views after the call, and free each result even on refusal.
      const view = new DataView(api.memory.buffer), length = view.getUint32(result, true)
      if (length < 1) throw failure('cas.runtime.length')
      const status = view.getUint8(result + 4)
      const payload = JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, result + 5, length - 1)))
      if (status === 1 || status === 2) throw new RuntimeRefusal(payload.code, payload.reason)
      if (status !== 0) throw failure('cas.runtime.status', { status })
      return payload as T
    } finally { api.capr_free_result(result) }
  }
  // The public wrapper uses capsule/port maps; the ABI accepts ordinary JSON port triples.
  const recorded = (inputs: RuntimeInputs = {}) => ({ ports: Object.entries(inputs).flatMap(([capsule, ports]) =>
    Object.entries(ports).map(([port, value]) => [capsule, port, value])) })
  return { open(image, locale = 'en-GB', kept = []) {
    const { session, left_out: leftOut = {}, kept_refused: keptRefused = [] } = call<{ session: number;
      left_out?: Record<string, { code: string; reason: string }>; kept_refused?: RuntimeSession['keptRefused'] }>(
      { op: 'open', image, locale, kept: kept.map(keptEntry) })
    let closed = false
    const request = <T>(op: string, fields = {}) => call<T>({ op, session, ...fields })
    const given = (kept: Kept[]) => kept.map(keptEntry)
    const snapshot = () => request<{ machines: RuntimeSnapshot }>('inspect').machines
    const states = (instance?: string) => Object.fromEntries(Object.entries(snapshot()).flatMap(([id, machine]) => {
      const state = instance === undefined ? machine.state : machine.instances?.[instance]?.state
      return state === undefined ? [] : [[id, state]]
    }))
    return {
      start: (machine, inputs, instance, trace, at) => request<MachineRun>('start_machine', { machine, instance,
        inputs: { ...recorded(inputs), ...at !== undefined && { at } }, ...trace !== undefined && { trace } }),
      event: (machine, event, inputs, instance, trace, at) => request<MachineRun>('machine_event', { machine, event, instance,
        inputs: { ...recorded(inputs), ...at !== undefined && { at } }, ...trace !== undefined && { trace } }),
      wake: (machine, at, inputs, instance, trace) => request<MachineRun>('machine_wake', { machine, instance,
        inputs: { ...recorded(inputs), at }, ...trace !== undefined && { trace } }),
      run: (script, trigger, inputs, chain, failedBefore, at, files, made, trace) =>
        request<ScriptRun>('run', { script, trigger, inputs: { ...recorded(inputs), ...at !== undefined && { at }, ...files?.length && { files },
          ...made && { events: made.events, completions: made.completions, until: made.until } }, ...chain && { chain },
          ...failedBefore && { failed_before: true }, ...trace !== undefined && { trace } }),
      live: {
        run: (script, trigger, inputs, at, tag, chain, failedBefore, files, trace) => request<LiveReply>('live_run', { script, trigger, tag,
          inputs: { ...recorded(inputs), at, ...files?.length && { files } }, ...chain && { chain }, ...failedBefore && { failed_before: true },
          ...trace !== undefined && { trace } }),
        event: (event, at, payload) => request<LiveReply>('live_event', { event, at, payload }),
        time: at => request<LiveReply>('live_time', { at }),
        cancel: (run, at) => request<LiveReply>('live_cancel', { run, at }),
        complete: (run, step, at, outputs) => request<LiveReply>('live_complete', { run, step, at, outputs }),
      },
      evaluate: (program, inputs, at, trace) => request<Evaluation>('evaluate', { program,
        inputs: { ...recorded(inputs), ...at !== undefined && { at } }, ...trace !== undefined && { trace } }),
      command: (text, stored = [], focus) => request<CommandReply>('command', { text, stored, ...focus !== undefined && { focus } }),
      token: (capsules, stored = []) => request<TokenReply>('token', { capsules, stored }),
      starting: (variables, at) => request('starting', { variables, at }),
      keep(kept) {
        const { kept_refused: keptRefused, lasting } = request<{ kept_refused: NonNullable<RuntimeSession['keptRefused']>; lasting: Lasting[] }>(
          'keep', { kept: given(kept) })
        return { keptRefused, lasting }
      },
      snapshot, states, state: (machine, instance) => states(instance)[machine],
      leftOut: Object.fromEntries(Object.entries(leftOut).map(([id, refusal]) => [id, new RuntimeRefusal(refusal.code, refusal.reason).message])),
      keptRefused,
      close() { if (!closed) { request('close'); closed = true } },
    }
  } }
}
