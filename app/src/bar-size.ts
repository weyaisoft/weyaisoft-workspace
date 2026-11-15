// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { AppImage } from './image'
import type { FoldStore } from './fold'
import { layoutLocked } from './place-in'
import { saveSettings, type StoredValueError } from './store'
import { failure, said } from './words'

// A bar's dragged thickness (ticket 2397). Dragging a bar's grip sets the thickness for the session at once; releasing
// it saves the new thickness as the person's own layout.thickness, in one change set at the newest store snapshot (the
// first save uses the values read at load, a save after an earlier one settled reads the store first), naming the
// stored revision it replaces. Saves run one at a time. A refused or failed save shows the reason on the bar, as a
// refused float save does, and puts the bar back at the last thickness the store confirmed: its last kept save, or else
// the stored value the image draws. Never the thickness the bar had when the drag began, which may be an earlier drag's
// save still waiting (review round 1). While a later save of the same bar is queued, the failed one leaves the bar to
// it: that save settles where the bar ends. Without a store the drag lasts for the session and nothing is saved. A new
// store snapshot (a live update) takes over every thickness that isn't being saved, so the bar then draws at what the
// store keeps. While the layout lock is on nothing is saved.
export interface BarSizes {
  thickness: Record<string, number>
  resize: (bar: string, px: number) => void
  save: (bar: string, px: number) => void
  errors: StoredValueError[]
}
const SETTING = 'layout.thickness'

export function useBarSizes(image: AppImage, root: string, store?: FoldStore): BarSizes {
  const [thickness, setThickness] = useState<Record<string, number>>({})
  const [errors, setErrors] = useState<StoredValueError[]>([])
  const latest = useRef(store), seen = useRef(store), stale = useRef(false), queue = useRef(Promise.resolve())
  const pending = useRef(new Map<string, number>())
  // Each bar's last kept save since the newest store snapshot; a bar not here is confirmed at the image's stored value.
  const confirmed = useRef(new Map<string, number>())
  const current = useRef({ image, root, store }); current.current = { image, root, store }
  useLayoutEffect(() => {
    if (store === seen.current) return
    seen.current = store
    latest.current = store
    confirmed.current.clear()
    setThickness(previous => {
      const kept = Object.fromEntries(Object.entries(previous).filter(([id]) => pending.current.get(id)))
      return Object.keys(kept).length === Object.keys(previous).length ? previous : kept
    })
  }, [store])
  const resize = useCallback((bar: string, px: number) => setThickness(previous => ({ ...previous, [bar]: px })), [])
  const put = (bar: string, px: number | undefined) => setThickness(previous => {
    const { [bar]: _, ...rest } = previous
    return px === undefined ? rest : { ...rest, [bar]: px }
  })
  // Back to the confirmed thickness, unless a later save of this bar is queued and will settle it.
  const rollBack = (bar: string) => { if (pending.current.get(bar) === 1) put(bar, confirmed.current.get(bar)) }
  const save = useCallback((bar: string, px: number) => {
    const { image: now, root: appRoot, store: first } = current.current
    if (!first || layoutLocked(now, appRoot)) return
    pending.current.set(bar, (pending.current.get(bar) ?? 0) + 1)
    queue.current = queue.current.then(async () => {
      try {
        if (layoutLocked(current.current.image, current.current.root)) { rollBack(bar); return }
        if (stale.current && latest.current?.refresh) {
          stale.current = false
          const read = await latest.current.refresh()
          if (!read) throw failure('cas.store.unread_before')
          latest.current = read
        }
        const snapshot = latest.current ?? first
        const revision = snapshot.values?.find(v => v.capsule === bar && v.setting === SETTING && v.scope === 'personal' &&
          v.person === first.address.profile)?.revision ?? null
        await saveSettings(first.address, snapshot.revision, [{ capsule: bar, setting: SETTING, value: px, replaces_revision: revision }],
          said('cas.intent.resize', { capsule: bar }))
        confirmed.current.set(bar, px)
        setErrors(previous => previous.filter(error => error.capsule !== bar))
      } catch (error) {
        rollBack(bar)
        setErrors(previous => [...previous.filter(e => e.capsule !== bar), { capsule: bar, setting: SETTING,
          message: said('cas.bar.resize.failed', { reason: (error as Error).message }) }])
      } finally {
        pending.current.set(bar, pending.current.get(bar)! - 1)
        stale.current = true
      }
    })
  }, [])
  return { thickness, resize, save, errors }
}
