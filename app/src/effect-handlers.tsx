// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import type { AppImage } from './image'

// Carries out what a live machine run asks the app to do, through its action's fixed handler (goal 13, decision
// effect_handlers_in_cas). navigate shows the page the capsule is, or else focuses the capsule; notice shows its message's
// text in the app's notice area, to whoever is using the app, since CAS runs for one person; request needs an approval
// this app has no screen for yet, so it says so and runs nothing, as does a handler the app doesn't know.
export function useEffectHandlers(runtime: BarRuntime | undefined, image: AppImage, locale: string, pages: string[],
  choosePage: (page: string) => void, elements: Map<string, HTMLElement>): ReactNode {
  const [notices, setNotices] = useState<{ key: number; text: string }[]>([])
  const [focus, setFocus] = useState<{ id: string; key: number }>()
  const keys = useRef(0)
  const now = useRef({ image, locale, pages, choosePage })
  now.current = { image, locale, pages, choosePage }
  const word = (key: string) => now.current.image.text[now.current.locale]?.[key]?.text ?? key
  useEffect(() => runtime?.onEffect?.((effect: HandedEffect) => {
    const notice = (text: string) => setNotices(previous => [...previous, { key: ++keys.current, text }])
    const known = (port: string) => { const given = effect.ports[port]; return given?.state === 'known' && typeof given.value === 'string' ? given.value : undefined }
    const target = known('capsule'), message = known('message')
    if (effect.handler === 'navigate' && target !== undefined) {
      if (now.current.pages.includes(target)) now.current.choosePage(target)
      else setFocus({ id: target, key: ++keys.current })
    } else if (effect.handler === 'notice' && message !== undefined) notice(word(message))
    else if (effect.handler === 'request') notice(`${word('cas.effect.awaits_approval')} ${effect.action}`)
    else notice(`${word('cas.effect.cannot_run')} ${effect.action}`)
  }), [runtime?.onEffect])
  // After the run's redraw, so a capsule that moved (a pop-out) is focused where it is now drawn.
  useEffect(() => { if (focus) elements.get(focus.id)?.focus() }, [focus, elements])
  const dismiss = word('cas.effect.dismiss')
  return notices.length ? notices.map(({ key, text }) =>
    <p key={key} role="status" className="live-status effect-notice">{text}
      <button type="button" className="effect-notice-dismiss" aria-label={dismiss} title={dismiss}
        onClick={() => setNotices(previous => previous.filter(notice => notice.key !== key))}>×</button>
    </p>) : undefined
}
