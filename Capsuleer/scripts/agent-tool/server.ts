// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149 REQ-0007 ARC-0004
// The agent tool's MCP server (ARC-0003): agents in T3 (Claude Code) change the running CAS world through it. It
// speaks MCP over stdio (newline-delimited JSON-RPC 2.0), finds the running store, and offers and runs the tools of the
// world's own Agent capsule (REQ-0007: mcp.ts and capsules.ts), each tool script run in the runtime built for
// WebAssembly. Registered for this project's agents in .mcp.json; README.md, "Agent tool", says how to use it.
//
//   node --experimental-strip-types --import ./scripts/agent-tool/hooks.ts scripts/agent-tool/server.ts
//
// (hooks.ts lets Node load the app's own modules, such as the runtime's wrapper, app/src/runtime.ts.) Every few seconds
// it checks whether the world's tools have changed, and tells the agent when they have (notifications/tools/list_changed).
//
// The store: the one scripts/cas.py (or scripts/dev_store.py) started from this checkout, found by the record each
// keeps in its data folder (dev-store.json: the backend's port, store name and the world it holds) and answering on
// that port with that folder's store name and key. It is the blank world unless CAS_WORLD names cas (world.ts): never CAS's world by accident. CAS_DATA_DIR
// names one data folder instead, whose store must still hold that world. Every reply names the world it changed.
// The access key is derived from the store's admin key in that folder, as scripts/dev_store.py access_key derives it.
// It is sent only to the store and never printed, logged or returned. CAS_AGENT_ID names the agent (default claude).
// The agent changes the shared world, as it always has, unless CAS_AGENT_BRANCH is 1: then it works on a branch of the
// world of its own (REQ-0015, branch.ts), which a person promotes or discards in CAS's History, and its screenshots show
// the app drawn on that branch.
//
// Screenshots and positions (sight.ts) open that world's app, the one scripts/cas.py started beside the store (its
// port in cas.json in the same data folder), as profile CAS_PROFILE (default owner, as cas.py's), with app/shots.mjs
// in a hidden headless Chrome. The PNGs and box maps go in temp/agent-shots/.
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { loadRuntime, type Runtime } from '../../app/src/runtime.ts'
import { mcpServer } from './mcp.ts'
import { Refused } from './tools.ts'
import type { Camera } from './sight.ts'
import { shotsCamera } from './camera.ts'
import { httpStore } from './transport.ts'
import { branchStore } from './branch.ts'
import { chooseStore, opens, worldFlag, WORLD_DIRS, type Answering, type Chosen } from './world.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
// The world the tool changes: blank unless CAS_WORLD names another (world.ts).
const WORLD = process.env.CAS_WORLD || 'blank'

// The running store this checkout started that holds WORLD: its address, name and access key.
async function findStore(): Promise<Chosen> {
  const dirs = process.env.CAS_DATA_DIR ? [resolve(process.env.CAS_DATA_DIR)] : (Object.hasOwn(WORLD_DIRS, WORLD) ? WORLD_DIRS[WORLD] : []).map(d => join(ROOT, d))
  const answering: Answering[] = []
  for (const dir of dirs) {
    const record = join(dir, 'dev-store.json')
    if (!existsSync(record)) continue
    const state = JSON.parse(readFileSync(record, 'utf8')) as Answering['record']
    const backend = state.backend
    if (!backend?.port || !backend.db) continue
    const keyFile = join(dir, backend.db, 'admin_key')
    if (!existsSync(keyFile)) continue
    const key = createHmac('sha256', readFileSync(keyFile, 'utf8').trim()).update('capsuleer store access key').digest('hex')
    // Answering on the port isn't enough: the store there must be this folder's (world.ts opens).
    const timed: typeof fetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(2000) })
    const server = `http://127.0.0.1:${backend.port}`
    if (!await opens(server, backend.db, httpStore(server, key, timed), timed)) continue
    answering.push({ dir, record: state, key })
  }
  return chooseStore(WORLD, answering)
}

async function answers(server: string) {
  try { return (await fetch(`${server}/version`, { signal: AbortSignal.timeout(2000) })).ok } catch { return false }
}
// The world's app as scripts/cas.py prints its address, refused when cas.py started none beside this store.
async function appAddress(running: Chosen) {
  const record = join(running.dir, 'cas.json')
  const port = existsSync(record) ? (JSON.parse(readFileSync(record, 'utf8')) as { port?: number }).port : undefined
  const app = port && `http://127.0.0.1:${port}/`
  if (!app || !await answers(app)) throw new Refused(`No CAS app is running for the world ${running.db}; start it with scripts/cas.py${worldFlag(running.world)}.`)
  return `${app}?store=${running.server}&db=${running.db}&profile=${process.env.CAS_PROFILE || 'owner'}`
}
// One visit through app/shots.mjs per shot, on the app scripts/cas.py started beside this store (camera.ts), drawn on the
// branch branch() names, if any.
const cameraFor = (running: Chosen, branch: () => Promise<number | undefined>): Camera =>
  shotsCamera(async () => { const at = await appAddress(running), on = await branch(); return on === undefined ? at : `${at}&branch=${on}` })
const AGENT = process.env.CAS_AGENT_ID || 'claude'
const ON_BRANCH = process.env.CAS_AGENT_BRANCH === '1'

// The runtime built for WebAssembly (crates/capsule-runtime-wasm), loaded once, when the first tool call needs it.
const RUNTIME = join(ROOT, 'target', 'wasm32-unknown-unknown', 'release', 'capsule_runtime_wasm.wasm')
let runtime: Promise<Runtime> | undefined
function loaded() {
  if (!existsSync(RUNTIME)) return Promise.reject(new Refused(`The runtime isn't built (${RUNTIME} is missing); build it with cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline.`))
  return runtime ??= loadRuntime(readFileSync(RUNTIME)).catch(error => { runtime = undefined; throw error })
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)
const server = mcpServer({
  agent: AGENT,
  async running() {
    const chosen = await findStore()
    const shared = httpStore(chosen.server, chosen.key)
    if (!ON_BRANCH) return { store: shared, label: `${chosen.world} (${chosen.db} at ${chosen.server})`, camera: cameraFor(chosen, async () => undefined) }
    const store = branchStore(shared, { kind: 'agent', id: AGENT })
    return { store, label: `${chosen.world} (${chosen.db} at ${chosen.server}, on ${AGENT}'s branch)`, camera: cameraFor(chosen, store.branch) }
  },
  runtime: loaded,
  send,
  log: line => process.stderr.write(`${line}\n`),
})
const input = createInterface({ input: process.stdin })
input.on('line', line => { void server.receive(line) })
input.on('close', () => process.exit(0))
// The tool list follows the world: what the agent changes in its own tools, and a world started after the agent connected.
setInterval(() => { server.check().catch(() => undefined) }, 3000)
