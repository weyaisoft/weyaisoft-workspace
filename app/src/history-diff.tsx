// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 24b (REQ-0045): what changed between two times, field by field. The History page (src/history.tsx) has a "Compare
// two times" form: two times in UK time, read as Europe/London wall-clock times (a time the clocks skipped is refused; one
// the clocks went back over is the first, BST, and the result names its zone). It reads the stored values the reader may
// see as of each time (src/store.ts settingValuesAsOfTime, so the store refuses a time its log doesn't cover and names the
// range) and lists, by capsule, every field that differs: a value that is an object is compared field by field, any other
// value whole. Values are compared in the current setting catalogue's form, as the rollback panel compares them
// (src/rollback.tsx currentForm); one the log can't give is named with the store's reason, never guessed. A changed
// secret is named without its values.
import type { FormEvent } from 'react'
import { type AppImage, type Fields } from './image'
import { capsuleTitle } from './rename'
import { addressOf, currentForm, label, same, type Address } from './rollback'
import { OutsideHistory, settingValuesAsOfTime, type AsOf, type StoreAddress, type StoredValue } from './store'

type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)

// The text keys of the form's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
export const COMPARE_WORDS = {
  title: ['cas.history.compare.title', 'Compare two times'],
  from: ['cas.history.compare.from', 'From (UK time)'], to: ['cas.history.compare.to', 'To (UK time)'],
  go: ['cas.history.compare.go', 'Compare'],
  loading: ['cas.history.compare.loading', 'Reading the values at both times…'],
  bad: ['cas.history.compare.bad', '{field}: {reason}'],
  no_time: ['cas.history.compare.no_time', 'Give a date and a time.'],
  no_date: ['cas.history.compare.no_date', 'There is no such date.'],
  early: ['cas.history.compare.early', 'Give a time from 1 January 1970, 01:00 on.'],
  skipped: ['cas.history.compare.skipped', 'The UK clocks went forward over that time, so it never happened.'],
  failed: ['cas.history.compare.failed', 'Not compared. {reason}'],
  before: ['cas.history.compare.before', '{field}: {time} is before your history, which covers {start} to {end}.'],
  after: ['cas.history.compare.after', '{field}: {time} is after now; your history covers {start} to {end}.'],
  empty: ['cas.history.compare.empty', 'Your history holds no saved changes you can see yet, so there is nothing to compare.'],
  heading: ['cas.history.compare.heading', 'From {from} (revision {from_revision}) to {to} (revision {to_revision})'],
  none: ['cas.history.compare.none', 'Nothing you can see changed between these times.'],
  change: ['cas.history.compare.change', '{field}: {from} → {to}'],
  unset: ['cas.history.compare.unset', 'not set'],
  switched_on: ['cas.history.compare.switched_on', '{field} switched on'],
  switched_off: ['cas.history.compare.switched_off', '{field} switched off'],
  secret: ['cas.history.compare.secret', '{field} changed (a secret; its values stay hidden)'],
  unknown: ['cas.history.compare.unknown', 'Can\'t compare {setting}. {reason}.'],
  system: ['cas.history.compare.scope.system', '{setting} (system)'], personal: ['cas.history.compare.scope.personal', '{setting} (yours)'],
  locale: ['cas.history.compare.scope.locale', '{setting} ({locale})'], override: ['cas.history.compare.scope.override', '{setting} (override)'],
} satisfies Record<string, [string, string]>

const PARTS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const SHOWN = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' })
// A time as the result names it: day, month, year, 24-hour time to the second and the zone, e.g. "10 Nov 2026, 14:03:05 GMT".
export const comparedTime = (ms: number) => SHOWN.format(ms)
// A time's Europe/London wall clock, as a datetime-local field holds it to the second: "2026-11-10T14:03:05".
export function ukWall(ms: number) {
  const part = Object.fromEntries(PARTS.formatToParts(ms).map(p => [p.type, p.value]))
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}`
}
// The time a Europe/London wall-clock time names, in milliseconds since 1970, or which of the form's words says why it names
// none: not a date and time, no such date, or a time the clocks went forward over. A datetime-local field gives the seconds
// only when they aren't zero, and a fraction of a second only when it isn't, so both are optional. The UK is an hour ahead of UTC or level
// with it, so the time is one of two; the earlier is taken where both are (the hour the clocks go back), as the result shows.
export function ukTime(text: string): number | keyof typeof COMPARE_WORDS {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(text)
  if (!m) return 'no_time'
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(n => Number(n ?? 0))
  // The store's times start at 1970; Date.UTC would also read a year below 100 as 19xx.
  if (year < 1970) return 'early'
  const ms = Number((m[7] ?? '').padEnd(3, '0'))
  const utc = Date.UTC(year, month - 1, day, hour, minute, second), back = new Date(utc)
  if (hour > 23 || minute > 59 || second > 59 || back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day)
    return 'no_date'
  const wall = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}`
  const found = [utc - 3_600_000, utc].find(time => ukWall(time) === wall)
  // The UK kept BST all through 1970, so its first hour, 00:00 to 00:59 on 1 January, is before 0 ms.
  return found === undefined ? 'skipped' : found + ms < 0 ? 'early' : found + ms
}

// One field that differs between two stored values: its path inside the value ([] for the value itself), and each side
// (undefined: not set there).
export interface FieldChange { path: string[]; from?: unknown; to?: unknown }
const plain = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v)
// Every field that differs between two values: objects field by field, in key order, with a side that has no value counting
// as an empty object; anything else (a number, a string, a list) whole. An object that differs with no field to name (an
// empty one where there was none, or none where there was an empty one) is named whole.
export function fieldChanges(from: unknown, to: unknown, path: string[] = []): FieldChange[] {
  const whole = () => same(from, to) ? [] : [{ path, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }]
  const object = (plain(from) || from === undefined) && (plain(to) || to === undefined) && (plain(from) || plain(to))
  if (!object) return whole()
  const a = (from ?? {}) as Fields, b = (to ?? {}) as Fields
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    .flatMap(key => fieldChanges(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, [...path, key]))
  return fields.length ? fields : whole()
}

// One capsule the result lists: what changed, a line per field, and what the log couldn't give.
export interface DiffRow { capsule: string; title: string; lines: string[]; unknown: string[] }
// The capsules whose stored values the reader may see differ between the values as of two times, by capsule id, each with
// a line per changed field in address order. A value the log can't give at either time isn't compared: its capsule names it
// with the store's reason. A catalogue step's marker that it retired values from before the log (no capsule) goes on each
// listed capsule with a change of that setting.
export function diffRows(image: AppImage, locale: string, word: Word, from: AsOf, to: AsOf): DiffRow[] {
  const a = currentForm(from), b = currentForm(to)
  const why = (setting: string, reason: string) => fill(said(word, COMPARE_WORDS.unknown), { setting: label(image, locale, setting), reason })
  const pairs = new Map<string, { from?: StoredValue; to?: StoredValue }>()
  for (const [side, values] of [['from', a.values], ['to', b.values]] as const)
    for (const v of values) pairs.set(addressOf(v), { ...pairs.get(addressOf(v)), [side]: v })
  const unknown = new Map<string, Address & { reason: string }>([...a.unknown, ...b.unknown])
  for (const u of unknown.values()) if (!pairs.has(addressOf(u))) pairs.set(addressOf(u), {})
  const secrets = new Set([...a.values, ...b.values, ...from.values, ...to.values].filter(v => v.secret).map(v => v.setting))
  const secret = (setting: string) => secrets.has(setting) || !!image.confidential_settings?.includes(setting)
  // A string in quotes, so an empty one shows and a stored "not set" isn't read as no value.
  const shown = (v: unknown) => v === undefined ? said(word, COMPARE_WORDS.unset) : JSON.stringify(v)
  const rows = new Map<string, { lines: string[]; unknown: string[]; settings: Set<string> }>()
  const row = (id: string) => rows.get(id) ?? rows.set(id, { lines: [], unknown: [], settings: new Set() }).get(id)!
  for (const [key, pair] of [...pairs].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)) {
    const v = (pair.from ?? pair.to ?? unknown.get(key))!
    const gone = a.unknown.get(key) ?? b.unknown.get(key)
    if (gone) { row(v.capsule).unknown.push(why(v.setting, gone.reason)); continue }
    const name = v.scope === 'shared' ? label(image, locale, v.setting)
      : fill(said(word, COMPARE_WORDS[v.scope as 'system' | 'personal' | 'locale' | 'override'] ?? ['', `{setting} (${v.scope})`]),
        { setting: label(image, locale, v.setting), locale: v.locale ?? '' })
    const changes = fieldChanges(pair.from?.value, pair.to?.value)
    const switched = v.scope === 'override' && (pair.from?.enabled === true) !== (pair.to?.enabled === true)
    if (!changes.length && !switched) continue
    const lines = row(v.capsule).lines
    row(v.capsule).settings.add(v.setting)
    if (secret(v.setting)) { lines.push(fill(said(word, COMPARE_WORDS.secret), { field: name })); continue }
    for (const c of changes) lines.push(fill(said(word, COMPARE_WORDS.change),
      { field: [name, ...c.path].join('.'), from: shown(c.from), to: shown(c.to) }))
    if (switched) lines.push(fill(said(word, COMPARE_WORDS[pair.to?.enabled === true ? 'switched_on' : 'switched_off']), { field: name }))
  }
  for (const u of [...from.unknown, ...to.unknown]) if (!u.capsule)
    for (const r of rows.values()) if (r.settings.has(u.setting)) r.unknown.push(why(u.setting, u.reason))
  const titled = (id: string) => { try { return capsuleTitle(image, locale, id) } catch { return id } }
  return [...rows].sort(([x], [y]) => x < y ? -1 : x > y ? 1 : 0)
    .map(([id, r]) => ({ capsule: id, title: titled(id), lines: r.lines, unknown: [...new Set(r.unknown)] }))
}

// The form's state, kept with the image view (src/history.tsx's memory) so a live update keeps it: each field as typed (none:
// it follows the history's oldest and newest saves), the read on its way, a refusal with the field at fault (none: both or
// neither), how many times Compare was pressed (so a repeated refusal is announced again), and the last result.
export interface CompareState {
  from?: string; to?: string; busy?: boolean; problem?: string; fault?: 'from' | 'to'; tries?: number
  result?: { from: number; to: number; before: AsOf; after: AsOf }
}
interface CompareProps {
  id: string; address: StoreAddress; world?: { image: AppImage; locale: string }; word: Word
  oldest: number; newest: number; state: CompareState; set: (patch: (state: CompareState) => CompareState) => void
}
// Rounded up to the second, so the field's time is at or after the save it starts from.
const second = (ms: number) => Math.ceil(ms / 1000) * 1000
export function CompareTimes({ id, address, world, word, oldest, newest, state, set }: CompareProps) {
  const words = (entry: [string, string], values: Record<string, string | number> = {}) => fill(said(word, entry), values)
  const from = state.from ?? ukWall(second(oldest)), to = state.to ?? ukWall(second(newest))
  const compare = async (event: FormEvent) => {
    event.preventDefault()
    if (state.busy) return
    const sides = ['from', 'to'] as const, times = [ukTime(from), ukTime(to)]
    const tried = (previous: CompareState) => ({ ...previous, tries: (previous.tries ?? 0) + 1 })
    const bad = times.findIndex(time => typeof time === 'string')
    if (bad >= 0) {
      set(previous => ({ ...tried(previous), problem: words(COMPARE_WORDS.bad, { field: words(COMPARE_WORDS[sides[bad]]),
        reason: words(COMPARE_WORDS[times[bad] as keyof typeof COMPARE_WORDS]) }), fault: sides[bad], result: undefined }))
      return
    }
    const [start, end] = times as number[]
    set(previous => ({ ...tried(previous), busy: true, problem: undefined, fault: undefined }))
    const [before, after] = await Promise.allSettled([settingValuesAsOfTime(address, start), settingValuesAsOfTime(address, end)])
    if (before.status === 'fulfilled' && after.status === 'fulfilled') {
      set(previous => ({ ...previous, busy: false, result: { from: start, to: end, before: before.value, after: after.value } }))
      return
    }
    const failed = before.status === 'rejected' ? 0 : 1, error = ([before, after][failed] as PromiseRejectedResult).reason as Error
    set(previous => ({ ...previous, busy: false, result: undefined, ...refusal(error, sides[failed], times[failed] as number) }))
  }
  // A time the reader's history doesn't cover is worded in UK time, with the field at fault; any other refusal as it came.
  const refusal = (error: Error, side: 'from' | 'to', time: number): Pick<CompareState, 'problem' | 'fault'> =>
    !(error instanceof OutsideHistory) ? { problem: words(COMPARE_WORDS.failed, { reason: error.message }) }
      : error.side === 'empty' ? { problem: words(COMPARE_WORDS.empty) }
      : { fault: side, problem: words(COMPARE_WORDS[error.side], { field: words(COMPARE_WORDS[side]), time: comparedTime(time),
        start: comparedTime(error.start!), end: comparedTime(error.end!) }) }
  const result = state.result, rows = result && world ? diffRows(world.image, world.locale, word, result.before, result.after) : undefined
  return <section className="history-compare" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} className="rollback-title">{words(COMPARE_WORDS.title)}</h3>
    <form className="compare-form" onSubmit={event => { void compare(event) }}>
      {(['from', 'to'] as const).map(side => <label key={side} className="compare-field">{words(COMPARE_WORDS[side])}
        <input type="datetime-local" step="1" value={side === 'from' ? from : to} data-focus-stop="" data-history-focus={`compare:${side}`}
          aria-describedby={state.problem !== undefined && (!state.fault || state.fault === side) ? `${id}-problem` : undefined}
          aria-invalid={state.problem !== undefined && state.fault === side ? true : undefined}
          onChange={event => { const text = event.target.value; set(previous => ({ ...previous, [side]: text })) }} /></label>)}
      <button type="submit" className="history-undo" data-focus-stop="" data-history-focus="compare:go" aria-busy={!!state.busy}>
        {words(COMPARE_WORDS.go)}</button>
    </form>
    {state.problem !== undefined && <p key={state.tries} id={`${id}-problem`} className="history-refusal" role="alert">{state.problem}</p>}
    {state.busy && <p className="rollback-note" role="status">{words(COMPARE_WORDS.loading)}</p>}
    {result && rows && <div className="compare-result">
      <p className="compare-heading" role="status">{words(COMPARE_WORDS.heading, { from: comparedTime(result.from), to: comparedTime(result.to),
        from_revision: result.before.revision, to_revision: result.after.revision })}</p>
      {!rows.length ? <p className="rollback-note">{words(COMPARE_WORDS.none)}</p>
        : <ul className="rollback-rows">{rows.map(r => <li key={r.capsule} className="compare-row" data-capsule={r.capsule}>
          <span className="rollback-name">{r.title}</span> <span className="rollback-id">{r.capsule}</span>
          {!!r.lines.length && <ul className="compare-lines">{r.lines.map((line, n) => <li key={n}>{line}</li>)}</ul>}
          {!!r.unknown.length && <p className="rollback-why">{r.unknown.join(' ')}</p>}
        </li>)}</ul>}
    </div>}
  </section>
}
