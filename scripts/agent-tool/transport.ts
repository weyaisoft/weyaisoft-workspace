// trace: REQ-0004 ARC-0003 IMP-0003
// The agent tool's transport (ARC-0003): the store's functions over Convex's HTTP API, each call carrying the access
// key. A function that throws is a StoreError holding the store's reason with the key cut out, because Convex's own
// argument errors quote the call's arguments, key and all (an extra field, such as maker sent to a store deployed
// before undo_change_set took it), and the reason goes back to the agent.
import { StoreError, type Store } from './tools.ts'

export function httpStore(server: string, key: string, fetcher: typeof fetch = fetch): Store {
  const hidden = (reason: unknown): unknown => JSON.parse(JSON.stringify(reason).replaceAll(key, '<access key>'))
  const call = async (kind: string, name: string, args: Record<string, unknown>) => {
    const response = await fetcher(`${server}/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: `store:${name}`, args: [{ ...args, key }], format: 'json' }) })
    const reply = await response.json() as { status: string; value?: unknown; errorData?: unknown; errorMessage?: string }
    if (reply.status === 'success') return reply.value
    throw new StoreError(hidden(reply.errorData ?? reply.errorMessage ?? `store:${name} answered HTTP ${response.status}`))
  }
  return { query: (name, args) => call('query', name, args), mutation: (name, args) => call('mutation', name, args) }
}
