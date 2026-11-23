// trace: REQ-0007 ARC-0004 BRN-0152 REQ-0004 ARC-0003
// The agent tool run and described from the agent's own capsules (REQ-0007, ARC-0004, decision harness-tools-skills).
// Every world holds the Agent group agent.<agent> (packages/agent): its Skills group holds text capsules, its Tools group
// one script per tool. Here:
//
// - toolsOf: the tool list from the Tools group's scripts. A tool is called by its script's name (its title), described
//   by its intent and description, and takes its interface in ports, each by its value type. A script with no call
//   trigger, a name that isn't a tool name, or no operation behind it (no effect step taking one of the change handler's
//   effects), and an operation with no tool script, are left out, each with its reason; two scripts of one name are
//   both left out.
// - skillsOf: the server's instructions, from the Skills group's text capsules in placement order.
// - callTool: one tool call. It reads the world's compiled image once, opens a runtime session over it and runs the
//   tool script from its call trigger with the call's arguments as its inputs. Each change effect the run hands over is
//   carried out by the change handler (core 29) with the operation of the same name in tools.ts, sight.ts and logic.ts;
//   an effect that raises a result event (create, and the reads) is answered with that event, so the waiting run goes on
//   to its return. The reply is the store's report of each change made (its revision and intent, and what it made,
//   deleted or undid) with the script's outputs: a read's result, kept by its hash as the event carries it, gives its
//   content (an object's fields, or the content itself when it is the only thing given back), a picture its path.
//   A refusal, from the operation, the store or the runtime, comes back as the tool's error with its reasons.
//
// Only scripts in the Tools group run, and only their own steps' change effects are carried out (issue 849: any script
// compiles with change effects). One call runs at a time (issue 850: a result event carries no run id), each in a
// session of its own. No Node code here, so app/convex tests run it against a real store as the server does.
import type { Effect, LiveReply, Runtime, RuntimeValue } from '../../app/src/runtime.ts'
import { OPERATIONS, Refused, type Json, type Options, type Store } from './tools.ts'
import type { Camera, SightOptions, Taken } from './sight.ts'

const LOCALE = 'en-GB'
/** The compiled image as the store's app_image gives it: each capsule's declaration, the scripts, the text tables. */
export interface Image {
  capsules: Record<string, { declaration?: Json; home?: Json }>
  scripts?: Record<string, { steps?: { capsule: string }[]; wires?: { from: { capsule: string; port: string }; to: { capsule: string; port: string } }[] }>
  text?: Record<string, Record<string, { text?: string }>>
}
export interface HarnessOptions extends SightOptions { agent: string; runtime?: Runtime }

// The change handler's arguments taken as JSON text (core 29): free-shaped ones, since no value type takes any value.
// The agent gives any JSON value for them; the tool sends its text and the handler reads it back.
export const JSON_TEXT: Record<string, string[]> = {
  create: ['settings'], set_setting: ['value'], add_theme: ['tokens'], add_script: ['steps'], add_step: ['step'], set_value: ['value'],
  change_logic: ['step'], add_variable: ['value_type', 'value'], change_variable: ['value', 'as_of'], add_rule: ['op', 'ports'],
  add_output: ['value_type'], add_input: ['value_type'], add_call: ['headers'],
}
// The result event each read raises, with its result kept by its hash, and the picture with it for those that take one.
const READS: Record<string, { event: string; picture?: true }> = {
  list_types: { event: 'types.listed' }, tree: { event: 'tree.read' }, positions: { event: 'positions.read', picture: true },
  screenshot: { event: 'screenshot.taken', picture: true },
}
// A result kept by its hash (core 29: up to 16 MiB, as the result events' size field allows).
const MOST = 16 * 1024 * 1024

const declared = (image: Image, id: string): Json => image.capsules[id]?.declaration ?? {}
const opOf = (image: Image, id: string): Json => declared(image, id).logic?.op ?? {}
const words = (image: Image, key: unknown) => typeof key === 'string' ? image.text?.[LOCALE]?.[key]?.text : undefined
// The capsules homed in a group, in placement order, lowest first, then by id.
function members(image: Image, group: string) {
  const order = (id: string) => Number(declared(image, id).values?.['placement.order'] ?? 0)
  return Object.keys(image.capsules).filter(id => declared(image, id).home?.capsule === group)
    .sort((a, b) => order(a) - order(b) || (a < b ? -1 : a > b ? 1 : 0))
}
export const toolsGroup = (agent: string) => `agent.${agent}.tools`
export const skillsGroup = (agent: string) => `agent.${agent}.skills`

/** One tool, from its script: the MCP tool definition and how to run it. */
export interface Tool {
  name: string; description: string; inputSchema: Json
  script: string; trigger: string
  // The script's in ports wired into a JSON text argument of its effect.
  json: Set<string>
}
export interface Toolset { tools: Tool[]; leftOut: string[]; scripts: Set<string> }

// An MCP input schema (JSON Schema) for a port's value type.
function schemaOf(vt: Json): Json {
  switch (vt?.kind) {
    case 'optional': return schemaOf(vt.of)
    case 'text': case 'date': case 'time': case 'zone': return { type: 'string' }
    case 'ref': return { type: 'string', description: vt.to === 'capsule' ? 'A capsule id, such as blank.first.' : `A ${vt.to} id.` }
    case 'choice': return { enum: vt.values }
    case 'bool': return { type: 'boolean' }
    case 'int': return { type: 'integer' }
    case 'decimal': case 'number': return { type: 'number' }
    case 'list': return { type: 'array', items: schemaOf(vt.item) }
    case 'map': return { type: 'object', additionalProperties: schemaOf(vt.value) }
    case 'object': return { type: 'object', properties: Object.fromEntries(Object.entries(vt.fields ?? {}).map(([k, v]) => [k, schemaOf(v as Json)])),
      required: vt.required ?? [] }
    default: return {}
  }
}
const JSON_VALUE = { description: 'Any JSON value: the tool sends its JSON text to the operation.' }

/** The tools of the agent's Tools group, and what was left out and why. */
export function toolsOf(image: Image, agent: string): Toolset {
  const group = toolsGroup(agent), leftOut: string[] = []
  if (!declared(image, group).type) {
    return { tools: [], scripts: new Set(), leftOut: [`This world has no ${group} group, so the agent has no tools: every world takes packages/agent in when scripts/cas.py starts it.`] }
  }
  const scripts = new Set<string>()
  const found: (Tool & { actions: string[] })[] = []
  for (const id of members(image, group)) {
    const d = declared(image, id)
    if (d.type?.id !== 'script') continue
    scripts.add(id)
    const name = words(image, d.text?.title_key)
    const steps = (image.scripts?.[id]?.steps ?? []).map(s => s.capsule)
    const trigger = steps.find(s => opOf(image, s).name === 'trigger' && opOf(image, s).on === 'call')
    const effects = steps.filter(s => opOf(image, s).name === 'effect')
    const actions = effects.map(s => opOf(image, s).action).filter(a => Object.hasOwn(OPERATIONS, a))
    const why = name === undefined || !/^[A-Za-z0-9_-]{1,64}$/.test(name) ? `its name ${JSON.stringify(name ?? null)} isn't a tool name (1 to 64 letters, digits, _ or -)`
      : !trigger ? 'it has no call trigger to start it'
      : !actions.length ? `no operation is behind it: none of its effect steps takes one of the change handler's effects (${Object.keys(OPERATIONS).join(', ')})`
      : undefined
    if (why) { leftOut.push(`Tool script ${id} is left out: ${why}.`); continue }
    // Its in ports, and which of them go into a JSON text argument of its effect.
    const json = new Set<string>()
    for (const w of image.scripts?.[id]?.wires ?? []) {
      if (w.from.capsule === id && effects.includes(w.to.capsule) && JSON_TEXT[opOf(image, w.to.capsule).action]?.includes(w.to.port)) json.add(w.from.port)
    }
    const ins = (d.ports ?? []).filter((p: Json) => p.direction === 'in')
    const inputSchema = { type: 'object', properties: Object.fromEntries(ins.map((p: Json) => [p.name, json.has(p.name) ? JSON_VALUE : schemaOf(p.value_type)])),
      required: ins.filter((p: Json) => p.required && p.value_type?.kind !== 'optional').map((p: Json) => p.name) }
    const description = [d.text?.intent, d.text?.description].filter(t => typeof t === 'string' && t).join('\n\n')
    found.push({ name: name!, description, inputSchema, script: id, trigger: trigger!, json, actions })
  }
  const tools = found.filter(t => {
    const same = found.filter(o => o.name === t.name)
    if (same.length > 1) leftOut.push(`Tool script ${t.script} is left out: ${same.map(o => o.script).join(' and ')} are both named ${t.name}.`)
    return same.length === 1
  })
  const served = new Set(tools.flatMap(t => t.actions))
  for (const action of Object.keys(OPERATIONS)) if (!served.has(action)) leftOut.push(`The ${action} operation has no tool script in ${group}, so it isn't offered.`)
  return { tools: tools.map(({ actions: _, ...tool }) => tool), leftOut, scripts }
}

/** The agent's skills as the server's instructions: each text capsule of its Skills group, in placement order. */
export function skillsOf(image: Image, agent: string): string {
  return members(image, skillsGroup(agent)).flatMap(id => {
    const d = declared(image, id)
    const body = words(image, d.content?.props?.body_key)
    return d.type?.id === 'text' && body ? [body] : []
  }).join('\n\n')
}

// The world's revision, from its newest History entry (the store's history query; a world loaded with no change yet is 0).
export async function worldRevision(store: Store) {
  const entries = await store.query('history', { limit: 1, person: null }) as { revision: number }[]
  return entries[0]?.revision ?? 0
}
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
/**
 * The world's compiled image (app_image). The store emits it just after a change commits, so a read straight after one
 * waits a little for the image of that revision (up to 5 s), then takes what the store has.
 */
export async function readImage(store: Store): Promise<{ revision: number; image: Image }> {
  for (let tries = 0; ; tries++) {
    const [revision, row] = await Promise.all([worldRevision(store), store.query('app_image', {}) as Promise<{ revision: number; image?: string } | null>])
    if (!row?.image) throw new Refused('The store has no image of this world yet; try again once it has compiled.')
    if (row.revision >= revision || tries >= 50) return { revision: row.revision, image: JSON.parse(row.image) }
    await pause(100)
  }
}

// SHA-256 of bytes, as hex: how a result event's content is kept (core 29, as file.opened's file is).
async function sha256(bytes: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('')
}
type Kept = { json: unknown } | { path: string }
interface Handle { name: string; type: string; size: number; hash: string }
const isHandle = (v: unknown): v is Handle => !!v && typeof v === 'object' && Object.keys(v).length === 4 &&
  ['name', 'type', 'size', 'hash'].every(k => k in (v as Json))

// Runs tool calls one at a time (issue 850).
let queue: Promise<unknown> = Promise.resolve()

/** Runs one tool call: the reply as JSON text, or the reason it was refused (isError). */
export function callTool(store: Store, options: HarnessOptions, name: string, args: Json = {}) {
  const call = queue.then(() => callOnce(store, options, name, args ?? {}))
  queue = call.catch(() => undefined)
  return call
}

async function callOnce(store: Store, options: HarnessOptions, name: string, args: Json) {
  try {
    if (!options.runtime) throw new Refused('The agent tool has no runtime to run its tool scripts in; build it with cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release.')
    const image = (options.image as Image | undefined) ?? (await readImage(store)).image
    const toolset = toolsOf(image, options.agent)
    const tool = toolset.tools.find(t => t.name === name)
    if (!tool) {
      throw new Refused(`There is no tool ${name}; the tools are ${toolset.tools.map(t => t.name).join(', ') || 'none'}.` +
        (toolset.leftOut.length ? `\n${toolset.leftOut.join('\n')}` : ''))
    }
    const session = options.runtime.open(image)
    try {
      if (session.leftOut?.[tool.script]) throw new Refused(`The runtime left the ${name} tool's script out: ${session.leftOut[tool.script]}`)
      const reply = await run(store, { ...options, image }, image, toolset, tool, args, session.live!)
      return { content: [{ type: 'text', text: JSON.stringify(reply, null, 1) }] }
    } finally { session.close() }
  } catch (error) {
    if (error instanceof Refused) return { content: [{ type: 'text', text: error.message }], isError: true }
    if ((error as Error)?.name === 'RuntimeRefusal') return { content: [{ type: 'text', text: `The runtime refused the ${name} tool's run: ${(error as Error).message}` }], isError: true }
    throw error
  }
}

type Live = NonNullable<ReturnType<Runtime['open']>['live']>
async function run(store: Store, options: HarnessOptions, image: Image, toolset: Toolset, tool: Tool, args: Json, live: Live) {
  // The call's arguments as the script's inputs: one not given, or an optional one given null, is absent; a JSON text one
  // goes as its text.
  const ports: Json[] = (declared(image, tool.script).ports ?? []).filter((p: Json) => p.direction === 'in')
  const given = new Set(ports.filter(p => args[p.name] !== undefined && (args[p.name] !== null || tool.json.has(p.name))).map(p => p.name))
  const inputs = Object.fromEntries(ports.flatMap(p => given.has(p.name) ? [[p.name, tool.json.has(p.name) ? JSON.stringify(args[p.name]) : args[p.name]]]
    : p.value_type?.kind === 'optional' ? [[p.name, null]] : []))
  const at = (options.now ?? Date.now)()
  const kept = new Map<string, Kept>(), reports: Json[] = [], pending: { event: string; payload: Json }[] = []
  let reply: LiveReply = live.run(tool.script, tool.trigger, { [tool.script]: inputs }, at, 'agent tool')
  for (;;) {
    const report = reply.reports.find(r => r.script === tool.script)
    if (!report) throw new Refused(`The ${tool.name} tool's run gave nothing back.`)
    if (report.state !== 'waiting' && report.state !== 'finished') {
      throw new Refused(`The ${tool.name} tool's run was ${report.state}${report.reason ? `: ${report.reason.reason ?? JSON.stringify(report.reason.value)}` : ''}.`)
    }
    for (const effect of report.state === 'waiting' ? report.effects : report.run?.effects ?? []) {
      const done = await carryOut(store, options, image, toolset, tool, effect, given, kept)
      if (done.report) reports.push(done.report)
      if (done.event) pending.push(done.event)
    }
    if (report.state === 'finished') {
      const failure = report.run?.failure
      if (failure) throw new Refused(`The ${tool.name} tool's run failed: ${typeof failure === 'string' ? failure : JSON.stringify(failure)}`)
      return replyOf(reports, (report.run?.outputs ?? {}) as Record<string, RuntimeValue>, kept)
    }
    const next = pending.shift()
    if (!next) throw new Refused(`The ${tool.name} tool's run waits at ${report.waiting?.step} for an event its operation doesn't raise.`)
    reply = live.event(next.event, at, next.payload)
  }
}

// The change handler (core 29): one change effect of a tool script's own step, carried out with its operation, its
// result event raised when it has one.
async function carryOut(store: Store, options: HarnessOptions, image: Image, toolset: Toolset, tool: Tool, effect: Effect, given: Set<string>,
  kept: Map<string, Kept>): Promise<{ report?: Json; event?: { event: string; payload: Json } }> {
  const { action } = effect
  if (effect.handler !== 'change' || !Object.hasOwn(OPERATIONS, action)) {
    throw new Refused(`The ${tool.name} tool's run asked for ${action} (${effect.handler}), which the agent tool doesn't carry out: it carries out the change handler's effects only.`)
  }
  const owner = declared(image, effect.step).home?.capsule
  if (!toolset.scripts.has(owner)) {
    throw new Refused(`${effect.step} isn't a step of a tool script in ${toolsGroup(options.agent)}, so its ${action} wasn't carried out.`)
  }
  // The effect's inputs as the operation's arguments: an absent one left out, a JSON text one read back.
  const fromPort = new Map((image.scripts?.[tool.script]?.wires ?? []).filter(w => w.to.capsule === effect.step && w.from.capsule === tool.script)
    .map(w => [w.to.port, w.from.port]))
  const a: Json = {}
  for (const [port, value] of Object.entries(effect.ports)) {
    if (value.state !== 'known') {
      // An input the agent gave that the runtime couldn't take (not of its port's type): its reason. One not given is absent.
      const from = fromPort.get(port)
      if (from !== undefined && given.has(from)) throw new Refused(`${from}: ${value.reason ?? value.state}`)
      continue
    }
    if (value.value === null || value.value === undefined) continue
    if (JSON_TEXT[action]?.includes(port)) {
      try { a[port] = JSON.parse(value.value as string) } catch { throw new Refused(`${port} must be JSON text: ${JSON.stringify(value.value)}`) }
    } else a[port] = value.value
  }
  // bind's variable is an optional reference, which carries no null: with neither variable nor output it unbinds the port,
  // as the bind tool says, which the operation takes as variable null.
  if (action === 'bind' && !('variable' in a) && !('output' in a)) a.variable = null
  const read = READS[action]
  // The picture a read takes, as the camera hands it over.
  let taken: Taken | undefined
  const camera: Camera | undefined = options.camera && { take: async request => (taken = await options.camera!.take(request)) }
  const result = await OPERATIONS[action](store, { ...options, camera } as Options, a) as Json
  if (action === 'create') return { report: result, event: { event: 'capsule.created', payload: { capsule: result.capsule, host: result.host } } }
  if (!read) return { report: result }
  const bytes = new TextEncoder().encode(JSON.stringify(result))
  if (bytes.length > MOST) throw new Refused(`What ${action} read is ${bytes.length} bytes, more than the ${MOST} its result event can carry.`)
  const hash = await sha256(bytes)
  kept.set(hash, { json: result })
  const payload: Json = { result: { name: `${action}.json`, type: 'application/json', size: bytes.length, hash } }
  if (read.picture) {
    if (!taken?.picture) throw new Refused(`The camera gave no picture for ${action} to hand back.`)
    kept.set(taken.picture.hash, { path: taken.png })
    payload.image = { name: taken.png.split(/[\\/]/).pop()!.slice(-255), type: 'image/png', ...taken.picture }
  }
  return { event: { event: read.event, payload } }
}

// The reply: each change's report, then the script's outputs, a kept result giving its content and a picture its path.
function replyOf(reports: Json[], outputs: Record<string, RuntimeValue>, kept: Map<string, Kept>): unknown {
  const reply: Json = Object.assign({}, ...reports)
  const named = Object.entries(outputs)
  for (const [name, out] of named) {
    if (out.state !== 'known') throw new Refused(`The tool gave no ${name}: ${out.reason ?? out.state}`)
    const held = isHandle(out.value) ? kept.get(out.value.hash) : undefined
    if (held && 'path' in held) reply[name] = held.path
    else if (held) {
      const content = held.json
      if (content && typeof content === 'object' && !Array.isArray(content)) Object.assign(reply, content)
      else if (named.length === 1 && !reports.length) return content
      else reply[name] = content
    } else reply[name] = out.value
  }
  return reply
}
