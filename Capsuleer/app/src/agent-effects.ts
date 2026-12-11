// trace: REQ-0014 BRN-0121 BRN-0152
// REQ-0014: the app's side of the agent harness. The agent's loop is a script in its Agent group (packages/agent:
// agent.<id>.loop), run live in the page like any script; its two turn effects (core 38's agent_prompt and agent_reply, on
// the change handler) are carried out here, and only for a script inside an Agent group: any other script's change
// effect is still the agent tool's alone (src/effect-handlers.tsx says so). The model call between them is the loop's
// call_web_with_secret, an ordinary stage 1 outside call (src/web-effects.tsx), so the model call is the only thing
// outside the world.
//
// agent_prompt builds the turn's request from the agent's own capsules, read afresh from the store
// (scripts/agent-tool/harness.ts); agent_reply reads the model's answer. The run's step then takes the effect's answer, or
// fails with agent_failed and the reason. When the answer asks for tools (agent_reply gives done false), the turn's run
// has ended once its answer is taken; the tools then run here, between turns, each by running that tool's script from the
// Agent's Tools group in a runtime session of its own (scripts/agent-tool/capsules.ts callTool, as the MCP server does),
// each change a checked change set made by the agent through the store at the page's address with its access key. No
// run waits while they change the world, since the page opens a new session for each new image and drops the runs of the
// one it replaces. Once the page's machines run the store's newest image, agent.continued starts the next turn with the
// tools' results, so the loop is one run a turn, each keeping what it learnt.
// Screenshots and positions go to the local handler beside the store (POST /__cas/sight, app/outside-server.mjs), which
// takes them with app/shots.mjs as the agent tool's camera does.
// REQ-0015: the agent works on a branch of the world of its own (scripts/agent-tool/branch.ts): its turns read the world
// as its branch has it, its tools' changes are saved on the branch, and its camera shows the app drawn on it. The shared
// world is unchanged until a person promotes the branch (src/branches.tsx, in History).
import { useRef } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import type { AppImage } from './image'
import { personStore } from './map-operations'
import { loadRuntime, type Runtime } from './runtime'
import { loadWorldRevision, type StoreAddress } from './store'
import { said } from './words'
import { agentGroupOf, homeOf, prompt, reply, runTools, TURN_EFFECTS } from '../../scripts/agent-tool/harness.ts'
import type { Image } from '../../scripts/agent-tool/capsules.ts'
import type { Camera, Taken } from '../../scripts/agent-tool/sight.ts'
import { branchStore } from '../../scripts/agent-tool/branch.ts'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href
let loading: Promise<Runtime> | undefined
const runtimeNow = () => loading ??= fetch(runtimeUrl).then(response => loadRuntime(response)).catch(error => { loading = undefined; throw error })

const key = () => import.meta.env.VITE_CAS_STORE_KEY as string | undefined
/** The local handler's camera: the shot (and box map) of this world's app, as the agent tool's camera takes it, drawn on
 * the branch branch() names when it names one. */
export function pageCamera(address: StoreAddress, fetcher: typeof fetch = fetch, branch: () => Promise<number | undefined> = async () => undefined): Camera {
  return { async take(request): Promise<Taken> {
    const on = await branch()
    const response = await fetcher('/__cas/sight', { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...key() ? { 'x-cas-key': key()! } : {} },
      body: JSON.stringify({ ...request, db: address.db, profile: address.profile, ...on !== undefined ? { branch: on } : {} }) })
    const reply = await response.json().catch(() => ({ refused: `HTTP ${response.status}` })) as Taken & { refused?: string }
    if (!response.ok || typeof reply.refused === 'string') throw new Error(reply.refused ?? `HTTP ${response.status}`)
    return reply
  } }
}

const known = (effect: HandedEffect, port: string) => {
  const given = effect.ports[port]
  return given?.state === 'known' && given.value !== null ? given.value : undefined
}
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
// How long the next turn waits for the page to show what the tools changed before it starts anyway.
const CATCH_UP_MS = 30000

export interface AgentEffects { take(effect: HandedEffect): void }
export const AGENT_EFFECTS: readonly string[] = TURN_EFFECTS

export function useAgentEffects(runtime: BarRuntime | undefined, address: StoreAddress | undefined, image: AppImage,
  notice: (text: string) => void): AgentEffects {
  const now = useRef({ runtime, address, image, notice })
  now.current = { runtime, address, image, notice }
  // Once the tools have changed the world, the next turn's event goes to the session that shows the change: the store
  // has emitted the image of its newest revision and the machines on screen run it (a session replaced after the event
  // would drop the run it started).
  const caughtUp = async (address: StoreAddress) => {
    const until = Date.now() + CATCH_UP_MS
    let target: number | undefined
    while (Date.now() < until) {
      try { const row = await loadWorldRevision(address); if (row.image >= row.world) { target = row.image; break } } catch { /* asked again */ }
      await pause(200)
    }
    while (target !== undefined && Date.now() < until && (now.current.runtime?.imageRevision?.() ?? -1) < target) await pause(100)
  }
  const take = (effect: HandedEffect) => {
    const { runtime, address, image } = now.current
    if (effect.run === undefined || !runtime?.complete) { now.current.notice(said('cas.agent.reason.no_run', { action: effect.action })); return }
    const fail = (reason: string) => { runtime.complete!(effect.run!, effect.step, { error_code: 'agent_failed', error_reason: reason }) }
    // Only the agent's own loop: a step of a script inside an Agent group.
    const script = homeOf(image as unknown as Image, effect.step)
    if (!script || !agentGroupOf(image as unknown as Image, script)) { fail(said('cas.agent.reason.not_in_group', { step: effect.step, action: effect.action })); return }
    if (!address) { fail(said('cas.agent.reason.no_store')); return }
    const agent = known(effect, 'agent') as string
    const name = /^agent\.([A-Za-z0-9_-]{1,64})$/.exec(agent ?? '')?.[1]
    if (!name) { fail(said('cas.agent.reason.not_agent', { agent: JSON.stringify(agent ?? null) })); return }
    // The page's store made the shared world's, never a branch the page shows: the agent's branch is its own.
    const store = branchStore(personStore({ ...address, branch: undefined }), { kind: 'agent', id: name })
    void (async () => {
      let outputs: Awaited<ReturnType<typeof prompt>> | Awaited<ReturnType<typeof reply>>
      try {
        const memory = (known(effect, 'memory') ?? '') as string
        outputs = effect.action === 'agent_prompt'
          ? await prompt(store, { agent, memory, message: known(effect, 'message') as string | undefined, results: known(effect, 'results') as string | undefined,
            model: known(effect, 'model') as string, effort: known(effect, 'effort') as string, max_tokens: known(effect, 'max_tokens') as number,
            person: address.profile, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
          : await reply(store, { agent, memory, status: known(effect, 'status') as number | undefined,
            reply_body: known(effect, 'reply_body') as string | undefined, problem: known(effect, 'problem') as string | undefined })
      } catch (error) { fail((error as Error).message || String(error)); return }
      const refused = now.current.runtime?.complete?.(effect.run!, effect.step, outputs)
      if (refused !== undefined) { fail(said('cas.agent.reason.not_taken', { action: effect.action, reason: refused })); return }
      if (!('done' in outputs) || outputs.done) return
      // The model asked for tools: the turn's run has ended and kept the answer, so the tools run now, between turns, each
      // by its tool script; then the next turn starts with their results.
      let results: unknown[]
      try { results = await runTools(store, { runtime: await runtimeNow(), camera: pageCamera(address, fetch, store.branch) }, agent, outputs.conversation) }
      catch (error) {
        now.current.notice(said('cas.agent.reason.tools_failed', { agent, reason: (error as Error).message || String(error) }))
        results = []
      }
      await caughtUp(address)
      now.current.runtime?.raise?.('agent.continued', { capsule: agent, results: JSON.stringify(results) })
    })()
  }
  return { take }
}

export const isAgentEffect = (effect: HandedEffect) => effect.handler === 'change' && AGENT_EFFECTS.includes(effect.action)
