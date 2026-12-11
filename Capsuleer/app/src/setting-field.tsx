// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016
// A setting_field capsule draws one setting of another capsule (ticket 1877): its family binding names it as
// <capsule id>/<setting id>. The label comes from the setting's definition, the value from the bound capsule's layers
// through resolvedSetting(), which also resolves an entry the compiler left out (with a store, the stored values
// withStoredValues put there, so a live update redraws it), the
// provenance tag names the layer that value came from, and a stored value refused for it shows in its refusal part.
// A binding that names no setting kind, no capsule, no known setting, or a setting the bound capsule's type turns off
// throws, so the capsule's boundary shows that one error and nothing else is drawn.
// Ticket 1972: with a store, a setting that takes a personal value and that no lock or active override pins is edited
// from its field. A switch or choice saves when it changes, a number or text when it's committed (Enter or leaving it).
// Each save is one change set through saveSettings, and Reset removes the person's own value through resetSetting.
// A value that doesn't fit the setting's type is refused on the field before anything is sent; a refused or failed save
// or reset shows the store's reason there and the field goes back to what the store keeps. Without a store, or for a
// setting that can't take a personal value, the control and Reset stay disabled and the description says why.
// Ticket 2029: Reset all, beside Reset, removes every personal value the person has stored on the bound capsule in one
// change set; its name counts them, and it's enabled with a store and at least one. Without a store it's disabled and
// the field's read-only reason says why, as for Reset.
// Ticket 2373: Make default, beside Reset all, turns the person's own value into the setting's shared value and removes
// theirs, in one change set through makeDefault. It's enabled only with a store, when the field shows the person's own
// value, the setting's shared layer is open, its type doesn't lock it and no save of the field is pending; otherwise it's
// disabled and its description says why.
// Goal 1: a setting that refers to a theme (appearance.theme) offers every theme the image carries, by name, and Try a
// theme… beneath it, which checks a theme file with the store and saves it, so it joins the choices.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { glyphFor } from './forms'
import { loadHistory, undoChangeSet } from './store'
import { resolvedSetting, settingEntry, text, type AppImage, type Capsule, type Fields, type Layer } from './image'
import { makeDefault, resetSetting, saveSettings, settingDefinition, settingMisfit, themeName, tryTheme, type StoredValueError } from './store'
import { readTheme, type Theme } from './theme'
import type { FoldStore } from './fold'
import type { RendererView } from './renderers'
import { said as catalogue } from './words'
import { failure as fault } from './words'
import { runOperation } from './map-operations'
import { along, amountText, dateWords, limitOf, shortAmount, type LimitDefinition } from './platform-limits'
import { capsuleTitle } from './rename'

// Whether the person can keep their own value for the setting: 'personal' when they can, otherwise why not.
type Personal = 'personal' | 'not_personal' | 'locked' | 'overridden'
export interface BoundSetting {
  label: string; type: Fields; value: unknown; layer: Layer; refusals: string[]
  field: string; capsule: string; setting: string; personal: Personal
  // Whether the setting can take a shared value: its scopes include shared and the image's shared layer is open.
  shared: boolean
  // Why a value doesn't fit the setting's type, as the store would refuse it, or undefined when it fits.
  misfit: (value: unknown) => string | undefined
  // A choice's values with the words each is shown by; undefined for other value types.
  choices?: { value: unknown; label: string }[]
  // Goal 1: a setting that refers to a theme can take a theme added from a file: whether the workspace already holds a
  // theme with this id (shipped or added), which a file may never replace.
  themes?: { held: (id: string) => boolean; base: string }
  // REQ-0010 step 5: a platform limit's catalogue definition (its section, evidence, range and default), and the words
  // that name a capsule a refusal names: its title and its app's.
  limit?: LimitDefinition
  owner?: (capsule: string) => { app?: string; title: string }
  locale?: string
}

// The provenance tag's words for each layer: their text keys, and the English an image without them shows instead
// (ticket 2064). They say plainly whose value it is: "Yours" for the person's, "Set by this capsule" for its own.
const layerNames: Record<Layer, string> = {
  catalogue_default: 'cas.setting.layer.catalogue_default',
  type_default: 'cas.setting.layer.type_default',
  own: 'cas.setting.layer.own', shared: 'cas.setting.layer.shared',
  personal: 'cas.setting.layer.personal', global_override: 'cas.setting.layer.global_override' }
const units: Record<string, string> = { px: 'px', percent: '%' }
// The text keys of why a field can't be edited (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without
// them shows instead (as the move grip's name does).
const READ_ONLY: Record<Exclude<Personal, 'personal'> | 'no_store', string> = {
  no_store: 'cas.setting.no_store',
  not_personal: 'cas.setting.not_personal',
  locked: 'cas.setting.locked', overridden: 'cas.setting.overridden' }
// Why Make default is disabled, beyond the reasons above: the same key-or-English pairs.
const NOT_DEFAULT = { not_shared: 'cas.setting.not_shared',
  not_yours: 'cas.setting.not_yours',
  pending: 'cas.setting.pending' } satisfies Record<string, string>
const reason = (v: RendererView, key: string) => { try { return v.word(key) } catch { return catalogue(key) } }

export function boundSetting(image: AppImage, capsule: Capsule, locale: string, errors: StoredValueError[]): BoundSetting {
  const binding = capsule.family?.binding
  if (!binding) throw fault('cas.field.unbound')
  if (binding.kind !== 'setting') throw fault('cas.field.kind', { kind: binding.kind })
  const key = /^([^/]+)\/([^/]+)$/.exec(binding.key)
  if (!key) throw fault('cas.field.key', { key: binding.key })
  const [, target, id] = key
  const bound = Object.hasOwn(image.capsules, target) ? image.capsules[target] : undefined
  if (!bound) throw fault('cas.field.capsule', { capsule: target })
  const definition = settingDefinition(image, id) as (Fields & { value_type: Fields }) | undefined
  if (!definition) throw fault('cas.field.setting', { setting: id })
  const resolved = resolvedSetting(image, bound, id)
  if (!resolved) throw fault('cas.field.off', { capsule: target, setting: id })
  if (typeof definition.label_key !== 'string') throw fault('cas.field.label', { setting: id })
  // A type lock closes the person's layer as locked; a scope the definition or the image doesn't allow closes it too.
  const entry = settingEntry(image, bound, id)!, own = entry.layers?.personal as Fields | undefined
  const personal: Personal = entry.policy === 'locked' || own?.closed === 'locked' ? 'locked'
    : !(Array.isArray(definition.scopes) && definition.scopes.includes('personal')) || !own || Object.hasOwn(own, 'closed') ? 'not_personal'
    : entry.layers?.global_override && Object.hasOwn(entry.layers.global_override, 'value') ? 'overridden' : 'personal'
  const common = entry.layers?.shared as Fields | undefined
  const shared = Array.isArray(definition.scopes) && definition.scopes.includes('shared') && !!common && !Object.hasOwn(common, 'closed')
  // Triage 2679, goal 1: a reference to a theme offers every theme the image carries (the world's), each by its name, the
  // text of its label_key, keeping the id as the value; a choice offers its values. A name without text is the field's error.
  const vt = definition.value_type
  const choices = vt.kind === 'ref' && vt.to === 'theme'
    ? Object.values({ ...image.themes, [image.theme.id]: image.theme }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      .map(theme => ({ value: theme.id as unknown, label: text(image, locale, theme.label_key) }))
    : vt.kind === 'choice' && Array.isArray(vt.values) ? vt.values.map(value => ({ value, label: String(value) })) : undefined
  const themes = vt.kind === 'ref' && vt.to === 'theme'
    ? { held: (theme: string) => Object.hasOwn({ ...image.themes, [image.theme.id]: image.theme }, theme), base: image.theme.id } : undefined
  const limit = limitOf(definition)
  // A capsule a refusal names, in words: its title, and the title of the app it is in (the first capsule up its homes
  // drawn as an app), when it is in one.
  const owner = (named: string) => {
    if (!Object.hasOwn(image.capsules, named)) return { title: named }
    let app: string | undefined
    const seen = new Set<string>()
    for (let at: string | undefined = named; at !== undefined && Object.hasOwn(image.capsules, at) && !seen.has(at); at = image.capsules[at].home?.capsule) {
      seen.add(at)
      if (image.capsules[at].renderer === 'app') { app = at; break }
    }
    return { title: capsuleTitle(image, locale, named), ...app !== undefined && { app: capsuleTitle(image, locale, app) } }
  }
  return { label: text(image, locale, definition.label_key), type: definition.value_type, ...resolved, choices, themes,
    refusals: errors.filter(error => error.capsule === target && error.setting === id).map(error => error.message),
    field: capsule.declaration.id, capsule: target, setting: id, personal, shared,
    misfit: value => settingMisfit(image, id, definition.value_type, value), ...limit && { limit, owner, locale } }
}

// Saving and resetting from setting fields: the store, each field's value while its save is pending, and each field's
// refusal. They live with the image view, not the field, so a live update that redraws the field keeps them.
export interface SettingEdits {
  store?: FoldStore
  pending: ReadonlyMap<string, unknown>
  errors: ReadonlyMap<string, string>
  // What the app's live regions say (SettingAnnouncer): the refusal of what the person just did (a save, a reset, a
  // value refused before sending, a theme file), and a tried theme accepted. Each has its turn, which changes with every
  // announcement, so the same words said again still change the region's text.
  spoken: Spoken
  // A number or text typed and not yet committed, so a live update that redraws its field doesn't drop it.
  drafts: ReadonlyMap<string, string>
  type: (field: BoundSetting, text: string) => void
  // The field's draft, which it gives up: committing it clears it.
  take: (field: BoundSetting) => string | undefined
  save: (field: BoundSetting, value: unknown) => void
  reset: (field: BoundSetting) => void
  // Reset all (ticket 2029): every personal value of the person on the field's bound capsule, in one change set.
  resetAll: (field: BoundSetting) => void
  // Make default (ticket 2373): the person's value becomes the shared value and theirs is removed, in one change set.
  makeDefault: (field: BoundSetting) => void
  // Goal 1: a theme tried from a file, checked by the store first and then saved; failure prefixes a refusal's reason,
  // and added is announced once it is saved.
  tryTheme: (field: BoundSetting, theme: Theme, failure: string, added: string) => void
  refuse: (field: BoundSetting, message: string) => void
  // The address of each field's value being saved now (by field, as pending).
  saving: ReadonlyMap<string, { capsule: string; setting: string }>
  // The field whose Reset all has the keyboard, so the redrawn button takes it back after a live update.
  holding: { current?: string }
  // REQ-0010 step 5: the platform limit row that is open for a change (one at a time), and the line an accepted change
  // leaves at the foot of the page, with Undo and History. Both live here, so a live update's redraw keeps them.
  opened?: string
  open: (field?: string) => void
  notice?: { field: string; text: string; value: number; revision?: number }
  // Each limit's accepted value, shown until the store's next image carries it (an own value of platform.settings comes
  // with the image the store emits after the change), then let go.
  accepted: ReadonlyMap<string, number>
  release: (field: string) => void
  // A platform limit's new value: set_setting on platform.settings, made by the person (src/map-operations.ts), one
  // change set the store judges. A refusal is worded by explain from the store's report (its refusals' JSON); an
  // accepted change leaves its notice.
  setLimit: (field: BoundSetting, value: number, explain: (report: string | undefined, message: string) => string, accepted: string) => void
  // Undoes the notice's change: the store's undo of the revision set_setting reported, so a later change of the person's
  // (a fold, a bar opened) is not the one undone; without a revision, the person's last change, as the Map's Undo does.
  undoLast: (field: BoundSetting) => void
}
export interface Spoken { refusal: { text: string; turn: number }; added: { text: string; turn: number } }
const SILENT: Spoken = { refusal: { text: '', turn: 0 }, added: { text: '', turn: 0 } }
export const SettingEditContext = createContext<SettingEdits>({ pending: new Map(), errors: new Map(), spoken: SILENT, drafts: new Map(), saving: new Map(),
  holding: {}, type() {}, take: () => undefined, save() {}, reset() {}, resetAll() {}, makeDefault() {}, tryTheme() {}, refuse() {},
  open() {}, setLimit() {}, undoLast() {}, accepted: new Map(), release() {} })

// The person's own stored values on a capsule: personal scope, their profile. Shared, locale and override values and
// other people's never count.
const ownValues = (store: FoldStore | undefined, capsule: string) => store?.values?.filter(v => v.capsule === capsule &&
  v.scope === 'personal' && v.person === store.address.profile) ?? []
// How many settings of the capsule hold the person's own value: those the store keeps, and those being saved now, which
// a Reset all made meanwhile also removes (it waits for the save and reads the store first).
function ownCount(edits: SettingEdits, capsule: string) {
  const settings = new Set(ownValues(edits.store, capsule).map(v => v.setting))
  for (const at of edits.saving.values()) if (at.capsule === capsule) settings.add(at.setting)
  return settings.size
}

const without = <T,>(map: ReadonlyMap<string, T>, key: string) => {
  if (!map.has(key)) return map
  const next = new Map(map); next.delete(key); return next
}
// One write at a time, as folds and moves save (fold.tsx, stacking.tsx). Each names the stored revision and the world
// revision of the newest store snapshot, read again first when the previous write failed; after an accepted write the
// store is read again, so the field shows what it keeps. A refused or failed write shows its reason on its field.
// A field's message follows its newest action (a write, or a value refused before sending): a write that completes
// after a newer action on the same field leaves the message alone, so an earlier failure can't outlive a later save.
export function useSettingEdits(store?: FoldStore): SettingEdits {
  const [pending, setPending] = useState<ReadonlyMap<string, unknown>>(new Map())
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
  const [spoken, setSpoken] = useState<Spoken>(SILENT)
  // One region speaks at a time: saying one clears the other, so an old acceptance or refusal isn't left behind.
  const speak = (kind: keyof Spoken, text: string) => setSpoken(previous => ({
    refusal: kind === 'refusal' ? { text, turn: previous.refusal.turn + 1 } : { ...previous.refusal, text: '' },
    added: kind === 'added' ? { text, turn: previous.added.turn + 1 } : { ...previous.added, text: '' } }))
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map())
  const [saving, setSaving] = useState<SettingEdits['saving']>(new Map())
  const [opened, setOpened] = useState<string>()
  const [notice, setNotice] = useState<SettingEdits['notice']>()
  const [accepted, setAccepted] = useState<ReadonlyMap<string, number>>(new Map())
  const holding = useRef<string>()
  // Read by a commit straight after the keystroke that typed it, before React has drawn the new draft.
  const typing = useRef(new Map<string, string>())
  const latest = useRef(store), stale = useRef(false), queue = useRef(Promise.resolve()), writing = useRef(new Map<string, number>())
  const newest = useRef(new Map<string, number>())
  const act = (id: string) => { const n = (newest.current.get(id) ?? 0) + 1; newest.current.set(id, n); return n }
  const seen = useRef(store)
  useLayoutEffect(() => {
    if (store === seen.current) return
    seen.current = store
    latest.current = store
  }, [store])
  const write = (field: BoundSetting, draft: { value: unknown } | undefined, failure: string,
    send: (snapshot: FoldStore, revision: number | null) => Promise<void>) => {
    if (!latest.current) return
    const id = field.field, turn = act(id), last = () => newest.current.get(id) === turn
    writing.current.set(id, (writing.current.get(id) ?? 0) + 1)
    setErrors(previous => without(previous, id))
    // A new write replaces what the regions held, so neither keeps stale words browse mode could still reach; their turns
    // stay, so the same words said again still change the text.
    setSpoken(previous => previous.refusal.text || previous.added.text
      ? { refusal: { ...previous.refusal, text: '' }, added: { ...previous.added, text: '' } } : previous)
    if (draft) {
      setPending(previous => new Map(previous).set(id, draft.value))
      setSaving(previous => new Map(previous).set(id, { capsule: field.capsule, setting: field.setting }))
    }
    queue.current = queue.current.then(async () => {
      try {
        if (stale.current && latest.current?.refresh) {
          stale.current = false
          const read = await latest.current.refresh()
          if (!read) throw fault('cas.store.unread_before')
          latest.current = read
        }
        const start = latest.current!
        const revision = start.values?.find(v => v.capsule === field.capsule && v.setting === field.setting &&
          v.scope === 'personal' && v.person === start.address.profile)?.revision ?? null
        let world = start
        for (;;) {
          try { await send(world === start ? start : { ...start, revision: world.revision }, revision); break } catch (error) {
            // Refused only because the world moved past this snapshot: another part of the app saved meanwhile (a bar's
            // opening counts, a fold) before its read reached the field. Read again and send against the newest world,
            // with the values and their stored revisions as this write began, so a change to any value it touches made
            // since is still refused. A read that brings no newer world means the refusal stands.
            if (!/\bR_WORLD_REVISION\b/.test((error as Error).message) || !world.refresh) throw error
            const read = await world.refresh()
            if (!read || read.revision <= world.revision) throw error
            latest.current = world = read
          }
        }
        stale.current = true
        const read = await world.refresh?.()
        if (read) { latest.current = read; stale.current = false }
        if (last()) setErrors(previous => without(previous, id))
      } catch (error) {
        stale.current = true
        if (last()) {
          const message = [failure, (error as Error).message].filter(Boolean).join(' ')
          setErrors(previous => new Map(previous).set(id, message))
          speak('refusal', message)
        }
      } finally {
        const left = writing.current.get(id)! - 1
        writing.current.set(id, left)
        if (!left) { setPending(previous => without(previous, id)); setSaving(previous => without(previous, id)) }
      }
    })
  }
  return {
    store, pending, errors, spoken, drafts, saving, holding, opened, notice, accepted,
    open: field => setOpened(field),
    release: field => setAccepted(previous => without(previous, field)),
    // One change set through the same set_setting the agent's tool makes, made by the person; the store's report of a
    // refusal is kept from the call (heard) so the field can say which app keeps more.
    setLimit: (field, value, explain, accepted) => write(field, { value }, '', async snapshot => {
      let report: string | undefined
      const result = await runOperation(snapshot.address, 'set_setting', { capsule: field.capsule, setting: field.setting, value },
        undefined, field.locale ?? 'en-GB', error => { report = error.reason })
      if (result.isError) throw Error(explain(report, result.content[0]?.text ?? ''))
      setAccepted(previous => new Map(previous).set(field.field, value))
      setOpened(open => open === field.field ? undefined : open)
      let revision: unknown
      try { revision = (JSON.parse(result.content[0]?.text ?? '') as { revision?: unknown }).revision } catch { revision = undefined }
      setNotice({ field: field.field, text: accepted, value, ...Number.isInteger(revision) && { revision: revision as number } })
    }),
    undoLast: field => {
      const revision = notice?.field === field.field ? notice.revision : undefined
      write(field, undefined, '', async snapshot => {
        setNotice(undefined)
        setAccepted(previous => without(previous, field.field))
        if (revision !== undefined) return undoChangeSet(snapshot.address, revision)
        const result = await runOperation(snapshot.address, 'undo', {}, undefined, field.locale ?? 'en-GB')
        if (result.isError) throw Error(result.content[0]?.text ?? '')
      })
    },
    type: (field, text) => { typing.current.set(field.field, text); setDrafts(previous => new Map(previous).set(field.field, text)) },
    take: field => {
      const text = typing.current.get(field.field)
      typing.current.delete(field.field)
      setDrafts(previous => without(previous, field.field))
      return text
    },
    save: (field, value) => write(field, { value }, catalogue('cas.field.not_saved'), (snapshot, revision) =>
      saveSettings(snapshot.address, snapshot.revision, [{ capsule: field.capsule, setting: field.setting, value,
        replaces_revision: revision }], catalogue('cas.intent.set', { capsule: field.capsule, setting: field.setting }))),
    reset: field => write(field, undefined, catalogue('cas.field.not_reset'), (snapshot, revision) => {
      if (revision === null) throw fault('cas.field.no_own')
      return resetSetting(snapshot.address, snapshot.revision, [{ capsule: field.capsule, setting: field.setting, revision }],
        catalogue('cas.intent.reset', { capsule: field.capsule, setting: field.setting }))
    }),
    // The values come from the newest snapshot, each with its stored revision, so the one change set removes exactly
    // what the store keeps for the person on that capsule.
    resetAll: field => write(field, undefined, catalogue('cas.field.not_reset_all'), snapshot => {
      const own = ownValues(snapshot, field.capsule)
      if (!own.length) throw fault('cas.field.no_own_all')
      return resetSetting(snapshot.address, snapshot.revision, own.map(v => ({ capsule: v.capsule, setting: v.setting,
        revision: v.revision })), catalogue('cas.intent.reset_all', { capsule: field.capsule }))
    }),
    // The person's value and both stored revisions come from the newest snapshot, so the change set replaces exactly the
    // shared value the store keeps and removes exactly the person's.
    makeDefault: field => write(field, undefined, catalogue('cas.field.not_default'), (snapshot, revision) => {
      const mine = snapshot.values?.find(v => v.capsule === field.capsule && v.setting === field.setting &&
        v.scope === 'personal' && v.person === snapshot.address.profile)
      if (!mine || revision === null) throw fault('cas.field.no_own_default')
      const common = snapshot.values?.find(v => v.capsule === field.capsule && v.setting === field.setting && v.scope === 'shared')
      return makeDefault(snapshot.address, snapshot.revision, { capsule: field.capsule, setting: field.setting, value: mine.value,
        replaces_revision: common?.revision ?? null, revision }, catalogue('cas.intent.make_default', { capsule: field.capsule, setting: field.setting }))
    }),
    // A check-only run first, so a refused theme writes nothing; then the same set saved for real at the same revision.
    tryTheme: (field, theme, failure, added) => write(field, undefined, failure, async snapshot => {
      await tryTheme(snapshot.address, snapshot.revision, theme, true)
      await tryTheme(snapshot.address, snapshot.revision, theme, false)
      speak('added', added)
    }),
    refuse: (field, message) => {
      act(field.field)
      setErrors(previous => new Map(previous).set(field.field, message))
      speak('refusal', message)
    },
  }
}

// A typed number or text, read as the setting's value: a number must be a whole number in plain digits.
function typed(type: Fields, entered: string): { value: unknown } | { refused: string } {
  if (type.kind !== 'int') return { value: entered }
  return /^-?[0-9]+$/.test(entered.trim()) ? { value: Number(entered.trim()) }
    : { refused: catalogue('cas.field.not_whole', { value: JSON.stringify(entered) }) }
}

// inverted (the renderer's prop) draws a switch on while its setting is off: an Edit layout switch edits layout.locked.
function Control({ field, id, described, editable, inverted = false }: { field: BoundSetting; id: string; described: string; editable: boolean; inverted?: boolean }) {
  const edits = useContext(SettingEditContext)
  // A number or text being typed; it's committed on Enter or when the control is left, once. The draft lives with the
  // image view, so a live update that redraws the field keeps it, and the redrawn control takes the keyboard back: a
  // draft means it was being typed in, since leaving it commits.
  const entered = edits.drafts.get(field.field)
  const typedIn = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (edits.drafts.has(field.field) && (!active || active === document.body)) typedIn.current?.focus({ preventScroll: true })
  }, []) // only when the control is drawn: a draft typed into it since already has its focus
  const { type } = field
  const value = edits.pending.has(field.field) ? edits.pending.get(field.field) : field.value
  const submit = (next: unknown) => {
    if (Object.is(next, field.value) && !edits.pending.has(field.field)) return
    const why = field.misfit(next)
    if (why) edits.refuse(field, catalogue('cas.field.refused', { reason: why }))
    else edits.save(field, next)
  }
  const enter = (text: string) => edits.type(field, text)
  const commit = () => {
    const text = edits.take(field)
    if (text === undefined) return
    const read = typed(type, text)
    if ('refused' in read) edits.refuse(field, read.refused)
    else submit(read.value)
  }
  const keyDown = (event: KeyboardEvent) => { if (event.key === 'Enter') commit() }
  const common = { id, disabled: !editable, 'aria-describedby': described }
  // A capsule is one focus stop, so an enabled editor is a focus stop of its own (as a closed bar's zone and a fold
  // control are): keys.ts would otherwise hand focus straight back to the field's capsule and typing would go
  // nowhere. A disabled editor can't take focus, so it isn't one.
  const keyboard = editable ? { 'data-focus-stop': '' } : {}
  if (type.kind === 'bool') return <input type="checkbox" role="switch" checked={inverted ? value !== true : value === true} {...common} {...keyboard}
    onChange={event => submit(inverted ? !event.target.checked : event.target.checked)} />
  if (type.kind === 'int') {
    const unit = typeof type.unit === 'string' ? units[type.unit] ?? type.unit : undefined
    return <><input type="number" step={1} min={typeof type.min === 'number' ? type.min : undefined}
      max={typeof type.max === 'number' ? type.max : undefined} value={entered ?? (typeof value === 'number' ? value : '')} {...common}
      {...keyboard} ref={typedIn} onChange={event => enter(event.target.value)} onKeyDown={keyDown} onBlur={commit} />
      {unit && <span className="setting-unit">{unit}</span>}</>
  }
  if (field.choices) {
    const options = field.choices
    return <select value={String(value)} {...common} {...keyboard}
      onChange={event => { const picked = options.find(option => String(option.value) === event.target.value); if (picked) submit(picked.value) }}>
      {options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}</select>
  }
  if (type.kind !== 'text') {
    // Other value types have no editor yet: their value shows as JSON and isn't edited here.
    return <input type="text" value={JSON.stringify(value) ?? ''} readOnly {...common} disabled />
  }
  return <input type="text" value={entered ?? (typeof value === 'string' ? value : '')} {...common} {...keyboard}
    ref={typedIn} onChange={event => enter(event.target.value)} onKeyDown={keyDown} onBlur={commit} />
}

// The field's parts, below its title heading (src/renderers.tsx), which appearance.show_title hides as on any capsule.
// Issue #659: a field drawn as a toolbar, bound to an on or off setting, is a bar at the foot of the screen while that setting
// is on (counted as its inverted prop says): its title, its hint_key line, Undo and Done. Undo undoes the person's newest
// change set saved since the setting went on, one at a time, through the store's own undo; Done turns the setting off.
// Without a store there is nothing to undo. CAS's shell holds one bound to its layout.locked (Editing the layout).
const BAR_WORDS = { undo: 'cas.editing.undo', done: 'cas.editing.done', none: 'cas.editing.none' } as const
function SettingBar({ view, field, off }: { view: RendererView; field: BoundSetting; off: boolean }) {
  const edits = useContext(SettingEditContext)
  const say = (key: string) => { try { return view.word(key) } catch { return catalogue(key) } }
  const hint =typeof view.inputs.hint_key === 'string' ? view.word(view.inputs.hint_key) : undefined
  const store = edits.store, saving = edits.pending.has(field.field)
  // The store's revision once the switch's own save has landed: change sets after it are the edit's.
  const [since, setSince] = useState<number>()
  useEffect(() => { if (!saving && since === undefined && store) setSince(store.revision) }, [saving, since, store])
  const skip = useRef(new Set<number>())
  const [said, setSaid] = useState<string>()
  const [busy, setBusy] = useState(false)
  const undo = async () => {
    if (!store || since === undefined || busy) return
    setBusy(true); setSaid(undefined)
    try {
      const own = (await loadHistory(store.address, 20)).filter(entry => entry.revision > since && entry.made_by.id === store.address.profile
        && !skip.current.has(entry.revision))
      if (!own.length) { setSaid(say(BAR_WORDS.none)); return }
      skip.current.add(own[0].revision)
      await undoChangeSet(store.address, own[0].revision)
      // The undo is a change set of its own: it is never undone in turn.
      const [made] = await loadHistory(store.address, 1)
      if (made) skip.current.add(made.revision)
      await store.refresh?.().catch(() => undefined)
    } catch (error) { setSaid((error as Error).message) }
    finally { setBusy(false) }
  }
  const icon = view.readSetting('appearance.icon')
  return <div className="editing-bar" role="region" aria-label={view.title} {...view.part('value')}>
    {typeof icon === 'string' && icon !== 'capsule' && <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor(icon)}</svg>}
    <strong {...view.part('label')}>{view.title}</strong>
    {(said ?? hint) && <span className="editing-hint">{said ?? hint}</span>}
    <button type="button" className="editing-undo" data-focus-stop="" disabled={!store || busy} onClick={() => void undo()}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{glyphFor('undo')}</svg>{say(BAR_WORDS.undo)}</button>
    <button type="button" className="editing-done" data-focus-stop="" onClick={() => edits.save(field, off)}>{say(BAR_WORDS.done)}</button>
  </div>
}

// REQ-0010 step 5 (ARC-0007 point 5): a platform limit, bound to platform.settings/<setting id>, drawn as one row of the
// Platform limits section: its label, its value, where the value sits along its range (a dashed end for a ceiling with no
// measurement or source behind it, red at the ceiling, a tick for the default once the world moved it), its ceiling and
// its evidence. Every number, word and range comes from the setting's catalogue definition and text keys. Pressing the
// row opens it: New value (committed with Enter, Escape closes), the range and who set it, a refusal, where the ceiling
// came from (the evidence's note or how it will be measured) and what happens when an app reaches it. A change is
// set_setting on platform.settings made by the person (edits.setLimit), one change set the store judges; a refusal says
// the range, or names the app that keeps more, and nothing changes. An accepted change leaves a line at the page's foot
// with Undo (the person's undo) and History.
const STOP = <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="M5.5 10.5l5-5" /></svg>
const CHECK = <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
const EVIDENCE_GLYPH: Record<string, ReactElement> = {
  measured: CHECK,
  source: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h8v11H4zM6 13.5v-11" /></svg>,
  unproven: <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2h4M6.8 2v4L3 13h10L9.2 6V2" /></svg>,
}
function LimitRow({ v, field }: { v: RendererView; field: BoundSetting }) {
  const edits = useContext(SettingEditContext), id = useId()
  const limit = field.limit!, locale = field.locale ?? 'en-GB'
  const say = (key: string, values?: Record<string, string | number>) => {
    let words: string
    try { words = v.word(key) } catch { words = catalogue(key) }
    return values ? words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all) : words
  }
  const held = edits.accepted.get(field.field)
  const value = edits.pending.has(field.field) ? Number(edits.pending.get(field.field)) : held ?? (typeof field.value === 'number' ? field.value : limit.default)
  const world = field.layer === 'own' || edits.pending.has(field.field) || held !== undefined
  // Once the image carries the accepted value, the field's own value shows again.
  useEffect(() => { if (held !== undefined && field.value === held) edits.release(field.field) }, [held, field.value])
  const top = value >= limit.max
  // The line's narrow columns take the short form; the title, the open row and every message write the exact value.
  const [num, unit] = shortAmount(limit, value, locale, say), [maxNum, maxUnit] = shortAmount(limit, limit.max, locale, say)
  const written = (n: number) => amountText(limit, n, locale, say)
  const kind = limit.evidence.kind
  const who = say(world ? 'cas.limit.world' : 'cas.limit.default')
  const open = edits.opened === field.field
  const toggle = () => edits.open(open ? undefined : field.field)
  const evidence = say(`cas.limit.evidence.${kind}`)
  const summary = say('cas.limit.summary', { label: field.label, value: written(value), min: written(limit.min), max: written(limit.max), who, evidence })
  const refusals = [...field.refusals, ...(edits.errors.has(field.field) ? [edits.errors.get(field.field)!] : [])]
  // The base unit a new value is typed in: bytes, ms or a plain count.
  const baseUnit = /_bytes$/.test(limit.id) ? say('cas.limit.unit.bytes') : limit.unit === 'ms' ? say('cas.limit.unit.ms') : ''
  const n = (x: number) => x.toLocaleString(locale)
  // The store's refusal in the row's words: past the range says the range; a capsule elsewhere that keeps or declares
  // more names its app; anything else is the store's own reason.
  const explain = (typed: number) => (report: string | undefined, message: string) => {
    const unchanged = say('cas.limit.unchanged')
    if (typed > limit.max) return `${say('cas.limit.above', { value: n(typed), max: n(limit.max) })} ${unchanged}`
    if (typed < limit.min) return `${say('cas.limit.below', { value: n(typed), min: n(limit.min) })} ${unchanged}`
    let parsed: unknown
    try { parsed = report === undefined ? undefined : JSON.parse(report) } catch { parsed = undefined }
    const refused = (parsed as { refusals?: { capsule?: unknown; message?: unknown }[] } | undefined)?.refusals ?? []
    const elsewhere = refused.find(r => typeof r.capsule === 'string' && r.capsule !== field.capsule)
    if (elsewhere && typeof elsewhere.capsule === 'string') {
      const named = field.owner!(elsewhere.capsule), count = /^\w+ (\d+) is above/.exec(String(elsewhere.message ?? ''))?.[1]
      if (count !== undefined) return `${say('cas.limit.kept', { app: named.app ?? named.title, capsule: named.title, count: n(Number(count)) })} ${unchanged}`
    }
    return `${message} ${unchanged}`
  }
  const commit = (input: HTMLInputElement) => {
    const entered = input.value.replace(/[\s,]/g, '')
    if (!/^-?[0-9]+$/.test(entered)) { edits.refuse(field, catalogue('cas.field.not_whole', { value: JSON.stringify(input.value) })); return }
    const next = Number(entered)
    if (next === value && !edits.pending.has(field.field)) return
    edits.setLimit(field, next, explain(next), say('cas.limit.saved', { label: field.label, value: written(next) }))
  }
  const draft = edits.drafts.get(field.field)
  // The line an accepted change left, while the field still shows the value it reports (an undo elsewhere ends it).
  const notice = edits.notice?.field === field.field && (held !== undefined || field.value === edits.notice.value) ? edits.notice.text : undefined
  const history = useMemo(() => v.world && Object.keys(v.world.image.capsules).sort().find(each => v.world!.image.capsules[each].renderer === 'history'), [v.world])
  const note = kind === 'unproven' ? limit.evidence.measure_key : limit.evidence.note_key
  const checked = dateWords(limit.evidence.checked, locale)
  const editor = `${id}value`
  // The line an accepted change leaves sits at the foot of the window, lined up with the page's content.
  const row = useRef<HTMLDivElement>(null), [left, setLeft] = useState<number>()
  useLayoutEffect(() => {
    if (notice === undefined) return
    const page = row.current?.closest('.host-main')?.getBoundingClientRect()
    if (page) setLeft(page.left)
  }, [notice])
  return <div ref={row} className="limit-row" data-limit-row={field.setting} data-limit-section={limit.section} data-evidence={kind}
    data-world={world ? '' : undefined} data-at={top ? '' : undefined} data-open={open ? '' : undefined}>
    <button type="button" className="limit-line" data-focus-stop="" aria-expanded={open} aria-label={summary} title={summary}
      onClick={toggle}>
      <span className="limit-name" {...v.part('label')}>{field.label}</span>
      <span className="limit-value" {...v.part('value')}>{num}{unit && <em>{unit}</em>}</span>
      <span className="limit-track" aria-hidden="true"><i className="limit-rail" /><i className="limit-fill" style={{ width: `${along(limit, value)}%` }} />
        <i className="limit-cap" />{world && <i className="limit-default" style={{ left: `${along(limit, limit.default)}%` }} />}
        <i className="limit-knob" style={{ left: `${along(limit, value)}%` }} /></span>
      <span className="limit-max">{top && STOP}<span><span data-filled="">{maxNum}</span>{maxUnit && <>{' '}<span data-word="">{maxUnit}</span></>}</span></span>
      <span className="limit-chip" {...v.part('provenance_tag')}>{EVIDENCE_GLYPH[kind]}{evidence}</span>
    </button>
    {open && <div className="limit-edit">
      <div className="limit-field"><label htmlFor={editor}>{say('cas.limit.new_value')}</label>
        <input id={editor} type="text" inputMode="numeric" autoFocus data-focus-stop="" aria-invalid={refusals.length > 0}
          disabled={!edits.store} value={draft ?? n(value)} onChange={event => edits.type(field, event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); edits.take(field); commit(event.currentTarget) }
            else if (event.key === 'Escape') { event.preventDefault(); edits.take(field); edits.open(undefined) }
          }} />
        {baseUnit && <span className="limit-unit">{baseUnit}</span>}</div>
      <div className="limit-range">{say(world ? 'cas.limit.range.world' : 'cas.limit.range.default',
        { min: written(limit.min), max: written(limit.max), default: written(limit.default) })}</div>
      {!edits.store && <p className="limit-refused" {...v.part('refusal')}>{reason(v, READ_ONLY.no_store)}</p>}
      {refusals.length > 0 && <div className="limit-refused" role="alert" {...v.part('refusal')}>{STOP}<div>{refusals.join(' ')}</div></div>}
      <div className="limit-why"><h5>{say('cas.limit.where', { max: written(limit.max) })}</h5>
        {note !== undefined && <p>{say(note)}</p>}
        {limit.evidence.ref !== undefined && <p className="limit-ref">{say(kind === 'measured' ? 'cas.limit.measured_on' : 'cas.limit.source_on',
          { date: checked ?? '', ref: limit.evidence.ref })}</p>}</div>
      <div className="limit-reach"><h5>{say('cas.limit.reach')}</h5>
        <p>{say('cas.limit.reach.text', { label: field.label, value: written(value) })}</p></div>
    </div>}
    {notice !== undefined && <div className="limit-notice" role="status" style={left === undefined ? undefined : { left }}>{CHECK}<span>{notice}</span><span className="limit-notice-more">{say('cas.limit.checked')}</span>
      <button type="button" data-focus-stop="" onClick={() => edits.undoLast(field)}>{say('cas.limit.undo')}</button>
      {history && v.locate && <button type="button" data-focus-stop="" onClick={() => { v.locate!(history) }}>{say('cas.limit.history')}</button>}</div>}
  </div>
}

export function SettingField(v: RendererView) {
  const id = useId(), edits = useContext(SettingEditContext)
  // The engine resolves the binding before drawing and reports a bad one itself, so this is only a renderer drawn alone.
  const field = v.setting
  // Reset all isn't a Design part of its own, so useKeepFocus (live-store.ts) would give a live update's redraw of the
  // field to its capsule. The redrawn button takes the keyboard back itself, as a redrawn editor with a draft does.
  const all = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (field && edits.holding.current === field.field && (!active || active === document.body))
      all.current?.focus({ preventScroll: true })
  }, []) // only when the field is drawn: a button still on the page keeps its focus
  if (!field) return null
  // REQ-0010 step 5: a platform limit is a row of the Platform limits section.
  if (field.limit) return <LimitRow v={v} field={field} />
  const control = `${id}control`, provenance = `${id}provenance`, why = `${id}reason`, refusal = `${id}refusal`, whyNot = `${id}default`
  const blocked = !edits.store ? 'no_store' : field.personal === 'personal' ? undefined : field.personal
  const refusals = [...field.refusals, ...(edits.errors.has(field.field) ? [edits.errors.get(field.field)!] : [])]
  const described = [provenance, ...(blocked ? [why] : []), ...(refusals.length ? [refusal] : [])].join(' ')
  const resettable = !!edits.store && field.layer === 'personal' && !edits.pending.has(field.field)
  const own = ownCount(edits, field.capsule), allowed = !!edits.store && own > 0 && !edits.pending.has(field.field)
  // Why Make default is disabled, first reason first; none when it's enabled.
  const notDefault = !edits.store ? READ_ONLY.no_store : field.personal === 'locked' ? READ_ONLY.locked
    : !field.shared ? NOT_DEFAULT.not_shared : field.layer !== 'personal' ? NOT_DEFAULT.not_yours
    : edits.pending.has(field.field) ? NOT_DEFAULT.pending : undefined
  // Ticket 2497: the buttons' words are text keys, with no English stand-in. A key the table lacks throws here, so the
  // capsule's boundary shows "Missing text in <locale>." as its error, as a menu's missing word does.
  const inverted = v.inputs.inverted === true
  // Issue #659: drawn as a toolbar (a bar at the foot of the screen), it shows only while its on or off setting is on (inverted counts the setting off as on),
  // and Done saves the value that turns it off.
  if (v.form === 'toolbar') {
    if (field.type.kind !== 'bool') throw fault('cas.field.toolbar', { kind: String(field.type.kind) })
    const now = edits.pending.has(field.field) ? edits.pending.get(field.field) : field.value
    return (inverted ? now !== true : now === true) ? <SettingBar view={v} field={field} off={inverted} /> : null
  }
  // Issue #659: drawn as a control, it is its title and its editor only, as a switch in a navigation bar is; its
  // provenance, why it can't be changed and any refusal still describe the editor.
  if (v.form === 'control') return <div className="setting-field setting-control">
    {v.readSetting('appearance.icon') !== 'capsule' && typeof v.readSetting('appearance.icon') === 'string' &&
      <svg className="setting-glyph" viewBox="0 0 16 16" aria-hidden="true">{glyphFor(v.readSetting('appearance.icon') as string)}</svg>}
    <label htmlFor={control} {...v.part('label')}>{v.title}</label>
    <span className="setting-value" {...v.part('value')}>
      <Control field={field} id={control} described={described} editable={!blocked} inverted={inverted} /></span>
    <span id={provenance} hidden>{reason(v, layerNames[field.layer])}</span>
    {blocked && <span id={why} hidden>{reason(v, READ_ONLY[blocked])}</span>}
    {refusals.length > 0 && <span id={refusal} role="alert" className="setting-refusal">{refusals.join(' ')}</span>}
  </div>
  const words = { reset: v.word('cas.setting.reset'), all: v.word('cas.setting.reset_all').replaceAll('{count}', String(own)),
    makeDefault: v.word('cas.setting.make_default') }
  return <div className="setting-field">
    <label htmlFor={control} {...v.part('label')}>{field.label}</label>
    <span className="setting-value" {...v.part('value')}>
      <Control field={field} id={control} described={described} editable={!blocked} inverted={inverted} /></span>
    <span id={provenance} className="provenance-tag" {...v.part('provenance_tag')}>{reason(v, layerNames[field.layer])}</span>
    {blocked && <span id={why} className="setting-reason">{reason(v, READ_ONLY[blocked])}</span>}
    <button type="button" className="reset-link" disabled={!resettable} onClick={() => edits.reset(field)}
      {...(resettable ? { 'data-focus-stop': '' } : {})} {...v.part('reset_link')}>{words.reset}</button>
    {/* Not the reset_link part: a live update gives focus back to a part by name (useKeepFocus), which would be Reset.
        Focus moving elsewhere clears holding; a redraw removing the button moves it nowhere (no relatedTarget). */}
    <button ref={all} type="button" className="reset-link reset-all" disabled={!allowed} onClick={() => edits.resetAll(field)}
      onFocus={() => { edits.holding.current = field.field }}
      onBlur={event => { if (event.relatedTarget && edits.holding.current === field.field) edits.holding.current = undefined }}
      {...(allowed ? { 'data-focus-stop': '' } : {})}>{words.all}</button>
    {/* Its reason is announced as its description, not shown: most fields show no value of the person's, so a visible
        reason would sit under nearly every field. */}
    <button type="button" className="reset-link make-default" disabled={!!notDefault} onClick={() => edits.makeDefault(field)}
      {...(notDefault ? { 'aria-describedby': whyNot } : { 'data-focus-stop': '' })}>{words.makeDefault}</button>
    {notDefault && <span id={whyNot} hidden>{reason(v, notDefault)}</span>}
    {field.themes && <TryTheme v={v} field={field} why={blocked === 'no_store' ? why : undefined}
      refusal={refusals.length > 0 ? refusal : undefined} />}
    {/* Plain text, the controls' description. A refusal of what the person just did is spoken by SettingAnnouncer, which
        a redraw doesn't re-insert; a stored value that doesn't fit is its bound capsule's own alert, so isn't spoken here. */}
    {refusals.length > 0 && <p id={refusal} className="setting-refusal" {...v.part('refusal')}>{refusals.join(' ')}</p>}
  </div>
}

const THEME_ID = /^[a-z][a-z0-9_-]{0,63}$/
// A picked file's text, through FileReader, which every browser (and jsdom) has.
const readText = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error ?? fault('cas.field.file'))
  reader.readAsText(file)
})
// Goal 1: Try a theme…, under a field whose setting refers to a theme: a link-style button that opens the browser's file
// picker for a .json theme file (the input itself is hidden and out of the tab order; the button is the keyboard stop).
// The file is read here and refused at once, on the field, if it isn't JSON, isn't a theme document, names a theme the
// workspace already holds (a file never replaces a shipped or added theme, which every person shares), or its label_key
// isn't theme.<id> (so its name can't replace other text); otherwise the store checks it and then saves it. A refusal
// shows on the field, is the button's description while it's shown and is spoken by SettingAnnouncer's assertive region;
// an accepted theme is spoken by its polite one. Without a store the button is disabled and the field's reason says why.
function TryTheme({ v, field, why, refusal }: { v: RendererView; field: BoundSetting; why?: string; refusal?: string }) {
  const edits = useContext(SettingEditContext), picker = useRef<HTMLInputElement>(null)
  const words = { button: v.word('cas.setting.try_theme'), notJson: v.word('cas.setting.try_theme_not_json'),
    notTheme: v.word('cas.setting.try_theme_not_theme'), unreadable: v.word('cas.setting.try_theme_unreadable'), held: v.word('cas.setting.try_theme_held'),
    label: v.word('cas.setting.try_theme_label'),
    refused: v.word('cas.setting.try_theme_refused'), added: v.word('cas.setting.try_theme_added') }
  const picked = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    input.value = '' // the same file can be tried again
    if (!file) return
    let text: string, doc: unknown
    try { text = await readText(file) } catch { edits.refuse(field, words.unreadable.replaceAll('{file}', file.name)); return }
    try { doc = JSON.parse(text) } catch { edits.refuse(field, words.notJson.replaceAll('{file}', file.name)); return }
    let theme: Theme
    try {
      theme = readTheme(doc)
      if (!THEME_ID.test(theme.id)) throw fault('cas.field.theme_id')
    } catch { edits.refuse(field, words.notTheme.replaceAll('{file}', file.name)); return }
    if (field.themes!.held(theme.id)) { edits.refuse(field, words.held.replaceAll('{id}', theme.id)); return }
    if (theme.label_key !== `theme.${theme.id}`) { edits.refuse(field, words.label.replaceAll('{id}', theme.id)); return }
    // FAIL-0015: a tried theme names the default theme as its base unless it names one, so it keeps every token a later
    // release adds to the shipped themes.
    edits.tryTheme(field, { ...theme, based_on: theme.based_on ?? field.themes!.base }, words.refused, words.added.replaceAll('{name}', themeName(theme.id)).replaceAll('{field}', field.label))
  }
  // Enabled, a refusal on the field describes it; disabled, the field's reason why.
  const enabled = !!edits.store, describedBy = enabled ? refusal : why
  return <span className="try-theme">
    <button type="button" className="reset-link" disabled={!enabled} onClick={() => picker.current?.click()}
      {...(enabled ? { 'data-focus-stop': '' } : {})} {...(describedBy ? { 'aria-describedby': describedBy } : {})}>{words.button}</button>
    <input ref={picker} type="file" accept=".json,application/json" hidden tabIndex={-1}
      onChange={event => void picked(event.currentTarget)} />
  </span>
}

// Round 2 review: the setting fields' two live regions, drawn once beside the capsules (App.tsx), never inside them. A
// store update builds a new image and redraws every capsule; one drawn anew would re-insert a region drawn in its field,
// and a re-inserted alert is spoken again; these stay, so each speaks only when its text changes. Read by screen readers
// only: the field shows the same refusal, and an accepted theme shows as the new choice. Each turn toggles a trailing
// no-break space, so the same words said again still change the text. The Settings… dialog draws a second copy inside
// itself (settings-dialog.tsx), since a modal dialog makes the page's copy inert; each copy speaks only turns newer than
// its mount, so the dialog's never opens holding an old refusal.
export function SettingAnnouncer() {
  const { spoken } = useContext(SettingEditContext)
  const [mounted] = useState(() => ({ refusal: spoken.refusal.turn, added: spoken.added.turn }))
  const say = (kind: keyof Spoken) => {
    const { text, turn } = spoken[kind]
    return turn > mounted[kind] && text ? text + (turn % 2 ? '\u00a0' : '') : ''
  }
  return <>
    <span aria-live="assertive" aria-atomic="true" className="setting-announce" data-setting-announce="refusal">{say('refusal')}</span>
    <span aria-live="polite" aria-atomic="true" className="setting-announce" data-setting-announce="added">{say('added')}</span>
  </>
}
