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
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { commandValues, fittedImage, loadStore, saveCommand, storedRows, withStoredValues, type CommandStep, type StoredValue } from './store'
import { loadRuntime, type CommandOn, type CommandReply, type Runtime, type RuntimeSession, type StoredRow } from './runtime'
import type { FoldStore } from './fold'
import { givenImage, text as imageText, type AppImage } from './image'
import { hideRefusal } from './shown'

const runtimeUrl = new URL('../../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm', import.meta.url).href
// The runtime module is loaded once, on first use; a failed load is tried again on the next.
let loading: Promise<Runtime> | undefined
const runtime = () => loading ??= fetch(runtimeUrl).then(response => loadRuntime(response))
  .catch((error: Error) => { loading = undefined; throw error })

// The text keys of the field's words (packages/cas/frame/text.en-GB.json), and the English an image without them shows.
const WORDS = {
  running: ['cas.command.running', 'Running the command…'], saved: ['cas.command.saved', 'Saved'],
  refused: ['cas.command.refused', 'Not saved. {reason}'], choices: ['cas.command.choices', 'Choices: {choices}'],
  preview: ['cas.command.preview', 'Preview: Enter saves, Escape clears'], suggestions: ['cas.command.suggestions', 'Suggestions'],
  on: ['cas.command.on', 'On {capsule}'],
  changed: ['cas.command.changed', 'Not saved: the app changed since the preview, which now shows the command on it. Press Enter again to save it.'],
  no_store: ['cas.setting.no_store', 'Read-only without a store'],
} satisfies Record<string, [string, string]>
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
const PARTIAL = /[A-Za-z0-9._-]*$/, TOKEN = /"(?:[^"\\]|\\.)*"|[A-Za-z0-9._-]+|:/g
export interface Suggestions { items: string[]; from: number }
const noSuggestions: Suggestions = { items: [], from: 0 }
export function suggestions(text: string, parse: CommandParse | undefined, focus?: string): Suggestions {
  const partial = PARTIAL.exec(text)![0], from = text.length - partial.length, before = text.slice(0, from)
  if (!parse || !text.trim() || (from > 0 && before[from - 1] !== ' ' && before[from - 1] !== ':')) return noSuggestions
  const reply = parse(before, focus)
  if (!reply || !('refused' in reply) || reply.refused.at !== (before.match(TOKEN) ?? []).length) return noSuggestions
  const typed = partial.toLowerCase()
  return { items: reply.refused.choices.filter(choice => choice.toLowerCase().startsWith(typed)), from }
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

export type CommandOutcome = { saved: true } | { refused: { reason: string; choices: string[] } } | { changed: true }
// Runs one command against the store's current image and values: read, resolved by the runtime, then saved as one
// change set, after which the shell reads the store again. A refusal at any step saves nothing. focus is the capsule
// that had focus (goal 25a); one the store's image no longer has is left out, so the command names its capsule.
// seen is what the person saw at store.revision (goal 25b): the steps previewed, or null when the text previewed none.
// Given it, a world that moved since and reads the text to other steps saves nothing: the store is read again and the
// outcome is changed, so the person sees the new preview and presses Enter again.
export async function runCommand(text: string, store: FoldStore, locale: string, open: () => Promise<Runtime> = runtime,
  focus?: string, seen?: readonly CommandStep[] | null): Promise<CommandOutcome> {
  const current = await loadStore(store.address)
  const session = (await open()).open(givenImage(current.image), locale)
  const on = focus !== undefined && Object.hasOwn(current.image.capsules, focus) ? focus : undefined
  let reply: CommandReply
  try { reply = session.command(text, storedRows(current.values, store.address.profile, locale), on) } finally { session.close() }
  if ('refused' in reply) return { refused: { reason: reply.refused.reason, choices: reply.refused.choices } }
  // A command can't hide what Hide can't (src/shown.ts hideRefusal), as the image would draw before and after it.
  const hidden = hiddenRefusal(current.image, current.values, reply.steps, store.address.profile,
    key => imageText(current.image, locale, key))
  if (hidden) return { refused: { reason: hidden, choices: [] } }
  if (seen !== undefined && current.revision !== store.revision && JSON.stringify(seen) !== JSON.stringify(reply.steps)) {
    await store.refresh?.().catch(() => undefined)
    return { changed: true }
  }
  await saveCommand(store.address, current.revision, text, reply.steps, current.values)
  await store.refresh?.().catch(() => undefined)
  return { saved: true }
}

type Said = { kind: 'running' } | { kind: 'saved' } | { kind: 'changed' } | { kind: 'refused'; reason: string; choices: string[] }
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
export interface CommandLines {
  line(capsule: string): Line; set(capsule: string, line: Partial<Line>): void; running: Set<string>
  parse?: CommandParse; preview?: CommandStep[]; focused(section: Element): string | undefined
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
export function useCommandLines(compiled?: AppImage, store?: FoldStore, locale = 'en-GB'): CommandLines {
  const [lines, setLines] = useState<ReadonlyMap<string, Line>>(new Map())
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
  // Steps saving would refuse before sending anything (store.ts commandPlan, or Hide's lifecycle refusal) preview nothing,
  // as Enter would change nothing.
  const read = useMemo(() => {
    if (!parse || !values || !profile) return []
    const read = [...lines.values()].flatMap(line => {
      const reply = line.text.trim() ? parse(line.text, line.focus) : undefined
      return reply && 'steps' in reply ? reply.steps : []
    })
    try { commandValues(read, values, profile); return read } catch { return [] }
  }, [lines, parse, values, profile])
  // The same steps keep the same preview, so a keystroke that doesn't change them neither checks Hide's refusal again nor
  // draws the shell anew; the image as drawn now is made once per store read, not per keystroke.
  const key = JSON.stringify(read)
  const before = useMemo(() => compiled && values && profile ? drawn(compiled, values, profile) : undefined, [compiled, values, profile])
  const preview = useMemo(() => read.length && !(compiled && before && hiddenRefusal(compiled, values!, read, profile!, undefined, before))
    ? read : undefined, [key, before])
  return useMemo(() => ({ running, parse, preview, focused, line: capsule => lines.get(capsule) ?? blank,
    set: (capsule, line) => setLines(previous => new Map(previous).set(capsule, { ...previous.get(capsule) ?? blank, ...line })) }),
  [lines, running, parse, preview])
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
  const offered = useMemo(() => suggestions(text, lines.parse, focus), [text, lines.parse, focus])
  const open = !closed && offered.items.length > 0
  const reading = useMemo(() => text.trim() || focus !== undefined ? lines.parse?.(text, focus) : undefined, [text, lines.parse, focus])
  const reply = text.trim() ? reading : undefined
  const previewing = !!lines.preview && !!reply && 'steps' in reply
  const on: CommandOn | undefined = reading?.on
  const [inField, setInField] = useState(false)
  // What Enter compares the latest world with: the steps the text previews now, or null.
  const seen = reply && 'steps' in reply ? reply.steps : null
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
      const outcome = await runCommand(command, now, locale, undefined, latest.current.focus, latest.current.seen)
      if ('refused' in outcome) setShown({ kind: 'refused', ...outcome.refused })
      else if ('changed' in outcome) setShown({ kind: 'changed' })
      else lines.set(capsule, { text: '', shown: { kind: 'saved' }, active: -1, closed: false, caret: 0 })
    } catch (error) { setShown({ kind: 'refused', reason: (error as Error).message, choices: [] }) }
    finally { lines.running.delete(capsule) }
  }
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault(); void run()
  }
  const refused = shown?.kind === 'refused' ? shown : undefined
  // What the status under the field says: the command running, the preview while the text draws one, or Saved.
  const status = shown?.kind === 'running' ? WORDS.running : shown?.kind === 'changed' ? WORDS.changed : previewing ? WORDS.preview
    : shown?.kind === 'saved' ? WORDS.saved : undefined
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
    {status && <p id={`${id}-said`} className="command-said" role="status">{said(view.word, status)}</p>}
    {refused && <div id={`${id}-refusal`} className="command-refusal" role="alert" {...view.part('refusal')}>
      <p>{fill(said(view.word, WORDS.refused), { reason: refused.reason })}</p>
      {refused.choices.length > 0 && <p className="command-choices">{fill(said(view.word, WORDS.choices), { choices: refused.choices.join(', ') })}</p>}
    </div>}
  </div>
}
