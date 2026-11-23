// trace: REQ-0013 BRN-0138
// REQ-0013: the local handler for outside calls and secrets (outside-calls.ts), served by the Vite process scripts/cas.py
// starts beside the store, so a call is made outside the page (no browser cross-origin rule applies) and a secret's value
// is reached through the operating system's key store, which a page can't reach.
//
//   POST /__cas/call    {profile, request}                  carries out an approved outside call request
//   GET  /__cas/secret?profile=&capsule=                     which revision of a secret has a value
//   POST /__cas/secret  {profile, capsule, revision, value}  keeps a value a person typed for a secret, once
//
// Each request must carry the store's access key (x-cas-key, which Vite gives only to pages of the app's own origin), come
// to the loopback address it was started on (no other Host, so a page elsewhere can't rebind a name to it) and, from a
// browser, from that origin; anything else is refused before it is read. scripts/cas.py gives it the store's address
// (CAS_STORE_URL), the world's secrets folder (CAS_SECRETS_DIR) and the Python that runs scripts/os_vault.py
// (CAS_PYTHON; on Linux the system one, which has libsecret's binding). Started any other way (npm run dev, the tests),
// it answers that it isn't set up. A value goes to os_vault.py only on its standard input, and comes back only on its
// standard output; nothing here logs it.
import { spawn } from 'node:child_process'
import { appendFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { call, Refused, secretState, setSecret, type Options, type Store, type Vault } from './outside-calls'

const VAULT = fileURLToPath(new URL('../scripts/os_vault.py', import.meta.url))

/** The store's functions over Convex's HTTP API with its access key, the key cut out of any reason it gives. */
export function httpStore(server: string, key: string, fetcher: typeof fetch = fetch): Store {
  const call = async (kind: string, name: string, args: Record<string, unknown>) => {
    const response = await fetcher(`${server}/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: `store:${name}`, args: [{ ...args, key }], format: 'json' }) })
    const reply = await response.json() as { status: string; value?: unknown; errorData?: unknown; errorMessage?: string }
    if (reply.status === 'success') return reply.value
    throw new Error(JSON.stringify(reply.errorData ?? reply.errorMessage ?? `store:${name} answered HTTP ${response.status}`).replaceAll(key, '<access key>'))
  }
  return { query: (name, args) => call('query', name, args), mutation: (name, args) => call('mutation', name, args) }
}

/** scripts/os_vault.py, run hidden, the value only on its standard input and output. */
export function osVault(python: string, folder: string): Vault {
  const run = (args: string[], input = '') => new Promise<{ code: number; out: string; err: string }>((done, failed) => {
    const child = spawn(python, ['-I', VAULT, ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = [], err: Buffer[] = []
    child.stdout.on('data', chunk => out.push(chunk))
    child.stderr.on('data', chunk => err.push(chunk))
    child.on('error', failed)
    child.on('close', code => done({ code: code ?? 1, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8').trim() }))
    child.stdin.end(input, 'utf8')
  })
  const failed = (what: string, err: string) => new Error(`${what}: ${err || 'the key store refused it'}`)
  return {
    async set(handle, revision, value) {
      const ran = await run(['set', folder, handle, String(revision)], value)
      if (ran.code !== 0) throw failed('The secret\'s value wasn\'t kept', ran.err)
    },
    async get(handle, revision) {
      const ran = await run(['get', folder, handle, String(revision)])
      if (ran.code === 3) return undefined
      if (ran.code !== 0) throw failed('The secret\'s value couldn\'t be unwrapped', ran.err)
      return ran.out
    },
    async has(handle) {
      const ran = await run(['has', folder, handle])
      if (ran.code !== 0) throw failed('The key store couldn\'t be read', ran.err)
      return (JSON.parse(ran.out) as { revision: number | null }).revision
    },
  }
}

/** The handler's options from the environment scripts/cas.py starts Vite with, or undefined when it didn't. */
export function fromEnvironment(env: NodeJS.ProcessEnv = process.env): Options | undefined {
  const { CAS_STORE_URL: server, VITE_CAS_STORE_KEY: key, CAS_SECRETS_DIR: folder } = env
  if (!server || !key || !folder) return undefined
  const python = env.CAS_PYTHON && (process.platform === 'win32' || !existsSync('/usr/bin/python3')) ? env.CAS_PYTHON : '/usr/bin/python3'
  return {
    store: httpStore(server, key), vault: osVault(python, folder),
    record: async line => { await mkdir(folder, { recursive: true }); await appendFile(join(folder, 'uses.jsonl'), `${JSON.stringify(line)}\n`, 'utf8') },
  }
}

async function bodyOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Refused('The request is a JSON object.', 400)
  return parsed
}
const send = (response: ServerResponse, status: number, value: unknown) => {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.setHeader('Cache-Control', 'no-store')
  response.end(JSON.stringify(value))
}

/** The middleware: answers /__cas/call and /__cas/secret, passing anything else on. */
export function outsideMiddleware(options: Options | undefined, key: string | undefined) {
  return async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const url = new URL(request.url ?? '/', 'http://x')
    if (url.pathname !== '/__cas/call' && url.pathname !== '/__cas/secret') return next()
    try {
      if (!options || !key) throw new Refused('Outside calls and secrets need CAS started by scripts/cas.py, which gives this handler its store and key store.', 503)
      const host = request.headers.host ?? ''
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) throw new Refused('Only the loopback address this handler was started on is answered.', 403)
      const origin = request.headers.origin
      if (origin !== undefined && origin !== `http://${host}`) throw new Refused('Only pages of the app\'s own origin are answered.', 403)
      if (request.headers['x-cas-key'] !== key) throw new Refused('The request lacks the store\'s access key.', 403)
      const profile = url.searchParams.get('profile') ?? undefined
      if (request.method === 'GET' && url.pathname === '/__cas/secret') {
        const capsule = url.searchParams.get('capsule')
        if (!profile || !capsule) throw new Refused('Name the profile and the secret capsule.', 400)
        return send(response, 200, await secretState(options, profile, capsule))
      }
      if (request.method !== 'POST') throw new Refused('Use POST.', 405)
      if (!String(request.headers['content-type'] ?? '').startsWith('application/json')) throw new Refused('Send JSON.', 415)
      const body = await bodyOf(request)
      const who = typeof body.profile === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(body.profile) ? body.profile : undefined
      if (!who) throw new Refused('Name the profile.', 400)
      if (url.pathname === '/__cas/call') {
        if (!Number.isSafeInteger(body.request) || (body.request as number) < 1) throw new Refused('Name the request.', 400)
        return send(response, 200, await call(options, who, body.request as number))
      }
      if (typeof body.capsule !== 'string' || !Number.isSafeInteger(body.revision) || typeof body.value !== 'string')
        throw new Refused('Name the secret capsule, its revision and its value.', 400)
      return send(response, 200, await setSecret(options, who, body.capsule, body.revision as number, body.value))
    } catch (error) {
      // A refusal or failure says what failed; none carries a value (outside-calls.ts withholds the secret's).
      return send(response, error instanceof Refused ? error.status : 500, { refused: (error as Error).message })
    }
  }
}

/** The Vite plugin: the dev server answers the handler's paths. */
export function outsideCalls() {
  return {
    name: 'cas-outside-calls',
    configureServer(server: { middlewares: { use(handler: ReturnType<typeof outsideMiddleware>): void } }) {
      server.middlewares.use(outsideMiddleware(fromEnvironment(), process.env.VITE_CAS_STORE_KEY))
    },
  }
}
