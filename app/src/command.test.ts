// trace: BRN-0026 REQ-0047 ARC-0022 TST-0032
// trace: REQ-0029 TST-0013
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// @vitest-environment node
// Ticket 2785: saveCommand's one change set (src/store.ts), and runCommand (src/command.tsx) reading a command through the
// runtime module built from crates/capsule-runtime-wasm against the store's fake: a valid command saves the change set
// its steps describe; a refused one, from the runtime or the store, saves nothing.
// Goal 25c: a command naming effects saves them with its change set as requests awaiting approval, which settle once.
import { afterEach, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { loadEffectRequests, loadStoredValues, saveCommand, saveLasting, settleRequest, withStoredValues, type CommandStep, type StoredValue } from './store'
import { commandPreview, hiddenRefusal, requestedEffect, runCommand, storedRows, suggestions, usesOf, type CommandParse } from './command'
import { loadRuntime } from './runtime'
import { readImage } from './image'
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

test('a command naming effects saves its change set and its requests together, which wait for approval and settle once', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const notify = { effect: 'notify', ports: { to: 'owner', message: 'cas.command.saved' } }
  // An effect on its own saves an empty change set, which its request is tied to.
  expect(await runCommand('notify to owner message cas.command.saved', store, 'en-GB', runtime)).toEqual({ saved: true, asked: ['notify'] })
  const commands = () => fake.calls.filter(call => call.name === 'apply_command').map(call => [call.args!.profile, call.args!.requests])
  expect(commands()).toEqual([[PROFILE, JSON.stringify([notify])]])
  expect(fake.changeSets().map(c => [c.intent, c.set, c.reset]))
    .toEqual([['Command: notify to owner message cas.command.saved', [], []]])
  const [request] = await loadEffectRequests(address, 0, fake.fetch)
  expect(request).toMatchObject({ id: 1, revision: 4, ...notify, state: 'awaiting', ended_ms: 0, reason: '' })
  expect(request.expires_ms - request.made_ms).toBe(3600000)
  // With steps, the steps and the effect are saved as one.
  const text = 'cas.floating set setting appearance.opacity value 60 : notify to owner message cas.command.saved'
  expect(await runCommand(text, { ...store, revision: 4 }, 'en-GB', runtime)).toEqual({ saved: true, asked: ['notify'] })
  expect(fake.changeSets()).toHaveLength(2)
  expect((fake.changeSets()[1].set as { value: StoredValue }[]).map((e: { value: StoredValue }) => [e.value.capsule, e.value.setting, e.value.value]))
    .toEqual([['cas.floating', 'appearance.opacity', 60]])
  expect((await loadEffectRequests(address, 0, fake.fetch)).map(r => [r.id, r.revision, r.state])).toEqual([[1, 4, 'awaiting'], [2, 5, 'awaiting']])
  // Each settles once: denied, or approved; a failed one names why.
  await settleRequest(address, 1, 'refused', '', fake.fetch)
  await expect(settleRequest(address, 1, 'done', '', fake.fetch)).rejects.toThrow('Effect request 1 is already refused.')
  await expect(settleRequest(address, 2, 'failed', '', fake.fetch)).rejects.toThrow('names why it failed')
  await settleRequest(address, 2, 'done', '', fake.fetch)
  expect((await loadEffectRequests(address, 0, fake.fetch)).map(r => r.state)).toEqual(['refused', 'done'])
  // An approved request runs as the effect handlers take the catalogue's effect, its ports known.
  expect(requestedEffect(request)).toEqual({ step: 'command', action: 'notify', handler: 'notice', moves_money: false, needs_approval: false,
    compensation_of: null, ports: { to: { state: 'known', value: 'owner' }, message: { state: 'known', value: 'cas.command.saved' } } })
  // A command whose change set the store refuses keeps no request.
  fake.world.revision = 99
  await expect(saveCommand(address, 5, 'notify', [], [], fake.fetch, [notify])).rejects.toThrow(/expected world revision 5/)
  expect(fake.requests).toHaveLength(2)
})

test('an effect request reply that is malformed, or another profile\'s, is refused', async () => {
  const row = { id: 1, profile: PROFILE, revision: 4, effect: 'notify', ports: '{"to":"owner","message":"cas.command.saved"}', state: 'awaiting',
    made_ms: 1, expires_ms: 2, ended_ms: 0, reason: '' }
  const read = (rows: unknown) => loadEffectRequests(address, 0, fakeStore({ image: cas, reply: { effect_requests: { body: JSON.stringify(rows) } } }).fetch)
  expect(await read([row])).toHaveLength(1)
  // Goal 28e: a run's file save has no change set, so revision 0, and a file handle for its port.
  const file = { name: 'expenses.csv', type: 'text/csv', size: 3, hash: 'a'.repeat(64) }
  expect((await read([{ ...row, revision: 0, effect: 'save_file', ports: JSON.stringify({ file }) }]))[0]).toMatchObject({ revision: 0, ports: { file } })
  // REQ-0013: a run's outside call has no change set either, and keeps the run's port values: a list of headers, an absent
  // body as null, the secret by its handle. A command's request can't carry a list or a null.
  const call = { method: 'post', address: 'https://weather.example/today', headers: [{ name: 'accept', value: 'text/plain' }], body: null,
    secret: { secret: { capsule: 'weather.ask.key', revision: 1 } }, secret_header: 'x-api-key' }
  expect((await read([{ ...row, revision: 0, effect: 'call_web_with_secret', ports: JSON.stringify(call) }]))[0]).toMatchObject({ revision: 0, ports: call })
  for (const bad of [{ ...row, ports: '{"to":["owner"]}' }, { ...row, ports: '{"to":null}' }])
    await expect(read([bad])).rejects.toThrow('A store effect request is malformed.')
  const { reason: _, ...unreasoned } = row
  // Only a files-handler effect the store keeps as a request (one with a request lifetime) is a run's: any other request
  // at revision 0 would offer no rollback, so it is refused, as is open_file, which is never a request.
  for (const bad of [{ ...row, revision: 0 }, { ...row, revision: 0, effect: 'open_file', ports: '{}' },{ ...row, profile: 'someone' }, { ...row, state: 'approved' }, { ...row, ports: '{"to":3}' }, { ...row, ports: 'x' }, unreasoned,
    Object.values(row)])
    await expect(read([bad])).rejects.toThrow('A store effect request is malformed.')
  await expect(read({})).rejects.toThrow('not a list of requests')
})

test('runCommand reads the store\'s image through the runtime, saves the steps as one change set and reads the store again', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const refresh = vi.fn(async () => undefined)
  const store = { address, revision: 3, rows: [], values: [], refresh }
  // A name no other capsule in CAS is titled, so the next command can name the Home tab by it.
  const text = 'cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value "Dawn"'
  expect(await runCommand(text, store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe(`Command: ${text}`)
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([['cas.floating', 'appearance.opacity', 60, 1], ['cas.header.home', 'text.name', 'Dawn', 1]])
  // The stored name now titles the Home tab, so the next command can name it by Dawn.
  expect(await runCommand('Dawn reset setting text.name', store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(fake.changeSets()[1].reset).toEqual([{ capsule: 'cas.header.home', setting: 'text.name', scope: 'personal', person: PROFILE, revision: 1 }])
})

// Goal 25b: the shell last read the store at revision 3, with no values; since then the person named the Home tab Dawn on
// another device (revision 4).
test('Enter on a world that moved since the preview saves only when the command reads to the steps previewed', async () => {
  const fake = fakeStore({ image: cas, revision: 4, values: [stored('cas.header.home', 'text.name', 'personal', 'Dawn')] })
  vi.stubGlobal('fetch', fake.fetch)
  const refresh = vi.fn(async () => undefined)
  const store = { address, revision: 3, rows: [], values: [], refresh }
  const parse = await parser()
  // On the shell's values Dawn names no capsule, so nothing was previewed; on the latest it names Home.
  const text = 'Dawn set setting appearance.opacity value 60'
  expect(parse(text)).not.toHaveProperty('steps')
  expect(await runCommand(text, store, 'en-GB', runtime, undefined, null)).toEqual({ changed: true })
  expect(fake.changeSets()).toEqual([])
  expect(refresh).toHaveBeenCalledTimes(1)
  // A command that reads to the steps previewed saves on the latest world.
  const same = 'cas.floating set setting appearance.opacity value 60', seen = parse(same)
  if (!seen || !('steps' in seen)) throw Error(`refused ${JSON.stringify(seen)}`)
  expect(await runCommand(same, store, 'en-GB', runtime, undefined, seen.steps)).toEqual({ saved: true })
  expect(fake.changeSets()).toHaveLength(1)
  // Once the shell has read the latest world, Enter saves what it previews there.
  const values = await loadStoredValues(address, fake.fetch)
  const latest = { ...store, revision: fake.world.revision, values }, now = (await parser(values))(text)
  if (!now || !('steps' in now)) throw Error(`refused ${JSON.stringify(now)}`)
  expect(await runCommand(text, latest, 'en-GB', runtime, undefined, now.steps)).toEqual({ saved: true })
  expect(own(await loadStoredValues(address, fake.fetch))).toContainEqual(['cas.header.home', 'appearance.opacity', 60, 1])
})

// Issue 746: opening the bottom bar keeps its counts as one change set, and the store emits its image later, so the image
// row lags the world. A command saved at the image's revision was refused with R_WORLD_REVISION.
test('a command straight after the bar keeps a value saves, though the image lags and though the value lands mid-command', async () => {
  const fake = fakeStore({ image: cas, revision: 7, imageRevision: 7, values: [] }), ann = { ...address, profile: 'ann' }
  const opened = (base: number, value: number) => saveLasting(ann, base, [{ variable: 'cas.machines.bar_count.opened_world',
    lifetime: 'world', value, replaces_revision: value === 1 ? null : value - 1 }], 'Keep cas.machines.bar_count.opened_world', fake.fetch)
  await opened(7, 1)
  // The bar's change set lands between the command's read and its save the first time it is sent.
  let landing = true
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { name, args } = fake.named({ body: JSON.parse(String(init?.body)) })
    if (landing && name === 'apply_change_set' && String(args?.change_set).includes('"Command: ')) {
      landing = false
      await opened(fake.world.revision, 2)
    }
    return fake.fetch(input, init)
  })
  const store = { address: ann, revision: 8, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  expect(await runCommand('cas.floating set setting appearance.opacity value 60', store, 'en-GB', runtime)).toEqual({ saved: true })
  // Refused once at the revision it read, then made again over the bar's value and saved.
  expect(fake.changeSets().filter(change => String(change.intent).startsWith('Command: '))).toHaveLength(2)
  expect(await runCommand('cas.floating set setting appearance.opacity value 50', { ...store, revision: 10 }, 'en-GB', runtime)).toEqual({ saved: true })
  expect(fake.world.lasting.map(r => [r.variable, r.value])).toEqual([['cas.machines.bar_count.opened_world', 2]])
  expect(own(await loadStoredValues(ann, fake.fetch))).toEqual([['cas.floating', 'appearance.opacity', 50, 2]])
})

test('a refused command saves nothing and gives the reason and the choices', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  expect(await runCommand('"Home" set setting text.name value "Start"', store, 'en-GB', runtime)).toEqual({ refused: {
    // Issue #659 titled the Home page "Your apps"; the third capsule titled Home is the pair example's.
    reason: '3 capsules are titled "Home": name one by its id.', choices: ['cas.header.home', 'cas.navigation.home', 'pair.jot.home'] } })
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

// Hide's lifecycle refusals hold for a command (src/shown.ts hideRefusal): a command can't hide a protected capsule, or one
// whose lifecycle.removable resolves false, and saves nothing; it can once the person's own removable is true, and a
// capsule already hidden isn't hidden anew. Such a command previews nothing.
test("a command can't hide what Hide can't: a protected or unremovable capsule is refused with Hide's reason", async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  expect(await runCommand('cas.pages.map.tree set setting placement.shown value false', store, 'en-GB', runtime)).toEqual({ refused: {
    reason: 'cas.pages.map.tree: Protected', choices: [] } })
  expect(await runCommand('cas.floating set setting appearance.opacity value 60 : cas.pages.showcase.unremovable set setting placement.shown value false',
    store, 'en-GB', runtime)).toEqual({ refused: { reason: "cas.pages.showcase.unremovable: This capsule can't be removed", choices: [] } })
  expect(fake.changeSets()).toEqual([])
  expect(store.refresh).not.toHaveBeenCalled()
  const compiled = await readImage(structuredClone(cas))
  expect(hiddenRefusal(compiled, [], [{ capsule: 'cas.pages.map.tree', action: 'set', setting: 'placement.shown', value: false }], PROFILE))
    .toBe('cas.pages.map.tree: cas.setting.protected')
  // The person's own removable, set in the same command, lets it hide, as it lets Hide.
  expect(await runCommand('cas.pages.showcase.unremovable set setting lifecycle.removable value true : set setting placement.shown value false',
    store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([['cas.pages.showcase.unremovable', 'lifecycle.removable', true, 1],
    ['cas.pages.showcase.unremovable', 'placement.shown', false, 1]])
})

test("Hide's refusal reads the image as the shell draws it, so a malformed protection still guards", async () => {
  // The map tree's own lifecycle.protected made a string: fittedImage gives a guarding setting its guarding value, so the
  // drawn tree is protected and a command hiding it is refused with Hide's reason.
  const compiled = await readImage(structuredClone(cas))
  const layers = (compiled.capsules['cas.pages.map.tree'].settings as Record<string, { layers: Record<string, { value?: unknown }> }>)[
    'lifecycle.protected'].layers
  layers.own.value = 'yes'
  const hide = [{ capsule: 'cas.pages.map.tree', action: 'set' as const, setting: 'placement.shown', value: false }]
  expect(hiddenRefusal(compiled, [], hide, PROFILE)).toBe('cas.pages.map.tree: cas.setting.protected')
})

test('a protected capsule hidden by a value saved before its protection can be set again and brought back', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.pages.map.tree', 'placement.shown', 'personal', false)] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  expect(await runCommand('cas.pages.map.tree set setting placement.shown value false', store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(await runCommand('cas.pages.map.tree reset setting placement.shown', store, 'en-GB', runtime)).toEqual({ saved: true })
  expect(own(await loadStoredValues(address, fake.fetch))).toEqual([])
})

// Goal 5 (REQ-0048): the command bar's suggestions and live preview, read through the same runtime module.
const parser = async (values: readonly StoredValue[] = []): Promise<CommandParse> => {
  const session = (await runtime()).open(cas, 'en-GB'), rows = storedRows(values, PROFILE, 'en-GB')
  return text => session.command(text, rows)
}

test('suggestions are the parser\'s choices for the token being typed, kept by its start, case-insensitively', async () => {
  const parse = await parser()
  // A partial title (BRN-0135: capsules are offered by the title the shell shows; an id still names one when typed), a
  // partial action typed in capitals, and the next token after a space.
  expect(suggestions('"Floating note o', parse)).toEqual({ items: ['"Floating note opacity"'], from: 0 })
  expect(suggestions('"Floating n', parse).items[0]).toBe('"Floating note"')
  expect(suggestions('cas.flo', parse)).toEqual({ items: [], from: 0 })
  expect(suggestions('cas.floating S', parse)).toEqual({ items: ['set', 'show'], from: 13 })
  expect(suggestions('cas.floating ', parse)).toEqual({ items: ['focus', 'hide', 'move', 'rename', 'reset', 'set', 'show'], from: 13 })
  expect(suggestions('cas.floating set ', parse).items).toEqual(['setting'])
  // A partial setting id: only the capsule's settings at policy on that start with it.
  const settings = suggestions('cas.floating set setting appearance.', parse).items
  expect(settings).toContain('appearance.opacity')
  expect(settings.every(id => id.startsWith('appearance.'))).toBe(true)
  expect(suggestions('cas.floating set setting appearance.opa', parse)).toEqual({ items: ['appearance.opacity'], from: 25 })
  // Values: a bool's true and false, a choice's values, and nothing for a number.
  expect(suggestions('cas.floating set setting behaviour.foldable value ', parse).items).toEqual(['false', 'true'])
  expect(suggestions('cas.floating set setting behaviour.foldable value T', parse).items).toEqual(['true'])
  const display = suggestions('cas.floating set setting placement.display value com', parse).items
  expect(display).toContain('compact')
  for (const value of display) expect('steps' in parse(`cas.floating set setting placement.display value ${value}`)!).toBe(true)
  expect(suggestions('cas.floating set setting appearance.opacity value ', parse).items).toEqual([])
  // After a ":", the previous capsule's actions, then any capsule.
  const next = suggestions('cas.floating set setting text.name value x : ', parse).items
  expect(next.slice(0, 7)).toEqual(['focus', 'hide', 'move', 'rename', 'reset', 'set', 'show'])
  expect(next).toContain('cas.header.home')
  // Nothing for empty text, a refusal earlier in the text, a finished command, or a token running on from a quote.
  for (const text of ['', '   ', 'cas.floating fly ', 'cas.nothing ', 'cas.floating set setting text.name value x ', '"Home"x'])
    expect(suggestions(text, parse).items, text).toEqual([])
  // Without a runtime session nothing is suggested.
  expect(suggestions('cas.flo', undefined).items).toEqual([])
})

// BRN-0139 (issue 734): command-bar ranking follows use.
test('suggestions come most used first, ties in the parser\'s order, and malformed counts rank nothing', async () => {
  const parse = await parser()
  expect(suggestions('cas.floating ', parse, undefined, new Map([['set', 3]])))
    .toEqual({ items: ['set', 'focus', 'hide', 'move', 'rename', 'reset', 'show'], from: 13 })
  expect(suggestions('cas.floating ', parse, undefined, new Map([['set', 2], ['reset', 2]])).items)
    .toEqual(['reset', 'set', 'focus', 'hide', 'move', 'rename', 'show'])
  const display = suggestions('cas.floating set setting placement.display value ', parse).items, last = display.at(-1)!
  expect(display.length).toBeGreaterThan(2)
  expect(suggestions('cas.floating set setting placement.display value ', parse, undefined, new Map([[last, 1]])).items)
    .toEqual([last, ...display.slice(0, -1)])
  expect(usesOf([{ choice: 'set', uses: 2 }, { choice: 'reset', uses: 0 }, { choice: 3, uses: 1 }, 'set', { choice: 'x', uses: 1.5 }]))
    .toEqual(new Map([['set', 2]]))
  expect(usesOf({ set: 2 }).size).toBe(0)
})

test('a saved command counts each suggestion it used, typed or accepted, in its own change set; a refused one counts nothing', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  // CAS's profiles are Tokens (scripts/dev_store.py), which the store keeps state for.
  const owner = { ...address, profile: 'owner' }, line = 'cas.bar.bottom.command'
  const store = { address: owner, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const uses = (...entries: [string, number][]) => entries.map(([choice, count]) => ({ choice, uses: count }))
  expect(await runCommand('cas.floating set setting behaviour.foldable value true', store, 'en-GB', runtime, undefined, undefined, line))
    .toEqual({ saved: true })
  expect(fake.changeSets()[0].state).toEqual([{ capsule: line, field: 'suggestion_uses', profile: 'owner', replaces_revision: null,
    value: uses(['set', 1], ['setting', 1], ['behaviour.foldable', 1], ['value', 1], ['true', 1]) }])
  // The next command adds to the row the store holds now; a choice used for the first time goes before the others with one use.
  expect(await runCommand('cas.floating set setting behaviour.foldable value false', { ...store, revision: 4 }, 'en-GB', runtime,
    undefined, undefined, line)).toEqual({ saved: true })
  expect(fake.changeSets()[1].state).toEqual([{ capsule: line, field: 'suggestion_uses', profile: 'owner', replaces_revision: 1,
    value: uses(['set', 2], ['setting', 2], ['behaviour.foldable', 2], ['value', 2], ['false', 1], ['true', 1]) }])
  // A refused command saves nothing, so counts nothing; a line that isn't the command capsule counts nothing.
  expect(await runCommand('cas.floating rename', { ...store, revision: 5 }, 'en-GB', runtime, undefined, undefined, line)).toHaveProperty('refused')
  expect(fake.changeSets()).toHaveLength(2)
  expect(await runCommand('cas.floating set setting behaviour.foldable value true', { ...store, revision: 5 }, 'en-GB', runtime,
    undefined, undefined, 'cas.floating')).toEqual({ saved: true })
  expect(fake.changeSets()[2].state).toEqual([])
  // A profile the store keeps no state for (not a Token) still saves its command, counting nothing.
  expect(await runCommand('cas.floating set setting behaviour.foldable value false', { ...store, address, revision: 6 }, 'en-GB', runtime,
    undefined, undefined, line)).toEqual({ saved: true })
  expect(fake.changeSets()[3].state).toEqual([])
})

test('the preview is withStoredValues with the values saving the same steps leaves, and nothing when saving would be refused', async () => {
  const compiled = await readImage(structuredClone(cas))
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.floating', 'placement.order', 'personal', 7, { revision: 2 }),
    stored('cas.header.home', 'text.name', 'personal', 'Begin')] })
  const before = await loadStoredValues(address, fake.fetch), parse = await parser(before)
  const text = 'cas.floating set setting appearance.opacity value 60 : reset setting placement.order : cas.header.home set setting text.name value "Start"'
  const reply = parse(text)!
  if (!('steps' in reply)) throw Error(`refused: ${JSON.stringify(reply)}`)
  const preview = commandPreview(compiled, before, reply.steps as CommandStep[], PROFILE)
  expect(preview).toBeDefined()
  expect(preview).not.toEqual(withStoredValues(compiled, before, PROFILE).image)
  await saveCommand(address, 3, text, reply.steps as CommandStep[], before, fake.fetch)
  expect(preview).toEqual(withStoredValues(compiled, await loadStoredValues(address, fake.fetch), PROFILE).image)
  // A later step on a setting wins, as the save's does.
  const twice = parse('cas.floating set setting appearance.opacity value 20 : set setting appearance.opacity value 70')!
  if (!('steps' in twice)) throw Error('refused')
  expect(commandPreview(compiled, before, twice.steps as CommandStep[], PROFILE)).toEqual(commandPreview(compiled, before,
    [{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 70 }], PROFILE))
  // A reset of a value the profile doesn't hold is refused before anything is sent, so it previews nothing.
  expect(commandPreview(compiled, before, [{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 },
    { capsule: 'cas.floating', action: 'reset', setting: 'text.name' }], PROFILE)).toBeUndefined()
  expect(fake.changeSets()).toHaveLength(1)
})

test('a set and a reset of one setting, in each order, held and not held: the parser takes what the save takes, and the preview is what it saves', async () => {
  const compiled = await readImage(structuredClone(cas))
  for (const held of [true, false]) for (const order of ['set first', 'reset first']) {
    const fake = fakeStore({ image: cas, revision: 3, values: held ? [stored('cas.floating', 'appearance.opacity', 'personal', 30, { revision: 2 })] : [] })
    const before = await loadStoredValues(address, fake.fetch), parse = await parser(before)
    const set = 'set setting appearance.opacity value 60', reset = 'reset setting appearance.opacity'
    const text = `cas.floating ${order === 'set first' ? `${set} : ${reset}` : `${reset} : ${set}`}`
    const reply = parse(text)!, label = `${held ? 'held' : 'not held'}, ${order}`
    if (!held) {
      // An unheld reset is refused at its setting, so nothing previews, and the save refuses the same steps.
      expect(reply, label).toMatchObject({ refused: { at: order === 'set first' ? 9 : 3,
        reason: 'You have no value of your own of appearance.opacity on cas.floating to reset.' } })
      const steps = [{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 },
        { capsule: 'cas.floating', action: 'reset', setting: 'appearance.opacity' }]
      for (const both of [steps, [...steps].reverse()]) {
        expect(commandPreview(compiled, before, both, PROFILE), label).toBeUndefined()
        await expect(saveCommand(address, 3, text, both, before, fake.fetch), label).rejects.toThrow(/no value of your own/)
      }
      expect(fake.changeSets(), label).toEqual([])
      continue
    }
    if (!('steps' in reply)) throw Error(`${label}: refused ${JSON.stringify(reply)}`)
    const preview = commandPreview(compiled, before, reply.steps as CommandStep[], PROFILE)
    await saveCommand(address, 3, text, reply.steps as CommandStep[], before, fake.fetch)
    expect(fake.changeSets(), label).toHaveLength(1)
    expect(preview, label).toEqual(withStoredValues(compiled, await loadStoredValues(address, fake.fetch), PROFILE).image)
  }
})

test('a valid step chained before a set the store would refuse, or an unheld reset, is refused whole and previews nothing', async () => {
  const parse = await parser()
  expect(parse('cas.floating set setting appearance.opacity value 60 : set setting lifecycle.protected value true')).toEqual({ refused: {
    at: 9, reason: 'lifecycle.protected takes no value of your own (only system values), so a command can\'t set it.',
    choices: suggestions('cas.floating set setting ', parse).items }, on: { capsule: 'cas.floating', title: 'Floating note' } })
  expect(parse('cas.floating set setting appearance.opacity value 60 : reset setting placement.order')).toEqual({ refused: {
    at: 9, reason: 'You have no value of your own of placement.order on cas.floating to reset.', choices: [] },
    on: { capsule: 'cas.floating', title: 'Floating note' } })
  // Neither is suggested.
  expect(suggestions('cas.floating set setting lifecycle.', parse).items).not.toContain('lifecycle.protected')
  expect(suggestions('cas.floating reset setting ', parse).items).toEqual([])
})
