// trace: REQ-0016 TST-0010
// @vitest-environment node
// REQ-0016: the gate that serves one world to its owner's Tailscale network (tailnet-gate.mjs). Real HTTP and WebSocket
// traffic through the gate on loopback, to a stand-in store and a stand-in local handler that record what reaches them.
// Tailscale's answer is the one true boundary replaced: whois is a map, and the peer's address is the test's to say (a
// request from loopback itself, with no stand-in address, is a request from outside the tailnet).
import { createServer, request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { createGate, encodeFrame, frameReader, nodesOf, onTailnet, pinMachines, readPeople, said } from './tailnet-gate.mjs'
import { tempFolder } from './test-temp.mjs'

const KEY = 'k'.repeat(64)
const HOST = '100.64.0.26:5174', ORIGIN = `http://${HOST}`
const WINDOWS = '100.64.0.69', UBUNTU = '100.64.0.26', STRANGER = '100.80.0.9', NOBODY = '100.99.0.1', RENAMED = '100.70.0.7'
const WHO = { [WINDOWS]: { login: 'Owner@example.com', machine: 'windows-host', node: 'nWIN' }, [UBUNTU]: { login: 'owner@example.com', machine: 'linux-host', node: 'nUBU' },
  [STRANGER]: { login: 'stranger@example.com', machine: 'their-pc', node: 'nTHEIRS' },
  // Sam's machine, signed in as the owner, renamed by Sam after the gate started.
  [RENAMED]: { login: 'owner@example.com', machine: 'not-sams-any-more', node: 'nUBU' } }
const NODES = Object.values(WHO).filter(who => who.machine !== 'not-sams-any-more').map(({ node, machine }) => ({ node, machine }))
const root = tempFolder('tailnet-gate')

let peer, store, app, gate, port
const storeCalls = [], appCalls = [], wsUpgrades = [], wsMessages = [], storeSockets = []
const listening = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)))

beforeAll(async () => {
  await mkdir(join(root, 'assets'))
  await writeFile(join(root, 'index.html'), '<!doctype html><title>CAS</title>')
  await writeFile(join(root, 'assets', 'app.js'), 'export {}')
  // The stand-in store: answers every call with the arguments it was given, the key among them, and an open CORS header,
  // as Convex's backend does; its WebSocket records each message and echoes the key back.
  store = createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      storeCalls.push({ route: request.url, body })
      response.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      response.end(JSON.stringify({ status: 'success', value: { echoed: body.args[0] } }))
    })
  })
  store.on('upgrade', (request, socket) => {
    wsUpgrades.push(request.headers)
    storeSockets.push(socket)
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nAccess-Control-Allow-Origin: *\r\n\r\n`)
    socket.on('data', frameReader((opcode, payload) => {
      if (opcode !== 1) return
      const message = JSON.parse(payload.toString('utf8'))
      wsMessages.push(message)
      socket.write(encodeFrame(1, Buffer.from(JSON.stringify({ type: 'Transition', heard: message.type, echo: KEY })), false))
    }))
    socket.on('error', () => {})
  })
  app = createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      appCalls.push({ url: request.url, method: request.method, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') })
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ done: true, key: request.headers['x-cas-key'] }))
    })
  })
  const [storePort, appPort] = [await listening(store), await listening(app)]
  gate = createGate({ listen: { host: UBUNTU, port: 5174 }, store: `http://127.0.0.1:${storePort}`, app: `http://127.0.0.1:${appPort}`,
    root, db: 'capsuleer-dev', owner: { profile: 'owner', login: 'owner@example.com' }, names: ['linux-host', 'linux-host.tail0.ts.net'],
    people: pinMachines(readPeople(JSON.stringify({ schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'sam', machine: 'linux-host' }] })), NODES),
    key: KEY, whois: async address => WHO[address], peerAddress: socket => peer ?? socket.remoteAddress, log: () => {} })
  port = await listening(gate)
})
afterAll(async () => {
  for (const socket of storeSockets) socket.destroy()
  await Promise.all([gate, store, app].map(server => new Promise(done => { server.closeAllConnections?.(); server.close(done) })))
})
afterEach(() => { peer = WINDOWS; storeCalls.length = 0; appCalls.length = 0; wsUpgrades.length = 0; wsMessages.length = 0 })

// One request to the gate, with the Host and Origin a page of the gate would send unless the test says otherwise.
function send(method, path, { from = WINDOWS, headers = {}, body } = {}) {
  peer = from
  const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
  return new Promise((done, failed) => {
    const given = { host: HOST, ...method === 'POST' ? { origin: ORIGIN, 'content-type': 'application/json' } : {}, ...headers }
    const outgoing = httpRequest({ host: '127.0.0.1', port, method, path,
      headers: Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => done({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString('utf8') }))
    })
    outgoing.on('error', failed)
    outgoing.end(text)
  })
}
const call = (route, path, args, from) => send('POST', `/store/api/${route}`, { from, body: { path, args: [args], format: 'json' } })
const refusedWith = (reply, words) => {
  expect(reply.status).toBe(560)
  expect(JSON.parse(reply.text)).toMatchObject({ status: 'error', errorData: words })
}

test('a request from outside the tailnet is refused, and nothing reaches the store or the local handler', async () => {
  for (const [path, method] of [['/', 'GET'], ['/store/api/query', 'POST'], ['/__cas/call', 'POST']]) {
    const reply = await send(method, path, { from: null, body: method === 'POST' ? { path: 'store:app_image', args: [{}] } : undefined })
    expect(reply.status, path).toBe(403)
    expect(reply.text).toBe(said('cas.tailnet.outside', { address: '127.0.0.1' }))
  }
  const lan = await send('GET', '/', { from: '192.0.2.223' })
  expect(lan.text).toBe(said('cas.tailnet.outside', { address: '192.0.2.223' }))
  expect((await send('GET', '/', { from: NOBODY })).text).toBe(said('cas.tailnet.unknown', { address: NOBODY }))
  expect((await send('GET', '/', { from: STRANGER })).text).toBe(said('cas.tailnet.not_person', { login: 'stranger@example.com', machine: 'their-pc' }))
  expect(storeCalls).toEqual([])
  expect(appCalls).toEqual([])
  expect(['100.64.0.1', '100.127.255.255', 'fd7a:115c:a1e0::1', '::ffff:100.100.1.2'].every(onTailnet)).toBe(true)
  expect(['100.63.255.255', '100.128.0.1', '10.0.0.1', '127.0.0.1', 'fd7a:115c:a1e1::1', ''].some(onTailnet)).toBe(false)
})

test('each machine is its person: the page opens at this store and database as them, and serves only the built app', async () => {
  const opened = await send('GET', '/?page=history&profile=someone')
  expect(opened.status).toBe(302)
  const at = new URLSearchParams(opened.headers.location.slice(2))
  expect(Object.fromEntries(at)).toEqual({ page: 'history', profile: 'owner', store: `${ORIGIN}/store`, db: 'capsuleer-dev' })
  const sam = new URLSearchParams((await send('GET', '/', { from: UBUNTU })).headers.location.slice(2))
  expect(sam.get('profile')).toBe('sam')
  // Renaming the machine (its user can, and it is signed in as the owner) doesn't make its user the owner.
  expect(new URLSearchParams((await send('GET', '/', { from: RENAMED })).headers.location.slice(2)).get('profile')).toBe('sam')
  const page = await send('GET', `/?${at}`)
  expect([page.status, page.text, page.headers['cache-control']]).toEqual([200, '<!doctype html><title>CAS</title>', 'no-store'])
  expect([page.headers['content-security-policy'], page.headers['x-frame-options']]).toEqual(["frame-ancestors 'none'", 'DENY'])
  expect((await send('GET', '/assets/app.js')).headers['content-type']).toMatch(/^text\/javascript/)
  for (const path of ['/../tailnet-gate.mjs', '/%2e%2e/tailnet-gate.mjs', '/..%2fpackage.json', '/assets/..%2f..%2fpackage.json', '/missing.js', '/assets'])
    expect((await send('GET', path)).status, path).toBe(404)
  expect((await send('PUT', '/index.html', { headers: { origin: ORIGIN } })).status).toBe(405)
})

test("a store call is the person's own: the store's key is added here, never the page's, and is cut out of the answer", async () => {
  const reply = await call('query', 'store:history', { limit: 5, person: 'sam', key: 'a-page-made-this-up' }, UBUNTU)
  expect(reply.status).toBe(200)
  expect(storeCalls).toEqual([{ route: '/api/query', body: { path: 'store:history', args: [{ limit: 5, person: 'sam', key: KEY }], format: 'json' } }])
  expect(reply.text).not.toContain(KEY)
  expect(JSON.parse(reply.text).value.echoed.key).toBe('<access key>')
  expect(reply.headers['access-control-allow-origin']).toBeUndefined()
  // Absent or null names nobody's private rows (lib.rs), so it passes; another person's name is refused before the store.
  expect((await call('query', 'store.js:setting_values', { capsule: null, person: null }, UBUNTU)).status).toBe(200)
  storeCalls.length = 0
  refusedWith(await call('query', 'store:history', { limit: 5, person: 'owner' }, UBUNTU),
    said('cas.tailnet.not_yours', { person: 'sam', name: 'history', other: 'owner' }))
  refusedWith(await call('query', 'store:branch_read', { branch: 1, op: 'person_state', args: { profile: 'owner' } }, UBUNTU),
    said('cas.tailnet.not_yours', { person: 'sam', name: 'person_state', other: 'owner' }))
  refusedWith(await call('mutation', 'store:load_world_batch', { batch: '{}', finish: true }, UBUNTU), said('cas.tailnet.not_allowed', { name: 'store:load_world_batch' }))
  refusedWith(await call('query', 'store:apply_change_set', { name: 'x', change_set: '{}' }, UBUNTU), said('cas.tailnet.not_allowed', { name: 'store:apply_change_set' }))
  expect(storeCalls).toEqual([])
  // The revision notice takes no key, so none is added.
  await call('query', 'store:read_world_revision', {}, WINDOWS)
  expect(storeCalls[0].body.args).toEqual([{}])
})

test('a change set is made by the person, or by the agent in their page, and touches only their own values', async () => {
  const change = (made_by, extra = {}) => ({ name: 'c', change_set: JSON.stringify({ schema: 'capsuleer/change-set@1', id: 'c', made_by, intent: 'x', base_world_revision: 3, check_only: false, put: [], delete: [], text: {}, ...extra }) })
  for (const ok of [change({ kind: 'person', id: 'sam' }), change({ kind: 'agent', id: 'claude' }),
    change({ kind: 'person', id: 'sam' }, { state: [{ capsule: 'a', field: 'b', profile: 'sam', value: 1, replaces_revision: null }],
      set: [{ replaces_revision: null, value: { scope: 'personal', person: 'sam', changed_by: 'sam' } }] })])
    expect((await call('mutation', 'store:apply_change_set', ok, UBUNTU)).status).toBe(200)
  expect(storeCalls).toHaveLength(3)
  for (const [bad, other] of [[change({ kind: 'person', id: 'owner' }), 'owner'], [change({ kind: 'system', id: 'dev-store' }), 'dev-store (system)'],
    [change({ kind: 'agent', id: 'claude' }, { lasting: [{ variable: 'v', profile: 'owner', value: 1, replaces_revision: null }] }), 'owner'],
    [change({ kind: 'person', id: 'sam' }, { set: [{ replaces_revision: 1, value: { scope: 'shared', changed_by: 'owner' } }] }), 'owner'],
    [change({ kind: 'person', id: 'sam' }, { reset: [{ capsule: 'a', setting: 'b', scope: 'personal', person: 'owner', revision: 1 }] }), 'owner']])
    refusedWith(await call('mutation', 'store:apply_change_set', bad, UBUNTU), said('cas.tailnet.not_yours', { person: 'sam', name: 'apply_change_set', other }))
  refusedWith(await call('mutation', 'store:promote_branch', { branch: 2, profile: 'owner', changes: 1 }, UBUNTU),
    said('cas.tailnet.not_yours', { person: 'sam', name: 'promote_branch', other: 'owner' }))
  expect((await call('mutation', 'store:promote_branch', { branch: 2, profile: 'sam', changes: 1 }, UBUNTU)).status).toBe(200)
  expect((await call('mutation', 'store:undo_change_set', { revision: 9, profile: 'claude', maker: 'agent' }, UBUNTU)).status).toBe(200)
  expect(storeCalls.map(c => c.body.path)).toEqual(['store:apply_change_set', 'store:apply_change_set', 'store:apply_change_set', 'store:promote_branch', 'store:undo_change_set'])
})

test("only the gate's own names and its own pages are answered, and no other origin is let in", async () => {
  expect((await send('GET', '/', { headers: { host: 'rebound.example:5174' } })).text).toBe(said('cas.tailnet.host', { host: 'rebound.example:5174' }))
  expect((await send('GET', '/', { headers: { host: 'linux-host:5174' } })).status).toBe(302)
  const args = { path: 'store:app_image', args: [{}], format: 'json' }
  const foreign = await send('POST', '/store/api/query', { headers: { origin: 'http://elsewhere.example' }, body: args })
  expect([foreign.status, foreign.text]).toEqual([403, said('cas.tailnet.origin', { origin: 'http://elsewhere.example' })])
  expect((await send('POST', '/store/api/query', { headers: { origin: undefined }, body: args })).status).toBe(403)
  const preflight = await send('OPTIONS', '/store/api/query', { headers: { origin: 'http://elsewhere.example', 'access-control-request-method': 'POST' } })
  expect(preflight.status).toBe(403)
  expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
  expect(storeCalls).toEqual([])
})

test("the outside-call handler gets the person's own requests, with the key added here and the loopback host it answers", async () => {
  const reply = await send('POST', '/__cas/call', { from: UBUNTU, body: { profile: 'sam', request: 3 } })
  expect(reply.status).toBe(200)
  expect(JSON.parse(reply.text).key).toBe('<access key>')
  expect(appCalls).toHaveLength(1)
  expect(appCalls[0]).toMatchObject({ url: '/__cas/call', method: 'POST', body: JSON.stringify({ profile: 'sam', request: 3 }) })
  expect(appCalls[0].headers['x-cas-key']).toBe(KEY)
  expect(appCalls[0].headers.host).toMatch(/^127\.0\.0\.1:\d+$/)
  expect(appCalls[0].headers.origin).toBeUndefined()
  const other = await send('POST', '/__cas/secret', { from: UBUNTU, body: { profile: 'owner', capsule: 's', revision: 1, value: 'v' } })
  expect([other.status, JSON.parse(other.text).refused]).toEqual([403, said('cas.tailnet.not_yours', { person: 'sam', name: '/__cas/secret', other: 'owner' })])
  expect((await send('GET', '/__cas/secret?profile=owner&capsule=s', { from: UBUNTU })).status).toBe(403)
  expect((await send('GET', '/__cas/secret?profile=sam&capsule=s', { from: UBUNTU })).status).toBe(200)
  expect(appCalls).toHaveLength(2)
})

// A WebSocket client on a raw socket, as a browser's would speak: the upgrade, then masked frames.
function socketTo({ from = UBUNTU, origin = ORIGIN } = {}) {
  peer = from
  const socket = connect(port, '127.0.0.1')
  const frames = [], waiting = []
  let head = '', open = false
  const read = frameReader((opcode, payload) => { frames.push({ opcode, payload }); waiting.splice(0).forEach(done => done()) })
  socket.on('data', chunk => {
    if (open) return read(chunk)
    head += chunk.toString('latin1')
    const at = head.indexOf('\r\n\r\n')
    if (at < 0) return
    open = head.startsWith('HTTP/1.1 101')
    waiting.splice(0).forEach(done => done())
    const rest = Buffer.from(head.slice(at + 4), 'latin1')
    if (open && rest.length) read(rest)
  })
  socket.write(`GET /store/api/1.48.0/sync HTTP/1.1\r\nHost: ${HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: ${origin}\r\n`
    + `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n`)
  const until = async check => { while (!check()) await new Promise((done, failed) => { waiting.push(done); setTimeout(() => failed(Error('timed out')), 5000) }) }
  const closed = new Promise(done => socket.on('close', done))
  return { socket, frames, closed, head: () => head, until, send: message => socket.write(encodeFrame(1, Buffer.from(JSON.stringify(message)), true)) }
}

test("the store's WebSocket: each subscription is checked as the person's and given the key, which never reaches the page", async () => {
  const ws = socketTo()
  await ws.until(() => ws.head().includes('\r\n\r\n'))
  expect(ws.head()).toMatch(/^HTTP\/1\.1 101/)
  expect(ws.head()).not.toMatch(/access-control/i)
  expect(wsUpgrades[0]['sec-websocket-extensions']).toBeUndefined()
  ws.send({ type: 'Connect', sessionId: 's', connectionCount: 0 })
  ws.send({ type: 'ModifyQuerySet', baseVersion: 0, newVersion: 1, modifications: [
    { type: 'Add', queryId: 0, udfPath: 'store.js:read_world_revision', args: [{}] },
    { type: 'Add', queryId: 1, udfPath: 'store.js:branches', args: [{ key: 'made-up' }] }] })
  await ws.until(() => ws.frames.length === 2)
  expect(wsMessages[1].modifications.map(m => m.args)).toEqual([[{}], [{ key: KEY }]])
  expect(ws.frames.map(f => JSON.parse(f.payload.toString('utf8')).echo)).toEqual(['<access key>', '<access key>'])
  ws.send({ type: 'ModifyQuerySet', baseVersion: 1, newVersion: 2, modifications: [
    { type: 'Add', queryId: 2, udfPath: 'store.js:history', args: [{ limit: 5, person: 'owner' }] }] })
  await ws.until(() => ws.frames.some(f => f.opcode === 8))
  const close = ws.frames.find(f => f.opcode === 8).payload
  expect(close.readUInt16BE(0)).toBe(1008)
  expect(said('cas.tailnet.not_yours', { person: 'sam', name: 'history', other: 'owner' })).toContain(close.subarray(2).toString('utf8'))
  await ws.closed
  expect(wsMessages).toHaveLength(2)
  const outside = socketTo({ from: null })
  await outside.closed
  expect(outside.head()).toMatch(/^HTTP\/1\.1 403/)
  const foreign = socketTo({ origin: 'http://elsewhere.example' })
  await foreign.closed
  expect(foreign.head()).toMatch(/^HTTP\/1\.1 403/)
  expect(wsUpgrades).toHaveLength(1)
})

test("the people file is read as its schema says; the schema's examples are all accepted", () => {
  const schema = JSON.parse(readFileSync(new URL('../scripts/tailnet-people.schema.json', import.meta.url), 'utf8'))
  for (const example of schema.examples) expect(() => readPeople(JSON.stringify(example))).not.toThrow()
  const people = readPeople(JSON.stringify(schema.examples[1]))
  expect([people.logins.get('sam@example.com'), people.machines.get('spare-laptop')]).toEqual(['sam', 'guest'])
  // Each machine is pinned to the one Tailscale has by that name when the gate starts; one it doesn't have is refused.
  expect(pinMachines(people, [{ node: 'n1', machine: 'Spare-Laptop' }]).nodes).toEqual(new Map([['n1', 'guest']]))
  expect(() => pinMachines(people, [{ node: 'n1', machine: 'renamed-laptop' }])).toThrow(/spare-laptop/)
  // Only this tailnet's machines are pinned: another tailnet's spare-laptop, a peer through sharing, is nobody here.
  const status = { Self: { ID: 'nUBU', DNSName: 'linux-host.tail1.ts.net.' }, Peer: {
    a: { ID: 'n1', DNSName: 'spare-laptop.tail1.ts.net.' }, b: { ID: 'nOTHER', DNSName: 'spare-laptop.other.ts.net.' } } }
  expect(pinMachines(people, nodesOf(status)).nodes).toEqual(new Map([['n1', 'guest']]))
  expect(() => createGate({ listen: { host: UBUNTU, port: 1 }, root, people })).toThrow(/pinned/)
  for (const bad of [{ people: [] }, { schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'sam', machine: 'a', login: 'b' }] },
    { schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'sam' }] }, { schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'Sam', login: 'b' }] },
    { schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'a', login: 'x@y' }, { profile: 'b', login: 'X@Y' }] },
    { schema: 'capsuleer/tailnet-people@1', people: [{ profile: 'a', machine: 'two words' }] },
    { schema: 'capsuleer/tailnet-people@1', people: [], extra: true }])
    expect(() => readPeople(JSON.stringify(bad)), JSON.stringify(bad)).toThrow(/capsuleer\/tailnet-people@1/)
})
