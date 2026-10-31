// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1741 test transport, shared by jsdom and the temporary browser build.
// Only the generated connection boundary is replaced: App, store reads and UI are real.
import { isRowTypedQuery, toSql } from 'spacetimedb'

export interface Revision { singleton: number; worldRevision: bigint; imageRevision: bigint | undefined }
// SDK callbacks have different argument lists for inserts, updates and connection events.
type Callback = (...args: any[]) => void
const context = { event: { tag: 'SubscribeApplied' } }
// Generated table accessor names are verbatim (the row's column names are camelCase).
const publicTable: keyof import('../module_bindings').DbConnection['db'] = 'world_revision'

export const live = {
  connections: [] as Connection[],
  latest: { singleton: 0, worldRevision: 3n, imageRevision: 3n } as Revision,
  tables: {} as unknown,
  failNextConnect: false,
  reset() { this.connections = []; this.latest = { singleton: 0, worldRevision: 3n, imageRevision: 3n }; this.failNextConnect = false },
  publish(worldRevision: bigint, imageRevision: bigint | undefined, singleton = 0) {
    const previous = this.latest
    this.latest = { singleton, worldRevision, imageRevision }
    for (const connection of this.connections) if (connection.isActive) connection.update(previous, this.latest)
  },
}

class Connection {
  isActive = true
  queries: string[] = []
  unsubscribed = false
  private inserts = new Set<Callback>()
  private updates = new Set<Callback>()
  private deletes = new Set<Callback>()
  private subscribed = false
  private row: Revision | undefined
  private table = {
    onInsert: (fn: Callback) => { this.inserts.add(fn) }, removeOnInsert: (fn: Callback) => { this.inserts.delete(fn) },
    onUpdate: (fn: Callback) => { this.updates.add(fn) }, removeOnUpdate: (fn: Callback) => { this.updates.delete(fn) },
    onDelete: (fn: Callback) => { this.deletes.add(fn) }, removeOnDelete: (fn: Callback) => { this.deletes.delete(fn) },
    iter: () => (this.row ? [this.row] : [])[Symbol.iterator](), count: () => this.row ? 1 : 0,
    singleton: { find: (key: number) => key === this.row?.singleton ? this.row : undefined },
  }
  // Reading any private table is an immediate failure, rather than an empty fake result.
  db = new Proxy({}, { get: (_target, name) => {
    if (name === publicTable) return this.table
    throw Error(`Private/unexpected table read: ${String(name)}`)
  } })
  constructor(public uri: string, public database: string, private disconnected?: Callback) {}
  update(old: Revision, row: Revision) {
    this.row = row
    if (this.subscribed) for (const fn of this.updates) fn({ ...context, db: this.db }, old, row)
  }
  subscriptionBuilder() {
    let applied: Callback | undefined
    const builder = {
      onApplied: (fn: Callback) => { applied = fn; return builder },
      onError: (_fn: Callback) => builder,
      subscribe: (input: unknown) => {
        const selected = typeof input === 'function' ? input(live.tables) : input
        const queries = Array.isArray(selected) ? selected : [selected]
        this.queries.push(...queries.map(q => typeof q === 'string' ? q : isRowTypedQuery(q) ? toSql(q) : String(q)))
        this.subscribed = true
        queueMicrotask(() => {
          if (!this.isActive) return
          this.row = live.latest
          for (const fn of this.inserts) fn({ ...context, db: this.db }, this.row)
          applied?.({ ...context, db: this.db })
        })
        return { unsubscribe: () => { this.subscribed = false; this.unsubscribed = true }, isActive: () => this.subscribed }
      },
      subscribeToAllTables: () => { throw Error('Only world_revision may be subscribed') },
    }
    return builder
  }
  disconnect() { this.isActive = false }
  lose() { this.isActive = false; this.disconnected?.(this, new Error('Test connection lost')) }
}

export class DbConnection {
  static builder() {
    let uri = '', database = '', connected: Callback | undefined, disconnected: Callback | undefined, failed: Callback | undefined
    const builder = {
      withUri: (value: string | URL) => { uri = String(value); return builder },
      withDatabaseName: (value: string) => { database = value; return builder },
      withToken: (_value: unknown) => builder,
      onConnect: (fn: Callback) => { connected = fn; return builder },
      onDisconnect: (fn: Callback) => { disconnected = fn; return builder },
      onConnectError: (fn: Callback) => { failed = fn; return builder },
      build: () => {
        const connection = new Connection(uri, database, disconnected)
        live.connections.push(connection)
        queueMicrotask(() => {
          if (!connection.isActive) return
          if (live.failNextConnect) {
            live.failNextConnect = false; connection.disconnect(); failed?.(connection, new Error('Test connect failed'))
          } else connected?.(connection, {}, undefined)
        })
        return connection
      },
    }
    return builder
  }
}
