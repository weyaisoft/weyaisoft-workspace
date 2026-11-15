// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 ARC-0015 IMP-0018
// Personal names share the setting editor's policy checks and store protocol. Titles always read the resolved
// image, so a refused write cannot change them and a live update reaches every label together.
// trace: TST-0016
import { useContext, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { resolvedSetting, text, type AppImage } from './image'
import { moveReason } from './place-in'
import { SettingEditContext } from './setting-field'
import { resetSetting, saveSettings } from './store'
import type { FoldStore } from './fold'

export const NAME = 'text.name'
const labels = { title: 'Rename', name: 'Name', save: 'Save', reset: 'Reset', cancel: 'Cancel' }
export function capsuleTitle(image: AppImage, locale: string, id: string): string {
  const capsule = image.capsules[id], name = resolvedSetting(image, capsule, NAME)?.value
  return typeof name === 'string' && name !== '' ? name : text(image, locale, capsule.text?.title_key)
}

// Names used by other capsules stay brief; headings and Rename keep the full resolved title.
export function capsuleLabel(image: AppImage, locale: string, id: string): string {
  const title = capsuleTitle(image, locale, id), characters = [...title]
  if (characters.length <= 40) return title
  let end = 40
  if (!/\s/u.test(characters[end])) {
    while (end > 0 && !/\s/u.test(characters[end - 1])) end--
    if (end === 0) end = 40 // A single long word still needs a usable label.
  }
  return characters.slice(0, end).join('').trimEnd() + '…'
}

export function renameReason(image: AppImage, locale: string, id: string, store?: FoldStore): string | undefined {
  if (!store) {
    try { return text(image, locale, 'cas.setting.no_store') } catch { return 'Read-only without a store' }
  }
  return moveReason(image, image.capsules[id], locale, NAME)
}

export function RenamePanel({ image, locale, capsule, style, close }: {
  image: AppImage; locale: string; capsule: string; style?: CSSProperties; close: () => void
}) {
  const { store } = useContext(SettingEditContext)
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), id = useId()
  const [draft, setDraft] = useState(() => capsuleTitle(image, locale, capsule))
  const [error, setError] = useState<string>(), [pending, setPending] = useState(false)
  const writing = useRef(false), stale = useRef(false), latest = useRef(store), alive = useRef(true)
  latest.current = store
  useEffect(() => {
    alive.current = true
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
    input.current?.focus()
    return () => { alive.current = false }
  }, [])
  const word = (part: keyof typeof labels) => {
    try { const value = text(image, locale, `cas.rename.${part}`); if (value.trim()) return value }
    catch { /* An image may omit CAS's Rename words. Keep every dialog control usable. */ }
    return labels[part]
  }
  const blocked = renameReason(image, locale, capsule, store)
  const own = store?.values?.find(v => v.capsule === capsule && v.setting === NAME && v.scope === 'personal'
    && v.person === store.address.profile)
  const shut = () => { dialog.current?.close(); close() }
  const write = async (reset: boolean) => {
    if (writing.current || blocked || !latest.current) return
    const value = draft.trim()
    if (!reset && new TextEncoder().encode(value).length > 40) { setError('The name must be at most 40 bytes.'); return }
    writing.current = true; setPending(true); setError(undefined)
    try {
      let snapshot = latest.current
      if (stale.current) {
        const refreshed = await snapshot.refresh?.()
        if (!refreshed) throw Error('The store could not be read before saving.')
        snapshot = refreshed
      }
      const why = renameReason(image, locale, capsule, snapshot)
      if (why) throw Error(why)
      const revision = snapshot.values?.find(v => v.capsule === capsule && v.setting === NAME && v.scope === 'personal'
        && v.person === snapshot.address.profile)?.revision ?? null
      stale.current = true
      if (reset) {
        if (revision === null) throw Error('There is no personal value to reset.')
        await resetSetting(snapshot.address, snapshot.revision, [{ capsule, setting: NAME, revision }], `Reset ${capsule}/${NAME}`)
      } else await saveSettings(snapshot.address, snapshot.revision,
        [{ capsule, setting: NAME, value, replaces_revision: revision }], `Rename ${capsule}`)
      const refreshed = await snapshot.refresh?.()
      if (!refreshed) throw Error('The store could not be read after saving.')
      stale.current = false
      // A cancelled dialog may have been replaced while this request was in flight. Its reply still refreshes
      // the kept name, but must not close the person's newer dialog or discard its draft.
      if (alive.current) shut()
    } catch (error) { if (alive.current) setError((error as Error).message) }
    finally { writing.current = false; if (alive.current) setPending(false) }
  }
  return <dialog ref={dialog} className="help-panel" style={style} data-over-frame="" aria-labelledby={`${id}-title`}
    onCancel={event => { event.preventDefault(); shut() }} onKeyDown={event => {
      if (event.key !== 'Tab') return
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
      const edge = event.shiftKey ? controls[0] : controls.at(-1)
      if (document.activeElement === edge) {
        event.preventDefault()
        ;(event.shiftKey ? controls.at(-1) : controls[0])?.focus()
      }
    }}>
    <header className="help-head"><h2 id={`${id}-title`}>{word('title')}</h2>
      <button type="button" onClick={shut}>{word('cancel')}</button></header>
    <form className="help-body" onSubmit={event => { event.preventDefault(); void write(false) }}>
      <label htmlFor={`${id}-name`}>{word('name')}</label>
      <input ref={input} id={`${id}-name`} type="text" value={draft} disabled={pending || !!blocked}
        style={{ display: 'block', boxSizing: 'border-box', width: '100%', margin: '8px 0' }}
        aria-describedby={error || blocked ? `${id}-reason` : undefined} aria-invalid={error ? true : undefined}
        onChange={event => setDraft(event.target.value)} />
      {(error || blocked) && <p id={`${id}-reason`} role="alert" className="capsule-error">{error ?? blocked}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="submit" disabled={pending || !!blocked}>{word('save')}</button>
        <button type="button" disabled={pending || !!blocked || !own} onClick={() => { void write(true) }}>{word('reset')}</button>
      </div>
    </form>
  </dialog>
}
