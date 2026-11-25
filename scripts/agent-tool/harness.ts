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
//   the Messages API asks); the agent is done when it asked for no tool. A call that was refused, failed or answered with
//   an error leaves the conversation as it was and says why.
// - runTools: after a turn whose answer asked for tools, the app runs each by running that tool's script from the Tools
//   group in the runtime (callTool, as the MCP server runs it), so each change is a checked change set made by the agent,
//   listed in History and undoable. It runs between turns, not inside one, so no run waits while the world it was opened
//   on changes; the next turn's prompt joins the results to the conversation as one user message.
// - chatOf and logOf: what the chat and the log show, worked out from the conversation: each person's and agent's words,
//   and each tool the agent ran with what came of it. The chat's sender names are the Agent's own text entries.
//
// No Node code here, so app/convex/agent-harness.test.ts runs it against a real store module, as the app does.
import { callTool, readImage, skillsOf, toolsOf, type HarnessOptions, type Image } from './capsules.ts'
import { Refused, type Json, type Store } from './tools.ts'
import type { BranchStore } from './branch.ts'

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

// What a tool's result says in a line: its refusal with the reasons, else the change it made (its revision and intent),
// else the read's result.
function outcomeOf(result: Block | undefined): string {
  // Asked for in the model's last reply and not run yet: the app runs it next (a turn cut short answers it as refused).
  if (!result) return 'running'
  const content = typeof result.content === 'string' ? result.content
    : Array.isArray(result.content) ? result.content.filter((b: Block) => b?.type === 'text').map((b: Block) => b.text).join('\n') : ''
  const line = (text: string) => text.length > 300 ? `${text.slice(0, 300)}…` : text
  // A refusal's first line only says the store refused; its reasons follow it.
  if (result.is_error) return `Refused: ${line(content.replace(/\s+/g, ' ').trim())}`
  try {
    const reply = JSON.parse(content)
    if (reply && typeof reply === 'object' && typeof reply.intent === 'string') return `${reply.revision !== undefined ? `Revision ${reply.revision}: ` : ''}${line(reply.intent)}`
  } catch { /* not JSON: its first line */ }
  // A read's result, as a line.
  return line(content.replace(/\s+/g, ' ').trim())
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

export interface PromptArgs {
  agent: string; memory?: string; message?: string; results?: string; model: string; effort: string; max_tokens: number
  // The profile of the person whose page runs the chat, said in the system prompt so the agent can name them where a
  // capsule asks who may approve or use something, such as a secret's users (FAIL-0159).
  person?: string
  // The time zone of that person's browser (an IANA name such as Europe/Paris), said in the system prompt so a time the
  // agent records or shows is in the person's zone, not one it guessed (FAIL-0166).
  time_zone?: string
}
// The tool_result blocks a turn that goes on after tools carries (agent.continued's results), each answering a tool_use.
function resultsOf(text: unknown): Block[] {
  if (text === undefined || text === null || text === '') return []
  let blocks: unknown
  try { blocks = JSON.parse(String(text)) } catch { throw new Refused('The tools\' results aren\'t JSON text.') }
  if (!Array.isArray(blocks) || !blocks.every(b => b && b.type === 'tool_result' && typeof b.tool_use_id === 'string')) {
    throw new Refused('The tools\' results aren\'t a list of tool_result blocks.')
  }
  return blocks
}
// Where the agent's changes are now, asked each turn, since a person may promote or discard its branch between turns: the
// skills say its changes go on a branch, but not whether one is open, so after a promote it said its work was still on
// it (FAIL-0161). Only a store in front of a branch (branch.ts) has one.
async function branchNow(store: Store): Promise<string | undefined> {
  const branch = (store as Partial<BranchStore>).branch
  if (typeof branch !== 'function') return undefined
  return await branch.call(store) === undefined
    ? 'You have no open branch now: the world you read is the shared world, so anything you built that is in it was promoted '
      + 'and is shared already; anything you built that is missing was discarded.'
    : 'Your branch is open: the world you read includes its changes, which the shared world doesn\'t have until the person '
      + 'promotes the branch from History.'
}
/** agent_prompt: the turn's request body, the conversation with the person's new words or the tools' results, and the chat. */
export async function prompt(store: Store, args: PromptArgs) {
  const { image } = await readImage(store)
  const name = agentOf(image, args.agent)
  const messages = conversationOf(args.memory)
  const given = resultsOf(args.results)
  const message = typeof args.message === 'string' ? args.message.trim() : ''
  // Every tool the model asked for last gets a result, as the Messages API requires: one the app didn't run (the page went
  // away, or the turn was cut short) answers that it wasn't run.
  const last = messages[messages.length - 1]
  const asked = last?.role === 'assistant' ? blocks(last).filter(b => b?.type === 'tool_use') : []
  const answered = new Set(given.map(b => b.tool_use_id))
  const results = [...given.filter(b => asked.some(u => u.id === b.tool_use_id)),
    ...asked.filter(u => !answered.has(u.id)).map(u => ({ type: 'tool_result', tool_use_id: u.id, content: 'The tool wasn\'t run: the turn was cut short.', is_error: true }))]
  const words = message ? [{ type: 'text', text: message }] : []
  if (results.length || words.length) {
    const end = messages[messages.length - 1]
    // A turn whose call failed leaves the person's words or the tools' results last: the new ones join them, as the API
    // takes turns in order.
    if (end?.role === 'user') end.content = [...blocks(end), ...results, ...words]
    else messages.push({ role: 'user', content: [...results, ...words] })
  }
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    throw new Refused('There is nothing for the agent to answer: the conversation doesn\'t end with the person\'s words or its tools\' results.')
  }
  const toolset = toolsOf(image, name)
  const person = typeof args.person === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(args.person) ? args.person : undefined
  // Only a zone's name (Area/Location, or UTC): anything else the page sends isn't said.
  const zone = typeof args.time_zone === 'string' && /^(?:UTC|[A-Z][A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.test(args.time_zone) ? args.time_zone : undefined
  const system = [skillsOf(image, name), person && `The person typing to you in the chat is ${person}, by profile: name ${person} where a capsule asks `
    + "who may approve or use something, such as a secret's users.",
  zone && `Their time zone is ${zone}: use it wherever a time or date is recorded or shown in their time.`,
  await branchNow(store)].filter(Boolean).join('\n\n')
  const body = {
    model: args.model, max_tokens: args.max_tokens, output_config: { effort: args.effort },
    // No cache_control: the owner's proxy places the prompt cache's breakpoints itself, at its own lifetime, and answers
    // HTTP 400 when a request's top-level one lands on a block it has marked with another (REQ-0014's live run).
    ...(system ? { system } : {}),
    tools: toolset.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
    messages,
  }
  return { body: JSON.stringify(body), conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages) }
}

export interface ReplyArgs { agent: string; memory?: string; status?: number | null; reply_body?: string | null; problem?: string | null }
/** agent_reply: the conversation with the model's answer, the chat and log, and whether the agent is done. When it isn't,
 * the tools the answer asks for are the app's to run (runTools) before the next turn. */
export async function reply(store: Store, args: ReplyArgs) {
  const { image } = await readImage(store)
  agentOf(image, args.agent)
  const messages = conversationOf(args.memory)
  const stopped = (note: string) => ({ conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages, note), log: logOf(messages), done: true })
  if (args.status == null || args.reply_body == null) return stopped(`The model wasn't asked: ${args.problem || 'the call wasn\'t made'}.`)
  let answer: Json | undefined
  try { answer = JSON.parse(args.reply_body) } catch { answer = undefined }
  if (args.status !== 200 || !answer || typeof answer !== 'object') {
    const said = typeof answer?.error?.message === 'string' ? answer.error.message : args.reply_body.slice(0, 500)
    return stopped(`The model call answered HTTP ${args.status}: ${said}`)
  }
  if (!Array.isArray(answer.content)) throw new Refused('The model\'s answer has no content to read.')
  messages.push({ role: 'assistant', content: answer.content })
  const uses = answer.content.filter((b: Block) => b?.type === 'tool_use')
  const done = answer.stop_reason !== 'tool_use' || !uses.length
  const note = answer.stop_reason === 'refusal' ? 'The model declined to answer that.'
    : answer.stop_reason === 'max_tokens' ? 'The answer was cut off at the most tokens it may take.' : undefined
  return { conversation: JSON.stringify(messages), chat: chatOf(image, args.agent, messages, note), log: logOf(messages), done }
}

/** The tools the conversation's last answer asks for, each run by running its tool script (callTool, as one call of the
 * agent tool runs it), in the order asked: their results as tool_result blocks, a refusal as an error the model reads. */
export async function runTools(store: Store, options: Omit<HarnessOptions, 'agent'>, group: string, memory: string): Promise<Block[]> {
  const { image } = await readImage(store)
  const name = agentOf(image, group)
  const messages = conversationOf(memory)
  const last = messages[messages.length - 1]
  const uses = last?.role === 'assistant' ? blocks(last).filter(b => b?.type === 'tool_use') : []
  const results: Block[] = []
  for (const use of uses) {
    const ran = await callTool(store, { ...options, agent: name }, String(use.name), use.input ?? {})
    results.push({ type: 'tool_result', tool_use_id: use.id, content: ran.content.map(c => c.text).join('\n'), ...(ran.isError ? { is_error: true } : {}) })
  }
  return results
}
