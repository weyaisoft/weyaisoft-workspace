// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0041 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 7 (REQ-0046): rolling a chosen set of capsules back to an earlier revision, from the History page (src/history.tsx).
// The panel under an entry reads the store's values as of that revision (src/store.ts settingValuesAsOf) and lists every
// capsule whose values the person may change that differ between then and now: their own personal values, and shared
// values where the image leaves the setting's shared layer open, as the store would allow them. Each row is checked to
// start with and says what changes; a capsule the log can't account for is disabled with the store's reason, never a guess.
// So is one whose rollback would newly hide it while Hide can't (protected, or its lifecycle.removable resolving false
// after the rollback): disabled with Hide's reason (src/shown.ts capsuleHideRefusal). undoHideRefusal checks History's Undo the same way.
// Values are compared and saved in the current setting catalogue's form: each value as of then carried forward through every
// catalogue step since (the store's forward), so a capsule only a step changed isn't listed, and nothing is put back in a
// form the catalogue no longer has (REQ-0046). Roll back saves one change set (src/store.ts saveRollback) that makes
// exactly the chosen capsules' values what they were then and touches nothing else; a refusal shows in the panel and saves
// nothing.
// Goal 24c (REQ-0046): the panel also lists every capsule a change set put or deleted since (the store's rollback plan,
// src/store.ts rollbackPlan): added since (rolling back removes it), removed since (puts it back) or changed since (puts its
// definition back as it was), and disabled with the store's reason when the log can't give its definition then. When
// the chosen rows include one, the panel asks the store what rolling them back takes and lists the capsules it adds so no
// reference breaks (one still naming a capsule that goes, or one a definition put back names), with the reference, or
// shows why the store's check refuses it and saves nothing. Roll back then saves through the store's rollback_capsules,
// which adds the same capsules and checks it all as one change set.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { resolvedSetting, settingEntry, text, type AppImage, type Fields } from './image'
import { capsuleTitle, NAME } from './rename'
import { capsuleHideRefusal, SHOWN } from './shown'
import type { FoldStore } from './fold'
import { rollbackPlan, saveRollback, settingDefinition, settingValuesAsOf, withStoredValues, type ForwardValue, type PlannedCapsule, type RollbackPlan,
  type StoredValue, type UnknownValue } from './store'

type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)
// The text keys of the panel's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
export const ROLLBACK_WORDS = {
  open: ['cas.history.rollback', 'Roll back to here…'], label: ['cas.history.rollback.label', 'Roll back to here… (revision {revision})'],
  title: ['cas.history.rollback.title', 'Roll back to revision {revision}'],
  loading: ['cas.history.rollback.loading', 'Reading the values as of revision {revision}…'],
  failed: ['cas.history.rollback.failed', 'The values as of revision {revision} could not be read: {reason}'],
  none: ['cas.history.rollback.none', 'Nothing you can change differs from revision {revision}.'],
  change: ['cas.history.rollback.change', '{setting} {now} → {then}'], unset: ['cas.history.rollback.unset', 'none'],
  secret: ['cas.history.rollback.secret', '{setting} (a secret; its values stay hidden)'],
  unknown: ['cas.history.rollback.unknown', 'Can\'t roll back {setting}. {reason}.'],
  save: ['cas.history.rollback.save', 'Roll back'], cancel: ['cas.history.rollback.cancel', 'Cancel'],
  refused: ['cas.history.rollback.refused', 'Not rolled back. {reason}'],
  fresh: ['cas.history.rollback.new', 'New since you opened this'],
  before: ['cas.history.rollback.before', 'Roll back to before revision {revision}…'],
  one: ['cas.history.rollback.intent.one', 'Roll back {title} to revision {revision}'],
  many: ['cas.history.rollback.intent.many', 'Roll back {count} capsules to revision {revision}'],
  added: ['cas.history.rollback.definition.added', 'Added since; rolling back removes it'],
  removed: ['cas.history.rollback.definition.removed', 'Removed since; rolling back puts it back'],
  changed: ['cas.history.rollback.definition.changed', 'Its definition changed since; rolling back puts it back as it was'],
  lost: ['cas.history.rollback.definition.unknown', 'Can\'t roll back its definition. {reason}.'],
  planning: ['cas.history.rollback.planning', 'Checking what else rolling back needs…'],
  unplanned: ['cas.history.rollback.plan.failed', 'What else rolling back needs couldn\'t be checked: {reason}'],
  unlisted: ['cas.history.rollback.unlisted', 'The capsules changed since revision {revision} couldn\'t be listed: {reason}'],
  blocked: ['cas.history.rollback.blocked', 'This can\'t be rolled back as chosen. {reason}'],
  also: ['cas.history.rollback.also', 'Also rolled back, so no reference breaks:'],
  refers: ['cas.history.rollback.also.refers', '{title} ({capsule}) - its {field} names {other}, which goes'],
  needed: ['cas.history.rollback.also.needed', '{title} ({capsule}) - {other}\'s {field} names it as it was then'],
} satisfies Record<string, [string, string]>

export interface AsOf { revision: number; values: StoredValue[]; unknown: UnknownValue[]; forward: ForwardValue[] }
export type Address = { capsule: string; setting: string; scope: string; person?: string; locale?: string }
// A stored value's address, as the store's setting_id keys it: a person only for a personal value, a locale for a locale one.
export const addressOf = (v: Address) => JSON.stringify([v.capsule, v.setting, v.scope, v.scope === 'personal' ? v.person ?? null : null,
  v.scope === 'locale' ? v.locale ?? null : null])
// Just a stored value's address fields, as addressOf keys them.
const addressFields = (v: Address): Address => ({ capsule: v.capsule, setting: v.setting, scope: v.scope,
  ...(v.scope === 'personal' ? { person: v.person } : {}), ...(v.scope === 'locale' ? { locale: v.locale } : {}) })
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v !== null && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted((v as Fields)[k])])) : v
export const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

// Whether the profile may change the value at an address: its own personal value, or a shared one, where the setting allows
// that scope, the capsule's type doesn't turn it off or lock it, and the image leaves that layer open (capc's value check,
// policy.rs value_unit, as the store applies it). A capsule the image no longer has can't be changed.
function mayChange(image: AppImage, profile: string, v: Address) {
  if (v.scope === 'personal' ? v.person !== profile : v.scope !== 'shared') return false
  const capsule = Object.hasOwn(image.capsules, v.capsule) ? image.capsules[v.capsule] : undefined
  const entry = capsule && settingEntry(image, capsule, v.setting)
  const scopes = settingDefinition(image, v.setting)?.scopes, slot = entry?.layers?.[v.scope] as Fields | undefined
  return !!entry && entry.policy !== 'off' && entry.policy !== 'locked' && Array.isArray(scopes) && scopes.includes(v.scope) &&
    !!slot && !Object.hasOwn(slot, 'closed')
}
export const label = (image: AppImage, locale: string, setting: string) => {
  const key = (settingDefinition(image, setting) as Fields | undefined)?.label_key
  try { return typeof key === 'string' ? text(image, locale, key) : setting } catch { return setting }
}
// What a setting of the capsule resolves to with the given stored values in its store layers instead of the drawn ones.
function resolvedWith(image: AppImage, profile: string, id: string, setting: string, values: readonly StoredValue[]) {
  const capsule = structuredClone(image.capsules[id]), entry = capsule.settings?.[setting]
  for (const layer of ['shared', 'personal', 'global_override']) delete (entry?.layers?.[layer] as Fields | undefined)?.value
  const { image: then } = withStoredValues({ ...image, capsules: { ...image.capsules, [id]: capsule } },
    values.filter(v => v.capsule === id && v.setting === setting), profile)
  return resolvedSetting(then, then.capsules[id], setting)?.value
}

// The image with the capsule's changed settings resolving as rolling its changes back leaves them: their stored layers hold
// the values now that the rollback doesn't touch, and the values then of those it does.
function rolledBack(image: AppImage, profile: string, id: string, changes: readonly RollbackChange[], now: readonly StoredValue[]) {
  const capsule = structuredClone(image.capsules[id]), settings = new Set(changes.map(c => c.setting))
  for (const setting of settings) for (const layer of ['shared', 'personal', 'global_override'])
    delete (capsule.settings?.[setting]?.layers?.[layer] as Fields | undefined)?.value
  const changed = new Set(changes.map(addressOf))
  const values = [...now.filter(v => v.capsule === id && settings.has(v.setting) && !changed.has(addressOf(v))),
    ...changes.flatMap(c => c.then ? [c.then] : [])]
  return withStoredValues({ ...image, capsules: { ...image.capsules, [id]: capsule } }, values, profile).image
}

// Why undoing a change set would newly hide a capsule while Hide can't (src/history.tsx): its title and Hide's reason, or
// none. before and after are the values as of the revision before the change set and as of it, so the addresses whose
// value (or, for an override, whether it is enabled) differs between them are the ones it changed. Undo puts each back as
// it was before (crates/capsule-store undo_change_set) and refuses unless each still holds what the change set left, so a
// capsule with a placement.shown among them is drawn with those values back over the values now.
export function undoHideRefusal(image: AppImage, locale: string, word: Word, profile: string, now: readonly StoredValue[],
  before: readonly StoredValue[], after: readonly StoredValue[]): string | undefined {
  const was = new Map(before.map(v => [addressOf(v), v])), left = new Map(after.map(v => [addressOf(v), v]))
  const changes = new Map<string, RollbackChange[]>()
  for (const key of new Set([...was.keys(), ...left.keys()])) {
    const old = was.get(key), set = left.get(key), v = (old ?? set)!
    if (old && set && same(old.value, set.value) && old.enabled === set.enabled) continue
    changes.set(v.capsule, [...changes.get(v.capsule) ?? [], { ...addressFields(v), ...(old ? { then: old } : {}) }])
  }
  for (const [id, c] of [...changes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    if (c.some(x => x.setting === SHOWN) && Object.hasOwn(image.capsules, id)) {
      const hidden = capsuleHideRefusal(word, image, rolledBack(image, profile, id, c, now), id)
      if (hidden) { let title = id; try { title = capsuleTitle(image, locale, id) } catch { /* the id stands in */ } return `${title}: ${hidden}` }
    }
  return undefined
}

// One value a rollback changes: as it is stored now, and as it was then (none: removed since, or put since).
export interface RollbackChange extends Address { now?: StoredValue; then?: StoredValue }
// One capsule the panel lists: its changes, what they do in words, and why the log can't account for it (none: it can go back).
// definition: how its definition differs from then, when a change set put or deleted it since (goal 24c).
export interface RollbackRow { capsule: string; title: string; changes: RollbackChange[]; line: string; unknown: string[]
  definition?: 'added' | 'removed' | 'changed' }
// The capsules whose values the profile may change that differ between as of a revision and now, by capsule id, each with
// its changes in address order. Each value then is taken in its current form (asOf.forward): one a step since retired has
// none, so it is as if absent then. A value the log can't give, or whose current form can't be worked out, isn't compared:
// its capsule is listed with the store's reason. A catalogue step's marker that it retired values from before the log (no
// capsule) goes on each listed capsule with a change of that setting. Each capsule the store's plan lists (`listed`, goal
// 24c) is listed too, with how its definition differs: one added and removed since differs in nothing and isn't, and one
// whose definition then the log can't give is listed with the store's reason.
// The values as of a revision in the current catalogue's form, and what the log can't give or can't carry forward, by
// address with the store's reason. A value a step since retired is left out, as if absent then.
export function currentForm(asOf: AsOf) {
  const unknown = new Map<string, Address & { reason: string }>()
  for (const u of asOf.unknown) if (u.capsule) unknown.set(addressOf(u), u)
  const values: StoredValue[] = []
  asOf.values.forEach((v, n) => {
    const current = asOf.forward[n]
    if ('value' in current) values.push(current.value)
    else if ('reason' in current) unknown.set(addressOf(v), { ...v, reason: current.reason })
  })
  return { values, unknown }
}
export function rollbackRows(image: AppImage, locale: string, word: Word, profile: string, now: readonly StoredValue[], asOf: AsOf,
  listed: readonly PlannedCapsule[] = []): RollbackRow[] {
  const may = (v: Address) => mayChange(image, profile, v)
  const why = (setting: string, reason: string) => fill(said(word, ROLLBACK_WORDS.unknown), { setting: label(image, locale, setting), reason })
  const { values: then, unknown } = currentForm(asOf)
  const pairs = new Map<string, RollbackChange>()
  for (const [side, values] of [['now', now], ['then', then]] as const)
    for (const v of values.filter(may)) {
      const key = addressOf(v), pair = pairs.get(key) ?? addressFields(v)
      pairs.set(key, { ...pair, [side]: v })
    }
  const rows = new Map<string, { changes: RollbackChange[]; unknown: string[] }>()
  const row = (id: string) => rows.get(id) ?? rows.set(id, { changes: [], unknown: [] }).get(id)!
  for (const [key, pair] of [...pairs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    if (!unknown.has(key) && !(pair.now && pair.then && same(pair.now.value, pair.then.value))) row(pair.capsule).changes.push(pair)
  for (const u of [...unknown.values()].sort((a, b) => addressOf(a) < addressOf(b) ? -1 : 1)) if (may(u)) row(u.capsule).unknown.push(why(u.setting, u.reason))
  for (const u of asOf.unknown) if (!u.capsule)
    for (const r of rows.values()) if (r.changes.some(c => c.setting === u.setting)) r.unknown.push(why(u.setting, u.reason))
  const definitions = new Map<string, NonNullable<RollbackRow['definition']>>()
  for (const c of listed)
    if (c.then === 'unknown') row(c.id).unknown.push(fill(said(word, ROLLBACK_WORDS.lost), { reason: c.reason ?? '' }))
    else if (c.now || c.then === 'present') { row(c.id); definitions.set(c.id, !c.now ? 'removed' : c.then === 'absent' ? 'added' : 'changed') }
  // Only a change of placement.shown can newly hide a row's capsule, so only such a row is drawn rolled back.
  for (const [id, r] of rows) if (r.changes.some(c => c.setting === SHOWN) && Object.hasOwn(image.capsules, id)) {
    const hidden = capsuleHideRefusal(word, image, rolledBack(image, profile, id, r.changes, now), id)
    if (hidden) r.unknown.push(why(SHOWN, hidden))
  }
  const shown = (v: unknown) => v === undefined ? said(word, ROLLBACK_WORDS.unset) : typeof v === 'string' ? v
    : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v)
  const titled = (id: string) => { try { return capsuleTitle(image, locale, id) } catch { return id } }
  // A change of a secret names the setting and never its values. As capc labels it (confidentiality.rs global_marks), a
  // setting is secret when the image lists it or any value of it stored now or then is secret: a side with no stored
  // value of its own is worked out from the others, which an image emitted before a secret was stored doesn't list yet.
  const secrets = new Set([...now, ...then, ...asOf.values].filter(v => v.secret).map(v => v.setting))
  const secret = (c: RollbackChange) => secrets.has(c.setting) || !!image.confidential_settings?.includes(c.setting)
  return [...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([id, r]) => {
    const definition = definitions.get(id)
    // A side with no name of its own shows the title the capsule falls back to then, never a blank.
    const name = (c: RollbackChange, side: 'now' | 'then') => side === 'now' ? titled(id)
      : (() => { try { return capsuleTitle(rolledBack(image, profile, id, [c], now), locale, id) } catch { return id } })()
    const value = (c: RollbackChange, side: 'now' | 'then') => c[side] ? shown(c[side]!.value) : c.setting === NAME ? name(c, side)
      : shown(side === 'now' ? resolvedWith(image, profile, id, c.setting, now) : resolvedWith(image, profile, id, c.setting, now.filter(v => addressOf(v) !== addressOf(c))))
    const values = r.changes.map(c => secret(c) ? fill(said(word, ROLLBACK_WORDS.secret), { setting: label(image, locale, c.setting) })
      : fill(said(word, ROLLBACK_WORDS.change), { setting: label(image, locale, c.setting), now: value(c, 'now'), then: value(c, 'then') })).join(', ')
    return { capsule: id, title: titled(id), ...r, ...definition ? { definition } : {},
      line: [definition ? said(word, ROLLBACK_WORDS[definition]) : '', values].filter(Boolean).join('; ') }
  })
}
// The change set's entries for the chosen rows: each value as it was then put back over the one stored now (or where none
// is), and each value stored since removed at its stored revision.
export function rollbackEntries(rows: readonly RollbackRow[]) {
  const changes = rows.flatMap(r => r.changes)
  return {
    set: changes.filter(c => c.then).map(c => ({ value: c.then!, replaces_revision: c.now?.revision ?? null })),
    reset: changes.filter(c => !c.then).map(({ capsule, setting, scope, person, locale, now }) =>
      ({ capsule, setting, scope: scope as StoredValue['scope'], person, locale, revision: now!.revision })),
  }
}

// The panel's state, kept with the image view (src/history.tsx's memory) so a live update keeps it, even where it draws the panel anew.
export interface RollbackState {
  open?: number; off: ReadonlySet<string>; saving?: boolean; refusal?: string
  // The capsules the panel has listed since it opened, and those first listed by a later read (they start unchecked).
  seen?: ReadonlySet<string>; fresh?: ReadonlySet<string>
  asOf?: { revision: number; at: number; now: StoredValue[]; read?: AsOf; listed?: PlannedCapsule[]; unlisted?: string; error?: string }
  // Goal 24c: the store's plan for the chosen rows that include a definition, by what was asked (key).
  plan?: { key: string; read?: RollbackPlan; error?: string }
}
interface PanelProps {
  revision: number; id: string; store: FoldStore; world: { image: AppImage; locale: string }; word: Word
  state: RollbackState; set: (patch: (state: RollbackState) => Partial<RollbackState>) => void
  close: () => void; saved: () => void
}
export function RollbackPanel({ revision, id, store, world, word, state, set, close, saved }: PanelProps) {
  const region = useRef<HTMLElement>(null), shut = useRef(close)
  shut.current = close
  const at = store.revision, key = JSON.stringify([store.address.store, store.address.db, store.address.profile, at])
  const words = (entry: [string, string], values: Record<string, string | number> = {}) => fill(said(word, entry), { revision, ...values })
  // The values as of the revision, read again when the store moves; the last read stays drawn meanwhile. A read again
  // replaces a refusal from before it: what the panel lists is now as the store holds it.
  useEffect(() => {
    const kept = state.asOf
    if (kept && kept.revision === revision && kept.at === at && kept.read) return
    let live = true
    const now = store.values ?? [], again = kept?.revision === revision
    // A listing the store can't give leaves the values to roll back, with the reason the capsules aren't listed.
    const listing = rollbackPlan(store.address, revision, [], at, [], [], words(ROLLBACK_WORDS.title))
      .then(plan => ({ listed: plan.listed }), (error: Error) => ({ unlisted: error.message }))
    Promise.all([settingValuesAsOf(store.address, revision), listing])
      .then(([read, listed]) => { if (live) set(() => ({ asOf: { revision, at, now, read, ...listed }, ...(again ? { refusal: undefined } : {}) })) },
        (error: Error) => { if (live) set(() => ({ asOf: { revision, at, now, error: error.message } })) })
    return () => { live = false }
  }, [revision, key])
  // Escape closes the panel: the keymap's close action, raised on the History capsule for the key it took while focus is in
  // the panel, or the key itself when no keymap took it. Focus goes back to the control (src/history.tsx).
  useLayoutEffect(() => {
    const panel = region.current, section = panel?.closest('[data-capsule-id]')
    if (!panel || !section) return
    const dispatched = (event: Event) => {
      const target = (event as CustomEvent<{ target?: Record<string, unknown> }>).detail?.target
      if (target?.kind === 'action' && target.action === 'close' && panel.contains(document.activeElement)) { event.stopPropagation(); shut.current() }
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); shut.current() } }
    section.addEventListener('capsule-dispatch', dispatched)
    panel.addEventListener('keydown', key)
    return () => { section.removeEventListener('capsule-dispatch', dispatched); panel.removeEventListener('keydown', key) }
  }, [])
  const asOf = state.asOf?.revision === revision ? state.asOf : undefined
  const rows = asOf?.read ? rollbackRows(world.image, world.locale, word, store.address.profile, asOf.now, asOf.read, asOf.listed) : undefined
  const chosen = rows?.filter(r => !r.unknown.length && !state.off.has(r.capsule)) ?? []
  const intent = chosen.length === 1 ? words(ROLLBACK_WORDS.one, { title: chosen[0].title }) : words(ROLLBACK_WORDS.many, { count: chosen.length })
  // The chosen definitions and values, asked of the store's plan whenever they change; none to ask with no definition chosen.
  const definitions = chosen.filter(r => r.definition).map(r => r.capsule), entries = rollbackEntries(chosen)
  const planKey = definitions.length && asOf?.read ? JSON.stringify([revision, asOf.at, definitions, entries]) : undefined
  useEffect(() => {
    if (!planKey || !asOf || state.plan?.key === planKey) return
    let live = true
    rollbackPlan(store.address, revision, definitions, asOf.at, entries.set, entries.reset, intent).then(read => { if (live) set(() => ({ plan: { key: planKey, read } })) },
      (error: Error) => { if (live) set(() => ({ plan: { key: planKey, error: error.message } })) })
    return () => { live = false }
  }, [planKey])
  const plan = planKey && state.plan?.key === planKey ? state.plan : undefined
  const ready = !planKey || (!!plan?.read && !plan.read.refusals.length)
  const titled = (id: string) => { try { return capsuleTitle(world.image, world.locale, id) } catch { return id } }
  // A capsule a later read lists for the first time (something changed since the panel opened) starts unchecked, and says so.
  const listed = rows?.map(r => r.capsule).join('\n')
  useEffect(() => {
    if (!rows) return
    set(previous => {
      if (!previous.seen) return { seen: new Set(rows.map(r => r.capsule)) }
      const added = rows.map(r => r.capsule).filter(capsule => !previous.seen!.has(capsule))
      return added.length ? { seen: new Set([...previous.seen, ...added]), off: new Set([...previous.off, ...added]),
        fresh: new Set([...previous.fresh ?? [], ...added]) } : {}
    })
  }, [listed])
  const save = async () => {
    if (!asOf?.read || state.saving || !chosen.length || !ready) return
    set(() => ({ saving: true, refusal: undefined }))
    try {
      await saveRollback(store.address, asOf.at, entries.set, entries.reset, intent, undefined, definitions.length ? { revision, capsules: definitions } : undefined)
    } catch (error) {
      set(() => ({ saving: false, refusal: (error as Error).message }))
      return
    }
    saved()
    await store.refresh?.().catch(() => undefined)
  }
  const toggle = (capsule: string) => set(previous => {
    const off = new Set(previous.off)
    if (!off.delete(capsule)) off.add(capsule)
    return { off }
  })
  return <section ref={region} id={id} className="rollback-panel" aria-labelledby={`${id}-title`} tabIndex={-1} data-focus-stop=""
    data-history-focus={`panel:${revision}`} aria-busy={state.saving || !rows}>
    <h3 id={`${id}-title`} className="rollback-title">{words(ROLLBACK_WORDS.title)}</h3>
    {asOf?.error !== undefined ? <p className="rollback-note" role="alert">{words(ROLLBACK_WORDS.failed, { reason: asOf.error })}</p>
      : !rows ? <p className="rollback-note" role="status">{words(ROLLBACK_WORDS.loading)}</p>
      : !rows.length ? asOf?.unlisted === undefined && <p className="rollback-note">{words(ROLLBACK_WORDS.none)}</p>
      : <ul className="rollback-rows">{rows.map(r => {
        const box = `${id}-${r.capsule}`, blocked = r.unknown.length > 0, fresh = state.fresh?.has(r.capsule)
        const described = [`${box}-line`, ...fresh ? [`${box}-new`] : [], ...blocked ? [`${box}-why`] : []].join(' ')
        return <li key={r.capsule} className="rollback-row" data-capsule={r.capsule}>
          <input type="checkbox" id={box} checked={!blocked && !state.off.has(r.capsule)} disabled={blocked || state.saving}
            aria-describedby={described} onChange={() => toggle(r.capsule)}
            {...(blocked ? {} : { 'data-focus-stop': '', 'data-history-focus': `box:${revision}:${r.capsule}` })} />
          <label htmlFor={box} className="rollback-capsule"><span className="rollback-name">{r.title}</span>{' '}
            <span className="rollback-id">{r.capsule}</span></label>
          <span id={`${box}-line`} className="rollback-line">{r.line}</span>
          {fresh && <span id={`${box}-new`} className="rollback-new">{words(ROLLBACK_WORDS.fresh)}</span>}
          {blocked && <p id={`${box}-why`} className="rollback-why">{r.unknown.join(' ')}</p>}
        </li>
      })}</ul>}
    {asOf?.unlisted !== undefined && <p className="rollback-refusal" role="alert">{words(ROLLBACK_WORDS.unlisted, { reason: asOf.unlisted })}</p>}
    <p className="rollback-note rollback-status" role="status">{planKey && !plan ? words(ROLLBACK_WORDS.planning) : ''}</p>
    {planKey && plan && (plan.error !== undefined ? <p className="rollback-refusal" role="alert">{words(ROLLBACK_WORDS.unplanned, { reason: plan.error })}</p>
      : plan.read!.refusals.length ? <p className="rollback-refusal" role="alert">{words(ROLLBACK_WORDS.blocked, { reason: plan.read!.refusals.join('; ') })}</p>
      : plan.read!.chosen.some(c => c.addedBy) && <div className="rollback-also">
        <p id={`${id}-also`} className="rollback-note">{words(ROLLBACK_WORDS.also)}</p>
        <ul className="rollback-rows" aria-labelledby={`${id}-also`}>{plan.read!.chosen.filter(c => c.addedBy).map(c =>
          <li key={c.id} className="rollback-row rollback-added" data-capsule={c.id}>{words(ROLLBACK_WORDS[c.addedBy!.side],
            { title: titled(c.id), capsule: c.id, field: c.addedBy!.field, other: titled(c.addedBy!.capsule) })}</li>)}</ul>
      </div>)}
    {state.refusal !== undefined && <p className="rollback-refusal" role="alert">{words(ROLLBACK_WORDS.refused, { reason: state.refusal })}</p>}
    <div className="rollback-actions">
      {!!rows?.length && <button type="button" className="history-undo" disabled={!chosen.length || state.saving || !ready} aria-busy={state.saving}
        onClick={() => { void save() }} {...(chosen.length && !state.saving && ready ? { 'data-focus-stop': '' } : {})}
        data-history-focus={`save:${revision}`}>{words(ROLLBACK_WORDS.save)}</button>}
      <button type="button" className="history-undo" data-focus-stop="" data-history-focus={`cancel:${revision}`}
        onClick={() => shut.current()}>{words(ROLLBACK_WORDS.cancel)}</button>
    </div>
  </section>
}
