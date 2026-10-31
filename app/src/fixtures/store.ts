// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// A fake Fork host for the app's store client (ticket 1596). It answers the capsule store's two read procedures on
// the route fork/capsule-store/run-fork.py calls, POST <store>/v1/database/<db>/call/<name> with a JSON array of
// arguments, in the host's JSON encoding of the module's return types (fork/capsule-store/src/lib.rs): an Option is
// {"some": value} or {"none": []}, a row is an object keyed by its column names, and AppImage.image and
// SettingValue.body are JSON text. Every other request fails, so a test sees any request it didn't expect.
import { vi } from 'vitest'

export const STORE = 'http://127.0.0.1:3000'
export const DB = 'capsules'
export const PROFILE = 'person.one'
export const storeQuery = (extra = '') => `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${PROFILE}${extra}`

// A stored setting-value document (capsuleer/setting-value@1), as the store keeps it in SettingValue.body.
export interface ValueDocument {
  schema: 'capsuleer/setting-value@1'; capsule: string; setting: string
  scope: 'system' | 'shared' | 'personal' | 'locale' | 'override'
  value: unknown; revision: number; changed_ms: number; changed_by: string
  person?: string; locale?: string; enabled?: boolean
}
export function stored(capsule: string, setting: string, scope: ValueDocument['scope'], value: unknown,
  extra: Partial<ValueDocument> = {}): ValueDocument {
  return { schema: 'capsuleer/setting-value@1', capsule, setting, scope, value, revision: 1, changed_ms: 1793059200000,
    changed_by: 'person.one', ...(scope === 'personal' ? { person: PROFILE } : {}), ...extra }
}
const option = (value: unknown) => value === undefined || value === null ? { none: [] } : { some: value }
// An Option<String> argument as the host reads it: null or {"none": []} is none; a string or {"some": string} is some.
// Anything else is false.
function argument(value: unknown): string | undefined | false {
  if (value === null) return undefined
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value)
    if (entries.length === 1 && entries[0][0] === 'none' && Array.isArray(entries[0][1]) && entries[0][1].length === 0) return undefined
    if (entries.length === 1 && entries[0][0] === 'some' && typeof entries[0][1] === 'string') return entries[0][1]
  }
  return false
}
// The SettingValue row the store returns for one document.
export function row(doc: ValueDocument, index = 0) {
  return { id: `value-${index}`, document: 100 + index, capsule: doc.capsule, setting: doc.setting, scope: doc.scope,
    person: option(doc.person), locale: option(doc.locale), revision: doc.revision, body: JSON.stringify(doc) }
}

export interface FakeStore {
  image?: unknown | null // The compiled image JSON; null when the store has emitted none yet.
  values?: ValueDocument[]
  // A procedure's raw reply text and HTTP status, replacing the encoded one.
  reply?: Partial<Record<'app_image' | 'setting_values', { status?: number; body: string }>>
  unreachable?: boolean
}
export interface Call { url: string; method?: string; body: unknown; headers: Record<string, string> }
export function fakeStore(store: FakeStore) {
  const calls: Call[] = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ url, method: init.method, body, headers: Object.fromEntries(new Headers(init.headers).entries()) })
    if (store.unreachable) throw new TypeError('Failed to fetch')
    const name = /\/v1\/database\/[^/]+\/call\/([a-z_]+)$/.exec(url)?.[1] as 'app_image' | 'setting_values' | undefined
    if (!url.startsWith(STORE + '/v1/database/') || init.method !== 'POST' || !name) return new Response('not found', { status: 404 })
    const raw = store.reply?.[name]
    if (raw) return new Response(raw.body, { status: raw.status ?? 200, headers: { 'Content-Type': 'application/json' } })
    if (name === 'app_image' && store.image === undefined) throw Error('fakeStore: no image configured')
    let reply: unknown
    if (name === 'app_image') {
      if (!Array.isArray(body) || body.length !== 0) return new Response('app_image takes no arguments', { status: 400 })
      reply = option(store.image === null ? undefined : { singleton: 0, revision: 3, image: JSON.stringify(store.image) })
    } else {
      // setting_values(capsule, person) filters as the store does (lead's rule, ticket 1596): by capsule when given;
      // every non-personal value, plus only the given person's personal values. With no person, no personal values.
      const [capsule, person] = Array.isArray(body) && body.length === 2 ? body.map(argument) : [false, false]
      if (capsule === false || person === false) return new Response('setting_values takes two optional strings', { status: 400 })
      reply = (store.values ?? []).map(row)
        .filter(r => (capsule === undefined || r.capsule === capsule) &&
          (r.scope !== 'personal' || (person !== undefined && r.person.some === person)))
    }
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  const procedures = () => calls.map(call => /\/call\/([a-z_]+)$/.exec(call.url)?.[1])
  // Each setting_values call's decoded [capsule, person] arguments.
  const valueReads = () => calls.filter(call => call.url.endsWith('/call/setting_values') && Array.isArray(call.body))
    .map(call => (call.body as unknown[]).map(argument))
  return { fetch, calls, procedures, valueReads }
}
