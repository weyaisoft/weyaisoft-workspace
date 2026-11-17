// trace: REQ-0007 ARC-0004 REQ-0004 ARC-0003
// The agent tool's MCP methods (ARC-0003), from the agent's own capsules (REQ-0007, capsules.ts): initialize gives the
// Skills group's text as the server's instructions, tools/list the Tools group's scripts, tools/call runs one. The tool
// list follows the world: check (which the server runs every few seconds and after each call) compares what tools/list
// would give now with what it last gave and, when they differ, sends notifications/tools/list_changed, so the agent sees
// a tool it changed, added or removed. The instructions are read once, when the agent connects (MCP has no notice for
// changed instructions); a changed skill reaches the agent at its next connection. No Node code here, so
// app/convex/agent-tool.test.ts drives it against a real store as server.ts does over stdio.
import { callTool, readImage, skillsOf, skillsGroup, toolsOf, worldRevision, type HarnessOptions, type Image, type Toolset } from './capsules.ts'
import type { Store } from './tools.ts'
import type { Camera } from './sight.ts'
import type { Runtime } from '../../app/src/runtime.ts'

/** The world the tool works on: its store, the words that name it in each reply, and the camera for its app. */
export interface Running { store: Store; label: string; camera?: Camera }
export interface Connection {
  agent: string
  // The running store, or why there is none (a thrown Error with its reason in words).
  running(): Promise<Running>
  runtime(): Promise<Runtime>
  send(message: unknown): void
  now?: () => number
  log?(line: string): void
}
type Message = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: any }

export function mcpServer(c: Connection) {
  // The image last read, by the world it is of and the revision it was read at, so a call or a check reads it once per
  // change (a running world's store is found afresh each time, so it is known by its label).
  let held: { label: string; revision: number; image: Image } | undefined
  // What tools/list last gave, as text, once it has been asked.
  let listed: string | undefined
  // What was last logged as left out, so the same reasons aren't logged at every check.
  let logged = ''
  async function view(running: Running): Promise<{ image: Image; toolset: Toolset }> {
    const revision = await worldRevision(running.store)
    if (held?.label !== running.label || held.revision < revision) held = { label: running.label, ...await readImage(running.store) }
    const toolset = toolsOf(held.image, c.agent)
    const leftOut = toolset.leftOut.join('\n')
    if (leftOut && leftOut !== logged) c.log?.(leftOut)
    logged = leftOut
    return { image: held.image, toolset }
  }
  const published = (toolset: Toolset) => toolset.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
  async function tools() {
    try { return published((await view(await c.running())).toolset) } catch { return [] }
  }

  async function handle(message: Message): Promise<unknown> {
    switch (message.method) {
      case 'initialize': {
        let instructions: string
        try {
          const { image, toolset } = await view(await c.running())
          instructions = [skillsOf(image, c.agent) || `The Skills group ${skillsGroup(c.agent)} holds no text.`, ...toolset.leftOut].join('\n\n')
        } catch (error) {
          instructions = `The agent's tools and skills are capsules in the world it builds (${skillsGroup(c.agent)} and its Tools group), and none could be read: ${(error as Error).message}`
        }
        return { protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'cas-agent-tool', version: '2.0.0' }, instructions }
      }
      case 'ping': return {}
      case 'tools/list': {
        const list = await tools()
        listed = JSON.stringify(list)
        return { tools: list }
      }
      case 'tools/call': {
        let running: Running
        try { running = await c.running() } catch (error) { return { content: [{ type: 'text', text: (error as Error).message }], isError: true } }
        let options: HarnessOptions
        try {
          options = { agent: c.agent, ...(c.now ? { now: c.now } : {}), camera: running.camera, runtime: await c.runtime(), image: (await view(running)).image }
        } catch (error) { return { content: [{ type: 'text', text: (error as Error).message }], isError: true } }
        const result = await callTool(running.store, options, message.params?.name, message.params?.arguments)
        result.content.push({ type: 'text', text: `World: ${running.label}` })
        await check()
        return result
      }
      default: throw Object.assign(new Error(`Method not found: ${message.method}`), { code: -32601 })
    }
  }

  /** Sends notifications/tools/list_changed when what tools/list would give differs from what it last gave. */
  async function check() {
    if (listed === undefined) return
    const now = JSON.stringify(await tools())
    if (now === listed) return
    listed = now
    c.send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
  }

  /** One line from the agent: its reply sent, or nothing for a notification. */
  async function receive(line: string) {
    if (!line.trim()) return
    let message: Message
    try { message = JSON.parse(line) } catch { c.send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return }
    if (message.id === undefined) return // a notification, such as notifications/initialized
    try {
      c.send({ jsonrpc: '2.0', id: message.id, result: await handle(message) })
    } catch (error) {
      c.send({ jsonrpc: '2.0', id: message.id, error: { code: (error as { code?: number }).code ?? -32603, message: (error as Error).message } })
    }
  }
  return { receive, handle, check }
}
