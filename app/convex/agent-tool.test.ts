// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149 REQ-0007 ARC-0004
// IMP-0003: the agent tool's change operations (scripts/agent-tool/tools.ts) against a real store: the store's Convex
// functions in convex-test's backend with the real store module, holding the blank world as scripts/dev_store.py loads
// it (the baseline crates/capsule-store/build.rs embeds, then packages/blank as its seed change set, then packages/agent
// as its own). Every operation goes through callTool, as the MCP server calls it: the tool's script, from the Agent's
// Tools group, runs in the runtime and the change handler carries out its effect (REQ-0007, capsules.ts); only the
// transport differs (the server speaks Convex's HTTP API with the access key).
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { loadRuntime, type Runtime } from '../src/runtime'
import { known, said, word } from '../src/words'
import { callOperation, readWorld, StoreError, titleOf, type Options, type Store } from '../../scripts/agent-tool/tools.ts'
import { callTool as runTool } from '../../scripts/agent-tool/capsules.ts'
import { mcpServer } from '../../scripts/agent-tool/mcp.ts'
import { httpStore } from '../../scripts/agent-tool/transport.ts'
import { chooseStore, opens, WORLD_DIRS } from '../../scripts/agent-tool/world.ts'
import contracts from '../../capsuleer-schemas/schemas/renderer-contracts.json'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const NOW = Date.UTC(2026, 10, 14, 9)
const KEY = 'a'.repeat(64)
let runtime: Runtime
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  runtime = await loadRuntime(await readFile('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'))
})
const OPTIONS = { agent: 'claude', now: () => NOW }
// One tool call, as the MCP server makes it: the tool script runs in the runtime.
const callTool = (store: Store, options: typeof OPTIONS, name: string, args: Record<string, unknown> = {}) => runTool(store, { ...options, runtime }, name, args)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/themes/*.json',
  '../../packages/{blank,agent,platform}/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .map(([path, text]) => [path.replace(/^\.\.\/\.\.\//, ''), text]))
// The blank world's documents in dev_store.world_documents' order: the baseline's catalogue files, its migrations by
// number, then its folders' files, each folder's files sorted by name.
function blankWorld(): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const folders = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...folders.flatMap(f => json(`capsuleer-schemas/${f}`))]
  expect(paths.every(p => p in FILES), `the baseline lists files this test didn't read: ${paths.filter(p => !(p in FILES))}`).toBe(true)
  return paths.map(p => [p, FILES[p]])
}
// A package as dev_store.seed_change puts it in: each capsule new (one with no home in home's contents host, as agent_seed
// puts packages/agent's Agent in the app root), each text entry added, by dev-store, on revision base.
function seedChange(folder = 'packages/blank', base = 0, home?: string) {
  const docs = Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort().map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'system', id: 'dev-store' }, intent: `Seed the world with ${folder}`,
    base_world_revision: base, check_only: false, put: docs.filter(d => d.schema === 'capsuleer/capsule@1')
      .map(capsule => ({ capsule: home !== undefined && !('home' in capsule) ? { ...capsule, home: { capsule: home, host: 'contents' } } : capsule, replaces_revision: null })),
    delete: [], text }
}

async function loaded() {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: blankWorld() }), finish: true })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/blank/seed', change_set: JSON.stringify(seedChange()) })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/agent/seed', change_set: JSON.stringify(seedChange('packages/agent', 1, 'blank.app')) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  return t
}
type T = Awaited<ReturnType<typeof loaded>>
// The store as the tool reaches it: each call with the access key, a refusal a StoreError holding the store's reason,
// and the scheduled jobs (the image emit) run after each write, as the live backend runs them.
function storeOf(t: T): Store {
  const fn = (name: string) => (api.store as Record<string, any>)[name]
  return {
    query: (name, args) => t.query(fn(name), { key: KEY, ...args }),
    mutation: async (name, args) => {
      try { await t.mutation(fn(name), { key: KEY, ...args }) } catch (error) { throw new StoreError((error as { data?: unknown }).data ?? (error as Error).message) }
      await t.finishAllScheduledFunctions(vi.runAllTimers)
    },
  }
}
const revision = async (t: T) => (await t.query(api.store.read_world_revision, {}) as { world_revision: number }).world_revision
// The world's capsules and en-GB text as the store gives them.
async function world(t: T) {
  const reply = JSON.parse(await t.query(api.store.client_world, { key: KEY, profile: null }) as string) as { documents: [string, string][] }
  const capsules = new Map<string, any>(), text = new Map<string, string>()
  for (const [, source] of reply.documents) {
    const doc = JSON.parse(source)
    if (doc?.schema === 'capsuleer/capsule@1') capsules.set(doc.id, doc)
    if (doc?.schema === 'capsuleer/text@1' && doc.locale === 'en-GB') for (const [k, v] of Object.entries(doc.entries)) text.set(k, v as string)
  }
  return { capsules, text }
}

test('an agent builds, refuses, undoes and deletes through the tool, each change its own checked set in History', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  // list_types: the drawable types from the running world's catalogue, and the settings a type takes.
  expect((await ok('list_types')).types.map((type: { type: string }) => type.type)).toEqual(expect.arrayContaining(['panel', 'group', 'bar', 'text', 'tab']))
  const panel = await ok('list_types', { type: 'panel' })
  const place = panel.settings.find((s: { id: string }) => s.id === 'layout.place_contents')
  expect(place.value_type.values).toEqual(['start', 'centre', 'fill'])
  // Each setting says what it does, in the catalogue's own words, so an agent can pick one without guessing (TST-0002).
  expect([place.label, place.help]).toEqual(['Place contents', expect.stringContaining('fill stretches it to fill the capsule')])
  expect(panel.hosts.map((h: { name: string }) => h.name)).toEqual(['children'])

  // The first capsule made a panel that fills the screen and renamed Viewport; app 1 created in it, then main, and app 1
  // moved into main, which shows two columns.
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  await ok('rename', { capsule: 'blank.first', name: 'Viewport' })
  await ok('set_setting', { capsule: 'blank.app', setting: 'layout.place_contents', value: 'fill' })
  const app = await ok('create', { type: 'panel', parent: 'blank.first', name: 'app 1', intent: 'The first app the owner opens.',
    description: 'A panel standing for app 1 on the start screen.' })
  const main = await ok('create', { type: 'panel', parent: 'blank.first', name: 'main', intent: 'The content area under the banner.',
    description: 'Takes the rest of the screen and centres the apps in it.', settings: { 'layout.place_contents': 'centre' } })
  expect([app.capsule, main.capsule, app.host]).toEqual(['blank.app-1', 'blank.main', 'children'])
  await ok('move', { capsule: app.capsule, into: main.capsule })
  await ok('set_setting', { capsule: main.capsule, setting: 'layout.columns', value: 2 })
  let held = await world(t)
  expect(held.capsules.get('blank.first').type).toEqual({ id: 'panel', version: 1 })
  expect(held.text.get('blank.first.title')).toBe('Viewport')
  const made = held.capsules.get(app.capsule)
  expect(made).toMatchObject({ type: { id: 'panel', version: 1 }, revision: 2, owner: { kind: 'agent', id: 'claude' },
    origin: { made_by: { kind: 'agent', id: 'claude' }, created_ms: NOW }, home: { capsule: main.capsule, host: 'children' },
    text: { title_key: 'blank.app-1.title', intent: 'The first app the owner opens.', description: 'A panel standing for app 1 on the start screen.' } })
  expect(held.text.get('blank.app-1.title')).toBe('app 1')
  expect(held.capsules.get(main.capsule).values).toEqual({ 'layout.place_contents': 'centre', 'layout.columns': 2 })

  // A change the compiler refuses comes back as its reason, and nothing is written.
  const before = await revision(t)
  const refused = await call('set_setting', { capsule: main.capsule, setting: 'layout.columns', value: 99 })
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toMatch(/^The store refused this change; nothing was written\.\nblank\.main: .*99 is outside 1\.\.12/)
  expect(await revision(t)).toBe(before)
  // A request the tool can see is wrong never reaches the store.
  expect((await call('create', { type: 'panel', parent: 'blank.nowhere', name: 'x', intent: 'Nothing at all here.', description: 'A capsule with no parent to go in.' })).content[0].text)
    .toBe('There is no capsule "blank.nowhere" in this world.')

  // Undo takes back the agent's last change, then the one before: the columns, then the move.
  expect(await ok('undo')).toEqual({ undid: before, intent: 'Set layout.columns of main to 2' })
  expect((await world(t)).capsules.get(main.capsule).values).toEqual({ 'layout.place_contents': 'centre' })
  expect((await ok('undo')).intent).toBe('Move app 1 into main')
  expect((await world(t)).capsules.get(app.capsule).home).toEqual({ capsule: 'blank.first', host: 'children' })

  // Delete takes a capsule and what it holds; main holds nothing now.
  await ok('move', { capsule: app.capsule, into: main.capsule })
  expect(await ok('delete', { capsule: main.capsule })).toMatchObject({ deleted: [app.capsule, main.capsule] })
  held = await world(t)
  expect([held.capsules.has(app.capsule), held.capsules.has(main.capsule)]).toEqual([false, false])

  // History: every change after the seeds is the agent's, the undos among them.
  const history = await t.query(api.store.history, { key: KEY, limit: 50, person: null }) as { name: string; made_by: { kind: string; id: string }; intent: string }[]
  expect(history.slice(-2).map(entry => [entry.made_by, entry.intent])).toEqual([[{ kind: 'system', id: 'dev-store' }, 'Seed the world with packages/agent'],
    [{ kind: 'system', id: 'dev-store' }, 'Seed the world with packages/blank']])
  expect(history.slice(0, -2).every(entry => entry.made_by.kind === 'agent' && entry.made_by.id === 'claude')).toBe(true)
  expect(history.slice(0, 4).map(entry => entry.intent)).toEqual(['Delete main and the 1 capsule inside it', 'Move app 1 into main',
    'Undo revision 8', 'Undo revision 9'])
})

// FAIL-0164 (PR 1105's live check): asked for a table showing labels for stored codes, the agent found a table's props
// only by setting a made-up one and reading the refusal, and never found the one that labels values.
test("FAIL-0164: list_types with a type gives its renderer's props, each with its purpose, value type and default", async () => {
  const t = await loaded()
  const store = storeOf(t)
  const listed = await callTool(store, OPTIONS, 'list_types', { type: 'table' })
  expect(listed.isError, listed.content[0].text).toBeFalsy()
  const table = JSON.parse(listed.content[0].text)
  const names = table.props.map((p: { name: string }) => p.name)
  expect(names).toEqual(Object.keys(contracts.const.renderers.table.props))
  expect(names).toEqual(expect.arrayContaining(['label_keys', 'tones']))
  const tones = table.props.find((p: { name: string }) => p.name === 'tones')
  expect(tones).toEqual({ name: 'tones', purpose: contracts.const.renderers.table.props.tones.purpose,
    value_type: contracts.const.renderers.table.props.tones.value_type, default: {} })
})

test('REQ-0010 step 4: the agent changes a platform limit with set_setting on platform.settings, refused outside its range, and undo takes it back', async () => {
  const t = await loaded()
  // packages/platform as dev_store.platform_seed puts it in after packages/agent: platform.settings at the top level.
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/platform/seed', change_set: JSON.stringify(seedChange('packages/platform', 2)) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  const before = await revision(t)
  // Outside the range, which the shipped catalogue states (measured, catalogue 16): refused with it, nothing written.
  const { min, max } = (JSON.parse(FILES['capsuleer-schemas/catalogue/settings.json']).settings as { id: string; value_type: { min: number; max: number } }[])
    .find(entry => entry.id === 'data.list_items')!.value_type
  const refused = await call('set_setting', { capsule: 'platform.settings', setting: 'data.list_items', value: max + 1 })
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toContain(`platform.settings: integer outside declared bounds: ${max + 1} is outside ${min}..${max}`)
  expect(await revision(t)).toBe(before)
  // Inside it: one checked change through apply_change_set, made by the agent, listed in History.
  const done = await call('set_setting', { capsule: 'platform.settings', setting: 'data.list_items', value: 2100 })
  expect(done.isError, done.content[0].text).toBeFalsy()
  expect((await world(t)).capsules.get('platform.settings').values).toEqual({ 'placement.shown': false, 'data.list_items': 2100 })
  const [last] = await t.query(api.store.history, { key: KEY, limit: 1, person: null }) as { made_by: { kind: string; id: string }; intent: string }[]
  expect(last.made_by).toEqual({ kind: 'agent', id: 'claude' })
  // The image the next run reads carries it on platform.settings.
  const image = JSON.parse((await t.query(api.store.app_image, { key: KEY }) as { image: string }).image)
  expect(image.capsules['platform.settings'].settings['data.list_items'].layers.own.value).toBe(2100)
  // Undo takes it back to the catalogue default.
  const undone = await call('undo')
  expect(undone.isError, undone.content[0].text).toBeFalsy()
  expect((await world(t)).capsules.get('platform.settings').values).toEqual({ 'placement.shown': false })
})

test("an agent's first changes to the seed's first capsule undo back to the seed (issue 687)", async () => {
  const t = await loaded()
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const seed = await world(t)
  // The walkthrough's first step: the first capsule renamed Viewport and made a panel, each then undone.
  await ok('rename', { capsule: 'blank.first', name: 'Viewport' })
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  expect((await ok('undo')).intent).toBe('Set type of Viewport to "panel"')
  expect((await world(t)).capsules.get('blank.first').type).toEqual({ id: 'text', version: 1 })
  expect((await ok('undo')).intent).toMatch(/^Rename /)
  const back = await world(t)
  expect(back.text.get('blank.first.title')).toBe('This is your first capsule. Tell your agent what you would like to do with it.')
  expect(back.text).toEqual(seed.text)
})

test("the store's reason reaches the agent without the access key, though Convex's argument errors quote it", async () => {
  // The live backend's reply to an undo_change_set with a field its deployed functions don't take (recorded, key swapped).
  const reply = { status: 'error', errorMessage: `[Request ID: 7cd0d9d64738ae8e] Server Error\nArgumentValidationError: Object contains extra field \`maker\` that is not in the validator.\n\nObject: {key: "${KEY}", maker: "agent", profile: "claude", revision: 3.0}\nValidator: v.object({key: v.optional(v.string()), profile: v.string(), revision: v.float64()})\n` }
  const store = httpStore('http://127.0.0.1:3299', KEY, async () => new Response(JSON.stringify(reply)))
  const history = { query: async () => [{ revision: 3, name: 'agent.create', made_by: { kind: 'agent', id: 'claude' }, intent: 'Create panel "main" in Viewport' }] }
  // The undo operation itself, as the change handler runs it for the undo tool's effect.
  const result = await callOperation({ ...store, ...history }, OPTIONS, 'undo')
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain('extra field `maker`')
  expect(result.content[0].text).not.toContain(KEY)
})

test("the tool changes the blank world it is told to, never CAS's world because CAS started last (issue 681)", () => {
  // The records scripts/cas.py keeps: CAS's in temp/cas, the blank world's in temp/cas-blank, both answering.
  const cas = { dir: 'temp/cas', key: 'c'.repeat(64), record: { backend: { port: 3210, db: 'capsuleer-dev' }, databases: { 'capsuleer-dev': { world: 'cas' } } } }
  const blank = { dir: 'temp/cas-blank', key: KEY, record: { backend: { port: 3299, db: 'capsuleer-blank' }, databases: { 'capsuleer-blank': { world: 'blank' } } } }
  expect(chooseStore('blank', [cas, blank])).toEqual({ server: 'http://127.0.0.1:3299', db: 'capsuleer-blank', world: 'blank', key: KEY, dir: 'temp/cas-blank' })
  expect(chooseStore('blank', [blank, cas]).db).toBe('capsuleer-blank')
  expect(() => chooseStore('blank', [cas])).toThrow("The blank world isn't running, so nothing was changed")
  // A store recorded before worlds were named holds CAS's world.
  expect(() => chooseStore('blank', [{ ...blank, record: { backend: blank.record.backend } }])).toThrow("isn't running")
  expect(() => chooseStore('blank', [blank, { ...blank, dir: 'temp/dev-store-blank' }])).toThrow('set CAS_DATA_DIR')
  expect(() => chooseStore('toString', [cas, blank])).toThrow('CAS_WORLD is "toString"; it must be one of blank, cas, demo, tempo,')
  expect(chooseStore('cas', [cas, blank]).db).toBe('capsuleer-dev')
  // REQ-0009: an app exported into packages/apps opens as a world of its own, and CAS_WORLD names it (PR 907 review).
  const tempo = { dir: 'temp/cas-tempo', key: KEY, record: { backend: { port: 3700, db: 'capsuleer-tempo' }, databases: { 'capsuleer-tempo': { world: 'tempo' } } } }
  expect(chooseStore('tempo', [cas, blank, tempo])).toEqual({ server: 'http://127.0.0.1:3700', db: 'capsuleer-tempo', world: 'tempo', key: KEY, dir: 'temp/cas-tempo' })
  expect(WORLD_DIRS.tempo).toEqual(['temp/cas-tempo', 'temp/dev-store-tempo'])
})

test("a blank world's record left behind doesn't count when CAS's store answers on its port", async () => {
  // The blank world was killed without --stop and CAS started on its port: that store isn't the record's.
  const t = await loaded()
  const named = (name: string): typeof fetch => async () => new Response(name)
  const server = 'http://127.0.0.1:3299'
  expect(await opens(server, 'capsuleer-blank', storeOf(t), named('capsuleer-blank'))).toBe(true)
  // CAS's store gives its own name, so it is never sent the blank world's key.
  const sent: string[] = []
  expect(await opens(server, 'capsuleer-blank', { ...storeOf(t), query: async name => { sent.push(name); return null } }, named('capsuleer-dev'))).toBe(false)
  expect(sent).toEqual([])
  // Another folder's store of the same name refuses this folder's key.
  expect(await opens(server, 'capsuleer-blank', { ...storeOf(t), query: (name, args) => t.query((api.store as Record<string, any>)[name], { ...args, key: 'b'.repeat(64) }) }, named('capsuleer-blank'))).toBe(false)
  const page: typeof fetch = async () => new Response('<html>not a store</html>')
  expect(await opens(server, 'capsuleer-blank', httpStore(server, KEY, page), page)).toBe(false)
})

test('an agent gives an app its own theme, a navigation of pages, text its content names and words of its own', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  // A theme of its own, with every token the light theme has; the app takes it. Saving it again steps its version.
  const light = (await readWorld(store)).themes.get('light')!
  const tokens = { ...light.tokens, accent: { kind: 'colour', value: '#2c6a4c' } }
  expect(await ok('add_theme', { id: 'fern', label: 'Fern', colour_scheme: 'light', tokens })).toMatchObject({ theme: 'fern', version: 1 })
  await ok('set_setting', { capsule: 'blank.app', setting: 'appearance.theme', value: 'fern' })
  expect(await ok('add_theme', { id: 'fern', label: 'Fern', colour_scheme: 'light', tokens: { ...tokens, radius: { kind: 'px', value: 14 } } }))
    .toMatchObject({ version: 2 })
  let held = await readWorld(store)
  expect([held.themes.get('fern')!.tokens.radius, held.text.get('theme.fern'), held.capsules.get('blank.app')!.values['appearance.theme']])
    .toEqual([{ kind: 'px', value: 14 }, 'Fern', 'fern'])
  // A theme CAS ships is every person's, so the store refuses to replace it.
  expect((await call('add_theme', { id: 'light', label: 'Mine', tokens })).content[0].text).toMatch(/R_THEME_SHIPPED|ships with CAS/)

  // A bar of tabs, each standing for a page: the tab is a member of the bar's family bound to that page.
  await ok('create', { type: 'bar', parent: 'blank.app', name: 'Pages', id: 'blank.nav', intent: 'Move between the pages from one place.',
    description: 'The left bar with one tab for each page.', settings: { 'layout.edge': 'left' } })
  await ok('create', { type: 'page', parent: 'blank.app', name: 'Home', id: 'blank.home', intent: 'The first page of the app.', description: 'Shown first; the Home tab stands for it.' })
  await ok('create', { type: 'tab', parent: 'blank.nav', name: 'Home', id: 'blank.nav.home', stands_for: 'blank.home',
    intent: 'Open the Home page from the bar.', description: 'The navigation entry for Home.' })
  expect((await call('create', { type: 'tab', parent: 'blank.nav', name: 'Bad', stands_for: 'blank.nav', intent: 'Stand for something.',
    description: 'A tab that names a bar, not a page.' })).content[0].text).toBe("blank.nav isn't a page, so nothing can stand for it as a navigation entry.")

  // Text of the capsule's own for what its content names by key, and its intent and description in new words.
  expect((await ok('set_text', { capsule: 'blank.home', name: 'label.note', value: 'Note' })).key).toBe('blank.home.label.note')
  await ok('set_setting', { capsule: 'blank.home', setting: 'text.intent', value: 'The page the app opens on.' })
  await ok('set_setting', { capsule: 'blank.home', setting: 'text.description', value: 'Opened by the Home tab in the left bar.' })
  held = await readWorld(store)
  expect(held.capsules.get('blank.nav.home')!.family).toEqual({ of: 'blank.nav', binding: { kind: 'record', key: 'blank.home' } })
  expect([held.text.get('blank.home.label.note'), held.capsules.get('blank.home')!.text.intent, held.capsules.get('blank.home')!.text.description])
    .toEqual(['Note', 'The page the app opens on.', 'Opened by the Home tab in the left bar.'])
})

test('FAIL-0114: create takes content props in its settings, so a choice input starts with its kind and its choices', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  for (const [v, label] of [['one', 'One star'], ['five', 'Five stars']]) await ok('set_text', { capsule: 'blank.first', name: `rate.${v}`, value: label })
  const choices = [{ value: 'one', label_key: 'blank.first.rate.one' }, { value: 'five', label_key: 'blank.first.rate.five' }]
  await ok('create', { type: 'input', parent: 'blank.app', id: 'blank.rate', name: 'Rating', intent: 'Rates the chosen book.',
    description: 'A choice of stars; choosing one rates the book.', settings: { 'placement.order': 2, 'content.props.kind': 'choice', 'content.props.choices': choices } })
  const held = (await readWorld(store)).capsules.get('blank.rate')!
  expect([held.values, held.content]).toEqual([{ 'placement.order': 2 }, { props: { kind: 'choice', choices } }])
  // One setting at a time can't get there: a choice input needs its choices, and a text input takes none.
  await ok('create', { type: 'input', parent: 'blank.app', id: 'blank.rate-2', name: 'Rating 2', intent: 'Rates the chosen book.',
    description: 'The same input made one setting at a time.' })
  expect((await call('set_setting', { capsule: 'blank.rate-2', setting: 'content.props.kind', value: 'choice' })).content[0].text).toMatch(/lists at least one choice/)
  expect((await call('set_setting', { capsule: 'blank.rate-2', setting: 'content.props.choices', value: choices })).content[0].text).toMatch(/text input takes no choices/)
})

test('FAIL-0122: an agent sets an input\'s kind and choices together in one change, as neither alone passes', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await ok('create', { type: 'input', parent: 'blank.app', name: 'Paid by', id: 'blank.paid-by', intent: 'Choose who paid the bill.',
    description: 'A choice of the housemates; the bill form reads it.' })
  for (const who of ['priya', 'tom']) await ok('set_text', { capsule: 'blank.paid-by', name: who, value: who === 'tom' ? 'Tom' : 'Priya' })
  const choices = ['priya', 'tom'].map(value => ({ value, label_key: `blank.paid-by.${value}` }))
  // One prop at a time is refused either way round: a text input takes no choices, and a choice input needs some.
  const at = await revision(t)
  expect((await call('set_setting', { capsule: 'blank.paid-by', setting: 'content.props.choices', value: choices })).content[0].text).toContain('a text input takes no choices')
  expect((await call('set_setting', { capsule: 'blank.paid-by', setting: 'content.props.kind', value: 'choice' })).content[0].text).toContain('a choice input lists at least one choice')
  expect(await revision(t)).toBe(at)
  // Together, as one object, they pass in one change; a null takes a prop away in the same way.
  await ok('set_setting', { capsule: 'blank.paid-by', setting: 'content.props', value: { kind: 'choice', choices } })
  expect(await revision(t)).toBe(at + 1)
  expect((await readWorld(store)).capsules.get('blank.paid-by')!.content.props).toEqual({ kind: 'choice', choices })
  await ok('set_setting', { capsule: 'blank.paid-by', setting: 'content.props', value: { kind: 'text', choices: null } })
  expect((await readWorld(store)).capsules.get('blank.paid-by')!.content.props).toEqual({ kind: 'text' })
  // Anything but an object of props is refused before the store.
  expect((await call('set_setting', { capsule: 'blank.paid-by', setting: 'content.props', value: ['kind'] })).content[0].text)
    .toBe('content.props takes an object of props by name, such as {"kind": "choice", "choices": [...]}; null takes one away.')
})

// REQ-0007: the agent tool is described by the world's own Agent capsule. The MCP server (mcp.ts) over this store, as
// server.ts runs it over stdio: its instructions are the Skills group's text, its tools the Tools group's scripts.
function serverOn(t: T) {
  const store = storeOf(t), sent: unknown[] = []
  const server = mcpServer({ agent: 'claude', now: () => NOW, running: async () => ({ store, label: 'blank (test)' }), runtime: async () => runtime,
    send: message => sent.push(message) })
  const tools = async () => (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) as { tools: { name: string; description: string; inputSchema: any }[] }).tools
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) as { content: { text: string }[]; isError?: boolean }
    return { error: result.isError === true, text: result.content[0].text, world: result.content.at(-1)!.text }
  }
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.error, result.text).toBe(false)
    return JSON.parse(result.text)
  }
  const changed = () => sent.filter(m => (m as { method?: string }).method === 'notifications/tools/list_changed').length
  return { server, tools, call, ok, changed }
}
const AGENT_TEXT = JSON.parse(FILES['packages/agent/text.en-GB.json']).entries as Record<string, string>
// The packaged skills, joined as the instructions are: the builder skill, the skill about the agent's own skills, then
// the chat skill (REQ-0014).
const PACKAGED_SKILLS = `${AGENT_TEXT['agent.claude.skills.build.body']}

${AGENT_TEXT['agent.claude.skills.own.body']}

${AGENT_TEXT['agent.claude.skills.chat.body']}`
const OPERATIONS = ['add_call', 'add_input', 'add_output', 'add_rule', 'add_script', 'add_secret', 'add_step', 'add_theme', 'add_trigger', 'add_variable', 'bind', 'change_logic',
  'change_variable', 'create', 'delete', 'list_types', 'move', 'order', 'positions', 'remove_logic', 'rename', 'screenshot', 'set_setting', 'set_text',
  'set_value', 'tree', 'undo', 'wire']

test("the tool list and the instructions are the Agent's capsules, and the agent's change to its own tool reaches tools/list", async () => {
  const t = await loaded()
  const { server, tools, call, ok, changed } = serverOn(t)
  const init = await server.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) as { capabilities: any; instructions: string }
  expect(init.capabilities.tools).toEqual({ listChanged: true })
  expect(init.instructions).toBe(PACKAGED_SKILLS)

  // One tool per script in agent.claude.tools, named by its title, described by its intent and description, taking its in
  // ports: a JSON text argument (create's settings) takes any JSON value.
  let list = await tools()
  expect(list.map(tool => tool.name).sort()).toEqual(OPERATIONS)
  const script = JSON.parse(FILES['packages/agent/agent.claude.tools.create.json'])
  const create = list.find(tool => tool.name === 'create')!
  expect(create.description).toBe(`${script.text.intent}\n\n${script.text.description}`)
  expect(create.inputSchema.required).toEqual(['type', 'parent', 'name', 'intent', 'description'])
  expect(create.inputSchema.properties.type).toEqual({ type: 'string', description: 'A type id.' })
  expect(create.inputSchema.properties.settings).toEqual({ description: 'Any JSON value: the tool sends its JSON text to the operation.' })
  expect(Object.keys(create.inputSchema.properties)).toEqual(['type', 'parent', 'name', 'intent', 'description', 'host', 'settings', 'stands_for', 'id'])
  expect(changed()).toBe(0)

  // The agent rewrites its rename tool's description, then renames the tool itself: each is a change to its own capsules,
  // and the agent is told the list changed, which then gives the new words.
  const words = 'Gives a capsule a new title, the name people see, in one checked change.'
  expect((await call('set_setting', { capsule: 'agent.claude.tools.rename', setting: 'text.description', value: words })).world).toBe('World: blank (test)')
  expect(changed()).toBe(1)
  list = await tools()
  expect(list.find(tool => tool.name === 'rename')!.description).toBe(`Change a capsule's title, the name people see.\n\n${words}`)
  expect(await ok('set_text', { capsule: 'agent.claude.tools.rename', name: 'title', value: 'retitle' })).toMatchObject({ key: 'agent.claude.tools.rename.title' })
  expect(changed()).toBe(2)
  list = await tools()
  expect(list.map(tool => tool.name)).toContain('retitle')
  expect(list.map(tool => tool.name)).not.toContain('rename')
  // The renamed tool runs as before; nothing changed in the tools, so no notice.
  await ok('retitle', { capsule: 'blank.first', name: 'Viewport' })
  expect(changed()).toBe(2)
  await server.check()
  expect(changed()).toBe(2)
  // Undo takes back the rename of the capsule, then of the tool, then its description.
  await ok('undo')
  expect((await ok('undo')).intent).toMatch(/^Change text agent\.claude\.tools\.rename\.title/)
  expect(changed()).toBe(3)
  await ok('undo')
  expect(changed()).toBe(4)
  expect((await tools()).find(tool => tool.name === 'rename')!.description).toBe(`${JSON.parse(FILES['packages/agent/agent.claude.tools.rename.json']).text.intent}\n\n${JSON.parse(FILES['packages/agent/agent.claude.tools.rename.json']).text.description}`)
})

test("the agent adds a skill, a text capsule in its Skills group, and its words follow the two packaged skills in the instructions", async () => {
  const t = await loaded()
  const { server, ok } = serverOn(t)
  const instructions = async () => (await server.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) as { instructions: string }).instructions
  expect(await instructions()).toBe(PACKAGED_SKILLS)
  // The second packaged skill tells it where its skills are and the steps used below.
  for (const word of ['agent.claude.skills', 'create', 'set_text', 'content.props.body_key', 'placement.order']) expect(AGENT_TEXT['agent.claude.skills.own.body']).toContain(word)
  await ok('create', { type: 'text', parent: 'agent.claude.skills', name: 'Notes', id: 'agent.claude.skills.notes',
    intent: 'What the agent has learned about this world.', description: 'A skill kept beside the packaged ones.' })
  const words = 'Pages in this world are named by their purpose.'
  expect((await ok('set_text', { capsule: 'agent.claude.skills.notes', name: 'body', value: words })).key).toBe('agent.claude.skills.notes.body')
  await ok('set_setting', { capsule: 'agent.claude.skills.notes', setting: 'content.props.body_key', value: 'agent.claude.skills.notes.body' })
  await ok('set_setting', { capsule: 'agent.claude.skills.notes', setting: 'placement.order', value: 2 })
  expect(await instructions()).toBe(`${PACKAGED_SKILLS}\n\n${words}`)
})

test("only scripts in the Agent's Tools group are tools, and a tool or operation that can't be offered is left out with its reason", async () => {
  const t = await loaded()
  const { tools, call, ok } = serverOn(t)
  // The tree tool's script moved out of Tools, into the Agent itself, is no tool: tree is left out, and a call says why.
  await ok('move', { capsule: 'agent.claude.tools.tree', into: 'agent.claude' })
  expect((await tools()).map(tool => tool.name)).not.toContain('tree')
  const tree = await call('tree')
  expect(tree.error).toBe(true)
  expect(tree.text).toMatch(/^There is no tool tree; the tools are /)
  expect(tree.text).toContain('The tree operation has no tool script in agent.claude.tools, so it isn\'t offered.')
  // A tool script whose effect step is taken away has no operation behind it.
  await ok('remove_logic', { capsule: 'agent.claude.tools.delete.do' })
  expect((await tools()).map(tool => tool.name)).not.toContain('delete')
  expect((await call('delete', { capsule: 'blank.first' })).text).toContain('Tool script agent.claude.tools.delete is left out: no operation is behind it')
  // A tool script whose name isn't a tool name is left out.
  await ok('set_setting', { capsule: 'agent.claude.tools.move', setting: 'text.title', value: 'move it' })
  const listed = await tools()
  expect(listed.map(tool => tool.name)).not.toContain('move')
  expect((await call('move', { capsule: 'blank.first', into: 'blank.app' })).text).toContain('Tool script agent.claude.tools.move is left out: its name "move it" isn\'t a tool name')
  expect(listed).toHaveLength(OPERATIONS.length - 3)
})

test('tool calls run one at a time, so two at once both change the world, each at the revision the other left', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const before = await revision(t)
  const [renamed, set] = await Promise.all([callTool(store, OPTIONS, 'rename', { capsule: 'blank.first', name: 'Viewport' }),
    callTool(store, OPTIONS, 'set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })])
  expect([renamed.isError, set.isError], `${renamed.content[0].text}\n${set.content[0].text}`).toEqual([undefined, undefined])
  expect(await revision(t)).toBe(before + 2)
})

// IMP-0010: the same operations made by a person, as the Map page's canvas runs them (src/map-operations.ts): History
// lists each as that person's, the person's own undo_change_set takes it back, and the agent's undo leaves it alone.
const PERSON = { person: 'owner', now: () => NOW }
async function asPerson(store: Store, name: string, args: Record<string, unknown> = {}) {
  const result = await callOperation(store, PERSON, name, args)
  expect(result.isError, result.content[0].text).toBeFalsy()
  return JSON.parse(result.content[0].text)
}
type Entry = { revision: number; name: string; made_by: { kind: string; id: string }; intent: string }

test("a person's operation is listed in History as theirs and undone by their own undo, not the agent's", async () => {
  const t = await loaded()
  const store = storeOf(t)
  const plan = await asPerson(store, 'create', { type: 'group', parent: 'blank.app', name: 'Plan', intent: 'The ideas for the next release.',
    description: 'A group holding the plan of linked ideas.', settings: { 'placement.map_position': { x: 120, y: 80 } } })
  await asPerson(store, 'set_setting', { capsule: plan.capsule, setting: 'placement.map_position', value: { x: 300, y: 40 } })
  const count = await asPerson(store, 'add_variable', { name: 'Count', attach_to: 'blank.first', value_type: { kind: 'int', min: 0, max: 1000 }, value: 0,
    intent: 'How many ideas the plan holds.', description: 'A number the plan page shows beside its title.' })
  let held = await world(t)
  const made = { kind: 'person', id: 'owner' }
  expect(held.capsules.get(plan.capsule)).toMatchObject({ owner: made, origin: { made_by: made, created_ms: NOW }, values: { 'placement.map_position': { x: 300, y: 40 } } })
  expect(held.capsules.get(count.variable)).toMatchObject({ owner: made, origin: { made_by: made } })
  const history = await t.query(api.store.history, { key: KEY, limit: 3, person: null }) as Entry[]
  expect(history.map(e => [e.name, e.made_by, e.intent])).toEqual([['person.add_variable', made, expect.stringContaining('Add variable "Count"')],
    ['person.set_setting', made, 'Set placement.map_position of Plan to {"x":300,"y":40}'], ['person.create', made, 'Create group "Plan" in New world']])

  // The agent has no change of its own here, so its undo takes none of the person's.
  const agentUndo = await callOperation(store, OPTIONS, 'undo')
  expect([agentUndo.isError, agentUndo.content[0].text]).toEqual([true, 'claude has no change of its own left to undo in this world.'])
  // The person's undo, as History's Undo makes it (src/store.ts undoChangeSet): the position goes back.
  await t.mutation(api.store.undo_change_set, { key: KEY, revision: history[1].revision, profile: 'owner' })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  held = await world(t)
  expect(held.capsules.get(plan.capsule).values).toEqual({ 'placement.map_position': { x: 120, y: 80 } })
  // And through the undo operation made by the person: their last change left, the variable.
  expect(await asPerson(store, 'undo')).toEqual({ undid: history[0].revision, intent: history[0].intent })
  expect((await world(t)).capsules.has(count.variable)).toBe(false)
})

test('a delete takes every link naming what it deletes in the same revision, and its intent counts them', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const plan = (await asPerson(store, 'create', { type: 'group', parent: 'blank.app', name: 'Plan', intent: 'The ideas for the next release.',
    description: 'A group holding the plan of linked ideas.' })).capsule
  const idea = async (name: string) => (await asPerson(store, 'create', { type: 'text', parent: plan, name, intent: `An idea in the plan: ${name}.`,
    description: 'One idea of the plan, drawn as a box on the canvas.' })).capsule
  const [a, b, c] = [await idea('Idea A'), await idea('Idea B'), await idea('Idea C')]
  const link = async (name: string, from: string, to: string, relation: string, parent = plan) => (await asPerson(store, 'create', { type: 'text', parent, name,
    intent: `A link: ${name}.`, description: 'Joins two ideas of the plan, drawn as a labelled curve.',
    settings: { 'structure.link_from': from, 'structure.link_to': to, 'structure.link_relation': relation } })).capsule
  const ab = await link('A needs B', a, b, 'depends_on')
  const ca = await link('C is part of A', c, a, 'part_of')
  const bc = await link('B needs C', b, c, 'depends_on')

  const before = await revision(t)
  const deleted = await asPerson(store, 'delete', { capsule: a })
  expect(await revision(t)).toBe(before + 1)
  expect([...deleted.deleted].sort()).toEqual([a, ab, ca].sort())
  expect(deleted.intent).toBe('Delete Idea A and the 2 links to it')
  const held = await world(t)
  expect([a, ab, ca].map(id => held.capsules.has(id))).toEqual([false, false, false])
  expect([b, c, bc].map(id => held.capsules.has(id))).toEqual([true, true, true])
  const [entry] = await t.query(api.store.history, { key: KEY, limit: 1, person: null }) as Entry[]
  expect([entry.revision, entry.made_by, entry.intent]).toEqual([before + 1, { kind: 'person', id: 'owner' }, 'Delete Idea A and the 2 links to it'])
  // The person's undo puts the idea and its links back together.
  await t.mutation(api.store.undo_change_set, { key: KEY, revision: entry.revision, profile: 'owner' })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const back = await world(t)
  expect([a, ab, ca].map(id => back.capsules.has(id))).toEqual([true, true, true])

  // Deleting the plan takes what it holds, links among them, and a link outside it naming one of them.
  const outer = await link('Release needs B', 'blank.first', b, 'depends_on', 'blank.app')
  const whole = await asPerson(store, 'delete', { capsule: plan })
  expect(whole.intent).toBe('Delete Plan and the 6 capsules inside it, and the 1 link to them')
  expect([...whole.deleted].sort()).toEqual([a, b, c, ab, ca, bc, plan, outer].sort())
})

// FAIL-0130: a step deleted on the Map page's canvas was refused (R_DELETE_USED), its script's wire and running order
// still naming it, whether or not its image had arrived. A delete of a script's step takes the constant it owns and those
// lines, passing the running order on, in the person's words.
test("FAIL-0130: a person's delete of a step just added to a script takes its value, its wire and its place in the running order", async () => {
  const t = await loaded()
  const store = storeOf(t)
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await callOperation(store, WORDS, name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await run('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  const page = (await run('create', { type: 'page', parent: 'blank.first', name: 'Garden', intent: 'The garden page of the walkthrough.',
    description: 'A page standing for the garden in the walkthrough.' })).capsule
  const added = await run('add_script', { name: 'Water', intent: 'Opens the garden page.', description: 'Called to open the garden page, then the tips panel.',
    attach_to: page, steps: [{ do: 'open', capsule: page }] })
  const tips = (await run('create', { type: 'panel', parent: 'blank.first', name: 'Tips', intent: 'The tips panel of the walkthrough.',
    description: 'A panel standing for the tips in the walkthrough.' })).capsule
  const [first] = added.steps
  const step = (await run('add_step', { script: added.script, step: { do: 'open', capsule: tips } })).step
  const last = (await run('add_step', { script: added.script, step: { do: 'open', capsule: page } })).step
  const before = await readWorld(store), title = titleOf(before, before.capsules.get(step)!)
  const deleted = await run('delete', { capsule: step })
  expect(deleted.deleted).toEqual([step, `${step}.value`])
  expect(deleted.intent).toBe(said('cas.operation.intent.remove_logic', { capsule: title, holder: 'Water' }))
  const { capsules } = await world(t)
  expect([capsules.has(step), capsules.has(`${step}.value`)]).toEqual([false, false])
  const script = capsules.get(added.script)
  expect(script.flow).toEqual([{ from: added.trigger, exit: 'next', to: first }, { from: first, exit: 'next', to: last }])
  expect(JSON.stringify(script.wires)).not.toContain(step)
  // A link naming a step goes with it, as a delete of any other capsule takes the links to it (PR 902 review).
  const linked = (await run('create', { type: 'text', parent: page, name: 'Garden needs the last step', intent: 'A link: the garden needs the last step.',
    description: 'Joins the garden page to a step of its script, drawn as a labelled curve.',
    settings: { 'structure.link_from': page, 'structure.link_to': last, 'structure.link_relation': 'depends_on' } })).capsule
  const unlinked = await run('delete', { capsule: last })
  expect(unlinked.deleted).toEqual([last, `${last}.value`, linked])
  expect((await world(t)).capsules.has(linked)).toBe(false)
})

// IMP-0016: what a person reads from the operations, a change's History line and an operation's own refusal, is in
// their words: the app passes the text catalogue's (src/map-operations.ts, words.ts word), so no English held in code
// reaches them (BRN-0124). The agent, passing none, reads the operations' own words, as the tests above show.
const WORDS = { ...PERSON, words: (key: string, values: Record<string, string | number>) => word(undefined, 'en-GB', key, values) }
const OPERATION_SOURCES = import.meta.glob(['../../scripts/agent-tool/tools.ts', '../../scripts/agent-tool/logic.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

test("a person's History lines and an operation's own refusals are the text catalogue's en-GB words", async () => {
  const t = await loaded()
  const store = storeOf(t)
  const run = async (name: string, args: Record<string, unknown>) => {
    const result = await callOperation(store, WORDS, name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const plan = (await run('create', { type: 'group', parent: 'blank.app', name: 'Plan', intent: 'The ideas for the next release.',
    description: 'A group holding the plan of linked ideas.' })).capsule
  await run('set_setting', { capsule: plan, setting: 'placement.map_position', value: { x: 300, y: 40 } })
  const idea = async (name: string) => (await run('create', { type: 'text', parent: plan, name, intent: `An idea in the plan: ${name}.`,
    description: 'One idea of the plan, drawn as a box on the canvas.' })).capsule
  const [a, b] = [await idea('Idea A'), await idea('Idea B')]
  await run('create', { type: 'text', parent: plan, name: 'A needs B', intent: 'A link: A needs B.', description: 'Joins two ideas of the plan, drawn as a labelled curve.',
    settings: { 'structure.link_from': a, 'structure.link_to': b, 'structure.link_relation': 'depends_on' } })
  await run('delete', { capsule: a })
  await run('delete', { capsule: plan })

  const history = await t.query(api.store.history, { key: KEY, limit: 7, person: null }) as Entry[]
  const made = { kind: 'person', id: 'owner' }
  const create = (name: string, type: string, parent: string) => said('cas.operation.intent.create', { name, type: said(`type.${type}`), parent })
  expect(history.map(e => [e.name, e.made_by, e.intent]).reverse()).toEqual([
    ['person.create', made, create('Plan', 'group', 'New world')],
    ['person.set_setting', made, said('cas.operation.intent.set', { setting: said('setting.placement.map_position.label'), capsule: 'Plan', value: '{"x":300,"y":40}' })],
    ['person.create', made, create('Idea A', 'text', 'Plan')],
    ['person.create', made, create('Idea B', 'text', 'Plan')],
    ['person.create', made, create('A needs B', 'text', 'Plan')],
    ['person.delete', made, said('cas.operation.intent.delete', { capsule: 'Idea A', inside: '', links: said('cas.operation.intent.delete.links.one') })],
    ['person.delete', made, said('cas.operation.intent.delete', { capsule: 'Plan', inside: said('cas.operation.intent.delete.inside.one'), links: '' })],
  ])
  // As a person reads them, in full: the catalogue's en-GB words, not the agent's.
  expect([history[6].intent, history[5].intent, history[1].intent, history[0].intent]).toEqual(['Create Plan (Group) in New world',
    'Set Map position of Plan to {"x":300,"y":40}', 'Delete Idea A and the link to it', 'Delete Plan and the capsule inside it'])

  // An operation's own refusal, in the catalogue's words; the agent's for the same call are its own.
  const refused = async (name: string, args: Record<string, unknown>, options: Options = WORDS) => {
    const [person, agent] = [await callOperation(store, options, name, args), await callOperation(store, OPTIONS, name, args)]
    expect([person.isError, agent.isError]).toEqual([true, true])
    return [person.content[0].text, agent.content[0].text]
  }
  const held = await readWorld(store), first = titleOf(held, held.capsules.get('blank.first')!)
  const group = { type: 'group', name: 'Plan', intent: 'The ideas for the next release.', description: 'A group holding the plan of linked ideas.' }
  expect(await refused('create', { ...group, parent: 'blank.nowhere' }))
    .toEqual(['There is no capsule blank.nowhere in this world.', 'There is no capsule "blank.nowhere" in this world.'])
  expect((await refused('create', { ...group, parent: 'blank.app', name: ' ' }))[0]).toBe(said('cas.operation.refused.empty', { field: 'name' }))
  expect((await refused('create', { ...group, parent: 'blank.first' }))[0]).toBe(said('cas.operation.refused.no_host_for', { capsule: first, type: said('type.group') }))
  expect((await refused('add_step', { script: 'blank.first', step: { do: 'open', capsule: 'blank.first' } }))[0])
    .toBe(said('cas.operation.refused.not_a_script', { capsule: first }))
  expect((await refused('undo', {}, { ...WORDS, person: 'nobody' }))[0]).toBe(said('cas.operation.refused.nothing_to_undo'))

  // A refusal by the store or the compiler is the words the app already shows for it (store.ts call), led by the catalogue's.
  const shown = said('cas.store.refused_change', { reasons: 'R_TEST: refused' })
  const showing: Store = { query: store.query, mutation: async (name, args) => {
    try { return await store.mutation(name, args) } catch (error) { throw error instanceof StoreError ? new StoreError(error.data, shown) : error }
  } }
  const kept = await callOperation(showing, WORDS, 'set_setting', { capsule: 'blank.first', setting: 'placement.map_position', value: { x: -5, y: 0 } })
  expect([kept.isError, kept.content[0].text]).toEqual([true, said('cas.operation.refused.store', { reason: shown })])
})

// IMP-0013: what an operation names by itself for a person (add_script's trigger, a step and the constant it takes, the
// hidden shown variable) is the text catalogue's, so no box on the canvas carries a name held in code; the agent, passing
// no words, gets the names it always had. A new script or step takes settings, as create does: the canvas's map position.
test("a person's script, step and shown variable are named in the catalogue's words, the agent's as before (IMP-0013)", async () => {
  const names = async (options: Options) => {
    const t = await loaded()
    const store = storeOf(t)
    const ok = async (name: string, args: Record<string, unknown>) => {
      const result = await callOperation(store, options, name, args)
      expect(result.isError, result.content[0].text).toBeFalsy()
      return JSON.parse(result.content[0].text)
    }
    await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
    const page = (await ok('create', { type: 'page', parent: 'blank.first', name: 'Garden', intent: 'The garden page of the walkthrough.',
      description: 'A page standing for the garden in the walkthrough.' })).capsule
    const tips = (await ok('create', { type: 'panel', parent: 'blank.first', name: 'Tips', intent: 'The tips panel of the walkthrough.',
      description: 'A panel standing for the tips in the walkthrough.' })).capsule
    const added = await ok('add_script', { name: 'Water', intent: 'Opens the garden page.', description: 'Called to open the garden page and hide the tips.',
      attach_to: page, steps: [{ do: 'open', capsule: page }], settings: { 'placement.map_position': { x: 400, y: 120 } } })
    const hide = (await ok('add_step', { script: added.script, step: { do: 'hide', capsule: tips }, settings: { 'placement.map_position': { x: 640, y: 120 } } })).step
    const { capsules, text } = await world(t)
    const of = (id: string) => ({ title: text.get(capsules.get(id).text.title_key), intent: capsules.get(id).text.intent, description: capsules.get(id).text.description })
    const [open] = added.steps
    expect([capsules.get(added.script).values, capsules.get(hide).values])
      .toEqual([{ 'placement.map_position': { x: 400, y: 120 } }, { 'placement.map_position': { x: 640, y: 120 } }])
    return { script: added.script, trigger: of(added.trigger), open: of(open), value: of(`${open}.value`), hide: of(hide), shown: of(`${tips}.shown`) }
  }
  const person = await names(WORDS), agent = await names(OPTIONS)
  const heard = said('cas.operation.made.heard.call'), open = said('cas.operation.made.step.open.title', { capsule: 'Garden' })
  const opens = said('cas.operation.made.step.open.intent', { capsule: 'Garden' })
  const hides = said('cas.operation.made.step.hide.intent', { variable: said('cas.operation.made.shown.title', { capsule: 'Tips' }), capsule: 'Tips' })
  expect(person).toEqual({ script: person.script,
    trigger: { title: said('cas.operation.made.trigger.start'), intent: said('cas.operation.made.trigger.intent', { script: 'Water', heard }),
      description: said('cas.operation.made.trigger.description', { script: 'Water', heard }) },
    open: { title: open, intent: opens, description: said('cas.operation.made.step.description', { script: 'Water', intent: opens }) },
    value: { title: said('cas.operation.made.value.title', { step: open }), intent: said('cas.operation.made.value.intent', { step: open, port: 'capsule' }),
      description: said('cas.operation.made.value.description', { step: open, port: 'capsule', value: JSON.stringify('blank.garden') }) },
    hide: { title: said('cas.operation.made.step.hide.title', { capsule: 'Tips' }), intent: hides,
      description: said('cas.operation.made.step.description', { script: 'Water', intent: hides }) },
    shown: { title: said('cas.operation.made.shown.title', { capsule: 'Tips' }), intent: said('cas.operation.made.shown.intent', { capsule: 'Tips' }),
      description: said('cas.operation.made.shown.description', { capsule: 'Tips' }) } })
  // As a person reads them, and as the agent always has.
  expect([person.trigger.title, person.open.title, person.value.title, person.shown.title, person.hide.title])
    .toEqual(['Start', 'Open Garden', 'Open Garden: value', 'Tips shown', 'Hide Tips'])
  expect([agent.trigger.title, agent.open.title, agent.value.title, agent.shown.title, agent.hide.title])
    .toEqual(['start', 'open Garden', 'open Garden value', 'Tips shown', 'hide Tips'])
  expect([agent.trigger.intent, agent.open.intent, agent.hide.intent, agent.shown.description]).toEqual(['Starts blank.water on a call.',
    'Opens blank.garden: a page is shown, any other capsule focused.', 'Sets blank.tips.shown to false, so blank.tips is hidden.',
    'True while blank.tips is drawn; a script\'s set step makes it false to hide it and true to show it again.'])
})

test('every text key the operations name for a person is in the shipped catalogue', () => {
  const named = Object.values(OPERATION_SOURCES).flatMap(source => [...source.matchAll(/'(cas\.operation\.[a-z_.]+)'/g)].map(m => m[1]))
  // Keys made from parts: a step's do, what starts a trigger, and the parts of a delete's line.
  const made = [...['open', 'set', 'show', 'hide'].flatMap(d => [`cas.operation.intent.add_step.${d}`, `cas.operation.made.step.${d}.title`, `cas.operation.made.step.${d}.intent`]),
    ...['press', 'event'].map(on => `cas.operation.made.heard.${on}`),
    ...['inside.one', 'inside.many', 'links.one', 'links.many', 'links.one.them', 'links.many.them'].map(p => `cas.operation.intent.delete.${p}`)]
  expect(named.length).toBeGreaterThan(40)
  expect([...named, ...made].filter(key => !known(key))).toEqual([])
})
