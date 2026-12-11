// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028
// Ticket 2707: the app map's rows and search (src/app-map.tsx), on small images and on the real CAS image. Every
// capsule gets one row, a home cycle or a home outside the image included; a title comes from its text key and is the
// id when there is none; search ignores case and keeps each match's ancestors.
import { expect, test } from 'vitest'
import casImage from '../cas-image.json'
import { boxTemplate, boxWords, mapLayer, mapMatches, mapRows, mapSay } from './app-map'
import type { AppImage } from './image'
import { withStoredValues, type StoredValue } from './store'

const image = (capsules: Record<string, { home?: string; title?: string }>, words: Record<string, string> = {}) => ({
  capsules: Object.fromEntries(Object.entries(capsules).map(([id, { home, title }]) => [id, {
    declaration: { id }, text: title === undefined ? {} : { title_key: title },
    ...(home === undefined ? {} : { home: { capsule: home, revision: 1, host: 'main' } }) }])),
  text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) => [key, { text }])) },
}) as unknown as AppImage

test('every capsule is one row, under its home, children in id order', () => {
  const rows = mapRows(image({ app: { title: 't.app' }, 'app.b': { home: 'app' }, 'app.a': { home: 'app', title: 't.a' },
    'app.a.x': { home: 'app.a' }, other: {} }, { 't.app': 'App', 't.a': 'First' }), 'en-GB')
  expect(rows).toEqual([
    { id: 'app', title: 'App', depth: 0, parent: undefined },
    { id: 'app.a', title: 'First', depth: 1, parent: 'app' },
    { id: 'app.a.x', title: 'app.a.x', depth: 2, parent: 'app.a' },
    { id: 'app.b', title: 'app.b', depth: 1, parent: 'app' },
    { id: 'other', title: 'other', depth: 0, parent: undefined },
  ])
})

test('a title key the text table lacks, another locale or a home outside the image still gives a row', () => {
  const rows = mapRows(image({ a: { title: 'missing' }, b: { home: 'gone', title: 't.b' } }, { 't.b': 'Bee' }), 'fr')
  expect(rows.map(row => [row.id, row.title, row.depth, row.parent])).toEqual([['a', 'a', 0, undefined], ['b', 'b', 0, undefined]])
})

test('capsules on a home cycle each get one row and search over them ends', () => {
  const rows = mapRows(image({ a: { home: 'b' }, b: { home: 'a' }, c: { home: 'c' } }), 'en-GB')
  expect(rows.map(row => row.id).sort()).toEqual(['a', 'b', 'c'])
  expect(new Set(rows.map(row => row.id)).size).toBe(3)
  expect([...mapMatches(rows, 'a')].sort()).toEqual(['a', 'b'])
})

test('search keeps matches by title or id, ignoring case, with their ancestors; empty keeps all', () => {
  const rows = mapRows(image({ app: {}, 'app.page': { home: 'app' }, 'app.page.note': { home: 'app.page', title: 't' },
    'app.bar': { home: 'app' } }, { t: 'Floating Note' }), 'en-GB')
  expect([...mapMatches(rows, 'NOTE')].sort()).toEqual(['app', 'app.page', 'app.page.note'])
  expect([...mapMatches(rows, 'floating')].sort()).toEqual(['app', 'app.page', 'app.page.note'])
  expect([...mapMatches(rows, 'app.BAR')].sort()).toEqual(['app', 'app.bar'])
  expect([...mapMatches(rows, 'nothing')]).toEqual([])
  expect(mapMatches(rows, '').size).toBe(rows.length)
})

test('the CAS image: one row for each of its capsules', () => {
  const cas = casImage as unknown as AppImage
  const rows = mapRows(cas, 'en-GB')
  expect(rows.map(row => row.id).sort()).toEqual(Object.keys(cas.capsules).sort())
  expect(rows.find(row => row.id === 'cas.pages.map.tree')).toMatchObject({ title: 'Capsules', parent: 'cas.pages.map' })
})

// Goal 14: the focused row's box readout. Each value is as layout.box gives it, and no-break spaces keep each unit with
// its number; an image whose text table predates cas.map.box keeps the English words.
test('a box reads in the map\'s words, layout.box\'s decimals, units kept with their numbers', () => {
  const box = { x: 84.875, y: 137.5, width: 38.734375, height: 26 }
  const words = boxTemplate(key => (casImage as unknown as AppImage).text['en-GB'][key].text)
  expect(boxWords(words, box)).toBe('At 84.875, 137.5 px, 38.734375 × 26 px')
  const older = boxTemplate(key => { throw Error(`no text for ${key}`) })
  expect(boxWords(older, box)).toBe('At 84.875, 137.5 px, 38.734375 × 26 px')
  expect(boxWords(boxTemplate(() => ' '), { x: -0, y: 0.1 + 0.2, width: 1e-10, height: 2 })).toBe('At 0, 0.3 px, 0 × 2 px')
})

// Goal 23 (decision map_layers): each layer's items and their lines, from the image alone.
const layered = (capsules: Record<string, Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  capsules: Object.fromEntries(Object.entries(capsules).map(([id, fields]) => [id, {
    text: {}, settings: {}, ...fields, declaration: { id, type: { id: 'note', version: 1 }, ...fields.declaration as object } }])),
  text: { 'en-GB': {} }, ...extra,
}) as unknown as AppImage
const say = (key: string, gaps: Record<string, string> = {}) => `${key}(${Object.entries(gaps).map(([gap, value]) => `${gap}=${value}`).join(',')})`
const own = (value: unknown) => ({ policy: 'free', layers: { catalogue_default: { value: 0 }, own: { value } } })

test('structure is no layer: every row stays', () => {
  expect(mapLayer(layered({ a: {} }), 'structure', say)).toBeUndefined()
})

test('logic lists each graph with its type, parts and wires, a machine\'s states, and each step\'s op', () => {
  const view = mapLayer(layered({
    run: { renderer: 'logic_graph', declaration: { type: { id: 'script', version: 1 },
      wires: [{ from: { capsule: 'run.a', port: 'out' }, to: { capsule: 'run.b', port: 'in' } }, { from: 'bad' }] } },
    'run.a': { renderer: 'logic_node', home: { capsule: 'run' }, declaration: { logic: { op: { name: 'const' } } } },
    'run.b': { renderer: 'logic_node', home: { capsule: 'run' }, declaration: { type: { id: 'end', version: 1 } } },
    page: { renderer: 'page' },
  }, { machines: { run: { states: { docked: {}, floating: {} } } } }), 'logic', say)!
  expect(Object.fromEntries(view.lines)).toEqual({
    run: ['cas.map.logic_graph(type=script,parts=2,wires=1)', 'cas.map.logic_states(list=docked, floating)'],
    'run.a': ['cas.map.logic_step(op=const)'], 'run.b': ['cas.map.logic_step(op=end)'] })
  expect(view.settings).toEqual([])
})

test('bindings lists each well-formed input binding and what a family member stands for', () => {
  const view = mapLayer(layered({
    add: { declaration: { bindings: [{ port: 'a', source: { kind: 'variable', ref: 'count' } }, { port: 'b' }, 'bad'] } },
    tab: { family: { binding: { kind: 'record', key: 'cas.pages.showcase' } } },
    plain: {},
  }), 'bindings', say)!
  expect(Object.fromEntries(view.lines)).toEqual({ add: ['cas.map.binding(port=a,kind=variable,ref=count)'],
    tab: ['cas.map.stands_for(kind=record,key=cas.pages.showcase)'] })
})

test('settings lists each setting above the catalogue default with its layer, the image\'s own settings, and never a confidential value', () => {
  const view = mapLayer(layered({
    a: { settings: { 'placement.order': own(2), 'text.secret': own('hush'),
      'appearance.opacity': { policy: 'free', layers: { catalogue_default: { value: 100 } } } } },
    b: { settings: { 'placement.order': { policy: 'off', layers: { own: { value: 4 } } } } },
  }, { confidential_settings: ['text.secret', 'content.hidden'], settings: {
    // Kept alphabetically, as capc writes them: the value comes from the layer that resolves last, global_override.
    'content.zoom': { definition: { default: 5 }, layers: { catalogue_default: { value: 5 }, global_override: { value: 9 }, own: { value: 6 },
      personal: { value: 7 }, type_default: { value: 8 } } },
    'content.hidden': { definition: { default: 'x' }, layers: { own: { value: 'shh' } } },
    'content.plain': { definition: { default: { a: 1 } }, layers: { own: { empty: true } } },
  } }), 'settings', say)!
  expect(Object.fromEntries(view.lines)).toEqual({ a: [
    'cas.map.setting(setting=placement.order,value=2,layer=cas.map.from_own())',
    'cas.map.setting(setting=text.secret,value=cas.map.confidential(),layer=cas.map.from_own())'] })
  expect(view.settings).toEqual([
    { setting: 'content.hidden', line: 'cas.map.setting(setting=content.hidden,value=cas.map.confidential(),layer=cas.map.from_own())' },
    { setting: 'content.plain', line: 'cas.map.setting(setting=content.plain,value={"a":1},layer=cas.map.from_catalogue_default())' },
    { setting: 'content.zoom', line: 'cas.map.setting(setting=content.zoom,value=9,layer=cas.map.from_global_override())' }])
  expect(JSON.stringify(view, (_, value) => value instanceof Map ? Object.fromEntries(value) : value)).not.toMatch(/hush|shh/)
})

test('a setting with a value stored secret is confidential in the drawn image, which an image emitted before it was stored does not list', () => {
  // text.note has a shared slot, so a stored shared value lands in the drawn image.
  const compiled = layered({ a: { settings: { 'text.note': { policy: 'free', layers: { catalogue_default: { value: 0 }, shared: { value: 'hush' } } } } } }, { settings: {
    'content.key': { definition: { default: 'x' }, layers: { own: { value: 'shh' } } },
    'text.note': { definition: { value_type: { kind: 'text' } } } } })
  const value = (setting: string, secret?: boolean): StoredValue => ({ schema: 'capsuleer/setting-value@1', capsule: 'a', setting,
    scope: 'shared', value: `stored ${setting}`, revision: 1, ...(secret === undefined ? {} : { secret }) })
  const drawn = withStoredValues(compiled, [value('text.note', true), value('content.key', true), value('text.plain', false)], 'person.one').image
  expect(drawn.confidential_settings).toEqual(['content.key', 'text.note'])
  expect(compiled.confidential_settings).toBeUndefined()
  const view = mapLayer(drawn, 'settings', say)!
  // Neither the compiled values nor the shared values stored secret over them show in the Settings layer.
  expect(JSON.stringify([...view.lines.values(), view.settings])).not.toMatch(/hush|shh|stored text\.note|stored content\.key/)
  const open = withStoredValues(compiled, [value('text.note')], 'person.one').image
  expect(open.confidential_settings).toBeUndefined()
  // The same value stored not secret lands in the shared slot and shows in the layer.
  expect(JSON.stringify([...mapLayer(open, 'settings', say)!.lines.values()])).toMatch(/stored text\.note/)
})

test('a layer keeps its items and their ancestors, and search narrows within it', () => {
  const rows = mapRows(image({ app: {}, 'app.page': { home: 'app' }, 'app.page.run': { home: 'app.page' }, 'app.bar': { home: 'app' },
    'app.bar.step': { home: 'app.bar' } }), 'en-GB')
  const only = new Set(['app.page.run', 'app.bar.step'])
  expect([...mapMatches(rows, '', only)].sort()).toEqual(['app', 'app.bar', 'app.bar.step', 'app.page', 'app.page.run'])
  expect([...mapMatches(rows, 'RUN', only)].sort()).toEqual(['app', 'app.page', 'app.page.run'])
  expect([...mapMatches(rows, 'app.page', only)].sort()).toEqual(['app', 'app.page', 'app.page.run'])
  expect([...mapMatches(rows, '', new Set())]).toEqual([])
})

test('the CAS image: every logic capsule is in the logic layer, every bound one in bindings, every word is in the text table', () => {
  const cas = casImage as unknown as AppImage
  const word = (key: string) => cas.text['en-GB'][key].text
  const strict = mapSay(word), asked: string[] = []
  const check = (key: string, gaps?: Record<string, string>) => { asked.push(key); return strict(key, gaps) }
  const logic = mapLayer(cas, 'logic', check)!, bindings = mapLayer(cas, 'bindings', check)!, settings = mapLayer(cas, 'settings', check)!
  const ids = Object.keys(cas.capsules)
  expect([...logic.lines.keys()].sort()).toEqual(ids.filter(id => ['logic_graph', 'logic_node'].includes(cas.capsules[id].renderer ?? '')).sort())
  expect([...bindings.lines.keys()].sort()).toEqual(ids.filter(id => {
    const capsule = cas.capsules[id] as unknown as { declaration: { bindings?: unknown[] }; family?: unknown }
    return (capsule.declaration.bindings?.length ?? 0) > 0 || capsule.family !== undefined
  }).sort())
  expect(logic.lines.get('casmachines.popout')).toContain('States: docked, floating')
  expect(settings.settings.some(({ line }) => line.includes('(confidential)') || line.includes('= confidential'))).toBe(true)
  for (const key of new Set([...asked, 'cas.map.layer', 'cas.map.layer_none', 'cas.map.app_settings', 'cas.map.locate', 'cas.map.locate_hidden',
    'cas.map.locate_undrawn', 'cas.map.located_in', 'cas.map.locate_final', 'cas.map.locate_inside_hidden', ...['structure', 'logic', 'bindings', 'settings'].map(each => `cas.map.layers.${each}`)]))
    expect(() => word(key), key).not.toThrow()
  expect(mapSay(() => { throw Error('none') })('cas.map.locate')).toBe('cas.map.locate')
})
