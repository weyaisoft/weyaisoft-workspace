// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0044 REQ-0045 REQ-0046 ARC-0021 IMP-0025 TST-0029
// Goal 15 (REQ-0044, decision capsule_signals): the signals (src/signals.ts observe). Each flips exactly when its
// condition does; the first observation after a signal is switched on, or after a reset, sets its baseline and raises
// nothing; every switched-on signal is readable at once in each payload; only what a switched-on signal needs is asked
// for, and a capsule with every signal off is never looked at.
import { expect, test, vi } from 'vitest'
import type { AppImage } from './image'
import { observe, signalsOn, type Seen, type SignalPayload, type Tracked } from './signals'

const capsule = (id: string, on: string[] = []) => ({
  declaration: { id, revision: 1, type: { id: 'panel', version: 1 } }, text: { title_key: `${id}.title` }, ports: [],
  settings: Object.fromEntries(on.map(name => [`behaviour.signal_${name}`, { policy: 'on', layers: { own: { value: true } } }])),
})
const imageWith = (capsules: Record<string, string[]>) =>
  ({ capsules: Object.fromEntries(Object.entries(capsules).map(([id, on]) => [id, capsule(id, on)])) }) as unknown as AppImage
const VIEW = { x: 0, y: 0, width: 1440, height: 900 }
const at = (x: number, y: number, width = 100, height = 50): Seen => ({ box: { x, y, width, height }, folded: false, focused: false })

// A pass over one capsule: what it was raised with, by event.
function passes(on: string[], start: Seen) {
  const tracked = new Map<string, Tracked>(), signals = signalsOn(imageWith({ a: on }))
  let seen = start
  const raised: [string, SignalPayload][] = []
  const pass = (next: Seen, take = true) => {
    seen = next
    return observe(tracked, signals, () => seen, VIEW, (event, payload) => { if (take) raised.push([event, payload]); return take })
  }
  pass(start)
  return { tracked, raised, pass }
}

test('signals are switched on one by one, and a capsule with none on is not listed', () => {
  const on = signalsOn(imageWith({ a: ['status', 'visible'], b: [], c: ['moved'] }))
  expect([...on]).toEqual([['a', ['visible', 'status']], ['c', ['moved']]])
})

test('the first observation sets the baseline and raises nothing', () => {
  const { raised, tracked } = passes(['moved', 'visible', 'focused'], at(10, 10))
  expect(raised).toEqual([])
  expect(tracked.get('a')?.values).toEqual({ moved: false, visible: true, focused: false })
})

test('moved flips when the box leaves its baseline and again when it comes back', () => {
  const { raised, pass } = passes(['moved'], at(10, 10))
  pass(at(10, 10))
  expect(raised).toEqual([])
  pass(at(10, 12))
  expect(raised).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }]])
  // Still moved, somewhere else: no flip.
  pass(at(40, 12))
  expect(raised).toHaveLength(1)
  pass(at(10, 10))
  expect(raised[1]).toEqual(['signal.moved', { capsule: 'a', value: false, signals: { moved: false } }])
  // A size change alone is a move too.
  pass(at(10, 10, 101))
  expect(raised[2][1].value).toBe(true)
})

test('moved has no value while the capsule is not drawn, and takes its baseline when it first is', () => {
  const { raised, pass, tracked } = passes(['moved'], { folded: false, focused: false })
  expect(tracked.get('a')?.values).toEqual({})
  pass(at(5, 5))
  expect(raised).toEqual([])
  pass({ folded: false, focused: false })
  expect(raised).toEqual([])
  pass(at(5, 6))
  expect(raised).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }]])
})

test('visible is drawn, not folded, with area, and at least partly in the viewport; leaving it flips it', () => {
  const { raised, pass } = passes(['visible'], at(10, 10))
  const flips = () => raised.map(([, payload]) => payload.value)
  // Partly in, at each edge.
  for (const seen of [at(-99, 10), at(1439, 10), at(10, -49), at(10, 899)]) pass(seen)
  expect(flips()).toEqual([])
  // Just outside each edge, then back.
  for (const seen of [at(-100, 10), at(10, 10), at(1440, 10), at(10, 10), at(10, -50), at(10, 10), at(10, 900), at(10, 10)]) pass(seen)
  expect(flips()).toEqual([false, true, false, true, false, true, false, true])
  pass({ ...at(10, 10), folded: true })
  pass(at(10, 10, 0, 50))
  pass({ folded: false, focused: false })
  expect(flips().slice(8)).toEqual([false])
  pass(at(10, 10))
  expect(flips().slice(8)).toEqual([false, true])
})

test('the viewport is the page\'s scrolled window', () => {
  const tracked = new Map<string, Tracked>(), on = signalsOn(imageWith({ a: ['visible'] }))
  const raised: SignalPayload[] = []
  const pass = (y: number) => observe(tracked, on, () => at(0, 2000), { ...VIEW, y }, (_, payload) => { raised.push(payload); return true })
  pass(0)
  pass(1500)
  expect(raised.map(payload => payload.value)).toEqual([true])
})

test('focused follows focus into and out of the capsule', () => {
  const { raised, pass } = passes(['focused'], at(0, 0))
  pass({ ...at(0, 0), focused: true })
  pass({ ...at(0, 0), focused: true })
  pass(at(0, 0))
  expect(raised.map(([event, payload]) => [event, payload.value])).toEqual([['signal.focused', true], ['signal.focused', false]])
})

test('every switched-on signal is readable at once: each payload carries them all, as the pass leaves them', () => {
  const { raised, pass } = passes(['moved', 'visible', 'focused'], at(10, 10))
  pass({ ...at(10, 2000), focused: true })
  expect(raised).toEqual([
    ['signal.moved', { capsule: 'a', value: true, signals: { moved: true, visible: false, focused: true } }],
    ['signal.visible', { capsule: 'a', value: false, signals: { moved: true, visible: false, focused: true } }],
    ['signal.focused', { capsule: 'a', value: true, signals: { moved: true, visible: false, focused: true } }],
  ])
})

test('a flip no session takes is raised again on the next pass', () => {
  const { raised, pass } = passes(['moved'], at(0, 0))
  expect(pass(at(0, 1), false)).toEqual([])
  expect(pass(at(0, 1))).toEqual([['signal.moved', { capsule: 'a', value: true, signals: { moved: true } }]])
  expect(raised).toHaveLength(1)
})

test('a reset (the entry forgotten) takes new baselines at the next observation and raises nothing', () => {
  const { raised, pass, tracked } = passes(['moved', 'visible'], at(0, 0))
  pass(at(0, 5))
  expect(raised).toHaveLength(1)
  tracked.delete('a')
  pass(at(0, 9))
  expect(raised).toHaveLength(1)
  expect(tracked.get('a')?.values).toEqual({ moved: false, visible: true })
  pass(at(0, 5))
  expect(raised[1][1]).toEqual({ capsule: 'a', value: true, signals: { moved: true, visible: true } })
})

test('a signal switched on later starts with a baseline; one switched off is dropped from the payload', () => {
  const tracked = new Map<string, Tracked>(), raised: SignalPayload[] = []
  const take = (_: string, payload: SignalPayload) => { raised.push(payload); return true }
  observe(tracked, signalsOn(imageWith({ a: ['visible'] })), () => at(0, 0), VIEW, take)
  const both = signalsOn(imageWith({ a: ['moved', 'visible'] }))
  observe(tracked, both, () => at(0, 3), VIEW, take)
  expect(raised).toEqual([])
  observe(tracked, both, () => at(0, 4), VIEW, take)
  expect(raised).toEqual([{ capsule: 'a', value: true, signals: { moved: true, visible: true } }])
  observe(tracked, signalsOn(imageWith({ a: ['visible'] })), () => at(0, 2000), VIEW, take)
  expect(raised[1]).toEqual({ capsule: 'a', value: false, signals: { visible: false } })
})

test('with every signal off nothing is looked at, and seen is asked for each capsule\'s switched-on signals', () => {
  const seen = vi.fn((_id: string, _names: string[]) => at(0, 0)), tracked = new Map<string, Tracked>()
  observe(tracked, signalsOn(imageWith({ a: [], b: ['changed', 'status'] })), seen, VIEW, () => true)
  expect(seen.mock.calls).toEqual([['b', ['changed', 'status']]])
  expect(tracked.has('a')).toBe(false)
  // A capsule whose signals are all switched off is forgotten.
  observe(tracked, signalsOn(imageWith({ a: ['visible'] })), seen, VIEW, () => true)
  expect([...tracked.keys()]).toEqual(['a'])
  observe(tracked, signalsOn(imageWith({ a: [] })), seen, VIEW, () => true)
  expect(tracked.size).toBe(0)
})

test('changed holds true while the token differs from its baseline token, and flips back when they match again', () => {
  const { raised, pass, tracked } = passes(['changed'], { folded: false, focused: false, token: 'one' })
  expect(tracked.get('a')).toMatchObject({ values: { changed: false }, token: 'one' })
  pass({ folded: false, focused: false, token: 'one' })
  expect(raised).toEqual([])
  pass({ folded: false, focused: false, token: 'two' })
  pass({ folded: false, focused: false, token: 'three' })
  expect(raised).toEqual([['signal.changed', { capsule: 'a', value: true, signals: { changed: true } }]])
  pass({ folded: false, focused: false, token: 'one' })
  expect(raised[1]).toEqual(['signal.changed', { capsule: 'a', value: false, signals: { changed: false } }])
})

test('changed has no value while there is no token, and takes its baseline from the first token there is', () => {
  const { raised, pass, tracked } = passes(['changed'], { folded: false, focused: false })
  expect(tracked.get('a')).toEqual({ values: {}, baseline: undefined, token: undefined })
  pass({ folded: false, focused: false, token: 'one' })
  expect(raised).toEqual([])
  // A pass with no token (no session open) keeps the value it had.
  pass({ folded: false, focused: false })
  pass({ folded: false, focused: false, token: 'two' })
  expect(raised).toEqual([['signal.changed', { capsule: 'a', value: true, signals: { changed: true } }]])
})

test('a reset takes the token now as the new baseline; switching changed off and on again does too', () => {
  const { raised, pass, tracked } = passes(['changed'], { folded: false, focused: false, token: 'one' })
  pass({ folded: false, focused: false, token: 'two' })
  expect(raised).toHaveLength(1)
  tracked.delete('a')
  pass({ folded: false, focused: false, token: 'two' })
  expect(tracked.get('a')).toMatchObject({ values: { changed: false }, token: 'two' })
  expect(raised).toHaveLength(1)
  const take = () => true
  observe(tracked, signalsOn(imageWith({ a: ['visible'] })), () => ({ ...at(0, 0), token: 'three' }), VIEW, take)
  expect(tracked.get('a')?.token).toBeUndefined()
  observe(tracked, signalsOn(imageWith({ a: ['changed', 'visible'] })), () => ({ ...at(0, 0), token: 'three' }), VIEW, take)
  expect(tracked.get('a')).toMatchObject({ values: { changed: false, visible: true }, token: 'three' })
})

test('status flips between ready and error, carried with every other switched-on signal', () => {
  const { raised, pass } = passes(['changed', 'focused', 'status'], { ...at(0, 0), token: 't', status: 'ready' })
  pass({ ...at(0, 0), token: 't', status: 'ready' })
  expect(raised).toEqual([])
  pass({ ...at(0, 0), token: 't', status: 'error' })
  pass({ ...at(0, 0), token: 't', status: 'error' })
  pass({ ...at(0, 0), focused: true, token: 'u', status: 'ready' })
  expect(raised).toEqual([
    ['signal.status', { capsule: 'a', value: 'error', signals: { changed: false, focused: false, status: 'error' } }],
    ['signal.changed', { capsule: 'a', value: true, signals: { changed: true, focused: true, status: 'ready' } }],
    ['signal.focused', { capsule: 'a', value: true, signals: { changed: true, focused: true, status: 'ready' } }],
    ['signal.status', { capsule: 'a', value: 'ready', signals: { changed: true, focused: true, status: 'ready' } }],
  ])
})
