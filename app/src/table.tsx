// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: a version 2 table's rows (renderer-contracts.json table). The records bound to its rows port, in the
// columns content.table.columns lists (every field of the record, in order, when it lists none), sorted by
// content.table.sort until a heading is pressed, content.table.page_size to a page, rows its pinned field marks drawn
// first while content.table.pinned_first is on. Pressing a row (a click, or Enter or Space on it) selects it and raises
// table.row_selected with its place in the bound list and its key field's value as text. Sort, page and selection are the
// view's own and last while it is drawn; a table with a key field marks the record selected by its key, so when that
// record leaves the rows no other row takes its mark (FAIL-0121). Headings, rows and pager buttons are the capsule's focus stops (src/keys.ts), so
// pressing one keeps focus on it rather than moving it to the capsule; a disabled pager button is none, as Tab can't stop there.
// The plain prop draws a table to read: headings as labels that don't sort, no row count, and rows that are neither focus
// stops nor selected by a press (a capsule's Help actions). More rows than a page still page. The checks prop draws a check
// box at the start of each row (issue 752, Roll back's capsules): pressing it sends the row's key as selecting the row does.
// The headings_row prop takes the first record as the headings (a file save's preview, whose columns are the file's own).
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { RendererView } from './renderers'
import { compare, fill, recordFields, records, sayFrom, shownParts, words, type Say, type ValueType } from './content'
import { drawn } from './text-body'
import { said } from './words'

type Sort = { column: string; desc: boolean }[]
const NUMERIC = new Set(['int', 'decimal'])

export function Table({ view }: { view: RendererView }) {
  const rowsPort = view.ports.find(p => p.direction === 'in' && p.name === 'rows')
  const fields = new Map(recordFields(rowsPort?.value_type))
  const listed = view.readSetting('content.table.columns')
  const named = (Array.isArray(listed) && listed.length ? listed as string[] : [...fields.keys()]).filter(c => fields.has(c))
  const stated = view.readSetting('content.table.sort')
  const [sort, setSort] = useState<Sort>(() => Array.isArray(stated) ? stated as Sort : [])
  const [page, setPage] = useState(0)
  // The row pressed last: its place in the bound list, and its key field's value when the table has a key field.
  const [selected, setSelected] = useState<{ place: number; key?: string }>()
  const given = records(view.values?.rows)
  // headings_row (issue 752, a file save's preview): the first record heads the columns, and the rest are the rows.
  const headed = view.inputs.headings_row === true
  const headings = headed ? given?.[0] : undefined
  const all = headed ? given?.slice(1) : given
  const key = typeof view.inputs.key === 'string' ? view.inputs.key : undefined
  const pinned = typeof view.inputs.pinned === 'string' ? view.inputs.pinned : undefined
  const pinFirst = view.readSetting('content.table.pinned_first') !== false && pinned !== undefined
  const labels = (view.inputs.label_keys ?? {}) as Record<string, string>
  const tones = (view.inputs.tones ?? {}) as Record<string, string>
  const valueKeys = (view.inputs.value_keys ?? {}) as Record<string, string>
  const plain = view.inputs.plain === true
  // A check box per row (issue 752): its record field, and the field that turns a row's box off. Its column is headed
  // by label_keys for that field when given (FAIL-0120: a Paid? column), else Chosen.
  const checks = typeof view.inputs.checks === 'string' ? view.inputs.checks : undefined
  const off = typeof view.inputs.checks_off === 'string' ? view.inputs.checks_off : undefined
  const cells = useId()
  const size = typeof view.readSetting('content.table.page_size') === 'number' ? view.readSetting('content.table.page_size') as number : 25
  const columns = headed ? named.filter(c => typeof headings?.[c] === 'string' && (headings[c] as string).trim() !== '') : named
  const ordered = useMemo(() => (all ?? []).map((record, at) => ({ record, at })).sort((a, b) => {
    if (pinFirst) {
      const pa = a.record[pinned!] === true, pb = b.record[pinned!] === true
      if (pa !== pb) return pa ? -1 : 1
    }
    for (const { column, desc } of sort) {
      const order = compare(a.record[column], b.record[column], fields.get(column))
      if (order) return desc ? -order : order
    }
    return a.at - b.at
  }), [all, sort, pinFirst, pinned, fields])
  // No records: the frame draws the capsule's empty state (src/capsule-state.ts), while state.show_empty is on. A table
  // headed by its first record still draws its headings over no rows (a file save's preview of an empty file).
  if (!all || (!all.length && !headings)) return null
  if (!columns.length) {
    let empty: string
    try { empty = view.word('cas.state.empty') } catch { empty = said('cas.state.empty') }
    return <p className="table-empty" {...view.part('empty_state')}>{empty}</p>
  }
  const pages = Math.max(1, Math.ceil(ordered.length / size)), at = Math.min(page, pages - 1)
  const shownRows = ordered.slice(at * size, at * size + size)
  const heading = (column: string) => { if (headed) return String(headings?.[column] ?? ''); try { return labels[column] ? view.word(labels[column]) : words(column) } catch { return words(column) } }
  const press = (column: string) => {
    setSort(previous => previous[0]?.column === column ? [{ column, desc: !previous[0].desc }] : [{ column, desc: false }])
    setPage(0)
  }
  const keyOf = (record: Record<string, unknown>) => key !== undefined && record[key] !== undefined && record[key] !== null ? String(record[key]) : undefined
  const choose = (record: Record<string, unknown>, place: number) => {
    setSelected({ place, key: keyOf(record) })
    view.select?.(place, keyOf(record) ?? '')
  }
  const isSelected = (record: Record<string, unknown>, place: number) =>
    selected !== undefined && (selected.key !== undefined ? keyOf(record) === selected.key : selected.place === place)
  const keyed = (event: KeyboardEvent, record: Record<string, unknown>, place: number) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    choose(record, place)
  }
  const first = at * size + 1, last = at * size + shownRows.length
  // Issue 596: the pager's words come from the text table (cas.table.*), its numbers marked as filled values.
  const say = sayFrom(view.word)
  const filled = (key: string, values: Record<string, number>) =>
    fill(say(key), values, {}).map((part, i) => part.filled ? <span key={i} data-filled="">{part.text}</span> : part.text)
  return <div className="table-view">
    <div className="table-scroll">
      <table className="table-grid" {...view.part('table')} aria-rowcount={ordered.length + 1} data-plain={plain || undefined}>
        <thead><tr>{checks !== undefined && <th scope="col" className="table-check" {...view.part('header_cell')}>
          <span className="table-check-heading">{labels[checks] ? heading(checks) : say('cas.table.chosen')}</span></th>}{columns.map(column => {
          const by = sort[0]?.column === column ? sort[0].desc ? 'descending' : 'ascending' : 'none'
          const type = fields.get(column)
          return <th key={column} scope="col" aria-sort={plain ? undefined : by} data-numeric={NUMERIC.has(type?.kind ?? '') || undefined} {...view.part('header_cell')}>
            {plain ? heading(column) : <button type="button" className="table-sort" data-focus-stop="" onClick={() => press(column)}>
              <span>{heading(column)}</span>
              <svg className="table-sort-mark" viewBox="0 0 10 10" aria-hidden="true" data-sort={by}>
                <path d="M2 4 5 1 8 4" /><path d="M2 6 5 9 8 6" />
              </svg>
            </button>}
          </th>
        })}</tr></thead>
        <tbody>{shownRows.map(({ record, at: place }) => {
          const isPinned = pinFirst && record[pinned!] === true
          const pressable = plain || checks !== undefined ? {} : { tabIndex: 0, 'data-focus-stop': '', 'aria-selected': isSelected(record, place),
            onClick: () => choose(record, place), onKeyDown: (event: KeyboardEvent) => keyed(event, record, place) }
          const named = keyOf(record)
          // A check box is named by the row's first column and its key column, and described by the others.
          const keyAt = key === undefined ? -1 : columns.indexOf(key)
          const label = [0, ...keyAt > 0 ? [keyAt] : []].map(n => `${cells}-${place}-${n}`).join(' ')
          const about = columns.map((_, n) => n).filter(n => n > 0 && n !== keyAt && record[columns[n]] !== '' && record[columns[n]] != null)
            .map(n => `${cells}-${place}-${n}`).join(' ') || undefined
          return <tr key={place} {...pressable} data-key={named} data-pinned={isPinned || undefined} {...view.part(isPinned ? 'pinned_row' : 'row')}>
            {checks !== undefined && <td className="table-check" {...view.part('cell')}>
              <input type="checkbox" checked={record[checks] === true} disabled={off !== undefined && record[off] === true}
                aria-labelledby={label} aria-describedby={about}
                {...(off !== undefined && record[off] === true ? {} : { 'data-focus-stop': '' })}
                onChange={() => view.select?.(place, named ?? '')} /></td>}
            {columns.map((column, n) => <Cell key={column} view={view} value={record[column]} type={fields.get(column)} tones={tones} valueKeys={valueKeys} say={say}
              id={checks !== undefined ? `${cells}-${place}-${n}` : undefined} />)}
          </tr>
        })}</tbody>
      </table>
    </div>
    {pages > 1 || ordered.length > size ? <nav className="table-pager" aria-label={say('cas.table.pages')} {...view.part('pager')}>
      <span className="table-count">{filled('cas.table.count', { first, last, total: ordered.length })}</span>
      <button type="button" data-focus-stop={at === 0 ? undefined : ""} aria-label={say('cas.table.previous')} disabled={at === 0} onClick={() => setPage(at - 1)}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M6.5 1.5 3 5l3.5 3.5" /></svg></button>
      <span className="table-page">{at + 1} / {pages}</span>
      <button type="button" data-focus-stop={at >= pages - 1 ? undefined : ""} aria-label={say('cas.table.next')} disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.5 7 5 3.5 8.5" /></svg></button>
    </nav> : plain ? null : <p className="table-pager table-count" {...view.part('pager')}>
      {/* One inline element, so the flex pager doesn't set the count and its word apart as two items. */}
      <span>{filled('cas.table.rows', { count: ordered.length })}</span></p>}
  </div>
}

// One cell: numbers right-aligned in tabular figures, a choice as a chip in the tone the table's tones prop gives its value,
// in the words value_keys gives it, else the value itself (FAIL-0163).
// Issue 596: a cell's text is its row's value, marked data-filled as a filled value is, any word of the table in it
// (a month, Yes or No) marked data-word.
function Cell({ view, value, type, tones, valueKeys, say, id }: { view: RendererView; value: unknown; type: ValueType | undefined; tones: Record<string, string>; valueKeys: Record<string, string>; say: Say; id?: string }) {
  const text = drawn(shownParts(value, type, say))
  if (type?.kind === 'choice' && typeof value === 'string') {
    let label: ReactNode = text
    if (Object.hasOwn(valueKeys, value)) try { label = view.word(valueKeys[value]) } catch { /* a key with no words shows the value */ }
    return <td id={id} {...view.part('cell')}><span className="table-chip" data-value={value} data-filled="" data-tone={Object.hasOwn(tones, value) ? tones[value] : 'neutral'} {...view.part('chip')}>{label}</span></td>
  }
  return <td id={id} data-numeric={NUMERIC.has(type?.kind ?? '') || undefined} data-filled="" {...view.part('cell')}>{text}</td>
}
