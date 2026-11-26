// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// Ticket 1741 test transport, shared by jsdom and the temporary browser build. Only the connection boundary
// (src/store-watch.ts) is replaced: App, store reads and UI are real. A test mocks it with
// vi.mock('./store-watch', async () => ({ ...await import('./fixtures/live-connection') })).
import type { RevisionRow, WatchHandlers, Watcher } from '../store-watch'

export const REVISION_QUERY = 'store:read_world_revision'
// imageChanged (#1118): the revision whose emit last changed the image's text, given only when a test sets it.
export interface Revision { worldRevision: bigint; imageRevision: bigint | undefined; imageChanged?: bigint }
const rowOf = (revision: Revision): RevisionRow => ({ world_revision: Number(revision.worldRevision),
  image_revision: revision.imageRevision === undefined ? null : Number(revision.imageRevision),
  ...revision.imageChanged !== undefined && { image_changed: Number(revision.imageChanged) } })

export const live = {
  connections: [] as Connection[],
  latest: { worldRevision: 3n, imageRevision: 3n } as Revision,
  failNextConnect: false,
  reset() { this.connections = []; this.latest = { worldRevision: 3n, imageRevision: 3n }; this.failNextConnect = false },
  publish(worldRevision: bigint, imageRevision: bigint | undefined, imageChanged?: bigint) {
    this.latest = { worldRevision, imageRevision, ...imageChanged !== undefined && { imageChanged } }
    for (const connection of this.connections) if (connection.isActive) connection.update(this.latest)
  },
}

class Connection implements Watcher {
  isActive = true
  // The queries subscribed: only the revision notice may be.
  queries: string[] = []
  private subscribed = false
  constructor(public uri: string, private handlers: WatchHandlers) {}
  update(row: Revision) { if (this.subscribed) this.handlers.row(rowOf(row)) }
  subscribe() {
    this.queries.push(REVISION_QUERY)
    this.subscribed = true
    queueMicrotask(() => { if (this.isActive) this.handlers.row(rowOf(live.latest)) })
  }
  close() { this.isActive = false; this.subscribed = false }
  lose() { if (!this.isActive) return; this.close(); this.handlers.lost() }
}

export function watchRevision(store: string, handlers: WatchHandlers): Watcher {
  const connection = new Connection(store, handlers)
  live.connections.push(connection)
  queueMicrotask(() => {
    if (!connection.isActive) return
    if (live.failNextConnect) { live.failNextConnect = false; connection.lose(); return }
    handlers.connected()
    connection.subscribe()
  })
  return connection
}
