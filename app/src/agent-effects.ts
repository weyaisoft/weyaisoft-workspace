// trace: REQ-0014 BRN-0121 BRN-0152
// REQ-0014: the app's side of the agent harness. The agent's loop is a script in its Agent group (packages/agent:
// agent.<id>.loop), run live in the page like any script; its two turn effects (core 38's agent_prompt and agent_reply, on
// the change handler) are carried out here, and only for a script inside an Agent group: any other script's change
// effect is still the agent tool's alone (src/effect-handlers.tsx says so). The model call between them is the loop's
// call_web_with_secret, an ordinary stage 1 outside call (src/web-effects.tsx), so the model call is the only thing
// outside the world.
//
// agent_prompt builds the turn's request from the agent's own capsules, read afresh from the store
// (scripts/agent-tool/harness.ts); agent_reply reads the model's answer and runs each tool it asks for by running that
// tool's script from the Agent's Tools group in a runtime session of its own (scripts/agent-tool/capsules.ts callTool,
// as the MCP server does), each change a checked change set made by the agent, through the store at the page's address
// with its access key. The run's step then takes the effect's answer, or fails with agent_failed and the reason. While the
// model asks for tools (agent_reply gives done false), the next turn starts here, by raising agent.continued for the
// Agent once the turn's run has ended, so the loop is one run a turn, each keeping what it learnt.
// Screenshots and positions go to the local handler beside the store (POST /__cas/sight, app/agent-server.mjs), which
// takes them with app/shots.mjs as the agent tool's camera does.
import { useRef } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import type { AppImage } from './image'
import { personStore } from './map-operations'
import { loadRuntime, type Runtime } from './runtime'
import type { StoreAddress } from './store'
import { agentGroupOf, homeOf, prompt, reply, TURN_EFFECTS } from '../../scripts/agent-tool/harness.ts'
import type { Image } from '../../scripts/agent-tool/capsules.ts'
import type { Camera, Taken } from '../../scripts/agent-tool/sight.ts'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href
let loading: Promise<Runtime> | undefined
const runtimeNow = () => loading ??= fetch(runtimeUrl).then(response => loadRuntime(response)).catch(error => { loading = undefined; throw error })

const key = () => import.meta.env.VITE_CAS_STORE_KEY as string | undefined
/** The local handler's camera: the shot (and box map) of this world's app, as the agent tool's camera takes it. */
export function pageCamera(address: StoreAddress, fetcher: typeof fetch = fetch): Camera {
  return { async take(request): Promise<Taken> {
    const response = await fetcher('/__cas/sight', { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...key() ? { 'x-cas-key': key()! } : {} },
      body: JSON.stringify({ ...request, db: address.db, profile: address.profile }) })
    const reply = await response.json().catch(() => ({ refused: `HTTP ${response.status}` })) as Taken & { refused?: string }
    if (!response.ok || typeof reply.refused === 'string') throw new Error(reply.refused ?? `HTTP ${response.status}`)
    return reply
  } }
}

const known = (effect: HandedEffect, port: string) => {
  const given = effect.ports[port]
  return given?.state === 'known' && given.value !== null ? given.value : undefined
}

export interface AgentEffects { take(effect: HandedEffect): void }
export const AGENT_EFFECTS: readonly string[] = TURN_EFFECTS

export function useAgentEffects(runtime: BarRuntime | undefined, address: StoreAddress | undefined, image: AppImage,
  notice: (text: string) => void): AgentEffects {
  const now = useRef({ runtime, address, image, notice })
  now.current = { runtime, address, image, notice }
  const take = (effect: HandedEffect) => {
    const { runtime, address, image } = now.current
    if (effect.run === undefined || !runtime?.complete) { now.current.notice(`${effect.action}: no live run waits for it`); return }
    const fail = (reason: string) => { runtime.complete!(effect.run!, effect.step, { error_code: 'agent_failed', error_reason: reason }) }
    // Only the agent's own loop: a step of a script inside an Agent group.
    const script = homeOf(image as unknown as Image, effect.step)
    if (!script || !agentGroupOf(image as unknown as Image, script)) { fail(`${effect.step} isn't a step of a script in an Agent group, so its ${effect.action} wasn't carried out.`); return }
    if (!address) { fail('The app has no store to read the agent from.'); return }
    const store = personStore(address)
    void (async () => {
      try {
        const agent = known(effect, 'agent') as string, memory = (known(effect, 'memory') ?? '') as string
        const outputs = effect.action === 'agent_prompt'
          ? await prompt(store, { agent, memory, message: known(effect, 'message') as string | undefined, model: known(effect, 'model') as string,
            effort: known(effect, 'effort') as string, max_tokens: known(effect, 'max_tokens') as number })
          : await reply(store, { runtime: await runtimeNow(), camera: pageCamera(address) },
            { agent, memory, status: known(effect, 'status') as number | undefined, reply_body: known(effect, 'reply_body') as string | undefined,
              problem: known(effect, 'problem') as string | undefined })
        const refused = now.current.runtime?.complete?.(effect.run!, effect.step, outputs)
        if (refused !== undefined) { fail(`The agent's ${effect.action} answer wasn't taken: ${refused}`); return }
        // The model asked for tools and they ran: once this turn's run has ended and kept its memory, the loop takes the
        // next turn (agent.continued; a run still under way queues it until it ends).
        if ('done' in outputs && outputs.done === false) setTimeout(() => now.current.runtime?.raise?.('agent.continued', { capsule: agent }), 0)
      } catch (error) { fail((error as Error).message || String(error)) }
    })()
  }
  return { take }
}

export const isAgentEffect = (effect: HandedEffect) => effect.handler === 'change' && AGENT_EFFECTS.includes(effect.action)
