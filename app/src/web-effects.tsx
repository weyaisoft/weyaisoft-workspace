// trace: REQ-0013 BRN-0135 BRN-0138
// REQ-0013: the page's side of an outside call (core 37's call_web and call_web_with_secret, on the request handler). A
// live run hands the call over and waits at its step (src/capsule-machines.ts). The call is kept in the store as the
// profile's request awaiting approval, on the same path as a file save (goal 28e, src/file-effects.tsx), and the
// cas.web_call dialog capsule shows it while it waits: the method and address, the headers and body it sends, and the
// secret a header carries, by name, never its value. Approve has the local handler beside the store make the call
// (app/outside-server.ts, POST /__cas/call), outside the page, and its answer goes back to the run's step; Deny, Escape or
// the close button settle it refused and the step fails with not_approved; a call that couldn't be made fails it with
// call_failed. Either failure is one the step's catch exit can take.
//
// A secret with no value for its revision yet takes one in the dialog's masked field, which the page sends once to the
// local handler (POST /__cas/secret), never to the store, a run or a change set, and then forgets; Approve waits for it.
// Replacing a value that is set rotates the secret: the value is kept for the next revision, and one change set made by
// the person raises the secret capsule to it, so History shows the rotation and never the value.
// A call whose run no longer waits (it timed out or was cancelled) is settled refused and leaves the dialog.
//
// REQ-0014: Approve for this session approves the call and, for the rest of the page's session, every later call that the
// same script, at the same revision, makes with the same effect, method, address and secret header: the agent's loop
// makes one model call a turn, so a build asks once. Each such call is still kept in the store as the profile's request
// and made by the local handler, which records it in the use log with the grant, as it records the grant itself. The
// grant is held here and nowhere else, as a granted folder is (BRN-0141): it ends when the page goes, or when the person
// dismisses the notice that says it holds, which records its end. Any other call, the agent's others among them, asks.
import { useEffect, useRef, useState } from 'react'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import type { Screen } from './dialog'
import type { AppImage } from './image'
import { loadWorldRevision, requestEffects, saveScript, settleRequest, type StoreAddress } from './store'
import { fill, said } from './words'

type Word = (key: string) => string
export const CALLS = ['call_web', 'call_web_with_secret']
// What a body preview shows of a long body; the rest is counted, never sent cut (the call sends it whole).
const PREVIEW = 1000

interface SecretInfo { capsule: string; title: string; header: string; revision: number; set: number | null; mayUse: boolean }
interface Waiting {
  request: number; run: number; step: string; capsule: string; effect: string
  // The script whose step made the call, at its revision now: what a session grant covers (REQ-0014).
  script: string; revision: number
  method: string; address: string; headers: { name: string; value: string }[]; body: string | null; secret?: SecretInfo
}

const key = () => import.meta.env.VITE_CAS_STORE_KEY as string | undefined
async function handler(path: string, init: RequestInit = {}) {
  const response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...key() ? { 'x-cas-key': key()! } : {} } })
  const reply = await response.json().catch(() => ({ refused: `HTTP ${response.status}` })) as Record<string, unknown>
  if (!response.ok || typeof reply.refused === 'string') throw new Error(typeof reply.refused === 'string' ? reply.refused : `HTTP ${response.status}`)
  return reply
}
// A run's port value as the store's request keeps it: a secret by its handle, an absent optional as null.
function portValue(given: HandedEffect['ports'][string] | undefined): { ok: true; value: unknown } | { ok: false } {
  if (!given || given.state !== 'known') return { ok: false }
  return { ok: true, value: given.value ?? null }
}

export interface WebEffects {
  take(effect: HandedEffect): void
  // The cas.web_call dialog's screen while a call waits (the oldest first), and what its close button and Escape do.
  call?: { screen: Screen; dismiss: () => void }
  waiting: number
}

export function useWebEffects(runtime: BarRuntime | undefined, address: StoreAddress | undefined, image: AppImage, word: Word,
  notice: (text: string) => void, changed?: () => void, standing?: (text: string, revoke: () => void) => void): WebEffects {
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [busy, setBusy] = useState<number>()
  const [problem, setProblem] = useState<{ request: number; text: string }>()
  const [draft, setDraft] = useState('')
  const now = useRef({ runtime, address, image, word, notice, changed, standing })
  now.current = { runtime, address, image, word, notice, changed, standing }
  // REQ-0014: the session grants the person made, by what each covers (grantKey), each with its id.
  const grants = useRef(new Map<string, string>())
  const drop = (request: number) => setWaiting(given => given.filter(w => w.request !== request))

  // The run's step takes the answer, or fails with the failure; an answer the runtime refuses (not of the call's
  // answer types, such as a body larger than the run can hold) fails it with call_failed instead.
  const complete = (item: Waiting, outputs: Record<string, unknown>) => {
    const refused = now.current.runtime?.complete?.(item.run, item.step, outputs)
    if (refused !== undefined && !('error_code' in outputs))
      now.current.runtime?.complete?.(item.run, item.step, { error_code: 'call_failed', error_reason: said('cas.call.reason.unreadable', { reason: refused }) })
    drop(item.request)
    now.current.changed?.()
  }
  const failNow = (effect: HandedEffect, reason: string) => {
    if (effect.run !== undefined) now.current.runtime?.complete?.(effect.run, effect.step, { error_code: 'call_failed', error_reason: reason })
  }
  const secretState = async (item: Waiting) => {
    const { address } = now.current
    if (!item.secret || !address) return item
    try {
      const reply = await handler(`/__cas/secret?profile=${encodeURIComponent(address.profile)}&capsule=${encodeURIComponent(item.secret.capsule)}`, { method: 'GET' })
      return { ...item, secret: { ...item.secret, revision: Number(reply.revision), set: reply.set as number | null, mayUse: reply.may_use === true } }
    } catch (error) { setProblem({ request: item.request, text: (error as Error).message }); return item }
  }

  const take = (effect: HandedEffect) => {
    if (!CALLS.includes(effect.action)) { now.current.notice(`${now.current.word('cas.effect.cannot_run')} ${effect.action}`); return }
    const { address, image } = now.current
    if (effect.run === undefined) { now.current.notice(`${now.current.word('cas.effect.cannot_run')} ${effect.action}`); return }
    if (!address) { failNow(effect, said('cas.call.reason.no_store')); return }
    const names = ['method', 'address', 'headers', 'body', ...effect.action === 'call_web_with_secret' ? ['secret', 'secret_header'] : []]
    const ports: Record<string, unknown> = {}
    for (const name of names) {
      const value = portValue(effect.ports[name])
      if (!value.ok) { failNow(effect, said('cas.call.reason.unknown', { port: name })); return }
      ports[name] = value.value
    }
    const handle = (ports.secret as { secret?: { capsule?: string; revision?: number } } | undefined)?.secret
    const declared = handle?.capsule ? image.capsules[handle.capsule] : undefined
    const titleKey = (declared?.declaration as { text?: { title_key?: string } } | undefined)?.text?.title_key
    const secret: SecretInfo | undefined = handle?.capsule ? { capsule: handle.capsule, header: String(ports.secret_header),
      title: titleKey ? now.current.word(titleKey) : handle.capsule,
      revision: handle.revision ?? 0, set: null, mayUse: false } : undefined
    const script = (image.capsules[effect.step]?.declaration as { home?: { capsule?: string } } | undefined)?.home?.capsule ?? effect.step
    const revision = Number((image.capsules[script]?.declaration as { revision?: number } | undefined)?.revision ?? 0)
    void (async () => {
      let request: number
      try { [request] = await requestEffects(address, [{ effect: effect.action, ports }]) }
      catch (error) { failNow(effect, said('cas.call.reason.not_asked', { reason: (error as Error).message })); return }
      const item = await secretState({ request, run: effect.run!, step: effect.step, capsule: effect.capsule, effect: effect.action, script, revision,
        method: String(ports.method), address: String(ports.address), body: typeof ports.body === 'string' ? ports.body : null,
        headers: Array.isArray(ports.headers) ? ports.headers as Waiting['headers'] : [], secret })
      // A call a session grant covers is made at once; one the handler refuses (its secret has no value now) asks.
      const grant = grants.current.get(grantKey(item))
      if (grant !== undefined && await made(item, grant)) return
      setWaiting(given => [...given, item])
      now.current.changed?.()
    })()
  }

  // A call whose run no longer waits at its step (it timed out or was cancelled) is settled refused and leaves.
  useEffect(() => {
    for (const item of waiting) {
      const runs = runtime?.runsFor?.(item.capsule)
      if (!runs || runs.some(run => run.id === item.run && run.waiting?.step === item.step)) continue
      drop(item.request)
      if (address) settleRequest(address, item.request, 'refused').catch(() => {}).finally(() => now.current.changed?.())
    }
  })

  // The local handler makes the call (under a session grant when one covers it): true once its answer or failure went to
  // the run's step, false (with the problem said) when the handler refused to make it.
  const made = async (item: Waiting, grant?: string) => {
    const { address } = now.current
    if (!address) return false
    try {
      const reply = await handler('/__cas/call', { method: 'POST', body: JSON.stringify({ profile: address.profile, request: item.request, ...grant ? { grant } : {} }) })
      if (reply.answer) complete(item, reply.answer as Record<string, unknown>)
      else if (reply.failure) complete(item, reply.failure as Record<string, unknown>)
      return true
    } catch (error) { setProblem({ request: item.request, text: (error as Error).message }); return false }
  }
  const approve = async (item: Waiting, session = false) => {
    const { address } = now.current
    if (!address) return
    setBusy(item.request); setProblem(undefined)
    try {
      let grant: string | undefined
      if (session) {
        grant = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
        const covers = { script: item.script, revision: item.revision, effect: item.effect, method: item.method, address: item.address,
          secret: item.secret?.capsule ?? '', header: item.secret?.header ?? '' }
        await handler('/__cas/grant', { method: 'POST', body: JSON.stringify({ profile: address.profile, grant, state: 'granted', covers }) })
        const key = grantKey(item), given = grant
        grants.current.set(key, given)
        const { word, image } = now.current
        const titleKey = (image.capsules[item.script]?.declaration as { text?: { title_key?: string } } | undefined)?.text?.title_key
        now.current.standing?.(fill(word('cas.call.session_granted'), { script: titleKey ? word(titleKey) : item.script, call: `${item.method.toUpperCase()} ${item.address}` }), () => {
          if (grants.current.get(key) !== given) return
          grants.current.delete(key)
          const { address } = now.current
          if (address) handler('/__cas/grant', { method: 'POST', body: JSON.stringify({ profile: address.profile, grant: given, state: 'revoked' }) }).catch(() => {})
        })
      }
      await made(item, grant)
    } catch (error) { setProblem({ request: item.request, text: (error as Error).message }) }
    finally { setBusy(undefined) }
  }
  const deny = async (item: Waiting) => {
    const { address } = now.current
    setBusy(item.request)
    try { if (address) await settleRequest(address, item.request, 'refused') } catch { /* refused either way */ }
    finally { setBusy(undefined) }
    complete(item, { error_code: 'not_approved', error_reason: said('cas.call.reason.refused') })
  }
  // The typed value, sent once to the local handler and then forgotten: for the secret's revision now, or, replacing a
  // value that is set, for the next, which one change set made by the person then raises the secret capsule to.
  const keep = async (item: Waiting) => {
    const { address, image } = now.current
    const secret = item.secret
    if (!address || !secret || !draft) return
    const rotating = secret.set === secret.revision
    const revision = rotating ? secret.revision + 1 : secret.revision
    setBusy(item.request); setProblem(undefined)
    try {
      await handler('/__cas/secret', { method: 'POST', body: JSON.stringify({ profile: address.profile, capsule: secret.capsule, revision, value: draft }) })
      setDraft('')
      if (rotating) {
        const declaration = image.capsules[secret.capsule]?.declaration as Record<string, unknown> | undefined
        if (!declaration) throw new Error(said('cas.call.reason.no_secret', { secret: secret.title }))
        await saveScript(address, (await loadWorldRevision(address)).world, { put: [{ capsule: { ...declaration, revision }, replaces_revision: secret.revision }],
          delete: [], text: {} }, fill(now.current.word('cas.call.rotate_intent'), { secret: secret.title }))
      }
      const refreshed = await secretState(item)
      setWaiting(given => given.map(w => w.request === item.request ? refreshed : w))
    } catch (error) { setDraft(''); setProblem({ request: item.request, text: (error as Error).message }) }
    finally { setBusy(undefined) }
  }

  const item = waiting[0]
  let call: WebEffects['call']
  if (item) {
    const { word } = now.current
    const secret = item.secret
    const valued = !secret || (secret.set !== null && secret.set === secret.revision)
    const blocked = busy === item.request || !valued || (!!secret && !secret.mayUse)
    const shownProblem = problem?.request === item.request ? problem.text
      : secret && !secret.mayUse ? fill(word('cas.call.not_yours'), { secret: secret.title })
      : !valued ? fill(word('cas.call.needs_value'), { secret: secret!.title }) : undefined
    const body = item.body ?? ''
    const facts: Record<string, unknown> = {
      question: word('cas.call.question'), call: `${item.method.toUpperCase()} ${item.address}`,
      headers: item.headers.length ? item.headers.map(h => `${h.name}: ${h.value}`).join('\n') : word('cas.call.no_headers'),
      body: body.length > PREVIEW ? `${body.slice(0, PREVIEW)}… ${fill(word('cas.call.more_body'), { count: body.length - PREVIEW })}` : body,
      has_body: item.body !== null && body !== '',
      secret: secret ? fill(word(valued ? 'cas.call.secret_set' : 'cas.call.secret_unset'), { secret: secret.title, header: secret.header }) : '',
      has_secret: !!secret, value: draft, show_value: !!secret && secret.mayUse,
      keep: true, show_keep: !!secret && secret.mayUse && !valued, replace: true, show_replace: !!secret && secret.mayUse && valued,
      problem: shownProblem, has_problem: shownProblem !== undefined, next: word('cas.call.help'),
      approve: true, deny: true, approve_session: true,
    }
    const screen: Screen = {
      facts: port => facts[port],
      controls: {
        approve: { press: () => void approve(item), disabled: blocked },
        approve_session: { press: () => void approve(item, true), disabled: blocked },
        deny: { press: () => void deny(item), disabled: busy === item.request },
        value: { draft: value => setDraft(value), enter: () => void keep(item), disabled: busy === item.request },
        keep: { press: () => void keep(item), disabled: busy === item.request || !draft },
        replace: { press: () => void keep(item), disabled: busy === item.request || !draft },
      },
      focus: blocked ? (secret && secret.mayUse && !valued ? 'value' : 'deny') : 'approve',
      describe: ['call', 'secret', 'problem', 'next'], busy: busy === item.request,
    }
    call = { screen, dismiss: () => { if (busy !== item.request) void deny(item) } }
  }
  return { take, call, waiting: waiting.length }
}

// What a session grant covers (REQ-0014): the calling script at its revision, the effect, method and address, and the
// secret and the header that carries it.
function grantKey(item: Waiting) {
  return JSON.stringify([item.script, item.revision, item.effect, item.method, item.address, item.secret?.capsule ?? null, item.secret?.header ?? null])
}
