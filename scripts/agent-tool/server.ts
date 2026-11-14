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
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { callTool, TOOLS } from './tools.ts'
import { httpStore } from './transport.ts'
import { chooseStore, opens, WORLD_DIRS, type Answering, type Chosen } from './world.ts'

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

const agent = process.env.CAS_AGENT_ID || 'claude'
type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: any }

async function handle(message: Message): Promise<unknown> {
  switch (message.method) {
    case 'initialize':
      return { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'cas-agent-tool', version: '1.0.0' },
        instructions: 'Changes the running CAS world: create, rename, move, set_setting, delete and undo capsules, each one checked change made by the agent; list_types says what can be made.' }
    case 'ping': return {}
    case 'tools/list': return { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
    case 'tools/call': {
      let running: Chosen
      try { running = await findStore() } catch (error) { return { content: [{ type: 'text', text: (error as Error).message }], isError: true } }
      const result = await callTool(httpStore(running.server, running.key), { agent }, message.params?.name, message.params?.arguments)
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
