// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012 IMP-0015
import { givenImage, object, setting, type AppImage } from './image'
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
  close(): void
}

// One app session, with the capsule id selecting each machine instance. Only these two contracts interpret states.
// Started from the states of the machines on screen (a store refresh's new image), each capsule they drew is drawn again
// and taken to the state it had through its contract's own events; a machine that refuses one keeps its own state.
export function startCapsuleMachines(runtime: Runtime, image: AppImage, locale?: string, compiled = image,
  from: CapsuleStates = {}): CapsuleMachines {
  const bindings = machineBindings(image), errors: CapsuleStates = {}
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
  // A program's own interface outputs, evaluated once for this session. The app draws the one named status as the
  // capsule's status line and the one named count as its count badge (src/status-line.ts). A refused or failed program
  // has no values and draws neither.
  const evaluations = new Map<string, Record<string, unknown>>()
  const output = (program: string, name: string) => {
    if (!evaluations.has(program)) {
      let outputs: Record<string, unknown> = {}
      try { outputs = session.evaluate(program).outputs ?? {} } catch { /* A refused program has no outputs. */ }
      evaluations.set(program, outputs)
    }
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
    close: () => session.close(),
  }
}
