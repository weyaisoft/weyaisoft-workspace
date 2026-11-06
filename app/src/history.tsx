// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Ticket 2759: the history renderer. It draws the store's content history, not the image or a host: the newest saved
// change sets (at most HISTORY_LIMIT), newest first, read through the store's history procedure (src/store.ts), each as
// one row with its revision, its saved time (24-hour, Europe/London), its maker, its intent and how many entries of
// each kind it held. The store never sends a change set's text. It reads again whenever the store's world revision
// moves, so a save shows at the top. Without a store it says the store's reason (cas.setting.no_store), and a failed
// read says why.
import { useContext, useEffect, useState } from 'react'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { HISTORY_COUNTS, loadHistory, type HistoryEntry } from './store'

// The page shows this many of the newest entries; older ones stay in the store for the rollback slice.
export const HISTORY_LIMIT = 100

const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
// A saved time as the page shows it: day, month, year and 24-hour time in Europe/London, e.g. "6 Nov 2026, 14:03".
export const savedTime = (ms: number) => TIME.format(ms)

// The text keys of the page's words (packages/cas/frame/text.en-GB.json), and the English an image without them shows.
const WORDS = {
  revision: ['cas.history.revision', 'Revision {revision}'], none: ['cas.history.none', 'Nothing has been saved yet.'],
  loading: ['cas.history.loading', 'Reading the history…'], failed: ['cas.history.failed', 'The history could not be read: {reason}'],
  no_store: ['cas.setting.no_store', 'Read-only without a store'], no_counts: ['cas.history.count.none', 'No entries'],
} satisfies Record<string, [string, string]>
const COUNT_WORDS: Record<typeof HISTORY_COUNTS[number], string> = { put: 'Capsules put', delete: 'Capsules deleted',
  set: 'Values set', reset: 'Values reset', text: 'Text keys', state: 'State', themes: 'Themes', catalogues: 'Catalogue steps', types: 'Types' }
// Who made a set: a person by their id, anyone else with their kind.
const MAKER_WORDS: Record<string, string> = { person: '{id}', agent: '{id} (agent)', system: '{id} (system)', package: '{id} (package)' }

type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)

export interface HistoryRow { revision: number; label: string; saved: string; iso: string; maker: string; intent: string; counts: string }
// Each entry as one row's words, in the order given (the store's, newest first). A set with no intent shows its name.
export function historyRows(entries: readonly HistoryEntry[], word: Word): HistoryRow[] {
  return entries.map(entry => {
    const { kind, id } = entry.made_by
    const maker = fill(said(word, [`cas.history.maker.${kind}`, MAKER_WORDS[kind] ?? `{id} (${kind})`]), { id })
    const counts = HISTORY_COUNTS.filter(count => entry.counts[count] > 0)
      .map(count => `${said(word, [`cas.history.count.${count}`, COUNT_WORDS[count]])}: ${entry.counts[count]}`)
    return { revision: entry.revision, label: fill(said(word, WORDS.revision), { revision: entry.revision }),
      saved: savedTime(entry.saved_ms), iso: new Date(entry.saved_ms).toISOString(), maker, intent: entry.intent || entry.name,
      counts: counts.length ? counts.join(', ') : said(word, WORDS.no_counts) }
  })
}

export function History({ view }: { view: RendererView }) {
  const store = useContext(SettingEditContext).store
  const [read, setRead] = useState<{ at: string; entries?: HistoryEntry[]; error?: string }>()
  const at = store && JSON.stringify([store.address.store, store.address.db, store.address.profile, store.revision])
  useEffect(() => {
    if (!store || !at) return
    let live = true
    loadHistory(store.address, HISTORY_LIMIT).then(entries => { if (live) setRead({ at, entries }) },
      (error: Error) => { if (live) setRead({ at, error: error.message }) })
    return () => { live = false }
  }, [at])
  if (!store) return <p className="history-note">{said(view.word, WORDS.no_store)}</p>
  // The last read stays drawn while the next one is on its way, so a save doesn't blank the list.
  if (!read) return <p className="history-note" role="status">{said(view.word, WORDS.loading)}</p>
  if (read.error !== undefined) return <p className="history-note" role="alert">{fill(said(view.word, WORDS.failed), { reason: read.error })}</p>
  const rows = historyRows(read.entries!, view.word)
  if (!rows.length) return <p className="history-note">{said(view.word, WORDS.none)}</p>
  return <ol className="history-list" aria-label={view.title}>
    {rows.map(row => <li key={row.revision} className="history-entry" data-revision={row.revision}>
      <span className="history-revision">{row.label}</span>
      <time className="history-saved" dateTime={row.iso}>{row.saved}</time>
      <span className="history-maker">{row.maker}</span>
      <span className="history-intent">{row.intent}</span>
      <span className="history-counts">{row.counts}</span>
    </li>)}
  </ol>
}
