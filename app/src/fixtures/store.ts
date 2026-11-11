// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// trace: REQ-0045 TST-0030
// trace: REQ-0046
// A fake Fork host for the app's store client (ticket 1596). It answers the capsule store's two read procedures on
// the route fork/capsule-store/run-fork.py calls, POST <store>/v1/database/<db>/call/<name> with a JSON array of
// arguments, in the host's JSON encoding of the module's return types (fork/capsule-store/src/lib.rs): an Option is
// [0, value] or [1, []], a row is an array in Rust field order, and AppImage.image and
// SettingValue.body are JSON text. Every other request fails, so a test sees any request it didn't expect.
// Ticket 1666 adds the person_state(profile, capsule) procedure (PersonState rows, value as JSON text) and the
// apply_change_set(name, change_set) reducer on the same route: 200 on acceptance, 530 with the report on refusal.
// Ticket 1741 adds read_world_revision(), the store's one WorldRevision row ([singleton, world_revision, image_revision]).
// Ticket 1901 adds apply_change_set's set entries: each stored setting value replaces its address's stored revision (or
// none) with exactly the next one, and an accepted change set keeps them in values, which setting_values then returns.
// Ticket 2580 adds reset entries (each removes the stored value at exactly its revision) and the put of a named layout
// capsule owned by the person who makes the change: the store emits its image with the layout compiled as capc compiles
// one (no renderer, ports or hosts; every setting off, as the image's other layout capsules have them) and its title text.
// Ticket 2759 adds history(limit): the store's change set log, newest first, at most limit entries, as the Result the
// module returns ([0, entries]); each accepted change set adds an entry at the revision it makes, stamped Date.now().
// Goal 24 adds its person, as the store's: an accepted change set's set and reset entries count only when shared or that
// person's own, and one whose every entry is another person's is left out. An entry given in history has no entries to
// read, so it shows as given.
// Ticket 2782 adds undo_change_set(revision, profile), as the store's (fork/capsule-store/src/lib.rs undo_change_set):
// it works out the inverse of the profile's own logged set and reset entries from the change sets it accepted, and
// applies it through apply_change_set as undo.<revision> (so changeSets() lists it), or refuses with the reason.
// Goal 1 adds apply_change_set's themes: each is checked as the store checks one and, saved, joins the image's themes
// with the set's text.
// Goal 7 adds setting_values_as_of(revision, capsule, person), as the store's: the values right after revision, worked
// out from the change sets it accepted, with what it can't give named, or a refusal naming the range its log covers. The
// revision just before the log's oldest entry gives the state before it, every logged entry undone. It holds no setting
// catalogue steps, so each value's current form (forward) is the value itself.
// Goal 24 adds setting_values_as_of_time(time, capsule, person), as the store's: of the entries history shows the person,
// setting_values_as_of at the last saved at or before time, by saved_ms in revision order, or a refusal naming the saved
// times those entries cover when time is before the oldest of them or after Date.now(), and naming none when there are
// none.
// Goal 24c adds rollback_plan(revision, capsules, change_set) and rollback_capsules(revision, capsules, change_set). The
// fake holds no capsule definitions, so a test gives the plan (rollback): what the store lists since the revision and what
// it chooses and refuses for the capsules asked; with none given, nothing is listed and each capsule asked is chosen as
// present. rollback_capsules refuses as the plan does, else saves the change set's values through apply_change_set (the
// definitions it would add are the plan's, which a test reads from the call).
// Goal 20 adds the put of an exact use moved up: an image capsule offered a revision (decision use_revision_latest), put
// at its next revision as declared but pinning the offered revision. Saved, the image carries the new declaration and
// the capsule's offer goes, as the store's next image runs its component today.
import { vi } from 'vitest'
import { HISTORY_COUNTS, type HistoryEntry } from '../store'
import { contrast, type Theme } from '../theme'
import core from '../../../capsuleer-schemas/catalogue/core.json'

export const STORE = 'http://127.0.0.1:3000'
export const DB = 'capsules'
export const PROFILE = 'person.one'
export const storeQuery = (extra = '') => `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${PROFILE}${extra}`

// A stored setting-value document (capsuleer/setting-value@1), as the store keeps it in SettingValue.body.
export interface ValueDocument {
  schema: 'capsuleer/setting-value@1'; capsule: string; setting: string
  scope: 'system' | 'shared' | 'personal' | 'locale' | 'override'
  value: unknown; revision: number; changed_ms: number; changed_by: string
  person?: string; locale?: string; enabled?: boolean; secret?: boolean
}
export function stored(capsule: string, setting: string, scope: ValueDocument['scope'], value: unknown,
  extra: Partial<ValueDocument> = {}): ValueDocument {
  return { schema: 'capsuleer/setting-value@1', capsule, setting, scope, value, revision: 1, changed_ms: 1793059200000,
    changed_by: 'person.one', ...(scope === 'personal' ? { person: PROFILE } : {}), ...extra }
}
const option = (value: unknown) => value === undefined || value === null ? [1, []] : [0, value]
// The host accepts named and positional Option<String> arguments (and null/string shorthand).
// Anything else is false.
function argument(value: unknown): string | undefined | false {
  if (value === null) return undefined
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.length === 2) {
    if (value[0] === 1 && Array.isArray(value[1]) && value[1].length === 0) return undefined
    if (value[0] === 0 && typeof value[1] === 'string') return value[1]
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value)
    if (entries.length === 1 && entries[0][0] === 'none' && Array.isArray(entries[0][1]) && entries[0][1].length === 0) return undefined
    if (entries.length === 1 && entries[0][0] === 'some' && typeof entries[0][1] === 'string') return entries[0][1]
  }
  return false
}
// The SettingValue row the store returns for one document.
export function row(doc: ValueDocument, index = 0) {
  return [`value-${index}`, 100 + index, doc.capsule, doc.setting, doc.scope,
    option(doc.person), option(doc.locale), doc.revision, JSON.stringify(doc)]
}

// A stored person-state row (ticket 1643): one per capsule, field and profile, as the store keeps it.
export interface StateRow { capsule: string; field: string; profile: string; value: unknown; revision: number }
type Procedure = 'app_image' | 'setting_values' | 'person_state' | 'apply_change_set' | 'read_world_revision' | 'history' | 'undo_change_set'
  | 'setting_values_as_of' | 'setting_values_as_of_time' | 'lasting' | 'rollback_plan' | 'rollback_capsules' | 'image_as_of'
  | 'record_live_state' | 'live_history_as_of' | 'apply_command' | 'settle_request' | 'effect_requests' | 'client_world'
// A capsule in a rollback plan, as the store's rollback_plan writes it (fork/capsule-store/src/lib.rs RollbackCapsule).
export interface PlannedJson { id: string; now: boolean; then: 'present' | 'absent' | 'unknown'; reason?: string
  added_by?: { capsule: string; field: string; side: 'refers' | 'needed' } }
// Decision variable_lifetimes (12d): a stored person- or world-lifetime variable value; profile '' for a world value and
// instance '' for none, as the store's LastingValue rows hold them.
export interface LastingRow { variable: string; instance: string; profile: string; value: unknown; revision: number }
// What an undo can't hold yet, by history count, as the store's refusal names it.
const UNDO_REFUSES: [keyof HistoryEntry['counts'], string][] = [['put', 'capsules put'], ['delete', 'capsules deleted'], ['text', 'text'],
  ['state', 'person state'], ['themes', 'themes'], ['catalogues', 'setting catalogues'], ['types', 'types']]
export interface FakeStore {
  image?: unknown | null // The compiled image JSON; null when the store has emitted none yet.
  values?: ValueDocument[]
  // Ticket 1666: the profiles' stored person state, and the world revision app_image reports (3 unless given).
  state?: StateRow[]
  revision?: number
  // A procedure's raw reply text and HTTP status, replacing the encoded one.
  reply?: Partial<Record<Procedure, { status?: number; body: string }>>
  unreachable?: boolean
  // Ticket 1666: only apply_change_set fails to reach the store (reads still answer).
  unreachableWrites?: boolean
  // Ticket 1666: milliseconds each reply waits, so overlapping writes can be probed.
  latency?: number
  // The store's origin; STORE unless given (a browser test serves the store from the app's own origin).
  at?: string
  // Ticket 2759: the change set log the store already holds, oldest first.
  history?: HistoryEntry[]
  // 12d: the stored lasting values.
  lasting?: LastingRow[]
  // Goal 24c: the store's rollback plan for a revision and the capsules asked (none: only the listing).
  rollback?: (revision: number, capsules: string[]) => { listed?: PlannedJson[]; chosen?: PlannedJson[]; refusals?: string[] }
  // Goal 24d: the image the store draws as of a revision for a person, or the reason it refuses.
  asOfImage?: (revision: number, person: string | undefined) => unknown
  // Goal 24e: the reason the store refuses a capsule's live-state record (a secret capsule or value), if it does.
  liveRefusal?: (capsule: string, record: Record<string, unknown>) => string | undefined
  // Goal 25c: the effect requests the store already holds, as effect_requests gives them (state as stored: awaiting, done,
  // failed or refused).
  requests?: RequestRow[]
}
// Goal 25c: an effect request as the store keeps it (EffectRequest in fork/capsule-store/src/lib.rs), ports as JSON text.
export interface RequestRow { id: number; profile: string; revision: number; effect: string; ports: string; state: string
  made_ms: number; expires_ms: number; ended_ms: number; reason: string }
// Each requestable effect's port names and its request lifetime, as the shipped core catalogue gives them.
const REQUESTABLE = new Map(core.effects.flatMap(e => 'request_lifetime_ms' in e
  ? [[e.id, { ports: e.ports.map(p => p.name), lifetime: e.request_lifetime_ms as number }] as const] : []))
// Goal 24e: a live-state row as the store keeps it (LiveRecord in fork/capsule-store/src/lib.rs), its parts as JSON text.
export interface LiveRow { seq: number; profile: string; capsule: string; time_ms: number; state: string; bounds: string; signals: string
  held_ms: number; span_ms: number }
// Where a capsule's rows (seq order) still cover at `now`, as the store's live_cover: how many of the oldest a span lets
// go, and the first time covered. A row covers its time to its held_ms.
function liveCover(rows: LiveRow[], now: number): [number, number] {
  const last = rows.at(-1)
  if (!last) return [0, 0]
  if (!last.span_ms) return [0, rows[0].time_ms]
  const from = Math.max(0, now - last.span_ms)
  let gone = rows.findIndex(row => row.held_ms >= from)
  if (gone < 0) gone = rows.length
  return [gone, rows[gone] ? Math.max(rows[gone].time_ms, from) : from]
}
const TOKEN = /^[a-z][a-z0-9_-]{0,63}$/
// A refusal as the store's reducer returns it: HTTP 530 with the compiler's report (fork/capsule-store/run-fork.py).
const refused = (code: string, path: string, message: string) => new Response(JSON.stringify({ refusals: [{ phase: 'resolve', code,
  capsule: '', path, message, fix: '', nearest: [] }], skipped: [], documents: 0 }), { status: 530, headers: { 'Content-Type': 'application/json' } })
export interface Call { url: string; method?: string; body: unknown; headers: Record<string, string> }
export function fakeStore(store: FakeStore) {
  const calls: Call[] = []
  // The store's mutable world: its revision and person-state rows, changed only by an accepted apply_change_set.
  const world = { revision: store.revision ?? 3, state: (store.state ?? []).map(r => ({ ...r })), log: [...store.history ?? []],
    lasting: (store.lasting ?? []).map(r => ({ ...r })) }
  // The text of each change set it accepted, by the revision it made; entries given in history have none.
  const kept = new Map<number, Record<string, unknown>>()
  // Goal 24e: the live-state rows the store keeps, in seq order.
  const live: LiveRow[] = []
  // Goal 25c: the effect requests it keeps, in id order.
  const requests: RequestRow[] = (store.requests ?? []).map(r => ({ ...r }))
  // A stored value's address, keyed as the store's setting_id keys it, and a kept change set's set and reset entries.
  const address = (doc: Partial<ValueDocument>) => JSON.stringify([doc.capsule, doc.setting, doc.scope, doc.scope === 'personal' ? doc.person : null,
    doc.scope === 'locale' ? doc.locale : null])
  const sets = (change: Record<string, unknown> | undefined) => (Array.isArray(change?.set) ? change.set : []) as { value: ValueDocument; replaces_revision: number | null }[]
  const resets = (change: Record<string, unknown> | undefined) => (Array.isArray(change?.reset) ? change.reset : []) as (Partial<ValueDocument> & { revision: number })[]
  // A logged entry as person may see it - its set and reset counts only theirs and the shared ones - or none when it holds
  // set or reset entries and every one is someone else's, as the store's history leaves such a change set out.
  const shownTo = (e: HistoryEntry, person: string | undefined): HistoryEntry | undefined => {
    const change = kept.get(e.revision)
    if (!change) return e
    const mine = (doc: Partial<ValueDocument>) => doc.scope !== 'personal' || (person !== undefined && doc.person === person)
    const set = sets(change).filter(entry => mine(entry.value)).length, reset = resets(change).filter(mine).length
    const counts = { ...e.counts, set, reset }
    const others = set < sets(change).length || reset < resets(change).length
    return others && HISTORY_COUNTS.every(count => counts[count] === 0) ? undefined : { ...e, counts }
  }
  // The value the newest kept set before `before` wrote at the address as that stored revision.
  const written = (key: string, stored: number, before: number) => [...kept].filter(([made]) => made < before).reverse()
    .map(([, c]) => sets(c).find(e => address(e.value) === key && e.value.revision === stored)?.value).find(Boolean)
  const at = store.at ?? STORE
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ url, method: init.method, body, headers: Object.fromEntries(new Headers(init.headers).entries()) })
    if (store.latency) await new Promise(resolve => setTimeout(resolve, store.latency))
    if (store.unreachable) throw new TypeError('Failed to fetch')
    const name = /\/v1\/database\/[^/]+\/call\/([a-z_]+)$/.exec(url)?.[1] as Procedure | undefined
    if (!url.startsWith(at + '/v1/database/') || init.method !== 'POST' || !name ||
        !['app_image', 'setting_values', 'person_state', 'apply_change_set', 'read_world_revision', 'history', 'undo_change_set',
          'setting_values_as_of', 'setting_values_as_of_time', 'lasting', 'rollback_plan', 'rollback_capsules', 'image_as_of',
          'record_live_state', 'live_history_as_of', 'apply_command', 'settle_request', 'effect_requests', 'client_world'].includes(name))
      return new Response('not found', { status: 404 })
    if (['apply_change_set', 'undo_change_set', 'rollback_capsules', 'apply_command', 'settle_request'].includes(name) && store.unreachableWrites)
      throw new TypeError('Failed to fetch')
    const raw = store.reply?.[name]
    if (raw) return new Response(raw.body, { status: raw.status ?? 200, headers: { 'Content-Type': 'application/json' } })
    if (name === 'app_image' && store.image === undefined) throw Error('fakeStore: no image configured')
    let reply: unknown
    if (name === 'app_image') {
      if (!Array.isArray(body) || body.length !== 0) return new Response('app_image takes no arguments', { status: 400 })
      reply = option(store.image === null ? undefined : [0, world.revision, JSON.stringify(store.image)])
    } else if (name === 'client_world') {
      // Goal 26b: the fake holds an image and values, not the documents a world is built from, so it gives none, as a
      // store refuses one it can't build; the app then sends change sets unchecked (src/precheck.ts).
      reply = [1, 'The fake store holds no documents, so it has no world to give.']
    } else if (name === 'read_world_revision') {
      // Ticket 1741: the store's WorldRevision row; the fake emits its image at every world revision, as app_image says.
      if (!Array.isArray(body) || body.length !== 0) return new Response('read_world_revision takes no arguments', { status: 400 })
      reply = option([0, world.revision, option(store.image === null ? undefined : world.revision)])
    } else if (name === 'history') {
      // history(limit, person): the newest entries the person may see first, never a change set's text (REQ-0022, REQ-0045).
      const person = Array.isArray(body) && body.length === 2 ? argument(body[1]) : false
      if (!Array.isArray(body) || person === false || !Number.isSafeInteger(body[0]) || body[0] < 0 || body[0] > 0xffffffff)
        return new Response('history takes a u32 limit and an optional person', { status: 400 })
      const seen = [...world.log].reverse().flatMap(e => shownTo(e, person) ?? [])
      reply = [0, seen.slice(0, body[0]).map(e => [e.revision, e.name, [e.made_by.kind, e.made_by.id], e.saved_ms,
        e.intent, HISTORY_COUNTS.map(count => e.counts[count])])]
    } else if (name === 'undo_change_set') {
      if (!Array.isArray(body) || body.length !== 2 || !Number.isSafeInteger(body[0]) || body[0] < 1 || typeof body[1] !== 'string')
        return new Response('undo_change_set takes a u64 revision and a profile', { status: 400 })
      const [revision, profile] = body as [number, string], at = `undo.${revision}`
      const entry = world.log.find(e => e.revision === revision)
      if (!entry) return refused('R_UNDO', at, `No saved change has revision ${revision}`)
      if (entry.made_by.kind !== 'person' || entry.made_by.id !== profile)
        return refused('R_UNDO', at, `Revision ${revision} isn't ${profile}'s own change; only the person who made a change can undo it`)
      const kinds = [...new Set(UNDO_REFUSES.filter(([count]) => entry.counts[count] > 0).map(([, kind]) => kind))]
      if (kinds.length) return refused('R_UNDO', at, `This change can't be undone yet: it changes ${kinds.join(', ')}`)
      if (!entry.counts.set && !entry.counts.reset) return refused('R_UNDO', at, `Revision ${revision} changes no values, so there is nothing to undo`)
      const before = () => refused('R_UNDO', at, `History doesn't reach back to the value before revision ${revision}`)
      const change = kept.get(revision)
      if (!change) return before()
      const changed = (doc: Partial<ValueDocument>) => {
        const key = address(doc), later = [...kept].filter(([made]) => made > revision).reverse()
          .find(([, c]) => sets(c).some(e => address(e.value) === key) || resets(c).some(e => address(e) === key))
        return refused('R_UNDO', at, `${doc.capsule} ${doc.setting} changed again at revision ${later?.[0] ?? world.revision}; undo that first`)
      }
      const values = store.values ??= [], now = Date.now(), set: unknown[] = [], reset: unknown[] = []
      const back = (doc: ValueDocument, stored: number) => ({ ...doc, revision: stored, changed_ms: now, changed_by: profile })
      for (const { value, replaces_revision } of sets(change)) {
        const held = values.find(v => address(v) === address(value))
        if (!held || held.revision !== value.revision || JSON.stringify(held) !== JSON.stringify(value)) return changed(value)
        if (replaces_revision === null) {
          reset.push({ capsule: value.capsule, setting: value.setting, scope: value.scope, ...(value.scope === 'personal' ? { person: value.person } : {}),
            ...(value.scope === 'locale' ? { locale: value.locale } : {}), revision: value.revision })
          continue
        }
        const old = written(address(value), replaces_revision, revision)
        if (!old) return before()
        set.push({ value: back(old, value.revision + 1), replaces_revision: value.revision })
      }
      for (const gone of resets(change)) {
        if (values.some(v => address(v) === address(gone))) return changed(gone)
        const old = written(address(gone), gone.revision, revision)
        if (!old) return before()
        set.push({ value: back(old, 1), replaces_revision: null })
      }
      const undo = { schema: 'capsuleer/change-set@1', id: at, made_by: { kind: 'person', id: profile }, intent: `Undo revision ${revision}`,
        base_world_revision: world.revision, check_only: false, put: [], delete: [], text: {}, state: [], set, reset }
      return fetch(url.replace(/undo_change_set$/, 'apply_change_set'), { method: 'POST', headers: init.headers,
        body: JSON.stringify([at, JSON.stringify(undo)]) })
    } else if (name === 'setting_values_as_of_time') {
      if (!Array.isArray(body) || body.length !== 3 || !Number.isSafeInteger(body[0]) || body[0] < 0 || argument(body[1]) === false || argument(body[2]) === false)
        return new Response('setting_values_as_of_time takes a u64 time and two optional strings', { status: 400 })
      // Only the entries history shows the person count, for the answer and for the range a refusal names.
      const time = body[0] as number, now = Date.now(), shown = world.log.filter(e => shownTo(e, argument(body[2]) as string | undefined))
      const oldest = shown[0], range = oldest && `your history covers saved times ${oldest.saved_ms} to ${now} (milliseconds since 1970)`
      if (!oldest) reply = [1, `History holds no saved changes you can see yet, so it can't look back to time ${time}`]
      else if (time < oldest.saved_ms) reply = [1, `Time ${time} is before your history began; ${range}`]
      else if (time > now) reply = [1, `Time ${time} is after now; ${range}`]
      else {
        const by = shown.findIndex(e => e.saved_ms > time), revision = shown[(by < 0 ? shown.length : by) - 1].revision
        return fetch(url.replace(/_time$/, ''), { method: 'POST', headers: init.headers, body: JSON.stringify([revision, body[1], body[2]]) })
      }
    } else if (name === 'apply_command') {
      // apply_command(name, change_set, profile, requests), as the store's: each request is {effect, ports} of an effect a
      // command can request, with exactly its ports as strings; then the change set is applied as apply_change_set applies
      // it, and only once it is accepted are the requests kept, awaiting, at the revision it made. A refusal keeps nothing.
      if (!Array.isArray(body) || body.length !== 4 || !body.every(a => typeof a === 'string'))
        return new Response('apply_command takes four strings', { status: 400 })
      const [named, text, profile, asked] = body as string[]
      const no = (reason: string) => new Response(reason, { status: 530 })
      if (!profile) return no('A command\'s requests need the profile they are for.')
      let list: unknown
      try { list = JSON.parse(asked) } catch { return no('A command\'s requests are not JSON') }
      if (!Array.isArray(list)) return no('A command\'s requests are a JSON array.')
      for (const [at, request] of list.entries()) {
        const effect = REQUESTABLE.get(request?.effect), ports = request?.ports
        if (!effect || typeof ports !== 'object' || ports === null || Object.keys(request).length !== 2) return no(`Request ${at} is not {effect, ports}.`)
        if (Object.keys(ports).sort().join() !== [...effect.ports].sort().join() || !Object.values(ports).every(v => typeof v === 'string' && v !== ''))
          return no(`Request ${at}: ${request.effect} takes exactly its ports ${effect.ports.join(', ')}.`)
      }
      const applied = await fetch(url.replace(/apply_command$/, 'apply_change_set'), { method: 'POST', headers: init.headers, body: JSON.stringify([named, text]) })
      if (!applied.ok) return applied
      const now = Date.now()
      for (const { effect, ports } of list as { effect: string; ports: Record<string, string> }[])
        requests.push({ id: (requests.at(-1)?.id ?? 0) + 1, profile, revision: world.revision, effect, ports: JSON.stringify(ports),
          state: 'awaiting', made_ms: now, expires_ms: now + REQUESTABLE.get(effect)!.lifetime, ended_ms: 0, reason: '' })
      return applied
    } else if (name === 'settle_request') {
      // settle_request(id, profile, state, reason), as the store's: the profile's awaiting request, before its expiry, as
      // done or refused with no reason, or failed with one.
      if (!Array.isArray(body) || body.length !== 4 || !Number.isSafeInteger(body[0]) || !body.slice(1).every(a => typeof a === 'string'))
        return new Response('settle_request takes a u64 and three strings', { status: 400 })
      const [id, profile, state, reason] = body as [number, string, string, string]
      const no = (text: string) => new Response(text, { status: 530 }), now = Date.now()
      const request = requests.find(r => r.id === id && r.profile === profile)
      if (!request) return no(`"${profile}" has no effect request ${id}.`)
      if (!['done', 'failed', 'refused'].includes(state)) return no(`An effect request settles as done, failed or refused, not "${state}".`)
      if (state === 'failed' ? !reason : reason) return no(state === 'failed' ? 'A failed effect request names why it failed.' : `A ${state} effect request takes no reason.`)
      if (request.state !== 'awaiting') return no(`Effect request ${id} is already ${request.state}.`)
      if (now >= request.expires_ms) return no(`Effect request ${id} expired before it was settled.`)
      Object.assign(request, { state, reason, ended_ms: now })
      return new Response('', { status: 200 })
    } else if (name === 'effect_requests') {
      // effect_requests(profile, since_ms): the profile's requests awaiting or ended at or after since_ms, one past its
      // expiry as expired at its expiry.
      if (!Array.isArray(body) || body.length !== 2 || typeof body[0] !== 'string' || !Number.isSafeInteger(body[1]))
        return new Response('effect_requests takes a string and a u64', { status: 400 })
      const now = Date.now()
      reply = requests.filter(r => r.profile === body[0]).map(r => r.state === 'awaiting' && now >= r.expires_ms
        ? { ...r, state: 'expired', ended_ms: r.expires_ms } : r).filter(r => r.state === 'awaiting' || r.ended_ms >= body[1])
        .map(r => [r.id, r.profile, r.revision, r.effect, r.ports, r.state, r.made_ms, r.expires_ms, r.ended_ms, r.reason])
    } else if (name === 'record_live_state') {
      // record_live_state(profile, capsule, record, retention, fresh), as the store's: stamps the time; unless fresh, moves
      // the capsule's last record's held_ms to now and adds none when the record equals it; and drops what the retention
      // lets go; a refusal is HTTP 530 with its text.
      if (!Array.isArray(body) || body.length !== 5 || !body.slice(0, 4).every(a => typeof a === 'string') || typeof body[4] !== 'boolean')
        return new Response('record_live_state takes four strings and a bool', { status: 400 })
      const [profile, capsule, text, keepText] = body as string[], fresh = body[4] as boolean
      const no = (reason: string) => new Response(reason, { status: 530 })
      const record = JSON.parse(text) as Record<string, unknown>, keep = JSON.parse(keepText) as Record<string, unknown>
      if (!profile) return no('A live-state record names its profile')
      if (Object.keys(record).sort().join() !== 'box,signals,state') return no('A live-state record is {state, box, signals}')
      if (keep.keep === 'session' || keep.keep === 'device') return no('A session or device history is kept in the app, never in the store')
      const refusal = store.liveRefusal?.(capsule, record)
      if (refusal) return no(refusal)
      const rows = live.filter(r => r.profile === profile && r.capsule === capsule), last = rows.at(-1)
      const parts = [JSON.stringify(record.state), JSON.stringify(record.box), JSON.stringify(record.signals)]
      const now = Date.now(), span_ms = keep.keep === 'span' ? keep.span_ms as number : 0
      if (last && !fresh) last.held_ms = Math.max(last.held_ms, now)
      if (last && !fresh && JSON.stringify([JSON.parse(last.state), JSON.parse(last.bounds), JSON.parse(last.signals)]) === JSON.stringify(parts.map(p => JSON.parse(p)))) {
        last.span_ms = span_ms
      } else {
        const row = { seq: (live.at(-1)?.seq ?? 0) + 1, profile, capsule, time_ms: now, state: parts[0], bounds: parts[1], signals: parts[2], held_ms: now, span_ms }
        live.push(row); rows.push(row)
      }
      const gone = keep.keep === 'count' ? Math.max(0, rows.length - (keep.count as number)) : keep.keep === 'span' ? liveCover(rows, now)[0] : 0
      for (const row of rows.slice(0, gone)) live.splice(live.indexOf(row), 1)
      return new Response('', { status: 200 })
    } else if (name === 'live_history_as_of') {
      // live_history_as_of(capsule, time_ms, profile), as the store's: [0, row], the profile's last record by then, or
      // [1, reason] naming the times its history covers (and the gap a time falls in), or that it has none.
      if (!Array.isArray(body) || body.length !== 3 || typeof body[0] !== 'string' || !Number.isSafeInteger(body[1]) || body[1] < 0 ||
          typeof body[2] !== 'string') return new Response('live_history_as_of takes a string, a u64 and a string', { status: 400 })
      const [capsule, time, profile] = body as [string, number, string]
      const all = live.filter(r => r.profile === profile && r.capsule === capsule)
      const [gone, start] = liveCover(all, Date.now()), rows = all.slice(gone), end = rows.at(-1)?.held_ms
      const range = `its live history covers ${start} to ${end} (milliseconds since 1970)`
      let at = rows.length - 1
      while (at > 0 && rows[at].time_ms > time) at -= 1
      const row = rows[at]
      reply = end === undefined ? [1, `${capsule} has no live history for ${profile}, so nothing is known of time ${time}`]
        : time < start ? [1, `Time ${time} is before ${capsule}'s live history began; ${range}`]
        : time > end ? [1, `Time ${time} is after ${capsule}'s last live-state record; ${range}`]
        : time > row.held_ms ? [1, `Time ${time} is in a gap in ${capsule}'s live history, from ${row.held_ms} to ${rows[at + 1].time_ms}, when the app wasn't showing it; ${range}`]
        : [0, [row!.seq, row!.profile, row!.capsule, row!.time_ms, row!.state, row!.bounds, row!.signals, row!.held_ms, row!.span_ms]]
    } else if (name === 'image_as_of') {
      // image_as_of(revision, person), as the store's: [0, [0, revision, image]], or [1, reason] when it can't redraw it.
      const person = Array.isArray(body) && body.length === 2 ? argument(body[1]) : false
      if (!Array.isArray(body) || !Number.isSafeInteger(body[0]) || body[0] < 0 || person === false)
        return new Response('image_as_of takes a u64 revision and an optional string', { status: 400 })
      const drawn = store.asOfImage ? store.asOfImage(body[0] as number, person) : `The fake store draws no revision`
      reply = typeof drawn === 'string' ? [1, drawn] : [0, [0, body[0], JSON.stringify(drawn)]]
    } else if (name === 'setting_values_as_of') {
      // setting_values_as_of(revision, capsule, person), as the store's: the values right after revision, from the current
      // ones with each later kept change set's set and reset entries undone, newest first, and what the log can't give,
      // named. The fake holds no setting catalogues, so it walks back no step; a history entry given without its text is a
      // revision the log lacks.
      const [capsule, person] = Array.isArray(body) && body.length === 3 ? body.slice(1).map(argument) : [false, false]
      if (!Array.isArray(body) || !Number.isSafeInteger(body[0]) || body[0] < 0 || capsule === false || person === false)
        return new Response('setting_values_as_of takes a u64 revision and two optional strings', { status: 400 })
      const revision = body[0] as number, oldest = world.log[0]?.revision, range = `the log covers revisions ${oldest} to ${world.revision}`
      const unknown: [string, ValueDocument | Partial<ValueDocument>][] = []
      let held: ValueDocument[] = [...store.values ?? []], gap: number | undefined
      const put = (key: string, doc: ValueDocument | undefined, gone: Partial<ValueDocument>, verb: string, r: number) => {
        const index = held.findIndex(v => address(v) === key)
        if (doc && index >= 0) held[index] = doc; else if (doc) held.push(doc); else if (index >= 0) held.splice(index, 1)
        if (!doc && verb) unknown.push([`It was written before the log began; revision ${r} ${verb} it`, gone])
      }
      for (let r = world.revision; r > revision && oldest !== undefined && revision >= oldest - 1; r--) {
        const change = kept.get(r)
        if (!change) { gap = r; break }
        for (const { value, replaces_revision } of sets(change))
          put(address(value), replaces_revision === null ? undefined : written(address(value), replaces_revision, r), value, replaces_revision === null ? '' : 'replaced', r)
        for (const gone of resets(change)) put(address(gone), written(address(gone), gone.revision, r), gone, 'reset', r)
      }
      const shown = (doc: Partial<ValueDocument>) => (capsule === undefined || doc.capsule === capsule) && (doc.scope !== 'personal' || (person !== undefined && doc.person === person))
      reply = oldest === undefined ? [1, `History holds no saved changes yet, so it can't look back to revision ${revision}`]
        : revision < oldest - 1 ? [1, `Revision ${revision} is before the log began; ${range}`]
        : revision > world.revision ? [1, `Revision ${revision} is after now; ${range}`]
        : gap !== undefined ? [1, `The log has no entry for revision ${gap}, so it can't look back past it`]
        : [0, [revision, held.filter(shown).map((doc, index) => row(doc, index)), unknown.filter(([, doc]) => shown(doc))
          .map(([reason, doc]) => [address(doc), doc.capsule, doc.setting, doc.scope, option(doc.scope === 'personal' ? doc.person : undefined),
            option(doc.scope === 'locale' ? doc.locale : undefined), reason]),
          // With no catalogue step, each value's current form is the value itself.
          held.filter(shown).map((doc, index) => [row(doc, index)[0], option(JSON.stringify(doc)), option(undefined)])]]
    } else if (name === 'rollback_plan' || name === 'rollback_capsules') {
      if (!Array.isArray(body) || body.length !== 3 || !Number.isSafeInteger(body[0]) || body[0] < 0 || !Array.isArray(body[1]) ||
          body[1].some(c => typeof c !== 'string') || typeof body[2] !== 'string')
        return new Response(`${name} takes a u64 revision, a list of strings and the change set text`, { status: 400 })
      const [revision, capsules] = body as [number, string[]]
      const plan = store.rollback?.(revision, capsules) ?? {}
      const chosen = plan.chosen ?? capsules.map(id => ({ id, now: true, then: 'present' as const }))
      const report = { refusals: (plan.refusals ?? []).map(message => ({ phase: 'resolve', code: 'R_ROLLBACK', capsule: '', path: `rollback.${revision}`,
        message, fix: '', nearest: [] })), skipped: [], documents: 0 }
      if (name === 'rollback_plan') reply = [0, JSON.stringify({ revision, listed: plan.listed ?? [], chosen, report })]
      else if (report.refusals.length) return new Response(JSON.stringify(report), { status: 530, headers: { 'Content-Type': 'application/json' } })
      else {
        let id: unknown
        try { id = JSON.parse(body[2]).id } catch { return refused('S_PARSE', `rollback.${revision}`, 'the change set is not JSON') }
        return fetch(url.replace(/rollback_capsules$/, 'apply_change_set'), { method: 'POST', headers: init.headers, body: JSON.stringify([id, body[2]]) })
      }
    } else if (name === 'person_state') {
      // person_state(profile, capsule) returns only that profile's rows, optionally for one capsule; with no profile,
      // nothing (ticket 1643, REQ-0022).
      const [profile, capsule] = Array.isArray(body) && body.length === 2 ? body.map(argument) : [false, false]
      if (profile === false || capsule === false) return new Response('person_state takes two optional strings', { status: 400 })
      reply = profile === undefined ? [] : world.state.filter(r => r.profile === profile && (capsule === undefined || r.capsule === capsule))
        .map(r => [JSON.stringify([r.capsule, r.field, r.profile]), r.profile, r.capsule, r.field,
          r.revision, JSON.stringify(r.value)])
    } else if (name === 'lasting') {
      // lasting(profile): the world's values and that profile's own, never another profile's (12d, REQ-0022).
      const [profile] = Array.isArray(body) && body.length === 1 ? body.map(argument) : [false]
      if (profile === false) return new Response('lasting takes one optional string', { status: 400 })
      reply = world.lasting.filter(r => r.profile === '' || (profile !== undefined && r.profile === profile))
        .map(r => [JSON.stringify([r.variable, r.instance || undefined, r.profile || undefined]), r.profile, r.variable, r.instance, r.revision,
          JSON.stringify(r.value)])
    } else if (name === 'apply_change_set') {
      // apply_change_set(name, change_set): the store checks a person-state change as the compiler does (tickets 1624,
      // 1643) and writes it, or refuses with HTTP 530 and writes nothing. A fold change carries only state entries.
      if (!Array.isArray(body) || body.length !== 2 || typeof body[0] !== 'string' || typeof body[1] !== 'string')
        return new Response('apply_change_set takes a name and the change set text', { status: 400 })
      let change: Record<string, unknown>
      try { change = JSON.parse(body[1]) } catch { return refused('S_PARSE', body[0], 'the change set is not JSON') }
      const required = ['schema', 'id', 'made_by', 'intent', 'base_world_revision', 'check_only', 'put', 'delete', 'text']
      if (change.schema !== 'capsuleer/change-set@1' || required.some(k => !Object.hasOwn(change, k)) || typeof change.check_only !== 'boolean' ||
          !Array.isArray(change.put) || !Array.isArray(change.delete) || typeof change.text !== 'object' || !TOKEN.test(String(change.id ?? '').split('.')[0]))
        return refused('S_SCHEMA', body[0], 'not a capsuleer/change-set@1 document')
      if (change.base_world_revision !== world.revision)
        return refused('R_WORLD_REVISION', body[0], `expected world revision ${String(change.base_world_revision)}, current revision ${world.revision}`)
      const capsules = (store.image as { capsules?: Record<string, { declaration?: { state_fields?: Record<string, { lifetime?: string; value_type?: { kind?: string } }> } }> })?.capsules ?? {}
      const entries = (Array.isArray(change.state) ? change.state : []) as Record<string, unknown>[]
      const seen = new Set<string>(), writes: StateRow[] = []
      for (const [i, entry] of entries.entries()) {
        const path = `${body[0]}.state[${i}]`, key = JSON.stringify([entry.capsule, entry.field, entry.profile])
        if (typeof entry.profile !== 'string' || !TOKEN.test(entry.profile)) return refused('S_SCHEMA', `${path}.profile`, 'profile is not a Token')
        if (seen.has(key)) return refused('R_DUPLICATE_STATE', path, `state ${key} occurs more than once in state/state_reset`)
        seen.add(key)
        const field = capsules[String(entry.capsule)]?.declaration?.state_fields?.[String(entry.field)]
        if (!field) return refused('R_STATE_FIELD', path, `state ${key}: undeclared state field ${String(entry.field)}`)
        if (field.lifetime !== 'person') return refused('R_STATE_LIFETIME', path, `state ${key}: only person-lifetime state can be stored`)
        if (field.value_type?.kind === 'bool' && typeof entry.value !== 'boolean') return refused('T_VALUE', `${path}.value`, 'expected true/false')
        const current = world.state.find(r => JSON.stringify([r.capsule, r.field, r.profile]) === key)
        if ((entry.replaces_revision ?? null) !== (current?.revision ?? null))
          return refused('R_REPLACES_REVISION', `${path}.replaces_revision`, `state ${key} replaces revision ${String(entry.replaces_revision)}, current revision ${current?.revision ?? null}`)
        writes.push({ capsule: String(entry.capsule), field: String(entry.field), profile: entry.profile, value: entry.value,
          revision: (current?.revision ?? 0) + 1 })
      }
      // 12d: lasting entries replace their address's stored revision; the fake doesn't check variables or lifetimes.
      const lastingWrites: LastingRow[] = []
      for (const [i, entry] of ((Array.isArray(change.lasting) ? change.lasting : []) as Record<string, unknown>[]).entries()) {
        const path = `${body[0]}.lasting[${i}]`, instance = String(entry.instance ?? ''), profile = String(entry.profile ?? '')
        if (profile !== '' && !TOKEN.test(profile)) return refused('S_SCHEMA', `${path}.profile`, 'profile is not a Token')
        const current = world.lasting.find(r => r.variable === entry.variable && r.instance === instance && r.profile === profile)
        if ((entry.replaces_revision ?? null) !== (current?.revision ?? null))
          return refused('R_REPLACES_REVISION', `${path}.replaces_revision`, `${String(entry.variable)} replaces revision ${String(entry.replaces_revision)}, current revision ${current?.revision ?? null}`)
        lastingWrites.push({ variable: String(entry.variable), instance, profile, value: entry.value, revision: (current?.revision ?? 0) + 1 })
      }
      const values = store.values ??= [], sets = (Array.isArray(change.set) ? change.set : []) as Record<string, unknown>[]
      const address = (doc: ValueDocument) => JSON.stringify([doc.capsule, doc.setting, doc.scope, doc.person ?? null, doc.locale ?? null])
      const madeBy = (change.made_by as { id?: unknown } | undefined)?.id, setWrites: ValueDocument[] = []
      for (const [i, entry] of sets.entries()) {
        const path = `${body[0]}.set[${i}]`, doc = entry.value as ValueDocument | undefined
        if (!doc || doc.schema !== 'capsuleer/setting-value@1' || !Object.hasOwn(entry, 'replaces_revision') || Object.keys(entry).length !== 2)
          return refused('S_SCHEMA', path, 'a set entry is { value, replaces_revision }')
        if (setWrites.some(w => address(w) === address(doc))) return refused('R_DUPLICATE_SET', path, `${address(doc)} occurs more than once in set`)
        if (doc.scope === 'personal' && doc.person !== madeBy) return refused('R_PERSON', `${path}.value.person`, 'a personal value belongs to the person who makes the change')
        const current = values.find(v => address(v) === address(doc))
        if ((entry.replaces_revision ?? null) !== (current?.revision ?? null))
          return refused('R_REPLACES_REVISION', `${path}.replaces_revision`, `${address(doc)} replaces revision ${String(entry.replaces_revision)}, current revision ${current?.revision ?? null}`)
        if (doc.revision !== (current?.revision ?? 0) + 1)
          return refused('R_REVISION', `${path}.value.revision`, `${address(doc)} must be revision ${(current?.revision ?? 0) + 1}`)
        setWrites.push(doc)
      }
      const resets = (Array.isArray(change.reset) ? change.reset : []) as Record<string, unknown>[], resetWrites: ValueDocument[] = []
      for (const [i, entry] of resets.entries()) {
        const path = `${body[0]}.reset[${i}]`, doc = entry as unknown as ValueDocument
        if (doc.scope === 'personal' && doc.person !== madeBy) return refused('R_PERSON', `${path}.person`, 'a personal value belongs to the person who makes the change')
        if (setWrites.some(w => address(w) === address(doc)) || resetWrites.some(w => address(w) === address(doc)))
          return refused('R_DUPLICATE_SET', path, `${address(doc)} occurs more than once in set/reset`)
        const current = values.find(v => address(v) === address(doc))
        if (!current || current.revision !== entry.revision)
          return refused('R_REPLACES_REVISION', `${path}.revision`, `${address(doc)} resets revision ${String(entry.revision)}, current revision ${current?.revision ?? null}`)
        resetWrites.push(doc)
      }
      const image = store.image as { capsules: Record<string, Record<string, unknown>>; text: Record<string, Record<string, unknown>> } | undefined
      const puts = change.put as { capsule: Record<string, unknown>; replaces_revision: unknown }[]
      const movedUp = (entry: { capsule: Record<string, unknown>; replaces_revision: unknown }) => {
        const held = image?.capsules[String(entry.capsule?.id)], declaration = held?.declaration as Record<string, unknown> | undefined
        const offer = held?.offer as { revision: number } | undefined, op = (entry.capsule?.logic as { op?: Record<string, unknown> } | undefined)?.op
        return offer !== undefined && declaration !== undefined && entry.replaces_revision === declaration.revision
          && entry.capsule.revision === (declaration.revision as number) + 1 && op?.revision === offer.revision
          && JSON.stringify({ ...entry.capsule, revision: 0, logic: undefined }) === JSON.stringify({ ...declaration, revision: 0, logic: undefined })
      }
      for (const [i, entry] of puts.entries()) {
        const path = `${body[0]}.put[${i}]`, capsule = entry.capsule, owner = capsule?.owner as { kind?: string; id?: string } | undefined
        if (movedUp(entry)) continue
        if ((capsule?.type as { id?: string } | undefined)?.id !== 'layout') return refused('S_SCHEMA', path, 'the fake store puts only named layouts')
        if (owner?.kind !== 'person' || owner.id !== madeBy) return refused('R_OWNER', `${path}.capsule.owner`, 'a named layout belongs to the person who saves it')
        if (entry.replaces_revision !== null || capsule.revision !== 1 || Object.hasOwn(image?.capsules ?? {}, String(capsule.id)))
          return refused('R_REPLACES_REVISION', `${path}.replaces_revision`, `${String(capsule.id)} already exists`)
      }
      // Goal 1: themes, checked as the store checks a theme (fork/capsule-store via capc): a held theme only at a newer
      // version, the default theme's token names and kinds, and every colour pair the CAS frame draws (core's frame_pairs),
      // refused with capc's T_CONTRAST wording, which names the theme and the pair. The image then carries the theme.
      const themes = (Array.isArray(change.themes) ? change.themes : []) as Theme[]
      const held = (store.image as { theme: Theme; themes?: Record<string, Theme> } | undefined)
      for (const [i, theme] of themes.entries()) {
        const path = `${body[0]}.themes[${i}]`, old = held?.themes?.[theme.id]
        if (old && theme.version <= old.version) return refused('R_THEME_VERSION', `${path}.version`,
          `theme ${theme.id} has version ${theme.version}, but the world holds version ${old.version}`)
        const kinds = (t: Theme) => JSON.stringify(Object.entries(t.tokens).map(([name, token]) => [name, token.kind]).sort())
        if (held && kinds(theme) !== kinds(held.theme)) return refused('T_TOKEN', `${path}.tokens`,
          `T_TOKEN: theme ${theme.id} must declare the same tokens, of the same kinds, as the theme ${held.theme.id}`)
        for (const pair of core.frame_pairs) {
          const need = pair.use === 'text' ? 4.5 : 3
          const ratio = contrast(String(theme.tokens[pair.foreground].value), String(theme.tokens[pair.background].value))
          if (ratio < need) return refused('T_CONTRAST', path, `T_CONTRAST: theme ${theme.id} frame pair ${pair.foreground} on ` +
            `${pair.background}: token(${pair.foreground}) against token(${pair.background}) is ${ratio.toFixed(2)}:1; requires ${need}:1`)
        }
      }
      if (change.check_only) return new Response('', { status: 200 })
      for (const theme of themes) held!.themes = { ...held!.themes, [theme.id]: theme }
      if (themes.length) for (const [locale, entries] of Object.entries(change.text as Record<string, Record<string, string>>))
        for (const [key, text] of Object.entries(entries)) (image!.text[locale] ??= {})[key] = { text, source: { text: locale, path: `/entries/${key}` } }
      for (const doc of resetWrites) values.splice(values.findIndex(v => address(v) === address(doc)), 1)
      for (const entry of puts) {
        const { capsule } = entry
        if (movedUp(entry)) {
          const { offer: _, ...held } = image!.capsules[String(capsule.id)]
          image!.capsules[String(capsule.id)] = { ...held, declaration: capsule }
          continue
        }
        const id = String(capsule.id), titleKey = (capsule.text as { title_key: string }).title_key
        const template = Object.values(image!.capsules).find(c => (c.declaration as { type: { id: string } }).type.id === 'layout')
        image!.capsules[id] = { capabilities: [], declaration: capsule, execution: null, ports: [],
          settings: structuredClone(template?.settings ?? {}), source: { capsule: id, path: '' }, text: capsule.text }
        for (const [locale, entries] of Object.entries(change.text as Record<string, Record<string, string>>))
          if (Object.hasOwn(entries, titleKey))
            (image!.text[locale] ??= {})[titleKey] = { text: entries[titleKey], source: { text: locale, path: `/entries/${titleKey}` } }
      }
      for (const write of writes) {
        world.state = world.state.filter(r => !(r.capsule === write.capsule && r.field === write.field && r.profile === write.profile))
        world.state.push(write)
      }
      for (const write of lastingWrites) {
        world.lasting = world.lasting.filter(r => !(r.variable === write.variable && r.instance === write.instance && r.profile === write.profile))
        world.lasting.push(write)
      }
      for (const doc of setWrites) {
        const index = values.findIndex(v => address(v) === address(doc))
        if (index < 0) values.push(doc); else values[index] = doc
      }
      world.revision += 1
      const made = change.made_by as { kind: string; id: string }, count = (field: string) => Array.isArray(change[field]) ? (change[field] as unknown[]).length : 0
      world.log.push({ revision: world.revision, name: body[0], made_by: { kind: made.kind, id: made.id }, saved_ms: Date.now(),
        intent: String(change.intent), counts: { put: count('put'), delete: count('delete'), set: count('set'), reset: count('reset'),
          text: Object.values(change.text as Record<string, Record<string, string>>).reduce((n, keys) => n + Object.keys(keys).length, 0),
          state: count('state') + count('state_reset') + count('lasting') + count('lasting_reset'), themes: count('themes'), catalogues: count('catalogues'), types: count('types') } })
      kept.set(world.revision, change)
      return new Response('', { status: 200 })
    } else {
      // setting_values(capsule, person) filters as the store does (lead's rule, ticket 1596): by capsule when given;
      // every non-personal value, plus only the given person's personal values. With no person, no personal values.
      const [capsule, person] = Array.isArray(body) && body.length === 2 ? body.map(argument) : [false, false]
      if (capsule === false || person === false) return new Response('setting_values takes two optional strings', { status: 400 })
      reply = (store.values ?? []).map((doc, index) => ({ doc, index }))
        .filter(({ doc }) => (capsule === undefined || doc.capsule === capsule) &&
          (doc.scope !== 'personal' || (person !== undefined && doc.person === person)))
        .map(({ doc, index }) => row(doc, index))
    }
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  const procedures = () => calls.map(call => /\/call\/([a-z_]+)$/.exec(call.url)?.[1])
  // Each setting_values call's decoded [capsule, person] arguments.
  const valueReads = () => calls.filter(call => call.url.endsWith('/call/setting_values') && Array.isArray(call.body))
    .map(call => (call.body as unknown[]).map(argument))
  // Ticket 1666: each apply_change_set call's parsed change set, and each person_state call's decoded arguments.
  const changeSets = () => calls.filter(call => call.url.endsWith('/call/apply_change_set') && Array.isArray(call.body))
    .map(call => JSON.parse((call.body as string[])[1]) as Record<string, unknown>)
  const stateReads = () => calls.filter(call => call.url.endsWith('/call/person_state') && Array.isArray(call.body))
    .map(call => (call.body as unknown[]).map(argument))
  // Another writer changing a row behind the app's back, as a second tab would.
  const write = (row: StateRow) => {
    world.state = world.state.filter(r => !(r.capsule === row.capsule && r.field === row.field && r.profile === row.profile))
    world.state.push(row); world.revision += 1
  }
  // Ticket 1901: another writer storing a setting value behind the app's back.
  const writeValue = (doc: ValueDocument) => {
    const values = store.values ??= [], key = (v: ValueDocument) => [v.capsule, v.setting, v.scope, v.person].join('\0')
    const index = values.findIndex(v => key(v) === key(doc))
    if (index < 0) values.push(doc); else values[index] = doc
    world.revision += 1
  }
  return { fetch, calls, procedures, valueReads, changeSets, stateReads, write, writeValue, world, live, requests }
}
