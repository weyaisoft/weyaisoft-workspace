// trace: REQ-0023 ARC-0012 IMP-0012
// Goal 28a: what a version 2 table, chart or text draws (renderer-contracts.json). Its input ports are bound to a shared
// variable or a program's output (capsule.schema.json bindings); the engine reads each bound value through the runtime
// session (src/capsule-machines.ts input) and hands the renderer the values with their declared value types.
import { rendererContracts, type Capsule, type Fields } from './image'
import { known, said } from './words'

export type ValueType = Fields & { kind?: string; unit?: string }
export interface Binding { port: string; source: { kind: string; ref: string } }

const bindingsOf = (capsule: Capsule | undefined): Binding[] => {
  const bindings = (capsule?.declaration as { bindings?: unknown } | undefined)?.bindings
  return Array.isArray(bindings) ? bindings as Binding[] : []
}
export const bindingOf = (capsule: Capsule | undefined, port: string) => bindingsOf(capsule).find(b => b.port === port)
// An output binding's ref, <program id>/<port>, as its program and port.
export function outputRef(ref: string): [string, string] {
  const at = ref.lastIndexOf('/')
  return at < 0 ? [ref, ''] : [ref.slice(0, at), ref.slice(at + 1)]
}
// The program an output binding of the capsule's port reads, if it has one.
export function boundProgram(capsule: Capsule | undefined, port: string): string | undefined {
  const binding = bindingOf(capsule, port)
  return binding?.source.kind === 'output' ? outputRef(binding.source.ref)[0] : undefined
}
// Whether the capsule's renderer reads input ports: its contract names ports or fills placeholders from them.
export function readsPorts(renderer: string | undefined): boolean {
  const contract = renderer ? rendererContracts[renderer] as { ports?: unknown; placeholders?: unknown } | undefined : undefined
  return !!contract && (contract.ports !== undefined || contract.placeholders !== undefined)
}
// Each declared input port's bound value, read through read; undefined where it has none yet.
export function contentValues(capsule: Capsule, read: (port: string) => unknown): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const port of capsule.ports ?? []) if (port.direction === 'in') values[port.name] = read(port.name)
  return values
}

// The records of a list-of-records value, or undefined when it isn't one.
export function records(value: unknown): Fields[] | undefined {
  return Array.isArray(value) && value.every(item => item !== null && typeof item === 'object' && !Array.isArray(item))
    ? value as Fields[] : undefined
}
// The record fields a list-of-records port declares, in order.
export function recordFields(type: ValueType | undefined): [string, ValueType][] {
  const fields = (type?.item as ValueType | undefined)?.fields
  return fields && typeof fields === 'object' ? Object.entries(fields as Record<string, ValueType>) : []
}

// A token as words: awaiting_payment as Awaiting payment.
export const words = (token: string) => token.replace(/[_-]+/g, ' ').replace(/^./, c => c.toUpperCase())
const group = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
// An exact decimal string with its thousands grouped, its fraction as written.
function decimal(text: string): string {
  const negative = text.startsWith('-'), [whole, fraction] = (negative ? text.slice(1) : text).split('.')
  return `${negative ? '−' : ''}${group(whole)}${fraction !== undefined ? `.${fraction}` : ''}`
}
const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const moments = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
const monthOfDates = new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: 'UTC' })
const monthOfMoments = new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: 'Europe/London' })
export const dateOf = (text: string) => new Date(`${text}T00:00:00Z`)
// Issue 596: a word of the text table by its key, else the shipped catalogue's, else what the browser gave (a month's
// name from Intl), else the catalogue's missing-text words (BRN-0124: no English in code).
export type Say = (key: string, given?: string) => string
const english: Say = (key, given) => known(key) || given === undefined ? said(key) : given
export const sayFrom = (word: (key: string) => string): Say => (key, given) => { try { return word(key) } catch { return english(key, given) } }
// A value as parts: word marks a word the renderer adds to the value from the text table (a bool's cas.content.yes or
// cas.content.no, a date's cas.content.month.<1-12>), which the renderer marks data-word so the screen check reads it
// as a word even inside the value's [data-filled] element.
export type Part = { text: string; word?: true }
function dated(format: Intl.DateTimeFormat, month: Intl.DateTimeFormat, date: Date, say: Say): Part[] {
  return format.formatToParts(date).map(part => part.type === 'month'
    ? { text: say(`cas.content.month.${month.format(date)}`, part.value), word: true } : { text: part.value })
}
// A duration as a timer face shows it, in whole seconds rounded up, so a countdown reads 0:01 until it is done:
// 4:05, or 1:02:03 from an hour.
export function clockTime(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000), hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60
  const seconds = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}
// A duration as a person types it, in milliseconds: whole minutes (25), minutes and seconds (4:05) or hours, minutes and
// seconds (1:02:03), as clockTime writes it; anything else is undefined.
export function clockMs(text: string): number | undefined {
  const parts = text.trim().split(':')
  if (parts.length > 3 || !parts.every((part, i) => i === 0 ? /^\d{1,4}$/.test(part) : /^[0-5]\d$/.test(part))) return undefined
  const [a, b = 0, c] = parts.map(Number)
  return parts.length === 1 ? a * 60_000 : parts.length === 2 ? (a * 60 + b) * 1000 : ((a * 60 + b) * 60 + c!) * 1000
}
// A value as the person reads it, by its value type: grouped numbers, a percent sign, UK dates and times.
export function shown(value: unknown, type: ValueType | undefined, say: Say = english): string {
  return shownParts(value, type, say).map(part => part.text).join('')
}
export function shownParts(value: unknown, type: ValueType | undefined, say: Say = english): Part[] {
  if (value === null || value === undefined) return [{ text: '—' }]
  switch (type?.kind) {
    case 'date': return typeof value === 'string' ? dated(dates, monthOfDates, dateOf(value), say) : [{ text: String(value) }]
    case 'timestamp': return typeof value === 'number' ? dated(moments, monthOfMoments, new Date(value), say) : [{ text: String(value) }]
    case 'bool': return typeof value === 'boolean' ? [{ text: value ? say('cas.content.yes') : say('cas.content.no'), word: true }] : [{ text: String(value) }]
    case 'optional': return shownParts(value, type.of as ValueType, say)
  }
  return [{ text: plain(value, type) }]
}
function plain(value: unknown, type: ValueType | undefined): string {
  switch (type?.kind) {
    case 'decimal': return typeof value === 'string' ? `${decimal(value)}${type.unit === 'percent' ? '%' : ''}` : String(value)
    case 'int': return typeof value === 'number' ? `${group(String(Math.abs(value))).replace(/^/, value < 0 ? '−' : '')}${type.unit === 'percent' ? '%' : ''}` : String(value)
    case 'duration': return typeof value === 'number' ? clockTime(value) : String(value)
    case 'choice': return typeof value === 'string' ? words(value) : String(value)
    default: return typeof value === 'string' ? value : JSON.stringify(value)
  }
}
// A value as a number to sort or plot by; text sorts as text.
export function numeric(value: unknown, type: ValueType | undefined): number | undefined {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') return undefined
  if (type?.kind === 'decimal') { const n = Number(value); return Number.isFinite(n) ? n : undefined }
  if (type?.kind === 'date') return dateOf(value).getTime()
  return undefined
}
export function compare(a: unknown, b: unknown, type: ValueType | undefined): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  const x = numeric(a, type), y = numeric(b, type)
  if (x !== undefined && y !== undefined) return x - y
  if (typeof a === 'boolean' && typeof b === 'boolean') return a ? -1 : 1
  return String(a).localeCompare(String(b), 'en-GB')
}
// A text's {name}s filled from values, each part tagged so the renderer can mark filled values.
// A filled part's parts are its value's (shownParts).
export function fill(text: string, values: Record<string, unknown>, types: Record<string, ValueType | undefined>, say: Say = english):
  { text: string; filled: boolean; parts?: Part[] }[] {
  const parts: { text: string; filled: boolean; parts?: Part[] }[] = []
  let rest = text
  for (let open = rest.indexOf('{'); open >= 0; open = rest.indexOf('{')) {
    const close = rest.indexOf('}', open)
    if (close < 0) break
    if (open > 0) parts.push({ text: rest.slice(0, open), filled: false })
    const name = rest.slice(open + 1, close)
    const value = shownParts(values[name], types[name], say)
    parts.push({ text: value.map(part => part.text).join(''), filled: true, parts: value })
    rest = rest.slice(close + 1)
  }
  if (rest) parts.push({ text: rest, filled: false })
  return parts
}
