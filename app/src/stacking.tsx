// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 ARC-0012 IMP-0012 IMP-0017
// trace: REQ-0029 ARC-0015 IMP-0018 TST-0016
// trace: TST-0014
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { capsuleOpacity } from './theme'
import { numberSetting, setting, type AppImage, type Capsule } from './image'
import type { FoldStore } from './fold'
import { saveSettings, type StoredValueError } from './store'
import { layoutLocked, type Session } from './place-in'
import { DockMoveContext } from './drag-move'
import { fixedSize, noResizes, resizeAxes, useFloatResizes, type FloatSize, type FloatResizes } from './float-resize'
import { failure as fault, said } from './words'

export const stackingPriority = (capsule: Capsule) => numberSetting(capsule, 'layout.layer', 1) +
  (setting(capsule, 'layout.on_top') === true ? 100 : 0)

// Rank floats separately from docked content. Equal settings retain the DOM's existing order.
export function floatingPriorities(image: AppImage): Map<string, number> {
  const tuple = (c: Capsule) => [Number(setting(c, 'layout.on_top') === true),
    numberSetting(c, 'placement.float_layer', 5), numberSetting(c, 'layout.layer', 1),
    numberSetting(c, 'placement.order', 0)]
  const compare = (a: Capsule, b: Capsule) => {
    const x = tuple(a), y = tuple(b)
    return x.map((n,i) => n-y[i]).find(n => n !== 0) ?? 0
  }
  const entries = Object.entries(image.capsules).sort(([,a],[,b]) => compare(a,b))
  let rank = 1000
  return new Map(entries.map(([id,c],i) => {
    if (i && compare(entries[i-1][1],c)) rank++
    return [id,rank]
  }))
}

// A floating capsule's position in the content-relative pixels of placement.float_x and float_y.
export interface Point { x: number; y: number }
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))
// Where a floating capsule draws: its float_x/float_y (or a session position) from the content origin, kept inside
// the viewport. The origin is the app root's content host; the undocked frame keeps its main subtree with
// display: contents, so its host supplies the actual content box.
export function floatBox(capsule: Capsule, root: string, elements: ReadonlyMap<string, HTMLElement>, moved?: Point, resized?: FloatSize) {
  const host = elements.get(root)?.querySelector(':scope > .host-contents')
  const area = host?.querySelector(':scope:not(.frame-undocked) > .frame-main') ?? host
  const rect = area?.getBoundingClientRect(), origin = { left: rect?.left ?? 0, top: rect?.top ?? 0 }
  const width = fixedSize(capsule, 'width', resized) ?? Math.min(numberSetting(capsule, 'placement.float_width', 380), window.innerWidth)
  const height = fixedSize(capsule, 'height', resized) ?? Math.min(elements.get(capsule.declaration.id)?.getBoundingClientRect().height || 1, window.innerHeight)
  const x = moved?.x ?? numberSetting(capsule, 'placement.float_x', 0), y = moved?.y ?? numberSetting(capsule, 'placement.float_y', 0)
  return { width, height, origin, left: clamp(origin.left + x, 0, window.innerWidth - width),
    top: clamp(origin.top + y, 0, window.innerHeight - height) }
}

// Where a floating capsule's two grips draw, in viewport pixels, from its drawn box. Move sits 8 px inside the top
// right corner and Resize 8 px inside the bottom right, both 24 px. A capsule too short for that column (under 64 px,
// which an auto height can be) stacks the two at 12 px with a 7 px inset, and one shorter still (under 38 px) sets them
// side by side in the top right corner, so the two never overlap and each stays reachable at every drawn size
// (ticket 2154 review round 1). The inset leaves 4 px between a grip and a focused capsule's 3 px outline, and both
// grips stay inside the capsule.
export function gripBoxes(left: number, top: number, width: number, height: number) {
  // A 24 px column needs 64 px of height, a 12 px column 38 px; below that only a row fits.
  const size = height >= 64 ? 24 : 12, inset = size === 24 ? 8 : 7
  const column = height >= inset * 2 + size * 2
  const cornerLeft = left + width - inset - size, cornerTop = top + height - inset - size
  return { size, icon: Math.round(size * 2 / 3), moveLeft: column ? cornerLeft : cornerLeft - size,
    moveTop: top + inset, resizeLeft: cornerLeft, resizeTop: column ? cornerTop : top + inset }
}

// Viewport geometry is derived at draw time; resizing never writes clamped values back to the settings.
export function useFloatingGeometry(enabled: boolean, capsule: Capsule, root: string,
  elements: ReadonlyMap<string, HTMLElement>, moved?: Point): CSSProperties | undefined {
  const id = capsule.declaration.id
  const resize = useContext(MoveContext).resize ?? noResizes
  const resized = useSyncExternalStore(resize.subscribe, () => resize.at(id))
  const host = () => elements.get(root)?.querySelector(':scope > .host-contents')
  const measure = () => {
    const { width, height, left, top } = floatBox(capsule, root, elements, moved, resized)
    const grip = gripBoxes(left, top, width, height)
    return { width, left, top, height: fixedSize(capsule, 'height', resized) ?? 'auto', maxHeight: window.innerHeight,
      '--float-grip-size': `${grip.size}px`, '--float-grip-icon': `${grip.icon}px`,
      '--float-move-left': `${grip.moveLeft}px`, '--float-move-top': `${grip.moveTop}px`,
      '--float-resize-left': `${grip.resizeLeft}px`, '--float-resize-top': `${grip.resizeTop}px` }
  }
  const [box, setBox] = useState(measure)
  useLayoutEffect(() => {
    if (!enabled) return
    const watched = new Set<Element>()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    function update() {
      // Ancestor refs arrive after this child's layout effect. Watch both content boxes once they arrive,
      // including the boxless main, so the last bar floating/docking updates an already floating capsule.
      const area = host()
      for (const element of [elements.get(id), area, area?.querySelector(':scope > .frame-main')])
        if (element && !watched.has(element)) { observer?.observe(element); watched.add(element) }
      const next = measure(); setBox(old => Object.keys(next).every(key =>
        next[key as keyof typeof next] === old[key as keyof typeof old]) ? old : next)
    }
    update()
    // Ticket 2366: the update above ran before the content host's ref was set, so it measured from origin 0 and the
    // capsule would stay there until a ResizeObserver callback in a later frame (a slow renderer shows the old place,
    // and capsuleBoxes reports it). A microtask runs after this commit's refs are all set and before the browser
    // renders, so the first frame the page can show already has the capsule in its place.
    let gone = false
    queueMicrotask(() => { if (!gone) flushSync(update) })
    window.addEventListener('resize',update); window.addEventListener('scroll',update,true)
    return () => { gone = true; observer?.disconnect(); window.removeEventListener('resize',update); window.removeEventListener('scroll',update,true) }
  }, [enabled, capsule, root, elements, id, moved, resized])
  return enabled ? { position: 'fixed', ...box, maxWidth: 'none', margin: 0, overflow: 'auto' } : undefined
}

// ---------- moving a floating capsule (ticket 1901) ----------
// A floating capsule moves where its resolved placement.moves isn't "nowhere".
export const movable = (capsule: Capsule) => setting(capsule, 'placement.moves') !== 'nowhere'
export interface FloatMoves {
  locked?: boolean
  resize?: FloatResizes
  at: (id: string) => Point | undefined
  subscribe: (listener: () => void) => () => void
  // An arrow-key step: moves the capsule and drops it 600 ms after the last step.
  step: (id: string, dx: number, dy: number) => void
  // A drag from the grip, followed on the window until the pointer is released; the release drops it.
  grab: (id: string, event: globalThis.PointerEvent) => void
  // The pointer holding the capsule's gesture, so a redrawn grip can take its capture over.
  held: (id: string) => number | undefined
  // Ticket 2019: puts the capsule in another place (home, float or capsule-id/host) from its menu's Place-in list.
  place: (id: string, target: string) => void
  // Ticket 2058: moves the capsule one place within its host (Earlier or Later), writing each changed sibling's order.
  reorder: (id: string, writes: { capsule: string; value: number }[]) => void
  // Ticket 2083: exchanges the capsule's place with a partner's, writing both capsules' target and order.
  swap: (id: string, writes: { capsule: string; target: string; order: number }[]) => void
  // Ticket 2287: Escape cancels a move in progress - this capsule's, or every capsule's when no id is given - putting
  // it back where the gesture started and saving nothing. It says whether there was a gesture to cancel.
  cancel?: (id?: string) => boolean
}
interface Gesture {
  before?: Point
  moved: boolean
  timer?: ReturnType<typeof setTimeout>
  pointer?: { id: number; rebase: () => void; detach: () => void }
}
export const MoveContext = createContext<FloatMoves>({ at: () => undefined, subscribe: () => () => {}, step: () => {}, grab: () => {},
  held: () => undefined, place: () => {}, reorder: () => {}, swap: () => {} })
// The session position of one capsule, so only that capsule redraws while it moves.
export function useMoved(id: string): Point | undefined {
  const moves = useContext(MoveContext)
  return useSyncExternalStore(moves.subscribe, () => moves.at(id))
}
const SETTINGS = ['placement.float_x', 'placement.float_y'] as const

// Where the person moved floating capsules this session. Without a store a move lasts for the session. With one, each
// drop saves float_x and float_y as the profile's personal values in one change set, one save at a time, at the newest
// store snapshot: the first save uses the values read at load, and a save after an earlier one settled reads the store
// first. A refused or failed save puts the capsule back where the store last had it, shows the reason on it and drops
// its moves already waiting. A new store snapshot (a live update) takes over every position that isn't being moved or
// saved, so the capsule then draws at what the store keeps.
// One rule for every gesture (lead, 2026-10-31): from the first change of position to the gesture's end, the final
// position is saved exactly once; nothing is saved while a pointer is held, and no move is lost. A gesture ends on
// pointer up, pointer cancel or a lost capture, or 600 ms after the last arrow key when no pointer is held. Each
// capsule has one gesture record (whether it moved, the held pointer, the keyboard timer) that every input path writes
// to. It lives here, not in the grip, so a live update that brings a new store snapshot or redraws the grip neither
// ends a gesture nor saves it early.
// Ticket 2019 puts a capsule in another place through the same save path: one change set saving placement.target as
// the profile's personal value, queued with the float saves at the newest snapshot. Without a store, or once a save is
// kept, the chosen target stands in for the stored one (targets, which App.tsx's ImageView draws with) until a new
// store snapshot brings what the store keeps. A refused or failed save leaves the capsule where it was, with the reason on it.
// Ticket 2058's Earlier and Later save the changed siblings' placement.order the same way, in one change set, with any
// refusal on the capsule that moved. Ticket 2083's Swap with saves both capsules' target and order in one change set.
export function useFloatMoves(image: AppImage, root: string, elements: ReadonlyMap<string, HTMLElement>, store?: FoldStore):
  { moves: FloatMoves; errors: StoredValueError[]; targets: ReadonlyMap<string, Session> } {
  const positions = useRef(new Map<string, Point>()), listeners = useRef(new Set<() => void>())
  const notify = () => { for (const listener of listeners.current) listener() }
  const set = useCallback((next: Map<string, Point>) => { positions.current = next; notify() }, [])
  const latest = useRef(store), stale = useRef(false), queue = useRef(Promise.resolve())
  const moving = useRef(new Set<string>()), pending = useRef(new Map<string, number>()), dropped = useRef(new Map<string, number>())
  const gestures = useRef(new Map<string, Gesture>())
  const current = useRef({ image, root, store })
  current.current = { image, root, store }
  const locked = layoutLocked(image, root)
  const isLocked = () => layoutLocked(current.current.image, current.current.root)
  // Resize writes share the placement queue and its newest snapshot; no concurrent gesture saves at a stale revision.
  const saveSize = useCallback((id: string, values: FloatSize) => {
    const store = current.current.store
    if (!store) return Promise.resolve()
    const task = queue.current.then(async () => {
      try {
        if (isLocked()) return
        if (stale.current && latest.current?.refresh) {
          const read = await latest.current.refresh()
          if (!read) throw fault('cas.store.unread_before')
          latest.current = read
        }
        const snapshot = latest.current ?? store
        if (isLocked()) return
        await saveSettings(store.address, snapshot.revision, Object.entries(values).map(([side, value]) => {
          const setting = `layout.${side}`
          const revision = snapshot.values?.find(v => v.capsule === id && v.setting === setting &&
            v.scope === 'personal' && v.person === store.address.profile)?.revision ?? null
          return { capsule: id, setting, value, replaces_revision: revision }
        }), said('cas.intent.resize', { capsule: id }))
      } finally { stale.current = true }
    })
    queue.current = task.catch(() => {})
    return task
  }, [])
  const resized = useFloatResizes(image, elements, store, saveSize, locked)
  const [errors, setErrors] = useState<StoredValueError[]>([])
  const [targets, setTargets] = useState<ReadonlyMap<string, Session>>(new Map())
  const placing = useRef(new Map<string, number>()), refocus = useRef<string>()
  const seen = useRef(store)
  useLayoutEffect(() => {
    const reread = store !== undefined && store !== seen.current
    seen.current = store
    if (reread) latest.current = store
    const next = new Map([...positions.current].filter(([id]) => Object.hasOwn(image.capsules, id) &&
      !(reread && !moving.current.has(id) && !pending.current.get(id))))
    if (next.size !== positions.current.size) set(next)
    if (reread) setTargets(previous => {
      const kept = new Map([...previous].filter(([id]) => placing.current.get(id)))
      return kept.size === previous.size ? previous : kept
    })
  }, [image, store, set])
  // A capsule put in another place is drawn anew there; keyboard focus left on it (now on the page) follows it.
  useLayoutEffect(() => {
    const id = refocus.current
    refocus.current = undefined
    if (id && (!document.activeElement || document.activeElement === document.body)) elements.get(id)?.focus()
  }, [targets, elements])
  const moves = useMemo<FloatMoves & { end: () => void; cancel: () => void }>(() => {
    // Place-in's, reordering's and swapping's shared save path: the session values of one or more capsules for capsule
    // id's action. Without a store they are kept for the session. With one, each session value (target, order or both)
    // is saved as its setting's personal value in one change set at the newest snapshot, queued with the float saves,
    // each naming the stored revision it replaces; once kept, the session values draw until the store's next snapshot.
    // A refusal or failure shows on capsule id only, under setting.
    const personal = (id: string, setting: 'placement.target' | 'placement.order',
      changes: { capsule: string; session: Session }[], intent: string, failure: string) => {
      if (isLocked()) return
      const store = current.current.store
      const apply = () => setTargets(previous => {
        const next = new Map(previous)
        for (const { capsule, session } of changes) next.set(capsule, { ...next.get(capsule), ...session })
        return next
      })
      if (elements.get(id)?.contains(document.activeElement)) refocus.current = id
      if (!store) { apply(); return }
      for (const { capsule } of changes) placing.current.set(capsule, (placing.current.get(capsule) ?? 0) + 1)
      const others = (list: StoredValueError[]) => list.filter(error => !(error.capsule === id && error.setting === setting))
      queue.current = queue.current.then(async () => {
        try {
          if (isLocked()) return
          if (stale.current && latest.current?.refresh) {
            stale.current = false
            const read = await latest.current.refresh()
            if (!read) throw fault('cas.store.unread_before')
            latest.current = read
          }
          const snapshot = latest.current ?? store
          if (isLocked()) return
          const revision = (capsule: string, at: string) => snapshot.values?.find(v => v.capsule === capsule && v.setting === at &&
            v.scope === 'personal' && v.person === store.address.profile)?.revision ?? null
          await saveSettings(store.address, snapshot.revision, changes.flatMap(({ capsule, session }) =>
            ([['placement.target', session.target], ['placement.order', session.order]] as const)
              .filter(([, value]) => value !== undefined)
              .map(([at, value]) => ({ capsule, setting: at, value, replaces_revision: revision(capsule, at) }))), intent)
          setErrors(others)
          apply()
        } catch (error) {
          setErrors(previous => [...others(previous), { capsule: id, setting, message: `${failure} ${(error as Error).message}` }])
        } finally {
          for (const { capsule } of changes) placing.current.set(capsule, placing.current.get(capsule)! - 1)
          stale.current = true
        }
      })
    }
    const box = (id: string) => {
      if (isLocked()) return
      const capsule = current.current.image.capsules[id]
      return capsule && floatBox(capsule, current.current.root, elements, positions.current.get(id), resized.resize.at(id))
    }
    // A drawn position as float_x/float_y: inside the viewport, and not above or left of the content origin.
    const to = (b: NonNullable<ReturnType<typeof box>>, left: number, top: number): Point => {
      const px = (n: number) => clamp(Math.round(n), 0, 10000)
      return { x: px(clamp(left, 0, window.innerWidth - b.width) - b.origin.left),
        y: px(clamp(top, 0, window.innerHeight - b.height) - b.origin.top) }
    }
    const gesture = (id: string) => {
      let g = gestures.current.get(id)
      if (!g) { g = { moved: false, before: positions.current.get(id) }; gestures.current.set(id, g); moving.current.add(id) }
      return g
    }
    // Every change of position goes through here and marks its gesture as moved.
    const move = (id: string, g: Gesture, at: Point) => {
      const old = positions.current.get(id)
      if (old?.x === at.x && old?.y === at.y) return
      g.moved = true
      set(new Map(positions.current).set(id, at))
    }
    // The gesture's end: its listeners and timer go, and a gesture that moved is saved, once.
    const finish = (id: string) => {
      if (isLocked()) { cancel(id); return }
      const g = gestures.current.get(id)
      if (!g) return
      gestures.current.delete(id)
      clearTimeout(g.timer)
      g.pointer?.detach()
      if (g.moved) drop(id)
      else moving.current.delete(id)
    }
    const cancel = (id: string) => {
      const g = gestures.current.get(id)
      if (!g) return
      gestures.current.delete(id); clearTimeout(g.timer); g.pointer?.detach(); moving.current.delete(id)
      const next = new Map(positions.current)
      if (g.before) next.set(id, g.before); else next.delete(id)
      set(next)
    }
    // A drop ends a gesture that moved, so the move is the person's and its save is kept: layout.locked stops new
    // gestures and cancels one still in progress (finish above and the lock effect below), never a save already queued.
    const drop = (id: string) => {
      moving.current.delete(id)
      const at = positions.current.get(id), store = current.current.store
      if (!store || !at) return
      const turn = dropped.current.get(id) ?? 0
      pending.current.set(id, (pending.current.get(id) ?? 0) + 1)
      const settled = () => { pending.current.set(id, pending.current.get(id)! - 1); stale.current = true }
      queue.current = queue.current.then(async () => {
        if ((dropped.current.get(id) ?? 0) !== turn) return settled()
        try {
          if (stale.current && latest.current?.refresh) {
            stale.current = false
            const read = await latest.current.refresh()
            if (!read) throw fault('cas.store.unread_before')
            latest.current = read
          }
          const snapshot = latest.current ?? store
          const revision = (setting: string) => snapshot.values?.find(v => v.capsule === id && v.setting === setting &&
            v.scope === 'personal' && v.person === store.address.profile)?.revision ?? null
          await saveSettings(store.address, snapshot.revision, SETTINGS.map((setting, i) =>
            ({ capsule: id, setting, value: i ? at.y : at.x, replaces_revision: revision(setting) })), said('cas.intent.move', { capsule: id }))
          setErrors(previous => previous.filter(error => error.capsule !== id))
        } catch (error) {
          dropped.current.set(id, turn + 1)
          const next = new Map(positions.current); next.delete(id); set(next)
          setErrors(previous => [...previous.filter(error => error.capsule !== id), { capsule: id, setting: SETTINGS[0],
            message: said('cas.float.move.failed', { reason: (error as Error).message }) }])
        } finally { settled() }
      })
    }
    return {
      resize: resized.resize,
      at: id => positions.current.get(id),
      subscribe: listener => { listeners.current.add(listener); return () => listeners.current.delete(listener) },
      step: (id, dx, dy) => {
        const b = box(id)
        if (!b) return
        const g = gesture(id)
        move(id, g, to(b, b.left + dx, b.top + dy))
        clearTimeout(g.timer)
        g.timer = undefined
        // While a pointer holds the capsule its release ends the gesture; the next pointer move continues from here.
        if (g.pointer) g.pointer.rebase()
        else g.timer = setTimeout(() => finish(id), DROP_MS)
      },
      grab: (id, event) => {
        const b = box(id)
        if (!b) return
        const g = gesture(id)
        // Arrow-key steps waiting for their timer are carried into this drag and saved with its release.
        clearTimeout(g.timer)
        g.timer = undefined
        g.pointer?.detach()
        const pointer = event.pointerId
        let last = { x: event.clientX, y: event.clientY }, start = { ...last, left: b.left, top: b.top }
        const follow = (e: globalThis.PointerEvent) => {
          if (e.pointerId !== pointer) return
          const now = box(id)
          if (!now) return
          last = { x: e.clientX, y: e.clientY }
          move(id, g, to(now, start.left + e.clientX - start.x, start.top + e.clientY - start.y))
        }
        const release = (e: globalThis.PointerEvent) => { if (e.pointerId === pointer) finish(id) }
        // A capture lost because the grip was redrawn (a live update) isn't an end: the pointer is still held, and the
        // new grip takes the capture over. Any other lost capture ends the gesture.
        const lost = (e: globalThis.PointerEvent) => {
          if (e.pointerId !== pointer) return
          const target = e.target
          if (target instanceof Element && target.isConnected) finish(id)
        }
        const events = [['pointermove', follow], ['pointerup', release], ['pointercancel', release], ['lostpointercapture', lost]] as const
        for (const [name, listener] of events) window.addEventListener(name, listener, true)
        g.pointer = { id: pointer,
          rebase: () => { const now = box(id); if (now) start = { ...last, left: now.left, top: now.top } },
          detach: () => { for (const [name, listener] of events) window.removeEventListener(name, listener, true) } }
      },
      held: id => gestures.current.get(id)?.pointer?.id,
      place: (id, target) => personal(id, 'placement.target', [{ capsule: id, session: { target } }], said('cas.intent.place', { capsule: id, target }),
        said('cas.place.failed')),
      reorder: (id, writes) => personal(id, 'placement.order', writes.map(w => ({ capsule: w.capsule, session: { order: w.value } })),
        said('cas.intent.reorder', { capsule: id }), said('cas.place.reorder.failed')),
      swap: (id, writes) => personal(id, 'placement.target', writes.map(w => ({ capsule: w.capsule,
        session: { target: w.target, order: w.order } })), said('cas.intent.swap', { capsules: writes.map(w => w.capsule).join(said('cas.intent.swap.and')) }),
        said('cas.place.swap.failed')),
      end: () => { for (const id of [...gestures.current.keys()]) finish(id) },
      cancel: (id?: string) => {
        const ids = id === undefined ? [...gestures.current.keys()] : gestures.current.has(id) ? [id] : []
        for (const one of ids) cancel(one)
        return ids.length > 0
      },
    }
  }, [elements, set, resized.resize])
  useLayoutEffect(() => { if (locked) moves.cancel() }, [locked, moves])
  // An app that stops drawing (a new view) still saves each move where it ended.
  useEffect(() => () => moves.end(), [moves])
  const controls = useMemo(() => ({ ...moves, locked }), [moves, locked])
  return { moves: controls, errors: [...errors, ...resized.errors], targets }
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const DROP_MS = 600
export function ResizeGrip({ id, capsule, label }: { id: string; capsule: Capsule; label: string }) {
  const moves = useContext(MoveContext), resize = moves.resize ?? noResizes
  const take = useCallback((element: HTMLButtonElement | null) => {
    const pointer = resize.held(id)
    if (element && pointer !== undefined) try { element.setPointerCapture?.(pointer) } catch { /* Already released. */ }
  }, [resize, id])
  const axes = resizeAxes(capsule)
  if (moves.locked || (!axes.width && !axes.height)) return null
  return <button type="button" className="resize-grip" aria-label={label} title={label} ref={take}
    data-part="resize_grip" data-part-of={id}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture?.(event.pointerId)
      resize.grab(id, event.nativeEvent)
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); resize.cancel(id); return }
      const step = STEPS[event.key]
      if (!step || event.ctrlKey || event.altKey || event.metaKey) return
      event.preventDefault()
      const n = event.shiftKey ? 50 : 10
      resize.step(id, step[0] * n, step[1] * n)
    }}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13 13 3M8 13l5-5M12 13l1-1" /></svg>
  </button>
}
// A floating capsule's move grip: drag it, or with it focused press an arrow key (10 px, Shift 50 px). The capsule
// stays inside the viewport and doesn't go above or left of the content origin its position is measured from, so a
// saved position is never negative. A drop is the pointer's release, or 600 ms after the last arrow key.
export function MoveGrip({ id, label, docked = false }: { id: string; label: string; docked?: boolean }) {
  const moves = useContext(MoveContext)
  const dock = useContext(DockMoveContext)
  // A grip redrawn mid-drag takes the held pointer's capture over. Its part identity (data-part, data-part-of) lets
  // useKeepFocus (live-store.ts) give a redrawn grip the keyboard back, so arrow keys go on moving it.
  const take = useCallback((element: HTMLButtonElement | null) => {
    const pointer = element ? (docked ? dock : moves).held(id) : undefined
    if (pointer !== undefined) try { element!.setPointerCapture?.(pointer) } catch { /* The pointer was released already. */ }
  }, [moves, dock, docked, id])
  if (moves.locked || (docked && !dock.places(id).length)) return null
  return <button type="button" className="move-grip" aria-label={label} title={label} ref={take}
    tabIndex={docked ? -1 : undefined} data-docked-grip={docked ? '' : undefined}
    data-part="move_grip" data-part-of={id}
    onPointerDown={event => {
      if (docked || event.button !== 0) return // The docked controller owns its pointer before the keymap.
      event.preventDefault() // no text selection or native drag while moving
      // keys.ts focuses the capsule on a press; the grabbed grip keeps the keyboard, so arrow keys go on moving it.
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture?.(event.pointerId)
      moves.grab(id, event.nativeEvent)
    }}
    onKeyDown={event => {
      if (docked) return
      // Escape cancels the move in progress: the capsule goes back to where it started and the waiting drop saves
      // nothing. With no move to cancel the key falls through to the app's own Escape.
      if (event.key === 'Escape' && moves.cancel?.(id)) { event.preventDefault(); event.stopPropagation(); return }
      const step = STEPS[event.key]
      if (!step || event.ctrlKey || event.altKey || event.metaKey) return
      event.preventDefault()
      const n = event.shiftKey ? 50 : 10
      moves.step(id, step[0] * n, step[1] * n)
    }}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1v14M1 8h14M8 1 6 3M8 1l2 2M8 15l-2-2M8 15l2-2M1 8l2-2M1 8l2 2M15 8l-2-2M15 8l-2 2" /></svg>
  </button>
}
// Normally these wrappers generate no boxes. A surface that must escape an ancestor's painting group uses the
// browser's top layer, while its anchor keeps its place. The section and all native event ancestry stay intact.
export function StackSurface({ id, children }: { id: string; children: ReactNode }) {
  return <span data-stack-anchor={id}><span data-stack-surface="">{children}</span></span>
}
interface Elevated { anchor: HTMLElement; surface: HTMLElement; floating: boolean }
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const unrelated = (a: HTMLElement, b: HTMLElement) => !a.contains(b) && !b.contains(a)
const clips = (overflow: string) => /^(hidden|clip|scroll|auto)$/.test(overflow)
const context = (style: CSSStyleDeclaration) => Number(style.opacity) < 1 || style.transform !== 'none' ||
  style.filter !== 'none' || style.backdropFilter !== 'none' || style.perspective !== 'none' || style.isolation === 'isolate' ||
  (style.zIndex !== 'auto' && style.zIndex !== '' && style.position !== 'static')

export function keepStacking(image: AppImage, root: HTMLElement, elements: ReadonlyMap<string, HTMLElement>): () => void {
  if (typeof HTMLElement.prototype.showPopover !== 'function') return () => {}
  const elevated = new Map<HTMLElement, Elevated>(), priorities = new Map(Object.entries(image.capsules).map(([id,c]) => [id,stackingPriority(c)]))
  const anchored = CSS.supports('left', 'anchor(left)') && CSS.supports('width', 'anchor-size(width)')
  const zeros = new Set(Object.entries(image.capsules).filter(([,c]) => capsuleOpacity(c) === 0).map(([id]) => id))
  let ordered: HTMLElement[] = [], frame = 0
  const restore = (element: HTMLElement) => {
    const entry = elevated.get(element)!
    const focus = document.activeElement, held = focus instanceof HTMLElement && entry.surface.contains(focus)
    if (entry.surface.matches(':popover-open')) entry.surface.hidePopover()
    entry.surface.removeAttribute('popover'); entry.surface.removeAttribute('style'); delete entry.surface.dataset.stackZeroFor
    entry.anchor.removeAttribute('style'); elevated.delete(element)
    if (held && focus.isConnected && document.activeElement !== focus) focus.focus({preventScroll:true})
  }
  const update = () => {
    cancelAnimationFrame(frame)
    const drawn = [...elements.values()].filter(e => e.isConnected && root.contains(e))
    const rank = (e: HTMLElement) => Number(e.style.zIndex) || priorities.get(e.dataset.capsuleId!) || 1
    const floating = (e: HTMLElement) => e.dataset.floating === 'true'
    // Use the same total order to find conflicts, lift peers and paint surfaces. Equal priorities keep DOM order.
    const compare = (a: HTMLElement, b: HTMLElement) => rank(a)-rank(b) || (a === b ? 0 :
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    const styles = new Map<HTMLElement, CSSStyleDeclaration>()
    const css = (e: HTMLElement) => { let s = styles.get(e); if (!s) { s = getComputedStyle(e); styles.set(e,s) }; return s }
    const wanted = new Set<HTMLElement>()
    for (const element of drawn) if (floating(element) && element.parentElement?.hasAttribute('data-stack-surface')) wanted.add(element)
    // Only conflicting branches need elevation. Shared ancestors keep their normal compositing, and lower-priority
    // siblings are never lifted merely because another child has on_top enabled.
    for (const element of drawn) {
      if (rank(element) <= 1 || !element.parentElement?.hasAttribute('data-stack-surface')) continue
      for (const peer of drawn) {
        if (compare(element,peer) <= 0 || !unrelated(element,peer) || !overlaps(element.getBoundingClientRect(),peer.getBoundingClientRect())) continue
        for (let parent: HTMLElement | null = element.parentElement; parent && parent !== root; parent = parent.parentElement) {
          if (!parent.hasAttribute('data-stack-surface') && !parent.hasAttribute('data-stack-anchor') && !parent.contains(peer) && context(css(parent))) { wanted.add(element); break }
        }
      }
    }
    // Once one surface escapes, every higher-priority overlapping branch must remain above it too.
    for (const element of wanted) for (const peer of drawn)
      if (compare(peer,element) > 0 &&
          unrelated(element,peer) && peer.parentElement?.hasAttribute('data-stack-surface') &&
          overlaps(element.getBoundingClientRect(),peer.getBoundingClientRect())) wanted.add(peer)
    // Opening a menu or dialog must keep it above the frame, even while an ancestor animation continues.
    if (!document.querySelector('[data-over-frame]')) {
      for (const [element,entry] of elevated) if (!wanted.has(element) || entry.floating !== floating(element)) restore(element)
      for (const element of wanted) if (!elevated.has(element)) {
        const surface = element.parentElement!, anchor = surface.parentElement!, rect = element.getBoundingClientRect()
        const width = element.style.width || (element.dataset.form === 'icon' || css(element).display === 'inline' || css(element).display === 'inline-flex' ? `${rect.width}px` : '100%')
        const isFloat = floating(element)
        elevated.set(element,{anchor,surface,floating:isFloat})
        anchor.style.cssText = isFloat ? 'display:contents' : `display:block;box-sizing:border-box;flex:none;width:${width};height:${rect.height}px;max-width:100%`
        surface.setAttribute('popover','manual')
        surface.style.cssText = 'display:block;position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;box-sizing:border-box'
        if (isFloat) {
          surface.style.left = '0'; surface.style.top = '0'; surface.style.width = '100vw'; surface.style.height = '0'
        } else if (anchored) {
          const name = `--capsule-stack-${Array.from(element.dataset.capsuleId!).map(c => c.codePointAt(0)!.toString(16)).join('_')}`
          anchor.style.setProperty('anchor-name',name); surface.style.setProperty('position-anchor',name)
          surface.style.left = 'anchor(left)'; surface.style.top = 'anchor(top)'; surface.style.width = 'anchor-size(width)'
        }
      }
      const next = [...elevated.keys()].sort(compare)
      if (next.length !== ordered.length || next.some((e,i) => ordered[i] !== e || !elevated.get(e)!.surface.matches(':popover-open'))) {
        const focus = document.activeElement
        for (const element of ordered) { const surface = elevated.get(element)?.surface; if (surface?.matches(':popover-open')) surface.hidePopover() }
        for (const element of next) elevated.get(element)!.surface.showPopover()
        if (focus instanceof HTMLElement && focus.isConnected && document.activeElement !== focus) focus.focus({preventScroll:true})
        ordered = next
      }
    }
    for (const [element,{anchor,surface,floating:isFloat}] of elevated) {
      if (!element.isConnected) { restore(element); continue }
      const box = anchor.getBoundingClientRect()
      if (!isFloat && !anchored) { surface.style.left = `${box.left}px`; surface.style.top = `${box.top}px`; surface.style.width = `${box.width}px` }
      // A top-layer surface is outside every ancestor's painting group. Carry their opacity once, separately from
      // the capsule's own Design/setting opacity, and their filters (a Design shimmer is a brightness filter) in the
      // order the browser applies nested ones, nearest first; sampling CSS also follows hover states and animations.
      // An ancestor's translation (slide_in) needs nothing: the surface follows its anchor's box.
      let opacity = 1, zero: string | undefined
      const filters: string[] = []
      let left = 0, top = 0, right = box.width, bottom = element.getBoundingClientRect().height
      for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
        if (parent.hasAttribute('data-stack-surface') || parent.hasAttribute('data-stack-anchor')) continue
        const style = css(parent); opacity *= Number(style.opacity)
        if (style.filter && style.filter !== 'none') filters.push(style.filter)
        if (zeros.has(parent.dataset.capsuleId!)) zero = parent.dataset.capsuleId
        const rect = parent.getBoundingClientRect()
        if (clips(style.overflowX)) { left = Math.max(left,rect.left-box.left); right = Math.min(right,rect.right-box.left) }
        if (clips(style.overflowY)) { top = Math.max(top,rect.top-box.top); bottom = Math.min(bottom,rect.bottom-box.top) }
      }
      surface.style.opacity = String(opacity)
      surface.style.filter = filters.join(' ')
      if (zero) surface.dataset.stackZeroFor = zero; else delete surface.dataset.stackZeroFor
      const height = element.getBoundingClientRect().height
      if (!isFloat) {
        anchor.style.height = `${height}px`
        surface.style.clipPath = `inset(${Math.max(0,top)}px ${Math.max(0,box.width-right)}px ${Math.max(0,height-bottom)}px ${Math.max(0,left)}px)`
      }
    }
    frame = requestAnimationFrame(update)
  }
  // A top-layer surface still belongs to its original keyboard scope. Scroll its layout position into view when
  // focus reaches a control there; the browser cannot scroll a fixed top-layer box by itself.
  const focus = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.closest('[data-stack-surface]')?.matches(':popover-open')) return
    const rect = target.getBoundingClientRect()
    const top = rect.top < 0 || rect.height > innerHeight ? rect.top : rect.bottom > innerHeight ? rect.bottom - innerHeight : 0
    if (top) window.scrollBy(0, top)
  }
  root.addEventListener('focusin',focus)
  root.addEventListener('capsule-stack-change',update)
  update()
  return () => { root.removeEventListener('focusin',focus); root.removeEventListener('capsule-stack-change',update)
    cancelAnimationFrame(frame); for (const element of elevated.keys()) restore(element) }
}
