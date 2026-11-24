// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0033 IMP-0019
// trace: REQ-0022 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0012 REQ-0029 REQ-0030 ARC-0015 IMP-0017
// trace: REQ-0031 IMP-0016
import core from '../../capsuleer-schemas/catalogue/core.json'
// trace: REQ-0024 ARC-0011 IMP-0009
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import contracts from '../../capsuleer-schemas/schemas/renderer-contracts.json'
import { readTheme, type Theme } from './theme'
import { failure, said } from './words'

export type Fields = Record<string, unknown>
export interface Capsule {
  declaration: { id: string; revision: number; type: { id: string; version: number }; content?: { props?: Fields }; logic?: { op?: Fields }
    owner?: { kind: string; id: string } }
  renderer?: string
  text: { title_key: string }
  home?: { capsule: string; revision: number; host: string }
  family?: { binding: { kind: string; key: string } }
  ports: { name: string; direction: string; value_type: { kind: string; unit?: string } }[]
  settings: Record<string, { policy: string; layers?: Record<string, { value?: unknown }> }>
  // An exact use running a held revision of its component (decision use_revision_latest): the component and its revision
  // now, which moving the use up would run.
  offer?: { component: string; revision: number }
}
export interface AppImage {
  schema: 'capsuleer/app-image@1'
  format_version: 1
  built_against: { core: number; setting_catalogue: number; schema_index: string }
  theme: Theme
  // Every shipped theme by id, the one appearance.theme picks drawn (theme.ts activeTheme); an older image has only theme.
  themes?: Record<string, Theme>
  settings?: Record<string, { definition: { value_type: Fields; default: unknown }; layers: Record<string, Fields> }>
  capsules: Record<string, Capsule>
  // Each machine by its capsule id, as capc compiles it; the app map's logic layer names its states.
  machines?: Record<string, { states?: unknown }>
  // Each script's run order by its capsule id, as capc compiles it: each edge runs from one step to the next on an exit.
  scripts?: Record<string, { edges?: unknown }>
  text: Record<string, Record<string, { text: string }>>
  // The settings the labels make confidential (capc emit): a history says they changed, never their values.
  confidential_settings?: string[]
}
export interface Contract {
  version: number
  props: Record<string, { required: boolean; default?: unknown; value_type: Fields }>
}
export const rendererContracts: Record<string, Contract> = contracts.const.renderers
export const catalogueRenderers = core.renderers
const defaults = new Map(catalogue.settings.map(s => [s.id, s.default]))
/** A catalogue setting's default value, or undefined when the catalogue has no such setting. */
export const catalogueDefault = (id: string): unknown => defaults.get(id)
/** The capsule that holds the world's value of each platform limit (REQ-0010, ARC-0007 point 1). */
export const PLATFORM = 'platform.settings'
/**
 * The world's value of a platform limit (REQ-0010 step 4, ARC-0007 point 5): platform.settings's own value in the image,
 * else the catalogue default the image lists on it, else the shipped catalogue's.
 */
export function worldLimit(image: AppImage | undefined, id: string): number {
  const layers = (image?.capsules[PLATFORM] as { settings?: Record<string, { layers?: Record<string, { value?: unknown }> }> } | undefined)
    ?.settings?.[id]?.layers
  for (const value of [layers?.own?.value, layers?.catalogue_default?.value, catalogueDefault(id)]) {
    if (typeof value === 'number') return value
  }
  throw failure('cas.limit.unknown', { id })
}
/**
 * A size bound from the catalogue as a number: a whole number, or a named limit's world value (core 35).
 */
export function boundOf(image: AppImage | undefined, bound: unknown): number | undefined {
  if (typeof bound === 'number') return bound
  if (object(bound) && typeof bound.limit === 'string') return worldLimit(image, bound.limit)
  return undefined
}
const typedText = (core.events as { id: string; payload?: { name: string; value_type: Fields }[] }[])
  .find(e => e.id === 'input.text')?.payload?.find(p => p.name === 'value')?.value_type
/** The most UTF-8 bytes a text input takes: the core catalogue's input.text value, read, not copied (survey D16). */
export const typedTextBytes = (image: AppImage | undefined): number => boundOf(image, typedText?.max_bytes) ?? Infinity
const relations = (core.events as { id: string; payload?: { name: string; value_type: Fields }[] }[])
  .find(e => e.id === 'layout.box')?.payload?.find(p => p.name === 'relations')?.value_type
/** The most relations a layout.box payload carries: the core catalogue's own bound, read, not copied (survey S21). */
export const relationsBound = (image: AppImage | undefined): number => boundOf(image, relations?.max_items) ?? Infinity

export function object(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// A capsule entry the reader left out of the image (goal 6, REQ-0036), with why, and the capsule its compiled home names
// when that one is loaded: the place it would be drawn, which shows the error. With no such place the app root does.
export interface RefusedEntry { id: string; message: string; place?: string }
const refusedEntries = new WeakMap<AppImage, RefusedEntry[]>()
const givenImages = new WeakMap<AppImage, unknown>()
// The entries readImage left out of this image, none for an image it didn't read.
export const refusedEntriesOf = (image: AppImage | undefined): RefusedEntry[] => (image && refusedEntries.get(image)) || []
// The image as given to readImage, which the runtime opens: its own loader leaves out, capsule by capsule, what it
// can't run, and the image's schema digest covers every entry.
export const givenImage = (image: AppImage): unknown => givenImages.get(image) ?? image

// This reader checks the image envelope. Per-capsule inputs are checked inside that capsule's boundary; a capsule entry
// too broken to draw at all is left out on its own: not an object, no declaration or one with another id, or missing a
// field the frame reads from outside the capsule's boundary while placing and labelling it (its type's id, its title key,
// its compiled home's capsule and host, its renderer when it has one). Anything else per capsule is that capsule's own
// error, shown in its boundary.
// capc remains the compiler and schema validator; loading a raw world here is never supported.
export async function readImage(value: unknown): Promise<AppImage> {
  if (!object(value) || value.schema !== 'capsuleer/app-image@1' || value.format_version !== 1)
    throw failure('cas.image.format')
  const against = value.built_against
  if (!object(against) || against.core !== core.version || against.setting_catalogue !== catalogue.version)
    throw failure('cas.image.catalogue')
  if (typeof against.schema_index !== 'string' || !/^[a-f0-9]{64}$/.test(against.schema_index))
    throw failure('cas.image.digest')
  const theme = readTheme(value.theme)
  if (value.themes !== undefined) {
    if (!object(value.themes) || !Object.hasOwn(value.themes, theme.id)) throw failure('cas.image.themes')
    for (const [id, each] of Object.entries(value.themes))
      if (readTheme(each).id !== id) throw failure('cas.image.theme_id', { theme: id })
  }
  if (!object(value.capsules) || !object(value.text)) throw failure('cas.image.tables')
  const table = value.capsules
  // A held copy (decision use_revision_latest) is filed under the capsule's id, its component's and the revision held. The
  // runtime runs it for the use that pins it; the app draws, lists and edits only today's capsules, so it leaves it out.
  const isHeld = (id: string) => {
    const entry = table[id], held = object(entry) ? entry.held : undefined
    return object(held) && object((entry as Fields).declaration) && ((entry as Fields).declaration as Fields).id === held.capsule
      && `${held.capsule}@${held.component}@${held.revision}` === id
  }
  const held = Object.keys(table).filter(isHeld)
  const broken = Object.keys(table).filter(id => {
    const entry = table[id]
    if (held.includes(id)) return false
    if (!object(entry) || !object(entry.declaration) || entry.declaration.id !== id) return true
    const { declaration: { type }, text, home, renderer } = entry
    return !object(type) || typeof type.id !== 'string' || !object(text) || typeof text.title_key !== 'string' ||
      (home !== undefined && !(object(home) && typeof home.capsule === 'string' && typeof home.host === 'string')) ||
      (renderer !== undefined && typeof renderer !== 'string')
  })
  const capsules = Object.fromEntries(Object.entries(table).filter(([id]) => !broken.includes(id) && !held.includes(id)))
  if (Object.keys(capsules).length === 0) throw failure('cas.image.no_capsule')
  const given = value as unknown as AppImage
  const { schemaDigests } = await import('./schema-digest')
  if (!(await schemaDigests(given)).has(against.schema_index))
    throw failure('cas.image.digests')
  if (broken.length === 0 && held.length === 0) return given
  const image = { ...given, capsules } as AppImage
  if (broken.length > 0) refusedEntries.set(image, broken.map(id => {
    const home = (table[id] as Fields | null)?.home
    const place = object(home) && typeof home.capsule === 'string' && Object.hasOwn(capsules, home.capsule) ? home.capsule : undefined
    return { id, message: said('cas.image.entry', { capsule: id }), ...(place === undefined ? {} : { place }) }
  }))
  givenImages.set(image, value)
  return image
}

export function text(image: AppImage, locale: string, key: string): string {
  const entry = image.text[locale]?.[key]
  if (!entry || typeof entry.text !== 'string') throw failure('cas.text.missing', { locale })
  return entry.text
}

// Every layer in the image's resolution order. A static image's store-backed layers are descriptors with no value, so
// they resolve as before; store.ts's withStoredValues puts the store's values into the open ones (ticket 1596). A
// closed layer carries no value, so it never applies.
export const LAYERS = ['catalogue_default', 'type_default', 'own', 'shared', 'personal', 'global_override'] as const
export type Layer = typeof LAYERS[number]
type Entry = Capsule['settings'][string]
// The last layer holding a value, and that value; the fallback when none does.
export function resolve(entry: Entry | undefined, fallback: unknown): { value: unknown; layer: Layer } {
  let value = fallback, from: Layer = 'catalogue_default'
  for (const layer of LAYERS) {
    const fixed = entry?.layers?.[layer]
    if (fixed && Object.hasOwn(fixed, 'value')) { value = fixed.value; from = layer }
  }
  return { value, layer: from }
}
export function setting(capsule: Capsule, id: string): unknown {
  const entry = capsule.settings?.[id]
  if (entry?.policy === 'off') return undefined
  return resolve(entry, defaults.get(id)).value
}
// A numeric setting as the frame reads it outside every capsule's boundary (goal 6): its value when that is a finite
// number; off when the capsule's type turns it off; otherwise (any other value) the catalogue's default, or off when the
// catalogue has no numeric default. It never converts the value, so no stored or compiled value can throw here.
export function numberSetting(capsule: Capsule, id: string, off: number): number {
  const value = setting(capsule, id), fallback = defaults.get(id)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (value === undefined) return off
  return typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : off
}

// The compiler leaves out a setting the capsule's type has on with neither an own nor a type value
// (crates/capsule-compiler/src/emit.rs). Its entry is then the definition's default layers: the image carries them
// for a package setting (image.settings), and they follow from a catalogue setting's scopes as emit.rs's
// default_layers builds them. A left-out entry is a fresh copy, so filling it changes no other capsule (ticket 1877).
const catalogueSettings = new Map(catalogue.settings.map(s => [s.id, s as { default: unknown; scopes: string[] }]))
export function settingEntry(image: AppImage, capsule: Capsule, id: string): Entry | undefined {
  if (capsule.settings && Object.hasOwn(capsule.settings, id)) return capsule.settings[id]
  const packaged = image.settings && Object.hasOwn(image.settings, id) ? image.settings[id] : undefined
  if (packaged) return { policy: 'on', layers: structuredClone(packaged.layers) } as Entry
  const definition = catalogueSettings.get(id)
  if (!definition) return undefined
  const shared = definition.scopes.find(scope => ['system', 'shared', 'locale'].includes(scope))
  return { policy: 'on', layers: { catalogue_default: { value: definition.default }, type_default: { empty: true },
    own: { empty: true }, shared: shared ? { store: shared } : { closed: 'scope' },
    personal: definition.scopes.includes('personal') ? { store: 'personal' } : { closed: 'scope' },
    global_override: { store: 'override' } } } as unknown as Entry
}
// A capsule's setting as a setting field shows it: its value and the layer it came from, its entry left out or not;
// undefined when the capsule's type turns it off or no such setting exists (ticket 1877).
export function resolvedSetting(image: AppImage, capsule: Capsule, id: string): { value: unknown; layer: Layer } | undefined {
  const entry = settingEntry(image, capsule, id)
  return !entry || entry.policy === 'off' ? undefined : resolve(entry, undefined)
}

function fits(type: Fields, value: unknown): boolean {
  switch (type.kind) {
    case 'bool': return typeof value === 'boolean'
    case 'text': return typeof value === 'string' &&
      (typeof type.max_bytes !== 'number' || new TextEncoder().encode(value).length <= type.max_bytes) &&
      (type.format !== 'text_key' || /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$/.test(value)) &&
      (type.format !== 'token' || /^[a-z][a-z0-9_-]{0,63}$/.test(value))
    case 'int': return typeof value === 'number' && Number.isSafeInteger(value) &&
      (typeof type.min !== 'number' || value >= type.min) && (typeof type.max !== 'number' || value <= type.max)
    case 'choice': return Array.isArray(type.values) && type.values.includes(value)
    // A number input's min and max (goal 28b): a Decimal string; capc checks its unit and bounds.
    case 'decimal': return typeof value === 'string' && /^-?(0|[1-9][0-9]{0,26})(\.[0-9]{1,9})?$/.test(value)
    // Goal 28a: version 2 table, chart and text inputs (an optional field, a list of fields, a map of text keys).
    case 'optional': return value === null || fits(type.of as Fields, value)
    // A size bound that names a platform limit (renderer-contracts.json names data.list_items and data.text_bytes) was
    // checked by capc against the world's value when the image was compiled; a number is checked here.
    case 'list': return Array.isArray(value) && (typeof type.max_items !== 'number' || value.length <= type.max_items) &&
      value.length >= ((type.min_items as number | undefined) ?? 0) && value.every(item => fits(type.item as Fields, item)) &&
      (type.unique !== true || new Set(value.map(item => JSON.stringify(item))).size === value.length)
    case 'map': return object(value) && (typeof type.max_entries !== 'number' || Object.keys(value).length <= type.max_entries) &&
      Object.entries(value).every(([key, item]) => /^[a-z][a-z0-9_-]{0,63}$/.test(key) && fits(type.value as Fields, item))
    // An input's choices (goal 28b): each a record, every field checked by its own type.
    case 'object': {
      const fields = (type.fields ?? {}) as Record<string, Fields>, required = (type.required ?? []) as string[]
      return object(value) && Object.keys(value).every(key => Object.hasOwn(fields, key) && fits(fields[key], value[key])) &&
        required.every(key => Object.hasOwn(value, key))
    }
    // An input kind no contract uses yet must get a reader before use.
    default: throw failure('cas.render.input.kind', { kind: String(type.kind) })
  }
}

export function resolveProps(id: string, contract: Contract, supplied: unknown): Readonly<Fields> {
  if (!object(supplied)) throw failure('cas.render.props', { renderer: id })
  for (const key of Object.keys(supplied))
    if (!Object.hasOwn(contract.props, key)) throw failure('cas.render.input.unknown', { renderer: id, input: key })
  const result: Fields = Object.create(null)
  for (const [name, input] of Object.entries(contract.props)) {
    if (!Object.hasOwn(supplied, name) && input.required) throw failure('cas.render.input.missing', { renderer: id, input: name })
    const value = Object.hasOwn(supplied, name) ? supplied[name] : input.default
    if (!fits(input.value_type, value)) throw failure('cas.render.input.invalid', { renderer: id, input: name })
    result[name] = structuredClone(value)
  }
  return Object.freeze(result)
}

export interface Placement { parent: string; host: string; order: number }
// BRN-0124: a capsule whose placement.target names a dialog is one the frame draws over everything while it is open
// (src/dialog.tsx), never in its home's host: about opens from the app's brand, about the app drawn; help opens from
// the keymap's help action, about the capsule it was raised on; rename, hide, save_layout and settings open from a
// capsule's menu, about that capsule; missing opens over the app holding the launcher when the address names an app the
// store doesn't hold; redraw is the banner over History's redraw, about the app drawn; rollback opens from History's Roll
// back and the command bar's requests, about the capsule it was opened from; file_save shows over the app drawn while a
// file save waits for approval; web_call likewise while an outside call waits for approval (REQ-0013).
export const DIALOG_TARGETS = ['about', 'help', 'rename', 'hide', 'save_layout', 'settings', 'missing', 'redraw', 'rollback', 'file_save', 'web_call'] as const
export type DialogTarget = typeof DIALOG_TARGETS[number]
export function dialogTarget(capsule: Capsule | undefined): DialogTarget | undefined {
  const target = capsule && setting(capsule, 'placement.target')
  return (DIALOG_TARGETS as readonly unknown[]).includes(target) ? target as DialogTarget : undefined
}
// A target that keeps the capsule at its home: home itself, a float, or a dialog.
export const keepsHome = (target: unknown) => target === undefined || target === 'home' || target === 'float' ||
  (DIALOG_TARGETS as readonly unknown[]).includes(target)
export function placement(capsule: Capsule): Placement | undefined {
  const target = setting(capsule, 'placement.target')
  let parent = capsule.home?.capsule, host = capsule.home?.host
  // A float keeps its logical home (and keyboard position), but no longer occupies a layout box there; nor does a dialog.
  if (!keepsHome(target)) {
    if (typeof target !== 'string' || !/^[^/]+\/[^/]+$/.test(target))
      throw failure('cas.placement.target', { dialogs: DIALOG_TARGETS.join(', ') })
    ;[parent, host] = target.split('/')
  }
  if (!parent || !host) return undefined
  return { parent, host, order: numberSetting(capsule, 'placement.order', 0) }
}

export function hostsFor(capsule: Capsule): string[] {
  const type = core.types.find(t => t.id === capsule.declaration.type.id)
  if (type) return (type.hosts ?? []).map(h => h.name)
  // Package types share the renderer's declared host vocabulary; they cannot add renderer inputs.
  const shared: Record<string, string[]> = { app: ['contents'], page: ['main'], bar: ['body'], frame: ['children'], group: ['members'],
    dock: ['tabs'], table: ['toolbar', 'filters'], chart: ['toolbar'], logic_graph: ['nodes', 'steps'] }
  // An own entry only: a renderer named after an inherited property (constructor) has no hosts.
  return capsule.renderer !== undefined && Object.hasOwn(shared, capsule.renderer) ? shared[capsule.renderer] : []
}

export function opName(capsule: Capsule): string | undefined {
  const own = capsule.declaration.logic?.op?.name
  return typeof own === 'string' ? own : core.types.find(t => t.id === capsule.declaration.type.id)?.logic?.op
}

// The capsules a declaration names, with the path it names each at: capc's capsule_references (resolve.rs), less the
// home, and a content capsule's output binding, which names the program it reads.
function names(d: Fields): [string, string][] {
  const out: [string, string][] = [], list = (v: unknown) => Array.isArray(v) ? v as Fields[] : []
  const at = (path: string, v: unknown) => { if (typeof v === 'string') out.push([path, v]) }
  at('family.of', (d.family as Fields | undefined)?.of); at('verdict.capsule', (d.verdict as Fields | undefined)?.capsule); at('finally', d.finally)
  const op = ((d.logic as Fields | undefined)?.op ?? {}) as Fields
  const field = ['use', 'map', 'filter', 'reduce', 'group'].includes(op.name as string) ? 'component' : op.name === 'set' ? 'variable'
    : op.name === 'effect' ? 'compensate' : ['state_get', 'state_set'].includes(op.name as string) ? 'capsule'
    : ['timer_start', 'timer_cancel'].includes(op.name as string) ? 'timer'
    : op.name === 'trigger' && ['button', 'change', 'timer'].includes(op.on as string) ? 'ref' : undefined
  if (field) at(field, op[field])
  const valueType = (op.value_type ?? {}) as Fields
  if (op.name === 'const' && valueType.kind === 'ref' && valueType.to === 'capsule') at('value', op.value)
  if (op.name === 'trigger' && op.on === 'event') for (const from of list(op.from)) at('from', from)
  for (const wire of list(d.wires)) for (const end of ['from', 'to']) at('wire', (wire[end] as Fields | undefined)?.capsule)
  for (const binding of list(d.bindings)) {
    const source = (binding.source ?? {}) as Fields
    if (source.kind === 'variable') at('binding', source.ref)
    if (source.kind === 'output' && typeof source.ref === 'string') at('binding', source.ref.split('/')[0])
  }
  for (const step of list(d.flow)) for (const end of ['from', 'to']) at('flow', step[end])
  const machine = (d.machine ?? {}) as Fields
  for (const state of list(machine.states)) for (const phase of ['entry', 'exit']) for (const action of list(state[phase])) at('machine', action)
  for (const transition of list(machine.transitions)) at('machine', (transition.guard as Fields | undefined)?.capsule)
  return out
}

// Goal 28f: the app each capsule is the app's of, as capc's R_APP_REACH has it: the app at the top of its chain of homes,
// or, for a loose capsule, the app its references reach, through other loose capsules (capc refuses a reach to two apps).
// A use of a loose component doesn't tie: a shared program or script runs in its caller's run.
export function appsByReach(image: AppImage): (id: string) => string | undefined {
  const tops = new Map<string, string | undefined>()
  for (const id of Object.keys(image.capsules)) {
    const seen = new Set<string>()
    let at: string | undefined = id
    while (at !== undefined && Object.hasOwn(image.capsules, at) && !seen.has(at)) { seen.add(at); const up: string | undefined = image.capsules[at].home?.capsule; if (up === undefined) break; at = up }
    tops.set(id, at !== undefined && Object.hasOwn(image.capsules, at) && !image.capsules[at].home ? at : undefined)
  }
  const isApp = (top: string | undefined) => top !== undefined && image.capsules[top].renderer === 'app'
  const group = new Map<string, string>()
  const find = (top: string): string => { let at = top; while (group.has(at) && group.get(at) !== at) at = group.get(at)!; return at }
  for (const [id, capsule] of Object.entries(image.capsules)) {
    const own = tops.get(id)
    if (own === undefined || id.includes('@')) continue
    for (const [path, target] of names(capsule.declaration as unknown as Fields)) {
      const other = tops.get(target)
      if (other === undefined || (path === 'component' && !isApp(other))) continue
      const [a, b] = [find(own), find(other)]
      if (a !== b) group.set(isApp(a) ? b : a, isApp(a) ? a : b)
    }
  }
  return id => { const top = tops.get(id); if (top === undefined) return undefined; const root = find(top); return isApp(root) ? root : undefined }
}

// The app a capsule is part of: the app capsule at the top of its chain of homes, or none (a loose capsule, a loop).
export function appOf(image: AppImage, id: string): string | undefined {
  const seen = new Set<string>()
  let at = id
  while (Object.hasOwn(image.capsules, at) && !seen.has(at)) {
    seen.add(at)
    const home = image.capsules[at].home?.capsule
    if (home === undefined) return image.capsules[at].renderer === 'app' ? at : undefined
    at = home
  }
  return undefined
}
