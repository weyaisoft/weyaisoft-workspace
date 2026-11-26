// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
// The store's revision notice, live (ticket 1741): the Convex client's WebSocket keeps the read_world_revision query
// subscribed, and Convex sends its row again whenever it changes. The row holds the world and image revisions only,
// nothing private. src/live-store.ts decides what to read when they rise and how to reconnect; this is the one place the
// app opens a connection, so tests replace it (src/fixtures/live-connection.ts).
import { ConvexClient } from 'convex/browser'
import { makeFunctionReference } from 'convex/server'

// image_changed (#1118): the revision whose emit last changed the image's text; absent from a store from before it.
export interface RevisionRow { world_revision: number; image_revision: number | null; image_changed?: number }
export interface Watcher { close(): void }
export interface WatchHandlers {
  // The connection is up (again).
  connected(): void
  // The notice as the store holds it now: sent once subscribed, then on every change.
  row(row: RevisionRow): void
  // The connection failed or dropped, or the subscription failed: the watcher stops; the caller decides when to watch again.
  lost(): void
  // REQ-0015: the open branches, as the store's branches gives them, sent once subscribed and on every change.
  branches?(rows: unknown): void
}

export const REVISION_QUERY = 'store:read_world_revision'
// REQ-0015: a branch's notice, the same numbers for the world as the branch has it, read with the store's access key; null
// once the branch is promoted or discarded.
export const BRANCH_REVISION_QUERY = 'store:read_branch_revision'
// The open branches, re-sent whenever one opens, changes or closes (src/branches.tsx lists them in History).
export const BRANCHES_QUERY = 'store:branches'

// The watch the app opens. Unit tests mock this module; the screen-timing page (screen-harness.tsx), built with the app
// for a real browser, puts its fake connection here instead.
export const connection = { watch: convexWatch }
// branch (REQ-0015): follow that branch's notice in place of the shared world's.
export function watchRevision(store: string, handlers: WatchHandlers, branch?: number): Watcher { return connection.watch(store, handlers, branch) }
const storeKey = () => import.meta.env.VITE_CAS_STORE_KEY as string | undefined

function convexWatch(store: string, handlers: WatchHandlers, branch?: number): Watcher {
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
  const key = storeKey()
  const [query, args] = branch === undefined ? [REVISION_QUERY, {}] : [BRANCH_REVISION_QUERY, { branch, ...key ? { key } : {} }]
  unsubscribe = client.onUpdate(makeFunctionReference<'query'>(query), args, (row: unknown) => {
    if (closed || row === null || typeof row !== 'object') return
    const { world_revision, image_revision, image_changed } = row as RevisionRow
    if (Number.isSafeInteger(world_revision) && (image_revision === null || Number.isSafeInteger(image_revision)))
      handlers.row({ world_revision, image_revision, ...Number.isSafeInteger(image_changed) && { image_changed } })
  }, () => lose()).unsubscribe
  // The open branches, on the same connection, with the store's access key; a store from before branches answers none.
  if (handlers.branches) {
    const revision = unsubscribe
    const listed = client.onUpdate(makeFunctionReference<'query'>(BRANCHES_QUERY), key ? { key } : {},
      (rows: unknown) => { if (!closed) handlers.branches!(rows) }, () => undefined).unsubscribe
    unsubscribe = () => { revision(); listed() }
  }
  if (closed) { unwatch(); unsubscribe() }
  return { close: stop }
}
