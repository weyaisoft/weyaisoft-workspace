// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
// trace: REQ-0044 REQ-0045 REQ-0046 REQ-0047 REQ-0048 ARC-0021 IMP-0025
// Ticket 563: the store's Convex functions on the CAS world, in convex-test's backend with the real store module. The
// module's own behaviour is tested natively (crates/capsule-store/tests); these check that Convex keeps what the module
// decides: every write's rows equal the module's tables after it (the round trip), a refusal keeps nothing, each entry
// point answers as the module does, the scheduled jobs run, big text survives chunking, and only the revision notice and
// the module's answers are public, those only with the store's access key.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import type { MutationCtx } from './_generated/server'
import schema from './schema'
import * as store from './store'
import { readAll, schedule } from './tables'
import { callStore, refusalWords, storeAddress, StoreRefused } from '../src/store'
import { said } from '../src/words'

const modules = import.meta.glob('./**/*.*s')
const NOW = Date.UTC(2026, 10, 13, 9)
// The store's access key, as scripts/dev_store.py sets it on the deployment.
const KEY = 'a'.repeat(64)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

// The documents scripts/dev_store.py loads for CAS's world: the baseline crates/capsule-store/build.rs embeds, in its
// order, then the schema examples it lists apart from the baseline (EXAMPLES), then every JSON file in packages/cas/frame/,
// sorted by name. Each is named by its path from the repository root.
const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/**/*.json', '../../packages/cas/frame/*.json'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(([path, text]) => [path.replace(/^\.\.\/\.\.\//, ''), text]))
function world(): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const folders = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  // The example folders build.rs embeds as EXAMPLES, apart from the baseline.
  const examples = [...build.matchAll(/for file in files\(&schemas\.join\("([^"]+)"\)\) \{ out\.push_str\(&entry\(&file\)\); \}/g)].map(m => m[1])
  expect(catalogue.length && folders.length && examples.length && build.includes('paths.extend(migrations(&schemas.join("catalogue")));')).toBeTruthy()
  // The JSON files directly in a folder, sorted by name.
  const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...folders.flatMap(f => json(`capsuleer-schemas/${f}`)),
    ...examples.flatMap(f => json(`capsuleer-schemas/${f}`)), ...json('packages/cas/frame')]
  return paths.map(p => [p, FILES[p]])
}
const WORLD = world()

// A convex-test backend holding the CAS world, its scheduled jobs run.
async function loaded() {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: WORLD }), finish: true })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  return t
}
type T = Awaited<ReturnType<typeof loaded>>
// Every row the store holds, as the module reads them.
const rowsOf = async (t: T) => JSON.parse(await t.run(async ctx => JSON.stringify(await readAll(ctx.db)))) as Record<string, unknown>
type Notice = { singleton: number; world_revision: number; image_revision: number | null; image_changed?: number }
const notice = async (t: T) => await t.query(api.store.read_world_revision, {}) as Notice
const revision = async (t: T) => (await notice(t)).world_revision

// Rows sorted by their key, so the module's order and Convex's compare.
const KEYS: Record<string, string> = { documents: 'ordinal', capsules: 'id', text: 'id', settings: 'id', states: 'id', lasting: 'id',
  log: 'revision', live: 'seq', requests: 'id', branches: 'id' }
const sorted = (table: string, value: unknown) => Array.isArray(value)
  ? [...value].sort((a, b) => String(a[KEYS[table]]).localeCompare(String(b[KEYS[table]]), 'en', { numeric: true })) : value

// A write through the store with the module's tables after it (echo): Convex must then hold exactly those rows.
async function roundTrip(t: T, op: string, args: Record<string, unknown>, profile?: string) {
  await t.run(async ctx => {
    const done = await store.runStore(ctx as MutationCtx, op, args, { profile, echo: true })
    const held = await readAll(ctx.db, profile)
    for (const [table, rows] of Object.entries(done.tables!)) expect(sorted(table, held[table]), `${op}: ${table}`).toEqual(sorted(table, rows))
  })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
}

// A personal layout.width on rooms.main for `person`, as the app saves it.
async function widthChange(t: T, person: string, value: number, base?: number) {
  const values = await t.query(api.store.setting_values, { key: KEY, capsule: 'rooms.main', person }) as { setting: string; scope: string; body: string }[]
  const held = values.filter(v => v.setting === 'layout.width' && v.scope === 'personal').map(v => JSON.parse(v.body))[0]
  const doc = { schema: 'capsuleer/setting-value@1', capsule: 'rooms.main', setting: 'layout.width', scope: 'personal', person, value,
    revision: (held?.revision ?? 0) + 1, changed_ms: Date.now(), changed_by: person }
  return { schema: 'capsuleer/change-set@1', id: `settings.${value}`, made_by: { kind: 'person', id: person }, intent: `Width ${value}`,
    base_world_revision: base ?? await revision(t), check_only: false, put: [], delete: [], text: {}, state: [],
    set: [{ value: doc, replaces_revision: held?.revision ?? null }], reset: [] }
}

test('the CAS world loads in one batch, and the jobs emit its image, checkpoint it and audit it', async () => {
  const t = await loaded()
  const held = await notice(t)
  expect(held).toEqual({ singleton: 0, world_revision: held.world_revision, image_revision: held.world_revision, image_changed: held.world_revision })
  const row = await t.query(api.store.app_image, { key: KEY }) as { revision: number; image: string }
  expect(row.revision).toBe(held.world_revision)
  expect(Object.keys(JSON.parse(row.image).capsules)).toContain('rooms.main')
  expect((await t.query(api.store.read_store_audit, { key: KEY }) as { status: string }).status).toBe('passed')
  await t.run(async ctx => {
    expect(await ctx.db.query('job').collect()).toEqual([])
    expect((await ctx.db.query('world').first())!.checkpoint_pending).toBe(false)
    // The image is over 512 KiB, so it is kept in chunks and read back whole.
    const image = (await ctx.db.query('latest_app_image').first())!.image
    expect(image).toEqual({ chunks: expect.any(Number) })
    const chunks = await ctx.db.query('chunk').withIndex('by_owner', q => q.eq('owner', 'latest_app_image/0/image')).collect()
    expect(chunks.length).toBe((image as { chunks: number }).chunks)
    expect(chunks.map(c => c.text).join('')).toBe(row.image)
  })
  // A load once the world is sealed is refused.
  await expect(t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: WORLD }), finish: true }))
    .rejects.toThrow()
})

test('an edit, an undo, a command, its settling and live state keep exactly the module\'s rows, and their reads answer', async () => {
  const t = await loaded()
  const start = await revision(t)
  const edit = await widthChange(t, 'owner', 1111)
  await roundTrip(t, 'apply_change_set', { name: edit.id, change_set: JSON.stringify(edit) })
  expect(await revision(t)).toBe(start + 1)
  const history = await t.query(api.store.history, { key: KEY, limit: 10, person: 'owner' }) as { revision: number; intent: string }[]
  expect(history.map(h => [h.revision, h.intent])).toEqual([[start + 1, 'Width 1111']])
  // The image follows the save.
  expect((await t.query(api.store.app_image, { key: KEY }) as { revision: number }).revision).toBe(start + 1)
  // A second width, undone: the first is back.
  const again = await widthChange(t, 'owner', 1222)
  await roundTrip(t, 'apply_change_set', { name: again.id, change_set: JSON.stringify(again) })
  await roundTrip(t, 'undo_change_set', { revision: start + 2, profile: 'owner' })
  const values = await t.query(api.store.setting_values, { key: KEY, capsule: 'rooms.main', person: 'owner' }) as { setting: string; body: string }[]
  expect(values.filter(v => v.setting === 'layout.width').map(v => JSON.parse(v.body).value)).toEqual([1111])
  // mia's command waits as an approval request tied to its revision, and settles once.
  const command = await widthChange(t, 'mia', 900)
  const notify = JSON.stringify([{ effect: 'notify', ports: { to: 'mia', message: 'cas.command.saved' } }])
  await roundTrip(t, 'apply_command', { name: 'command', change_set: JSON.stringify({ ...command, id: 'command.mia' }), profile: 'mia', requests: notify })
  const requests = await t.query(api.store.effect_requests, { key: KEY, profile: 'mia', since_ms: 0 }) as { id: number; state: string; revision: number }[]
  expect(requests.map(r => [r.state, r.revision])).toEqual([['awaiting', start + 4]])
  expect(await t.query(api.store.effect_requests, { key: KEY, profile: 'owner', since_ms: 0 })).toEqual([])
  // REQ-0014: one request by id, read alone, as the list gives it; none for another profile or another id.
  expect(await t.query(api.store.effect_request, { key: KEY, profile: 'mia', id: requests[0].id })).toEqual(requests[0])
  expect(await t.query(api.store.effect_request, { key: KEY, profile: 'owner', id: requests[0].id })).toBeNull()
  expect(await t.query(api.store.effect_request, { key: KEY, profile: 'mia', id: requests[0].id + 1 })).toBeNull()
  await roundTrip(t, 'settle_request', { id: requests[0].id, profile: 'mia', state: 'done', reason: '' }, 'mia')
  await expect(t.mutation(api.store.settle_request, { key: KEY, id: requests[0].id, profile: 'mia', state: 'done', reason: '' })).rejects.toThrow()
  // Live state: recorded for owner, read back as of now, and not given to mia.
  const record = JSON.stringify({ state: { 'layout.width': 320 }, box: { x: 10, y: 40, width: 200, height: 80 }, signals: { moved: false } })
  await roundTrip(t, 'record_live_state', { profile: 'owner', capsule: 'rooms.main', record, retention: '{"keep":"person"}', fresh: true }, 'owner')
  const recorded = await t.run(async ctx => (await ctx.db.query('live_history').first())!.time_ms)
  const live = await t.query(api.store.live_history_as_of, { key: KEY, capsule: 'rooms.main', time_ms: recorded, profile: 'owner' }) as { profile: string; bounds: string }
  expect([live.profile, JSON.parse(live.bounds).x]).toEqual(['owner', 10])
  await expect(t.query(api.store.live_history_as_of, { key: KEY, capsule: 'rooms.main', time_ms: recorded, profile: 'mia' })).rejects.toThrow(/no live history/)
  // The as-of reads see the world before and after.
  const asOf = await t.query(api.store.setting_values_as_of, { key: KEY, revision: start + 1, capsule: 'rooms.main', person: 'owner' }) as
    { revision: number; values: { setting: string; body: string }[] }
  expect(asOf.revision).toBe(start + 1)
  expect(asOf.values.filter(v => v.setting === 'layout.width').map(v => JSON.parse(v.body).value)).toEqual([1111])
  // As of now owner sees his own newest entry (mia's command is hers).
  const newest = (await t.query(api.store.history, { key: KEY, limit: 1, person: 'owner' }) as { revision: number }[])[0].revision
  expect(newest).toBe(start + 3)
  expect((await t.query(api.store.setting_values_as_of_time, { key: KEY, time_ms: Date.now(), capsule: null, person: 'owner' }) as { revision: number }).revision)
    .toBe(newest)
  const then = await t.query(api.store.image_as_of, { key: KEY, revision: start + 1, person: 'owner' }) as { revision: number; image: string }
  expect([then.revision, typeof JSON.parse(then.image).capsules]).toEqual([start + 1, 'object'])
  expect(typeof await t.query(api.store.client_world, { key: KEY, profile: 'owner' })).toBe('string')
  expect(Array.isArray(await t.query(api.store.person_state, { key: KEY, profile: 'owner', capsule: null }))).toBe(true)
  expect(Array.isArray(await t.query(api.store.lasting, { key: KEY, profile: 'owner' }))).toBe(true)
})

test('a refused change set, command or undo keeps nothing, and the refusal names the store\'s reason', async () => {
  const t = await loaded()
  const edit = await widthChange(t, 'owner', 1111)
  // A kept set gives the store's outcome, its checker's report, which the refresh prints for a catalogue step.
  const outcome = await t.mutation(api.store.apply_change_set, { key: KEY, name: edit.id, change_set: JSON.stringify(edit) })
  expect(JSON.parse(outcome)).toMatchObject({ refusals: [] })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const before = await rowsOf(t)
  const stale = await widthChange(t, 'owner', 1222, 0)
  await expect(t.mutation(api.store.apply_change_set, { key: KEY, name: stale.id, change_set: JSON.stringify(stale) })).rejects.toThrow(/R_WORLD_REVISION/)
  await expect(t.mutation(api.store.apply_command, { key: KEY, name: 'command', change_set: JSON.stringify(stale), profile: 'owner', requests: '[]' }))
    .rejects.toThrow(/R_WORLD_REVISION/)
  await expect(t.mutation(api.store.undo_change_set, { key: KEY, revision: 1, profile: 'mia' })).rejects.toThrow()
  expect(await rowsOf(t)).toEqual(before)
  await t.run(async ctx => { expect(await ctx.db.query('job').collect()).toEqual([]) })
})

// trace: REQ-0016 TST-0010
test('two people change the same capsule at once: the second, made on the world before the first, is refused in the catalogue\'s words and keeps nothing', async () => {
  const t = await loaded()
  // The app's own client sends each change, through Convex's HTTP API, here answered by this store.
  const fetcher = async (url: string, init: RequestInit) => {
    const { path, args } = JSON.parse(String(init.body)) as { path: string; args: [Record<string, unknown>] }
    const fn = (api.store as Record<string, any>)[path.replace(/^store:/, '')]
    try {
      const value = new URL(url).pathname.endsWith('/mutation') ? await t.mutation(fn, args[0]) : await t.query(fn, args[0])
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      return new Response(JSON.stringify({ status: 'success', value: value ?? null }), { status: 200 })
    } catch (error) {
      return new Response(JSON.stringify({ status: 'error', errorMessage: 'refused', errorData: (error as { data?: unknown }).data }), { status: 560 })
    }
  }
  vi.stubEnv('VITE_CAS_STORE_KEY', KEY)
  const at = (profile: string) => storeAddress(new URLSearchParams(`store=http://127.0.0.1:3299&db=capsuleer-dev&profile=${profile}`))!
  // Both read the world, then each makes rooms.main's shared width over what they read.
  const base = await revision(t)
  const shared = (person: string, value: number) => {
    const doc = { schema: 'capsuleer/setting-value@1', capsule: 'rooms.main', setting: 'layout.width', scope: 'shared', value,
      revision: 1, changed_ms: Date.now(), changed_by: person }
    return { name: `width.${person}`, change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: `width.${person}`,
      made_by: { kind: 'person', id: person }, intent: `Width ${value}`, base_world_revision: base, check_only: false, put: [], delete: [],
      text: {}, state: [], set: [{ value: doc, replaces_revision: null }], reset: [] }) }
  }
  const [first, second] = [shared('owner', 1111), shared('sam', 1222)]
  await callStore(at('owner'), 'apply_change_set', first, fetcher)
  const kept = await rowsOf(t)
  const refused = await callStore(at('sam'), 'apply_change_set', second, fetcher).then(() => undefined, (error: unknown) => error) as StoreRefused
  expect(refused).toBeInstanceOf(StoreRefused)
  const codes = (JSON.parse(refused.reason) as { refusals: { code: string }[] }).refusals.map(r => r.code)
  expect(codes).toEqual(expect.arrayContaining(['R_WORLD_REVISION', 'R_REPLACES_REVISION']))
  expect(refused.message).toBe(said('cas.store.refused_change', { reasons: refusalWords(refused.reason) }))
  expect(refused.message).toMatch(/replaces revision null, current revision 1/)
  expect(await rowsOf(t)).toEqual(kept)
  const history = await t.query(api.store.history, { key: KEY, limit: 1, person: null }) as { made_by: { id: string }; intent: string }[]
  expect(history.map(h => [h.made_by.id, h.intent])).toEqual([['owner', 'Width 1111']])
})

test('a rollback plan writes nothing, and rolling a capsule back removes what was put since', async () => {
  const t = await loaded()
  // A plain capsule homed in another, put again as spec.room (rollback.rs's pair).
  const capsules = await t.run(async ctx => (await ctx.db.query('capsule').collect()).map(c => JSON.parse(c.body)))
  const plain = (v: Record<string, unknown>) => ['logic', 'ports', 'wires', 'bindings', 'flow', 'machine', 'verdict'].every(f => !(f in v))
  const host = capsules.find(v => plain(v) && typeof v.home?.capsule === 'string' && Number.isInteger(v.revision))!
  const before = await revision(t)
  const put = { schema: 'capsuleer/change-set@1', id: 'spec.put', made_by: { kind: 'person', id: 'mia' }, intent: 'Spec change',
    base_world_revision: before, check_only: false, put: [{ capsule: { ...host, id: 'spec.room', revision: 1 }, replaces_revision: null }],
    delete: [], text: {}, state: [], set: [], reset: [] }
  await roundTrip(t, 'apply_change_set', { name: 'spec', change_set: JSON.stringify(put) })
  const values = (base: number) => JSON.stringify({ ...put, id: `rollback.${base}`, intent: 'Roll back', base_world_revision: base, put: [] })
  const all = await rowsOf(t)
  const plan = JSON.parse(await t.query(api.store.rollback_plan, { key: KEY, revision: before, capsules: ['spec.room'], change_set: values(before + 1) }) as string)
  expect(plan.revision).toBe(before)
  expect(plan.chosen.map((c: { id: string }) => c.id)).toEqual(['spec.room'])
  expect(await rowsOf(t)).toEqual(all)
  await roundTrip(t, 'rollback_capsules', { revision: before, capsules: ['spec.room'], change_set: values(before + 1) })
  await t.run(async ctx => { expect(await ctx.db.query('capsule').withIndex('by_key', q => q.eq('id', 'spec.room')).unique()).toBeNull() })
  expect(await revision(t)).toBe(before + 2)
})

test('adopting the shipped core when the world holds it changes nothing, and owner_tables reads the world\'s rows', async () => {
  const t = await loaded()
  const before = await rowsOf(t)
  expect(typeof await t.mutation(api.store.adopt_shipped_core, { key: KEY })).toBe('string')
  expect(await rowsOf(t)).toEqual(before)
  const rows = await t.query(internal.store.owner_tables, {}) as Record<string, unknown[]>
  expect(Object.keys(rows).sort()).toEqual(['capsule', 'document', 'setting_value', 'text_entry', 'world'])
  expect(rows.capsule.length).toBe((before.capsules as unknown[]).length)
})

test('a job the store fails is logged with its reason and ends, so the queue goes on', async () => {
  const t = await loaded()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  // An image due over a capsule the compiler can't read makes the image emit fail.
  await t.run(async ctx => {
    const capsule = (await ctx.db.query('capsule').withIndex('by_key', q => q.eq('id', 'rooms.main')).unique())!
    await ctx.db.patch(capsule._id, { body: '{' })
    const world = (await ctx.db.query('world').first())!
    await ctx.db.patch(world._id, { image_pending: true })
    await ctx.db.delete((await ctx.db.query('latest_app_image').first())!._id)
    await schedule(ctx.db, ctx.scheduler, 'image')
    await schedule(ctx.db, ctx.scheduler, 'audit')
  })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(errors.mock.calls.map(c => String(c[0]).split(' ')[0])).toContain('APP_IMAGE_EMIT_FAILED')
  await t.run(async ctx => { expect(await ctx.db.query('job').collect()).toEqual([]) })
})

// Issue 897: the app shows a change to a capsule only once its image arrives, so the image runs ahead of the audit and the
// checkpoint the same save queued before it.
test('after a save the image job runs first, then the audit and the checkpoint', async () => {
  const t = await loaded()
  const calls = vi.spyOn(console, 'log').mockImplementation(() => {})
  const edit = await widthChange(t, 'owner', 1111)
  await t.mutation(api.store.apply_change_set, { key: KEY, name: edit.id, change_set: JSON.stringify(edit) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const jobs = ['emit_app_image', 'audit_store', 'persist_checked_state']
  const ops = calls.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('STORE_CALL ')).map(l => JSON.parse(l.slice(11)).op as string)
  expect(ops.filter(op => jobs.includes(op))).toEqual(jobs)
  expect((await t.query(api.store.app_image, { key: KEY }) as { revision: number }).revision).toBe(await revision(t))
})

// Issue 897: a run that fails as a whole (here its image row breaks a limit as it is written) kept its job with no runner
// until the once-a-minute cron; it is tried again at once.
test('a job run that fails as a whole is tried again at once, and its image arrives without the cron', async () => {
  const t = await loaded()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const prefix = (await t.query(api.store.app_image, { key: KEY }) as { image: string }).image.slice(0, 64)
  // The image whole, as tables.ts insert measures it before keeping it in chunks; reads see only chunks of it.
  const whole = (input?: string) => input !== undefined && input.length > 512 * 1024 && input.startsWith(prefix)
  const encode = TextEncoder.prototype.encode
  const changed = (await notice(t)).image_changed
  let forced = 0
  vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (this: TextEncoder, input?: string) {
    if (forced === 0 && whole(input)) { forced++; throw new Error('forced: the image row breaks a limit') }
    return encode.call(this, input)
  })
  const edit = await widthChange(t, 'owner', 1111)
  await t.mutation(api.store.apply_change_set, { key: KEY, name: edit.id, change_set: JSON.stringify(edit) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(forced).toBe(1)
  expect(errors.mock.calls.map(c => String(c[0]).split(' ')[0])).toEqual(['STORE_JOB_RUN_FAILED'])
  // A width alone leaves the image's text as it was, so image_changed stays where the load's image put it (#1118).
  expect(await notice(t)).toEqual({ singleton: 0, world_revision: await revision(t), image_revision: await revision(t), image_changed: changed })
  await t.run(async ctx => { expect(await ctx.db.query('job').collect()).toEqual([]) })
})

// A run that keeps failing is tried twice, then waits for kick_jobs (the cron's call), which tries it twice again.
test('a job run that keeps failing is tried twice, then left for kick_jobs', async () => {
  const t = await loaded()
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const prefix = (await t.query(api.store.app_image, { key: KEY }) as { image: string }).image.slice(0, 64)
  // The image whole, as tables.ts insert measures it before keeping it in chunks; reads see only chunks of it.
  const whole = (input?: string) => input !== undefined && input.length > 512 * 1024 && input.startsWith(prefix)
  const encode = TextEncoder.prototype.encode
  const failing = vi.spyOn(TextEncoder.prototype, 'encode').mockImplementation(function (this: TextEncoder, input?: string) {
    if (whole(input)) throw new Error('forced: the image row breaks a limit')
    return encode.call(this, input)
  })
  const edit = await widthChange(t, 'owner', 1111)
  await t.mutation(api.store.apply_change_set, { key: KEY, name: edit.id, change_set: JSON.stringify(edit) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const failed = () => errors.mock.calls.filter(c => String(c[0]).startsWith('STORE_JOB_RUN_FAILED')).length
  expect(failed()).toBe(2)
  await t.run(async ctx => { expect((await ctx.db.query('job').collect()).map(j => j.kind)).toContain('image') })
  failing.mockRestore()
  expect(await t.mutation(internal.store.kick_jobs, {})).toBe(true)
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(failed()).toBe(2)
  expect((await notice(t)).image_revision).toBe(await revision(t))
  await t.run(async ctx => { expect(await ctx.db.query('job').collect()).toEqual([]) })
})

test('every entry point but the revision notice refuses a call without the store\'s access key, or with another', async () => {
  const t = await loaded()
  const edit = await widthChange(t, 'owner', 1111)
  const before = await rowsOf(t)
  for (const key of [undefined, '', 'b'.repeat(64), KEY.slice(1), KEY + 'a']) {
    await expect(t.query(api.store.setting_values, { key, capsule: null, person: null })).rejects.toThrow(/access key/)
    await expect(t.query(api.store.app_image, { key })).rejects.toThrow(/access key/)
    await expect(t.mutation(api.store.apply_change_set, { key, name: edit.id, change_set: JSON.stringify(edit) })).rejects.toThrow(/access key/)
  }
  expect(await rowsOf(t)).toEqual(before)
  // A deployment given no key answers no call that needs one.
  vi.stubEnv('CAS_STORE_KEY', '')
  await expect(t.query(api.store.app_image, { key: '' })).rejects.toThrow(/access key/)
  // The revision notice needs none.
  expect(Object.keys(await notice(t)).sort()).toEqual(['image_changed', 'image_revision', 'singleton', 'world_revision'])
})

test('only the revision notice and the module\'s answers are public; the owner read and the job queue are internal', async () => {
  const functions = Object.entries(store).filter(([, f]) => typeof f === 'function' && ('isQuery' in f || 'isMutation' in f || 'isAction' in f)) as unknown as
    [string, { isPublic?: boolean; isInternal?: boolean; exportArgs(): string }][]
  // Each public one but the notice takes the access key.
  expect(functions.filter(([, f]) => f.isPublic && !('key' in JSON.parse(f.exportArgs()).value)).map(([n]) => n)).toEqual(['read_world_revision'])
  expect(functions.filter(([, f]) => f.isInternal).map(([n]) => n).sort()).toEqual(['file_by_hash', 'file_bytes', 'keep_file', 'kick_jobs', 'owner_tables', 'run_job', 'run_jobs'])
  expect(functions.filter(([, f]) => f.isPublic).map(([n]) => n).sort()).toEqual(['adopt_shipped_core', 'app_image', 'apply_change_set',
    'apply_command', 'branch_apply', 'branch_diff', 'branch_open', 'branch_read', 'branch_undo', 'branches', 'client_world', 'discard_branch',
    'effect_request', 'effect_requests', 'history', 'image_as_of', 'lasting', 'live_history_as_of', 'load_world_batch',
    'person_state', 'promote_branch', 'put_file', 'read_branch_revision', 'read_file', 'read_store_audit', 'read_world_revision', 'record_live_state',
    'request_effects', 'rollback_capsules', 'rollback_plan', 'setting_values', 'setting_values_as_of', 'setting_values_as_of_time', 'settle_request',
    'undo_change_set'])
  // The notice the app subscribes to holds the revisions only: nothing of a capsule, setting, person or text.
  const t = await loaded()
  expect(Object.keys(await notice(t)).sort()).toEqual(['image_changed', 'image_revision', 'singleton', 'world_revision'])
})

// Goal 28e: file content is kept once by the SHA-256 of its bytes in Convex file storage, and read back by that hash, only
// with the store's access key; a run's save_file waits as the profile's request, numbered by the store's counter.
test('file content is kept once by its hash and read only with the access key; a run\'s save waits as a request', async () => {
  const t = await loaded()
  const content = 'date,payee,amount\r\n2026-11-01,"Smith, J",-12.50\r\n'
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content)))]
    .map(b => b.toString(16).padStart(2, '0')).join('')
  const size = new TextEncoder().encode(content).length
  expect(await t.action(api.store.put_file, { key: KEY, content })).toEqual({ hash, size })
  // The same content again keeps no second copy.
  expect(await t.action(api.store.put_file, { key: KEY, content })).toEqual({ hash, size })
  expect(await t.run(ctx => ctx.db.query('file').collect())).toHaveLength(1)
  expect(await t.action(api.store.read_file, { key: KEY, hash })).toBe(content)
  expect(await t.action(api.store.read_file, { key: KEY, hash: 'f'.repeat(64) })).toBeNull()
  for (const key of [undefined, '', 'b'.repeat(64)]) {
    await expect(t.action(api.store.read_file, { key, hash })).rejects.toThrow(/access key/)
    await expect(t.action(api.store.put_file, { key, content: 'other' })).rejects.toThrow(/access key/)
  }
  await expect(t.action(api.store.put_file, { key: KEY, content: 'x'.repeat(1_120_749) })).rejects.toThrow(/at most data.file_bytes, 1120748 bytes in this world/)
  const file = { name: 'expenses.csv', type: 'text/csv', size, hash }
  const before = await rowsOf(t)
  await roundTrip(t, 'request_effects', { profile: 'mia', requests: JSON.stringify([{ effect: 'save_file', ports: { file } }]) }, 'mia')
  const requests = await t.query(api.store.effect_requests, { key: KEY, profile: 'mia', since_ms: 0 }) as { id: number; revision: number; effect: string; state: string; ports: string }[]
  expect(requests.map(r => [r.revision, r.effect, r.state, JSON.parse(r.ports)])).toEqual([[0, 'save_file', 'awaiting', { file }]])
  expect(await t.mutation(api.store.request_effects, { key: KEY, profile: 'mia', requests: JSON.stringify([{ effect: 'save_file', ports: { file } }]) }))
    .toEqual([requests[0].id + 1])
  // A run can't ask for an effect that isn't a file save, and a refusal keeps nothing.
  const held = await rowsOf(t)
  await expect(t.mutation(api.store.request_effects, { key: KEY, profile: 'mia',
    requests: JSON.stringify([{ effect: 'notify', ports: { to: 'mia', message: 'cas.command.saved' } }]) })).rejects.toThrow(/not an effect a run can ask/)
  expect(await rowsOf(t)).toEqual(held)
  expect((before as { requests: unknown[] }).requests).toEqual([])
})

// REQ-0015 (TST-0009): a branch's writes keep exactly the module's rows and touch only the branch; the shared world is
// unchanged while the branch is read as it would look; promote writes each change to the shared world as a revision in
// History; discard drops another branch; a conflict refuses the promote naming the capsule, and keeps nothing.
test('a branch keeps the shared world as it was until a person promotes it, and a conflict keeps nothing', async () => {
  const t = await loaded()
  const start = await revision(t)
  const shared = await rowsOf(t)
  const open = async (maker: 'agent' | undefined, profile: string) => {
    await roundTrip(t, 'branch_open', { profile, ...maker ? { maker } : {} })
    return Math.max(...(await t.query(api.store.branches, { key: KEY }) as { id: number }[]).map(b => b.id))
  }
  const id = await open('agent', 'claude')
  const at = async (branch: number) => (await t.query(api.store.read_branch_revision, { key: KEY, branch }) as { world_revision: number }).world_revision
  const edit = async (branch: number, value: number) => ({ ...await widthChange(t, 'owner', value, await at(branch)), made_by: { kind: 'agent', id: 'claude' } })
  const first = await edit(id, 1111)
  await roundTrip(t, 'branch_apply', { branch: id, name: first.id, change_set: JSON.stringify(first) })
  // Nothing of the shared world moved: only the branch row and its counter were written.
  const after = await rowsOf(t)
  for (const table of Object.keys(shared)) if (table !== 'branches' && table !== 'counters') expect(after[table], table).toEqual(shared[table])
  expect(await revision(t)).toBe(start)
  // The branch is read as it would look: its revision, image and stored values carry the change.
  expect(await at(id)).toBe(start + 1)
  const image = await t.query(api.store.branch_read, { key: KEY, branch: id, op: 'app_image', args: {} }) as { revision: number }
  expect(image.revision).toBe(start + 1)
  const values = await t.query(api.store.branch_read, { key: KEY, branch: id, op: 'setting_values', args: { capsule: 'rooms.main', person: 'owner' } }) as { setting: string; body: string }[]
  expect(values.filter(v => v.setting === 'layout.width').map(v => JSON.parse(v.body).value)).toEqual([1111])
  const diff = await t.query(api.store.branch_diff, { key: KEY, branch: id, locale: 'en-GB', person: 'owner' }) as { values: { capsule: string; setting: string; change: string; value: unknown }[] }
  expect(diff.values.map(v => [v.capsule, v.setting, v.change, v.value])).toEqual([['rooms.main', 'layout.width', 'changed', 1111]])
  // Another branch, discarded: gone, and the shared world untouched.
  const other = await open('agent', 'claude')
  const second = await edit(other, 1333)
  await roundTrip(t, 'branch_apply', { branch: other, name: second.id, change_set: JSON.stringify(second) })
  await roundTrip(t, 'discard_branch', { branch: other, profile: 'owner' })
  expect(await t.query(api.store.read_branch_revision, { key: KEY, branch: other })).toBeNull()
  expect(await revision(t)).toBe(start)
  // Promoted by a person: the change is a revision of the shared world, the agent's in History, and the branch is gone.
  await expect(t.mutation(api.store.promote_branch, { key: KEY, branch: id, profile: 'owner', changes: 1 })).resolves.toEqual([start + 1])
  expect(await revision(t)).toBe(start + 1)
  const history = await t.query(api.store.history, { key: KEY, limit: 1, person: 'owner' }) as { revision: number; made_by: { kind: string; id: string } }[]
  expect(history.map(h => [h.revision, h.made_by])).toEqual([[start + 1, { kind: 'agent', id: 'claude' }]])
  expect(await t.query(api.store.branches, { key: KEY })).toEqual([])
  // A branch that changes what the shared world changed since it began is refused, naming the capsule, and keeps nothing.
  const third = await open('agent', 'claude')
  const late = await edit(third, 1444)
  await roundTrip(t, 'branch_apply', { branch: third, name: late.id, change_set: JSON.stringify(late) })
  const mine = await widthChange(t, 'owner', 1555)
  await roundTrip(t, 'apply_change_set', { name: mine.id, change_set: JSON.stringify(mine) })
  const held = await rowsOf(t)
  await expect(t.mutation(api.store.promote_branch, { key: KEY, branch: third, profile: 'owner', changes: 1 }))
    .rejects.toThrow(/R_BRANCH_CONFLICT.*rooms\.main's layout\.width changed in the shared world at revision/)
  expect(await rowsOf(t)).toEqual(held)
  // Only a person promotes; the access key guards every branch call.
  await expect(t.mutation(api.store.branch_open, { profile: 'claude', maker: 'agent' })).rejects.toThrow(/access key/)
  await expect(t.query(api.store.read_branch_revision, { branch: third })).rejects.toThrow(/access key/)
})
