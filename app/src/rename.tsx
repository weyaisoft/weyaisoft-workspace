// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 ARC-0015 IMP-0018
// Personal names share the setting editor's policy checks and store protocol. Titles always read the resolved
// image, so a refused write cannot change them and a live update reaches every label together.
// trace: TST-0016
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { resolvedSetting, text, type AppImage } from './image'
import { moveReason } from './place-in'
import { SettingEditContext } from './setting-field'
import { resetSetting, saveSettings } from './store'
import type { FoldStore } from './fold'
import type { Screen } from './dialog'
import { failure, said, word } from './words'

export const NAME = 'text.name'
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
  if (!store) return word(image, locale, 'cas.setting.no_store')
  return moveReason(image, image.capsules[id], locale, NAME)
}

// The Rename dialog's screen (BRN-0124, issue 752): the cas.rename capsule draws it; this supplies the typed name, why it
// can't be renamed, a refusal, and what Save, Reset, Cancel and Enter in the name field do. The name starts as the
// capsule's title. Save writes the person's own text.name, Reset removes it; each is one change set, read again first
// when an earlier save in this dialog moved the store on. A save that is refused shows why and keeps the dialog open.
export function useRenameScreen(image: AppImage, locale: string, capsule: string, close: () => void): Screen {
  const { store } = useContext(SettingEditContext)
  const [draft, setDraft] = useState(() => capsuleTitle(image, locale, capsule))
  const [error, setError] = useState<string>(), [pending, setPending] = useState(false)
  const writing = useRef(false), stale = useRef(false), latest = useRef(store), alive = useRef(true)
  latest.current = store
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const blocked = renameReason(image, locale, capsule, store)
  const own = store?.values?.find(v => v.capsule === capsule && v.setting === NAME && v.scope === 'personal'
    && v.person === store.address.profile)
  const now = useRef({ draft, blocked }); now.current = { draft, blocked }
  const write = async (reset: boolean) => {
    if (writing.current || now.current.blocked || !latest.current) return
    const value = now.current.draft.trim()
    if (!reset && new TextEncoder().encode(value).length > 40) { setError(word(image, locale, 'cas.rename.too_long')); return }
    writing.current = true; setPending(true); setError(undefined)
    try {
      let snapshot = latest.current
      if (stale.current) {
        const refreshed = await snapshot.refresh?.()
        if (!refreshed) throw failure('cas.store.unread_before')
        snapshot = refreshed
      }
      const why = renameReason(image, locale, capsule, snapshot)
      if (why) throw Error(why)
      const revision = snapshot.values?.find(v => v.capsule === capsule && v.setting === NAME && v.scope === 'personal'
        && v.person === snapshot.address.profile)?.revision ?? null
      stale.current = true
      if (reset) {
        if (revision === null) throw failure('cas.field.no_own')
        await resetSetting(snapshot.address, snapshot.revision, [{ capsule, setting: NAME, revision }], said('cas.intent.reset', { capsule, setting: NAME }))
      } else await saveSettings(snapshot.address, snapshot.revision,
        [{ capsule, setting: NAME, value, replaces_revision: revision }], said('cas.intent.rename', { capsule }))
      const refreshed = await snapshot.refresh?.()
      if (!refreshed) throw failure('cas.store.unread_after')
      stale.current = false
      // A cancelled dialog may have been replaced while this request was in flight. Its reply still refreshes
      // the kept name, but must not close the person's newer dialog or discard its draft.
      if (alive.current) close()
    } catch (error) { if (alive.current) setError((error as Error).message) }
    finally { writing.current = false; if (alive.current) setPending(false) }
  }
  const off = pending || !!blocked
  return useMemo((): Screen => ({
    facts: port => ({ name: draft, reason: blocked, has_reason: !!blocked, error, has_error: !!error, save: !off, reset: !off && !!own,
      cancel: true } as Record<string, unknown>)[port],
    controls: {
      name: { draft: value => { setDraft(value); setError(undefined) }, enter: value => { if (typeof value === 'string') now.current.draft = value; void write(false) },
        disabled: off, invalid: !!error },
      save: { press: () => { void write(false) }, disabled: off },
      reset: { press: () => { void write(true) }, disabled: off || !own },
      cancel: { press: close },
    },
    focus: 'name', alert: error,
  }), [draft, blocked, error, off, own, close])
}
