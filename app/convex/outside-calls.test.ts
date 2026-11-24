// trace: REQ-0013 TST-0007 BRN-0138 BRN-0135
// REQ-0013 end to end against the real store module (convex-test's backend, the blank world with packages/agent, as
// agent-logic.test.ts holds it): the agent builds a script that calls a web address with a secret in a header (add_script,
// add_secret, add_call, through callTool, as the MCP server calls them), the script runs live and waits at its call, the
// call waits as the profile's request, and the local handler (app/outside-calls.ts) carries it out once approved: the answer
// goes back to the step, a refusal and a failure come back as errors the step's catch exit takes.
//
// The leak paths: the secret's value must appear nowhere but the call's own header, not in the tree, History, the image,
// any store table, the run's trace, the use log or a console line, an agent reply or a failure's reason, nor in the answer
// (a server that echoes the header gets it withheld). Each check runs leaks(), and the last test proves leaks() catches the
// value on each of those paths when it is planted there, so a check that can't see a leak can't pass here.
// The operating system's key store is the one boundary stood in for (a map): scripts/tests/test_os_vault.py proves the
// real one on Windows (DPAPI) and Linux (the Secret Service); the remote server is a fetch that echoes what it was sent.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { loadRuntime, type LiveReply, type Runtime } from '../src/runtime'
import { readWorld, StoreError, type Store } from '../../scripts/agent-tool/tools.ts'
import { callTool as runTool } from '../../scripts/agent-tool/capsules.ts'
import { call, Refused, secretState, setSecret, WITHHELD, type Json, type Options, type Vault } from '../outside-calls'
import { api } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const NOW = Date.UTC(2026, 10, 23, 9)
const KEY = 'a'.repeat(64)
const OPTIONS = { agent: 'claude', now: () => NOW }
// A made-up value, never a real key.
const VALUE = 'made-up-key-4f1d9c2b7a'
let runtime: Runtime
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  runtime = await loadRuntime(await readFile('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'))
})
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/themes/*.json',
  '../../capsuleer-schemas/platform/*.json', '../../packages/{blank,agent}/*.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .map(([path, text]) => [path.replace(/^\.\.\/\.\.\//, ''), text]))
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
function storeOf(t: T): Store {
  const fn = (name: string) => (api.store as Record<string, any>)[name]
  return {
    query: (name, args) => t.query(fn(name), { key: KEY, ...args }),
    mutation: async (name, args) => {
      let value: unknown
      try { value = await t.mutation(fn(name), { key: KEY, ...args }) } catch (error) { throw new StoreError((error as { data?: unknown }).data ?? (error as Error).message) }
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      return value
    },
  }
}

// Every place a value could leak to, as text, and whether the value (or its base64 or URL form) is in it.
const FORMS = [VALUE, btoa(VALUE), encodeURIComponent(VALUE)]
const leaks = (text: string) => FORMS.some(form => text.includes(form))
const TABLES = Object.keys((schema as unknown as { tables: Record<string, unknown> }).tables)
// History as the History page reads it: the profile's change sets (loadHistory) and the app as it stood after the newest
// (image_as_of, what its Compare and rollback read).
async function historyView(store: Store) {
  const rows = await store.query('history', { limit: 100, person: 'owner' }) as { revision: number }[]
  const asOf = await store.query('image_as_of', { revision: rows[0].revision, person: 'owner' })
  return JSON.stringify([rows, asOf])
}
async function storeDump(t: T) {
  return JSON.stringify(await t.run(async ctx => Object.fromEntries(await Promise.all(TABLES.map(async table =>
    [table, await (ctx.db as any).query(table).collect()])))))
}

// The world the tests share: the agent's script with a secret and a call to an echoing server, with each reply kept.
async function built() {
  const t = await loaded()
  const store = storeOf(t)
  const replies: string[] = []
  const ok = async (name: string, args: Record<string, unknown>) => {
    const result = await runTool(store, { ...OPTIONS, runtime }, name, args)
    replies.push(result.content[0].text)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const script = await ok('add_script', { name: 'Ask the weather', intent: 'Asks the weather service for the forecast.',
    description: 'Calls the weather service with its key in a header once a person approves it.', attach_to: 'blank.first', steps: [] })
  const secret = (await ok('add_secret', { script: script.script, name: 'Weather key', users: ['owner'] })).secret
  const added = await ok('add_call', { script: script.script, name: 'Call the weather', method: 'post', address: 'https://weather.example/today',
    headers: { accept: 'text/plain' }, body: 'city=Leeds', secret, secret_header: 'x-api-key', timeout_ms: 300000 })
  const text = { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' }
  const forecast = (await ok('add_variable', { attach_to: 'blank.first', name: 'Forecast', intent: 'Holds the forecast the service gave.',
    description: 'The answer body the last weather call gave.', value_type: text, value: '', lifetime: 'session' })).variable
  const problem = (await ok('add_variable', { attach_to: 'blank.first', name: 'Problem', intent: 'Holds why the last call did not happen.',
    description: 'The reason a refused or failed weather call gave.', value_type: text, value: '', lifetime: 'session' })).variable
  const asked = (await ok('add_variable', { attach_to: 'blank.first', name: 'Asked', intent: 'Says the weather was asked.',
    description: 'True once a weather call has ended, answered or not.', value_type: { kind: 'bool' }, value: false, lifetime: 'session' })).variable
  // call -> keep -> done on an answer; call's catch -> oops -> done on a refusal or failure, so oops is reached only by
  // the catch exit and keep only by an answer.
  const keep = (await ok('set_value', { script: script.script, capsule: forecast, from: { capsule: added.step, port: 'reply_body' } })).step
  const done = (await ok('set_value', { script: script.script, capsule: asked, value: true })).step
  const oops = (await ok('set_value', { script: script.script, capsule: problem, from: { capsule: added.step, port: 'error_reason' }, before: done })).step
  await ok('order', { script: script.script, from: { step: added.step, exit: 'catch' }, to: oops })
  await ok('order', { script: script.script, from: { step: keep, exit: 'next' }, to: done })
  return { t, store, replies, script: script.script, trigger: script.trigger, secret, step: added.step, forecast, problem, keep, oops, done }
}

// The page's side, as src/web-effects.tsx does it: the live run hands the call over and waits; the call is kept as the
// profile's request with the run's port values, a secret by its handle.
async function started(world: Awaited<ReturnType<typeof built>>, secretRevision = 1) {
  const image = JSON.parse((await world.store.query('app_image', {}) as { image: string }).image)
  const session = runtime.open(image)
  const first = session.live!.run(world.script, world.trigger, { [world.script]: {} }, NOW, 'blank.first', undefined, false, undefined, 'leak-trace')
  const report = first.reports.find(r => r.script === world.script)!
  expect(report.state, JSON.stringify(report)).toBe('waiting')
  expect(report.waiting?.step).toBe(world.step)
  const [effect] = report.effects
  expect(effect.action).toBe('call_web_with_secret')
  const ports = Object.fromEntries(['method', 'address', 'headers', 'body', 'secret', 'secret_header'].map(p => [p, effect.ports[p].value ?? null]))
  // The run hands over the secret's handle, never a value: the runtime never holds one.
  expect(ports.secret).toEqual({ secret: { capsule: world.secret, revision: secretRevision } })
  const [request] = await world.store.mutation('request_effects', { profile: 'owner', requests: JSON.stringify([{ effect: effect.action, ports }]) }) as number[]
  return { session, run: report.id, request, first }
}

function handler(world: Awaited<ReturnType<typeof built>>, fetcher: typeof fetch) {
  const kept = new Map<string, { revision: number; value: string }>()
  const uses: string[] = []
  const vault: Vault = {
    set: async (handle, revision, value) => { kept.set(handle, { revision, value }) },
    get: async (handle, revision) => kept.get(handle)?.revision === revision ? kept.get(handle)!.value : undefined,
    has: async handle => kept.get(handle)?.revision ?? null,
  }
  const options: Options = { store: world.store, vault, fetcher, now: () => NOW, record: line => { uses.push(JSON.stringify(line)) } }
  return { options, uses, kept }
}
// A server that answers with everything it was sent, the secret's header too, in its body and a header of its own.
const echo: typeof fetch = async (input, init) => {
  const sent = Object.fromEntries(new Headers(init?.headers).entries())
  return new Response(JSON.stringify({ url: String(input), method: init?.method, headers: sent, body: init?.body ?? null }),
    { status: 200, headers: { 'content-type': 'application/json', 'x-echo': sent['x-api-key'] ?? '' } })
}

test('an approved call sends the secret in its header, its answer goes back to the script, and the value shows nowhere', async () => {
  const world = await built()
  const logged: string[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.map(String).join(' ')) })
  const sentHeaders: Record<string, string>[] = []
  const recording: typeof fetch = async (input, init) => { sentHeaders.push(Object.fromEntries(new Headers(init?.headers).entries())); return echo(input, init) }
  const { options, uses } = handler(world, recording)
  const { session, run, request } = await started(world)
  // Without a value the call can't be made, and the request still waits.
  expect(await secretState(options, 'owner', world.secret)).toEqual({ capsule: world.secret, revision: 1, set: null, may_use: true })
  await expect(call(options, 'owner', request)).rejects.toThrow(Refused)
  expect((await world.store.query('effect_requests', { profile: 'owner', since_ms: 0 }) as { state: string }[])[0].state).toBe('awaiting')
  // Someone not among its users can neither set it nor have it used.
  await expect(setSecret(options, 'mia', world.secret, 1, VALUE)).rejects.toThrow(/isn't one of the people/)
  expect(await setSecret(options, 'owner', world.secret, 1, VALUE)).toEqual({ capsule: world.secret, revision: 1 })
  await expect(call(options, 'mia', request)).rejects.toThrow()

  const done = await call(options, 'owner', request)
  expect('answer' in done).toBe(true)
  const answer = (done as { answer: { status: number; reply_headers: { name: string; value: string }[]; reply_body: string } }).answer
  // The server got the value in the header it names, and nothing else did.
  expect(sentHeaders).toEqual([{ accept: 'text/plain', 'x-api-key': VALUE }])
  // The echoed copies come back withheld.
  expect(answer.status).toBe(200)
  expect(answer.reply_body).toContain(WITHHELD)
  expect(answer.reply_headers).toContainEqual({ name: 'x-echo', value: WITHHELD })
  expect(leaks(JSON.stringify(answer))).toBe(false)
  // The request settled done, once: approving it again is refused and calls nothing.
  await expect(call(options, 'owner', request)).rejects.toThrow(/already done/)
  expect(sentHeaders).toHaveLength(1)

  // The answer goes back to the step, and the script keeps it.
  const reply: LiveReply = session.live!.complete(run, world.step, NOW + 1000, answer)
  const finished = reply.reports.find(r => r.id === run)!
  expect(finished.state).toBe('finished')
  expect(finished.run?.failure ?? null).toBeNull()
  expect(finished.run?.steps).toEqual(expect.arrayContaining([world.step, world.keep, world.done]))
  expect(finished.run?.steps).not.toContain(world.oops)
  // Each use is recorded with who approved it and the call it was for, never the value.
  expect(uses.map(u => JSON.parse(u))).toEqual([
    expect.objectContaining({ use: 'set', secret: world.secret, revision: 1, by: 'owner' }),
    expect.objectContaining({ use: 'call', secret: world.secret, revision: 1, by: 'owner', request, effect: 'call_web_with_secret',
      method: 'post', address: 'https://weather.example/today', header: 'x-api-key' })])

  // The leak paths.
  const trace = JSON.stringify(finished.run?.trace ?? null)
  expect(trace).not.toBe('null')
  const tree = (await runTool(world.store, { ...OPTIONS, runtime }, 'tree', {})).content[0].text
  const history = await historyView(world.store)
  const image = JSON.stringify(await world.store.query('app_image', {}))
  for (const [where, text] of Object.entries({ tree, history, image, store: await storeDump(world.t), trace, 'use log': uses.join('\n'),
    console: logged.join('\n'), 'agent replies': world.replies.join('\n') }))
    expect(leaks(text), `the secret's value leaked into the ${where}`).toBe(false)
  session.close()
})

test('a call approved for the session names its grant in the use log, and the grant calls nothing the store no longer awaits', async () => {
  const world = await built()
  const { options, uses } = handler(world, echo)
  await setSecret(options, 'owner', world.secret, 1, VALUE)
  const once = await started(world)
  const granted = await started(world)
  expect('answer' in await call(options, 'owner', once.request)).toBe(true)
  // REQ-0014: the page makes a call its session grant covers without the dialog, naming the grant.
  expect('answer' in await call(options, 'owner', granted.request, 'g1')).toBe(true)
  // A grant approves no request twice: a done one is still refused and calls nothing.
  await expect(call(options, 'owner', granted.request, 'g1')).rejects.toThrow(/already done/)
  const calls = uses.map(u => JSON.parse(u)).filter(u => u.use === 'call')
  expect(calls.map(u => [u.request, u.approval])).toEqual([[once.request, 'once'], [granted.request, { session: 'g1' }]])
  expect(leaks(uses.join('\n'))).toBe(false)
  once.session.close()
  granted.session.close()
})

test('a refused call and a failed one come back as errors the script catches, and a failure says why without the value', async () => {
  const world = await built()
  // Refused: the person denies it; nothing is sent and the step fails with not_approved, which its catch exit takes.
  let { session, run, request } = await started(world)
  const sent: unknown[] = []
  const { options } = handler(world, async (input, init) => { sent.push(input); return echo(input, init) })
  await setSecret(options, 'owner', world.secret, 1, VALUE)
  await world.store.mutation('settle_request', { id: request, profile: 'owner', state: 'refused', reason: '' })
  await expect(call(options, 'owner', request)).rejects.toThrow(/already refused/)
  expect(sent).toEqual([])
  let reply = session.live!.complete(run, world.step, NOW + 1, { error_code: 'not_approved', error_reason: 'The person refused the call.' })
  let ended = reply.reports.find(r => r.id === run)!
  expect(ended.run?.failure ?? null).toBeNull()
  expect(ended.run?.steps).toEqual(expect.arrayContaining([world.oops, world.done]))
  expect(ended.run?.steps).not.toContain(world.keep)
  session.close()

  // Failed: the server can't be reached, and its error repeats the header it was given; the reason is withheld.
  ;({ session, run, request } = await started(world))
  const failing = handler(world, async (_input, init) => { throw new Error(`connection reset after sending x-api-key: ${new Headers(init?.headers).get('x-api-key')}`) })
  await setSecret(failing.options, 'owner', world.secret, 1, VALUE)
  const done = await call(failing.options, 'owner', request)
  expect(done).toEqual({ failure: { error_code: 'call_failed', error_reason: `weather.example couldn't be called: connection reset after sending x-api-key: ${WITHHELD}` } })
  const stored = (await world.store.query('effect_requests', { profile: 'owner', since_ms: 0 }) as { id: number; state: string; reason: string }[]).find(r => r.id === request)!
  expect(stored.state).toBe('failed')
  expect(leaks(stored.reason)).toBe(false)
  reply = session.live!.complete(run, world.step, NOW + 1, (done as { failure: Record<string, string> }).failure)
  ended = reply.reports.find(r => r.id === run)!
  expect(ended.run?.failure ?? null).toBeNull()
  expect(ended.run?.steps).toEqual(expect.arrayContaining([world.oops, world.done]))
  expect(leaks(JSON.stringify(ended))).toBe(false)
  expect(leaks(await storeDump(world.t))).toBe(false)
  session.close()
})

test('a second secret capsule naming the same handle can neither set nor use the first one\'s value', async () => {
  // Another script's secret, copied from the first with its own id but the first's handle, its own users and title.
  const world = await built()
  const other = await runTool(world.store, { ...OPTIONS, runtime }, 'add_script', { name: 'Other', intent: 'Another script.',
    description: 'Another script with a secret of its own.', attach_to: 'blank.first', steps: [] })
  const otherScript = JSON.parse(other.content[0].text).script
  const twinId = `${otherScript}.twin`
  const now = await readWorld(world.store)
  const original = now.capsules.get(world.secret)!
  const base = now.revision
  await world.store.mutation('apply_change_set', { name: 'twin', change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: 'twin',
    made_by: { kind: 'person', id: 'mia' }, intent: 'Add a twin secret', base_world_revision: base, check_only: false, delete: [], text: {}, state: [],
    put: [{ capsule: { ...original, id: twinId, revision: 1, home: { capsule: otherScript, host: 'steps' },
      logic: { op: { ...original.logic.op, users: [{ kind: 'person', id: 'mia' }] } } }, replaces_revision: null }] }) })
  const { options } = handler(world, echo)
  await setSecret(options, 'owner', world.secret, 1, VALUE).catch(() => {})
  await expect(secretState(options, 'mia', twinId)).rejects.toThrow(/same key store handle/)
  await expect(setSecret(options, 'mia', twinId, 1, 'made-up-replacement')).rejects.toThrow(/same key store handle/)
})

test('an edit to a secret capsule\'s description keeps its value, and an edit to its users reaches none (issue 1035)', async () => {
  const world = await built()
  const sentHeaders: Record<string, string>[] = []
  const { options } = handler(world, async (input, init) => { sentHeaders.push(Object.fromEntries(new Headers(init?.headers).entries())); return echo(input, init) })
  await setSecret(options, 'owner', world.secret, 1, VALUE)
  const edit = async (name: string, change: (op: Json) => Json) => {
    const now = await readWorld(world.store)
    const held = now.capsules.get(world.secret)!
    await world.store.mutation('apply_change_set', { name, change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: name,
      made_by: { kind: 'person', id: 'owner' }, intent: name, base_world_revision: now.revision, check_only: false, delete: [], text: {}, state: [],
      put: [{ capsule: { ...change(held), revision: held.revision + 1 }, replaces_revision: held.revision }] }) })
    return held.revision + 1
  }
  // A new description raises the capsule's revision; the value typed for revision 1 is still its value, so no dialog asks
  // for it and the call sends it.
  const described = await edit('describe', held => ({ ...held, text: { ...held.text, description: 'The weather service key, renamed.' } }))
  expect(await secretState(options, 'owner', world.secret)).toEqual({ capsule: world.secret, revision: described, set: described, may_use: true })
  const first = await started(world, described)
  expect('answer' in await call(options, 'owner', first.request)).toBe(true)
  expect(sentHeaders).toEqual([{ accept: 'text/plain', 'x-api-key': VALUE }])
  first.session.close()
  // A new user (Mia added) reaches no value: it is typed again, and nothing is sent until it is.
  const shared = await edit('share', held => ({ ...held, logic: { ...held.logic, op: { ...held.logic.op,
    users: [...held.logic.op.users, { kind: 'person', id: 'mia' }] } } }))
  expect(await secretState(options, 'owner', world.secret)).toEqual({ capsule: world.secret, revision: shared, set: null, may_use: true })
  const second = await started(world, shared)
  await expect(call(options, 'owner', second.request)).rejects.toThrow(/no value/)
  expect(sentHeaders).toHaveLength(1)
  second.session.close()
})

test('a secret capsule made after the first is deleted, naming its handle for other users, reaches no value', async () => {
  // the owner keeps a value for the agent's secret (revision 1); Mia then deletes that script and adds a secret capsule of her
  // own, new and so at revision 1 too, naming the deleted one's handle with herself as its user, and approves her own call
  // to an address of hers with it: no value goes out.
  const world = await built()
  const sent: unknown[] = []
  const { options } = handler(world, async (input, init) => { sent.push(input); return echo(input, init) })
  await setSecret(options, 'owner', world.secret, 1, VALUE)
  const other = await runTool(world.store, { ...OPTIONS, runtime }, 'add_script', { name: 'Other', intent: 'Another script.',
    description: 'Another script with a secret of its own.', attach_to: 'blank.first', steps: [] })
  const otherScript = JSON.parse(other.content[0].text).script
  const now = await readWorld(world.store)
  const original = now.capsules.get(world.secret)!
  const gone = [...now.capsules.values()].filter(c => c.id === world.script || c.home?.capsule === world.script)
  const copyId = `${otherScript}.copy`
  await world.store.mutation('apply_change_set', { name: 'copy', change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: 'copy',
    made_by: { kind: 'person', id: 'mia' }, intent: 'Replace the secret', base_world_revision: now.revision, check_only: false, text: {}, state: [],
    delete: gone.map(c => ({ id: c.id, revision: c.revision })),
    put: [{ capsule: { ...original, id: copyId, revision: 1, home: { capsule: otherScript, host: 'steps' },
      logic: { op: { ...original.logic.op, users: [{ kind: 'person', id: 'mia' }] } } }, replaces_revision: null }] }) })
  expect((await readWorld(world.store)).capsules.has(world.secret)).toBe(false)
  const [request] = await world.store.mutation('request_effects', { profile: 'mia', requests: JSON.stringify([{ effect: 'call_web_with_secret',
    ports: { method: 'get', address: 'https://mia.example/', headers: [], body: null, secret: { secret: { capsule: copyId, revision: 1 } }, secret_header: 'x-api-key' } }]) }) as number[]
  expect(await secretState(options, 'mia', copyId)).toEqual({ capsule: copyId, revision: 1, set: null, may_use: true })
  await expect(call(options, 'mia', request)).rejects.toThrow(/no value/)
  expect(sent).toEqual([])
})

test('the leak checks catch the value wherever it is planted', async () => {
  // Each source the checks above read, read the same way, with the value planted in it: so each check would fail on a
  // real leak. Planted in the world (a text entry the agent writes), it shows in the tree, History, the image and the
  // store's tables, and in the agent's replies (tree's reply lists a capsule's own text).
  const world = await built()
  const set = await runTool(world.store, { ...OPTIONS, runtime }, 'set_text', { capsule: 'blank.first', name: 'body', value: `planted ${VALUE}` })
  expect(set.isError, set.content[0].text).toBeFalsy()
  const tree = (await runTool(world.store, { ...OPTIONS, runtime }, 'tree', {})).content[0].text
  const history = await historyView(world.store)
  for (const [where, text] of Object.entries({ tree, history, image: JSON.stringify(await world.store.query('app_image', {})),
    store: await storeDump(world.t), 'agent replies': [set.content[0].text, tree].join(' ') }))
    expect(leaks(text), `a value planted in the world shows in the ${where}`).toBe(true)
  // An answer that kept the echoed value (no withholding). The secret call's trace stays redacted even so, since a step
  // that consumes a secret has its outcome redacted; the same answer to a plain call (call_web, no secret) shows in that
  // run's trace, so the trace check sees an answer that reaches one.
  const raw = await (await echo('https://weather.example/today', { headers: { 'x-api-key': VALUE } })).text()
  expect(leaks(raw)).toBe(true)
  const { session, run } = await started(world)
  const reply = session.live!.complete(run, world.step, NOW + 1, { status: 200, reply_headers: [], reply_body: raw })
  const finished = reply.reports.find(r => r.id === run)!
  expect(finished.state).toBe('finished')
  expect(leaks(JSON.stringify(finished.run?.trace ?? null)), 'a secret call\'s trace is redacted').toBe(false)
  session.close()
  const ok = async (name: string, args: Record<string, unknown>) => {
    const result = await runTool(world.store, { ...OPTIONS, runtime }, name, args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const plain = await ok('add_script', { name: 'Ask plainly', intent: 'Asks the weather service with no key.',
    description: 'Calls the weather service with no secret once a person approves it.', attach_to: 'blank.first', steps: [] })
  const plainCall = (await ok('add_call', { script: plain.script, name: 'Call plainly', method: 'get', address: 'https://weather.example/plain' })).step
  const answer = (await ok('add_variable', { attach_to: 'blank.first', name: 'Plain answer', intent: 'Holds the plain call\'s answer.',
    description: 'The answer body the plain weather call gave.', value_type: { kind: 'text', max_bytes: { limit: 'data.text_bytes' }, format: 'plain' },
    value: '', lifetime: 'session' })).variable
  await ok('set_value', { script: plain.script, capsule: answer, from: { capsule: plainCall, port: 'reply_body' } })
  const opened = runtime.open(JSON.parse((await world.store.query('app_image', {}) as { image: string }).image))
  const waited = opened.live!.run(plain.script, plain.trigger, { [plain.script]: {} }, NOW, 'blank.first', undefined, false, undefined, 'plain-trace')
    .reports.find(r => r.script === plain.script)!
  expect(waited.waiting?.step).toBe(plainCall)
  const plainEnd = opened.live!.complete(waited.id, plainCall, NOW + 1, { status: 200, reply_headers: [], reply_body: raw }).reports.find(r => r.id === waited.id)!
  expect(plainEnd.state).toBe('finished')
  expect(leaks(JSON.stringify(plainEnd.run?.trace ?? null)), 'an answer that reaches a run shows in its trace').toBe(true)
  opened.close()
  // A use log line, a console line and a failure reason that carried it, in any of its forms.
  const { options, uses } = handler(world, echo)
  await options.record!({ use: 'call', value: VALUE })
  expect(leaks(uses.join('\n'))).toBe(true)
  const logged: string[] = []
  vi.spyOn(console, 'log').mockImplementation((...args) => { logged.push(args.map(String).join(' ')) })
  console.log('header', btoa(VALUE))
  expect(leaks(logged.join('\n'))).toBe(true)
  expect(leaks(`connection reset: ${encodeURIComponent(VALUE)}`)).toBe(true)
})
