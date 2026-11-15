// trace: BRN-0130 REQ-0036 ARC-0013 BRN-0124
import type { LiveRunInfo } from './runtime'
import { said, type Fills } from './words'

// BRN-0130: a capsule's script runs still under way, under its alert's place: each says it waits at a step (by the step's
// title) or is queued behind one, with a small Cancel link that cancels it as its owner; then how many of the capsule's
// triggers were dropped while a run was under way. Its words come from the text table (BRN-0124), as the trace toggle's do.
export function LiveRuns({ runs, dropped, title, cancel, word = said }: { runs: LiveRunInfo[]; dropped: number;
  title: (step: string) => string; cancel: (run: number) => void; word?: (key: string, values?: Fills) => string }) {
  if (!runs.length && !dropped) return null
  return <ul className="live-runs" role="status" aria-live="polite">
    {runs.map(run => <li key={run.id} data-live-run={run.id} data-run-state={run.waiting ? 'waiting' : 'queued'}>
      <span>{run.waiting ? word('cas.run.waiting', { step: title(run.waiting.step) }) : word('cas.run.queued')}</span>
      {/* Its own Tab stop and click, so the capsule it sits in doesn't take the press (as the trace toggle). */}
      <button type="button" className="reset-link live-run-cancel" data-focus-stop=""
        onClick={event => { event.preventDefault(); event.stopPropagation(); cancel(run.id) }}>{word('cas.run.cancel')}</button>
    </li>)}
    {dropped > 0 && <li data-live-dropped="">{word('cas.run.dropped', { count: dropped })}</li>}
  </ul>
}
