// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 REQ-0040 ARC-0012 ARC-0013 IMP-0012
import { object, setting, type AppImage } from './image'
import { type MachineRun, type Runtime, type RuntimeInputs } from './runtime'

export type MachineKind = 'show' | 'pop_out'
export type CapsuleStates = Record<string, Partial<Record<MachineKind, string>>>
export const isShown = (state?: string) => state === 'visible'
export const isFloating = (state?: string) => state === 'floating'
export const floatingLabel = 'Floating'
const contracts = { show: ['hidden', 'visible'], pop_out: ['docked', 'floating'] }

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
  errors: Record<string, string>
  state(id: string, kind: MachineKind): string | undefined
  states(): CapsuleStates
  press(id: string, kind: MachineKind): void
  longPress(id: string): void
  close(): void
}

// One app session, with the capsule id selecting each machine instance. Only these two contracts interpret states.
export function startCapsuleMachines(runtime: Runtime, image: AppImage, locale?: string): CapsuleMachines {
  const bindings = machineBindings(image), errors: Record<string, string> = {}
  const session = runtime.open(image, locale)
  const active = new Map<string, Partial<Record<MachineKind, string>>>()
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
  for (const kind of ['show', 'pop_out'] as const) {
    for (const [id, machine] of Object.entries(kind === 'show' ? bindings.show : bindings.popOut)) {
      try {
        const definition = machines?.[machine]
        if (typeof machine !== 'string' || !definition || !object(definition.states) ||
            Object.keys(definition.states).length !== contracts[kind].length ||
            !contracts[kind].every(state => Object.hasOwn(definition.states as object, state)))
          throw Error(`The ${kind} machine must have exactly ${contracts[kind].join('/')} states.`)
        checked(session.start(machine, inputsFor(machine, id), id), kind)
        active.set(id, { ...active.get(id), [kind]: machine })
      } catch (cause) { errors[id] = (cause as Error).message }
    }
  }
  const state = (id: string, kind: MachineKind) => {
    const machine = active.get(id)?.[kind]
    return machine === undefined ? undefined : session.state(machine, id)
  }
  function event(id: string, kind: MachineKind, event: string) {
    const machine = active.get(id)?.[kind]
    if (errors[id]) throw Error(errors[id])
    if (machine === undefined) throw Error(`No ${kind} machine is bound to ${id}.`)
    // Refusals and failed runs preserve runtime state and leave the working capsule on screen.
    checked(session.event(machine, event, inputsFor(machine, id), id), kind)
  }
  return { bindings, errors, state,
    states: () => Object.fromEntries([...active].map(([id, kinds]) => [id,
      Object.fromEntries(Object.keys(kinds).map(kind => [kind, state(id, kind as MachineKind)]))])),
    press: (id, kind) => event(id, kind, 'gesture.press'),
    longPress: id => event(id, 'pop_out', 'gesture.long_press'),
    close: () => session.close(),
  }
}
