// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012 TST-0011
// Goal 6 (REQ-0036): one failing capsule never takes the shell down. Each case breaks one field of one capsule entry in
// the CAS image (null, or a value of the wrong type), reads it as the app does and draws it. The shell stays up, the
// rest of the frame is drawn, and the break shows exactly one alert, in its place: on the capsule itself when that is
// drawn; otherwise on the capsule its entry would be drawn in, or on the app root naming it. The structural breaks run
// on four capsules: a page's child, a bar, a header tab and the navigation bar (a container with six children). The
// setting value breaks run on the navigation bar alone: every one takes the same path, whatever the capsule (src/store.ts
// fittedImage takes a value of the wrong type out before anything reads it), so four capsules would only repeat it.
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { hostsFor, readImage, type AppImage, type Capsule } from './image'
import { settingDefinition, shapeMisfit } from './store'
import cas from './fixtures/cas-unlocked'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'

beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const ROOT = 'cas.app'
// Each capsule, its compiled home, and a capsule elsewhere in the frame that must still be drawn.
const TARGETS: [string, string, string][] = [
  ['cas.pages.home.text', 'cas.pages.home', 'cas.header.home'],
  ['cas.bar.bottom', ROOT, 'cas.header.home'],
  ['cas.header.home', 'cas.header', 'cas.header.settings'],
  // Issue #659: CAS's navigation is a group placed in the shell's side bar; the side bar is the bar homed in the shell.
  ['cas.sidebar', 'cas.shell', 'cas.header.home'],
]
// A value Number() and String() can't convert: both conversions throw.
const POISON = { toString: 1, valueOf: 1 }
type Entry = Record<string, any>
type Break = [string, (entry: Entry, capsules: Record<string, Entry>) => void]
const set = (path: string[], value: unknown) => (entry: Entry) => {
  let at = entry
  for (const key of path.slice(0, -1)) at = at[key] ??= {}
  at[path.at(-1)!] = structuredClone(value)
}
const remove = (key: string) => (entry: Entry) => { delete entry[key] }
const each = (field: string, path: string[], values: unknown[]): Break[] =>
  values.map(value => [`${field} ${JSON.stringify(value)}`, set(path, value)])
// The structural fields the frame reads to place, label and draw a capsule. (No home at all is no break: a valid image
// holds capsules placed nowhere, which the frame doesn't draw. Nor is a type id the catalogue doesn't list: a package
// type is drawn by its renderer, and the image carries no package type table to check it against.)
const fields: Break[] = [
  ...each('home', ['home'], [null, 5, 'cas.app', [], {}, POISON, { capsule: 5, host: 'main', revision: 1 }]),
  ['home naming no capsule', (entry: Entry) => { entry.home = { ...entry.home, capsule: 'no.such.capsule' } }],
  ['home naming no host', (entry: Entry) => { entry.home = { ...entry.home, host: 'nohost' } }],
  ['home at another revision', (entry: Entry) => { entry.home = { ...entry.home, revision: 99 } }],
  ...each('settings', ['settings'], [null, 5, 'x', [], POISON]),
  ...each('ports', ['ports'], [null, 5, 'x', {}, [null], [5], [POISON], [{ name: 5, direction: 'in' }]]),
  ['no ports', remove('ports')],
  ...each('text', ['text'], [null, 5, 'x', [], {}, POISON, { title_key: 5 }, { title_key: 'no.such.key' }]),
  ...each('type', ['declaration', 'type'], [null, 5, 'x', [], {}, POISON, { id: 5, version: 1 }]),
  ...each('renderer', ['renderer'], [null, 5, [], {}, POISON, 'no_such_renderer', 'constructor']),
  ...each('content', ['declaration', 'content'], [null, 5, 'x', [], POISON]),
  ...each('renderer props', ['declaration', 'content', 'props'], [null, 5, 'x', [], POISON, { no_such_input: 1 }]),
  ...each('declaration', ['declaration'], [null, 5, 'x']),
]
// Placements that loop back: the capsule homed in itself (for one with no host, a host it doesn't have); and, for one
// that holds capsules, its placement.target naming itself, and it homed in a frame that is homed in it.
const LOOP_PARTNER = 'cas.pages.showcase.full'
const loops = (target: string): Break[] => {
  const host = hostsFor(cas.capsules[target as keyof typeof cas.capsules] as unknown as Capsule)[0]
  const self: Break = ['home in itself', (entry: Entry) => { entry.home = { capsule: target, host: host ?? 'children', revision: 1 } }]
  return host === undefined ? [self] : [self,
    ['placement.target naming itself', (entry: Entry) => {
      entry.settings['placement.target'] = { policy: 'on', layers: { own: { value: `${target}/${host}` } } } }],
    ['home in a frame homed in it', (entry: Entry, capsules: Record<string, Entry>) => {
      entry.home = { capsule: LOOP_PARTNER, host: 'children', revision: 1 }
      capsules[LOOP_PARTNER].home = { capsule: target, host, revision: 1 } }]]
}
// Every catalogue setting, its own value null, unconvertible, or a primitive of the wrong kind.
const settings: Break[] = catalogue.settings.flatMap(({ id, value_type: type }) =>
  [null, POISON, type.kind === 'text' ? 5 : 'x'].map((value): Break => [`setting ${id} ${JSON.stringify(value)}`, (entry: Entry) => {
    if (typeof entry.settings !== 'object' || entry.settings === null) entry.settings = {}
    const old = entry.settings[id] ?? { layers: {} }
    entry.settings[id] = { ...old, policy: 'on', layers: { ...old.layers, own: { value: structuredClone(value) } } }
  }]))
// A value of its setting's type is no break (a ref setting's 'x', say): it may still draw an alert of its own, but never
// more than one.
const fits = (name: string) => {
  const match = /^setting (\S+) (.*)$/.exec(name)
  if (!match) return false
  const type = settingDefinition(cas as unknown as AppImage, match[1])?.value_type
  return !!type && shapeMisfit(type, JSON.parse(match[2])) === undefined
}

const SETTINGS_ON = 'cas.navigation'
// The app capsule's own home and target, looping back to it directly or through a page: it is still the root, the loop
// shows once on it, and nothing else moves.
const app: Break[] = [
  ['home in itself', (entry: Entry) => { entry.home = { capsule: ROOT, host: 'contents', revision: 1 } }],
  ['home in its page', (entry: Entry) => { entry.home = { capsule: 'cas.pages.home', host: 'main', revision: 1 } }],
  ['placement.target naming itself', (entry: Entry) => {
    entry.settings['placement.target'] = { policy: 'on', layers: { own: { value: `${ROOT}/contents` } } } }],
  ['placement.target into its page', (entry: Entry) => {
    entry.settings['placement.target'] = { policy: 'on', layers: { own: { value: 'cas.pages.home/main' } } } }],
]
const cases = [...TARGETS.flatMap(([target, home, witness]) => [...fields, ...loops(target), ...target === SETTINGS_ON ? settings : []]
  .map(([name, edit]) => [`${target}: ${name}`, target, home, witness, name, edit] as const)),
  ...app.map(([name, edit]) => [`${ROOT}: ${name}`, ROOT, ROOT, 'cas.pages.home.text', name, edit] as const)]

test.each(cases)('%s', async (_, target, home, witness, name, edit) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const given = structuredClone(cas) as unknown as { capsules: Record<string, Entry> }
  edit(given.capsules[target], given.capsules)
  const { container } = render(<ImageView image={await readImage(given)} />)
  const at = (id: string) => container.querySelector(`[data-capsule-id="${id}"]`)
  // The shell is up: the root and a capsule elsewhere in the frame are drawn.
  expect(at(ROOT)).not.toBeNull()
  expect(at(witness)).not.toBeNull()
  const alerts = [...container.querySelectorAll('[role="alert"]')].map(alert =>
    ({ place: alert.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'), text: alert.textContent ?? '' }))
  if (fits(name)) expect(alerts.length).toBeLessThanOrEqual(1)
  else expect(alerts).toHaveLength(1)
  for (const { place, text } of alerts) {
    // Drawn, the capsule shows its own alert; not drawn, its place or the root does, naming it.
    if (at(target)) expect(place).toBe(target)
    else {
      expect([home, ROOT]).toContain(place)
      expect(text).toContain(target)
    }
  }
})
