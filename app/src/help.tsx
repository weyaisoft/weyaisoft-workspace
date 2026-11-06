// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020
// trace: REQ-0047 REQ-0048 REQ-0050 ARC-0022 IMP-0026
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import core from '../../capsuleer-schemas/catalogue/core.json'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { settingEntry, text, type AppImage } from './image'
import type { Raised } from './keys'
import './help.css'

// What the Help panel shows for a capsule: its title and its help text, both through their keys in the image's text
// table, or its intent when it has no help key. A key the table lacks is the capsule's own error; no key or id is shown.
// close names the close control: the catalogue's keys.close, the label of the keymap's close action.
// Ticket 2497: the panel's own words (its label, the title it shows when the capsule's is missing, the close name it falls
// back to and its error lines) are cas.help.* and cas.about.close text keys, read from the locale's table and then the base
// en-GB table as keys.close is. A word missing from both is "Missing text in <locale>.", never an English stand-in.
export interface HelpText { title?: string; close?: string; label?: string; text?: string; errors: string[] }
// One of the panel's own words: the locale's table, then the base en-GB table; undefined when neither has it.
export function helpWord(image: AppImage, locale: string, key: string): string | undefined {
  for (const language of [locale, 'en-GB']) { try { return text(image, language, key) } catch { /* the next table */ } }
  return undefined
}
export function helpText(image: AppImage, locale: string, id: string): HelpText {
  const fields = image.capsules[id]?.text as { title_key?: unknown; help_key?: unknown; intent?: unknown } | undefined
  const word = (key: unknown) => {
    const entry = typeof key === 'string' && Object.hasOwn(image.text[locale] ?? {}, key) ? image.text[locale][key] : undefined
    return typeof entry?.text === 'string' ? entry.text : undefined
  }
  const missing = `Missing text in ${locale}.`, errors: string[] = []
  const say = (key: string) => { errors.push(helpWord(image, locale, key) ?? missing) }
  const closeWord = (language: string) => {
    try { const value = text(image, language, 'keys.close'); return value.trim() ? value : undefined }
    catch { return undefined }
  }
  const title = word(fields?.title_key), closeName = closeWord(locale)
  const close = closeName ?? closeWord('en-GB') ?? Object.keys(image.text).map(closeWord).find(value => value !== undefined) ??
    helpWord(image, locale, 'cas.about.close')
  if (title === undefined) {
    say('cas.help.title_missing')
    if (helpWord(image, locale, 'cas.help.title') === undefined) errors.push(missing)
  }
  if (closeName === undefined) say('cas.help.close_missing')
  // The label is drawn only above a text, so only then is a missing label word an error.
  const result = (key: string, text?: string) => {
    const label = helpWord(image, locale, key)
    if (text !== undefined && label === undefined) errors.push(missing)
    return { title, close, label, ...text !== undefined ? { text } : {}, errors: [...new Set(errors)] }
  }
  if (fields?.help_key !== undefined) {
    const text = word(fields.help_key)
    if (text === undefined) say('cas.help.text_missing')
    return result('cas.help.label', text)
  }
  if (typeof fields?.intent === 'string' && fields.intent) return result('cas.help.intent_label', fields.intent)
  say('cas.help.none')
  return result('cas.help.label')
}

// Ticket 2748: what the panel's "What you can do" section lists, one row for each action in the capsule's capabilities,
// by its catalogue words action.<id>.label and action.<id>.help. An action whose argument takes one of the capsule's
// settings at policy on also says how many there are, counted from the catalogue's and the image's settings and the
// capsule's policies, as the compiler decides that it accepts the action. Undefined for an empty list: no section.
export interface HelpAction { id: string; label: string; help: string; settings?: string }
const actions = new Map<string, { arguments: { values: string }[] }>(core.actions.map(a => [a.id, a]))
export function helpActions(image: AppImage, locale: string, id: string): { heading: string; actions: HelpAction[] } | undefined {
  const capsule = image.capsules[id]
  const ids = (capsule as { capabilities?: unknown } | undefined)?.capabilities
  if (!capsule || !Array.isArray(ids) || ids.length === 0) return undefined
  const missing = `Missing text in ${locale}.`, word = (key: string) => helpWord(image, locale, key) ?? missing
  const settings = new Set([...catalogue.settings.map(s => s.id), ...Object.keys(image.settings ?? {})])
  const on = [...settings].filter(setting => settingEntry(image, capsule, setting)?.policy === 'on').length
  const count = (on === 1 ? word('cas.help.setting_count_one') : word('cas.help.setting_count')).replaceAll('{count}', String(on))
  return { heading: word('cas.help.can_do'), actions: ids.filter((action): action is string => typeof action === 'string').map(action => ({
    id: action, label: word(`action.${action}.label`), help: word(`action.${action}.help`),
    ...actions.get(action)?.arguments.some(a => a.values === 'settings_on') ? { settings: count } : {},
  })) }
}

// The capsule whose Help panel is open. The keymap's help action (keys.ts raises capsule-dispatch on its target: the
// binding's own capsule, or the focused one for a global binding) opens it; closing it gives focus back to the capsule.
export function useHelp(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>) {
  const [shown, setShown] = useState<string>()
  useEffect(() => {
    const element = elements.get(root)
    if (!element) return
    const open = (event: Event) => {
      const raised = (event as CustomEvent<Raised>).detail
      if (raised?.target?.kind !== 'action' || raised.target.action !== 'help') return
      const id = typeof raised.target.capsule === 'string' ? raised.target.capsule : raised.capsule
      if (Object.hasOwn(image.capsules, id)) setShown(id)
    }
    element.addEventListener('capsule-dispatch', open)
    return () => element.removeEventListener('capsule-dispatch', open)
  }, [image, root, elements])
  const close = useCallback(() => {
    if (shown) elements.get(shown)?.focus()
    setShown(undefined)
  }, [shown, elements])
  // A live update (ticket 1741) whose image no longer has the capsule closes its Help quietly.
  const gone = shown !== undefined && !Object.hasOwn(image.capsules, shown)
  useEffect(() => { if (gone) setShown(undefined) }, [gone])
  return { shown: gone ? undefined : shown, close }
}

// A modal dialog in the top layer, so the frame behind it neither moves nor resizes; data-over-frame keeps the frame's
// bars open while it is (src/frame.tsx). Escape and its close button both close it. style carries the theme's tokens.
export function HelpPanel({ image, locale, capsule, style, close }: {
  image: AppImage; locale: string; capsule: string; style?: CSSProperties; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal() }, [])
  const help = helpText(image, locale, capsule), can = helpActions(image, locale, capsule)
  // Ticket 2539: the close button always has a name: the close name, else the text table's line saying it's missing, else
  // the panel's own error line (a missing close name always adds one), never nothing.
  const closeName = help.close ?? helpWord(image, locale, 'cas.help.close_missing') ?? help.errors[0] ?? `Missing text in ${locale}.`
  // Closed at once, not on the dialog's queued close event, so a help key pressed straight after opens it again.
  const shut = () => { dialog.current?.close(); close() }
  return <dialog ref={dialog} className="help-panel" style={style} data-over-frame="" aria-labelledby="capsule-help-title"
    onCancel={event => { event.preventDefault(); shut() }}>
    <header className="help-head">
      <h2 id="capsule-help-title">{help.title ?? helpWord(image, locale, 'cas.help.title')}</h2>
      <button type="button" className="help-close" autoFocus aria-label={closeName} onClick={shut}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    <div className="help-body">
      {help.text !== undefined && <>{help.label !== undefined && <h3>{help.label}</h3>}<p>{help.text}</p></>}
      {can && <section className="help-actions" aria-labelledby="capsule-help-can-do">
        <h3 id="capsule-help-can-do">{can.heading}</h3>
        <ul>{can.actions.map(action => <li key={action.id}>
          <span className="help-action-name">{action.label}</span>
          {action.settings !== undefined && <span className="help-action-count">{action.settings}</span>}
          <p>{action.help}</p>
        </li>)}</ul>
      </section>}
      {help.errors.map(error => <p key={error} role="alert" className="capsule-error">{error}</p>)}
    </div>
  </dialog>
}
