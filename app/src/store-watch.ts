// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
// The store's revision notice, live (ticket 1741): the Convex client's WebSocket keeps the read_world_revision query
// subscribed, and Convex sends its row again whenever it changes. The row holds the world and image revisions only,
// nothing private. src/live-store.ts decides what to read when they rise and how to reconnect; this is the one place the
// app opens a connection, so tests replace it (src/fixtures/live-connection.ts).
import { ConvexClient } from 'convex/browser'
import { makeFunctionReference } from 'convex/server'

export interface RevisionRow { world_revision: number; image_revision: number | null }
export interface Watcher { close(): void }
export interface WatchHandlers {
  // The connection is up (again).
  connected(): void
  // The notice as the store holds it now: sent once subscribed, then on every change.
  row(row: RevisionRow): void
  // The connection failed or dropped, or the subscription failed: the watcher stops; the caller decides when to watch again.
  lost(): void
}

export const REVISION_QUERY = 'store:read_world_revision'

// The watch the app opens. Unit tests mock this module; the screen-timing page (screen-harness.tsx), built with the app
// for a real browser, puts its fake connection here instead.
export const connection = { watch: convexWatch }
export function watchRevision(store: string, handlers: WatchHandlers): Watcher { return connection.watch(store, handlers) }

function convexWatch(store: string, handlers: WatchHandlers): Watcher {
  const client = new ConvexClient(store, { skipConvexDeploymentUrlCheck: true, unsavedChangesWarning: false, logger: false })
  let closed = false, up = false, unwatch = () => {}, unsubscribe = () => {}
  const stop = () => { if (!closed) { closed = true; unwatch(); unsubscribe(); void client.close() } }
  const lose = () => { if (!closed) { stop(); handlers.lost() } }
  unwatch = client.subscribeToConnectionState(state => {
    if (closed) return
    if (state.isWebSocketConnected && !up) { up = true; handlers.connected() }
    // A drop, or a first connection that keeps failing, is the caller's to retry.
    else if (!state.isWebSocketConnected && (up || state.connectionRetries > 0)) lose()
  })
  unsubscribe = client.onUpdate(makeFunctionReference<'query'>(REVISION_QUERY), {}, (row: unknown) => {
    if (closed || row === null || typeof row !== 'object') return
    const { world_revision, image_revision } = row as RevisionRow
    if (Number.isSafeInteger(world_revision) && (image_revision === null || Number.isSafeInteger(image_revision)))
      handlers.row({ world_revision, image_revision })
  }, () => lose()).unsubscribe
  if (closed) { unwatch(); unsubscribe() }
  return { close: stop }
}
