// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 24d (REQ-0045): redraw how the app looked right after a saved revision. A History entry's "How it looked…" asks
// the store for the image as of that revision and the values the profile resolved with then (src/store.ts imageAsOf);
// the app draws them in place of now, in the same place and at the same size, so the box map (window.capsuleBoxes) reads
// what a capture taken then read. The redraw is read-only: everything the app draws beside the banner is inert, so
// nothing in it takes focus, a click or a key, and nothing is saved from it. The banner names the revision, with "Back to
// now" (or Escape) to return; focus goes back to the control that opened it. What the store can't give refuses the redraw, its reason shown
// on that entry, and now stays drawn.
import { createContext, useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { AppImage } from './image'
import { historyAsOf, imageAsOf, withStoredValues, type HistoryEntry, type StoreAddress, type StoredValueError } from './store'

// The text keys of the redraw's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
export const REDRAW_WORDS = {
  open: 'cas.history.redraw.open',
  label: 'cas.history.redraw.label',
  reading: 'cas.history.redraw.reading',
  refused: 'cas.history.redraw.refused',
} satisfies Record<string, string>

export interface RedrawState {
  revision: number
  reading?: boolean
  error?: string
  // The History page's entries as they stood then, so the list and what holds it are drawn as they were.
  drawn?: { image: AppImage; compiled: AppImage; errors: StoredValueError[]; history: HistoryEntry[] }
}
export interface Redraw { state?: RedrawState; show: (revision: number) => void; back: () => void }
// Given by the app; without it (a renderer drawn outside the app) History offers no redraw.
export const RedrawContext = createContext<Redraw | undefined>(undefined)

export function useRedraw(address: StoreAddress | undefined): Redraw {
  const [state, setState] = useState<RedrawState>()
  // Only the last asked read lands; going back drops one still on its way.
  const serial = useRef(0)
  // The control that asked, given focus back on return.
  const opener = useRef<HTMLElement | null>(null)
  const returning = useRef(false)
  const show = useCallback((revision: number) => {
    if (!address) return
    const ticket = ++serial.current
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setState({ revision, reading: true })
    Promise.all([imageAsOf(address, revision), historyAsOf(address, revision)]).then(([{ image, values }, history]) => {
      if (serial.current !== ticket) return
      const applied = withStoredValues(image, values, address.profile)
      setState({ revision, drawn: { image: applied.image, compiled: image, errors: applied.errors, history } })
    }, (error: Error) => { if (serial.current === ticket) setState({ revision, error: error.message }) })
  }, [address])
  const back = useCallback(() => {
    serial.current++
    returning.current = true
    setState(undefined)
  }, [])
  // After now is drawn again - the banner gone, and with it the inert it gave the app first (an inert element takes no
  // focus) - focus goes back to the control that opened the redraw, or the same control drawn anew.
  useLayoutEffect(() => {
    if (state || !returning.current) return
    returning.current = false
    const element = opener.current
    opener.current = null
    const key = element?.dataset.historyFocus
    const target = element?.isConnected ? element
      : key ? [...document.querySelectorAll<HTMLElement>('[data-history-focus]')].find(e => e.dataset.historyFocus === key) : undefined
    target?.focus()
  }, [state])
  return { state, show, back }
}

// The image drawn as of a revision, with the redraw banner as now has it: the platform's cas.redraw capsules and their
// words, which an image from before them lacks (src/dialog.tsx draws it, src/dialog-screens.tsx is its screen).
export function withBanner(then: AppImage, now: AppImage | undefined): AppImage {
  if (!now) return then
  const ours = (id: string) => id === 'cas.redraw' || id.startsWith('cas.redraw.')
  const capsules = { ...then.capsules }
  for (const [id, capsule] of Object.entries(now.capsules)) if (ours(id)) capsules[id] = capsule
  const keys = new Set(Object.entries(capsules).filter(([id]) => ours(id)).flatMap(([, capsule]) => {
    const words = capsule.text as { title_key?: unknown; help_key?: unknown } | undefined
    const body = (capsule.declaration.content?.props as { body_key?: unknown } | undefined)?.body_key
    return [words?.title_key, words?.help_key, body].filter((key): key is string => typeof key === 'string')
  }))
  const text = Object.fromEntries(Object.entries(then.text).map(([locale, table]) => [locale, { ...table,
    ...Object.fromEntries([...keys].filter(key => now.text[locale]?.[key]).map(key => [key, now.text[locale][key]])) }]))
  return { ...then, capsules, text }
}
