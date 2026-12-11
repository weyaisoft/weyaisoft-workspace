// trace: REQ-0030
// Issue #659: the requests capsule draws what waits for the person in the app that is open: how many file saves wait
// (src/file-effects.tsx) and each notice the app gave (src/effect-handlers.tsx). A save is approved, denied and given its
// place in the platform's cas.file_save dialog (issue 752), which shows while one waits; this capsule counts them. The
// engine hands them over (RequestsView); the capsule only lays them out. In full it draws them in place. As an icon (in a
// tool rail) it is a button with its mark and how many saves wait, which opens the list in a panel from the right. The
// notices show as small notes at the foot of the screen, each with its own Dismiss.
import { useState, type ReactNode } from 'react'
import { glyphFor } from './forms'
import type { RendererView } from './renderers'
import { said } from './words'

export interface RequestsView {
  // How many saves wait for approval and how many wait for a place.
  waiting: number
  approved: number
  // The app's notices, each with its Dismiss.
  notices?: ReactNode
}

// Its words are keys: the image's, else the shipped catalogue's (src/words.ts; BRN-0124: no words in app code).
const WORDS = { waiting: 'cas.requests.waiting', approved: 'cas.requests.approved', none: 'cas.requests.none',
  about: 'cas.requests.about', close: 'cas.requests.close', open: 'cas.requests.open' } as const
const say = (view: RendererView, key: string) => { try { return view.word(key) } catch { return said(key) } }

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
      {!counts && <p className="requests-none">{say(view, WORDS.none)}</p>}
      <p className="requests-about">{say(view, WORDS.about)}</p>
    </div>
  </>
}

export function Requests({ view }: { view: RendererView }) {
  const requests = view.requests ?? { waiting: 0, approved: 0 }
  const [panel, setPanel] = useState({ open: false })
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
