// trace: BRN-0111
// A script as text (BRN-0111): a view of its capsules, never a second source. scriptText writes a script and the capsules
// in its steps host as lines; readScriptText reads lines back into those capsules and gives the change set that makes
// them so: a put for each capsule whose logic, ports, bindings or intent changed, a delete for each line taken away, and a
// new capsule (with its title text) for each line added. Text that is shown and read back unchanged gives no change.
//
//   script max_effects=0                                   # the script's intent
//     in ready {"kind":"bool"} required=true              # the script's own ports, and finally <name>
//   step pressed trigger on=button ref=cas.pages.tea.steep # one line per capsule: its type, name, op and settings
//     when <- variable cas.pages.tea.pot.steeping          # its bindings and ports, indented under it
//   flow pressed -> busy                                   # the script's flow, in order; an exit other than next is named
//   flow busy then -> end
//   wire start.started -> timer.start                      # the script's wires, in order
//
// A capsule is named by its id less the script's id and a dot, or by @ and its whole id. A setting's value is a bare word
// when it is one, otherwise JSON. What follows # on a capsule's line is its intent.
import type { AppImage, Fields } from './image'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Object = { [key: string]: Json }

// The kinds of capsule a script's steps host holds, each a line's first word; the other first words.
export const MEMBER_TYPES = ['step', 'rule', 'use', 'variable', 'secret'] as const
const KEYWORDS = new Set<string>(['script', 'flow', 'wire', ...MEMBER_TYPES])

// What the text view can't do, as a text key and the values its words take. The renderer words it.
export interface Problem { line: number; key: string; values?: Record<string, string> }
export class TextProblem extends Error {
  constructor(readonly problem: Problem) { super(problem.key) }
}
const fail = (line: number, key: string, values?: Record<string, string>): never => { throw new TextProblem({ line, key, values }) }

const object = (value: unknown): value is Object => typeof value === 'object' && value !== null && !Array.isArray(value)
// Canonical JSON: keys sorted, so two values compare equal however their keys were written.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

// A setting's value: a bare word when it reads back as the same text, otherwise JSON.
const BARE = /^[A-Za-z_][A-Za-z0-9_.:/-]*$/
const showValue = (value: unknown) =>
  typeof value === 'string' && BARE.test(value) && !['true', 'false', 'null'].includes(value) ? value : JSON.stringify(value)
const NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/
function readValue(word: string, line: number): Json {
  if (/^["{[]/.test(word) || NUMBER.test(word) || ['true', 'false', 'null'].includes(word)) {
    try { return JSON.parse(word) as Json } catch (error) { return fail(line, 'cas.script_text.error.value', { value: word, reason: (error as Error).message }) }
  }
  return word
}

// A line's words: JSON strings, objects and lists stay one word each, as does name=<JSON>; # starts the note.
function words(text: string, line: number): { words: string[]; note?: string } {
  const out: string[] = []
  let at = 0
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at])) at++
    if (at >= text.length) break
    if (text[at] === '#') return { words: out, note: text.slice(at + 1).trim() }
    let end = at, depth = 0, quoted = false
    while (end < text.length) {
      const c = text[end]
      if (quoted) {
        if (c === '\\') end++
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') depth--
      else if (depth === 0 && /\s/.test(c)) break
      end++
    }
    if (quoted || depth !== 0) fail(line, 'cas.script_text.error.unclosed')
    out.push(text.slice(at, end))
    at = end
  }
  return { words: out }
}

// Settings written name=value, in order.
function readSettings(list: string[], line: number): Object {
  const out: Object = {}
  for (const word of list) {
    const split = word.indexOf('=')
    if (split < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(word.slice(0, split))) fail(line, 'cas.script_text.error.setting', { word })
    const name = word.slice(0, split)
    if (Object.hasOwn(out, name)) fail(line, 'cas.script_text.error.setting_twice', { name })
    out[name] = readValue(word.slice(split + 1), line)
  }
  return out
}
const showSettings = (settings: Object, skip: readonly string[] = []) =>
  Object.keys(settings).filter(key => !skip.includes(key)).map(key => `${key}=${showValue(settings[key])}`)

const declarationOf = (image: AppImage, id: string) => image.capsules[id]?.declaration as unknown as Object | undefined

// The capsules in a script's steps host, by id.
export function membersOf(image: AppImage, script: string): Object[] {
  return Object.values(image.capsules).map(c => c.declaration as unknown as Object)
    .filter(d => object(d.home) && d.home.capsule === script).sort((a, b) => (a.id as string) < (b.id as string) ? -1 : 1)
}
// Every script in the image, by id.
export const scriptsOf = (image: AppImage) =>
  Object.keys(image.capsules).filter(id => image.capsules[id].declaration.type.id === 'script').sort()

// --- Writing -------------------------------------------------------------------------------------------------------

export interface Shown { text: string; script: string }

export function scriptText(image: AppImage, script: string): Shown {
  const declaration = declarationOf(image, script)
  if (!declaration || (declaration.type as Object).id !== 'script') return fail(0, 'cas.script_text.unshowable', { what: script })
  const members = membersOf(image, script)
  const name = (id: string) => id.startsWith(`${script}.`) && id.length > script.length + 1 ? id.slice(script.length + 1) : `@${id}`
  const note = (d: Object) => object(d.text) && typeof d.text.intent === 'string' ? d.text.intent : undefined
  const lines: [string, string | undefined][] = []
  const op = (d: Object): string[] => {
    if (d.logic === undefined) return ['-']
    if (!object(d.logic) || Object.keys(d.logic).some(key => key !== 'op') || !object(d.logic.op) || typeof d.logic.op.name !== 'string')
      return fail(0, 'cas.script_text.unshowable', { what: `${d.id as string}.logic` })
    return [d.logic.op.name, ...showSettings(d.logic.op, ['name'])]
  }
  const ports = (d: Object) => {
    if (d.ports === undefined) return
    for (const port of d.ports as Json[]) {
      if (!object(port) || (port.direction !== 'in' && port.direction !== 'out') || typeof port.name !== 'string' || !object(port.value_type))
        fail(0, 'cas.script_text.unshowable', { what: `${d.id as string}.ports` })
      const p = port as Object
      lines.push([`  ${p.direction as string} ${p.name as string} ${JSON.stringify(p.value_type)} ${showSettings(p, ['direction', 'name', 'value_type']).join(' ')}`.trimEnd(), undefined])
    }
  }
  const bindings = (d: Object) => {
    if (d.bindings === undefined) return
    for (const binding of d.bindings as Json[]) {
      if (!object(binding) || typeof binding.port !== 'string' || !object(binding.source)) fail(0, 'cas.script_text.unshowable', { what: `${d.id as string}.bindings` })
      const b = binding as Object, source = b.source as Object
      const plain = Object.keys(source).length === 2 && typeof source.kind === 'string' && BARE.test(source.kind) && typeof source.ref === 'string' && BARE.test(source.ref)
      const from = plain ? `${source.kind as string} ${source.ref as string}` : JSON.stringify(source)
      lines.push([`  ${b.port as string} <- ${from} ${showSettings(b, ['port', 'source']).join(' ')}`.trimEnd(), undefined])
    }
  }
  const head = op(declaration)
  if (head[0] !== 'script' && head[0] !== '-') fail(0, 'cas.script_text.unshowable', { what: `${script}.logic` })
  lines.push([['script', ...head.slice(head[0] === '-' ? 0 : 1)].join(' '), note(declaration)])
  ports(declaration)
  if (declaration.finally !== undefined) {
    if (typeof declaration.finally !== 'string') fail(0, 'cas.script_text.unshowable', { what: `${script}.finally` })
    lines.push([`  finally ${name(declaration.finally as string)}`, undefined])
  }
  // Steps in the order the flow first names them, then the rest by id.
  const flow = (declaration.flow ?? []) as Object[], order = new Map<string, number>()
  flow.forEach(edge => { for (const end of [edge.from, edge.to]) if (typeof end === 'string' && !order.has(end)) order.set(end, order.size) })
  const rank = (d: Object) => (d.type as Object).id === 'step' ? order.get(d.id as string) ?? order.size : Infinity
  const sorted = [...members].sort((a, b) => rank(a) - rank(b) || ((a.id as string) < (b.id as string) ? -1 : 1))
  let last: string | undefined
  for (const member of sorted) {
    const type = (member.type as Object).id as string
    if (!(MEMBER_TYPES as readonly string[]).includes(type) || ((member.home as Object).host !== 'steps'))
      fail(0, 'cas.script_text.unshowable', { what: member.id as string })
    if (last !== undefined && (last === 'step') !== (type === 'step')) lines.push(['', undefined])
    last = type
    lines.push([[type, name(member.id as string), ...op(member)].join(' '), note(member)])
    ports(member)
    bindings(member)
  }
  if (flow.length) lines.push(['', undefined])
  for (const edge of flow) {
    if (typeof edge.from !== 'string' || typeof edge.to !== 'string' || typeof edge.exit !== 'string' || !BARE.test(edge.exit))
      fail(0, 'cas.script_text.unshowable', { what: `${script}.flow` })
    const exit = edge.exit === 'next' ? [] : [edge.exit as string]
    lines.push([['flow', name(edge.from as string), ...exit, '->', name(edge.to as string), ...showSettings(edge, ['from', 'exit', 'to'])].join(' '), undefined])
  }
  const wires = (declaration.wires ?? []) as Object[]
  if (wires.length) lines.push(['', undefined])
  for (const wire of wires) {
    const end = (side: Json) => {
      if (!object(side) || typeof side.capsule !== 'string' || typeof side.port !== 'string' || Object.keys(side).length !== 2 || !BARE.test(side.port) || side.port.includes('.'))
        return fail(0, 'cas.script_text.unshowable', { what: `${script}.wires` })
      return `${name(side.capsule)}.${side.port}`
    }
    lines.push([['wire', end(wire.from), '->', end(wire.to), ...showSettings(wire, ['from', 'to'])].join(' '), undefined])
  }
  // Notes line up a column after the longest line that has one, within reason.
  const width = Math.min(64, Math.max(0, ...lines.filter(([, n]) => n !== undefined).map(([l]) => l.length)))
  return { script, text: lines.map(([line, n]) => n === undefined ? line : `${line.padEnd(width)}  # ${n}`).join('\n') + '\n' }
}

// --- Reading -------------------------------------------------------------------------------------------------------

interface ReadCapsule { id: string; line: number; type: string; logic?: Object; ports?: { line: number; port: Object }[]; bindings?: { line: number; binding: Object }[]; intent?: string }
interface Read {
  script: ReadCapsule & { finally?: { line: number; id: string } }
  members: Map<string, ReadCapsule>
  flow: { line: number; edge: Object }[]
  wires: { line: number; wire: Object }[]
}

function read(script: string, text: string): Read {
  const id = (word: string, line: number) => {
    const full = word.startsWith('@') ? word.slice(1) : `${script}.${word}`
    if (!/^[^\s.@][^\s@]*$/.test(full) || full.endsWith('.') || word === '@') fail(line, 'cas.script_text.error.name', { word })
    return full
  }
  let head: Read['script'] | undefined
  const members = new Map<string, ReadCapsule>(), flow: Read['flow'] = [], wires: Read['wires'] = []
  let owner: ReadCapsule | undefined
  const logic = (list: string[], line: number): Object | undefined => {
    if (list[0] === '-') { if (list.length > 1) fail(line, 'cas.script_text.error.no_logic'); return undefined }
    if (!/^[a-z_][a-z0-9_]*$/.test(list[0] ?? '')) fail(line, 'cas.script_text.error.op', { word: list[0] ?? '' })
    return { op: { name: list[0], ...readSettings(list.slice(1), line) } }
  }
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    if (raw.trim() === '') return
    const indented = /^\s/.test(raw)
    const { words: list, note } = words(raw, line)
    if (list.length === 0) return fail(line, 'cas.script_text.error.note_only')
    if (!head && (indented || list[0] !== 'script')) fail(line, 'cas.script_text.error.header')
    if (indented) {
      if (!owner) return fail(line, 'cas.script_text.error.indent')
      if (note !== undefined) fail(line, 'cas.script_text.error.note_here')
      if (list[0] === 'finally') {
        if (owner !== head || list.length !== 2 || head.finally) fail(line, 'cas.script_text.error.finally')
        head!.finally = { line, id: id(list[1], line) }
      } else if (list[0] === 'in' || list[0] === 'out') {
        if (list.length < 3 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(list[1]) || !list[2].startsWith('{')) fail(line, 'cas.script_text.error.port')
        const value_type = readValue(list[2], line)
        if (!object(value_type)) fail(line, 'cas.script_text.error.port')
        ;(owner.ports ??= []).push({ line, port: { name: list[1], direction: list[0], value_type, ...readSettings(list.slice(3), line) } })
      } else if (list[1] === '<-') {
        if (owner === head || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(list[0]) || list.length < 3) fail(line, 'cas.script_text.error.binding')
        let source: Json, rest: string[]
        if (list[2].startsWith('{')) { source = readValue(list[2], line); rest = list.slice(3) }
        else { if (list.length < 4 || list[3].includes('=')) fail(line, 'cas.script_text.error.binding'); source = { kind: list[2], ref: list[3] }; rest = list.slice(4) }
        if (!object(source)) fail(line, 'cas.script_text.error.binding')
        ;(owner.bindings ??= []).push({ line, binding: { port: list[0], source, ...readSettings(rest, line) } })
      } else fail(line, 'cas.script_text.error.under', { word: list[0] })
      return
    }
    const [keyword] = list
    if (!KEYWORDS.has(keyword)) fail(line, 'cas.script_text.error.keyword', { word: keyword })
    if (keyword === 'script') {
      if (head) fail(line, 'cas.script_text.error.script_twice')
      head = { id: script, line, type: 'script', logic: list.length > 1 && list[1] === '-' ? logic(list.slice(1), line) : logic(['script', ...list.slice(1)], line),
        ...note !== undefined && { intent: note } }
      owner = head
    } else if (keyword === 'flow') {
      owner = undefined
      if (note !== undefined) fail(line, 'cas.script_text.error.note_here')
      const arrow = list.indexOf('->')
      if (arrow !== 2 && arrow !== 3 || list.length < arrow + 2) fail(line, 'cas.script_text.error.flow')
      const exit = arrow === 3 ? list[2] : 'next'
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(exit)) fail(line, 'cas.script_text.error.flow')
      flow.push({ line, edge: { from: id(list[1], line), exit, to: id(list[arrow + 1], line), ...readSettings(list.slice(arrow + 2), line) } })
    } else if (keyword === 'wire') {
      owner = undefined
      if (note !== undefined) fail(line, 'cas.script_text.error.note_here')
      if (list[2] !== '->' || list.length < 4) fail(line, 'cas.script_text.error.wire')
      const end = (word: string) => {
        const dot = word.lastIndexOf('.')
        if (dot < 1 || dot === word.length - 1) fail(line, 'cas.script_text.error.wire')
        const capsule = word.slice(0, dot)
        return { capsule: capsule === '@' + script ? script : id(capsule, line), port: word.slice(dot + 1) }
      }
      wires.push({ line, wire: { from: end(list[1]), to: end(list[3]), ...readSettings(list.slice(4), line) } })
    } else {
      if (list.length < 3) fail(line, 'cas.script_text.error.member', { type: keyword })
      const member = id(list[1], line)
      if (members.has(member) || member === script) fail(line, 'cas.script_text.error.twice', { name: list[1] })
      owner = { id: member, line, type: keyword, logic: logic(list.slice(2), line), ...note !== undefined && { intent: note } }
      members.set(member, owner)
    }
  })
  if (!head) return fail(1, 'cas.script_text.error.header')
  return { script: head, members, flow, wires }
}

// --- The change ----------------------------------------------------------------------------------------------------

export interface Maker {
  profile: string
  locale: string
  now: number
  // A new capsule's description, from its intent and the script's title; its title, from its name.
  describe: (intent: string) => string
  title: (name: string) => string
}
export interface Put { capsule: Fields; replaces_revision: number | null }
export interface ScriptChange {
  script: string
  put: Put[]
  delete: { id: string; revision: number }[]
  text: Record<string, Record<string, string>>
  // Which line each capsule is written on, and each of the script's flow and wire entries, for naming a refusal's line.
  lines: Map<string, number>
  flow: number[]
  wires: number[]
  subLines: Map<string, { ports: number[]; bindings: number[] }>
  header: number
}

// Sets a field to the value read, or leaves it out when the text has none and the capsule had none.
function setList(target: Object, key: string, read: Json[] | undefined, had: boolean) {
  if (read === undefined || (read.length === 0 && !had)) { if (had) target[key] = []; else delete target[key] }
  else target[key] = read
}

export function readScriptText(image: AppImage, script: string, text: string, maker: Maker): ScriptChange {
  const read_ = read(script, text)
  const declaration = declarationOf(image, script)
  if (!declaration) return fail(0, 'cas.script_text.unshowable', { what: script })
  const before = new Map(membersOf(image, script).map(m => [m.id as string, m]))
  const change: ScriptChange = { script, put: [], delete: [], text: {}, lines: new Map([[script, read_.script.line]]),
    flow: read_.flow.map(f => f.line), wires: read_.wires.map(w => w.line), subLines: new Map(), header: read_.script.line }
  const subLines = (c: ReadCapsule) => change.subLines.set(c.id, { ports: (c.ports ?? []).map(p => p.line), bindings: (c.bindings ?? []).map(b => b.line) })
  const typeVersion = (type: string) => Object.values(image.capsules).find(c => c.declaration.type.id === type)?.declaration.type.version ?? 1
  // The capsule as read: its logic, ports, bindings and intent over what it held.
  const apply = (target: Object, c: ReadCapsule, had: Object) => {
    if (c.logic === undefined) delete target.logic; else target.logic = c.logic
    setList(target, 'ports', c.ports?.map(p => p.port), had.ports !== undefined)
    if (c.id !== script) setList(target, 'bindings', c.bindings?.map(b => b.binding), had.bindings !== undefined)
    const words = { ...(object(had.text) ? had.text : {}) } as Object
    if (c.intent === undefined) delete words.intent; else words.intent = c.intent
    target.text = words
  }
  const changed = (a: Object, b: Object) => canonical(a) !== canonical(b)
  const nextRevision = (d: Object) => ({ ...d, revision: (d.revision as number) + 1 })
  // The script.
  const script_ = structuredClone(declaration)
  apply(script_, read_.script, declaration)
  if (read_.script.finally) script_.finally = read_.script.finally.id; else delete script_.finally
  setList(script_, 'flow', read_.flow.map(f => f.edge), declaration.flow !== undefined)
  setList(script_, 'wires', read_.wires.map(w => w.wire), declaration.wires !== undefined)
  subLines(read_.script)
  if (changed(script_, declaration)) change.put.push({ capsule: nextRevision(script_), replaces_revision: declaration.revision as number })
  // Its capsules.
  for (const [id, c] of read_.members) {
    change.lines.set(id, c.line)
    subLines(c)
    const had = before.get(id)
    if (had && (had.type as Object).id === c.type) {
      const next = structuredClone(had)
      apply(next, c, had)
      if (changed(next, had)) change.put.push({ capsule: nextRevision(next), replaces_revision: had.revision as number })
      continue
    }
    // A new line, or one whose kind changed (its capsule is put anew at its next revision), makes a capsule of its own.
    if (c.intent === undefined) fail(c.line, 'cas.script_text.error.new_intent')
    const title_key = `${id}.title`, short = id.startsWith(`${script}.`) ? id.slice(script.length + 1) : id
    const made: Object = { schema: 'capsuleer/capsule@1', id, type: { id: c.type, version: typeVersion(c.type) }, revision: had ? (had.revision as number) + 1 : 1,
      owner: { kind: 'person', id: maker.profile }, origin: { made_by: { kind: 'person', id: maker.profile }, created_ms: maker.now },
      home: { capsule: script, host: 'steps' }, text: { title_key, intent: c.intent!, description: maker.describe(c.intent!) } }
    apply(made, c, made)
    change.put.push({ capsule: made, replaces_revision: had ? had.revision as number : null })
    ;(change.text[maker.locale] ??= {})[title_key] = maker.title(short)
  }
  // A capsule whose line was taken away is deleted.
  for (const [id, had] of before) if (!read_.members.has(id)) change.delete.push({ id, revision: had.revision as number })
  return change
}

export const isEmpty = (change: ScriptChange) => !change.put.length && !change.delete.length && !Object.keys(change.text).length

// The line a compiler refusal is about: its capsule's line, or the line of the flow, wire, port or binding its path names.
export function refusalLine(change: ScriptChange, refusal: { capsule?: string; path?: string }): number {
  const capsule = refusal.capsule ?? '', path = refusal.path ?? ''
  const at = (name: string) => { const m = new RegExp(`\\.${name}\\[(\\d+)\\]`).exec(path); return m ? Number(m[1]) : undefined }
  const flow = at('flow'), wire = at('wires'), port = at('ports'), binding = at('bindings')
  if (capsule === change.script) {
    if (flow !== undefined && change.flow[flow] !== undefined) return change.flow[flow]
    if (wire !== undefined && change.wires[wire] !== undefined) return change.wires[wire]
  }
  const sub = change.subLines.get(capsule)
  if (sub && port !== undefined && sub.ports[port] !== undefined) return sub.ports[port]
  if (sub && binding !== undefined && sub.bindings[binding] !== undefined) return sub.bindings[binding]
  // A refusal about no capsule of the script (the world's revision, say) is about no line: 0.
  return change.lines.get(capsule) ?? 0
}
