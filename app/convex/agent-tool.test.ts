// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149
// IMP-0003: the agent tool's change operations (scripts/agent-tool/tools.ts) against a real store: the store's Convex
// functions in convex-test's backend with the real store module, holding the blank world as scripts/dev_store.py loads
// it (the baseline crates/capsule-store/build.rs embeds, then packages/blank as its seed change set). Every operation goes through callTool, as
// the MCP server calls it; only the transport differs (the server speaks Convex's HTTP API with the access key).
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { callTool, readWorld, StoreError, type Store } from '../../scripts/agent-tool/tools.ts'
import { httpStore } from '../../scripts/agent-tool/transport.ts'
import { chooseStore, opens } from '../../scripts/agent-tool/world.ts'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const NOW = Date.UTC(2026, 10, 14, 9)
const KEY = 'a'.repeat(64)
const OPTIONS = { agent: 'claude', now: () => NOW }

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/themes/*.json',
  '../../packages/blank/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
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
// packages/blank as dev_store.seed_change puts it in: each capsule new, each text entry added, by dev-store.
function seedChange() {
  const docs = Object.keys(FILES).filter(p => /^packages\/blank\/[^/]+\.json$/.test(p)).sort().map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'agent', id: 'dev-store' }, intent: 'Seed the world with packages/blank',
    base_world_revision: 0, check_only: false, put: docs.filter(d => d.schema === 'capsuleer/capsule@1').map(capsule => ({ capsule, replaces_revision: null })),
    delete: [], text }
}

async function loaded() {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: blankWorld() }), finish: true })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/blank/seed', change_set: JSON.stringify(seedChange()) })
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

  // History: every change after the seed is the agent's, the undos among them.
  const history = await t.query(api.store.history, { key: KEY, limit: 50, person: null }) as { name: string; made_by: { kind: string; id: string }; intent: string }[]
  expect(history.at(-1)).toMatchObject({ made_by: { kind: 'agent', id: 'dev-store' }, intent: 'Seed the world with packages/blank' })
  expect(history.slice(0, -1).every(entry => entry.made_by.kind === 'agent' && entry.made_by.id === 'claude')).toBe(true)
  expect(history.slice(0, 4).map(entry => entry.intent)).toEqual(['Delete main and the 1 capsule inside it', 'Move app 1 into main',
    'Undo revision 7', 'Undo revision 8'])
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
  const result = await callTool({ ...store, ...history }, OPTIONS, 'undo')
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
  expect(() => chooseStore('toString', [cas, blank])).toThrow('CAS_WORLD is "toString"; it must be one of blank, cas, demo.')
  expect(chooseStore('cas', [cas, blank]).db).toBe('capsuleer-dev')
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
