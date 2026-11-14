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
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { glyphFor } from './forms'
import { loadHistory, undoChangeSet } from './store'
import { resolvedSetting, settingEntry, text, type AppImage, type Capsule, type Fields, type Layer } from './image'
import { makeDefault, resetSetting, saveSettings, settingDefinition, settingMisfit, themeName, tryTheme, type StoredValueError } from './store'
import { readTheme, type Theme } from './theme'
import type { FoldStore } from './fold'
import type { RendererView } from './renderers'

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
}

// The provenance tag's words for each layer: their text keys, and the English an image without them shows instead
// (ticket 2064). They say plainly whose value it is: "Yours" for the person's, "Set by this capsule" for its own.
const layerNames: Record<Layer, [string, string]> = {
  catalogue_default: ['cas.setting.layer.catalogue_default', 'Default'],
  type_default: ['cas.setting.layer.type_default', 'Type default'],
  own: ['cas.setting.layer.own', 'Set by this capsule'], shared: ['cas.setting.layer.shared', 'Shared'],
  personal: ['cas.setting.layer.personal', 'Yours'], global_override: ['cas.setting.layer.global_override', 'Set for everyone'] }
const units: Record<string, string> = { px: 'px', percent: '%' }
// The text keys of why a field can't be edited (packages/cas/frame/text.en-GB.json), and the English an image without
// them shows instead (as the move grip's name does).
const READ_ONLY: Record<Exclude<Personal, 'personal'> | 'no_store', [string, string]> = {
  no_store: ['cas.setting.no_store', 'Read-only without a store'],
  not_personal: ['cas.setting.not_personal', 'Can\'t take a personal value'],
  locked: ['cas.setting.locked', 'Locked by its type'], overridden: ['cas.setting.overridden', 'Pinned by a global override'] }
// Why Make default is disabled, beyond the reasons above: the same key-or-English pairs.
const NOT_DEFAULT = { not_shared: ['cas.setting.not_shared', 'Can\'t take a shared value'],
  not_yours: ['cas.setting.not_yours', 'Only your own value can become the default'],
  pending: ['cas.setting.pending', 'Waiting for the save to finish'] } satisfies Record<string, [string, string]>
const reason = (v: RendererView, [key, english]: [string, string]) => { try { return v.word(key) } catch { return english } }

export function boundSetting(image: AppImage, capsule: Capsule, locale: string, errors: StoredValueError[]): BoundSetting {
  const binding = capsule.family?.binding
  if (!binding) throw Error('This setting field has no setting binding.')
  if (binding.kind !== 'setting') throw Error(`A setting field binds a setting, not a ${binding.kind}.`)
  const key = /^([^/]+)\/([^/]+)$/.exec(binding.key)
  if (!key) throw Error(`The binding ${binding.key} is not <capsule id>/<setting id>.`)
  const [, target, id] = key
  const bound = Object.hasOwn(image.capsules, target) ? image.capsules[target] : undefined
  if (!bound) throw Error(`The bound capsule ${target} does not exist.`)
  const definition = settingDefinition(image, id) as (Fields & { value_type: Fields }) | undefined
  if (!definition) throw Error(`The bound setting ${id} does not exist.`)
  const resolved = resolvedSetting(image, bound, id)
  if (!resolved) throw Error(`${target}'s type turns ${id} off.`)
  if (typeof definition.label_key !== 'string') throw Error(`The setting ${id} has no label.`)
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
  return { label: text(image, locale, definition.label_key), type: definition.value_type, ...resolved, choices, themes,
    refusals: errors.filter(error => error.capsule === target && error.setting === id).map(error => error.message),
    field: capsule.declaration.id, capsule: target, setting: id, personal, shared,
    misfit: value => settingMisfit(image, id, definition.value_type, value) }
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
}
export interface Spoken { refusal: { text: string; turn: number }; added: { text: string; turn: number } }
const SILENT: Spoken = { refusal: { text: '', turn: 0 }, added: { text: '', turn: 0 } }
export const SettingEditContext = createContext<SettingEdits>({ pending: new Map(), errors: new Map(), spoken: SILENT, drafts: new Map(), saving: new Map(),
  holding: {}, type() {}, take: () => undefined, save() {}, reset() {}, resetAll() {}, makeDefault() {}, tryTheme() {}, refuse() {} })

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
          if (!read) throw Error('The store could not be read before saving.')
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
          const message = `${failure} ${(error as Error).message}`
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
    store, pending, errors, spoken, drafts, saving, holding,
    type: (field, text) => { typing.current.set(field.field, text); setDrafts(previous => new Map(previous).set(field.field, text)) },
    take: field => {
      const text = typing.current.get(field.field)
      typing.current.delete(field.field)
      setDrafts(previous => without(previous, field.field))
      return text
    },
    save: (field, value) => write(field, { value }, 'Not saved; the field shows the kept value.', (snapshot, revision) =>
      saveSettings(snapshot.address, snapshot.revision, [{ capsule: field.capsule, setting: field.setting, value,
        replaces_revision: revision }], `Set ${field.capsule}/${field.setting}`)),
    reset: field => write(field, undefined, 'Not reset; the field shows the kept value.', (snapshot, revision) => {
      if (revision === null) throw Error('There is no personal value to reset.')
      return resetSetting(snapshot.address, snapshot.revision, [{ capsule: field.capsule, setting: field.setting, revision }],
        `Reset ${field.capsule}/${field.setting}`)
    }),
    // The values come from the newest snapshot, each with its stored revision, so the one change set removes exactly
    // what the store keeps for the person on that capsule.
    resetAll: field => write(field, undefined, 'Not reset; the fields show the kept values.', snapshot => {
      const own = ownValues(snapshot, field.capsule)
      if (!own.length) throw Error('There are no personal values to reset.')
      return resetSetting(snapshot.address, snapshot.revision, own.map(v => ({ capsule: v.capsule, setting: v.setting,
        revision: v.revision })), `Reset all ${field.capsule}`)
    }),
    // The person's value and both stored revisions come from the newest snapshot, so the change set replaces exactly the
    // shared value the store keeps and removes exactly the person's.
    makeDefault: field => write(field, undefined, 'Not made the default; the field shows the kept value.', (snapshot, revision) => {
      const mine = snapshot.values?.find(v => v.capsule === field.capsule && v.setting === field.setting &&
        v.scope === 'personal' && v.person === snapshot.address.profile)
      if (!mine || revision === null) throw Error('There is no personal value to make the default.')
      const common = snapshot.values?.find(v => v.capsule === field.capsule && v.setting === field.setting && v.scope === 'shared')
      return makeDefault(snapshot.address, snapshot.revision, { capsule: field.capsule, setting: field.setting, value: mine.value,
        replaces_revision: common?.revision ?? null, revision }, `Make default ${field.capsule}/${field.setting}`)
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
    : { refused: `Not saved: ${JSON.stringify(entered)} is not a whole number.` }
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
    if (why) edits.refuse(field, `Not saved: ${why}.`)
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
const BAR_WORDS = { undo: ['cas.editing.undo', 'Undo'], done: ['cas.editing.done', 'Done'], none: ['cas.editing.none', 'Nothing to undo yet.'] } as const
function SettingBar({ view, field, off }: { view: RendererView; field: BoundSetting; off: boolean }) {
  const edits = useContext(SettingEditContext)
  const say = ([key, english]: readonly [string, string]) => { try { return view.word(key) } catch { return english } }
  const hint = typeof view.inputs.hint_key === 'string' ? view.word(view.inputs.hint_key) : undefined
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
    if (field.type.kind !== 'bool') throw Error(`A setting field drawn as a toolbar needs an on or off setting, not ${field.type.kind}.`)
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
  reader.onerror = () => reject(reader.error ?? Error('The file could not be read.'))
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
      if (!THEME_ID.test(theme.id)) throw Error('not a theme id')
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
