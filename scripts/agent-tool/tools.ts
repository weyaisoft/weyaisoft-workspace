// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149
// The agent tool's operations (REQ-0004, ARC-0003): each reads the running world from the store, builds one complete
// change set made by the agent and sends it through the store's apply_change_set, or undoes the agent's last change
// through undo_change_set. The compiler, inside the store, is the only judge: a refused change comes back as its
// reasons in plain words and nothing is written. This module holds no Node code, so the server (server.ts) and its
// test (app/convex/agent-tool.test.ts) run the same operations against a real store.
//
// Change operations are here. Sight operations (IMP-0004: the tree, positions, screenshots, in sight.ts) and logic
// operations (IMP-0005: presses, wires, opening pages) join TOOLS the same way: a definition with its input schema and
// a handler.
import { SIGHT_TOOLS } from './sight.ts'
import { LOGIC_TOOLS } from './logic.ts'

/** The store's functions, as app/convex/store.ts declares them; the access key is the transport's business. */
export interface Store {
  query(name: string, args: Record<string, unknown>): Promise<unknown>
  mutation(name: string, args: Record<string, unknown>): Promise<unknown>
}
/** A store function threw: `data` is the store's reason (a compiler report's JSON, or plain words). */
export class StoreError extends Error {
  data: unknown
  constructor(data: unknown) { super(typeof data === 'string' ? data : JSON.stringify(data)); this.data = data }
}
/** A request the tool turns down before anything reaches the store, with why in plain words. */
export class Refused extends Error {}

export interface Options { agent: string; now?: () => number }
const LOCALE = 'en-GB'

export type Json = Record<string, any>
export interface World {
  revision: number
  capsules: Map<string, Json>
  text: Map<string, string>
  types: Map<string, Json>
  settings: Map<string, Json>
  themes: Map<string, Json>
}

// The world as the store gives it (client_world): its revision and every document, materialised from its rows.
export async function readWorld(store: Store): Promise<World> {
  const reply = JSON.parse(await store.query('client_world', { profile: null }) as string) as { world_revision: number; documents: [string, string][] }
  const world: World = { revision: reply.world_revision, capsules: new Map(), text: new Map(), types: new Map(), settings: new Map(), themes: new Map() }
  for (const [, source] of reply.documents) {
    const doc = JSON.parse(source)
    if (!doc || typeof doc !== 'object') continue
    if (doc.schema === 'capsuleer/capsule@1') world.capsules.set(doc.id, doc)
    if (doc.schema === 'capsuleer/capsule-type@1') world.types.set(doc.id, doc)
    for (const c of doc.capsules ?? []) world.capsules.set(c.id, c)
    for (const t of doc.types ?? []) world.types.set(t.id, t)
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
export function capsule(world: World, id: unknown): Json {
  const found = typeof id === 'string' && world.capsules.get(id)
  if (!found) throw new Refused(`There is no capsule ${JSON.stringify(id)} in this world.`)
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
  if (!host) {
    const names = hosts.map(h => h.name)
    throw new Refused(named === undefined
      ? `${parent.id} (a ${parent.type?.id}) has no host that holds a ${typeId}${names.length ? `; its hosts are ${names.join(', ')}` : '; it holds no capsules'}.`
      : `${parent.id} has no host ${JSON.stringify(named)}${names.length ? `; its hosts are ${names.join(', ')}` : ''}.`)
  }
  if (!takes(host)) throw new Refused(`${parent.id}'s host ${host.name} doesn't hold a ${typeId}; it takes ${host.accepts.join(', ')}.`)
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
export const text = (s: unknown, what: string, min = 1) => {
  if (typeof s !== 'string' || s.trim().length < min) throw new Refused(`${what} must be text of at least ${min} characters.`)
  return s.trim()
}

export interface Change { put?: Json[]; delete?: Json[]; text?: Record<string, string>; themes?: Json[] }
// One complete change set made by the agent at the world's revision, sent through apply_change_set. A refusal is the
// compiler's reasons in words; nothing is written.
export async function send(store: Store, world: World, options: Options, op: string, intent: string, change: Change) {
  const set = {
    schema: 'capsuleer/change-set@1', id: `agent.${op}`, made_by: { kind: 'agent', id: options.agent }, intent,
    base_world_revision: world.revision, check_only: false, put: change.put ?? [], delete: change.delete ?? [],
    text: change.text && Object.keys(change.text).length ? { [LOCALE]: change.text } : {},
    ...(change.themes?.length ? { themes: change.themes } : {}),
  }
  try {
    await store.mutation('apply_change_set', { name: `agent.${op}`, change_set: JSON.stringify(set) })
  } catch (error) {
    if (error instanceof StoreError) throw new Refused(`The store refused this change; nothing was written.\n${reasonWords(error.data)}`)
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
  if (!drawable(type)) throw new Refused(`${JSON.stringify(a.type)} isn't a drawable type in this world; list_types names them.`)
  const parent = capsule(world, a.parent)
  const name = text(a.name, 'name')
  const host = hostFor(world, parent, type!.id, a.host)
  const id = a.id === undefined ? newId(world, parent, name) : text(a.id, 'id')
  if (world.capsules.has(id)) throw new Refused(`A capsule ${id} already exists.`)
  const titleKey = newKey(world, id, 'title')
  const made = { kind: 'agent', id: options.agent }
  const body: Json = {
    schema: 'capsuleer/capsule@1', id, type: { id: type!.id, version: type!.version }, revision: 1, owner: made,
    origin: { made_by: made, created_ms: (options.now ?? Date.now)() },
    text: { title_key: titleKey, intent: text(a.intent, 'intent', 10), description: text(a.description, 'description', 20) },
    home: { capsule: parent.id, host },
  }
  if (a.settings && Object.keys(a.settings).length) body.values = a.settings
  // A member of the parent's family standing for a page: a tab so made is a navigation entry, choosing that page when
  // pressed and drawn as chosen while it shows (src/frame.tsx pageTab), as CAS's own navigation is made.
  if (a.stands_for !== undefined) {
    const page = capsule(world, a.stands_for)
    if (world.types.get(page.type?.id)?.renderer !== 'page') throw new Refused(`${page.id} isn't a page, so nothing can stand for it as a navigation entry.`)
    body.family = { of: parent.id, binding: { kind: 'record', key: page.id } }
  }
  const done = await send(store, world, options, 'create', `Create ${type!.id} "${name}" in ${titleOf(world, parent)}`,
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
  const done = await send(store, world, options, 'move', `Move ${titleOf(world, c)} into ${titleOf(world, into)}`,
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
    if (!drawable(type)) throw new Refused(`${JSON.stringify(a.value)} isn't a drawable type in this world; list_types names them.`)
    const hosts: Json[] = type!.hosts ?? []
    const moved = [...world.capsules.values()].filter(child => child.home?.capsule === c.id && !hosts.some(h => h.name === child.home.host))
      .map(child => {
        const host = hosts.find(h => (h.accepts ?? []).includes('*') || (h.accepts ?? []).includes(child.type?.id))
        return host ? reput(child, next => { next.home = { capsule: c.id, host: host.name } }) : undefined
      }).filter(Boolean) as Json[]
    change = { put: [reput(c, next => { next.type = { id: type!.id, version: type!.version } }), ...moved] }
  } else if (setting.startsWith('content.props.')) {
    const prop = setting.slice('content.props.'.length)
    change = { put: [reput(c, next => {
      const props = { ...(next.content?.props ?? {}) }
      if (a.value === null) delete props[prop]; else props[prop] = a.value
      next.content = { ...(next.content ?? {}), props }
      if (!Object.keys(props).length) delete next.content.props
      if (!Object.keys(next.content).length) delete next.content
    })] }
  } else {
    if (!world.settings.has(setting)) {
      throw new Refused(`${setting} isn't a setting in this world's catalogue, nor text.title, text.help, text.purpose, text.intent, text.description or content.props.<name>; list_types with a type names its settings.`)
    }
    if (!('value' in a)) throw new Refused('value is required: the setting\'s new value, or null to go back to its default.')
    change = { put: [reput(c, next => {
      const values = { ...(next.values ?? {}) }
      if (a.value === null) delete values[setting]; else values[setting] = a.value
      if (Object.keys(values).length) next.values = values; else delete next.values
    })] }
  }
  const verb = a.value === null ? `Reset ${what} to its default` : `Set ${what} to ${JSON.stringify(a.value)}`
  const done = await send(store, world, options, 'set_setting', verb, change)
  return { ...done, capsule: c.id }
}

async function remove(store: Store, options: Options, a: Json) {
  const world = await readWorld(store)
  const c = capsule(world, a.capsule)
  // The capsule and everything homed inside it, deepest first, since nothing may be left in a host that is gone.
  const gone: Json[] = []
  const walk = (id: string) => {
    for (const child of world.capsules.values()) if (child.home?.capsule === id) walk(child.id)
    gone.push(world.capsules.get(id)!)
  }
  walk(c.id)
  const done = await send(store, world, options, 'delete', `Delete ${titleOf(world, c)}${gone.length > 1 ? ` and the ${gone.length - 1} capsule${gone.length > 2 ? 's' : ''} inside it` : ''}`,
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
  const entries = await store.query('history', { limit: 1000, person: null }) as Entry[]
  const own = entries.filter(e => e.made_by.kind === 'agent' && e.made_by.id === options.agent)
  // Undone already: each revision one of the agent's undos names. Repeated undos walk back through its changes.
  const undone = new Set(own.map(e => /^undo\.(\d+)$/.exec(e.name)?.[1]).filter(Boolean).map(Number))
  const last = own.find(e => !/^undo\.\d+$/.test(e.name) && !undone.has(e.revision))
  if (!last) throw new Refused(`${options.agent} has no change of its own left to undo in this world.`)
  try {
    await store.mutation('undo_change_set', { revision: last.revision, profile: options.agent, maker: 'agent' })
  } catch (error) {
    if (error instanceof StoreError) throw new Refused(`The store refused to undo revision ${last.revision} (${last.intent}); nothing was written.\n${reasonWords(error.data)}`)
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
  return {
    type: t!.id, version: t!.version, purpose: t!.purpose, defaults: t!.defaults ?? {},
    hosts: t!.hosts ?? [], parts: (t!.parts ?? []).map((p: Json) => p.name),
    // Each setting in the catalogue's own words (the label and help people see in Settings), so it can be chosen by meaning.
    settings: settings.map(({ s, p }) => ({ id: s.id, label: world.text.get(s.label_key), help: world.text.get(s.help_key),
      value_type: s.value_type, default: s.default, ...(p === 'locked' ? { locked: true } : {}) })),
    text: ['text.title', 'text.help', 'text.purpose', 'text.intent', 'text.description'], content: 'content.props.<name>: an input for the type\'s renderer',
  }
}

const id = { type: 'string', description: 'A capsule id, such as blank.first.' }
/** The tools the server offers, each with its MCP input schema and handler. */
export const TOOLS: { name: string; description: string; inputSchema: Json; run: (store: Store, options: Options, args: Json) => Promise<unknown> }[] = [
  { name: 'create', run: create,
    description: 'Create a capsule of a drawable type inside a parent capsule, with a name, in one checked change made by the agent. Returns the new capsule\'s id. Capsules beside each other are drawn in placement.order, lowest first, then by id. A page is shown one at a time: of all the pages in an app, the first in that order shows until a script\'s open step opens another, while the capsules beside the pages (a banner, say) stay on screen; to have a content area swap for pages, make it a page too (set_setting type page) and order it first. History is a capsule too (type history): it lists every change, newest first, with who made it.',
    inputSchema: { type: 'object', required: ['type', 'parent', 'name', 'intent', 'description'], properties: {
      type: { type: 'string', description: 'A drawable type id (list_types names them), such as panel, group, bar, text or control.' },
      parent: id, name: { type: 'string', description: 'Its title, as people see it.' },
      intent: { type: 'string', description: 'One line, 10 to 160 characters: why it exists.' },
      description: { type: 'string', description: '20 to 1000 characters: what it does and how it behaves.' },
      host: { type: 'string', description: 'Which of the parent\'s hosts holds it (default: the first that accepts its type).' },
      settings: { type: 'object', description: 'Catalogue settings it starts with, by id, such as {"layout.weight": 2}.' },
      stands_for: { type: 'string', description: 'A page it stands for, making it a navigation entry of its parent (a tab in a bar, say): pressing it shows that page, and it is drawn as chosen while the page shows.' },
      id: { type: 'string', description: 'Its id (default: made from the parent\'s first segment and the name).' } } } },
  { name: 'rename', run: rename, description: 'Rename a capsule: change its title text.',
    inputSchema: { type: 'object', required: ['capsule', 'name'], properties: { capsule: id, name: { type: 'string' } } } },
  { name: 'move', run: move, description: 'Move a capsule into another capsule (its home becomes that capsule\'s host).',
    inputSchema: { type: 'object', required: ['capsule', 'into'], properties: { capsule: id, into: id,
      host: { type: 'string', description: 'Which host of the target holds it (default: the first that accepts its type).' } } } },
  { name: 'set_setting', run: setSetting,
    description: 'Set one setting on a capsule as a world change: any catalogue setting (layout.width, layout.height, layout.weight, layout.columns, layout.place_contents, layout.edge, placement.shown, design.parts, appearance.*, ...), text.title, text.help or text.purpose, text.intent or text.description (why it exists and what it does, in the words of its maker), content.props.<name>, or type (a drawable type id, to make it, say, a panel that holds capsules). placement.order says where a capsule sits among the ones beside it, lowest first. list_types with a type says what each setting does. A value of null goes back to the default.',
    inputSchema: { type: 'object', required: ['capsule', 'setting', 'value'], properties: { capsule: id,
      setting: { type: 'string' }, value: { description: 'The new value, of the setting\'s value type; null for its default.' } } } },
  { name: 'delete', run: remove, description: 'Delete a capsule and every capsule inside it.',
    inputSchema: { type: 'object', required: ['capsule'], properties: { capsule: id } } },
  { name: 'undo', run: (store, options) => undo(store, options),
    description: 'Undo the agent\'s last change that is not yet undone, as a new change in History. Repeat to step further back.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'list_types', run: listTypes,
    description: 'The drawable types this world offers, with their hosts and parts; with a type, the settings it takes, each with its label and help (what it does), value type, default and whether it is locked.',
    inputSchema: { type: 'object', properties: { type: { type: 'string' } } } },
  { name: 'set_text', run: setText,
    description: 'Add or change a text entry of a capsule\'s own, <capsule>.<name>, and return its key: for content props that name text by key, such as a table\'s or chart\'s label_keys ({"note": "<key>"}) or a format rule\'s template.',
    inputSchema: { type: 'object', required: ['capsule', 'name', 'value'], properties: { capsule: id,
      name: { type: 'string', description: 'Lower-case words joined by _ or ., such as label.note.' }, value: { type: 'string', description: 'The text people see.' } } } },
  { name: 'add_theme', run: addTheme,
    description: 'Add a theme of your own, or change one you added (it is saved at its next version): its tokens are the colours, sizes, fonts, shadow, shape, density and wallpaper every capsule\'s design parts refer to. It needs every token the light theme has (surface, surface_2, text, text_2, line_2, accent, warning, gain, loss, radius, pad, body_font, title_size, panel_shadow, attention), of the same kinds, unless based_on names a theme to take the rest from; wallpaper, density and shape are optional. The compiler checks contrast. Then set_setting appearance.theme on the app to its id.',
    inputSchema: { type: 'object', required: ['id', 'label', 'tokens'], properties: {
      id: { type: 'string', description: 'Its id: lower case, not one CAS ships (light, dark, market, steeped).' },
      label: { type: 'string', description: 'Its name, as people see it in Settings.' },
      colour_scheme: { enum: ['light', 'dark'] },
      based_on: { type: 'string', description: 'A held theme that gives it each token it doesn\'t declare.' },
      tokens: { type: 'object', description: 'Token name to {"kind", "value"}: colour "#rrggbb", px 0-400, font inter|system|serif|mono, font_size 8-72, shadow none|standard|deep|glow, animation, wallpaper none|dots|grid|wash, density compact|comfortable|spacious, shape rounded|square|squircle|bevel|notch|scoop.' } } } },
  ...SIGHT_TOOLS,
  ...LOGIC_TOOLS,
]

/** Runs one tool: its result as JSON text, or the reason it was refused (isError). */
export async function callTool(store: Store, options: Options, name: string, args: Json = {}) {
  const tool = TOOLS.find(t => t.name === name)
  try {
    if (!tool) throw new Refused(`There is no tool ${name}; the tools are ${TOOLS.map(t => t.name).join(', ')}.`)
    return { content: [{ type: 'text', text: JSON.stringify(await tool.run(store, options, args ?? {}), null, 1) }] }
  } catch (error) {
    if (error instanceof Refused) return { content: [{ type: 'text', text: error.message }], isError: true }
    throw error
  }
}
