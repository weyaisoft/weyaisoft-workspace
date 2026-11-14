// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0013 ARC-0021 IMP-0011 IMP-0025
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import { useFileEffects } from './file-effects'
import type { AppImage } from './image'
import type { SignalControls } from './signals'
import type { StoreAddress } from './store'

// Carries out what a live machine run asks the app to do, through its action's fixed handler (goal 13, decision
// effect_handlers_in_cas). navigate shows the page the capsule is, or else focuses the capsule; notice shows its message's
// text in the app's notice area, to whoever is using the app, since CAS runs for one person; request needs an approval
// this app has no screen for yet, so it says so and runs nothing, as does a handler the app doesn't know.
// signals takes reset_signals, after which the capsule's signals take new baselines at their next observation, and
// retokenise, which works its token out again then (goal 15, decision capsule_signals).
// A navigate, notice or signals effect given no usable value (a secret, or one the runtime doesn't know) says so rather
// than guessing, as does a signals effect naming a capsule the image hasn't got.
// Dismissing a notice hands focus to the next notice's Dismiss, else the previous one's, else the app root.
// files opens a file the person picks and keeps a file save waiting for their approval of its preview, in the store at
// address when there is one (goal 28e, src/file-effects.tsx); the saves waiting show above the notices, and
// requestsChanged is told when one settles.
// The saves and notices, together as the app root draws them (all), and apart for a requests capsule (issue #659).
export interface Handled { all: ReactNode; saves: ReactNode[]; waiting: number; approved: number; notices: ReactNode }
export function useEffectHandlers(runtime: BarRuntime | undefined, image: AppImage, locale: string, pages: string[],
  choosePage: (page: string) => void, elements: Map<string, HTMLElement>, root?: string,
  signals?: SignalControls, address?: StoreAddress, requestsChanged?: () => void): Handled {
  const [notices, setNotices] = useState<{ key: number; text: string }[]>([])
  const [focus, setFocus] = useState<{ id: string; key: number }>()
  const keys = useRef(0)
  const now = useRef({ image, locale, pages, choosePage, signals })
  now.current = { image, locale, pages, choosePage, signals }
  const word = (key: string) => now.current.image.text[now.current.locale]?.[key]?.text ?? key
  const said = (text: string) => setNotices(previous => [...previous, { key: ++keys.current, text }])
  const files = useFileEffects(runtime, address, (key, fallback) => now.current.image.text[now.current.locale]?.[key]?.text ?? fallback, said, requestsChanged)
  const filesNow = useRef(files)
  filesNow.current = files
  useEffect(() => runtime?.onEffect?.((effect: HandedEffect) => {
    const notice = said
    const known = (port: string) => { const given = effect.ports[port]; return given?.state === 'known' && typeof given.value === 'string' ? given.value : undefined }
    const target = known('capsule'), message = known('message')
    if (effect.handler === 'navigate') {
      if (target === undefined) notice(`${word('cas.effect.no_value')} ${effect.action}`)
      else if (now.current.pages.includes(target)) now.current.choosePage(target)
      else setFocus({ id: target, key: ++keys.current })
    } else if (effect.handler === 'notice') notice(message === undefined ? `${word('cas.effect.no_value')} ${effect.action}` : word(message))
    else if (effect.handler === 'request') notice(`${word('cas.effect.awaits_approval')} ${effect.action}`)
    else if (effect.handler === 'files') filesNow.current.take(effect)
    else if (effect.handler === 'signals' && (effect.action === 'reset_signals' || effect.action === 'retokenise') && now.current.signals) {
      if (target === undefined || !Object.hasOwn(now.current.image.capsules, target)) notice(`${word('cas.effect.no_value')} ${effect.action}`)
      else if (effect.action === 'reset_signals') now.current.signals.reset(target)
      else now.current.signals.retokenise(target)
    } else notice(`${word('cas.effect.cannot_run')} ${effect.action}`)
  }), [runtime?.onEffect])
  // After the run's redraw, so a capsule that moved (a pop-out) is focused where it is now drawn.
  useEffect(() => { if (focus) elements.get(focus.id)?.focus() }, [focus, elements])
  const dismiss = word('cas.effect.dismiss')
  const buttons = useRef(new Map<number, HTMLButtonElement>())
  const close = (key: number) => {
    const order = notices.map(notice => notice.key), at = order.indexOf(key)
    const next = order[at + 1] ?? order[at - 1]
    if (next !== undefined) buttons.current.get(next)?.focus()
    else if (root) elements.get(root)?.focus()
    setNotices(previous => previous.filter(notice => notice.key !== key))
  }
  const shown = notices.length ? notices.map(({ key, text }) =>
    <p key={key} role="status" className="live-status effect-notice">{text}
      <button type="button" className="effect-notice-dismiss" aria-label={dismiss} title={dismiss}
        ref={element => { if (element) buttons.current.set(key, element); else buttons.current.delete(key) }}
        onClick={() => close(key)}>×</button>
    </p>) : undefined
  return { all: files.panel || shown ? <>{files.panel}{shown}</> : undefined, saves: files.saves, waiting: files.waiting,
    approved: files.approved, notices: shown }
}
