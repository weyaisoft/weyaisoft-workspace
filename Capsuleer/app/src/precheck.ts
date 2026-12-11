// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0022 REQ-0024 REQ-0025 ARC-0014 IMP-0010
// Goal 26b (ARC-0014): the app checks each change set with the compiler built for WebAssembly before sending it, against
// the world the store last told it of (its client_world procedure: only what the profile may read), so a change the
// world's rules refuse is refused at once, even with the store stopped, and never sent. The store stays the judge: with
// no world held at the change's base revision (not read yet, or another writer moved the world on) the change goes
// unchecked, and a failure of the check itself never stops a save. After the store saves a change, the held world takes
// it too (capc_advance), so the next check needs no new world.
import type { StoreAddress } from './store'
import { failure } from './words'

const compilerUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm', import.meta.url).href
// The schema set by file name and its index, as crates/capsule-store/build.rs embeds them for the store's own session.
const schemaTexts = import.meta.glob<string>('../../capsuleer-schemas/schemas/*.json', { query: '?raw', import: 'default', eager: true })
const SCHEMAS = Object.entries(schemaTexts).map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text] as const)
  .filter(([name]) => name !== 'index.json').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
const INDEX = schemaTexts['../../capsuleer-schemas/schemas/index.json']

type Entry = 'capc_open' | 'capc_try' | 'capc_advance'
export interface Compiler { call(entry: Entry, request: unknown): { status: number; payload: string } }
export type Read = (name: string, args: Record<string, unknown>) => Promise<unknown>

// The compiler's C ABI (crates/capsule-compiler-wasm): a request's bytes in, [length u32 LE][status u8][payload] out.
export async function loadCompiler(source: BufferSource | Response): Promise<Compiler> {
  if (source instanceof Response) {
    if (!source.ok) throw failure('cas.compiler.load', { status: source.status })
    source = await source.arrayBuffer()
  }
  const { instance } = await WebAssembly.instantiate(source, {})
  const x = instance.exports as Record<string, unknown>
  const entries = ['capc_alloc', 'capc_free', 'capc_free_result', 'capc_open', 'capc_try', 'capc_advance']
  if (!(x.memory instanceof WebAssembly.Memory) || entries.some(name => typeof x[name] !== 'function'))
    throw failure('cas.compiler.abi')
  const memory = x.memory, fn = (name: string) => x[name] as (...args: number[]) => number
  const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true })
  return { call(entry, request) {
    const bytes = encoder.encode(JSON.stringify(request)), pointer = fn('capc_alloc')(bytes.length)
    let result: number
    try {
      new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes)
      result = fn(entry)(pointer, bytes.length)
    } finally { fn('capc_free')(pointer, bytes.length) }
    try {
      // A call may grow memory: views are taken after it.
      const view = new DataView(memory.buffer), length = view.getUint32(result, true)
      if (length < 1) throw failure('cas.compiler.length')
      return { status: view.getUint8(result + 4), payload: decoder.decode(new Uint8Array(memory.buffer, result + 5, length - 1)) }
    } finally { fn('capc_free_result')(result) }
  } }
}

// One compiler module and one held world per page, loaded on first use; a failed load is tried again on the next.
let source: () => Promise<BufferSource | Response> = () => fetch(compilerUrl)
let compiler: Promise<Compiler> | undefined
let held: { key: string; revision: number } | undefined
let queue: Promise<unknown> = Promise.resolve()
const loaded = () => compiler ??= source().then(loadCompiler).catch((error: Error) => { compiler = undefined; throw error })
// The module holds one world: opening, checking and advancing take turns.
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}
// A branch's world (REQ-0015) is held apart from the shared world's, whose revisions its own may equal.
const keyOf = (address: StoreAddress) => JSON.stringify([address.store, address.db, address.profile, address.branch ?? null])
function base(text: string): { base?: number; checkOnly: boolean } {
  try {
    const change = JSON.parse(text) as { base_world_revision?: unknown; check_only?: unknown }
    return { base: Number.isSafeInteger(change.base_world_revision) ? change.base_world_revision as number : undefined, checkOnly: change.check_only === true }
  } catch { return { checkOnly: false } }
}

// Tests give the module from disk; the page fetches it.
export function useCompiler(load: () => Promise<BufferSource | Response>) {
  source = load; compiler = undefined; held = undefined
}
// The revision of the world held for this address, if any.
export const heldRevision = (address: StoreAddress) => held?.key === keyOf(address) ? held.revision : undefined

// Hold the world at the store's revision for the next checks: read client_world and open it, unless it is held already.
// Resolves whether a world is held at that revision; never throws.
export function prepareChecks(address: StoreAddress, revision: number, read: Read): Promise<boolean> {
  return serial(async () => {
    const key = keyOf(address)
    if (held?.key === key && held.revision === revision) return true
    try {
      // A refusal (a store that can't build the world) throws, and the change goes unchecked.
      const reply = await read('client_world', { profile: address.profile })
      if (typeof reply !== 'string') return false
      const world = JSON.parse(reply) as { world_revision: number; documents: unknown; person_state: unknown; lasting: unknown }
      const opened = (await loaded()).call('capc_open', { schemas: SCHEMAS, index: INDEX, documents: world.documents,
        person_state: world.person_state, lasting: world.lasting, world_revision: world.world_revision })
      held = opened.status === 0 ? { key, revision: world.world_revision } : undefined
    } catch { held = undefined }
    return held?.key === key && held.revision === revision
  })
}

// The compiler's report when the held world refuses the change set, before it is sent; undefined when it accepts it or
// no world is held at its base revision.
export function precheck(address: StoreAddress, name: string, text: string): Promise<string | undefined> {
  return serial(async () => {
    if (held?.key !== keyOf(address) || base(text).base !== held.revision) return undefined
    try {
      const checked = (await loaded()).call('capc_try', { name, text })
      if (checked.status === 1) return checked.payload
      if (checked.status !== 0) held = undefined
    } catch { held = undefined }
    return undefined
  })
}

// The store saved the change set: the held world takes it too, or is dropped when it can't.
export function settle(address: StoreAddress, name: string, text: string): Promise<void> {
  return serial(async () => {
    const { base: at, checkOnly } = base(text), key = keyOf(address)
    if (held?.key !== key || checkOnly) return
    if (at !== held.revision) { held = undefined; return }
    try {
      const moved = (await loaded()).call('capc_advance', { name, text })
      const next = Number(moved.payload)
      held = moved.status === 0 && Number.isSafeInteger(next) ? { key, revision: next } : undefined
    } catch { held = undefined }
  })
}
