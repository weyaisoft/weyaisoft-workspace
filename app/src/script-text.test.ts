// trace: BRN-0111
// A script as text: every script CAS ships reads back as itself, an edit rewrites only the capsules it touches, and a
// bad edit is refused at its line, by the text reader or by the compiler the app checks the change set with.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import casImage from '../cas-image.json'
import demoImage from '../demo-image.json'
import type { AppImage } from './image'
import { isEmpty, readScriptText, refusalLine, scriptsOf, scriptText, TextProblem, type Maker } from './script-text'
import { prepareChecks, useCompiler } from './precheck'
import { callStore, refusalsOf, saveScript, type StoreAddress } from './store'

const cas = casImage as unknown as AppImage, demo = demoImage as unknown as AppImage
const maker: Maker = { profile: 'owner', locale: 'en-GB', now: 1795046400000, describe: intent => `Added as text. ${intent}`,
  title: name => name.replace(/_/g, ' ') }
const TEA = 'cas.pages.tea.brew_script'
const lineOf = (text: string, start: string) => text.split('\n').findIndex(line => line.startsWith(start)) + 1

describe('BRN-0111: a script as text', () => {
  it('reads every script CAS and the demo ship back as itself, changing nothing', () => {
    const scripts = [...scriptsOf(cas).map(id => [cas, id] as const), ...scriptsOf(demo).map(id => [demo, id] as const)]
    expect(scriptsOf(cas).length).toBeGreaterThanOrEqual(56)
    for (const [image, id] of scripts) {
      const { text } = scriptText(image, id)
      const change = readScriptText(image, id, text, maker)
      expect(isEmpty(change), `${id} read back unchanged:\n${text}\n${JSON.stringify(change.put, null, 1)}`).toBe(true)
    }
  })

  it("shows Tea's brew script with its steps, flow and wires, and an edit puts only the capsule it changes", () => {
    const { text } = scriptText(cas, TEA)
    expect(text).toMatch(/^script max_effects=0 +# Time the steep\.$/m)
    expect(text).toMatch(/^step pressed trigger on=button ref=cas\.pages\.tea\.steep +# Start on the steep button\.$/m)
    expect(text).toContain('\n  when <- variable cas.pages.tea.pot.steeping\n')
    expect(text).toContain('\nflow busy then -> end\n')
    expect(text).toContain('\nwire start.started -> timer.start\n')
    const change = readScriptText(cas, TEA, text.replace('duration_ms=60000', 'duration_ms=5000'), maker)
    expect(change.delete).toEqual([])
    expect(change.put.map(p => [p.capsule.id, p.capsule.revision, p.replaces_revision])).toEqual([[`${TEA}.timer`, 2, 1]])
    expect((p => (p.logic as { op: unknown }).op)(change.put[0].capsule)).toEqual({ name: 'timer', duration_ms: 5000, repeat: false })
    // A line taken away deletes its capsule; a line added makes one with its title text, from its note.
    const added = readScriptText(cas, TEA, text.replace(/^rule one .*\n( {2}.*\n)*/m, '') + 'rule two const value_type={"kind":"decimal","unit":"count"} value="2"  # Two pots at once.\n', maker)
    expect(added.delete).toEqual([{ id: `${TEA}.one`, revision: 1 }])
    expect(added.put.map(p => [p.capsule.id, p.replaces_revision])).toEqual([[`${TEA}.two`, null]])
    expect(added.put[0].capsule).toMatchObject({ home: { capsule: TEA, host: 'steps' }, type: { id: 'rule' }, owner: { kind: 'person', id: 'owner' },
      text: { title_key: `${TEA}.two.title`, intent: 'Two pots at once.', description: 'Added as text. Two pots at once.' } })
    expect(added.text).toEqual({ 'en-GB': { [`${TEA}.two.title`]: 'two' } })
  })

  it('refuses text it cannot read at its line', () => {
    const { text } = scriptText(cas, TEA)
    const problem = (edited: string) => { try { readScriptText(cas, TEA, edited, maker) } catch (error) { if (error instanceof TextProblem) return error.problem; throw error } }
    const line = lineOf(text, 'rule timer')
    expect(problem(text.replace('duration_ms=60000', 'duration_ms={60000'))).toMatchObject({ line, key: 'cas.script_text.error.unclosed' })
    expect(problem(text.replace('rule timer timer', 'rul timer timer'))).toMatchObject({ line, key: 'cas.script_text.error.keyword', values: { word: 'rul' } })
    expect(problem(text + 'step fresh return\n')).toMatchObject({ line: text.split('\n').length, key: 'cas.script_text.error.new_intent' })
  })
})

// The compiler built for WebAssembly, holding CAS's world as scripts/dev_store.py loads it (as precheck.test.ts does).
type Fs = { readFile(path: string, encoding?: 'utf8'): Promise<Uint8Array & string>; readdir(path: string): Promise<string[]> }
const fs = () => vi.importActual<Fs>('node:fs/promises')
const catalogue = import.meta.glob<string>('../../capsuleer-schemas/catalogue/*.json', { query: '?raw', import: 'default', eager: true })
const raw = (pattern: Record<string, string>) => Object.entries(pattern).sort(([a], [b]) => (a < b ? -1 : 1))
const world: (readonly [string, string])[] = [
  ...['settings', 'setting-ledger', 'text.en-GB', 'core'].map(name => [`catalogue/${name}.json`, catalogue[`../../capsuleer-schemas/catalogue/${name}.json`]] as const),
  ...Object.entries(catalogue).filter(([path]) => /setting-migration-\d+\.json$/.test(path))
    .sort(([a], [b]) => Number(a.match(/(\d+)\.json$/)![1]) - Number(b.match(/(\d+)\.json$/)![1])),
  ...raw(import.meta.glob<string>('../../capsuleer-schemas/themes/*.json', { query: '?raw', import: 'default', eager: true })),
  ...raw(import.meta.glob<string>('../../capsuleer-schemas/examples/valid/*.json', { query: '?raw', import: 'default', eager: true })),
]
const address: StoreAddress = { store: 'http://127.0.0.1:3000', db: 'capsuleer-dev', profile: 'owner' }
// A store that answers client_world, and a stopped one, which shows whether a change passed the check.
const running = async (_url: string, init: RequestInit) => {
  const name = String(JSON.parse(String(init.body)).path).replace(/^store:/, '')
  const value = name === 'client_world' ? JSON.stringify({ world_revision: 0, documents: world, person_state: [], lasting: [] }) : null
  return new Response(JSON.stringify({ status: 'success', value }), { status: 200 })
}
const stopped = async () => { throw TypeError('Failed to fetch') }

describe('BRN-0111: a script edited as text is checked by the compiler', () => {
  beforeAll(async () => {
    const { readdir, readFile } = await fs()
    for (const name of (await readdir('../packages/cas/frame')).filter(name => name.endsWith('.json')).sort())
      world.push([`packages/cas/frame/${name}`, await readFile(`../packages/cas/frame/${name}`, 'utf8')])
    world.splice(0, world.length, ...world.filter(([, text]) => !text.includes('"capsuleer/change-set@1"')))
    useCompiler(async () => (await fs()).readFile('../target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm'))
    expect(await prepareChecks(address, 0, (name, args) => callStore(address, name, args, running))).toBe(true)
  })

  it('passes a good edit on to the store, and refuses a bad one naming its line', async () => {
    const { text } = scriptText(cas, TEA)
    const good = readScriptText(cas, TEA, text.replace('duration_ms=60000', 'duration_ms=5000'), maker)
    await expect(saveScript(address, 0, good, 'Edit as text', stopped)).rejects.toThrow(/^Cannot reach the store/)
    const bad = readScriptText(cas, TEA, text.replace('set variable=cas.pages.tea.pot.pots', 'set variable=cas.pages.tea.pot.nothing'), maker)
    const error = await saveScript(address, 0, bad, 'Edit as text', stopped).then(() => undefined, (e: unknown) => e)
    expect(String(error)).toMatch(/Refused before sending/)
    const refusals = refusalsOf(error)
    expect(refusals.length).toBeGreaterThan(0)
    expect(refusals.map(r => refusalLine(bad, r))).toContain(lineOf(text, 'step set_pots'))
  })
})
