// trace: REQ-0010 ARC-0007 BRN-0161
// REQ-0010 step 5 (ARC-0007 points 2 and 5): what the Settings page's Platform limits section and the Map's Platform
// settings box read about each limit, all from the setting catalogue's definitions (their limit: section and evidence)
// and the world's platform.settings in the image. No limit, range, number or evidence word is written here: each comes
// from the catalogue and its text keys.
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import { PLATFORM, type AppImage, type Fields } from './image'

export type EvidenceKind = 'measured' | 'source' | 'unproven'
export interface Evidence { kind: EvidenceKind; ref?: string; checked?: string; note_key?: string; measure_key?: string }
export interface LimitDefinition { id: string; section: string; evidence: Evidence; min: number; max: number; default: number
  unit?: string; label_key: string; help_key?: string }

const object = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value)

/** A setting definition's limit, when it is a platform limit with a whole-number range; undefined otherwise. */
export function limitOf(definition: unknown): LimitDefinition | undefined {
  if (!object(definition) || !object(definition.limit) || !object(definition.value_type)) return undefined
  const { limit, value_type: type } = definition
  const evidence = limit.evidence
  if (typeof definition.id !== 'string' || typeof limit.section !== 'string' || !object(evidence) || typeof evidence.kind !== 'string'
    || type.kind !== 'int' || typeof type.min !== 'number' || typeof type.max !== 'number' || typeof definition.default !== 'number'
    || typeof definition.label_key !== 'string') return undefined
  return { id: definition.id, section: limit.section, evidence: evidence as unknown as Evidence, min: type.min, max: type.max,
    default: definition.default, ...typeof type.unit === 'string' && { unit: type.unit }, label_key: definition.label_key,
    ...typeof definition.help_key === 'string' && { help_key: definition.help_key } }
}

/** Every platform limit the setting catalogue lists, in its order. */
export const LIMITS: readonly LimitDefinition[] = (catalogue.settings as unknown[]).map(limitOf)
  .filter((limit): limit is LimitDefinition => limit !== undefined)

/** platform.settings's own value of a limit in the image: the world set it. Undefined when it holds none. */
export function worldSet(image: AppImage | undefined, id: string): number | undefined {
  const own = (image?.capsules[PLATFORM] as { settings?: Record<string, { layers?: { own?: { value?: unknown } } }> } | undefined)
    ?.settings?.[id]?.layers?.own?.value
  return typeof own === 'number' ? own : undefined
}

/** How many limits are measured, from a named source and unproven, and how many this world set. */
export function tally(image: AppImage | undefined, limits: readonly LimitDefinition[] = LIMITS) {
  const counts = { measured: 0, source: 0, unproven: 0, world: 0 }
  for (const limit of limits) {
    if (limit.evidence.kind in counts) counts[limit.evidence.kind]++
    if (worldSet(image, limit.id) !== undefined) counts.world++
  }
  return counts
}

// How a value is written: bytes in binary steps, durations in their largest whole unit, counts as they are, each with its
// number in the locale's digits. The catalogue gives a byte limit the unit count (there is no bytes unit in the core
// catalogue), so a limit whose setting id names bytes (_bytes) is read as one: the one place the id is read for meaning.
const MiB = 1048576
export function amount(limit: Pick<LimitDefinition, 'id' | 'unit'>, value: number, locale: string, say: (key: string) => string): [string, string] {
  const n = (v: number) => v.toLocaleString(locale)
  if (/_bytes$/.test(limit.id)) {
    if (value >= MiB && value % MiB === 0) return [n(value / MiB), say('cas.limit.unit.mib')]
    if (value >= 1024 && value % 1024 === 0) return [n(value / 1024), say('cas.limit.unit.kb')]
    return [n(value), say(value === 1 ? 'cas.limit.unit.byte' : 'cas.limit.unit.bytes')]
  }
  if (limit.unit === 'ms') {
    if (value >= 60000 && value % 60000 === 0) return [n(value / 60000), say('cas.limit.unit.min')]
    if (value >= 1000 && value % 1000 === 0) return [n(value / 1000), say('cas.limit.unit.s')]
    return [n(value), say('cas.limit.unit.ms')]
  }
  return [n(value), '']
}
export const amountText = (...args: Parameters<typeof amount>) => amount(...args).filter(part => part !== '').join(' ')
/** A value as a limit's line writes it, in its narrow columns: as amount() does, except a byte count of 1 KB or more that
 * isn't a whole number of KB or MiB, which is written to three significant digits in the largest of the two it reaches
 * (catalogue 16's measured 4,994,186 bytes as 4.76 MiB). The exact value is in the line's title and its open row. */
export function shortAmount(limit: Pick<LimitDefinition, 'id' | 'unit'>, value: number, locale: string, say: (key: string) => string): [string, string] {
  if (!/_bytes$/.test(limit.id) || value < 1024 || value % 1024 === 0) return amount(limit, value, locale, say)
  const [scale, unit] = value >= MiB ? [MiB, 'cas.limit.unit.mib'] : [1024, 'cas.limit.unit.kb']
  return [(value / scale).toLocaleString(locale, { maximumSignificantDigits: 3 }), say(unit)]
}
export const shortAmountText = (...args: Parameters<typeof shortAmount>) => shortAmount(...args).filter(part => part !== '').join(' ')

/** Where a value sits along a limit's range, from 0 to 100: on a log scale when the range spans more than a hundredfold. */
export function along(limit: Pick<LimitDefinition, 'min' | 'max'>, value: number): number {
  const { min, max } = limit
  if (max <= min) return 100
  const clamp = (p: number) => Math.max(0, Math.min(100, p))
  if (max / Math.max(min, 1) > 100) {
    const lo = Math.log(Math.max(min, 1)), hi = Math.log(max)
    return clamp(100 * (Math.log(Math.max(value, 1)) - lo) / (hi - lo))
  }
  return clamp(100 * (value - min) / (max - min))
}

/** An ISO date (YYYY-MM-DD) in the locale's words, as the evidence's checked date is written. */
export function dateWords(iso: string | undefined, locale: string): string | undefined {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/**
 * What a panel of the Platform limits section draws in its heading (REQ-0010 step 5): a panel whose own children are the
 * setting fields of limits of one catalogue section is that section, with its help as its lead; one holding such fields
 * of more than one section, at any depth, is the section's whole panel, with its help as its lead and the tally of the
 * limits it holds. Any other panel draws nothing more. children is the drawn layout's children of each capsule, by host;
 * what lies under each capsule is worked out once per layout.
 */
type Children = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>
const under = new WeakMap<object, WeakMap<object, Map<string, LimitDefinition[]>>>()
export function limitHeading(image: AppImage, id: string, children: Children):
  { leadKey?: string; section?: string; tally?: ReturnType<typeof tally> } | undefined {
  const kids = (at: string) => [...children.get(at)?.values() ?? []].flat()
  const limitAt = (child: string) => {
    const capsule = image.capsules[child]
    const key = capsule?.renderer === 'setting_field' ? (capsule.family?.binding as { key?: unknown } | undefined)?.key : undefined
    if (typeof key !== 'string' || !key.startsWith(`${PLATFORM}/`)) return undefined
    return LIMITS.find(limit => limit.id === key.slice(PLATFORM.length + 1))
  }
  let byImage = under.get(image)
  if (!byImage) under.set(image, byImage = new WeakMap())
  let memo = byImage.get(children)
  if (!memo) byImage.set(children, memo = new Map())
  const known = memo
  // The limits whose fields lie under a capsule, at any depth; a cycle in a broken layout counts nothing twice.
  const below = (at: string, trail: Set<string>): LimitDefinition[] => {
    const held = known.get(at)
    if (held) return held
    const found: LimitDefinition[] = []
    for (const child of kids(at)) {
      if (trail.has(child)) continue
      const limit = limitAt(child)
      if (limit) found.push(limit); else found.push(...below(child, new Set([...trail, child])))
    }
    known.set(at, found)
    return found
  }
  const all = below(id, new Set([id]))
  if (!all.length) return undefined
  const own = kids(id).map(limitAt).filter((limit): limit is LimitDefinition => limit !== undefined)
  const help = (image.capsules[id] as { text?: { help_key?: unknown } }).text?.help_key
  const leadKey = typeof help === 'string' ? help : undefined
  const sections = new Set(all.map(limit => limit.section))
  if (sections.size > 1) return { leadKey, tally: tally(image, all) }
  if (own.length === all.length) return { leadKey, section: all[0].section }
  return undefined
}
