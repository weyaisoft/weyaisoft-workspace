// trace: REQ-0009 REQ-0006
// FAIL-0123: a value control bound to a duration showed and stepped its milliseconds (1500000, then 1500001), and a
// chart of a duration series labelled its y axis in milliseconds (1.5M). A focus timer's lengths and its focus time by
// day are durations, so both are drawn as a timer face draws one: a control shows 25:00, takes minutes or a time typed
// that way and steps by a minute; a chart's axis steps in whole minutes or hours, labelled 1:00:00, 2:00:00.
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { renderers, type RendererView } from './renderers'
import type { Act } from './interact'
import { said } from './words'

afterEach(cleanup)
const DURATION = { kind: 'duration', min_ms: 0, max_ms: 86_400_000 }
const view = (over: Partial<RendererView>): RendererView => ({ title: 'Focus length', form: 'full', hosts: {}, ports: [], inputs: {},
  readSetting: () => undefined, word: key => said(key), part: name => ({ 'data-part': name, 'data-part-of': 'focus' }), ...over })

test('a value control bound to a duration shows it as a timer face, takes minutes or a typed time, and steps by a minute', () => {
  const set = vi.fn<(value: unknown) => string | undefined>(() => undefined)
  const act: Act = { press() {}, set, enter: () => undefined, value: 1_500_000, bound: true, valueType: DURATION }
  const { container, getByRole } = render(<renderers.control {...view({ inputs: { kind: 'value' }, act })} />)
  const field = container.querySelector('input')!
  expect(field).toHaveValue('25:00')
  // A time is wider than a number: the field is drawn to hold one up to 10:00:00 (style.css).
  expect(field).toHaveAttribute('data-timed')
  fireEvent.click(getByRole('button', { name: said('cas.control.more') }))
  expect(set).toHaveBeenLastCalledWith(1_560_000)
  fireEvent.click(getByRole('button', { name: said('cas.control.less') }))
  expect(set).toHaveBeenLastCalledWith(1_440_000)
  for (const [typed, ms] of [['45', 2_700_000], ['1:30:00', 5_400_000], ['4:05', 245_000]] as const) {
    fireEvent.change(field, { target: { value: typed } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(set).toHaveBeenLastCalledWith(ms)
  }
  set.mockClear()
  fireEvent.change(field, { target: { value: '25 min' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(set).not.toHaveBeenCalled()
  expect(container.querySelector('.control-refusal')).toHaveTextContent(said('cas.input.not_whole'))
})

test('a chart of a duration series steps its y axis in whole hours, labelled as its values are written', () => {
  const rows = [{ day: '2026-11-15', focus: 5_520_000 }, { day: '2026-11-16', focus: 12_000_000 }, { day: '2026-11-17', focus: 7_500_000 }]
  const ports = [{ name: 'rows', direction: 'in', value_type: { kind: 'list', item: { kind: 'object', fields: { day: { kind: 'date' }, focus: DURATION },
    required: ['day', 'focus'] }, max_items: 90 } }]
  const v = view({ title: 'Focus by day', ports, values: { rows }, inputs: { kind: 'bar', x: 'day', y: ['focus'], label_keys: {} } })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  try {
    const { container } = render(<renderers.chart {...v} />)
    const labels = [...container.querySelectorAll('.chart-axis text')].map(t => t.textContent)
    expect(labels.slice(0, 4)).toEqual(['0:00', '1:00:00', '2:00:00', '3:00:00'])
    expect(container.querySelectorAll('.chart-bars rect')).toHaveLength(3)
  } finally { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth }
})

test('a fitted line chart of durations inside one step still gets an axis, so its points are drawn (PR 915 review)', () => {
  const rows = [{ day: '2026-11-15', focus: 1_500_000 }, { day: '2026-11-16', focus: 1_500_000 }]
  const ports = [{ name: 'rows', direction: 'in', value_type: { kind: 'list', item: { kind: 'object', fields: { day: { kind: 'date' }, focus: DURATION },
    required: ['day', 'focus'] }, max_items: 90 } }]
  const v = view({ title: 'Focus by day', ports, values: { rows }, inputs: { kind: 'line', x: 'day', y: ['focus'], label_keys: {} },
    readSetting: (key: string) => key === 'content.chart.range' ? 'fit' : undefined })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  try {
    const { container } = render(<renderers.chart {...v} />)
    expect([...container.querySelectorAll('.chart-axis text')].map(t => t.textContent).slice(0, 2)).toEqual(['20:00', '30:00'])
    expect(container.innerHTML).not.toContain('NaN')
  } finally { delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth }
})
