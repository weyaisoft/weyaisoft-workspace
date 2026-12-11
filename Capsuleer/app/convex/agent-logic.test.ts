// trace: REQ-0004 ARC-0003 IMP-0005 BRN-0124 BRN-0147
// IMP-0005: the agent tool's logic operations (scripts/agent-tool/logic.ts) against a real store, as agent-tool.test.ts
// runs the change operations: the store's Convex functions in convex-test's backend with the real store module, holding the
// blank world, with packages/agent taken in as every world takes it. Every operation goes through callTool, as the MCP
// server calls it: the tool's script, from the Agent's Tools group, runs in the runtime and the change handler carries out
// its effect (REQ-0007, capsules.ts); the compiler in the store judges each change.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { loadRuntime, type Runtime } from '../src/runtime'
import { callOperation, StoreError, type Store } from '../../scripts/agent-tool/tools.ts'
import { said, word } from '../src/words'
import { callTool as runTool } from '../../scripts/agent-tool/capsules.ts'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const NOW = Date.UTC(2026, 10, 14, 9)
const KEY = 'a'.repeat(64)
const OPTIONS = { agent: 'claude', now: () => NOW }
let runtime: Runtime
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  runtime = await loadRuntime(await readFile('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'))
})
// One tool call, as the MCP server makes it: the tool script runs in the runtime.
const callTool = (store: Store, options: typeof OPTIONS, name: string, args: Record<string, unknown> = {}) => runTool(store, { ...options, runtime }, name, args)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/themes/*.json',
  '../../packages/{blank,agent}/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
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

// packages/agent as dev_store.agent_seed puts it in: each capsule new, the Agent in the app root's contents host.
function agentSeed() {
  const docs = Object.keys(FILES).filter(p => /^packages\/agent\/[^/]+\.json$/.test(p)).sort().map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'system', id: 'dev-store' }, intent: 'Seed the world with packages/agent',
    base_world_revision: 0, check_only: false, delete: [], text, put: docs.filter(d => d.schema === 'capsuleer/capsule@1')
      .map(capsule => ({ capsule: 'home' in capsule ? capsule : { ...capsule, home: { capsule: 'blank.app', host: 'contents' } }, replaces_revision: null })) }
}

async function loaded() {
  const t = convexTest(schema, modules)
  await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: blankWorld() }), finish: true })
  await t.mutation(api.store.apply_change_set, { key: KEY, name: 'packages/agent/seed', change_set: JSON.stringify(agentSeed()) })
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

test('a refused rule says what its op takes, and an unknown op the ops there are (FAIL-0153)', async () => {
  const t = await loaded()
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const script = (await ok('add_script', { name: 'Save', intent: 'Save what is typed.', description: 'Enter in the field saves it as a record.',
    when: { from: 'blank.first', event: 'gesture.press' }, steps: [] })).script
  const rule = (op: object) => call('add_rule', { script, name: 'Put', op, intent: 'Put the record in the list.', description: 'Adds the new record to the list of records.' })
  // records_put without its value_type and key: refused, and told both, with its ports.
  const missing = await rule({ name: 'records_put' })
  expect(missing.isError).toBe(true)
  expect(missing.content[0].text).toContain('records_put: Replaces the first item')
  expect(missing.content[0].text).toMatch(/value_type: .*key: /)
  expect(missing.content[0].text).toContain('record (in')
  // An op the catalogue lacks: refused with the ops there are.
  const unknown = await rule({ name: 'append' })
  expect(unknown.isError).toBe(true)
  expect(unknown.content[0].text).toMatch(/There is no op append; the ops are .*record_make.*records_put/)
})

test('a trigger on an event the world lacks is refused with the events capsules raise (FAIL-0154)', async () => {
  const t = await loaded()
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  expect((await call('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })).isError).toBeFalsy()
  expect((await call('create', { type: 'input', parent: 'blank.first', name: 'Title', id: 'blank.title', intent: "Type a book's title.",
    description: 'Enter keeps what is typed.' })).isError).toBeFalsy()
  const save = (event: string) => call('add_script', { name: 'Keep title', intent: 'Keep what is typed.', description: 'Enter in the field keeps the title.',
    when: { from: 'blank.title', event }, steps: [] })
  const guessed = await save('input.submit')
  expect(guessed.isError).toBe(true)
  expect(guessed.content[0].text).toContain('There is no event input.submit.')
  expect(guessed.content[0].text).toContain('input.text: A text input sent its text: Enter in the field, with text in it.')
  expect(guessed.content[0].text).toContain('gesture.press:')
  expect(guessed.content[0].text).not.toContain('tree.read')
  const named = await save('input.text')
  expect(named.isError, named.content[0].text).toBeFalsy()
})

test("binding a field's value to a variable says it keeps nothing typed, and how to keep it (FAIL-0160)", async () => {
  const t = await loaded()
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  await ok('create', { type: 'input', parent: 'blank.first', name: 'Title', id: 'blank.title', intent: "Type a book's title.", description: 'Enter keeps what is typed.' })
  const TEXT = { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' }
  const draft = (await ok('add_variable', { attach_to: 'blank.first', name: 'New title', value_type: TEXT, value: '', intent: 'Hold the title typed.',
    description: 'The title typed in the form, until it is added.' })).variable
  const bound = await ok('bind', { capsule: 'blank.title', port: 'value', variable: draft })
  expect(bound.note).toContain('nothing keeps what is typed or picked in it: the field sends it as input.text')
  // What the note says to do is accepted: a script on the field's event, and a set step from its trigger's value.
  const keep = await ok('add_script', { name: 'Keep title', intent: 'Keep what is typed.', description: 'Enter in the field keeps the title.',
    when: { from: 'blank.title', event: 'input.text' }, steps: [] })
  await ok('add_step', { script: keep.script, step: { do: 'set', capsule: draft, from: { capsule: keep.trigger, port: 'value' } } })
  // Once a script starts on the field's event, binding it again says nothing more.
  expect((await ok('bind', { capsule: 'blank.title', port: 'value', variable: draft })).note).toBeUndefined()
})

// FAIL-0165 (TST-0008 run 7): one script may set a variable (L_VARIABLE_WRITERS), and every trigger ran its steps from the
// first, so the script keeping what was typed couldn't also clear the field after Add. order gives Add's trigger steps
// of its own and, to the script itself, ends the line out of the keep step, so typing keeps and only Add clears.
test('FAIL-0165: a trigger gets steps of its own and a line ends at the script, so one script keeps a field and clears it on Add', async () => {
  const t = await loaded()
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(storeOf(t), OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  await ok('create', { type: 'input', parent: 'blank.first', name: 'Title', id: 'blank.title', intent: "Type a book's title.", description: 'Enter keeps what is typed.' })
  await ok('create', { type: 'control', parent: 'blank.first', name: 'Add', id: 'blank.add', intent: 'Add the book typed.', description: 'A press adds the book and clears the form.' })
  const TEXT = { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' }
  const draft = (await ok('add_variable', { attach_to: 'blank.first', name: 'New title', value_type: TEXT, value: '', intent: 'Hold the title typed.',
    description: 'The title typed in the form, until it is added.' })).variable
  const form = await ok('add_script', { name: 'Form', intent: 'Keep the title typed and clear it on Add.', description: 'Enter in the field keeps the title; Add clears it.',
    when: { from: 'blank.title', event: 'input.text' }, steps: [] })
  const keep = (await ok('add_step', { script: form.script, step: { do: 'set', capsule: draft, from: { capsule: form.trigger, port: 'value' } } })).step
  const onAdd = (await ok('add_trigger', { script: form.script, from: 'blank.add' })).trigger
  const clear = (await ok('add_step', { script: form.script, step: { do: 'set', capsule: draft, value: '' } })).step
  // Add's trigger leads to the clear step, and the line out of the keep step ends at the script: two runs of their own.
  await ok('order', { script: form.script, from: { step: onAdd, exit: 'next' }, to: clear })
  const ended = await ok('order', { script: form.script, from: { step: keep, exit: 'next' }, to: form.script })
  expect(ended.intent).toMatch(/^In Form, the run ends after .+ by its next exit$/)
  const flow = (await world(t)).capsules.get(form.script).flow as { from: string; exit: string; to: string }[]
  expect(flow).toEqual(expect.arrayContaining([{ from: form.trigger, exit: 'next', to: keep }, { from: onAdd, exit: 'next', to: clear }]))
  expect(flow.filter(f => f.from === keep)).toEqual([])
  expect(flow.filter(f => f.to === keep).map(f => f.from)).toEqual([form.trigger])
  // An exit with no line leaving it (misnamed, or already ended) is refused rather than reported ended, and nothing is written.
  const at = await revision(t)
  for (const exit of ['nxt', 'next']) {
    const none = await call('order', { script: form.script, from: { step: keep, exit }, to: form.script })
    expect([none.isError, none.content[0].text]).toEqual([true, `No line leaves ${keep} by its ${exit} exit, so there is none to end; its lines leave by none.`])
  }
  expect(await revision(t)).toBe(at)
})

test('an agent keeps records: a variable a table shows, and a script whose rules make a record from what was typed and put it in', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const ID = { kind: 'int', min: 1, max: 1000, unit: 'count' }
  // The note takes what the field sends, whose bound is data.text_bytes (core 36): a narrower note doesn't join it (ARC-0007 point 4).
  const NOTE = { kind: 'object', fields: { id: ID, when: { kind: 'timestamp' }, note: { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' } }, required: ['id', 'when', 'note'] }
  const NOTES = { kind: 'list', item: NOTE, max_items: 100 }
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  const notes = (await ok('add_variable', { attach_to: 'blank.first', name: 'Notes', value_type: NOTES, value: [], intent: 'Keep the journal notes.',
    description: 'Every saved note, kept for the person.' })).variable
  const count = (await ok('add_variable', { attach_to: 'blank.first', name: 'Notes written', value_type: ID, value: 1, intent: 'Number the next note.',
    description: 'How many notes have been saved, plus one.' })).variable
  expect([notes, count]).toEqual(['blank.notes', 'blank.notes-written'])
  await ok('create', { type: 'table', parent: 'blank.first', name: 'Notes', id: 'blank.list', intent: 'Show the saved notes.',
    description: 'A table of the journal.', settings: { 'content.table.columns': ['when', 'note'] } })
  await ok('set_setting', { capsule: 'blank.list', setting: 'content.props.key', value: 'id' })
  await ok('bind', { capsule: 'blank.list', port: 'rows', variable: notes })
  // variable null unbinds it: through the bind tool's script, with neither variable nor output (an optional reference
  // carries no null), as the tool says. Then it is bound again.
  expect((await ok('bind', { capsule: 'blank.list', port: 'rows', variable: null })).intent).toBe('Unbind rows of Notes')
  expect((await world(t)).capsules.get('blank.list').bindings).toBeUndefined()
  await ok('bind', { capsule: 'blank.list', port: 'rows', variable: notes })
  await ok('create', { type: 'input', parent: 'blank.first', name: 'Add a note', id: 'blank.field', intent: 'Type a note to save.',
    description: 'Enter saves what is typed.' })
  // The script starts on Enter in the field with no steps yet; its rules come next, then the steps that set from them.
  const script = (await ok('add_script', { name: 'Save note', intent: 'Save what is typed as a note.', description: 'Enter in the field saves a numbered, timed note.',
    when: { from: 'blank.field', event: 'input.text' }, steps: [] })).script
  const trigger = `${script}.on-blank-field`
  const port = (name: string) => ({ capsule: `${script}.${name}`, port: 'out' })
  const rule = (name: string, op: object, more: object = {}) => ok('add_rule', { script, name, op, intent: `Work out the ${name} of the note.`,
    description: `The ${name} rule of the save script.`, ...more })
  await rule('now', { name: 'clock' })
  await rule('one', { name: 'const', value_type: ID, value: 1 })
  await rule('number', { name: 'math', fn: 'add' }, { bind: { a: count }, inputs: { b: port('one') },
    ports: ['a', 'b', 'out'].map(name => ({ name, direction: name === 'out' ? 'out' : 'in', value_type: ID })) })
  await rule('record', { name: 'record_make', value_type: NOTE }, { inputs: { id: { capsule: `${script}.number`, port: 'out' }, when: port('now'),
    note: { capsule: trigger, port: 'value' } } })
  await rule('list', { name: 'records_put', value_type: NOTES, key: 'id' }, { bind: { items: notes }, inputs: { record: port('record') } })
  const keep = (await ok('set_value', { script, capsule: notes, from: port('list') })).step
  const next = (await ok('set_value', { script, capsule: count, from: port('number') })).step
  let held = (await world(t)).capsules
  expect(held.get('blank.list').bindings).toEqual([{ port: 'rows', source: { kind: 'variable', ref: notes } }])
  expect(held.get(notes).logic.op).toMatchObject({ name: 'variable', value_type: NOTES, lifetime: 'person', audience: 'shared' })
  expect(held.get(script).flow).toEqual([{ from: trigger, exit: 'next', to: keep }, { from: keep, exit: 'next', to: next }])
  expect(held.get(script).wires).toEqual(expect.arrayContaining([{ from: { capsule: trigger, port: 'value' }, to: { capsule: `${script}.record`, port: 'note' } },
    { from: port('list'), to: { capsule: keep, port: 'value' } }, { from: port('number'), to: { capsule: next, port: 'value' } }]))
  expect(held.get(keep).logic.op).toEqual({ name: 'set', variable: notes })
  // A set step that reads a rule owns no constant: removing it leaves the rule, and its wire goes with it.
  await ok('remove_logic', { capsule: next })
  held = (await world(t)).capsules
  expect([held.has(`${script}.number`), held.get(script).wires.some((w: { to: { capsule: string } }) => w.to.capsule === next)]).toEqual([true, false])
  // A wire into a port replaces the one there.
  await ok('wire', { script, from: port('one'), to: { capsule: `${script}.record`, port: 'id' } })
  expect((await world(t)).capsules.get(script).wires.filter((w: { to: { capsule: string; port: string } }) => w.to.capsule === `${script}.record` && w.to.port === 'id'))
    .toEqual([{ from: port('one'), to: { capsule: `${script}.record`, port: 'id' } }])
})

test('an agent makes a program whose output a text shows: rules in its nodes, an output fed by one, and a text bound to it', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const COUNT = { kind: 'int', min: 0, max: 100, unit: 'count' }
  const thirsty = (await ok('add_variable', { attach_to: 'blank.first', name: 'Thirsty', value_type: COUNT, value: 3, intent: 'Count the plants that need water.',
    description: 'How many plants need water today.' })).variable
  const program = (await ok('create', { type: 'program', parent: 'blank.app', host: 'logic', name: 'Words', intent: 'Work out the words the page shows.',
    description: 'Gives how many plants are doing well, from the thirsty count.' })).capsule
  const rule = (name: string, op: object, more: object = {}) => ok('add_rule', { program, name, op, intent: `Work out the ${name} count.`,
    description: `The ${name} rule of the words program.`, ...more })
  await rule('plants', { name: 'const', value_type: COUNT, value: 8 })
  await rule('well', { name: 'math', fn: 'sub' }, { bind: { b: thirsty }, inputs: { a: { capsule: `${program}.plants`, port: 'out' } },
    ports: ['a', 'b', 'out'].map(name => ({ name, direction: name === 'out' ? 'out' : 'in', value_type: COUNT })) })
  // A program's rules sit in its nodes host; an output feeding nothing yet is refused by name.
  expect((await call('bind', { capsule: 'blank.first', port: 'well', output: `${program}/well` })).content[0].text).toContain('has no output "well"')
  expect(await ok('add_output', { program, name: 'well', value_type: COUNT, from: { capsule: `${program}.well`, port: 'out' } }))
    .toMatchObject({ program, output: `${program}/well` })
  // The text gets a port of the output's type, then a body naming it.
  await ok('bind', { capsule: 'blank.first', port: 'well', output: `${program}/well` })
  await ok('set_text', { capsule: 'blank.first', name: 'body', value: '{well} of 8 are doing well.' })
  await ok('set_setting', { capsule: 'blank.first', setting: 'content.props.body_key', value: 'blank.first.body' })
  let held = (await world(t)).capsules
  expect(held.get(`${program}.well`).home).toEqual({ capsule: program, host: 'nodes' })
  expect(held.get(program).ports).toEqual([{ name: 'well', direction: 'out', value_type: COUNT }])
  expect(held.get(program).wires).toEqual(expect.arrayContaining([{ from: { capsule: `${program}.plants`, port: 'out' }, to: { capsule: `${program}.well`, port: 'a' } },
    { from: { capsule: `${program}.well`, port: 'out' }, to: { capsule: program, port: 'well' } }]))
  expect(held.get('blank.first')).toMatchObject({ ports: [{ name: 'well', direction: 'in', value_type: COUNT }],
    bindings: [{ port: 'well', source: { kind: 'output', ref: `${program}/well` } }] })
  // Removing a rule takes the wires into it with it.
  const wires = held.get(program).wires
  await rule('twice', { name: 'math', fn: 'add' }, { inputs: { a: { capsule: `${program}.well`, port: 'out' }, b: { capsule: `${program}.well`, port: 'out' } },
    ports: ['a', 'b', 'out'].map(name => ({ name, direction: name === 'out' ? 'out' : 'in', value_type: COUNT })) })
  expect((await world(t)).capsules.get(program).wires).toHaveLength(wires.length + 2)
  await ok('remove_logic', { capsule: `${program}.twice` })
  held = (await world(t)).capsules
  expect([held.has(`${program}.twice`), held.get(program).wires]).toEqual([false, wires])
})

test('FAIL-0112: an agent gives a program an input, so a list op runs it per item: map and reduce over a list of records', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const MONEY = { kind: 'decimal', unit: 'none' }
  const BILL = { kind: 'object', fields: { who: { kind: 'text', max_bytes: 40, format: 'plain' }, amount: MONEY }, required: ['who', 'amount'] }
  const BILLS = { kind: 'list', item: BILL, max_items: 50 }
  const bills = (await ok('add_variable', { attach_to: 'blank.first', name: 'Bills', value_type: BILLS, intent: 'The bills the house has paid.',
    description: 'Each bill: who paid it and how much.', value: [{ who: 'Ana', amount: '12.50' }, { who: 'Ben', amount: '30' }] })).variable
  const program = (name: string) => ok('create', { type: 'program', parent: 'blank.app', host: 'logic', name, intent: `The ${name} program of the test.`,
    description: `Works out the ${name} part of the bills, for the test.` }).then(r => r.capsule as string)
  const amountOf = await program('amount of')
  // Before it has the input, a wire from the program's own port is refused: it isn't one of the program's ports.
  const early = await call('wire', { program: amountOf, from: { capsule: amountOf, port: 'item' }, to: { capsule: amountOf, port: 'out' } })
  expect([early.isError, early.content[0].text]).toEqual([true, `${amountOf} isn't in ${amountOf}, so a wire there can't reach it.`])
  expect(await ok('add_input', { program: amountOf, name: 'item', value_type: BILL })).toMatchObject({ program: amountOf, input: `${amountOf}/item` })
  await ok('add_rule', { program: amountOf, name: 'amount', op: { name: 'record_get', value_type: BILL, field: 'amount' }, intent: 'Read the bill\'s amount.',
    description: 'The amount field of the bill the list op hands the program.', inputs: { record: { capsule: amountOf, port: 'item' } } })
  await ok('add_output', { program: amountOf, name: 'out', value_type: MONEY, from: { capsule: `${amountOf}.amount`, port: 'out' } })
  // A reducer: item and accumulator in, their sum out.
  const sum = await program('sum')
  await ok('add_input', { program: sum, name: 'item', value_type: MONEY })
  await ok('add_input', { program: sum, name: 'accumulator', value_type: MONEY })
  await ok('add_rule', { program: sum, name: 'add', op: { name: 'math', fn: 'add' }, intent: 'Add the amount to the running total.',
    description: 'The running total so far plus this amount.', ports: ['a', 'b', 'out'].map(name => ({ name, direction: name === 'out' ? 'out' : 'in', value_type: MONEY })),
    inputs: { a: { capsule: sum, port: 'accumulator' }, b: { capsule: sum, port: 'item' } } })
  await ok('add_output', { program: sum, name: 'out', value_type: MONEY, from: { capsule: `${sum}.add`, port: 'out' } })
  // The total: map the bills to their amounts, then reduce them to one sum, which a text shows. A list op pins the
  // revision of the program it runs, as the store holds it.
  const pinned = async (id: string) => (await world(t)).capsules.get(id).revision as number
  const total = await program('total')
  await ok('add_rule', { program: total, name: 'amounts', op: { name: 'map', value_type: BILLS, component: amountOf, revision: await pinned(amountOf) }, intent: 'Each bill\'s amount.',
    description: 'Runs the amount-of program once per bill.', bind: { items: bills } })
  await ok('add_rule', { program: total, name: 'zero', op: { name: 'const', value_type: MONEY, value: '0' }, intent: 'Start the total at nothing.',
    description: 'The sum before any bill is added.' })
  await ok('add_rule', { program: total, name: 'sum', op: { name: 'reduce', value_type: { kind: 'list', item: MONEY, max_items: 50 }, component: sum, revision: await pinned(sum), result_type: MONEY },
    intent: 'Add the amounts up.', description: 'Folds the amounts into one sum with the sum program.',
    inputs: { items: { capsule: `${total}.amounts`, port: 'out' }, initial: { capsule: `${total}.zero`, port: 'out' } } })
  await ok('add_output', { program: total, name: 'total', value_type: MONEY, from: { capsule: `${total}.sum`, port: 'out' } })
  await ok('bind', { capsule: 'blank.first', port: 'total', output: `${total}/total` })
  const held = (await world(t)).capsules
  expect(held.get(amountOf).ports).toEqual([{ name: 'item', direction: 'in', value_type: BILL }, { name: 'out', direction: 'out', value_type: MONEY }])
  expect(held.get(amountOf).wires).toEqual(expect.arrayContaining([{ from: { capsule: amountOf, port: 'item' }, to: { capsule: `${amountOf}.amount`, port: 'record' } }]))
  expect(held.get(sum).ports.map((p: { name: string; direction: string }) => `${p.direction} ${p.name}`)).toEqual(['in item', 'in accumulator', 'out out'])
  // Giving the name again changes its value type, and the compiler judges the program against the list op that runs it:
  // an item of another type no longer fits map's bills.
  const at = await revision(t)
  const wrong = await call('add_input', { program: amountOf, name: 'item', value_type: MONEY })
  expect([wrong.isError, wrong.content[0].text]).toEqual([true, expect.stringMatching(/^The store refused this change; nothing was written\.\n[^]*/)])
  expect(await revision(t)).toBe(at)
  // An output's name can't be taken for an input.
  const taken = await call('add_input', { program: amountOf, name: 'out', value_type: MONEY })
  expect([taken.isError, taken.content[0].text]).toEqual([true, `${amountOf} already has an output named out; an input needs a name of its own.`])
})

// Issue 964: change_variable's value input took at most 16,384 bytes, though the store and the runtime hold a value up
// to logic.value_bytes (1 MiB by default), so an app's starting value couldn't be as large as the values it works with.
// Core 35 names logic.value_bytes on the change effects' value inputs, and the tool script's own input names it too.
test('#964: change_variable sets a starting value larger than 16,384 bytes', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  const NOTES = { kind: 'list', item: { kind: 'text', max_bytes: 64, format: 'plain' }, max_items: 2000 }
  const notes = (await ok('add_variable', { attach_to: 'blank.first', name: 'Notes', value_type: NOTES, value: ['first'],
    intent: 'Keep a long list of notes.', description: 'A starting list of notes far larger than one text input used to take.' })).variable
  const many = Array.from({ length: 2000 }, (_, i) => `note ${String(i).padStart(4, '0')} kept as a starting value`)
  expect(JSON.stringify(many).length).toBeGreaterThan(16384)
  await ok('change_variable', { variable: notes, value: many })
  expect((await world(t)).capsules.get(notes).logic.op.value).toEqual(many)
})

test('#742: an agent dates a variable\'s starting value as of a day, changes it, and takes it away; a zone tzdata lacks is refused', async () => {
  const t = await loaded()
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const op = async (id: string) => (await world(t)).capsules.get(id).logic.op
  const DAYS = { kind: 'list', item: { kind: 'date' }, max_items: 10 }
  const LONDON = { date: '2026-11-15', zone: 'Europe/London' }
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  const days = (await ok('add_variable', { attach_to: 'blank.first', name: 'Watered', value_type: DAYS, value: ['2026-11-12'], as_of: LONDON,
    intent: 'Remember the days the plants were watered.', description: 'Each day a watering round was done, seeded three days back.' })).variable
  expect(await op(days)).toMatchObject({ value: ['2026-11-12'], as_of: LONDON })
  await ok('change_variable', { variable: days, value: ['2026-11-10', '2026-11-13'], as_of: { date: '2026-11-14', zone: 'UTC' } })
  expect(await op(days)).toMatchObject({ value: ['2026-11-10', '2026-11-13'], as_of: { date: '2026-11-14', zone: 'UTC' } })
  const before = await revision(t)
  const refused = await call('change_variable', { variable: days, as_of: { date: '2026-11-15', zone: 'Mars/Olympus' } })
  expect([refused.isError, refused.content[0].text]).toEqual([true, expect.stringContaining('zone Mars/Olympus is not in tzdata')])
  expect(await revision(t)).toBe(before)
  await ok('change_variable', { variable: days, as_of: null })
  expect((await op(days)).as_of).toBeUndefined()
  expect((await call('change_variable', { variable: days })).isError).toBe(true)
  // FAIL-0115 (core 33): as_of's by moves the dates by whole calendar months (or years); the store's compiler takes it,
  // and a by that is neither day, month nor year is refused before anything is written.
  await ok('change_variable', { variable: days, value: ['2026-10-01', '2026-11-01'], as_of: { date: '2026-11-17', zone: 'Europe/London', by: 'month' } })
  expect(await op(days)).toMatchObject({ value: ['2026-10-01', '2026-11-01'], as_of: { date: '2026-11-17', zone: 'Europe/London', by: 'month' } })
  const weekly = await call('change_variable', { variable: days, as_of: { date: '2026-11-17', zone: 'Europe/London', by: 'week' } })
  expect([weekly.isError, weekly.content[0].text]).toEqual([true, expect.stringContaining('"by": "month" or "year"')])
})

// IMP-0011 (core 30): order draws a script's running order a line at a time, as the Map page's thick lines do: one exit of
// a step joined to another step of the same script, replacing the line already leaving that exit. A branch step, which
// no tool makes yet, is put in by the system here; every order is then the agent's own checked change, judged by the
// compiler in the store.
const caller = (t: T) => {
  const store = storeOf(t)
  const call = (name: string, args: Record<string, unknown> = {}) => callTool(store, OPTIONS, name, args)
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  return { store, call, ok }
}
// A script the agent made (a press on the first capsule opens page 1, then page 2) with a branch step the system puts
// first, since no tool makes one.
async function branchScript(t: T) {
  const { store, ok } = caller(t)
  await ok('set_setting', { capsule: 'blank.first', setting: 'type', value: 'panel' })
  for (const n of [1, 2]) await ok('create', { type: 'page', parent: 'blank.first', name: `page ${n}`, id: `blank.page-${n}`,
    intent: `Page ${n} of the walkthrough.`, description: `A page the script opens, number ${n}.` })
  const added = await ok('add_script', { name: 'open pages', intent: 'Open one page or both.', description: 'A press on the first capsule opens the pages.',
    when: { from: 'blank.first' }, steps: [{ do: 'open', capsule: 'blank.page-1' }, { do: 'open', capsule: 'blank.page-2' }] })
  const s = added.script, [one, two] = added.steps
  // The system puts a branch step first: its else exit leads to the first open, whose next leads to the second.
  const check = `${s}.check`, when = `${check}.when`
  const made = { kind: 'system', id: 'dev-store' }
  const capsule = (id: string, type: string, body: object) => ({ capsule: { schema: 'capsuleer/capsule@1', id, type: { id: type, version: 1 }, revision: 1,
    owner: made, origin: { made_by: made, created_ms: NOW }, text: { title_key: `${id}.title`, intent: 'A part of the branch the test puts in.',
      description: 'Put in by the system, since no tool makes a branch step yet.' }, home: { capsule: s, host: 'steps' }, ...body }, replaces_revision: null })
  const held = (await world(t)).capsules.get(s)
  const script = { ...held, revision: held.revision + 1, flow: [{ from: added.trigger, exit: 'next', to: check }, { from: check, exit: 'else', to: one },
    { from: one, exit: 'next', to: two }], wires: [...held.wires, { from: { capsule: when, port: 'out' }, to: { capsule: check, port: 'when' } }] }
  await store.mutation('apply_change_set', { name: 'test.branch', change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: 'test.branch', made_by: made,
    intent: 'Put a branch step in', base_world_revision: await revision(t), check_only: false, delete: [],
    put: [capsule(check, 'step', { logic: { op: { name: 'branch' } } }), capsule(when, 'rule', { logic: { op: { name: 'const', value_type: { kind: 'bool' }, value: true } },
      ports: [{ name: 'out', direction: 'out', value_type: { kind: 'bool' } }] }), { capsule: script, replaces_revision: held.revision }],
    text: { 'en-GB': { [`${check}.title`]: 'check', [`${when}.title`]: 'check when' } } }) })
  return { s, added, one, two, check }
}

test('an agent joins a branch step\'s then exit to another step, replaces that line, and is refused a step outside the script', async () => {
  const t = await loaded()
  const { store, call, ok } = caller(t)
  const { s, added, one, two, check } = await branchScript(t)
  const lines = async () => (await world(t)).capsules.get(s).flow

  // The then exit joins the second open: the compiler accepts it, so the store writes it as the agent's change.
  const before = await revision(t)
  expect(await ok('order', { script: s, from: { step: check, exit: 'then' }, to: two })).toEqual({ revision: before + 1, script: s,
    intent: 'In open pages, check leads to open page 2 by its then exit' })
  expect(await revision(t)).toBe(before + 1)
  expect(await lines()).toEqual([{ from: added.trigger, exit: 'next', to: check }, { from: check, exit: 'else', to: one },
    { from: one, exit: 'next', to: two }, { from: check, exit: 'then', to: two }])
  // Both ways out of the branch now reach the second open, so a run may take 3 effects by the compiler's count, and the
  // script's max_effects rises to it in the same change.
  expect((await world(t)).capsules.get(s).logic.op.max_effects).toBe(3)
  // Again from the same exit: the line already leaving it is replaced, not joined by a second.
  await ok('order', { script: s, from: { step: check, exit: 'then' }, to: one })
  expect((await lines()).filter((f: { from: string; exit: string }) => f.from === check && f.exit === 'then')).toEqual([{ from: check, exit: 'then', to: one }])
  const [entry] = await t.query(api.store.history, { key: KEY, limit: 1, person: null }) as { name: string; made_by: object; intent: string }[]
  expect([entry.name, entry.made_by, entry.intent]).toEqual(['agent.order', { kind: 'agent', id: 'claude' }, 'In open pages, check leads to open page 1 by its then exit'])

  // A step outside the script is refused with its reason before the store, and nothing is written.
  const at = await revision(t)
  const outside = await call('order', { script: s, from: { step: check, exit: 'then' }, to: 'blank.page-2' })
  expect(outside.isError).toBe(true)
  expect(outside.content[0].text).toBe(`blank.page-2 isn't one of ${s}'s steps, so its running order can't join it; they are ${[added.trigger, one, two, check].join(', ')}.`)
  // A person reads it in the text catalogue's words.
  const person = await callOperation(store, { person: 'owner', now: () => NOW, words: (key, values) => word(undefined, 'en-GB', key, values) }, 'order',
    { script: s, from: { step: check, exit: 'then' }, to: 'blank.page-2' })
  expect([person.isError, person.content[0].text]).toEqual([true, said('cas.operation.refused.not_a_step_of', { step: 'page 2', script: 'open pages' })])
  // An exit the step hasn't got is the compiler's to refuse.
  const exit = await call('order', { script: s, from: { step: check, exit: 'next' }, to: two })
  expect([exit.isError, exit.content[0].text]).toEqual([true, expect.stringMatching(/^The store refused this change; nothing was written\.\n[^]*has no next exit/)])
  expect(await revision(t)).toBe(at)
})

// Issue 886 (IMP-0014): the operations that change a script's steps keep the running order order drew. A step added last
// follows the step whose next exit led nowhere, one added before a step takes every line into it (the branch's then line
// too), a changed step and a new trigger leave every line, and a removed step passes the lines into it on; each change is
// accepted by the compiler on a script holding a branch, and the then line order drew is there after every one.
test('a script holding a branch and a line order drew keeps that line through add_step, change_logic, add_trigger and remove_logic', async () => {
  const t = await loaded()
  const { ok } = caller(t)
  const { s, added, one, two, check } = await branchScript(t)
  const flow = async () => (await world(t)).capsules.get(s).flow as { from: string; exit: string; to: string }[]
  await ok('order', { script: s, from: { step: check, exit: 'then' }, to: two })
  const drawn = [{ from: added.trigger, exit: 'next', to: check }, { from: check, exit: 'else', to: one }, { from: one, exit: 'next', to: two },
    { from: check, exit: 'then', to: two }]
  expect(await flow()).toEqual(drawn)

  // Added last: the second open, whose next exit led nowhere, leads to it; the branch's lines stay.
  const before = await revision(t)
  const last = await ok('add_step', { script: s, step: { do: 'open', capsule: 'blank.page-1' } })
  expect(last.revision).toBe(before + 1)
  expect(await flow()).toEqual([...drawn, { from: two, exit: 'next', to: last.step }])
  // Added before the second open: every line into it, the then line order drew among them, now leads to the new step.
  const between = await ok('add_step', { script: s, step: { do: 'open', capsule: 'blank.page-2' }, before: two })
  expect(await flow()).toEqual([{ from: added.trigger, exit: 'next', to: check }, { from: check, exit: 'else', to: one },
    { from: one, exit: 'next', to: between.step }, { from: check, exit: 'then', to: between.step }, { from: two, exit: 'next', to: last.step },
    { from: between.step, exit: 'next', to: two }])
  // A changed step and a new trigger leave every line; the trigger leads where the first one does.
  const kept = await flow()
  await ok('change_logic', { capsule: one, step: { do: 'open', capsule: 'blank.page-2' } })
  expect(await flow()).toEqual(kept)
  const trigger = await ok('add_trigger', { script: s, from: 'blank.page-1' })
  expect(await flow()).toEqual([...kept, { from: trigger.trigger, exit: 'next', to: check }])
  // Removed: the lines into it pass on to where its next exit led, so the then line leads to the second open again.
  await ok('remove_logic', { capsule: between.step })
  expect(await flow()).toEqual([{ from: added.trigger, exit: 'next', to: check }, { from: check, exit: 'else', to: one },
    { from: one, exit: 'next', to: two }, { from: check, exit: 'then', to: two }, { from: two, exit: 'next', to: last.step },
    { from: trigger.trigger, exit: 'next', to: check }])
  // By the compiler's count each effect step counts once for every way a run reaches it: the first open one way, the
  // second and the last two ways (by the branch's then and else), so max_effects is 5.
  expect((await world(t)).capsules.get(s).logic.op.max_effects).toBe(5)
})
