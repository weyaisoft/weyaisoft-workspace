// trace: REQ-0004 REQ-0006 BRN-0124
// The demo world (scripts/cas.py --world demo): Fernhouse, the plant-care app an agent built through the agent tool from
// the blank world and exported with --export into packages/demo. Loaded as scripts/dev_store.py loads it (the store's
// embedded baseline, then packages/demo as one seed change set with its capsules, text and theme), the store accepts
// the seed and emits an image of the app with its pages, navigation, logic and theme, so the checkout opens it as built.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const KEY = 'a'.repeat(64)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 15, 9)); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/themes/*.json',
  '../../packages/demo/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .map(([path, text]) => [path.replace(/^\.\.\/\.\.\//, ''), text]))
// The baseline in dev_store.world_documents' order: the catalogue files build.rs names, the migrations by number, then
// its folders' files sorted by name.
function baseline(): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const folders = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...folders.flatMap(f => json(`capsuleer-schemas/${f}`))]
  expect(paths.every(p => p in FILES), `the baseline lists files this test didn't read: ${paths.filter(p => !(p in FILES))}`).toBe(true)
  return paths.map(p => [p, FILES[p]])
}
// packages/demo as dev_store.seed_change puts it in: each capsule new, each text entry and theme added, by dev-store.
function seed() {
  const docs = Object.keys(FILES).filter(p => p.startsWith('packages/demo/')).sort().map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'system', id: 'dev-store' }, intent: 'Seed the world with packages/demo',
    base_world_revision: 0, check_only: false, put: docs.filter(d => d.schema === 'capsuleer/capsule@1').map(capsule => ({ capsule, replaces_revision: null })),
    delete: [], text, themes: docs.filter(d => d.schema === 'capsuleer/theme@1') }
}

test('the demo world loads from packages/demo as the agent built it: six pages, one navigation, its logic and its theme', async () => {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: baseline() }), finish: true })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/demo/seed', change_set: JSON.stringify(seed()) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const row = await t.query(api.store.app_image, { key: KEY }) as { revision: number; image: string }
  expect(row.revision).toBe(1)
  const image = JSON.parse(row.image) as { capsules: Record<string, { renderer?: string; family?: { binding?: { key: string } }; declaration?: Record<string, any> }> }
  const drawn = (renderer: string) => Object.keys(image.capsules).filter(id => image.capsules[id].renderer === renderer).sort()
  expect(drawn('page')).toEqual(['blank.history', 'blank.journal', 'blank.map', 'blank.plants', 'blank.prefs', 'blank.today'])
  // One navigation: the bar's tabs, each standing for a page, and no other tab or dock repeating them.
  expect(drawn('tab').map(id => image.capsules[id].family?.binding?.key)).toEqual(['blank.history', 'blank.journal', 'blank.map', 'blank.plants', 'blank.prefs', 'blank.today'])
  // #901: the Map page holds the app map and the History page the store's history, so TST-0004 can follow them on the demo.
  expect([drawn('app_map'), drawn('history')]).toEqual([['blank.map.view'], ['blank.history.list']])
  expect(['blank.map.view', 'blank.history.list'].map(id => image.capsules[id].declaration?.home?.capsule)).toEqual(['blank.map', 'blank.history'])
  expect(drawn('dock')).toEqual([])
  expect(drawn('table')).toEqual(['blank.journal.list', 'blank.plants.list', 'blank.today.list'])
  expect(drawn('chart')).toEqual(['blank.today.moisture'])
  expect(image.capsules['blank.app'].declaration?.values?.['appearance.theme']).toBe('fernhouse')
  expect(Object.keys(image.capsules).filter(id => image.capsules[id].declaration?.logic?.op?.name === 'script').sort())
    .toEqual(['blank.save-note', 'blank.watering-round'])
  // The words that follow the state come from one program, and the texts read its outputs.
  expect(Object.keys((image as { programs?: object }).programs ?? {})).toContain('blank.today-words')
  const output = (id: string, port: string) => image.capsules[id].declaration?.bindings?.find((b: { port: string }) => b.port === port)?.source
  expect([output('blank.first', 'greeting'), output('blank.today.well-card', 'well'), output('blank.today.holiday', 'next_round')]).toEqual([
    { kind: 'output', ref: 'blank.today-words/greeting' }, { kind: 'output', ref: 'blank.today-words/doing_well' },
    { kind: 'output', ref: 'blank.today-words/next_round' }])
  // #742: every seeded date is written as of 15 Nov 2026 in London, so it moves to whatever day the demo is opened.
  const op = (id: string) => image.capsules[id].declaration?.logic?.op
  const dated = ['blank.last-round', 'blank.collection', 'blank.collection-due', 'blank.collection-watered', 'blank.watering-list', 'blank.soil-moisture-2', 'blank.notes']
  expect(dated.map(id => op(id)?.as_of)).toEqual(dated.map(() => ({ date: '2026-11-15', zone: 'Europe/London' })))
  // #743: Mark round done puts the collection to the watered plants, all doing well; Start a new round back to those due.
  const plants = op('blank.watering-round.plants'), bound = (port: string) => image.capsules['blank.watering-round.plants'].declaration?.bindings
    ?.find((b: { port: string }) => b.port === port)?.source.ref
  expect([plants?.name, bound('when'), bound('then'), bound('else')]).toEqual(['select', 'blank.watering-list-shown', 'blank.collection-watered', 'blank.collection-due'])
  expect(op('blank.watering-round.set-collection')).toEqual({ name: 'set', variable: 'blank.collection' })
  expect(op('blank.collection-watered')?.value.map((p: { state: string }) => p.state)).toEqual(Array(8).fill('healthy'))
  expect(op('blank.collection-due')?.value).toEqual(op('blank.collection')?.value)
})
