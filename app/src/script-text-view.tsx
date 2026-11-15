// trace: BRN-0111
// The script_text renderer: any script in the image as text (src/script-text.ts), chosen from a list of every script. With
// a store the text can be edited and saved: it is read back into the script's capsules and saved as one change set, which
// the compiler checks before it is sent and the store checks again. A refusal names its line, marks it beside the text and
// can take the caret there. The text is drawn from the capsules each time they change, so it is only ever a view of them;
// an unsaved edit is kept while the person works on it, and Discard edits goes back to the capsules as they are.
import { useContext, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { AppImage } from './image'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { capsuleTitle } from './rename'
import { isEmpty, readScriptText, refusalLine, scriptsOf, scriptText, TextProblem, type Problem } from './script-text'
import { ATTEMPTS, loadWorldRevision, refusalsOf, saveScript } from './store'

type Word = (key: string) => string
const fill = (words: string, values: Record<string, string | number> = {}) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)
// A word the image lacks shows its key, so a missing one is plain to see rather than made up.
const say = (word: Word, key: string, values?: Record<string, string | number>) => { try { return fill(word(key), values) } catch { return key } }
const problemWords = (word: Word, problem: Problem) => say(word, problem.key, problem.values)

interface Refusal { line: number; message: string }
type Outcome = { saving: true } | { saved: true } | { unchanged: true } | { refused: Refusal[] } | undefined

export function ScriptTextView({ view }: { view: RendererView }) {
  const { store } = useContext(SettingEditContext)
  const world = view.world, id = useId()
  const area = useRef<HTMLTextAreaElement>(null), gutter = useRef<HTMLDivElement>(null)
  const scripts = useMemo(() => world ? scriptsOf(world.image).map(script => ({ script, title: capsuleTitle(world.image, world.locale, script) }))
    .sort((a, b) => a.title.localeCompare(b.title, 'en-GB') || (a.script < b.script ? -1 : 1)) : [], [world])
  const [chosen, setChosen] = useState<string>()
  const script = chosen !== undefined && scripts.some(s => s.script === chosen) ? chosen : scripts[0]?.script
  // The text as the capsules are now, or why it can't be shown.
  const shown = useMemo(() => {
    if (!world || script === undefined) return undefined
    try { return { text: scriptText(world.image, script).text } }
    catch (error) { if (error instanceof TextProblem) return { problem: error.problem }; throw error }
  }, [world, script])
  // The person's edit, undefined while the text follows the capsules, and the image it was drawn from: the save reads it
  // against that image, so a capsule of the script changed since then refuses the save rather than being overwritten.
  const [draft, setDraft] = useState<string>()
  const [drawnFrom, setDrawnFrom] = useState<AppImage>()
  const [outcome, setOutcome] = useState<Outcome>()
  if (!world) return null
  if (script === undefined || !shown) return <p className="script-text-note">{say(view.word, 'cas.script_text.none')}</p>
  const title = scripts.find(s => s.script === script)!.title
  const choose = (next: string) => { setChosen(next); setDraft(undefined); setDrawnFrom(undefined); setOutcome(undefined) }
  const chooser = <label className="script-text-choose">
    <span>{say(view.word, 'cas.script_text.script')}</span>
    <select value={script} data-focus-stop="" onChange={event => choose(event.target.value)}>
      {scripts.map(s => <option key={s.script} value={s.script}>{say(view.word, 'cas.script_text.option', { title: s.title, id: s.script })}</option>)}
    </select>
  </label>
  if ('problem' in shown) return <div className="script-text">{chooser}
    <p className="script-text-refusals" role="alert">{problemWords(view.word, shown.problem!)}</p></div>
  const text = draft ?? shown.text!
  const edited = draft !== undefined && draft !== shown.text
  const readOnly = !store
  const saving = outcome !== undefined && 'saving' in outcome
  const refused = outcome && 'refused' in outcome ? outcome.refused : []
  const marked = new Set(refused.map(r => r.line))
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  // Selects the line and scrolls it into view, so the person lands on what was refused.
  const goTo = (line: number) => {
    const el = area.current
    if (!el) return
    let start = 0
    for (let n = 1; n < line; n++) { const next = el.value.indexOf('\n', start); if (next < 0) break; start = next + 1 }
    const end = el.value.indexOf('\n', start)
    el.focus()
    el.setSelectionRange(start, end < 0 ? el.value.length : end)
    el.scrollTop = Math.max(0, (line - 4) * (parseFloat(getComputedStyle(el).lineHeight) || 20))
  }
  const save = async () => {
    if (!store || saving) return
    let change
    try {
      change = readScriptText(drawnFrom ?? world.image, script, text, { profile: store.address.profile, locale: world.locale, now: Date.now(),
        describe: intent => say(view.word, 'cas.script_text.new_description', { script: title, intent }),
        title: name => { const words = name.replace(/[_.-]+/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1) } })
    } catch (error) {
      if (!(error instanceof TextProblem)) throw error
      setOutcome({ refused: [{ line: error.problem.line, message: problemWords(view.word, error.problem) }] })
      return
    }
    if (isEmpty(change)) { setOutcome({ unchanged: true }); return }
    setOutcome({ saving: true })
    try {
      // The set names the world revision read just before it is sent, not the one the page last drew (issue 746): a fold
      // or any other save a moment earlier moves the world on. Refused because only the world moved, it is sent again at
      // the new revision; a capsule of the script that moved since it was drawn refuses it, so no one's change is lost.
      for (let attempt = 1; ; attempt++) {
        const base = (await loadWorldRevision(store.address)).world
        try { await saveScript(store.address, base, change, say(view.word, 'cas.script_text.intent', { script: title })); break }
        catch (error) {
          const why = (error as Error).message
          if (attempt === ATTEMPTS || !/\bR_WORLD_REVISION\b/.test(why) || /\bR_REPLACES_REVISION\b/.test(why)) throw error
        }
      }
    } catch (error) {
      const refusals = refusalsOf(error)
      setOutcome({ refused: refusals.length
        ? refusals.map(r => ({ line: refusalLine(change, r), message: r.code && !r.message.startsWith(`${r.code}:`) ? `${r.code}: ${r.message}` : r.message }))
          .sort((a, b) => a.line - b.line)
        : [{ line: 0, message: (error as Error).message }] })
      return
    }
    setDraft(undefined)
    setDrawnFrom(undefined)
    setOutcome({ saved: true })
    await store.refresh?.().catch(() => undefined)
  }
  const status = readOnly ? say(view.word, 'cas.setting.no_store')
    : saving ? say(view.word, 'cas.script_text.saving')
    : outcome && 'saved' in outcome && !edited ? say(view.word, 'cas.script_text.saved')
    : outcome && 'unchanged' in outcome && !edited ? say(view.word, 'cas.script_text.unchanged')
    : refused.length ? say(view.word, 'cas.script_text.refused')
    : edited ? say(view.word, 'cas.script_text.edited') : ''
  return <div className="script-text">
    {chooser}
    <div className="script-text-editor" data-refused={refused.length ? '' : undefined}
      style={{ '--script-digits': String(lines).length } as CSSProperties}>
      <div ref={gutter} className="script-text-gutter" aria-hidden="true">
        {Array.from({ length: lines }, (_, n) => <span key={n} data-marked={marked.has(n + 1) ? '' : undefined}>{n + 1}</span>)}
      </div>
      <textarea ref={area} className="script-text-area" value={text} readOnly={readOnly} spellCheck={false} wrap="off"
        autoCapitalize="off" autoComplete="off" rows={Math.min(Math.max(lines + 1, 8), 18)} data-focus-stop=""
        aria-label={say(view.word, 'cas.script_text.editor', { title })} aria-invalid={refused.length ? true : undefined}
        aria-describedby={refused.length ? `${id}-refusals` : undefined}
        onScroll={event => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop }}
        onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save() } }}
        onChange={event => { if (draft === undefined) setDrawnFrom(world.image); setDraft(event.target.value); if (outcome && !saving && !('refused' in outcome)) setOutcome(undefined) }} />
    </div>
    {refused.length > 0 && <ul id={`${id}-refusals`} className="script-text-refusals" role="alert">
      {refused.map((r, n) => <li key={n}>{r.line > 0 && <button type="button" className="reset-link script-text-line" data-focus-stop=""
        onClick={() => goTo(r.line)} aria-label={say(view.word, 'cas.script_text.go', { line: r.line })}>
        {say(view.word, 'cas.script_text.line', { line: r.line })}</button>}
        <span>{r.message}</span></li>)}
    </ul>}
    <div className="script-text-actions">
      <button type="button" className="script-text-save" data-focus-stop="" disabled={readOnly || saving} aria-busy={saving}
        onClick={() => { void save() }}>{say(view.word, 'cas.script_text.save')}</button>
      <button type="button" className="reset-link" data-focus-stop="" disabled={readOnly || draft === undefined}
        onClick={() => { setDraft(undefined); setDrawnFrom(undefined); setOutcome(undefined) }}>{say(view.word, 'cas.script_text.discard')}</button>
      <span className="script-text-status" role="status" aria-live="polite">{status}</span>
    </div>
  </div>
}
