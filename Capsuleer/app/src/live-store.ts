// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
// trace: REQ-0030 ARC-0015 IMP-0017
// Live updates from a local store (ticket 1741). The app reads the store through its queries (src/store.ts) and
// subscribes, over the Convex client's WebSocket, to the store's revision notice (read_world_revision, src/store-watch.ts),
// which holds nothing private. When its image_revision rises the image, the stored values and the person state are read again; when only
// its world_revision rises, the stored values and the person state. Rises in quick succession, or during a read, end in
// one read of the newest revision. A failed read keeps the last good view and reports one error; the next rise retries.
// A lost connection shows a status note and reconnects with a backoff.
// Goal 20 (REQ-0010, decision type_revisions_until_restart): a running app keeps the type versions it started on until
// it restarts. A capsule the store re-puts at a newer version of its type keeps its whole entry as it was drawn (its
// declaration is pinned to the newer type, so no part of it can be drawn against the older one), while stored values
// and every capsule not of that type still arrive live, and the newer type versions are listed as waiting for a restart
// (keptTypes).
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { givenImage, readImage, type AppImage } from './image'
import { schemaDigests } from './schema-digest'
import type { FoldStore } from './fold'
import { watchRevision, type RevisionRow, type Watcher } from './store-watch'
import { prepareChecks } from './precheck'
import { branchRows, callStore, loadLasting, loadPersonState, loadStore, loadStoredValues, loadWorldRevision, storeAddress, resolvedSettings, type BranchSummary,
  type StoreAddress, type StoredValueError } from './store'
import { said } from './words'

export interface StoreView { image: AppImage; compiled: AppImage; errors: StoredValueError[]; store: FoldStore }
export interface LiveStore {
  // Started with ?store=: the static image isn't read.
  active: boolean
  view?: StoreView
  // The first read failed (or the address was refused): it shows in place of the frame.
  error?: string
  // A later read failed: the last good view stays, with this one app-level error.
  problem?: string
  // The connection is down and being retried.
  offline?: boolean
  // When (performance.now) the read under way started; undefined while none is (goal 21's loading state).
  reading?: number
  // Newer type versions the store holds, which the app takes when it restarts.
  waiting?: WaitingType[]
  // REQ-0015: the open branches of the world, as the store last sent them (none from a store from before branches).
  branches?: BranchSummary[]
}
export interface WaitingType { type: string; version: number }

// The image to draw from the store's next image, keeping the type versions the app started on: each type's version is
// the newest in the first image read, or for a type new since then the newest it first came with (the returned started
// map, which the caller keeps once the read succeeds). A capsule pinned to a newer version of its type keeps its entry
// from the image before, when that one is on the started version; a capsule new to the app, or one the image before
// didn't draw on the started version, is drawn as it comes. The waiting list names each type the store holds at a newer
// version, with the newest. The runtime gets the image as given with the kept entries in place (with a kept machine's,
// program's or script's compiled section entry from the image before too), every revision pin naming the revision of the
// entry the image now holds (repin), and its schema index worked out again for the entries it now holds, as capc works
// it out.
export async function keptTypes(before: ReadonlyMap<string, number>, previous: AppImage | undefined, next: AppImage):
  Promise<{ compiled: AppImage; waiting: WaitingType[]; started: Map<string, number> }> {
  const started = new Map(before), waiting = new Map<string, number>(), keep: string[] = [], fresh = new Map<string, number>()
  for (const entry of Object.values(next.capsules)) {
    const { id: type, version } = entry.declaration.type
    if (!previous || !started.has(type)) fresh.set(type, Math.max(version, fresh.get(type) ?? 0))
  }
  for (const [type, version] of fresh) started.set(type, version)
  for (const [id, entry] of Object.entries(next.capsules)) {
    const { id: type, version } = entry.declaration.type
    const at = started.get(type)!
    if (version <= at) continue
    waiting.set(type, Math.max(version, waiting.get(type) ?? 0))
    if (previous?.capsules[id]?.declaration.type.version === at) keep.push(id)
  }
  const list = [...waiting].map(([type, version]) => ({ type, version })).sort((a, b) => a.type < b.type ? -1 : 1)
  if (keep.length === 0) return { compiled: next, waiting: list, started }
  const given = givenImage(next) as AppImage, drawn = givenImage(previous!) as AppImage
  const merged = structuredClone({ ...given, capsules: { ...given.capsules, ...Object.fromEntries(keep.map(id => [id, drawn.capsules[id]])) } })
  for (const name of SECTIONS) {
    const section = (merged as unknown as Sections)[name], before = (drawn as unknown as Sections)[name]
    if (!section) continue
    for (const id of keep) {
      if (before?.[id]) section[id] = structuredClone(before[id])
      else delete section[id]
    }
  }
  repin(merged)
  const digests = await schemaDigests(merged)
  if (!digests.has(merged.built_against.schema_index))
    merged.built_against = { ...merged.built_against, schema_index: [...digests][0] }
  return { compiled: await readImage(merged), waiting: list, started }
}
// The image's compiled machines, programs and scripts, each entry under the capsule that owns it, naming that capsule's
// revision and pinning its members, steps and wires by revision (what the runtime's member checks read).
const SECTIONS = ['machines', 'programs', 'scripts'] as const
type Sections = Partial<Record<(typeof SECTIONS)[number], Record<string, { revision?: unknown }>>>
// Makes every revision pin in an image name the revision of the entry it holds for that capsule, in the capsules and in
// the compiled sections, and each section entry name its owner's revision. A pin is an object naming a capsule and its
// revision, with at most a port, host or source besides (a home, a wire end, a member, a family, a setting's target, a
// step); a held copy's own note (capsule, component, revision) is not a pin. Kept entries carry the revision they were
// drawn at, and the image around them pins the newer one, and the other way round for a kept entry's host.
export function repin(image: AppImage) {
  const revisions = new Map(Object.entries(image.capsules).map(([id, entry]) => [id, entry.declaration?.revision]))
  const pinKeys = new Set(['capsule', 'revision', 'port', 'host', 'source'])
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (value === null || typeof value !== 'object') return
    const fields = value as Record<string, unknown>
    if (typeof fields.capsule === 'string' && typeof fields.revision === 'number' && Object.keys(fields).every(key => pinKeys.has(key))) {
      const revision = revisions.get(fields.capsule)
      if (typeof revision === 'number') fields.revision = revision
      return
    }
    Object.values(fields).forEach(walk)
  }
  walk(image.capsules)
  for (const name of SECTIONS) for (const [id, entry] of Object.entries((image as unknown as Sections)[name] ?? {})) {
    const revision = revisions.get(id)
    if (typeof revision === 'number' && typeof entry.revision === 'number') entry.revision = revision
    walk(entry)
  }
}
// changed (#1118): the revision whose emit last changed the image's text, as the store's notice gives it (none from a store
// from before it). An image revision that rises with it unchanged brings an image with the text already held, so the
// read takes only the values and person state.
interface Revision { world: bigint; image: bigint; changed?: bigint }

// Reconnect delays double from one second to at most half a minute, each with some jitter.
const RETRY_MS = 1000, RETRY_MAX_MS = 30000

class Live {
  private disposed = false
  private generation = 0
  private connection?: Watcher
  private retry?: ReturnType<typeof setTimeout>
  private attempt = 0
  private timer?: ReturnType<typeof setTimeout>
  private reading = false
  private failed?: Revision
  private latest?: Revision
  private applied?: Revision
  private compiled?: AppImage
  private started = new Map<string, number>()
  private waiting: WaitingType[] = []
  // BRN-0120: each capsule's settings as the stored values resolve them, kept between live updates by their revisions.
  private readonly resolved = resolvedSettings()
  // refresh() callers, each waiting for a read that reaches the revision the store reported when it was asked.
  private waiters: { target: Revision; resolve: (store?: FoldStore) => void }[] = []
  private forced = false
  private readonly controller = new AbortController()
  private readonly fetcher = (input: string, init: RequestInit) => fetch(input, { ...init, signal: this.controller.signal })

  constructor(private readonly address: StoreAddress, private readonly set: (patch: Partial<LiveStore>) => void) {}

  start() {
    this.connect()
    void this.read(true)
  }

  dispose() {
    this.disposed = true
    this.generation++
    clearTimeout(this.retry); clearTimeout(this.timer)
    this.controller.abort()
    this.release(undefined)
    this.connection?.close()
    this.connection = undefined
  }

  private connect() {
    const generation = ++this.generation
    const current = () => !this.disposed && generation === this.generation
    const lost = () => {
      if (!current()) return
      this.generation++
      this.connection = undefined
      this.set({ offline: true })
      const delay = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** this.attempt) * (0.5 + Math.random() / 2)
      this.attempt++
      this.retry = setTimeout(() => { if (!this.disposed) this.connect() }, delay)
    }
    this.connection = watchRevision(this.address.store, {
      connected: () => {
        if (!current()) return
        this.attempt = 0
        this.set({ offline: false })
      },
      row: row => { if (current()) this.seen(row) },
      lost,
      branches: rows => { if (!current()) return; try { this.set({ branches: branchRows(rows) }) } catch { /* a malformed list keeps the last */ } },
    }, this.address.branch)
  }

  // A fresh read of the profile's values and person state at least as new as the store's revision now (ticket 1741).
  // A saved fold uses it: the store, not the save's acknowledgement, says what is kept. It joins any read already
  // planned, and resolves with the store snapshot that read applied, or undefined when the store couldn't be read.
  readonly refresh = async (): Promise<FoldStore | undefined> => {
    let row: { world: number; image: number; changed?: number }
    try { row = await loadWorldRevision(this.address, this.fetcher) } catch { return undefined }
    if (this.disposed) return undefined
    const target: Revision = { world: BigInt(row.world), image: BigInt(row.image), ...row.changed !== undefined && { changed: BigInt(row.changed) } }
    this.latest = newest(this.latest, target)
    return new Promise(resolve => { this.waiters.push({ target, resolve }); this.forced = true; this.schedule() })
  }

  private release(store: FoldStore | undefined, reached?: Revision) {
    const done = this.waiters.filter(w => !reached || !above(w.target, reached))
    this.waiters = this.waiters.filter(w => !done.includes(w))
    for (const waiter of done) waiter.resolve(store)
  }

  // A row from the subscription: a revision that rose schedules a read.
  private seen(row: RevisionRow) {
    const next: Revision = { world: BigInt(row.world_revision), image: row.image_revision === null ? -1n : BigInt(row.image_revision),
      ...row.image_changed !== undefined && { changed: BigInt(row.image_changed) } }
    const previous = this.latest
    this.latest = newest(previous, next)
    // The first notice names when the text of the image this page already holds last changed (#1118).
    if (!this.reading && this.applied && this.applied.changed === undefined && next.changed !== undefined && this.applied.image >= next.image)
      this.applied = { ...this.applied, changed: next.changed }
    if (previous && this.latest.world === previous.world && this.latest.image === previous.image) return
    this.schedule()
  }

  // One read at a time, started after the current task so a burst of rises ends in one read of the newest.
  private schedule() {
    if (this.disposed || this.reading || this.timer !== undefined || !(this.behind() || this.forced)) return
    if (!this.forced && this.failed && this.latest && !above(this.latest, this.failed)) return
    this.timer = setTimeout(() => { this.timer = undefined; void this.read(false) }, 0)
  }

  private behind() {
    if (!this.latest) return false
    return !this.applied || above(this.latest, this.applied)
  }

  private async read(first: boolean) {
    if (this.disposed || this.reading) return
    const target = this.latest
    this.forced = false
    // #1118: a newer image whose text last changed no later than the text this page holds is that text again.
    const sameText = target?.changed !== undefined && this.applied?.changed !== undefined && target.changed <= this.applied.changed
    const image = first || !this.applied || !this.compiled || (target !== undefined && target.image > this.applied.image && !sameText)
    this.reading = true
    this.set({ reading: performance.now() })
    try {
      let compiled = this.compiled!, values, revision: number, kept: Awaited<ReturnType<typeof keptTypes>> | undefined
      if (image) {
        const loaded = await loadStore(this.address, this.fetcher)
        kept = await keptTypes(this.started, this.compiled, loaded.image)
        compiled = kept.compiled; values = loaded.values; revision = loaded.revision
      } else {
        values = await loadStoredValues(this.address, this.fetcher)
        revision = Number(target!.world)
      }
      const [rows, lasting] = await Promise.all([loadPersonState(this.address, this.fetcher), loadLasting(this.address, this.fetcher)])
      if (this.disposed) return
      const applied = this.resolved(compiled, values, this.address.profile)
      const loaded = BigInt(revision)
      // The first read reflects the revision its image row names; a later one the revision it was started for.
      const reached = target && !first ? target : { world: loaded, image: loaded }
      // A read that skipped an image with the same text holds that image's revision too (#1118). The text held last changed
      // where the newest notice says, once the image held is at least the one that notice names (a notice can arrive during
      // the first read); read past it, it may be later, which only costs one more read.
      const held = this.applied ? { world: max(this.applied.world, reached.world), image: image ? max(reached.image, loaded) : max(this.applied.image, reached.image) }
        : { world: reached.world, image: reached.image }
      const notice = this.latest
      const changed = notice?.changed !== undefined && held.image >= notice.image ? notice.changed : image ? undefined : this.applied?.changed
      this.applied = { ...held, ...changed !== undefined && { changed } }
      this.compiled = compiled
      if (kept) { this.started = kept.started; this.waiting = kept.waiting }
      this.failed = undefined
      const world = Number(max(this.applied.world, loaded))
      const store: FoldStore = { address: this.address, revision: world, image: Number(this.applied.image), rows, values, lasting,
        refresh: this.refresh }
      this.set({ view: { image: applied.image, compiled, errors: applied.errors, store }, error: undefined, problem: undefined,
        waiting: this.waiting.length ? this.waiting : undefined })
      this.release(store, this.applied)
      // Hold this revision's world for checking change sets before they are sent (goal 26b); never in the way.
      void prepareChecks(this.address, world, (name, args) => callStore(this.address, name, args, this.fetcher))
    } catch (error) {
      if (this.disposed) return
      this.failed = target ?? { world: -1n, image: -1n }
      const message = (error as Error).message
      this.set(this.compiled ? { problem: said('cas.live.unread', { reason: message }) } : { error: message })
      this.release(undefined)
    } finally {
      this.reading = false
      if (!this.disposed) { this.set({ reading: undefined }); this.schedule() }
    }
  }
}
const max = (a: bigint, b: bigint) => a > b ? a : b
// The newer of each number the store has reported; changed only while every notice since gave it.
const newest = (a: Revision | undefined, b: Revision): Revision => {
  if (!a) return b
  const changed = a.changed !== undefined && b.changed !== undefined ? max(a.changed, b.changed) : undefined
  return { world: max(a.world, b.world), image: max(a.image, b.image), ...changed !== undefined && { changed } }
}
const above = (a: Revision, b: Revision) => a.world > b.world || a.image > b.image

// The store the app was started against, kept live. Without ?store= it does nothing; a refused address is an error
// before any request or connection.
export function useLiveStore(query: URLSearchParams): LiveStore {
  const active = query.has('store')
  const address = useMemo(() => {
    try { return { address: active ? storeAddress(query) : undefined } } catch (error) { return { error: (error as Error).message } }
  }, [query, active])
  const [state, setState] = useState<Omit<LiveStore, 'active'>>({})
  useEffect(() => {
    if (!address.address) return
    const live = new Live(address.address, patch => setState(previous => ({ ...previous, ...patch })))
    live.start()
    return () => live.dispose()
  }, [address])
  return useMemo(() => ({ active, ...state, ...(address.error ? { error: address.error } : {}) }), [active, state, address])
}

// Focus follows DOM replacements, including child commits after a view update. Only a detached focus target arms
// restoration; deliberate focus changes, including menus and dialogs nested in capsules, cancel it.
export function useKeepFocus(_view: unknown) {
  useLayoutEffect(() => {
    let last: { capsule: string; part?: string; element?: HTMLElement } | undefined
    const observer = new MutationObserver(changes => {
      const at = last, active = document.activeElement
      if (!at || (active && active !== document.body)) return
      if (at.element) {
        const element = at.element
        // A node removed and reinserted before this callback is connected again, but has still lost focus.
        if (element.isConnected && !changes.some(change => [...change.removedNodes].some(node => node.contains(element)))) return
        at.element = undefined
      }
      const section = [...document.querySelectorAll<HTMLElement>('[data-capsule-id]')].find(s => s.dataset.capsuleId === at.capsule)
      const target = at.part ? [...section?.querySelectorAll<HTMLElement>('[data-part]') ?? []]
        .find(p => p.dataset.part === at.part && p.dataset.partOf === at.capsule) : section
      target?.focus()
    })
    const remember = (target: HTMLElement | null) => {
      const section = target?.closest<HTMLElement>('[data-capsule-id]')
      if (!target || !section || target.closest('[role="menu"], [role="dialog"], [role="alertdialog"], dialog')) {
        last = undefined; observer.disconnect(); return
      }
      const part = target !== section && target.dataset.partOf === section.dataset.capsuleId ? target.dataset.part : undefined
      last = { capsule: section.dataset.capsuleId!, part, element: target }
      observer.observe(document.documentElement, { childList: true, subtree: true })
    }
    const track = (event: FocusEvent) => remember(event.target instanceof HTMLElement ? event.target : null)
    document.addEventListener('focusin', track)
    // A child's layout effect can focus its editor before this parent installs the listener.
    remember(document.activeElement instanceof HTMLElement ? document.activeElement : null)
    return () => { observer.disconnect(); document.removeEventListener('focusin', track) }
  }, [])
}
