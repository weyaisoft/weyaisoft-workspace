// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
// The capsule store client (ticket 1596). A loopback store's read procedures give the app its image and the stored
// setting values the active profile resolves with. Later write tickets add their calls here.
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { object, readImage, type AppImage, type Fields } from './image'

export interface StoreAddress { store: string; db: string; profile: string }
// A stored setting-value document (capsuleer/setting-value@1), as the store keeps it.
export interface StoredValue {
  schema: 'capsuleer/setting-value@1'; capsule: string; setting: string
  scope: 'system' | 'shared' | 'personal' | 'locale' | 'override'
  value: unknown; person?: string; locale?: string; enabled?: boolean
}
export interface StoredValueError { capsule: string; setting: string; message: string }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
// ?store=<url>&db=<database>&profile=<id>. No store parameter means the static image; a store that isn't loopback
// http(s), or a store without its db and profile, is refused before any request.
export function storeAddress(query: URLSearchParams): StoreAddress | undefined {
  if (!query.has('store')) return undefined
  let url: URL
  try { url = new URL(query.get('store') ?? '') } catch { throw Error('The store address must be a loopback http or https URL.') }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !LOOPBACK.has(url.hostname) || url.username || url.password)
    throw Error('The store address must be a loopback http or https URL (127.0.0.1, ::1 or localhost).')
  const db = query.get('db'), profile = query.get('profile')
  if (!db) throw Error('A store needs its database: add &db=<database>.')
  if (!profile) throw Error('A store needs a profile: add &profile=<local profile id>.')
  return { store: url.origin + url.pathname.replace(/\/+$/, ''), db, profile }
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>
// One read procedure over the Fork host's HTTP API, as fork/capsule-store/run-fork.py calls it.
async function call(address: StoreAddress, name: string, args: unknown[], fetcher: Fetcher): Promise<unknown> {
  const url = `${address.store}/v1/database/${encodeURIComponent(address.db)}/call/${name}`
  let response: Response
  try {
    response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
  } catch (error) { throw Error(`Cannot reach the store at ${address.store}: ${(error as Error).message}`) }
  if (!response.ok) throw Error(`The store's ${name} failed: HTTP ${response.status}.`)
  try { return JSON.parse(await response.text()) } catch { throw Error(`The store's ${name} reply is not JSON.`) }
}
const some = (value: string) => ({ some: value }), none = { none: [] }
const SCOPES = new Set(['system', 'shared', 'personal', 'locale', 'override'])

function storedValue(body: unknown): StoredValue {
  let doc: unknown
  try { doc = JSON.parse(String(body)) } catch { throw Error('A stored setting value is not JSON.') }
  if (!object(doc) || doc.schema !== 'capsuleer/setting-value@1' || typeof doc.capsule !== 'string' ||
      typeof doc.setting !== 'string' || typeof doc.scope !== 'string' || !SCOPES.has(doc.scope) || !Object.hasOwn(doc, 'value'))
    throw Error('A stored setting value is not a capsuleer/setting-value@1 document.')
  return doc as unknown as StoredValue
}

// The store's image and the values the profile resolves with: every non-personal value and the profile's own personal
// values, which setting_values returns for that person (it never returns another person's). Anything missing or
// malformed is refused; no stale or guessed image is returned.
export async function loadStore(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<{ image: AppImage; values: StoredValue[] }> {
  const reply = await call(address, 'app_image', [], fetcher)
  if (!object(reply) || Object.keys(reply).length !== 1 || !(Object.hasOwn(reply, 'some') || Object.hasOwn(reply, 'none')))
    throw Error('The store\'s app_image reply is not an optional image.')
  if (!Object.hasOwn(reply, 'some')) throw Error('The store has no app image yet.')
  const row = reply.some
  if (!object(row) || typeof row.image !== 'string') throw Error('The store\'s app_image row has no image.')
  let parsed: unknown
  try { parsed = JSON.parse(row.image) } catch { throw Error('The store\'s app image is not JSON.') }
  const image = await readImage(parsed)
  const rows = await call(address, 'setting_values', [none, some(address.profile)], fetcher)
  if (!Array.isArray(rows)) throw Error('The store\'s setting_values reply is not a list.')
  const values = rows.map(entry => {
    if (!object(entry) || typeof entry.body !== 'string') throw Error('A stored setting value row has no body.')
    return storedValue(entry.body)
  })
  return { image, values }
}

const TOKEN = /^[a-z][a-z0-9_-]{0,63}$/, DOTTED = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$/
const valueTypes = new Map<string, Fields>(catalogue.settings.map(s => [s.id, s.value_type as Fields]))
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : object(value) ? `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}` : JSON.stringify(value)
// Why a value doesn't fit a setting's value type, as validate.mjs's checkValue decides it, or undefined when it fits.
// Kinds whose values need the compiler's own checks (styles, menus, keymaps) are refused rather than accepted unchecked.
function misfit(type: Fields, value: unknown, image: AppImage): string | undefined {
  const integer = typeof value === 'number' && Number.isInteger(value)
  switch (type.kind) {
    case 'bool': return typeof value === 'boolean' ? undefined : 'expected true or false'
    case 'int': {
      if (!integer) return 'expected a whole number'
      const special = Array.isArray(type.special) && type.special.some(s => object(s) && s.value === value)
      const n = value as number
      return special || ((typeof type.min !== 'number' || n >= type.min) && (typeof type.max !== 'number' || n <= type.max))
        ? undefined : `${n} is outside ${type.min}..${type.max}`
    }
    case 'duration': return integer && (value as number) >= (type.min_ms as number) && (value as number) <= (type.max_ms as number)
      ? undefined : `expected ${type.min_ms}..${type.max_ms} ms`
    case 'choice': return Array.isArray(type.values) && type.values.includes(value) ? undefined : 'is not one of its choices'
    case 'text': {
      if (typeof value !== 'string') return 'expected text'
      if (typeof type.max_bytes === 'number' && new TextEncoder().encode(value).length > type.max_bytes) return `over ${type.max_bytes} bytes`
      if (type.format === 'token' && !TOKEN.test(value)) return 'is not a token'
      if (type.format === 'text_key' && !DOTTED.test(value)) return 'is not a text key'
      if (type.format === 'uri' && !/^https:\/\/[^\s]+$/.test(value)) return 'is not an https address'
      return undefined
    }
    case 'colour':
      if (typeof value === 'string') return /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(value) ? undefined : 'is not #rrggbb or #rrggbbaa'
      if (object(value) && Object.keys(value).length === 1 && typeof value.token === 'string')
        return image.theme.tokens[value.token]?.kind === 'colour' ? undefined : `theme token ${value.token} is not a colour token`
      return 'expected a colour or {"token": name}'
    case 'ref': {
      if (typeof value !== 'string' || !(type.to === 'token' || type.to === 'part' ? TOKEN : DOTTED).test(value)) return `expected a ${type.to} id`
      if (type.to === 'capsule' && !Object.hasOwn(image.capsules, value)) return `capsule ${value} does not exist`
      if (type.to === 'setting' && !valueTypes.has(value) && !Object.hasOwn(image.settings ?? {}, value)) return `setting ${value} does not exist`
      return undefined
    }
    case 'list': {
      if (!Array.isArray(value)) return 'expected a list'
      if (typeof type.max_items === 'number' && value.length > type.max_items) return `more than ${type.max_items} items`
      if (typeof type.min_items === 'number' && value.length < type.min_items) return `fewer than ${type.min_items} items`
      if (type.unique && new Set(value.map(canonical)).size !== value.length) return 'items repeat'
      for (const item of value) { const why = misfit(type.item as Fields, item, image); if (why) return why }
      return undefined
    }
    case 'object': {
      if (!object(value) || !object(type.fields)) return 'expected a record'
      for (const key of Object.keys(value)) if (!Object.hasOwn(type.fields, key)) return `unknown field ${key}`
      for (const key of Array.isArray(type.required) ? type.required : []) if (!Object.hasOwn(value, key)) return `missing ${key}`
      for (const [key, item] of Object.entries(value)) { const why = misfit(type.fields[key] as Fields, item, image); if (why) return why }
      return undefined
    }
    default: return `the app can't check stored ${String(type.kind)} values yet`
  }
}

const LAYER: Record<string, string> = { shared: 'shared', personal: 'personal', override: 'global_override' }
// The image with the stored values in each capsule's shared, personal and global_override layers for the profile:
// shared values, the profile's own personal values and enabled overrides. A layer the image marks closed, a setting
// whose policy is off and a setting the capsule doesn't carry take nothing. A value that doesn't fit its setting is
// left out with an error on its capsule. The given image is not changed.
export function withStoredValues(image: AppImage, values: StoredValue[], profile: string): { image: AppImage; errors: StoredValueError[] } {
  const result = structuredClone(image), errors: StoredValueError[] = []
  for (const stored of values) {
    const layer = LAYER[stored.scope]
    if (!layer || (stored.scope === 'personal' && stored.person !== profile) || (stored.scope === 'override' && stored.enabled !== true)) continue
    const entry = result.capsules[stored.capsule]?.settings?.[stored.setting]
    const slot = entry?.layers?.[layer] as Fields | undefined
    if (!entry || entry.policy === 'off' || !slot || Object.hasOwn(slot, 'closed')) continue
    const type = valueTypes.get(stored.setting) ?? image.settings?.[stored.setting]?.definition?.value_type
    const why = type ? misfit(type, stored.value, image) : 'the setting has no known value type'
    if (why) {
      errors.push({ capsule: stored.capsule, setting: stored.setting,
        message: `${stored.setting}: the stored ${stored.scope} value ${JSON.stringify(stored.value)} is ignored: ${why}.` })
      continue
    }
    entry.layers![layer] = { ...slot, value: structuredClone(stored.value) }
  }
  return { image: result, errors }
}
