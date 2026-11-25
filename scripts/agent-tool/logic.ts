// trace: REQ-0004 ARC-0003 IMP-0005 BRN-0124 BRN-0147
// The agent tool's logic operations (IMP-0005): scripts made of step capsules, the triggers that start them, and the
// steps they run, each change one checked change set made by the caller through the store's apply_change_set, as the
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
import { capsule, LINK_ENDS, makerOf, newKey, readWorld, Refused, reput, say, send, text, titleOf, type Change, type Json, type Options, type Store, type Values, type World } from './tools.ts'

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
  throw new Refused(`${c.id} isn't inside an app, so no app's logic can hold a script for it.`, 'cas.operation.refused.not_in_app', { capsule: titleOf(world, c) })
}
function script(world: World, id: unknown): Json {
  const found = capsule(world, id)
  if (opOf(found).name !== 'script') throw new Refused(`${found.id} isn't a script; add_script makes one.`, 'cas.operation.refused.not_a_script', { capsule: titleOf(world, found) })
  return found
}
const isProgram = (c: Json | undefined) => c?.type?.id === 'program'
// A script or a program, which holds rules: a script's in its steps host, a program's in its nodes host. A program has no
// steps: the runtime works out its rules whenever it is read, and its outputs (add_output) are what capsules bind to.
function holder(world: World, id: unknown): { c: Json; host: string } {
  const found = capsule(world, id)
  if (isProgram(found)) return { c: found, host: 'nodes' }
  if (opOf(found).name !== 'script') throw new Refused(`${found.id} is neither a script nor a program; add_script makes a script, create with type program a program.`,
    'cas.operation.refused.not_logic', { capsule: titleOf(world, found) })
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
  // A new capsule of a type the world holds, made by the caller (the agent or a person), with its title.
  add(id: string, typeId: string, home: Json, title: string, intent: string, description: string, body: Json = {}) {
    const type = this.world.types.get(typeId)
    if (!type) throw new Refused(`This world has no ${typeId} type.`, 'cas.operation.refused.no_type', { type: typeId })
    const made = makerOf(this.options)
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
  // A capsule's title as this change leaves it: a new capsule's from this change's text, any other's from the world.
  title(id: string) {
    const c = this.get(id) ?? { id }
    const own = this.text[c.text?.title_key]
    return own === undefined ? titleOf(this.world, c) : own.length > 40 ? `${own.slice(0, 39).trimEnd()}…` : own
  }
  // What the operation calls a capsule it makes, or says of it (IMP-0013, BRN-0124): the caller's words for a text
  // catalogue key (cas.operation.made.*) when it has them, so a person reads a name from the catalogue, else the agent's.
  say(key: string, values: Values, agent: string) { return say(this.options, key, values, agent) }
}

// The values a new capsule starts with, as create takes them (settings): the app gives a box it makes on the Map page's
// canvas its placement.map_position, so it is drawn where the person made it (IMP-0013).
const startValues = (a: Json): Json => a.settings && typeof a.settings === 'object' && Object.keys(a.settings).length ? { values: a.settings } : {}

// One end of a wire: a capsule's port, as {"capsule": id, "port": name}.
interface End { capsule: string; port: string }
function endOf(a: unknown, what: string): End {
  const e = a as Json
  if (!e || typeof e !== 'object') throw new Refused(`${what} is an object such as {"capsule": "blank.journal.when", "port": "out"}.`, 'cas.operation.refused.not_an_end', { field: what })
  return { capsule: text(e.capsule, `${what}'s capsule`, 1, `${what}.capsule`), port: text(e.port, `${what}'s port`, 1, `${what}.port`) }
}

// What a step does, as the agent gives it: a set step takes a fixed value, or `from`, the port of a rule or trigger in
// the same script whose output it sets.
interface Step { do: string; capsule: string; value?: unknown; part?: string; from?: End }
function stepOf(a: unknown): Step {
  const s = a as Json
  if (!s || typeof s !== 'object') throw new Refused('A step is an object such as {"do": "open", "capsule": "blank.page-1"}.', 'cas.operation.refused.not_a_step')
  if (!['open', 'set', 'show', 'hide'].includes(s.do)) throw new Refused(`A step's do is open, set, show or hide, not ${JSON.stringify(s.do)}.`,
    'cas.operation.refused.step_do', { do: JSON.stringify(s.do) ?? 'undefined' })
  if (s.do === 'set' && ('value' in s) === (s.from !== undefined)) throw new Refused('A set step needs either the value to set or from, the port whose output it sets.',
    'cas.operation.refused.set_needs_one')
  if (s.from !== undefined && s.do !== 'set') throw new Refused('Only a set step takes from.', 'cas.operation.refused.from_only_set')
  if (s.part !== undefined && !['value', 'shown'].includes(s.part)) throw new Refused(`A set step's part is value or shown, not ${JSON.stringify(s.part)}.`,
    'cas.operation.refused.step_part', { part: JSON.stringify(s.part) })
  return { do: s.do, capsule: text(s.capsule, 'A step\'s capsule', 1, 'step.capsule'), value: s.value, part: s.part,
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
  if (port !== 'shown') throw new Refused(`${target.id} has no value port bound to a variable, so there is nothing of it to set; set a variable, or use part shown to show or hide it.`,
    'cas.operation.refused.no_value_port', { capsule: titleOf(draft.world, target) })
  const app = appOf(draft.world, target)
  const name = titleOf(draft.world, target)
  const variable = draft.add(draft.freeId(`${target.id}.shown`), 'variable', { capsule: app.id, host: 'logic' },
    draft.say('cas.operation.made.shown.title', { capsule: name }, `${name} shown`),
    draft.say('cas.operation.made.shown.intent', { capsule: name }, `Whether ${name} is shown; logic sets it.`),
    draft.say('cas.operation.made.shown.description', { capsule: name },
      `True while ${target.id} is drawn; a script's set step makes it false to hide it and true to show it again.`),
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
function addStep(draft: Draft, scriptId: string, step: Step, replacing?: Json, body: Json = {}) {
  const target = draft.get(step.capsule)
  if (!target) throw new Refused(`There is no capsule ${JSON.stringify(step.capsule)} in this world.`, 'cas.operation.refused.no_capsule', { capsule: step.capsule })
  const name = titleOf(draft.world, target)
  const home = { capsule: scriptId, host: 'steps' }
  let op: Json, port: string, valueType: Json, value: unknown, title: string, says: string
  if (step.do === 'open') {
    op = { name: 'effect', action: 'open_capsule', moves_money: false, needs_approval: false }
    port = 'capsule'; valueType = { kind: 'ref', to: 'capsule' }; value = target.id
    title = draft.say('cas.operation.made.step.open.title', { capsule: name }, `open ${name}`)
    says = draft.say('cas.operation.made.step.open.intent', { capsule: name }, `Opens ${target.id}: a page is shown, any other capsule focused.`)
  } else {
    const part = step.do === 'set' ? step.part : 'shown'
    value = step.do === 'show' ? true : step.do === 'hide' ? false : step.value
    const variable = variableFor(draft, target, part)
    op = { name: 'set', variable: variable.id }
    port = 'value'; valueType = opOf(variable).value_type
    title = draft.say(`cas.operation.made.step.${step.do}.title`, { capsule: name }, step.do === 'set' ? `set ${name}` : `${step.do} ${name}`)
    const to = step.from ? `the ${step.from.port} of ${step.from.capsule}` : JSON.stringify(value)
    const values = { capsule: name, variable: draft.title(variable.id),
      value: step.from ? draft.say('cas.operation.made.step.from', { port: step.from.port, capsule: draft.title(step.from.capsule) }, to) : JSON.stringify(value) }
    says = draft.say(`cas.operation.made.step.${step.do}.intent`, values,
      `Sets ${variable.id} to ${to}${step.do === 'set' ? '' : `, so ${target.id} is ${step.do === 'show' ? 'shown' : 'hidden'}`}.`)
  }
  const id = replacing?.id ?? draft.freeId(`${scriptId}.${slug(title)}`)
  const ports = step.do === 'open' ? [{ name: port, direction: 'in', value_type: valueType }] : undefined
  if (replacing) {
    for (const rule of ownConsts(draft, scriptId, id)) draft.drop(rule)
    draft.edit(scriptId, next => { next.wires = (next.wires ?? []).filter((w: Json) => w.to?.capsule !== id) })
    const step = draft.edit(id, next => {
      next.logic = { op }
      if (ports) next.ports = ports; else delete next.ports
      next.text = { ...next.text, intent: says }
    })
    // Its title says what it now does, as a new step's would.
    if (step.text?.title_key) draft.text[step.text.title_key] = title
  } else {
    draft.add(id, 'step', home, title, says,
      draft.say('cas.operation.made.step.description', { script: draft.title(scriptId), intent: says }, `A step of ${scriptId}. ${says}`),
      { logic: { op }, ...(ports ? { ports } : {}), ...body })
  }
  // Fed from a port in the script: a wire, and no constant of its own.
  if (step.from) {
    const from = step.from
    if (draft.get(from.capsule)?.home?.capsule !== scriptId) throw new Refused(`${from.capsule} isn't a rule or trigger of ${scriptId}, so its output can't feed this step.`,
      'cas.operation.refused.outside', { capsule: from.capsule, holder: titleOf(draft.world, draft.get(scriptId)!) })
    draft.edit(scriptId, next => { next.wires = [...(next.wires ?? []), { from, to: { capsule: id, port } }] })
    return id
  }
  const rule = draft.freeId(`${id}.value`)
  const fixed = { step: title, port, value: JSON.stringify(value) }
  draft.add(rule, 'rule', home, draft.say('cas.operation.made.value.title', fixed, `${title} value`),
    draft.say('cas.operation.made.value.intent', fixed, `The fixed ${port} the ${title} step takes.`),
    draft.say('cas.operation.made.value.description', fixed, `A constant wired into ${id}'s ${port} port: ${JSON.stringify(value)}.`),
    { logic: { op: { name: 'const', value_type: valueType, value } }, ports: [{ name: 'out', direction: 'out', value_type: valueType }] })
  draft.edit(scriptId, next => {
    next.wires = [...(next.wires ?? []), { from: { capsule: rule, port: 'out' }, to: { capsule: id, port } }]
  })
  return id
}

// A trigger op: a press on `from` (a button trigger, which hears gesture.press on its capsule), or a catalogued event
// it raises (an event trigger naming it in from). An event the world doesn't declare is refused with the events the
// renderer raises and what each is for, so the agent picks one instead of guessing names (FAIL-0154).
function triggerOp(world: World, from: unknown, event: unknown): Json {
  const source = capsule(world, from)
  const on = event === undefined ? PRESS : text(event, 'event')
  if (on !== PRESS && !world.events.has(on)) {
    const raised = [...world.events.values()].filter(e => (e.raised_by ?? []).includes('renderer'))
      .map(e => `${e.id}: ${String(e.purpose ?? '').split(/(?<=\.)\s/)[0]}`)
    throw new Refused(`There is no event ${on}. The events a capsule raises are: ${raised.join(' ')}`)
  }
  return on === PRESS ? { name: 'trigger', on: 'button', ref: source.id } : { name: 'trigger', on: 'event', ref: on, from: [source.id] }
}
const sourceOf = (op: Json): string | undefined => op.on === 'button' ? op.ref : op.from?.[0]
const heard = (world: World, op: Json) => op.on === 'call' ? 'a call' : op.on === 'button'
  ? `a press on ${titleOf(world, capsule(world, op.ref))}` : `${op.ref} from ${titleOf(world, capsule(world, sourceOf(op)))}`
// What starts a trigger, in the caller's words (cas.operation.made.heard.*), else the agent's.
const heardSaid = (draft: Draft, op: Json) => op.on === 'call' ? draft.say('cas.operation.made.heard.call', {}, heard(draft.world, op))
  : draft.say(`cas.operation.made.heard.${op.on === 'button' ? 'press' : 'event'}`,
    { capsule: titleOf(draft.world, capsule(draft.world, sourceOf(op))), event: String(op.ref) }, heard(draft.world, op))
function addTrigger(draft: Draft, scriptId: string, op: Json) {
  const source = sourceOf(op)
  const what = heardSaid(draft, op)
  const id = draft.freeId(`${scriptId}.${source === undefined ? 'start' : `on-${slug(source)}`}`)
  const from = source === undefined ? '' : titleOf(draft.world, capsule(draft.world, source)), started = { script: draft.title(scriptId), heard: what }
  draft.add(id, 'step', { capsule: scriptId, host: 'steps' },
    source === undefined ? draft.say('cas.operation.made.trigger.start', {}, 'start') : draft.say('cas.operation.made.trigger.on', { capsule: from }, `on ${from}`),
    draft.say('cas.operation.made.trigger.intent', started, `Starts ${scriptId} on ${what}.`),
    draft.say('cas.operation.made.trigger.description', started, `The trigger step of ${scriptId}: ${what} starts a run, which goes on to its first step.`),
    { logic: { op } })
  return id
}

// A new script's flow and wires from its steps: every trigger joins the first action step and each action step the next,
// in `order`; wires only between capsules still there; and as many effects as it has effect steps. Gives the order.
function lineUp(draft: Draft, scriptId: string, order: string[]) {
  const steps = draft.homedIn(scriptId)
  const triggers = steps.filter(c => opOf(c).name === 'trigger').map(c => c.id)
  const actions = new Set(steps.filter(c => c.type?.id === 'step' && opOf(c).name !== 'trigger').map(c => c.id))
  const runs = [...order.filter(a => actions.has(a)), ...[...actions].filter(a => !order.includes(a))]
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

// The exits a step's op leaves by, as the compiler reads them (crates/capsule-compiler/src/logic.rs exits): a branch's
// then and else, or its default and its cases' or ranges' exits; any other op's from the core catalogue. Undefined for an
// op the world's catalogue doesn't hold, which the compiler judges.
function exitsOf(world: World, op: Json): string[] | undefined {
  const entry = world.ops.get(op.name)
  if (!entry) return undefined
  if (entry.exits_from !== 'branch_arms') return entry.exits ?? []
  if (typeof op.kind !== 'string') return ['then', 'else', 'catch', 'finally']
  return ['default', 'catch', 'finally', ...(op.cases ?? op.ranges ?? []).map((arm: Json) => arm.exit)]
}

// A script's action steps in the order a run takes them: from the step its triggers lead to (else one no line leads to),
// along next exits, then any others.
function runOrder(draft: Draft, scriptId: string): string[] {
  const steps = draft.homedIn(scriptId)
  const triggers = new Set(steps.filter(c => opOf(c).name === 'trigger').map(c => c.id))
  const actions = steps.filter(c => c.type?.id === 'step' && !triggers.has(c.id)).map(c => c.id)
  const flow: Json[] = draft.get(scriptId)!.flow ?? []
  const next = new Map<string, string>(flow.filter(f => f.exit === 'next' && actions.includes(f.from) && actions.includes(f.to)).map(f => [f.from, f.to]))
  const first = flow.find(f => triggers.has(f.from) && actions.includes(f.to))?.to ?? actions.find(a => !flow.some(f => f.to === a))
  const walked: string[] = []
  for (let at = first; at && !walked.includes(at); at = next.get(at)) walked.push(at)
  return [...walked, ...actions.filter(a => !walked.includes(a))]
}

// What changed in a script's steps, for keepFlow: a step added (before step `before`, or after the last), a trigger added,
// or steps removed.
type FlowChange = { step: string; before?: string } | { trigger: string } | { removed: string[] }

// The script's flow kept as its lines draw it (issue 886): every line whose two steps are still the script's and whose exit
// its step's op still has stays, so a line order drew (a branch's then or else, a catch, a next that skips ahead) is kept,
// and only the lines the change needs are added or moved. A step added before another takes every line into that one and
// leads on to it by its next exit; one added last follows each step whose next exit leads nowhere yet (the first step,
// after the triggers, when there is none). A trigger added leads to the step the others lead to. A step removed passes the
// lines into it on to where its next exit led. Wires stay only between capsules still there, and max_effects is the
// most effects a run may take by the compiler's count (effectBound). The compiler judges the result.
function keepFlow(draft: Draft, scriptId: string, change?: FlowChange) {
  const order = runOrder(draft, scriptId)
  let flow: Json[] = [...(draft.get(scriptId)!.flow ?? [])]
  const has = (id: string, exit: string) => exitsOf(draft.world, opOf(draft.get(id)))?.includes(exit) ?? true
  if (change && 'removed' in change) for (const gone of change.removed) {
    const on = flow.find(f => f.from === gone && f.exit === 'next' && !change.removed.includes(f.to))?.to
    flow = flow.filter(f => f.from !== gone).flatMap(f => f.to !== gone ? [f] : on === undefined ? [] : [{ ...f, to: on }])
  } else if (change && 'trigger' in change) {
    const first = flow.find(f => f.from !== change.trigger && opOf(draft.get(f.from)).name === 'trigger' && f.exit === 'next')?.to ?? order[0]
    if (first !== undefined) flow.push({ from: change.trigger, exit: 'next', to: first })
  } else if (change) {
    const { step, before } = change
    if (before !== undefined) flow = [...flow.map(f => f.to === before ? { ...f, to: step } : f), { from: step, exit: 'next', to: before }]
    else {
      const ends = order.filter(a => a !== step && has(a, 'next') && !flow.some(f => f.from === a && f.exit === 'next'))
      const starts = order.some(a => a !== step) ? [] : draft.homedIn(scriptId).filter(c => opOf(c).name === 'trigger' && !flow.some(f => f.from === c.id && f.exit === 'next')).map(c => c.id)
      for (const from of [...ends, ...starts]) flow.push({ from, exit: 'next', to: step })
    }
  }
  const steps = new Set(draft.homedIn(scriptId).filter(c => c.type?.id === 'step').map(c => c.id))
  const here = new Set(draft.homedIn(scriptId).map(c => c.id))
  draft.edit(scriptId, next => {
    next.flow = flow.filter(f => steps.has(f.from) && steps.has(f.to) && has(f.from, f.exit))
    next.wires = (next.wires ?? []).filter((w: Json) => here.has(w.from?.capsule) && here.has(w.to?.capsule))
    if (!next.wires.length) delete next.wires
  })
  draft.edit(scriptId, next => { next.logic = { op: { ...opOf(next), max_effects: effectBound(draft, scriptId) } } })
}

async function addScript(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const name = text(a.name, 'name')
  // No steps yet is allowed: a script whose steps set what its rules work out gets its rules (add_rule), then its steps.
  if (!Array.isArray(a.steps)) throw new Refused('steps must list its steps, such as [{"do": "open", "capsule": "blank.page-1"}], or be [] to add them later.',
    'cas.operation.refused.no_steps')
  const steps = a.steps.map(stepOf)
  const when = a.when as Json | undefined
  const owner = a.attach_to ?? when?.from ?? steps[0]?.capsule
  if (owner === undefined) throw new Refused('A script with no steps and no when needs attach_to: a capsule in the app whose logic holds it.',
    'cas.operation.refused.no_attach')
  const app = appOf(world, capsule(world, owner))
  const id = draft.freeId(`${app.id.split('.')[0]}.${slug(name)}`)
  draft.add(id, 'script', { capsule: app.id, host: 'logic' }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20),
    { logic: { op: { name: 'script', max_effects: 0 } }, flow: [], ...startValues(a) })
  const trigger = addTrigger(draft, id, when ? triggerOp(world, when.from, when.event) : { name: 'trigger', on: 'call' })
  const order = lineUp(draft, id, steps.map((step: Step) => addStep(draft, id, step)))
  const done = await send(store, world, options, 'add_script', say(options, 'cas.operation.intent.add_script', { name, app: titleOf(world, app) },
    `Add script "${name}" to ${titleOf(world, app)}`), draft.change())
  return { ...done, script: id, trigger, steps: order }
}

async function addTriggerTool(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const op = triggerOp(world, a.from, a.event)
  const trigger = addTrigger(draft, s.id, op)
  keepFlow(draft, s.id, { trigger })
  const done = await send(store, world, options, 'add_trigger', `Start ${titleOf(world, s)} on ${heard(world, op)}`, draft.change())
  return { ...done, script: s.id, trigger }
}

// A step put into the script before step `before`, or last.
async function stepInto(store: Store, options: Options, a: Json, step: Step, op: string) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const order = runOrder(draft, s.id)
  if (a.before !== undefined && !order.includes(a.before)) throw new Refused(`${JSON.stringify(a.before)} isn't one of ${s.id}'s steps; they are ${order.join(', ') || 'none yet'}.`,
    'cas.operation.refused.not_a_step_of', { step: String(a.before), script: titleOf(world, s) })
  const id = addStep(draft, s.id, step, undefined, startValues(a))
  keepFlow(draft, s.id, { step: id, ...(a.before !== undefined ? { before: a.before } : {}) })
  const target = titleOf(world, capsule(world, step.capsule))
  const done = await send(store, world, options, op, say(options, `cas.operation.intent.add_step.${step.do}`, { script: titleOf(world, s), capsule: target },
    `Add a step to ${titleOf(world, s)}: ${step.do} ${target}`), draft.change())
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
    keepFlow(draft, s.id)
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
  // A link naming a capsule that goes (structure.link_from or structure.link_to) goes with it, with what it holds, and
  // so does a link naming such a link, since a link to nothing is refused (ARC-0005 point 2), as delete does.
  const held = (id: string): string[] => [...draft.homedIn(id).flatMap(x => held(x.id)), id]
  for (let more = true; more;) {
    more = false
    for (const link of world.capsules.values()) {
      if (removed.includes(link.id) || !LINK_ENDS.some(end => removed.includes(link.values?.[end]))) continue
      removed.push(...held(link.id))
      more = true
    }
  }
  for (const gone of removed) draft.drop(gone)
  // A program's wires to a rule go with it; a script's flow passes the lines into a removed step on (keepFlow).
  if (c !== s && isProgram(s)) draft.edit(s.id, next => {
    next.wires = (next.wires ?? []).filter((w: Json) => w.from?.capsule !== c.id && w.to?.capsule !== c.id)
    if (!next.wires.length) delete next.wires
  })
  else if (c !== s) keepFlow(draft, s.id, { removed })
  const done = await send(store, world, options, 'remove_logic', c === s ? `Remove ${isProgram(s) ? 'program' : 'script'} ${titleOf(world, s)}`
    : say(options, 'cas.operation.intent.remove_logic', { capsule: titleOf(world, c), holder: titleOf(world, s) }, `Remove ${titleOf(world, c)} from ${titleOf(world, s)}`), draft.change())
  return { ...done, removed }
}

// A value type as value-types.schema.json writes one, such as {"kind": "text", "max_bytes": 200, "format": "plain"}.
const valueType = (v: unknown, what: string) => {
  if (!v || typeof v !== 'object' || typeof (v as Json).kind !== 'string') throw new Refused(`${what} is a value type such as {"kind": "bool"} or {"kind": "text", "max_bytes": 200, "format": "plain"}.`,
    'cas.operation.refused.not_a_value_type', { field: what })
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
  if (!('value' in a)) throw new Refused('value is required: the variable\'s starting value, of its value type.', 'cas.operation.refused.no_start_value')
  const id = draft.freeId(`${app.id.split('.')[0]}.${slug(name)}`)
  draft.add(id, 'variable', { capsule: app.id, host: 'logic' }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20), {
    logic: { op: { name: 'variable', value_type: type, value: a.value, lifetime: a.lifetime ?? 'person', audience: a.audience ?? 'shared',
      ...(a.as_of != null ? { as_of: asOf(a.as_of) } : {}) } },
    ports: [{ name: 'value', direction: 'out', value_type: type }], ...startValues(a) })
  const done = await send(store, world, options, 'add_variable', say(options, 'cas.operation.intent.add_variable', { name, app: titleOf(world, app) },
    `Add variable "${name}" to ${titleOf(world, app)}`), draft.change())
  return { ...done, variable: id }
}

// A variable's as_of (#742): the day its starting value was written for, in a zone, so the runtime moves its dates to
// today until something sets it. The compiler checks the date and the zone.
// Its by (core 33, FAIL-0115), day when absent, says whether its dates move by whole days or by whole calendar months or
// years, as a series of months needs.
const asOf = (v: unknown) => {
  const o = v as Json
  if (!o || typeof o !== 'object' || typeof o.date !== 'string' || typeof o.zone !== 'string' || Object.keys(o).some(k => !['date', 'zone', 'by'].includes(k))
    || (o.by !== undefined && !['day', 'month', 'year'].includes(o.by)))
    throw new Refused('as_of is {"date": "YYYY-MM-DD", "zone": "Europe/London"}, with "by": "month" or "year" to move its dates by whole calendar months or years: the day the starting value was written for, in that zone.', 'cas.operation.refused.as_of')
  return { date: o.date, zone: o.zone, ...(o.by !== undefined ? { by: o.by } : {}) }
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
  if (!('variable' in a) && a.output === undefined) throw new Refused('variable or output is required: the variable the port reads (null to unbind it), or a program\'s output as <program>/<port>.',
    'cas.operation.refused.bind_needs_source')
  if ('variable' in a && a.output !== undefined) throw new Refused('Give variable or output, not both.', 'cas.operation.refused.bind_one_source')
  const logicNode = !!opOf(c).name
  let what: string
  if (a.output !== undefined) {
    // A program's output, read by a drawn capsule (a text, table or chart); a logic capsule takes one by wire instead.
    const ref = text(a.output, 'output'), at = ref.lastIndexOf('/')
    const program = capsule(world, at < 0 ? ref : ref.slice(0, at))
    const out = (program.ports ?? []).find((p: Json) => p.direction === 'out' && p.name === ref.slice(at + 1))
    if (at < 0 || !isProgram(program)) throw new Refused(`output is a program's output as <program>/<port>, such as blank.words/greeting; ${program.id} isn't a program.`,
      'cas.operation.refused.not_a_program', { capsule: titleOf(world, program) })
    if (!out) throw new Refused(`${program.id} has no output ${JSON.stringify(ref.slice(at + 1))}; its outputs are ${(program.ports ?? []).filter((p: Json) => p.direction === 'out').map((p: Json) => p.name).join(', ') || 'none yet (add_output)'}.`,
      'cas.operation.refused.no_output', { program: titleOf(world, program), output: ref.slice(at + 1) })
    if (logicNode) throw new Refused(`${c.id} is a logic capsule: wire the program's output into it instead.`, 'cas.operation.refused.wire_instead', { capsule: titleOf(world, c) })
    draft.edit(c.id, next => {
      next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== port), { name: port, direction: 'in', value_type: out.value_type }]
      next.bindings = [...(next.bindings ?? []).filter((b: Json) => b.port !== port), { port, source: { kind: 'output', ref } }]
    })
    what = say(options, 'cas.operation.intent.bind_output', { port, capsule: titleOf(world, c), output: out.name, program: titleOf(world, program) },
      `Bind ${port} of ${titleOf(world, c)} to ${out.name} of ${titleOf(world, program)}`)
  } else if (a.variable === null) {
    if (!(c.bindings ?? []).some((b: Json) => b.port === port)) throw new Refused(`${c.id}'s port ${port} isn't bound.`, 'cas.operation.refused.not_bound', { capsule: titleOf(world, c), port })
    draft.edit(c.id, next => {
      next.bindings = (next.bindings ?? []).filter((b: Json) => b.port !== port)
      if (!next.bindings.length) delete next.bindings
      if (!logicNode) { next.ports = (next.ports ?? []).filter((p: Json) => p.name !== port); if (!next.ports.length) delete next.ports }
    })
    what = say(options, 'cas.operation.intent.unbind', { port, capsule: titleOf(world, c) }, `Unbind ${port} of ${titleOf(world, c)}`)
  } else {
    const variable = capsule(world, a.variable)
    if (opOf(variable).name !== 'variable') throw new Refused(`${variable.id} isn't a variable; add_variable makes one.`, 'cas.operation.refused.not_a_variable', { capsule: titleOf(world, variable) })
    draft.edit(c.id, next => {
      if (!logicNode) next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== port), { name: port, direction: 'in', value_type: opOf(variable).value_type }]
      next.bindings = [...(next.bindings ?? []).filter((b: Json) => b.port !== port), { port, source: { kind: 'variable', ref: variable.id } }]
    })
    what = say(options, 'cas.operation.intent.bind', { port, capsule: titleOf(world, c), variable: titleOf(world, variable) },
      `Bind ${port} of ${titleOf(world, c)} to ${titleOf(world, variable)}`)
  }
  const done = await send(store, world, options, 'bind', what, draft.change())
  return { ...done, capsule: c.id, port, ...keepsNothing(world, c, port, a.variable) }
}

// An input's value port only shows what it is bound to: what the person types or picks goes out as the input's event, and
// stays in no variable until a script that starts on it sets one. Binding the field to its variable reads as keeping what
// is typed, so the agent is told how to keep it, unless a script already starts on that field's event (FAIL-0160).
const INPUT_EVENTS: Record<string, string> = { text: 'input.text', number: 'input.number', date: 'input.date', choice: 'input.choice' }
function keepsNothing(world: World, c: Json, port: string, variable: unknown): { note?: string } {
  if (c.type?.id !== 'input' || port !== 'value' || typeof variable !== 'string') return {}
  const event = INPUT_EVENTS[c.content?.props?.kind ?? 'text'] ?? 'input.text'
  const heard = [...world.capsules.values()].some(t => opOf(t).name === 'trigger' && opOf(t).on === 'event' && opOf(t).ref === event
    && (opOf(t).from ?? []).includes(c.id))
  if (heard) return {}
  return { note: `${c.id} now shows ${variable}, but nothing keeps what is typed or picked in it: the field sends it as ${event} (on Enter, or a new `
    + `choice), and it stays in no variable until a script sets one. To keep it: add_script with when {"from": "${c.id}", "event": "${event}"}, `
    + `then add_step on that script with step {"do": "set", "capsule": "${variable}", "from": {"capsule": "<the trigger add_script gave back>", "port": "value"}}.` }
}

// A wire inside a script or program, from a port of a rule or trigger to a port of a rule or step, all of them its own;
// in a program, a wire into the program itself feeds one of its outputs, and a wire from one of its inputs (add_input)
// gives its rules the value a list op hands it.
function wired(draft: Draft, holderId: string, from: End, to: End) {
  const program = isProgram(draft.get(holderId)) ? draft.get(holderId)! : undefined
  const own = (end: End, direction: string) => !!program && end.capsule === holderId
    && (program.ports ?? []).some((p: Json) => p.name === end.port && p.direction === direction)
  for (const end of [from, to]) {
    if (end === to && end.capsule === holderId && program) continue
    if (end === from && own(end, 'in')) continue
    if (draft.get(end.capsule)?.home?.capsule !== holderId) throw new Refused(`${end.capsule} isn't in ${holderId}, so a wire there can't reach it.`,
      'cas.operation.refused.outside', { capsule: end.capsule, holder: titleOf(draft.world, draft.get(holderId)!) })
  }
  return { from, to }
}

// What an op takes, from the core catalogue, said with a refused rule so the agent reads an op's params and ports
// instead of guessing them (FAIL-0153): an op the catalogue lacks is answered with the ops it has.
function opGuide(world: World, name: string): string {
  const entry = world.ops.get(name)
  if (!entry) return `There is no op ${name}; the ops are ${[...world.ops.keys()].sort().join(', ')}.`
  const params = Object.entries((entry.params ?? {}) as Record<string, string>).map(([key, purpose]) => `${key}: ${purpose}`)
  const ports = ((entry.ports ?? []) as Json[]).map(p => `${p.name} (${p.direction}${p.required === false ? ', optional' : ''}, ${JSON.stringify(p.type)})`)
  return `${name}: ${entry.purpose} Its params, beside name: ${params.length ? params.join(' ') : 'none.'} Its ports: ${ports.length ? ports.join('; ') : 'none'}.`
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
  if (!op || typeof op !== 'object' || typeof op.name !== 'string') throw new Refused('op is the rule\'s op, such as {"name": "clock"} or {"name": "math", "fn": "add"}.', 'cas.operation.refused.no_op')
  const id = draft.freeId(`${s.id}.${slug(name)}`)
  const bindings = Object.entries((a.bind ?? {}) as Record<string, unknown>).map(([port, ref]) => {
    const variable = capsule(world, ref)
    if (opOf(variable).name !== 'variable') throw new Refused(`${variable.id} isn't a variable, so ${port} can't be bound to it.`, 'cas.operation.refused.not_a_variable', { capsule: titleOf(world, variable) })
    return { port, source: { kind: 'variable', ref: variable.id } }
  })
  // An op whose ports take a type variable (select, math, compare...) has them declared on the rule, fixing the type.
  if (a.ports !== undefined && !(Array.isArray(a.ports) && a.ports.every((p: Json) => p && typeof p.name === 'string' && ['in', 'out'].includes(p.direction))))
    throw new Refused('ports lists each port of the rule with its value type, such as [{"name": "then", "direction": "in", "value_type": {"kind": "int"}}].', 'cas.operation.refused.rule_ports')
  draft.add(id, 'rule', { capsule: s.id, host }, name, text(a.intent, 'intent', 10), text(a.description, 'description', 20),
    { logic: { op }, ...(a.ports?.length ? { ports: a.ports } : {}), ...(bindings.length ? { bindings } : {}), ...startValues(a) })
  const wires = Object.entries((a.inputs ?? {}) as Record<string, unknown>).map(([port, from]) => wired(draft, s.id, endOf(from, `inputs.${port}`), { capsule: id, port }))
  if (wires.length) draft.edit(s.id, next => { next.wires = [...(next.wires ?? []), ...wires] })
  try {
    const done = await send(store, world, options, 'add_rule', say(options, 'cas.operation.intent.add_rule', { name, holder: titleOf(world, s) },
      `Add rule "${name}" (${op.name}) to ${titleOf(world, s)}`), draft.change())
    return { ...done, rule: id }
  } catch (error) {
    if (!(error instanceof Refused) || error.key !== 'cas.operation.refused.store') throw error
    const guide = opGuide(world, op.name)
    throw new Refused(`${error.message}
${guide}`, error.key, { ...error.values, reason: `${error.values.reason ?? ''}
${guide}` })
  }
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
  const title = (id: string) => titleOf(world, draft.get(id) ?? { id })
  const done = await send(store, world, options, 'wire', say(options, 'cas.operation.intent.wire',
    { from: title(w.from.capsule), from_port: w.from.port, to: title(w.to.capsule), to_port: w.to.port },
    `Wire ${w.from.capsule}/${w.from.port} into ${w.to.capsule}/${w.to.port}`), draft.change())
  return { ...done, [isProgram(s) ? 'program' : 'script']: s.id }
}

// The most effects one run of a script may take, as capsuleer-schemas/README.md (Logic) has the compiler count them:
// each effect step once for every way a run from one trigger reaches it (both ways out of a branch count) and once per
// pass of a loop whose body reaches it. Steps no tool makes (calls, compensations) are left to the compiler to judge.
// A flow that loops gives 0; the compiler refuses it.
function effectBound(draft: Draft, scriptId: string): number {
  const steps = draft.homedIn(scriptId).filter(c => c.type?.id === 'step')
  const ids = new Set(steps.map(c => c.id))
  const flow = (draft.get(scriptId)!.flow ?? []).filter((f: Json) => ids.has(f.from) && ids.has(f.to))
  const into = new Map([...ids].map(id => [id, 0]))
  for (const f of flow) into.set(f.to, into.get(f.to)! + 1)
  const sorted: string[] = []
  for (const ready = [...ids].filter(id => !into.get(id)); ready.length;) {
    const id = ready.shift()!
    sorted.push(id)
    for (const f of flow.filter((f: Json) => f.from === id)) if (into.set(f.to, into.get(f.to)! - 1).get(f.to) === 0) ready.push(f.to)
  }
  if (sorted.length < ids.size) return 0
  const most = new Map<string, number>()
  for (const trigger of steps.filter(c => opOf(c).name === 'trigger')) {
    const ways = new Map([[trigger.id, 1]])
    for (const id of sorted) {
      const k = ways.get(id) ?? 0
      if (!k) continue
      most.set(id, Math.max(most.get(id) ?? 0, k))
      for (const f of flow.filter((f: Json) => f.from === id)) ways.set(f.to, (ways.get(f.to) ?? 0) + (f.exit === 'body' ? k * (opOf(draft.get(id)).max_iterations ?? 1) : k))
    }
  }
  return [...most].filter(([id]) => opOf(draft.get(id)).name === 'effect').reduce((sum, [, k]) => sum + k, 0)
}

// One line of a script's running order (core 30, REQ-0008: the Map page's thick lines): the exit `exit` of step
// `from.step` leads to step `to`, both steps of the script, replacing the line already leaving that exit; `to` the script
// itself (or null, for a caller that may pass one) takes that line away, so the run ends there (FAIL-0165): core 38's
// order action takes `to` as a capsule, so ending a line needs no new core. A trigger is a step too, so its next line
// can lead to steps of its own: a form's script keeps what is typed from each field's trigger and clears the fields only
// from Add's. The compiler
// judges the rest: that the step has that exit, that every step is still reached and that the order doesn't loop.
async function order(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const from = a.from as Json
  if (!from || typeof from !== 'object') throw new Refused('from is an object such as {"step": "blank.water.is-dry", "exit": "then"}: the step the line leaves and the exit it leaves by.',
    'cas.operation.refused.not_an_exit', { field: 'from' })
  const step = text(from.step, 'from\'s step', 1, 'from.step'), exit = text(from.exit, 'from\'s exit', 1, 'from.exit')
  const to = a.to === null || a.to === s.id ? undefined : text(a.to, 'to')
  const steps = draft.homedIn(s.id).filter(c => c.type?.id === 'step').map(c => c.id)
  const named = (id: string) => world.capsules.has(id) ? titleOf(world, world.capsules.get(id)!) : id
  for (const id of to === undefined ? [step] : [step, to]) if (!steps.includes(id)) throw new Refused(`${id} isn't one of ${s.id}'s steps, so its running order can't join it; they are ${steps.join(', ') || 'none yet'}.`,
    'cas.operation.refused.not_a_step_of', { step: named(id), script: titleOf(world, s) })
  // Ending a line the step hasn't got (an exit misnamed, or one already ending) would change nothing yet say it ended.
  const leaving = (s.flow ?? []).filter((f: Json) => f.from === step).map((f: Json) => f.exit as string)
  if (to === undefined && !leaving.includes(exit)) throw new Refused(`No line leaves ${step} by its ${exit} exit, so there is none to end; its lines leave by ${leaving.join(', ') || 'none'}.`,
    'cas.operation.refused.no_line', { step: named(step), exit })
  draft.edit(s.id, next => { next.flow = [...(next.flow ?? []).filter((f: Json) => !(f.from === step && f.exit === exit)), ...to === undefined ? [] : [{ from: step, exit, to }]] })
  const most = effectBound(draft, s.id)
  if (most > (opOf(draft.get(s.id)).max_effects ?? 0)) draft.edit(s.id, next => { next.logic = { op: { ...opOf(next), max_effects: most } } })
  const intent = to === undefined
    ? say(options, 'cas.operation.intent.order_end', { script: titleOf(world, s), from: named(step), exit }, `In ${titleOf(world, s)}, the run ends after ${named(step)} by its ${exit} exit`)
    : say(options, 'cas.operation.intent.order', { script: titleOf(world, s), from: named(step), exit, to: named(to) },
      `In ${titleOf(world, s)}, ${named(step)} leads to ${named(to)} by its ${exit} exit`)
  const done = await send(store, world, options, 'order', intent, draft.change())
  return { ...done, script: s.id }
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

// An input of a program (core 32, FAIL-0112): a port of the program, of a value type, that its rules read by wire. A list
// op (map, filter, count, find_first, group, reduce) names the program as its component and runs it once per item, giving
// it the item on item, and reduce its running result on accumulator; the compiler checks the program's ports against the
// op. Giving a name it already has changes that port's value type.
async function addInput(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const program = capsule(world, a.program)
  if (!isProgram(program)) throw new Refused(`${program.id} isn't a program; create one with type program in an app's logic host.`)
  const name = text(a.name, 'name')
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Refused('name is a port name: lower-case letters, digits and _, such as item.')
  const type = valueType(a.value_type, 'value_type')
  const had = (program.ports ?? []).find((p: Json) => p.name === name)
  if (had && had.direction !== 'in') throw new Refused(`${program.id} already has an output named ${name}; an input needs a name of its own.`)
  draft.edit(program.id, next => {
    next.ports = [...(next.ports ?? []).filter((p: Json) => p.name !== name), { name, direction: 'in', value_type: type }]
  })
  const done = await send(store, world, options, 'add_input', `${had ? 'Change' : 'Add'} input ${name} of ${titleOf(world, program)}`, draft.change())
  return { ...done, program: program.id, input: `${program.id}/${name}` }
}

// REQ-0013, core 37: a secret a script's outside call uses. A secret capsule in the script's steps holds a handle on a
// value kept in the operating system's key store, never the value (BRN-0138); call_web_with_secret alone may consume it,
// and only the people named in users may approve its use. Its handle is its own id. A person gives it its value in a
// call's approval, which the page sends once to the local handler beside the store, never through a change set, so the
// agent never sees or writes it.
const SECRET_PURPOSE = 'web_credential'
async function addSecret(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const name = text(a.name, 'name')
  if (!Array.isArray(a.users) || !a.users.length || !a.users.every((u: unknown) => typeof u === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(u)))
    throw new Refused('users lists the people who may approve its use, each by profile, such as ["owner"].', 'cas.operation.refused.secret_users')
  const id = draft.freeId(`${s.id}.${slug(name)}`)
  draft.add(id, 'secret', { capsule: s.id, host: 'steps' }, name,
    draft.say('cas.operation.made.secret.intent', { name }, `Holds the handle on ${name}, kept in the operating system's key store.`),
    draft.say('cas.operation.made.secret.description', { name, script: draft.title(s.id) },
      `A secret of ${s.id}: its value stays in the key store under this handle, and only an outside call with a secret may use it, once a person named in its users approves the call.`),
    { logic: { op: { name: 'secret', value_type: { kind: 'secret', purpose: SECRET_PURPOSE }, handle: id,
      users: [...new Set(a.users as string[])].map(user => ({ kind: 'person', id: user })), effects: ['call_web_with_secret'] } } })
  const done = await send(store, world, options, 'add_secret', say(options, 'cas.operation.intent.add_secret', { name, script: titleOf(world, s) },
    `Add secret "${name}" to ${titleOf(world, s)}`), draft.change())
  return { ...done, script: s.id, secret: id }
}

// REQ-0013, core 37: an outside call in a script, last or before step `before`: an effect step taking call_web, or
// call_web_with_secret when secret names a secret of the script, which a wire from the secret's out carries to it. Its
// method, address, headers, body and secret header are constants of its own (<step>.value-<port>, removed with it). Its
// outputs status, reply_headers and reply_body give the answer, which set_value's from or wire take on; a refusal or a
// failed call leaves by its catch exit (order). It waits for a person's approval, within timeout_ms.
const CALL_TEXT = { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' }
const CALL_PAIRS = { kind: 'list', item: { kind: 'object', fields: { name: CALL_TEXT, value: CALL_TEXT }, required: ['name', 'value'] },
  max_items: { limit: 'data.list_items' } }
const METHODS = ['get', 'post', 'put', 'patch', 'delete']
const listOf = (v: unknown): unknown[] => Array.isArray(v) ? v : []
async function addCall(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const s = script(world, a.script)
  const name = text(a.name, 'name')
  if (!METHODS.includes(a.method)) throw new Refused(`method is one of ${METHODS.join(', ')}, not ${JSON.stringify(a.method)}.`, 'cas.operation.refused.call_method')
  const address = text(a.address, 'address')
  let host: string
  try {
    const url = new URL(address)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(url.protocol)
    host = url.host
  } catch { throw new Refused(`address is an http or https web address, not ${JSON.stringify(address)}.`, 'cas.operation.refused.call_address') }
  let headers: { name: string; value: string }[] | null = null
  if (a.headers !== undefined && a.headers !== null) {
    if (typeof a.headers !== 'object' || Array.isArray(a.headers) || !Object.values(a.headers).every(v => typeof v === 'string'))
      throw new Refused('headers is an object of header name to its value as text, such as {"accept": "text/plain"}.', 'cas.operation.refused.call_headers')
    headers = Object.entries(a.headers as Record<string, string>).map(([key, value]) => ({ name: key, value }))
  }
  const body = a.body === undefined || a.body === null ? null : text(a.body, 'body', 0)
  const secret = a.secret === undefined || a.secret === null ? undefined : capsule(world, a.secret)
  if (secret && (opOf(secret).name !== 'secret' || secret.home?.capsule !== s.id || !listOf(opOf(secret).effects).includes('call_web_with_secret')))
    throw new Refused(`${secret.id} isn't a secret of ${s.id} that an outside call may use; add_secret makes one in the script.`,
      'cas.operation.refused.call_secret', { capsule: titleOf(world, secret), script: titleOf(world, s) })
  const header = secret ? text(a.secret_header, 'secret_header') : undefined
  if (!secret && a.secret_header !== undefined && a.secret_header !== null)
    throw new Refused('secret_header goes with secret, the secret whose value that header carries.', 'cas.operation.refused.call_header_alone')
  const before = a.before === undefined || a.before === null ? undefined : a.before
  const order = runOrder(draft, s.id)
  if (before !== undefined && !order.includes(before)) throw new Refused(`${JSON.stringify(before)} isn't one of ${s.id}'s steps; they are ${order.join(', ') || 'none yet'}.`,
    'cas.operation.refused.not_a_step_of', { step: String(before), script: titleOf(world, s) })
  const action = secret ? 'call_web_with_secret' : 'call_web'
  const op: Json = { name: 'effect', action, moves_money: false, needs_approval: true }
  if (a.timeout_ms !== undefined && a.timeout_ms !== null) {
    if (!Number.isInteger(a.timeout_ms) || a.timeout_ms < 1) throw new Refused('timeout_ms is a whole number of ms, at least 1.', 'cas.operation.refused.call_timeout')
    op.timeout_ms = a.timeout_ms
  }
  const method = String(a.method).toUpperCase()
  const id = draft.freeId(`${s.id}.${slug(name)}`)
  const says = draft.say('cas.operation.made.step.call.intent', { method, host }, `Calls ${host} (${method}) once a person approves it, and gives its answer.`)
  draft.add(id, 'step', { capsule: s.id, host: 'steps' }, name, says,
    draft.say('cas.operation.made.step.description', { script: draft.title(s.id), intent: says }, `A step of ${s.id}. ${says}`), { logic: { op } })
  const constants: [string, Json, unknown][] = [['method', { kind: 'choice', values: METHODS }, a.method], ['address', CALL_TEXT, address],
    ['headers', { kind: 'optional', of: CALL_PAIRS }, headers], ['body', { kind: 'optional', of: CALL_TEXT }, body]]
  if (header !== undefined) constants.push(['secret_header', CALL_TEXT, header])
  const wires: Json[] = []
  for (const [port, valueType, value] of constants) {
    const rule = draft.freeId(`${id}.value-${port.replace(/_/g, '-')}`)
    const fixed = { step: name, port, value: JSON.stringify(value) }
    draft.add(rule, 'rule', { capsule: s.id, host: 'steps' }, draft.say('cas.operation.made.value.title', fixed, `${name} ${port}`),
      draft.say('cas.operation.made.value.intent', fixed, `The fixed ${port} the ${name} step takes.`),
      draft.say('cas.operation.made.value.description', fixed, `A constant wired into ${id}'s ${port} port: ${JSON.stringify(value)}.`),
      { logic: { op: { name: 'const', value_type: valueType, value } }, ports: [{ name: 'out', direction: 'out', value_type: valueType }] })
    wires.push({ from: { capsule: rule, port: 'out' }, to: { capsule: id, port } })
  }
  if (secret) wires.push({ from: { capsule: secret.id, port: 'out' }, to: { capsule: id, port: 'secret' } })
  draft.edit(s.id, next => { next.wires = [...(next.wires ?? []), ...wires] })
  keepFlow(draft, s.id, { step: id, ...(before !== undefined ? { before } : {}) })
  const done = await send(store, world, options, 'add_call', say(options, 'cas.operation.intent.add_call', { script: titleOf(world, s), host },
    `Add a call to ${host} to ${titleOf(world, s)}`), draft.change())
  return { ...done, script: s.id, step: id, outputs: ['status', 'reply_headers', 'reply_body'] }
}

/** The logic operations, joined to OPERATIONS in tools.ts by the change handler's effect actions. */
export const LOGIC_OPERATIONS: Record<string, (store: Store, options: Options, args: Json) => Promise<unknown>> = {
  add_script: addScript,
  add_trigger: addTriggerTool,
  add_step: (store, options, a) => stepInto(store, options, a, stepOf(a.step), 'add_step'),
  set_value: (store, options, a) => stepInto(store, options, a, stepOf({ do: 'set', capsule: a.capsule, part: a.part,
    ...('value' in a ? { value: a.value } : {}), ...(a.from !== undefined ? { from: a.from } : {}) }), 'set_value'),
  change_logic: changeLogic,
  remove_logic: removeLogic,
  add_variable: addVariable,
  change_variable: changeVariable,
  bind,
  add_rule: addRule,
  wire,
  order,
  add_output: addOutput,
  add_input: addInput,
  add_secret: addSecret,
  add_call: addCall,
}
