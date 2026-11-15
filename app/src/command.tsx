// trace: BRN-0026 REQ-0047 ARC-0022 IMP-0026
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0048 REQ-0050
// Ticket 2785: the command renderer. It draws a labelled text field (the capsule's title is its label). Enter reads the
// store's image and values again, opens the runtime on that image and reads the text through its command call
// (crates/capsule-runtime/src/command.rs) with the values the profile resolves with; resolved steps are saved as one
// change set through the store (src/store.ts saveCommand), and the field clears and says Saved. A refusal, from the
// command or from the store, keeps the text and shows the reason and the valid choices under the field, and saves
// nothing. The frame keeps the text and what was said (useCommandLines), so the store refresh after a save, which redraws
// the capsules, keeps the Saved even where a line is drawn anew. Nothing is saved before Enter. Escape clears the text and what was said; with
// nothing to clear it does what it does elsewhere (the keymap's close). Without a store it says the store's reason.
// Goal 5 (REQ-0048): as the text changes, the frame reads it through the runtime on a session it keeps open on the
// compiled image (useCommandLines). The field suggests the valid next tokens under it, from the command's choices, as an
// ARIA combobox: the arrow keys move the active option, Tab or a click accepts it in place of the partial token, Enter
// always runs the command, and Escape closes the list before it clears the text. Text that reads to steps the store would
// take draws the shell with them as the person's own values, through the same withStoredValues stored values use
// (commandPreview), and the status under the field says it is a preview; anything else draws the world as saved.
// Hide's lifecycle refusals hold for a command too: one that would hide a protected capsule, or one whose
// lifecycle.removable resolves false, is refused with Hide's reason and draws no preview (src/shown.ts hideRefusal).
// Goal 25a (REQ-0048): the field reads its text with the capsule that had focus before it (the line's focus), so a
// first step may leave that capsule unnamed and its actions are suggested first. The capsule the text is on - the last
// one it names, as soon as its name is whole, else that focused one - is marked in the shell and scrolled into view while
// the field has focus, and the field says which it is ("On {capsule}"); keyboard focus stays in the field.
// Goal 25b (REQ-0048): the preview is the text read on the store's current values, so it follows each live update. Enter
// reads the text again on the store's latest image and values; when the world moved since the preview and the steps it
// reads to there differ from those previewed (or none were), nothing is saved: the shell reads the store again, so the
// preview shows the command on the latest world, and the field says so and asks for Enter again.
// Goal 25c (REQ-0048): a command may name effects (a core catalogue effect with a request lifetime, such as notify), on
// their own or with its steps. Nothing runs as it is typed: the status says Enter asks for approval of them. Enter saves
// the command through the store's apply_command, which keeps each effect as a request awaiting the profile's approval,
// tied to the revision the command made. Under the field the line lists the profile's requests, read from the store, so
// they outlast a restart: Approve settles one done and then runs it through the app's effect handlers (src/effect-
// handlers.tsx), as a machine run would; Deny settles it refused. One refused, expired or failed offers a rollback to
// before the revision its command made, through goal 24's rollback panel (src/rollback.tsx).
// BRN-0139 (issue 734): suggestions come most used first, ties in the parser's order. A use is a suggestion a saved command
// took, typed or accepted: each token of the text that the field would have suggested where it stands counts once more,
// in the command capsule's person-lifetime state field suggestion_uses, saved in the command's own change set, so the
// count is this person's, outlasts a reload and needs no setting. A capsule that doesn't declare the field counts nothing.
// BRN-0135 (core 24): a command may give a capsule orders, as its capability list allows: focus, hide, show, press,
// rename and move after, before, next to or into another capsule, chained with ":" and followed up as set and reset are
// (src/orders.ts turns them into what the menus write). Capsules are suggested by the title the shell shows, quoted when
// it is more than one word, and a partial quoted title is matched as typed. The preview is the text read again at each
// change: the setting steps its orders come to draw as saving them would (so a move shows the capsule in its new place
// and a hide takes it away), and deleting words takes their effect away with them; focus and press show as pending, and
// a refused order says why under the field and draws nothing. Enter saves the setting steps as one change set (History
// lists it and its Undo reverses it), then moves focus and presses, in the command's order; a command of only those saves
// nothing and says Done.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import core from '../../capsuleer-schemas/catalogue/core.json'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { ATTEMPTS, commandValues, fittedImage, loadEffectRequests, loadPersonState, loadStore, loadWorldRevision, moved, saveCommand,
  settleRequest, storedRows, withStoredValues,
  type CommandStep, type EffectRequest, type StoredValue } from './store'
import { loadRuntime, type CommandEffect, type CommandOn, type CommandReply, type Effect, type Runtime, type RuntimeSession,
  type StoredRow } from './runtime'
import { ROLLBACK_WORDS, RollbackPanel, type RollbackState } from './rollback'
import type { FoldStore } from './fold'
import { givenImage, object, text as imageText, type AppImage, type Fields } from './image'
import { hideRefusal } from './shown'
import { OrderRefused, resolveOrders, type AfterSave, type ParsedStep, type Resolved } from './orders'
import { capsuleLabel } from './rename'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href
// The runtime module is loaded once, on first use; a failed load is tried again on the next.
let loading: Promise<Runtime> | undefined
const runtime = () => loading ??= fetch(runtimeUrl).then(response => loadRuntime(response))
  .catch((error: Error) => { loading = undefined; throw error })

// The text keys of the field's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
const WORDS = {
  running: ['cas.command.running', 'Running the command…'], saved: ['cas.command.saved', 'Saved'],
  refused: ['cas.command.refused', 'Not saved. {reason}'], choices: ['cas.command.choices', 'Choices: {choices}'],
  preview: ['cas.command.preview', 'Preview: Enter saves, Escape clears'], suggestions: ['cas.command.suggestions', 'Suggestions'],
  on: ['cas.command.on', 'On {capsule}'],
  changed: ['cas.command.changed', 'Not saved: the app changed since the preview, which now shows the command on it. Press Enter again to save it.'],
  no_store: ['cas.setting.no_store', 'Read-only without a store'],
  then: ['cas.command.then', 'Preview: Enter saves, then {orders}. Escape clears'],
  only: ['cas.command.only', 'Enter {orders}. Escape clears'],
  focus: ['cas.command.focus', 'moves focus to {capsule}'], press: ['cas.command.press', 'presses {capsule}'],
  and: ['cas.command.and', '{first}, then {next}'],
  blocked: ['cas.command.blocked', 'Enter can\'t save this: {reason}'], done: ['cas.command.done', 'Done'],
  sofar: ['cas.command.sofar', 'Preview of the steps so far. Finish this one, then Enter saves'],
  pending: ['cas.command.pending', 'Enter saves and asks for your approval to run: {effects}'],
  asked: ['cas.command.asked', 'Saved. It waits for your approval below.'],
  requests: ['cas.command.requests', 'Effects you asked for'],
  approve: ['cas.command.request.approve', 'Approve'], deny: ['cas.command.request.deny', 'Deny'],
  cannot_run: ['cas.command.request.cannot_run', 'This app can\'t run effects here.'],
  unread: ['cas.command.request.unread', 'Your effect requests could not be read or settled: {reason}'],
} satisfies Record<string, [string, string]>
// What each state of an effect request says (goal 25c).
const STATE_WORDS = {
  awaiting: ['cas.command.request.awaiting', 'Waiting for your approval'], done: ['cas.command.request.done', 'Approved and run'],
  failed: ['cas.command.request.failed', 'Approved, but it couldn\'t run: {reason}'], refused: ['cas.command.request.refused', 'Denied'],
  expired: ['cas.command.request.expired', 'Expired before it was approved'],
} satisfies Record<EffectRequest['state'], [string, string]>
type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? values[name] : all)

// The stored values a profile's titles resolve with (src/store.ts).
export { storedRows }

// Reads command text, with the capsule that has focus, into the runtime's reply, or undefined while no runtime session
// is open.
export type CommandParse = (text: string, focus?: string) => CommandReply | undefined

// The suggestions for the text: the parser's choices for the token being typed, keeping those that start with it
// (case-insensitively), or for the next token when the text ends in a space or ":". from is where that token starts, so
// accepting a suggestion replaces the text from there. Only choices for that very token count: a refusal earlier in the
// text, or a partial token that runs on from a quote, suggests nothing, and nor does empty text.
const WORD = /[A-Za-z0-9._-]*$/, TOKEN = /"(?:[^"\\]|\\.)*"|[A-Za-z0-9._-]+|:/g
// The token being typed: quoted text still open (BRN-0135), else the word the text ends in.
function partialOf(text: string): string {
  let open: number | undefined
  for (let at = 0; at < text.length; at++) {
    if (open !== undefined && text[at] === '\\') at++
    else if (text[at] === '"') open = open === undefined ? at : undefined
  }
  return open !== undefined ? text.slice(open) : WORD.exec(text)![0]
}
// uses ranks them, most used first; ties keep the parser's order.
export interface Suggestions { items: string[]; from: number }
const noSuggestions: Suggestions = { items: [], from: 0 }
export function suggestions(text: string, parse: CommandParse | undefined, focus?: string, uses?: ReadonlyMap<string, number>): Suggestions {
  const partial = partialOf(text), from = text.length - partial.length, before = text.slice(0, from)
  if (!parse || !text.trim() || (from > 0 && before[from - 1] !== ' ' && before[from - 1] !== ':')) return noSuggestions
  const reply = parse(before, focus)
  if (!reply || !('refused' in reply) || reply.refused.at !== (before.match(TOKEN) ?? []).length) return noSuggestions
  // A quoted title is matched as typed with or without its opening quote (BRN-0135).
  const typed = partial.toLowerCase().replace(/^"/, '')
  const items = reply.refused.choices.filter(choice => choice.toLowerCase().replace(/^"/, '').startsWith(typed))
  return { items: uses?.size ? items.sort((a, b) => (uses.get(b) ?? 0) - (uses.get(a) ?? 0)) : items, from }
}

// BRN-0135: the reading the shell previews. Text the parser reads whole is its own; text refused at a token after a ":"
// (the step after it still being typed, or wrong) previews the steps before that ":", as long as they read, so each
// finished step shows as the next is typed and deleting words takes their effect away. Anything else previews nothing.
export function finished(text: string, parse: CommandParse, focus?: string): CommandReply | undefined {
  const reply = parse(text, focus)
  if (!reply || !('refused' in reply)) return reply
  const tokens = [...text.matchAll(TOKEN)].slice(0, reply.refused.at)
  const colon = [...tokens].reverse().find(token => token[0] === ':')
  if (!colon) return reply
  const before = parse(text.slice(0, colon.index), focus)
  return before && 'steps' in before ? before : reply
}

// BRN-0139: the state field that counts a person's suggestion uses, as packages/cas/frame/bar.bottom.command.json
// declares it: a list of { choice, uses } at most MAX_CHOICES long, each count at most MAX_USES.
export const USES_FIELD = 'suggestion_uses'
const MAX_CHOICES = 256, MAX_USES = 1_000_000
// The counts a stored suggestion_uses value holds; an entry that isn't a choice and a positive count is left out.
export function usesOf(value: unknown): Map<string, number> {
  const uses = new Map<string, number>()
  if (Array.isArray(value)) for (const entry of value)
    if (object(entry) && typeof entry.choice === 'string' && Number.isInteger(entry.uses) && (entry.uses as number) > 0)
      uses.set(entry.choice, entry.uses as number)
  return uses
}
// The suggestions the text used: each token that the field offered, or would have offered, where it stands, as the
// parser spells it, once per use.
export function usedChoices(text: string, parse: CommandParse | undefined, focus?: string): string[] {
  return [...text.matchAll(TOKEN)].flatMap(match => {
    const typed = match[0].toLowerCase()
    const choice = suggestions(text.slice(0, match.index + match[0].length), parse, focus).items.find(item => item.toLowerCase() === typed)
    return choice === undefined ? [] : [choice]
  })
}
// The counts with each use added, most used first, as the field keeps them. A choice used for the first time goes before
// those with as few uses, so when the list is full the one left out is the oldest of the least used.
export function counted(uses: ReadonlyMap<string, number>, used: readonly string[]): { choice: string; uses: number }[] {
  const next = new Map<string, number>()
  for (const choice of used) if (!uses.has(choice)) next.set(choice, 0)
  for (const [choice, count] of uses) next.set(choice, count)
  for (const choice of used) next.set(choice, Math.min(MAX_USES, next.get(choice)! + 1))
  return [...next].map(([choice, count]) => ({ choice, uses: count })).sort((a, b) => b.uses - a.uses).slice(0, MAX_CHOICES)
}
// Whether a capsule in the image declares the field as person-lifetime state, and the profile is a Token, so the store
// keeps it (src/store.ts saveState).
const PROFILE = /^[a-z][a-z0-9_-]{0,63}$/
const countsUses = (image: AppImage, capsule: string | undefined, profile: string) => {
  if (!PROFILE.test(profile)) return false
  const fields = capsule !== undefined && Object.hasOwn(image.capsules, capsule) ? (image.capsules[capsule].declaration as Fields).state_fields : undefined
  const field = object(fields) ? fields[USES_FIELD] : undefined
  return object(field) && field.lifetime === 'person'
}

// The image drawn while text reads to steps (goal 5): the compiled image with the stored values as saving the steps would
// leave them, through withStoredValues as the live store draws every saved value, so the preview is what Enter saves.
// Undefined when saving would be refused before anything is sent (store.ts commandPlan), so the world as saved is drawn.
// Steps Hide's lifecycle refusal stops never reach it: the command line gives them no preview (useCommandLines).
export function commandPreview(compiled: AppImage, values: readonly StoredValue[], steps: readonly CommandStep[], profile: string):
  AppImage | undefined {
  let after: StoredValue[]
  try { after = commandValues(steps, values, profile) } catch { return undefined }
  return withStoredValues(compiled, after, profile).image
}
// The image as the shell draws it with these stored values: withStoredValues, then fittedImage, which takes out a value
// that hasn't its setting's type and gives a guarding setting its guarding value instead (goal 6).
const drawn = (compiled: AppImage, values: readonly StoredValue[], profile: string) =>
  fittedImage(withStoredValues(compiled, [...values], profile).image).image
// Hide's lifecycle refusal for a command's steps (src/shown.ts hideRefusal), on the image as drawn before and after
// saving them; word gives its reason's words, and before the image as drawn now when the caller already has it. Throws
// as commandPlan does when saving would be refused before sending, before any image is made.
export function hiddenRefusal(compiled: AppImage, values: readonly StoredValue[], steps: readonly CommandStep[], profile: string,
  word: (key: string) => string = key => key, before?: AppImage): string | undefined {
  const after = commandValues(steps, values, profile)
  return hideRefusal(word, before ?? drawn(compiled, values, profile), drawn(compiled, after, profile))
}

export type CommandOutcome = { saved: true; asked?: string[]; after?: AfterSave[]; nothing?: boolean }
  | { refused: { reason: string; choices: string[] } } | { changed: true }
// Runs one command against the store's current image and values: read, resolved by the runtime, then saved as one
// change set, after which the shell reads the store again. A refusal at any step saves nothing. focus is the capsule
// that had focus (goal 25a); one the store's image no longer has is left out, so the command names its capsule.
// seen is what the person saw at store.revision (goal 25b): the steps previewed, or null when the text previewed none.
// Given it, a world that moved since and reads the text to other steps saves nothing: the store is read again and the
// outcome is changed, so the person sees the new preview and presses Enter again.
// Effects the command names (goal 25c) are saved with it as requests awaiting approval; asked names them.
// capsule is the command line's (BRN-0139): when it declares suggestion_uses, the suggestions the text used count once
// more in the same change set, from the profile's row as the store holds it now. Unread, or for a profile the store keeps
// no state for, nothing is counted, so a count never stops a command.
// The change set names the world revision read before the values (issue 746), not the image's, which the store emits in a
// later job and so can lag a change set saved just before, such as the one opening the bottom bar keeps. Values read after
// it are at it or newer, so the store refuses the set rather than saving over a newer value. A set refused because the
// world or a row it replaces moved is made again from a fresh read and sent again (decision save-conflicts), at most
// ATTEMPTS times; then the refusal shows.
export async function runCommand(text: string, store: FoldStore, locale: string, open: () => Promise<Runtime> = runtime,
  focus?: string, seen?: readonly ParsedStep[] | null, capsule?: string): Promise<CommandOutcome> {
  for (let attempt = 1; ; attempt++) {
    const base = (await loadWorldRevision(store.address)).world
    try { return await commandAt(base, text, store, locale, open, focus, seen, capsule) } catch (error) {
      if (attempt === ATTEMPTS || !moved(error)) throw error
    }
  }
}
async function commandAt(base: number, text: string, store: FoldStore, locale: string, open: () => Promise<Runtime>,
  focus?: string, seen?: readonly ParsedStep[] | null, capsule?: string): Promise<CommandOutcome> {
  const [current, held] = await Promise.all([loadStore(store.address),
    capsule === undefined ? undefined : loadPersonState(store.address).catch(() => undefined)])
  const session = (await open()).open(givenImage(current.image), locale)
  const on = focus !== undefined && Object.hasOwn(current.image.capsules, focus) ? focus : undefined
  const rows = storedRows(current.values, store.address.profile, locale)
  let reply: CommandReply, used: string[] = []
  try {
    reply = session.command(text, rows, on)
    if (!('refused' in reply) && held && countsUses(current.image, capsule, store.address.profile))
      used = usedChoices(text, (typed, at) => session.command(typed, rows, at), on)
  } finally { session.close() }
  if ('refused' in reply) return { refused: { reason: reply.refused.reason, choices: reply.refused.choices } }
  // BRN-0135: its orders as the menus' writes, read on the latest world; one refused saves nothing.
  let resolved: Resolved
  try { resolved = resolveOrders(current.image, current.values, store.address.profile, reply.steps as ParsedStep[], locale) }
  catch (error) { if (error instanceof OrderRefused) return { refused: { reason: error.message, choices: [] } }; throw error }
  const steps = resolved.steps
  // A command can't hide what Hide can't (src/shown.ts hideRefusal), as the image would draw before and after it.
  const hidden = steps.length ? hiddenRefusal(current.image, current.values, steps, store.address.profile,
    key => imageText(current.image, locale, key)) : undefined
  if (hidden) return { refused: { reason: hidden, choices: [] } }
  if (seen !== undefined && base !== store.revision && JSON.stringify(seen) !== JSON.stringify(reply.steps)) {
    await store.refresh?.().catch(() => undefined)
    return { changed: true }
  }
  const effects = reply.effects ?? [], after = resolved.after.length ? { after: resolved.after } : {}
  // Only focus and press: nothing to save, so no change set (History lists none) and no use counted.
  if (!steps.length && !effects.length) return { saved: true, nothing: true, ...after }
  const row = held?.find(r => r.capsule === capsule && r.field === USES_FIELD)
  const state = used.length ? [{ capsule: capsule!, field: USES_FIELD, value: counted(usesOf(row?.value), used),
    replaces_revision: row?.revision ?? null }] : []
  await saveCommand(store.address, base, text, steps, current.values, undefined, effects, state)
  await store.refresh?.().catch(() => undefined)
  return effects.length ? { saved: true, asked: effects.map(e => e.effect), ...after } : { saved: true, ...after }
}

// Goal 25c: how long after it ended a request stays listed - its effect's request lifetime, as long as one can wait.
const LISTED_MS = Math.max(...core.effects.map(e => ('request_lifetime_ms' in e ? e.request_lifetime_ms : 0) as number))
// A request's effect as the app's effect handlers take it (src/effect-handlers.tsx): the catalogue effect, its ports known.
export function requestedEffect(request: EffectRequest): Effect | undefined {
  const effect = core.effects.find(e => e.id === request.effect)
  return effect && { step: 'command', action: effect.id, handler: effect.handler, moves_money: effect.moves_money,
    needs_approval: effect.needs_approval, compensation_of: null,
    ports: Object.fromEntries(Object.entries(request.ports).map(([port, value]) => [port, { state: 'known', value }])) }
}
// BRN-0135: a command's focus, carried out by the navigate handler as open_capsule is (src/effect-handlers.tsx).
export function focusEffect(capsule: string): Effect | undefined {
  const effect = core.effects.find(e => e.id === 'open_capsule')
  return effect && { step: 'command', action: effect.id, handler: effect.handler, moves_money: effect.moves_money,
    needs_approval: false, compensation_of: null, ports: { capsule: { state: 'known', value: capsule } } }
}
// An effect as the command names it: its id, then each port by name and its value, quoted where it isn't one token.
// A run's file save (goal 28e) carries a file handle, named by its file name.
const named = ({ effect, ports }: { effect: string; ports: Record<string, unknown> }) =>
  [effect, ...Object.entries(ports).map(([port, given]) => {
    const value = typeof given === 'string' ? given : typeof (given as { name?: unknown })?.name === 'string' ? (given as { name: string }).name : JSON.stringify(given)
    return `${port} ${/^[A-Za-z0-9._-]+$/.test(value) ? value : JSON.stringify(value)}`
  })].join(' ')

type Said = { kind: 'running' } | { kind: 'saved'; asked?: boolean; nothing?: boolean } | { kind: 'changed' }
  | { kind: 'refused'; reason: string; choices: string[] }
// An edit of the text clears what Enter said about the text before it, Saved or a refusal, but not a command still running.
const cleared = (shown: Said | undefined): Partial<Line> => shown && shown.kind !== 'running' ? { shown: undefined } : {}
// A line's text, what it said, its active suggestion (-1 for none), whether Escape closed its suggestions, where the
// caret was, so a field drawn anew (one a preview moves, say) keeps its place, and the capsule that had focus before the
// field (goal 25a).
interface Line { text: string; shown?: Said; active?: number; closed?: boolean; caret?: number; focus?: string }
const blank: Line = { text: '' }
// Each command line's text and what it said, by its capsule, and the lines running a command. The frame keeps them
// (src/App.tsx), as it keeps setting fields' drafts: a store refresh, such as the one after a save, redraws every
// capsule, and the line keeps its Saved even where it is drawn anew. Given the compiled image and the store, the frame also reads each line's text
// (parse), and preview is the steps of every line whose text reads to steps, which the frame draws (commandPreview).
// focused(section) is the capsule that last had keyboard focus outside the line's section and every capsule holding it
// (goal 25a), which the line's field takes as its focus when it gets focus.
// Goal 25c: requests is the profile's effect requests, read once a line is drawn (watch) and again at each store revision,
// at the next expiry, and after reread; hand runs an approved one; rollback is the state of the rollback panel a request
// offers.
export interface CommandLines {
  line(capsule: string): Line; set(capsule: string, line: Partial<Line>): void; running: Set<string>
  parse?: CommandParse; preview?: CommandStep[]; focused(section: Element): string | undefined
  // BRN-0135: a reading's orders as the setting steps and after-save actions they come to, or why they are refused.
  resolve?(steps: readonly ParsedStep[]): Resolved | { refused: string }
  // Presses a capsule in the live session, as a click on it would (src/bar-runtime.ts press); false when nothing ran.
  press?(capsule: string): boolean
  requests?: { list: EffectRequest[]; error?: string }; watch?(): void; reread?(error?: string): void
  hand?(effects: Effect[], capsule: string, files?: Record<string, string>, request?: number): void
  rollback?: RollbackState; setRollback?(patch: (state: RollbackState) => Partial<RollbackState>): void
}
// A runtime session on the compiled image, kept open while it is the image; a new image's session replaces it once open.
function useCommandSession(compiled: AppImage | undefined, locale: string): RuntimeSession | undefined {
  const [session, setSession] = useState<RuntimeSession>()
  const open = useRef<RuntimeSession | undefined>(undefined)
  useEffect(() => () => { open.current?.close(); open.current = undefined }, [])
  useEffect(() => {
    if (!compiled) return
    let cancelled = false
    void runtime().then(module => {
      if (cancelled) return
      const opened = module.open(givenImage(compiled), locale), previous = open.current
      open.current = opened; setSession(opened); previous?.close()
    }).catch(() => undefined) // Without a session nothing is suggested or previewed; Enter says why it can't run.
    return () => { cancelled = true }
  }, [compiled, locale])
  return session
}
export function useCommandLines(compiled?: AppImage, store?: FoldStore, locale = 'en-GB',
  hand?: (effects: Effect[], capsule: string, files?: Record<string, string>, request?: number) => void,
  press?: (capsule: string) => boolean): CommandLines {
  const [lines, setLines] = useState<ReadonlyMap<string, Line>>(new Map())
  const [requests, setRequests] = useState<{ list: EffectRequest[]; error?: string }>({ list: [] })
  const [watched, setWatched] = useState(false)
  const [reads, setReads] = useState<{ n: number; error?: string }>({ n: 0 })
  const [rollback, setRollbackState] = useState<RollbackState>({ off: new Set() })
  const where = store && JSON.stringify([store.address.store, store.address.db, store.address.profile])
  useEffect(() => {
    if (!watched || !store) return
    let live = true
    loadEffectRequests(store.address, Math.max(0, Date.now() - LISTED_MS))
      .then(list => { if (live) setRequests({ list, ...reads.error ? { error: reads.error } : {} }) },
        (error: Error) => { if (live) setRequests(previous => ({ list: previous.list, error: error.message })) })
    return () => { live = false }
  }, [watched, where, store?.revision, reads])
  // An awaiting request expires in the store at its expiry; it is read again then, so it shows as expired. The store's
  // clock decides, so a page whose clock runs ahead reads again at most once a second until the store agrees.
  useEffect(() => {
    const next = Math.min(...requests.list.filter(r => r.state === 'awaiting').map(r => r.expires_ms))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setReads(previous => ({ n: previous.n + 1 })), Math.max(1000, next - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [requests])
  const running = useRef(new Set<string>()).current
  // The frame follows focus from the start, since a line is often drawn only once its bar opens, after the capsule the
  // person was in had focus: each capsule focus has had in, the latest last, once each. A line's field takes the latest
  // that is drawn outside its section and outside every capsule holding it (its bar, which the keyboard passes through
  // on the way to the field, and which held no line yet while it was closed).
  const visited = useRef<string[]>([]).current
  useEffect(() => {
    const follow = (event: FocusEvent) => {
      const id = event.target instanceof Element ? event.target.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') : undefined
      if (!id) return
      const at = visited.indexOf(id)
      if (at >= 0) visited.splice(at, 1)
      visited.push(id)
    }
    document.addEventListener('focusin', follow)
    return () => document.removeEventListener('focusin', follow)
  }, [])
  const focused = (section: Element) => {
    const drawn = new Map([...document.querySelectorAll('[data-capsule-id]')].map(e => [e.getAttribute('data-capsule-id'), e]))
    for (let at = visited.length - 1; at >= 0; at--) {
      const element = drawn.get(visited[at])
      if (element && !element.contains(section) && !section.contains(element)) return visited[at]
    }
    return undefined
  }
  // The session opens once a line has text or a focus (goal 25a), so a shell nobody uses the command line in opens none.
  // Nothing can be saved without a store, so without one nothing is read or previewed.
  const used = useRef(false)
  if (!used.current && [...lines.values()].some(line => line.text !== '' || line.focus !== undefined)) used.current = true
  const session = useCommandSession(store && used.current ? compiled : undefined, locale)
  const values = store?.values, profile = store?.address.profile
  const rows = useMemo(() => values && profile ? storedRows(values, profile, locale) : [], [values, profile, locale])
  // A focus the compiled image hasn't (a capsule since removed) is left out rather than refused, so typing goes on.
  const parse = useMemo<CommandParse | undefined>(() => session && ((text, focus) => {
    const on = focus !== undefined && compiled && Object.hasOwn(compiled.capsules, focus) ? focus : undefined
    try { return session.command(text, rows, on) } catch { return undefined } // A session closed under it reads nothing.
  }), [session, rows, compiled])
  // BRN-0135: orders read on the store's values as they are now, as Enter reads them on the latest.
  const resolve = useMemo(() => compiled && values && profile ? (steps: readonly ParsedStep[]) => {
    try { return resolveOrders(compiled, values, profile, steps, locale) }
    catch (error) { return { refused: (error as Error).message } }
  } : undefined, [compiled, values, profile, locale])
  // Steps saving would refuse before sending anything (store.ts commandPlan, an order refused, or Hide's lifecycle
  // refusal) preview nothing, as Enter would change nothing.
  const read = useMemo(() => {
    if (!parse || !values || !profile || !resolve) return []
    const read = [...lines.values()].flatMap(line => {
      const reply = line.text.trim() ? finished(line.text, parse, line.focus) : undefined
      const resolved = reply && 'steps' in reply ? resolve(reply.steps as ParsedStep[]) : undefined
      return resolved && 'steps' in resolved ? resolved.steps : []
    })
    try { commandValues(read, values, profile); return read } catch { return [] }
  }, [lines, parse, values, profile, resolve])
  // The same steps keep the same preview, so a keystroke that doesn't change them neither checks Hide's refusal again nor
  // draws the shell anew; the image as drawn now is made once per store read, not per keystroke.
  const key = JSON.stringify(read)
  const before = useMemo(() => compiled && values && profile ? drawn(compiled, values, profile) : undefined, [compiled, values, profile])
  const preview = useMemo(() => read.length && !(compiled && before && hiddenRefusal(compiled, values!, read, profile!, undefined, before))
    ? read : undefined, [key, before])
  return useMemo(() => ({ running, parse, preview, focused, resolve, press, line: capsule => lines.get(capsule) ?? blank,
    set: (capsule, line) => setLines(previous => new Map(previous).set(capsule, { ...previous.get(capsule) ?? blank, ...line })),
    requests, watch: () => setWatched(true), reread: error => setReads(previous => ({ n: previous.n + 1, error })), hand,
    rollback, setRollback: patch => setRollbackState(previous => ({ ...previous, ...patch(previous) })) }),
  [lines, running, parse, preview, requests, hand, rollback, resolve, press])
}
export const CommandLineContext = createContext<CommandLines | undefined>(undefined)

export function CommandLine({ view, locale = new URLSearchParams(window.location.search).get('locale') ?? 'en-GB' }:
  { view: RendererView; locale?: string }) {
  const store = useContext(SettingEditContext).store
  const id = useId(), field = useRef<HTMLInputElement>(null)
  // Drawn outside a frame, the line keeps its own.
  const own = useCommandLines(), lines = useContext(CommandLineContext) ?? own
  const capsule = view.part('value')['data-part-of'], { text, shown, active = -1, closed, caret, focus } = lines.line(capsule)
  const setShown = (said?: Said) => lines.set(capsule, { shown: said })
  // BRN-0139: this person's suggestion uses, from the command capsule's stored row, rank the suggestions.
  const uses = useMemo(() => usesOf(store?.rows.find(r => r.capsule === capsule && r.field === USES_FIELD)?.value), [store?.rows, capsule])
  const offered = useMemo(() => suggestions(text, lines.parse, focus, uses), [text, lines.parse, focus, uses])
  // A list that only repeats the word already typed in full offers nothing (BRN-0135 live walk).
  const echo = offered.items.length === 1 && offered.items[0].toLowerCase() === text.slice(offered.from).toLowerCase()
  const open = !closed && offered.items.length > 0 && !echo
  const reading = useMemo(() => text.trim() || focus !== undefined ? lines.parse?.(text, focus) : undefined, [text, lines.parse, focus])
  const reply = text.trim() ? reading : undefined
  // BRN-0135: while a step is still being typed, the steps before it are what the shell previews.
  const drawnReply = useMemo(() => reply && 'refused' in reply && lines.parse ? finished(text, lines.parse, focus) : reply,
    [reply, text, lines.parse, focus])
  const sofar = !!reply && 'refused' in reply && !!drawnReply && 'steps' in drawnReply
  // What the text's orders come to, or why they can't be saved.
  const resolved = useMemo(() => drawnReply && 'steps' in drawnReply ? lines.resolve?.(drawnReply.steps as ParsedStep[]) : undefined,
    [drawnReply, lines.resolve])
  const blocked = resolved && 'refused' in resolved ? resolved.refused : undefined
  const after = !sofar && resolved && 'after' in resolved ? resolved.after : []
  const previewing = !!lines.preview && !!resolved && 'steps' in resolved && resolved.steps.length > 0
  const effects = reply && 'steps' in reply ? reply.effects ?? [] : []
  const on: CommandOn | undefined = reading?.on
  const [inField, setInField] = useState(false)
  // A capsule as the status names it: its title in the world as drawn, else its id.
  const titleOf = (capsule: string) => { try { return view.world ? capsuleLabel(view.world.image, view.world.locale, capsule) : capsule } catch { return capsule } }
  // What Enter compares the latest world with: the steps the text previews now, or null. Before the line can read text
  // (its session opens once the person types) it showed nothing to compare, so Enter saves what the text reads to
  // (issue 746: a command entered at once after opening the bottom bar, whose own save moved the world).
  const seen = !lines.parse ? undefined : reply && 'steps' in reply ? reply.steps : null
  const latest = useRef({ text, shown, store, open, active, offered, focus, seen })
  latest.current = { text, shown, store, open, active, offered, focus, seen }
  // A field drawn anew where the person was typing keeps the caret where it was.
  useLayoutEffect(() => { if (caret !== undefined) field.current?.setSelectionRange(caret, caret) }, [])
  // Escape closes the suggestions, then clears the text and what was said; with nothing to close or clear it is left to
  // the frame and the keymap.
  const clear = () => {
    if (lines.running.has(capsule)) return false
    if (latest.current.open) { lines.set(capsule, { closed: true, active: -1 }); return true }
    if (!latest.current.text && !latest.current.shown) return false
    lines.set(capsule, { text: '', shown: undefined, active: -1, closed: false, caret: 0 })
    return true
  }
  // A suggestion replaces the token being typed, followed by a space.
  const accept = (choice: string) => {
    const { text: now, offered: { from } } = latest.current, next = `${now.slice(0, from)}${choice} `
    lines.set(capsule, { text: next, active: -1, closed: false, caret: next.length,
      ...cleared(latest.current.shown) })
  }
  useEffect(() => {
    const input = field.current, section = input?.closest('[data-capsule-id]')
    if (!input || !section) return
    // The keymap's close action (keys.ts raises it for the Escape it takes) clears instead of closing the bar around it.
    const dispatched = (event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close' && section.contains(document.activeElement) && clear()) event.stopPropagation()
    }
    // Escape no keymap took reaches the field before the bar's own Escape.
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && clear()) event.preventDefault() }
    // The suggestions' keys come before the keymap's (keys.ts listens on the document, and moves focus on Tab): the arrows
    // move the active option, opening the list if Escape closed it, and Tab accepts the active one.
    const choose = (event: globalThis.KeyboardEvent) => {
      if (event.target !== input || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const { open, active, offered } = latest.current, count = offered.items.length
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
        event.preventDefault()
        const down = event.key === 'ArrowDown', from = open ? active : -1
        lines.set(capsule, { closed: false, active: from < 0 ? (down ? 0 : count - 1) : (from + (down ? 1 : count - 1)) % count })
      } else if (event.key === 'Tab' && open && active >= 0 && active < count) {
        event.preventDefault(); accept(offered.items[active])
      }
    }
    section.addEventListener('capsule-dispatch', dispatched)
    input.addEventListener('keydown', key)
    window.addEventListener('keydown', choose, true)
    return () => {
      section.removeEventListener('capsule-dispatch', dispatched); input.removeEventListener('keydown', key)
      window.removeEventListener('keydown', choose, true)
    }
  }, [])
  // While the field has focus, the capsule the text is on is marked in the shell and kept in view; a capsule drawn anew
  // (a preview redraws the shell) is marked again.
  const marked = useRef<Element | undefined>(undefined)
  useEffect(() => {
    const id = inField ? on?.capsule : undefined
    const element = id === undefined ? undefined
      : [...document.querySelectorAll('[data-capsule-id]')].find(found => found.getAttribute('data-capsule-id') === id)
    if (element === marked.current) return
    marked.current?.removeAttribute('data-command-on')
    marked.current = element
    if (element) { element.setAttribute('data-command-on', ''); element.scrollIntoView?.({ block: 'nearest' }) }
  })
  useEffect(() => () => { marked.current?.removeAttribute('data-command-on') }, [])
  // The active option stays in view as the arrows move it through a list that scrolls.
  useLayoutEffect(() => {
    if (open && active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active, id])
  const run = async () => {
    const command = latest.current.text.trim(), now = latest.current.store
    if (lines.running.has(capsule) || !command) return
    if (!now) { setShown({ kind: 'refused', reason: said(view.word, WORDS.no_store), choices: [] }); return }
    lines.running.add(capsule); setShown({ kind: 'running' })
    try {
      const outcome = await runCommand(command, now, locale, undefined, latest.current.focus, latest.current.seen, capsule)
      if ('refused' in outcome) setShown({ kind: 'refused', ...outcome.refused })
      else if ('changed' in outcome) setShown({ kind: 'changed' })
      else {
        lines.set(capsule, { text: '', shown: { kind: 'saved', asked: !!outcome.asked, nothing: outcome.nothing }, active: -1, closed: false, caret: 0 })
        if (outcome.asked) lines.reread?.()
        // BRN-0135: then each focus and press, in the command's order, in the live session.
        for (const { action, capsule: on } of outcome.after ?? []) {
          if (action === 'press') lines.press?.(on)
          else { const effect = focusEffect(on); if (effect) lines.hand?.([effect], capsule) }
        }
      }
    } catch (error) { setShown({ kind: 'refused', reason: (error as Error).message, choices: [] }) }
    finally { lines.running.delete(capsule) }
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault(); void run()
  }
  const refused = shown?.kind === 'refused' ? shown : undefined
  // What the status under the field says: the command running, why it can't be saved, the preview while the text draws
  // one (with what Enter then does), or Saved.
  const orders = after.map(({ action, capsule: on }) => fill(said(view.word, WORDS[action]), { capsule: titleOf(on) }))
    .reduce<string | undefined>((first, next) => first === undefined ? next : fill(said(view.word, WORDS.and), { first, next }), undefined)
  const status = shown?.kind === 'running' ? WORDS.running : shown?.kind === 'changed' ? WORDS.changed
    : blocked ? WORDS.blocked : sofar && previewing ? WORDS.sofar
    : effects.length ? WORDS.pending : orders ? previewing ? WORDS.then : WORDS.only : previewing ? WORDS.preview
    : shown?.kind === 'saved' ? shown.asked ? WORDS.asked : shown.nothing ? WORDS.done : WORDS.saved : undefined
  // Goal 25c: the profile's requests, read once the line is drawn; settling one reads them again.
  useEffect(() => { lines.watch?.() }, [])
  const listed = lines.requests?.list ?? [], problem = lines.requests?.error
  const [settling, setSettling] = useState<number>()
  // The request whose Approve or Deny had focus, which keeps it once the request reads settled: on its rollback offer,
  // else on its row, since the buttons it was on are gone.
  const [refocus, setRefocus] = useState<{ id: number; failed?: boolean }>()
  const settle = async (request: EffectRequest, state: 'done' | 'failed' | 'refused', reason = '') => {
    if (!store) return false
    setSettling(request.id)
    try { await settleRequest(store.address, request.id, state, reason); lines.reread?.(); return true }
    catch (error) { lines.reread?.((error as Error).message); return false }
    finally { setSettling(undefined) }
  }
  useEffect(() => {
    const request = refocus && listed.find(r => r.id === refocus.id)
    if (!refocus || (request && request.state === 'awaiting' && !refocus.failed)) return
    const row = document.getElementById(`${id}-request-${refocus.id}`)
    ;(row?.querySelector<HTMLElement>('.command-request-rollback') ?? row)?.focus()
    setRefocus(undefined)
  }, [listed, refocus])
  // Approve settles the request done, so the store holds that it was approved before anything runs, then runs it; the
  // effect may move focus (open_capsule), so focus is left to it.
  const approve = async (request: EffectRequest) => {
    const effect = requestedEffect(request)
    if (!effect || !lines.hand) {
      setRefocus({ id: request.id })
      if (!await settle(request, 'failed', said(view.word, WORDS.cannot_run))) setRefocus({ id: request.id, failed: true })
      return
    }
    // A file save (goal 28e) goes to the files handler unsettled: it settles the request done, then moves focus to its own
    // Choose where to save, whose press opens the save picker and writes the content the request names.
    if (effect.handler === 'files') { lines.hand([effect], capsule, undefined, request.id); return }
    if (await settle(request, 'done')) lines.hand([effect], capsule)
    else setRefocus({ id: request.id, failed: true })
  }
  const deny = async (request: EffectRequest) => {
    setRefocus({ id: request.id })
    if (!await settle(request, 'refused')) setRefocus({ id: request.id, failed: true })
  }
  // The rollback panel open, by the request that offered it: one command's requests share a revision.
  const rolling = lines.rollback, open_ = rolling?.open
  const toggleRollback = (request: number) => lines.setRollback?.(state => state.open === request
    ? { open: undefined, refusal: undefined } : { open: request, off: new Set(), refusal: undefined, asOf: undefined, plan: undefined,
      seen: undefined, fresh: undefined })
  const closeRollback = (request: number) => {
    lines.setRollback?.(() => ({ open: undefined }))
    document.getElementById(`${id}-request-${request}`)?.querySelector<HTMLElement>('.command-request-rollback')?.focus()
  }
  const described = [on && `${id}-on`, status && `${id}-said`, refused && `${id}-refusal`].filter(Boolean).join(' ')
  // A hidden title (appearance.show_title false) still names the field.
  const titled = view.readSetting('appearance.show_title') !== false
  return <div className="command-line">
    <label htmlFor={`${id}-text`} hidden={!titled} {...view.part('label')}>{view.title}</label>
    <input ref={field} id={`${id}-text`} type="text" value={text} data-focus-stop="" autoComplete="off" spellCheck={false}
      role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-suggestions`}
      aria-activedescendant={open && active >= 0 ? `${id}-option-${active}` : undefined}
      aria-label={titled ? undefined : view.title}
      aria-describedby={described || undefined} aria-invalid={refused ? true : undefined} aria-busy={shown?.kind === 'running'}
      onChange={event => lines.set(capsule, { text: event.target.value, active: -1, closed: false,
        caret: event.target.selectionStart ?? undefined, ...cleared(shown) })}
      onKeyDown={keyDown}
      onFocus={() => {
        setInField(true)
        const section = field.current?.closest('[data-capsule-id]'), before = section ? lines.focused(section) : undefined
        if (before !== undefined && before !== focus) lines.set(capsule, { focus: before })
      }}
      onBlur={() => setInField(false)}
      {...view.part('value')} />
    <ul id={`${id}-suggestions`} className="command-suggestions" role="listbox" aria-label={said(view.word, WORDS.suggestions)} hidden={!open}>
      {open && offered.items.map((item, index) => <li key={item} id={`${id}-option-${index}`} role="option" aria-selected={index === active}
        // A click keeps focus in the field.
        onMouseDown={event => event.preventDefault()} onClick={() => accept(item)}>{item}</li>)}
    </ul>
    {on && <p id={`${id}-on`} className="command-on">{fill(said(view.word, WORDS.on), { capsule: on.title })}</p>}
    {status && <p id={`${id}-said`} className="command-said" role="status" data-blocked={status === WORDS.blocked || undefined}>
      {fill(said(view.word, status), { effects: effects.map(e => e.effect).join(', '), orders: orders ?? '', reason: blocked ?? '' })}</p>}
    {refused && <div id={`${id}-refusal`} className="command-refusal" role="alert" {...view.part('refusal')}>
      <p>{fill(said(view.word, WORDS.refused), { reason: refused.reason })}</p>
      {refused.choices.length > 0 && <p className="command-choices">{fill(said(view.word, WORDS.choices), { choices: refused.choices.join(', ') })}</p>}
    </div>}
    {(listed.length > 0 || problem) && <div className="command-requests">
      <p id={`${id}-requests`} className="command-requests-title">{said(view.word, WORDS.requests)}</p>
      {problem && <p className="command-refusal" role="alert">{fill(said(view.word, WORDS.unread), { reason: problem })}</p>}
      <ul aria-labelledby={`${id}-requests`}>
        {listed.map(request => {
          const before = request.revision - 1
          const panel = `${id}-request-${request.id}-rollback`, opened = open_ === request.id
          return <li key={request.id} id={`${id}-request-${request.id}`} tabIndex={-1} className="command-request" data-request-state={request.state}>
            <span className="command-request-effect">{named(request)}</span>{' '}
            <span className="command-request-state">{fill(said(view.word, STATE_WORDS[request.state]), { reason: request.reason })}</span>
            {request.state === 'awaiting' && <>{' '}
              <button type="button" className="reset-link" data-focus-stop="" disabled={settling === request.id}
                onClick={() => void approve(request)}>{said(view.word, WORDS.approve)}</button>{' '}
              <button type="button" className="reset-link" data-focus-stop="" disabled={settling === request.id}
                onClick={() => void deny(request)}>{said(view.word, WORDS.deny)}</button>
            </>}
            {request.state !== 'awaiting' && request.state !== 'done' && request.revision > 0 && store && view.world && <>{' '}
              <button type="button" className="reset-link command-request-rollback" data-focus-stop=""
                aria-expanded={opened} aria-controls={opened ? panel : undefined}
                onClick={() => toggleRollback(request.id)}>{fill(said(view.word, ROLLBACK_WORDS.before), { revision: String(request.revision) })}</button>
              {opened && rolling && <RollbackPanel revision={before} id={panel} store={store}
                world={view.world} word={view.word} state={rolling} set={patch => lines.setRollback?.(patch)}
                close={() => closeRollback(request.id)} saved={() => closeRollback(request.id)} />}
            </>}
          </li>
        })}
      </ul>
    </div>}
  </div>
}
