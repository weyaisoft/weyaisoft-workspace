// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// The capsule store's entry points: each Fork reducer is a mutation and each procedure a query, with the same arguments
// and outcomes (crates/capsule-store/src/lib.rs documents each). Every one but the three plain row reads runs the store
// module (wasm.ts) on the rows it needs (tables.ts), so the compiler alone decides whether a change set is sound. A
// refusal throws a ConvexError whose data is the store's reason (a compiler report's JSON for a refused change set), and
// Convex keeps none of the call's writes. The scheduled jobs (checkpoint, image emit, audit) run as run_job.
import { ConvexError, v } from 'convex/values'
import { action, internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { applyWrites, ownerTables, readTables, type Kind, type Run } from './tables'
import { storeCall } from './wasm'
import { internal } from './_generated/api'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'

const optional = v.union(v.string(), v.null())

interface Done { result: unknown; writes: Record<string, unknown>[]; tables?: Record<string, unknown> }

// One store call on this transaction's rows, at its time, without its writes: a refusal throws a ConvexError.
async function callStore(ctx: QueryCtx | MutationCtx, op: string, args: Record<string, unknown>,
  options: { profile?: string; echo?: boolean }): Promise<Done> {
  // settle_request and effect_request name the one request they read (tables.ts readTables).
  const one = (op === 'settle_request' || op === 'effect_request') && typeof args.id === 'number' ? args.id : undefined
  const tables = await readTables(ctx.db, op, options.profile, one)
  const reply = storeCall({ op, args, tables, now_ms: Date.now(), echo: options.echo === true })
  // The module's linear memory after the call, for the limits scripts/cas.py sets (ISOLATE_MAX_ARRAY_BUFFER_TOTAL_SIZE).
  console.log(`STORE_CALL ${JSON.stringify({ op, memory: reply.memory, refused: reply.status === 'refused' })}`)
  if (reply.status === 'refused') throw new ConvexError(reply.reason)
  return JSON.parse(reply.payload) as Done
}
// One store call and its writes. A query's call never writes; a write call makes its writes in this transaction.
export async function runStore(ctx: QueryCtx | MutationCtx, op: string, args: Record<string, unknown>,
  options: { profile?: string; running?: Run; echo?: boolean } = {}): Promise<Done> {
  const done = await callStore(ctx, op, args, options)
  if (done.writes.length) {
    if (!('scheduler' in ctx)) throw new Error(`The store's ${op} read wrote rows`)
    await applyWrites((ctx as MutationCtx).db, (ctx as MutationCtx).scheduler, done.writes, options.running)
  }
  return done
}
// The store's access key. Convex answers a call from any web page the owner visits (its CORS allows every origin, with no
// setting to narrow it), so every entry point but the revision notice, which holds nothing private, takes `key`: the key
// scripts/dev_store.py derives from the store's admin key and sets as CAS_STORE_KEY, and scripts/cas.py gives the app. A
// call without it, or with another, is refused before it reads a row.
const KEY = { key: v.optional(v.string()) }
// Convex gives functions their deployment's environment variables as Node does; the app has no Node types.
declare const process: { env: Record<string, string | undefined> }
type Keyed = { key?: string } & Record<string, unknown>
function unlock({ key, ...args }: Keyed): Record<string, unknown> {
  const held = process.env.CAS_STORE_KEY ?? ''
  let differ = !held || key === undefined || key.length !== held.length ? 1 : 0
  for (let i = 0; i < held.length; i++) differ |= ((key ?? '').charCodeAt(i) | 0) ^ held.charCodeAt(i)
  if (differ) throw new ConvexError("This store answers CAS's own app only, and the call's access key is missing or wrong: open CAS from scripts/cas.py.")
  return args
}
const write = async (ctx: MutationCtx, op: string, args: Keyed, profile?: string) => { await runStore(ctx, op, unlock(args), { profile }) }
const read = async (ctx: QueryCtx, op: string, args: Keyed, profile?: string) => (await runStore(ctx, op, unlock(args), { profile })).result

// Writes.
// Gives the store's outcome: the checker's report, and for a setting catalogue step the capsules it widened and the held
// values its migration moved (ARC-0007 point 11, REQ-0010 point 4), which the build's refresh prints.
export const apply_change_set = mutation({ args: { ...KEY, name: v.string(), change_set: v.string() },
  handler: async (ctx, args) => (await runStore(ctx, 'apply_change_set', unlock(args), {})).result as string })
export const apply_command = mutation({ args: { ...KEY, name: v.string(), change_set: v.string(), profile: v.string(), requests: v.string() },
  handler: (ctx, args) => write(ctx, 'apply_command', args) })
// An agent undoes its own change with maker 'agent' and its id as profile; a person leaves maker out.
export const undo_change_set = mutation({ args: { ...KEY, revision: v.number(), profile: v.string(), maker: v.optional(v.union(v.literal('person'), v.literal('agent'))) },
  handler: (ctx, args) => write(ctx, 'undo_change_set', args) })
export const rollback_capsules = mutation({ args: { ...KEY, revision: v.number(), capsules: v.array(v.string()), change_set: v.string() },
  handler: (ctx, args) => write(ctx, 'rollback_capsules', args) })
export const record_live_state = mutation({
  args: { ...KEY, profile: v.string(), capsule: v.string(), record: v.string(), retention: v.string(), fresh: v.boolean() },
  handler: (ctx, args) => write(ctx, 'record_live_state', args, args.profile) })
// Goal 28e: a script run's save_file, kept as a request awaiting the profile's approval (lib.rs request_effects); gives the
// ids the store numbered them with.
export const request_effects = mutation({ args: { ...KEY, profile: v.string(), requests: v.string() },
  handler: async (ctx, args) => (await runStore(ctx, 'request_effects', unlock(args), { profile: args.profile })).result as number[] })
export const settle_request = mutation({ args: { ...KEY, id: v.number(), profile: v.string(), state: v.string(), reason: v.string() },
  handler: (ctx, args) => write(ctx, 'settle_request', args, args.profile) })
// The load and the core adoption take nothing a client could use against the world: a load is refused once the world is
// sealed, and adoption writes only what this build ships (lib.rs). scripts/dev_store.py calls them.
export const load_world_batch = mutation({ args: { ...KEY, batch: v.string(), finish: v.boolean() }, handler: (ctx, args) => write(ctx, 'load_world_batch', args) })
export const adopt_shipped_core = mutation({ args: KEY, handler: async (ctx, args) => (await runStore(ctx, 'adopt_shipped_core', unlock(args))).result as string })

// REQ-0015: branches of the world (crates/capsule-store/src/branch.rs). A branch holds change sets apart from the shared
// world; only promote, by a person, writes them to it, each through apply_change_set. An agent opens, saves on and undoes
// on its branch with maker 'agent' and its id as profile; a person leaves maker out.
const maker = v.optional(v.union(v.literal('person'), v.literal('agent')))
export const branch_open = mutation({ args: { ...KEY, profile: v.string(), maker },
  handler: async (ctx, args) => (await runStore(ctx, 'branch_open', unlock(args))).result as number })
export const branch_apply = mutation({ args: { ...KEY, branch: v.number(), name: v.string(), change_set: v.string() },
  handler: async (ctx, args) => (await runStore(ctx, 'branch_apply', unlock(args))).result as string })
export const branch_undo = mutation({ args: { ...KEY, branch: v.number(), revision: v.number(), profile: v.string(), maker },
  handler: async (ctx, args) => (await runStore(ctx, 'branch_undo', unlock(args))).result as string })
// changes: how many change sets the branch held in the diff the person was shown; a branch holding more is refused.
export const promote_branch = mutation({ args: { ...KEY, branch: v.number(), profile: v.string(), changes: v.number() },
  handler: async (ctx, args) => (await runStore(ctx, 'promote_branch', unlock(args))).result as number[] })
export const discard_branch = mutation({ args: { ...KEY, branch: v.number(), profile: v.string(), maker },
  handler: (ctx, args) => write(ctx, 'discard_branch', args) })
export const branches = query({ args: KEY, handler: (ctx, args) => read(ctx, 'branches', args) })
// A branch's revision notice: the numbers a reader following the branch subscribes to, as read_world_revision's are for
// the shared world, or null once the branch is promoted or discarded.
export const read_branch_revision = query({ args: { ...KEY, branch: v.number() }, handler: (ctx, args) => read(ctx, 'read_branch_revision', args) })
// One of the shared world's reads (app_image, setting_values, client_world, history, person_state, lasting), made of the
// world as the branch has it; `args` are that read's own.
export const branch_read = query({ args: { ...KEY, branch: v.number(), op: v.string(), args: v.any() },
  handler: (ctx, args) => read(ctx, 'branch_read', args) })
export const branch_diff = query({ args: { ...KEY, branch: v.number(), locale: v.string(), person: optional },
  handler: (ctx, args) => read(ctx, 'branch_diff', args) })

// Reads.
export const rollback_plan = query({ args: { ...KEY, revision: v.number(), capsules: v.array(v.string()), change_set: v.string() },
  handler: (ctx, args) => read(ctx, 'rollback_plan', args) })
export const history = query({ args: { ...KEY, limit: v.number(), person: optional }, handler: (ctx, args) => read(ctx, 'history', args) })
export const setting_values = query({ args: { ...KEY, capsule: optional, person: optional }, handler: (ctx, args) => read(ctx, 'setting_values', args) })
export const setting_values_as_of = query({ args: { ...KEY, revision: v.number(), capsule: optional, person: optional },
  handler: (ctx, args) => read(ctx, 'setting_values_as_of', args) })
export const setting_values_as_of_time = query({ args: { ...KEY, time_ms: v.number(), capsule: optional, person: optional },
  handler: (ctx, args) => read(ctx, 'setting_values_as_of_time', args) })
export const image_as_of = query({ args: { ...KEY, revision: v.number(), person: optional }, handler: (ctx, args) => read(ctx, 'image_as_of', args) })
export const person_state = query({ args: { ...KEY, profile: optional, capsule: optional }, handler: (ctx, args) => read(ctx, 'person_state', args) })
export const lasting = query({ args: { ...KEY, profile: optional }, handler: (ctx, args) => read(ctx, 'lasting', args) })
export const live_history_as_of = query({ args: { ...KEY, capsule: v.string(), time_ms: v.number(), profile: v.string() },
  handler: (ctx, args) => read(ctx, 'live_history_as_of', args, args.profile) })
export const effect_requests = query({ args: { ...KEY, profile: v.string(), since_ms: v.number() },
  handler: (ctx, args) => read(ctx, 'effect_requests', args, args.profile) })
// REQ-0014: one of the profile's requests by id, or null; the local handler reads the request it carries out so.
export const effect_request = query({ args: { ...KEY, profile: v.string(), id: v.number() },
  handler: (ctx, args) => read(ctx, 'effect_request', args, args.profile) })
export const client_world = query({ args: { ...KEY, profile: optional }, handler: (ctx, args) => read(ctx, 'client_world', args) })

// The three reads that are one row as kept (lib.rs app_image, world_revision and store_audit return the row): read here.
const row = async (ctx: QueryCtx, op: 'image' | 'notification' | 'audit') => (await readTables(ctx.db, op === 'image' ? 'app_image'
  : op === 'notification' ? 'read_world_revision' : 'read_store_audit'))[op] ?? null
export const app_image = query({ args: KEY, handler: (ctx, args) => { unlock(args); return row(ctx, 'image') } })
export const read_world_revision = query({ args: {}, handler: ctx => row(ctx, 'notification') })
export const read_store_audit = query({ args: KEY, handler: (ctx, args) => { unlock(args); return row(ctx, 'audit') } })

// The scheduled jobs (module.rs's scheduled reducers), run after the commit that scheduled them, one per transaction: a
// waiting image first, since the app shows a change to a capsule only once its image arrives and the audit and the
// checkpoint each check the whole world (issue 897), then the others oldest first (tables.ts schedule). None reads what
// another writes: the image is emitted from the rows, the checkpoint from the rows or its own last state, the audit from
// the rows and its own state. A run the store refuses, or whose store call fails, is logged with its reason and writes
// nothing; its job ends, so the next commit that needs one schedules it again. A run that fails otherwise (it loses its
// transaction to other commits on every retry, or its writes break a Convex limit) keeps its job: run_jobs tries the
// queue once more at once, and kick_jobs runs it again after that.
const JOBS: Record<Kind, string> = { checkpoint: 'persist_checked_state', image: 'emit_app_image', audit: 'audit_store' }
const FAILED: Record<Kind, string> = { image: 'APP_IMAGE_EMIT_FAILED', checkpoint: 'CHECKPOINT_FAILED', audit: 'STORE_AUDIT_FAILED' }
// Runs the next job and gives whether more wait.
export const run_job = internalMutation({
  args: {},
  handler: async ctx => {
    const row = await ctx.db.query('job').withIndex('by_kind', q => q.eq('kind', 'image')).first() ?? await ctx.db.query('job').first()
    if (!row) return false
    const run: Run = { job: row._id, kind: row.kind as Kind, again: false }
    let done: Done | undefined
    try {
      done = await callStore(ctx, JOBS[run.kind], {}, {})
    } catch (error) {
      const revision = (await ctx.db.query('world').first())?.revision ?? 0
      const reason = error instanceof ConvexError ? error.data : (error as Error).message
      console.error(`${FAILED[run.kind]} ${JSON.stringify({ revision, error: reason })}`)
    }
    if (done) {
      await applyWrites(ctx.db, ctx.scheduler, done.writes, run)
      const audit = done.writes.find(w => 'commit_audit' in w)?.commit_audit as { status: string; revision: number; refusals: string } | undefined
      if (audit?.status === 'failed') console.error(`STORE_AUDIT_FAILED ${JSON.stringify({ revision: audit.revision, refusals: audit.refusals })}`)
    }
    // A run that asked for its kind again goes to the back of the queue.
    await ctx.db.delete(row._id)
    if (run.again) await ctx.db.insert('job', { kind: run.kind })
    return await ctx.db.query('job').first() !== null
  },
})
// The queue's runner: one job, then itself again while jobs wait. A run that fails as a whole keeps its job and is tried
// once more at once, the next job then being the image if one waits; a second failure ends the runner with the job still
// waiting, and kick_jobs's cron (crons.ts) starts the queue again within the minute, two tries each time.
export const run_jobs = internalAction({
  args: {},
  handler: async ctx => {
    let more = false
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        more = await ctx.runMutation(internal.store.run_job, {})
        break
      } catch (error) {
        console.error(`STORE_JOB_RUN_FAILED ${JSON.stringify({ attempt, error: (error as Error).message })}`)
        if (attempt === 2) return
      }
    }
    if (more) await ctx.scheduler.runAfter(0, internal.store.run_jobs, {})
  },
})

// Runs the queue again when jobs wait with no runner scheduled or running (a run that failed leaves them so). The cron
// (crons.ts) calls it every minute, and scripts/dev_store.py with the admin key each time it starts the store. Runners
// are scheduled one after another, so a live one is among the newest scheduled functions; a runner that gave up after
// its second failed try is not pending or running, so the queue starts again here.
export const kick_jobs = internalMutation({
  args: {},
  handler: async ctx => {
    if (!await ctx.db.query('job').first()) return false
    const runners = await ctx.db.system.query('_scheduled_functions').order('desc').take(100)
    if (runners.some(f => f.name.endsWith('run_jobs') && (f.state.kind === 'pending' || f.state.kind === 'inProgress'))) return false
    await ctx.scheduler.runAfter(0, internal.store.run_jobs, {})
    return true
  },
})

// Goal 28e (BRN-0041): file content, kept once by the SHA-256 of its bytes in Convex file storage, beside the capsule
// store. put_file keeps the content of a file the person picked, or one a run wrote for save_file, and gives its hash;
// read_file gives the content kept under a hash. Both take the access key, so nothing kept is readable without it, and
// no storage URL ever leaves the store. Content is text of at most data.file_bytes, the world's value (REQ-0010 step 4):
// platform.settings's own value, else the catalogue default the latest image lists on it, else (no image yet) the shipped
// catalogue's default.
const shippedFileBytes = catalogue.settings.find(s => s.id === 'data.file_bytes')?.default
export const file_bytes = internalQuery({ args: {}, handler: async (ctx): Promise<number> => {
  const settings = await ctx.db.query('capsule').withIndex('by_key', q => q.eq('id', 'platform.settings')).unique()
  const own = settings ? (JSON.parse(settings.body) as { values?: Record<string, unknown> }).values?.['data.file_bytes'] : undefined
  if (typeof own === 'number') return own
  const image = (await readTables(ctx.db, 'app_image')).image as { image?: string } | null
  const layers = image?.image ? JSON.parse(image.image)?.capsules?.['platform.settings']?.settings?.['data.file_bytes']?.layers : undefined
  const fallback = layers?.catalogue_default?.value ?? shippedFileBytes
  if (typeof fallback !== 'number') throw new ConvexError('The setting catalogue lists no data.file_bytes, so the store keeps no file.')
  return fallback
} })
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
const keptFile = (ctx: QueryCtx, hash: string) => ctx.db.query('file').withIndex('by_hash', q => q.eq('hash', hash)).first()
export const file_by_hash = internalQuery({ args: { hash: v.string() }, handler: (ctx, { hash }) => keptFile(ctx, hash) })
// Another call may have kept the same content since this one looked: the first row stands and this copy goes.
export const keep_file = internalMutation({ args: { hash: v.string(), size: v.number(), storage: v.id('_storage') },
  handler: async (ctx, row) => {
    if (await keptFile(ctx, row.hash)) await ctx.storage.delete(row.storage)
    else await ctx.db.insert('file', row)
  } })
export const put_file = action({ args: { ...KEY, content: v.string() }, handler: async (ctx, args) => {
  const { content } = unlock(args) as { content: string }
  const bytes = new TextEncoder().encode(content)
  const most = await ctx.runQuery(internal.store.file_bytes, {})
  if (bytes.length > most) throw new ConvexError(`A file holds at most data.file_bytes, ${most} bytes in this world; this one has ${bytes.length}.`)
  const hash = hex(await crypto.subtle.digest('SHA-256', bytes))
  if (!await ctx.runQuery(internal.store.file_by_hash, { hash })) {
    const storage = await ctx.storage.store(new Blob([bytes], { type: 'text/plain' }))
    await ctx.runMutation(internal.store.keep_file, { hash, size: bytes.length, storage })
  }
  return { hash, size: bytes.length }
} })
export const read_file = action({ args: { ...KEY, hash: v.string() }, handler: async (ctx, args): Promise<string | null> => {
  const { hash } = unlock(args) as { hash: string }
  const row = await ctx.runQuery(internal.store.file_by_hash, { hash })
  const blob = row && await ctx.storage.get(row.storage)
  return blob ? await blob.text() : null
} })

// The world's own rows as the store keeps them, for scripts/dev_store.py's CAS refresh: internal, so only a caller with
// the admin key reads them (they hold every person's saved values).
export const owner_tables = internalQuery({ args: {}, handler: ctx => ownerTables(ctx.db) })
