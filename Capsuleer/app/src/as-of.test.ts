// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0022 REQ-0045 TST-0030
// trace: REQ-0046 BRN-0017 BRN-0026 BRN-0032 BRN-0035 BRN-0036
// Goal 7: the app's as-of read (src/store.ts settingValuesAsOf) against the store's fake. It asks the store's
// setting_values_as_of for the profile's values right after a revision, gets exactly the values setting_values gave then
// and what the store can't give, and refuses a revision outside the log with the store's reason, a bad revision before
// any request, and a reply for another revision or another person. Goal 24 adds the same read as of a time
// (settingValuesAsOfTime): the values at the last revision saved by then, and a time outside the log refused with the
// store's reason naming the saved times it covers.
import { expect, test, vi } from 'vitest'
import { loadStoredValues, OutsideHistory, resetSetting, saveSettings, settingValuesAsOf, settingValuesAsOfTime, type HistoryEntry, type StoreAddress } from './store'
import { fakeStore, stored, row, STORE, DB, PROFILE } from './fixtures/store'

const address: StoreAddress = { store: STORE, db: DB, profile: PROFILE }
const width = { capsule: 'rooms.main', setting: 'layout.width' }

test('settingValuesAsOf gives exactly the values held then, across sets and a reset', async () => {
  const shared = stored('header', 'appearance.opacity', 'shared', 70)
  const other = stored('rooms.main', 'layout.width', 'personal', 1500, { person: 'someone.else' })
  const fake = fakeStore({ values: [shared, other], revision: 0 })
  const then: Awaited<ReturnType<typeof loadStoredValues>>[] = []
  await saveSettings(address, 0, [{ ...width, value: 1111, replaces_revision: null }], 'Width', fake.fetch)
  then.push(await loadStoredValues(address, fake.fetch))
  await saveSettings(address, 1, [{ ...width, value: 1222, replaces_revision: 1 }], 'Width again', fake.fetch)
  then.push(await loadStoredValues(address, fake.fetch))
  await resetSetting(address, 2, [{ ...width, revision: 2 }], 'Reset width', fake.fetch)
  then.push(await loadStoredValues(address, fake.fetch))
  for (const [n, values] of then.entries())
    expect(await settingValuesAsOf(address, n + 1, fake.fetch)).toEqual({ revision: n + 1, values, unknown: [], forward: values.map(value => ({ value })) })
  expect(then[0].map(v => v.value)).toEqual([70, 1111])
  expect(fake.calls.at(-1)!.args).toEqual({ revision: 3, capsule: null, person: PROFILE })
  // Just before the log's oldest entry, every entry is undone: only what was stored before it.
  const before = await loadStoredValues(address, fakeStore({ values: [shared] }).fetch)
  expect(await settingValuesAsOf(address, 0, fake.fetch)).toEqual({ revision: 0, values: before, unknown: [], forward: before.map(value => ({ value })) })
})

test('a value from before the log is named, not guessed, and a revision outside the log is refused with the range', async () => {
  const mine = stored('rooms.main', 'layout.width', 'personal', 900)
  const fake = fakeStore({ values: [mine], revision: 0 })
  await expect(settingValuesAsOf(address, 0, fake.fetch)).rejects.toThrow(
    "The store can't give the values as of revision 0: History holds no saved changes yet, so it can't look back to revision 0")
  await saveSettings(address, 0, [{ capsule: 'header', setting: 'appearance.opacity', value: 40, replaces_revision: null }], 'Opacity', fake.fetch)
  await saveSettings(address, 1, [{ ...width, value: 950, replaces_revision: 1 }], 'Width', fake.fetch)
  expect(await settingValuesAsOf(address, 1, fake.fetch)).toEqual({ revision: 1,
    values: [{ ...stored('header', 'appearance.opacity', 'personal', 40), changed_ms: expect.any(Number) }],
    unknown: [{ capsule: 'rooms.main', setting: 'layout.width', scope: 'personal', person: PROFILE,
      reason: 'It was written before the log began; revision 2 replaced it' }],
    forward: [{ value: { ...stored('header', 'appearance.opacity', 'personal', 40), changed_ms: expect.any(Number) } }] })
  await expect(settingValuesAsOf(address, 3, fake.fetch)).rejects.toThrow('Revision 3 is after now; the log covers revisions 1 to 2')
  const later = fakeStore({ values: [], revision: 4, history: [{ revision: 4, name: 'n', made_by: { kind: 'person', id: PROFILE }, saved_ms: 0,
    intent: '', counts: { put: 0, delete: 0, set: 0, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }] })
  await expect(settingValuesAsOf(address, 2, later.fetch)).rejects.toThrow('Revision 2 is before the log began; the log covers revisions 4 to 4')
  const calls = fake.calls.length
  for (const revision of [-1, 1.5, Number.NaN]) await expect(settingValuesAsOf(address, revision, fake.fetch)).rejects.toThrow(/whole number/)
  expect(fake.calls.length, 'a bad revision sends nothing').toBe(calls)
})

test('a reply for another revision, another person, or malformed is refused', async () => {
  const theirs = stored('rooms.main', 'layout.width', 'personal', 1, { person: 'someone.else' })
  const mine = stored('rooms.main', 'layout.width', 'personal', 1)
  const replies: [unknown, RegExp][] = [
    [{ revision: 2, values: [], unknown: [], forward: [] }, /not the values as of revision 1/],
    [{ revision: 1, values: [row(theirs)], unknown: [], forward: [{ id: row(theirs).id, body: row(theirs).body, reason: null }] }, /belongs to another person/],
    [{ revision: 1, values: [], unknown: [{ id: '', capsule: 'rooms.main', setting: 'layout.width', scope: 'personal', person: 'someone.else',
      locale: null, reason: 'why' }], forward: [] }, /belongs to another person/],
    [{ revision: 1, values: [], unknown: [{ id: '', capsule: 'rooms.main', setting: 'layout.width' }], forward: [] }, /unknown value .* is malformed/],
    [{ revision: 1, values: [], unknown: [] }, /not the values as of revision 1/],
    // Each value's current form: one per value, for that value, with a body or a reason but not both.
    [{ revision: 1, values: [row(mine)], unknown: [], forward: [] }, /not the values as of revision 1/],
    [{ revision: 1, values: [row(mine)], unknown: [], forward: [{ id: 'value-9', body: row(mine).body, reason: null }] }, /current form .* is malformed/],
    [{ revision: 1, values: [row(mine)], unknown: [], forward: [{ id: row(mine).id, body: row(mine).body, reason: 'why' }] }, /current form .* is malformed/],
    [{ revision: 1, values: [row(mine)], unknown: [], forward: [{ id: row(mine).id, body: JSON.stringify(stored('header', 'appearance.opacity', 'personal', 1)),
      reason: null }] }, /current form of rooms.main\/layout.width .* is for another value/],
  ]
  const entry: HistoryEntry = { revision: 1, name: 'n', made_by: { kind: 'person', id: PROFILE }, saved_ms: 0, intent: '',
    counts: { put: 0, delete: 0, set: 1, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }
  for (const [reply, error] of replies) {
    const fake = fakeStore({ history: [entry], revision: 1, reply: { setting_values_as_of: { body: JSON.stringify(reply) } } })
    await expect(settingValuesAsOf(address, 1, fake.fetch)).rejects.toThrow(error)
  }
})

test("a value's current form is its carried document, retired, or the store's reason it can't be worked out", async () => {
  const then = stored('header', 'appearance.opacity', 'personal', 90), gone = stored('rooms.main', 'layout.width', 'personal', 900)
  const odd = stored('cas.app', 'appearance.theme', 'personal', 'x')
  const reason = 'The setting catalogue step at revision 2 has no migration the store holds, so its form now can\'t be worked out'
  const reply = { revision: 1, values: [row(then, 0), row(gone, 1), row(odd, 2)], unknown: [], forward: [
    { id: 'value-0', body: JSON.stringify({ ...then, value: 50 }), reason: null }, { id: 'value-1', body: null, reason: null },
    { id: 'value-2', body: null, reason }] }
  const entry: HistoryEntry = { revision: 1, name: 'n', made_by: { kind: 'person', id: PROFILE }, saved_ms: 0, intent: '',
    counts: { put: 0, delete: 0, set: 1, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }
  const fake = fakeStore({ history: [entry], revision: 2, reply: { setting_values_as_of: { body: JSON.stringify(reply) } } })
  const read = await settingValuesAsOf(address, 1, fake.fetch)
  expect(read.values.map(v => v.value)).toEqual([90, 900, 'x'])
  expect(read.forward).toEqual([{ value: { ...then, value: 50 } }, { retired: true }, { reason }])
})

test('settingValuesAsOfTime gives the values at the last revision saved by then, and refuses a time outside the log', async () => {
  const T = 1793950000000, clock = vi.spyOn(Date, 'now')
  try {
    const fake = fakeStore({ values: [], revision: 0 })
    clock.mockReturnValue(T)
    await expect(settingValuesAsOfTime(address, T, fake.fetch)).rejects.toThrow(
      `The store can't give the values at ${new Date(T).toISOString()}: History holds no saved changes you can see yet, so it can't look back to time ${T}`)
    await saveSettings(address, 0, [{ ...width, value: 1111, replaces_revision: null }], 'Width', fake.fetch)
    clock.mockReturnValue(T + 1000)
    await saveSettings(address, 1, [{ ...width, value: 1222, replaces_revision: 1 }], 'Width again', fake.fetch)
    clock.mockReturnValue(T + 5000)
    const at = async (offset: number) => settingValuesAsOfTime(address, T + offset, fake.fetch)
    expect(fake.calls.length).toBe(3)
    const first = await at(999)
    expect(fake.calls.at(-1)!.args).toEqual({ time_ms: T + 999, capsule: null, person: PROFILE })
    expect(first).toEqual(await settingValuesAsOf(address, 1, fake.fetch))
    expect([first.revision, first.values.map(v => v.value)]).toEqual([1, [1111]])
    expect([(await at(1000)).revision, (await at(5000)).values.map(v => v.value)]).toEqual([2, [1222]])
    const range = `your history covers saved times ${T} to ${T + 5000} (milliseconds since 1970)`
    await expect(at(-1)).rejects.toThrow(`Time ${T - 1} is before your history began; ${range}`)
    await expect(at(5001)).rejects.toThrow(`Time ${T + 5001} is after now; ${range}`)
    const calls = fake.calls.length
    for (const time of [-1, 1.5, 8.64e15 + 1, Number.MAX_SAFE_INTEGER + 1]) await expect(settingValuesAsOfTime(address, time, fake.fetch)).rejects.toThrow(/whole number of milliseconds/)
    expect(fake.calls.length).toBe(calls)
    // The store never answers a time with revision 0, the state before every revision.
    for (const revision of [-1, 0]) {
      const odd = fakeStore({ reply: { setting_values_as_of_time: { body: JSON.stringify({ revision, values: [], unknown: [], forward: [] }) } } })
      await expect(settingValuesAsOfTime(address, T, odd.fetch)).rejects.toThrow(/setting_values_as_of_time reply is not the values at/)
    }
    // Someone else's save at T + 2000 is theirs alone: this profile's revision stays 2 at that time.
    clock.mockReturnValue(T + 2000)
    await saveSettings({ ...address, profile: 'someone.else' }, 2, [{ ...width, value: 1333, replaces_revision: null }], 'Theirs', fake.fetch)
    clock.mockReturnValue(T + 5000)
    const theirs = { ...address, profile: 'someone.else' }
    expect([(await at(2000)).revision, (await settingValuesAsOfTime(theirs, T + 2000, fake.fetch)).revision]).toEqual([2, 3])
    // Their history starts at their own save: an earlier time is refused with their range, never this profile's save times.
    await expect(settingValuesAsOfTime(theirs, T + 1999, fake.fetch)).rejects.toThrow(
      `Time ${T + 1999} is before your history began; your history covers saved times ${T + 2000} to ${T + 5000}`)
  } finally {
    clock.mockRestore()
  }
})

test('a time the history does not cover comes back with its times for the app to word; any other refusal as it came', async () => {
  const T = 1793950000000
  const refusing = (reason: string) => fakeStore({ reply: { setting_values_as_of_time: { status: 530, body: reason } } }).fetch
  const range = `your history covers saved times ${T} to ${T + 5000} (milliseconds since 1970)`
  const refused = async (reason: string, time = T - 1) => settingValuesAsOfTime(address, time, refusing(reason)).then((): Error => { throw Error('answered with values') }, (e: Error) => e)
  for (const [reason, side, start, end] of [[`Time ${T - 1} is before your history began; ${range}`, 'before', T, T + 5000],
    [`Time ${T - 1} is after now; ${range}`, 'after', T, T + 5000],
    [`History holds no saved changes you can see yet, so it can't look back to time ${T - 1}`, 'empty', undefined, undefined]] as const) {
    const error = await refused(reason)
    expect(error).toBeInstanceOf(OutsideHistory)
    expect([(error as OutsideHistory).side, (error as OutsideHistory).start, (error as OutsideHistory).end]).toEqual([side, start, end])
    expect(error.message).toBe(`The store can't give the values at ${new Date(T - 1).toISOString()}: ${reason}`)
  }
  // Text in another shape, or naming another time, is still a refusal, passed on as it came and never read as values.
  for (const [reason, time] of [['Something else went wrong', T - 1], [`Time ${T - 2} is before your history began; ${range}`, T - 1],
    [`Time ${T - 1} is before your history began; ${range}.`, T - 1]] as const) {
    const error = await refused(reason, time)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(OutsideHistory)
    expect(error.message).toBe(`The store can't give the values at ${new Date(time).toISOString()}: ${reason}`)
  }
})
