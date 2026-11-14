// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0028 REQ-0040 IMP-0010 IMP-0014
// What the page keeps of variables that outlast a run (decision variable_lifetimes, goal 12). Each runtime session the
// page opens starts from these values and reports what its runs leave, and the page keeps each where its lifetime says:
// a session value in page memory, so the session that replaces one (after a store refresh brings a new image) carries
// it, and an app restart loses it; a device value in this device's storage, for every profile; a person value in the
// store for the profile, and a world value in the store for everyone. Without a store, person and world values last as
// long as the page does.
import type { LastingKeeper } from './capsule-machines'
import type { FoldStore } from './fold'
import type { Kept, Lasting } from './runtime'
import { canonical, saveLasting, type StoredLasting, type StoredValueError } from './store'

const address = (variable: string, instance: string | null | undefined) => JSON.stringify([variable, instance ?? null])
// The device's storage key: device values are this device's, for every profile, per store (a world's variables are its own).
const DEVICE = 'capsuleer.lasting.device:'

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
      const rows = new Map((store.lasting ?? []).map(row => [address(row.variable, row.instance), row]))
      for (const [key, value] of this.held)
        if ((value.lifetime === 'person' || value.lifetime === 'world') && !rows.has(key) && !this.pending.get(key)) this.held.delete(key)
      for (const [key, row] of rows) if (!this.pending.get(key))
        this.held.set(key, { variable: row.variable, instance: row.instance ?? null, lifetime: row.profile ? 'person' : 'world', value: row.value })
    }
    const changed = this.fingerprint() !== before
    if (changed) this.taken()
    return changed
  }
  private fingerprint() { return canonical([...this.held].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) }
  // The page's device values become what this device holds now, unless its storage holds what the page last saw.
  private takeDevice() {
    const device = this.device(true)
    if (!device) return
    for (const [key, value] of this.held) if (value.lifetime === 'device') this.held.delete(key)
    for (const { variable, instance, value } of device) this.held.set(address(variable, instance),
      { variable, instance: instance ?? null, lifetime: 'device', value })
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

  kept(): Kept[] { return [...this.held.values()].map(({ variable, instance, value }) => ({ variable, instance, value })) }

  // What a run left: each changed value is kept where its lifetime says.
  record(lasting: Lasting[]) {
    const device: string[] = [], saving: string[] = []
    for (const value of lasting) {
      const key = address(value.variable, value.instance), before = this.held.get(key)
      if (before && before.lifetime === value.lifetime && canonical(before.value) === canonical(value.value)) continue
      this.held.set(key, value)
      if (value.lifetime === 'device') device.push(key)
      else if ((value.lifetime === 'person' || value.lifetime === 'world') && this.snapshot) {
        saving.push(key)
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1)
      }
    }
    if (device.length) this.keepDevice(device)
    if (saving.length) this.save(saving)
  }

  // Kept values a session refused (the image dropped the variable, or changed its type or lifetime) are forgotten by this
  // page. The device keeps them, since another page on it may run an image that still declares them, and a stored row
  // stays until a change set resets it.
  forget(refused: { variable: string; instance: string | null }[]) {
    for (const { variable, instance } of refused) this.held.delete(address(variable, instance))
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
      return values.filter((value): value is Kept => typeof value === 'object' && value !== null && typeof value.variable === 'string' &&
        (value.instance === null || typeof value.instance === 'string') && Object.hasOwn(value, 'value'))
    } catch { return undefined }
  }
  // Writes only what these addresses changed (or forgot) over what the device holds now, so another page on this device
  // keeps what it wrote to other variables.
  private keepDevice(keys: string[]) {
    const values = new Map((this.device() ?? []).map(value => [address(value.variable, value.instance), value]))
    for (const key of keys) {
      const value = this.held.get(key)
      if (value?.lifetime === 'device') values.set(key, { variable: value.variable, instance: value.instance, value: value.value })
      else values.delete(key)
    }
    try {
      const key = this.deviceKey(), text = JSON.stringify([...values.values()])
      this.storage?.setItem(key, text)
      this.seen = { key, text }
    } catch { /* The values last as long as the page. */ }
  }

  // One change set at a time, as folds save (src/fold.tsx): each names the row and world revisions of the newest store
  // snapshot, read again after the previous save settled, so the newest write to a variable wins, as a fold's does
  // (decision variable_lifetimes): two pages that change it at once can each save over the other. A refusal shows on the variable, and once nothing is pending
  // the store's next read puts the value back as the store kept it.
  private save(keys: string[]) {
    this.queue = this.queue.then(async () => {
      const values = keys.map(key => this.held.get(key)).filter((value): value is Lasting => value !== undefined)
      try {
        if (this.stale && this.snapshot?.refresh) {
          this.stale = false
          const read = await this.snapshot.refresh()
          if (!read) throw Error('The store could not be read before saving.')
          this.adopt(read)
        }
        const snapshot = this.snapshot!
        const row = (value: Lasting): StoredLasting | undefined => snapshot.lasting?.find(row => row.variable === value.variable &&
          (row.instance ?? null) === value.instance && (value.lifetime === 'person' ? row.profile === snapshot.address.profile : row.profile === undefined))
        const entries = values.filter(value => value.lifetime === 'person' || value.lifetime === 'world')
          .filter(value => { const stored = row(value); return !stored || canonical(stored.value) !== canonical(value.value) })
          .map(value => ({ variable: value.variable, ...value.instance !== null && { instance: value.instance },
            lifetime: value.lifetime as 'person' | 'world', value: value.value, replaces_revision: row(value)?.revision ?? null }))
        if (entries.length) await saveLasting(snapshot.address, snapshot.revision, entries, `Keep ${entries.map(e => e.variable).join(', ')}`)
        const saved = new Set(values.map(value => value.variable))
        this.show(this.errors.filter(error => !saved.has(error.capsule)))
      } catch (error) {
        const failed = new Set(values.map(value => value.variable))
        this.show([...this.errors.filter(error => !failed.has(error.capsule)), ...[...failed].map(variable => ({ capsule: variable, setting: '',
          message: `The value of ${variable} was not kept, so it goes back to what the store holds. ${(error as Error).message}` }))])
      } finally {
        for (const key of keys) this.pending.set(key, this.pending.get(key)! - 1)
        this.stale = true
        if (keys.every(key => !this.pending.get(key))) void this.snapshot?.refresh?.()
      }
    })
  }
  private show(errors: StoredValueError[]) {
    if (errors.length === 0 && this.errors.length === 0) return
    this.errors = errors
    this.changed(errors)
  }
}
