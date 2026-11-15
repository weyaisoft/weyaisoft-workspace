// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Ticket 2759: the history renderer. It draws the store's content history, not the image or a host: the newest saved
// change sets (at most HISTORY_LIMIT), newest first, read through the store's history procedure (src/store.ts), each as
// one row with its revision, its saved time (24-hour, Europe/London), its maker, its intent and how many entries of
// each kind it held. The store never sends a change set's text. It reads again whenever the store's world revision
// moves, so a save shows at the top. Without a store it says the store's reason (cas.setting.no_store), and a failed
// read says why.
// Ticket 2782: each of the person's own entries that holds only setting values set and reset has an Undo button. Pressing
// it asks the store to undo that entry (src/store.ts undoChangeSet); the undo is a new entry at the top, and a refusal
// shows its reason on that row. Others' entries, and entries holding anything else, have none. Before asking the store, it
// reads the values as of the revision before the entry and as of it, and refuses an undo that would newly hide a capsule
// Hide can't (protected, or lifecycle.removable resolving false) with Hide's reason (src/rollback.tsx undoHideRefusal); a
// failed read refuses it with the read's reason, and drawn without an image to check against it offers no Undo, so
// nothing is undone unchecked.
// Goal 7 (REQ-0046): every entry has a "Roll back to here…" control that opens the rollback panel under it
// (src/rollback.tsx), and after the last entry "Roll back to before revision <last>…" opens it as of the revision before,
// so the oldest change listed can be rolled back too. What the page has read, the open panel and where focus was are kept with the image view
// (HistoryContext), so a store update keeps them, and focus goes back where it was, even where it draws a part anew.
// Goal 24b (REQ-0045): above the list, "Compare two times" lists what changed between two times, field by field
// (src/history-diff.tsx); its times start at the oldest and newest saves listed.
// Goal 24d (REQ-0045): each entry has "How it looked…", which redraws the app as it stood right after that revision, in
// place and read-only (src/redraw.tsx); while it is read the entry says so, and a refusal shows its reason on the entry.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { HISTORY_COUNTS, HISTORY_LIMIT, loadHistory, settingValuesAsOf, undoChangeSet, type HistoryEntry } from './store'
import { ROLLBACK_WORDS, RollbackPanel, undoHideRefusal, type RollbackState } from './rollback'
import { CompareTimes, type CompareState } from './history-diff'
import { WhereWasIt, type WhereState } from './live-history'
import { REDRAW_WORDS, RedrawContext } from './redraw'

export { HISTORY_LIMIT }

const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
// A saved time as the page shows it: day, month, year and 24-hour time in Europe/London, e.g. "6 Nov 2026, 14:03".
export const savedTime = (ms: number) => TIME.format(ms)

// The text keys of the page's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
const WORDS = {
  revision: ['cas.history.revision', 'Revision {revision}'], none: ['cas.history.none', 'Nothing has been saved yet.'],
  loading: ['cas.history.loading', 'Reading the history…'], failed: ['cas.history.failed', 'The history could not be read: {reason}'],
  no_store: ['cas.setting.no_store', 'Read-only without a store'], no_counts: ['cas.history.count.none', 'No entries'],
  undo: ['cas.history.undo', 'Undo'], undo_label: ['cas.history.undo.label', 'Undo revision {revision}'],
  refused: ['cas.history.undo.refused', 'Not undone. {reason}'],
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

// Whether an entry offers Undo to the profile: the person's own, holding setting values set or reset and nothing else
// but person state, which the undo leaves as it is (BRN-0135: a command saves the person's suggestion uses with it).
// The store's undo_change_set (crates/capsule-store/src/lib.rs) also undoes capsules and text, which the agent tool uses
// (REQ-0004); History offers it for a person's value saves only. The store checks again when it is pressed.
export const offersUndo = (entry: HistoryEntry, profile: string) => entry.made_by.kind === 'person' && entry.made_by.id === profile &&
  entry.counts.set + entry.counts.reset > 0
  && HISTORY_COUNTS.every(count => count === 'set' || count === 'reset' || count === 'state' || entry.counts[count] === 0)

// A History capsule's state that outlives a redraw: its last read, its rollback panel, and the element that had focus (by its
// data-history-focus key), with whether focus should move there now.
interface HistoryState extends RollbackState { read?: { at: string; entries?: HistoryEntry[]; error?: string }; compare?: CompareState
  where?: WhereState }
interface HistoryFocus { current?: string; move?: boolean }
export interface HistoryMemory {
  states: ReadonlyMap<string, HistoryState>
  update: (capsule: string, patch: (state: HistoryState) => Partial<HistoryState>) => void
  focus: Map<string, HistoryFocus>
}
const EMPTY: HistoryState = { off: new Set() }
export function useHistoryMemory(): HistoryMemory {
  const [states, setStates] = useState<ReadonlyMap<string, HistoryState>>(new Map())
  const focus = useRef(new Map<string, HistoryFocus>())
  return useMemo(() => ({ states, focus: focus.current, update: (capsule, patch) => setStates(previous => {
    const state = previous.get(capsule) ?? EMPTY
    return new Map(previous).set(capsule, { ...state, ...patch(state) })
  }) }), [states])
}
export const HistoryContext = createContext<HistoryMemory | undefined>(undefined)

export function History({ view }: { view: RendererView }) {
  const store = useContext(SettingEditContext).store
  const redraw = useContext(RedrawContext), redrawn = redraw?.state
  // Drawn outside an image view, the page keeps its own.
  const own = useHistoryMemory(), memory = useContext(HistoryContext) ?? own
  const capsule = view.part('list')['data-part-of'], state = memory.states.get(capsule) ?? EMPTY
  const update = (patch: (state: HistoryState) => Partial<HistoryState>) => memory.update(capsule, patch)
  const focus = memory.focus.get(capsule) ?? memory.focus.set(capsule, {}).get(capsule)!
  const read = state.read, setRead = (next: HistoryState['read']) => update(() => ({ read: next }))
  const list = useRef<HTMLDivElement>(null), prefix = useId()
  // Each pressed row's undo: on its way, or refused with the reason. The count reads the history again after an undo.
  const [undoing, setUndoing] = useState<ReadonlyMap<number, { error?: string }>>(new Map())
  const [undone, setUndone] = useState(0)
  const at = store && JSON.stringify([store.address.store, store.address.db, store.address.profile, store.revision])
  useEffect(() => {
    if (!store || !at) return
    let live = true
    loadHistory(store.address, HISTORY_LIMIT).then(entries => { if (live) setRead({ at, entries }) },
      (error: Error) => { if (live) setRead({ at, error: error.message }) })
    return () => { live = false }
  }, [at, undone])
  const undo = async (revision: number) => {
    const world = view.world
    if (!store || !world || (undoing.has(revision) && !undoing.get(revision)!.error)) return
    setUndoing(previous => new Map(previous).set(revision, {}))
    try {
      const now = store.values ?? []
      const [before, after] = await Promise.all([settingValuesAsOf(store.address, revision - 1), settingValuesAsOf(store.address, revision)])
      const hidden = undoHideRefusal(world.image, world.locale, view.word, store.address.profile, now, before.values, after.values)
      if (hidden) throw Error(hidden)
      await undoChangeSet(store.address, revision)
    } catch (error) {
      setUndoing(previous => new Map(previous).set(revision, { error: (error as Error).message }))
      return
    }
    setUndoing(previous => { const next = new Map(previous); next.delete(revision); return next })
    // The shell reads the store again, so the values put back show (a failed read says so where the shell shows it);
    // the history reads again either way.
    await store.refresh?.().catch(() => undefined)
    setUndone(n => n + 1)
  }
  // Focus is tracked by key while it is on the page's own controls, and given back when the page is drawn anew (the element
  // that had it is gone, so focus is on the body) or when opening or closing a panel moves it.
  useLayoutEffect(() => {
    const track = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      focus.current = target && list.current?.contains(target) ? target.dataset.historyFocus : undefined
    }
    // Focus that leaves for nowhere (the person clicked away, say) while its element stays drawn is let go, so a later redraw
    // doesn't pull it back. An element a redraw removes raises focusout while still in the document, so this waits for the
    // redraw to finish: by then that element is gone, and its key is kept for the page drawn anew.
    const leave = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (!target || event.relatedTarget || !list.current?.contains(target)) return
      queueMicrotask(() => {
        const active = document.activeElement
        if (target.isConnected && (!active || active === document.body) && focus.current === target.dataset.historyFocus) focus.current = undefined
      })
    }
    document.addEventListener('focusin', track, true)
    document.addEventListener('focusout', leave, true)
    return () => { document.removeEventListener('focusin', track, true); document.removeEventListener('focusout', leave, true) }
  }, [])
  useLayoutEffect(() => {
    const active = document.activeElement
    if (!focus.current || !(focus.move || !active || active === document.body)) return
    const target = [...list.current?.querySelectorAll<HTMLElement>('[data-history-focus]') ?? []].find(e => e.dataset.historyFocus === focus.current)
    if (target && !target.matches(':disabled')) { focus.move = false; target.focus() }
  })
  const moveTo = (key: string) => { focus.current = key; focus.move = true }
  const toggle = (revision: number) => {
    const opening = state.open !== revision
    update(() => ({ open: opening ? revision : undefined, off: new Set(), refusal: undefined, saving: false, seen: undefined, fresh: undefined }))
    moveTo(opening ? `panel:${revision}` : `rollback:${revision}`)
  }
  const close = (revision: number) => {
    update(() => ({ open: undefined, off: new Set(), refusal: undefined, saving: false, seen: undefined, fresh: undefined }))
    moveTo(`rollback:${revision}`)
  }
  if (!store) return <p className="history-note">{said(view.word, WORDS.no_store)}</p>
  // A redraw lists the entries as they stood right after its revision, read with its image (src/redraw.tsx).
  const past = redrawn?.drawn?.history
  // The last read stays drawn while the next one is on its way, so a save doesn't blank the list.
  if (!past && !read) return <p className="history-note" role="status">{said(view.word, WORDS.loading)}</p>
  if (!past && read!.error !== undefined) return <p className="history-note" role="alert">{fill(said(view.word, WORDS.failed), { reason: read!.error })}</p>
  const entries = past ?? read!.entries!
  const rows = historyRows(entries, view.word)
  // Goal 24e: a live history is kept apart from the saved changes, so Where was it? shows with or without any listed.
  const where = view.world && <WhereWasIt id={`${prefix}-where`} address={store.address} world={view.world} word={view.word}
    state={state.where ?? {}} set={patch => update(previous => ({ where: patch(previous.where ?? {}) }))} />
  if (!rows.length) return <div ref={list} className="history"><p className="history-note">{said(view.word, WORDS.none)}</p>{where}</div>
  const control = (revision: number, words: string, label?: string) => <button type="button" className="reset-link history-rollback"
    data-focus-stop="" data-history-focus={`rollback:${revision}`} aria-label={label} aria-expanded={state.open === revision}
    aria-controls={state.open === revision ? `${prefix}-rollback-${revision}` : undefined} onClick={() => toggle(revision)}>{words}</button>
  const panel = (revision: number) => state.open === revision && view.world && <RollbackPanel revision={revision}
    id={`${prefix}-rollback-${revision}`} store={store} world={view.world} word={view.word} state={state} set={update}
    close={() => close(revision)} saved={() => { close(revision); setUndone(n => n + 1) }} />
  // The revision before the last entry listed: rolling back to it undoes that entry too.
  const last = rows[rows.length - 1].revision
  return <div ref={list} className="history">
  <CompareTimes id={`${prefix}-compare`} address={store.address} world={view.world} word={view.word}
    oldest={entries[entries.length - 1].saved_ms} newest={entries[0].saved_ms} state={state.compare ?? {}}
    set={patch => update(previous => ({ compare: patch(previous.compare ?? {}) }))} />
  {where}
  <ol className="history-list" aria-label={view.title}>
    {rows.map((row, n) => {
      const refusal = undoing.get(row.revision)?.error
      return <li key={row.revision} className="history-entry" data-revision={row.revision}>
        <span className="history-revision">{row.label}</span>
        <time className="history-saved" dateTime={row.iso}>{row.saved}</time>
        <span className="history-maker">{row.maker}</span>
        <span className="history-intent">{row.intent}</span>
        <span className="history-counts">{row.counts}</span>
        {view.world && offersUndo(entries[n], store.address.profile) && <button type="button" className="history-undo" data-focus-stop=""
          aria-label={fill(said(view.word, WORDS.undo_label), { revision: row.revision })}
          aria-busy={undoing.has(row.revision) && refusal === undefined} onClick={() => { void undo(row.revision) }}>
          {said(view.word, WORDS.undo)}</button>}
        {redraw && <button type="button" className="reset-link history-redraw" data-focus-stop="" data-history-focus={`redraw:${row.revision}`}
          aria-label={fill(said(view.word, REDRAW_WORDS.label), { revision: row.revision })}
          aria-busy={redrawn?.revision === row.revision && !!redrawn.reading} onClick={() => redraw.show(row.revision)}>
          {said(view.word, REDRAW_WORDS.open)}</button>}
        {control(row.revision, said(view.word, ROLLBACK_WORDS.open), fill(said(view.word, ROLLBACK_WORDS.label), { revision: row.revision }))}
        {refusal !== undefined && <p className="history-refusal" role="alert">{fill(said(view.word, WORDS.refused), { reason: refusal })}</p>}
        {redrawn?.revision === row.revision && redrawn.reading && <p className="history-note history-redraw-status" role="status">
          {fill(said(view.word, REDRAW_WORDS.reading), { revision: row.revision })}</p>}
        {redrawn?.revision === row.revision && redrawn.error !== undefined && <p className="history-refusal" role="alert">
          {fill(said(view.word, REDRAW_WORDS.refused), { reason: redrawn.error })}</p>}
        {panel(row.revision)}
      </li>
    })}
  </ol>
  <div className="history-before">
    {control(last - 1, fill(said(view.word, ROLLBACK_WORDS.before), { revision: last }))}
    {panel(last - 1)}
  </div></div>
}
