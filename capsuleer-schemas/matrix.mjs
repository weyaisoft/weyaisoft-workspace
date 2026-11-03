#!/usr/bin/env node
// trace: ARC-0018 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0022 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0026
// trace: ARC-0023 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0028 REQ-0050 TST-0035
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BASE, VALID, ROOT, canonical, normaliseType, sameType, policyOf, resolvedDefault, hostAccepts,
  newWorld, load, add, structure, meaning, checkWorld, effectiveOp, eventOf, inspectPorts } from './validate.mjs'

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const sorted = (values, key) => [...values].sort((a, b) => compare(key(a), key(b)))
const outputNames = ['types.json', 'contains.json', 'drives.json', 'report.json']
export const OUTPUT = join(ROOT, 'matrix')

export function loadMatrixWorld() {
  const world = newWorld(), errors = []
  load([...BASE, ...VALID], world, errors)
  if (errors.length) throw Error(errors.join('\n'))
  return world
}

// Declarations can refer to capsules (for example menus), which can have dependencies of their own.
// Retain the complete checked world rather than dropping those dependencies from capability probes.
export function probeWorld(world) {
  return structuredClone(world)
}

export function probeCapsule(world, type, id, operation, home) {
  const declaration = world.types.get(type)
  if (!declaration) throw Error(`matrix probe names unknown type ${type}`)
  return { schema: 'capsuleer/capsule@1', id, type: { id: type, version: declaration.version }, revision: 1,
    owner: { kind: 'system', id: 'capsuleer' }, origin: { made_by: { kind: 'system', id: 'capsuleer' }, created_ms: 1793059200000 },
    text: { title_key: 'capsule.menus.default.title', intent: 'Checks a declared schema capability before presenting it.', description: 'A temporary capsule checked by the same validator as ordinary documents.' },
    ...(operation ? { logic: { op: operation } } : {}), ...(home ? { home } : {}) }
}

export function validateProbe(world, capsules) {
  const probe = probeWorld(world), errors = []
  const setupErrors = meaning(probe)
  if (setupErrors.length) throw Error(`invalid matrix probe setup:\n${setupErrors.join('\n')}`)
  for (const c of capsules) {
    const shape = structure(c, c.id); errors.push(...shape)
    if (!shape.length) add(probe, c, errors, 'matrix probe')
  }
  return errors.length ? errors : meaning(probe)
}

function emits(world, type, event) {
  const capsule = probeCapsule(world, type.id, 'matrix_probe.emitter', { name: 'emit', event: event.id, needs_approval: event.needs_approval ?? false })
  capsule.bindings = ['when', ...event.payload.map(p => p.name)].map(port => ({ port, source: { kind: 'context', ref: 'matrix.payload' } }))
  return validateProbe(world, [capsule]).length === 0
}

function receives(world, type, event) {
  const host = type.hosts?.find(h => hostAccepts(h, 'step'))
  if (!host) return false
  const script = probeCapsule(world, type.id, 'matrix_probe.script', { name: 'script', max_effects: 0 })
  const home = { capsule: script.id, host: host.name }
  const trigger = probeCapsule(world, 'step', 'matrix_probe.trigger', { name: 'trigger', on: 'event', ref: event.id }, home)
  const end = probeCapsule(world, 'step', 'matrix_probe.end', { name: 'return' }, home)
  script.flow = [{ from: trigger.id, exit: 'next', to: end.id }]
  return validateProbe(world, [script, trigger, end]).length === 0
}

export function generateMatrix(world) {
  const resolved = inspectPorts(world)
  const contract_errors = [...resolved.errors, ...checkWorld(world)]
  const types = sorted(world.types.values(), t => t.id), events = sorted(world.events.values(), e => e.id)
  const ops = sorted(world.ops.values(), o => o.name), effects = sorted(world.effects.values(), e => e.id)
  const scriptTypes = types.filter(t => effectiveOp(world, { type: { id: t.id } })?.name === 'script')
  const producers = new Map(), targets = new Map()
  for (const event of events) {
    const ids = types.filter(t => event.raised_by.includes('renderer') && world.renderers.has(t.renderer)
      || event.raised_by.includes('logic') && emits(world, t, event)).map(t => t.id)
    producers.set(event.id, ids)
    targets.set(event.id, scriptTypes.filter(t => receives(world, t, event)).map(t => t.id))
    // The engine raises its own events (state.changed after a write commits), so they need no producing type.
    if (!ids.length && !event.raised_by.includes('engine')) contract_errors.push(`event ${event.id} has no type that can raise it`)
  }
  for (const effect of effects) if (!effect.purpose?.trim()) contract_errors.push(`action ${effect.id} has no help (purpose)`)

  const per_type = types.map(type => {
    const settings = sorted(world.settings.values(), s => s.id).filter(s => policyOf(type, s.id) !== 'off')
    // A type with no renderer (ticket 2536, a named layout) has no renderer or forms in its row.
    return { id: type.id, ...type.renderer === undefined ? {} : { renderer: type.renderer }, forms: [...type.forms ?? []].sort(compare),
      setting_groups: [...new Set(settings.map(s => s.group))].sort(compare),
      settings: settings.map(s => ({ id: s.id, policy: policyOf(type, s.id) })),
      events_raised: events.filter(e => producers.get(e.id).includes(type.id)).map(e => e.id),
      actions_accepted: [],
      switchable_abilities: settings.filter(s => s.value_type.kind === 'bool' && policyOf(type, s.id) === 'on')
        .map(s => ({ setting: s.id, default: resolvedDefault(world, type, s.id), help_key: s.help_key })),
    }
  })
  const contains = types.map(type => ({ type: type.id, parts: [...(type.parts ?? [])],
    hosts: sorted(type.hosts ?? [], h => h.name).map(host => ({ name: host.name,
      accepts: types.filter(child => hostAccepts(host, child.id)).map(child => child.id) })) }))

  // The checker supplies complete, parameter-resolved ports, including component and event ports.
  // Equal descriptors form a Cartesian set of compatible outputs and inputs. This is a type relation,
  // not permission to cross component boundaries or overwrite an already supplied input.
  const groups = new Map(), witnessed = new Set()
  for (const c of sorted(world.capsules.values(), c => c.id)) {
    const operation = effectiveOp(world, c)
    if (!operation || !world.ops.has(operation.name)) continue
    witnessed.add(operation.name)
    for (const port of resolved.ports.get(c.id) ?? []) {
      const vt = normaliseType(port.value_type), key = canonical(vt)
      let group = [...groups.values()].find(g => sameType(g.value_type, vt))
      if (!group) { group = { value_type: vt, outputs: new Map(), inputs: new Map() }; groups.set(key, group) }
      const direction = port.direction === 'out' ? group.outputs : group.inputs
      const identity = `${operation.name}.${port.name}`
      if (!direction.has(identity)) direction.set(identity, { op: operation.name, port: port.name, witnesses: [] })
      direction.get(identity).witnesses.push(c.id)
    }
  }
  const port_groups = [...groups].sort(([a], [b]) => compare(a, b)).map(([, group]) => ({
    value_type: group.value_type, outputs: [...group.outputs.values()], inputs: [...group.inputs.values()],
  }))
  const declarations = sorted(world.capsules.values(), c => c.id).map(c => ({ capsule: c.id, op: effectiveOp(world, c), machine: c.machine })).filter(c => c.op)
  // A receiver is any op the checker gives an event's payload to, apart from emit, which raises it, and any state
  // machine with a transition on the event (read as validate.mjs's machine checks read it: a state_machine capsule's
  // machine.transitions[].event).
  const receivesEvent = ({ op, machine }, id) => op.name === 'state_machine' ? (machine?.transitions ?? []).some(t => t.event === id)
    : op.name !== 'emit' && eventOf(op) === id
  const event_drives = events.map(event => ({ id: event.id, raised_by: event.raised_by, payload: event.payload,
    producer_types: producers.get(event.id), script_types: targets.get(event.id),
    receivers: declarations.filter(d => receivesEvent(d, event.id)).map(d => d.capsule) }))
  const discovery_gaps = [
    ...event_drives.filter(e => !e.receivers.length).map(e => ({ kind: 'event_without_receiver', id: e.id })),
    ...effects.filter(e => !declarations.some(d => d.op.name === 'effect' && d.op.action === e.id)).map(e => ({ kind: 'action_without_trigger', id: e.id })),
  ]
  const sources = [...BASE, ...VALID, ...readdirSync(join(ROOT, 'schemas')).filter(n => n.endsWith('.json')).map(n => join(ROOT, 'schemas', n))]
    .map(p => relative(ROOT, p).replaceAll('\\', '/')).sort(compare)
  const report = { contract_errors: [...new Set(contract_errors)].sort(compare), discovery_gaps,
    sources, actions_status: 'Type action columns await capability lists (IMP-0026).',
    port_scope: 'Concrete signature instances from checked examples. Each group pairs every output with every input at its exact value type and unit. Retain witness parameters and component/flow rules; raw signatures describe other parameterisations.',
    unwitnessed_ops: ops.filter(o => !witnessed.has(o.name)).map(o => o.name),
    renderer_events: 'Producer types reflect the catalogue renderer role; gesture execution is not tested by this report.' }
  return { 'types.json': { types: per_type, actions_status: report.actions_status }, 'contains.json': { types: contains },
    'drives.json': { events: event_drives, ops, effects, port_groups }, 'report.json': report }
}

export function matrixStatus(artifacts, directory = OUTPUT) {
  const errors = [...artifacts['report.json'].contract_errors]
  if (existsSync(directory)) for (const name of readdirSync(directory))
    if (name.endsWith('.json') && !outputNames.includes(name)) errors.push(`unexpected matrix file: ${name}`)
  for (const name of outputNames) {
    const path = join(directory, name), expected = canonical(artifacts[name]) + '\n'
    if (!existsSync(path) || readFileSync(path, 'utf8') !== expected) errors.push(`matrix differs: ${name}; run node capsuleer-schemas/matrix.mjs`)
  }
  return errors
}

export function runMatrix(args = process.argv.slice(2), world = loadMatrixWorld(), directory = OUTPUT) {
  if (args.some(a => a !== '--check') || args.length > 1) { console.error('Usage: node capsuleer-schemas/matrix.mjs [--check]'); return 1 }
  const artifacts = generateMatrix(world), report = artifacts['report.json']
  const errors = args.includes('--check') ? matrixStatus(artifacts, directory) : report.contract_errors
  if (errors.length) { for (const error of errors) console.error(error); return 1 }
  if (!args.includes('--check')) {
    mkdirSync(directory, { recursive: true })
    for (const name of outputNames) writeFileSync(join(directory, name), canonical(artifacts[name]) + '\n')
  }
  console.log(`PASS matrix ${args.includes('--check') ? 'current' : 'generated'}; ${report.discovery_gaps.length} discovery gaps (report.json)`)
  return 0
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exitCode = runMatrix()
