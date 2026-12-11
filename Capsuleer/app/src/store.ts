// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 REQ-0044 ARC-0012 ARC-0014 ARC-0021 IMP-0010 IMP-0012 IMP-0025
// trace: REQ-0040
// trace: REQ-0030 ARC-0015 IMP-0017
// trace: REQ-0031 IMP-0016
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// trace: REQ-0038
// trace: REQ-0015
// The capsule store client (ticket 1596). A loopback store's read procedures give the app its image and the stored
// setting values the active profile resolves with. Later write tickets add their calls here.
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import core from '../../capsuleer-schemas/catalogue/core.json'
import { LAYERS, object, opName, readImage, settingEntry, type AppImage, type Fields } from './image'
import { fitsSchema } from './keys'
import { compiledSource, machineStatesFor } from './capsule-machines'
import type { CommandEffect, StoredRow } from './runtime'
import { precheck, settle } from './precheck'
import { ConvexHttpClient } from 'convex/browser'
import { makeFunctionReference } from 'convex/server'
import { ConvexError } from 'convex/values'
import { failure, said } from './words'

// branch (REQ-0015): the app is drawn on that branch of the world, and the person works on it: every read of the world is
// the branch's and every change set is saved on it (onBranch), never in the shared world.
export interface StoreAddress { store: string; db: string; profile: string; fault?: 'layout-switch'; branch?: number }
// A stored setting-value document (capsuleer/setting-value@1), as the store keeps it.
export interface StoredValue {
  schema: 'capsuleer/setting-value@1'; capsule: string; setting: string
  scope: 'system' | 'shared' | 'personal' | 'locale' | 'override'
  value: unknown; person?: string; locale?: string; enabled?: boolean; revision: number
  // When it was saved, as the store's document says; with revision it names which save this value is (BRN-0120).
  changed_ms?: number
  // A secret value: records and histories say it changed, never what it is.
  secret?: boolean
}
export interface StoredValueError { capsule: string; setting: string; message: string }

// The stored values a profile's settings resolve with, as [store, capsule, setting, value] rows for the runtime: every
// shared and system value, the locale's, enabled overrides and the profile's own personal values, as the image's layers
// take them (the command bar's titles, and goal 15's tokens).
export const storedRows = (values: readonly StoredValue[], profile: string, locale: string): StoredRow[] => values.flatMap(v =>
  (v.scope === 'personal' && v.person !== profile) || (v.scope === 'override' && v.enabled !== true) ||
  (v.scope === 'locale' && v.locale !== locale) ? [] : [[v.scope, v.capsule, v.setting, v.value] as StoredRow])

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
// ?store=<url>&db=<database>&profile=<id>. No store parameter means the static image; a store that isn't loopback
// http(s) or at the page's own origin (REQ-0016: the world served to a tailnet, app/tailnet-gate.mjs, whose store is at
// the gate's /store), or a store without its db and profile, is refused before any request. &fault=layout-switch (goal 10,
// REQ-0038) makes every layout switch fail part way, so a person can watch the store refuse it whole and the shell keep
// its layout (src/layouts.tsx); any other fault is refused. &branch=<id> (REQ-0015) draws that branch of the world; it is
// a whole number from 1.
export function storeAddress(query: URLSearchParams): StoreAddress | undefined {
  if (!query.has('store')) return undefined
  let url: URL
  try { url = new URL(query.get('store') ?? '') } catch { throw failure('cas.store.address') }
  const own = typeof location !== 'undefined' && url.origin === location.origin
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !(LOOPBACK.has(url.hostname) || own) || url.username || url.password)
    throw failure('cas.store.address.own')
  const db = query.get('db'), profile = query.get('profile')
  if (!db) throw failure('cas.store.address.db')
  if (!profile) throw failure('cas.store.address.profile')
  const fault = query.get('fault')
  if (fault !== null && fault !== 'layout-switch')
    throw failure('cas.store.address.fault', { fault: JSON.stringify(fault) })
  const branch = query.get('branch')
  if (branch !== null && !/^[1-9][0-9]{0,14}$/.test(branch)) throw failure('cas.store.address.branch', { branch: JSON.stringify(branch) })
  return { store: url.origin + url.pathname.replace(/\/+$/, ''), db, profile, ...(fault ? { fault } : {}), ...(branch ? { branch: Number(branch) } : {}) }
}

type Fetcher =(input: string, init: RequestInit) => Promise<Response>
// The store's entry points (app/convex/store.ts) that write: Convex mutations. Every other one is a query.
const WRITES = new Set(['apply_change_set', 'apply_command', 'undo_change_set', 'rollback_capsules', 'record_live_state', 'settle_request',
  'request_effects', 'branch_open', 'branch_apply', 'branch_undo', 'promote_branch', 'discard_branch'])
// REQ-0015: the shared world's reads a branch answers as the world it has (crates/capsule-store/src/branch.rs BRANCH_READS).
// The person's own working state (folds, lasting values: BRN-0135, not what a change makes) stays the shared world's on a
// branch too, read there and saved there (personalOnly), so a person looking at someone else's branch still folds.
const BRANCH_READS = new Set(['app_image', 'setting_values', 'client_world', 'history'])
// Whether a change set holds only the person's own working state: person state and lasting values, nothing of the world.
function personalOnly(text: string): boolean {
  let change: unknown
  try { change = JSON.parse(text) } catch { return false }
  if (!object(change)) return false
  const empty = (field: string) => change[field] === undefined || (Array.isArray(change[field]) && change[field].length === 0)
  const words = change.text === undefined || (object(change.text) && Object.values(change.text).every(keys => object(keys) && Object.keys(keys).length === 0))
  return ['put', 'delete', 'set', 'reset', 'themes', 'catalogues', 'types'].every(empty) && words
    && ['state', 'state_reset', 'lasting', 'lasting_reset'].some(field => !empty(field))
}
// A call at an address on a branch, as the store makes it there: the world's reads are the branch's, its notice is the
// branch's, a change set is saved on the branch and an undo undoes a change on it. A command that asks for effects and a
// rollback aren't made on a branch; the rest (effect requests, live state, as-of reads, person state) are the store's own.
function onBranch(address: StoreAddress, name: string, args: Record<string, unknown>): [string, Record<string, unknown>] {
  const branch = address.branch
  if (branch === undefined) return [name, args]
  if (BRANCH_READS.has(name)) return ['branch_read', { branch, op: name, args }]
  switch (name) {
    case 'read_world_revision': return ['read_branch_revision', { branch }]
    case 'apply_command':
      if (args.requests !== '[]') throw failure('cas.branch.no_requests')
      return ['branch_apply', { branch, name: args.name, change_set: args.change_set }]
    case 'apply_change_set': return ['branch_apply', { branch, name: args.name, change_set: args.change_set }]
    case 'undo_change_set': return ['branch_undo', { branch, revision: args.revision, profile: args.profile, ...args.maker ? { maker: args.maker } : {} }]
    case 'rollback_capsules': case 'rollback_plan': throw failure('cas.branch.not_here')
    default: return [name, args]
  }
}
// Goal 28e: the entry points that keep and read file content in Convex file storage are actions.
const ACTIONS = new Set(['put_file', 'read_file'])
// The store's refusal of a call, with its reason: a compiler report's JSON for a refused change set, or the store's words.
export class StoreRefused extends Error {
  constructor(readonly reason: string, message: string) { super(message) }
}
// One store entry point through the Convex client's HTTP transport (ConvexHttpClient: POST <store>/api/query or
// /api/mutation), giving its value. A redirect could lead off loopback, so none is followed: fetch refuses it, and a reply
// that says it was redirected is refused too. A refusal (a ConvexError, whose data is the store's reason) is a
// StoreRefused; a write's names the compiler report's refusals, each led by its code (goal 10) unless its message
// already starts with it and a colon. keepalive lets a call made as the page goes away (goal 24e's last live-state
// record) outlive it.
// A change set is checked first against the world the app holds (goal 26b, src/precheck.ts): one the compiler refuses
// is refused here, with its codes, and not sent; once the store saves one, the held world takes it too.
async function call(address: StoreAddress, asked: string, given: Record<string, unknown>, fetcher: Fetcher, keepalive = false): Promise<unknown> {
  // apply_command (goal 25c) carries its change set as apply_change_set does.
  const change = (asked === 'apply_change_set' || asked === 'apply_command') && typeof given.name === 'string' && typeof given.change_set === 'string'
    ? [given.name, given.change_set] as const : undefined
  let [name, args] = onBranch(address, asked, given)
  // The person's own working state, made on a branch's view, is saved in the shared world, at its revision.
  if (address.branch !== undefined && asked === 'apply_change_set' && change && personalOnly(change[1])) {
    const { branch: _, ...plain } = address
    const at = worldRevisionRow(await call(plain, 'read_world_revision', {}, fetcher), said('cas.store.world_revision_row')).world
    ;[name, args] = [asked, { ...given, change_set: JSON.stringify({ ...JSON.parse(change[1]), base_world_revision: at }) }]
  }
  if (change) {
    const refused = await precheck(address, ...change)
    // The report goes with it, so a caller can say where each refusal is (src/script-text.ts names the line).
    if (refused !== undefined) throw new StoreRefused(refused, said('cas.store.prechecked', { reasons: refusalMessages(refused).join('; ') || said('cas.store.prechecked.compiler') }))
  }
  const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    // The browser refuses a keepalive call whose body is over its limit, so a larger one is sent as a plain call.
    const alive = keepalive && new TextEncoder().encode(typeof init?.body === 'string' ? init.body : '').length <= KEEPALIVE_BYTES
    let response: Response
    try { response = await fetcher(url, { ...init, redirect: 'error', ...(alive ? { keepalive } : {}) }) }
    catch (error) { throw failure('cas.store.unreachable', { store: address.store, reason: (error as Error).message }) }
    if (response.redirected || response.type === 'opaqueredirect' || (response.url !== '' && response.url !== new URL(url).href))
      throw failure('cas.store.redirected', { name, store: address.store })
    // 560 is Convex's reply for a function that threw: the client reads the refusal from it.
    if (!response.ok && response.status !== 560) throw failure('cas.store.http', { name, status: response.status })
    return response
  }
  const client = new ConvexHttpClient(address.store, { skipConvexDeploymentUrlCheck: true, fetch: guarded as typeof fetch, logger: false })
  // The store answers any web page, so every entry point but the revision notice takes its access key, which
  // scripts/cas.py gives the app through Vite (VITE_CAS_STORE_KEY). Without one the store refuses the call.
  const key: string | undefined = import.meta.env.VITE_CAS_STORE_KEY
  const sent = key && name !== 'read_world_revision' ? { ...args, key } : args
  let value: unknown
  try {
    value = WRITES.has(name) ? await client.mutation(makeFunctionReference<'mutation'>(`store:${name}`), sent)
      : ACTIONS.has(name) ? await client.action(makeFunctionReference<'action'>(`store:${name}`), sent)
      : await client.query(makeFunctionReference<'query'>(`store:${name}`), sent)
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error
    const reason = typeof error.data === 'string' ? error.data : JSON.stringify(error.data)
    if (!WRITES.has(name)) throw new StoreRefused(reason, reason)
    const messages = refusalMessages(reason)
    if (messages.length) throw new StoreRefused(reason, said('cas.store.refused_change', { reasons: messages.join('; ') }))
    // A write that refuses with its own reason (goal 24e's record_live_state) gives it as plain text.
    throw new StoreRefused(reason, said('cas.store.refused', { reason: reason.trim() }))
  }
  if (change) void settle(address, ...change)
  return value
}
// The refusals in a compiler report's text, each with its code; none when the text isn't a report.
function refusalMessages(text: string): string[] {
  let report: unknown
  try { report = JSON.parse(text) } catch { return [] }
  if (!object(report) || !Array.isArray(report.refusals)) return []
  return report.refusals.filter(r => object(r) && typeof r.message === 'string').map(r => {
    const { code, message } = r as { code?: unknown; message: string }
    return typeof code === 'string' && code !== '' && !message.startsWith(`${code}:`) ? `${code}: ${message}` : message
  })
}
// The Fetch standard's cap on the bodies of a page's keepalive calls under way (inflight keepalive bytes).
export const KEEPALIVE_BYTES = 65536
// A write: the store's value is nothing.
const post = async (address: StoreAddress, name: string, args: Record<string, unknown>, fetcher: Fetcher, keepalive = false) => {
  await call(address, name, args, fetcher, keepalive)
}
// A read's value, for src/precheck.ts's client_world.
export const callStore = (address: StoreAddress, name: string, args: Record<string, unknown>, fetcher: Fetcher = (input, init) => fetch(input, init)) =>
  call(address, name, args, fetcher)
// A read the store refused, with its reason; any other failure is thrown on.
async function read(address: StoreAddress, name: string, args: Record<string, unknown>, fetcher: Fetcher):
  Promise<{ value: unknown } | { refused: string }> {
  try { return { value: await call(address, name, args, fetcher) } }
  catch (error) { if (error instanceof StoreRefused) return { refused: error.reason }; throw error }
}

// The store's rows as its reads return them (crates/capsule-store/src/lib.rs): named fields, an absent value null.
const unsigned = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min
const text = (value: unknown): value is string => typeof value === 'string'
const textOrNull = (value: unknown) => value === null || typeof value === 'string'
function appImageRow(value: unknown): { revision: number; image: string } {
  if (!object(value) || value.singleton !== 0 || !text(value.image)) throw failure('cas.store.image_row.image')
  if (!unsigned(value.revision)) throw failure('cas.store.image_row.revision')
  return { revision: value.revision, image: value.image }
}
function settingValueRow(value: unknown, profile: string): StoredValue {
  if (!object(value) || !text(value.id) || !unsigned(value.document) || ![value.capsule, value.setting, value.scope].every(text) ||
      !textOrNull(value.person) || !textOrNull(value.locale) || !unsigned(value.revision, 1) || !text(value.body))
    throw failure('cas.store.value_row')
  return storedValue(value.body, profile)
}
function personStateRow(value: unknown, profile: string): StoredState {
  if (!object(value) || ![value.id, value.profile, value.capsule, value.field].every(text) || !unsigned(value.revision, 1) || !text(value.value))
    throw failure('cas.store.state_row')
  const { profile: owner, capsule, field, revision } = value as { profile: string; capsule: string; field: string; revision: number }
  if (owner !== profile) throw failure('cas.store.state_row.profile', { capsule, field })
  let parsed: unknown
  try { parsed = JSON.parse(value.value as string) } catch { throw failure('cas.store.state_row.json', { capsule, field }) }
  return { capsule, field, revision, value: parsed }
}
// LastingValue: id, profile ('' for a world value), variable, instance ('' for none), revision, value (JSON text).
function lastingRow(value: unknown, profile: string): StoredLasting {
  if (!object(value) || ![value.id, value.profile, value.variable, value.instance].every(text) || !unsigned(value.revision, 1) ||
      !text(value.value) || !value.variable) throw failure('cas.store.lasting_row')
  const { profile: owner, variable, instance, revision } = value as { profile: string; variable: string; instance: string; revision: number }
  if (owner !== '' && owner !== profile) throw failure('cas.store.lasting_row.profile', { variable })
  let parsed: unknown
  try { parsed = JSON.parse(value.value as string) } catch { throw failure('cas.store.lasting_row.json', { variable }) }
  return { variable, ...instance !== '' && { instance }, ...owner !== '' && { profile: owner }, value: parsed, revision }
}
// WorldRevision: world_revision and image_revision (null, read as -1, while no image is emitted), and image_changed, the
// revision whose emit last changed the image's text (#1118), when the store gives it.
function worldRevisionRow(value: unknown, message: string): { world: number; image: number; changed?: number } {
  if (!object(value) || value.singleton !== 0 || !unsigned(value.world_revision) ||
      !(value.image_revision === null || unsigned(value.image_revision)) ||
      !(value.image_changed === undefined || unsigned(value.image_changed))) throw Error(message)
  return { world: value.world_revision, image: value.image_revision === null ? -1 : value.image_revision as number,
    ...value.image_changed !== undefined && { changed: value.image_changed as number } }
}

// Stored values read from a file (goal 24f: the snapshot the screen check draws, as window.capsuleSnapshot gives it): a
// list of capsuleer/setting-value@1 documents, each checked as one the store sends for the profile; anything else is
// refused.
export function storedValues(documents: unknown, profile: string): StoredValue[] {
  if (!Array.isArray(documents)) throw failure('cas.store.values_file')
  return documents.map(document => storedValue(JSON.stringify(document), profile))
}

// A stored value document, checked against setting-value.schema.json and the fields its scope needs, as capc checks
// a stored value (policy.rs's value_unit): a personal value names its person, a locale value its locale, and only an
// override has enabled. The store sends no other person's personal values (REQ-0022), so one that arrives is refused.
function storedValue(body: unknown, profile: string): StoredValue {
  let doc: unknown
  try { doc = JSON.parse(String(body)) } catch { throw failure('cas.store.value.json') }
  if (!fitsSchema('urn:capsuleer:setting-value:1', undefined, doc))
    throw failure('cas.store.value.schema')
  const value = doc as unknown as StoredValue, at = { scope: value.scope, capsule: value.capsule, setting: value.setting }
  if (value.scope === 'personal' && !value.person) throw failure('cas.store.value.no_person', at)
  if (value.scope === 'locale' && !value.locale) throw failure('cas.store.value.no_locale', at)
  if (value.scope !== 'override' && Object.hasOwn(value, 'enabled')) throw failure('cas.store.value.enabled', at)
  if (value.scope === 'personal' && value.person !== profile) throw failure('cas.store.value.person', at)
  return value
}

// Read the active profile's settings independently of the image, for a world-only refresh.
export async function loadStoredValues(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<StoredValue[]> {
  const rows = await call(address, 'setting_values', { capsule: null, person: address.profile }, fetcher)
  if (!Array.isArray(rows)) throw failure('cas.store.reply.list', { name: 'setting_values' })
  return rows.map(entry => settingValueRow(entry, address.profile))
}

// The store's image, the world revision it was emitted at (a change set names it as its base), and the values the
// profile resolves with: every non-personal value and the profile's own personal values, which setting_values returns
// for that person (it never returns another person's). Anything missing or malformed is refused; no stale or guessed
// image is returned.
export async function loadStore(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<{ image: AppImage; revision: number; values: StoredValue[] }> {
  const reply = await call(address, 'app_image', {}, fetcher)
  if (reply === null) throw failure('cas.store.no_image')
  const row = appImageRow(reply)
  let parsed: unknown
  try { parsed = JSON.parse(row.image) } catch { throw failure('cas.store.image.json') }
  const image = await readImage(parsed)
  const values = await loadStoredValues(address, fetcher)
  return { image, revision: row.revision, values }
}

// Goal 24d (REQ-0045): the app as it stood right after revision, through the store's image_as_of: the image the store
// would have emitted then, for the profile, and the stored values the profile resolved with then (setting_values_as_of),
// which the app draws in place of now, read-only. Its reply is the AppImage row, or a refusal when the log can't give
// it (the reason names what). A refusal, a malformed reply, an image for another revision, or values the store can't
// give are refused; nothing is drawn from now in their place.
export async function imageAsOf(address: StoreAddress, revision: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<{ image: AppImage; values: StoredValue[] }> {
  if (!unsigned(revision)) throw failure('cas.store.revision')
  const reply = await read(address, 'image_as_of', { revision, person: address.profile }, fetcher)
  if ('refused' in reply) throw Error(reply.refused)
  const row = appImageRow(reply.value)
  if (row.revision !== revision) throw failure('cas.store.image_as_of.other', { sent: row.revision, revision })
  let parsed: unknown
  try { parsed = JSON.parse(row.image) } catch { throw failure('cas.store.image_as_of.json') }
  const image = await readImage(parsed)
  const asOf = await settingValuesAsOf(address, revision, fetcher)
  if (asOf.unknown.length) throw failure('cas.store.image_as_of.unknown', { revision, reasons: asOf.unknown.map(u => said('cas.store.image_as_of.unknown.one', { ...u })).join('; ') })
  return { image, values: asOf.values }
}

// Goal 24d: the History page's entries as they stood right after revision - the newest HISTORY_LIMIT the profile may see
// that were saved by then. Each later revision adds at most one entry, so when the newest HISTORY_LIMIT reach past it,
// reading as many more as the newest entry is past revision reaches every entry the page showed then.
export async function historyAsOf(address: StoreAddress, revision: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<HistoryEntry[]> {
  if (!unsigned(revision)) throw failure('cas.store.revision')
  let entries = await loadHistory(address, HISTORY_LIMIT, fetcher)
  const later = (entries[0]?.revision ?? revision) - revision
  if (entries.length === HISTORY_LIMIT && later > 0) entries = await loadHistory(address, HISTORY_LIMIT + later, fetcher)
  return entries.filter(entry => entry.revision <= revision).slice(0, HISTORY_LIMIT)
}

// How many times one save is sent while the store refuses it because a value moved since it was made (decision
// save-conflicts); before each next time the saver reads the store again and makes the save again over it (src/lasting.ts,
// src/command.tsx runCommand). The cap stops a livelock: another page or device that saves between every read and send
// would otherwise keep this save going for ever. At the cap the save shows as not kept.
export const ATTEMPTS = 3
// Whether a refusal says the world, or a stored row the save replaces, moved since the save was made.
export const moved = (error: unknown) => /\bR_(REPLACES|WORLD)_REVISION\b/.test(error instanceof Error ? error.message : String(error))

// The store's current world and image revisions, through read_world_revision (ticket 1741): the same public row the
// live subscription follows. image is -1 while the store has emitted no image. Anything malformed is refused.
export async function loadWorldRevision(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<{ world: number; image: number }> {
  const message = said('cas.store.world_revision_row')
  return worldRevisionRow(await call(address, 'read_world_revision', {}, fetcher), message)
}

// One saved change set as the store's history procedure summarises it (ticket 2759): never its text, which can carry
// another person's personal values (REQ-0022).
export const HISTORY_COUNTS = ['put', 'delete', 'set', 'reset', 'text', 'state', 'themes', 'catalogues', 'types'] as const
export interface HistoryEntry {
  revision: number; name: string; made_by: { kind: string; id: string }; saved_ms: number; intent: string
  counts: Record<typeof HISTORY_COUNTS[number], number>
}
// HistoryEntry in crates/capsule-store/src/lib.rs: revision, name, made_by {kind, id}, saved_ms, intent and counts.
function historyRow(value: unknown): HistoryEntry {
  const message = said('cas.store.history_row')
  const made = object(value) ? value.made_by : undefined, counts = object(value) ? value.counts : undefined
  if (!object(value) || !unsigned(value.revision, 1) || !text(value.name) || !object(made) || !text(made.kind) || !text(made.id) ||
      !unsigned(value.saved_ms) || !text(value.intent) || !object(counts) || Object.keys(counts).length !== HISTORY_COUNTS.length ||
      !HISTORY_COUNTS.every(count => unsigned(counts[count])))
    throw Error(message)
  return { revision: value.revision, name: value.name, made_by: { kind: made.kind, id: made.id }, saved_ms: value.saved_ms, intent: value.intent,
    counts: Object.fromEntries(HISTORY_COUNTS.map(count => [count, counts[count]])) as HistoryEntry['counts'] }
}
// The History page shows this many of the newest entries; older ones stay in the store for the rollback slice.
export const HISTORY_LIMIT = 100

// The newest saved change sets the profile may see, at most limit, newest first, through the store's history procedure
// (ticket 2759, goal 24): one holding only another profile's entries is left out, and each counts only the profile's own
// and shared entries, or a refusal when the store can't read its log. Anything malformed, or not newest first, is
// refused.
export async function loadHistory(address: StoreAddress, limit: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<HistoryEntry[]> {
  if (!unsigned(limit, 1) || limit > 0xffffffff) throw failure('cas.store.history.limit')
  const reply = await read(address, 'history', { limit, person: address.profile }, fetcher)
  if ('refused' in reply) throw failure('cas.store.history.refused', { reason: reply.refused })
  if (!Array.isArray(reply.value)) throw failure('cas.store.history.list')
  const entries = reply.value.map(historyRow)
  if (entries.length > limit || entries.some((entry, n) => n > 0 && entry.revision >= entries[n - 1].revision))
    throw failure('cas.store.history.order')
  return entries
}

// Undo (ticket 2782): the store undoes the profile's own saved change set at revision, or an agent's (BRN-0147), through its undo_change_set
// reducer, as one new change set that puts back what that set replaced. The store builds it from its log, so the app
// never reads a change set's text. It resolves when the store accepted it; a refusal (a value changed since, say) or an
// unreachable store rejects with the reason, and the store writes nothing.
export async function undoChangeSet(address: StoreAddress, revision: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<void> {
  if (!unsigned(revision, 1)) throw failure('cas.store.revision.one')
  await post(address, 'undo_change_set', { revision, profile: address.profile }, fetcher)
}

// REQ-0015: branches of the world. A branch holds change sets apart from the shared world (crates/capsule-store/src/
// branch.rs); these calls are the shared world's, whatever branch the app is drawn on.
export interface BranchSummary { id: number; made_by: { kind: string; id: string }; base: number; made_ms: number; changes: number; edited_ms: number }
const shared = (address: StoreAddress): StoreAddress => { const { branch: _, ...rest } = address; return rest }
// The store's branches read, each checked; anything malformed is refused.
export function branchRows(value: unknown): BranchSummary[] {
  if (!Array.isArray(value)) throw failure('cas.store.reply.list', { name: 'branches' })
  return value.map(row => {
    const made = object(row) ? row.made_by : undefined
    if (!object(row) || !unsigned(row.id, 1) || !object(made) || !text(made.kind) || !text(made.id) || !unsigned(row.base) || !unsigned(row.made_ms)
      || !unsigned(row.changes) || !unsigned(row.edited_ms)) throw failure('cas.store.branch_row')
    return { id: row.id, made_by: { kind: made.kind, id: made.id }, base: row.base, made_ms: row.made_ms, changes: row.changes, edited_ms: row.edited_ms }
  })
}
export async function loadBranches(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<BranchSummary[]> {
  return branchRows(await call(shared(address), 'branches', {}, fetcher))
}
// What a branch changes, as the store's branch_diff gives it: the capsules it makes, changes (the fields that differ) or
// deletes, the stored values it sets, changes or removes that the profile may read (a secret's value never), and the text
// it adds or changes, the themes and types it adds or changes, and the profile's own person state and the lasting values
// (the world's or the profile's own) it sets, changes or removes; or why it can't be promoted as it stands (refused, the
// store's report), with nothing else. Withheld names what Promote refuses: a step only a CAS release makes, someone
// else's own values (never listed), a kind of change the diff can't show (issue 1056).
export interface BranchDiff {
  // branch.changes: how many change sets the branch held when this diff was made, which a promote of it names.
  branch: { changes: number }; revision: number | null; refused: string | null
  capsules: { id: string; title: string | null; change: 'made' | 'changed' | 'deleted'; fields: string[] }[]
  values: { capsule: string; title: string | null; setting: string; scope: string; change: 'set' | 'changed' | 'removed'; value: unknown; secret: boolean }[]
  // The themes it adds or changes, titled by their labels (none from a store from before themes were listed).
  themes?: { id: string; title: string | null; change: 'added' | 'changed' }[]
  // Issue 1056; none from a store from before these were listed.
  types?: { id: string; title: string | null; change: 'added' | 'changed'; version: number }[]
  state?: { capsule: string; title: string | null; field: string; change: 'set' | 'changed' | 'removed'; value: unknown; secret: boolean }[]
  lasting?: { variable: string; title: string | null; instance: string; scope: 'world' | 'person'; change: 'set' | 'changed' | 'removed'; value: unknown; secret: boolean }[]
  withheld?: { change: number; kind: string; reason: 'release' | 'personal' | 'unknown' }[]
  text: { locale: string; key: string; change: 'added' | 'changed'; value: string | null }[]
}
export async function loadBranchDiff(address: StoreAddress, branch: number, locale: string, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<BranchDiff> {
  const reply = await call(shared(address), 'branch_diff', { branch, locale, person: address.profile }, fetcher)
  if (!object(reply) || !object(reply.branch) || !unsigned(reply.branch.changes) || !Array.isArray(reply.capsules) || !Array.isArray(reply.values) || !Array.isArray(reply.text)
    || !(reply.refused === null || text(reply.refused)) || !(reply.revision === null || unsigned(reply.revision))) throw failure('cas.store.branch_diff')
  return reply as unknown as BranchDiff
}
// A refusal's words: each refusal of a report, or the text itself when it isn't one.
export const refusalWords = (reason: string) => refusalMessages(reason).join('; ') || reason
// Opens a branch of the profile's own at the shared world's revision now; gives its id.
export async function openBranch(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<number> {
  const id = await call(shared(address), 'branch_open', { profile: address.profile }, fetcher)
  if (!unsigned(id, 1)) throw failure('cas.store.branch_row')
  return id
}
// Promotes a branch into the shared world, by the profile: each of its changes a revision of the shared world, in
// History; gives those revisions. `changes` is how many the diff shown to the person held (BranchDiff.branch.changes): a
// branch with more saved on it since, a conflict or a change that no longer fits rejects with the store's reasons, and
// nothing is written.
export async function promoteBranch(address: StoreAddress, branch: number, changes: number, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<number[]> {
  const made = await call(shared(address), 'promote_branch', { branch, profile: address.profile, changes }, fetcher)
  if (!Array.isArray(made) || !made.every(r => unsigned(r, 1))) throw failure('cas.store.branch_row')
  return made as number[]
}
// Discards a branch: it is dropped, and the shared world is untouched.
export async function discardBranch(address: StoreAddress, branch: number, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  await post(shared(address), 'discard_branch', { branch, profile: address.profile }, fetcher)
}

// A stored value the store's as-of read can't give (goal 7), with the store's reason: one from before its log began, or
// one a setting catalogue step since may have rewritten. A step that retired every value of a setting is named once, with
// an empty capsule and scope.
export interface UnknownValue { capsule: string; setting: string; scope: string; person?: string; locale?: string; reason: string }
// UnknownValue in crates/capsule-store/src/lib.rs: id, capsule, setting, scope, person and locale (or null), reason.
function unknownRow(value: unknown, profile: string): UnknownValue {
  const message = said('cas.store.as_of.unknown_row')
  if (!object(value) || ![value.id, value.capsule, value.setting, value.scope, value.reason].every(text) || !textOrNull(value.person) ||
      !textOrNull(value.locale)) throw Error(message)
  const { capsule, setting, scope, reason } = value as Record<string, string>
  const person = value.person as string | null ?? undefined, locale = value.locale as string | null ?? undefined
  if (scope === 'personal' && person !== profile) throw failure('cas.store.as_of.unknown_person', { capsule, setting })
  return { capsule, setting, scope, ...(person === undefined ? {} : { person }), ...(locale === undefined ? {} : { locale }), reason }
}
// One as-of value in the current setting catalogue's form (REQ-0046): its document carried through every catalogue step
// since (value), none when a step since retired it (neither), or why that can't be worked out (reason, naming the step).
export type ForwardValue = { value: StoredValue } | { retired: true } | { reason: string }
// ForwardValue in crates/capsule-store/src/lib.rs: id, body and reason (or null). Its id must be its value's.
function forwardRow(value: unknown, of: StoredValue, id: string, profile: string): ForwardValue {
  const message = said('cas.store.as_of.forward_row')
  if (!object(value) || value.id !== id || !textOrNull(value.body) || !textOrNull(value.reason)) throw Error(message)
  const body = value.body as string | null ?? undefined, reason = value.reason as string | null ?? undefined
  if (body !== undefined && reason !== undefined) throw Error(message)
  if (reason !== undefined) return { reason }
  if (body === undefined) return { retired: true }
  const now = storedValue(body, profile)
  if (now.capsule !== of.capsule || now.setting !== of.setting || now.scope !== of.scope || now.person !== of.person || now.locale !== of.locale)
    throw failure('cas.store.as_of.forward_other', { capsule: of.capsule, setting: of.setting })
  return { value: now }
}
// The stored values the profile resolved with right after revision was saved, through the store's setting_values_as_of
// (goal 7): the same values setting_values gave then, worked out by the store from its log, what it can't give, named,
// and each value's current form (forward, in the values' order), which a rollback compares and saves; or a refusal when
// the revision is outside the log (the reason names the range it covers). Anything malformed, for another revision or
// another person, is refused.
export type AsOf = { revision: number; values: StoredValue[]; unknown: UnknownValue[]; forward: ForwardValue[] }
export async function settingValuesAsOf(address: StoreAddress, revision: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<AsOf> {
  if (!unsigned(revision)) throw failure('cas.store.revision')
  const reply = await read(address, 'setting_values_as_of', { revision, capsule: null, person: address.profile }, fetcher)
  return asOfReply(reply, address.profile, 'setting_values_as_of', said('cas.store.when.revision', { revision }), found => found === revision)
}
// The same as of a time (goal 24, REQ-0045): the values that held at timeMs, milliseconds since 1970, at the last
// revision the store saved by then, through its setting_values_as_of_time. A time before the store's log began or after
// now is refused, with the store's reason naming the saved times its log covers; the app never falls back to now.
export async function settingValuesAsOfTime(address: StoreAddress, timeMs: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<AsOf> {
  // A Date holds at most 8.64e15 ms, so a later time has no date to name.
  if (!unsigned(timeMs) || timeMs > 8.64e15) throw failure('cas.store.time')
  const reply = await read(address, 'setting_values_as_of_time', { time_ms: timeMs, capsule: null, person: address.profile }, fetcher)
  const when = said('cas.store.when.time', { time: new Date(timeMs).toISOString() })
  if ('refused' in reply) {
    const message = said('cas.store.as_of.refused', { when, reason: reply.refused })
    const range = /^Time (\d+) is (before your history began|after now); your history covers saved times (\d+) to (\d+) \(milliseconds since 1970\)$/.exec(reply.refused)
    if (range && Number(range[1]) === timeMs)
      throw new OutsideHistory(message, range[2] === 'after now' ? 'after' : 'before', Number(range[3]), Number(range[4]))
    if (new RegExp(`^History holds no saved changes you can see yet, so it can't look back to time ${timeMs}$`).test(reply.refused))
      throw new OutsideHistory(message, 'empty')
  }
  return asOfReply(reply, address.profile, 'setting_values_as_of_time', when, found => unsigned(found, 1))
}
// A time the reader's history doesn't cover (goal 24b): before its oldest save or after now, with the saved times it
// covers (start, end), or a history with nothing to show. The message is the store's, for anyone not wording it.
export class OutsideHistory extends Error {
  constructor(message: string, readonly side: 'before' | 'after' | 'empty', readonly start?: number, readonly end?: number) { super(message) }
}

// Goal 24e (REQ-0045, decision live_state_history): a capsule's live state as the app records it - its resolved settings,
// its box in page pixels (null while it isn't drawn) and its switched-on signals - at a time in milliseconds since 1970.
export interface LiveBox { x: number; y: number; width: number; height: number }
// held_ms: the last time the app saw this state (recorded again, or until the next record while the app stayed open); a
// record covers its time to its held_ms (none: its time only).
export interface LiveRecord { time_ms: number; state: Record<string, unknown>; box: LiveBox | null; signals: Record<string, boolean | string>
  held_ms?: number }
// How long a capsule's live history is kept (state.history_keep): session and device in the app, the rest in the store.
export type Retention = { keep: 'person' | 'device' | 'session' } | { keep: 'count'; count: number } | { keep: 'span'; span_ms: number }
// What held at a time: the record then, or the range the history covers (and, for a time in a gap between one record's
// coverage and the next record, while the app wasn't showing the capsule, the gap from and to), or none kept.
export type LiveAnswer = { record: LiveRecord } | { outside: 'before' | 'after'; start: number; end: number }
  | { outside: 'gap'; start: number; end: number; from: number; to: number } | { empty: true }
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
// A record as the app keeps or the store returns it; anything else is refused.
export function liveRecord(value: unknown): LiveRecord {
  const message = said('cas.store.live_record')
  if (!object(value) || !unsigned(value.time_ms) || !object(value.state) || !object(value.signals) ||
      (value.held_ms !== undefined && !(unsigned(value.held_ms) && value.held_ms >= value.time_ms))) throw Error(message)
  const box = value.box
  if (box !== null && !(object(box) && ['x', 'y', 'width', 'height'].every(k => finite(box[k])) && (box.width as number) >= 0 &&
      (box.height as number) >= 0)) throw Error(message)
  if (!Object.values(value.signals).every(v => typeof v === 'boolean' || typeof v === 'string')) throw Error(message)
  return { time_ms: value.time_ms, state: value.state, box: box as LiveBox | null, signals: value.signals as LiveRecord['signals'],
    ...(value.held_ms !== undefined ? { held_ms: value.held_ms as number } : {}) }
}
// Records the profile's live state of a capsule in the store, kept as retention says (person, count or span); the store
// stamps the time, adds none when it equals the last record (that one's coverage then runs to now), and refuses a secret
// capsule or value, naming why. `fresh` is the first record this page sends for the capsule (or since its recording
// paused): it never moves an earlier record's coverage on, so the time the app wasn't showing it stays a gap. keepalive
// sends it as the page goes away.
export async function recordLiveState(address: StoreAddress, capsule: string, record: Omit<LiveRecord, 'time_ms' | 'held_ms'>, retention: Retention,
  fresh: boolean, fetcher: Fetcher = (input, init) => fetch(input, init), keepalive = false): Promise<void> {
  if (retention.keep === 'session' || retention.keep === 'device') throw failure('cas.store.live_kept_here')
  await post(address, 'record_live_state', { profile: address.profile, capsule, record: JSON.stringify(record), retention: JSON.stringify(retention), fresh },
    fetcher, keepalive)
}
// The profile's live state of a capsule at a time, through the store's live_history_as_of procedure: its row (LiveRecord in
// crates/capsule-store/src/lib.rs: seq, profile, capsule, time_ms, state, bounds, signals, held_ms, span_ms), or a refusal
// whose reason names the range the history covers (and the gap a time falls in) or that it has none. A row for another
// profile or capsule, or anything malformed, is refused.
export async function liveHistoryAsOf(address: StoreAddress, capsule: string, timeMs: number,
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<LiveAnswer> {
  if (!unsigned(timeMs) || timeMs > 8.64e15) throw failure('cas.store.time')
  const reply = await read(address, 'live_history_as_of', { capsule, time_ms: timeMs, profile: address.profile }, fetcher)
  if ('refused' in reply) {
    const reason = reply.refused, escaped = capsule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const range = new RegExp(`^Time ${timeMs} is (before|after) ${escaped}'s (?:live history began|last live-state record); its live history covers (\\d+) to (\\d+) \\(milliseconds since 1970\\)$`).exec(reason)
    if (range) return { outside: range[1] as 'before' | 'after', start: Number(range[2]), end: Number(range[3]) }
    const gap = new RegExp(`^Time ${timeMs} is in a gap in ${escaped}'s live history, from (\\d+) to (\\d+), when the app wasn't showing it; its live history covers (\\d+) to (\\d+) \\(milliseconds since 1970\\)$`).exec(reason)
    if (gap) return { outside: 'gap', from: Number(gap[1]), to: Number(gap[2]), start: Number(gap[3]), end: Number(gap[4]) }
    if (new RegExp(`^${escaped} has no live history for ${address.profile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, so nothing is known of time ${timeMs}$`).test(reason)) return { empty: true }
    throw failure('cas.store.live.refused', { capsule, reason })
  }
  const message = said('cas.store.live.reply')
  if (!object(reply.value) || !unsigned(reply.value.seq, 1)) throw Error(message)
  const { profile, capsule: row, time_ms: time, state, bounds, signals, held_ms: held, span_ms: span } = reply.value
  if (profile !== address.profile || row !== capsule || typeof state !== 'string' || typeof bounds !== 'string' || typeof signals !== 'string' ||
      !unsigned(span)) throw Error(message)
  let parts: [unknown, unknown, unknown]
  try { parts = [JSON.parse(state), JSON.parse(bounds), JSON.parse(signals)] } catch { throw Error(message) }
  const record = liveRecord({ time_ms: time, state: parts[0], box: parts[1], signals: parts[2], held_ms: held })
  if (record.time_ms > timeMs) throw Error(message)
  return { record }
}
// An as-of reply (SettingValuesAsOf: revision, values, unknown, forward), or its refusal. Anything malformed, for a
// revision that isn't the one asked for, or for another person, is refused.
function asOfReply(reply: { value: unknown } | { refused: string }, profile: string, procedure: string, when: string,
  wanted: (revision: unknown) => boolean): AsOf {
  if ('refused' in reply) throw failure('cas.store.as_of.refused', { when, reason: reply.refused })
  const v = reply.value
  if (!object(v) || !wanted(v.revision) || !Array.isArray(v.values) || !Array.isArray(v.unknown) || !Array.isArray(v.forward) ||
      v.forward.length !== v.values.length)
    throw failure('cas.store.as_of.reply', { procedure, when })
  const rows = v.values as unknown[], values = rows.map(entry => settingValueRow(entry, profile))
  return { revision: v.revision as number, values, unknown: (v.unknown as unknown[]).map(entry => unknownRow(entry, profile)),
    forward: (v.forward as unknown[]).map((entry, n) => forwardRow(entry, values[n], (rows[n] as { id: string }).id, profile)) }
}

// Rolling back (goal 7, REQ-0046): one change set at the given world revision, through apply_change_set, that makes the
// chosen values what they were as of an earlier revision. Each set entry puts back a document as the as-of read gave it,
// saved now by the profile (the next revision after the one it replaces, or 1 when none is stored), and each reset entry
// removes a value stored since, at its stored revision. It resolves when the store accepted the whole set; a refusal or an
// unreachable store rejects with the reason, and the store writes none of it.
// Goal 24c: with `definitions` (the revision and the capsules whose definitions go back too), the same change set goes
// through the store's rollback_capsules instead, which adds those definitions as they were then, and the capsules they
// need (rollbackPlan), and checks it all as one.
export type RollbackSet = { value: StoredValue; replaces_revision: number | null }[]
export type RollbackReset = { capsule: string; setting: string; scope: StoredValue['scope']; person?: string; locale?: string; revision: number }[]
export interface Definitions { revision: number; capsules: string[] }
function rollbackChange(address: StoreAddress, base: number, set: RollbackSet, reset: RollbackReset, intent: string) {
  const id = `rollback.${crypto.randomUUID()}`, now = Date.now()
  return { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [],
    set: set.map(({ value, replaces_revision }) => ({ replaces_revision,
      value: { ...value, revision: (replaces_revision ?? 0) + 1, changed_ms: now, changed_by: address.profile } })),
    reset: reset.map(({ capsule, setting, scope, person, locale, revision }) => ({ capsule, setting, scope,
      ...(scope === 'personal' ? { person } : {}), ...(scope === 'locale' ? { locale } : {}), revision })) }
}
export async function saveRollback(address: StoreAddress, base: number, set: RollbackSet, reset: RollbackReset,
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init), definitions?: Definitions): Promise<void> {
  const change = rollbackChange(address, base, set, reset, intent)
  if (definitions) await post(address, 'rollback_capsules', { revision: definitions.revision, capsules: definitions.capsules, change_set: JSON.stringify(change) }, fetcher)
  else await post(address, 'apply_change_set', { name: change.id, change_set: JSON.stringify(change) }, fetcher)
}

// A capsule in a rollback's plan (goal 24c, REQ-0046): whether it exists now, its definition as of the revision (present,
// absent, or unknown with the reason the log can't give it), and for one the store added, the capsule whose rollback
// added it, the reference's field, and the side holding it - refers: it names that capsule, which would be gone; needed:
// that capsule's definition then names it.
export interface PlannedCapsule { id: string; now: boolean; then: 'present' | 'absent' | 'unknown'; reason?: string
  addedBy?: { capsule: string; field: string; side: 'refers' | 'needed' } }
// The plan: every capsule a change set put or deleted since the revision (listed), those the rollback takes (chosen: the
// ones asked for, then each added), and why the store's check refuses it as chosen (none: it would save).
export interface RollbackPlan { revision: number; listed: PlannedCapsule[]; chosen: PlannedCapsule[]; refusals: string[] }
function planned(entry: unknown): PlannedCapsule {
  const by = object(entry) ? entry.added_by : undefined
  if (!object(entry) || typeof entry.id !== 'string' || typeof entry.now !== 'boolean' || !['present', 'absent', 'unknown'].includes(entry.then as string) ||
      (entry.then === 'unknown') !== (typeof entry.reason === 'string') || (entry.reason !== undefined && typeof entry.reason !== 'string') ||
      (by !== undefined && (!object(by) || typeof by.capsule !== 'string' || typeof by.field !== 'string' || !['refers', 'needed'].includes(by.side as string))))
    throw failure('cas.store.plan.capsule')
  return { id: entry.id, now: entry.now, then: entry.then as PlannedCapsule['then'], ...typeof entry.reason === 'string' ? { reason: entry.reason } : {},
    ...object(by) ? { addedBy: { capsule: by.capsule as string, field: by.field as string, side: by.side as 'refers' | 'needed' } } : {} }
}
// What rolling `capsules` back to `revision` with these values takes, through the store's rollback_plan, which checks it
// as rollback_capsules would and writes nothing. With no capsules and no values, it only lists. Definitions never leave
// the store: the plan names capsules. A refusal before anything is worked out (a revision outside the log) rejects.
export async function rollbackPlan(address: StoreAddress, revision: number, capsules: string[], base: number, set: RollbackSet,
  reset: RollbackReset, intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<RollbackPlan> {
  if (!unsigned(revision)) throw failure('cas.store.revision')
  const change = rollbackChange(address, base, set, reset, intent)
  const reply = await read(address, 'rollback_plan', { revision, capsules, change_set: JSON.stringify(change) }, fetcher)
  if ('refused' in reply) {
    const messages = refusalMessages(reply.refused)
    throw failure('cas.store.plan.refused', { revision, reason: messages.length ? messages.join('; ') : reply.refused })
  }
  let plan: unknown
  try { plan = typeof reply.value === 'string' ? JSON.parse(reply.value) : undefined }
  catch { plan = undefined }
  if (!object(plan) || plan.revision !== revision || !Array.isArray(plan.listed) || !Array.isArray(plan.chosen) || !object(plan.report) ||
    !Array.isArray(plan.report.refusals) || !plan.report.refusals.every(r => object(r) && typeof r.message === 'string'))
    throw failure('cas.store.plan.reply', { revision })
  return { revision, listed: plan.listed.map(planned), chosen: plan.chosen.map(planned), refusals: refusalMessages(JSON.stringify(plan.report)) }
}

// A person-state row the store keeps for the profile (ticket 1643): one per capsule and state field.
export interface StoredState { capsule: string; field: string; value: unknown; revision: number }
// The profile's person state, read once at load through person_state(profile, none). The store returns only that
// profile's rows (REQ-0022), so a row for another profile, or a malformed one, is refused.
export async function loadPersonState(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<StoredState[]> {
  const rows = await call(address, 'person_state', { profile: address.profile, capsule: null }, fetcher)
  if (!Array.isArray(rows)) throw failure('cas.store.reply.list', { name: 'person_state' })
  return rows.map(entry => personStateRow(entry, address.profile))
}

// Saves one person-state value for the profile: one change set (capsuleer/change-set@1) with a single state entry,
// at the given world revision, through the store's apply_change_set reducer. It resolves when the store accepted it
// (the field's revision is then replaces_revision + 1, and the world's one more); a refusal, an unreachable store or a
// profile that isn't a Token rejects with the reason, and the store writes nothing.
export async function saveState(address: StoreAddress, base: number, entry: { capsule: string; field: string; value: unknown; replaces_revision: number | null },
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  if (!TOKEN.test(address.profile)) throw failure('cas.store.profile.state', { profile: address.profile })
  const id = `state.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [{ ...entry, profile: address.profile }] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// A person- or world-lifetime variable value the store keeps (decision variable_lifetimes): one per variable, machine
// instance and profile. A world value has no profile and is everyone's; instance names the machine instance whose local
// it is, when it has one.
export interface StoredLasting { variable: string; instance?: string; profile?: string; value: unknown; revision: number }
// The world's lasting values and the profile's own, read through lasting(profile). The store returns no other profile's
// (REQ-0022), so a row for another profile, or a malformed one, is refused.
export async function loadLasting(address: StoreAddress, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<StoredLasting[]> {
  const rows = await call(address, 'lasting', { profile: address.profile }, fetcher)
  if (!Array.isArray(rows)) throw failure('cas.store.reply.list', { name: 'lasting' })
  return rows.map(entry => lastingRow(entry, address.profile))
}
// Saves lasting values for the profile: one change set whose lasting entries name the stored revision each replaces
// (null for a first write), at the given world revision. A person value is saved as the profile's; a world value has
// none. Person state a script's state_set wrote (goal 28c) goes in the same set, as the profile's state entries. It
// resolves when the store accepted the whole set, and the store writes none of it on a refusal. It goes out with
// keepalive (issue #935): the store drops a call whose page went away while it was under way, so without it a value
// changed just before the page was closed or reloaded was lost.
export async function saveLasting(address: StoreAddress, base: number,
  entries: { variable: string; instance?: string; lifetime: 'person' | 'world'; value: unknown; replaces_revision: number | null }[],
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init),
  state: { capsule: string; field: string; value: unknown; replaces_revision: number | null }[] = []): Promise<void> {
  if (!TOKEN.test(address.profile)) throw failure('cas.store.profile.values', { profile: address.profile })
  const id = `lasting.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {},
    lasting: entries.map(({ variable, instance, lifetime, value, replaces_revision }) => ({ variable,
      ...instance !== undefined && { instance }, ...lifetime === 'person' && { profile: address.profile }, value, replaces_revision })),
    ...state.length > 0 && { state: state.map(entry => ({ ...entry, profile: address.profile })) } }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher, true)
}

// Saves personal setting values for the profile (ticket 1901): one change set at the given world revision whose set
// entries each hold a whole capsuleer/setting-value@1 document and the stored revision it replaces (null when the
// profile has none yet; the document's revision is then 1, otherwise one more). It resolves when the store accepted
// all of them; a refusal or an unreachable store rejects with the reason, and the store writes none of them.
export async function saveSettings(address: StoreAddress, base: number,
  entries: { capsule: string; setting: string; value: unknown; replaces_revision: number | null }[],
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `settings.${crypto.randomUUID()}`, now = Date.now()
  const set = entries.map(({ capsule, setting, value, replaces_revision }) => ({ replaces_revision, value: {
    schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'personal', person: address.profile, value,
    revision: (replaces_revision ?? 0) + 1, changed_ms: now, changed_by: address.profile } }))
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [], set }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// Removes the profile's personal values of the given settings (tickets 1972 and 2029, Reset and Reset all): one change
// set at the given world revision with a reset entry per value, naming its address and the stored revision it removes.
// It resolves when the store accepted it; a refusal (a stale revision, say) or an unreachable store rejects with the
// reason, and the store removes nothing.
export async function resetSetting(address: StoreAddress, base: number, entries: { capsule: string; setting: string; revision: number }[],
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `settings.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [], set: [],
    reset: entries.map(entry => ({ capsule: entry.capsule, setting: entry.setting, scope: 'personal', person: address.profile,
      revision: entry.revision })) }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// Make default (ticket 2373): one change set at the given world revision that puts the profile's value as the setting's
// shared value (no person; null replaces_revision and revision 1 when none is stored yet, otherwise one more than the
// stored one) and removes the profile's personal value at its stored revision. It resolves when the store accepted both;
// a refusal (a stale revision, say) or an unreachable store rejects with the reason, and the store writes neither.
export async function makeDefault(address: StoreAddress, base: number,
  entry: { capsule: string; setting: string; value: unknown; replaces_revision: number | null; revision: number },
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `settings.${crypto.randomUUID()}`, { capsule, setting, value, replaces_revision, revision } = entry
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [],
    set: [{ replaces_revision, value: { schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'shared', value,
      revision: (replaces_revision ?? 0) + 1, changed_ms: Date.now(), changed_by: address.profile } }],
    reset: [{ capsule, setting, scope: 'personal', person: address.profile, revision }] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// Save layout (ticket 2580): one change set at the given world revision that puts the named layout capsule the profile
// saved (src/layouts.ts builds it, owned by the profile, at revision 1) with its title text, and writes nothing else. It
// resolves when the store accepted it; a refusal or an unreachable store rejects with the reason, and nothing is put.
export async function saveLayout(address: StoreAddress, base: number, capsule: Fields, text: Record<string, Record<string, string>>,
  intent: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `layouts.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [{ capsule, replaces_revision: null }], delete: [], text, state: [] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// A script edited as text (BRN-0111, src/script-text.ts): one change set at the given world revision with the puts, deletes
// and title text that make the script's capsules what the text says. It resolves when the store accepted it; a refusal,
// before sending or by the store, rejects with a StoreRefused whose reason is the compiler's report.
export async function saveScript(address: StoreAddress, base: number, edit: { put: { capsule: Fields; replaces_revision: number | null }[];
  delete: { id: string; revision: number }[]; text: Record<string, Record<string, string>> }, intent: string,
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `scripts.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: edit.put, delete: edit.delete, text: edit.text, state: [] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}
// The compiler's refusals in a StoreRefused's reason, each with the capsule and path it names; none when it holds no report.
export function refusalsOf(error: unknown): { code: string; capsule: string; path: string; message: string }[] {
  if (!(error instanceof StoreRefused)) return []
  let report: unknown
  try { report = JSON.parse(error.reason) } catch { return [] }
  if (!object(report) || !Array.isArray(report.refusals)) return []
  return report.refusals.filter(object).map(r => ({ code: String(r.code ?? ''), capsule: String(r.capsule ?? ''), path: String(r.path ?? ''),
    message: String(r.message ?? '') }))
}

// Moving a use up (goal 20, decision use_revision_latest): one change set at the given world revision that puts the exact
// use, as declared, at its next revision pinning its component's revision now. The held revision it ran leaves when no
// other use pins it. It resolves when the store accepted it; a refusal or an unreachable store rejects with the reason.
export async function moveUp(address: StoreAddress, base: number, declaration: Fields, revision: number,
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `uses.${crypto.randomUUID()}`, logic = declaration.logic as Fields, current = declaration.revision as number
  const capsule = { ...declaration, revision: current + 1, logic: { ...logic, op: { ...(logic.op as Fields), revision } } }
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile },
    intent: said('cas.intent.move_up', { capsule: String(declaration.id), revision }), base_world_revision: base, check_only: false,
    put: [{ capsule, replaces_revision: current }], delete: [], text: {}, state: [] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// Trying a theme (goal 1): one change set at the given world revision carrying the whole theme document and, in the base
// locale, its name under its label_key: the theme's id with its first letter capitalised ("mint" is "Mint"). With
// checkOnly the store checks it as it would save it and writes nothing. It resolves when the store accepted it; a
// refusal (a pair failing contrast, say, which the store names with the theme) or an unreachable store rejects with the
// reason, and nothing is saved.
export async function tryTheme(address: StoreAddress, base: number, theme: { id: string; label_key: string }, checkOnly: boolean,
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `themes.${crypto.randomUUID()}`
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent: said('cas.intent.try_theme', { theme: theme.id }),
    base_world_revision: base, check_only: checkOnly, put: [], delete: [], themes: [theme],
    text: { 'en-GB': { [theme.label_key]: themeName(theme.id) } }, state: [] }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}
export const themeName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1)

// Applying a named layout (ticket 2580): one change set at the given world revision whose set entries make each of the
// layout's values the profile's own (naming the stored revision each replaces, as saveSettings does) and whose reset
// entries remove the profile's other values of the settings a layout records. It resolves when the store accepted all of
// them; a refusal or an unreachable store rejects with the reason, and the store writes none of them.
export async function applyLayout(address: StoreAddress, base: number,
  set: { capsule: string; setting: string; value: unknown; replaces_revision: number | null }[],
  reset: { capsule: string; setting: string; revision: number }[], intent: string,
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<void> {
  const id = `settings.${crypto.randomUUID()}`, now = Date.now()
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [],
    set: set.map(({ capsule, setting, value, replaces_revision }) => ({ replaces_revision, value: {
      schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'personal', person: address.profile, value,
      revision: (replaces_revision ?? 0) + 1, changed_ms: now, changed_by: address.profile } })),
    reset: reset.map(entry => ({ capsule: entry.capsule, setting: entry.setting, scope: 'personal', person: address.profile,
      revision: entry.revision })) }
  await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// A strict command's resolved step (ticket 2785), as the runtime's command call gives it (crates/capsule-runtime/src/
// command.rs): a set or reset of one of a capsule's settings, with the value a set stores.
export interface CommandStep { capsule: string; action: string; setting: string; value?: unknown }
// What a command's steps write (ticket 2785): each set step makes the value the profile's own, naming the stored revision
// it replaces, and each reset step removes the profile's own value at its stored revision, as the setting field's save and
// Reset write them. values are the store's values at base. A later step on the same setting replaces an earlier one, so
// the plan holds one entry per setting: the last step's. A command with no steps, an action other than set and reset, a
// set without a value and a reset step of a setting the profile holds no value of in values (whatever the command's other
// steps do, as the runtime's parser reads it) are refused (thrown) with the reason.
export function commandPlan(steps: readonly CommandStep[], values: readonly StoredValue[], profile: string) {
  if (!steps.length) throw failure('cas.store.command.empty')
  const own = (step: CommandStep) => values.find(v => v.capsule === step.capsule && v.setting === step.setting && v.scope === 'personal'
    && v.person === profile)?.revision ?? null
  const last = new Map<string, CommandStep>()
  for (const step of steps) {
    if (step.action !== 'set' && step.action !== 'reset') throw failure('cas.store.command.action', { action: String(step.action) })
    if (step.action === 'set' && !Object.hasOwn(step, 'value')) throw failure('cas.store.command.no_value', { capsule: step.capsule, setting: step.setting })
    if (step.action === 'reset' && own(step) === null) throw failure('cas.store.command.no_own', { capsule: step.capsule, setting: step.setting })
    const key = JSON.stringify([step.capsule, step.setting])
    last.delete(key); last.set(key, step)
  }
  const set: { capsule: string; setting: string; value: unknown; replaces_revision: number | null }[] = []
  const reset: { capsule: string; setting: string; revision: number }[] = []
  for (const step of last.values()) {
    const revision = own(step)
    if (step.action === 'set') set.push({ capsule: step.capsule, setting: step.setting, value: step.value, replaces_revision: revision })
    else reset.push({ capsule: step.capsule, setting: step.setting, revision: revision! })
  }
  return { set, reset }
}
// Goal 5 (REQ-0048): the stored values as saving the command's steps would leave them, for the command bar's preview:
// the profile's own value of each setting the plan names is gone, and each set's value is the profile's own at the
// revision saving gives it. Throws as commandPlan does when saving would be refused before anything is sent.
export function commandValues(steps: readonly CommandStep[], values: readonly StoredValue[], profile: string): StoredValue[] {
  const { set, reset } = commandPlan(steps, values, profile)
  const named = new Set([...set, ...reset].map(entry => JSON.stringify([entry.capsule, entry.setting])))
  return [...values.filter(v => !(v.scope === 'personal' && v.person === profile && named.has(JSON.stringify([v.capsule, v.setting])))),
    ...set.map(({ capsule, setting, value, replaces_revision }): StoredValue => ({ schema: 'capsuleer/setting-value@1', capsule, setting,
      scope: 'personal', person: profile, value, revision: (replaces_revision ?? 0) + 1 }))]
}
// Saves a command (ticket 2785) as one change set at the given world revision, with the intent "Command: <text>", writing
// commandPlan's sets and resets. A plan refused is refused before anything is sent. It resolves when the store accepted
// the whole set; a refusal or an unreachable store rejects with the reason, and the store writes none of it.
// Goal 25c: a command that names effects is saved through the store's apply_command instead, which keeps each effect as a
// request awaiting the profile's approval, tied to the revision the change set makes, in the same transaction. Such a
// command may have no steps: its change set then changes nothing.
// BRN-0139: state holds the profile's person-state entries saved with it (the command line's suggestion uses).
export async function saveCommand(address: StoreAddress, base: number, text: string, steps: CommandStep[], values: StoredValue[],
  fetcher: Fetcher = (input, init) => fetch(input, init), effects: readonly CommandEffect[] = [],
  state: readonly { capsule: string; field: string; value: unknown; replaces_revision: number | null }[] = []): Promise<void> {
  const { set, reset } = steps.length || !effects.length ? commandPlan(steps, values, address.profile) : { set: [], reset: [] }
  const id = `command.${crypto.randomUUID()}`, now = Date.now()
  const change = { schema: 'capsuleer/change-set@1', id, made_by: { kind: 'person', id: address.profile }, intent: `Command: ${text}`,
    base_world_revision: base, check_only: false, put: [], delete: [], text: {},
    state: state.map(entry => ({ ...entry, profile: address.profile })),
    set: set.map(({ capsule, setting, value, replaces_revision }) => ({ replaces_revision, value: {
      schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'personal', person: address.profile, value,
      revision: (replaces_revision ?? 0) + 1, changed_ms: now, changed_by: address.profile } })),
    reset: reset.map(entry => ({ capsule: entry.capsule, setting: entry.setting, scope: 'personal', person: address.profile,
      revision: entry.revision })) }
  if (effects.length) await post(address, 'apply_command', { name: id, change_set: JSON.stringify(change), profile: address.profile,
    requests: JSON.stringify(effects) }, fetcher)
  else await post(address, 'apply_change_set', { name: id, change_set: JSON.stringify(change) }, fetcher)
}

// Goal 25c (REQ-0048): an effect a saved command named, waiting for the profile's approval or settled: done (approved and
// run), failed (approved, but it couldn't run, with why), refused (denied), or expired (left past its request lifetime).
// revision is the world revision the command's change set made.
export const REQUEST_STATES = ['awaiting', 'done', 'failed', 'refused', 'expired'] as const
export interface EffectRequest {
  id: number; revision: number; effect: string; ports: Record<string, string | Record<string, unknown> | unknown[] | null>; state: typeof REQUEST_STATES[number]
  made_ms: number; expires_ms: number; ended_ms: number; reason: string
}
// EffectRequest in crates/capsule-store/src/lib.rs: id, profile, revision, effect, ports (JSON text), state, made_ms,
// expires_ms, ended_ms, reason.
// A command's request names the revision its change set made; a run's (a file save, goal 28e) has none, so revision 0,
// which only an effect the files handler runs and the store keeps as a request (it has a request lifetime) may have, or
// (REQ-0013) an outside call, a request-handler effect whose answer goes back to the run, as run_requestable in
// crates/capsule-store: any other request is a command's and offers its rollback.
const RUN_REQUESTED = new Set(core.effects.filter(e => 'request_lifetime_ms' in e && (e.handler === 'files' || (e.handler === 'request' && 'answers' in e)))
  .map(e => e.id))
function effectRequestRow(value: unknown, profile: string): EffectRequest {
  const message = said('cas.store.request_row')
  if (!object(value) || !unsigned(value.id, 1) || value.profile !== profile || !text(value.effect) ||
      !unsigned(value.revision, RUN_REQUESTED.has(value.effect) ? 0 : 1) ||
      !text(value.ports) || !REQUEST_STATES.includes(value.state as EffectRequest['state']) ||
      ![value.made_ms, value.expires_ms, value.ended_ms].every(n => unsigned(n)) || !text(value.reason)) throw Error(message)
  let ports: unknown
  try { ports = JSON.parse(value.ports) } catch { throw Error(message) }
  // A command's ports are text; a run's file save carries a file handle (goal 28e); a run's outside call (REQ-0013) its
  // port values as the run gave them: a list of headers, an absent body as null, a secret by its handle.
  const run = RUN_REQUESTED.has(value.effect)
  if (!object(ports) || !Object.values(ports).every(port => typeof port === 'string' || object(port) || (run && (Array.isArray(port) || port === null))))
    throw Error(message)
  const { id, revision, effect, state, made_ms, expires_ms, ended_ms, reason } = value as unknown as EffectRequest
  return { id, revision, effect, ports: ports as EffectRequest['ports'], state, made_ms, expires_ms, ended_ms, reason }
}
// The profile's effect requests, through the store's effect_requests procedure: every one awaiting, and those that ended
// at or after sinceMs, oldest first. Anything malformed, or another profile's, is refused.
export async function loadEffectRequests(address: StoreAddress, sinceMs: number, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<EffectRequest[]> {
  if (!unsigned(sinceMs)) throw failure('cas.store.time.from_zero')
  const reply = await call(address, 'effect_requests', { profile: address.profile, since_ms: sinceMs }, fetcher)
  if (!Array.isArray(reply)) throw failure('cas.store.requests.list')
  return reply.map(row => effectRequestRow(row, address.profile))
}
// Settles one of the profile's awaiting requests through the store's settle_request reducer: done once its effect ran,
// failed with the reason it couldn't run, or refused. The store refuses one already settled or past its lifetime.
// keepalive lets one settled as the page goes away (a file save approved and never chosen) still arrive.
export async function settleRequest(address: StoreAddress, id: number, state: 'done' | 'failed' | 'refused', reason = '',
  fetcher: Fetcher = (input, init) => fetch(input, init), keepalive = false): Promise<void> {
  if (!unsigned(id, 1)) throw failure('cas.store.request.id')
  await post(address, 'settle_request', { id, profile: address.profile, state, reason }, fetcher, keepalive)
}

// Goal 28e: keeps a file's content once in the store's file storage, by the SHA-256 of its bytes, and gives that hash
// and its size in bytes; the same content kept again keeps no second copy.
export async function putFile(address: StoreAddress, content: string, fetcher: Fetcher = (input, init) => fetch(input, init)):
  Promise<{ hash: string; size: number }> {
  const reply = await call(address, 'put_file', { content }, fetcher)
  if (!object(reply) || typeof reply.hash !== 'string' || !unsigned(reply.size)) throw failure('cas.store.put_file.reply')
  return { hash: reply.hash, size: reply.size }
}
// The content the store keeps under a hash, or undefined when it keeps none.
export async function readFile(address: StoreAddress, hash: string, fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<string | undefined> {
  const reply = await call(address, 'read_file', { hash }, fetcher)
  if (reply !== null && typeof reply !== 'string') throw failure('cas.store.read_file.reply')
  return reply ?? undefined
}
// A script run's effects that wait for the profile's approval (a file save), kept as requests through the store's
// request_effects: the ids it gave them, in order.
export async function requestEffects(address: StoreAddress, requests: { effect: string; ports: Record<string, unknown> }[],
  fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<number[]> {
  const reply = await call(address, 'request_effects', { profile: address.profile, requests: JSON.stringify(requests) }, fetcher)
  if (!Array.isArray(reply) || !reply.every(id => unsigned(id, 1))) throw failure('cas.store.request_effects.reply')
  return reply
}

// ---------- value types ----------
// Whether a stored value fits its setting, as capc's value check decides it (types.rs's value), with the image
// standing in for the world: its capsules, its theme, and the catalogue's and its own package settings.
const TOKEN = /^[a-z][a-z0-9_-]{0,63}$/, DOTTED = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$/, DECIMAL = /^-?(0|[1-9][0-9]{0,26})(\.[0-9]{1,9})?$/
interface Definition { value_type: Fields; scopes?: unknown }
const definitions = new Map<string, Definition>(catalogue.settings.map(s => [s.id, s as unknown as Definition]))
const definition = (image: AppImage, id: string): Definition | undefined =>
  definitions.get(id) ?? (image.settings?.[id]?.definition as Definition | undefined)
// A setting field (src/setting-field.tsx) labels and draws its setting from the same definition.
export { definition as settingDefinition }
const typeOf = (v: unknown) => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v
export const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : object(value) ? `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}` : JSON.stringify(value)
const decimalInteger = (value: string) => {
  const negative = value.startsWith('-'), [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.')
  return (negative ? -1n : 1n) * (BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, '0')))
}
const DESIGN_TOKEN_KIND: Record<string, string> = { background: 'colour', text_colour: 'colour',
  border_colour: 'colour', border_width: 'px', radius: 'px', padding: 'px', shadow: 'shadow', font_family: 'font', font_size: 'font_size', animation: 'animation' }
function checkToken(image: AppImage, ref: Fields, want: string | undefined, path: string, errs: string[]) {
  const token = Object.hasOwn(image.theme.tokens, String(ref.token)) ? image.theme.tokens[String(ref.token)] : undefined
  if (!token) errs.push(said('cas.check.token.missing', { path, token: String(ref.token) }))
  else if (token.kind !== want) errs.push(said('cas.check.token.kind', { path, token: String(ref.token), kind: token.kind, want }))
}
function checkStyle(image: AppImage, v: unknown, path: string, errs: string[]) {
  if (!fitsSchema('urn:capsuleer:design:1', 'PartStyle', v)) { errs.push(said('cas.check.design', { path })); return }
  for (const [state, props] of Object.entries(v as Record<string, Fields>)) for (const [prop, val] of Object.entries(props)) {
    for (const r of Array.isArray(val) ? val : [val]) if (object(r) && 'token' in r)
      checkToken(image, r, Object.hasOwn(DESIGN_TOKEN_KIND, prop) ? DESIGN_TOKEN_KIND[prop] : undefined, `${path}.${state}.${prop}`, errs)
  }
}
function machineSetting(image: AppImage, setting: string, value: unknown): string | undefined {
  const states = machineStatesFor(setting)?.slice().sort()
  if (!states || typeof value !== 'string' || !DOTTED.test(value)) return undefined
  const machine = Object.hasOwn(image.capsules, value) ? image.capsules[value] : undefined
  if (!machine) return said('cas.check.machine.missing', { setting, value })
  if (opName(machine) !== 'state_machine') return said('cas.check.machine.type', { setting, value, type: machine.declaration.type.id })
  const declared = (machine.declaration as Fields).machine
  const names = (object(declared) && Array.isArray(declared.states) ? declared.states : []).map(s => (s as Fields).name).sort()
  if (names.length !== states.length || names.some((name, i) => name !== states[i]))
    return said('cas.check.machine.states', { setting, value, names: names.join(', '), states: states.join(', ') })
  return undefined
}

const RESERVED = new Set(['ctrl+w', 'ctrl+t', 'ctrl+n', 'ctrl+shift+n', 'ctrl+shift+t', 'ctrl+shift+w', 'ctrl+tab', 'ctrl+shift+tab',
  'alt+f4', 'ctrl+alt+delete', 'meta+l', 'meta+d', 'meta+tab', 'alt+tab', 'ctrl+escape', 'ctrl+shift+escape'])
const STEPPABLE_ACTIONS = new Set(['switch_layout', 'switch_page', 'switch_tab', 'switch_theme', 'zoom'])
const ORDER = ['ctrl', 'alt', 'shift', 'meta']
const mods = (list: unknown) => [...(list as string[] ?? [])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
const chordName = (c: Fields) => [...mods(c.modifiers), c.key].join('+')
function triggerName(tr: Fields): string {
  if (tr.kind === 'chord') return chordName(tr.chord as Fields)
  if (tr.kind === 'sequence') return (tr.steps as Fields[]).map(chordName).join(' then ')
  if (tr.kind === 'hold_wheel') return `${mods(tr.hold).join('+')}+wheel`
  if (tr.kind === 'hold_click') return `${mods(tr.hold).join('+')}+${String(tr.button)}_click`
  return 'long_press'
}
const isMenu = (image: AppImage, id: unknown) => typeof id === 'string' && Object.hasOwn(image.capsules, id) ? image.capsules[id].declaration.type.id === 'menu' : undefined
function checkKeymapValue(image: AppImage, v: Fields, path: string, errs: string[]) {
  const seen = new Map<string, string>()
  for (const [n, b] of (v.bindings as Fields[]).entries()) {
    const at = `${path}.bindings[${n}]`, trigger = b.trigger as Fields, tg = b.target as Fields, name = triggerName(trigger)
    const first = trigger.kind === 'chord' ? name : trigger.kind === 'sequence' ? chordName((trigger.steps as Fields[])[0]) : null
    if (first && RESERVED.has(first)) errs.push(said('cas.check.keymap.reserved', { at, key: first }))
    if (b.enabled !== false) {
      const key = `${String(b.scope)} ${name}`
      if (seen.has(key)) errs.push(said('cas.check.keymap.bound', { at, key: name, other: seen.get(key) }))
      else seen.set(key, `bindings[${n}]`)
    }
    if (tg.kind === 'setting') {
      const d = definition(image, String(tg.setting))
      if (!d) { errs.push(said('cas.check.keymap.setting', { at, setting: String(tg.setting) })); continue }
      const k = d.value_type.kind
      if (tg.do === 'toggle' && k !== 'bool') errs.push(said('cas.check.keymap.toggle', { at, setting: String(tg.setting) }))
      if (tg.do === 'cycle' && k !== 'choice') errs.push(said('cas.check.keymap.cycle', { at, setting: String(tg.setting) }))
      if (tg.do === 'step' && k !== 'int' && k !== 'decimal') errs.push(said('cas.check.keymap.step', { at, setting: String(tg.setting) }))
      if (tg.do === 'step' && tg.step === undefined) errs.push(said('cas.check.keymap.step_needed', { at }))
      if (tg.do === 'set') { if (!('value' in tg)) errs.push(said('cas.check.keymap.value_needed', { at })); else checkValue(image, d.value_type, tg.value, `${at}.value`, errs) }
      if (tg.scope && !(Array.isArray(d.scopes) && d.scopes.includes(tg.scope))) errs.push(said('cas.check.keymap.scope', { at, setting: String(tg.setting), scope: String(tg.scope) }))
    }
    if (tg.kind === 'menu') {
      const menu = isMenu(image, tg.menu)
      if (menu === undefined) errs.push(said('cas.check.keymap.menu_missing', { at, menu: String(tg.menu) }))
      else if (!menu) errs.push(said('cas.check.keymap.not_menu', { at, menu: String(tg.menu) }))
    }
    if ((tg.kind === 'capsule' || tg.capsule) && !Object.hasOwn(image.capsules, String(tg.capsule))) errs.push(said('cas.check.keymap.capsule', { at, capsule: String(tg.capsule) }))
    if (trigger.kind === 'hold_wheel') {
      const steps = (tg.kind === 'action' && STEPPABLE_ACTIONS.has(String(tg.action))) || (tg.kind === 'setting' && (tg.do === 'step' || tg.do === 'cycle'))
      if (!steps) errs.push(said('cas.check.keymap.wheel', { at, target: tg.kind === 'action' ? String(tg.action) : tg.kind === 'setting' ? `${String(tg.do)} ${String(tg.setting)}` : String(tg.kind) }))
    }
  }
}
function* menuItems(items: Fields[], path: string): Generator<{ item: Fields; at: string }> {
  for (const [n, item] of items.entries()) {
    yield { item, at: `${path}[${n}]` }
    if (item.kind === 'submenu') yield* menuItems(item.items as Fields[], `${path}[${n}]`)
  }
}

function checkValue(image: AppImage, vt: Fields, v: unknown, path: string, errs: string[]): void {
  const t = typeOf(v), n = v as number, s = v as string, r = v as Fields
  const bad = (msg: string) => { errs.push(`${path}: ${msg}`) }
  switch (vt.kind) {
    case 'bool': if (t !== 'boolean') bad(said('cas.check.bool', { got: JSON.stringify(v) })); break
    case 'int':
      if (t !== 'integer') { bad(said('cas.check.int', { got: JSON.stringify(v) })); break }
      if ((n < (vt.min as number) || n > (vt.max as number)) && !((vt.special ?? []) as Fields[]).some(x => x.value === v))
        bad(said('cas.check.range', { value: n, min: String(vt.min), max: String(vt.max), unit: vt.unit ? ' ' + String(vt.unit) : '' }))
      break
    case 'decimal':
      if (t !== 'string' || !DECIMAL.test(s)) { bad(said('cas.check.decimal', { got: JSON.stringify(v) })); break }
      if (vt.min !== undefined && decimalInteger(s) < decimalInteger(String(vt.min))) bad(said('cas.check.below', { value: s, min: String(vt.min) }))
      if (vt.max !== undefined && decimalInteger(s) > decimalInteger(String(vt.max))) bad(said('cas.check.above', { value: s, max: String(vt.max) }))
      break
    case 'optional':
      if (v !== null) checkValue(image, vt.of as Fields, v, path, errs)
      break
    case 'union': {
      if (t !== 'object') { bad(said('cas.check.union')); break }
      for (const k of Object.keys(r)) if (k !== 'case' && k !== 'value') bad(said('cas.check.union.field', { field: k }))
      const cases = vt.cases as Record<string, Fields>
      if (typeof r.case !== 'string' || !Object.hasOwn(cases, r.case)) { bad(said('cas.check.union.case', { case: JSON.stringify(r.case) })); break }
      if (!Object.hasOwn(r, 'value')) bad(said('cas.check.union.value'))
      else checkValue(image, cases[r.case], r.value, `${path}.value`, errs)
      break
    }
    case 'interval': {
      if (t !== 'object') { bad(said('cas.check.interval')); break }
      const before = errs.length, of = vt.of as Fields
      for (const k of Object.keys(r)) if (!['lo', 'hi', 'best', 'lo_inclusive', 'hi_inclusive'].includes(k)) bad(said('cas.check.interval.field', { field: k }))
      for (const k of ['lo_inclusive', 'hi_inclusive']) if (Object.hasOwn(r, k) && typeof r[k] !== 'boolean') bad(said('cas.check.interval.flag', { field: k }))
      if (Object.hasOwn(r, 'best') && !vt.with_best) bad(said('cas.check.interval.best'))
      for (const k of ['lo', 'hi', 'best']) if (Object.hasOwn(r, k)) checkValue(image, of, r[k], `${path}.${k}`, errs)
      if (errs.length !== before) break
      const number = (x: unknown) => of.kind === 'decimal' ? decimalInteger(x as string) : x as number
      const has = (k: string) => Object.hasOwn(r, k)
      if (has('lo') && has('hi') && number(r.lo) > number(r.hi)) bad(said('cas.check.interval.order'))
      if (has('best')) {
        if (has('lo') && (number(r.best) < number(r.lo) || (number(r.best) === number(r.lo) && r.lo_inclusive === false))) bad(said('cas.check.interval.best_below'))
        if (has('hi') && (number(r.best) > number(r.hi) || (number(r.best) === number(r.hi) && r.hi_inclusive === false))) bad(said('cas.check.interval.best_above'))
      }
      break
    }
    case 'date': {
      const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
      if (!m) { bad(said('cas.check.date')); break }
      const year = +m[1], month = +m[2], day = +m[3]
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
      if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) bad(said('cas.check.date.calendar', { value: s }))
      break
    }
    case 'time_of_day':
      if (t !== 'integer' || n < 0 || n > 86399999) bad(said('cas.check.time_of_day'))
      break
    case 'zone':
      if (typeof v !== 'string' || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z][A-Za-z0-9_+-]*)*$/.test(v)) bad(said('cas.check.zone'))
      break
    case 'text': {
      if (t !== 'string') { bad(said('cas.check.text', { got: JSON.stringify(v) })); break }
      const bytes = new TextEncoder().encode(s).length
      if (bytes > (vt.max_bytes as number)) bad(said('cas.check.text.bytes', { bytes, max: String(vt.max_bytes) }))
      if (vt.format === 'token' && !TOKEN.test(s)) bad(said('cas.check.token', { value: JSON.stringify(v) }))
      if (vt.format === 'text_key' && !DOTTED.test(s)) bad(said('cas.check.text_key', { value: JSON.stringify(v) }))
      if (vt.format === 'uri' && !/^https:\/\/[^\s]+$/.test(s)) bad(said('cas.check.uri', { value: JSON.stringify(v) }))
      break
    }
    case 'choice': if (!(vt.values as unknown[]).includes(v)) bad(said('cas.check.choice', { value: JSON.stringify(v), values: (vt.values as unknown[]).join(', ') })); break
    case 'colour':
      if (t === 'string') { if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) bad(said('cas.check.colour', { value: JSON.stringify(v) })) }
      else if (t === 'object' && Object.keys(r).length === 1 && typeof r.token === 'string') checkToken(image, r, 'colour', path, errs)
      else bad(said('cas.check.colour.kind'))
      break
    case 'length': {
      const m = t === 'string' && /^(?:(\d+)(px|%)|auto)$/.exec(s)
      if (!m) { bad(said('cas.check.length')); break }
      const unit = s === 'auto' ? 'auto' : m[2] === 'px' ? 'px' : 'percent'
      if (!(vt.units as string[]).includes(unit)) bad(said('cas.check.length.unit', { unit }))
      if (unit === 'px' && ((vt.min_px !== undefined && +m[1] < (vt.min_px as number)) || (vt.max_px !== undefined && +m[1] > (vt.max_px as number)))) bad(said('cas.check.length.range', { value: s }))
      break
    }
    case 'duration': if (t !== 'integer' || n < (vt.min_ms as number) || n > (vt.max_ms as number)) bad(said('cas.check.duration', { min: String(vt.min_ms), max: String(vt.max_ms), got: JSON.stringify(v) })); break
    case 'timestamp': if (t !== 'integer' || n < 0) bad(said('cas.check.timestamp', { got: JSON.stringify(v) })); break
    case 'ref':
      if (t !== 'string' || !(vt.to === 'token' || vt.to === 'part' || vt.to === 'theme' ? TOKEN : DOTTED).test(s)) { bad(said('cas.check.ref', { to: String(vt.to), got: JSON.stringify(v) })); break }
      if (vt.to === 'setting' && !definition(image, s)) bad(said('cas.check.ref.setting', { value: s }))
      // The image carries the types its capsules use, not the whole world's.
      if (vt.to === 'type' && !Object.values(image.capsules).some(c => c.declaration.type.id === s)) bad(said('cas.check.ref.type', { value: s }))
      if (vt.to === 'capsule' && !Object.hasOwn(image.capsules, s)) bad(said('cas.check.ref.capsule', { value: s }))
      // Goal 1: the image carries every theme the world holds, so a theme it lacks is one the store would refuse.
      if (vt.to === 'theme' && !Object.hasOwn({ ...image.themes, [image.theme.id]: image.theme }, s)) bad(said('cas.check.ref.theme', { value: s }))
      break
    case 'list': {
      if (t !== 'array') { bad(said('cas.check.list')); break }
      const list = v as unknown[]
      if (list.length > (vt.max_items as number)) bad(said('cas.check.list.max', { max: String(vt.max_items) }))
      if (vt.min_items !== undefined && list.length < (vt.min_items as number)) bad(said('cas.check.list.min', { min: String(vt.min_items) }))
      if (vt.unique && new Set(list.map(canonical)).size !== list.length) bad(said('cas.check.list.unique'))
      list.forEach((x, i) => checkValue(image, vt.item as Fields, x, `${path}[${i}]`, errs))
      break
    }
    case 'map':
      if (t !== 'object') { bad(said('cas.check.map')); break }
      if (Object.keys(r).length > (vt.max_entries as number)) bad(said('cas.check.map.max', { max: String(vt.max_entries) }))
      for (const [k, x] of Object.entries(r)) { if (!TOKEN.test(k)) bad(said('cas.check.map.key', { key: JSON.stringify(k) })); checkValue(image, vt.value as Fields, x, `${path}.${k}`, errs) }
      break
    case 'object': {
      if (t !== 'object') { bad(said('cas.check.object')); break }
      const fields = vt.fields as Record<string, Fields>
      for (const k of Object.keys(r)) if (!Object.hasOwn(fields, k)) bad(said('cas.check.object.field', { field: k }))
      for (const k of (vt.required ?? []) as string[]) if (!Object.hasOwn(r, k)) bad(said('cas.check.object.missing', { field: k }))
      for (const [k, x] of Object.entries(r)) if (Object.hasOwn(fields, k)) checkValue(image, fields[k], x, `${path}.${k}`, errs)
      break
    }
    case 'signal': bad(said('cas.check.signal')); break
    case 'secret': bad(said('cas.check.secret')); break
    case 'style': checkStyle(image, v, path, errs); break
    case 'keymap':
      if (!fitsSchema('urn:capsuleer:keymap:1', 'Keymap', v)) bad(said('cas.check.keymap'))
      else checkKeymapValue(image, r, path, errs)
      break
    case 'menu':
      if (!fitsSchema('urn:capsuleer:menu:1', 'Menu', v)) bad(said('cas.check.menu'))
      else for (const { item, at } of menuItems(r.items as Fields[], path))
        if (item.kind === 'setting' && !definition(image, String(item.setting))) errs.push(said('cas.check.menu.setting', { at, setting: String(item.setting) }))
      break
    default: bad(said('cas.check.kind', { kind: String(vt.kind) }))
  }
}
// Why a stored value doesn't fit its setting, or undefined when it fits.
function misfit(image: AppImage, setting: string, type: Fields, value: unknown): string | undefined {
  const errs: string[] = [], machine = machineSetting(image, setting, value)
  if (!(machine && typeof value === 'string' && !Object.hasOwn(image.capsules, value))) checkValue(image, type, value, 'value', errs)
  if (machine) errs.push(`value: ${machine}`)
  return errs.length ? errs.join('; ') : undefined
}
// A setting field (src/setting-field.tsx) refuses a value before saving it with the same check.
export { misfit as settingMisfit }

// Why a value doesn't have its value type's shape, or undefined when it does: the JSON kind each value type takes and
// the choices a choice takes, through lists, maps, records, optionals and unions. Not ranges, formats, what a value
// names (a capsule, setting, menu or theme token) or what is inside a keymap, menu, Design style or interval record:
// their readers check those, binding by binding and part by part, and a compiled image names only what capc found.
export function shapeMisfit(vt: Fields, v: unknown, path = 'value'): string | undefined {
  const t = typeOf(v), r = v as Fields
  let shown = ''
  try { shown = said('cas.check.got', { got: JSON.stringify(v) }) } catch { /* named without its value */ }
  const want = (fits: boolean, what: string) => fits ? undefined : said('cas.check.shape', { path, what: said(what), got: shown })
  const first = (checks: Iterable<string | undefined>) => { for (const why of checks) if (why) return why }
  switch (vt.kind) {
    case 'bool': return want(t === 'boolean', 'cas.check.shape.bool')
    case 'int': case 'duration': case 'timestamp': case 'time_of_day': return want(t === 'integer', 'cas.check.shape.int')
    case 'decimal': case 'text': case 'date': case 'zone': case 'ref': case 'length': return want(t === 'string', 'cas.check.shape.text')
    case 'choice': return Array.isArray(vt.values) && vt.values.includes(v) ? undefined
      : said('cas.check.shape', { path, what: said('cas.check.shape.choice', { values: (vt.values as unknown[]).join(', ') }), got: shown })
    case 'colour': return want(t === 'string' || (t === 'object' && typeof r.token === 'string'), 'cas.check.shape.colour')
    case 'optional': return v === null ? undefined : shapeMisfit(vt.of as Fields, v, path)
    case 'list': return want(t === 'array', 'cas.check.shape.list') ?? first((v as unknown[]).map((x, i) => shapeMisfit(vt.item as Fields, x, `${path}[${i}]`)))
    case 'map': return want(t === 'object', 'cas.check.shape.map') ?? first(Object.entries(r).map(([k, x]) => shapeMisfit(vt.value as Fields, x, `${path}.${k}`)))
    case 'object': {
      const fields = vt.fields as Record<string, Fields>
      return want(t === 'object', 'cas.check.shape.object') ?? first(Object.entries(r).map(([k, x]) => Object.hasOwn(fields, k)
        ? shapeMisfit(fields[k], x, `${path}.${k}`) : said('cas.check.at', { path, reason: said('cas.check.object.field', { field: k }) })))
    }
    case 'union': {
      const cases = vt.cases as Record<string, Fields>
      return want(t === 'object' && typeof r.case === 'string' && Object.hasOwn(cases, r.case), 'cas.check.shape.union')
        ?? shapeMisfit(cases[r.case as string], r.value, `${path}.value`)
    }
    case 'interval': return want(t === 'object', 'cas.check.shape.interval')
    case 'style': return want(t === 'object', 'cas.check.shape.style')
    case 'keymap': return want(t === 'object', 'cas.check.shape.keymap')
    case 'menu': return want(t === 'object', 'cas.check.shape.menu')
    default: return said('cas.check.shape.none', { path, kind: String(vt.kind) })
  }
}

// Goal 6 (REQ-0036): the image with every setting value that hasn't its setting's shape (shapeMisfit: null, or a value
// of the wrong type) taken out of its layer, as withStoredValues leaves out a stored one that doesn't fit. A setting
// entry that isn't an object with an object of layers is taken out whole. So one malformed value never reaches a reader
// outside the capsule's boundary, and its capsule draws with the value below it (or the catalogue default). Each capsule
// with any taken out gets one error saying what and why. A setting that guards a capsule (GUARDED) doesn't fall back to
// the layer below when the value taken out is the one that applies, or its whole entry is: that may be the permissive
// default, so it takes its guarding value there instead. The given image comes back unchanged (the same object) when
// every value has its shape.
const POLICIES = new Set(['off', 'on', 'hidden', 'locked'])
const GUARDED: Record<string, unknown> = { 'lifecycle.protected': true, 'layout.locked': true, 'lifecycle.removable': false,
  'placement.moves': 'nowhere', 'lifecycle.ask_before_remove': true }
export function fittedImage(image: AppImage): { image: AppImage; errors: StoredValueError[] } {
  // Each value to take out: its capsule, setting and layer (none for the whole entry), and whether the guarding value
  // stands in for it.
  const errors: StoredValueError[] = [], drop: [string, string, string | undefined, boolean][] = []
  for (const [id, capsule] of Object.entries(image.capsules)) {
    if (!object(capsule.settings)) continue // Content reports the capsule's missing settings inside its boundary.
    const ignored: [string, string][] = []
    for (const [setting, entry] of Object.entries(capsule.settings as Record<string, unknown>)) {
      // An entry is whole only with a known policy and, unless it is off, some layer holding a value: an on, hidden or
      // locked entry with no value anywhere (no layers, empty layers) reads as no value, which would fail a guard open.
      const policy = object(entry) ? entry.policy : undefined
      const layered = object(entry) && object(entry.layers)
      const valued = layered && Object.values(entry.layers as Fields).some(slot => object(slot) && Object.hasOwn(slot, 'value'))
      if (!object(entry) || !POLICIES.has(policy as string) || (entry.layers !== undefined && !layered)
        || (policy !== 'off' && !valued)) {
        ignored.push([setting, said('cas.check.entry', { setting })])
        drop.push([id, setting, undefined, Object.hasOwn(GUARDED, setting)])
        continue
      }
      const type = definition(image, setting)?.value_type
      const layers = entry.layers as Record<string, unknown> | undefined ?? {}
      const applies = [...LAYERS].reverse().find(layer => object(layers[layer]) && Object.hasOwn(layers[layer] as Fields, 'value'))
      for (const [layer, slot] of Object.entries(layers)) {
        if (!object(slot) || !Object.hasOwn(slot, 'value')) continue
        let why: string | undefined
        try { why = type ? shapeMisfit(type, slot.value) : said('cas.check.no_type') }
        catch { why = said('cas.check.unreadable') }
        if (!why) continue
        ignored.push([setting, said('cas.check.compiled', { setting, layer, why })])
        drop.push([id, setting, layer, layer === applies && Object.hasOwn(GUARDED, setting)])
      }
    }
    if (ignored.length) errors.push({ capsule: id, setting: ignored.length === 1 ? ignored[0][0] : '',
      message: ignored.map(([, message]) => message).join(' ') })
  }
  if (!drop.length) return { image, errors }
  const result = { ...image, capsules: { ...image.capsules } }
  for (const [id, setting, layer, guard] of drop) {
    const capsule = result.capsules[id] = { ...result.capsules[id], settings: { ...result.capsules[id].settings } }
    if (layer === undefined) {
      if (guard) capsule.settings[setting] = { policy: 'on', layers: { own: { value: GUARDED[setting] } } }
      else delete capsule.settings[setting]
      continue
    }
    const entry = capsule.settings[setting], { value: _, ...rest } = entry.layers![layer] as Fields
    capsule.settings[setting] = { ...entry, layers: { ...entry.layers, [layer]: guard ? { ...rest, value: GUARDED[setting] } : rest } }
  }
  return { image: result, errors }
}

const LAYER: Record<string, string> = { shared: 'shared', personal: 'personal', override: 'global_override' }
// The image with the stored values in each capsule's shared, personal and global_override layers for the profile:
// shared values, the profile's own personal values and enabled overrides. A layer the image marks closed, a setting
// whose policy is off and a setting that doesn't exist take nothing. A setting the compiler left out of the capsule
// (on, with no own or type value) takes its value in its default layers, which are added to the capsule then
// (image.ts's settingEntry, ticket 1877). A value that doesn't fit its setting is
// left out with an error on its capsule. The given image is not changed: it stays the compiled image the runtime
// opens, while the returned one is for drawing (its store layers carry values the image schema doesn't allow).
// As capc labels it (confidentiality.rs global_marks), a setting is confidential when the image lists it or any value
// of it is stored secret, so the drawn image lists every such setting in confidential_settings, which an image emitted
// before a secret was stored doesn't list yet (goal 23: the map's settings layer never shows it).
// Only what a stored value changes is copied (goal 27d, TST-0020): the capsules it reaches and, in them, the entries it
// fills; everything else is shared with the given image, so a live update on a large world doesn't copy the whole image.
export function withStoredValues(image: AppImage, values: StoredValue[], profile: string): { image: AppImage; errors: StoredValueError[] } {
  return applyStored(image, values, profile)
}

// BRN-0120: a capsule's settings as the stored values resolve them, kept in the app (never as copies in the store) for
// as long as the compiled image's source and the profile stay the same (the store re-emits its image after every save,
// the same source at a later world revision: compiledSource), keyed by the revisions of the stored values that reach it.
// A live update then fills again only the capsules whose stored values changed; every other capsule is the object the
// last update drew, with the same errors. The key also holds each value, so a value reset and saved again at the same
// revision is filled again. What it draws is exactly what withStoredValues draws.
export type ResolvedSettings = (image: AppImage, values: StoredValue[], profile: string) => { image: AppImage; errors: StoredValueError[] }
export function resolvedSettings(): ResolvedSettings {
  let image: AppImage | undefined, profile: string | undefined, kept = new Map<string, Filled>()
  return (compiled, values, person) => {
    if (person !== profile || (compiled !== image && (!image || compiledSource(compiled) !== compiledSource(image)))) kept = new Map()
    image = compiled; profile = person
    return applyStored(compiled, values, person, kept)
  }
}

// One capsule's stored values filled in: the capsule as drawn (the compiled one when nothing fits), and each value's
// error or undefined, in the values' order. key is the revisions and values it was filled from.
type Capsule = AppImage['capsules'][string]
interface Filled { key: string; capsule?: Capsule; errors: (StoredValueError | undefined)[] }
const revisionKey = (values: StoredValue[]) => JSON.stringify(values.map(v =>
  [v.setting, v.scope, v.person, v.locale, v.enabled, v.secret, v.revision, v.changed_ms, v.value]))
function applyStored(image: AppImage, values: StoredValue[], profile: string, kept?: Map<string, Filled>): { image: AppImage; errors: StoredValueError[] } {
  const result: AppImage = { ...image, capsules: { ...image.capsules } }, errors: StoredValueError[] = []
  const secret = values.filter(v => v.secret === true).map(v => v.setting)
  if (secret.length) result.confidential_settings = [...new Set([...result.confidential_settings ?? [], ...secret])].sort()
  const groups = new Map<string, StoredValue[]>()
  for (const stored of values) {
    const group = groups.get(stored.capsule)
    if (group) group.push(stored)
    else groups.set(stored.capsule, [stored])
  }
  const filled = new Map<string, Filled>()
  for (const [id, group] of groups) {
    const key = kept ? revisionKey(group) : ''
    let done = kept?.get(id)
    if (!done || done.key !== key) {
      done = fill(image, id, group, profile, key)
      kept?.set(id, done)
    }
    filled.set(id, done)
    if (done.capsule) result.capsules[id] = done.capsule
  }
  if (kept) for (const id of [...kept.keys()]) if (!groups.has(id)) kept.delete(id)
  const seen = new Map<string, number>()
  for (const stored of values) {
    const at = seen.get(stored.capsule) ?? 0
    seen.set(stored.capsule, at + 1)
    const error = filled.get(stored.capsule)!.errors[at]
    if (error) errors.push(error)
  }
  return { image: result, errors }
}
function fill(image: AppImage, id: string, values: StoredValue[], profile: string, key: string): Filled {
  let capsule = Object.hasOwn(image.capsules, id) ? image.capsules[id] : undefined, copied = false
  const errors = values.map(stored => {
    const layer = LAYER[stored.scope]
    if (!layer || (stored.scope === 'personal' && stored.person !== profile) || (stored.scope === 'override' && stored.enabled !== true)) return undefined
    const entry = capsule && settingEntry(image, capsule, stored.setting)
    const slot = entry?.layers?.[layer] as Fields | undefined
    if (!capsule || !entry || entry.policy === 'off' || !slot || Object.hasOwn(slot, 'closed')) return undefined
    const type = definition(image, stored.setting)?.value_type
    const why = type ? misfit(image, stored.setting, type, stored.value) : said('cas.check.no_type')
    if (why) return { capsule: stored.capsule, setting: stored.setting,
      message: said('cas.check.stored', { setting: stored.setting, scope: stored.scope, value: JSON.stringify(stored.value), why }) }
    if (!copied) {
      copied = true
      capsule = { ...capsule, settings: { ...capsule.settings } }
    }
    capsule.settings![stored.setting] =
      { ...entry, layers: { ...entry.layers, [layer]: { ...slot, value: structuredClone(stored.value) } } } as typeof entry
    return undefined
  })
  return { key, ...(copied ? { capsule } : {}), errors }
}
