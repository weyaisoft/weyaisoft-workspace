// trace: REQ-0004 ARC-0003 IMP-0005 BRN-0124 BRN-0147
// IMP-0005: the agent tool's logic operations (scripts/agent-tool/logic.ts) against a real store, as agent-tool.test.ts
// runs the change operations: the store's Convex functions in convex-test's backend with the real store module, holding the
// blank world. Every operation goes through callTool, as the MCP server calls it, and the compiler in the store judges each.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { callTool, StoreError, type Store } from '../../scripts/agent-tool/tools.ts'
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
// number, its folders' files, then packages/blank, each folder's files sorted by name.
function blankWorld(): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const folders = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...folders.flatMap(f => json(`capsuleer-schemas/${f}`)),
    ...json('packages/blank')]
  expect(paths.every(p => p in FILES), `the baseline lists files this test didn't read: ${paths.filter(p => !(p in FILES))}`).toBe(true)
  return paths.map(p => [p, FILES[p]])
}

async function loaded() {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: blankWorld() }), finish: true })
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

test('an agent wires a press to open a page, then adds, changes and removes logic, each a checked change of its own', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const make = (type: string, name: string, id: string) => ok('create', { type, parent: 'blank.first', name, id,
    intent: `The ${name} of the walkthrough.`, description: `A ${type} standing for ${name} in the owner's walkthrough.` })
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  await make('panel', 'app 1', 'blank.app-1')
  await make('panel', 'app 2', 'blank.app-2')
  await make('page', 'app 1', 'blank.page-1')
  await make('page', 'app 2', 'blank.page-2')

  // Pressing app 1 opens its page: a script in the app's logic, a button trigger on app 1, and an open_capsule step fed
  // the page by a const rule, all made by the agent in one change.
  const added = await ok('add_script', { name: 'open app 1', intent: 'Pressing app 1 opens its page.',
    description: 'A press on app 1 opens the app 1 page under the banner.', when: { from: 'blank.app-1' }, steps: [{ do: 'open', capsule: 'blank.page-1' }] })
  const [open] = added.steps
  expect([added.script, added.trigger, open]).toEqual(['blank.open-app-1', 'blank.open-app-1.on-blank-app-1', 'blank.open-app-1.open-app-1'])
  let held = (await world(t)).capsules
  const rule = `${open}.value`
  expect(held.get(added.script)).toMatchObject({ type: { id: 'script' }, home: { capsule: 'blank.app', host: 'logic' }, owner: { kind: 'agent', id: 'claude' },
    logic: { op: { name: 'script', max_effects: 1 } }, flow: [{ from: added.trigger, exit: 'next', to: open }],
    wires: [{ from: { capsule: rule, port: 'out' }, to: { capsule: open, port: 'capsule' } }] })
  expect(held.get(added.trigger).logic.op).toEqual({ name: 'trigger', on: 'button', ref: 'blank.app-1' })
  expect(held.get(open).logic.op).toEqual({ name: 'effect', action: 'open_capsule', moves_money: false, needs_approval: false })
  expect(held.get(rule).logic.op).toEqual({ name: 'const', value_type: { kind: 'ref', to: 'capsule' }, value: 'blank.page-1' })

  // A second trigger runs the same steps; a set step hides app 2 through a variable bound to its shown port.
  const second = (await ok('add_trigger', { script: added.script, from: 'blank.app-2' })).trigger
  const hide = (await ok('set_value', { script: added.script, capsule: 'blank.app-2', part: 'shown', value: false })).step
  held = (await world(t)).capsules
  expect(held.get(added.script).flow).toEqual([{ from: added.trigger, exit: 'next', to: open }, { from: second, exit: 'next', to: open },
    { from: open, exit: 'next', to: hide }])
  expect(held.get(hide).logic.op).toEqual({ name: 'set', variable: 'blank.app-2.shown' })
  expect(held.get('blank.app-2.shown')).toMatchObject({ home: { capsule: 'blank.app', host: 'logic' },
    logic: { op: { name: 'variable', value_type: { kind: 'bool' }, value: true, lifetime: 'device', audience: 'shared' } } })
  expect(held.get('blank.app-2').bindings).toEqual([{ port: 'shown', source: { kind: 'variable', ref: 'blank.app-2.shown' } }])

  // The compiler judges: a value the variable's type doesn't take is refused with its reason, and nothing is written.
  const before = await revision(t)
  const refused = await call('set_value', { script: added.script, capsule: 'blank.app-2.shown', value: 'yes' })
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toMatch(/^The store refused this change; nothing was written\.\n\S+: /)
  expect(await revision(t)).toBe(before)

  // Changing the open step points it at the other page; removing the set step joins the flow up again; undo puts it back.
  await ok('change_logic', { capsule: open, step: { do: 'open', capsule: 'blank.page-2' } })
  const changed = await world(t)
  held = changed.capsules
  expect(held.has(rule)).toBe(false)
  // Its title follows what it now does, so History and the map don't name the old page.
  expect(changed.text.get(held.get(open).text.title_key)).toBe('open app 2')
  const feeds = held.get(added.script).wires.filter((w: { to: { capsule: string } }) => w.to.capsule === open)
  expect(feeds).toHaveLength(1)
  expect(held.get(feeds[0].from.capsule).logic.op.value).toBe('blank.page-2')
  expect((await ok('remove_logic', { capsule: hide })).removed).toEqual([hide, `${hide}.value`])
  held = (await world(t)).capsules
  expect([held.has(hide), held.get(added.script).flow.map((e: { to: string }) => e.to)]).toEqual([false, [open, open]])
  expect((await ok('undo')).intent).toBe('Remove set app 2 from open app 1')
  expect((await world(t)).capsules.has(hide)).toBe(true)

  // Removing the script takes every step, trigger and rule in it.
  const gone = (await ok('remove_logic', { capsule: added.script })).removed
  held = (await world(t)).capsules
  expect(gone).toContain(second)
  expect(gone.every((id: string) => !held.has(id))).toBe(true)

  // A panel made a page in one change takes its children into the page's main host (walkthrough: main becomes a page).
  await ok('create', { type: 'panel', parent: 'blank.first', name: 'main', id: 'blank.main', intent: 'The content area under the banner.',
    description: 'Holds app 1 until it becomes the home page.' })
  await ok('move', { capsule: 'blank.app-1', into: 'blank.main' })
  await ok('set_setting', { capsule: 'blank.main', setting: 'type', value: 'page' })
  held = (await world(t)).capsules
  expect([held.get('blank.main').type.id, held.get('blank.app-1').home]).toEqual(['page', { capsule: 'blank.main', host: 'main' }])
})
