// @vitest-environment node
// trace: BRN-0017 BRN-0023 BRN-0032 REQ-0035 ARC-0016 IMP-0021 TST-0019
// Ticket 2707: the app map's rows and search (src/app-map.tsx), on small images and on the real CAS image. Every
// capsule gets one row, a home cycle or a home outside the image included; a title comes from its text key and is the
// id when there is none; search ignores case and keeps each match's ancestors.
import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { mapMatches, mapRows } from './app-map'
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
  expect(rows.map(row => row.id).toSorted()).toEqual(['a', 'b', 'c'])
  expect(new Set(rows.map(row => row.id)).size).toBe(3)
  expect([...mapMatches(rows, 'a')].toSorted()).toEqual(['a', 'b'])
})

test('search keeps matches by title or id, ignoring case, with their ancestors; empty keeps all', () => {
  const rows = mapRows(image({ app: {}, 'app.page': { home: 'app' }, 'app.page.note': { home: 'app.page', title: 't' },
    'app.bar': { home: 'app' } }, { t: 'Floating Note' }), 'en-GB')
  expect([...mapMatches(rows, 'NOTE')].toSorted()).toEqual(['app', 'app.page', 'app.page.note'])
  expect([...mapMatches(rows, 'floating')].toSorted()).toEqual(['app', 'app.page', 'app.page.note'])
  expect([...mapMatches(rows, 'app.BAR')].toSorted()).toEqual(['app', 'app.bar'])
  expect([...mapMatches(rows, 'nothing')]).toEqual([])
  expect(mapMatches(rows, '').size).toBe(rows.length)
})

test('the CAS image: one row for each of its capsules', () => {
  const cas = JSON.parse(readFileSync(new URL('../cas-image.json', import.meta.url), 'utf8')) as AppImage
  const rows = mapRows(cas, 'en-GB')
  expect(rows.map(row => row.id).toSorted()).toEqual(Object.keys(cas.capsules).toSorted())
  expect(rows.find(row => row.id === 'cas.pages.map.tree')).toMatchObject({ title: 'Capsules', parent: 'cas.pages.map' })
})
