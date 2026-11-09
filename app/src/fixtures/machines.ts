// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 REQ-0040 TST-0025 ARC-0012 ARC-0013 IMP-0012 IMP-0015
// The drag and layout-switch machines for tests that stand in for the bar runtime (decision drag_and_layout_machines):
// the core machines' transitions, machines.drag (resting, dragging) and machines.layout_switch (settled, choosing), whose
// guards read `allowed`. An event with no transition that takes it leaves the machine where it was, as the runtime does.
// The real machines run in capsule-machines.test.ts and the browser tests; this keeps the hook tests on the same rules.
type Kind = 'drag' | 'layout'
const rules: Record<Kind, { start: string; moves: [from: string, event: string, to: string, guarded: boolean][] }> = {
  drag: { start: 'resting', moves: [['resting', 'gesture.grab', 'dragging', true], ['dragging', 'gesture.drag', 'resting', true],
    ['dragging', 'gesture.cancel', 'resting', false]] },
  layout: { start: 'settled', moves: [['settled', 'layout.hold', 'choosing', true], ['choosing', 'layout.apply', 'settled', true],
    ['choosing', 'layout.cancel', 'settled', false]] },
}

export function machineStub() {
  const states = new Map<string, string>()
  const machineState = (id: string, kind: Kind) => states.get(`${kind} ${id}`) ?? rules[kind].start
  return {
    machineState,
    send(id: string, kind: Kind, event: string, allowed: boolean) {
      const from = machineState(id, kind)
      const move = rules[kind].moves.find(([at, name, , guarded]) => at === from && name === event && (allowed || !guarded))
      if (move) states.set(`${kind} ${id}`, move[2])
      return { from, to: machineState(id, kind) }
    },
  }
}
