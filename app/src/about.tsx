// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020
// trace: TST-0018
// trace: REQ-0032 IMP-0018 TST-0016
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { text, type AppImage } from './image'

const fallback = { 'cas.about.open': 'About this app', 'cas.about.open_named': 'About {name}', 'cas.about.title': 'About', 'cas.about.core': 'Core',
  'cas.about.setting_catalogue': 'Setting catalogue', 'cas.about.schema_index': 'Schema index',
  'cas.about.capsules': 'Capsules', 'cas.about.close': 'Close' }
export function aboutWord(word: (key: string) => string, key: keyof typeof fallback): string {
  try { const value = word(key); if (value.trim()) return value } catch { /* Use the English label. */ }
  return fallback[key]
}
export function aboutBrandName(word: (key: string) => string, name: string): string {
  const template = aboutWord(word, 'cas.about.open_named')
  return (template.includes('{name}') ? template : fallback['cas.about.open_named']).replaceAll('{name}', () => name)
}

// Beside Help, outside the capsule tree so the keymap leaves the dialog's keys to the browser. The brand raises a
// DOM event on the app root; keeping its capsule id lets Close find the current button after an image refresh.
export function AboutPanel({ image, locale, root, elements, style }: {
  image: AppImage; locale: string; root: string; elements: ReadonlyMap<string, HTMLElement>; style?: CSSProperties
}) {
  const [shown, setShown] = useState<string>()
  useEffect(() => {
    const element = elements.get(root)
    if (!element) return
    const open = (event: Event) => {
      const brand = event.target instanceof HTMLElement ? event.target.closest('[data-about-brand]') : null
      const id = brand?.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId
      if (id) setShown(id)
    }
    element.addEventListener('capsule-about', open)
    return () => element.removeEventListener('capsule-about', open)
  }, [image, root, elements])
  const close = () => {
    if (shown) elements.get(shown)?.querySelector<HTMLElement>('[data-about-brand]')?.focus()
    setShown(undefined)
  }
  return shown ? <AboutDialog image={image} locale={locale} root={root} style={style} close={close} /> : null
}

function AboutDialog({ image, locale, root, style, close }: {
  image: AppImage; locale: string; root: string; style?: CSSProperties; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
    closeButton.current?.focus()
  }, [])
  const word = (key: keyof typeof fallback) => aboutWord(key => text(image, locale, key), key)
  const app = image.capsules[root], facts = image.built_against
  const description = (app.text as { description?: string }).description
  const shut = () => { dialog.current?.close(); close() }
  return <dialog ref={dialog} className="help-panel" style={style} data-over-frame="" aria-labelledby="capsule-about-title"
    onCancel={event => { event.preventDefault(); shut() }}>
    <header className="help-head">
      <h2 id="capsule-about-title">{word('cas.about.title')}</h2>
      <button ref={closeButton} type="button" className="help-close" autoFocus aria-label={word('cas.about.close')} onClick={shut}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    <div className="help-body">
      <h3>{text(image, locale, app.text.title_key)}</h3>
      {description && <p>{description}</p>}
      <dl>
        <dt>{word('cas.about.core')}</dt><dd>{facts.core}</dd>
        <dt>{word('cas.about.setting_catalogue')}</dt><dd>{facts.setting_catalogue}</dd>
        <dt>{word('cas.about.schema_index')}</dt><dd>{facts.schema_index.slice(0, 12)}</dd>
        <dt>{word('cas.about.capsules')}</dt><dd>{Object.keys(image.capsules).length}</dd>
      </dl>
    </div>
  </dialog>
}
