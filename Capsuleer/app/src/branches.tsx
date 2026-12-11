// trace: REQ-0015 TST-0009 BRN-0118 BRN-0162
// REQ-0015: the branches of the world, at the top of History (src/history.tsx), so the Agent's chat, which holds a History,
// shows the agent's branch with Promote and Discard. Each open branch is one row: whose it is, how many changes it holds
// and the revision it began at, then what it changes as a diff against the shared world now (the store's branch_diff:
// capsules made, changed and deleted, stored values, themes, types, the person's own state, lasting values and text), or
// why it can't be promoted as it stands (a conflict names the capsules). What the diff withholds (a step only a CAS release
// makes, someone else's own values, a kind of change it can't show) is said as why, and Promote isn't offered (issue 1056). Show draws the whole app on that branch, as it would look, and the person can work on it there (the app
// saves every change on it); Back to the shared world draws the shared world again. Promote applies the branch to the
// shared world, each change a revision listed below it in History and undoable there; Discard drops it. Both are the
// store's checked operations: a refusal shows its reasons on the row and nothing is written. New branch opens one of the
// person's own and shows it. The list follows the store live (src/live-store.ts, the branches subscription); each row's
// diff is read again when the branch or the shared world changes. Every word comes from the text catalogue.
import { createContext, useContext, useEffect, useState } from 'react'
import { discardBranch, loadBranchDiff, openBranch, promoteBranch, refusalWords, type BranchDiff, type BranchSummary, type StoreAddress } from './store'
import { said as catalogue } from './words'

/** The app's branches: the one drawn (none for the shared world), how to draw another, and the open ones. */
export interface BranchView { shown?: number; show(branch?: number): void; list?: BranchSummary[] }
export const BranchContext = createContext<BranchView | undefined>(undefined)

type Word = (key: string) => string
type Fills = Record<string, string | number>
const saidIn = (word: Word | undefined, key: string, values: Fills = {}) => {
  let words: string
  try { words = word ? word(key) : catalogue(key) } catch { words = catalogue(key) }
  return words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)
}
const MAKERS = new Set(['person', 'agent', 'system', 'package'])
/** A branch's name in words: whose it is and its number. */
export function branchLabel(branch: { id: number; made_by: { kind: string; id: string } }, word?: Word) {
  const { kind, id } = branch.made_by
  const maker = saidIn(word, MAKERS.has(kind) ? `cas.history.maker.${kind}` : 'cas.history.maker.other', { id, kind })
  return saidIn(word, 'cas.branch.label', { maker, id: branch.id })
}
const shortValue = (value: unknown) => { const text = JSON.stringify(value) ?? ''; return text.length > 80 ? `${text.slice(0, 79)}…` : text }
/** Each line of a branch's diff, in words. */
export function diffLines(diff: BranchDiff, word?: Word): string[] {
  const named = (title: string | null, id: string) => title ? saidIn(word, 'cas.branch.diff.named', { title, id }) : id
  return [
    ...diff.capsules.map(c => saidIn(word, `cas.branch.diff.${c.change}`, { capsule: named(c.title, c.id), fields: c.fields.join(', ') })),
    ...diff.values.map(v => saidIn(word, `cas.branch.diff.value.${v.change}`, { setting: v.setting, capsule: named(v.title, v.capsule),
      value: v.secret ? saidIn(word, 'cas.branch.diff.secret') : shortValue(v.value) })),
    ...(diff.themes ?? []).map(t => saidIn(word, `cas.branch.diff.theme.${t.change}`, { theme: named(t.title, t.id) })),
    ...(diff.types ?? []).map(t => saidIn(word, `cas.branch.diff.type.${t.change}`, { type: named(t.title, t.id), version: t.version })),
    ...(diff.state ?? []).map(s => saidIn(word, `cas.branch.diff.state.${s.change}`, { field: s.field, capsule: named(s.title, s.capsule),
      value: s.secret ? saidIn(word, 'cas.branch.diff.secret') : shortValue(s.value) })),
    ...(diff.lasting ?? []).map(l => saidIn(word, `cas.branch.diff.lasting.${l.change}`, { variable: named(l.title, l.variable),
      whose: saidIn(word, l.scope === 'world' ? 'cas.branch.diff.lasting.world' : 'cas.branch.diff.lasting.person'),
      value: l.secret ? saidIn(word, 'cas.branch.diff.secret') : shortValue(l.value) })),
    ...diff.text.map(t => saidIn(word, `cas.branch.diff.text.${t.change}`, { key: t.key, value: t.value ?? '' })),
  ]
}
/** What a branch's diff withholds, in words: each is why Promote refuses it. */
export function withheldLines(diff: BranchDiff, word?: Word): string[] {
  return (diff.withheld ?? []).map(w => saidIn(word, w.reason === 'personal' ? 'cas.branch.withheld.personal'
    : w.reason === 'release' && (w.kind === 'catalogues' || w.kind === 'schemas') ? `cas.branch.withheld.${w.kind}` : 'cas.branch.withheld.unknown',
  { n: w.change, kind: w.kind }))
}

interface Read { key: string; diff?: BranchDiff; error?: string }
export function Branches({ address, word, locale, revision, refresh }: { address: StoreAddress; word?: Word; locale: string; revision: number
  refresh?: () => Promise<unknown> }) {
  const view = useContext(BranchContext)
  const list = view?.list
  const [reads, setReads] = useState<ReadonlyMap<number, Read>>(new Map())
  const [busy, setBusy] = useState<ReadonlyMap<number, { error?: string }>>(new Map())
  const [outcome, setOutcome] = useState<string>()
  const [opening, setOpening] = useState<{ error?: string }>()
  const at = JSON.stringify([address.store, address.db, address.profile, revision, locale])
  useEffect(() => {
    if (!list) return
    let live = true
    for (const branch of list) {
      const key = JSON.stringify([at, branch.changes, branch.edited_ms])
      if (reads.get(branch.id)?.key === key) continue
      loadBranchDiff(address, branch.id, locale).then(diff => { if (live) setReads(previous => new Map(previous).set(branch.id, { key, diff })) },
        (error: Error) => { if (live) setReads(previous => new Map(previous).set(branch.id, { key, error: error.message })) })
    }
    return () => { live = false }
  // The reads are keyed by what they read; reads itself only says which are done.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, at])
  if (!view || !list) return null
  const act = async (branch: BranchSummary, action: 'promote' | 'discard') => {
    if (busy.has(branch.id) && !busy.get(branch.id)!.error) return
    // Promote applies what the person was shown: the store refuses a branch that has had more saved on it since.
    const shown = reads.get(branch.id)?.diff, seen = shown?.branch.changes
    if (action === 'promote' && (seen === undefined || (shown?.withheld?.length ?? 0) > 0)) return
    setBusy(previous => new Map(previous).set(branch.id, {}))
    setOutcome(undefined)
    const name = branchLabel(branch, word)
    try {
      if (action === 'promote') {
        const made = await promoteBranch(address, branch.id, seen!)
        setOutcome(saidIn(word, made.length > 1 ? 'cas.branch.promoted.many' : 'cas.branch.promoted.one',
          { branch: name, first: made[0], last: made[made.length - 1] }))
      } else {
        await discardBranch(address, branch.id)
        setOutcome(saidIn(word, 'cas.branch.discarded', { branch: name }))
      }
    } catch (error) {
      setBusy(previous => new Map(previous).set(branch.id, { error: (error as Error).message }))
      return
    }
    setBusy(previous => { const next = new Map(previous); next.delete(branch.id); return next })
    if (view.shown === branch.id) view.show(undefined)
    await refresh?.().catch(() => undefined)
  }
  const fresh = async () => {
    setOpening({})
    try { view.show(await openBranch(address)); setOpening(undefined) } catch (error) { setOpening({ error: (error as Error).message }) }
  }
  return <section className="history-branches" aria-label={saidIn(word, 'cas.branch.title')}>
    <div className="branch-head">
      <span className="branch-title">{saidIn(word, 'cas.branch.title')}</span>
      <button type="button" className="history-undo branch-new" data-focus-stop="" aria-label={saidIn(word, 'cas.branch.new.label')}
        aria-busy={!!opening && opening.error === undefined} onClick={() => { void fresh() }}>{saidIn(word, 'cas.branch.new')}</button>
    </div>
    {opening?.error !== undefined && <p className="history-refusal" role="alert">{saidIn(word, 'cas.branch.failed', { reason: opening.error })}</p>}
    {outcome && <p className="history-note branch-outcome" role="status">{outcome}</p>}
    {!list.length && <p className="history-note">{saidIn(word, 'cas.branch.none')}</p>}
    {list.length > 0 && <ul className="branch-list">
      {list.map(branch => {
        const name = branchLabel(branch, word), read = reads.get(branch.id), state = busy.get(branch.id)
        const shown = view.shown === branch.id, refused = read?.diff?.refused ?? undefined
        const lines = read?.diff ? diffLines(read.diff, word) : [], withheld = read?.diff ? withheldLines(read.diff, word) : []
        return <li key={branch.id} className="branch-entry" data-branch={branch.id} aria-current={shown ? 'true' : undefined}>
          <div className="branch-line">
            <span className="branch-name">{name}</span>
            <span className="history-saved">{saidIn(word, branch.changes === 1 ? 'cas.branch.changes.one' : 'cas.branch.changes.many', { n: branch.changes })}
              {' · '}{saidIn(word, 'cas.branch.from', { revision: branch.base })}</span>
            {shown && <span className="branch-shown">{saidIn(word, 'cas.branch.shown')}</span>}
            <span className="branch-actions">
              {shown
                ? <button type="button" className="reset-link" data-focus-stop="" onClick={() => view.show(undefined)}>{saidIn(word, 'cas.branch.back')}</button>
                : <button type="button" className="reset-link" data-focus-stop="" aria-label={saidIn(word, 'cas.branch.show.label', { branch: name })}
                  onClick={() => view.show(branch.id)}>{saidIn(word, 'cas.branch.show')}</button>}
              <button type="button" className="history-undo branch-promote" data-focus-stop="" disabled={branch.changes === 0 || !read?.diff || refused !== undefined || withheld.length > 0}
                aria-label={saidIn(word, 'cas.branch.promote.label', { branch: name })} aria-busy={!!state && state.error === undefined}
                onClick={() => { void act(branch, 'promote') }}>{saidIn(word, 'cas.branch.promote')}</button>
              <button type="button" className="history-undo" data-focus-stop="" aria-label={saidIn(word, 'cas.branch.discard.label', { branch: name })}
                aria-busy={!!state && state.error === undefined} onClick={() => { void act(branch, 'discard') }}>{saidIn(word, 'cas.branch.discard')}</button>
            </span>
          </div>
          {!read && <p className="history-note" role="status">{saidIn(word, 'cas.branch.reading', { branch: name })}</p>}
          {read?.error !== undefined && <p className="history-refusal" role="alert">{saidIn(word, 'cas.branch.unread', { reason: read.error })}</p>}
          {read?.diff && !refused && (lines.length
            ? <ul className="branch-diff" aria-label={saidIn(word, 'cas.branch.diff.label', { branch: name })}>{lines.map((line, n) => <li key={n}>{line}</li>)}</ul>
            : <p className="history-note">{saidIn(word, 'cas.branch.diff.empty')}</p>)}
          {withheld.map((line, n) => <p key={`withheld-${n}`} className="history-refusal" role="alert">{line}</p>)}
          {refused !== undefined && <p className="history-refusal" role="alert">{saidIn(word, 'cas.branch.refused', { reason: refusalWords(refused) })}</p>}
          {state?.error !== undefined && <p className="history-refusal" role="alert">{saidIn(word, 'cas.branch.failed', { reason: state.error })}</p>}
        </li>
      })}
    </ul>}
  </section>
}
