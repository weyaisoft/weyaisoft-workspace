// trace: REQ-0030 IMP-0017
// trace: TST-0016
// trace: REQ-0031 IMP-0016 TST-0015
// trace: REQ-0035 ARC-0016 IMP-0021
// trace: IMP-0015
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0032 REQ-0036 ARC-0012 ARC-0015 IMP-0012 IMP-0018
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { object, resolvedSetting, setting, text, type AppImage } from './image'
import { layoutLockReason, moveReason, placesFor, stepsFor, swapsFor, type Place, type Step, type Swap } from './place-in'
import { MoveContext } from './stacking'
import { capsuleLabel, renameReason, RenamePanel } from './rename'
import { SettingEditContext } from './setting-field'
import { fieldsFor, noSettingsReason, SettingsPanel } from './settings-dialog'
import { capsuleOpacity, designSheet, framelessStyle, opacitySheet } from './theme'
import { foldable } from './fold'
import { asksBeforeHide, REMOVABLE, saveShown, SHOWN, shownReason } from './shown'
import { HideConfirm } from './hide-confirm'
import { useFrame } from './frame'
import type { Raised } from './keys'
import { LayoutContext, layoutWord, ownLayouts, SaveLayoutPanel } from './layouts'
import './menu.css'

// A capsule's right-click menu (capsuleer-schemas/README.md, "Right-click menus"): the menu capsule its
// interaction.menu resolves to, drawn from that capsule's content.menu.items and placed as its content.menu.opens says.
// A right-click opens it at the pointer; the keymap's open_menu action (keys.ts raises it for the context-menu key and
// Shift+F10) opens it against the capsule. Fold and Help work through the same capsule-dispatch path the keymap uses.
// Move (ticket 2019) opens a Place-in submenu of the places the capsule's move rule allows (src/place-in.ts); choosing
// one puts the capsule there through stacking.tsx's save path. Earlier and Later (ticket 2058) come first in it, moving
// the capsule one place within its host; Swap with (ticket 2083) comes last, a submenu of capsules in other hosts to
// exchange places with. Move is disabled where placement.moves is "nowhere", or where no step, drawn place
// or swap partner is left (its target and order can't take a personal value, say). Rename edits personal text.name.
// Settings opens the compiled fields bound to this capsule. Hide (ticket 2745, src/shown.ts) saves the person's own
// placement.shown = false, so the capsule is no longer drawn and its host takes focus; it is disabled with the store's,
// the layout lock's or the setting's reason, and a refused save shows in the menu. While the capsule's
// lifecycle.ask_before_remove resolves true (ticket 2788) an enabled Hide asks first (src/hide-confirm.tsx) and saves
// from there. Every other item needs the store or
// a setting editor, so it shows as disabled with the text table's reason. A layouts item draws Layouts wherever a menu
// lists one (goal 2; the shipped default menu lists it straight after Move; ticket 2580, src/layouts.tsx): Save layout,
// then the person's layouts by name, each previewed while it is focused or hovered.
// Without a store Save layout gives the store's reason and no layout is listed; under the layout lock the layouts give
// the lock's reason, as Move does, and Save layout still works.

const WORKING = new Set(['fold', 'help'])
// Linked menus are followed to six levels, as the menu schema allows.
const DEPTH = 6

// preview names the layout capsule the entry draws while it is focused or hovered.
interface Entry { label: string; reason?: string; run?: () => void; submenu?: Level; preview?: string }
interface Level { owner: string; title: string; entries: (Entry | 'separator')[] }
export interface Opening { capsule: string; at: { x: number; y: number } | null; serial: number }

// The capsule whose menu is open, and where. Opening again replaces the open menu.
export function useMenu(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>) {
  const [open, setOpen] = useState<Opening>()
  const serial = useRef(0)
  // A layout effect, so the listeners are on the root in the same commit that draws it: a passive effect runs in a later
  // task, and a right-click in between opened no menu (ticket 2408).
  useLayoutEffect(() => {
    const element = elements.get(root)
    if (!element) return
    const show = (capsule: string, at: Opening['at']) => setOpen({ capsule, at, serial: ++serial.current })
    const raised = (event: Event) => {
      const detail = (event as CustomEvent<Raised>).detail
      if (detail?.target?.kind !== 'action' || detail.target.action !== 'open_menu') return
      const id = typeof detail.target.capsule === 'string' ? detail.target.capsule : detail.capsule
      // A long press (src/App.tsx, ticket 2529) gives the pointer, so its menu opens there as a right-click's does.
      if (Object.hasOwn(image.capsules, id)) show(id, detail.pointer ?? null)
    }
    // The innermost drawn capsule under the pointer; a binding that took the right button (keys.ts) wins.
    const context = (event: MouseEvent) => {
      if (event.defaultPrevented) return
      let node = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-capsule-id]') : null
      while (node) {
        const id = node.dataset.capsuleId!
        if (elements.get(id) === node) {
          event.preventDefault()
          show(id, { x: event.clientX, y: event.clientY })
          return
        }
        node = node.parentElement?.closest<HTMLElement>('[data-capsule-id]') ?? null
      }
    }
    element.addEventListener('capsule-dispatch', raised)
    element.addEventListener('contextmenu', context)
    return () => { element.removeEventListener('capsule-dispatch', raised); element.removeEventListener('contextmenu', context) }
  }, [image, root, elements])
  // Focus goes back without scrolling: dismissing a menu leaves the view where it was, even when the capsule's own place
  // is out of view (issue #659: a sticky side bar, or one at the foot of the page on a phone).
  const close = useCallback(() => {
    if (open) elements.get(open.capsule)?.focus({ preventScroll: true })
    setOpen(undefined)
  }, [open, elements])
  // Ticket 2529: Pop out and Dock draw the capsule anew in its other place, so the focus the menu gave back to it follows
  // it there, as a moved capsule's does (stacking.tsx). Ticket 2745: after Hide, focus goes to the host once the hidden
  // capsule is no longer drawn (after), in the draw that brings the store's new image.
  const following = useRef<{ id: string; after?: string }>()
  useLayoutEffect(() => {
    const at = following.current
    if (at?.after && elements.get(at.after)?.isConnected) return
    following.current = undefined
    if (at && (!document.activeElement || document.activeElement === document.body)) elements.get(at.id)?.focus()
  })
  const follow = useCallback((id: string, after?: string) => { following.current = { id, after } }, [])
  // A live update (ticket 1741) whose image no longer has the menu's capsule drops the menu quietly.
  const gone = open !== undefined && !Object.hasOwn(image.capsules, open.capsule)
  useEffect(() => { if (gone) setOpen(undefined) }, [gone])
  return { open: gone ? undefined : open, close, follow }
}

type Item = Record<string, unknown>
const items = (value: unknown): Item[] => object(value) && Array.isArray(value.items) ? value.items.filter(object) : []

// Builds a menu capsule's level, and its submenus with it, for the capsule whose menu it is. A label comes from the
// item's own label_key, else the catalogue's name for what it is: action.<name>.label, setting.<id>.label,
// part.<name>, or a linked menu's title. Fold works where folding hides something; Help always does.
interface Acts {
  run: (action: string) => void; folds: boolean; places?: Place[]; moveReason?: string; place: (target: string) => void
  steps: Step[]; reorder: (step: Step) => void; swaps: Swap[]; swap: (swap: Swap) => void
  renameReason?: string; layoutReason?: string; hideReason?: string
  settingsReason?: string
  // The Layouts entry, for a layouts item in the menu capsule owner's items.
  layouts: (owner: string) => Entry
}
function level(image: AppImage, locale: string, owner: string, title: string, list: Item[], act: Acts, path: string[]): Level {
  const word = (key: unknown) => text(image, locale, String(key))
  const reason = word('action.unavailable')
  const entries = list.map((item): Entry | 'separator' => {
    const own = typeof item.label_key === 'string' ? item.label_key : undefined
    switch (item.kind) {
      case 'separator': return 'separator'
      case 'layouts': return act.layouts(owner)
      case 'action': {
        const action = String(item.action), label = word(own ?? `action.${action}.label`)
        if (action === 'rename') return act.renameReason ? { label, reason: act.renameReason }
          : { label, run: () => act.run(action) }
        if (action === 'settings') return act.settingsReason ? { label, reason: act.settingsReason }
          : { label, run: () => act.run(action) }
        if (action === 'hide') return act.hideReason ? { label, reason: act.hideReason } : { label, run: () => act.run(action) }
        if (action === 'move') {
          if (act.layoutReason) return { label, reason: act.layoutReason }
          // Earlier and Later (ticket 2058) come first, then the places, then Swap with (ticket 2083) when a partner exists.
          const swapLabel = (() => { try { return word('cas.place.swap') } catch { return 'Swap with' } })()
          const entries: Entry[] = [...act.steps.map(s => ({ label: s.label, run: () => act.reorder(s) })),
            ...(act.places ?? []).map(p => ({ label: p.label, run: () => act.place(p.target) })),
            ...(act.swaps.length ? [{ label: swapLabel, submenu: { owner, title: swapLabel,
              entries: act.swaps.map(s => ({ label: s.label, run: () => act.swap(s) })) } }] : [])]
          return entries.length ? { label, submenu: { owner, title: label, entries } } : { label, reason: act.moveReason ?? reason }
        }
        const works = WORKING.has(action) && (action !== 'fold' || act.folds)
        return works ? { label, run: () => act.run(action) } : { label, reason }
      }
      case 'setting': return { label: word(own ?? `setting.${String(item.setting)}.label`), reason }
      case 'part_style': return { label: word(own ?? `part.${String(item.part)}`), reason }
      case 'submenu': {
        const label = word(own)
        return { label, submenu: level(image, locale, owner, label, items(item), act, path) }
      }
      case 'menu': {
        const id = String(item.menu), linked = image.capsules[id]
        if (!linked || linked.renderer !== 'menu') throw Error(`The menu links ${id}, which isn't a menu capsule.`)
        const label = own ? word(own) : capsuleLabel(image, locale, id)
        // A link back into a menu already open, or past the depth the schema allows, isn't followed.
        if (path.includes(id) || path.length >= DEPTH) return { label, reason }
        return { label, submenu: level(image, locale, id, capsuleLabel(image, locale, id),
          items(setting(linked, 'content.menu.items')), act, [...path, id]) }
      }
      default: throw Error(`Unknown menu item kind ${String(item.kind)}.`)
    }
  })
  return { owner, title, entries }
}

// One menu, as WAI-ARIA's menu pattern: arrow keys move through its items (disabled ones too), Home and End jump,
// Right, Enter or Space open a submenu, Left or Escape close it, and Enter, Space or a click activate an item.
export function MenuLayer({ image, locale, open, style, elements, close, follow }: {
  image: AppImage; locale: string; open: Opening; style?: CSSProperties
  elements: ReadonlyMap<string, HTMLElement>; close: () => void; follow: (capsule: string, after?: string) => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [settings, setSettings] = useState(false)
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)
  const { store } = useContext(SettingEditContext)
  const layouts = useContext(LayoutContext)
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = layer.current
    if (!element || typeof element.showPopover !== 'function') return
    element.setAttribute('popover', 'manual')
    element.showPopover()
    return () => { if (element.matches(':popover-open')) element.hidePopover() }
  }, [])
  const lists = useRef<(HTMLDivElement | null)[]>([])
  // The entry opened as a submenu at each level, and the entry to focus after the next draw (its first item when none).
  const [stack, setStack] = useState<number[]>([])
  const focus = useRef<{ level: number; entry?: number }>({ level: 0 })
  // Hide's save, once at a time; the menu (or Hide's question) stays open until the store keeps it, and shows a refusal
  // in its place. dontAsk is the question's "Don't ask again".
  const [failure, setFailure] = useState<string>()
  const hiding = useRef(false)
  const hide = useCallback(async (dontAsk = false) => {
    if (hiding.current || !store) return
    hiding.current = true
    // The drawn capsule it sits in takes focus once it is gone.
    let host = elements.get(open.capsule)?.parentElement?.closest<HTMLElement>('[data-capsule-id]') ?? null
    while (host && elements.get(host.dataset.capsuleId!) !== host) host = host.parentElement?.closest<HTMLElement>('[data-capsule-id]') ?? null
    try {
      await saveShown(store, open.capsule, false, dontAsk)
      if (host) follow(host.dataset.capsuleId!, open.capsule)
      close()
    } finally { hiding.current = false }
  }, [store, elements, open.capsule, close, follow])
  const run = useCallback((action: string) => {
    if (action === 'rename') { setRenaming(true); return }
    if (action === 'settings') { setSettings(true); return }
    if (action === 'hide') {
      if (asksBeforeHide(image, image.capsules[open.capsule])) setAsking(true)
      else hide().catch(error => setFailure(`The capsule was not hidden. ${(error as Error).message}`))
      return
    }
    const element = elements.get(open.capsule)
    close()
    // The same action the keymap raises (keys.ts), so fold.tsx and help.tsx act on it as they do for a key.
    element?.dispatchEvent(new CustomEvent('capsule-dispatch', { bubbles: true,
      detail: { capsule: open.capsule, target: { kind: 'action', action, capsule: open.capsule } } }))
  }, [image, elements, open.capsule, close, hide])
  const moves = useContext(MoveContext)
  // Ticket 2529: a capsule whose pop-out machine runs offers Pop out while docked and Dock while floating; choosing one
  // raises menu.pop_out or menu.dock into that machine. Its words are the cas.menu.pop_out and cas.menu.dock text keys.
  const { machines } = useFrame()
  const popOut = machines?.hasPopOut(open.capsule) && !machines.errorFor(open.capsule, 'pop_out')
    ? machines.floating(open.capsule) ? 'dock' as const : 'pop_out' as const : undefined
  const popOutEntry = useCallback((): Entry | undefined => popOut && {
    label: text(image, locale, `cas.menu.${popOut}`),
    run: () => { close(); follow(open.capsule); machines?.menuEntry(open.capsule, popOut) } },
  [popOut, image, locale, close, follow, machines, open.capsule])
  const place = useCallback((target: string) => {
    close()
    moves.place(open.capsule, target)
  }, [moves, open.capsule, close])
  const reorder = useCallback((step: Step) => {
    close()
    moves.reorder(open.capsule, step.writes)
  }, [moves, open.capsule, close])
  const swap = useCallback((partner: Swap) => {
    close()
    moves.swap(open.capsule, partner.writes)
  }, [moves, open.capsule, close])
  const drawn = [...elements].filter(([, element]) => element.isConnected).map(([id]) => id).sort()
  const drawnKey = drawn.join('\0')
  const root = elements.get(open.capsule)?.closest<HTMLElement>('[data-renderer="app"]')?.dataset.capsuleId
  const fields = useMemo(() => root && drawn.includes(open.capsule) ? fieldsFor(image, locale, root, open.capsule) : [],
    [image, locale, root, open.capsule, drawnKey])
  const model = useMemo(() => {
    let owner: string | undefined
    try {
      const capsule = image.capsules[open.capsule], id = setting(capsule, 'interaction.menu')
      const places = placesFor(image, open.capsule, locale, new Set(drawn))
      // A capsule the app draws afloat (declared, or popped out by its machine: data-floating) holds no place in a host,
      // so it gets no Earlier or Later and its host-mates reorder without it (review round 1, task-2067-finding-1).
      const afloat = (at: string) => elements.get(at)?.dataset.floating === 'true'
      const steps = stepsFor(image, open.capsule, locale, new Set(drawn), afloat)
      const swaps = swapsFor(image, open.capsule, locale, new Set(drawn), afloat)
      // "nowhere" retains the original unavailable reason even when the target is also locked.
      const blocked = setting(capsule, 'placement.moves') === 'nowhere' ? undefined : moveReason(image, capsule, locale)
      const menu = typeof id === 'string' ? image.capsules[id] : undefined
      if (!menu || menu.renderer !== 'menu') throw Error('The capsule\'s menu isn\'t a menu capsule.')
      owner = id as string
      const opens = setting(menu, 'content.menu.opens')
      // Surface marks the heading of a capsule whose fold hides something (src/renderers.tsx).
      const folds = foldable(capsule) && !!elements.get(open.capsule)?.querySelector(':scope > .capsule-heading[data-folds]')
      const hideReason = shownReason(key => text(image, locale, key), store, moves.locked, moveReason(image, capsule, locale, SHOWN),
        resolvedSetting(image, capsule, 'lifecycle.protected')?.value === true, resolvedSetting(image, capsule, REMOVABLE)?.value === false)
      // Ticket 2580: Save layout, then the person's layouts by name, for each layouts item (goal 2).
      const layoutsEntry = (submenuOwner: string): Entry => {
        const title = layoutWord(image, locale, 'title'), save = layoutWord(image, locale, 'save'), profile = store?.address.profile
        let noStore = 'Read-only without a store'
        try { noStore = text(image, locale, 'cas.setting.no_store') } catch { /* The image predates the key. */ }
        const locked = moves.locked ? layoutLockReason(image, locale) : undefined
        const listed = profile ? ownLayouts(image, profile) : []
        return { label: title, submenu: { owner: submenuOwner, title, entries: [
          profile ? { label: save, run: () => setSaving(true) } : { label: save, reason: noStore },
          ...listed.map((layout): Entry => locked || !layouts ? { label: layout.name, reason: locked ?? text(image, locale, 'action.unavailable') }
            : { label: layout.name, preview: layout.id, run: () => { close(); layouts.apply(layout) } })] } }
      }
      const top = level(image, locale, id as string, capsuleLabel(image, locale, id as string),
        items(setting(menu, 'content.menu.items')), { run, folds, places, moveReason: blocked, place, steps, reorder,
          swaps, swap, layoutReason: moves.locked ? layoutLockReason(image, locale) : undefined,
          renameReason: renameReason(image, locale, open.capsule, store),
          hideReason, settingsReason: fields.length ? undefined : noSettingsReason(image, locale), layouts: layoutsEntry }, [id as string])
      const extra = popOutEntry()
      return { opens, owner, hideReason, top: extra ? { ...top, entries: [...top.entries, extra] } : top }
    } catch (error) { return { owner, error: (error as Error).message } }
  }, [image, locale, open.capsule, run, elements, moves, place, reorder, swap, drawnKey, store, fields, popOutEntry, layouts, close])
  const levels: Level[] = []
  if (model.top) {
    levels.push(model.top)
    for (const index of stack) {
      const entry = levels.at(-1)!.entries[index]
      if (entry === 'separator' || !entry?.submenu) break
      levels.push(entry.submenu)
    }
  }
  // The entry the pointer is over or focus is on. A layout's entry there is previewed (ticket 2580); any other entry, a
  // closed submenu, a dialog or the menu closing draws the person's own layout again.
  const [pointed, setPointed] = useState<{ level: number; index: number }>()
  const at = pointed && pointed.level < levels.length ? levels[pointed.level].entries[pointed.index] : undefined
  const previewing = at && at !== 'separator' && !at.reason && !renaming && !settings && !saving && !asking ? at.preview : undefined
  const show = layouts?.preview
  useEffect(() => { show?.(previewing) }, [show, previewing])
  useEffect(() => () => show?.(undefined), [show])
  const point = (level: number, index: number) => setPointed({ level, index })
  const unpoint = (level: number, index: number) => setPointed(p => p?.level === level && p.index === index ? undefined : p)
  // Each menu level follows its owner's resolved opacity, including linked capsules and inline submenus of one owner.
  const owners = new Set([...levels.map(l => l.owner), ...model.owner ? [model.owner] : []])
  const opacity = new Map([...owners].map(id => [id, capsuleOpacity(image.capsules[id])]))
  const sheets = [...opacity].map(([id, factor]) => {
    let design = ''
    try { design = designSheet(id, setting(image.capsules[id], 'design.parts'), image.theme,
      { part: 'menu', opacity: factor, overlay: true }) } catch { /* Keep the owner's opacity if its Design is invalid. */ }
    return [opacitySheet(id, factor, 'menu'), design].filter(Boolean).join('\n')
  }).filter(Boolean).join('\n')
  const entryOf = (list: HTMLElement | null | undefined, entry?: number) =>
    list?.querySelector<HTMLElement>(entry === undefined ? '[role="menuitem"]' : `[role="menuitem"][data-index="${entry}"]`)

  // Each menu sits inside the viewport: the first at the pointer, or against its capsule when it opens anchored or
  // pinned or from the keyboard; a submenu beside its item, on whichever side has room.
  useLayoutEffect(() => {
    const doc = document.documentElement, width = doc.clientWidth, height = doc.clientHeight
    const fit = (left: number, top: number, w: number, h: number) =>
      left >= 0 && top >= 0 && left + w <= width && top + h <= height
    const clamp = (value: number, size: number, limit: number) => Math.max(0, Math.min(value, limit - size))
    lists.current.slice(0, levels.length).forEach((list, n) => {
      if (!list) return
      const { width: w, height: h } = list.getBoundingClientRect()
      let left = 0, top = 0
      if (n === 0) {
        const anchor = elements.get(open.capsule)?.getBoundingClientRect()
        if ((open.at && model.opens !== 'anchored' && model.opens !== 'pinned') || !anchor) {
          const { x, y } = open.at ?? { x: 0, y: 0 }
          left = x + w <= width ? x : x - w
          top = y + h <= height ? y : y - h
        } else {
          const places = [[anchor.left, anchor.bottom], [anchor.left, anchor.top - h],
            [anchor.right, anchor.top], [anchor.left - w, anchor.top]].map(([x, y], i) => i < 2
            ? [clamp(x, w, width), y] : [x, clamp(y, h, height)])
          ;[left, top] = places.find(([x, y]) => fit(x, y, w, h)) ?? places[0]
        }
      } else {
        const parent = lists.current[n - 1]!.getBoundingClientRect()
        const item = entryOf(lists.current[n - 1], stack[n - 1])?.getBoundingClientRect() ?? parent
        left = parent.right + w <= width ? parent.right : parent.left - w
        top = item.top
      }
      list.style.left = `${clamp(left, w, width)}px`
      list.style.top = `${clamp(top, h, height)}px`
    })
  }, [stack, open, model, elements, levels.length])
  // Focus moves only when a menu opens or closes, never on a redraw (a live image or a capsule's box changing) or when
  // React runs the effect again for the same opening (StrictMode does, a moment later), so it stays on the item the
  // person moved to.
  const placed = useRef<{ open: Opening; stack: number[] }>()
  useLayoutEffect(() => {
    if (placed.current?.open === open && placed.current.stack === stack) return
    placed.current = { open, stack }
    const wanted = lists.current[focus.current.level]
    const first = entryOf(wanted, focus.current.entry)
    // Ticket 2287: a submenu with no entries of its own (only separators) keeps focus on the list itself, as it always
    // has, because Back is a way out rather than content; Back is still one ArrowDown away and Left or Escape work.
    const onlyBack = focus.current.entry === undefined && focus.current.level > 0 && first?.dataset.index === '-1' &&
      !wanted?.querySelector('[role="menuitem"]:not([data-index="-1"])')
    ;(onlyBack ? wanted : first ?? wanted)?.focus()
  }, [stack, open])
  useLayoutEffect(() => { if (failure) lists.current[0]?.focus() }, [failure])

  // A press outside every open menu closes them all and gives focus back to the capsule, before the press can move it.
  useEffect(() => {
    if (renaming || settings || saving || asking) return
    const outside = (event: MouseEvent) => {
      if (layer.current?.contains(event.target as Node)) return
      event.preventDefault()
      close()
    }
    document.addEventListener('mousedown', outside, true)
    return () => document.removeEventListener('mousedown', outside, true)
  }, [close, renaming, settings, saving, asking])

  const enter = (n: number, entry: number) => { focus.current = { level: n + 1 }; setStack([...stack.slice(0, n), entry]) }
  const leave = (n: number) => { focus.current = { level: n - 1, entry: stack[n - 1] }; setStack(stack.slice(0, n - 1)) }
  const activate = (n: number, index: number) => {
    // Back (data-index -1) is drawn first in every submenu; it leaves that submenu for the entry that opened it.
    if (index < 0) { leave(n); return }
    const entry = levels[n].entries[index]
    if (entry === 'separator') return
    if (entry.submenu) enter(n, index)
    else entry.run?.()
  }
  const key = (n: number) => (event: KeyboardEvent<HTMLDivElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const index = (entry: HTMLElement) => Number(entry.dataset.index)
    const move = (to: number) => all[(to + all.length) % all.length]?.focus()
    switch (event.key) {
      case 'ArrowDown': move(at + 1); break
      case 'ArrowUp': move(at < 0 ? all.length - 1 : at - 1); break
      case 'Home': move(0); break
      case 'End': move(all.length - 1); break
      case 'ArrowRight': {
        const entry = at >= 0 ? levels[n].entries[index(all[at])] : undefined
        if (entry && entry !== 'separator' && entry.submenu) enter(n, index(all[at]))
        break
      }
      case 'ArrowLeft': if (n > 0) leave(n); break
      case 'Escape': if (n > 0) leave(n); else close(); break
      case 'Enter': case ' ': if (at >= 0) activate(n, index(all[at])); break
      case 'Tab': close(); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  if (renaming) return <RenamePanel image={image} locale={locale} capsule={open.capsule} style={style} close={close} />
  if (settings) return <SettingsPanel image={image} locale={locale} capsule={open.capsule} fields={fields} style={style} close={close} />
  if (saving) return <SaveLayoutPanel image={image} locale={locale} style={style} close={close} />
  // A live image redraws the question with the reason Hide has now (the layout locked meanwhile, say), never closes it.
  if (asking) return <HideConfirm image={image} locale={locale} capsule={open.capsule} style={style}
    refused={model.error ?? model.hideReason} hide={hide} close={close} />
  // Ticket 2287: every submenu's first entry is Back, so a keyboard-only person can leave it without remembering
  // ArrowLeft. The word comes from the image's text table; an image built before the key existed keeps the fallback.
  let backWord = 'Back'
  try { backWord = text(image, locale, 'cas.menu.back') } catch { /* The image predates the key. */ }
  return <div ref={layer} className="menu-layer" style={style} data-over-frame="" onContextMenu={event => event.preventDefault()}>
    {sheets && <style>{sheets}</style>}
    {failure !== undefined || model.error !== undefined
      ? <div ref={element => { lists.current[0] = element }} className="capsule-menu" role="alert" tabIndex={-1} onKeyDown={key(0)}
        data-part="menu" data-part-of={model.owner}
        data-frameless={model.owner && setting(image.capsules[model.owner], 'appearance.frameless') === true ? 'true' : undefined}
        style={{ ...(model.owner ? framelessStyle(image.capsules[model.owner]) : {}), '--capsule-opacity': model.owner ? opacity.get(model.owner) : undefined } as CSSProperties}>
        <p className="capsule-error">{failure ?? model.error}</p></div>
      : levels.map((l, n) => <div key={n} ref={element => { lists.current[n] = element }} className="capsule-menu" role="menu" tabIndex={-1}
        style={{ ...framelessStyle(image.capsules[l.owner]), '--capsule-opacity': opacity.get(l.owner) } as CSSProperties}
        data-frameless={setting(image.capsules[l.owner], 'appearance.frameless') === true ? 'true' : undefined}
        aria-label={l.title} aria-orientation="vertical" data-part="menu" data-part-of={l.owner} onKeyDown={key(n)}>
        {n > 0 && <div role="menuitem" tabIndex={-1} className="menu-item" data-index={-1} data-part="item" data-part-of={l.owner}
          onClick={() => leave(n)}>
          <span className="menu-label" data-part="label" data-part-of={l.owner}>{backWord}</span>
        </div>}
        {l.entries.map((entry, index) => entry === 'separator'
          ? <div key={index} role="separator" className="menu-separator" data-part="separator" data-part-of={l.owner} />
          : <div key={index} role="menuitem" tabIndex={-1} className="menu-item" data-index={index} data-part="item" data-part-of={l.owner}
            aria-disabled={entry.reason ? true : undefined}
            aria-describedby={entry.reason ? `menu-${open.serial}-${n}-${index}` : undefined}
            {...entry.submenu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': stack[n] === index } : {}}
            onMouseEnter={() => point(n, index)} onFocus={() => point(n, index)}
            onMouseLeave={() => unpoint(n, index)} onBlur={() => unpoint(n, index)}
            onClick={() => { if (!entry.reason) activate(n, index) }}>
            <span className="menu-label" data-part="label" data-part-of={l.owner}>{entry.label}</span>
            {entry.reason && <span className="menu-reason" id={`menu-${open.serial}-${n}-${index}`} aria-hidden="true">{entry.reason}</span>}
            {entry.submenu && <span className="menu-arrow" data-part="submenu_arrow" data-part-of={l.owner} aria-hidden="true">
              <svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" /></svg></span>}
          </div>)}
      </div>)}
  </div>
}
