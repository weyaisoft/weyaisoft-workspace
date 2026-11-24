// trace: REQ-0013 BRN-0138 BRN-0135
// REQ-0013: the local handler for outside calls and secrets, run outside the page by the Vite process scripts/cas.py
// starts beside the store (outside-server.ts wires it in). No Node module here, so app/convex/outside-calls.test.ts runs
// it against the real store module, as the server does.
//
// - call: carries out one of a profile's outside call requests (core 37's call_web and call_web_with_secret) once the
//   person has approved it in the page. The request is read back from the store, so what is called is what the store
//   kept and the person saw, not what a page says; it must still await approval. The store settles it done before the
//   call, so a request refused or expired elsewhere calls nothing and a second approval of it is refused. A secret's
//   value is unwrapped from the operating system's key store (the vault) only now, and only when the secret capsule the
//   request names lets this effect use it and names the approving person among its users; the value kept for the
//   capsule's revision now is used, so a call made before a rotation uses the new value, the old being gone. An edit that
//   isn't a rotation (its title or description; issue 1035) raises the capsule's revision but keeps the value: the vault
//   keeps one value per capsule, handle, users and effects, so one kept for an earlier revision is still the latest typed
//   for it. An edit to its users or effects reaches no value, and it is typed again. The call follows no redirect
//   (a 3xx is the answer), so no header, the secret's least of all, goes to an address nobody approved. Any copy of the
//   secret's value in the answer or in a failure's reason is withheld (WITHHELD) before anything leaves here. A call
//   that can't be made settles the request failed with its reason. Each use of a secret is recorded (the use log): when,
//   which secret and revision, who approved it, and the call it was for, never the value.
// - setSecret: keeps a value a person typed for a secret, once, in the vault, for the secret capsule's revision now or
//   the next (a rotation, which a change set then makes the capsule's revision). The value never reaches the store, a
//   change set or a log.
// - secretState: which revision of a secret has a value, for the page to say so.
//
// Nothing here logs, prints or returns a secret's value; a failure says what failed, with any copy of the value withheld.

export type Json = any // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Store { query(name: string, args: Record<string, unknown>): Promise<unknown>; mutation(name: string, args: Record<string, unknown>): Promise<unknown> }
/** The operating system's key store (outside-server.ts runs scripts/os_vault.py; a test may give its own). */
export interface Vault {
  set(handle: string, revision: number, value: string): Promise<void>
  get(handle: string, revision: number): Promise<string | undefined>
  has(handle: string): Promise<number | null>
}
export interface Options {
  store: Store; vault: Vault
  fetcher?: typeof fetch
  now?: () => number
  /** Appends one line to the use log (outside-server.ts: <data-dir>/secrets/uses.jsonl). */
  record?: (line: Record<string, unknown>) => Promise<void> | void
}
export type Answer = { status: number; reply_headers: { name: string; value: string }[]; reply_body: string }
export type Failure = { error_code: 'call_failed' | 'not_approved'; error_reason: string }
/** A refusal of the page's request itself (a bad or stale request): the call's request is left as it was. */
export class Refused extends Error { constructor(message: string, readonly status = 409) { super(message); this.name = 'Refused' } }

export const CALLS = ['call_web', 'call_web_with_secret'] as const
export const WITHHELD = '[secret withheld]'
const METHODS = ['get', 'post', 'put', 'patch', 'delete']

/** Text with every copy of a secret's value withheld. */
export function withhold(text: string, secret: string | undefined): string {
  return secret ? text.split(secret).join(WITHHELD) : text
}

interface Request { id: number; effect: string; state: string; ports: Json }
async function requestOf(store: Store, profile: string, id: number): Promise<Request> {
  // That request alone (REQ-0014): an agent's model calls each keep a whole conversation, so every request the profile
  // made would soon be more than one read may return.
  const row = await store.query('effect_request', { profile, id }) as Json | null
  if (!row || row.id !== id) throw new Refused(`${profile} has no effect request ${id}.`, 404)
  if (!(CALLS as readonly string[]).includes(row.effect)) throw new Refused(`Effect request ${id} is a ${row.effect}, not an outside call.`, 400)
  return { id, effect: row.effect, state: row.state, ports: JSON.parse(row.ports) }
}

// The secret capsule a request's handle names, as the store's image holds it: its handle, users and effects.
interface SecretCapsule { capsule: string; revision: number; handle: string; key: string; users: { kind: string; id: string }[]; effects: string[]; title: string }
async function secretOf(store: Store, capsule: string): Promise<SecretCapsule> {
  const row = await store.query('app_image', {}) as { image?: string } | null
  const image = row?.image ? JSON.parse(row.image) : undefined
  const declared = image?.capsules?.[capsule]?.declaration
  const op = declared?.logic?.op
  if (!declared || op?.name !== 'secret') throw new Refused(`${capsule} isn't a secret capsule in this world.`, 400)
  // The vault keeps a value by handle, which a capsule's author picks: a second secret capsule naming the same handle would
  // reach the first's value under its own title, users and effects, so a handle two secret capsules share is refused.
  const twin = Object.entries(image.capsules as Record<string, Json>).find(([id, c]) => id !== capsule
    && c?.declaration?.logic?.op?.name === 'secret' && c.declaration.logic.op.handle === op.handle)
  if (twin) throw new Refused(`${capsule} and ${twin[0]} name the same key store handle, so neither may be set or used.`, 409)
  const title = image?.text?.['en-GB']?.[declared.text?.title_key]?.text ?? capsule
  const users = op.users ?? [], effects = op.effects ?? []
  return { capsule, revision: declared.revision, handle: op.handle, key: await vaultKey(capsule, op.handle, users, effects), users, effects, title }
}
// The vault keeps a value under the capsule, handle, users and effects it was typed for, not the handle alone: a secret
// capsule deleted and another made (a new capsule starts again at revision 1) naming its handle but other users or
// effects reaches no value, nor does one in another world sharing the secrets folder.
async function vaultKey(capsule: string, handle: string, users: Json[], effects: Json[]) {
  const named = new TextEncoder().encode(JSON.stringify([capsule, handle, users.map(u => `${u?.kind}:${u?.id}`), effects]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', named))
  return `${handle}@${Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')}`
}
const mayUse = (secret: SecretCapsule, profile: string) => secret.users.some(u => u.kind === 'person' && u.id === profile)
// The revision the vault's value was kept for, when it is the value for the capsule now: one kept for an earlier revision
// still is (an edit that isn't a rotation, issue 1035); one kept for the next (a rotation not yet saved) isn't yet.
async function keptFor(vault: Vault, secret: SecretCapsule): Promise<number | null> {
  const kept = await vault.has(secret.key)
  return typeof kept === 'number' && kept <= secret.revision ? kept : null
}

/** Which revision of a secret has a value kept, and the secret capsule's own revision now. A value kept for an earlier
 * revision that is still the value now (issue 1035) is said as the revision now, so the page asks for none. */
export async function secretState(options: Options, profile: string, capsule: string) {
  const secret = await secretOf(options.store, capsule)
  const set = await keptFor(options.vault, secret) !== null ? secret.revision : await options.vault.has(secret.key)
  return { capsule, revision: secret.revision, set, may_use: mayUse(secret, profile) }
}

/** Keeps a value for a secret, for its revision now or (a rotation) the next. Gives the revision it was kept for. */
export async function setSecret(options: Options, profile: string, capsule: string, revision: number, value: string) {
  if (typeof value !== 'string' || !value) throw new Refused('A secret\'s value is text, not empty.', 400)
  const secret = await secretOf(options.store, capsule)
  if (!mayUse(secret, profile)) throw new Refused(`${profile} isn't one of the people who may use ${secret.title}.`, 403)
  if (revision !== secret.revision && revision !== secret.revision + 1)
    throw new Refused(`${secret.title} is at revision ${secret.revision}; a value is kept for it or, rotating it, the next.`, 409)
  await options.vault.set(secret.key, revision, value)
  await options.record?.({ at: (options.now ?? Date.now)(), use: 'set', secret: capsule, handle: secret.handle, revision, by: profile })
  return { capsule, revision }
}

const pairs = (v: unknown): { name: string; value: string }[] => Array.isArray(v) ? v.filter(p => typeof p?.name === 'string' && typeof p?.value === 'string') : []

/** Carries out an approved outside call request: its answer, or the failure it met (the request then settled failed). */
/** grant names the person's approval of the calling script's calls for the page's session (REQ-0014), when the page made
 * the call under one: the use log records it with the call. */
export async function call(options: Options, profile: string, id: number, grant?: string): Promise<{ answer: Answer } | { failure: Failure }> {
  const { store, vault } = options
  const request = await requestOf(store, profile, id)
  if (request.state !== 'awaiting') throw new Refused(`Effect request ${id} is already ${request.state}.`)
  const { method, address, headers, body } = request.ports
  if (!METHODS.includes(method)) throw new Refused(`Effect request ${id}'s method ${JSON.stringify(method)} isn't one an outside call takes.`, 400)
  let url: URL
  try { url = new URL(address) } catch { url = new URL('invalid:') }
  // The value, unwrapped only once everything else is checked, and only for this call.
  let value: string | undefined, secret: SecretCapsule | undefined, revision: number | undefined, kept: number | null = null
  if (request.effect === 'call_web_with_secret') {
    revision = request.ports.secret?.secret?.revision
    secret = await secretOf(store, request.ports.secret?.secret?.capsule)
    if (!secret.effects.includes(request.effect)) throw new Refused(`${secret.title} doesn't let ${request.effect} use it.`, 403)
    if (!mayUse(secret, profile)) throw new Refused(`${profile} isn't one of the people who may use ${secret.title}.`, 403)
    // A call made before a rotation (a newer revision of the secret capsule) uses the value kept now: the older is gone.
    if (typeof revision !== 'number' || revision > secret.revision)
      throw new Refused(`The call names ${secret.title} at revision ${revision}, but it is at ${secret.revision} now.`)
    revision = secret.revision
    kept = await keptFor(vault, secret)
    if (kept === null) throw new Refused(`${secret.title} has no value for revision ${revision} yet; set one first.`)
  }
  const fail = async (reason: string) => {
    const said = withhold(reason, value) || 'the call failed'
    try { await store.mutation('settle_request', { id, profile, state: 'failed', reason: said }) } catch { /* the failure is said either way */ }
    return { failure: { error_code: 'call_failed' as const, error_reason: said } }
  }
  // Settled done before anything is sent, so a request refused or expired elsewhere sends nothing, and only once.
  try { await store.mutation('settle_request', { id, profile, state: 'done', reason: '' }) }
  catch (error) { throw new Refused(`Effect request ${id} wasn't settled: ${(error as Error).message ?? error}`) }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail(`${JSON.stringify(address)} isn't an http or https address.`)
  const sent = new Headers()
  try {
    for (const p of pairs(headers)) sent.append(p.name, p.value)
    if (secret) {
      value = await vault.get(secret.key, kept!)
      if (value === undefined) return fail(`${secret.title} has no value for revision ${revision}.`)
      sent.set(request.ports.secret_header, value)
    }
  } catch (error) { return fail(`The call's headers couldn't be sent: ${(error as Error).message}`) }
  if (secret) await options.record?.({ at: (options.now ?? Date.now)(), use: 'call', secret: secret.capsule, handle: secret.handle, revision,
    by: profile, request: id, effect: request.effect, method, address: `${url.origin}${url.pathname}`, header: request.ports.secret_header,
    approval: grant ? { session: grant } : 'once' })
  let response: Response
  try {
    response = await (options.fetcher ?? fetch)(url, { method: method.toUpperCase(), headers: sent, redirect: 'manual',
      ...(typeof body === 'string' && method !== 'get' ? { body } : {}) })
  } catch (error) {
    const cause = (error as { cause?: { message?: string } }).cause?.message
    return fail(`${url.host} couldn't be called: ${(error as Error).message}${cause ? ` (${cause})` : ''}`)
  }
  let text: string
  try { text = await response.text() } catch (error) { return fail(`${url.host}'s answer couldn't be read: ${(error as Error).message}`) }
  const replyHeaders: { name: string; value: string }[] = []
  response.headers.forEach((v, name) => replyHeaders.push({ name, value: withhold(v, value) }))
  return { answer: { status: response.status, reply_headers: replyHeaders, reply_body: withhold(text, value) } }
}
