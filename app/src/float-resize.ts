// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { numberSetting, setting, type AppImage, type Capsule } from './image'
import type { FoldStore } from './fold'
import type { StoredValueError } from './store'
import { said } from './words'

export interface FloatSize { width?: number; height?: number }
export const resizeAxes = (capsule: Capsule) => ({ width: setting(capsule, 'layout.resize_x') === true,
  height: setting(capsule, 'layout.resizable') === true })
export function boundSize(capsule: Capsule, side: 'width' | 'height', value: number) {
  return Math.min(side === 'width' ? window.innerWidth : window.innerHeight,
    Math.max(numberSetting(capsule, `layout.min_${side}`, 40),
      Math.min(numberSetting(capsule, `layout.max_${side}`, 4000), Math.round(value))))
}
export function fixedSize(capsule: Capsule, side: 'width' | 'height', session?: FloatSize) {
  const value = session?.[side] ?? numberSetting(capsule, `layout.${side}`, -1)
  return resizeAxes(capsule)[side] && value !== -1 ? boundSize(capsule, side, value) : undefined
}
export interface FloatResizes {
  at: (id: string) => FloatSize | undefined
  subscribe: (listener: () => void) => () => void
  step: (id: string, dx: number, dy: number) => void
  grab: (id: string, event: PointerEvent) => void
  cancel: (id: string) => void
  held: (id: string) => number | undefined
}
export const noResizes: FloatResizes = { at: () => undefined, subscribe: () => () => {}, step() {}, grab() {}, cancel() {}, held: () => undefined }
type Save = (id: string, values: FloatSize) => Promise<void>
interface Gesture {
  before?: FloatSize
  start: { width: number; height: number }
  timer?: ReturnType<typeof setTimeout>
  pointer?: { id: number; detach: () => void; rebase: () => void }
}

// Gesture state belongs to ImageView, not its drawing tree: live redraws neither drop nor cancel a held resize.
// Saves join the placement controller's queue; only sides changed during this gesture enter its change set.
export function useFloatResizes(image: AppImage, elements: ReadonlyMap<string, HTMLElement>, store: FoldStore | undefined,
  save: Save, locked = false) {
  const sizes = useRef(new Map<string, FloatSize>()), listeners = useRef(new Set<() => void>())
  const gestures = useRef(new Map<string, Gesture>()), pending = useRef(new Map<string, number>())
  const generations = useRef(new Map<string, number>())
  const saves = useRef(Promise.resolve())
  const current = useRef({ image, store, locked }); current.current = { image, store, locked }
  const seen = useRef(store)
  const [errors, setErrors] = useState<StoredValueError[]>([])
  const resize = useMemo(() => {
    const put = (id: string, value?: FloatSize) => {
      if (value) sizes.current.set(id, value); else sizes.current.delete(id)
      for (const listener of listeners.current) listener()
    }
    const box = (id: string) => {
      if (current.current.locked) return
      const capsule = current.current.image.capsules[id], element = elements.get(id)
      if (!capsule || element?.dataset.floating !== 'true') return
      const rect = element.getBoundingClientRect(), at = sizes.current.get(id)
      // Keyboard events batch React's drawing: the session dimensions can already be newer than the DOM box.
      return { capsule, rect: { width: fixedSize(capsule, 'width', at) ?? rect.width,
        height: fixedSize(capsule, 'height', at) ?? rect.height } }
    }
    const gesture = (id: string, rect: { width: number; height: number }) => {
      let g = gestures.current.get(id)
      if (!g) { g = { before: sizes.current.get(id), start: { width: rect.width, height: rect.height } }; gestures.current.set(id, g) }
      return g
    }
    const change = (id: string, width: number, height: number) => {
      const b = box(id)
      if (!b) return
      const axes = resizeAxes(b.capsule), next = { ...sizes.current.get(id) }
      let changed = false
      for (const [side, value] of [['width', width], ['height', height]] as const) {
        const bounded = boundSize(b.capsule, side, value)
        if (axes[side] && bounded !== b.rect[side]) { next[side] = bounded; changed = true }
      }
      if (changed) put(id, next)
    }
    const detach = (id: string) => {
      const g = gestures.current.get(id)
      if (g) { gestures.current.delete(id); clearTimeout(g.timer); g.pointer?.detach() }
      return g
    }
    const finish = (id: string) => {
      const g = detach(id), at = sizes.current.get(id)
      if (current.current.locked) { if (g) put(id, g.before); return }
      if (!g || !at) return
      const values: FloatSize = {}
      for (const side of ['width', 'height'] as const) if (at[side] !== undefined && at[side] !== g.start[side]) values[side] = at[side]
      if (!Object.keys(values).length) { put(id, g.before); return }
      if (!current.current.store) return
      const generation = generations.current.get(id) ?? 0
      pending.current.set(id, (pending.current.get(id) ?? 0) + 1)
      saves.current = saves.current.then(async () => {
        if (current.current.locked || (generations.current.get(id) ?? 0) !== generation) return
        try {
          await save(id, values)
          setErrors(previous => previous.filter(e => e.capsule !== id))
        } catch (error) {
          generations.current.set(id, generation + 1)
          detach(id); put(id, g.before)
          setErrors(previous => [...previous.filter(e => e.capsule !== id), { capsule: id, setting: 'layout.width',
            message: said('cas.float.resize.failed', { reason: (error as Error).message }) }])
        }
      }).finally(() => pending.current.set(id, pending.current.get(id)! - 1))
    }
    return {
      at: (id: string) => sizes.current.get(id),
      subscribe: (listener: () => void) => { listeners.current.add(listener); return () => { listeners.current.delete(listener) } },
      step: (id: string, dx: number, dy: number) => {
        const b = box(id)
        if (!b) return
        const g = gesture(id, b.rect)
        change(id, b.rect.width + dx, b.rect.height + dy)
        clearTimeout(g.timer)
        if (g.pointer) g.pointer.rebase()
        else g.timer = setTimeout(() => finish(id), 600)
      },
      grab: (id: string, event: PointerEvent) => {
        const b = box(id)
        if (!b || event.button !== 0) return
        const g = gesture(id, b.rect)
        clearTimeout(g.timer); g.pointer?.detach()
        const pointer = event.pointerId
        let last = { x: event.clientX, y: event.clientY }, start = { ...last, width: b.rect.width, height: b.rect.height }
        const follow = (e: PointerEvent) => {
          if (e.pointerId !== pointer) return
          last = { x: e.clientX, y: e.clientY }
          change(id, start.width + last.x - start.x, start.height + last.y - start.y)
        }
        const release = (e: PointerEvent) => { if (e.pointerId === pointer) finish(id) }
        const lost = (e: PointerEvent) => { if (e.target instanceof Element && e.target.isConnected) release(e) }
        const events = [['pointermove', follow], ['pointerup', release], ['pointercancel', release], ['lostpointercapture', lost]] as const
        for (const [name, handler] of events) window.addEventListener(name, handler, true)
        g.pointer = { id: pointer, rebase: () => { const now = box(id); if (now) start = { ...last, width: now.rect.width, height: now.rect.height } },
          detach: () => { for (const [name, handler] of events) window.removeEventListener(name, handler, true) } }
      },
      held: (id: string) => gestures.current.get(id)?.pointer?.id,
      cancel: (id: string) => { const g = detach(id); if (g) put(id, g.before) },
      cancelAll: () => { for (const id of [...gestures.current.keys()]) { const g = detach(id); if (g) put(id, g.before) } },
      end: () => { for (const id of [...gestures.current.keys()]) finish(id) },
      reread: () => { for (const id of [...sizes.current.keys()])
        if (!current.current.image.capsules[id] || (!gestures.current.has(id) && !pending.current.get(id))) put(id) },
    }
  }, [elements, save])
  useLayoutEffect(() => {
    if (locked) resize.cancelAll()
    if (store && store !== seen.current) resize.reread()
    seen.current = store
  }, [image, store, resize, locked])
  useEffect(() => () => resize.end(), [resize])
  return { resize, errors }
}
