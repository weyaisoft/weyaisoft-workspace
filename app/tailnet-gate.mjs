// trace: REQ-0016 TST-0010 BRN-0118 BRN-0162
// REQ-0016: one world served to the other machines on its owner's Tailscale network, and to no other network. The gate
// is the only thing that listens beyond loopback: it binds the machine's Tailscale address and, for every request,
// checks that the peer is on the tailnet (100.64.0.0/10 or fd7a:115c:a1e0::/48), asks Tailscale who it is (tailscale
// whois: the machine and the signed-in user, which Tailscale proves with the node's own keys) and names the person from
// that: a machine or login the people file names (scripts/tailnet-people.schema.json), else the owner, the profile
// scripts/cas.py was started with, for the machine's own Tailscale user; anyone else is refused. There is no password:
// the tailnet's identity is the sign-in. It serves, on one port:
//
//   /store/...   the world's store (scripts/cas.py's self-hosted Convex backend on loopback): its HTTP calls and its
//                WebSocket, which carries the live revision notices (src/store-watch.ts). Every call's arguments are
//                checked against the person first: each profile, person, maker and change set it names must be theirs
//                (an agent's change, made by the agent in their page, keeps its own maker). The store's access key is
//                added here, never sent to the page, and cut out of anything the store answers.
//   /__cas/...   the local handler for outside calls and secrets (outside-server.mjs, in the Vite process on loopback),
//                with the same check on the profile it names and the key it needs added here.
//   anything else the app, built without the key (scripts/cas.py builds it for the gate), read-only; its page is
//                opened at this store, database and the person's own profile, so the page always says who they are.
//
// A request must also come to one of the gate's own names (its address or the machine's MagicDNS names), so a page
// elsewhere can't rebind a name to it, and a call or a WebSocket must come from a page of that origin; the store's
// cross-origin answers (Convex allows every origin) are dropped. What a person is refused is said in the text
// catalogue's words. Nothing here logs or prints the key.
//
// node tailnet-gate.mjs --listen IP:PORT --store URL --app URL --root DIR --db NAME --owner PROFILE [--people FILE]
// with the store's access key in CAS_GATE_KEY.
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { execFile } from 'node:child_process'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const CATALOGUE = JSON.parse(readFileSync(new URL('../capsuleer-schemas/catalogue/text.en-GB.json', import.meta.url), 'utf8')).entries
/** The text catalogue's words for the key, each {name} filled. */
export function said(key, fills = {}) {
  const words = Object.hasOwn(CATALOGUE, key) ? CATALOGUE[key] : CATALOGUE['cas.text.missing_key'].replace('{key}', key)
  return words.replace(/\{(\w+)\}/g, (all, name) => Object.hasOwn(fills, name) ? String(fills[name]) : all)
}
/** A refusal a person sees, in the catalogue's words. */
export class Refusal extends Error { constructor(key, fills, status = 403) { super(said(key, fills)); this.status = status } }

const TOKEN = /^[a-z][a-z0-9_-]{0,63}$/

/** Whether an address is on a Tailscale network: its IPv4 range 100.64.0.0/10 or its IPv6 prefix fd7a:115c:a1e0::/48. */
export function onTailnet(address) {
  const plain = String(address ?? '').replace(/^::ffff:/i, '')
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(plain)
  if (v4) return Number(v4[1]) === 100 && Number(v4[2]) >= 64 && Number(v4[2]) <= 127
  return /^fd7a:115c:a1e0:/i.test(plain)
}

/** Who Tailscale says is at an address: { login, machine, node, names }, or undefined when it can't say. `node` is the
 * machine's stable id, which renaming it doesn't change. */
export function tailscaleWhois(address) {
  return new Promise(done => execFile('tailscale', ['whois', '--json', address], { timeout: 10000, windowsHide: true }, (error, stdout) => {
    if (error) return done(undefined)
    try {
      const found = JSON.parse(stdout)
      const login = found?.UserProfile?.LoginName, machine = found?.Node?.ComputedName, node = found?.Node?.StableID
      const full = typeof found?.Node?.Name === 'string' ? found.Node.Name.replace(/\.$/, '') : undefined
      done(typeof login === 'string' && typeof machine === 'string' && typeof node === 'string' && node
        ? { login, machine, node, names: [machine, ...full ? [full] : []] } : undefined)
    } catch { done(undefined) }
  }))
}

/** The machines of this machine's own tailnet in Tailscale's status (tailscale status --json): each one's stable id and
 * name. A peer of another tailnet (one this machine is shared with, or one shared in) is left out, though its name's
 * first part may match: it isn't the owner's machine to name. */
export function nodesOf(status) {
  const domain = typeof status?.Self?.DNSName === 'string' ? status.Self.DNSName.replace(/^[^.]*/, '') : undefined
  if (!domain || domain === '.') throw Error('Tailscale gives this machine no tailnet name')
  return [status.Self, ...Object.values(status.Peer ?? {})]
    .filter(n => typeof n?.ID === 'string' && typeof n?.DNSName === 'string' && n.DNSName.replace(/^[^.]*/, '') === domain)
    .map(n => ({ node: n.ID, machine: n.DNSName.split('.')[0] }))
}

/** The tailnet's machines as Tailscale lists them now (tailscale status): each one's stable id and name. */
export function tailscaleNodes() {
  return new Promise((done, failed) => execFile('tailscale', ['status', '--json'], { timeout: 10000, windowsHide: true, maxBuffer: 16 << 20 }, (error, stdout) => {
    if (error) return failed(Error(`Tailscale can't list this tailnet's machines: ${error.message}`))
    let status
    try { status = JSON.parse(stdout) } catch (cause) { return failed(Error(`Tailscale's list of machines isn't JSON: ${cause.message}`)) }
    try { done(nodesOf(status)) } catch (cause) { failed(cause) }
  }))
}

/** The people file's machines pinned to the machines Tailscale has by those names now: a machine renamed later (its
 * user can rename it, and a lent one is signed in as the owner) is still its person, never the owner. A machine the file
 * names that the tailnet doesn't have is refused, so the owner sees it before anyone is let in. */
export function pinMachines(people, nodes) {
  const pinned = new Map()
  for (const [name, profile] of people.machines) {
    const found = nodes.filter(n => n.machine.toLowerCase() === name)
    if (!found.length) throw Error(`The people file names the machine ${name}, which this tailnet doesn't have; rename it in the file or take it out.`)
    for (const n of found) pinned.set(n.node, profile)
  }
  return { ...people, nodes: pinned }
}

/** The people file (capsuleer/tailnet-people@1): each person's profile and the machine or Tailscale login that is them. */
export function readPeople(text) {
  const doc = JSON.parse(text)
  const fail = why => { throw Error(`The people file is not capsuleer/tailnet-people@1: ${why}.`) }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail('it is not a JSON object')
  for (const key of Object.keys(doc)) if (!['schema', 'people'].includes(key)) fail(`it has ${key}, which the schema doesn't`)
  if (doc.schema !== 'capsuleer/tailnet-people@1') fail('its schema is not capsuleer/tailnet-people@1')
  if (!Array.isArray(doc.people)) fail('its people is not a list')
  const machines = new Map(), logins = new Map()
  doc.people.forEach((person, i) => {
    if (!person || typeof person !== 'object' || Array.isArray(person)) fail(`people[${i}] is not an object`)
    for (const key of Object.keys(person)) if (!['profile', 'machine', 'login'].includes(key)) fail(`people[${i}] has ${key}`)
    if (typeof person.profile !== 'string' || !TOKEN.test(person.profile)) fail(`people[${i}].profile is not a profile id (a Token)`)
    if (('machine' in person) === ('login' in person)) fail(`people[${i}] names neither or both of a machine and a login`)
    const [kind, map] = 'machine' in person ? ['machine', machines] : ['login', logins]
    const name = person[kind]
    if (typeof name !== 'string' || !name || /\s/.test(name)) fail(`people[${i}].${kind} is not a name`)
    if (map.has(name.toLowerCase())) fail(`${name} is named twice`)
    map.set(name.toLowerCase(), person.profile)
  })
  return { machines, logins }
}

/** The person Tailscale's answer names: a machine the people file names (by the id it was pinned to, or its name), else a
 * login it names, else the owner for the machine's own user; undefined for anyone else. */
export function personOf(who, people, owner) {
  const machine = people.nodes?.get(who.node) ?? people.machines.get(who.machine.toLowerCase())
  if (machine) return machine
  const login = people.logins.get(who.login.toLowerCase())
  if (login) return login
  return who.login.toLowerCase() === owner.login.toLowerCase() ? owner.profile : undefined
}

// The store's entry points a page calls (app/convex/store.ts), each with its kind and the check of its arguments against
// the person. A name not listed (the load, the core adoption, internal functions) isn't a page's to call.
const optional = field => (args, person, name) => {
  if (args[field] !== undefined && args[field] !== null && args[field] !== person)
    throw new Refusal('cas.tailnet.not_yours', { person, name, other: String(args[field]) })
}
const own = field => (args, person, name) => {
  if (args[field] !== person) throw new Refusal('cas.tailnet.not_yours', { person, name, other: String(args[field]) })
}
// An undo, a branch's opening, undo or discard: the person's own, or with maker 'agent' the agent's (the agent inside CAS
// runs in the person's page), whose id is a Token.
const makerOf = (args, person, name) => {
  if (args.maker === 'agent') { if (typeof args.profile !== 'string' || !TOKEN.test(args.profile)) throw new Refusal('cas.tailnet.not_yours', { person, name, other: String(args.profile) }) }
  else own('profile')(args, person, name)
}
// A change set: made by the person, or by an agent in their page; every profile and person in its values and state the
// person's own, and who changed each value the person or that agent.
const changeSet = (args, person, name) => {
  let change
  try { change = JSON.parse(args.change_set) } catch { return }
  if (!change || typeof change !== 'object') return
  const refuse = other => { throw new Refusal('cas.tailnet.not_yours', { person, name, other: String(other) }) }
  const maker = change.made_by
  if (!maker || typeof maker !== 'object') refuse(maker)
  if (maker.kind === 'person') { if (maker.id !== person) refuse(maker.id) }
  else if (maker.kind !== 'agent' || typeof maker.id !== 'string' || !TOKEN.test(maker.id)) refuse(`${maker.id} (${maker.kind})`)
  const list = field => Array.isArray(change[field]) ? change[field] : []
  for (const entry of list('set')) {
    const value = entry?.value
    if (value?.person !== undefined && value.person !== person) refuse(value.person)
    if (value?.changed_by !== undefined && value.changed_by !== person && value.changed_by !== maker.id) refuse(value.changed_by)
  }
  for (const entry of list('reset')) if (entry?.person !== undefined && entry.person !== person) refuse(entry.person)
  for (const field of ['state', 'state_reset', 'lasting', 'lasting_reset'])
    for (const entry of list(field)) if (entry?.profile !== undefined && entry.profile !== person) refuse(entry.profile)
}
const both = (...checks) => (args, person, name) => { for (const check of checks) check(args, person, name) }
const none = () => {}
const BRANCH_READS = new Set(['app_image', 'setting_values', 'client_world', 'history', 'person_state', 'lasting'])
export const FUNCTIONS = {
  apply_change_set: ['mutation', changeSet], apply_command: ['mutation', both(own('profile'), changeSet)],
  undo_change_set: ['mutation', makerOf], rollback_capsules: ['mutation', changeSet], record_live_state: ['mutation', own('profile')],
  request_effects: ['mutation', own('profile')], settle_request: ['mutation', own('profile')],
  branch_open: ['mutation', makerOf], branch_apply: ['mutation', changeSet], branch_undo: ['mutation', makerOf],
  promote_branch: ['mutation', own('profile')], discard_branch: ['mutation', makerOf],
  branches: ['query', none], read_branch_revision: ['query', none], branch_diff: ['query', optional('person')],
  branch_read: ['query', (args, person, name) => {
    if (!BRANCH_READS.has(args.op) || !args.args || typeof args.args !== 'object') throw new Refusal('cas.tailnet.not_allowed', { name: `${name} ${args.op}` })
    FUNCTIONS[args.op][1](args.args, person, args.op)
  }],
  rollback_plan: ['query', changeSet], history: ['query', optional('person')], setting_values: ['query', optional('person')],
  setting_values_as_of: ['query', optional('person')], setting_values_as_of_time: ['query', optional('person')],
  image_as_of: ['query', optional('person')], person_state: ['query', optional('profile')], lasting: ['query', optional('profile')],
  live_history_as_of: ['query', own('profile')], effect_requests: ['query', own('profile')], effect_request: ['query', own('profile')],
  client_world: ['query', optional('profile')], app_image: ['query', none], read_world_revision: ['query', none],
  read_store_audit: ['query', none], put_file: ['action', none], read_file: ['action', none],
}
// The revision notice holds nothing private and takes no key (app/convex/store.ts).
const KEYLESS = new Set(['read_world_revision'])

/** A store call's arguments, checked against the person, with the page's key (if any) taken out and the store's put in.
 * `path` is Convex's function path (store:name or store.js:name). */
export function admit(path, kind, args, person, key) {
  const match = /^store(?:\.js)?:([a-z_]+)$/.exec(String(path ?? ''))
  const name = match?.[1]
  if (!name || !Object.hasOwn(FUNCTIONS, name) || FUNCTIONS[name][0] !== kind) throw new Refusal('cas.tailnet.not_allowed', { name: String(path) })
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Refusal('cas.tailnet.not_allowed', { name })
  const { key: _, ...plain } = args
  FUNCTIONS[name][1](plain, person, name)
  return KEYLESS.has(name) ? plain : { ...plain, key }
}

// RFC 6455 frames, as far as the gate needs them: it reads each one, unmasks a page's, and writes them again (masked
// toward the store, as a client's must be). Extensions are never offered, so no frame is compressed.
export function encodeFrame(opcode, payload, masked) {
  const length = payload.length
  const head = length < 126 ? 2 : length < 65536 ? 4 : 10
  const frame = Buffer.alloc(head + (masked ? 4 : 0) + length)
  frame[0] = 0x80 | opcode
  if (length < 126) frame[1] = length
  else if (length < 65536) { frame[1] = 126; frame.writeUInt16BE(length, 2) }
  else { frame[1] = 127; frame.writeBigUInt64BE(BigInt(length), 2) }
  if (!masked) { payload.copy(frame, head); return frame }
  frame[1] |= 0x80
  const mask = randomBytes(4)
  mask.copy(frame, head)
  for (let i = 0; i < length; i++) frame[head + 4 + i] = payload[i] ^ mask[i & 3]
  return frame
}
/** Reads frames from a byte stream: each whole message (fragments joined) goes to onMessage(opcode, payload); control
 * frames go as they come. A frame with reserved bits set throws. */
export function frameReader(onMessage) {
  let held = Buffer.alloc(0), parts = [], first = 0
  return chunk => {
    held = held.length ? Buffer.concat([held, chunk]) : chunk
    for (;;) {
      if (held.length < 2) return
      const fin = (held[0] & 0x80) !== 0, opcode = held[0] & 0x0f, masked = (held[1] & 0x80) !== 0
      if (held[0] & 0x70) throw Error('a frame with reserved bits')
      let length = held[1] & 0x7f, at = 2
      if (length === 126) { if (held.length < 4) return; length = held.readUInt16BE(2); at = 4 }
      else if (length === 127) {
        if (held.length < 10) return
        const big = held.readBigUInt64BE(2)
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('a frame longer than any')
        length = Number(big); at = 10
      }
      const mask = masked ? (held.length < at + 4 ? undefined : held.subarray(at, at + 4)) : null
      if (mask === undefined) return
      if (masked) at += 4
      if (held.length < at + length) return
      const payload = Buffer.from(held.subarray(at, at + length))
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      held = held.subarray(at + length)
      if (opcode >= 8) { onMessage(opcode, payload); continue }
      if (opcode !== 0) { parts = []; first = opcode }
      parts.push(payload)
      if (fin) { const whole = Buffer.concat(parts); parts = []; onMessage(first, whole) }
    }
  }
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' }
const CAS_PATHS = new Set(['/__cas/call', '/__cas/secret', '/__cas/grant', '/__cas/sight'])
const STORE_ROUTES = { '/api/query': 'query', '/api/mutation': 'mutation', '/api/action': 'action' }

/**
 * The gate. options: { listen: {host, port}, store: URL, app: URL, root: built app folder, db, owner: {profile, login},
 * names: the machine's own host names, people: readPeople's, key, whois?: address -> who, peerAddress?: socket -> address,
 * log?: line -> void }. Returns the http.Server, not yet listening.
 */
export function createGate(options) {
  const { store, app, db, owner, key } = options
  const root = resolve(options.root)
  const whois = options.whois ?? tailscaleWhois
  const peerAddress = options.peerAddress ?? (socket => socket.remoteAddress)
  const log = options.log ?? (line => console.log(line))
  const people = options.people ?? { machines: new Map(), logins: new Map() }
  // Unpinned, a lent machine renamed by its user would be the owner's login alone, so the owner.
  if (people.machines.size && !people.nodes) throw Error('The people file\'s machines must be pinned (pinMachines) before the gate starts.')
  const port = options.listen.port
  const hosts = new Set([options.listen.host, ...options.names ?? []].map(name => `${name}:${port}`.toLowerCase()))
  const redact = text => key ? text.split(key).join('<access key>') : text
  // Tailscale's answer for each address, kept a minute: a page asks for dozens of files and calls at once.
  const known = new Map()
  async function personAt(address) {
    if (!onTailnet(address)) throw new Refusal('cas.tailnet.outside', { address })
    const kept = known.get(address)
    const who = kept && Date.now() - kept.at < 60000 ? kept.who : await whois(address)
    if (!who) { known.delete(address); throw new Refusal('cas.tailnet.unknown', { address }) }
    known.set(address, { at: Date.now(), who })
    const person = personOf(who, people, owner)
    if (!person) throw new Refusal('cas.tailnet.not_person', { login: who.login, machine: who.machine })
    return person
  }
  // The person a request comes from, once its host and (for a call) its origin are the gate's own.
  async function admitted(request, call) {
    const person = await personAt(peerAddress(request.socket))
    const host = String(request.headers.host ?? '').toLowerCase()
    if (!hosts.has(host)) throw new Refusal('cas.tailnet.host', { host: request.headers.host ?? '' })
    const origin = request.headers.origin
    if ((call || origin !== undefined) && origin !== `http://${host}`) throw new Refusal('cas.tailnet.origin', { origin: origin ?? '' })
    return { person, host }
  }
  const body = async request => { const chunks = []; for await (const chunk of request) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8') }
  const plain = (response, status, text) => {
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    response.end(text)
  }
  // One call to a loopback server: its status, content type and body text.
  const forward = (base, route, method, headers, text) => new Promise((done, failed) => {
    const url = new URL(route, base)
    const outgoing = httpRequest(url, { method, headers: { ...headers, host: url.host, ...text === undefined ? {} : { 'content-length': Buffer.byteLength(text) } } }, reply => {
      const chunks = []
      reply.on('data', chunk => chunks.push(chunk))
      reply.on('end', () => done({ status: reply.statusCode ?? 502, type: reply.headers['content-type'], text: Buffer.concat(chunks).toString('utf8') }))
      reply.on('error', failed)
    })
    outgoing.on('error', failed)
    outgoing.end(text)
  })

  async function storeCall(request, response, person, route) {
    const kind = STORE_ROUTES[route]
    // Convex's own shape for a function that threw, so the page's client reads the words as the store's refusal.
    const refuse = words => { response.writeHead(560, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify({ status: 'error', errorMessage: words, errorData: words, logLines: [] })) }
    try {
      if (!kind || request.method !== 'POST') throw new Refusal('cas.tailnet.not_allowed', { name: `${request.method} ${route}` })
      if (!String(request.headers['content-type'] ?? '').startsWith('application/json')) throw new Refusal('cas.tailnet.not_allowed', { name: route })
      let call
      try { call = JSON.parse(await body(request)) } catch { throw new Refusal('cas.tailnet.not_allowed', { name: route }) }
      if (!call || typeof call !== 'object' || !Array.isArray(call.args) || call.args.length !== 1) throw new Refusal('cas.tailnet.not_allowed', { name: route })
      const args = admit(call.path, kind, call.args[0], person, key)
      const reply = await forward(store, route, 'POST', { 'content-type': 'application/json' }, JSON.stringify({ ...call, args: [args] }))
      response.writeHead(reply.status, { 'Content-Type': reply.type ?? 'application/json', 'Cache-Control': 'no-store' })
      response.end(redact(reply.text))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      log(`refused ${person} ${route}: ${error.message}`)
      refuse(error.message)
    }
  }

  async function casCall(request, response, person, url) {
    try {
      let text
      if (request.method === 'GET' && url.pathname === '/__cas/secret') {
        if (url.searchParams.get('profile') !== person) throw new Refusal('cas.tailnet.not_yours', { person, name: url.pathname, other: url.searchParams.get('profile') ?? '' })
      } else if (request.method === 'POST') {
        text = await body(request)
        let parsed
        try { parsed = JSON.parse(text) } catch { throw new Refusal('cas.tailnet.not_allowed', { name: url.pathname }) }
        if (parsed?.profile !== person) throw new Refusal('cas.tailnet.not_yours', { person, name: url.pathname, other: String(parsed?.profile) })
      } else throw new Refusal('cas.tailnet.not_allowed', { name: `${request.method} ${url.pathname}` })
      const headers = { 'x-cas-key': key, ...request.headers['content-type'] ? { 'content-type': request.headers['content-type'] } : {} }
      const reply = await forward(app, url.pathname + url.search, request.method, headers, text)
      response.writeHead(reply.status, { 'Content-Type': reply.type ?? 'application/json', 'Cache-Control': 'no-store' })
      response.end(redact(reply.text))
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      log(`refused ${person} ${url.pathname}: ${error.message}`)
      response.writeHead(error.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify({ refused: error.message }))
    }
  }

  function page(request, response, person, host, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new Refusal('cas.tailnet.method', { method: request.method }, 405)
    if (url.pathname === '/' || url.pathname === '/index.html') {
      // The page opens at this store and database as the person: any other store, database or profile is put right.
      const wanted = { store: `http://${host}/store`, db, profile: person }
      if (Object.entries(wanted).some(([name, value]) => url.searchParams.get(name) !== value)) {
        for (const [name, value] of Object.entries(wanted)) url.searchParams.set(name, value)
        response.writeHead(302, { Location: `/?${url.searchParams}`, 'Cache-Control': 'no-store' })
        return response.end()
      }
    }
    let path
    try { path = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname) } catch { path = '\0' }
    const file = resolve(root, `.${path}`)
    let found
    try { found = !path.includes('\0') && file.startsWith(root + sep) && statSync(file).isFile() } catch { found = false }
    if (!found) throw new Refusal('cas.tailnet.not_found', { path: url.pathname }, 404)
    // No page elsewhere may frame it: a site a person visits could otherwise lay its page over theirs and take their clicks.
    response.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': file.endsWith('index.html') ? 'no-store' : 'max-age=3600', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' })
    if (request.method === 'HEAD') return response.end()
    createReadStream(file).pipe(response)
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://gate')
    try {
      const call = url.pathname.startsWith('/store/') || url.pathname.startsWith('/__cas/')
      const { person, host } = await admitted(request, call && request.method !== 'GET')
      if (url.pathname.startsWith('/store/')) return await storeCall(request, response, person, url.pathname.slice('/store'.length))
      if (CAS_PATHS.has(url.pathname)) return await casCall(request, response, person, url)
      page(request, response, person, host, url)
    } catch (error) {
      if (error instanceof Refusal) {
        log(`refused ${peerAddress(request.socket)} ${request.method} ${url.pathname}: ${error.message}`)
        return plain(response, error.status, error.message)
      }
      log(`failed ${request.method} ${url.pathname}: ${redact(String(error?.message ?? error))}`)
      if (!response.headersSent) plain(response, 502, said('cas.tailnet.failed'))
      else response.destroy()
    }
  })

  // The store's WebSocket: the upgrade goes to the store on loopback with no extension offered, every message the page
  // sends is checked as an HTTP call is (and given the key), and anything else the page sends ends the connection.
  server.on('upgrade', async (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://gate')
    const end = (status, words) => { socket.end(`HTTP/1.1 ${status} Refused\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n${words}`) }
    let person
    try {
      ;({ person } = await admitted(request, true))
      if (!/^\/store\/api\/[^/]+\/sync$/.test(url.pathname)) throw new Refusal('cas.tailnet.not_allowed', { name: url.pathname })
    } catch (error) {
      if (!(error instanceof Refusal)) { socket.destroy(); return }
      log(`refused ${peerAddress(request.socket)} WebSocket ${url.pathname}: ${error.message}`)
      return end(error.status, error.message)
    }
    const target = new URL(store)
    const upstream = connect(Number(target.port || 80), target.hostname)
    const close = () => { socket.destroy(); upstream.destroy() }
    socket.on('error', close); upstream.on('error', close); socket.on('close', close); upstream.on('close', close)
    const copied = ['upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol']
    upstream.write(`GET ${url.pathname.slice('/store'.length)}${url.search} HTTP/1.1\r\nHost: ${target.host}\r\n`
      + copied.filter(name => request.headers[name] !== undefined).map(name => `${name}: ${request.headers[name]}\r\n`).join('') + '\r\n')
    // The page's messages: each Convex sync message is read, checked and written again; a refusal closes the socket.
    const refuse = words => {
      log(`refused ${person} WebSocket message: ${words}`)
      const reason = Buffer.from(words, 'utf8').subarray(0, 120)
      const payload = Buffer.concat([Buffer.from([0x03, 0xf0]), reason])
      socket.end(encodeFrame(0x8, payload, false))
      upstream.destroy()
    }
    const fromPage = frameReader((opcode, payload) => {
      if (opcode >= 8) return void upstream.write(encodeFrame(opcode, payload, true))
      if (opcode !== 1) return refuse(said('cas.tailnet.not_allowed', { name: 'binary' }))
      let message
      try { message = JSON.parse(payload.toString('utf8')) } catch { return refuse(said('cas.tailnet.not_allowed', { name: 'text' })) }
      try {
        const kinds = { Mutation: 'mutation', Action: 'action' }
        if (message?.type === 'ModifyQuerySet' && Array.isArray(message.modifications)) {
          for (const change of message.modifications) {
            if (change?.type === 'Add') change.args = [admit(change.udfPath, 'query', Array.isArray(change.args) ? change.args[0] : undefined, person, key)]
            else if (change?.type !== 'Remove') throw new Refusal('cas.tailnet.not_allowed', { name: String(change?.type) })
          }
        } else if (message?.type in kinds) message.args = [admit(message.udfPath, kinds[message.type], Array.isArray(message.args) ? message.args[0] : undefined, person, key)]
        else if (message?.type === 'Authenticate' && message.tokenType !== 'None') throw new Refusal('cas.tailnet.not_allowed', { name: 'Authenticate' })
        else if (!['Connect', 'Event', 'Authenticate'].includes(message?.type)) throw new Refusal('cas.tailnet.not_allowed', { name: String(message?.type) })
      } catch (error) {
        if (error instanceof Refusal) return refuse(error.message)
        throw error
      }
      upstream.write(encodeFrame(1, Buffer.from(JSON.stringify(message), 'utf8'), true))
    })
    // The store's messages, with the key cut out of any that echo it.
    const fromStore = frameReader((opcode, payload) => {
      const text = opcode === 1 ? Buffer.from(redact(payload.toString('utf8')), 'utf8') : payload
      socket.write(encodeFrame(opcode, text, false))
    })
    let answered = Buffer.alloc(0), open = false
    upstream.on('data', chunk => {
      try {
        if (open) return fromStore(chunk)
        answered = Buffer.concat([answered, chunk])
        const at = answered.indexOf('\r\n\r\n')
        if (at < 0) return
        const lines = answered.subarray(0, at).toString('latin1').split('\r\n')
          .filter(line => !/^(sec-websocket-extensions|access-control-[a-z-]+):/i.test(line))
        socket.write(`${lines.join('\r\n')}\r\n\r\n`)
        open = /^HTTP\/1\.1 101/.test(lines[0])
        if (!open) return close()
        const rest = answered.subarray(at + 4)
        if (rest.length) fromStore(rest)
      } catch { close() }
    })
    socket.on('data', chunk => { try { fromPage(chunk) } catch { close() } })
    if (head?.length) socket.emit('data', head)
  })
  return server
}

function parseArgs(argv) {
  const found = {}
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]]
    if (!['--listen', '--store', '--app', '--root', '--db', '--owner', '--people'].includes(name) || value === undefined) throw Error(`unknown or empty argument ${name}`)
    found[name.slice(2)] = value
  }
  for (const name of ['listen', 'store', 'app', 'root', 'db', 'owner']) if (!found[name]) throw Error(`--${name} is needed`)
  const listen = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(found.listen)
  if (!listen || !onTailnet(listen[1])) throw Error(`--listen must be this machine's Tailscale address and a port, not ${found.listen}`)
  if (!TOKEN.test(found.owner)) throw Error(`--owner must be a profile id (a Token), not ${found.owner}`)
  return { ...found, listen: { host: listen[1], port: Number(listen[2]) } }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const key = process.env.CAS_GATE_KEY
  if (!key) throw Error('CAS_GATE_KEY, the store\'s access key, is needed')
  const self = await tailscaleWhois(args.listen.host)
  if (!self) throw Error(`Tailscale can't say who ${args.listen.host} is; is this machine on its tailnet?`)
  const people = args.people ? pinMachines(readPeople(readFileSync(args.people, 'utf8')), await tailscaleNodes()) : undefined
  const gate = createGate({ listen: args.listen, store: args.store, app: args.app, root: args.root, db: args.db, key, people,
    owner: { profile: args.owner, login: self.login }, names: self.names })
  gate.listen(args.listen.port, args.listen.host, () => console.log(`gate listening on ${args.listen.host}:${args.listen.port} as ${self.machine}, owner ${args.owner}`))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`tailnet-gate: ${error.message}`); process.exit(1) })
}
