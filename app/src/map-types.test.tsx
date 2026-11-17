// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028 REQ-0050 ARC-0023 IMP-0028 TST-0035
// Goal 16 (REQ-0050, decision matrix_in_app_map): the app map's matrix view (src/app-map.tsx MapTypes) draws one row per
// type in capsuleer-schemas/matrix, with the forms, parts, hosts, setting groups, events, actions and switchable
// abilities the matrix gives it (BRN-0136).
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import types from '../../capsuleer-schemas/matrix/types.json'
import contains from '../../capsuleer-schemas/matrix/contains.json'
import { abilityGroups, loadTypeRows, MapTypes, typeRows, type TypeRow } from './app-map'
import type { RendererView } from './renderers'
import cas from '../cas-image.json'

afterEach(cleanup)
const words = cas.text['en-GB'] as Record<string, { text: string }>
const view = { title: 'Types', word: (key: string) => words[key].text } as unknown as RendererView

test('every matrix type is one row, in the matrix order, with its forms, parts, hosts, groups, events, actions and abilities', async () => {
  const rows = typeRows(types, contains)
  expect(rows.map(row => row.id)).toEqual(types.types.map(type => type.id))
  for (const [at, type] of types.types.entries()) {
    const held = contains.types.find(each => each.type === type.id)
    expect(rows[at]).toEqual({ id: type.id, renderer: type.renderer, forms: type.forms, events: type.events_raised,
      actions: type.actions_accepted, parts: held?.parts.map(part => part.name) ?? [], hosts: held?.hosts ?? [],
      groups: type.setting_groups, abilities: type.switchable_abilities.map(each => ({ setting: each.setting, on: each.default === true })) })
  }
  // Every type has abilities, some start on and some off, and spatial awareness is one a panel can switch on.
  expect(rows.every(row => row.abilities.length > 0 && row.groups.length > 0)).toBe(true)
  const panel = rows.find(row => row.id === 'panel')!
  expect(panel.abilities.some(each => each.on) && panel.abilities.some(each => !each.on)).toBe(true)
  expect(panel.abilities.map(each => each.setting)).toContain('behaviour.spatial')
  // The real matrix has a type with parts and a host, and one with no forms or events, so both cases are drawn.
  expect(rows.some(row => row.hosts.length > 0 && row.parts.length > 0)).toBe(true)
  expect(rows.some(row => row.forms.length === 0 && row.events.length === 0)).toBe(true)
  expect(await loadTypeRows()).toEqual(rows)
})

test('a type the contains view lacks has no parts or hosts', () => {
  const rows = typeRows({ types: [{ id: 'lone', forms: ['full'], events_raised: [], actions_accepted: ['set'] }] }, { types: [] })
  expect(rows).toEqual([{ id: 'lone', forms: ['full'], parts: [], hosts: [], groups: [], events: [], actions: ['set'], abilities: [] }])
})

test('abilities group by setting group, in the order they come; a setting with no group keeps its whole name', () => {
  expect(abilityGroups([{ setting: 'behaviour.spatial', on: false }, { setting: 'state.history', on: true },
    { setting: 'behaviour.signal_moved', on: true }, { setting: 'odd', on: false }])).toEqual([
    ['behaviour', [{ setting: 'behaviour.spatial', on: false }, { setting: 'behaviour.signal_moved', on: true }]],
    ['state', [{ setting: 'state.history', on: true }]], ['', [{ setting: 'odd', on: false }]]])
})

test('the view says it is loading, then draws each type closed, which opens to its lines; empty lists say none', async () => {
  let give!: (rows: TypeRow[]) => void
  const rows: TypeRow[] = [
    { id: 'box', renderer: 'frame', forms: ['full', 'icon'], parts: ['frame'], hosts: [{ name: 'children', accepts: ['box', 'text'] }],
      groups: ['behaviour', 'state'], events: ['signal.moved'], actions: ['reset', 'set'],
      abilities: [{ setting: 'behaviour.spatial', on: false }, { setting: 'behaviour.signal_moved', on: true }, { setting: 'state.history', on: false }] },
    { id: 'bare', forms: [], parts: [], hosts: [], groups: [], events: [], actions: [], abilities: [] },
  ]
  const load = () => new Promise<TypeRow[]>(resolve => { give = resolve })
  render(<MapTypes view={view} load={load} />)
  expect(screen.getByRole('status')).toHaveTextContent(words['cas.map.types_loading'].text)
  give(rows)
  const list = await screen.findByRole('list', { name: 'Types' })
  const items = within(list).getAllByRole('listitem')
  expect(items.map(item => item.dataset.mapType)).toEqual(['box', 'bare'])
  const box = items[0].querySelector('details')!
  expect(box.open).toBe(false)
  fireEvent.click(box.querySelector('summary')!)
  expect([...box.querySelectorAll('p')].map(line => line.textContent)).toEqual([
    'Renderer: frame', 'Forms: full, icon', 'Parts: frame', 'Host children holds: box, text', 'Setting groups: behaviour, state',
    'Events: signal.moved', 'Actions: reset, set', 'Can switch on, behaviour: spatial, signal_moved (starts on)', 'Can switch on, state: history'])
  expect([...items[1].querySelectorAll('p')].map(line => line.textContent)).toEqual([
    'Renderer: none', 'Forms: none', 'Parts: none', 'Setting groups: none', 'Events: none', 'Actions: none', 'Can switch on: none'])
  expect(box.querySelector('summary')).toHaveAttribute('data-focus-stop')
})

test('a matrix that fails to load shows why', async () => {
  render(<MapTypes view={view} load={() => Promise.reject(Error('offline'))} />)
  expect(await screen.findByRole('alert')).toHaveTextContent(`${words['cas.map.types_failed'].text} offline`)
})
