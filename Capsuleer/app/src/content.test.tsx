// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: the version 2 table, chart and text renderers draw what their bound input ports hold, with the settings
// and props their contracts name (renderer-contracts.json), from the Wholesale page's own documents in CAS's image.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { renderers, type RendererView } from './renderers'
import { resolveProps, rendererContracts, setting, text, type AppImage } from './image'
import cas from '../cas-image.json'

afterEach(cleanup)
const image = cas as unknown as AppImage
// A capsule of CAS's image as the engine hands it to its renderer, its input ports holding values.
function view(id: string, values: Record<string, unknown>, settings: Record<string, unknown> = {}): RendererView {
  const capsule = image.capsules[id]
  const renderer = capsule.renderer!
  return { title: text(image, 'en-GB', capsule.text.title_key), form: 'full', hosts: {}, ports: capsule.ports, values,
    inputs: resolveProps(id, rendererContracts[renderer], capsule.declaration.content?.props ?? {}),
    readSetting: name => Object.hasOwn(settings, name) ? settings[name] : setting(capsule, name),
    word: key => text(image, 'en-GB', key), part: name => ({ 'data-part': name, 'data-part-of': id }) }
}
const variable = (id: string) => image.capsules[id].declaration.logic!.op!.value

test('a table draws its rows pinned first, sorted, paged, and a pressed row is selected and raised with its key', () => {
  const select = vi.fn()
  const v = { ...view('cas.pages.wholesale.table', { rows: variable('cas.pages.wholesale.orders') }), select }
  const { container, getByRole } = render(<renderers.table {...v} />)
  const rows = () => [...container.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent))
  expect(rows()).toHaveLength(10)
  // Priority orders first, then newest first; dates, choices and values as a person reads them.
  expect(rows().slice(0, 3).map(row => row[0])).toEqual(['AR-1142', 'AR-1140', 'AR-1141'])
  expect(rows()[2]).toEqual(['AR-1141', 'The Copper Kettle', 'York', '12 Nov 2026', 'Roasting', '36', '882.00'])
  expect(container.querySelector('.table-count')?.textContent).toBe('1–10 of 18')
  fireEvent.click(getByRole('button', { name: 'Next page' }))
  expect(rows()).toHaveLength(8)
  // A heading sorts by its column, pressed again the other way; pinned rows stay first.
  const value = getByRole('button', { name: /Value/ })
  fireEvent.click(value)
  fireEvent.click(value)
  expect(value.closest('th')).toHaveAttribute('aria-sort', 'descending')
  expect(rows().slice(0, 3).map(row => row[6])).toEqual(['1,410.00', '612.00', '1,692.00'])
  fireEvent.keyDown(container.querySelectorAll('tbody tr')[2], { key: 'Enter' })
  expect(select).toHaveBeenCalledWith(8, 'AR-1134')
  expect(container.querySelectorAll('tbody tr')[2]).toHaveAttribute('aria-selected', 'true')
})

// FAIL-0121 (Shelf, IMP-0020): finishing the chosen book takes its row off the shelf; the book that moves into its place
// isn't drawn as selected, and a selected row that only moves keeps its mark.
test('FAIL-0121: a selected row is marked by its key, so a row that takes its place when it leaves isn\'t selected', () => {
  const orders = variable('cas.pages.wholesale.orders') as Record<string, unknown>[]
  const v = { ...view('cas.pages.wholesale.table', { rows: orders }), select: vi.fn() }
  const { container, rerender } = render(<renderers.table {...v} />)
  const row = (order: string) => container.querySelector(`tbody tr[data-key="${order}"]`)
  fireEvent.click(row('AR-1141')!)
  expect(row('AR-1141')).toHaveAttribute('aria-selected', 'true')
  const place = [...container.querySelectorAll('tbody tr')].indexOf(row('AR-1141')!)
  const without = orders.filter(order => order.order !== 'AR-1141')
  rerender(<renderers.table {...{ ...v, values: { rows: without } }} />)
  expect(row('AR-1141')).toBeNull()
  expect(container.querySelectorAll('tbody tr')[place]).toHaveAttribute('aria-selected', 'false')
  expect(container.querySelectorAll('tbody tr[aria-selected="true"]')).toHaveLength(0)
  // Put back at the end of the list, it is still the one selected, wherever it is drawn.
  rerender(<renderers.table {...{ ...v, values: { rows: [...without, orders.find(order => order.order === 'AR-1141')] } }} />)
  expect(row('AR-1141')).toHaveAttribute('aria-selected', 'true')
})

// Review of PR 597: the footer is a flex row, so its count and word stay one inline element and read "18 rows", not
// two flex items set apart by the gap.
test('a table on one page draws its row count as one item of the footer', () => {
  const v = view('cas.pages.wholesale.table', { rows: variable('cas.pages.wholesale.orders') }, { 'content.table.page_size': 50 })
  const footer = render(<renderers.table {...v} />).container.querySelector('p.table-pager')!
  expect(footer.childNodes).toHaveLength(1)
  expect(footer.textContent).toBe('18 rows')
})

// PR 755: a plain table is one to read (a capsule's Help actions): headings that don't sort, no row count, rows that are
// neither focus stops nor selected by a press; more rows than a page still page.
test('a plain table draws headings without sorting, no row count and rows that aren\'t pressed', () => {
  const select = vi.fn()
  const id = 'cas.pages.wholesale.table'
  const base = view(id, { rows: variable('cas.pages.wholesale.orders') }, { 'content.table.page_size': 50 })
  const v = { ...base, select, inputs: resolveProps(id, rendererContracts.table, { ...image.capsules[id].declaration.content?.props, plain: true }) }
  const { container } = render(<renderers.table {...v} />)
  expect(container.querySelectorAll('th')[0].textContent).toBe('Order')
  expect(container.querySelectorAll('th button, .table-sort-mark, th[aria-sort]')).toHaveLength(0)
  expect(container.querySelector('.table-pager')).toBeNull()
  const row = container.querySelectorAll('tbody tr')[2]
  expect(row).not.toHaveAttribute('tabindex')
  expect(row).not.toHaveAttribute('data-focus-stop')
  fireEvent.click(row)
  expect(select).not.toHaveBeenCalled()
  cleanup()
  const paged = render(<renderers.table {...{ ...v, readSetting: (name: string) => name === 'content.table.page_size' ? 10 : base.readSetting(name) }} />)
  expect(paged.container.querySelector('.table-count')?.textContent).toBe('1–10 of 18')
})

// FAIL-0126: a choice input draws a row of buttons, which runs past its capsule with many choices (Mise's recipe for each
// day of the week). With menu on it draws a drop-down list: its options in order, the bound value chosen, and a new choice
// sent as a pressed button sends it. Without menu it is the row of buttons, as before.
test('FAIL-0126: a choice input with menu on is a drop-down list that marks the bound choice and sends a new one', () => {
  const id = 'cas.pages.tally.add.ticket_type'
  const capsule = image.capsules[id]
  const enter = vi.fn(() => undefined)
  const act = { press: vi.fn(), set: vi.fn(() => undefined), enter, bound: true, value: 'concession' }
  const base = view(id, {})
  const menu = { ...base, act, inputs: resolveProps(id, rendererContracts.input, { ...capsule.declaration.content?.props, menu: true }) }
  const { container } = render(<renderers.input {...menu} />)
  const select = container.querySelector('select')!
  const labels = (capsule.declaration.content!.props!.choices as { label_key: string }[]).map(c => text(image, 'en-GB', c.label_key))
  expect([...select.querySelectorAll('option')].map(o => o.textContent)).toEqual(labels)
  expect(select.value).toBe('concession')
  expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(0)
  fireEvent.change(select, { target: { value: 'standard' } })
  expect(enter).toHaveBeenCalledWith('standard')
  cleanup()
  const row = render(<renderers.input {...{ ...base, act }} />).container
  expect([row.querySelector('select'), row.querySelectorAll('input[type="radio"]').length]).toEqual([null, labels.length])
})

// FAIL-0127: a plain table is one to read, so a long cell (a recipe's method step) wraps within its column instead of
// running past the frame's edge, where it was cut off; a table to work in keeps one line a row.
test('FAIL-0127: a plain table wraps a long cell instead of cutting it off; a table to work in keeps one line a row', async () => {
  const { readFileSync } = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
  const sheet = document.createElement('style')
  sheet.textContent = readFileSync('src/style.css', 'utf8')
  document.head.append(sheet)
  try {
    const id = 'cas.pages.wholesale.table'
    const base = view(id, { rows: variable('cas.pages.wholesale.orders') }, { 'content.table.page_size': 50 })
    const plain = { ...base, inputs: resolveProps(id, rendererContracts.table, { ...image.capsules[id].declaration.content?.props, plain: true }) }
    // jsdom doesn't cascade white-space, so the last rule of the sheet that matches the cell and sets it decides.
    const cell = (v: RendererView) => {
      const td = render(<renderers.table {...v} />).container.querySelector('tbody td')!
      const rules = [...sheet.sheet!.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && td.matches(r.selectorText))
      const last = (property: string) => rules.map(r => r.style.getPropertyValue(property)).filter(Boolean).at(-1)
      return [last('white-space'), last('vertical-align')]
    }
    expect(cell(plain)).toEqual(['normal', 'top'])
    cleanup()
    expect(cell(base)[0]).toBe('nowrap')
  } finally {
    sheet.remove()
  }
})

// FAIL-0128: an app with its title hidden (every app the agent built) put its contents 8 px below its top edge, a host's
// margin meant to space it from a title that isn't there, so a full-width top bar left a strip above it. With the title
// shown the margin stays; with it hidden the contents start at the top.
test('FAIL-0128: an app with its title hidden starts its contents at its top edge; with its title shown they keep their space', async () => {
  const { readFileSync } = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
  const sheet = document.createElement('style')
  sheet.textContent = readFileSync('src/style.css', 'utf8')
  document.head.append(sheet)
  try {
    // jsdom doesn't cascade margins, so the last rule of the sheet that matches the host and sets its top margin decides.
    const top = (shown: boolean) => {
      const v = { ...view('cas.app', {}, { 'appearance.show_title': shown }), hosts: { contents: <div className="capsule-host host-contents" /> } }
      const host = render(<section data-renderer="app"><renderers.app {...v} /></section>).container.querySelector('.capsule-host')!
      const rules = [...sheet.sheet!.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && host.matches(r.selectorText))
      const margin = rules.map(r => r.style.getPropertyValue('margin-top')).filter(Boolean).at(-1)
      cleanup()
      return margin
    }
    expect(top(false)).toBe('0')
    expect(top(true)).toBe('8px')
  } finally {
    sheet.remove()
  }
})

// FAIL-0132: Lifts' Log set and plate buttons sit in columns of a fixed width, but each was drawn only as wide as its
// words. A button whose capsule's layout.place_contents is fill now takes its capsule's width, as a filled input does;
// any other button keeps its own.
test('FAIL-0132: a button whose capsule fills draws as wide as its capsule; any other button keeps its own width', async () => {
  const { readFileSync } = await vi.importActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
  const sheet = document.createElement('style')
  sheet.textContent = readFileSync('src/style.css', 'utf8')
  document.head.append(sheet)
  try {
    // jsdom doesn't lay out, so the rules of the sheet that match the button and set its width decide.
    const width = (place?: string) => {
      const button = render(<section data-place-contents={place}><renderers.control {...view('cas.file_save.choose', {})} /></section>)
        .container.querySelector('button.control-button')!
      const rules = [...sheet.sheet!.cssRules].filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && button.matches(r.selectorText))
      const set = rules.map(r => r.style.getPropertyValue('width')).filter(Boolean).at(-1)
      cleanup()
      return set
    }
    expect(width('fill')).toBe('100%')
    expect(width()).toBeUndefined()
    expect(width('centre')).toBeUndefined()
  } finally {
    sheet.remove()
  }
})

// Issue 752: a table with checks (Roll back's cas.rollback.rows) draws a check box per row, named by its first and key
// columns and described by the rest; checks_off turns a row's box off; pressing a box sends its row's key, and the row
// itself is not pressed.
test('a table with checks draws a named check box per row that sends its key; checks_off turns one off', () => {
  const select = vi.fn()
  const id = 'cas.rollback.rows'
  const rows = [
    { title: 'Floating note', capsule: 'cas.floating', line: 'Opacity 55 → 100', note: '', on: true, off: false },
    { title: 'Navigation', capsule: 'cas.navigation', line: 'Thickness 320 → 300', note: 'New since you opened this', on: false, off: false },
    { title: 'Gone', capsule: 'spec.gone', line: 'Its definition', note: "The log can't give it", on: false, off: true }]
  const { container } = render(<renderers.table {...{ ...view(id, { rows }), select }} />)
  expect([...container.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['Chosen', 'Capsule', 'Id', 'What changes', 'Note'])
  const boxes = [...container.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')]
  expect(boxes.map(box => [box.checked, box.disabled])).toEqual([[true, false], [false, false], [false, true]])
  expect(boxes[0]).toHaveAccessibleName('Floating note cas.floating')
  expect(boxes[0]).toHaveAccessibleDescription('Opacity 55 → 100')
  expect(boxes[1]).toHaveAccessibleDescription('Thickness 320 → 300 New since you opened this')
  expect(boxes.map(box => box.hasAttribute('data-focus-stop'))).toEqual([true, true, false])
  fireEvent.click(boxes[1])
  expect(select).toHaveBeenCalledWith(1, 'cas.navigation')
  fireEvent.click(container.querySelectorAll('tbody tr')[0])
  expect(select).toHaveBeenCalledTimes(1)
  expect([...container.querySelectorAll('tbody tr')].map(tr => tr.getAttribute('data-key'))).toEqual(['cas.floating', 'cas.navigation', 'spec.gone'])
})

// FAIL-0163 (TST-0008 run 7): a reading log's form offered Want to read, but its table showed the stored token planned.
// value_keys labels a choice field's values as a choice input's choices do; a value it doesn't name shows as itself.
test('FAIL-0163: a table draws a choice value in the words value_keys gives it, and any other value as itself', () => {
  const base = view('cas.pages.wholesale.table', { rows: variable('cas.pages.wholesale.orders') })
  const v = { ...base, inputs: { ...base.inputs, value_keys: { roasting: 'test.roasting', packed: 'test.missing' } },
    word: (key: string) => key === 'test.roasting' ? 'In the roaster' : base.word(key) }
  const { container } = render(<renderers.table {...v} />)
  const chips = [...container.querySelectorAll('.table-chip')]
  const roasting = chips.filter(chip => chip.getAttribute('data-value') === 'roasting')
  expect(roasting.length).toBeGreaterThan(0)
  for (const chip of roasting) expect(chip.textContent).toBe('In the roaster')
  // Every other value, and one whose key has no words, still reads as the value itself.
  const others = chips.filter(chip => chip.getAttribute('data-value') !== 'roasting')
  expect(others.length).toBeGreaterThan(0)
  for (const chip of others) expect(chip.textContent).not.toBe('In the roaster')
  for (const chip of chips.filter(chip => chip.getAttribute('data-value') === 'packed')) expect(chip.textContent).toBe('Packed')
})

// FAIL-0120: Housemates' Settle up plan ticks a payment once made, so its box column reads Paid?, not Chosen. The checks
// field's label_keys entry heads the box column as it heads any other; without one it stays Chosen.
test('FAIL-0120: a table with checks heads its box column by label_keys for the checks field', () => {
  const id = 'cas.rollback.rows'
  const rows = [{ title: 'Floating note', capsule: 'cas.floating', line: 'Opacity 55 → 100', note: '', on: false, off: false }]
  const base = view(id, { rows })
  const v = { ...base, inputs: { ...base.inputs, label_keys: { ...(base.inputs.label_keys as object), on: 'test.paid' } },
    word: (key: string) => key === 'test.paid' ? 'Paid?' : base.word(key) }
  const { container } = render(<renderers.table {...v} />)
  expect(container.querySelector('thead th')?.textContent).toBe('Paid?')
  expect(container.querySelector('tbody input[type="checkbox"]')).toHaveAccessibleName('Floating note cas.floating')
})

test('a table with headings_row heads its columns from the first record and leaves out a column with no heading', () => {
  // A file save's preview (cas.file_save.rows): the file's own first row heads the columns.
  const cells = (values: string[]) => Object.fromEntries(Array.from({ length: 32 }, (_, n) => [`c${String(n + 1).padStart(2, '0')}`, values[n] ?? '']))
  const rows = [cells(['amount', 'date', 'description']), cells(['-12.50', '2026-11-01', 'Smith, J']), cells(['4.00', '2026-11-02', ''])]
  const { container } = render(<renderers.table {...view('cas.file_save.rows', { rows })} />)
  expect([...container.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['amount', 'date', 'description'])
  expect([...container.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)))
    .toEqual([['-12.50', '2026-11-01', 'Smith, J'], ['4.00', '2026-11-02', '']])
  // A file with no rows under its headings still shows them.
  cleanup()
  const empty = render(<renderers.table {...view('cas.file_save.rows', { rows: rows.slice(0, 1) })} />).container
  expect([...empty.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['amount', 'date', 'description'])
  expect(empty.querySelectorAll('tbody tr')).toHaveLength(0)
})

test('a table with no rows bound draws nothing of its own, so its frame says it is empty', () => {
  const { container } = render(<renderers.table {...view('cas.pages.wholesale.table', { rows: [] })} />)
  expect(container.querySelector('table')).toBeNull()
})

test('a chart draws a line for each series up to its line count, named in its legend', () => {
  const rows = (image.capsules['cas.pages.wholesale.monthly.figures'].declaration.logic!.op!.value) as unknown[]
  const v = view('cas.pages.wholesale.channels', { rows }, { 'content.chart.max_lines': 2 })
  const { container } = render(<renderers.chart {...v} />)
  // jsdom measures no width, so the plot waits for one; the legend draws at once.
  expect([...container.querySelectorAll('.chart-legend li')].map(item => item.textContent)).toEqual(['Wholesale', 'Online shop'])
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  try {
    const { container: drawn } = render(<renderers.chart {...v} />)
    const lines = drawn.querySelectorAll('polyline.chart-line')
    expect(lines).toHaveLength(2)
    expect(lines[0].getAttribute('points')!.split(' ')).toHaveLength(12)
    expect([...drawn.querySelectorAll('.chart-axis text')].map(t => t.textContent)).toContain('Sept')
  } finally { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth }
})

// FAIL-0124 (Streaks, IMP-0021): a bar chart of habits by name drew each name whole under its bar, so names wider than
// their bar's slot ran into each other. A name now fits its slot: whole, on two lines, or cut short with … and kept
// whole as its tooltip.
test('FAIL-0124: a chart fits each category label to its slot, on two lines or cut short, so names never run together', () => {
  const names = ['Morning run', 'Meditate for 10 minutes', 'Drink 2 litres of water', 'Stretch', 'Supercalifragilistic']
  const rows = names.map((name, n) => ({ name, days: n + 3 }))
  const base = view('cas.pages.wholesale.channels', { rows })
  const v: RendererView = { ...base, inputs: { kind: 'bar', x: 'name', y: ['days'], label_keys: {} },
    ports: [{ name: 'rows', direction: 'in', value_type: { kind: 'list', max_items: 12, item: { kind: 'object',
      fields: { name: { kind: 'text', max_bytes: 1024, format: 'plain' }, days: { kind: 'int', min: 0, max: 1024, unit: 'count' } },
      required: ['name', 'days'] } } }] as RendererView['ports'] }
  // 500 px wide: a plot of 432 px, five slots of 86 px, 78 px of room each, about 11 characters at the axis's 11 px.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 500 })
  try {
    const { container } = render(<renderers.chart {...v} />)
    const labels = [...container.querySelectorAll('.chart-axis text')].filter(t => !/^\d+$/.test(t.textContent!))
    const lines = labels.map(t => [...t.querySelectorAll('tspan')].map(s => s.textContent))
    // Names that fit are drawn whole, as before; the others on two lines, cut short where they still run over.
    expect(labels.map(t => t.textContent)).toEqual(['Morning run', 'Meditate for 10 minutes' + 'Meditatefor 10 min…',
      'Drink 2 litres of water' + 'Drink 2litres of…', 'Stretch', 'Supercalifragilistic' + 'Supercalif…'])
    expect(lines).toEqual([[], ['Meditate', 'for 10 min…'], ['Drink 2', 'litres of…'], [], ['Supercalif…']])
    // A name cut short keeps its whole self as the label's tooltip.
    expect(labels.map(t => t.querySelector('title')?.textContent ?? null))
      .toEqual([null, 'Meditate for 10 minutes', 'Drink 2 litres of water', null, 'Supercalifragilistic'])
    // No label is wider than its room.
    for (const text of lines.flat()) expect(text!.length * 6.6).toBeLessThanOrEqual(78)
  } finally { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth }
})

test('a text fills each placeholder of its body from its input ports, formatted by their value types', () => {
  const values = { cafes: 13, bags: 1574, revenue: '13994.00', growth: '7.9', awaiting: 3, roasting: 3, selected: 'AR-1139' }
  const { container } = render(<renderers.text {...view('cas.pages.wholesale.summary', values)} />)
  expect(container.querySelector('.text-body')).toHaveTextContent(
    '13 cafés have ordered 1,574 bags of coffee so far this month, worth £13,994.00. That is 7.9% more than October by the same day.' +
    '3 orders are waiting for payment and 3 are on the roaster. Order in focus: AR-1139.')
  expect(container.querySelectorAll('.text-body p')).toHaveLength(2)
})

test('a duration fills a placeholder as a timer face, rounded up to the second', () => {
  const face = (left: number) => {
    const { container } = render(<renderers.text {...view('cas.pages.tea.countdown', { left })} />)
    const said = container.querySelector('.text-body')!.textContent
    cleanup()
    return said
  }
  // Issue #659: the countdown is the time alone; "left in the steep" is a capsule of its own beside it.
  expect([face(60_000), face(42_001), face(1), face(0), face(3_723_000)]).toEqual(['1:00', '0:43', '0:01', '0:00', '1:02:03'])
})
