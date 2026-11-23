// trace: REQ-0023 IMP-0012
// Goal 28b (issue 577): what an input capsule takes, from its props (renderer-contracts.json input v1). The engine
// refuses anything else before it raises input.<kind> (src/capsule-machines.ts enter), so a field can't send a value its
// capsule doesn't take, and the field says why in the words refusal names (src/interact.tsx).
import type { Fields } from './image'

export type Refusal = 'empty' | 'not_number' | 'not_whole' | 'below' | 'above' | 'not_date' | 'not_choice' | 'too_long' | 'not_input'
const DECIMAL = /^-?(0|[1-9][0-9]{0,26})(\.[0-9]{1,9})?$/
// A Decimal string as nanos, exactly: at most nine places, as value-types.schema.json writes one.
const nanos = (d: string) => {
  const negative = d.startsWith('-'), [whole, fraction = ''] = d.replace(/^-/, '').split('.')
  const n = BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'))
  return negative ? -n : n
}
const end = (v: unknown) => typeof v === 'string' && DECIMAL.test(v) ? v : undefined
// A number input's bounds: whole numbers only, and the smallest and largest it takes (each included), when it has them.
export function bounds(props: Fields) {
  return { whole: props.whole === true, min: end(props.min), max: end(props.max) }
}
// Why an input with these props doesn't take value, or undefined when it does. A number is a Decimal string, a date
// YYYY-MM-DD, a choice one of its choices' values, text not empty and at most textBytes, the core catalogue's input.text
// value bound in this world (image.ts typedTextBytes).
export function refusal(props: Fields, value: unknown, textBytes: number): Refusal | undefined {
  const kind = typeof props.kind === 'string' ? props.kind : 'text'
  if (kind === 'number') {
    if (typeof value !== 'string' || !DECIMAL.test(value)) return 'not_number'
    const { whole, min, max } = bounds(props), n = nanos(value)
    if (whole && n % 1_000_000_000n !== 0n) return 'not_whole'
    if (min !== undefined && n < nanos(min)) return 'below'
    if (max !== undefined && n > nanos(max)) return 'above'
    return undefined
  }
  if (kind === 'date') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'not_date'
    const [y, m, d] = value.split('-').map(Number), day = new Date(Date.UTC(y, m - 1, d))
    return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d ? undefined : 'not_date'
  }
  if (kind === 'choice') {
    const choices = Array.isArray(props.choices) ? props.choices as Fields[] : []
    return choices.some(choice => choice.value === value) ? undefined : 'not_choice'
  }
  if (typeof value !== 'string' || !value.trim()) return 'empty'
  return new TextEncoder().encode(value).length <= textBytes ? undefined : 'too_long'
}
