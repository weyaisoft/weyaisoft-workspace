// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021
// Ticket 2707: the app_map renderer's structure view (ARC-0016). It draws the image's compiled capsules, not a host:
// one row for every capsule in the image, as a tree by its home, each with its title (from its text key, or its id
// when it has none) and its id. Its search field keeps the rows whose title or id contains the typed text, ignoring
// case, and their ancestors; an empty field shows every row. The tree is one Tab stop (a focus stop keys.ts honours)
// and the arrow keys, Home and End move between its rows, so a map of hundreds of capsules doesn't swallow Tab.
// Ticket 2745: a row whose capsule resolves placement.shown to false is marked Hidden (cas.map.hidden) and offers
// Restore, which saves the person's own placement.shown = true (src/shown.ts), so the capsule is drawn again in its
// place. Restore is disabled with the store's, the layout lock's or the setting's reason, as the menu's Hide is, and a
// refused save shows on its row. The focused row's Restore is the Tab stop after it; the others are reached by the arrows.
import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { setting, type AppImage } from './image'
import { moveReason } from './place-in'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { saveShown, SHOWN, shownReason } from './shown'
import { MoveContext } from './stacking'

// hidden is set where the capsule resolves placement.shown to false, with refused when that setting can't take the
// person's value.
export interface MapRow { id: string; title: string; depth: number; parent?: string; hidden?: true; refused?: string }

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
    const row: MapRow = { id, title: titleOf(id), depth, parent: parentOf(id) }
    if (setting(image.capsules[id], SHOWN) === false)
      Object.assign(row, { hidden: true, refused: moveReason(image, image.capsules[id], locale, SHOWN) })
    rows.push(row)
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

// A Restore the store kept brings a new image, and the engine draws every capsule anew for it (App.tsx's drawing), so
// the Map's search text and the restored row carry over to its next draw, by the Map capsule's id; the row takes focus
// again when it had it.
const carried = new Map<string, { query: string; row: string; focus: boolean }>()

export function AppMap({ view }: { view: RendererView }) {
  const rows = view.map ?? []
  const owner = view.part('tree')['data-part-of']
  const [carry] = useState(() => carried.get(owner))
  const [query, setQuery] = useState(carry?.query ?? '')
  const [active, setActive] = useState(carry?.row)
  const tree = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => {
    if (!carry || carried.get(owner) !== carry) return
    carried.delete(owner)
    if (carry.focus) tree.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(carry.row)}"]`)?.focus()
  }, [carry, owner])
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
  const { store } = useContext(SettingEditContext)
  const { locked } = useContext(MoveContext)
  const prefix = useId()
  // One Restore at a time; a refused one shows on its row until that row's next Restore.
  const restoring = useRef(false)
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  const restore = async (id: string) => {
    if (restoring.current || !store) return
    restoring.current = true
    setFailures(previous => { const next = new Map(previous); next.delete(id); return next })
    // The row stays and loses its mark; focus in the Map goes back to it.
    const focus = !!tree.current?.closest('[data-capsule-id]')?.contains(document.activeElement)
    carried.set(owner, { query, row: id, focus })
    try {
      await saveShown(store, id, true)
    } catch (error) {
      carried.delete(owner)
      setFailures(previous => new Map(previous).set(id, `The capsule was not restored. ${(error as Error).message}`))
    } finally { restoring.current = false }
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
        {row.hidden && <Restore id={`${prefix}-${row.id}`} current={row.id === current} view={view}
          reason={shownReason(view.word, store, locked, row.refused)} restore={() => { void restore(row.id) }} />}
        {failures.has(row.id) && <p role="alert" className="capsule-error">{failures.get(row.id)}</p>}
      </li>)}
    </ul>
  </div>
}

// A hidden row's mark and its Restore button. A refused Restore stays focusable and says why, as a menu entry does.
function Restore({ id, current, view, reason, restore }: {
  id: string; current: boolean; view: RendererView; reason?: string; restore: () => void
}) {
  return <> <span className="app-map-hidden">{view.word('cas.map.hidden')}</span>
    <button type="button" className="app-map-restore" tabIndex={current ? 0 : -1} {...(current && { 'data-focus-stop': '' })}
      aria-disabled={reason ? true : undefined} aria-describedby={reason ? `${id}-reason` : undefined}
      onClick={() => { if (!reason) restore() }}>{view.word('action.restore.label')}</button>
    {reason && <span id={`${id}-reason`} className="app-map-reason">{reason}</span>}</>
}
