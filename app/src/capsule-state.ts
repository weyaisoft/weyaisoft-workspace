// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 IMP-0012
// Goal 21 (REQ-0036, decision capsule_states): a drawn capsule is in one state at a time - error, stale, loading, empty
// or ready, in that order. Stale: the app draws from a store whose live updates are disconnected, or whose last read
// failed while the last good view stays. Loading: a read of the store has lasted longer than the capsule's
// state.loading_after_ms, so a quicker read never flickers a mark. Empty: a table, chart, menu or logic_graph with
// nothing to show - no status or count output of its own, no menu items and no child in any host. A text capsule is
// never empty: its words are its content, and the text table holds no blank text. A table or chart that declares a rows
// port (goal 28a) is empty while the records bound to it are missing or none.
import { createContext, useEffect, useState } from 'react'
import { setting, type AppImage, type Capsule } from './image'
import { drawsOutputs } from './status-line'

export type CapsuleState = 'ready' | 'loading' | 'empty' | 'stale' | 'error'
// What the app knows of the store it draws from: whether it is stale, and when (performance.now) the read under way
// started.
export interface StoreState { stale: boolean; reading?: number }
// changed is told after a capsule's state changes, so the signals look again.
export const StoreStateContext = createContext<StoreState & { changed?: () => void }>({ stale: false })

const DATA_RENDERERS = new Set(['table', 'chart', 'menu', 'logic_graph'])
// The English a frame's text table without the state keys falls back to (an image built before them).
export const STATE_WORDS = { loading: 'Loading', stale: 'Stale', empty: 'Nothing here yet' } as const

export function capsuleState(of: { error: boolean; stale: boolean; loading: boolean; empty: boolean }): CapsuleState {
  return of.error ? 'error' : of.stale ? 'stale' : of.loading ? 'loading' : of.empty ? 'empty' : 'ready'
}

// Whether a capsule of a data renderer has nothing to show, given how many children are placed in its hosts.
export function isEmpty(image: AppImage, capsule: Capsule, children: number, rows?: unknown): boolean {
  if (!DATA_RENDERERS.has(capsule.renderer ?? '') || children > 0 || drawsOutputs(image, capsule, 'full')) return false
  if (capsule.ports?.some(port => port.direction === 'in' && port.name === 'rows')) return !Array.isArray(rows) || rows.length === 0
  if (capsule.renderer !== 'menu') return true
  const menu = setting(capsule, 'content.menu.items') as { items?: { label_key?: string }[] } | undefined
  return !menu?.items?.some(item => item.label_key)
}

// Whether a read that started at since has lasted longer than ms; it turns true when it has. An off or non-finite ms
// never does. A timer can fire a little before its deadline (setTimeout's clock isn't performance.now's), so each tick
// that finds the read not yet overdue sets the timer again.
export function useOverdue(since: number | undefined, ms: number): boolean {
  const [ticks, tick] = useState(0)
  const left = since === undefined || !Number.isFinite(ms) ? undefined : since + ms - performance.now()
  const due = left !== undefined && left <= 0
  useEffect(() => {
    if (left === undefined || due) return
    const timer = setTimeout(() => tick(n => n + 1), left)
    return () => clearTimeout(timer)
  }, [since, ms, due, ticks]) // eslint-disable-line react-hooks/exhaustive-deps
  return due
}
