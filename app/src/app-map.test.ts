// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 REQ-0043 ARC-0016 ARC-0020 IMP-0021 IMP-0024 TST-0019 TST-0028
// Ticket 2707: the app map's rows and search (src/app-map.tsx), on small images and on the real CAS image. Every
// capsule gets one row, a home cycle or a home outside the image included; a title comes from its text key and is the
// id when there is none; search ignores case and keeps each match's ancestors.
import { expect, test } from 'vitest'
import casImage from '../cas-image.json'
import { boxTemplate, boxWords, mapMatches, mapRows } from './app-map'
import type { AppImage } from './image'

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
