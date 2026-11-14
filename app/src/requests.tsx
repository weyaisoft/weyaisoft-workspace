// trace: REQ-0030
// Issue #659: the requests capsule draws what waits for the person in the app that is open: each file save to approve,
// with its preview and actions (src/file-effects.tsx), and each notice the app gave (src/effect-handlers.tsx). The
// engine hands them over (RequestsView); the capsule only lays them out, so a save is approved and denied as before.
// In full it draws them in place. As an icon (in a tool rail) it is a button with its mark and how many saves wait, which
// opens them in a panel from the right; a new save opens the panel by itself, so its Approve can take the focus. The
// notices show as small notes at the foot of the screen, each with its own Dismiss.
import { useState, type ReactNode } from 'react'
import { glyphFor } from './forms'
import type { RendererView } from './renderers'

export interface RequestsView {
  // The saves, each its preview and actions, waiting first; how many wait for approval and how many wait for a place.
  saves: ReactNode[]
  waiting: number
  approved: number
  // The app's notices, each with its Dismiss.
  notices?: ReactNode
}

const WORDS = { waiting: ['cas.requests.waiting', '{count} waiting'],
  approved: ['cas.requests.approved', '{count} approved'], none: ['cas.requests.none', 'Nothing is waiting for you.'],
  about: ['cas.requests.about', 'File saves and notices from this app appear here. Each waits for you; nothing is saved without your say.'],
  close: ['cas.requests.close', 'Close requests'], open: ['cas.requests.open', 'Open requests'] } as const
const say = (view: RendererView, [key, english]: readonly [string, string]) => { try { return view.word(key) } catch { return english } }

function List({ view, requests, close }: { view: RendererView; requests: RequestsView; close?: () => void }) {
  const counts = [requests.waiting && say(view, WORDS.waiting).replace('{count}', String(requests.waiting)),
    requests.approved && say(view, WORDS.approved).replace('{count}', String(requests.approved))].filter(Boolean).join(', ')
  return <>
    <header className="requests-head" {...view.part('head')}>
      {/* appearance.show_title false keeps the title as the list's name only, as on any capsule. */}
      {view.readSetting('appearance.show_title') !== false && <h2 className="requests-title" {...view.part('title')}>{view.title}</h2>}
      {counts && <span className="requests-count">{counts}</span>}
      {close && <button type="button" className="requests-close" data-focus-stop="" aria-label={say(view, WORDS.close)}
        title={say(view, WORDS.close)} onClick={close}><svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor('close')}</svg></button>}
    </header>
    <div className="requests-body" {...view.part('body')}>
      {requests.saves.length ? requests.saves : <p className="requests-none">{say(view, WORDS.none)}</p>}
      <p className="requests-about">{say(view, WORDS.about)}</p>
    </div>
  </>
}

export function Requests({ view }: { view: RendererView }) {
  const requests = view.requests ?? { saves: [], waiting: 0, approved: 0 }
  const count = requests.saves.length
  // Open while the person keeps it open, and from the moment another save arrives (seen counts the saves last shown).
  const [panel, setPanel] = useState({ open: false, seen: count })
  if (count !== panel.seen) setPanel({ open: count > panel.seen ? true : panel.open && count > 0, seen: count })
  const toasts = requests.notices ? <div className="requests-toasts">{requests.notices}</div> : undefined
  if (view.form !== 'icon') return <><div className="requests-inline"><List view={view} requests={requests} /></div>{toasts}</>
  const close = () => setPanel({ ...panel, open: false })
  const shown = requests.waiting + requests.approved
  return <>
    <button type="button" className="requests-button" data-focus-stop="" aria-expanded={panel.open}
      aria-label={`${say(view, WORDS.open)}${shown ? ` (${shown})` : ''}`} title={view.title}
      onClick={() => setPanel({ ...panel, open: !panel.open })} {...view.part('icon')}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor('inbox')}</svg>
      {shown > 0 && <span className="capsule-count-badge" {...view.part('count_badge')}>{shown}</span>}
    </button>
    {panel.open && <section className="requests-panel" aria-label={view.title} {...view.part('frame')}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }}>
      <List view={view} requests={requests} close={close} />
    </section>}
    {toasts}
  </>
}
