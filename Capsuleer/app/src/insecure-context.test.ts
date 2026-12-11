// trace: REQ-0016
// REQ-0016: a page opened over plain http at a Tailscale address has no crypto.randomUUID or crypto.subtle; the app's
// stand-ins (src/insecure-context.ts) give what the browser's would, and leave a browser's own alone.
import { expect, test, vi } from 'vitest'
import { fillInsecureContext, sha256, uuid } from './insecure-context'

type Hash = { update(data: Uint8Array): Hash; digest(encoding: 'hex'): string }
const { createHash, randomBytes, webcrypto } = await vi.importActual<{ createHash(name: string): Hash; randomBytes(n: number): Uint8Array
  webcrypto: Crypto }>('node:crypto')
const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')

test('sha256 gives what SHA-256 gives, across the padding boundaries and a large input', () => {
  for (const length of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 1 << 20]) {
    const bytes = new Uint8Array(randomBytes(length))
    expect(hex(sha256(bytes)), String(length)).toBe(createHash('sha256').update(bytes).digest('hex'))
  }
  expect(hex(sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('uuid is a version 4 UUID from the random bytes it is given', () => {
  expect(uuid(bytes => bytes.fill(0xff))).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
  expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(uuid()).not.toBe(uuid())
})

test('outside a secure context the crypto object gains both; a browser\'s own are kept', async () => {
  const insecure = { getRandomValues: (b: Uint8Array) => webcrypto.getRandomValues(b) } as unknown as Crypto
  fillInsecureContext(insecure)
  expect(insecure.randomUUID()).toMatch(/^[0-9a-f-]{36}$/)
  const data = new TextEncoder().encode('capsule')
  expect(hex(new Uint8Array(await insecure.subtle.digest('SHA-256', data)))).toBe(createHash('sha256').update(data).digest('hex'))
  expect(hex(new Uint8Array(await insecure.subtle.digest({ name: 'SHA-256' }, data.buffer)))).toBe(createHash('sha256').update(data).digest('hex'))
  await expect(insecure.subtle.digest('SHA-1', data)).rejects.toThrow()
  const own = { randomUUID: () => 'own', subtle: webcrypto.subtle } as unknown as Crypto
  fillInsecureContext(own)
  expect([own.randomUUID(), own.subtle]).toEqual(['own', webcrypto.subtle])
})
