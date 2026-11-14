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

export type Fields = Record<string, unknown>
export interface Capsule {
  declaration: { id: string; revision: number; type: { id: string; version: number }; content?: { props?: Fields }; logic?: { op?: Fields } }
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
    throw Error('Expected a compiled app image in format 1.')
  const against = value.built_against
  if (!object(against) || against.core !== core.version || against.setting_catalogue !== catalogue.version)
    throw Error('The image and renderer catalogue versions differ. Recompile the image.')
  if (typeof against.schema_index !== 'string' || !/^[a-f0-9]{64}$/.test(against.schema_index))
    throw Error('The image has no valid schema digest. Recompile the image.')
  const theme = readTheme(value.theme)
  if (value.themes !== undefined) {
    if (!object(value.themes) || !Object.hasOwn(value.themes, theme.id)) throw Error('The image has no valid theme list. Recompile the image.')
    for (const [id, each] of Object.entries(value.themes))
      if (readTheme(each).id !== id) throw Error(`The image theme ${id} is filed under another id. Recompile the image.`)
  }
  if (!object(value.capsules) || !object(value.text)) throw Error('The image has no capsule or text table.')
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
  if (Object.keys(capsules).length === 0) throw Error('The image has no valid capsule entry.')
  const given = value as unknown as AppImage
  const { schemaDigests } = await import('./schema-digest')
  if (!(await schemaDigests(given)).has(against.schema_index))
    throw Error('The image and renderer schema digests differ. Recompile the image.')
  if (broken.length === 0 && held.length === 0) return given
  const image = { ...given, capsules } as AppImage
  if (broken.length > 0) refusedEntries.set(image, broken.map(id => {
    const home = (table[id] as Fields | null)?.home
    const place = object(home) && typeof home.capsule === 'string' && Object.hasOwn(capsules, home.capsule) ? home.capsule : undefined
    return { id, message: `Invalid compiled capsule entry: ${id}.`, ...(place === undefined ? {} : { place }) }
  }))
  givenImages.set(image, value)
  return image
}

export function text(image: AppImage, locale: string, key: string): string {
  const entry = image.text[locale]?.[key]
  if (!entry || typeof entry.text !== 'string') throw Error(`Missing text in ${locale}.`)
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
    case 'list': return Array.isArray(value) && value.length <= (type.max_items as number) &&
      value.length >= ((type.min_items as number | undefined) ?? 0) && value.every(item => fits(type.item as Fields, item)) &&
      (type.unique !== true || new Set(value.map(item => JSON.stringify(item))).size === value.length)
    case 'map': return object(value) && Object.keys(value).length <= (type.max_entries as number) &&
      Object.entries(value).every(([key, item]) => /^[a-z][a-z0-9_-]{0,63}$/.test(key) && fits(type.value as Fields, item))
    // An input's choices (goal 28b): each a record, every field checked by its own type.
    case 'object': {
      const fields = (type.fields ?? {}) as Record<string, Fields>, required = (type.required ?? []) as string[]
      return object(value) && Object.keys(value).every(key => Object.hasOwn(fields, key) && fits(fields[key], value[key])) &&
        required.every(key => Object.hasOwn(value, key))
    }
    // An input kind no contract uses yet must get a reader before use.
    default: throw Error(`Unsupported renderer input kind: ${String(type.kind)}.`)
  }
}

export function resolveProps(id: string, contract: Contract, supplied: unknown): Readonly<Fields> {
  if (!object(supplied)) throw Error(`${id}: content.props must be an object.`)
  for (const key of Object.keys(supplied))
    if (!Object.hasOwn(contract.props, key)) throw Error(`${id}: unknown input ${key}.`)
  const result: Fields = Object.create(null)
  for (const [name, input] of Object.entries(contract.props)) {
    if (!Object.hasOwn(supplied, name) && input.required) throw Error(`${id}: missing required input ${name}.`)
    const value = Object.hasOwn(supplied, name) ? supplied[name] : input.default
    if (!fits(input.value_type, value)) throw Error(`${id}: invalid input ${name}.`)
    result[name] = structuredClone(value)
  }
  return Object.freeze(result)
}

export interface Placement { parent: string; host: string; order: number }
export function placement(capsule: Capsule): Placement | undefined {
  const target = setting(capsule, 'placement.target')
  let parent = capsule.home?.capsule, host = capsule.home?.host
  // A float keeps its logical home (and keyboard position), but no longer occupies a layout box there.
  if (target !== 'home' && target !== 'float' && target !== undefined) {
    if (typeof target !== 'string' || !/^[^/]+\/[^/]+$/.test(target))
      throw Error('Placement target must be home, float or capsule-id/host.')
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
