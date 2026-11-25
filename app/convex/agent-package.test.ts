// trace: REQ-0007 REQ-0014 ARC-0004 BRN-0146 BRN-0151 BRN-0152
// REQ-0007: the agent's own capsules (packages/agent) come into every world as scripts/dev_store.py puts them in: the
// world's documents (world_documents), its own seed set, then packages/agent as a seed set of its own (agent_seed) whose
// Agent group goes in the contents host of the world's app root (APP_ROOTS). In CAS's world, the blank world and the
// demo, the store accepts it and emits an image holding the Agent, drawn beside every page for its chat (REQ-0014), with a Skills group holding
// the builder skill and a Tools group holding one script per agent tool operation, every text key resolving.
/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import build from '../../crates/capsule-store/build.rs?raw'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import schema from './schema'

const modules = import.meta.glob('./**/*.*s')
const KEY = 'a'.repeat(64)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 16, 9)); vi.stubEnv('CAS_STORE_KEY', KEY) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

const FILES = Object.fromEntries(Object.entries(import.meta.glob(['../../capsuleer-schemas/catalogue/**/*.json', '../../capsuleer-schemas/*/*.json',
  '../../capsuleer-schemas/examples/valid/*.json', '../../packages/{cas/frame,blank,demo,agent}/*.json'],
{ query: '?raw', import: 'default', eager: true }) as Record<string, string>).map(([path, text]) => [path.replace(/^\.\.\/\.\.\//, ''), text]))
// The JSON files directly in a folder, sorted by name.
const json = (folder: string) => Object.keys(FILES).filter(p => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes('/')).sort()

// dev_store.world_documents: the baseline build.rs embeds, in its order, then the world's folders (WORLDS).
function documents(folders: string[]): [string, string][] {
  const catalogue = [...build.matchAll(/"(catalogue\/[^"]+\.json)"/g)].map(m => m[1])
  const embedded = [...build.matchAll(/paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)/g)].map(m => m[1])
  const migrations = Object.keys(FILES).map(p => /^capsuleer-schemas\/catalogue\/setting-migration-(\d+)\.json$/.exec(p))
    .filter(m => m !== null).sort((a, b) => Number(a![1]) - Number(b![1])).map(m => m![0])
  const paths = [...catalogue.map(n => `capsuleer-schemas/${n}`), ...migrations, ...embedded.flatMap(f => json(`capsuleer-schemas/${f}`)),
    ...folders.flatMap(json)]
  expect(paths.every(p => p in FILES), `the world lists files this test didn't read: ${paths.filter(p => !(p in FILES))}`).toBe(true)
  return paths.map(p => [p, FILES[p]])
}
// dev_store.seed_change: a seed folder put in on revision base, a capsule it gives no home in home's contents host.
function seed(folder: string, base: number, home?: string) {
  const docs = json(folder).map(p => JSON.parse(FILES[p]))
  const text: Record<string, Record<string, string>> = {}
  for (const doc of docs.filter(d => d.schema === 'capsuleer/text@1')) Object.assign(text[doc.locale] ??= {}, doc.entries)
  const put = docs.filter(d => d.schema === 'capsuleer/capsule@1')
    .map(capsule => ({ capsule: home !== undefined && !('home' in capsule) ? { ...capsule, home: { capsule: home, host: 'contents' } } : capsule, replaces_revision: null }))
  const themes = docs.filter(d => d.schema === 'capsuleer/theme@1')
  return { schema: 'capsuleer/change-set@1', id: 'world.seed', made_by: { kind: 'system', id: 'dev-store' }, intent: `Seed the world with ${folder}`,
    base_world_revision: base, check_only: false, put, delete: [], text, ...(themes.length ? { themes } : {}) }
}

// dev_store.WORLDS and APP_ROOTS.
const WORLDS: Record<string, { folders: string[]; own?: string; app: string }> = {
  cas: { folders: ['capsuleer-schemas/examples/valid', 'packages/cas/frame'], app: 'cas.app' },
  blank: { folders: [], own: 'packages/blank', app: 'blank.app' },
  demo: { folders: [], own: 'packages/demo', app: 'blank.app' },
}
const AGENT = 'packages/agent'
// The 28 operations of the agent tool, each a script capc passes in capsuleer-schemas/examples/valid/agent-tools.json.
const OPERATIONS = (JSON.parse(FILES['capsuleer-schemas/examples/valid/agent-tools.json']).capsules as { id: string; type: { id: string } }[])
  .filter(c => c.type.id === 'script').map(c => c.id.replace(/^harness\./, '')).sort()

type Image = { capsules: Record<string, { declaration?: Record<string, any> }> }

for (const [world, { folders, own, app }] of Object.entries(WORLDS)) {
  test(`the ${world} world takes packages/agent in: the Agent drawn in ${app} for its chat, its skills and its ${OPERATIONS.length} tools`, async () => {
    expect(OPERATIONS).toHaveLength(28)
    const t = convexTest(schema, modules)
    await t.mutation(api.store.load_world_batch, { key: KEY, batch: JSON.stringify({ sequence: 0, total: 1, documents: documents(folders) }), finish: true })
    if (own) await t.mutation(api.store.apply_change_set, { key: KEY, name: `${own}/seed`, change_set: JSON.stringify(seed(own, 0)) })
    const base = own ? 1 : 0
    await t.mutation(api.store.apply_change_set, { key: KEY, name: `${AGENT}/seed`, change_set: JSON.stringify(seed(AGENT, base, app)) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const row = await t.query(api.store.app_image, { key: KEY }) as { revision: number; image: string }
    expect(row.revision).toBe(base + 1)
    const image = JSON.parse(row.image) as Image
    const declared = (id: string) => image.capsules[id]?.declaration
    const inside = (parent: string) => Object.keys(image.capsules).filter(id => declared(id)?.home?.capsule === parent).sort()

    // The Agent: a group in the app root's contents host, drawn beside every page for its chat (REQ-0014: a person talks
    // to it there), holding its chat, its loop and a Skills group and a Tools group, the loop and the two groups hidden.
    const agent = declared('agent.claude')
    expect([agent?.type.id, agent?.home?.capsule, agent?.home?.host, agent?.values?.['placement.shown']]).toEqual(['group', app, 'contents', undefined])
    expect(inside('agent.claude')).toEqual(['agent.claude.chat', 'agent.claude.loop', 'agent.claude.skills', 'agent.claude.tools'])
    expect(['agent.claude.chat', 'agent.claude.loop', 'agent.claude.skills', 'agent.claude.tools'].map(id => [declared(id)?.type.id, declared(id)?.values?.['placement.shown']]))
      .toEqual([['group', undefined], ['script', false], ['group', false], ['group', false]])
    // The conversation is a table to read, so a long answer wraps whole instead of being cut off at the panel's edge
    // (issue 1042: a plain table wraps its cells, FAIL-0127).
    expect(declared('agent.claude.chat.said')?.content?.props?.plain).toBe(true)
    // Skills: the builder skill and the skill about the agent's own skills, each a text capsule whose body is a text entry,
    // the second after the first in placement order (the tool joins them in that order).
    // A third, the chat skill, says how to talk in the chat (REQ-0014).
    expect(inside('agent.claude.skills')).toEqual(['agent.claude.skills.build', 'agent.claude.skills.chat', 'agent.claude.skills.own'])
    for (const id of ['agent.claude.skills.build', 'agent.claude.skills.chat', 'agent.claude.skills.own']) {
      expect([declared(id)?.type.id, declared(id)?.content?.props?.body_key], id).toEqual(['text', `${id}.body`])
    }
    expect(declared('agent.claude.skills.build')?.values?.['placement.order'] ?? 0).toBeLessThan(declared('agent.claude.skills.own')?.values?.['placement.order'])
    // Tools: one script per operation, started by its call trigger, its effect the operation of the same name, and its
    // description naming each of its inputs.
    const tools = inside('agent.claude.tools')
    expect(tools).toEqual(OPERATIONS.map(op => `agent.claude.tools.${op}`))
    for (const id of tools) {
      const op = id.replace('agent.claude.tools.', '')
      expect([declared(id)?.type.id, declared(`${id}.start`)?.logic?.op, declared(`${id}.do`)?.logic?.op?.action], id)
        .toEqual(['script', { name: 'trigger', on: 'call' }, op])
      const inputs = (declared(id)!.ports ?? []).filter((p: { direction: string }) => p.direction === 'in').map((p: { name: string }) => p.name)
      for (const input of inputs) expect(declared(id)!.text.description, `${id} says what ${input} is`).toMatch(new RegExp(`\\b${input}, `))
    }

    // Every capsule of the package is in the image, and every text key it names resolves through the text table to the
    // package's words.
    const docs = json(AGENT).map(p => JSON.parse(FILES[p]))
    const ids = docs.filter(d => d.schema === 'capsuleer/capsule@1').map(d => d.id as string)
    expect(ids.filter(id => !(id in image.capsules))).toEqual([])
    const rows = await t.query(internal.store.owner_tables, {}) as { document: { name: string }[]; text_entry: { key: string; value: string; locale: string }[] }
    const words = Object.fromEntries(rows.text_entry.filter(e => e.locale === 'en-GB').map(e => [e.key, e.value]))
    const keys = ids.flatMap(id => [declared(id)!.text.title_key, declared(id)!.content?.props?.body_key].filter(Boolean)) as string[]
    const shipped = docs.find(d => d.schema === 'capsuleer/text@1').entries as Record<string, string>
    expect(Object.fromEntries(keys.map(key => [key, words[key]]))).toEqual(Object.fromEntries(keys.map(key => [key, shipped[key]])))
    expect(keys.every(key => shipped[key])).toBe(true)
    // The store keeps a text entry to 2,000 characters. Each packaged skill stays at 1,900 or under, so the agent can add a
    // line or two to its own skill before it has to start another (the builder skill, the longest, is 1,900 as shipped).
    for (const key of ['agent.claude.skills.build.body', 'agent.claude.skills.own.body', 'agent.claude.skills.chat.body']) expect(shipped[key].length, key).toBeLessThanOrEqual(1900)
    // The chat shows the agent's words as they are, so its chat skill asks for no markdown (FAIL-0158).
    expect(shipped['agent.claude.skills.chat.body']).toContain('write no markdown')
    // The set is logged under the folder's name, which dev_store.refresh_cas reads to know the store has taken it in.
    expect(rows.document.some(d => d.name.startsWith(`${AGENT}/seed@`))).toBe(true)
    // Issue 862: the seed is the system's (dev_store.MAKER), not an agent's, so a person's Undo of it, which History offers
    // on any agent's change (BRN-0147), is refused and the Agent stays.
    await expect(t.mutation(api.store.undo_change_set, { key: KEY, revision: base + 1, profile: 'owner' })).rejects.toThrow(/isn't owner's own change/)
    expect(JSON.parse((await t.query(api.store.app_image, { key: KEY }) as { image: string }).image).capsules['agent.claude']).toBeDefined()
  })
}
