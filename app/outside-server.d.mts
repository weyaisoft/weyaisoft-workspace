// trace: REQ-0013
// Types for outside-server.mjs, the Vite plugin serving the local handler for outside calls and secrets: plain JavaScript,
// since it reaches Node's own modules, which the app's TypeScript doesn't type.
import type { Plugin } from 'vite'
import type { Options, Store, Vault } from './outside-calls.ts'
export function httpStore(server: string, key: string, fetcher?: typeof fetch): Store
export function osVault(python: string, folder: string): Vault
export function fromEnvironment(env?: Record<string, string | undefined>): Options | undefined
export function outsideMiddleware(options: Options | undefined, key: string | undefined):
  (request: unknown, response: unknown, next: () => void) => Promise<void>
export function outsideCalls(): Plugin
