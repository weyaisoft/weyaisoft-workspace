// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { text, type AppImage } from './image'
import type { Raised } from './keys'
import './help.css'

// What the Help panel shows for a capsule: its title and its help text, both through their keys in the image's text
// table, or its intent when it has no help key. A key the table lacks is the capsule's own error; no key or id is shown.
// close names the close control: the catalogue's keys.close, the label of the keymap's close action.
export interface HelpText { title?: string; close?: string; label: 'Help' | 'Intent'; text?: string; errors: string[] }
export function helpText(image: AppImage, locale: string, id: string): HelpText {
  const fields = image.capsules[id]?.text as { title_key?: unknown; help_key?: unknown; intent?: unknown } | undefined
  const word = (key: unknown) => {
    const entry = typeof key === 'string' && Object.hasOwn(image.text[locale] ?? {}, key) ? image.text[locale][key] : undefined
    return typeof entry?.text === 'string' ? entry.text : undefined
  }
  const closeWord = (language: string) => {
    try { const value = text(image, language, 'keys.close'); return value.trim() ? value : undefined }
    catch { return undefined }
  }
  const title = word(fields?.title_key), closeName = closeWord(locale)
  const close = closeName ?? closeWord('en-GB') ?? Object.keys(image.text).map(closeWord).find(value => value !== undefined), errors = [
    ...title === undefined ? ['Its title is missing from the text table.'] : [],
    ...closeName === undefined ? ['The close control\'s name is missing from the text table.'] : []]
  if (fields?.help_key !== undefined) {
    const text = word(fields.help_key)
    return text === undefined ? { title, close, label: 'Help', errors: [...errors, 'Its help text is missing from the text table.'] }
      : { title, close, label: 'Help', text, errors }
  }
  if (typeof fields?.intent === 'string' && fields.intent) return { title, close, label: 'Intent', text: fields.intent, errors }
  return { title, close, label: 'Help', errors: [...errors, 'It has no help text or intent.'] }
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
  const help = helpText(image, locale, capsule)
  // Closed at once, not on the dialog's queued close event, so a help key pressed straight after opens it again.
  const shut = () => { dialog.current?.close(); close() }
  return <dialog ref={dialog} className="help-panel" style={style} data-over-frame="" aria-labelledby="capsule-help-title"
    onCancel={event => { event.preventDefault(); shut() }}>
    <header className="help-head">
      <h2 id="capsule-help-title">{help.title ?? 'Help'}</h2>
      <button type="button" className="help-close" autoFocus aria-label={help.close ?? 'Close'} onClick={shut}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    <div className="help-body">
      {help.text !== undefined && <><h3>{help.label}</h3><p>{help.text}</p></>}
      {help.errors.map(error => <p key={error} role="alert" className="capsule-error">{error}</p>)}
    </div>
  </dialog>
}
