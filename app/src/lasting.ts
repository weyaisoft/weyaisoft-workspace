// trace: REQ-0022 REQ-0040 IMP-0010 IMP-0014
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
  // The device storage key the page's device values were read from.
  private read?: string
  // Saves still to settle, per address: until they have, the page's value stands over the store's rows.
  private readonly pending = new Map<string, number>()
  private queue = Promise.resolve()
  // A save settled since the newest snapshot was read, so the next save reads the store first.
  private stale = false
  private errors: StoredValueError[] = []

  constructor(private readonly storage: Storage | undefined, private readonly changed: (errors: StoredValueError[]) => void = () => {}) {}

  // A store snapshot (each read and live update): person and world values follow its rows again, except one still being
  // saved; a value whose row is gone (reset) goes back to its declared value. Device values are read once per store.
  adopt(store?: FoldStore) {
    if (this.adopted && store === this.snapshot) return
    this.adopted = true
    this.snapshot = store
    if (this.read !== this.deviceKey()) {
      this.read = this.deviceKey()
      for (const [key, value] of this.held) if (value.lifetime === 'device') this.held.delete(key)
      for (const { variable, instance, value } of this.device()) this.held.set(address(variable, instance),
        { variable, instance: instance ?? null, lifetime: 'device', value })
    }
    if (!store) return
    const rows = new Map((store.lasting ?? []).map(row => [address(row.variable, row.instance), row]))
    for (const [key, value] of this.held)
      if ((value.lifetime === 'person' || value.lifetime === 'world') && !rows.has(key) && !this.pending.get(key)) this.held.delete(key)
    for (const [key, row] of rows) if (!this.pending.get(key))
      this.held.set(key, { variable: row.variable, instance: row.instance ?? null, lifetime: row.profile ? 'person' : 'world', value: row.value })
  }

  kept(): Kept[] { return [...this.held.values()].map(({ variable, instance, value }) => ({ variable, instance, value })) }

  // What a run left: each changed value is kept where its lifetime says.
  record(lasting: Lasting[]) {
    let device = false
    const saving: string[] = []
    for (const value of lasting) {
      const key = address(value.variable, value.instance), before = this.held.get(key)
      if (before && before.lifetime === value.lifetime && canonical(before.value) === canonical(value.value)) continue
      this.held.set(key, value)
      if (value.lifetime === 'device') device = true
      else if ((value.lifetime === 'person' || value.lifetime === 'world') && this.snapshot) {
        saving.push(key)
        this.pending.set(key, (this.pending.get(key) ?? 0) + 1)
      }
    }
    if (device) this.keepDevice()
    if (saving.length) this.save(saving)
  }

  // Kept values a session refused (the image dropped the variable, or changed its type or lifetime) are forgotten here
  // and on this device; a stored row stays until a change set resets it.
  forget(refused: { variable: string; instance: string | null }[]) {
    let device = false
    for (const { variable, instance } of refused) {
      const key = address(variable, instance)
      if (this.held.get(key)?.lifetime === 'device') device = true
      this.held.delete(key)
    }
    if (device) this.keepDevice()
  }

  private deviceKey() {
    const store = this.snapshot?.address
    return DEVICE + JSON.stringify(store ? [store.store, store.db] : [])
  }
  // This device's values; storage that can't be read, or holds anything malformed, gives none.
  private device(): Kept[] {
    try {
      const text = this.storage?.getItem(this.deviceKey())
      if (!text) return []
      const values: unknown = JSON.parse(text)
      if (!Array.isArray(values)) return []
      return values.filter((value): value is Kept => typeof value === 'object' && value !== null && typeof value.variable === 'string' &&
        (value.instance === null || typeof value.instance === 'string') && Object.hasOwn(value, 'value'))
    } catch { return [] }
  }
  private keepDevice() {
    const values = [...this.held.values()].filter(value => value.lifetime === 'device')
      .map(({ variable, instance, value }) => ({ variable, instance, value }))
    try { this.storage?.setItem(this.deviceKey(), JSON.stringify(values)) } catch { /* The values last as long as the page. */ }
  }

  // One change set at a time, as folds save (src/fold.tsx): each names the row and world revisions of the newest store
  // snapshot, read again after the previous save settled. A refusal shows on the variable, and once nothing is pending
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
