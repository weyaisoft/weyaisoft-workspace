// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021
// Goal 23 (REQ-0035, decision map_layers): the app map's Locate shows a capsule in the shell. It refuses, with the
// reason, a capsule that is hidden (saying whether Restore can bring it back) or lives in a hidden one (naming it), and one the shell has no place for (no page holds it and
// nothing it lives in is drawn). Otherwise it shows the page that holds it, then, after that redraw, scrolls to and
// focuses the capsule, or, when the capsule itself isn't drawn there (a folded capsule, a closed tab, a form with no
// body), the nearest capsule it lives in that is, and says so in a notice; dismissing it focuses that capsule again.
// The Dismiss is a focus stop (keys.ts), so the keyboard reaches it. Nothing is saved.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { fillWords } from './app-map'
import { setting, text, type AppImage } from './image'
import { isFinal, SHOWN } from './shown'

const drawn = (element: HTMLElement | undefined): element is HTMLElement => !!element?.isConnected && element.getClientRects().length > 0

export function useLocate(image: AppImage, locale: string, pages: readonly string[], choosePage: (page: string) => void,
  elements: Map<string, HTMLElement>, root: string): { locate: (id: string) => string | undefined; notice: ReactNode } {
  const now = useRef({ image, locale, pages, choosePage })
  now.current = { image, locale, pages, choosePage }
  const word = (key: string, gaps: Record<string, string> = {}) => {
    let words = key
    try { words = text(now.current.image, now.current.locale, key) } catch { /* An image built before goal 23's words. */ }
    return fillWords(words, gaps)
  }
  const title = (id: string) => {
    try { return text(now.current.image, now.current.locale, now.current.image.capsules[id].text.title_key) } catch { return id }
  }
  // The capsule, then each capsule it lives in by home, while the image holds them.
  const chain = (id: string) => {
    const capsules = now.current.image.capsules, found: string[] = []
    for (let at: string | undefined = id; at !== undefined && Object.hasOwn(capsules, at) && !found.includes(at); at = capsules[at].home?.capsule)
      found.push(at)
    return found
  }
  const [target, setTarget] = useState<{ id: string; key: number }>()
  const [notice, setNotice] = useState<{ words: string; at?: string }>()
  const keys = useRef(0)
  const locate = useCallback((id: string) => {
    const { image: current, pages: shown, choosePage: choose } = now.current
    if (!Object.hasOwn(current.capsules, id)) return word('cas.map.locate_undrawn')
    const lives = chain(id)
    if (setting(current.capsules[id], SHOWN) === false)
      return word(isFinal(current, current.capsules[id]) ? 'cas.map.locate_final' : 'cas.map.locate_hidden')
    const hidden = lives.find(at => setting(current.capsules[at], SHOWN) === false)
    if (hidden !== undefined) return word('cas.map.locate_inside_hidden', { place: title(hidden) })
    const page = lives.find(at => shown.includes(at))
    if (page === undefined && !lives.some(at => drawn(elements.get(at)))) return word('cas.map.locate_undrawn')
    if (page !== undefined) choose(page)
    setNotice(undefined)
    setTarget({ id, key: ++keys.current })
    return undefined
  // word, title and chain read only now.current and elements, which keep their identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements])
  // After the page's redraw, so the capsule is focused where it is now drawn.
  useEffect(() => {
    if (!target) return
    const at = chain(target.id).find(each => drawn(elements.get(each)))
    if (at === undefined) return setNotice({ words: word('cas.map.locate_undrawn') })
    const element = elements.get(at)!
    element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    element.focus()
    if (at !== target.id) setNotice({ words: word('cas.map.located_in', { capsule: title(target.id), place: title(at) }), at })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, elements])
  const dismiss = word('cas.effect.dismiss')
  return { locate, notice: notice === undefined ? undefined
    : <p role="status" className="live-status effect-notice" data-locate-notice="">{notice.words}
      <button type="button" className="effect-notice-dismiss" data-focus-stop="" aria-label={dismiss} title={dismiss}
        onClick={() => { setNotice(undefined); elements.get(notice.at ?? root)?.focus() }}>×</button></p> }
}
