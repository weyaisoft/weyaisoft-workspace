// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0028 REQ-0040 IMP-0010 IMP-0014
// What the page keeps of variables that outlast a run (decision variable_lifetimes, goal 12). Each runtime session the
// page opens starts from these values and reports what its runs leave, and the page keeps each where its lifetime says:
// a session value in page memory, so the session that replaces one (after a store refresh brings a new image) carries
// it, and an app restart loses it; a device value in this device's storage, for every profile; a person value in the
// store for the profile, and a world value in the store for everyone. Without a store, person and world values last as
// long as the page does. A capsule's state field a script's state_set writes (goal 28c) is kept the same way: session and
// device state as above, and person state in the store's person-state rows for the profile, which the page reads whole
// (folds among them) and capsule-machines.ts gives a session only for the fields its image's state_set steps write.
import type { Again, LastingKeeper } from './capsule-machines'
import type { FoldStore } from './fold'
import { isState, keptEntry, type Kept, type KeptAddress, type Lasting, type LastingState, type LastingVariable } from './runtime'
import { canonical, saveLasting, type StoredLasting, type StoredValueError } from './store'

const address = (variable: string, instance: string | null | undefined) => JSON.stringify([variable, instance ?? null])
// A state field's address: three parts, so it never meets a variable's two.
const stateAddress = (capsule: string, field: string) => JSON.stringify([capsule, field, 'state'])
const addressOf = (entry: Kept | Lasting | KeptAddress) => isState(entry) ? stateAddress(entry.capsule, entry.field)
  : address(entry.variable, entry.instance)
const inStore = (entry: Lasting) => entry.lifetime === 'person' || entry.lifetime === 'world'
const nameOf = (entry: Lasting) => isState(entry) ? `${entry.capsule}.${entry.field}` : entry.variable
// The device's storage key: device values are this device's, for every profile, per store (a world's variables are its own).
const DEVICE = 'capsuleer.lasting.device:'
// Person and world values a run left whose save hasn't settled, per store and profile, each with the stored revision it
// replaces, so a page reloaded or closed before its save landed sends it when it next reads that store (issue #599).
const UNSAVED = 'capsuleer.lasting.unsaved:'
interface Unsaved { entry: Lasting; base: number | null }
// A run that changed person or world values, until a save that sends them settles: their addresses, the values the page
// held before it, and how to make it again (a value sent again after a reload has only its value).
interface Run { keys: string[]; before: Lasting[]; again?: Again }
// How many times one save is sent while the store refuses it because a value moved since the page read it; before each
// next time the page reads the store again and makes the save's runs again over it. The cap stops a livelock: another
// page or device that saves the same value between every read and send would otherwise keep this save going for ever.
// At the cap the values show as not kept.
const ATTEMPTS = 3
const moved = (error: unknown) => /\bR_(REPLACES|WORLD)_REVISION\b/.test(error instanceof Error ? error.message : String(error))

export class LastingHost implements LastingKeeper {
  // The newest value the page holds for each variable and machine instance.
  private readonly held = new Map<string, Lasting>()
  private snapshot?: FoldStore
  private adopted = false
  // Saves still to settle, per address: until they have, the page's value stands over the store's rows.
  private readonly pending = new Map<string, number>()
  private queue = Promise.resolve()
  // A save settled since the newest snapshot was read, so the next save reads the store first.
  private stale = false
  private errors: StoredValueError[] = []
  // The device storage text this page last read or wrote, so a read that finds the same text leaves the page's device
  // values as they are (one it couldn't write, storage being full, stays for as long as the page).
  private seen?: { key: string; text: string | null }
  // Row revisions this page's own saves made, by address, with the world revision each save made, until a snapshot of
  // that world revision or later shows them (or a reset since).
  private readonly made = new Map<string, { revision: number; world: number }>()
  // The stored revision the page's newest person or world value was made over, by address, from the run that made it
  // until a snapshot is taken with no save of it pending: its save names this revision, so a value another page or
  // device saved since is refused rather than overwritten (issue #603).
  private readonly bases = new Map<string, number | null>()
  // The store and profile whose unsaved values this page has sent again, once per page.
  private replayed?: string
  // The runs whose values no settled save has sent yet, in the order they ran.
  private readonly runs: Run[] = []

  // taken: the page's values changed outside a run (a store snapshot, read by the app or by a save here), so the session
  // on screen takes them before its next run writes its old ones back.
  constructor(private readonly storage: Storage | undefined, private readonly changed: (errors: StoredValueError[]) => void = () => {},
    private readonly taken: () => void = () => {}) {}

  // A store snapshot (each read and live update): person and world values follow its rows again, except one still being
  // saved; a value whose row is gone (reset, or a refused first save) goes back to its declared value. Device values are
  // read again too, so what another page on this device kept shows here. When the page's values change, taken() says so.
  adopt(store?: FoldStore): boolean {
    if (this.adopted && store === this.snapshot) return false
    const before = this.fingerprint()
    this.adopted = true
    this.snapshot = store
    this.takeDevice()
    if (store) {
      const rows = this.stored(store)
      for (const [key, value] of this.held) if (inStore(value) && !rows.has(key) && !this.pending.get(key)) this.held.delete(key)
      for (const [key, row] of rows) if (!this.pending.get(key)) this.held.set(key, row)
      for (const [key, made] of this.made) if (store.revision >= made.world) this.made.delete(key)
      for (const key of this.bases.keys()) if (!this.pending.get(key)) this.bases.delete(key)
      this.replay()
    }
    const changed = this.fingerprint() !== before
    if (changed) this.taken()
    return changed
  }
  // A snapshot's person and world values, by address.
  private stored(store: FoldStore) {
    const rows = new Map<string, Lasting>((store.lasting ?? []).map(row => [address(row.variable, row.instance),
      { variable: row.variable, instance: row.instance ?? null, lifetime: row.profile ? 'person' : 'world', value: row.value }]))
    for (const row of store.rows) rows.set(stateAddress(row.capsule, row.field),
      { capsule: row.capsule, field: row.field, lifetime: 'person', value: row.value })
    return rows
  }
  private fingerprint() { return canonical([...this.held].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) }
  // The page's device values become what this device holds now, unless its storage holds what the page last saw.
  private takeDevice() {
    const device = this.device(true)
    if (!device) return
    for (const [key, value] of this.held) if (value.lifetime === 'device') this.held.delete(key)
    for (const entry of device) this.held.set(addressOf(entry), isState(entry)
      ? { capsule: entry.capsule, field: entry.field, lifetime: 'device', value: entry.value }
      : { variable: entry.variable, instance: entry.instance ?? null, lifetime: 'device', value: entry.value })
  }

  // Goal 28d (#608): every page on this device that has a script timer on screen waits for it, so a wake runs alone among
  // them, under a lock named for the device's values and the timer, once the page has read the device's values again:
  // work hears whether they changed, as they have when another page already woke it. Without the browser's locks the
  // values are still read again first.
  wake(timer: string, work: (changed: boolean) => void): Promise<unknown> {
    const run = () => {
      const before = this.fingerprint()
      this.takeDevice()
      work(this.fingerprint() !== before)
    }
    const locks = globalThis.navigator?.locks
    if (!locks) return Promise.resolve(run())
    return locks.request(JSON.stringify([this.deviceKey(), timer]), run)
  }

  kept(): Kept[] {
    return [...this.held.values()].map(entry => isState(entry) ? { capsule: entry.capsule, field: entry.field, value: entry.value }
      : { variable: entry.variable, instance: entry.instance, value: entry.value })
  }

  // What a run left: each changed value is kept where its lifetime says. again makes the run again, should its save find
  // a value moved.
  record(lasting: Lasting[], again?: Again) {
    const device: string[] = [], saving: string[] = [], prior = [...this.held.values()]
    for (const value of lasting) {
      const key = addressOf(value), before = this.held.get(key)
      if (before && before.lifetime === value.lifetime && canonical(before.value) === canonical(value.value)) continue
      this.held.set(key, value)
      if (value.lifetime === 'device') device.push(key)
      else if ((value.lifetime === 'person' || value.lifetime === 'world') && this.snapshot) {
        saving.push(key)
        if (!this.bases.has(key)) this.bases.set(key, this.made.has(key) ? this.made.get(key)!.revision : this.revision(key))
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1)
      }
    }
    if (device.length) this.keepDevice(device)
    if (saving.length) {
      const unsaved = this.unsaved()
      for (const key of saving) unsaved.set(key, { entry: this.held.get(key)!, base: this.bases.get(key)! })
      this.keepUnsaved(unsaved)
      const run = { keys: saving, before: prior, again }
      this.runs.push(run)
      this.save(run)
    }
  }

  // The newest snapshot's stored row for an address: its value and revision.
  private row(key: string): { value: unknown; revision: number } | undefined {
    const snapshot = this.snapshot
    if (!snapshot) return undefined
    return snapshot.lasting?.find(row => address(row.variable, row.instance) === key && (row.profile === undefined || row.profile === snapshot.address.profile))
      ?? snapshot.rows.find(row => stateAddress(row.capsule, row.field) === key)
  }
  private revision(key: string) { return this.row(key)?.revision ?? null }

  // The unsaved values of the snapshot's store and profile, by address; none without storage or a snapshot.
  private unsavedKey() {
    const store = this.snapshot?.address
    return store && UNSAVED + JSON.stringify([store.store, store.db, store.profile])
  }
  private unsaved(): Map<string, Unsaved> {
    const key = this.unsavedKey()
    try {
      const values: unknown = key && JSON.parse(this.storage?.getItem(key) ?? '[]')
      if (!Array.isArray(values)) return new Map()
      return new Map(values.filter((value): value is Unsaved => typeof value?.entry === 'object' && value.entry !== null &&
        inStore(value.entry) && Object.hasOwn(value.entry, 'value') && (value.base === null || Number.isInteger(value.base)) &&
        (typeof value.entry.variable === 'string' || (typeof value.entry.capsule === 'string' && typeof value.entry.field === 'string')))
        .map(value => [addressOf(value.entry), value]))
    } catch { return new Map() }
  }
  private keepUnsaved(values: Map<string, Unsaved>) {
    const key = this.unsavedKey()
    if (!key) return
    try {
      if (values.size) this.storage?.setItem(key, JSON.stringify([...values.values()]))
      else this.storage?.removeItem(key)
    } catch { /* The save still runs; only a reload before it lands loses the value. */ }
  }
  // A save settled: its values leave the unsaved list, and a newer value of one this page holds replaces the revision
  // the save made. Another page's value (pages on this device share the list) keeps the revision that page made it over.
  private settled(values: Lasting[], made: Map<string, number>) {
    const unsaved = this.unsaved()
    for (const value of values) {
      const key = addressOf(value), entry = unsaved.get(key), held = this.held.get(key)
      if (!entry) continue
      if (canonical(entry.entry.value) === canonical(value.value)) unsaved.delete(key)
      else if (made.has(key) && held && canonical(entry.entry.value) === canonical(held.value)) entry.base = made.get(key)!
    }
    this.keepUnsaved(unsaved)
  }
  // The first snapshot of a store and profile sends again what a page before this one left unsaved, each over the
  // revision it was made over: one the store already holds is dropped, and one another page or device has since
  // replaced is refused and shows as not kept, rather than overwriting the newer value.
  private replay() {
    const at = this.unsavedKey()
    if (!at || this.replayed === at) return
    this.replayed = at
    const unsaved = this.unsaved(), keys: string[] = []
    for (const [key, { entry, base }] of unsaved) {
      const stored = this.row(key)
      if (stored && canonical(stored.value) === canonical(entry.value)) { unsaved.delete(key); continue }
      this.held.set(key, entry)
      this.pending.set(key, (this.pending.get(key) ?? 0) + 1)
      this.bases.set(key, base)
      keys.push(key)
    }
    this.keepUnsaved(unsaved)
    if (keys.length) {
      const run = { keys, before: [] }
      this.runs.push(run)
      this.save(run)
    }
  }

  // Kept values a session refused (the image dropped the variable, or changed its type or lifetime) are forgotten by this
  // page. The device keeps them, since another page on it may run an image that still declares them, and a stored row
  // stays until a change set resets it.
  forget(refused: KeptAddress[]) {
    for (const entry of refused) this.held.delete(addressOf(entry))
  }

  private deviceKey() {
    const store = this.snapshot?.address
    return DEVICE + JSON.stringify(store ? [store.store, store.db] : [])
  }
  // This device's values; storage that holds anything malformed gives none. Without storage, or with storage that can't
  // be read, there is nothing to read and the page's own device values stand, lasting as long as the page; so they do when
  // fresh is asked for and the storage holds the text this page last saw.
  private device(fresh = false): Kept[] | undefined {
    if (!this.storage) return undefined
    try {
      const key = this.deviceKey(), text = this.storage.getItem(key)
      if (fresh && this.seen?.key === key && this.seen.text === text) return undefined
      if (fresh) this.seen = { key, text }
      if (!text) return []
      const values: unknown = JSON.parse(text)
      if (!Array.isArray(values)) return []
      return values.filter((value): value is Kept => typeof value === 'object' && value !== null && Object.hasOwn(value, 'value') &&
        (typeof value.variable === 'string' ? value.instance === null || typeof value.instance === 'string'
          : typeof value.capsule === 'string' && typeof value.field === 'string'))
    } catch { return undefined }
  }
  // Writes only what these addresses changed (or forgot) over what the device holds now, so another page on this device
  // keeps what it wrote to other variables.
  private keepDevice(keys: string[]) {
    const values = new Map((this.device() ?? []).map(value => [addressOf(value), value]))
    for (const key of keys) {
      const value = this.held.get(key)
      if (value?.lifetime === 'device') values.set(key, isState(value) ? { capsule: value.capsule, field: value.field, value: value.value }
        : { variable: value.variable, instance: value.instance, value: value.value })
      else values.delete(key)
    }
    try {
      const key = this.deviceKey(), text = JSON.stringify([...values.values()])
      this.storage?.setItem(key, text)
      this.seen = { key, text }
    } catch { /* The values last as long as the page. */ }
  }

  // One change set at a time, as folds save (src/fold.tsx): each names the world revision of the newest store snapshot,
  // read again after the previous save settled, and for each value the stored revision it was made over (bases), so a
  // value another page or device saved since is refused rather than overwritten (issue #603). A save sends what every
  // run not yet sent changed. When the store refuses it because a value moved, the page reads the store again and makes
  // those runs again over the store's values (again), so two pages that add to a list at once, or count at once, keep
  // both changes; a value with no run to make again (sent after a reload) is sent again only if its row hasn't moved.
  // A save still refused shows on the variable, and once nothing is pending the store's next read puts the value back as
  // the store kept it.
  private save(run: Run) {
    this.queue = this.queue.then(async () => {
      let values: Lasting[] = [], covered: Run[] = []
      const made = new Map<string, number>()
      let landed = false
      try {
        if (this.stale && this.snapshot?.refresh) {
          this.stale = false
          const read = await this.snapshot.refresh()
          if (!read) throw Error('The store could not be read before saving.')
          this.adopt(read)
        }
        for (let attempt = 1; ; attempt++) {
          covered = [...this.runs]
          values = [...new Set([...run.keys, ...covered.flatMap(run => run.keys)])].map(key => this.held.get(key))
            .filter((value): value is Lasting => value !== undefined)
          made.clear()
          const snapshot = this.snapshot!
          const row = (value: LastingVariable): StoredLasting | undefined => snapshot.lasting?.find(row => row.variable === value.variable &&
            (row.instance ?? null) === value.instance && (value.lifetime === 'person' ? row.profile === snapshot.address.profile : row.profile === undefined))
          const stateRow = (value: LastingState) => snapshot.rows.find(row => row.capsule === value.capsule && row.field === value.field)
          const changed = (stored: { value: unknown } | undefined, value: Lasting) => !stored || canonical(stored.value) !== canonical(value.value)
          const replaces = (value: Lasting, stored: { revision: number } | undefined) => {
            const key = addressOf(value), revision = this.bases.has(key) ? this.bases.get(key)! : stored?.revision ?? null
            made.set(key, (revision ?? 0) + 1)
            return revision
          }
          const entries = values.filter((value): value is LastingVariable => !isState(value) && inStore(value))
            .filter(value => changed(row(value), value))
            .map(value => ({ variable: value.variable, ...value.instance !== null && { instance: value.instance },
              lifetime: value.lifetime as 'person' | 'world', value: value.value, replaces_revision: replaces(value, row(value)) }))
          const state = values.filter((value): value is LastingState => isState(value) && value.lifetime === 'person')
            .filter(value => changed(stateRow(value), value))
            .map(value => ({ capsule: value.capsule, field: value.field, value: value.value, replaces_revision: replaces(value, stateRow(value)) }))
          try {
            if (entries.length || state.length) await saveLasting(snapshot.address, snapshot.revision, entries,
              `Keep ${[...entries.map(e => e.variable), ...state.map(e => `${e.capsule}.${e.field}`)].join(', ')}`, undefined, state)
            for (const [key, revision] of made) { this.made.set(key, { revision, world: snapshot.revision + 1 }); this.bases.set(key, revision) }
            break
          } catch (error) {
            if (attempt === ATTEMPTS || !moved(error) || !snapshot.refresh) throw error
            const read = await snapshot.refresh()
            if (!read) throw error
            this.adopt(read)
            if (!this.again([...this.runs], values.map(addressOf), run)) throw error
          }
        }
        landed = true
        const saved = new Set(values.map(nameOf))
        this.show(this.errors.filter(error => !saved.has(error.capsule)))
      } catch (error) {
        const failed = new Set(values.map(nameOf))
        this.show([...this.errors.filter(error => !failed.has(error.capsule)), ...[...failed].map(variable => ({ capsule: variable, setting: '',
          message: `The value of ${variable} was not kept, so it goes back to what the store holds. ${(error as Error).message}` }))])
      } finally {
        for (const sent of covered) if (this.runs.includes(sent)) this.runs.splice(this.runs.indexOf(sent), 1)
        this.settled(values, landed ? made : new Map())
        for (const key of run.keys) this.pending.set(key, this.pending.get(key)! - 1)
        this.stale = true
        if (run.keys.every(key => !this.pending.get(key))) void this.snapshot?.refresh?.()
      }
    })
  }
  // A save the store refused because a value moved, over the store's newest values: each run again, from the values the
  // one before it left (the first from the store's and those the page held before it), and the page takes what they
  // leave. A value with no run to make again (one sent after a reload) is sent again only while its stored row is the one
  // it was made over, so it never overwrites a newer value. False when the save can't be sent again: a run fails, is
  // refused or has nothing to make it again, or such a value's row moved.
  // A person or world value a run changes made again, though the first time it left it alone (the run took another path
  // over the moved values), is sent too: the save it joins (saving) holds it pending until it settles.
  private again(runs: Run[], keys: string[], saving: Run): boolean {
    if (!runs.length || runs.some(run => !run.again))
      return keys.every(key => !this.bases.has(key) || this.bases.get(key) === this.revision(key))
    const values = new Map<string, Lasting>(runs[0].before.filter(value => !inStore(value)).map(value => [addressOf(value), value]))
    for (const [key, value] of this.stored(this.snapshot!)) values.set(key, value)
    const changed = new Set(runs.flatMap(run => run.keys))
    for (const run of runs) {
      const left = run.again!([...values.values()].map(keptEntry))
      if (!left) return false
      for (const value of left) {
        const key = addressOf(value), given = values.get(key)
        if (inStore(value) && (!given || canonical(given.value) !== canonical(value.value))) changed.add(key)
        values.set(key, value)
      }
    }
    for (const key of changed) if (!this.pending.get(key)) {
      saving.keys.push(key)
      this.pending.set(key, 1)
    }
    const unsaved = this.unsaved()
    for (const key of changed) {
      const value = values.get(key)
      if (!value || !inStore(value)) continue
      this.held.set(key, value)
      this.bases.set(key, this.revision(key))
      unsaved.set(key, { entry: value, base: this.revision(key) })
    }
    this.keepUnsaved(unsaved)
    this.taken()
    return true
  }
  private show(errors: StoredValueError[]) {
    if (errors.length === 0 && this.errors.length === 0) return
    this.errors = errors
    this.changed(errors)
  }
}
