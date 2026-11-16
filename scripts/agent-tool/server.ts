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
//
// Screenshots and positions (sight.ts) open that world's app, the one scripts/cas.py started beside the store (its
// port in cas.json in the same data folder), as profile CAS_PROFILE (default owner, as cas.py's), with app/shots.mjs
// in a hidden headless Chrome. The PNGs and box maps go in temp/agent-shots/.
import { spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { loadRuntime, type Runtime } from '../../app/src/runtime.ts'
import { mcpServer } from './mcp.ts'
import { Refused } from './tools.ts'
import type { Camera, Taken } from './sight.ts'
import { httpStore } from './transport.ts'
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
const SHOTS = join(ROOT, 'temp', 'agent-shots')
const stamp = () => {
  const d = new Date(), two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`
}
// app/shots.mjs, run hidden, with its exit code and what it wrote to stderr.
function runShots(args: string[]) {
  return new Promise<{ code: number | null; stderr: string }>((done, fail) => {
    const child = spawn(process.execPath, [join(ROOT, 'app', 'shots.mjs'), ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', fail)
    child.on('close', code => done({ code, stderr }))
  })
}
// One visit through shots.mjs: the box map (when asked) and the shot, after the page has had a moment to settle its
// layout passes. The steps file lives only while the tool runs.
function cameraFor(running: Chosen): Camera {
  return { async take({ name, width, height, boxes }): Promise<Taken> {
    const address = await appAddress(running)
    mkdirSync(SHOTS, { recursive: true })
    const stem = `${stamp()}-${name}`, steps = join(SHOTS, `${stem}.steps.json`)
    writeFileSync(steps, JSON.stringify([{ name: stem, size: `${width}x${height}`,
      steps: [{ wait: 500 }, ...(boxes ? [{ boxes: stem }] : []), { shot: stem }] }]))
    let result
    try { result = await runShots(['--url', address, '--steps', steps, '--out', SHOTS]) } finally { rmSync(steps, { force: true }) }
    const lines = result.stderr.split(/\r?\n/).filter(Boolean)
    if (result.code !== 0) throw new Refused(`The screenshot tool failed:\n${lines.slice(-5).join('\n')}`)
    const mapPath = join(SHOTS, `${stem}.boxes.json`), png = join(SHOTS, `${stem}.png`)
    const bytes = readFileSync(png)
    return { png, picture: { size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') }, pageErrors: lines.filter(line => / (page|console) error: /.test(line)),
      ...(boxes ? { boxMap: { path: mapPath, map: JSON.parse(readFileSync(mapPath, 'utf8')) } } : {}) }
  } }
}

// The runtime built for WebAssembly (crates/capsule-runtime-wasm), loaded once, when the first tool call needs it.
const RUNTIME = join(ROOT, 'target', 'wasm32-unknown-unknown', 'release', 'capsule_runtime_wasm.wasm')
let runtime: Promise<Runtime> | undefined
function loaded() {
  if (!existsSync(RUNTIME)) return Promise.reject(new Refused(`The runtime isn't built (${RUNTIME} is missing); build it with cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline.`))
  return runtime ??= loadRuntime(readFileSync(RUNTIME)).catch(error => { runtime = undefined; throw error })
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)
const server = mcpServer({
  agent: process.env.CAS_AGENT_ID || 'claude',
  async running() {
    const chosen = await findStore()
    return { store: httpStore(chosen.server, chosen.key), label: `${chosen.world} (${chosen.db} at ${chosen.server})`, camera: cameraFor(chosen) }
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
