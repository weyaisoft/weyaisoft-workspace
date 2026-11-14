// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025
// Goal 24e (REQ-0045, decision live_state_history): a capsule that switches on state.history has its live state recorded -
// its resolved settings (none the image marks confidential), its box in page pixels (null while it isn't drawn) and its
// switched-on signals - whenever any of them differs from its last record, kept as state.history_keep says: session in
// this page's memory (a reload loses it), device in this device's storage, and person, count or span in the store for the
// profile (the store keeps the newest state.history_count, or the last state.history_span_ms). Nothing is recorded while a
// redraw shows a past revision, and a secret capsule never is. The History page's "Where was it?" form answers a capsule
// and a UK time with the record that held then (a record covers its time to the last time the app saw that state), or the
// range its history covers and the gap the time falls in.
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type FormEvent } from 'react'
import { setting, type AppImage } from './image'
import { comparedTime, ukTime, ukWall, COMPARE_WORDS } from './history-diff'
import { capsuleTitle } from './rename'
import { label } from './rollback'
import type { SignalValues } from './signals'
import { liveHistoryAsOf, liveRecord, recordLiveState, type LiveAnswer, type LiveBox, type LiveRecord, type Retention,
  type StoreAddress } from './store'

type Word = (key: string) => string
const said = (word: Word, [key, english]: [string, string]) => { try { return word(key) } catch { return english } }
const fill = (words: string, values: Record<string, string | number>) =>
  words.replace(/\{(\w+)\}/g, (all, name: string) => Object.hasOwn(values, name) ? String(values[name]) : all)

// How long a capsule's live history is kept, or none when it doesn't switch on state.history (or is secret, or its keep
// settings hold no value the catalogue allows).
export function retentionOf(image: AppImage, id: string): Retention | undefined {
  const capsule = image.capsules[id]
  if (!capsule || (capsule as { secret?: unknown }).secret === true || setting(capsule, 'state.history') !== true) return undefined
  const keep = setting(capsule, 'state.history_keep')
  const whole = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1
  if (keep === 'count') { const count = setting(capsule, 'state.history_count'); return whole(count) ? { keep, count } : undefined }
  if (keep === 'span') { const span = setting(capsule, 'state.history_span_ms'); return whole(span) ? { keep, span_ms: span } : undefined }
  return keep === 'person' || keep === 'device' || keep === 'session' ? { keep } : undefined
}
// The capsules that keep a live history, in id order.
export function historyCapsules(image: AppImage): string[] {
  return Object.keys(image.capsules).filter(id => retentionOf(image, id)).sort()
}
// A capsule's resolved settings, in key order, leaving out every one the image marks confidential (a stored secret makes
// its setting confidential too, src/store.ts fittedImage) and any its type turns off.
export function liveStateOf(image: AppImage, id: string): Record<string, unknown> {
  const capsule = image.capsules[id], hidden = new Set(image.confidential_settings ?? []), state: Record<string, unknown> = {}
  for (const key of Object.keys(capsule?.settings ?? {}).sort()) {
    const value = hidden.has(key) ? undefined : setting(capsule, key)
    if (value !== undefined) state[key] = value
  }
  return state
}

// What held at a time in a history kept in order: the last record at or before it while its coverage (to its held_ms)
// lasts, or the range when the time is outside the history or in a gap between one record's coverage and the next.
export function answerAt(records: readonly LiveRecord[], time: number): LiveAnswer {
  if (!records.length) return { empty: true }
  const held = (record: LiveRecord) => record.held_ms ?? record.time_ms
  const start = records[0].time_ms, end = held(records[records.length - 1])
  if (time < start || time > end) return { outside: time < start ? 'before' : 'after', start, end }
  let at = records.length - 1
  while (records[at].time_ms > time) at -= 1
  const record = records[at]
  if (time > held(record)) return { outside: 'gap', start, end, from: held(record), to: records[at + 1].time_ms }
  return { record }
}

// The histories kept in the app: session in this page's memory, device in localStorage, each keyed by store, database,
// profile and capsule.
const session = new Map<string, LiveRecord[]>()
const keyOf = (address: StoreAddress | undefined, capsule: string) =>
  JSON.stringify([address?.store ?? '', address?.db ?? '', address?.profile ?? '', capsule])
const deviceKey = (key: string) => `capsuleer.live:${key}`
// This device's records, oldest first; a stored history that isn't one is refused, never read as empty.
function deviceRecords(key: string): LiveRecord[] {
  let text: string | null
  try { text = window.localStorage.getItem(deviceKey(key)) } catch { throw Error('This device\'s storage can\'t be read.') }
  if (text === null) return []
  let records: unknown
  try { records = JSON.parse(text) } catch { records = undefined }
  if (!Array.isArray(records)) throw Error('The live history kept on this device is unreadable.')
  try { return records.map(liveRecord) } catch { throw Error('The live history kept on this device is unreadable.') }
}
const parts = (record: Omit<LiveRecord, 'time_ms' | 'held_ms'>) => JSON.stringify({ state: record.state, box: record.box, signals: record.signals })
// Adds a record to a history as the store does: unless it is fresh, the last record's coverage runs on to the new one's
// time, and a record equal to it adds none; a fresh one is always added, so the time before it stays a gap.
function added(records: LiveRecord[], record: LiveRecord, fresh: boolean) {
  const last = records[records.length - 1]
  if (last && !fresh) last.held_ms = Math.max(last.held_ms ?? last.time_ms, record.time_ms)
  if (!last || fresh || parts(last) !== parts(record)) records.push({ ...record, held_ms: record.time_ms })
}
// Adds a record on this device (added). When the browser's storage is full (its own limit), the oldest records go, one at
// a time, until the new one fits.
function keepOnDevice(key: string, record: LiveRecord, fresh: boolean) {
  const records = deviceRecords(key)
  added(records, record, fresh)
  for (;;) {
    try { window.localStorage.setItem(deviceKey(key), JSON.stringify(records)); return } catch (error) {
      if (records.length <= 1) throw Error(`This device's storage refused the record: ${(error as Error).message}`)
      records.shift()
    }
  }
}
// Why a capsule's last record couldn't be kept, by key, until one is; the form redraws whenever it changes.
const failures = new Map<string, string>(), watchers = new Set<() => void>()
let failed = 0
function noteFailure(key: string, reason: string | undefined) {
  if (failures.get(key) === reason) return
  if (reason === undefined) failures.delete(key); else failures.set(key, reason)
  failed += 1
  for (const watcher of watchers) watcher()
}
const watchFailures = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher) } }
// Records go to the store one after another for each capsule, so they arrive in the order they were seen.
const queues = new Map<string, Promise<void>>()
// Each capsule's recording runs, by key: a run starts when the page opens and again after its recording pauses (a redraw
// shows a past revision, or the capsule stops keeping a history). The first record kept in a run is fresh.
const runs = new Map<string, number>(), continuing = new Map<string, number>()
const breakRun = (key: string) => { runs.set(key, (runs.get(key) ?? 0) + 1) }
function keep(address: StoreAddress | undefined, capsule: string, record: LiveRecord, retention: Retention, keepalive = false): Promise<void> {
  const key = keyOf(address, capsule), run = runs.get(key) ?? 0
  const fresh = () => continuing.get(key) !== run, kept = () => { continuing.set(key, run) }
  if (retention.keep === 'session') { added(session.get(key) ?? session.set(key, []).get(key)!, record, fresh()); kept(); return Promise.resolve() }
  if (retention.keep === 'device') { keepOnDevice(key, record, fresh()); kept(); return Promise.resolve() }
  if (!address) return Promise.reject(Error('No store is open, so a history kept in the store can\'t be recorded.'))
  const { time_ms: _, held_ms: __, ...sent } = record
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => undefined)
    .then(() => recordLiveState(address, capsule, sent, retention, fresh(), undefined, keepalive)).then(kept)
  queues.set(key, next)
  return next
}
// The live state of a capsule at a time, from wherever its history is kept now.
export async function liveStateAt(address: StoreAddress | undefined, capsule: string, retention: Retention, time: number): Promise<LiveAnswer> {
  if (retention.keep === 'session') return answerAt(session.get(keyOf(address, capsule)) ?? [], time)
  if (retention.keep === 'device') return answerAt(deviceRecords(keyOf(address, capsule)), time)
  if (!address) throw Error('No store is open, so a history kept in the store can\'t be read.')
  return liveHistoryAsOf(address, capsule, time)
}
// What held in the whole second that holds `second` (a UK time names a whole second; records carry milliseconds): the
// state at its last millisecond, or, when the history ends or a gap starts within that second, at that end.
export async function liveStateInSecond(address: StoreAddress | undefined, capsule: string, retention: Retention, second: number): Promise<LiveAnswer> {
  const first = second - (second % 1000), answer = await liveStateAt(address, capsule, retention, first + 999)
  const ended = !('outside' in answer) ? undefined : answer.outside === 'after' ? answer.end : answer.outside === 'gap' ? answer.from : undefined
  if (ended !== undefined && ended >= first) return liveStateAt(address, capsule, retention, ended)
  return answer
}
// Records the state each mounted view shows now again, so its history covers up to now: as the page is hidden or goes
// away (keepalive), and before Where was it? reads.
const confirmers = new Set<(keepalive: boolean) => Promise<unknown>>()
export const confirmLive = (keepalive = false) => Promise.allSettled([...confirmers].map(confirm => confirm(keepalive)))
// For tests: forget what this page kept in memory.
export function forgetSession() { session.clear(); failures.clear(); queues.clear(); runs.clear(); continuing.clear() }

// Records each capsule that keeps a live history, at most once a frame: after each commit of the view, and after a window
// resize or a change in the document's size (a box can move without a commit). Each record is compared with the last one
// this view saw for that capsule; one that equals it is not sent again until confirmLive asks (the page hidden or going
// away, or Where was it? about to read), which records it again so the history covers up to then. While paused, and when
// a capsule stops keeping a history, its run breaks, so the next record it keeps is fresh and leaves the time between a gap.
// While held (goal 25d: a command's preview draws, and the live world hasn't moved) nothing is recorded and no run breaks,
// so once it ends a record equal to the last one before it is not sent again.
export function useLiveHistory(image: AppImage, address: StoreAddress | undefined, measure: (id: string) => LiveBox | undefined,
  signals: (id: string) => SignalValues | undefined, paused: boolean, held = false) {
  const kept = useMemo(() => new Map(historyCapsules(image).map(id => [id, retentionOf(image, id)!])), [image])
  const latest = useRef({ image, address, measure, signals, kept, paused, held })
  latest.current = { image, address, measure, signals, kept, paused, held }
  const seen = useRef(new Map<string, string>()), pending = useRef<number | undefined>(undefined), running = useRef(new Set<string>())
  // Records every capsule that keeps a history, unless paused or held; `again` sends one equal to the last this view sent too.
  const send = useRef((again: boolean, keepalive = false): Promise<unknown> => {
    const { image, address, measure, signals, kept, paused, held } = latest.current
    if (paused || held) return Promise.resolve()
    const sent: Promise<void>[] = []
    for (const [id, retention] of kept) {
      const record = { state: liveStateOf(image, id), box: measure(id) ?? null, signals: (signals(id) ?? {}) as LiveRecord['signals'] }
      const key = keyOf(address, id), text = parts(record) + JSON.stringify(retention)
      if (!again && seen.current.get(key) === text) continue
      seen.current.set(key, text)
      const done = () => { noteFailure(key, undefined) }, refused = (error: unknown) => {
        noteFailure(key, (error as Error).message)
        if (seen.current.get(key) === text) seen.current.delete(key)
      }
      try { sent.push(keep(address, id, { time_ms: Date.now(), ...record }, retention, keepalive).then(done, refused)) } catch (error) { refused(error) }
    }
    return Promise.all(sent)
  }).current
  const schedule = useRef(() => {
    if (pending.current !== undefined) return
    pending.current = requestAnimationFrame(() => { pending.current = undefined; void send(false) })
  }).current
  useLayoutEffect(() => {
    // What a held view draws (a preview) says nothing of which capsules the live world keeps a history of.
    if (held) return
    const now = new Set(paused ? [] : [...kept.keys()].map(id => keyOf(address, id)))
    for (const key of running.current) if (!now.has(key)) { breakRun(key); seen.current.delete(key); running.current.delete(key) }
    for (const key of now) running.current.add(key)
    if (kept.size && !paused) schedule()
  })
  const recording = kept.size > 0
  useEffect(() => {
    if (!recording) return
    window.addEventListener('resize', schedule)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => schedule())
    observer?.observe(document.documentElement)
    const leaving = () => { void send(true, true) }, hidden = () => { if (document.visibilityState === 'hidden') leaving() }
    const confirm = (keepalive: boolean) => send(true, keepalive)
    window.addEventListener('pagehide', leaving)
    document.addEventListener('visibilitychange', hidden)
    confirmers.add(confirm)
    return () => {
      window.removeEventListener('resize', schedule); observer?.disconnect()
      window.removeEventListener('pagehide', leaving); document.removeEventListener('visibilitychange', hidden); confirmers.delete(confirm)
    }
  }, [recording, schedule, send])
  useEffect(() => () => {
    if (pending.current !== undefined) cancelAnimationFrame(pending.current)
    pending.current = undefined
    for (const key of running.current) breakRun(key)
    running.current.clear()
  }, [])
}

// The text keys of the form's words (capsuleer-schemas/catalogue/text.en-GB.json), and the English an image without them shows.
export const WHERE_WORDS = {
  title: ['cas.history.where.title', 'Where was it?'],
  capsule: ['cas.history.where.capsule', 'Capsule'],
  at: ['cas.history.where.at', 'At (UK time)'],
  go: ['cas.history.where.go', 'Look'],
  none: ['cas.history.where.none', 'No capsule keeps a live history. Switch on Keep history in a capsule\'s settings to start one.'],
  loading: ['cas.history.where.loading', 'Reading the live history…'],
  failed: ['cas.history.where.failed', 'Not found. {reason}'],
  empty: ['cas.history.where.empty', '{capsule} has no live history kept {where} yet.'],
  in_session: ['cas.history.where.in_session', 'in this session'],
  on_device: ['cas.history.where.on_device', 'on this device'],
  in_store: ['cas.history.where.in_store', 'in the store'],
  before: ['cas.history.where.before', '{time} is before {capsule}\'s live history, which covers {start} to {end}.'],
  after: ['cas.history.where.after', '{time} is after {capsule}\'s last record; its live history covers {start} to {end}.'],
  gap: ['cas.history.where.gap', '{time} is in a gap in {capsule}\'s live history, from {from} to {to}, when the app wasn\'t showing it; its live history covers {start} to {end}.'],
  heading: ['cas.history.where.heading', '{capsule} at {time}, as recorded at {recorded}'],
  box: ['cas.history.where.box', 'Box: x {x}, y {y}, {width} × {height} px'],
  hidden: ['cas.history.where.hidden', 'Not drawn'],
  signals: ['cas.history.where.signals', 'Signals: {signals}'],
  no_signals: ['cas.history.where.no_signals', 'No signals switched on'],
  value: ['cas.history.where.value', '{setting}: {value}'],
  not_kept: ['cas.history.where.not_kept', 'The last record of {capsule} wasn\'t kept: {reason}'],
} satisfies Record<string, [string, string]>

// The form's state, kept with the image view (src/history.tsx's memory) so a live update keeps it.
export interface WhereState { capsule?: string; at?: string; busy?: boolean; problem?: string; tries?: number
  result?: { capsule: string; time: number; record: LiveRecord } }
interface WhereProps { id: string; address: StoreAddress; world: { image: AppImage; locale: string }; word: Word
  state: WhereState; set: (patch: (state: WhereState) => WhereState) => void }
const px = (n: number) => String(Math.round(n * 10) / 10)

export function WhereWasIt({ id, address, world, word, state, set }: WhereProps) {
  const words = (entry: [string, string], values: Record<string, string | number> = {}) => fill(said(word, entry), values)
  const { image, locale } = world
  const capsules = historyCapsules(image)
  const titled = (capsule: string) => { try { return capsuleTitle(image, locale, capsule) } catch { return capsule } }
  const chosen = state.capsule !== undefined && capsules.includes(state.capsule) ? state.capsule : capsules[0]
  const at = state.at ?? ukWall(Date.now())
  const look = async (event: FormEvent) => {
    event.preventDefault()
    if (state.busy || chosen === undefined) return
    const tried = (previous: WhereState) => ({ ...previous, tries: (previous.tries ?? 0) + 1 })
    const time = ukTime(at)
    if (typeof time === 'string') {
      set(previous => ({ ...tried(previous), problem: words(COMPARE_WORDS.bad, { field: words(WHERE_WORDS.at), reason: said(word, COMPARE_WORDS[time]) }), result: undefined }))
      return
    }
    const retention = retentionOf(image, chosen)!, name = titled(chosen)
    set(previous => ({ ...tried(previous), busy: true, problem: undefined }))
    let answer: LiveAnswer
    // What is shown now is recorded again first, so a time up to now is inside the history.
    await confirmLive()
    try { answer = await liveStateInSecond(address, chosen, retention, time) } catch (error) {
      set(previous => ({ ...previous, busy: false, result: undefined, problem: words(WHERE_WORDS.failed, { reason: (error as Error).message }) }))
      return
    }
    const where = words(retention.keep === 'session' ? WHERE_WORDS.in_session : retention.keep === 'device' ? WHERE_WORDS.on_device : WHERE_WORDS.in_store)
    set(previous => ({ ...previous, busy: false,
      result: 'record' in answer ? { capsule: chosen, time, record: answer.record } : undefined,
      problem: 'record' in answer ? undefined : 'empty' in answer ? words(WHERE_WORDS.empty, { capsule: name, where })
        : words(WHERE_WORDS[answer.outside], { capsule: name, time: comparedTime(time), start: comparedTime(answer.start), end: comparedTime(answer.end),
          ...(answer.outside === 'gap' ? { from: comparedTime(answer.from), to: comparedTime(answer.to) } : {}) }) }))
  }
  useSyncExternalStore(watchFailures, () => failed)
  const failure = chosen === undefined ? undefined : failures.get(keyOf(address, chosen))
  const result = state.result, record = result?.record
  return <section className="history-compare history-where" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`} className="rollback-title">{words(WHERE_WORDS.title)}</h3>
    {chosen === undefined ? <p className="rollback-note">{words(WHERE_WORDS.none)}</p> : <form className="compare-form" onSubmit={event => { void look(event) }}>
      <label className="compare-field">{words(WHERE_WORDS.capsule)}
        <select value={chosen} data-focus-stop="" data-history-focus="where:capsule"
          onChange={event => { const capsule = event.target.value; set(previous => ({ ...previous, capsule })) }}>
          {capsules.map(capsule => <option key={capsule} value={capsule}>{titled(capsule)} ({capsule})</option>)}
        </select></label>
      <label className="compare-field">{words(WHERE_WORDS.at)}
        <input type="datetime-local" step="1" value={at} data-focus-stop="" data-history-focus="where:at"
          aria-describedby={state.problem !== undefined ? `${id}-problem` : undefined}
          onChange={event => { const text = event.target.value; set(previous => ({ ...previous, at: text })) }} /></label>
      <button type="submit" className="history-undo" data-focus-stop="" data-history-focus="where:go" aria-busy={!!state.busy}>
        {words(WHERE_WORDS.go)}</button>
    </form>}
    {failure !== undefined && <p className="history-refusal" role="alert">{words(WHERE_WORDS.not_kept, { capsule: titled(chosen!), reason: failure })}</p>}
    {state.problem !== undefined && <p key={state.tries} id={`${id}-problem`} className="history-refusal" role="alert">{state.problem}</p>}
    {state.busy && <p className="rollback-note" role="status">{words(WHERE_WORDS.loading)}</p>}
    {result && record && <div className="compare-result">
      <p className="compare-heading" role="status">{words(WHERE_WORDS.heading, { capsule: titled(result.capsule), time: comparedTime(result.time),
        recorded: comparedTime(record.time_ms) })}</p>
      <ul className="compare-lines">
        <li>{record.box ? words(WHERE_WORDS.box, { x: px(record.box.x), y: px(record.box.y), width: px(record.box.width), height: px(record.box.height) })
          : words(WHERE_WORDS.hidden)}</li>
        <li>{Object.keys(record.signals).length ? words(WHERE_WORDS.signals,
          { signals: Object.entries(record.signals).map(([name, value]) => `${name} ${String(value)}`).join(', ') }) : words(WHERE_WORDS.no_signals)}</li>
        {Object.entries(record.state).map(([key, value]) => <li key={key}>{words(WHERE_WORDS.value, { setting: label(image, locale, key), value: typeof value === 'string' ? value : JSON.stringify(value) })}</li>)}
      </ul>
    </div>}
  </section>
}
