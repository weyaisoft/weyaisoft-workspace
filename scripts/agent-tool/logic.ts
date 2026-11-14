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

// What a step does, as the agent gives it.
interface Step { do: string; capsule: string; value?: unknown; part?: string }
function stepOf(a: unknown): Step {
  const s = a as Json
  if (!s || typeof s !== 'object') throw new Refused('A step is an object such as {"do": "open", "capsule": "blank.page-1"}.')
  if (!['open', 'set', 'show', 'hide'].includes(s.do)) throw new Refused(`A step's do is open, set, show or hide, not ${JSON.stringify(s.do)}.`)
  if (s.do === 'set' && !('value' in s)) throw new Refused('A set step needs the value to set.')
  if (s.part !== undefined && !['value', 'shown'].includes(s.part)) throw new Refused(`A set step's part is value or shown, not ${JSON.stringify(s.part)}.`)
  return { do: s.do, capsule: text(s.capsule, 'A step\'s capsule'), value: s.value, part: s.part }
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

// The rules wired into a step of the script.
const fedBy = (draft: Draft, scriptId: string, step: string): string[] =>
  (draft.get(scriptId)?.wires ?? []).filter((w: Json) => w.to?.capsule === step).map((w: Json) => w.from.capsule as string)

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
    says = `Sets ${variable.id} to ${JSON.stringify(value)}${step.do === 'set' ? '' : `, so ${target.id} is ${step.do === 'show' ? 'shown' : 'hidden'}`}.`
  }
  const id = replacing?.id ?? draft.freeId(`${scriptId}.${slug(title)}`)
  const ports = step.do === 'open' ? [{ name: port, direction: 'in', value_type: valueType }] : undefined
  if (replacing) {
    for (const rule of fedBy(draft, scriptId, id)) draft.drop(rule)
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
  if (!Array.isArray(a.steps) || !a.steps.length) throw new Refused('steps must list at least one step, such as [{"do": "open", "capsule": "blank.page-1"}].')
  const steps = a.steps.map(stepOf)
  const when = a.when as Json | undefined
  const app = appOf(world, capsule(world, a.attach_to ?? when?.from ?? steps[0].capsule))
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

// The logic capsule `id` and the script it belongs to.
function logicPart(world: World, id: unknown) {
  const c = capsule(world, id)
  if (opOf(c).name === 'script') return { c, s: c }
  const s = world.capsules.get(c.home?.capsule)
  if (opOf(s).name !== 'script' || c.type?.id !== 'step') throw new Refused(`${c.id} is neither a script nor one of a script's steps or triggers.`)
  return { c, s: s! }
}

async function changeLogic(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const draft = new Draft(world, options)
  const { c, s } = logicPart(world, a.capsule)
  let what: string
  if (c === s) {
    throw new Refused(`${c.id} is a script: change its steps and triggers by their ids, rename it with rename, or remove it with remove_logic.`)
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
  const removed = c === s ? [...draft.homedIn(s.id).map(x => x.id), s.id] : [c.id, ...fedBy(draft, s.id, c.id)]
  for (const gone of removed) draft.drop(gone)
  if (c !== s) rejoin(draft, s.id)
  const done = await send(store, world, options, 'remove_logic', c === s ? `Remove script ${titleOf(world, s)}` : `Remove ${titleOf(world, c)} from ${titleOf(world, s)}`, draft.change())
  return { ...done, removed }
}

const id = { type: 'string', description: 'A capsule id, such as blank.app-1.' }
const STEP = { type: 'object', required: ['do', 'capsule'], description: 'What one step does when the script runs.', properties: {
  do: { enum: ['open', 'set', 'show', 'hide'], description: 'open: open the capsule (a page is shown, anything else focused); set: give it a value; show or hide: make it shown or hidden.' },
  capsule: { type: 'string', description: 'The capsule acted on: the page to open, the capsule (or variable) whose value is set, or the one shown or hidden.' },
  value: { description: 'set only: the value, of the variable\'s value type.' },
  part: { enum: ['value', 'shown'], description: 'set only: value (default) sets the variable itself, or the one bound to the capsule\'s value port; shown sets whether it is shown.' } } }
const FROM = { type: 'string', description: 'The capsule the press or event comes from.' }
const EVENT = { type: 'string', description: `A catalogued event the capsule raises (default ${PRESS}: a click, tap or Enter on it), such as input.text.` }
const BEFORE = { type: 'string', description: 'The step it goes before (default: last).' }

/** The logic operations, joined to the server's TOOLS in tools.ts. */
export const LOGIC_TOOLS: { name: string; description: string; inputSchema: Json; run: (store: Store, options: Options, args: Json) => Promise<unknown> }[] = [
  { name: 'add_script', run: addScript,
    description: 'Add a script: steps that run in order when something happens, such as a press on a capsule opening a page. It sits in the logic of the app holding attach_to (default: when.from). With no when it starts only when another script calls it. Returns its id and its trigger\'s and steps\' ids.',
    inputSchema: { type: 'object', required: ['name', 'intent', 'description', 'steps'], properties: {
      name: { type: 'string' }, intent: { type: 'string', description: 'One line, 10 to 160 characters: why it exists.' },
      description: { type: 'string', description: '20 to 1000 characters: what it does.' },
      steps: { type: 'array', items: STEP, minItems: 1 },
      when: { type: 'object', required: ['from'], description: 'What starts it.', properties: { from: FROM, event: EVENT } }, attach_to: id } } },
  { name: 'add_trigger', run: addTriggerTool,
    description: `Start a script on a press on a capsule (event ${PRESS}, the default) or another catalogued event the capsule raises. A script can have several triggers; each runs its steps from the first.`,
    inputSchema: { type: 'object', required: ['script', 'from'], properties: { script: id, from: FROM, event: EVENT } } },
  { name: 'add_step', run: (store, options, a) => stepInto(store, options, a, stepOf(a.step), 'add_step'),
    description: 'Add a step to a script, last or before one of its steps: open a capsule, set a value, show or hide a capsule.',
    inputSchema: { type: 'object', required: ['script', 'step'], properties: { script: id, step: STEP, before: BEFORE } } },
  { name: 'set_value', run: (store, options, a) => stepInto(store, options, a, stepOf({ do: 'set', capsule: a.capsule, value: a.value, part: a.part }), 'set_value'),
    description: 'Add a step to a script that sets a value when it runs: a variable, the variable a capsule\'s value port is bound to, or (part shown) whether a capsule is shown.',
    inputSchema: { type: 'object', required: ['script', 'capsule', 'value'], properties: { script: id, capsule: id, value: STEP.properties.value, part: STEP.properties.part, before: BEFORE } } },
  { name: 'change_logic', run: changeLogic,
    description: 'Change one of a script\'s steps (give step, as add_step takes it) or triggers (give from, event or both).',
    inputSchema: { type: 'object', required: ['capsule'], properties: { capsule: id, step: STEP, from: FROM, event: EVENT } } },
  { name: 'remove_logic', run: removeLogic,
    description: 'Remove a script with all its steps, or one step or trigger from its script (the steps around it are joined up).',
    inputSchema: { type: 'object', required: ['capsule'], properties: { capsule: id } } },
]
