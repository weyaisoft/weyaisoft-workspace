// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 ARC-0015 IMP-0015
import { createContext, useCallback, useEffect, useState } from 'react'
import { setting, type AppImage, type Capsule } from './image'
import type { Raised } from './keys'

// A capsule folds when its resolved behaviour.foldable is true, and starts folded when behaviour.folded_default is too.
export const foldable = (capsule: Capsule | undefined) => capsule !== undefined && setting(capsule, 'behaviour.foldable') === true
const foldedDefault = (capsule: Capsule) => foldable(capsule) && setting(capsule, 'behaviour.folded_default') === true

export interface Folds { folded: (id: string) => boolean; toggle: (id: string) => void }
export const FoldContext = createContext<Folds>({ folded: () => false, toggle: () => {} })

// Which capsules are folded, for the session: the store that would keep them per person (state.fold_kept) isn't read
// yet. The keymap's fold action (keys.ts raises capsule-dispatch on its target, as for Help) and each capsule's fold
// control toggle a foldable capsule; on any other capsule the action does nothing.
export function useFolds(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>): Folds {
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  const folded = useCallback((id: string) => changed.get(id) ?? foldedDefault(image.capsules[id]), [image, changed])
  const toggle = useCallback((id: string) => {
    const capsule = image.capsules[id]
    if (!foldable(capsule)) return
    // Focus inside the body it hides goes back to the capsule, so the keyboard stays where it was.
    const element = elements.get(id), active = element?.ownerDocument.activeElement
    if (element && active instanceof HTMLElement && active !== element && element.contains(active) &&
      !element.querySelector(':scope > .capsule-heading')?.contains(active)) element.focus()
    setChanged(previous => new Map(previous).set(id, !(previous.get(id) ?? foldedDefault(capsule))))
  }, [image, elements])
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
  return { folded, toggle }
}

// The compact control in a foldable capsule's heading. Its name is the fold_toggle part's label from the text table;
// aria-expanded says whether the body is shown. A native button, so Enter and Space work it, and a Tab stop of its own
// (data-focus-stop, which keys.ts honours) right after its capsule.
export function FoldToggle({ name, folded, toggle, part }: { name: string; folded: boolean; toggle: () => void; part: Record<string, string> }) {
  return <button type="button" className="fold-toggle" data-focus-stop="" aria-label={name} aria-expanded={!folded} onClick={toggle} {...part}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d={folded ? 'M6 4l4 4-4 4' : 'M4 6l4 4 4-4'} /></svg>
  </button>
}
