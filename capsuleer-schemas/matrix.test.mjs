// trace: ARC-0023 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0028 REQ-0050 TST-0035
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve, basename, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { loadMatrixWorld, generateMatrix, matrixStatus, runMatrix, validateProbe, probeCapsule } from './matrix.mjs'
import { BASE, newWorld, load, add, structure, meaning, canonical, inspectPorts, effectiveOp } from './validate.mjs'

const world = loadMatrixWorld(), first = generateMatrix(world), second = generateMatrix(world)
for (const name of Object.keys(first)) assert.equal(canonical(first[name]), canonical(second[name]), `deterministic ${name}`)
assert.deepEqual(matrixStatus(first), [], 'committed artifacts are current')
assert.deepEqual(first['types.json'].types.map(t => t.id).sort(), [...world.types.keys()].sort())
for (const [key, map] of [['events', world.events], ['ops', world.ops], ['effects', world.effects]])
  assert.deepEqual(first['drives.json'][key].map(x => x.id ?? x.name).sort(), [...map.keys()].sort())
assert.deepEqual(first['report.json'].unwitnessed_ops, [])
for (const row of first['types.json'].types) assert.deepEqual(row.actions_accepted, [])

// Every op form the checker gives an event's payload to is one of that event's receivers; emit, which raises it, isn't.
const receivers = Object.fromEntries(first['drives.json'].events.map(e => [e.id, e.receivers]))
for (const [capsule, form, event] of [
  ['lifetimes.watch_event.start', { name: 'trigger', on: 'event' }, 'lifetimes.input'],
  ['lifetimes.watch_button.start', { name: 'trigger', on: 'button' }, 'gesture.press'],
  ['lifetimes.watch_variable.start', { name: 'trigger', on: 'change', source: 'variable' }, 'state.changed'],
  ['lifetimes.watch_state.start', { name: 'trigger', on: 'change', source: 'state' }, 'state.changed'],
  ['lifetimes.run.wait', { name: 'wait' }, 'lifetimes.input'],
  ['lifetimes.run.debounce', { name: 'debounce' }, 'lifetimes.input'],
  ['lifetimes.run.throttle', { name: 'throttle' }, 'lifetimes.input'],
]) {
  const op = effectiveOp(world, world.capsules.get(capsule))
  for (const [key, value] of Object.entries(form)) assert.equal(op?.[key], value, `${capsule} keeps its ${key}`)
  assert(receivers[event].includes(capsule), `${capsule} (${Object.values(form).join(' ')}) receives ${event}`)
}
assert.equal(effectiveOp(world, world.capsules.get('lifetimes.run.emit'))?.name, 'emit')
assert(!receivers['lifetimes.finished'].includes('lifetimes.run.emit'), 'emit raises its event rather than receiving it')
assert(!first['report.json'].discovery_gaps.some(g => g.id === 'state.changed'), 'state.changed has receivers')

// A state machine receives exactly the events its transitions name, so those events leave the gaps; an event no
// machine, script or op receives stays a gap.
const machines = [...world.capsules.values()].filter(c => effectiveOp(world, c)?.name === 'state_machine')
assert(machines.length, 'the examples include state machines')
for (const m of machines) {
  const named = [...new Set(m.machine.transitions.map(t => t.event))].sort()
  assert.deepEqual(Object.keys(receivers).filter(id => receivers[id].includes(m.id)).sort(), named, `${m.id} receives exactly its transitions' events`)
}
assert(receivers['gesture.drag'].includes('casmachines.drag'), 'the drag machine receives gesture.drag')
// Ticket 2529: the pop-out machine pops out and docks on the menu's entries; a long press opens the menu, which no
// machine receives, so gesture.long_press is a gap again.
for (const id of ['menu.pop_out', 'menu.dock']) assert(receivers[id].includes('casmachines.popout'), `the pop-out machine receives ${id}`)
const gaps = first['report.json'].discovery_gaps.filter(g => g.kind === 'event_without_receiver').map(g => g.id)
for (const id of ['gesture.drag', 'menu.pop_out', 'menu.dock']) assert(!gaps.includes(id), `${id} is no longer a gap`)
assert(!receivers['gesture.long_press'].includes('casmachines.popout') && gaps.includes('gesture.long_press'), 'no machine pops out on a long press')
assert.deepEqual(receivers['gesture.resize'], [], 'no machine or script listens for gesture.resize')
assert(gaps.includes('gesture.resize'), 'an event nothing receives stays a gap')
{
  // A machine transition on an event makes the machine its receiver; without one, the event is a gap again.
  const probe = structuredClone(world), drag = probe.capsules.get('casmachines.drag')
  drag.machine.transitions.find(t => t.event === 'gesture.drag').event = 'gesture.resize'
  const probed = generateMatrix(probe), drives = probed['drives.json'].events, gapsAfter = probed['report.json'].discovery_gaps.map(g => g.id)
  assert(drives.find(e => e.id === 'gesture.resize').receivers.includes('casmachines.drag'), 'a transition on gesture.resize makes the machine its receiver')
  assert(!drives.find(e => e.id === 'gesture.drag').receivers.length && gapsAfter.includes('gesture.drag'), 'with no transition on gesture.drag, it is a gap again')
}

const groups = first['drives.json'].port_groups, resolved = inspectPorts(world).ports
const listed = (from, output, to, input) => groups.some(g => g.outputs.some(p => p.op === from && p.port === output) && g.inputs.some(p => p.op === to && p.port === input))
assert(listed('not', 'out', 'not', 'in'))
assert(listed('cycle', 'out', 'round', 'value'))
assert(!listed('clock', 'out', 'not', 'in'))

// These samples use real capsules and wires, not just the comparator used to group them.
function wireProbe(sourceId, sourcePort, targetId, targetPort, changeSource) {
  const parent = probeCapsule(world, 'program', 'matrix_probe.graph', { name: 'program' })
  const copies = [sourceId, targetId].map((id, i) => {
    const original = world.capsules.get(id), c = structuredClone(original)
    delete c.label; c.id = `matrix_probe.node${i}`; c.home = { capsule: parent.id, host: 'nodes' }
    const ports = resolved.get(id)
    c.ports = ports.map(p => ({ name: p.name, direction: p.direction, value_type: structuredClone(p.value_type) }))
    c.bindings = ports.filter(p => p.direction === 'in' && p.required && !(i === 1 && p.name === targetPort))
      .map(p => ({ port: p.name, source: { kind: 'context', ref: 'matrix.input' } }))
    return c
  })
  changeSource?.(copies[0])
  parent.wires = [{ from: { capsule: copies[0].id, port: sourcePort }, to: { capsule: copies[1].id, port: targetPort } }]
  return validateProbe(world, [parent, ...copies])
}
assert.deepEqual(wireProbe('matrixports.not', 'out', 'matrixports.not', 'in'), [])
assert.deepEqual(wireProbe('matrixports.cycle', 'out', 'matrixports.round', 'value'), [])
assert(wireProbe('matrixports.clock', 'out', 'matrixports.not', 'in').some(e => e.includes('joins')))
assert(wireProbe('matrixports.cycle', 'out', 'matrixports.round', 'value', c => {
  c.logic.op.unit = 'ms'; c.ports.find(p => p.name === 'out').value_type.unit = 'ms'
}).some(e => e.includes('joins')))

const contains = first['contains.json'].types
function containment(parentType, host, childType) {
  const parent = probeCapsule(world, parentType, 'matrix_probe.parent', parentType === 'program' ? { name: 'program' } : undefined)
  const child = probeCapsule(world, childType, 'matrix_probe.child', undefined, { capsule: parent.id, host })
  const declared = contains.find(t => t.type === parentType).hosts.find(h => h.name === host).accepts.includes(childType)
  return { declared, errors: validateProbe(world, [parent, child]) }
}
assert.equal(containment('program', 'nodes', 'group').declared, true)
assert.deepEqual(containment('program', 'nodes', 'group').errors, [])
assert.equal(containment('program', 'nodes', 'table').declared, false)
assert(containment('program', 'nodes', 'table').errors.some(e => e.includes('does not accept type table')))
assert.equal(containment('program', 'nodes', 'app').declared, false)
assert(containment('program', 'nodes', 'app').errors.some(e => e.includes('has no home')))

// A concrete event/trigger pairing also passes complete script validation.
const event = first['drives.json'].events.find(e => e.id === 'gesture.drag')
assert(event.script_types.includes('script'))
const script = probeCapsule(world, 'script', 'matrix_probe.script', { name: 'script', max_effects: 0 })
const trigger = probeCapsule(world, 'step', 'matrix_probe.trigger', { name: 'trigger', on: 'event', ref: event.id }, { capsule: script.id, host: 'steps' })
const end = probeCapsule(world, 'step', 'matrix_probe.end', { name: 'return' }, trigger.home)
script.flow = [{ from: trigger.id, exit: 'next', to: end.id }]
assert.deepEqual(validateProbe(world, [script, trigger, end]), [])
trigger.logic.op.ref = 'matrix.absent'
assert(validateProbe(world, [script, trigger, end]).some(e => e.includes('unknown event')))

// Type defaults may depend on additional capsules, including those capsules' own references.
const dependent = structuredClone(world), extraMenu = structuredClone(world.capsules.get('menus.default'))
extraMenu.id = 'matrix_probe.extra_menu'; delete extraMenu.label
const dependencyErrors = []
assert.deepEqual(structure(extraMenu, 'extra-menu'), [])
add(dependent, extraMenu, dependencyErrors, 'extra-menu'); assert.deepEqual(dependencyErrors, [])
dependent.types.get('panel').defaults['interaction.menu'] = extraMenu.id
assert.deepEqual(meaning(dependent), [], 'the complete world with the menu default is valid')
const withDependency = generateMatrix(dependent)
assert.deepEqual(withDependency['report.json'].contract_errors, [])
for (const original of first['drives.json'].events) {
  const actual = withDependency['drives.json'].events.find(e => e.id === original.id)
  assert.deepEqual(actual.producer_types, original.producer_types, `${original.id} producers retain menu dependencies`)
  assert.deepEqual(actual.script_types, original.script_types, `${original.id} targets retain menu dependencies`)
}
const brokenSetup = structuredClone(dependent)
brokenSetup.capsules.delete(extraMenu.id)
assert.throws(() => generateMatrix(brokenSetup), /invalid matrix probe setup/, 'setup failures are not unsupported pairings')

const versioned = structuredClone(world), laterScript = structuredClone(world.types.get('script'))
laterScript.id = 'matrix_script_v2'; laterScript.version = 2
delete laterScript.label
assert.deepEqual(structure(laterScript, 'versioned-type'), [])
const versionErrors = []; add(versioned, laterScript, versionErrors, 'versioned-type')
assert.deepEqual(versionErrors, []); assert.deepEqual(meaning(versioned), [])
const versionedScript = probeCapsule(versioned, laterScript.id, script.id, { name: 'script', max_effects: 0 })
assert.equal(versionedScript.type.version, 2)
versionedScript.flow = structuredClone(script.flow)
const versionedTrigger = structuredClone(trigger); versionedTrigger.logic.op.ref = event.id
assert.deepEqual(validateProbe(versioned, [versionedScript, versionedTrigger, end]), [])
assert(generateMatrix(versioned)['drives.json'].events.find(e => e.id === event.id).script_types.includes(laterScript.id),
  'a native accepted version-2 event/script pairing is listed')

const changed = structuredClone(world)
changed.types.get('control').forms.pop()
assert.notEqual(canonical(generateMatrix(changed)['types.json']), canonical(first['types.json']), 'schema change updates matrix')

const directory = mkdtempSync(join(tmpdir(), 'capsuleer-matrix-test-'))
function save(artifacts) {
  for (const [name, artifact] of Object.entries(artifacts)) writeFileSync(join(directory, name), canonical(artifact) + '\n')
}
function status(probe) {
  const log = console.log, error = console.error
  try { console.log = console.error = () => {}; return runMatrix(['--check'], probe, directory) }
  finally { console.log = log; console.error = error }
}
try {
  save(first); assert.equal(status(world), 0)
  assert.equal(readFileSync(join(directory, 'types.json'), 'utf8'), canonical(first['types.json']) + '\n')
  writeFileSync(join(directory, 'types.json'), '{}\n')
  assert.equal(status(world), 1, '--check rejects stale bytes')

  const noHelp = structuredClone(world)
  noHelp.effects.get('notify').purpose = '  '
  const badAction = generateMatrix(noHelp); save(badAction)
  assert(badAction['report.json'].contract_errors.some(e => e.includes('action notify has no help')))
  assert.equal(status(noHelp), 1, '--check rejects a contract error even when generated bytes agree')

  const noProducer = newWorld(), loadErrors = []
  load(BASE, noProducer, loadErrors); assert.deepEqual(loadErrors, [])
  // Keep the default machine references valid without their rule and step children: this probe turns those
  // types' logic off in order to create an event with no possible producer.
  for (const id of ['machines.bar_show', 'machines.pop_out']) {
    for (const [child, c] of noProducer.capsules) if (c.home?.capsule === id) noProducer.capsules.delete(child)
    const machine = noProducer.capsules.get(id)
    for (const state of machine.machine.states) { state.entry = []; state.exit = [] }
    machine.machine.transitions = [{ from: machine.machine.states[0].name, to: machine.machine.states[1].name, event: 'gesture.press', priority: 10 }]
    delete machine.wires
  }
  noProducer.events.set('matrix.orphan', { id: 'matrix.orphan', purpose: 'An event with no permitted producer.', raised_by: ['logic'], payload: [] })
  for (const type of noProducer.types.values()) if (!type.logic) type.policy['logic.bypassed'] = 'off'
  assert.deepEqual(meaning(noProducer), [])
  const orphan = generateMatrix(noProducer); save(orphan)
  assert(orphan['report.json'].contract_errors.some(e => e.includes('event matrix.orphan has no type')))
  assert.equal(status(noProducer), 1)

  const gap = structuredClone(world)
  gap.events.set('matrix.unused', { id: 'matrix.unused', purpose: 'A declared unused event.', raised_by: ['logic'], payload: [] })
  const discovered = generateMatrix(gap); save(discovered)
  assert.deepEqual(discovered['report.json'].contract_errors, [])
  assert(discovered['report.json'].discovery_gaps.some(g => g.kind === 'event_without_receiver' && g.id === 'matrix.unused'))
  assert.equal(status(gap), 0, 'a discovery gap does not fail --check')
} finally {
  const target = resolve(directory)
  assert(target.startsWith(resolve(tmpdir()) + sep) && basename(target).startsWith('capsuleer-matrix-test-'), 'delete only this test-owned directory')
  rmSync(target, { recursive: true })
}
console.log('PASS matrix determinism, coverage, event receivers, checker pairings, stale bytes, contract errors and discovery gaps')
