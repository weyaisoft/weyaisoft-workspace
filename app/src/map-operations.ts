// trace: REQ-0008 ARC-0005 IMP-0010 BRN-0147
// A person's gesture on the Map page's canvas (REQ-0008, ARC-0005 point 3) is the same checked change the agent's tools
// make: it runs one of the agent tool's operations (scripts/agent-tool/tools.ts and logic.ts, one copy for both) against
// the store the app was started with, made by the person the app runs as (its profile, as the app's own change sets
// are, src/store.ts), so History lists it as theirs and their Undo (store.ts undoChangeSet) takes it back. The store is
// called through callStore, so a change set is checked against the held world first (src/precheck.ts); a refusal comes
// back as the store's reason, in the operation's result.
import { callStore, StoreRefused, type StoreAddress } from './store'
import { callOperation, StoreError, type Json, type Store } from '../../scripts/agent-tool/tools.ts'

/** The operations a gesture on the canvas runs (ARC-0005 point 3). */
export const CANVAS_OPERATIONS = ['create', 'move', 'set_setting', 'delete', 'wire', 'bind', 'add_script', 'add_variable', 'add_rule',
  'add_step'] as const
export type CanvasOperation = typeof CANVAS_OPERATIONS[number]

// The store as the operations reach it: a refusal is a StoreError holding the store's reason (a compiler report's JSON).
export function personStore(address: StoreAddress): Store {
  const through = async (name: string, args: Record<string, unknown>) => {
    try { return await callStore(address, name, args) }
    catch (error) { if (error instanceof StoreRefused) throw new StoreError(error.reason); throw error }
  }
  return { query: through, mutation: through }
}

/** One operation made by the person at this address: its result as JSON text, or the reason it was refused (isError). */
export const runOperation = (address: StoreAddress, action: CanvasOperation, args: Json = {}) =>
  callOperation(personStore(address), { person: address.profile }, action, args)
