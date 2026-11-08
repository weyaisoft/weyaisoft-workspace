// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021
// trace: REQ-0029 IMP-0015
// Ticket 2745: Hide (a capsule's menu) and Restore (the Map, src/app-map.tsx) save the person's own placement.shown for
// one capsule, false and true. Both are refused with the same reasons, in this order: the store's (there is no store),
// the layout lock's (as Move is), and place-in.ts's moveReason when the capsule's placement.shown can't take a personal
// value (as Rename is for its name). A save is one change set through the store's write path, as Rename's is: it names
// the person's stored revision in the snapshot the app holds, then reads the store again so the shell draws what it
// keeps. A refused save reads nothing, so the shell (and the Map's rows) stay as they were and can show why.
// Ticket 2755: Hide is also refused, after the layout lock and before moveReason, for a capsule whose lifecycle.protected
// resolves true (the Map's tree and its two tabs), so the Map and its Restore buttons can't be lost. Restore never
// passes it: a protected capsule hidden by a value saved before protection can still be brought back.
// Ticket 2788: Hide asks first (src/hide-confirm.tsx) while the capsule's lifecycle.ask_before_remove resolves true; a
// capsule whose value resolves false, or whose type turns the setting off, hides at once. Hide's refusals come before
// the question, so a refused Hide never asks, and Restore never asks. "Don't ask again" saves the person's own
// lifecycle.ask_before_remove = false for that capsule in the same change set as its placement.shown.
// Hide is also refused, after Protected and before moveReason, for a capsule whose lifecycle.removable resolves false
// (cas.setting.not_removable); Restore never passes it. A capsule whose lifecycle.restorable resolves false still hides,
// but Hide's question says it can't come back (cas.hide.final) and the Map offers it no Restore (src/app-map.tsx).
// lifecycle.transient (goal 2): a transient capsule is removed for the person when it closes, and Hide is its close. Hide
// saves placement.shown = false as for any capsule and its question says it can't come back; hidden, the capsule and
// everything in it leave the Map and its zoom views (src/app-map.tsx), and the stored value keeps it gone on reload.
// Only a change to the person's value brings it back: History's Undo of the Hide, a reset from the command line, or a
// saved layout. Nothing is deleted from the store: the setting's help text doesn't ask for deletion, and those routes
// must be able to undo it. A protected capsule, or one whose lifecycle.removable resolves false, is never transient: the
// Map can always bring back the first, and Hide can't take the second.
import { resolvedSetting, type AppImage, type Capsule } from './image'
import { saveSettings } from './store'
import type { FoldStore } from './fold'

export const SHOWN = 'placement.shown'
export const ASK = 'lifecycle.ask_before_remove'
export const REMOVABLE = 'lifecycle.removable'
export const RESTORABLE = 'lifecycle.restorable'
export const TRANSIENT = 'lifecycle.transient'

export function asksBeforeHide(image: AppImage, capsule: Capsule): boolean {
  return resolvedSetting(image, capsule, ASK)?.value === true
}

// A capsule whose lifecycle.restorable resolves false, or a transient one, can be hidden but the Map won't bring it back.
// A protected capsule always can be (REQ-0029: the Map and its restore control stay reachable), whatever they say.
export function isFinal(image: AppImage, capsule: Capsule): boolean {
  return (resolvedSetting(image, capsule, RESTORABLE)?.value === false || isTransient(image, capsule))
    && resolvedSetting(image, capsule, 'lifecycle.protected')?.value !== true
}

// A capsule whose lifecycle.transient resolves true, that isn't protected and whose removable doesn't resolve false:
// hidden, it is gone for the person.
export function isTransient(image: AppImage, capsule: Capsule): boolean {
  return resolvedSetting(image, capsule, TRANSIENT)?.value === true
    && resolvedSetting(image, capsule, 'lifecycle.protected')?.value !== true
    && resolvedSetting(image, capsule, REMOVABLE)?.value !== false
}

// word reads the image's text table and throws for a key it lacks; refused is moveReason(image, capsule, locale, SHOWN);
// isProtected is the capsule's resolved lifecycle.protected and notRemovable its lifecycle.removable resolving false, both
// given by Hide only.
export function shownReason(word: (key: string) => string, store: FoldStore | undefined, locked: boolean | undefined,
  refused: string | undefined, isProtected = false, notRemovable = false): string | undefined {
  if (!store) return said(word, 'cas.setting.no_store', 'Read-only without a store')
  if (locked) return said(word, 'cas.layout.locked', 'The layout is locked')
  return lifecycleReason(word, isProtected, notRemovable) ?? refused
}
const said = (word: (key: string) => string, key: string, fallback: string) => { try { return word(key) } catch { return fallback } }
const lifecycleReason = (word: (key: string) => string, isProtected: boolean, notRemovable: boolean) =>
  isProtected ? said(word, 'cas.setting.protected', 'Protected')
    : notRemovable ? said(word, 'cas.setting.not_removable', "This capsule can't be removed") : undefined

// Hide's lifecycle refusals hold for anything else that would hide a capsule: a command (src/command.tsx), a saved layout
// (src/layouts.tsx), a History rollback and History's Undo (src/rollback.tsx). before and after are the image as drawn
// before and after the change. A capsule the change newly hides (its placement.shown resolves false after it and not before) is refused
// when it is protected or its lifecycle.removable resolves false, both read after the change, since removable can take
// the person's own value and a command may change it alongside. One capsule's refusal: its reason, or undefined.
export function capsuleHideRefusal(word: (key: string) => string, before: AppImage, after: AppImage, id: string): string | undefined {
  const capsule = Object.hasOwn(after.capsules, id) ? after.capsules[id] : undefined
  if (!capsule || resolvedSetting(after, capsule, SHOWN)?.value !== false) return undefined
  const was = Object.hasOwn(before.capsules, id) ? before.capsules[id] : undefined
  if (was && resolvedSetting(before, was, SHOWN)?.value === false) return undefined
  return lifecycleReason(word, resolvedSetting(after, capsule, 'lifecycle.protected')?.value === true,
    resolvedSetting(after, capsule, REMOVABLE)?.value === false)
}
// The first capsule's refusal in the whole image, as "<capsule id>: <reason>"; none, undefined.
export function hideRefusal(word: (key: string) => string, before: AppImage, after: AppImage): string | undefined {
  for (const id of Object.keys(after.capsules)) {
    const reason = capsuleHideRefusal(word, before, after, id)
    if (reason) return `${id}: ${reason}`
  }
  return undefined
}

// Saves shown as the person's own placement.shown for capsule id, and with dontAsk their own lifecycle.ask_before_remove
// = false beside it. It rejects with the reason when the store refuses the change set (and keeps nothing) or can't be
// read after it.
export async function saveShown(store: FoldStore, id: string, shown: boolean, dontAsk = false): Promise<void> {
  const revision = (setting: string) => store.values?.find(v => v.capsule === id && v.setting === setting
    && v.scope === 'personal' && v.person === store.address.profile)?.revision ?? null
  await saveSettings(store.address, store.revision, [{ capsule: id, setting: SHOWN, value: shown, replaces_revision: revision(SHOWN) },
    ...dontAsk ? [{ capsule: id, setting: ASK, value: false, replaces_revision: revision(ASK) }] : []],
    `${shown ? 'Restore' : 'Hide'} ${id}`)
  if (store.refresh && !await store.refresh()) throw Error('The store could not be read after saving.')
}
