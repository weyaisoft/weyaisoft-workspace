// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022
// trace: REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// The store's rows in and out of a store call (crates/capsule-store/src/snapshot.rs). readTables reads the tables a call
// needs, as the module takes them; applyWrites makes the call's writes in this transaction, in order, with the checks the
// Fork's inserts made (a primary key already held fails the call, and Convex then keeps nothing).
import type { GenericDatabaseReader, GenericDatabaseWriter, Scheduler } from 'convex/server'
import type { DataModel, Doc, Id, TableNames } from './_generated/dataModel'
import { internal } from './_generated/api'

type Reader = GenericDatabaseReader<DataModel>
type Writer = GenericDatabaseWriter<DataModel>
type Row = Record<string, unknown>

// A store table by the name the module uses (snapshot.rs TABLES).
export type Table = 'world' | 'documents' | 'capsules' | 'text' | 'settings' | 'states' | 'lasting' | 'checkpoint' | 'image' |
  'notification' | 'log' | 'live' | 'requests' | 'audit' | 'audit_state' | 'counters' | 'branches'

// The tables of the world a write checks against, which a session rebuilt from rows needs.
const WORLD: Table[] = ['world', 'documents', 'capsules', 'text', 'settings', 'states', 'lasting', 'checkpoint', 'notification']
const ROWS: Table[] = ['world', 'documents', 'capsules', 'text', 'settings']
// REQ-0015: a branch's world is the shared world with its change sets replayed on a copy, checked against the log for
// conflicts (crates/capsule-store/src/branch.rs branch_world).
const BRANCH: Table[] = [...WORLD, 'log', 'branches']
// What each store call reads (snapshot.rs call). A call that reaches for another table stops (snapshot.rs Snapshot::need).
export const NEEDS: Record<string, Table[]> = {
  apply_change_set: WORLD,
  apply_command: [...WORLD, 'counters'],
  undo_change_set: [...WORLD, 'log'],
  rollback_capsules: [...WORLD, 'log'],
  rollback_plan: [...WORLD, 'log'],
  record_live_state: ['capsules', 'settings', 'image', 'live', 'counters'],
  settle_request: ['requests'],
  // A save_file request's file is bounded by the world's data.file_bytes, platform.settings's value (REQ-0010 step 4).
  request_effects: ['capsules', 'counters'],
  load_world_batch: WORLD,
  adopt_shipped_core: WORLD,
  persist_checked_state: WORLD,
  emit_app_image: [...ROWS, 'image', 'notification'],
  audit_store: [...ROWS, 'states', 'lasting', 'audit', 'audit_state'],
  history: ['log'],
  setting_values: ['settings'],
  setting_values_as_of: [...ROWS, 'log'],
  setting_values_as_of_time: [...ROWS, 'log'],
  image_as_of: [...ROWS, 'log'],
  person_state: ['states'],
  lasting: ['lasting'],
  live_history_as_of: ['live'],
  effect_requests: ['requests'],
  effect_request: ['requests'],
  client_world: [...ROWS, 'states', 'lasting'],
  branch_open: ['world', 'branches', 'counters'],
  branch_apply: BRANCH,
  branch_undo: BRANCH,
  promote_branch: BRANCH,
  discard_branch: ['branches'],
  branches: ['branches'],
  read_branch_revision: ['world', 'branches'],
  branch_read: BRANCH,
  // The image marks the confidential settings, whose values a diff never gives.
  branch_diff: [...BRANCH, 'image'],
  // Row reads (store.ts).
  app_image: ['image'],
  read_world_revision: ['notification'],
  read_store_audit: ['audit'],
}

// Each store table's Convex table, its key and its `big` fields. A saved setting value, person state or lasting value is
// `big` too (REQ-0010 step 4, survey T2): a value larger than one Convex document is split into chunk rows as text is,
// so the world's logic.value_bytes, not the row, bounds it.
const SPEC: Record<Exclude<Table, 'counters'>, { table: TableNames; key: string; big: string[] }> = {
  world: { table: 'world', key: 'singleton', big: [] },
  documents: { table: 'document', key: 'ordinal', big: ['template'] },
  capsules: { table: 'capsule', key: 'id', big: [] },
  text: { table: 'text_entry', key: 'id', big: [] },
  settings: { table: 'setting_value', key: 'id', big: ['body'] },
  states: { table: 'stored_person_state', key: 'id', big: ['value'] },
  lasting: { table: 'stored_lasting', key: 'id', big: ['value'] },
  checkpoint: { table: 'checked_state', key: 'singleton', big: ['store_lock', 'bytes'] },
  image: { table: 'latest_app_image', key: 'singleton', big: ['image'] },
  notification: { table: 'world_revision', key: 'singleton', big: [] },
  log: { table: 'change_set_log', key: 'revision', big: ['change_set'] },
  live: { table: 'live_history', key: 'seq', big: [] },
  requests: { table: 'effect_request', key: 'id', big: [] },
  audit: { table: 'store_audit', key: 'singleton', big: ['refusals'] },
  audit_state: { table: 'audit_state', key: 'singleton', big: ['bytes'] },
  branches: { table: 'branch', key: 'id', big: ['changes'] },
}
const SINGLETONS = new Set<Table>(['world', 'checkpoint', 'image', 'notification', 'audit', 'audit_state'])
const INDEX: Partial<Record<TableNames, string>> = {
  document: 'by_ordinal', capsule: 'by_key', text_entry: 'by_key', setting_value: 'by_key', stored_person_state: 'by_key',
  stored_lasting: 'by_key', change_set_log: 'by_revision', live_history: 'by_seq', effect_request: 'by_key', branch: 'by_key',
}

// Text up to this many UTF-8 bytes stays in its row; longer text goes to chunk rows of at most CHUNK UTF-16 units (at
// most 3 bytes each), well inside a document's 1 MiB with the row's other fields.
const INLINE_BYTES = 512 * 1024
const CHUNK = 256 * 1024
const utf8 = (text: string) => new TextEncoder().encode(text).length
const owner = (table: TableNames, key: unknown, field: string) => `${table}/${JSON.stringify(key)}/${field}`

async function readBig(db: Reader, at: string, value: unknown): Promise<string> {
  if (typeof value === 'string') return value
  const { chunks } = value as { chunks: number }
  const rows = await db.query('chunk').withIndex('by_owner', q => q.eq('owner', at)).collect()
  if (rows.length !== chunks || rows.some((row, i) => row.seq !== i)) throw new Error(`The store's text ${at} is missing chunks`)
  return rows.map(row => row.text).join('')
}

// A Convex row as the module's row: its fields without Convex's own, its big text whole.
async function plain(db: Reader, table: Table, doc: Doc<TableNames>): Promise<Row> {
  const spec = SPEC[table as Exclude<Table, 'counters'>]
  const row: Row = {}
  for (const [field, value] of Object.entries(doc)) if (!field.startsWith('_')) row[field] = value
  for (const field of spec.big) row[field] = await readBig(db, owner(spec.table, row[spec.key], field), row[field])
  return row
}

async function all(db: Reader, table: Table, profile?: string): Promise<Row[]> {
  const spec = SPEC[table as Exclude<Table, 'counters'>]
  const docs = profile === undefined ? await db.query(spec.table).collect()
    : await db.query(spec.table as 'live_history').withIndex('by_profile', q => q.eq('profile', profile)).collect()
  return Promise.all(docs.map(doc => plain(db, table, doc)))
}

// One of a profile's requests by id, alone (none when it isn't theirs).
async function oneRequest(db: Reader, profile: string, id: number): Promise<Row[]> {
  const docs = await db.query('effect_request').withIndex('by_profile', q => q.eq('profile', profile).eq('id', id)).collect()
  return Promise.all(docs.map(doc => plain(db, 'requests', doc)))
}

async function single(db: Reader, table: Table): Promise<Row | null> {
  const doc = await db.query(SPEC[table as Exclude<Table, 'counters'>].table).first()
  return doc ? plain(db, table, doc) : null
}

export async function counters(db: Reader): Promise<{ live_seq: number; request_seq: number; branch_seq: number }> {
  const row = await db.query('counters').first()
  return row ? { live_seq: row.live_seq, request_seq: row.request_seq, branch_seq: row.branch_seq ?? 0 } : { live_seq: 0, request_seq: 0, branch_seq: 0 }
}

// The rows a call needs, keyed as the module takes them. `profile` narrows live and requests to that profile's rows,
// the only ones the call reads (live_rows and requests filter by it); `request` narrows requests to that one, for a call
// that names one (REQ-0014: an agent's model calls each keep a whole conversation, so a profile's every request would
// soon be more than one transaction may read).
export async function readTables(db: Reader, op: string, profile?: string, request?: number): Promise<Record<string, unknown>> {
  const needs = NEEDS[op]
  if (!needs) throw new Error(`No store call is called ${op}`)
  const tables: Record<string, unknown> = {}
  for (const table of needs) {
    if (table === 'counters') tables.counters = await counters(db)
    else if (SINGLETONS.has(table)) tables[table] = await single(db, table)
    else if (table === 'requests' && request !== undefined) tables[table] = await oneRequest(db, profile ?? '', request)
    else if (table === 'live' || table === 'requests') tables[table] = await all(db, table, profile ?? '')
    else tables[table] = await all(db, table)
  }
  // A store from before the revision notice recovers its image revision from the image (lib.rs apply_cached); the
  // notice is written with the world's first image, so only a store whose notice is gone reads the image here.
  if ((op === 'apply_change_set' || op === 'apply_command' || op === 'undo_change_set' || op === 'rollback_capsules'
    || op === 'adopt_shipped_core' || op === 'promote_branch') && tables.notification === null) tables.image = await single(db, 'image')
  return tables
}

// The world's rows by their Convex table names, for scripts/dev_store.py's refresh (the Fork's owner SQL read them so).
export async function ownerTables(db: Reader): Promise<Record<string, unknown>> {
  return { world: await all(db, 'world'), document: await all(db, 'documents'), capsule: await all(db, 'capsules'),
    text_entry: await all(db, 'text'), setting_value: await all(db, 'settings') }
}

// Every row of every store table the module knows, for the tests' round trip.
export async function readAll(db: Reader, profile?: string): Promise<Record<string, unknown>> {
  const tables: Record<string, unknown> = {}
  for (const table of [...Object.keys(SPEC), 'counters'] as Table[]) {
    if (table === 'counters') tables.counters = await counters(db)
    else if (SINGLETONS.has(table)) tables[table] = await single(db, table)
    else if (table === 'live' || table === 'requests') tables[table] = profile === undefined ? await all(db, table) : await all(db, table, profile)
    else tables[table] = await all(db, table)
  }
  return tables
}

async function find(db: Writer, table: Table, key: unknown): Promise<Doc<TableNames> | null> {
  const spec = SPEC[table as Exclude<Table, 'counters'>]
  if (SINGLETONS.has(table)) return db.query(spec.table).first()
  // The index's one field is the key; the table is only known at run time here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const query = db.query(spec.table) as any
  return query.withIndex(INDEX[spec.table], (q: { eq(field: string, value: unknown): unknown }) => q.eq(spec.key, key)).unique()
}

async function remove(db: Writer, table: Table, doc: Doc<TableNames>) {
  const spec = SPEC[table as Exclude<Table, 'counters'>]
  for (const field of spec.big) {
    if (typeof (doc as Row)[field] === 'string') continue
    const at = owner(spec.table, (doc as Row)[spec.key], field)
    for (const chunk of await db.query('chunk').withIndex('by_owner', q => q.eq('owner', at)).collect()) await db.delete(chunk._id)
  }
  await db.delete(doc._id)
}

async function insert(db: Writer, table: Table, row: Row) {
  const spec = SPEC[table as Exclude<Table, 'counters'>]
  const stored: Row = { ...row }
  for (const field of spec.big) {
    const text = row[field]
    if (typeof text !== 'string') throw new Error(`The store's ${table} row has no text ${field}`)
    if (utf8(text) <= INLINE_BYTES) continue
    const at = owner(spec.table, row[spec.key], field)
    let seq = 0
    for (let start = 0; start < text.length; seq++) {
      let end = Math.min(text.length, start + CHUNK)
      // Never split a surrogate pair: a lone half isn't text.
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
      await db.insert('chunk', { owner: at, seq, text: text.slice(start, end) })
      start = end
    }
    stored[field] = { chunks: seq }
  }
  await db.insert(spec.table, stored as never)
}

async function deleteKey(db: Writer, table: Table, key: unknown) {
  const doc = await find(db, table, key)
  if (doc) await remove(db, table, doc)
}
// try_insert: a key already held fails the call.
async function insertNew(db: Writer, table: Table, row: Row) {
  const key = row[SPEC[table as Exclude<Table, 'counters'>].key]
  if (await find(db, table, key)) throw new Error(`The store's ${table} already holds ${JSON.stringify(key)}`)
  await insert(db, table, row)
}
async function replace(db: Writer, table: Table, row: Row) {
  await deleteKey(db, table, row[SPEC[table as Exclude<Table, 'counters'>].key])
  await insert(db, table, row)
}

export type Kind = 'checkpoint' | 'image' | 'audit'

// The scheduled work (module.rs's scheduled tables): one job row per kind waiting coalesces the revisions it covers, and
// one runner works through them one at a time, as the Fork's single-threaded module ran them, a waiting image first and
// the others oldest first (store.ts run_job); runs in parallel would only fail each other's transactions. `run` is the
// job whose run this is, if any: a run that asks for its own kind again keeps its row for another run, as the Fork
// scheduled a new row beside the running one.
export interface Run { job: Id<'job'>; kind: Kind; again: boolean }
export async function schedule(db: Writer, scheduler: Scheduler, kind: Kind, run?: Run) {
  if (run && run.kind === kind) { run.again = true; return }
  const jobs = await db.query('job').collect()
  if (jobs.some(job => job.kind === kind)) return
  await db.insert('job', { kind })
  // An empty queue has no runner; a queue with rows has one scheduled or running, which runs this row too.
  if (jobs.length === 0) await scheduler.runAfter(0, internal.store.run_jobs, {})
}

async function setCounters(db: Writer, patch: Partial<{ live_seq: number; request_seq: number; branch_seq: number }>) {
  const row = await db.query('counters').first()
  if (row) await db.patch(row._id, patch)
  else await db.insert('counters', { live_seq: 0, request_seq: 0, ...patch })
}

interface Patch {
  rows: { documents: Row[]; capsules: Row[]; text: Row[]; settings: Row[] }
  delete_documents: number[]; delete_capsules: string[]; delete_settings: string[]
  states: Row[]; delete_states: string[]; lasting: Row[]; delete_lasting: string[]
  world: Row; checkpoint: Row | null; image: Row | null; notification: Row | null; log: Row | null; requests: Row[]
}

// Makes a store call's writes (snapshot.rs's), in order, as module.rs's Tables made them, in a job's run if `running`.
export async function applyWrites(db: Writer, scheduler: Scheduler, writes: Row[], running?: Run) {
  for (const write of writes) {
    if ('commit' in write) {
      const patch = write.commit as Patch, loading = write.loading as boolean
      for (const id of patch.delete_documents) await deleteKey(db, 'documents', id)
      for (const id of patch.delete_capsules) await deleteKey(db, 'capsules', id)
      for (const id of patch.delete_settings) await deleteKey(db, 'settings', id)
      for (const row of patch.rows.documents) await insertNew(db, 'documents', row)
      // While loading a key is new; after, a row replaces its key's row.
      for (const [table, rows] of [['capsules', patch.rows.capsules], ['text', patch.rows.text], ['settings', patch.rows.settings]] as const)
        for (const row of rows) await (loading ? insertNew(db, table, row) : replace(db, table, row))
      for (const id of patch.delete_states) await deleteKey(db, 'states', id)
      for (const row of patch.states) await replace(db, 'states', row)
      for (const id of patch.delete_lasting) await deleteKey(db, 'lasting', id)
      for (const row of patch.lasting) await replace(db, 'lasting', row)
      if (patch.checkpoint) await replace(db, 'checkpoint', patch.checkpoint)
      if (patch.image) await replace(db, 'image', patch.image)
      // The log is only ever added to: an entry at a revision already logged fails the call.
      if (patch.log) await insertNew(db, 'log', patch.log)
      for (const row of patch.requests) await insertNew(db, 'requests', row)
      if (patch.requests.length) await setCounters(db, { request_seq: Math.max(...patch.requests.map(r => r.id as number)) })
      if (patch.notification) {
        await schedule(db, scheduler, 'audit', running)
        await replace(db, 'notification', patch.notification)
      }
      if (patch.world.checkpoint_pending) await schedule(db, scheduler, 'checkpoint', running)
      if (patch.world.image_pending) await schedule(db, scheduler, 'image', running)
      await replace(db, 'world', patch.world)
    } else if ('record_live' in write) {
      for (const seq of write.drop as number[]) await deleteKey(db, 'live', seq)
      const row = write.record_live as Row
      await insertNew(db, 'live', row)
      await setCounters(db, { live_seq: row.seq as number })
    } else if ('update_live' in write) {
      for (const seq of write.drop as number[]) await deleteKey(db, 'live', seq)
      const row = write.update_live as Row
      if (!await find(db, 'live', row.seq)) throw new Error(`Live-state record ${row.seq} is not kept`)
      await replace(db, 'live', row)
    } else if ('commit_audit' in write) {
      await replace(db, 'audit', write.commit_audit as Row)
      await deleteKey(db, 'audit_state', 0)
      if (write.state) await insert(db, 'audit_state', write.state as Row)
      if (write.more) await schedule(db, scheduler, 'audit', running)
    } else if ('add_requests' in write) {
      // Goal 28e: a run's requests, numbered by the store's counter as a command's are.
      const rows = write.add_requests as Row[]
      for (const row of rows) await insertNew(db, 'requests', row)
      if (rows.length) await setCounters(db, { request_seq: Math.max(...rows.map(r => r.id as number)) })
    } else if ('put_branch' in write) {
      // REQ-0015: a branch kept, new (its id the counter's next) or replaced.
      const row = write.put_branch as Row
      if (write.new) { await insertNew(db, 'branches', row); await setCounters(db, { branch_seq: row.id as number }) }
      else {
        if (!await find(db, 'branches', row.id)) throw new Error(`Branch ${row.id} is not kept`)
        await replace(db, 'branches', row)
      }
    } else if ('drop_branch' in write) {
      if (!await find(db, 'branches', write.drop_branch)) throw new Error(`Branch ${write.drop_branch} is not kept`)
      await deleteKey(db, 'branches', write.drop_branch)
    } else if ('settle' in write) {
      const row = write.settle as Row
      if (!await find(db, 'requests', row.id)) throw new Error(`Effect request ${row.id} is not kept`)
      await replace(db, 'requests', row)
    } else {
      throw new Error(`The store module asked for a write it has no name for: ${Object.keys(write).join(', ')}`)
    }
  }
}
