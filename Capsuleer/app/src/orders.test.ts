// trace: BRN-0135 REQ-0047 REQ-0048 ARC-0022
// @vitest-environment node
// BRN-0135 (core 24): a command's orders read by the runtime module built from crates/capsule-runtime-wasm, resolved into
// the menus' writes (src/orders.ts) and saved through the store's fake as one change set; what the menus refuse, a
// command refuses, and saves nothing.
import { afterEach, expect, test, vi } from 'vitest'
import cas from '../cas-image.json'
import { type StoredValue } from './store'
import { commandPreview, runCommand, suggestions, type CommandParse } from './command'
import { resolveOrders, type ParsedStep } from './orders'
import { loadRuntime } from './runtime'
import { numberSetting, readImage, setting } from './image'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'

const address = { store: STORE, db: DB, profile: PROFILE }
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const runtime = async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  return loadRuntime(await readFile(modulePath))
}
afterEach(() => { vi.unstubAllGlobals() })
const compiled = await readImage(structuredClone(cas))
const parsed = async (text: string, values: StoredValue[] = []) => {
  const session = (await runtime()).open(cas, 'en-GB')
  try {
    const reply = session.command(text, values.map(v => [v.scope, v.capsule, v.setting, v.value]))
    if (!('steps' in reply)) throw Error(reply.refused.reason)
    return reply.steps as ParsedStep[]
  } finally { session.close() }
}
// The Tea page's main host in its compiled order: The pot, Time left, Steep, While you wait.
const TEA = ['cas.pages.tea.pot', 'cas.pages.tea.countdown', 'cas.pages.tea.desk', 'cas.pages.tea.breath']
const teaOrder = (image: typeof compiled) => [...TEA].sort((a, b) =>
  numberSetting(image.capsules[a], 'placement.order', 0) - numberSetting(image.capsules[b], 'placement.order', 0))

test('a chain of orders by title is one change set of the writes Move, Rename and Hide make', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.pages.tea.countdown', 'text.name', 'personal', 'Clock', { revision: 2 })] })
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const text = '"Clock" move after "While you wait" : rename to "Countdown" : "The pot" hide : "Steep for a minute" press : "The pot" focus'
  vi.stubGlobal('fetch', fake.fetch)
  const outcome = await runCommand(text, store, 'en-GB', runtime)
  expect(outcome).toEqual({ saved: true, after: [{ action: 'press', capsule: 'cas.pages.tea.steep' }, { action: 'focus', capsule: 'cas.pages.tea.pot' }] })
  const changes = fake.changeSets()
  expect(changes).toHaveLength(1)
  const set = (changes[0].set as { replaces_revision: number | null; value: StoredValue }[]).map(s => [s.value.capsule, s.value.setting, s.value.value, s.replaces_revision])
  // Time left goes last and the host is numbered 0, 1, 2 ... as Earlier and Later number it.
  expect(set).toEqual([
    ['cas.pages.tea.pot', 'placement.order', 0, null], ['cas.pages.tea.desk', 'placement.order', 1, null], ['cas.pages.tea.breath', 'placement.order', 2, null],
    ['cas.pages.tea.countdown', 'placement.order', 3, null], ['cas.pages.tea.countdown', 'text.name', 'Countdown', 2],
    ['cas.pages.tea.pot', 'placement.shown', false, null]])
  expect(String(changes[0].intent)).toBe(`Command: ${text}`)
})

test('the preview draws the orders as saving them would, and each word deleted takes its effect away', async () => {
  const preview = async (text: string) => {
    const resolved = resolveOrders(compiled, [], PROFILE, await parsed(text), 'en-GB')
    return resolved.steps.length ? commandPreview(compiled, [], resolved.steps, PROFILE)! : compiled
  }
  const full = await preview('"Steep" move before "The pot" : rename to "Brewing" : "While you wait" hide')
  expect(teaOrder(full)).toEqual(['cas.pages.tea.desk', 'cas.pages.tea.pot', 'cas.pages.tea.countdown', 'cas.pages.tea.breath'])
  expect(setting(full.capsules['cas.pages.tea.desk'], 'text.name')).toBe('Brewing')
  expect(setting(full.capsules['cas.pages.tea.breath'], 'placement.shown')).toBe(false)
  const fewer = await preview('"Steep" move before "The pot" : rename to "Brewing"')
  expect(setting(fewer.capsules['cas.pages.tea.breath'], 'placement.shown')).not.toBe(false)
  expect(teaOrder(fewer)[0]).toBe('cas.pages.tea.desk')
  expect(teaOrder(await preview('"Steep" focus'))).toEqual(TEA)
  expect(resolveOrders(compiled, [], PROFILE, await parsed('"Steep" focus'), 'en-GB'))
    .toEqual({ steps: [], after: [{ action: 'focus', capsule: 'cas.pages.tea.desk' }] })
  // A title two capsules share names neither: Time left is offered by its id.
  await expect(parsed('"Time left" focus')).rejects.toThrow('2 capsules are titled "Time left": name one by its id.')
})

test('a command can\'t do what the menus can\'t: a protected capsule stays, a host that won\'t take it refuses, and nothing saves', async () => {
  // A global override pins The pot's name, as it pins it against Rename.
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.pages.tea.pot', 'text.name', 'override', 'Teapot', { enabled: true })] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const hide = await runCommand('cas.header.map hide', store, 'en-GB', runtime)
  expect(hide).toEqual({ refused: { reason: 'cas.header.map: Protected', choices: [] } })
  // A button holds nothing, so nothing can go into it.
  const into = await runCommand('"While you wait" move into "Steep for a minute"', store, 'en-GB', runtime)
  expect(into).toEqual({ refused: { reason: 'While you wait can\'t go into Steep for a minute.', choices: [] } })
  const rename = await runCommand('Teapot rename to "Kettle"', store, 'en-GB', runtime)
  expect(rename).toEqual({ refused: { reason: 'Teapot: Pinned by a global override', choices: [] } })
  expect(fake.changeSets()).toHaveLength(0)
})

test('a press can\'t reach a button the shell doesn\'t draw, as a click can\'t: hidden, or inside a hidden capsule', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [stored('cas.pages.tea.desk', 'placement.shown', 'personal', false, { revision: 2 })] })
  vi.stubGlobal('fetch', fake.fetch)
  const store = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const inside = await runCommand('"Steep for a minute" press', store, 'en-GB', runtime)
  expect(inside).toEqual({ refused: { reason: 'Steep for a minute: It lives in Steep, which is hidden, so the shell doesn\'t draw it.', choices: [] } })
  // The press runs once the change set is saved, so a hide anywhere in the command counts.
  vi.stubGlobal('fetch', fakeStore({ image: cas, revision: 3, values: [] }).fetch)
  const hidden = await runCommand('"Steep for a minute" press : hide', store, 'en-GB', runtime)
  expect(hidden).toEqual({ refused: { reason: 'Steep for a minute: It is hidden, so the shell doesn\'t draw it. Restore it first.', choices: [] } })
  expect(fake.changeSets()).toHaveLength(0)
})

test('focus and press alone save no change set and say Done', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', fake.fetch)
  const outcome = await runCommand('"Steep for a minute" press : "The pot" focus', { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }, 'en-GB', runtime)
  expect(outcome).toEqual({ saved: true, nothing: true, after: [{ action: 'press', capsule: 'cas.pages.tea.steep' },
    { action: 'focus', capsule: 'cas.pages.tea.pot' }] })
  expect(fake.changeSets()).toHaveLength(0)
})

test('capsules are suggested by title, and a quoted title is matched as it is typed', async () => {
  const session = (await runtime()).open(cas, 'en-GB')
  try {
    const parse: CommandParse = (text, focus) => session.command(text, [], focus)
    expect(suggestions('"While y', parse).items).toEqual(['"While you wait"'])
    expect(suggestions('While y', parse).items).toEqual([])
    expect(suggestions('"while', parse)).toEqual({ items: ['"While you wait"'], from: 0 })
    expect(suggestions('"While you wait" mo', parse).items).toEqual(['move'])
    expect(suggestions('"While you wait" move ', parse).items).toEqual(['after', 'before', 'into', 'next_to'])
    expect(suggestions('"While you wait" move after "The p', parse).items).toEqual(['"The pot"'])
    // A shared title leaves its capsules by id.
    expect(suggestions('cas.pages.tea.c', parse).items).toEqual(['cas.pages.tea.countdown'])
  } finally { session.close() }
})
