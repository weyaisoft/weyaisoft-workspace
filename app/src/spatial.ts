// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0038 BRN-0039 REQ-0043 ARC-0020 IMP-0024 TST-0028
// Goal 14 (REQ-0043): a capsule whose behaviour.spatial setting is on is told where it is. After a layout pass or a
// resize the renderer measures the box map and builds the core layout.box event's payload for each such capsule: its
// box, centre and corners in px from the top left of the document, its box as fractions of the viewport, the viewport's
// size, and its relations to the drawn capsules it is connected to or names, never all pairs (capsuleer-schemas
// README, Units). Values are exact decimal strings, as the runtime reads a decimal; nine places is the engine's limit.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { setting, type AppImage } from './image'
import type { CapsuleBox } from './App'

export interface Box { x: string; y: string; width: string; height: string }
export interface Point { x: string; y: string }
export interface Relation {
  capsule: string; box: Box; left_of: boolean; above: boolean; inside: boolean; overlapping: boolean; distance: string
}
export interface LayoutBox {
  capsule: string; box: Box; centre: Point
  corners: { top_left: Point; top_right: Point; bottom_left: Point; bottom_right: Point }
  fraction: Box; screen: { width: string; height: string }; relations: Relation[]
}
type Rect = CapsuleBox['box']

// The most entries a list value may declare (value-types.schema.json max_items), which layout.box's relations declare.
const MAX_RELATIONS = 1024

// A number as an exact decimal of at most nine places, with no trailing zeros and no negative zero.
export function decimal(n: number): string {
  if (!Number.isFinite(n)) throw Error(`${n} is not a finite number`)
  const text = n.toFixed(9).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}
const box = (r: Rect): Box => ({ x: decimal(r.x), y: decimal(r.y), width: decimal(r.width), height: decimal(r.height) })
const point = (x: number, y: number): Point => ({ x: decimal(x), y: decimal(y) })

// The capsules whose behaviour.spatial resolves true.
export function spatialCapsules(image: AppImage): string[] {
  return Object.entries(image.capsules).filter(([, capsule]) => setting(capsule, 'behaviour.spatial') === true).map(([id]) => id)
}

type Pin = { capsule?: unknown }
type Wired = { wires?: { from?: Pin; to?: Pin }[] }
// The capsules id is connected to by a wire of a program or script, or names: its home, its family, and every other
// capsule reference its declaration pins (the image's capsules[].pins). Never itself; sorted, so the list is stable.
export function neighbours(image: AppImage, id: string): string[] {
  const found = new Set<string>()
  const add = (other: unknown) => { if (typeof other === 'string' && other !== id) found.add(other) }
  const entry = image.capsules[id] as unknown as { home?: Pin; family?: { of?: Pin }; pins?: Record<string, Pin> }
  add(entry?.home?.capsule)
  add(entry?.family?.of?.capsule)
  for (const pin of Object.values(entry?.pins ?? {})) add(pin?.capsule)
  const tables = image as unknown as { programs?: Record<string, Wired>; scripts?: Record<string, Wired> }
  for (const table of [tables.programs, tables.scripts]) for (const logic of Object.values(table ?? {})) {
    for (const wire of logic?.wires ?? []) {
      if (wire?.from?.capsule === id) add(wire.to?.capsule)
      if (wire?.to?.capsule === id) add(wire.from?.capsule)
    }
  }
  return [...found].sort()
}

// How other's box sits against own (README, Units): left_of and above edge to edge, inside wholly within own,
// overlapping when they share any area, and distance the straight-line gap between their nearest points, 0 when they
// touch or overlap.
export function relation(capsule: string, own: Rect, other: Rect): Relation {
  const ownRight = own.x + own.width, ownBottom = own.y + own.height
  const otherRight = other.x + other.width, otherBottom = other.y + other.height
  const dx = Math.max(0, other.x - ownRight, own.x - otherRight)
  const dy = Math.max(0, other.y - ownBottom, own.y - otherBottom)
  return {
    capsule, box: box(other),
    left_of: otherRight <= own.x,
    above: otherBottom <= own.y,
    inside: other.x >= own.x && other.y >= own.y && otherRight <= ownRight && otherBottom <= ownBottom,
    overlapping: other.x < ownRight && own.x < otherRight && other.y < ownBottom && own.y < otherBottom,
    distance: decimal(Math.hypot(dx, dy)),
  }
}

// Each spatial capsule's payload from the measured boxes and the viewport's size. A capsule that isn't drawn has no box,
// so it raises nothing and is no one's relation.
export function layoutBoxes(image: AppImage, boxes: CapsuleBox[], screen: { width: number; height: number }): LayoutBox[] {
  const at = new Map(boxes.map(b => [b.id, b.box]))
  const fraction = (n: number, of: number) => decimal(of > 0 ? n / of : 0)
  return spatialCapsules(image).flatMap(id => {
    const own = at.get(id)
    if (!own) return []
    const right = own.x + own.width, bottom = own.y + own.height
    const relations = neighbours(image, id).flatMap(other => at.has(other) ? [relation(other, own, at.get(other)!)] : [])
    return [{
      capsule: id, box: box(own), centre: point(own.x + own.width / 2, own.y + own.height / 2),
      corners: { top_left: point(own.x, own.y), top_right: point(right, own.y), bottom_left: point(own.x, bottom),
        bottom_right: point(right, bottom) },
      fraction: { x: fraction(own.x, screen.width), y: fraction(own.y, screen.height),
        width: fraction(own.width, screen.width), height: fraction(own.height, screen.height) },
      screen: { width: decimal(screen.width), height: decimal(screen.height) },
      relations: relations.slice(0, MAX_RELATIONS),
    }]
  })
}

// Raises each payload that differs from the last one delivered for its capsule, and records it once raise says a session
// took it (none open yet, and it is raised again on the next pass). A capsule no longer spatial or drawn is forgotten,
// so it raises again when it comes back. Returns the payloads delivered.
export function deliver(sent: Map<string, string>, payloads: LayoutBox[], raise: (payload: LayoutBox) => boolean): LayoutBox[] {
  const now = new Set(payloads.map(p => p.capsule))
  for (const id of [...sent.keys()]) if (!now.has(id)) sent.delete(id)
  return payloads.filter(payload => {
    const text = JSON.stringify(payload)
    if (sent.get(payload.capsule) === text || !raise(payload)) return false
    sent.set(payload.capsule, text)
    return true
  })
}

// Raises layout.box for each spatial capsule whose payload changed, at most once a frame: after each commit of the view
// that draws image, after a window resize, and when the document's size changes. With no spatial capsule it does nothing.
export function useLayoutBoxes(image: AppImage, measure: () => CapsuleBox[],
  raise?: (event: string, payload: LayoutBox & Record<string, unknown>, fresh?: boolean) => boolean) {
  const spatial = useMemo(() => spatialCapsules(image).length > 0, [image])
  // What each capsule was last told, and the raise (one per session) it was told through.
  const sent = useRef<{ raise?: unknown; boxes: Map<string, string> }>({ boxes: new Map() }), pending = useRef<number | undefined>(undefined)
  // A window resize since the last pass: an input no raised run caused, so the pass's runs start fresh chains
  // (decision host_raised_chains). A change in the document's size can come from a run, so it doesn't count.
  const resized = useRef(false)
  const latest = useRef({ image, measure, raise })
  latest.current = { image, measure, raise }
  const schedule = useRef((resize = false) => {
    if (resize) resized.current = true
    if (pending.current !== undefined) return
    pending.current = requestAnimationFrame(() => {
      pending.current = undefined
      const { image, measure, raise } = latest.current
      if (!raise) return
      const fresh = resized.current
      resized.current = false
      // A new raise is a new session (a store refresh's image), which hasn't been told anything yet.
      if (sent.current.raise !== raise) sent.current = { raise, boxes: new Map() }
      const screen = { width: window.innerWidth, height: window.innerHeight }
      deliver(sent.current.boxes, layoutBoxes(image, measure(), screen), payload => raise('layout.box', payload as LayoutBox & Record<string, unknown>, fresh))
    })
  }).current
  useLayoutEffect(() => { if (spatial && raise) schedule() })
  const onResize = useRef(() => schedule(true)).current, onDocument = useRef(() => schedule()).current
  useEffect(() => {
    if (!spatial || !raise) return
    window.addEventListener('resize', onResize)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onDocument)
    observer?.observe(document.documentElement)
    // A pass the layout effect asked for before this setup may have been cancelled by the cleanup before it.
    schedule()
    return () => {
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
      if (pending.current !== undefined) cancelAnimationFrame(pending.current)
      pending.current = undefined
    }
  }, [spatial, raise, schedule, onResize, onDocument])
}
