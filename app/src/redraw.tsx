// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 24d (REQ-0045): redraw how the app looked right after a saved revision. A History entry's "How it looked…" asks
// the store for the image as of that revision and the values the profile resolved with then (src/store.ts imageAsOf);
// the app draws them in place of now, in the same place and at the same size, so the box map (window.capsuleBoxes) reads
// what a capture taken then read. The redraw is read-only: everything the app draws beside the banner is inert, so
// nothing in it takes focus, a click or a key, and nothing is saved from it. The banner names the revision, with "Back to
// now" (or Escape) to return; focus goes back to the control that opened it. What the store can't give refuses the redraw, its reason shown
// on that entry, and now stays drawn.
import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppImage } from './image'
import { historyAsOf, imageAsOf, withStoredValues, type HistoryEntry, type StoreAddress, type StoredValueError } from './store'

// The text keys of the redraw's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
export const REDRAW_WORDS = {
  open: ['cas.history.redraw.open', 'How it looked…'],
  label: ['cas.history.redraw.label', 'See how the app looked right after revision {revision}'],
  reading: ['cas.history.redraw.reading', 'Drawing revision {revision}…'],
  refused: ['cas.history.redraw.refused', 'Not redrawn. {reason}'],
  banner: ['cas.history.redraw.banner', 'How the app looked right after revision {revision}. Nothing here can be changed.'],
  back: ['cas.history.redraw.now', 'Back to now'],
} satisfies Record<string, [string, string]>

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

type Words = (entry: [string, string], values?: Record<string, string | number>) => string
// The banner over the redrawn app: what it shows, and the way back. It is fixed in place, so it moves nothing drawn. While
// it shows, every other element the app draws beside it (its siblings, however many the app adds meanwhile) is inert;
// the app gets no wrapper of its own, so nothing outside a capsule is drawn (the screen check's rule).
export function RedrawBanner({ revision, words, back }: { revision: number; words: Words; back: () => void }) {
  const banner = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const host = banner.current?.parentElement
    if (!host) return
    const made = new Set<Element>()
    const mark = () => { for (const child of host.children) if (child !== banner.current && !child.hasAttribute('inert')) { child.setAttribute('inert', ''); made.add(child) } }
    mark()
    const watch = new MutationObserver(mark)
    watch.observe(host, { childList: true })
    button.current?.focus()
    return () => { watch.disconnect(); for (const child of made) child.removeAttribute('inert') }
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); back() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [back])
  return <div ref={banner} className="redraw-banner" role="region" aria-label={words(REDRAW_WORDS.banner, { revision })}>
    <p className="redraw-banner-text" role="status">{words(REDRAW_WORDS.banner, { revision })}</p>
    <button ref={button} type="button" className="reset-link redraw-back" onClick={back}>{words(REDRAW_WORDS.back)}</button>
  </div>
}

// Words from an image's text table for a locale, filled in, or the English when the image lacks the key.
export const imageWords = (image: AppImage | undefined, locale: string): Words => ([key, english], values = {}) =>
  (image?.text[locale]?.[key]?.text ?? english).replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)
