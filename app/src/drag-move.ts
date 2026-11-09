// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017
// trace: TST-0014
// Docked drops use Place-in's eligibility and save operation. The gesture belongs to ImageView, so replacing the
// drawing tree for a live image does not end it. Outlines are disposable viewport boxes, including for empty hosts.
// Goal 12 (decision drag_and_layout_machines): the capsule's drag machine decides. A grab is gesture.grab, letting go
// gesture.drag (allowed only over an offered place), and Escape, focus loss or a cancelled pointer gesture.cancel. The
// outlines show only while the machine says dragging, and a move is saved only when the let-go took it to resting.
import { createContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { isDragging } from './capsule-machines'
import { layoutLocked, placesFor } from './place-in'
import type { AppImage } from './image'
import type { FloatMoves } from './stacking'

interface DockMoves {
  places: (id: string) => string[]
  grab: (id: string, event: PointerEvent) => void
  held: (id: string) => number | undefined
}
export const DockMoveContext = createContext<DockMoves>({ places: () => [], grab() {}, held: () => undefined })
// The capsules' drag machines (src/bar-runtime.ts): none while the runtime hasn't started, and then nothing drags.
export interface DragMachines {
  state(id: string): string | undefined
  send(id: string, event: 'gesture.grab' | 'gesture.drag' | 'gesture.cancel', allowed: boolean): { from: string; to: string } | undefined
}

export function useDockMoves(image: AppImage, locale: string, root: string,
  elements: ReadonlyMap<string, HTMLElement>, moves: FloatMoves, drawn: unknown, framed: () => ReadonlySet<string>,
  machines?: DragMachines): DockMoves {
  const current = useRef({ image, locale, root, framed, machines })
  current.current = { image, locale, root, framed, machines }
  const gesture = useRef<{ id: string; pointer: number; point: { x: number; y: number }; detach: () => void }>()
  const outlines = useRef(new Map<string, { box: HTMLElement; host: HTMLElement }>())
  const suppressClick = useRef(false)
  const controller = useMemo(() => {
    const places = (id: string) => {
      const { image, locale, root, framed } = current.current, app = elements.get(root)
      if (layoutLocked(image, root)) return []
      const connected = [...elements].filter(([, e]) => e.isConnected && app?.contains(e))
      // The first render runs before refs fill the map, so a grip would appear only on the next render and shift
      // the header after its geometry was published. For that render, use the capsules the frame is drawing (the
      // shown page, outside folded parents: App.tsx framedCapsules); the map replaces them as soon as the committed
      // elements exist.
      const drawn = connected.length ? new Set(connected.map(([id]) => id)) : framed()
      if (!drawn.has(id)) return []
      try { return (placesFor(image, id, locale, drawn) ?? []).map(p => p.target).filter(target => target.includes('/')) }
      catch { return [] } // The capsule's existing content boundary reports malformed compiled fields.
    }
    const clear = () => {
      for (const { box } of outlines.current.values()) box.remove()
      outlines.current.clear()
    }
    const over = (x: number, y: number) => {
      const hit = document.elementFromPoint?.(x, y)
      const named = hit?.closest<HTMLElement>('[data-drop-target]')?.dataset.dropTarget
      if (named && outlines.current.has(named)) return named
      const capsule = hit?.closest<HTMLElement>('[data-capsule-id]')
      const host = hit?.closest<HTMLElement>('[data-host]')
      const owner = host?.closest<HTMLElement>('[data-capsule-id]')
      const mover = elements.get(gesture.current!.id)
      if (capsule === mover || (capsule === mover?.parentElement?.closest('[data-capsule-id]') && owner !== capsule))
        return undefined
      const key = owner && `${owner.dataset.capsuleId}/${host!.dataset.host}`
      // A real host box wins over an empty sibling host's fallback outline covering the same capsule.
      if (owner === capsule && key) return outlines.current.has(key) ? key : undefined
      const fallback = [...outlines.current].find(([, entry]) => {
        const r = entry.box.getBoundingClientRect()
        return entry.host === capsule && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      })?.[0]
      if (fallback) return fallback
      if (key) return outlines.current.has(key) ? key : undefined
      // An empty host has no host wrapper yet. Its capsule's box is the destination, without catching an ancestor
      // host when the pointer is over another capsule (in particular, the capsule's current host).
      return undefined
    }
    const dragging = (id: string) => isDragging(current.current.machines?.state(id))
    const paint = () => {
      const g = gesture.current
      clear()
      if (!g || !dragging(g.id) || elements.get(g.id)?.dataset.floating === 'true') return
      for (const target of places(g.id)) {
        const [id, name] = target.split('/'), capsule = elements.get(id)
        if (!capsule) continue
        let host = [...capsule.querySelectorAll<HTMLElement>('[data-host]')]
          .find(h => h.dataset.host === name && h.closest('[data-capsule-id]') === capsule) ?? capsule
        let rect = host.getBoundingClientRect()
        if (!rect.width || !rect.height) { host = capsule; rect = capsule.getBoundingClientRect() }
        const box = document.createElement('div')
        box.className = 'drop-outline'; box.dataset.dropTarget = target; box.setAttribute('aria-hidden', 'true')
        Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
        document.body.append(box)
        outlines.current.set(target, { box, host })
      }
      // Several empty hosts of one capsule have no individual layout boxes yet. Give each a distinct part of its
      // capsule's outline, so every offered host can be chosen, rather than stacking indistinguishable targets.
      const empty = new Map<HTMLElement, HTMLElement[]>()
      for (const { host, box } of outlines.current.values()) if (host.hasAttribute('data-capsule-id'))
        empty.set(host, [...empty.get(host) ?? [], box])
      for (const [host, boxes] of empty) if (boxes.length > 1) {
        const rect = host.getBoundingClientRect(), width = rect.width / boxes.length
        boxes.forEach((box, i) => Object.assign(box.style, { left: `${rect.left + i * width}px`, width: `${width}px` }))
      }
      const selected = over(g.point.x, g.point.y)
      if (selected) outlines.current.get(selected)!.box.dataset.dropOver = ''
    }
    // Ends the gesture on screen; the machine is told separately.
    const end = () => {
      const g = gesture.current
      gesture.current = undefined
      g?.detach()
      clear()
      return g
    }
    const cancel = () => {
      const g = end()
      if (g && dragging(g.id)) current.current.machines?.send(g.id, 'gesture.cancel', true)
    }
    return { places, paint, cancel,
      held: (id: string) => gesture.current?.id === id ? gesture.current.pointer : undefined,
      grab(id: string, event: PointerEvent) {
        cancel()
        if (!places(id).length) return
        if (!isDragging(current.current.machines?.send(id, 'gesture.grab', true)?.to)) return
        const pointer = event.pointerId
        const follow = (e: PointerEvent) => {
          if (e.pointerId !== pointer || !gesture.current) return
          gesture.current.point = { x: e.clientX, y: e.clientY }
          paint()
        }
        const release = (e: PointerEvent) => {
          if (e.pointerId !== pointer) return
          paint() // Recheck the latest image and connected hosts before saving.
          const target = over(e.clientX, e.clientY)
          const allowed = !!target && places(id).includes(target)
          const machines = current.current.machines
          const run = dragging(id) ? machines?.send(id, 'gesture.drag', allowed) : undefined
          end()
          if (run && isDragging(run.from) && !isDragging(run.to)) { if (allowed) moves.place(id, target!) }
          else if (dragging(id)) machines?.send(id, 'gesture.cancel', true) // A let-go the machine refused.
        }
        const aborted = (e: PointerEvent) => { if (e.pointerId === pointer) cancel() }
        const lost = (e: PointerEvent) => {
          // A detached grip is being replaced by a live redraw; its replacement takes capture over.
          if (e.target instanceof Element && e.target.isConnected) aborted(e)
        }
        const escape = (e: KeyboardEvent) => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
        }
        const events = [['pointermove', follow], ['pointerup', release], ['pointercancel', aborted],
          ['lostpointercapture', lost]] as const
        const detach = () => {
          for (const [name, listener] of events) window.removeEventListener(name, listener, true)
          window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel)
          window.removeEventListener('resize', paint); window.removeEventListener('scroll', paint, true)
        }
        gesture.current = { id, pointer, point: { x: event.clientX, y: event.clientY }, detach }
        for (const [name, listener] of events) window.addEventListener(name, listener, true)
        window.addEventListener('keydown', escape, true); window.addEventListener('blur', cancel)
        window.addEventListener('resize', paint); window.addEventListener('scroll', paint, true)
        paint()
      } }
  }, [elements, moves])
  useLayoutEffect(() => {
    if (layoutLocked(image, root)) controller.cancel()
    else controller.paint()
  }, [controller, image, locale, root, drawn])
  useEffect(() => {
    // Own the grip before the document's keymap and tab handlers: a drag must not become a long press or select
    // the tab on release. The browser's following click is consumed even if the saved capsule has just remounted.
    const start = (event: PointerEvent) => {
      if (gesture.current && event.pointerId !== gesture.current.pointer) return
      suppressClick.current = false
      const grip = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-docked-grip]') : null
      const capsule = grip?.closest<HTMLElement>('[data-capsule-id]'), id = capsule?.dataset.capsuleId
      if (!id || elements.get(id) !== capsule || event.button !== 0 || !controller.places(id).length) return
      event.preventDefault(); event.stopPropagation()
      capsule!.focus({ preventScroll: true })
      grip!.setPointerCapture?.(event.pointerId)
      controller.grab(id, event)
      suppressClick.current = true
    }
    const click = (event: MouseEvent) => {
      if (suppressClick.current && event.detail > 0) {
        suppressClick.current = false; event.preventDefault(); event.stopPropagation()
      }
    }
    window.addEventListener('pointerdown', start, true); window.addEventListener('click', click, true)
    return () => {
      controller.cancel()
      window.removeEventListener('pointerdown', start, true); window.removeEventListener('click', click, true)
    }
  }, [controller, elements])
  // A fresh context value also updates grip eligibility after the drawn elements mount, unmount or move.
  return { ...controller }
}
