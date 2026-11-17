// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028 REQ-0050 ARC-0023 IMP-0028 TST-0035
// Goal 23 (REQ-0035, REQ-0050, decision map_drives): the app map's drives view (src/app-map.tsx MapDrives) draws every
// event, op, effect and port group in capsuleer-schemas/matrix/drives.json, each a closed row that opens to its lines,
// after the dead ends report.json lists (BRN-0136).
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import drives from '../../capsuleer-schemas/matrix/drives.json'
import report from '../../capsuleer-schemas/matrix/report.json'
import { driveSections, kindWords, loadDrives, mapSay, MapDrives } from './app-map'
import type { RendererView } from './renderers'
import cas from '../cas-image.json'

afterEach(cleanup)
const words = cas.text['en-GB'] as Record<string, { text: string }>
const view = { title: 'What drives what', word: (key: string) => words[key].text } as unknown as RendererView
const say = mapSay(view.word)
type Drives = Parameters<typeof driveSections>[0]
const matrix = { ...drives, discovery_gaps: report.discovery_gaps } as unknown as Drives

test('every event, op, effect and port group in the matrix is one row, in the matrix order', async () => {
  const sections = driveSections(matrix, say)
  expect(sections.map(section => section.key)).toEqual(['dead_ends', 'events', 'ops', 'effects', 'values'])
  const [gaps, events, ops, effects, values] = sections
  // Each dead end in the report is a row; an event's says what it is and which capsule types raise it.
  expect(gaps.rows.map(row => row.id)).toEqual(report.discovery_gaps.map(gap => gap.id))
  // gesture.resize: nothing receives it (crates/capsule-compiler/tests/matrix_views.rs keeps it a gap); core 27's work
  // machine took gesture.long_press, the event this used to read.
  expect(gaps.rows.find(row => row.id === 'gesture.resize')!.lines).toEqual([
    ['cas.map.drive_gap', [words['cas.map.drive_gap_event_without_receiver'].text]],
    ['cas.map.drive_producers', matrix.events.find(each => each.id === 'gesture.resize')!.producer_types]])
  const planted = driveSections({ ...matrix, discovery_gaps: [{ kind: 'action_without_trigger', id: 'pay' }, { kind: 'loop', id: 'x' }] }, say)[0]
  expect(planted.rows).toEqual([{ id: 'pay', lines: [['cas.map.drive_gap', [words['cas.map.drive_gap_action_without_trigger'].text]]] },
    { id: 'x', lines: [['cas.map.drive_gap', [words['cas.map.drive_gap_unknown'].text]]] }])
  expect(events.rows.map(row => row.id)).toEqual(matrix.events.map(each => each.id))
  expect(ops.rows.map(row => row.id)).toEqual(matrix.ops.map(each => each.name))
  expect(effects.rows.map(row => row.id)).toEqual(matrix.effects.map(each => each.id))
  expect(values.rows).toHaveLength(matrix.port_groups.length)
  for (const [at, event] of matrix.events.entries()) expect(events.rows[at].lines).toEqual([
    ['cas.map.drive_raised_by', event.raised_by], ['cas.map.drive_producers', event.producer_types],
    ['cas.map.drive_receivers', event.receivers], ['cas.map.drive_script_types', event.script_types],
    ['cas.map.drive_payload', event.payload.map(each => `${each.name} (${kindWords(say, each.value_type)})`)]])
  for (const [at, op] of matrix.ops.entries()) {
    const lines = Object.fromEntries(ops.rows[at].lines)
    expect(ops.rows[at].purpose).toBe(op.purpose)
    expect(lines['cas.map.drive_takes']).toHaveLength(op.ports.filter(each => each.direction === 'in').length)
    expect(lines['cas.map.drive_gives']).toHaveLength(op.ports.filter(each => each.direction === 'out').length)
    expect(lines['cas.map.drive_params']).toEqual(Object.keys(op.params))
    expect(lines['cas.map.drive_step']).toEqual([op.step ? 'yes' : 'no'])
    expect(lines['cas.map.drive_stateful']).toEqual([op.stateful ? 'yes' : 'no'])
    expect('cas.map.drive_ports_from' in lines).toBe(op.ports_from !== undefined)
    expect('cas.map.drive_exits' in lines).toBe(op.exits !== undefined || op.exits_from !== undefined)
  }
  for (const [at, effect] of matrix.effects.entries()) expect(Object.fromEntries(effects.rows[at].lines)).toMatchObject({
    'cas.map.drive_handler': [effect.handler], 'cas.map.drive_approval': [effect.needs_approval ? 'yes' : 'no'],
    'cas.map.drive_money': [effect.moves_money ? 'yes' : 'no'],
    ...(effect.request_lifetime_ms === undefined ? {} : { 'cas.map.drive_lifetime': [expect.stringMatching(/^\d+ (h|min|s|ms)$/)] }) })
  // Every type in the real matrix reads in words: none says it can't be read, and no two value rows read alike.
  const said = sections.flatMap(section => section.rows.flatMap(row => [row.id, ...row.lines.flatMap(([, list]) => list)]))
  expect(said.filter(each => each.includes(words['cas.map.drive_kind_unknown'].text) || /undefined|cas\.map\./.test(each))).toEqual([])
  expect(new Set(values.rows.map(row => row.id)).size).toBe(values.rows.length)
  for (const [at, group] of matrix.port_groups.entries()) expect(values.rows[at]).toEqual({ id: kindWords(say, group.value_type), lines: [
    ['cas.map.drive_from', [...new Set(group.outputs.map(end => `${end.op}.${end.port}`))]],
    ['cas.map.drive_into', [...new Set(group.inputs.map(end => `${end.op}.${end.port}`))]]] })
  // The real matrix has an op taking any number of wires, a stateful op, and an event that starts nothing.
  expect(Object.fromEntries(ops.rows.find(row => row.id === 'all')!.lines)['cas.map.drive_takes']).toEqual(['in (bool, any number)'])
  expect(Object.fromEntries(ops.rows.find(row => row.id === 'cache')!.lines)['cas.map.drive_stateful']).toEqual(['yes'])
  expect(events.rows.find(row => row.id === 'gesture.resize')!.lines[2]).toEqual(['cas.map.drive_receivers', []])
  // An op's type variable names its kinds, other ports come from a source, and exits are listed or named by a setting.
  const op = (name: string) => Object.fromEntries(ops.rows.find(row => row.id === name)!.lines)
  expect(op('clamp')['cas.map.drive_takes'][0]).toMatch(/\(T, one of int, decimal, duration, timestamp\)$/)
  expect(op('debounce')['cas.map.drive_ports_from']).toEqual(['the event, as outputs'])
  expect(op('program')['cas.map.drive_ports_from']).toEqual(['interface'])
  // Branch lists its fixed exits and says its cases or ranges add more (exits_from: branch_arms).
  expect(op('branch')['cas.map.drive_exits']).toEqual(['then', 'else', 'catch', 'finally', 'default', 'one more for each case or range its settings give'])
  // A source of exits this view has no word for is refused, never shown raw.
  const odd = { ...matrix, ops: matrix.ops.map(each => each.name === 'branch' ? { ...each, exits_from: 'shape' } : each) }
  expect(Object.fromEntries(driveSections(odd, say)[2].rows.find(row => row.id === 'branch')!.lines)['cas.map.drive_exits'].at(-1))
    .toBe(words['cas.map.drive_exits_unknown'].text)
  expect(op('branch')['cas.map.drive_step']).toEqual(['yes'])
  // A {from} type says the rule that works it out, not a setting it doesn't have; a condition on a type variable's kinds
  // says when it holds; a unit on one is named; a port that exists only for some settings says which.
  expect(op('optional_read')['cas.map.drive_gives']).toEqual(['present (bool)', 'out (what its value_type holds)'])
  expect(op('state_get')['cas.map.drive_gives']).toEqual(['out (the type of the state field it names)'])
  expect(op('compare')['cas.map.drive_takes'][0]).toBe('a (T, any kind; one of int, decimal, duration, timestamp when cmp is lt, le, gt, ge)')
  expect(op('date_add')['cas.map.drive_takes'][1]).toBe('days (Days, one of int (in count))')
  expect(op('branch')['cas.map.drive_takes']).toEqual(['when (bool) only when kind is boolean',
    'value (as its value_type setting gives) only when kind is union', 'value (as its value_type setting gives) only when kind is ranges'])
  expect(Object.fromEntries(effects.rows.find(row => row.id === 'notify')!.lines)['cas.map.drive_lifetime']).toEqual(['1 h'])
  expect(await loadDrives()).toEqual(matrix)
})

test('a value type reads as its kind, what it holds, the names it is made of and what sets it apart', () => {
  expect(kindWords(say, { kind: 'bool' })).toBe('bool')
  expect(kindWords(say, { kind: 'list', item: { kind: 'optional', of: { kind: 'text' } } })).toBe('list of optional of text')
  expect(kindWords(say, { kind: 'object', fields: { at: { kind: 'int' }, value: { kind: 'int' } } })).toBe('object (at, value; each int)')
  expect(kindWords(say, { kind: 'object', fields: { at: { kind: 'timestamp' }, value: { kind: 'text' } } })).toBe('object (at: timestamp, value: text)')
  expect(kindWords(say, { kind: 'object', fields: { out: { kind: 'bool' } } })).toBe('object (out: bool)')
  // Each detail sits by the kind it belongs to: a list's size before what it holds, the item's own after.
  expect(kindWords(say, { kind: 'list', max_items: 16, item: { kind: 'text', format: 'token', max_bytes: 64 } }))
    .toBe('list (up to 16 items) of text (format token; up to 64 bytes)')
  expect(kindWords(say, { kind: 'union', cases: { none: {}, ready: {} } })).toBe('union (none, ready)')
  expect(kindWords(say, { kind: 'choice', values: ['low', 'high'] })).toBe('choice (low, high)')
  expect(kindWords(say, { kind: 'decimal', unit: 'GBP', min: '0', max: 10 })).toBe('decimal (in GBP; at least 0; at most 10)')
  expect(kindWords(say, { kind: 'text', format: 'email', unique: true })).toBe('text (format email; unique)')
  expect(kindWords(say, { kind: 'ref', to: 'capsule' })).toBe('ref (to a capsule)')
  // A type variable says the kinds it may be, or that it may be any; a list of one, and a kind a setting names, say so.
  expect(kindWords(say, 'T', { T: { kinds: ['int', 'decimal'] } })).toBe('T, one of int, decimal')
  expect(kindWords(say, 'T', { T: { kinds_when: { kinds: ['int'], param: 'cmp', values: ['lt', 'gt'] } } })).toBe('T, any kind; one of int when cmp is lt, gt')
  expect(kindWords(say, 'T', { T: {} })).toBe('T, any kind')
  expect(kindWords(say, 'T', { T: { kinds: ['decimal'], unit_param: 'unit' } })).toBe('T, one of decimal (in the unit its unit setting names)')
  expect(kindWords(say, { list_of: 'T' }, { T: {} })).toBe('list of T, any kind')
  expect(kindWords(say, { from: 'inner' })).toBe('what its value_type holds')
  expect(kindWords(say, { from: 'optional_inner' })).toBe('optional of what its value_type holds')
  // A shape or rule it doesn't know says so rather than guess, and a bound that isn't a number is left out.
  for (const odd of [undefined, null, 7, {}, { kind: 3 }, { from: 'shape' }, { from: 3 }]) expect(kindWords(say, odd)).toBe(words['cas.map.drive_kind_unknown'].text)
  expect(kindWords(say, { kind: 'int', min: 'lots' })).toBe('int')
})

test('the view says it is loading, then draws a section each, its rows closed, opening to their lines; empty lists say none', async () => {
  let give!: (found: Drives) => void
  const planted: Drives = {
    events: [{ id: 'signal.moved', payload: [{ name: 'capsule', value_type: { kind: 'text' } }], producer_types: ['panel'], raised_by: ['shell'], receivers: [], script_types: ['script'] }],
    ops: [{ name: 'all', purpose: 'True when every wire is true.', stateful: false, params: {},
      ports: [{ direction: 'in', name: 'in', many: true, type: { kind: 'bool' } }, { direction: 'out', name: 'out', type: { kind: 'bool' } }] }],
    effects: [{ id: 'notify', purpose: 'Shows a notice.', handler: 'notice', needs_approval: true, moves_money: false,
      ports: [{ name: 'to', value_type: { kind: 'text' } }] }],
    port_groups: [{ value_type: { kind: 'list', item: { kind: 'text' } }, outputs: [{ op: 'const', port: 'out' }, { op: 'const', port: 'out' }], inputs: [] }],
    discovery_gaps: [{ kind: 'event_without_receiver', id: 'signal.moved' }],
  }
  render(<MapDrives view={view} load={() => new Promise<Drives>(resolve => { give = resolve })} />)
  expect(screen.getByRole('status')).toHaveTextContent(words['cas.map.types_loading'].text)
  give(planted)
  const sections = await screen.findAllByRole('region')
  expect(sections.map(section => section.getAttribute('aria-label'))).toEqual(
    ['cas.map.drive_dead_ends', 'cas.map.drive_events', 'cas.map.drive_ops', 'cas.map.drive_effects', 'cas.map.drive_values'].map(key => words[key].text))
  const lines = (at: number) => {
    const details = sections[at].querySelector('details')!
    expect(details.open).toBe(false)
    expect(details.querySelector('summary')).toHaveAttribute('data-focus-stop')
    fireEvent.click(details.querySelector('summary')!)
    return [details.querySelector('summary')!.textContent, ...[...details.querySelectorAll('p')].map(line => line.textContent)]
  }
  expect(lines(0)).toEqual(['signal.moved', 'Dead end: an event nothing listens to', 'Capsule types that raise it: panel'])
  expect(lines(1)).toEqual(['signal.moved', 'Raised by: shell', 'Capsule types that raise it: panel', 'Starts: none',
    'Script types that can take it: script', 'Carries: capsule (text)'])
  expect(lines(2)).toEqual(['all', 'True when every wire is true.', 'Takes: in (bool, any number)', 'Gives: out (bool)', 'Settings: none',
    'Can be a script step: no', 'Keeps state between runs: no'])
  expect(lines(3)).toEqual(['notify', 'Shows a notice.', 'Handled by: notice', 'Ports: to (text)', 'Needs approval: yes', 'Moves money: no'])
  expect(lines(4)).toEqual(['list of text', 'Given by: const.out', 'Taken by: none'])
  expect(within(sections[1]).getAllByRole('listitem').map(item => item.dataset.mapDrive)).toEqual(['signal.moved'])
})

test('no dead ends says none under its heading', async () => {
  render(<MapDrives view={view} load={() => Promise.resolve({ events: [], ops: [], effects: [], port_groups: [], discovery_gaps: [] })} />)
  const [gaps] = await screen.findAllByRole('region')
  expect(gaps).toHaveAttribute('data-map-drives', 'dead_ends')
  expect(gaps.querySelector('.app-map-none')).toHaveTextContent(words['cas.map.type_none'].text)
  expect(within(gaps).queryByRole('list')).toBeNull()
})

test('a matrix that fails to load shows why', async () => {
  render(<MapDrives view={view} load={() => Promise.reject(Error('offline'))} />)
  expect(await screen.findByRole('alert')).toHaveTextContent(`${words['cas.map.types_failed'].text} offline`)
})

test('a drives file without its four lists, or with dead ends that are not a list, is refused with a reason, not drawn', async () => {
  for (const odd of [null, {}, { events: [], ops: [], effects: [] }, { events: [], ops: {}, effects: [], port_groups: [] },
    { events: [], ops: [], effects: [], port_groups: [], discovery_gaps: {} }]) {
    render(<MapDrives view={view} load={() => Promise.resolve(odd as unknown as Drives)} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(`${words['cas.map.types_failed'].text} ${words['cas.map.drive_shape'].text}`)
    expect(screen.queryAllByRole('region')).toEqual([])
    cleanup()
  }
})
