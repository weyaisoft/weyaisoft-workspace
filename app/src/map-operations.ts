// trace: REQ-0008 ARC-0005 IMP-0010 IMP-0016 BRN-0124 BRN-0147
// A person's gesture on the Map page's canvas (REQ-0008, ARC-0005 point 3) is the same checked change the agent's tools
// make: it runs one of the agent tool's operations (scripts/agent-tool/tools.ts and logic.ts, one copy for both) against
// the store the app was started with, made by the person the app runs as (its profile, as the app's own change sets
// are, src/store.ts), so History lists it as theirs and their Undo (store.ts undoChangeSet) takes it back. The store is
// called through callStore, so a change set is checked against the held world first (src/precheck.ts); a refusal comes
// back as the store's reason, in the operation's result.
// What the person reads from an operation, its History line and its own refusal, is in their words (BRN-0124, IMP-0016):
// the operation names a text catalogue key (cas.operation.*) and this says it in the person's locale, as src/words.ts
// says every word; a refusal by the store or the compiler is the words the app already shows for one (store.ts call).
import { callStore, StoreRefused, type StoreAddress } from './store'
import { callOperation, StoreError, type Json, type Store } from '../../scripts/agent-tool/tools.ts'
import type { AppImage } from './image'
import { word } from './words'

/** The operations a gesture on the canvas runs (ARC-0005 point 3), and the toolbar's Undo of the person's last change. */
export const CANVAS_OPERATIONS = ['create', 'move', 'set_setting', 'delete', 'wire', 'order', 'bind', 'add_script', 'add_variable', 'add_rule',
  'add_step', 'undo'] as const
export type CanvasOperation = typeof CANVAS_OPERATIONS[number]

// The store as the operations reach it: a refusal is a StoreError holding the store's reason (a compiler report's JSON)
// and the words the app shows for it.
export function personStore(address: StoreAddress): Store {
  const through = async (name: string, args: Record<string, unknown>) => {
    try { return await callStore(address, name, args) }
    catch (error) { if (error instanceof StoreRefused) throw new StoreError(error.reason, error.message); throw error }
  }
  return { query: through, mutation: through }
}

/** One operation made by the person at this address, in their words (the image's text table for their locale, else the
 * shipped catalogue): its result as JSON text, or the reason it was refused (isError). */
export const runOperation = (address: StoreAddress, action: CanvasOperation, args: Json = {}, image?: AppImage, locale = 'en-GB') =>
  callOperation(personStore(address), { person: address.profile, words: (key, values) => word(image, locale, key, values) }, action, args)
