// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
// Goal 26b: the app checks a change set with the compiler built for WebAssembly before sending it, against the world it
// holds: an invalid edit is refused at once with the store stopped, and nothing is sent; a valid one still goes to the
// store, which stays the judge; the held world follows the store's saves; a missing world or compiler never stops a save.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { heldRevision, prepareChecks, useCompiler } from './precheck'
import { callStore, saveSettings, type StoreAddress } from './store'

// Paths from app/, where the tests run; cargo puts the module there (`cargo build -p capsule-compiler-wasm --target wasm32-unknown-unknown --release`).
type Fs = { readFile(path: string, encoding?: 'utf8'): Promise<Uint8Array & string>; readdir(path: string): Promise<string[]> }
const fs = () => vi.importActual<Fs>('node:fs/promises')
const module = async () => (await fs()).readFile('../target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm')
// The world as scripts/dev_store.py loads it: the store's baseline in build.rs's order, then the CAS frame.
const frame = '../packages/cas/frame'
const raw = (pattern: Record<string, string>) => Object.entries(pattern).sort(([a], [b]) => (a < b ? -1 : 1))
const catalogue = import.meta.glob<string>('../../capsuleer-schemas/catalogue/*.json', { query: '?raw', import: 'default', eager: true })
const migrations = Object.entries(catalogue).filter(([path]) => /setting-migration-\d+\.json$/.test(path))
  .sort(([a], [b]) => Number(a.match(/(\d+)\.json$/)![1]) - Number(b.match(/(\d+)\.json$/)![1]))
const world: (readonly [string, string])[] = [
  ...['settings', 'setting-ledger', 'text.en-GB', 'core'].map(name => [`catalogue/${name}.json`, catalogue[`../../capsuleer-schemas/catalogue/${name}.json`]] as const),
  ...migrations,
  ...raw(import.meta.glob<string>('../../capsuleer-schemas/themes/*.json', { query: '?raw', import: 'default', eager: true })),
  ...raw(import.meta.glob<string>('../../capsuleer-schemas/examples/valid/*.json', { query: '?raw', import: 'default', eager: true })),
]
// The app serves no package folder; the frame is read from disk.
beforeAll(async () => {
  const { readdir, readFile } = await fs()
  for (const name of (await readdir(frame)).filter(name => name.endsWith('.json')).sort())
    world.push([`packages/cas/frame/${name}`, await readFile(`${frame}/${name}`, 'utf8')])
  world.splice(0, world.length, ...world.filter(([, text]) => !text.includes('"capsuleer/change-set@1"')))
})

const address: StoreAddress = { store: 'http://127.0.0.1:3000', db: 'capsuleer-dev', profile: 'owner' }
const clientWorld = (revision: number) => JSON.stringify({ world_revision: revision, documents: world, person_state: [], lasting: [] })
// A store that answers client_world and accepts every change set, or one that is stopped.
function store(running: boolean) {
  const sent: string[] = []
  // Convex's HTTP API: {path: "store:<name>", args} in, {status, value} out.
  const fetcher = async (_url: string, init: RequestInit) => {
    const name = String(JSON.parse(String(init.body)).path).replace(/^store:/, '')
    sent.push(name)
    if (!running) throw TypeError('Failed to fetch')
    return new Response(JSON.stringify({ status: 'success', value: name === 'client_world' ? clientWorld(0) : null }), { status: 200 })
  }
  return { sent, fetcher, read: (name: string, args: Record<string, unknown>) => callStore(address, name, args, fetcher) }
}
const width = (value: unknown, base = 0): [StoreAddress, number, { capsule: string; setting: string; value: unknown; replaces_revision: number | null }[], string] =>
  [address, base, [{ capsule: 'rooms.main', setting: 'layout.width', value, replaces_revision: 1 }], 'Resize.']

describe('goal 26b: checking a change set before sending it', () => {
  beforeEach(() => useCompiler(module))

  it('refuses an invalid edit at once with the store stopped, and sends nothing', async () => {
    const running = store(true)
    expect(await prepareChecks(address, 0, running.read)).toBe(true)
    expect(running.sent).toEqual(['client_world'])
    const stopped = store(false)
    await expect(saveSettings(...width('wide'), stopped.fetcher)).rejects.toThrow(/^Refused before sending: [A-Z]_[A-Z_]+: .*layout\.width/)
    expect(stopped.sent, 'nothing reaches the store').toEqual([])
    // A valid edit passes the check and goes to the store, which is stopped.
    await expect(saveSettings(...width(1000), stopped.fetcher)).rejects.toThrow(/^Cannot reach the store/)
    expect(stopped.sent).toEqual(['apply_change_set'])
  })

  it('sends a valid edit, and the held world takes what the store saved', async () => {
    const running = store(true)
    await prepareChecks(address, 0, running.read)
    await saveSettings(...width(1000), running.fetcher)
    expect(running.sent).toEqual(['client_world', 'apply_change_set'])
    await prepareChecks(address, 1, running.read)
    expect(heldRevision(address), 'the saved change moved the held world to revision 1').toBe(1)
    expect(running.sent, 'no new world was read for revision 1').toEqual(['client_world', 'apply_change_set'])
    // The next edit is checked against the moved world: it replaces the saved value's revision.
    const stopped = store(false)
    await expect(saveSettings(address, 1, [{ capsule: 'rooms.main', setting: 'layout.width', value: 1100, replaces_revision: 1 }], 'Resize.',
      stopped.fetcher)).rejects.toThrow(/^Refused before sending: R_REPLACES_REVISION/)
    await expect(saveSettings(address, 1, [{ capsule: 'rooms.main', setting: 'layout.width', value: 1100, replaces_revision: 2 }], 'Resize.',
      stopped.fetcher)).rejects.toThrow(/^Cannot reach the store/)
  })

  it('sends unchecked when no world is held at the edit\'s base, or the compiler cannot load', async () => {
    const running = store(true)
    await prepareChecks(address, 0, running.read)
    const stopped = store(false)
    await expect(saveSettings(...width('wide', 5), stopped.fetcher), 'another writer moved the world on').rejects.toThrow(/^Cannot reach the store/)
    useCompiler(async () => new Response('', { status: 404 }))
    expect(await prepareChecks(address, 0, running.read)).toBe(false)
    expect(heldRevision(address)).toBeUndefined()
    await expect(saveSettings(...width('wide'), stopped.fetcher)).rejects.toThrow(/^Cannot reach the store/)
    // Another profile's world is not this one's.
    useCompiler(module)
    await prepareChecks(address, 0, running.read)
    await expect(saveSettings({ ...address, profile: 'ann' }, 0, [{ capsule: 'rooms.main', setting: 'layout.width', value: 'wide',
      replaces_revision: null }], 'Resize.', stopped.fetcher)).rejects.toThrow(/^Cannot reach the store/)
  })
})
