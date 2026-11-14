// trace: REQ-0005 IMP-0004
// Issue 679: a capsule's size settings drawn for any capsule, not only floating capsules and bar bodies. layout.width
// and layout.height (-1, their default, means auto) fix that side in px; layout.min_* and layout.max_* bound it. A
// setting at its catalogue default draws nothing, so a capsule that never sets these keeps the size its host and
// content give it, and a type that turns a setting off (a bar's thickness is its own) draws nothing for it.
import type { CSSProperties } from 'react'
import { catalogueDefault, numberSetting, type Capsule } from './image'

const SIDES = [['width', 'minWidth', 'maxWidth'], ['height', 'minHeight', 'maxHeight']] as const

// The CSS sizes the capsule's settings give it. With alerted, its height is left to the alert it shows.
export function sizeStyle(capsule: Capsule, alerted = false): CSSProperties {
  const style: CSSProperties = {}
  for (const [side, min, max] of SIDES) {
    const set = (id: string) => {
      const value = numberSetting(capsule, id, NaN)
      return Number.isNaN(value) || value === catalogueDefault(id) ? undefined : value
    }
    const fixed = set(`layout.${side}`), least = set(`layout.min_${side}`), most = set(`layout.max_${side}`)
    if (fixed !== undefined && !(alerted && side === 'height')) style[side] = fixed
    if (least !== undefined) style[min] = least
    if (most !== undefined && !(alerted && side === 'height')) style[max] = most
  }
  return style
}
