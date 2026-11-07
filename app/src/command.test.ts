// trace: BRN-0026 REQ-0047 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// @vitest-environment node
// Ticket 2785: saveCommand's one change set (src/store.ts), and runCommand (src/command.tsx) reading a command through the
// runtime module built from crates/capsule-runtime-wasm against the store's fake: a valid command saves the change set
// its steps describe; a refused one, from the runtime or the store, saves nothing.
import { afterEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { loadStoredValues, saveCommand } from './store'
import { runCommand, storedRows } from './command'
import { loadRuntime } from './runtime'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'

const address = { store: STORE, db: DB, profile: PROFILE }
// Where cargo puts the module (`cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release`).
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const runtime = async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  return loadRuntime(await readFile(modulePath))
}
afterEach(() => { vi.unstubAllGlobals() })
const own = (values: Awaited<ReturnType<typeof loadStoredValues>>) => values.filter(v => v.scope === 'personal')
  .map(v => [v.capsule, v.setting, v.value, v.revision])

test('a command\'s set and reset steps are one change set with its text as the intent', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.floating', 'placement.order', 'personal', 7, { revision: 2 }),
    stored('cas.header.home', 'text.name', 'personal', 'Begin')] })
  const text = 'cas.floating set setting appearance.opacity value 60 : reset setting placement.order : cas.header.home set setting text.name value "Start"'
  await saveCommand(address, 3, text, [
    { capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 },
    { capsule: 'cas.floating', action: 'reset', setting: 'placement.order' },
    { capsule: 'cas.header.home', action: 'set', setting: 'text.name', value: 'Start' },
  ], await loadStoredValues(address, fake.fetch), fake.fetch)
  const changes = fake.changeSets()
  expect(changes).toHaveLength(1)
  const [change] = changes
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: PROFILE }, intent: `Command: ${text}`,
    base_world_revision: 3, check_only: false, put: [], delete: [], text: {}, state: [] })
  expect(String(change.id)).toMatch(/^command\./)
  expect((change.set as { replaces_revision: unknown; value: Record<string, unknown> }[]).map(s => [s.replaces_revision, s.value.capsule,
    s.value.setting, s.value.scope, s.value.person, s.value.value, s.value.revision])).toEqual([
    [null, 'cas.floating', 'appearance.opacity', 'personal', PROFILE, 60, 1],
    [1, 'cas.header.home', 'text.name', 'personal', PROFILE, 'Start', 2]])
  expect(change.reset).toEqual([{ capsule: 'cas.floating', setting: 'placement.order', scope: 'personal', person: PROFILE, revision: 2 }])
  expect(fake.world.revision).toBe(4)
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([['cas.header.home', 'text.name', 'Start', 2], ['cas.floating', 'appearance.opacity', 60, 1]])
})

test('a later step on the same setting replaces an earlier one, so the store sees one entry per setting', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.floating', 'placement.order', 'personal', 7, { revision: 2 })] })
  const values = await loadStoredValues(address, fake.fetch)
  await saveCommand(address, 3, 'twice', [{ capsule: 'cas.floating', action: 'set', setting: 'placement.order', value: 2 },
    { capsule: 'cas.floating', action: 'set', setting: 'placement.order', value: 3 }], values, fake.fetch)
  await saveCommand(address, 4, 'then reset', [{ capsule: 'cas.floating', action: 'set', setting: 'placement.order', value: 5 },
    { capsule: 'cas.floating', action: 'reset', setting: 'placement.order' }], await loadStoredValues(address, fake.fetch), fake.fetch)
  const [first, second] = fake.changeSets() as { set: { value: { value: unknown; revision: number } }[]; reset: unknown[] }[]
  expect(first.set.map(s => [s.value.value, s.value.revision])).toEqual([[3, 3]])
  expect(first.reset).toEqual([])
  expect(second.set).toEqual([])
  expect(second.reset).toEqual([{ capsule: 'cas.floating', setting: 'placement.order', scope: 'personal', person: PROFILE, revision: 3 }])
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([])
})

test.each([
  ['no steps', [], /no steps/],
  ['a reset of a setting the profile holds no value of', [{ capsule: 'cas.floating', action: 'reset', setting: 'text.name' }],
    /no value of your own of cas\.floating\/text\.name to reset/],
  ['an action other than set and reset', [{ capsule: 'cas.floating', action: 'rename', setting: 'text.name', value: 'x' }], /not rename/],
  ['a set without a value', [{ capsule: 'cas.floating', action: 'set', setting: 'text.name' }], /has no value/],
])('%s is refused before anything is sent', async (_, steps, reason) => {
  // Another person's value of the setting is not the profile's own.
  const theirs = stored('cas.floating', 'text.name', 'personal', 'x', { person: 'someone.else' })
  const fake = fakeStore({ image: cas, values: [theirs] })
  await expect(saveCommand(address, 3, 'text', steps, [theirs], fake.fetch)).rejects.toThrow(reason)
  expect(fake.calls).toHaveLength(0)
})

test('a store refusal rejects with its reason and writes none of the set', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.floating', 'appearance.opacity', 'personal', 70)] })
  // Values read before someone else's save: the opacity's stored revision has moved on.
  const stale = [stored('cas.floating', 'appearance.opacity', 'personal', 70, { revision: 4 })]
  await expect(saveCommand(address, 3, 'x', [{ capsule: 'cas.header.home', action: 'set', setting: 'text.name', value: 'Start' },
    { capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 }], stale, fake.fetch))
    .rejects.toThrow(/The store refused the change/)
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([['cas.floating', 'appearance.opacity', 70, 1]])
})

test('the titles a command reads resolve with the values the profile resolves with', () => {
  const rows = storedRows([stored('a', 'text.name', 'personal', 'Mine'), stored('b', 'text.name', 'personal', 'Theirs', { person: 'someone.else' }),
    stored('c', 'text.name', 'shared', 'Shared'), stored('d', 'text.name', 'override', 'Off', { enabled: false }),
    stored('e', 'text.name', 'override', 'On', { enabled: true }), stored('f', 'text.name', 'locale', 'Fr', { locale: 'fr-FR' }),
    stored('g', 'text.name', 'locale', 'En', { locale: 'en-GB' })], PROFILE, 'en-GB')
  expect(rows).toEqual([['personal', 'a', 'text.name', 'Mine'], ['shared', 'c', 'text.name', 'Shared'], ['override', 'e', 'text.name', 'On'],
    ['locale', 'g', 'text.name', 'En']])
})

test('runCommand reads the store\'s image through the runtime, saves the steps as one change set and reads the store again', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const refresh = vi.fn(async () => undefined)
  const store = { address, revision: 3, rows: [], values: [], refresh }
  const text = 'cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value "Start"'
  expect(await runCommand(text, store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe(`Command: ${text}`)
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([['cas.floating', 'appearance.opacity', 60, 1], ['cas.header.home', 'text.name', 'Start', 1]])
  // The stored name now titles the Home tab, so the next command can name it by Start.
  expect(await runCommand('Start reset setting text.name', store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(fake.changeSets()[1].reset).toEqual([{ capsule: 'cas.header.home', setting: 'text.name', scope: 'personal', person: PROFILE, revision: 1 }])
})

test('a refused command saves nothing and gives the reason and the choices', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  expect(await runCommand('"Home" set setting text.name value "Start"', store, 'en-GB', runtime)).toEqual({ refused: {
    reason: '3 capsules are titled "Home": name one by its id.', choices: ['cas.header.home', 'cas.navigation.home', 'cas.pages.home'] } })
  expect(await runCommand('cas.floating set setting appearance.opacity value loud', store, 'en-GB', runtime)).toEqual({ refused: {
    reason: 'The value must be a whole number from 0 to 100.', choices: [] } })
  expect(fake.changeSets()).toHaveLength(0)
  expect(store.refresh).not.toHaveBeenCalled()
})

test('a command whose first step is valid and whose second is refused saves nothing at all', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const text = 'cas.floating set setting appearance.opacity value 60 : cas.floating set setting appearance.opacity value loud'
  expect(await runCommand(text, store, 'en-GB', runtime)).toEqual({ refused: {
    reason: 'The value must be a whole number from 0 to 100.', choices: [] } })
  expect(fake.changeSets()).toEqual([])
  expect(fake.world.log).toHaveLength(0)
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([])
  expect(store.refresh).not.toHaveBeenCalled()
})
