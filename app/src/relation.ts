// trace: REQ-0043 ARC-0020 IMP-0024 REQ-0005 IMP-0004
// How two boxes of the box map sit against each other (capsuleer-schemas README, Units): the measure the core
// layout.box event reports (src/spatial.ts) and the agent tool's positions operation (scripts/agent-tool/sight.ts)
// give. It imports nothing, so Node runs it from its TypeScript for the agent tool as the app's build does.
import { failure } from './words'

export interface Box { x: string; y: string; width: string; height: string }
export interface Point { x: string; y: string }
export interface Relation {
  capsule: string; box: Box; left_of: boolean; above: boolean; inside: boolean; overlapping: boolean; distance: string
}
export interface Rect { x: number; y: number; width: number; height: number }

// A number as an exact decimal of at most nine places, with no trailing zeros and no negative zero.
export function decimal(n: number): string {
  if (!Number.isFinite(n)) throw failure('cas.relation.finite', { n })
  const text = n.toFixed(9).replace(/\.?0+$/, '')
  return text === '-0' ? '0' : text
}
export const box = (r: Rect): Box => ({ x: decimal(r.x), y: decimal(r.y), width: decimal(r.width), height: decimal(r.height) })

// How other's box sits against own: left_of and above edge to edge, inside wholly within own, overlapping when they
// share any area, and distance the straight-line gap between their nearest points, 0 when they touch or overlap.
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
