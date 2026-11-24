// trace: REQ-0014 BRN-0121 BRN-0152 REQ-0007
// REQ-0014: the agent harness's two turn effects (core 38, agent_prompt and agent_reply), carried out by the app for a
// script in an Agent group, the agent's own loop (packages/agent: agent.<id>.loop). The loop's one outside call, the
// model call, is a stage 1 outside call (call_web_with_secret) between them; this file never calls out. Here:
//
// - prompt: one turn's request in the Anthropic Messages API's shape, read afresh from the store's image, so a change to
//   the agent's own skills or tools reaches its next turn: the Skills group's text as the system prompt (skillsOf), the
//   Tools group's scripts as its tools (toolsOf, as the MCP server lists them: name, intent and description, input
//   ports), and the conversation so far (the loop's memory, the Messages API's messages as JSON text) with the person's
//   new words. The model, its effort and the most tokens an answer may take come from the loop's own capsules.
// - reply: reads the model's answer. It joins the conversation as the model gave it (thinking blocks too, unchanged, as
//   the Messages API asks), and each tool it asks for is run by running that tool's script from the Tools group in the
//   runtime (callTool, as the MCP server runs it), so each change is a checked change set made by the agent, listed in
//   History and undoable; the results join the conversation as one user message, and the agent is done when it asked
//   for none. A call that was refused, failed or answered with an error leaves the conversation as it was and says why.
// - chatOf and logOf: what the chat and the log show, worked out from the conversation: each person's and agent's words,
//   and each tool the agent ran with what came of it. The chat's sender names are the Agent's own text entries.
//
// No Node code here, so app/convex/agent-harness.test.ts runs it against a real store module, as the app does.
import { callTool, readImage, skillsOf, toolsOf, type HarnessOptions, type Image } from './capsules.ts'
import { Refused, type Json, type Store } from './tools.ts'

const LOCALE = 'en-GB'
export const TURN_EFFECTS = ['agent_prompt', 'agent_reply'] as const
export interface ChatRow { who: string; words: string }
export interface LogRow { tool: string; outcome: string }
type Block = Json
interface Message { role: 'user' | 'assistant'; content: Block[] | string }

/** The agent's name from its Agent group's id (agent.<name>), refused unless the image holds that group. */
export function agentOf(image: Image, group: unknown): string {
  const name = typeof group === 'string' ? /^agent\.([A-Za-z0-9_-]{1,64})$/.exec(group)?.[1] : undefined
  if (!name || image.capsules[group as string]?.declaration?.type?.id !== 'group') {
    throw new Refused(`${JSON.stringify(group)} isn't an Agent group in this world (agent.<name>, a group capsule).`)
  }
  return name
}
// A capsule's home: its declaration's (the store's image), else the compiled one beside it (the app's image).
const homeOf = (image: Image, id: string): string | undefined => image.capsules[id]?.declaration?.home?.capsule ?? image.capsules[id]?.home?.capsule
/** The Agent group a capsule sits in (its own, or up its homes), if any: agent.<name>, with a Tools group beside it. */
export { homeOf }
export function agentGroupOf(image: Image, id: string): string | undefined {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at && !seen.has(at); at = homeOf(image, at)) {
    seen.add(at)
    if (/^agent\.[A-Za-z0-9_-]{1,64}$/.test(at) && image.capsules[`${at}.tools`]) return at
  }
  return undefined
}

/** The conversation the loop keeps, from its memory's JSON text: the Messages API's messages, oldest first. */
export function conversationOf(memory: unknown): Message[] {
  if (memory === undefined || memory === null || memory === '') return []
  let messages: unknown
  try { messages = JSON.parse(String(memory)) } catch { throw new Refused('The agent\'s memory isn\'t a conversation: it isn\'t JSON text.') }
  if (!Array.isArray(messages) || !messages.every(m => m && (m.role === 'user' || m.role === 'assistant') && (typeof m.content === 'string' || Array.isArray(m.content)))) {
    throw new Refused('The agent\'s memory isn\'t a conversation: it isn\'t a list of user and assistant messages.')
  }
  return messages as Message[]
}
const blocks = (m: Message): Block[] => typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content

const words = (image: Image, key: string) => image.text?.[LOCALE]?.[key]?.text
// The chat's sender names: the Agent group's own entries (<group>.chat.person, <group>.chat.agent), else its title.
function senders(image: Image, group: string) {
  const title = words(image, image.capsules[group]?.declaration?.text?.title_key)
  return { person: words(image, `${group}.chat.person`) ?? 'person', agent: words(image, `${group}.chat.agent`) ?? title ?? group }
}

/** The chat: each person's words and each of the agent's, oldest first; a tool's results are the log's, not the chat's. */
export function chatOf(image: Image, group: string, messages: Message[], note?: string): ChatRow[] {
  const who = senders(image, group)
  const rows: ChatRow[] = []
  for (const m of messages) {
    const said = blocks(m).filter(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim()).map(b => b.text.trim()).join('\n\n')
    if (said) rows.push({ who: m.role === 'user' ? who.person : who.agent, words: said })
  }
  if (note) rows.push({ who: who.agent, words: note })
  return rows
}

// What a tool's result says in a line: its refusal, else the change it made (its revision and intent), else its start.
function outcomeOf(result: Block | undefined): string {
  if (!result) return 'not run'
  const content = typeof result.content === 'string' ? result.content
    : Array.isArray(result.content) ? result.content.filter((b: Block) => b?.type === 'text').map((b: Block) => b.text).join('\n') : ''
  const line = (text: string) => text.length > 300 ? `${text.slice(0, 300)}…` : text
  if (result.is_error) return `Refused: ${line(content.split('\n')[0] ?? '')}`
  try {
    const reply = JSON.parse(content)
    if (reply && typeof reply === 'object' && typeof reply.intent === 'string') return `${reply.revision !== undefined ? `Revision ${reply.revision}: ` : ''}${line(reply.intent)}`
  } catch { /* not JSON: its first line */ }
  return line(content.split('\n')[0] ?? '')
}
/** The log: each tool the agent ran in the conversation, oldest first, with what came of it. */
export function logOf(messages: Message[]): LogRow[] {
  const results = new Map<string, Block>()
  for (const m of messages) for (const b of blocks(m)) if (b?.type === 'tool_result') results.set(b.tool_use_id, b)
  const rows: LogRow[] = []
  for (const m of messages) for (const b of blocks(m)) {
    if (b?.type === 'tool_use') rows.push({ tool: String(b.name).slice(0, 64), outcome: outcomeOf(results.get(b.id)) })
  }
  return rows
}

export interface PromptArgs { agent: string; memory?: string; message?: string; model: string; effort: string; max_tokens: number }
/** agent_prompt: the turn's request body, the conversation with the person's new words, and the chat to show. */
export async function prompt(store: Store, args: PromptArgs) {
  const { image } = await readImage(store)
  const name = agentOf(image, args.agent)
  const messages = conversationOf(args.memory)
  const message = typeof args.message === 'string' ? args.message.trim() : ''
  if (message) {
    const last = messages[messages.length - 1]
    // A turn whose call failed leaves the person's words last: the new words join them, as the API takes turns in order.
    if (last?.role === 'user') last.content = [...blocks(last), { type: 'text', text: message }]
    else messages.push({ role: 'user', content: [{ type: 'text', text: message }] })
  }
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    throw new Refused('There is nothing for the agent to answer: the conversation doesn\'t end with the person\'s words or its tools\' results.')
  }
  const toolset = toolsOf(image, name)
  const system = skillsOf(image, name)
  const body = {
    model: args.model, max_tokens: args.max_tokens, output_config: { effort: args.effort },
    // The prompt cache: the tools, instructions and conversation so far are the same from turn to turn.
    cache_control: { type: 'ephemeral' },
    ...(system ? { system } : {}),
    tools: toolset.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
    messages,
  }
  return { body: JSON.stringify(body), conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages) }
}

export interface ReplyArgs { agent: string; memory?: string; status?: number; reply_body?: string; problem?: string }
/** agent_reply: the conversation with the model's answer and its tools' results, the chat and log, and whether it's done. */
export async function reply(store: Store, options: Omit<HarnessOptions, 'agent'>, args: ReplyArgs) {
  const { image } = await readImage(store)
  const name = agentOf(image, args.agent)
  const messages = conversationOf(args.memory)
  const stopped = (note: string) => ({ conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages, note), log: logOf(messages), done: true })
  if (args.status === undefined || args.reply_body === undefined) return stopped(`The model wasn't asked: ${args.problem || 'the call wasn\'t made'}.`)
  let answer: Json | undefined
  try { answer = JSON.parse(args.reply_body) } catch { answer = undefined }
  if (args.status !== 200 || !answer || typeof answer !== 'object') {
    const said = typeof answer?.error?.message === 'string' ? answer.error.message : args.reply_body.slice(0, 500)
    return stopped(`The model call answered HTTP ${args.status}: ${said}`)
  }
  if (!Array.isArray(answer.content)) throw new Refused('The model\'s answer has no content to read.')
  messages.push({ role: 'assistant', content: answer.content })
  const uses = answer.content.filter((b: Block) => b?.type === 'tool_use')
  if (answer.stop_reason !== 'tool_use' || !uses.length) {
    const note = answer.stop_reason === 'refusal' ? 'The model declined to answer that.'
      : answer.stop_reason === 'max_tokens' ? 'The answer was cut off at the most tokens it may take.' : undefined
    return { conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages, note), log: logOf(messages), done: true }
  }
  // Each tool asked for, in the order asked, as one call of the agent tool would run it; every result goes back, a
  // refusal as an error the model reads.
  const results: Block[] = []
  for (const use of uses) {
    const ran = await callTool(store, { ...options, agent: name }, String(use.name), use.input ?? {})
    const text = ran.content.map(c => c.text).join('\n')
    results.push({ type: 'tool_result', tool_use_id: use.id, content: text, ...(ran.isError ? { is_error: true } : {}) })
  }
  messages.push({ role: 'user', content: results })
  return { conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages), log: logOf(messages), done: false }
}
