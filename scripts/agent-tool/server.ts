// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149
// The agent tool's MCP server (ARC-0003): agents in T3 (Claude Code) change the running CAS world through it. It
// speaks MCP over stdio (newline-delimited JSON-RPC 2.0), finds the running store, and runs the operations in
// tools.ts against it. Registered for this project's agents in .mcp.json; README.md, "Agent tool", says how to use it.
//
//   node --experimental-strip-types scripts/agent-tool/server.ts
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
import { createHmac } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { callTool, Refused, TOOLS } from './tools.ts'
import type { Camera, SightOptions, Taken } from './sight.ts'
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
    const mapPath = join(SHOTS, `${stem}.boxes.json`)
    return { png: join(SHOTS, `${stem}.png`), pageErrors: lines.filter(line => / (page|console) error: /.test(line)),
      ...(boxes ? { boxMap: { path: mapPath, map: JSON.parse(readFileSync(mapPath, 'utf8')) } } : {}) }
  } }
}

const agent = process.env.CAS_AGENT_ID || 'claude'
type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: any }

async function handle(message: Message): Promise<unknown> {
  switch (message.method) {
    case 'initialize':
      return { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'cas-agent-tool', version: '1.0.0' },
        instructions: 'Changes the running CAS world: create, rename, move, set_setting, delete and undo capsules, each one checked change made by the agent; list_types says what can be made and what each setting does. Adds logic: add_script (a press or other event on a capsule runs steps, such as opening a page), add_trigger, add_step, set_value, change_logic and remove_logic; data and rules: add_variable, change_variable, bind, add_rule and wire, and programs (create with type program, add_rule and add_output) whose outputs bind shows live; look and words: add_theme, set_text, and create with stands_for for a navigation entry. Sees it: screenshot, positions (CAS\'s box map) and tree (what is inside what). A blank world shows only what is built in it, History included: to let people see every change, create a capsule of type history.' }
    case 'ping': return {}
    case 'tools/list': return { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
    case 'tools/call': {
      let running: Chosen
      try { running = await findStore() } catch (error) { return { content: [{ type: 'text', text: (error as Error).message }], isError: true } }
      const result = await callTool(httpStore(running.server, running.key), { agent, camera: cameraFor(running) } satisfies SightOptions,
        message.params?.name, message.params?.arguments)
      result.content.push({ type: 'text', text: `World: ${running.world} (${running.db} at ${running.server})` })
      return result
    }
    default: throw Object.assign(new Error(`Method not found: ${message.method}`), { code: -32601 })
  }
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`)
createInterface({ input: process.stdin }).on('line', async line => {
  if (!line.trim()) return
  let message: Message
  try { message = JSON.parse(line) } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return }
  if (message.id === undefined) return // a notification, such as notifications/initialized
  try {
    send({ jsonrpc: '2.0', id: message.id, result: await handle(message) })
  } catch (error) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: (error as { code?: number }).code ?? -32603, message: (error as Error).message } })
  }
})
