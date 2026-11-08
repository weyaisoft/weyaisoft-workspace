// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021
// trace: REQ-0029 IMP-0015
// Ticket 2788: the question Hide asks while a capsule's lifecycle.ask_before_remove resolves true (src/shown.ts). A modal
// dialog titled "Hide <capsule title>?" with one line saying the Map brings it back, a "Don't ask again" checkbox and
// Hide and Cancel. Hide (or Enter) saves through the menu's hide, with "Don't ask again" ticked saving the person's own
// lifecycle.ask_before_remove = false in the same change set; Cancel or Escape closes it, saves nothing and gives focus
// back to the capsule. Focus stays inside it, and a live image only redraws it: the menu keeps it open until the capsule
// leaves the image. A Hide refused after it opened (the layout locked meanwhile, say) is disabled with the reason, and a
// capsule whose own ask_before_remove can't take a personal value offers "Don't ask again" disabled with that reason.
// For a capsule whose lifecycle.restorable resolves false, or a transient one, the line says it can't come back
// (cas.hide.final) instead.
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { text, type AppImage } from './image'
import { moveReason } from './place-in'
import { capsuleTitle } from './rename'
import { ASK, isFinal } from './shown'

const WORDS = { title: 'Hide {title}?', confirm: 'You can bring it back from the Map.', final: "The Map can't bring it back.", dont_ask: "Don't ask again", cancel: 'Cancel' }
export function hideWord(image: AppImage, locale: string, part: keyof typeof WORDS, title = ''): string {
  let word = WORDS[part]
  try { const value = text(image, locale, `cas.hide.${part}`); if (value.trim()) word = value }
  catch { /* An image may omit CAS's Hide words. Keep every dialog control usable. */ }
  return word.replaceAll('{title}', title)
}

export function HideConfirm({ image, locale, capsule, style, refused, hide, close }: {
  image: AppImage; locale: string; capsule: string; style?: CSSProperties; refused?: string
  hide: (dontAsk: boolean) => Promise<void>; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), confirm = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null), id = useId()
  const [dontAsk, setDontAsk] = useState(false)
  const [error, setError] = useState<string>(), [pending, setPending] = useState(false)
  const writing = useRef(false), alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
    confirm.current?.focus()
    return () => { alive.current = false }
  }, [])
  // Hide disabled while it is focused leaves focus nowhere; Cancel takes it, so the keyboard stays in the dialog.
  useEffect(() => { if (refused && !dialog.current?.contains(document.activeElement)) cancel.current?.focus() }, [refused])
  // A refused save gives focus back to Hide, which was disabled while it ran, so the keyboard can try again or cancel.
  useEffect(() => { if (error && !dialog.current?.contains(document.activeElement)) (refused ? cancel : confirm).current?.focus() }, [error, refused])
  let hideLabel = 'Hide'
  try { hideLabel = text(image, locale, 'action.hide.label') } catch { /* The catalogue's word is missing. */ }
  const kept = moveReason(image, image.capsules[capsule], locale, ASK)
  // While the save runs the question can't be left: the capsule may be going, and a refusal must still be shown here.
  const shut = () => { if (writing.current) return; dialog.current?.close(); close() }
  const write = async () => {
    if (writing.current || refused) return
    writing.current = true; setPending(true); setError(undefined)
    try { await hide(dontAsk && !kept) }
    catch (failure) { if (alive.current) setError(`The capsule was not hidden. ${(failure as Error).message}`) }
    finally { writing.current = false; if (alive.current) setPending(false) }
  }
  const why = error ? `${id}-reason` : refused ? `${id}-refused` : undefined
  return <dialog ref={dialog} className="help-panel" style={style} data-over-frame="" data-hide-confirm={capsule}
    aria-labelledby={`${id}-title`} aria-describedby={`${id}-line`}
    onCancel={event => { event.preventDefault(); shut() }} onKeyDown={event => {
      // Enter saves from anywhere in the question but a button, which acts on its own.
      if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); void write(); return }
      if (event.key !== 'Tab') return
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
      const edge = event.shiftKey ? controls[0] : controls.at(-1)
      if (document.activeElement === edge) {
        event.preventDefault()
        ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
      }
    }}>
    <header className="help-head"><h2 id={`${id}-title`}>{hideWord(image, locale, 'title', capsuleTitle(image, locale, capsule))}</h2></header>
    <form className="help-body" onSubmit={event => { event.preventDefault(); void write() }}>
      <p id={`${id}-line`}>{hideWord(image, locale, isFinal(image, image.capsules[capsule]) ? 'final' : 'confirm')}</p>
      <p><label className="hide-confirm-ask">
        <input type="checkbox" checked={dontAsk && !kept} disabled={pending || !!kept}
          aria-describedby={kept ? `${id}-kept` : undefined} onChange={event => setDontAsk(event.target.checked)} />
        {hideWord(image, locale, 'dont_ask')}</label>
        {kept && <span id={`${id}-kept`} className="hide-confirm-kept">{kept}</span>}</p>
      {refused && !error && <p id={`${id}-refused`} className="capsule-error">{refused}</p>}
      {error && <p id={`${id}-reason`} role="alert" className="capsule-error">{error}</p>}
      <div className="hide-confirm-actions">
        <button ref={confirm} type="submit" disabled={pending || !!refused} aria-describedby={why}>{hideLabel}</button>
        <button ref={cancel} type="button" disabled={pending} onClick={shut}>{hideWord(image, locale, 'cancel')}</button>
      </div>
    </form>
  </dialog>
}
