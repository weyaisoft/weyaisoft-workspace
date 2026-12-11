// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010
// The store module (crates/capsule-store built for wasm32, src/abi.rs) run inside a Convex query or mutation. Each call
// gets a fresh instance, so no call sees another's memory: the rows it is given are all it knows.
// A relative import matches no ambient module declaration, so its type is given here (the bundler gives a Module).
// @ts-ignore TS2307
import compiled from '../../target/wasm32-unknown-unknown/release/capsule_store.wasm'
const storeModule = compiled as WebAssembly.Module

interface Exports {
  memory: WebAssembly.Memory
  store_alloc(len: number): number
  store_free(ptr: number, len: number): void
  store_call(ptr: number, len: number): number
  store_panic(): number
}

// `memory` is the module's linear memory after the call, in bytes: what the isolate's ArrayBuffer limit has to hold.
export type Reply = ({ status: 'done'; payload: string } | { status: 'refused'; reason: string }) & { memory: number }

function take(exports: Exports, at: number): { status: number; text: string } {
  const view = new DataView(exports.memory.buffer)
  const length = view.getUint32(at, true)
  const status = view.getUint8(at + 4)
  const text = new TextDecoder().decode(new Uint8Array(exports.memory.buffer, at + 5, length - 1))
  exports.store_free(at, length + 4)
  return { status, text }
}

// One store call: the request as the module takes it (snapshot.rs call). A malformed request or a panic throws; a
// refusal is returned for the caller to throw, so the function keeps nothing.
export function storeCall(request: unknown): Reply {
  const exports = new WebAssembly.Instance(storeModule, {}).exports as unknown as Exports
  const bytes = new TextEncoder().encode(JSON.stringify(request))
  const at = exports.store_alloc(bytes.length)
  new Uint8Array(exports.memory.buffer, at, bytes.length).set(bytes)
  let result: number
  try {
    result = exports.store_call(at, bytes.length)
  } catch (error) {
    throw new Error(`The store module stopped: ${take(exports, exports.store_panic()).text || (error as Error).message}`)
  }
  const { status, text } = take(exports, result)
  const memory = exports.memory.buffer.byteLength
  if (status === 0) return { status: 'done', payload: text, memory }
  if (status === 1) return { status: 'refused', reason: text, memory }
  throw new Error(`The store module refused the request: ${text}`)
}
