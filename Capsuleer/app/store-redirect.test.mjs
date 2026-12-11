// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008
// @vitest-environment node
// Ticket 1596, review round 1: a loopback store that redirects can't lead the app's real fetch anywhere else. Two
// local HTTP servers: the store on 127.0.0.1 redirects every call to one on 127.0.0.2, which must see no request.
import { createServer } from 'node:http'
import { afterEach, expect, test } from 'vitest'
import { loadStore, storeAddress } from './src/store'
import { DB, PROFILE } from './src/fixtures/store'

const servers = []
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise(done => server.close(done)))) })
async function serve(host, handle) {
  const server = createServer(handle)
  servers.push(server)
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, host, done) })
  return server.address().port
}

test.each([301, 302, 307, 308])('a %s redirect from the store is not followed, so nothing reaches its target', async status => {
  const reached = []
  const away = await serve('127.0.0.2', (request, response) => { reached.push(String(request.url)); response.end('{"none":[]}') })
  const store = await serve('127.0.0.1', (request, response) => {
    response.writeHead(status, { Location: `http://127.0.0.2:${away}${request.url}` }); response.end()
  })
  const address = storeAddress(new URLSearchParams({ store: `http://127.0.0.1:${store}`, db: DB, profile: PROFILE }))
  await expect(loadStore(address)).rejects.toThrow(/Cannot reach the store|redirect/)
  expect(reached).toEqual([])
})
