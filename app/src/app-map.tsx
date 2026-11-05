// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021
// Ticket 2707: the app_map renderer's structure view (ARC-0016). It draws the image's compiled capsules, not a host:
// one row for every capsule in the image, as a tree by its home, each with its title (from its text key, or its id
// when it has none) and its id. Its search field keeps the rows whose title or id contains the typed text, ignoring
// case, and their ancestors; an empty field shows every row. The tree is one Tab stop (a focus stop keys.ts honours)
// and the arrow keys, Home and End move between its rows, so a map of hundreds of capsules doesn't swallow Tab.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import type { AppImage } from './image'
import type { RendererView } from './renderers'

export interface MapRow { id: string; title: string; depth: number; parent?: string }

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

// Every capsule in the image once, in tree order: each root (no home, or a home the image doesn't hold), then its
// children by id under it. A capsule on a home cycle has no root, so it starts a tree of its own rather than be lost.
export function mapRows(image: AppImage, locale: string): MapRow[] {
  const ids = Object.keys(image.capsules).sort(compare)
  const parentOf = (id: string) => {
    const home = image.capsules[id].home?.capsule
    return home !== undefined && home !== id && Object.hasOwn(image.capsules, home) ? home : undefined
  }
  const titleOf = (id: string) => {
    const key = image.capsules[id].text?.title_key
    const words = key === undefined ? undefined : image.text[locale]?.[key]?.text
    return typeof words === 'string' ? words : id
  }
  const children = new Map<string | undefined, string[]>()
  for (const id of ids) children.set(parentOf(id), [...children.get(parentOf(id)) ?? [], id])
  const rows: MapRow[] = [], seen = new Set<string>()
  const visit = (id: string, depth: number) => {
    if (seen.has(id)) return
    seen.add(id)
    rows.push({ id, title: titleOf(id), depth, parent: parentOf(id) })
    for (const child of children.get(id) ?? []) visit(child, depth + 1)
  }
  for (const id of children.get(undefined) ?? []) visit(id, 0)
  for (const id of ids) visit(id, 0)
  return rows
}

// The ids of the rows a search keeps: those whose title or id contains the text, ignoring case, and their ancestors.
export function mapMatches(rows: readonly MapRow[], query: string): Set<string> {
  if (query === '') return new Set(rows.map(row => row.id))
  const needle = query.toLowerCase(), byId = new Map(rows.map(row => [row.id, row])), kept = new Set<string>()
  for (const row of rows) {
    if (!row.title.toLowerCase().includes(needle) && !row.id.toLowerCase().includes(needle)) continue
    for (let at: MapRow | undefined = row; at && !kept.has(at.id); at = at.parent === undefined ? undefined : byId.get(at.parent))
      kept.add(at.id)
  }
  return kept
}

export function AppMap({ view }: { view: RendererView }) {
  const rows = view.map ?? []
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<string>()
  const tree = useRef<HTMLUListElement>(null)
  const kept = useMemo(() => mapMatches(rows, query), [rows, query])
  const shown = rows.filter(row => kept.has(row.id))
  // The row Tab reaches: the last one focused while it's shown, or the first shown row.
  const current = shown.some(row => row.id === active) ? active : shown[0]?.id
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const at = shown.findIndex(row => row.id === (event.target as HTMLElement).dataset.mapRow)
    const steps: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: shown.length - 1 }
    if (at < 0 || !Object.hasOwn(steps, event.key)) return
    const next = steps[event.key]
    event.preventDefault()
    const row = shown[Math.max(0, Math.min(shown.length - 1, next))]
    // The row becomes the focus stop before it takes focus: keys.ts hands focus on anything else back to the capsule.
    flushSync(() => setActive(row.id))
    tree.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(row.id)}"]`)?.focus()
  }
  return <div className="app-map">
    <label className="app-map-search">{view.word('cas.map.search')}
      <input type="search" value={query} data-focus-stop="" data-map-search="" autoComplete="off" spellCheck={false}
        onChange={event => setQuery(event.currentTarget.value)} /></label>
    {shown.length === 0 && <p className="app-map-none">{view.word('cas.map.none')}</p>}
    <ul ref={tree} className="app-map-tree" role="tree" aria-label={view.title} onKeyDown={move}>
      {shown.map(row => <li key={row.id} role="treeitem" aria-level={row.depth + 1} aria-selected={row.id === current}
        data-map-row={row.id} tabIndex={row.id === current ? 0 : -1} {...(row.id === current && { 'data-focus-stop': '' })}
        style={{ paddingInlineStart: row.depth * 16 }} onFocus={() => setActive(row.id)}>
        <span className="app-map-title">{row.title}</span> <code className="app-map-id">{row.id}</code>
      </li>)}
    </ul>
  </div>
}
