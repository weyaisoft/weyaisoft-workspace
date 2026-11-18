// trace: BRN-0026 REQ-0047 REQ-0048 ARC-0022 TST-0033
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// Goal 5 (REQ-0048): the command line (src/command.tsx) in the frame's keeping, reading its text through the runtime module
// built from crates/capsule-runtime-wasm against the store's fake. Suggestions show under the field as an ARIA combobox:
// the arrows move the active option, Tab or a click accepts it, and Escape closes the list before it clears the text.
// Text that reads to steps is the frame's preview and the status says so; incomplete text previews nothing; nothing is
// saved before Enter, and Enter saves one change set, after which nothing is previewed.
// Goal 25c: a command naming an effect says Enter asks for approval; once saved its request is listed with Approve and
// Deny, still there when the app starts again; Approve runs it through the effect handlers, and Deny offers a rollback.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useContext } from 'react'
import type { DialogAsk } from './dialog-ask'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import cas from './fixtures/cas-unlocked'
import { CommandLine, CommandLineContext, useCommandLines, type CommandLines } from './command'
import type { FoldStore } from './fold'
import { readImage, type AppImage } from './image'
import type { RendererView } from './renderers'
import { SettingEditContext } from './setting-field'
import { loadPersonState, loadStoredValues } from './store'
import { DB, PROFILE, STORE, fakeStore, stored } from './fixtures/store'

// A drawn capsule's capability list in CAS (core 24, BRN-0135): set and reset, and the orders it takes.
const ACTIONS = ['focus', 'hide', 'move', 'rename', 'reset', 'set', 'show']

const LINE = 'cas.bar.bottom.command', address = { store: STORE, db: DB, profile: PROFILE }
const modulePath = '../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm'
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => { if (!Object.hasOwn(words, key)) throw Error(`no text ${key}`); return words[key].text }
let module: Uint8Array, compiled: AppImage
beforeAll(async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string) => Promise<Uint8Array> }>('node:fs/promises')
  module = await readFile(modulePath)
  compiled = await readImage(structuredClone(cas))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const view = { title: word('cas.bar.bottom.command.title'), inputs: {}, hosts: {}, form: 'full', readSetting: () => undefined, word, ports: [],
  part: (name: string) => ({ 'data-part': name, 'data-part-of': LINE }) } as unknown as RendererView
let lines: CommandLines
function Frame({ store, hand, world, press }: { store: FoldStore; hand?: CommandLines['hand']; world?: RendererView['world'];
  press?: CommandLines['press'] }) {
  lines = useCommandLines(compiled, store, 'en-GB', hand, press)
  const edits = useContext(SettingEditContext)
  return <SettingEditContext.Provider value={{ ...edits, store }}><CommandLineContext.Provider value={lines}>
    <section data-capsule-id="cas.floating"><button type="button">Floating</button></section>
    <section data-capsule-id="cas.header.home"><button type="button">Home</button></section>
    <section data-capsule-id={LINE}><CommandLine view={world ? { ...view, world } as RendererView : view} locale="en-GB" /></section>
  </CommandLineContext.Provider></SettingEditContext.Provider>
}
// The line against the store's fake, the runtime module served where the field fetches it, once it can read text.
// Given a fake, the app opens again on that store as it is now: its revision, values and the profile's person state.
// who is the store address, whose profile may be a Token, as CAS's are, so the store keeps its state.
async function line(again?: ReturnType<typeof fakeStore>, who = address, props: Partial<Parameters<typeof Frame>[0]> = {}) {
  const fake = again ?? fakeStore({ image: cas, revision: 3, values: [stored('cas.floating', 'placement.order', 'personal', 7, { revision: 2 })] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const values = await loadStoredValues(who, fake.fetch)
  const store: FoldStore = { address: who, revision: fake.world.revision, rows: await loadPersonState(who, fake.fetch), values,
    refresh: vi.fn(async () => undefined) }
  render(<Frame store={store} {...props} />)
  const input = screen.getByRole('combobox')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  // The frame opens no runtime session until the person starts typing.
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(lines.parse).toBeUndefined()
  type(' '); type('')
  await waitFor(() => expect(lines.parse).toBeDefined())
  const key = (name: string) => fireEvent.keyDown(input, { key: name })
  const list = () => document.getElementById(input.getAttribute('aria-controls')!)!
  const options = () => within(list()).queryAllByRole('option', { hidden: true }).map(option => option.textContent)
  return { fake, input, type, key, list, options }
}

test('suggestions show under the field as a combobox; the arrows move the active option and Tab or a click accepts it', async () => {
  const { fake, input, type, key, list, options } = await line()
  expect(input).toHaveAttribute('aria-expanded', 'false')
  expect(list()).toHaveAttribute('role', 'listbox')
  expect(list()).not.toBeVisible()
  // A partial setting id offers the capsule's settings that start with it; none is active yet.
  type('cas.floating set setting behaviour.folda')
  expect(input).toHaveAttribute('aria-expanded', 'true')
  expect(list()).toBeVisible()
  expect(options()).toEqual(['behaviour.foldable'])
  expect(input).not.toHaveAttribute('aria-activedescendant')
  key('ArrowDown')
  const [option] = within(list()).getAllByRole('option')
  expect(option).toHaveAttribute('aria-selected', 'true')
  expect(input).toHaveAttribute('aria-activedescendant', option.id)
  // Tab accepts it in place of the partial token, adds a space, and takes the key from the keymap.
  expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(false)
  expect(input).toHaveValue('cas.floating set setting behaviour.foldable ')
  expect(options()).toEqual(['value'])
  type('cas.floating set setting behaviour.foldable value ')
  expect(options()).toEqual(['false', 'true'])
  // ArrowUp from none is the last option, and the arrows wrap.
  key('ArrowUp')
  expect(within(list()).getByRole('option', { name: 'true' })).toHaveAttribute('aria-selected', 'true')
  key('ArrowDown')
  expect(within(list()).getByRole('option', { name: 'false' })).toHaveAttribute('aria-selected', 'true')
  // A click accepts an option too; a finished command suggests nothing more.
  fireEvent.click(within(list()).getByRole('option', { name: 'true' }))
  expect(input).toHaveValue('cas.floating set setting behaviour.foldable value true ')
  expect(input).toHaveAttribute('aria-expanded', 'false')
  // Tab with no active option is the keymap's, and accepts nothing.
  type('cas.floating ')
  expect(options()).toEqual(ACTIONS)
  expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true)
  expect(input).toHaveValue('cas.floating ')
  expect(fake.changeSets()).toEqual([])
})

// BRN-0139 (issue 734): a suggestion used in saved commands ranks first, and still does once the app opens again.
test('a suggestion used in saved commands ranks first once the app opens again on the store', async () => {
  const owner = { ...address, profile: 'owner' }, first = await line(undefined, owner)
  first.type('cas.floating ')
  expect(first.options()).toEqual(ACTIONS)
  first.type('cas.floating set setting behaviour.foldable value true')
  fireEvent.keyDown(first.input, { key: 'Enter' })
  expect(await screen.findByText(word('cas.command.saved'))).toBeInTheDocument()
  cleanup()
  const again = await line(first.fake, owner)
  again.type('cas.floating ')
  expect(again.options()).toEqual(['set', ...ACTIONS.filter(a => a !== 'set')])
})

test('Escape closes the suggestions first, then clears the text, and the arrows open them again', async () => {
  const { fake, input, type, key, list } = await line()
  type('cas.floating ')
  expect(list()).toBeVisible()
  key('Escape')
  expect(list()).not.toBeVisible()
  expect(input).toHaveAttribute('aria-expanded', 'false')
  expect(input).toHaveValue('cas.floating ')
  key('ArrowDown')
  expect(list()).toBeVisible()
  expect(within(list()).getByRole('option', { name: 'focus' })).toHaveAttribute('aria-selected', 'true')
  key('Escape')
  key('Escape')
  expect(input).toHaveValue('')
  expect(list()).not.toBeVisible()
  expect(fake.changeSets()).toEqual([])
})

test('text that reads to steps is previewed and said to be; incomplete text previews only its finished steps; Enter alone saves', async () => {
  const { fake, input, type, key } = await line()
  const status = () => screen.queryByRole('status')
  type('cas.floating set setting appearance.opacity value')
  expect(lines.preview).toBeUndefined()
  expect(status()).toBeNull()
  type('cas.floating set setting appearance.opacity value 60 : reset setting placement.order')
  expect(lines.preview).toEqual([{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 },
    { capsule: 'cas.floating', action: 'reset', setting: 'placement.order' }])
  expect(status()).toHaveTextContent(word('cas.command.preview'))
  expect(input.getAttribute('aria-describedby')!.split(' ')).toContain(status()!.id)
  // A keystroke that keeps the same steps keeps the same preview, so the shell isn't drawn anew.
  const shown = lines.preview
  type('cas.floating set setting appearance.opacity value 60 : reset setting placement.order ')
  expect(lines.preview).toBe(shown)
  // Refused text previews nothing either.
  type('cas.floating set setting appearance.opacity value 600')
  expect(lines.preview).toBeUndefined()
  expect(status()).toBeNull()
  // Text the save would refuse (a valid step, then a reset of a value the person doesn't hold, or a set of a setting with
  // no value of their own) is refused whole by the parser; BRN-0135: the step before the ":" still previews, as it does
  // while the next step is typed, and the status says only the steps so far show.
  for (const text of ['cas.floating set setting appearance.opacity value 60 : reset setting text.name',
    'cas.floating set setting appearance.opacity value 60 : set setting lifecycle.protected value true']) {
    type(text)
    expect(lines.parse!(text)).toMatchObject({ refused: { at: 9 } })
    expect(lines.preview).toEqual([{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 }])
    expect(status()).toHaveTextContent(word('cas.command.sofar'))
  }
  // And so does a hide Hide would refuse: the parser reads it, but the map tree is protected, so the status never says Preview.
  type('cas.pages.map.tree set setting placement.shown value false')
  expect(lines.parse!('cas.pages.map.tree set setting placement.shown value false')).toHaveProperty('steps')
  expect(lines.preview).toBeUndefined()
  expect(status()).toBeNull()
  expect(fake.changeSets()).toEqual([])
  // Escape clears the text and the preview.
  type('cas.floating set setting appearance.opacity value 60')
  expect(lines.preview).toHaveLength(1)
  key('Escape')
  expect(input).toHaveValue('')
  expect(lines.preview).toBeUndefined()
  expect(fake.changeSets()).toEqual([])
  // Enter saves one change set, and the preview gives way to the saved world.
  type('cas.floating set setting appearance.opacity value 60')
  await act(async () => { key('Enter') })
  await waitFor(() => expect(status()).toHaveTextContent(word('cas.command.saved')))
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe('Command: cas.floating set setting appearance.opacity value 60')
  expect(input).toHaveValue('')
  expect(lines.preview).toBeUndefined()
})

test('editing the text clears an earlier refusal, so a preview never shows beside an old Not saved', async () => {
  const { fake, input, type, key } = await line()
  type('cas.floating fly value x')
  await act(async () => { key('Enter') })
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('cas.floating has no action fly.'))
  expect(input).toHaveAttribute('aria-invalid', 'true')
  type('cas.floating set setting appearance.opacity value 60')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(input).not.toHaveAttribute('aria-invalid')
  expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.preview'))
  expect(input.getAttribute('aria-describedby')!.split(' ')).toContain(screen.getByRole('status').id)
  // Accepting a suggestion is an edit too.
  type('cas.floating ')
  await act(async () => { key('Enter') })
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('the next expected token is an action of cas.floating'))
  key('ArrowDown')
  expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(false)
  expect(input).toHaveValue('cas.floating focus ')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fake.changeSets()).toEqual([])
})

// Goal 25a (REQ-0048): the field reads its text with the capsule that had focus before it, so a first step may leave it
// unnamed and its actions are suggested first; the capsule the text is on is marked in the shell and named under the
// field while the field has focus, and moves to a capsule as soon as its name is typed.
test('the command follows the focused capsule, and typing a name moves it onto that capsule', async () => {
  const { fake, input, type, key, options } = await line()
  const section = (id: string) => document.querySelector(`[data-capsule-id="${id}"]`)!
  const onText = () => document.querySelector('.command-on')
  act(() => (within(section('cas.floating') as HTMLElement).getByRole('button')).focus())
  act(() => input.focus())
  expect(lines.line(LINE).focus).toBe('cas.floating')
  // With nothing typed, the field already says what it is on, and marks it; keyboard focus stays in the field.
  expect(onText()).toHaveTextContent('On Floating note')
  expect(input.getAttribute('aria-describedby')!.split(' ')).toContain(onText()!.id)
  expect(section('cas.floating')).toHaveAttribute('data-command-on')
  expect(document.activeElement).toBe(input)
  // The focused capsule's actions are suggested where the first capsule goes, before any capsule's id.
  type('se')
  expect(options()[0]).toBe('set')
  // A first step on the focused capsule leaves it unnamed, and previews.
  type('set setting appearance.opacity value 60')
  expect(lines.preview).toEqual([{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 60 }])
  // Typing another capsule's name moves the command onto it as soon as the name is whole.
  type('cas.header.ho')
  expect(section('cas.floating')).toHaveAttribute('data-command-on')
  type('cas.header.home')
  expect(onText()).toHaveTextContent('On Home')
  expect(section('cas.header.home')).toHaveAttribute('data-command-on')
  expect(section('cas.floating')).not.toHaveAttribute('data-command-on')
  type('cas.header.home ')
  expect(options()).toEqual(ACTIONS)
  // Leaving the field takes the mark away; coming back puts it back.
  act(() => input.blur())
  expect(document.querySelector('[data-command-on]')).toBeNull()
  act(() => input.focus())
  expect(section('cas.header.home')).toHaveAttribute('data-command-on')
  expect(fake.changeSets()).toEqual([])
  // Enter saves the step on the focused capsule.
  type('set setting appearance.opacity value 60')
  await act(async () => { key('Enter') })
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.saved')))
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe('Command: set setting appearance.opacity value 60')
})

// Goal 25b: the preview is the text read on the store's current values, so it follows each update the shell reads; an
// Enter on a world that moved since the preview, where the text reads to other steps, saves nothing and says so.
test('the preview follows the store, and an Enter on a world that moved since asks for Enter again', async () => {
  // The shell read the store at revision 3; since then the person named the Home tab Dawn on another device.
  const fake = fakeStore({ image: cas, revision: 4, values: [stored('cas.header.home', 'text.name', 'personal', 'Dawn')] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const refresh = vi.fn(async () => undefined)
  const { rerender } = render(<Frame store={{ address, revision: 3, rows: [], values: [], refresh }} />)
  const input = screen.getByRole('combobox')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  type(' ')
  await waitFor(() => expect(lines.parse).toBeDefined())
  type('Dawn set setting appearance.opacity value 60')
  expect(lines.preview).toBeUndefined()
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.changed')))
  expect(input.getAttribute('aria-describedby')!.split(' ')).toContain(screen.getByRole('status').id)
  expect(fake.changeSets()).toEqual([])
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(input).toHaveValue('Dawn set setting appearance.opacity value 60')
  // The shell reads the store again: the preview now shows the command on Home.
  const values = await loadStoredValues(address, fake.fetch)
  rerender(<Frame store={{ address, revision: 4, rows: [], values, refresh }} />)
  await waitFor(() => expect(lines.preview).toBeDefined())
  // Enter again saves it.
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.saved')))
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe('Command: Dawn set setting appearance.opacity value 60')
})

// Issue 746: the line opens its runtime session once the person types, so a command entered at once, as after opening the
// bottom bar (whose own change set moved the world), is sent before the line could read it: nothing was previewed or
// shown to differ, so Enter saves what the text reads to on the latest world.
test('Enter before the line could read its text saves the command on a world that moved since', async () => {
  const fake = fakeStore({ image: cas, revision: 4, values: [] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  render(<Frame store={{ address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }} />)
  const input = screen.getByRole('combobox')
  fireEvent.change(input, { target: { value: 'cas.floating set setting appearance.opacity value 60' } })
  expect(lines.parse).toBeUndefined()
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.saved')))
  expect(fake.changeSets().map(change => change.intent)).toEqual(['Command: cas.floating set setting appearance.opacity value 60'])
})

test('a command naming an effect waits for approval, outlasts a restart, runs once approved and offers rollback once denied', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const hand = vi.fn(), world = { image: compiled, locale: 'en-GB' }
  const store: FoldStore = { address, revision: 3, rows: [], values: [], refresh: vi.fn(async () => undefined) }
  const { unmount } = render(<Frame store={store} hand={hand} world={world} />)
  const input = screen.getByRole('combobox')
  const type = (text: string) => fireEvent.change(input, { target: { value: text } })
  type(' ')
  await waitFor(() => expect(lines.parse).toBeDefined())
  const text = 'notify to owner message cas.command.saved'
  type(text)
  expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.pending').replace('{effects}', 'notify'))
  expect(fake.requests).toEqual([])
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(word('cas.command.asked')))
  const list = () => screen.getByRole('list', { name: word('cas.command.requests') })
  await waitFor(() => expect(within(list()).getByRole('listitem')).toHaveTextContent(`${text} ${word('cas.command.request.awaiting')}`))
  expect(hand).not.toHaveBeenCalled()
  // The app starts again: the request is read from the store, still waiting.
  unmount()
  render(<Frame store={{ ...store, revision: 4 }} hand={hand} world={world} />)
  await waitFor(() => expect(within(list()).getByRole('listitem')).toHaveTextContent(word('cas.command.request.awaiting')))
  // Deny settles it refused, and offers a rollback to before the revision its command made.
  await act(async () => { fireEvent.click(within(list()).getByRole('button', { name: word('cas.command.request.deny') })) })
  await waitFor(() => expect(within(list()).getByRole('listitem')).toHaveTextContent(word('cas.command.request.refused')))
  expect(fake.requests.map(r => r.state)).toEqual(['refused'])
  expect(within(list()).queryByRole('button', { name: word('cas.command.request.approve') })).toBeNull()
  const offer = within(list()).getByRole('button', { name: word('cas.history.rollback.before').replace('{revision}', '4') })
  // Focus, which was on Deny, moves to the offer that took its place.
  await waitFor(() => expect(offer).toHaveFocus())
  // It asks for the Roll back dialog capsule (the app draws it, src/dialog.tsx) as of the revision before the command's,
  // about the command line, with the offer to give focus back to.
  expect(offer).toHaveAttribute('aria-haspopup', 'dialog')
  const asked: DialogAsk[] = []
  const ask = (event: Event) => asked.push((event as CustomEvent<DialogAsk>).detail)
  document.addEventListener('capsule-dialog', ask)
  fireEvent.click(offer)
  expect(asked).toEqual([{ target: 'rollback', subject: LINE, facts: { revision: 3 }, opener: offer }])
  expect(hand).not.toHaveBeenCalled()
  // Approve settles a request done, then runs its effect through the handlers, once.
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'open_capsule capsule cas.floating' } })
  await act(async () => { fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' }) })
  await waitFor(() => expect(within(list()).getAllByRole('listitem')).toHaveLength(2))
  await act(async () => { fireEvent.click(within(list()).getByRole('button', { name: word('cas.command.request.approve') })) })
  await waitFor(() => expect(within(list()).getAllByRole('listitem')[1]).toHaveTextContent(word('cas.command.request.done')))
  expect(fake.requests.map(r => r.state)).toEqual(['refused', 'done'])
  expect(hand).toHaveBeenCalledTimes(1)
  expect(hand).toHaveBeenCalledWith([expect.objectContaining({ action: 'open_capsule', handler: 'navigate',
    ports: { capsule: { state: 'known', value: 'cas.floating' } } })], LINE)
  // One command's two effects share its revision, yet each denied one offers its own rollback.
  fireEvent.change(screen.getByRole('combobox'), { target: { value: `${text} : open_capsule capsule cas.floating` } })
  await act(async () => { fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' }) })
  await waitFor(() => expect(within(list()).getAllByRole('button', { name: word('cas.command.request.deny') })).toHaveLength(2))
  for (const n of [0, 1]) {
    await act(async () => { fireEvent.click(within(list()).getAllByRole('button', { name: word('cas.command.request.deny') })[0]) })
    await waitFor(() => expect(within(list()).queryAllByRole('button', { name: word('cas.command.request.deny') })).toHaveLength(1 - n))
  }
  const offers = within(list()).getAllByRole('button', { name: word('cas.history.rollback.before').replace('{revision}', '6') })
  expect(offers).toHaveLength(2)
  fireEvent.click(offers[1])
  expect(asked.at(-1)).toEqual({ target: 'rollback', subject: LINE, facts: { revision: 5 }, opener: offers[1] })
  document.removeEventListener('capsule-dialog', ask)
})

test('without effect handlers an approved request settles as failed, saying why', async () => {
  const fake = fakeStore({ image: cas, revision: 4, values: [], requests: [{ id: 1, profile: PROFILE, revision: 4, effect: 'notify',
    ports: '{"to":"owner","message":"cas.command.saved"}', state: 'awaiting', made_ms: Date.now(), expires_ms: Date.now() + 3600000,
    ended_ms: 0, reason: '' }] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => fake.fetch(input, init)))
  render(<Frame store={{ address, revision: 4, rows: [], values: [], refresh: vi.fn(async () => undefined) }} />)
  const list = () => screen.getByRole('list', { name: word('cas.command.requests') })
  const approve = await within(await screen.findByRole('list', { name: word('cas.command.requests') })).findByRole('button', { name: word('cas.command.request.approve') })
  await act(async () => { fireEvent.click(approve) })
  const failed = word('cas.command.request.failed').replace('{reason}', word('cas.command.request.cannot_run'))
  await waitFor(() => expect(within(list()).getByRole('listitem')).toHaveTextContent(failed))
  expect(fake.requests.map(r => [r.state, r.reason])).toEqual([['failed', word('cas.command.request.cannot_run')]])
})

// TST-0026 and TST-0033: a request unanswered past its expiry fails closed. Approve pressed after it expired is refused by
// the store, runs nothing and leaves the saved revision; the request reads expired and offers its rollback.
test('approving a request after its expiry runs nothing, keeps the saved changes and offers rollback', async () => {
  const made = Date.now()
  const fake = fakeStore({ image: cas, revision: 4, values: [], requests: [{ id: 1, profile: PROFILE, revision: 4, effect: 'open_capsule',
    ports: '{"capsule":"cas.floating"}', state: 'awaiting', made_ms: made, expires_ms: made + 3600000, ended_ms: 0, reason: '' }] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const hand = vi.fn(), world = { image: compiled, locale: 'en-GB' }
  render(<Frame store={{ address, revision: 4, rows: [], values: [], refresh: vi.fn(async () => undefined) }} hand={hand} world={world} />)
  const list = () => screen.getByRole('list', { name: word('cas.command.requests') })
  const approve = await within(await screen.findByRole('list', { name: word('cas.command.requests') })).findByRole('button', { name: word('cas.command.request.approve') })
  // The hour passes with the request still on screen as awaiting, then Approve is pressed.
  const now = vi.spyOn(Date, 'now').mockReturnValue(made + 3600000 + 1)
  try {
    await act(async () => { fireEvent.click(approve) })
    await waitFor(() => expect(within(list()).getByRole('listitem')).toHaveTextContent(word('cas.command.request.expired')))
    expect(hand).not.toHaveBeenCalled()
    expect(fake.requests.map(r => r.state)).toEqual(['awaiting'])
    expect(fake.changeSets()).toEqual([])
    expect(within(list()).queryByRole('button', { name: word('cas.command.request.approve') })).toBeNull()
    expect(within(list()).getByRole('button', { name: word('cas.history.rollback.before').replace('{revision}', '4') })).toBeDefined()
  } finally { now.mockRestore() }
})

// The keyboard reaches the field through the bar the line lives in, which draws the line only once open; that bar is not
// the focus, the capsule before it is.
test('a capsule the line lives in, focused on the way to the field, is not the focus', async () => {
  const fake = fakeStore({ image: cas, revision: 3, values: [] })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('.wasm') ? new Response(module) : fake.fetch(input, init)))
  const values = await loadStoredValues(address, fake.fetch)
  const store: FoldStore = { address, revision: 3, rows: [], values, refresh: vi.fn(async () => undefined) }
  // The bar draws the line only once it is open, after the capsule the person was in had focus.
  function Bar({ open }: { open: boolean }) {
    lines = useCommandLines(compiled, store, 'en-GB')
    const edits = useContext(SettingEditContext)
    return <SettingEditContext.Provider value={{ ...edits, store }}><CommandLineContext.Provider value={lines}>
      <section data-capsule-id="cas.floating"><button type="button">Floating</button></section>
      <section data-capsule-id="cas.bar.bottom" tabIndex={0}>
        {open && <section data-capsule-id={LINE}><CommandLine view={view} locale="en-GB" /></section>}
      </section>
    </CommandLineContext.Provider></SettingEditContext.Provider>
  }
  // Focus goes to the closed bar, which opens with focus on itself, then on to the field.
  const { rerender } = render(<Bar open={false} />)
  act(() => screen.getByRole('button', { name: 'Floating' }).focus())
  act(() => (document.querySelector('[data-capsule-id="cas.bar.bottom"]') as HTMLElement).focus())
  rerender(<Bar open />)
  const input = screen.getByRole('combobox')
  act(() => input.focus())
  expect(lines.line(LINE).focus).toBe('cas.floating')
  // The session opens for a focus alone, so the field says what it is on before anything is typed.
  await waitFor(() => expect(document.querySelector('.command-on')).toHaveTextContent('On Floating note'))
  expect(document.querySelector('[data-capsule-id="cas.floating"]')).toHaveAttribute('data-command-on')
  expect(fake.changeSets()).toEqual([])
})

test('without a focused capsule the first step names one, and nothing is marked until a name is typed', async () => {
  const { fake, input, type } = await line()
  act(() => input.focus())
  expect(lines.line(LINE).focus).toBeUndefined()
  expect(document.querySelector('.command-on')).toBeNull()
  type('set setting appearance.opacity value 60')
  expect(lines.preview).toBeUndefined()
  expect(document.querySelector('[data-command-on]')).toBeNull()
  type('cas.floating ')
  expect(document.querySelector('.command-on')).toHaveTextContent('On Floating note')
  expect(document.querySelector('[data-capsule-id="cas.floating"]')).toHaveAttribute('data-command-on')
  expect(fake.changeSets()).toEqual([])
})

// TST-0033: after each keystroke, deletions too, the preview is the current text applied to the current world: the steps
// the runtime reads from the text as it is now, or nothing while the text reads to none.
test('after every keystroke and every deletion the preview is what the text reads to now', async () => {
  const { fake, input, type } = await line()
  const expected = (text: string) => {
    const read = lines.parse!(text) as { steps?: unknown[] }
    return read.steps?.length ? read.steps : undefined
  }
  const command = 'cas.floating set setting appearance.opacity value 60'
  const seen = new Set<string>()
  const check = (text: string) => {
    type(text)
    expect(input).toHaveValue(text)
    const want = expected(text)
    expect(lines.preview, JSON.stringify(text)).toEqual(want)
    if (want) seen.add(JSON.stringify(want))
  }
  for (let n = 1; n <= command.length; n += 1) check(command.slice(0, n))
  // Deleting back one key at a time, past the value and into the setting name, then typing a new value.
  for (let n = command.length - 1; n >= 'cas.floating set setting appearance.opacity'.length; n -= 1) check(command.slice(0, n))
  for (const text of ['cas.floating set setting appearance.opacity v', 'cas.floating set setting appearance.opacity value 4',
    'cas.floating set setting appearance.opacity value 45']) check(text)
  // The values the preview took on the way: 6, 60, 6 again after deleting the 0, then 4 and 45.
  expect([...seen].map(steps => JSON.parse(steps)[0].value)).toEqual([6, 60, 4, 45])
  expect(lines.preview).toEqual([{ capsule: 'cas.floating', action: 'set', setting: 'appearance.opacity', value: 45 }])
  // Clearing the text, key by key to nothing, previews nothing; nothing was saved at any keystroke.
  for (let n = 'cas.floating set setting appearance.opacity value 45'.length - 1; n >= 0; n -= 1)
    check('cas.floating set setting appearance.opacity value 45'.slice(0, n))
  expect(lines.preview).toBeUndefined()
  expect(fake.changeSets()).toEqual([])
})

// BRN-0135 (core 24): orders chained by title preview as saving them would, deleting words takes their effect away, and
// Enter saves one change set, then presses and moves focus in the command's order. A refused order says why and draws
// nothing.
test('a chained command previews as it is typed, deleting words reverses it, and Enter saves one change set then acts', async () => {
  const hand = vi.fn(), press = vi.fn(() => true)
  const { fake, input, type, key } = await line(undefined, address, { hand, press, world: { image: compiled, locale: 'en-GB' } })
  const status = () => screen.getByRole('status')
  // Issue #659's Tea page keeps The pot (order 1) and While you wait (order 2) side by side in its While it steeps group:
  // While you wait goes first and The pot keeps its order, so only While you wait's is written.
  const moved = [{ capsule: 'cas.pages.tea.breath', action: 'set', setting: 'placement.order', value: 0 }]
  const renamed = { capsule: 'cas.pages.tea.breath', action: 'set', setting: 'text.name', value: 'Waiting' }
  const hidden = { capsule: 'cas.pages.tea.countdown_words', action: 'set', setting: 'placement.shown', value: false }
  const text = '"While you wait" move before "The pot" : rename to "Waiting" : "Left in the steep" hide : "Steep for a minute" press : "The pot" focus'
  type(text)
  expect(lines.preview).toEqual([...moved, renamed, hidden])
  expect(status()).toHaveTextContent('Preview: Enter saves, then presses Steep for a minute, then moves focus to The pot. Escape clears')
  // A step still being typed previews the steps before it, and says so; each step deleted takes its effect away.
  type('"While you wait" move before "The pot" : rename to "Waiting" : "Left in the steep" hi')
  expect(lines.preview).toEqual([...moved, renamed])
  expect(status()).toHaveTextContent('Preview of the steps so far. Finish this one, then Enter saves')
  type('"While you wait" move before "The pot" : rename to "Waiting"')
  expect(lines.preview).toEqual([...moved, renamed])
  type('"While you wait" move before "The pot"')
  expect(lines.preview).toEqual(moved)
  type('"While you wait" focus')
  expect(lines.preview).toBeUndefined()
  expect(status()).toHaveTextContent('Enter moves focus to While you wait. Escape clears')
  // A refused order says why and previews nothing.
  type('"While you wait" move into "Steep for a minute"')
  expect(lines.preview).toBeUndefined()
  expect(status()).toHaveTextContent("Enter can't save this: While you wait can't go into Steep for a minute.")
  expect(fake.changeSets()).toEqual([])
  expect(press).not.toHaveBeenCalled()
  // Enter saves the whole command as one change set, then presses, then moves focus.
  type(text)
  await act(async () => { key('Enter') })
  await waitFor(() => expect(status()).toHaveTextContent(word('cas.command.saved')))
  expect(fake.changeSets()).toHaveLength(1)
  expect(fake.changeSets()[0].intent).toBe(`Command: ${text}`)
  expect(press).toHaveBeenCalledWith('cas.pages.tea.steep')
  expect(hand).toHaveBeenCalledWith([expect.objectContaining({ action: 'open_capsule', handler: 'navigate',
    ports: { capsule: { state: 'known', value: 'cas.pages.tea.pot' } } })], LINE)
  expect(press.mock.invocationCallOrder[0]).toBeLessThan(hand.mock.invocationCallOrder[0])
})
