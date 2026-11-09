// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 REQ-0036 ARC-0012 IMP-0012 IMP-0014
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0038
// Named layouts (ticket 2580, REQ-0030). A named layout is a capsule of type layout the person owns (ticket 2536): their
// name for it and their own values of the settings a layout records. The default menu's Layouts submenu (src/menu.tsx)
// offers Save layout and each of the person's layouts by name. Save layout asks for a name and puts one layout capsule
// holding the person's stored values of those settings, in one change set. Focusing or hovering a layout's entry draws
// the shell with its values (withLayout) and saves nothing; leaving it, or closing the menu, draws the person's own
// again. Choosing it applies it in one change set: its values become the person's own and their other values of those
// settings are reset. A refused or failed apply changes nothing the shell draws and shows the reason on the app.
// Holding Ctrl+Alt and turning the wheel (the keymap's switch_layout, ticket 2618) steps through the same layouts with the
// same preview and a caption on the app root, and letting go applies the chosen one through the same apply. Saving,
// previewing and applying keep only the entries the image as it is now can take (fittingEntries, ticket 2658), so a
// layout one of whose capsules or settings has gone still applies the rest; the saved layout isn't rewritten. Previewing
// and applying also never newly hide a capsule Hide can't (appliedEntries). Under the store address's layout-switch fault
// (goal 10, REQ-0038) an apply's last entry names a revision the store doesn't hold (faulted), so the store refuses the
// whole change set part way through it and writes none of it: the shell keeps its layout and the alert names the code.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { object, text, type AppImage, type Fields } from './image'
import { isChoosing } from './capsule-machines'
import type { FoldStore } from './fold'
import { SettingEditContext } from './setting-field'
import { layoutLocked, layoutLockReason } from './place-in'
import { capsuleHideRefusal, SHOWN } from './shown'
import { applyLayout, saveLayout, settingDefinition, settingMisfit, withStoredValues, type StoredValue, type StoredValueError } from './store'

// The settings a named layout records, as capc says (types.rs's layout_setting): placement, layout except
// its lock, and the kept fold state.
export const recorded = (setting: string) =>
  setting.startsWith('placement.') || (setting.startsWith('layout.') && setting !== 'layout.locked') || setting === 'state.fold_kept'
export interface LayoutEntry { capsule: string; setting: string; value: unknown }
export interface NamedLayout { id: string; name: string; entries: LayoutEntry[] }
// The capsule type schema's limit on a layout's name.
const MAX_NAME = 80

// Each word in CAS's text table, with the words an image without them (the demo image) still shows.
const WORDS = {
  title: 'Layouts', save: 'Save layout', name: 'Name', confirm: 'Save', cancel: 'Cancel',
  empty: 'Give the layout a name.', long: 'A layout name can be at most 80 characters.',
  taken: 'You already have a layout called {name}.',
  intent: 'Keeps the layout {name} so it can be applied again in one step.',
  description: 'A named layout: the placement and layout values its owner held when they saved it, applied together as their own.',
  not_applied: 'The layout {name} was not applied, so the shell keeps the layout it had.',
  switching: 'Layout: {name}. Let go to apply it, or press Escape.',
  own: 'Your own layout. Let go to keep it.',
  none: 'You have no saved layouts. Save one from a capsule\'s menu, under Layouts.',
}
export function layoutWord(image: AppImage, locale: string, part: keyof typeof WORDS, name = ''): string {
  let word = WORDS[part]
  try { const value = text(image, locale, `cas.layouts.${part}`); if (value.trim()) word = value }
  catch { /* An image may omit CAS's layout words. */ }
  return word.replaceAll('{name}', name)
}

const own = (values: readonly StoredValue[] | undefined, profile: string) =>
  (values ?? []).filter(v => v.scope === 'personal' && v.person === profile && recorded(v.setting))
const key = (entry: { capsule: string; setting: string }) => `${entry.capsule}\0${entry.setting}`

// The layouts the person owns in the image, by name.
export function ownLayouts(image: AppImage, profile: string): NamedLayout[] {
  const found: NamedLayout[] = []
  for (const [id, capsule] of Object.entries(image.capsules)) {
    const declaration = capsule.declaration as unknown as Fields
    const owner = declaration.owner, layout = declaration.layout
    if (capsule.declaration.type.id !== 'layout' || !object(owner) || owner.kind !== 'person' || owner.id !== profile
      || !object(layout) || typeof layout.name !== 'string' || !Array.isArray(layout.entries)) continue
    found.push({ id, name: layout.name, entries: layout.entries.filter(object).map(e => ({
      capsule: String(e.capsule), setting: String(e.setting), value: e.value })) })
  }
  return found.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'))
}

// Why a name can't be saved: empty, longer than the schema allows, or one of the person's layouts already has it (in
// any case). undefined when it can.
export function nameReason(image: AppImage, locale: string, name: string, layouts: readonly NamedLayout[]): string | undefined {
  const trimmed = name.trim()
  if (!trimmed) return layoutWord(image, locale, 'empty')
  if ([...trimmed].length > MAX_NAME) return layoutWord(image, locale, 'long')
  const same = layouts.find(l => l.name.trim().toLocaleLowerCase('en') === trimmed.toLocaleLowerCase('en'))
  if (same) return layoutWord(image, locale, 'taken', same.name)
  return undefined
}

// The entries the image can take (ticket 2658): those whose capsule it has, whose setting it defines and whose value fits
// that setting. The checkers refuse any other, so saving, applying and previewing a layout all keep only these; a layout
// saved before a capsule or setting went keeps its entries, and the rest still apply.
export function fittingEntries<T extends LayoutEntry>(image: AppImage, entries: readonly T[]): T[] {
  return entries.filter(e => {
    const type = settingDefinition(image, e.setting)?.value_type
    return Object.hasOwn(image.capsules, e.capsule) && type !== undefined && !settingMisfit(image, e.setting, type, e.value)
  })
}

// The entries a layout saved now records: the person's stored values of the recorded settings the image can take, by
// capsule and setting.
export function layoutEntries(image: AppImage, values: readonly StoredValue[] | undefined, profile: string): LayoutEntry[] {
  return fittingEntries(image, own(values, profile)).map(v => ({ capsule: v.capsule, setting: v.setting, value: structuredClone(v.value) }))
    .sort((a, b) => a.capsule.localeCompare(b.capsule, 'en') || a.setting.localeCompare(b.setting, 'en'))
}

// The layout capsule Save layout puts, owned by the person, and its title text: the name, in the base locale (which
// every title key needs) and the app's. Its id is layouts.<uuid>: a profile is any string a person id allows, which a
// capsule id (lower-case letters, digits, _ and -) often can't hold, and the owner already says whose it is.
export function layoutCapsule(image: AppImage, locale: string, profile: string, name: string, entries: LayoutEntry[],
  now = Date.now(), key: string = crypto.randomUUID()): { capsule: Fields; text: Record<string, Record<string, string>> } {
  const id = `layouts.${key}`, titleKey = `capsule.${id}.title`, person = { kind: 'person', id: profile }
  const capsule = { schema: 'capsuleer/capsule@1', id, type: { id: 'layout', version: 1 }, revision: 1, owner: person,
    origin: { made_by: person, created_ms: now },
    text: { title_key: titleKey, intent: layoutWord(image, locale, 'intent', name), description: layoutWord(image, locale, 'description', name) },
    layout: { name, entries } }
  return { capsule, text: { 'en-GB': { [titleKey]: name }, ...locale !== 'en-GB' ? { [locale]: { [titleKey]: name } } : {} } }
}

// What applying a layout writes: each of its entries the image can take as the person's own value, naming the stored
// revision it replaces, and a reset of each other value the person holds for a recorded setting.
export function applyPlan(image: AppImage, layout: NamedLayout, values: readonly StoredValue[] | undefined, profile: string) {
  const held = own(values, profile), { entries, kept } = appliedEntries(image, layout.entries, profile), listed = new Set(entries.map(key))
  return {
    set: entries.map(e => ({ ...e, replaces_revision: held.find(v => key(v) === key(e))?.revision ?? null })),
    reset: held.filter(v => !listed.has(key(v)) && !(v.setting === SHOWN && kept.has(v.capsule)))
      .map(v => ({ capsule: v.capsule, setting: v.setting, revision: v.revision })),
  }
}

// The plan with its last entry naming a revision one past the one the store holds (a set entry's replaces_revision, or
// failing that a reset entry's revision), so the store refuses the change set at that entry, after the rest check. A plan
// with no entries is left as it is: there is nothing to fail.
export function faulted(plan: ReturnType<typeof applyPlan>): ReturnType<typeof applyPlan> {
  const set = [...plan.set], reset = [...plan.reset]
  if (reset.length) reset[reset.length - 1] = { ...reset[reset.length - 1], revision: reset[reset.length - 1].revision + 1 }
  else if (set.length) set[set.length - 1] = { ...set[set.length - 1], replaces_revision: (set[set.length - 1].replaces_revision ?? 0) + 1 }
  return { set, reset }
}

// The image as applying the layout would draw it: no personal value of a recorded setting but the layout's own that it
// applies (appliedEntries).
export function withLayout(image: AppImage, entries: readonly LayoutEntry[], profile: string): AppImage {
  return appliedEntries(image, entries, profile).image
}
// The image with no personal value of a recorded setting but these entries, keeping the placement.shown of the kept
// capsules.
function drawnLayout(image: AppImage, entries: readonly LayoutEntry[], profile: string, kept: ReadonlySet<string> = new Set()): AppImage {
  const cleared = structuredClone(image)
  for (const [capsuleId, capsule] of Object.entries(cleared.capsules)) for (const [id, entry] of Object.entries(capsule.settings ?? {})) {
    const slot = entry.layers?.personal
    if (recorded(id) && slot && Object.hasOwn(slot, 'value') && !(id === SHOWN && kept.has(capsuleId))) {
      const { value: _, ...rest } = slot; entry.layers!.personal = rest
    }
  }
  return withStoredValues(cleared, entries.map(e => ({ schema: 'capsuleer/setting-value@1', capsule: e.capsule, setting: e.setting,
    scope: 'personal', person: profile, value: e.value, revision: 1 })), profile).image
}
// The entries previewing and applying a layout use, the image they draw, and the capsules whose placement.shown it leaves
// as it is. A layout would newly hide a capsule by its own placement.shown false, or by resetting the person's own true
// over a false below it; for a protected or unremovable capsule, which Hide refuses (src/shown.ts capsuleHideRefusal),
// neither happens: its entry is left out and the person's own value kept. The rest still apply, as with an entry whose
// capsule has gone (fittingEntries).
export function appliedEntries<T extends LayoutEntry>(image: AppImage, entries: readonly T[], profile: string):
  { entries: T[]; image: AppImage; kept: ReadonlySet<string> } {
  const fitting = fittingEntries(image, entries), drawn = drawnLayout(image, fitting, profile)
  const kept = new Set(Object.keys(drawn.capsules).filter(id => capsuleHideRefusal(word => word, image, drawn, id)))
  if (!kept.size) return { entries: fitting, image: drawn, kept }
  const left = fitting.filter(e => !(e.setting === SHOWN && kept.has(e.capsule)))
  return { entries: left, image: drawnLayout(image, left, profile, kept), kept }
}

// The store snapshot a write starts from: the store read again when it can be, so the base and the replaced revisions are
// the newest.
async function newest(store: FoldStore): Promise<FoldStore> {
  if (!store.refresh) return store
  const read = await store.refresh()
  if (!read) throw Error('The store could not be read.')
  return read
}

// The held-wheel switch (ticket 2618): the keymap's switch_layout binding holds Ctrl+Alt and counts wheel steps, forward
// positive. The person's own values and their layouts, in the menu's order, form one ring: step 0 is their own, 1 the
// first layout, and so on, wrapping at both ends. Which layout the steps choose, or undefined for their own.
export function steppedLayout(layouts: readonly NamedLayout[], steps: number): NamedLayout | undefined {
  const ring = layouts.length + 1, at = ((steps % ring) + ring) % ring
  return at ? layouts[at - 1] : undefined
}
// What the held keys would do: the layout they choose, the caption that says so, or the reason they can't (the layout
// lock's, as the menu gives it, or that the person has no layouts).
export function heldSwitch(image: AppImage, root: string, locale: string, profile: string | undefined, steps: number):
  { layout?: NamedLayout; caption: string; refused?: boolean } {
  if (layoutLocked(image, root)) return { caption: layoutLockReason(image, locale), refused: true }
  const layouts = profile ? ownLayouts(image, profile) : []
  if (!layouts.length) return { caption: layoutWord(image, locale, 'none'), refused: true }
  const layout = steppedLayout(layouts, steps)
  return { layout, caption: layout ? layoutWord(image, locale, 'switching', layout.name) : layoutWord(image, locale, 'own') }
}
// The signed steps a raised switch_layout carries (keys.ts: a direction and a count).
const signed = (raised: Fields | null | undefined) => {
  const target = object(raised) && object(raised.target) ? raised.target : undefined
  if (!target || target.kind !== 'action' || target.action !== 'switch_layout' || !Number.isSafeInteger(raised!.steps)) return undefined
  return (raised!.direction === 'back' ? -1 : 1) * Number(raised!.steps)
}

export interface Layouts {
  // The image to draw: the given one, or with the previewed layout's values.
  image: AppImage
  // Draws a layout of the person's (by capsule id) without saving it; undefined draws their own values again.
  preview: (id: string | undefined) => void
  apply: (layout: NamedLayout) => void
  errors: StoredValueError[]
  // While the switch_layout keys are held, what letting go would do (ticket 2618).
  caption?: string
}
export const LayoutContext = createContext<Layouts | undefined>(undefined)

// The app root's layout-switch machine (src/bar-runtime.ts): none while the runtime hasn't started, and then the switch
// neither previews nor applies.
export interface LayoutMachine {
  state(id: string): string | undefined
  send(id: string, event: 'layout.hold' | 'layout.apply' | 'layout.cancel', allowed: boolean): { from: string; to: string } | undefined
}

export function useLayouts(image: AppImage, root: string, locale: string, store?: FoldStore,
  elements?: ReadonlyMap<string, HTMLElement>, machine?: LayoutMachine): Layouts {
  const [previewed, setPreviewed] = useState<string>()
  const [errors, setErrors] = useState<StoredValueError[]>([])
  const [caption, setCaption] = useState<string>()
  const current = useRef({ image, root, locale, store, machine }); current.current = { image, root, locale, store, machine }
  const queue = useRef(Promise.resolve())
  const profile = store?.address.profile
  const shown = useMemo(() => {
    const layout = previewed && profile ? ownLayouts(image, profile).find(l => l.id === previewed) : undefined
    return layout && profile ? withLayout(image, layout.entries, profile) : image
  }, [image, previewed, profile])
  const preview = useCallback((id: string | undefined) => setPreviewed(id), [])
  // Goal 12 (decision drag_and_layout_machines): the app root's layout-switch machine decides. Holding the switch is
  // layout.hold, letting go layout.apply (allowed only when letting go would apply a layout), and ending the hold any
  // other way layout.cancel. A let-go the machine refuses is cancelled, so the machine always ends settled.
  const choosing = () => isChoosing(current.current.machine?.state(current.current.root))
  const hold = () => choosing() || isChoosing(current.current.machine?.send(current.current.root, 'layout.hold', true)?.to)
  const cancel = () => { if (choosing()) current.current.machine?.send(current.current.root, 'layout.cancel', true) }
  const settle = (layout: NamedLayout | undefined) => {
    const run = choosing() ? current.current.machine?.send(current.current.root, 'layout.apply', !!layout) : undefined
    if (run && isChoosing(run.from) && !isChoosing(run.to)) return true
    cancel()
    return false
  }
  // One apply at a time, each from the store's newest snapshot.
  const save = useCallback((layout: NamedLayout) => {
    queue.current = queue.current.then(async () => {
      const { store: first, root: app, locale: words, image: now } = current.current
      if (!first) return
      try {
        const snapshot = await newest(first), planned = applyPlan(now, layout, snapshot.values, snapshot.address.profile)
        const plan = snapshot.address.fault === 'layout-switch' ? faulted(planned) : planned
        await applyLayout(snapshot.address, snapshot.revision, plan.set, plan.reset, `Apply layout ${layout.name}`)
        setErrors([])
        await snapshot.refresh?.()
      } catch (error) {
        setErrors([{ capsule: app, setting: 'layout', message:
          `${layoutWord(now, words, 'not_applied', layout.name)} ${(error as Error).message}` }])
      }
    })
  }, [])
  // A menu choice holds the switch and lets go on the chosen layout.
  const apply = useCallback((layout: NamedLayout) => {
    if (hold() && settle(layout)) save(layout)
  }, [save])
  // Ticket 2618: keys.ts raises capsule-preview on the app's root at each step of the held switch_layout keys (null when
  // the hold ends: let go, Escape, focus leaving the app), and the binding's switch_layout when they're let go after
  // steps. A step previews as the menu does and the caption says what letting go would do; letting go applies the chosen
  // layout through the menu's apply, and the person's own choice, the lock or no layouts change nothing.
  const holding = useRef(false)
  useEffect(() => {
    if (!elements) return
    const ours = (event: Event) => event.target instanceof Node && !!elements.get(current.current.root)?.contains(event.target)
    const chosen = (steps: number) => {
      const { image: now, root: app, locale: words, store: snapshot } = current.current
      return heldSwitch(now, app, words, snapshot?.address.profile, steps)
    }
    const end = () => { holding.current = false; setCaption(undefined); setPreviewed(undefined) }
    const step = (event: Event) => {
      if (!ours(event)) return
      const steps = signed((event as CustomEvent<Fields | null>).detail)
      // keys.ts ends the preview just before it raises the let-go, in the same keyup, so the machine is cancelled only
      // once that has run: after Escape or focus leaving there is no let-go, and after one the machine is already settled.
      // A wheel step that moves the preview ends it and shows the next in one handler; that hold stands.
      if (steps === undefined) { if (holding.current) { end(); queueMicrotask(() => { if (!holding.current) cancel() }) } return }
      if (!hold()) return // The machine didn't take the hold, so nothing previews.
      const held = chosen(steps)
      holding.current = true
      setCaption(held.caption); setPreviewed(held.layout?.id)
    }
    const letGo = (event: Event) => {
      const steps = signed((event as CustomEvent<Fields>).detail)
      if (steps === undefined || !ours(event)) return
      end()
      const layout = chosen(steps).layout
      if (settle(layout) && layout) save(layout)
    }
    document.addEventListener('capsule-preview', step)
    document.addEventListener('capsule-dispatch', letGo)
    return () => { document.removeEventListener('capsule-preview', step); document.removeEventListener('capsule-dispatch', letGo) }
  }, [elements, save])
  return useMemo(() => ({ image: shown, preview, apply, errors, caption }), [shown, preview, apply, errors, caption])
}

// Save layout's dialog: a name, Save and Cancel. Escape or Cancel closes it and gives focus back as the menu does.
export function SaveLayoutPanel({ image, locale, style, close }: {
  image: AppImage; locale: string; style?: CSSProperties; close: () => void
}) {
  const { store } = useContext(SettingEditContext)
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), id = useId()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string>(), [pending, setPending] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
    input.current?.focus()
    return () => { alive.current = false }
  }, [])
  const word = (part: keyof typeof WORDS) => layoutWord(image, locale, part)
  const shut = () => { dialog.current?.close(); close() }
  const write = async () => {
    if (pending || !store) return
    const name = draft.trim(), profile = store.address.profile
    const why = nameReason(image, locale, name, ownLayouts(image, profile))
    if (why) { setError(why); return }
    setPending(true); setError(undefined)
    try {
      const snapshot = await newest(store)
      const { capsule, text: words } = layoutCapsule(image, locale, profile, name, layoutEntries(image, snapshot.values, profile))
      await saveLayout(snapshot.address, snapshot.revision, capsule, words, `Save layout ${name}`)
      // The store emits a new image with the layout in it, so the menu lists it.
      await snapshot.refresh?.()
      if (alive.current) shut()
    } catch (failure) { if (alive.current) setError((failure as Error).message) }
    finally { if (alive.current) setPending(false) }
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
    <header className="help-head"><h2 id={`${id}-title`}>{word('save')}</h2></header>
    <form className="help-body" onSubmit={event => { event.preventDefault(); void write() }}>
      <label htmlFor={`${id}-name`}>{word('name')}</label>
      <input ref={input} id={`${id}-name`} type="text" value={draft} disabled={pending}
        style={{ display: 'block', boxSizing: 'border-box', width: '100%', margin: '8px 0' }}
        aria-describedby={error ? `${id}-reason` : undefined} aria-invalid={error ? true : undefined}
        onChange={event => { setDraft(event.target.value); setError(undefined) }} />
      {error && <p id={`${id}-reason`} role="alert" className="capsule-error">{error}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="submit" disabled={pending}>{word('confirm')}</button>
        <button type="button" onClick={shut}>{word('cancel')}</button>
      </div>
    </form>
  </dialog>
}
