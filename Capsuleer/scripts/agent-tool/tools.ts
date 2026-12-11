// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149
// The agent tool's operations (REQ-0004, ARC-0003): each reads the running world from the store, builds one complete
// change set made by the caller (the agent, or a person from the app: Options) and sends it through the store's
// apply_change_set, or undoes the caller's last change through undo_change_set. The compiler, inside the store, is the
// only judge: a refused change comes back as its reasons in plain words and nothing is written. This module holds no
// Node code, so the server (server.ts), its test (app/convex/agent-tool.test.ts) and the app (src/map-operations.ts) run
// the same operations against a real store.
//
// Change operations are here. Sight operations (IMP-0004: the tree, positions, screenshots, in sight.ts) and logic
// operations (IMP-0005: presses, wires, opening pages) join OPERATIONS the same way. Since REQ-0007 the agent doesn't
// call them by name: it calls the tool scripts in its Agent's Tools group, and the change handler (capsules.ts) carries
// out each script's effect with the operation of the same name here.
import contracts from '../../capsuleer-schemas/schemas/renderer-contracts.json'
import { SIGHT_OPERATIONS } from './sight.ts'
import { LOGIC_OPERATIONS } from './logic.ts'

/** The store's functions, as app/convex/store.ts declares them; the access key is the transport's business. */
export interface Store {
  query(name: string, args: Record<string, unknown>): Promise<unknown>
  mutation(name: string, args: Record<string, unknown>): Promise<unknown>
}
/** A store function threw: `data` is the store's reason (a compiler report's JSON, or plain words); `shown`, the words the
 * caller already shows a person for it (the app's, src/store.ts), when it has them. */
export class StoreError extends Error {
  data: unknown
  shown?: string
  constructor(data: unknown, shown?: string) { super(typeof data === 'string' ? data : JSON.stringify(data)); this.data = data; this.shown = shown }
}
/** Values a text catalogue entry's {name}s are filled from. */
export type Values = Record<string, string | number>
/** A request the tool turns down, with why in plain words: the agent's own (message), and the text catalogue key and values
 * a caller with words of its own (Options.words) says it with. */
export class Refused extends Error {
  key?: string
  values: Values
  constructor(message: string, key?: string, values: Values = {}) { super(message); this.key = key; this.values = values }
}

// Who a change is made by: the agent tool passes its agent; the app passes the person (its profile, as its own change
// sets are made, app/src/store.ts), so a person's change is listed in History as theirs and undone by their undo.
export interface Options {
  agent?: string; person?: string; now?: () => number
  // The words a person reads (BRN-0124): a text catalogue entry by its key, filled from values. The app passes them
  // (src/map-operations.ts), so a person's History line and an operation's own refusal come from the text catalogue in
  // their locale; without them an operation says its own words, as the agent reads them.
  words?: (key: string, values: Values) => string
  // The world's compiled image (app_image), when the caller has read it already: a tool call reads it once (capsules.ts).
  image?: unknown
}
const LOCALE = 'en-GB'
export interface Maker { kind: 'person' | 'agent'; id: string }
// What a person reads, from the caller's words for key (cas.operation.*), else the agent's own words.
export const say = (options: Options, key: string, values: Values, agent: string) => options.words ? options.words(key, values) : agent
export function makerOf(options: Options): Maker {
  if (options.person !== undefined) return { kind: 'person', id: options.person }
  if (options.agent !== undefined) return { kind: 'agent', id: options.agent }
  throw new Error('An operation needs its maker: options.person or options.agent.')
}

export type Json = Record<string, any>
export interface World {
  revision: number
  capsules: Map<string, Json>
  text: Map<string, string>
  types: Map<string, Json>
  settings: Map<string, Json>
  themes: Map<string, Json>
  // The core catalogue's logic ops by name, as the compiler reads each op's exits (issue 886).
  ops: Map<string, Json>
  // The events the world declares (the core catalogue's and its packages'), by id, so a trigger names one that exists.
  events: Map<string, Json>
}

// The world as the store gives it (client_world): its revision and every document, materialised from its rows.
export async function readWorld(store: Store): Promise<World> {
  const reply = JSON.parse(await store.query('client_world', { profile: null }) as string) as { world_revision: number; documents: [string, string][] }
  const world: World = { revision: reply.world_revision, capsules: new Map(), text: new Map(), types: new Map(), settings: new Map(), themes: new Map(), ops: new Map(), events: new Map() }
  for (const [, source] of reply.documents) {
    const doc = JSON.parse(source)
    if (!doc || typeof doc !== 'object') continue
    if (doc.schema === 'capsuleer/capsule@1') world.capsules.set(doc.id, doc)
    if (doc.schema === 'capsuleer/capsule-type@1') world.types.set(doc.id, doc)
    for (const c of doc.capsules ?? []) world.capsules.set(c.id, c)
    for (const t of doc.types ?? []) world.types.set(t.id, t)
    if (doc.schema === 'capsuleer/core@1') for (const op of doc.ops ?? []) world.ops.set(op.name, op)
    if (doc.schema === 'capsuleer/core@1' || doc.schema === 'capsuleer/package@1') for (const e of doc.events ?? []) world.events.set(e.id, e)
    if (doc.schema === 'capsuleer/text@1' && doc.locale === LOCALE) for (const [k, v] of Object.entries(doc.entries ?? {})) world.text.set(k, v as string)
    if (doc.schema === 'capsuleer/package@1') for (const [k, v] of Object.entries(doc.text ?? {})) world.text.set(k, v as string)
    if (doc.schema === 'capsuleer/setting-catalogue@1') for (const s of doc.settings ?? []) world.settings.set(s.id, s)
    // A theme saved at a newer version comes later in the world's documents, so the last one read is the held one.
    if (doc.schema === 'capsuleer/theme@1' && (world.themes.get(doc.id)?.version ?? 0) <= doc.version) world.themes.set(doc.id, doc)
  }
  return world
}

// The compiler's report, or the store's own words, as plain sentences.
export function reasonWords(data: unknown): string {
  let report: any = data
  if (typeof data === 'string') { try { report = JSON.parse(data) } catch { return data } }
  const refusals = Array.isArray(report?.refusals) ? report.refusals : null
  if (!refusals?.length) return typeof data === 'string' ? data : JSON.stringify(data)
  return refusals.map((r: Json) => `${r.capsule ? `${r.capsule}: ` : ''}${r.message}${r.fix ? ` (${r.fix})` : ''}`).join('\n')
}

const drawable = (type: Json | undefined) => typeof type?.renderer === 'string'
// A capsule's title for a change's intent in History: its id when it has none, cut short when it is a sentence.
export const titleOf = (world: World, c: Json) => {
  const title = world.text.get(c.text?.title_key) ?? c.id
  return title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title
}
// A type's name as the world's text catalogue gives it (type.group: Group), else its id.
export const typeName = (world: World, id: string) => world.text.get(world.types.get(id)?.label_key) ?? id
// A setting's label as the world's text catalogue gives it (Map position), else its id.
const settingName = (world: World, id: string) => world.text.get(world.settings.get(id)?.label_key) ?? id
export function capsule(world: World, id: unknown): Json {
  const found = typeof id === 'string' && world.capsules.get(id)
  if (!found) throw new Refused(`There is no capsule ${JSON.stringify(id)} in this world.`, 'cas.operation.refused.no_capsule', { capsule: String(id) })
  return found
}
// Whether a type's policy turns a setting on, off or locks it: the setting's own entry, then its group's, then '*'.
function policy(type: Json, setting: Json): string {
  const p = type.policy ?? {}
  return p[setting.id] ?? p[`group:${setting.group}`] ?? p['*'] ?? 'on'
}
// The host of `parent` that takes a capsule of type `typeId`: the one named, or its first host that accepts it.
function hostFor(world: World, parent: Json, typeId: string, named?: unknown): string {
  const hosts: Json[] = world.types.get(parent.type?.id)?.hosts ?? []
  const takes = (h: Json) => (h.accepts ?? []).includes('*') || (h.accepts ?? []).includes(typeId)
  const host = named === undefined ? hosts.find(takes) : hosts.find(h => h.name === named)
  const values = { capsule: titleOf(world, parent), type: typeName(world, typeId) }
  if (!host) {
    const names = hosts.map(h => h.name)
    if (named === undefined) throw new Refused(`${parent.id} (a ${parent.type?.id}) has no host that holds a ${typeId}${names.length ? `; its hosts are ${names.join(', ')}` : '; it holds no capsules'}.`,
      'cas.operation.refused.no_host_for', values)
    throw new Refused(`${parent.id} has no host ${JSON.stringify(named)}${names.length ? `; its hosts are ${names.join(', ')}` : ''}.`,
      'cas.operation.refused.no_host', { ...values, host: String(named) })
  }
  if (!takes(host)) throw new Refused(`${parent.id}'s host ${host.name} doesn't hold a ${typeId}; it takes ${host.accepts.join(', ')}.`,
    'cas.operation.refused.host_refuses', { ...values, host: host.name })
  return host.name
}
// A new capsule id from its name, under the parent's first segment, not yet taken.
function newId(world: World, parent: Json, name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'capsule'
  const base = `${parent.id.split('.')[0]}.${/^[a-z]/.test(slug) ? slug : `c-${slug}`}`
  let id = base
  for (let n = 2; world.capsules.has(id); n++) id = `${base}-${n}`
  return id
}
// A text key for `capsule` not used by anything else: `<id>.<part>`, numbered if taken.
export function newKey(world: World, id: string, part: string): string {
  let key = `${id}.${part}`
  for (let n = 2; world.text.has(key); n++) key = `${id}.${part}-${n}`
  return key
}
// Whether any capsule but `id` uses text `key`.
const shared = (world: World, key: string, id: string) =>
  [...world.capsules.values()].some(c => c.id !== id && Object.values(c.text ?? {}).includes(key))
// Text of at least min characters; field names the argument for a person when what is a phrase.
export const text = (s: unknown, what: string, min = 1, field = what) => {
  if (typeof s !== 'string' || s.trim().length < min) throw new Refused(`${what} must be text of at least ${min} characters.`,
    min > 1 ? 'cas.operation.refused.too_short' : 'cas.operation.refused.empty', { field, min })
  return s.trim()
}

export interface Change { put?: Json[]; delete?: Json[]; text?: Record<string, string>; themes?: Json[] }
// One complete change set made by the caller (the agent or a person) at the world's revision, sent through
// apply_change_set. A refusal is the compiler's reasons in words; nothing is written.
export async function send(store: Store, world: World, options: Options, op: string, intent: string, change: Change) {
  const made_by = makerOf(options)
  const set = {
    schema: 'capsuleer/change-set@1', id: `${made_by.kind}.${op}`, made_by, intent,
    base_world_revision: world.revision, check_only: false, put: change.put ?? [], delete: change.delete ?? [],
    text: change.text && Object.keys(change.text).length ? { [LOCALE]: change.text } : {},
    ...(change.themes?.length ? { themes: change.themes } : {}),
  }
  try {
    await store.mutation('apply_change_set', { name: set.id, change_set: JSON.stringify(set) })
  } catch (error) {
    if (error instanceof StoreError) throw new Refused(`The store refused this change; nothing was written.\n${reasonWords(error.data)}`,
      'cas.operation.refused.store', { reason: error.shown ?? reasonWords(error.data) })
    throw error
  }
  return { revision: world.revision + 1, intent }
}
// The capsule at its next revision, as a put replacing the stored one.
export const reput = (c: Json, edit: (next: Json) => void) => {
  const next = structuredClone(c)
  next.revision = c.revision + 1
  edit(next)
  return { capsule: next, replaces_revision: c.revision }
}

async function create(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const type = world.types.get(a.type)
  if (!drawable(type)) throw new Refused(`${JSON.stringify(a.type)} isn't a drawable type in this world; list_types names them.`,
    'cas.operation.refused.not_a_type', { type: String(a.type) })
  const parent = capsule(world, a.parent)
  const name = text(a.name, 'name')
  const host = hostFor(world, parent, type!.id, a.host)
  const id = a.id === undefined ? newId(world, parent, name) : text(a.id, 'id')
  if (world.capsules.has(id)) throw new Refused(`A capsule ${id} already exists.`, 'cas.operation.refused.exists', { capsule: id })
  const titleKey = newKey(world, id, 'title')
  const made = makerOf(options)
  const body: Json = {
    schema: 'capsuleer/capsule@1', id, type: { id: type!.id, version: type!.version }, revision: 1, owner: made,
    origin: { made_by: made, created_ms: (options.now ?? Date.now)() },
    text: { title_key: titleKey, intent: text(a.intent, 'intent', 10), description: text(a.description, 'description', 20) },
    home: { capsule: parent.id, host },
  }
  // Catalogue settings go in its values; content.props.<name> entries are its renderer's inputs, as set_setting takes
  // them, so props that only make sense together (a choice input's kind and its choices) start in one change (FAIL-0114).
  const values: Json = {}, props: Json = {}
  for (const [setting, value] of Object.entries((a.settings ?? {}) as Json)) {
    if (setting.startsWith('content.props.')) props[setting.slice('content.props.'.length)] = value; else values[setting] = value
  }
  if (Object.keys(values).length) body.values = values
  if (Object.keys(props).length) body.content = { props }
  // A member of the parent's family standing for a page: a tab so made is a navigation entry, choosing that page when
  // pressed and drawn as chosen while it shows (src/frame.tsx pageTab), as CAS's own navigation is made.
  if (a.stands_for !== undefined) {
    const page = capsule(world, a.stands_for)
    if (world.types.get(page.type?.id)?.renderer !== 'page') throw new Refused(`${page.id} isn't a page, so nothing can stand for it as a navigation entry.`,
      'cas.operation.refused.not_a_page', { capsule: titleOf(world, page) })
    body.family = { of: parent.id, binding: { kind: 'record', key: page.id } }
  }
  const done = await send(store, world, options, 'create', say(options, 'cas.operation.intent.create',
    { type: typeName(world, type!.id), name, parent: titleOf(world, parent) }, `Create ${type!.id} "${name}" in ${titleOf(world, parent)}`),
    { put: [{ capsule: body, replaces_revision: null }], text: { [titleKey]: name } })
  return { ...done, capsule: id, host }
}

// A text part of a capsule (title, help or purpose) set to `value`: its own key changed in place, or a key of its own
// made and the capsule put with it when the key is shared or missing.
function textChange(world: World, c: Json, part: 'title' | 'help' | 'purpose', value: string): Change {
  const field = `${part}_key`
  const key = c.text?.[field]
  if (key && !shared(world, key, c.id)) return { text: { [key]: value } }
  const fresh = newKey(world, c.id, part)
  return { put: [reput(c, next => { next.text = { ...next.text, [field]: fresh } })], text: { [fresh]: value } }
}

async function rename(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  const name = text(a.name, 'name')
  const done = await send(store, world, options, 'rename', `Rename ${titleOf(world, c)} to "${name}"`, textChange(world, c, 'title', name))
  return { ...done, capsule: c.id }
}

async function move(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  const into = capsule(world, a.into)
  const host = hostFor(world, into, c.type.id, a.host)
  const done = await send(store, world, options, 'move', say(options, 'cas.operation.intent.move', { capsule: titleOf(world, c), into: titleOf(world, into) },
    `Move ${titleOf(world, c)} into ${titleOf(world, into)}`),
    { put: [reput(c, next => { next.home = { capsule: into.id, host } })] })
  return { ...done, capsule: c.id, host }
}

const TEXT_PARTS: Record<string, 'title' | 'help' | 'purpose'> = { 'text.title': 'title', 'text.help': 'help', 'text.purpose': 'purpose' }
async function setSetting(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  const setting = text(a.setting, 'setting')
  const what = `${setting} of ${titleOf(world, c)}`
  let change: Change
  if (setting in TEXT_PARTS) {
    change = textChange(world, c, TEXT_PARTS[setting], text(a.value, setting))
  } else if (setting === 'text.intent' || setting === 'text.description') {
    // The maker's own words for why it exists and what it does, kept on the capsule itself (not in the text table).
    const field = setting.slice('text.'.length), value = text(a.value, setting, field === 'intent' ? 10 : 20)
    change = { put: [reput(c, next => { next.text = { ...next.text, [field]: value } })] }
  } else if (setting === 'type') {
    // Its type: a drawable type the world holds, at the version it holds. A child in a host the new type hasn't got
    // moves, in the same change, to the new type's first host that takes it (a panel's children to a page's main); the
    // compiler checks they fit.
    const type = world.types.get(a.value)
    if (!drawable(type)) throw new Refused(`${JSON.stringify(a.value)} isn't a drawable type in this world; list_types names them.`,
      'cas.operation.refused.not_a_type', { type: String(a.value) })
    const hosts: Json[] = type!.hosts ?? []
    const moved = [...world.capsules.values()].filter(child => child.home?.capsule === c.id && !hosts.some(h => h.name === child.home.host))
      .map(child => {
        const host = hosts.find(h => (h.accepts ?? []).includes('*') || (h.accepts ?? []).includes(child.type?.id))
        return host ? reput(child, next => { next.home = { capsule: c.id, host: host.name } }) : undefined
      }).filter(Boolean) as Json[]
    change = { put: [reput(c, next => { next.type = { id: type!.id, version: type!.version } }), ...moved] }
  } else if (setting === 'content.props' || setting.startsWith('content.props.')) {
    // One prop by name, or (FAIL-0122) several at once as an object, each null taking that prop away: props the renderer
    // checks together, such as an input's kind and its choices, change in one checked change, as neither alone passes.
    const given: Record<string, unknown> = setting === 'content.props' ? (() => {
      if (!a.value || typeof a.value !== 'object' || Array.isArray(a.value) || !Object.keys(a.value).length)
        throw new Refused('content.props takes an object of props by name, such as {"kind": "choice", "choices": [...]}; null takes one away.',
          'cas.operation.refused.props_object')
      return a.value as Record<string, unknown>
    })() : { [setting.slice('content.props.'.length)]: a.value }
    change = { put: [reput(c, next => {
      const props = { ...(next.content?.props ?? {}) }
      for (const [prop, value] of Object.entries(given)) if (value === null) delete props[prop]; else props[prop] = value
      next.content = { ...(next.content ?? {}), props }
      if (!Object.keys(props).length) delete next.content.props
      if (!Object.keys(next.content).length) delete next.content
    })] }
  } else {
    if (!world.settings.has(setting)) {
      throw new Refused(`${setting} isn't a setting in this world's catalogue, nor text.title, text.help, text.purpose, text.intent, text.description, content.props.<name> or content.props; list_types with a type names its settings.`,
        'cas.operation.refused.no_setting', { setting })
    }
    if (!('value' in a)) throw new Refused('value is required: the setting\'s new value, or null to go back to its default.',
      'cas.operation.refused.no_value', { setting: settingName(world, setting) })
    change = { put: [reput(c, next => {
      const values = { ...(next.values ?? {}) }
      if (a.value === null) delete values[setting]; else values[setting] = a.value
      if (Object.keys(values).length) next.values = values; else delete next.values
    })] }
  }
  const named = { setting: settingName(world, setting), capsule: titleOf(world, c), value: JSON.stringify(a.value) }
  const verb = a.value === null ? say(options, 'cas.operation.intent.reset', named, `Reset ${what} to its default`)
    : say(options, 'cas.operation.intent.set', named, `Set ${what} to ${JSON.stringify(a.value)}`)
  const done = await send(store, world, options, 'set_setting', verb, change)
  return { ...done, capsule: c.id }
}

// The settings by which a link (a text capsule drawn as a curve on the map) names the two capsules it joins.
export const LINK_ENDS = ['structure.link_from', 'structure.link_to']
async function remove(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  // A script's step or rule, or a program's rule, is joined to the rest by its holder's wires and running order, which a
  // delete of the capsule alone leaves naming it (refused, R_DELETE_USED): remove_logic takes it with those lines and the
  // constants it owns, and passes the running order on.
  const holder = world.capsules.get(c.home?.capsule)
  if (['step', 'rule'].includes(c.type?.id) && (holder?.logic?.op?.name === 'script' || holder?.type?.id === 'program')) {
    const { removed, ...done } = await OPERATIONS.remove_logic(store, options, { capsule: c.id }) as Json
    return { ...done, deleted: removed }
  }
  // The capsule and everything homed inside it, deepest first, since nothing may be left in a host that is gone.
  const walk = (id: string, into: Json[]) => {
    for (const child of world.capsules.values()) if (child.home?.capsule === id) walk(child.id, into)
    into.push(world.capsules.get(id)!)
    return into
  }
  const gone = walk(c.id, [])
  const inside = gone.length - 1
  // Every link naming a capsule that goes (its structure.link_from or structure.link_to) goes with it, in the same
  // change, with anything it holds, since a link to nothing is refused (ARC-0005 point 2); so does a link naming such
  // a link.
  const ids = new Set(gone.map(g => g.id))
  const links: Json[] = []
  for (let more = true; more;) {
    more = false
    for (const link of world.capsules.values()) {
      if (ids.has(link.id) || !LINK_ENDS.some(end => ids.has(link.values?.[end]))) continue
      links.push(link)
      const held = walk(link.id, [])
      gone.unshift(...held)
      for (const g of held) ids.add(g.id)
      more = true
    }
  }
  const linked = links.length ? `${inside ? ',' : ''} and the ${links.length} link${links.length > 1 ? 's' : ''} to ${inside ? 'them' : 'it'}` : ''
  // A person's words come in parts, each for one or many: what was inside it and the links (cas.operation.intent.delete.*).
  const part = (what: string, count: number, them = '') =>
    count && options.words ? options.words(`cas.operation.intent.delete.${what}.${count > 1 ? 'many' : 'one'}${them}`, { count }) : ''
  const intent = say(options, 'cas.operation.intent.delete', { capsule: titleOf(world, c), inside: part('inside', inside),
    links: part('links', links.length, inside ? '.them' : '') },
  `Delete ${titleOf(world, c)}${inside ? ` and the ${inside} capsule${inside > 1 ? 's' : ''} inside it` : ''}${linked}`)
  const done = await send(store, world, options, 'delete', intent,
    { delete: gone.map(g => ({ id: g.id, revision: g.revision })) })
  return { ...done, deleted: gone.map(g => g.id) }
}

// A text entry of a capsule's own, <capsule>.<name>, for what its content props name by key: a table's or chart's column
// labels (label_keys), a chip's choices, a format rule's template. Changed in place when it is already there.
async function setText(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  const name = text(a.name, 'name')
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(name)) throw new Refused('name is lower-case words joined by _ or ., such as label.note.')
  const key = `${c.id}.${name}`
  const value = text(a.value, 'value')
  const done = await send(store, world, options, 'set_text', `${world.text.has(key) ? 'Change' : 'Add'} text ${key} of ${titleOf(world, c)}`, { text: { [key]: value } })
  return { ...done, key }
}

// A theme of the agent's own: every token the world's light theme has, of the same kinds, some taken from the theme
// it is based on when it names one; saved at the next version when the world already holds it. The store refuses an
// id CAS ships, and the compiler checks contrast. Set appearance.theme on an app to its id to use it.
async function addTheme(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const id = text(a.id, 'id')
  const label = text(a.label, 'label')
  if (!a.tokens || typeof a.tokens !== 'object') throw new Refused('tokens is a map of token name to {"kind", "value"}, such as {"accent": {"kind": "colour", "value": "#2f6b4f"}}.')
  const held = world.themes.get(id)
  const theme: Json = { schema: 'capsuleer/theme@1', id, version: (held?.version ?? 0) + 1, label_key: held?.label_key ?? `theme.${id}`,
    ...(a.colour_scheme !== undefined ? { colour_scheme: a.colour_scheme } : {}), ...(a.based_on !== undefined ? { based_on: a.based_on } : {}), tokens: a.tokens }
  const done = await send(store, world, options, 'add_theme', `${held ? 'Change' : 'Add'} theme "${label}"`, { themes: [theme], text: { [theme.label_key]: label } })
  return { ...done, theme: id, version: theme.version }
}

interface Entry { revision: number; name: string; made_by: { kind: string; id: string }; intent: string }
async function undo(store: Store, options: Options) {
  const maker = makerOf(options)
  const entries = await store.query('history', { limit: 1000, person: null }) as Entry[]
  const own = entries.filter(e => e.made_by.kind === maker.kind && e.made_by.id === maker.id)
  // Undone already: each revision one of the maker's undos names. Repeated undos walk back through its changes.
  const undone = new Set(own.map(e => /^undo\.(\d+)$/.exec(e.name)?.[1]).filter(Boolean).map(Number))
  const last = own.find(e => !/^undo\.\d+$/.test(e.name) && !undone.has(e.revision))
  if (!last) throw new Refused(`${maker.id} has no change of its own left to undo in this world.`, 'cas.operation.refused.nothing_to_undo', { maker: maker.id })
  try {
    // A person's undo is the store's own (app/src/store.ts undoChangeSet); an agent's says it is the agent's.
    await store.mutation('undo_change_set', { revision: last.revision, profile: maker.id, ...(maker.kind === 'agent' ? { maker: 'agent' } : {}) })
  } catch (error) {
    if (error instanceof StoreError) throw new Refused(`The store refused to undo revision ${last.revision} (${last.intent}); nothing was written.\n${reasonWords(error.data)}`,
      'cas.operation.refused.undo', { revision: last.revision, intent: last.intent, reason: error.shown ?? reasonWords(error.data) })
    throw error
  }
  return { undid: last.revision, intent: last.intent }
}

async function listTypes(store: Store, _options: Options, a: Json) {
  const world = await readWorld(store)
  const types = [...world.types.values()].filter(drawable)
  if (a.type === undefined) {
    return { types: types.map(t => ({ type: t.id, purpose: t.purpose, hosts: (t.hosts ?? []).map((h: Json) => ({ name: h.name, accepts: h.accepts, arrangement: h.arrangement })),
      parts: (t.parts ?? []).map((p: Json) => p.name) })), note: 'Call list_types with a type for the settings it takes.' }
  }
  const t = world.types.get(a.type)
  if (!drawable(t)) throw new Refused(`${JSON.stringify(a.type)} isn't a drawable type in this world.`)
  const settings = [...world.settings.values()].map(s => ({ s, p: policy(t!, s) })).filter(({ p }) => p !== 'off')
  // Its renderer's inputs (renderer-contracts.json), each set as content.props.<name>: without them the agent found a
  // table's tones, label_keys and value_keys only by guessing a name and reading the refusal (FAIL-0164).
  const contract = (contracts.const.renderers as Record<string, Json>)[t!.renderer]
  const props = Object.entries((contract?.props ?? {}) as Record<string, Json>).map(([name, p]) => ({ name, purpose: p.purpose,
    value_type: p.value_type, ...(p.required ? { required: true } : { default: p.default }) }))
  return {
    type: t!.id, version: t!.version, purpose: t!.purpose, defaults: t!.defaults ?? {},
    hosts: t!.hosts ?? [], parts: (t!.parts ?? []).map((p: Json) => p.name),
    // Each setting in the catalogue's own words (the label and help people see in Settings), so it can be chosen by meaning.
    settings: settings.map(({ s, p }) => ({ id: s.id, label: world.text.get(s.label_key), help: world.text.get(s.help_key),
      value_type: s.value_type, default: s.default, ...(p === 'locked' ? { locked: true } : {}) })),
    text: ['text.title', 'text.help', 'text.purpose', 'text.intent', 'text.description'], content: 'content.props.<name>: an input for the type\'s renderer, one of props; content.props: several at once, as an object',
    props,
  }
}

/** What an operation does with the store, the agent's options and its arguments, giving back what it did. */
export type Operation = (store: Store, options: Options, args: Json) => Promise<unknown>
/**
 * The change handler's operations (core 29, BRN-0152), by the effect action each carries out: a tool script's effect step
 * names one, and capsules.ts runs it here with the step's inputs as its arguments. What each tool is called, says and
 * takes comes from its script in the Agent's Tools group, not from here.
 */
export const OPERATIONS: Record<string, Operation> = {
  create, rename, move, set_setting: setSetting, delete: remove, undo: (store, options) => undo(store, options), list_types: listTypes,
  set_text: setText, add_theme: addTheme, ...SIGHT_OPERATIONS, ...LOGIC_OPERATIONS,
}

/** Runs one operation straight from its arguments, as the change handler runs it for a tool script's effect: its result as
 * JSON text, or the reason it was refused (isError). */
export async function callOperation(store: Store, options: Options, action: string, args: Json = {}) {
  try {
    if (!Object.hasOwn(OPERATIONS, action)) throw new Refused(`There is no operation ${action}; the operations are ${Object.keys(OPERATIONS).join(', ')}.`,
      'cas.operation.refused.no_operation', { operation: action })
    return { content: [{ type: 'text', text: JSON.stringify(await OPERATIONS[action](store, options, args ?? {}), null, 1) }] }
  } catch (error) {
    // A refusal in the caller's words when it has them and the refusal has a key, else the agent's.
    if (error instanceof Refused) return { content: [{ type: 'text', text: options.words && error.key ? options.words(error.key, error.values) : error.message }], isError: true }
    throw error
  }
}
