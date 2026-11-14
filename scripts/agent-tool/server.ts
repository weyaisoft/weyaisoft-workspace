// trace: REQ-0004 ARC-0003 IMP-0003 BRN-0147 BRN-0149
// The agent tool's MCP server (ARC-0003): agents in T3 (Claude Code) change the running CAS world through it. It
// speaks MCP over stdio (newline-delimited JSON-RPC 2.0), finds the running store, and runs the operations in
// tools.ts against it. Registered for this project's agents in .mcp.json; README.md, "Agent tool", says how to use it.
//
//   node --experimental-strip-types scripts/agent-tool/server.ts
//
// The store: the one scripts/cas.py (or scripts/dev_store.py) started from this checkout, found by the record each
// keeps in its data folder (dev-store.json: the backend's port and store name) and answering on that port. CAS_DATA_DIR
// names one data folder instead; with several running, the most recently started is used, and every reply names it.
// The access key is derived from the store's admin key in that folder, as scripts/dev_store.py access_key derives it.
// It is sent only to the store and never printed, logged or returned. CAS_AGENT_ID names the agent (default claude).
//
// Screenshots and positions (sight.ts) open that world's app, the one scripts/cas.py started beside the store (its
// port in cas.json in the same data folder), as profile CAS_PROFILE (default owner, as cas.py's), with app/shots.mjs
// in a hidden headless Chrome. The PNGs and box maps go in temp/agent-shots/.
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { callTool, Refused, StoreError, TOOLS, type Store } from './tools.ts'
import type { Camera, SightOptions, Taken } from './sight.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
// Where scripts/cas.py and scripts/dev_store.py keep their stores, blank world first.
const DATA_DIRS = ['temp/cas-blank', 'temp/cas', 'temp/dev-store-blank', 'temp/dev-store']

interface Running { server: string; db: string; key: string; started: number; dir: string }

async function answers(server: string) {
  try { return (await fetch(`${server}/version`, { signal: AbortSignal.timeout(2000) })).ok } catch { return false }
}
// The running store this checkout started: its address, name and access key.
async function findStore(): Promise<Running> {
  const dirs = process.env.CAS_DATA_DIR ? [resolve(process.env.CAS_DATA_DIR)] : DATA_DIRS.map(d => join(ROOT, d))
  const found: Running[] = []
  for (const dir of dirs) {
    const record = join(dir, 'dev-store.json')
    if (!existsSync(record)) continue
    const backend = JSON.parse(readFileSync(record, 'utf8')).backend as { port?: number; db?: string } | null
    if (!backend?.port || !backend.db) continue
    const keyFile = join(dir, backend.db, 'admin_key')
    const server = `http://127.0.0.1:${backend.port}`
    if (!existsSync(keyFile) || !await answers(server)) continue
    const admin = readFileSync(keyFile, 'utf8').trim()
    found.push({ server, db: backend.db, key: createHmac('sha256', admin).update('capsuleer store access key').digest('hex'), started: statSync(record).mtimeMs, dir })
  }
  if (!found.length) throw new Error('No running CAS world was found. Start one with scripts/cas.py (add --blank for a blank world), or set CAS_DATA_DIR to its data folder.')
  return found.sort((a, b) => b.started - a.started)[0]
}

// The store's functions over Convex's HTTP API, each call carrying the access key; a function that throws is a
// StoreError holding the store's reason.
function httpStore(running: Running): Store {
  const call = async (kind: string, name: string, args: Record<string, unknown>) => {
    const response = await fetch(`${running.server}/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: `store:${name}`, args: [{ ...args, key: running.key }], format: 'json' }) })
    const reply = await response.json() as { status: string; value?: unknown; errorData?: unknown; errorMessage?: string }
    if (reply.status === 'success') return reply.value
    throw new StoreError(reply.errorData ?? reply.errorMessage ?? `store:${name} answered HTTP ${response.status}`)
  }
  return { query: (name, args) => call('query', name, args), mutation: (name, args) => call('mutation', name, args) }
}

// The world's app as scripts/cas.py prints its address, refused when cas.py started none beside this store.
async function appAddress(running: Running) {
  const record = join(running.dir, 'cas.json')
  const port = existsSync(record) ? (JSON.parse(readFileSync(record, 'utf8')) as { port?: number }).port : undefined
  const app = port && `http://127.0.0.1:${port}/`
  if (!app || !await answers(app)) throw new Refused(`No CAS app is running for the world ${running.db}; start it with scripts/cas.py${running.dir.includes('blank') ? ' --blank' : ''}.`)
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
function cameraFor(running: Running): Camera {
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
        instructions: 'Changes the running CAS world: create, rename, move, set_setting, delete and undo capsules, each one checked change made by the agent; list_types says what can be made. Sees it: screenshot, positions (CAS\'s box map) and tree (what is inside what).' }
    case 'ping': return {}
    case 'tools/list': return { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
    case 'tools/call': {
      let running: Running
      try { running = await findStore() } catch (error) { return { content: [{ type: 'text', text: (error as Error).message }], isError: true } }
      const result = await callTool(httpStore(running), { agent, camera: cameraFor(running) } satisfies SightOptions, message.params?.name, message.params?.arguments)
      result.content.push({ type: 'text', text: `World: ${running.db} at ${running.server}` })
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
