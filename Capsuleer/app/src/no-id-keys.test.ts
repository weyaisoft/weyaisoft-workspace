// @vitest-environment node
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 TST-0013
// Goal 2 (TST-0013): no behaviour is decided by a capsule's id. The shell's code (app/src, without its tests and test
// fixtures) holds no capsule id as a string literal, so it can't single a capsule out by id; what a capsule does comes
// from its document and settings. The ids are every capsule the core catalogue, CAS's sources and both committed images
// define. Expected red on the base commit: cas.header (the About brand), menus.default (Layouts) and keymaps.default (the
// root keymap) were each written in the code.
import { expect, test } from 'vitest'
import core from '../../capsuleer-schemas/catalogue/core.json'
import cas from './fixtures/cas-unlocked'
import demo from '../demo-image.json'

const frame = import.meta.glob<{ id?: unknown }>('../../packages/cas/frame/*.json', { eager: true, import: 'default' })
// The shell's code: every source file in app/src, as its text, without the tests and test fixtures.
const sources = Object.entries(import.meta.glob<string>(['./**/*.{ts,tsx,js,mjs}', '!./**/*.test.*', '!./fixtures/**'],
  { eager: true, query: '?raw', import: 'default' })).map(([path, code]) => ({ file: path.slice(2), code }))
// An id the code may hold, each with the reason: the platform's own capsule, found by id only where the platform must
// not be stood in for by an app's capsule, never to decide what a capsule does.
const ALLOWED: Record<string, string> = {
  'cas.file_save': 'src/dialog.tsx: a file save is approved only by the platform\'s own capsule, so an app\'s capsule with the file_save target never stands in for it',
  'cas.redraw': 'src/redraw.tsx: the redraw banner\'s platform capsules (cas.redraw and cas.redraw.*) are added to an older image that lacks them',
  'platform.settings': 'src/image.ts: the world\'s value of each platform limit is read from the platform\'s own capsule (ARC-0007 point 1), the one place a limit is set, so an app\'s capsule never stands in for it',
}

// A capsule id has a namespace (cas.header, menus.default). A bare word (fields, header, cells, rooms) is only the id of a
// schema example capsule that CAS seeds into its world, and is also a port or key name the code uses (a screen's
// 'fields' port), so it can't tell a capsule named by id from a name that merely equals one.
const ids = new Set<string>([
  ...core.capsules.map(c => c.id), ...Object.keys(cas.capsules), ...Object.keys(demo.capsules),
  ...Object.values(frame).map(doc => doc.id).filter((id): id is string => typeof id === 'string'),
].filter(id => id.includes('.')))
// Each capsule id written as a whole string in single, double or backtick quotes, as file:line id. The ids are looked
// for themselves, so an apostrophe earlier on the line can't hide one.
const literal = new RegExp(`(['"\`])(${[...ids].map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\1`, 'g')
function idLiterals(file: string, code: string): string[] {
  const found: string[] = []
  for (const match of code.matchAll(literal))
    if (!Object.hasOwn(ALLOWED, match[2])) found.push(`${file}:${code.slice(0, match.index).split('\n').length} ${match[2]}`)
  return found
}

test('the search knows the capsules and finds an id written in any quotes', () => {
  for (const id of ['cas.header', 'menus.default', 'keymaps.default', 'cas.app', 'climate.app']) expect(ids.has(id), id).toBe(true)
  expect(idLiterals('probe.ts', "a\nif (id === 'menus.default') x\nb(\"cas.header\") + `keymaps.default`"))
    .toEqual(['probe.ts:2 menus.default', 'probe.ts:3 cas.header', 'probe.ts:3 keymaps.default'])
  expect(idLiterals('probe.ts', "// the header's id is 'cas.header'")).toEqual(['probe.ts:1 cas.header'])
  expect(idLiterals('probe.ts', "text('cas.about.title'); `cas.header.${part}`")).toEqual([])
  // A bare word that equals a schema example's id is a name, not a capsule id; a namespaced id is still caught.
  expect(idLiterals('probe.ts', "port === 'fields'")).toEqual([])
  expect(idLiterals('probe.ts', "id === 'cas.about'")).toEqual(['probe.ts:1 cas.about'])
})

test('no shell code names a capsule by its id', () => {
  expect(sources.map(s => s.file)).toEqual(expect.arrayContaining(['keys.ts', 'menu.tsx', 'renderers.tsx']))
  expect(sources.filter(s => /\.test\.|^fixtures\//.test(s.file))).toEqual([])
  expect(sources.flatMap(s => idLiterals(s.file, s.code))).toEqual([])
})

test('every allowed id is still a capsule and still written in the code', () => {
  const code = sources.map(s => s.code).join('\n')
  for (const [id, reason] of Object.entries(ALLOWED)) {
    expect(ids.has(id), id).toBe(true)
    expect(reason.trim(), id).not.toBe('')
    expect(code.includes(`'${id}'`) || code.includes(`"${id}"`) || code.includes(`\`${id}\``), id).toBe(true)
  }
})
