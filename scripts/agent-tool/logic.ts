// trace: REQ-0004 ARC-0003 IMP-0005 BRN-0124 BRN-0147
// The agent tool's logic operations (IMP-0005): scripts made of step capsules, the triggers that start them, and the
// steps they run, each change one checked change set made by the agent through the store's apply_change_set, as the
// change operations in tools.ts are. Nothing here is behaviour of its own: every script, step, trigger, constant and
// variable is a capsule the compiler checks and the runtime runs (BRN-0124), and a refusal is the compiler's reason.
//
// A script sits in the logic host of the app holding the capsule it is for. Its action steps run in order, each joined
// to the next by its flow; every trigger joins the first. A step is one of:
//   open  - the open_capsule effect on a capsule (a page is shown, anything else focused);
//   set   - a set step giving a variable a value: the variable itself, the variable bound to a capsule's value port,
//           or (part shown) the variable that says whether a capsule is shown;
//   show / hide - set with part shown, true or false.
// A step's fixed input (the capsule to open, the value to set) is a const rule capsule wired into it.
import { capsule, newKey, readWorld, Refused, reput, send, text, titleOf, type Change, type Json, type Options, type Store, type World } from './tools.ts'

const PRESS = 'gesture.press'
const opOf = (c: Json | undefined): Json => c?.logic?.op ?? {}
const homedIn = (world: World, id: string) => [...world.capsules.values()].filter(c => c.home?.capsule === id)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'step'

// The app root a capsule lives in, by home.
function appOf(world: World, c: Json): Json {
  const seen = new Set<string>()
  for (let at: Json | undefined = c; at && !seen.has(at.id); at = world.capsules.get(at.home?.capsule)) {
    seen.add(at.id)
    if (world.types.get(at.type?.id)?.renderer === 'app') return at
  }
  throw new Refused(`${c.id} isn't inside an app, so no app's logic can hold a script for it.`)
}
function script(world: World, id: unknown): Json {
  const found = capsule(world, id)
  if (opOf(found).name !== 'script') throw new Refused(`${found.id} isn't a script; add_script makes one.`)
  return found
}
const isProgram = (c: Json | undefined) => c?.type?.id === 'program'
// A script or a program, which holds rules: a script's in its steps host, a program's in its nodes host. A program has no
// steps: the runtime works out its rules whenever it is read, and its outputs (add_output) are what capsules bind to.
function holder(world: World, id: unknown): { c: Json; host: string } {
  const found = capsule(world, id)
  if (isProgram(found)) return { c: found, host: 'nodes' }
  if (opOf(found).name !== 'script') throw new Refused(`${found.id} is neither a script nor a program; add_script makes a script, create with type program a program.`)
  return { c: found, host: 'steps' }
}

// One logic change being put together: the capsules it adds or replaces, those it deletes, its text, and the ids it
// has taken, so two new capsules never share one.
class Draft {
  put = new Map<string, Json>()
  gone = new Map<string, Json>()
  text: Record<string, string> = {}
  readonly world: World
  readonly options: Options
  constructor(world: World, options: Options) { this.world = world; this.options = options }
  // The capsule as this change leaves it.
  get(id: string): Json | undefined { return this.gone.has(id) ? undefined : this.put.get(id)?.capsule ?? this.world.capsules.get(id) }
  homedIn(id: string) {
    const ids = new Set([...homedIn(this.world, id).map(c => c.id), ...[...this.put.values()].filter(p => p.capsule.home?.capsule === id).map(p => p.capsule.id)])
    return [...ids].map(i => this.get(i)).filter((c): c is Json => !!c && c.home?.capsule === id)
  }
  freeId(base: string) {
    let id = base
    for (let n = 2; this.world.capsules.has(id) || this.put.has(id); n++) id = `${base}-${n}`
    return id
  }
  // A new capsule of a type the world holds, made by the agent, with its title.
  add(id: string, typeId: string, home: Json, title: string, intent: string, description: string, body: Json = {}) {
    const type = this.world.types.get(typeId)
    if (!type) throw new Refused(`This world has no ${typeId} type.`)
    const made = { kind: 'agent', id: this.options.agent }
    const titleKey = newKey(this.world, id, 'title')
    const c: Json = { schema: 'capsuleer/capsule@1', id, type: { id: type.id, version: type.version }, revision: 1, owner: made,
      origin: { made_by: made, created_ms: (this.options.now ?? Date.now)() }, text: { title_key: titleKey, intent, description }, home, ...body }
    this.put.set(id, { capsule: c, replaces_revision: null })
    this.text[titleKey] = title
    return c
  }
  // A stored capsule changed: put at its next revision once, however many edits this change makes to it.
  edit(id: string, change: (next: Json) => void) {
    const had = this.put.get(id)
    if (had) { change(had.capsule); return had.capsule }
    const next = reput(this.world.capsules.get(id)!, change)
    this.put.set(id, next)
    return next.capsule
  }
  drop(id: string) {
    const fresh = this.put.get(id)?.replaces_revision === null
    this.put.delete(id)
    const stored = this.world.capsules.get(id)
    if (!fresh && stored) this.gone.set(id, stored)
  }
  change(): Change {
    return { put: [...this.put.values()], delete: [...this.gone.values()].map(c => ({ id: c.id, revision: c.revision })), text: this.text }
  }
}

// One end of a wire: a capsule's port, as {"capsule": id, "port": name}.
interface End { capsule: string; port: string }
function endOf(a: unknown, what: string): End {
  const e = a as Json
  if (!e || typeof e !== 'object') throw new Refused(`${what} is an object such as {"capsule": "blank.journal.when", "port": "out"}.`)
  return { capsule: text(e.capsule, `${what}'s capsule`), port: text(e.port, `${what}'s port`) }
}

// What a step does, as the agent gives it: a set step takes a fixed value, or `from`, the port of a rule or trigger in
// the same script whose output it sets.
interface Step { do: string; capsule: string; value?: unknown; part?: string; from?: End }
function stepOf(a: unknown): Step {
  const s = a as Json
  if (!s || typeof s !== 'object') throw new Refused('A step is an object such as {"do": "open", "capsule": "blank.page-1"}.')
  if (!['open', 'set', 'show', 'hide'].includes(s.do)) throw new Refused(`A step's do is open, set, show or hide, not ${JSON.stringify(s.do)}.`)
  if (s.do === 'set' && ('value' in s) === (s.from !== undefined)) throw new Refused('A set step needs either the value to set or from, the port whose output it sets.')
  if (s.from !== undefined && s.do !== 'set') throw new Refused('Only a set step takes from.')
  if (s.part !== undefined && !['value', 'shown'].includes(s.part)) throw new Refused(`A set step's part is value or shown, not ${JSON.stringify(s.part)}.`)
  return { do: s.do, capsule: text(s.capsule, 'A step\'s capsule'), value: s.value, part: s.part,
    ...(s.from !== undefined ? { from: endOf(s.from, 'from') } : {}) }
}

const BOOL = { kind: 'bool' }
// The variable a set step on `target` sets: the target if it is one, the variable bound to its value port, or for part
// shown the variable bound to its shown port, made (in its app's logic, starting true, kept on the device as the page
// keeps values that outlast a session) and bound if it has none.
function variableFor(draft: Draft, target: Json, part: string | undefined): Json {
  if (opOf(target).name === 'variable' && part !== 'shown') return target
  const port = part ?? 'value'
  const bound = (target.bindings ?? []).find((b: Json) => b.port === port && b.source?.kind === 'variable')
  if (bound) return draft.get(bound.source.ref) ?? capsule(draft.world, bound.source.ref)
  if (port !== 'shown') throw new Refused(`${target.id} has no value port bound to a variable, so there is nothing of it to set; set a variable, or use part shown to show or hide it.`)
  const app = appOf(draft.world, target)
  const name = titleOf(draft.world, target)
  const variable = draft.add(draft.freeId(`${target.id}.shown`), 'variable', { capsule: app.id, host: 'logic' }, `${name} shown`,
    `Whether ${name} is shown; logic sets it.`.slice(0, 160),
    `True while ${target.id} is drawn; a script's set step makes it false to hide it and true to show it again.`,
    { logic: { op: { name: 'variable', value_type: BOOL, value: true, lifetime: 'device', audience: 'shared' } } })
  draft.edit(target.id, next => {
    next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== 'shown'), { name: 'shown', direction: 'in', value_type: BOOL }]
    next.bindings = [...(next.bindings ?? []).filter((b: Json) => b.port !== 'shown'), { port: 'shown', source: { kind: 'variable', ref: variable.id } }]
  })
  return variable
}

// The constants a step owns: the const rules wired into it that addStep made for it (<step>.value...). A rule or trigger
// that feeds it through `from` is the script's, so changing or removing the step leaves it.
const ownConsts = (draft: Draft, scriptId: string, step: string): string[] =>
  (draft.get(scriptId)?.wires ?? []).filter((w: Json) => w.to?.capsule === step).map((w: Json) => w.from.capsule as string)
    .filter((rule: string) => rule.startsWith(`${step}.value`) && opOf(draft.get(rule)).name === 'const')

// An action step in `scriptId` and the const rule wired into it, replacing step `replacing` when given.
function addStep(draft: Draft, scriptId: string, step: Step, replacing?: Json) {
  const target = draft.get(step.capsule)
  if (!target) throw new Refused(`There is no capsule ${JSON.stringify(step.capsule)} in this world.`)
  const name = titleOf(draft.world, target)
  const home = { capsule: scriptId, host: 'steps' }
  let op: Json, port: string, valueType: Json, value: unknown, title: string, says: string
  if (step.do === 'open') {
    op = { name: 'effect', action: 'open_capsule', moves_money: false, needs_approval: false }
    port = 'capsule'; valueType = { kind: 'ref', to: 'capsule' }; value = target.id
    title = `open ${name}`; says = `Opens ${target.id}: a page is shown, any other capsule focused.`
  } else {
    const part = step.do === 'set' ? step.part : 'shown'
    value = step.do === 'show' ? true : step.do === 'hide' ? false : step.value
    const variable = variableFor(draft, target, part)
    op = { name: 'set', variable: variable.id }
    port = 'value'; valueType = opOf(variable).value_type
    title = step.do === 'set' ? `set ${name}` : `${step.do} ${name}`
    const to = step.from ? `the ${step.from.port} of ${step.from.capsule}` : JSON.stringify(value)
    says = `Sets ${variable.id} to ${to}${step.do === 'set' ? '' : `, so ${target.id} is ${step.do === 'show' ? 'shown' : 'hidden'}`}.`
  }
  const id = replacing?.id ?? draft.freeId(`${scriptId}.${slug(title)}`)
  const ports = step.do === 'open' ? [{ name: port, direction: 'in', value_type: valueType }] : undefined
  if (replacing) {
    for (const rule of ownConsts(draft, scriptId, id)) draft.drop(rule)
    draft.edit(scriptId, next => { next.wires = (next.wires ?? []).filter((w: Json) => w.to?.capsule !== id) })
    const step = draft.edit(id, next => {
      next.logic = { op }
      if (ports) next.ports = ports; else delete next.ports
      next.text = { ...next.text, intent: says.slice(0, 160) }
    })
    // Its title says what it now does, as a new step's would.
    if (step.text?.title_key) draft.text[step.text.title_key] = title
  } else {
    draft.add(id, 'step', home, title, says.slice(0, 160), `A step of ${scriptId}. ${says}`.slice(0, 1000), { logic: { op }, ...(ports ? { ports } : {}) })
  }
  // Fed from a port in the script: a wire, and no constant of its own.
  if (step.from) {
    const from = step.from
    if (draft.get(from.capsule)?.home?.capsule !== scriptId) throw new Refused(`${from.capsule} isn't a rule or trigger of ${scriptId}, so its output can't feed this step.`)
    draft.edit(scriptId, next => { next.wires = [...(next.wires ?? []), { from, to: { capsule: id, port } }] })
    return id
  }
  const rule = draft.freeId(`${id}.value`)
  draft.add(rule, 'rule', home, `${title} value`, `The fixed ${port} the ${title} step takes.`.slice(0, 160),
    `A constant wired into ${id}'s ${port} port: ${JSON.stringify(value)}.`.slice(0, 1000),
    { logic: { op: { name: 'const', value_type: valueType, value } }, ports: [{ name: 'out', direction: 'out', value_type: valueType }] })
  draft.edit(scriptId, next => {
    next.wires = [...(next.wires ?? []), { from: { capsule: rule, port: 'out' }, to: { capsule: id, port } }]
  })
  return id
}

// A trigger op: a press on `from` (a button trigger, which hears gesture.press on its capsule), or a catalogued event
// it raises (an event trigger naming it in from).
function triggerOp(world: World, from: unknown, event: unknown): Json {
  const source = capsule(world, from)
  const on = event === undefined ? PRESS : text(event, 'event')
  return on === PRESS ? { name: 'trigger', on: 'button', ref: source.id } : { name: 'trigger', on: 'event', ref: on, from: [source.id] }
}
const sourceOf = (op: Json): string | undefined => op.on === 'button' ? op.ref : op.from?.[0]
const heard = (world: World, op: Json) => op.on === 'call' ? 'a call' : op.on === 'button'
  ? `a press on ${titleOf(world, capsule(world, op.ref))}` : `${op.ref} from ${titleOf(world, capsule(world, sourceOf(op)))}`
function addTrigger(draft: Draft, scriptId: string, op: Json) {
  const source = sourceOf(op)
  const what = heard(draft.world, op)
  const id = draft.freeId(`${scriptId}.${source === undefined ? 'start' : `on-${slug(source)}`}`)
  draft.add(id, 'step', { capsule: scriptId, host: 'steps' }, source === undefined ? 'start' : `on ${titleOf(draft.world, capsule(draft.world, source))}`,
    `Starts ${scriptId} on ${what}.`.slice(0, 160), `The trigger step of ${scriptId}: ${what} starts a run, which goes on to its first step.`.slice(0, 1000),
    { logic: { op } })
  return id
}

// The script's flow and wires redone from its steps: every trigger joins the first action step and each action step the
// next, in `order` or else the order its flow had them, any others last; wires only between capsules still there; and
// as many effects as it has effect steps. Gives the order.
function rejoin(draft: Draft, scriptId: string, order?: string[]) {
  const steps = draft.homedIn(scriptId)
  const triggers = steps.filter(c => opOf(c).name === 'trigger').map(c => c.id)
  const actions = new Set(steps.filter(c => c.type?.id === 'step' && opOf(c).name !== 'trigger').map(c => c.id))
  let ordered = order
  if (!ordered) {
    const next = new Map<string, string>((draft.get(scriptId)!.flow ?? []).filter((e: Json) => actions.has(e.from) && actions.has(e.to)).map((e: Json) => [e.from, e.to]))
    const targets = new Set(next.values())
    const walked: string[] = []
    for (let at = [...actions].find(a => !targets.has(a)); at && !walked.includes(at); at = next.get(at)) walked.push(at)
    ordered = walked
  }
  const runs = [...ordered.filter(a => actions.has(a)), ...[...actions].filter(a => !ordered!.includes(a))]
  const here = new Set(steps.map(c => c.id))
  const effects = runs.filter(a => opOf(draft.get(a)).name === 'effect').length
  draft.edit(scriptId, next => {
    next.flow = [...(runs.length ? triggers.map(t => ({ from: t, exit: 'next', to: runs[0] })) : []),
      ...runs.slice(1).map((to, i) => ({ from: runs[i], exit: 'next', to }))]
    next.wires = (next.wires ?? []).filter((w: Json) => here.has(w.from?.capsule) && here.has(w.to?.capsule))
    if (!next.wires.length) delete next.wires
    next.logic = { op: { ...opOf(next), max_effects: effects } }
  })
  return runs
}

async function addScript(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const name = text(a.name, 'name')
  // No steps yet is allowed: a script whose steps set what its rules work out gets its rules (add_rule), then its steps.
  if (!Array.isArray(a.steps)) throw new Refused('steps must list its steps, such as [{"do": "open", "capsule": "blank.page-1"}], or be [] to add them later.')
  const steps = a.steps.map(stepOf)
  const when = a.when as Json | undefined
  const owner = a.attach_to ?? when?.from ?? steps[0]?.capsule
  if (owner === undefined) throw new Refused('A script with no steps and no when needs attach_to: a capsule in the app whose logic holds it.')
  const app = appOf(world, capsule(world, owner))
  const id = draft.freeId(`${app.id.split('.')[0]}.${slug(name)}`)
  draft.add(id, 'script', { capsule: app.id, host: 'logic' }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20),
    { logic: { op: { name: 'script', max_effects: 0 } }, flow: [] })
  const trigger = addTrigger(draft, id, when ? triggerOp(world, when.from, when.event) : { name: 'trigger', on: 'call' })
  const order = rejoin(draft, id, steps.map((step: Step) => addStep(draft, id, step)))
  const done = await send(store, world, options, 'add_script', `Add script "${name}" to ${titleOf(world, app)}`, draft.change())
  return { ...done, script: id, trigger, steps: order }
}

async function addTriggerTool(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const op = triggerOp(world, a.from, a.event)
  const trigger = addTrigger(draft, s.id, op)
  rejoin(draft, s.id)
  const done = await send(store, world, options, 'add_trigger', `Start ${titleOf(world, s)} on ${heard(world, op)}`, draft.change())
  return { ...done, script: s.id, trigger }
}

// A step put into the script before step `before`, or last.
async function stepInto(store: Store, options: Options, a: Json, step: Step, op: string) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const order = rejoin(new Draft(world, options), s.id)
  if (a.before !== undefined && !order.includes(a.before)) throw new Refused(`${JSON.stringify(a.before)} isn't one of ${s.id}'s steps; they are ${order.join(', ') || 'none yet'}.`)
  const id = addStep(draft, s.id, step)
  const at = a.before === undefined ? order.length : order.indexOf(a.before)
  rejoin(draft, s.id, [...order.slice(0, at), id, ...order.slice(at)])
  const done = await send(store, world, options, op, `Add a step to ${titleOf(world, s)}: ${step.do} ${titleOf(world, capsule(world, step.capsule))}`, draft.change())
  return { ...done, script: s.id, step: id }
}

// The logic capsule `id` and the script or program it belongs to.
function logicPart(world: World, id: unknown) {
  const c = capsule(world, id)
  if (opOf(c).name === 'script' || isProgram(c)) return { c, s: c }
  const s = world.capsules.get(c.home?.capsule)
  if (!(opOf(s).name === 'script' || isProgram(s)) || !['step', 'rule'].includes(c.type?.id))
    throw new Refused(`${c.id} is neither a script or program nor one of a script's steps, triggers or rules or a program's rules.`)
  return { c, s: s! }
}

async function changeLogic(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const { c, s } = logicPart(world, a.capsule)
  let what: string
  if (c === s) {
    throw new Refused(`${c.id} is a ${isProgram(c) ? 'program' : 'script'}: change its ${isProgram(c) ? 'rules' : 'steps and triggers'} by their ids, rename it with rename, or remove it with remove_logic.`)
  } else if (c.type?.id === 'rule') {
    throw new Refused(`${c.id} is a rule: remove it with remove_logic and add the one wanted with add_rule.`)
  } else if (opOf(c).name === 'trigger') {
    if (a.from === undefined && a.event === undefined) throw new Refused('Changing a trigger needs from, event or both.')
    const had = opOf(c)
    if (had.on !== 'button' && had.on !== 'event') throw new Refused(`${c.id} starts on ${had.on}; only press and event triggers change here. Remove it and add another.`)
    const op = triggerOp(world, a.from ?? sourceOf(had), a.event ?? (had.on === 'button' ? PRESS : had.ref))
    draft.edit(c.id, next => { next.logic = { op } })
    what = `Start ${titleOf(world, s)} on ${heard(world, op)} instead of ${heard(world, had)}`
  } else {
    const step = stepOf(a.step)
    addStep(draft, s.id, step, c)
    rejoin(draft, s.id)
    what = `Change ${titleOf(world, c)} in ${titleOf(world, s)} to ${step.do} ${titleOf(world, capsule(world, step.capsule))}`
  }
  const done = await send(store, world, options, 'change_logic', what, draft.change())
  return { ...done, capsule: c.id }
}

async function removeLogic(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const { c, s } = logicPart(world, a.capsule)
  const removed = c === s ? [...draft.homedIn(s.id).map(x => x.id), s.id] : [c.id, ...ownConsts(draft, s.id, c.id)]
  for (const gone of removed) draft.drop(gone)
  // A program's wires to a rule go with it; a script's are redone from its steps.
  if (c !== s && isProgram(s)) draft.edit(s.id, next => {
    next.wires = (next.wires ?? []).filter((w: Json) => w.from?.capsule !== c.id && w.to?.capsule !== c.id)
    if (!next.wires.length) delete next.wires
  })
  else if (c !== s) rejoin(draft, s.id)
  const done = await send(store, world, options, 'remove_logic', c === s ? `Remove ${isProgram(s) ? 'program' : 'script'} ${titleOf(world, s)}` : `Remove ${titleOf(world, c)} from ${titleOf(world, s)}`, draft.change())
  return { ...done, removed }
}

// A value type as value-types.schema.json writes one, such as {"kind": "text", "max_bytes": 200, "format": "plain"}.
const valueType = (v: unknown, what: string) => {
  if (!v || typeof v !== 'object' || typeof (v as Json).kind !== 'string') throw new Refused(`${what} is a value type such as {"kind": "bool"} or {"kind": "text", "max_bytes": 200, "format": "plain"}.`)
  return v as Json
}

// A variable in the logic of the app holding attach_to: a named, typed value with its starting value, read by bindings
// and wires and changed by set steps. Its lifetime says how long a value set lasts: person keeps it in the store for
// the person on every device and across reloads, device on this device, session until the page closes.
async function addVariable(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const name = text(a.name, 'name')
  const app = appOf(world, capsule(world, a.attach_to))
  const type = valueType(a.value_type, 'value_type')
  if (!('value' in a)) throw new Refused('value is required: the variable\'s starting value, of its value type.')
  const id = draft.freeId(`${app.id.split('.')[0]}.${slug(name)}`)
  draft.add(id, 'variable', { capsule: app.id, host: 'logic' }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20), {
    logic: { op: { name: 'variable', value_type: type, value: a.value, lifetime: a.lifetime ?? 'person', audience: a.audience ?? 'shared',
      ...(a.as_of != null ? { as_of: asOf(a.as_of) } : {}) } },
    ports: [{ name: 'value', direction: 'out', value_type: type }] })
  const done = await send(store, world, options, 'add_variable', `Add variable "${name}" to ${titleOf(world, app)}`, draft.change())
  return { ...done, variable: id }
}

// A variable's as_of (#742): the day its starting value was written for, in a zone, so the runtime moves its dates to
// today until something sets it. The compiler checks the date and the zone.
const asOf = (v: unknown) => {
  const o = v as Json
  if (!o || typeof o !== 'object' || typeof o.date !== 'string' || typeof o.zone !== 'string' || Object.keys(o).some(k => k !== 'date' && k !== 'zone'))
    throw new Refused('as_of is {"date": "YYYY-MM-DD", "zone": "Europe/London"}: the day the starting value was written for, in that zone.')
  return { date: o.date, zone: o.zone }
}

// An existing variable's starting value, its as_of, or both (#742): value replaces the starting value, of the same value
// type; as_of sets the day it was written for, or null takes it away. What a person has set stays theirs.
async function changeVariable(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const variable = capsule(world, a.variable)
  if (opOf(variable).name !== 'variable') throw new Refused(`${variable.id} isn't a variable; add_variable makes one.`)
  if (!('value' in a) && !('as_of' in a)) throw new Refused('Give value (a new starting value), as_of ({date, zone}, or null to take it away), or both.')
  draft.edit(variable.id, next => {
    const op = next.logic.op
    if ('value' in a) op.value = a.value
    if (a.as_of === null) delete op.as_of
    else if ('as_of' in a) op.as_of = asOf(a.as_of)
  })
  const what = [...('value' in a ? ['starting value'] : []), ...('as_of' in a ? [a.as_of === null ? 'no as_of' : `as of ${a.as_of?.date}`] : [])].join(' and ')
  const done = await send(store, world, options, 'change_variable', `Change ${titleOf(world, variable)}: ${what}`, draft.change())
  return { ...done, variable: variable.id }
}

// A capsule's port bound to a variable, so it reads that variable's value: a table's rows, a chart's rows, a control's or
// input's value, whether it is shown, or a rule's input. A drawn capsule declares the port, in, of the variable's value
// type; a rule's ports come from its op. variable null takes the binding (and a drawn capsule's port) away.
async function bind(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const c = capsule(world, a.capsule)
  const port = text(a.port, 'port')
  if (!('variable' in a) && a.output === undefined) throw new Refused('variable or output is required: the variable the port reads (null to unbind it), or a program\'s output as <program>/<port>.')
  if ('variable' in a && a.output !== undefined) throw new Refused('Give variable or output, not both.')
  const logicNode = !!opOf(c).name
  let what: string
  if (a.output !== undefined) {
    // A program's output, read by a drawn capsule (a text, table or chart); a logic capsule takes one by wire instead.
    const ref = text(a.output, 'output'), at = ref.lastIndexOf('/')
    const program = capsule(world, at < 0 ? ref : ref.slice(0, at))
    const out = (program.ports ?? []).find((p: Json) => p.direction === 'out' && p.name === ref.slice(at + 1))
    if (at < 0 || !isProgram(program)) throw new Refused(`output is a program's output as <program>/<port>, such as blank.words/greeting; ${program.id} isn't a program.`)
    if (!out) throw new Refused(`${program.id} has no output ${JSON.stringify(ref.slice(at + 1))}; its outputs are ${(program.ports ?? []).filter((p: Json) => p.direction === 'out').map((p: Json) => p.name).join(', ') || 'none yet (add_output)'}.`)
    if (logicNode) throw new Refused(`${c.id} is a logic capsule: wire the program's output into it instead.`)
    draft.edit(c.id, next => {
      next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== port), { name: port, direction: 'in', value_type: out.value_type }]
      next.bindings = [...(next.bindings ?? []).filter((b: Json) => b.port !== port), { port, source: { kind: 'output', ref } }]
    })
    what = `Bind ${port} of ${titleOf(world, c)} to ${out.name} of ${titleOf(world, program)}`
  } else if (a.variable === null) {
    if (!(c.bindings ?? []).some((b: Json) => b.port === port)) throw new Refused(`${c.id}'s port ${port} isn't bound.`)
    draft.edit(c.id, next => {
      next.bindings = (next.bindings ?? []).filter((b: Json) => b.port !== port)
      if (!next.bindings.length) delete next.bindings
      if (!logicNode) { next.ports = (next.ports ?? []).filter((p: Json) => p.name !== port); if (!next.ports.length) delete next.ports }
    })
    what = `Unbind ${port} of ${titleOf(world, c)}`
  } else {
    const variable = capsule(world, a.variable)
    if (opOf(variable).name !== 'variable') throw new Refused(`${variable.id} isn't a variable; add_variable makes one.`)
    draft.edit(c.id, next => {
      if (!logicNode) next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== port), { name: port, direction: 'in', value_type: opOf(variable).value_type }]
      next.bindings = [...(next.bindings ?? []).filter((b: Json) => b.port !== port), { port, source: { kind: 'variable', ref: variable.id } }]
    })
    what = `Bind ${port} of ${titleOf(world, c)} to ${titleOf(world, variable)}`
  }
  const done = await send(store, world, options, 'bind', what, draft.change())
  return { ...done, capsule: c.id, port }
}

// A wire inside a script or program, from a port of a rule or trigger to a port of a rule or step, all of them its own;
// in a program, a wire into the program itself feeds one of its outputs.
function wired(draft: Draft, holderId: string, from: End, to: End) {
  for (const end of [from, to]) {
    if (end === to && end.capsule === holderId && isProgram(draft.get(holderId))) continue
    if (draft.get(end.capsule)?.home?.capsule !== holderId) throw new Refused(`${end.capsule} isn't in ${holderId}, so a wire there can't reach it.`)
  }
  return { from, to }
}

// A rule in a script or program: one op of the logic engine (record_make, records_put, math, compare, clock, format...),
// its inputs bound to variables (bind) or wired from rules and triggers in the same script or program (inputs), its
// output read by a set step's from, another rule's input or a program's output.
async function addRule(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const { c: s, host } = holder(world, a.program ?? a.script)
  const name = text(a.name, 'name')
  const op = a.op as Json
  if (!op || typeof op !== 'object' || typeof op.name !== 'string') throw new Refused('op is the rule\'s op, such as {"name": "clock"} or {"name": "math", "fn": "add"}.')
  const id = draft.freeId(`${s.id}.${slug(name)}`)
  const bindings = Object.entries((a.bind ?? {}) as Record<string, unknown>).map(([port, ref]) => {
    const variable = capsule(world, ref)
    if (opOf(variable).name !== 'variable') throw new Refused(`${variable.id} isn't a variable, so ${port} can't be bound to it.`)
    return { port, source: { kind: 'variable', ref: variable.id } }
  })
  // An op whose ports take a type variable (select, math, compare...) has them declared on the rule, fixing the type.
  if (a.ports !== undefined && !(Array.isArray(a.ports) && a.ports.every((p: Json) => p && typeof p.name === 'string' && ['in', 'out'].includes(p.direction))))
    throw new Refused('ports lists each port of the rule with its value type, such as [{"name": "then", "direction": "in", "value_type": {"kind": "int"}}].')
  draft.add(id, 'rule', { capsule: s.id, host }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20),
    { logic: { op }, ...(a.ports?.length ? { ports: a.ports } : {}), ...(bindings.length ? { bindings } : {}) })
  const wires = Object.entries((a.inputs ?? {}) as Record<string, unknown>).map(([port, from]) => wired(draft, s.id, endOf(from, `inputs.${port}`), { capsule: id, port }))
  if (wires.length) draft.edit(s.id, next => { next.wires = [...(next.wires ?? []), ...wires] })
  const done = await send(store, world, options, 'add_rule', `Add rule "${name}" (${op.name}) to ${titleOf(world, s)}`, draft.change())
  return { ...done, rule: id }
}

// A port takes one wire: a new one into it replaces the old.
const rewire = (draft: Draft, holderId: string, w: { from: End; to: End }) => draft.edit(holderId, next => {
  next.wires = [...(next.wires ?? []).filter((x: Json) => !(x.to?.capsule === w.to.capsule && x.to?.port === w.to.port)), w]
})

async function wire(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const { c: s } = holder(world, a.program ?? a.script)
  const w = wired(draft, s.id, endOf(a.from, 'from'), endOf(a.to, 'to'))
  rewire(draft, s.id, w)
  const done = await send(store, world, options, 'wire', `Wire ${w.from.capsule}/${w.from.port} into ${w.to.capsule}/${w.to.port}`, draft.change())
  return { ...done, [isProgram(s) ? 'program' : 'script']: s.id }
}

// An output of a program: a port of the program, of a value type, fed by the port of one of its rules. A drawn capsule
// binds to it (bind with output), and shows it as the runtime works it out, again whenever what it reads changes.
async function addOutput(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const program = capsule(world, a.program)
  if (!isProgram(program)) throw new Refused(`${program.id} isn't a program; create one with type program in an app's logic host.`)
  const name = text(a.name, 'name')
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Refused('name is a port name: lower-case letters, digits and _, such as greeting.')
  const type = valueType(a.value_type, 'value_type')
  const from = endOf(a.from, 'from')
  const w = wired(draft, program.id, from, { capsule: program.id, port: name })
  draft.edit(program.id, next => {
    next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== name), { name, direction: 'out', value_type: type }]
  })
  rewire(draft, program.id, w)
  const had = (program.ports ?? []).some((p: Json) => p.name === name)
  const done = await send(store, world, options, 'add_output', `${had ? 'Change' : 'Add'} output ${name} of ${titleOf(world, program)}, from ${from.capsule}/${from.port}`, draft.change())
  return { ...done, program: program.id, output: `${program.id}/${name}` }
}

const id = { type: 'string', description: 'A capsule id, such as blank.app-1.' }
const END = { type: 'object', required: ['capsule', 'port'], description: 'A port of a capsule.', properties: { capsule: { type: 'string' }, port: { type: 'string' } } }
const STEP = { type: 'object', required: ['do', 'capsule'], description: 'What one step does when the script runs.', properties: {
  do: { enum: ['open', 'set', 'show', 'hide'], description: 'open: open the capsule (a page is shown, anything else focused); set: give it a value; show or hide: make it shown or hidden.' },
  capsule: { type: 'string', description: 'The capsule acted on: the page to open, the capsule (or variable) whose value is set, or the one shown or hidden.' },
  value: { description: 'set only: the value, of the variable\'s value type.' },
  part: { enum: ['value', 'shown'], description: 'set only: value (default) sets the variable itself, or the one bound to the capsule\'s value port; shown sets whether it is shown.' },
  from: { ...END, description: 'set only, in place of value: the port of a rule or trigger in the same script whose output is set, such as {"capsule": "blank.journal.added", "port": "out"}.' } } }
const FROM = { type: 'string', description: 'The capsule the press or event comes from.' }
const EVENT = { type: 'string', description: `A catalogued event the capsule raises (default ${PRESS}: a click, tap or Enter on it), such as input.text.` }
const BEFORE = { type: 'string', description: 'The step it goes before (default: last).' }
const AS_OF = { type: 'object', required: ['date', 'zone'], description: 'The day the starting value was written for, such as {"date": "2026-11-15", "zone": "Europe/London"}: until something sets the variable, every date and timestamp in it moves by the days from that day to today, so seeded data stays as recent as when it was written.',
  properties: { date: { type: 'string' }, zone: { type: 'string' } } }

/** The logic operations, joined to the server's TOOLS in tools.ts. */
export const LOGIC_TOOLS: { name: string; description: string; inputSchema: Json; run: (store: Store, options: Options, args: Json) => Promise<unknown> }[] = [
  { name: 'add_script', run: addScript,
    description: 'Add a script: steps that run in order when something happens, such as a press on a capsule opening a page. It sits in the logic of the app holding attach_to (default: when.from). With no when it starts only when another script calls it. Returns its id and its trigger\'s and steps\' ids.',
    inputSchema: { type: 'object', required: ['name', 'intent', 'description', 'steps'], properties: {
      name: { type: 'string' }, intent: { type: 'string', description: 'One line, 10 to 160 characters: why it exists.' },
      description: { type: 'string', description: '20 to 1000 characters: what it does.' },
      steps: { type: 'array', items: STEP, description: 'Its steps in order; [] to add them after its rules (add_rule, then add_step with from).' },
      when: { type: 'object', required: ['from'], description: 'What starts it.', properties: { from: FROM, event: EVENT } }, attach_to: id } } },
  { name: 'add_trigger', run: addTriggerTool,
    description: `Start a script on a press on a capsule (event ${PRESS}, the default) or another catalogued event the capsule raises. A script can have several triggers; each runs its steps from the first.`,
    inputSchema: { type: 'object', required: ['script', 'from'], properties: { script: id, from: FROM, event: EVENT } } },
  { name: 'add_step', run: (store, options, a) => stepInto(store, options, a, stepOf(a.step), 'add_step'),
    description: 'Add a step to a script, last or before one of its steps: open a capsule, set a value, show or hide a capsule.',
    inputSchema: { type: 'object', required: ['script', 'step'], properties: { script: id, step: STEP, before: BEFORE } } },
  { name: 'set_value', run: (store, options, a) => stepInto(store, options, a, stepOf({ do: 'set', capsule: a.capsule, part: a.part,
      ...('value' in a ? { value: a.value } : {}), ...(a.from !== undefined ? { from: a.from } : {}) }), 'set_value'),
    description: 'Add a step to a script that sets a value when it runs: a variable, the variable a capsule\'s value port is bound to, or (part shown) whether a capsule is shown; to a fixed value, or from the output of a rule or trigger in the script.',
    inputSchema: { type: 'object', required: ['script', 'capsule'], properties: { script: id, capsule: id, value: STEP.properties.value, from: STEP.properties.from, part: STEP.properties.part, before: BEFORE } } },
  { name: 'change_logic', run: changeLogic,
    description: 'Change one of a script\'s steps (give step, as add_step takes it) or triggers (give from, event or both).',
    inputSchema: { type: 'object', required: ['capsule'], properties: { capsule: id, step: STEP, from: FROM, event: EVENT } } },
  { name: 'remove_logic', run: removeLogic,
    description: 'Remove a script with all its steps or a program with all its rules, or one step, trigger or rule from its script or program (the steps around it are joined up, and wires to a rule go with it).',
    inputSchema: { type: 'object', required: ['capsule'], properties: { capsule: id } } },
  { name: 'add_variable', run: addVariable,
    description: 'Add a variable to the logic of the app holding attach_to: a named, typed value with a starting value, such as a list of records a table shows. bind reads it into a capsule\'s port; set steps change it. lifetime person (default) keeps what is set in the store for the person, across reloads and devices; device keeps it on this device; session until the page closes.',
    inputSchema: { type: 'object', required: ['attach_to', 'name', 'intent', 'description', 'value_type', 'value'], properties: { attach_to: id,
      name: { type: 'string' }, intent: { type: 'string', description: 'One line, 10 to 160 characters: why it exists.' },
      description: { type: 'string', description: '20 to 1000 characters: what it holds.' },
      value_type: { type: 'object', description: 'Its value type, such as {"kind": "bool"}, {"kind": "decimal", "unit": "none"} or {"kind": "list", "item": {"kind": "object", "fields": {...}, "required": [...]}, "max_items": 200}.' },
      value: { description: 'Its starting value, of its value type.' },
      lifetime: { enum: ['person', 'device', 'session'], description: 'How long a value set lasts (default person).' },
      audience: { enum: ['shared', 'local'], description: 'shared (default): every capsule reading it sees one value.' },
      as_of: AS_OF } } },
  { name: 'change_variable', run: changeVariable,
    description: 'Change an existing variable\'s starting value (value, of its value type), its as_of, or both. Values a person has set stay theirs.',
    inputSchema: { type: 'object', required: ['variable'], properties: { variable: id, value: { description: 'Its new starting value, of its value type.' },
      as_of: { ...AS_OF, type: ['object', 'null'], description: `${AS_OF.description} null takes it away.` } } } },
  { name: 'bind', run: bind,
    description: 'Bind a capsule\'s port to a variable, so it reads that value: a table\'s or chart\'s rows, a control\'s or input\'s value, shown (whether it is drawn), or a rule\'s input. Or, with output, bind a drawn capsule\'s port (a text\'s {placeholder}, a table\'s or chart\'s rows) to a program\'s output, worked out live from what the program reads. A drawn capsule gets the port, of the variable\'s or output\'s value type. variable null unbinds it.',
    inputSchema: { type: 'object', required: ['capsule', 'port'], properties: { capsule: id, port: { type: 'string', description: 'Such as rows, value, shown, or a text\'s placeholder name.' },
      variable: { type: ['string', 'null'], description: 'The variable\'s id, or null to unbind.' },
      output: { type: 'string', description: 'In place of variable: a program\'s output as <program>/<port>, such as blank.words/greeting.' } } } },
  { name: 'add_rule', run: addRule,
    description: 'Add a rule to a script or a program: one op of the logic engine, such as clock (now), math, compare, select, time_parts, date_add, record_make (a record from its field inputs), records_put (a list with a record put by its key) or format. Its inputs read variables (bind) or the outputs of rules and triggers in the same script or program (inputs); a set step\'s from, another rule or a program\'s output (add_output) reads its output (port out). The compiler checks every port.',
    inputSchema: { type: 'object', required: ['name', 'intent', 'description', 'op'], properties: { script: { ...id, description: 'The script it goes in.' },
      program: { ...id, description: 'In place of script: the program it goes in (create with type program in an app\'s logic host makes one).' },
      name: { type: 'string' }, intent: { type: 'string', description: 'One line, 10 to 160 characters: why it exists.' },
      description: { type: 'string', description: '20 to 1000 characters: what it works out.' },
      op: { type: 'object', description: 'The op with its params, such as {"name": "records_put", "value_type": {...}, "key": "id"}.' },
      ports: { type: 'array', description: 'For an op whose ports take a type variable (select, math, compare, not...): each port with its value type, such as [{"name": "when", "direction": "in", "value_type": {"kind": "bool"}}, {"name": "then", "direction": "in", "value_type": {"kind": "int"}}, ...].' },
      bind: { type: 'object', description: 'Input ports bound to variables, such as {"items": "blank.journal"}.' },
      inputs: { type: 'object', description: 'Input ports wired from ports in the script or program, such as {"note": {"capsule": "blank.save.on-blank-note", "port": "value"}}.' } } } },
  { name: 'wire', run: wire,
    description: 'Wire a port of a rule or trigger into a port of a rule or step in the same script, or between rules of the same program; a port takes one wire, so this replaces any wire already into it.',
    inputSchema: { type: 'object', required: ['from', 'to'], properties: { script: id, program: { ...id, description: 'In place of script: the program.' }, from: END, to: END } } },
  { name: 'add_output', run: addOutput,
    description: 'Give a program an output: a port of the program, of a value type, fed by a port of one of its rules. bind with output then shows it in a drawn capsule, such as a text\'s {placeholder}, worked out again whenever a variable the program reads changes, and every second while it reads the clock. Giving an output name it already has changes it.',
    inputSchema: { type: 'object', required: ['program', 'name', 'value_type', 'from'], properties: { program: id,
      name: { type: 'string', description: 'The output\'s port name: lower-case letters, digits and _, such as greeting.' },
      value_type: { type: 'object', description: 'Its value type, the same as the rule port feeding it, such as {"kind": "text", "max_bytes": 80, "format": "plain"} or {"kind": "date"}.' },
      from: { ...END, description: 'The rule port that feeds it, such as {"capsule": "blank.words.greeting", "port": "out"}.' } } } },
]
