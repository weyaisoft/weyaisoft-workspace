// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0013 ARC-0021 IMP-0011 IMP-0025
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import { useFileEffects, type FileEffects } from './file-effects'
import { CALLS, useWebEffects, type WebEffects } from './web-effects'
import { isAgentEffect, useAgentEffects } from './agent-effects'
import { placement, setting, type AppImage, worldLimit } from './image'
import type { SignalControls } from './signals'
import type { StoreAddress } from './store'
import { said as catalogue } from './words'

// Carries out what a live machine run asks the app to do, through its action's fixed handler (goal 13, decision
// effect_handlers_in_cas). navigate shows the page the capsule is, or else focuses the capsule; notice shows its message's
// text in the app's notice area, to whoever is using the app, since CAS runs for one person; request needs an approval
// this app has no screen for yet, so it says so and runs nothing, as does a handler the app doesn't know. change reads or
// changes the world's own declarations, which only the agent tool runs (core 29, BRN-0152), so it says so and runs nothing,
// except an Agent's loop's turn effects (core 38, REQ-0014), which src/agent-effects.ts carries out.
// signals takes reset_signals, after which the capsule's signals take new baselines at their next observation, and
// retokenise, which works its token out again then (goal 15, decision capsule_signals).
// A navigate, notice or signals effect given no usable value (a secret, or one the runtime doesn't know) says so rather
// than guessing, as does a signals effect naming a capsule the image hasn't got.
// Dismissing a notice hands focus to the next notice's Dismiss, else the previous one's, else the app root.
// BRN-0139: a notice takes the attention.level of the capsule the run was about: urgent shows first, framed in the loss
// colour and announced at once (role alert); normal shows as before (role status, announced when the reader is free);
// quiet is listed muted, below the rest, and never announced. Same level, capsule id order; same capsule, oldest first.
// files opens a file the person picks and keeps a file save waiting for their approval of its preview, in the store at
// address when there is one (goal 28e, src/file-effects.tsx); save is the one the cas.file_save dialog shows while any
// waits (issue 752), and requestsChanged is told when one settles.
// The page a capsule sits in: the first of the pages up its placement (its target's parent, else its home).
function pageOf(image: AppImage, pages: readonly string[], id: string): string | undefined {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at && !seen.has(at) && Object.hasOwn(image.capsules, at);) {
    if (pages.includes(at)) return at
    seen.add(at)
    let parent: string | undefined
    try { parent = placement(image.capsules[at])?.parent } catch { parent = image.capsules[at].home?.capsule }
    at = parent
  }
  return undefined
}
// REQ-0013: request takes an outside call (call_web, call_web_with_secret): it waits as the profile's request for the
// cas.web_call dialog's approval, and its answer or failure goes back to the run's step (src/web-effects.tsx); call is
// that dialog's screen while one waits. Any other request action still has no screen, so it says so.
// The notices, the save and the call, with how many saves and calls wait for approval and how many saves for a place, for
// a requests capsule (issue #659).
export interface Handled { notices: ReactNode; save: FileEffects['save']; call: WebEffects['call']; waiting: number; approved: number }
export function useEffectHandlers(runtime: BarRuntime | undefined, image: AppImage, locale: string, pages: string[],
  choosePage: (page: string) => void, elements: Map<string, HTMLElement>, root?: string,
  signals?: SignalControls, address?: StoreAddress, requestsChanged?: () => void): Handled {
  const [notices, setNotices] = useState<Notice[]>([])
  const [focus, setFocus] = useState<{ id: string; key: number }>()
  const keys = useRef(0)
  const now = useRef({ image, locale, pages, choosePage, signals })
  now.current = { image, locale, pages, choosePage, signals }
  const word = (key: string) => now.current.image.text[now.current.locale]?.[key]?.text ?? key
  const said = (text: string, capsule = '') => setNotices(previous => [...previous,
    { key: ++keys.current, text, capsule, level: levelOf(now.current.image, capsule) }])
  const files = useFileEffects(runtime, address, key => now.current.image.text[now.current.locale]?.[key]?.text ?? catalogue(key), text => said(text), requestsChanged,
    id => worldLimit(now.current.image, id))
  const filesNow = useRef(files)
  filesNow.current = files
  // REQ-0014: a session grant's notice stays until the person dismisses it, which ends the grant.
  const standing = (text: string, revoke: () => void) => setNotices(previous => [...previous,
    { key: ++keys.current, text, capsule: '', level: 'normal', closed: revoke }])
  const web = useWebEffects(runtime, address, image, key => now.current.image.text[now.current.locale]?.[key]?.text ?? catalogue(key), text => said(text), requestsChanged,
    standing)
  const webNow = useRef(web)
  webNow.current = web
  // REQ-0014: an Agent's loop takes its turn effects (agent_prompt, agent_reply) here (src/agent-effects.ts).
  const agent = useAgentEffects(runtime, address, image, text => said(text))
  const agentNow = useRef(agent)
  agentNow.current = agent
  useEffect(() => runtime?.onEffect?.((effect: HandedEffect) => {
    const notice = (text: string) => said(text, effect.capsule)
    const known = (port: string) => { const given = effect.ports[port]; return given?.state === 'known' && typeof given.value === 'string' ? given.value : undefined }
    const target = known('capsule'), message = known('message')
    if (effect.handler === 'navigate') {
      if (target === undefined) notice(`${word('cas.effect.no_value')} ${effect.action}`)
      else if (now.current.pages.includes(target)) now.current.choosePage(target)
      else {
        // BRN-0135: a capsule on another page brings its page up first, so a command's focus reaches it.
        const page = pageOf(now.current.image, now.current.pages, target)
        if (page !== undefined) now.current.choosePage(page)
        setFocus({ id: target, key: ++keys.current })
      }
    } else if (effect.handler === 'notice') notice(message === undefined ? `${word('cas.effect.no_value')} ${effect.action}` : word(message))
    else if (effect.handler === 'request' && CALLS.includes(effect.action)) webNow.current.take(effect)
    else if (effect.handler === 'request') notice(`${word('cas.effect.awaits_approval')} ${effect.action}`)
    else if (isAgentEffect(effect)) agentNow.current.take(effect)
    else if (effect.handler === 'change') notice(`${word('cas.effect.agent_only')} ${effect.action}`)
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
  const ordered = [...notices].sort(byAttention)
  const close = (key: number) => {
    const order = ordered.map(notice => notice.key), at = order.indexOf(key)
    const next = order[at + 1] ?? order[at - 1]
    if (next !== undefined) buttons.current.get(next)?.focus()
    else if (root) elements.get(root)?.focus()
    ordered.find(notice => notice.key === key)?.closed?.()
    setNotices(previous => previous.filter(notice => notice.key !== key))
  }
  const row = ({ key, text, level }: Notice) => <>
    {level !== 'normal' && <span className="effect-notice-level">{word(`cas.alert.level.${level}`)}</span>}
    <span className="effect-notice-text">{text}</span>
    <button type="button" className="effect-notice-dismiss" aria-label={dismiss} title={dismiss}
      ref={element => { if (element) buttons.current.set(key, element); else buttons.current.delete(key) }}
      onClick={() => close(key)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button>
  </>
  const loud = ordered.filter(notice => notice.level !== 'quiet'), quiet = ordered.filter(notice => notice.level === 'quiet')
  const shown = notices.length ? <>
    {loud.map(notice => <p key={notice.key} role={notice.level === 'urgent' ? 'alert' : 'status'}
      className={`live-status effect-notice effect-notice-${notice.level}`} data-attention={notice.level}>{row(notice)}</p>)}
    {quiet.length > 0 && <ul className="effect-notice-quiet-list" aria-label={word('cas.alert.quiet_list')}>
      {quiet.map(notice => <li key={notice.key} className="effect-notice effect-notice-quiet" data-attention="quiet">{row(notice)}</li>)}
    </ul>}
  </> : undefined
  return { notices: shown, save: files.save, call: web.call, waiting: files.waiting + web.waiting, approved: files.approved }
}

// BRN-0139: how strongly a notice asks for attention, from the attention.level of the capsule it is about; a notice
// about no capsule, or a capsule the image hasn't got, is normal.
export type Attention = 'quiet' | 'normal' | 'urgent'
// closed: what dismissing it also does (REQ-0014: a session grant's notice ends the grant).
interface Notice { key: number; text: string; capsule: string; level: Attention; closed?: () => void }
const RANK: Record<Attention, number> = { urgent: 0, normal: 1, quiet: 2 }
export function levelOf(image: AppImage, capsule: string): Attention {
  const found = capsule && Object.hasOwn(image.capsules, capsule) ? setting(image.capsules[capsule], 'attention.level') : undefined
  return found === 'quiet' || found === 'urgent' ? found : 'normal'
}
// Urgent first, then normal, then quiet; at the same level, capsule id order; from the same capsule, oldest first.
export function byAttention(a: { key: number; capsule: string; level: Attention }, b: typeof a): number {
  return RANK[a.level] - RANK[b.level] || (a.capsule < b.capsule ? -1 : a.capsule > b.capsule ? 1 : 0) || a.key - b.key
}
