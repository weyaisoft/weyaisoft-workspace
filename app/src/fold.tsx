// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 ARC-0015 IMP-0015
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
// trace: REQ-0030 IMP-0017
import { createContext, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { object, setting, type AppImage, type Capsule, type Fields } from './image'
import type { Raised } from './keys'
import { failure, said } from './words'
import { saveState, type StoreAddress, type StoredLasting, type StoredState, type StoredValue, type StoredValueError } from './store'

// A capsule folds when its resolved behaviour.foldable is true, and starts folded when behaviour.folded_default is too.
export const foldable = (capsule: Capsule | undefined) => capsule !== undefined && setting(capsule, 'behaviour.foldable') === true
const foldedDefault = (capsule: Capsule) => foldable(capsule) && setting(capsule, 'behaviour.folded_default') === true
// A declared person-lifetime bool fold can be kept in the store or on the device.
const FIELD = 'folded'
const declaredFold = (capsule: Capsule) => {
  const field = (capsule.declaration as Fields).state_fields
  const folded = object(field) && Object.hasOwn(field, FIELD) ? field[FIELD] : undefined
  return object(folded) && folded.lifetime === 'person' && object(folded.value_type) && folded.value_type.kind === 'bool'
}
const keptInStore = (capsule: Capsule) => declaredFold(capsule) && setting(capsule, 'state.fold_kept') === 'database'
const keptOnDevice = (capsule: Capsule) => declaredFold(capsule) && setting(capsule, 'state.fold_kept') === 'device'
const deviceKey = (root: string, profile: string, id: string) => `capsuleer.fold:${JSON.stringify([root, profile, id])}`
const deviceFold = (key: string): boolean | undefined => {
  let value: string | null
  try { value = window.localStorage.getItem(key) } catch { return undefined }
  if (value === null) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed === 'boolean') return parsed
  } catch { /* Remove malformed values below. */ }
  try { window.localStorage.removeItem(key) } catch { /* Keep the session usable. */ }
  return undefined
}

export interface Folds { folded: (id: string) => boolean; toggle: (id: string) => void }
export const FoldContext = createContext<Folds>({ folded: () => false, toggle: () => {} })
// The store the app was started against (ticket 1666): its address, the world revision its image was emitted at and
// the profile's person-state rows, read at load and again after each live update (src/live-store.ts). refresh reads
// them again, at least as new as the store's revision when it is called (ticket 1741). values are the stored setting
// values read with them, with their revisions, which a moved floating capsule's save replaces (ticket 1901). lasting
// are the world's and the profile's person- and world-lifetime variable values (decision variable_lifetimes). image is
// the world revision of the store's image drawn with them, which stays behind revision until the store has emitted a
// commit's image (a capsule's own values, such as a set_setting's, are in the image, not the stored values).
export interface FoldStore { address: StoreAddress; revision: number; image?: number; rows: StoredState[]; values?: StoredValue[]
  lasting?: StoredLasting[]; refresh?: () => Promise<FoldStore | undefined> }

// Which capsules are folded. Device folds use localStorage; unavailable storage leaves them in the session. Otherwise
// a kept capsule starts from the profile's stored row (or behaviour.folded_default without one), and each fold or unfold
// sends one change set to the store, one at a time. The store is the only source of what is kept: a save names the row
// and world revisions of the newest store snapshot, read again after the previous save settled, and nothing is worked
// out from acknowledgements. While a capsule's saves are pending it shows the person's latest toggle; once none is,
// it shows what the store's next read returns (no row: behaviour.folded_default). A refusal puts the fold back as the
// store last kept it and shows the reason on that capsule; folds of it already waiting are dropped. The keymap's fold action (keys.ts raises capsule-dispatch on its target, as for Help) and each capsule's fold
// control toggle a foldable capsule; on any other capsule the action does nothing.
export function useFolds(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>, store?: FoldStore):
  Folds & { errors: StoredValueError[] } {
  // The newest store snapshot: the profile's rows and the world revision they were read at.
  const latest = useRef(store)
  const row = (id: string) => latest.current?.rows.find(r => r.capsule === id && r.field === FIELD)
  const queue = useRef(Promise.resolve()), dropped = useRef(new Map<string, number>())
  // A save settled since the newest snapshot was asked for, so the next save reads the store first.
  const stale = useRef(false)
  const saved = useCallback((id: string) => store !== undefined && keptInStore(image.capsules[id]), [image, store])
  const device = useCallback((id: string) => keptOnDevice(image.capsules[id]), [image])
  const key = useCallback((id: string) => deviceKey(root, store?.address.profile ?? 'default', id), [root, store])
  const kept = useCallback((id: string) => {
    if (device(id)) return deviceFold(key(id)) ?? foldedDefault(image.capsules[id])
    const value = row(id)?.value
    return saved(id) && typeof value === 'boolean' ? value : foldedDefault(image.capsules[id])
  }, [image, saved, device, key])
  const [errors, setErrors] = useState<StoredValueError[]>(() => (store?.rows ?? []).filter(r => r.field === FIELD)
    .map(r => [r.capsule, r] as const).filter(([id, row]) =>
    Object.hasOwn(image.capsules, id) && saved(id) && typeof row.value !== 'boolean').map(([id, row]) =>
    ({ capsule: id, setting: 'state.fold_kept', message: said('cas.fold.stored.ignored', { value: JSON.stringify(row.value) }) })))
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  // The latest drawn folds, so a second toggle before the redraw starts from the first.
  const shown = useRef(changed)
  const show = useCallback((id: string, value: boolean) => { shown.current = new Map(shown.current).set(id, value); setChanged(shown.current) }, [])
  // A live re-read (ticket 1741) brings new person-state rows and perhaps a new image. Kept folds follow the store's
  // rows again, except a fold still being saved; a capsule the image no longer has drops its fold quietly.
  const pending = useRef(new Map<string, number>())
  const [seen, setSeen] = useState({ image, store })
  if (seen.image !== image || seen.store !== store) {
    const reread = store !== undefined && store !== seen.store
    setSeen({ image, store })
    if (reread) latest.current = store
    const next = new Map([...shown.current].filter(([id]) => Object.hasOwn(image.capsules, id) &&
      !(reread && keptInStore(image.capsules[id]) && !pending.current.get(id))))
    if (next.size !== shown.current.size) { shown.current = next; setChanged(next) }
  }
  const folded = useCallback((id: string) => changed.get(id) ?? kept(id), [changed, kept])
  const toggle = useCallback((id: string) => {
    const capsule = image.capsules[id]
    if (!foldable(capsule)) return
    // Focus inside the body it hides goes back to the capsule, so the keyboard stays where it was.
    const element = elements.get(id), active = element?.ownerDocument.activeElement
    if (element && active instanceof HTMLElement && active !== element && element.contains(active) &&
      !element.querySelector(':scope > .capsule-heading')?.contains(active)) element.focus()
    const value = !(shown.current.get(id) ?? kept(id))
    show(id, value)
    if (device(id)) {
      try { window.localStorage.setItem(key(id), JSON.stringify(value)) } catch { /* Keep the session usable. */ }
      return
    }
    if (!store || !saved(id)) return
    const turn = dropped.current.get(id) ?? 0
    pending.current.set(id, (pending.current.get(id) ?? 0) + 1)
    // When the last pending save of this capsule settles (accepted, refused or dropped), the store is read again; that
    // read's rows replace the person's toggle (the snapshot branch above drops the override once nothing is pending).
    const settled = () => {
      const left = pending.current.get(id)! - 1
      pending.current.set(id, left)
      stale.current = true
      if (left === 0) void latest.current?.refresh?.()
    }
    queue.current = queue.current.then(async () => {
      if ((dropped.current.get(id) ?? 0) !== turn) return settled()
      try {
        if (stale.current && latest.current?.refresh) {
          stale.current = false
          const read = await latest.current.refresh()
          if (!read) throw failure('cas.store.unread_before')
          latest.current = read
        }
        const snapshot = latest.current ?? store
        await saveState(store.address, snapshot.revision, { capsule: id, field: FIELD, value, replaces_revision: row(id)?.revision ?? null },
          said(value ? 'cas.intent.fold' : 'cas.intent.unfold', { capsule: id }))
        setErrors(previous => previous.filter(error => error.capsule !== id))
      } catch (error) {
        dropped.current.set(id, turn + 1)
        show(id, kept(id))
        setErrors(previous => [...previous.filter(error => error.capsule !== id),
          { capsule: id, setting: 'state.fold_kept', message: said('cas.fold.failed', { reason: (error as Error).message }) }])
      } finally { settled() }
    })
  }, [image, elements, store, saved, kept, show, device, key])
  // A layout effect, as the menu's (src/menu.tsx): the fold action is heard from the commit that draws the root on.
  useLayoutEffect(() => {
    const element = elements.get(root)
    if (!element) return
    const fold = (event: Event) => {
      const raised = (event as CustomEvent<Raised>).detail
      if (raised?.target?.kind !== 'action' || raised.target.action !== 'fold') return
      const id = typeof raised.target.capsule === 'string' ? raised.target.capsule : raised.capsule
      if (Object.hasOwn(image.capsules, id)) toggle(id)
    }
    element.addEventListener('capsule-dispatch', fold)
    return () => element.removeEventListener('capsule-dispatch', fold)
  }, [image, root, elements, toggle])
  return { folded, toggle, errors }
}

// The compact control in a foldable capsule's heading. Its name is the fold_toggle part's label from the text table;
// aria-expanded says whether the body is shown. A native button, so Enter and Space work it, and a Tab stop of its own
// (data-focus-stop, which keys.ts honours) right after its capsule.
export function FoldToggle({ name, folded, toggle, part }: { name: string; folded: boolean; toggle: () => void; part: Record<string, string> }) {
  return <button type="button" className="fold-toggle" data-focus-stop="" aria-label={name} aria-expanded={!folded} onClick={toggle} {...part}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d={folded ? 'M6 4l4 4-4 4' : 'M4 6l4 4 4-4'} /></svg>
  </button>
}
