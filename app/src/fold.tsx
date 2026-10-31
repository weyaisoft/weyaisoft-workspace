// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 ARC-0015 IMP-0015
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012
import { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { object, setting, type AppImage, type Capsule, type Fields } from './image'
import type { Raised } from './keys'
import { saveState, type StoreAddress, type StoredState, type StoredValueError } from './store'

// A capsule folds when its resolved behaviour.foldable is true, and starts folded when behaviour.folded_default is too.
export const foldable = (capsule: Capsule | undefined) => capsule !== undefined && setting(capsule, 'behaviour.foldable') === true
const foldedDefault = (capsule: Capsule) => foldable(capsule) && setting(capsule, 'behaviour.folded_default') === true
// A fold is kept in the store when the capsule declares the person-lifetime bool state field `folded` and its
// state.fold_kept resolves to database. none keeps it for the session; device isn't built yet and does the same.
const FIELD = 'folded'
const keptInStore = (capsule: Capsule) => {
  const field = (capsule.declaration as Fields).state_fields
  const folded = object(field) && Object.hasOwn(field, FIELD) ? field[FIELD] : undefined
  return object(folded) && folded.lifetime === 'person' && object(folded.value_type) && folded.value_type.kind === 'bool' &&
    setting(capsule, 'state.fold_kept') === 'database'
}

export interface Folds { folded: (id: string) => boolean; toggle: (id: string) => void }
export const FoldContext = createContext<Folds>({ folded: () => false, toggle: () => {} })
// The store the app was started against (ticket 1666): its address, the world revision its image was emitted at and
// the profile's person-state rows, read once at load.
export interface FoldStore { address: StoreAddress; revision: number; rows: StoredState[] }

// Which capsules are folded. Without a store, or for a capsule whose fold isn't kept there, for the session. Otherwise
// a kept capsule starts from the profile's stored row (or behaviour.folded_default without one), and each fold or unfold
// sends one change set to the store, one at a time, each naming the revision the last accepted one produced. A refusal
// puts the fold back as the store last kept it and shows the reason on that capsule; folds of it already waiting are
// dropped. The keymap's fold action (keys.ts raises capsule-dispatch on its target, as for Help) and each capsule's fold
// control toggle a foldable capsule; on any other capsule the action does nothing.
export function useFolds(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>, store?: FoldStore):
  Folds & { errors: StoredValueError[] } {
  // The kept folds as the store last accepted them, each with its revision.
  const stored = useRef<Map<string, { value: unknown; revision: number }>>()
  stored.current ??= new Map(store?.rows.filter(row => row.field === FIELD).map(row => [row.capsule, { value: row.value, revision: row.revision }]))
  const world = useRef(store?.revision ?? 0), queue = useRef(Promise.resolve()), dropped = useRef(new Map<string, number>())
  const saved = useCallback((id: string) => store !== undefined && keptInStore(image.capsules[id]), [image, store])
  const kept = useCallback((id: string) => {
    const row = stored.current!.get(id)
    return saved(id) && typeof row?.value === 'boolean' ? row.value : foldedDefault(image.capsules[id])
  }, [image, saved])
  const [errors, setErrors] = useState<StoredValueError[]>(() => [...stored.current!].filter(([id, row]) =>
    Object.hasOwn(image.capsules, id) && saved(id) && typeof row.value !== 'boolean').map(([id, row]) =>
    ({ capsule: id, setting: 'state.fold_kept', message: `The stored fold ${JSON.stringify(row.value)} is ignored: it is not true or false.` })))
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  // The latest drawn folds, so a second toggle before the redraw starts from the first.
  const shown = useRef(changed)
  const show = useCallback((id: string, value: boolean) => { shown.current = new Map(shown.current).set(id, value); setChanged(shown.current) }, [])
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
    if (!store || !saved(id)) return
    const turn = dropped.current.get(id) ?? 0
    queue.current = queue.current.then(async () => {
      if ((dropped.current.get(id) ?? 0) !== turn) return
      const row = stored.current!.get(id)
      try {
        await saveState(store.address, world.current, { capsule: id, field: FIELD, value, replaces_revision: row?.revision ?? null },
          `${value ? 'Fold' : 'Unfold'} ${id}`)
        stored.current!.set(id, { value, revision: (row?.revision ?? 0) + 1 })
        world.current += 1
        setErrors(previous => previous.filter(error => error.capsule !== id))
      } catch (error) {
        dropped.current.set(id, turn + 1)
        show(id, kept(id))
        setErrors(previous => [...previous.filter(error => error.capsule !== id),
          { capsule: id, setting: 'state.fold_kept', message: `The fold was not saved, so it is back as it was. ${(error as Error).message}` }])
      }
    })
  }, [image, elements, store, saved, kept, show])
  useEffect(() => {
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
