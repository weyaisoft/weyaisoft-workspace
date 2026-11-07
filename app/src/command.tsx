// trace: BRN-0026 REQ-0047 ARC-0022 IMP-0026
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0048 REQ-0050
// Ticket 2785: the command renderer. It draws a labelled text field (the capsule's title is its label). Enter reads the
// store's image and values again, opens the runtime on that image and reads the text through its command call
// (crates/capsule-runtime/src/command.rs) with the values the profile resolves with; resolved steps are saved as one
// change set through the store (src/store.ts saveCommand), and the field clears and says Saved. A refusal, from the
// command or from the store, keeps the text and shows the reason and the valid choices under the field, and saves
// nothing. The frame keeps the text and what was said (useCommandLines), so the store refresh after a save, which draws
// the capsules anew, keeps the Saved. Nothing is read or saved before Enter. Escape clears the text and what was said;
// with nothing to clear it does what it does elsewhere (the keymap's close). Without a store it says the store's reason.
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { loadStore, saveCommand, type StoredValue } from './store'
import { loadRuntime, type CommandReply, type Runtime, type StoredRow } from './runtime'
import type { FoldStore } from './fold'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href
// The runtime module is loaded once, on the first Enter; a failed load is tried again on the next.
let loading: Promise<Runtime> | undefined
const runtime = () => loading ??= fetch(runtimeUrl).then(response => loadRuntime(response))
  .catch((error: Error) => { loading = undefined; throw error })

// The text keys of the field's words (packages/cas/frame/text.en-GB.json), and the English an image without them shows.
const WORDS = {
  running: ['cas.command.running', 'Running the command…'], saved: ['cas.command.saved', 'Saved'],
  refused: ['cas.command.refused', 'Not saved. {reason}'], choices: ['cas.command.choices', 'Choices: {choices}'],
  no_store: ['cas.setting.no_store', 'Read-only without a store'],
} satisfies Record<string, [string, string]>
type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? values[name] : all)

// The stored values a profile's titles resolve with, as [store, capsule, setting, value] rows: every shared and system
// value, the locale's, enabled overrides and the profile's own personal values, as the image's layers take them.
export const storedRows = (values: readonly StoredValue[], profile: string, locale: string): StoredRow[] => values.flatMap(v =>
  (v.scope === 'personal' && v.person !== profile) || (v.scope === 'override' && v.enabled !== true) ||
  (v.scope === 'locale' && v.locale !== locale) ? [] : [[v.scope, v.capsule, v.setting, v.value] as StoredRow])

export type CommandOutcome = { saved: true } | { refused: { reason: string; choices: string[] } }
// Runs one command against the store's current image and values: read, resolved by the runtime, then saved as one
// change set, after which the shell reads the store again. A refusal at any step saves nothing.
export async function runCommand(text: string, store: FoldStore, locale: string, open: () => Promise<Runtime> = runtime):
  Promise<CommandOutcome> {
  const current = await loadStore(store.address)
  const session = (await open()).open(current.image, locale)
  let reply: CommandReply
  try { reply = session.command(text, storedRows(current.values, store.address.profile, locale)) } finally { session.close() }
  if ('refused' in reply) return { refused: { reason: reply.refused.reason, choices: reply.refused.choices } }
  await saveCommand(store.address, current.revision, text, reply.steps, current.values)
  await store.refresh?.().catch(() => undefined)
  return { saved: true }
}

type Said = { kind: 'running' } | { kind: 'saved' } | { kind: 'refused'; reason: string; choices: string[] }
interface Line { text: string; shown?: Said }
const blank: Line = { text: '' }
// Each command line's text and what it said, by its capsule, and the lines running a command. The frame keeps them
// (src/App.tsx), as it keeps setting fields' drafts: a store refresh, such as the one after a save, draws every capsule
// anew, and the line keeps its Saved.
export interface CommandLines { line(capsule: string): Line; set(capsule: string, line: Partial<Line>): void; running: Set<string> }
export function useCommandLines(): CommandLines {
  const [lines, setLines] = useState<ReadonlyMap<string, Line>>(new Map())
  const running = useRef(new Set<string>()).current
  return useMemo(() => ({ running, line: capsule => lines.get(capsule) ?? blank,
    set: (capsule, line) => setLines(previous => new Map(previous).set(capsule, { ...previous.get(capsule) ?? blank, ...line })) }),
  [lines, running])
}
export const CommandLineContext = createContext<CommandLines | undefined>(undefined)

export function CommandLine({ view, locale = new URLSearchParams(window.location.search).get('locale') ?? 'en-GB' }:
  { view: RendererView; locale?: string }) {
  const store = useContext(SettingEditContext).store
  const id = useId(), field = useRef<HTMLInputElement>(null)
  // Drawn outside a frame, the line keeps its own.
  const own = useCommandLines(), lines = useContext(CommandLineContext) ?? own
  const capsule = view.part('value')['data-part-of'], { text, shown } = lines.line(capsule)
  const setShown = (said?: Said) => lines.set(capsule, { shown: said })
  const latest = useRef({ text, shown, store })
  latest.current = { text, shown, store }
  // Escape clears the text and what was said; with nothing to clear it is left to the frame and the keymap.
  const clear = () => {
    if (lines.running.has(capsule) || (!latest.current.text && !latest.current.shown)) return false
    lines.set(capsule, { text: '', shown: undefined })
    return true
  }
  useEffect(() => {
    const input = field.current, capsule = input?.closest('[data-capsule-id]')
    if (!input || !capsule) return
    // The keymap's close action (keys.ts raises it for the Escape it takes) clears instead of closing the bar around it.
    const dispatched = (event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close' && capsule.contains(document.activeElement) && clear()) event.stopPropagation()
    }
    // Escape no keymap took reaches the field before the bar's own Escape.
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && clear()) event.preventDefault() }
    capsule.addEventListener('capsule-dispatch', dispatched)
    input.addEventListener('keydown', key)
    return () => { capsule.removeEventListener('capsule-dispatch', dispatched); input.removeEventListener('keydown', key) }
  }, [])
  const run = async () => {
    const command = latest.current.text.trim(), now = latest.current.store
    if (lines.running.has(capsule) || !command) return
    if (!now) { setShown({ kind: 'refused', reason: said(view.word, WORDS.no_store), choices: [] }); return }
    lines.running.add(capsule); setShown({ kind: 'running' })
    try {
      const outcome = await runCommand(command, now, locale)
      if ('refused' in outcome) setShown({ kind: 'refused', ...outcome.refused })
      else lines.set(capsule, { text: '', shown: { kind: 'saved' } })
    } catch (error) { setShown({ kind: 'refused', reason: (error as Error).message, choices: [] }) }
    finally { lines.running.delete(capsule) }
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault(); void run()
  }
  const refused = shown?.kind === 'refused' ? shown : undefined
  // A hidden title (appearance.show_title false) still names the field.
  const titled = view.readSetting('appearance.show_title') !== false
  return <div className="command-line">
    <label htmlFor={`${id}-text`} hidden={!titled} {...view.part('label')}>{view.title}</label>
    <input ref={field} id={`${id}-text`} type="text" value={text} data-focus-stop="" autoComplete="off" spellCheck={false}
      aria-label={titled ? undefined : view.title}
      aria-describedby={shown ? `${id}-said` : undefined} aria-invalid={refused ? true : undefined} aria-busy={shown?.kind === 'running'}
      onChange={event => lines.set(capsule, { text: event.target.value, ...shown?.kind === 'saved' ? { shown: undefined } : {} })}
      onKeyDown={keyDown}
      {...view.part('value')} />
    {shown && !refused && <p id={`${id}-said`} className="command-said" role="status">
      {said(view.word, shown.kind === 'saved' ? WORDS.saved : WORDS.running)}</p>}
    {refused && <div id={`${id}-said`} className="command-refusal" role="alert" {...view.part('refusal')}>
      <p>{fill(said(view.word, WORDS.refused), { reason: refused.reason })}</p>
      {refused.choices.length > 0 && <p className="command-choices">{fill(said(view.word, WORDS.choices), { choices: refused.choices.join(', ') })}</p>}
    </div>}
  </div>
}
