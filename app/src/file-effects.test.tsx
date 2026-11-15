// trace: BRN-0011 BRN-0013 BRN-0016 BRN-0035 BRN-0038 BRN-0041 REQ-0041 REQ-0048
// Goal 28e (BRN-0041): the files handler (src/file-effects.tsx). open_file reads only the file the person picks, through
// the browser's picker or a file input where there is none, and raises file.opened with a handle and the content given to
// the run; picking nothing reads nothing. save_file waits for the person's approval of a preview, the cas.file_save
// dialog capsule the app shows over itself (issue 752); Approve records it, then Choose where to save writes only to the
// file they choose (the save picker, or a download where there is none); Deny, Escape or the close button write nothing.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { BarRuntime, HandedEffect } from './bar-runtime'
import { App } from './App'
import { useEffectHandlers } from './effect-handlers'
import { contentHash, csvRows } from './file-effects'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { live } from './fixtures/live-connection'
import { DB, PROFILE, STORE, fakeStore, storeQuery, type FakeStore } from './fixtures/store'
import cas from '../cas-image.json'
// Node's File, not jsdom's: jsdom's arrayBuffer() gives a buffer from its own realm, which Node's TextDecoder refuses,
// so every file would read as not UTF-8 here.
const File = (await vi.importActual<{ File: typeof globalThis.File }>('node:buffer')).File

const STATEMENT = 'Date,Reference,Description,Amount\r\n2026-11-01,TX1,Grocer,-12.50\r\n'
const WRITTEN = 'amount,date,description,reference\r\n-12.50,2026-11-01,"Smith, J",TX1\r\n'
const image = { capsules: { 'app.page': {} }, text: {} } as unknown as AppImage
const known = (value: unknown) => ({ state: 'known', value })
// jsdom's Blob has no text(); FileReader reads it.
const blobText = (blob: Blob) => new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as string); reader.readAsText(blob) })
type Pickers = { showOpenFilePicker?: unknown; showSaveFilePicker?: unknown }

// The app's runs hand it their effects (src/bar-runtime.ts): here the test hands them, through the same onEffect.
const bus = vi.hoisted(() => {
  const takers = new Set<(effect: unknown) => void>()
  return { takers, onEffect(take: (effect: unknown) => void) { takers.add(take); return () => { takers.delete(take) } },
    raise: vi.fn((..._given: unknown[]) => true) }
})
vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false, has: () => false, draw() {}, isOpen: () => false, setOpen() {},
    errorFor: () => undefined, popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {},
    ...machines, onEffect: bus.onEffect, raise: bus.raise }) }
})

afterEach(() => {
  cleanup(); delete (window as Pickers).showOpenFilePicker; delete (window as Pickers).showSaveFilePicker; vi.restoreAllMocks()
  vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})
beforeEach(async () => {
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  live.reset(); bus.raise.mockClear()
  // jsdom has no modal dialogs; the save's preview is the cas.file_save dialog capsule (src/dialog.tsx).
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

function setUp(address?: { store: string; db: string; profile: string }) {
  const takers = new Set<(effect: HandedEffect) => void>()
  const raise = vi.fn((..._given: unknown[]) => true)
  const runtime = { onEffect(take: (effect: HandedEffect) => void) { takers.add(take); return () => { takers.delete(take) } }, raise } as unknown as BarRuntime
  function Host() { return <div>{useEffectHandlers(runtime, image, 'en-GB', [], () => {}, new Map(), undefined, undefined, address).notices}</div> }
  render(<Host />)
  const hand = (given: Partial<HandedEffect> & Pick<HandedEffect, 'action' | 'ports'>) => act(() => {
    for (const take of [...takers]) take({ step: 's', handler: 'files', moves_money: false, needs_approval: given.action === 'save_file',
      compensation_of: null, capsule: 'app.page', ...given })
  })
  return { hand, raise }
}
const open = { action: 'open_file', ports: { capsule: known('app.script'), accept: known('.csv,text/csv') } }

// The whole app, as a person has it: CAS's image, from the store when one is given, else the page's own.
const casImage = async (change?: (image: AppImage) => void) => {
  const image = structuredClone(cas) as unknown as AppImage
  change?.(image)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}
async function app(store?: FakeStore, change?: (image: AppImage) => void) {
  if (store) window.history.replaceState(null, '', storeQuery())
  else {
    const image = await casImage(change)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(image), { headers: { 'content-type': 'application/json' } })))
  }
  render(<App />)
  await waitFor(() => expect(document.querySelector('[data-capsule-id="cas.app"]')).not.toBeNull())
  const hand = (given: Partial<HandedEffect> & Pick<HandedEffect, 'action' | 'ports'>) => act(() => {
    for (const take of [...bus.takers]) take({ step: 's', handler: 'files', moves_money: false, needs_approval: given.action === 'save_file',
      compensation_of: null, capsule: 'cas.app', ...given })
  })
  return { hand, raise: bus.raise }
}
// The save's dialog, by its name: the question and the file's name.
const saving = (name: RegExp = /Save this file/) => screen.queryByRole('dialog', { name })
const button = (name: string) => within(saving()!).getByRole('button', { name })

test('open_file reads the file picked through the picker and raises file.opened with its handle and content', async () => {
  const file = new File([STATEMENT], 'statement.csv', { type: 'text/csv' })
  const picker = vi.fn(async () => [{ getFile: async () => file }])
  ;(window as Pickers).showOpenFilePicker = picker
  const { hand, raise } = setUp()
  hand(open)
  await waitFor(() => expect(raise).toHaveBeenCalled())
  expect(picker).toHaveBeenCalledWith({ multiple: false, types: [{ description: '.csv', accept: { 'text/csv': ['.csv'] } }] })
  const hash = await contentHash(STATEMENT)
  expect(raise).toHaveBeenCalledWith('file.opened', { capsule: 'app.script', file: { name: 'statement.csv', type: 'text/csv', size: STATEMENT.length, hash } },
    true, [STATEMENT])
})

test('picking nothing reads nothing; without the picker a file input asks', async () => {
  ;(window as Pickers).showOpenFilePicker = vi.fn(async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }) })
  const { hand, raise } = setUp()
  hand(open)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(raise).not.toHaveBeenCalled()
  delete (window as Pickers).showOpenFilePicker
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, 'files', { value: [new File([STATEMENT], 'fallback.csv', { type: 'text/csv' })] })
    this.dispatchEvent(new Event('change'))
  })
  hand(open)
  await waitFor(() => expect(raise).toHaveBeenCalledTimes(1))
  expect(click).toHaveBeenCalledTimes(1)
  expect(raise.mock.calls[0][1]).toMatchObject({ file: { name: 'fallback.csv' } })
  expect(document.querySelector('input[type=file]')).toBeNull()
})

test('a file that isn\'t text, in UTF-8 or Windows-1252, is not opened', async () => {
  ;(window as Pickers).showOpenFilePicker = vi.fn(async () => [{ getFile: async () => new File([new Uint8Array([0xff, 0xfe, 0x00])], 'x.csv') }])
  const { hand, raise } = setUp()
  hand(open)
  expect(await screen.findByRole('status')).toHaveTextContent("That file isn't text, so it wasn't opened: x.csv")
  expect(raise).not.toHaveBeenCalled()
})

test('a statement saved in Windows-1252 opens as the text it holds', async () => {
  // "£12.50" and "Café" as a UK bank's Windows-1252 export writes them: £ is the byte A3 and é is E9, neither UTF-8.
  const bytes = new Uint8Array([...new TextEncoder().encode('Date,Description,Amount\r\n01/11/2026,Caf'), 0xe9, ...new TextEncoder().encode(','), 0xa3,
    ...new TextEncoder().encode('12.50\r\n')])
  ;(window as Pickers).showOpenFilePicker = vi.fn(async () => [{ getFile: async () => new File([bytes], 'statement.csv', { type: 'text/csv' }) }])
  const { hand, raise } = setUp()
  hand(open)
  await waitFor(() => expect(raise).toHaveBeenCalled())
  const text = 'Date,Description,Amount\r\n01/11/2026,Café,£12.50\r\n'
  expect(raise).toHaveBeenCalledWith('file.opened', { capsule: 'app.script', file: { name: 'statement.csv', type: 'text/csv',
    size: new TextEncoder().encode(text).length, hash: await contentHash(text) } }, true, [text])
})

test('save_file waits for approval of a preview; Approve writes to the file chosen, Deny writes nothing', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const written: string[] = []
  const saver = vi.fn(async () => ({ name: 'mine.csv', createWritable: async () => ({ write: async (blob: Blob) => { written.push(await blobText(blob)) }, close: async () => {} }) }))
  ;(window as Pickers).showSaveFilePicker = saver
  const { hand } = await app()
  const page = document.querySelector<HTMLElement>('[data-capsule-id="cas.app"]')!
  page.focus()
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  const preview = await screen.findByRole('dialog', { name: /Save this file\? expenses.csv/ })
  expect(preview).toHaveTextContent(`1 row, ${WRITTEN.length} bytes`)
  expect(within(preview).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['amount', 'date', 'description', 'reference'])
  expect(within(preview).getAllByRole('cell').map(c => c.textContent)).toEqual(['-12.50', '2026-11-01', 'Smith, J', 'TX1'])
  expect(saver).not.toHaveBeenCalled()
  // The dialog opens over the page, and its Approve takes the focus.
  await waitFor(() => expect(button('Approve and choose where to save')).toHaveFocus())
  fireEvent.click(button('Approve and choose where to save'))
  await waitFor(() => expect(button('Choose where to save')).toHaveFocus())
  expect(within(preview).queryByRole('button', { name: 'Deny' })).toBeNull()
  expect(saver).not.toHaveBeenCalled()
  fireEvent.click(button('Choose where to save'))
  expect(await screen.findByText('Saved expenses.csv')).toBeInTheDocument()
  expect(saver).toHaveBeenCalledWith({ suggestedName: 'expenses.csv', types: [{ description: '.csv', accept: { 'text/csv': ['.csv'] } }] })
  expect(written).toEqual([WRITTEN])
  expect(saving()).toBeNull()
  // Focus goes back to where it was when the save asked.
  expect(page).toHaveFocus()
  // A second save, denied: nothing is written and the dialog goes.
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  await screen.findByRole('dialog', { name: /Save this file/ })
  fireEvent.click(button('Deny'))
  await waitFor(() => expect(saving()).toBeNull())
  // A third, closed with Escape: denied too.
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  fireEvent(await screen.findByRole('dialog', { name: /Save this file/ }), new Event('cancel', { cancelable: true }))
  await waitFor(() => expect(saving()).toBeNull())
  expect(saver).toHaveBeenCalledTimes(1)
})

test('a capsule an app makes with the file_save target is never the save approval; the platform dialog is', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  // Its id sorts before cas.file_save, so as the first dialog with the target it would stand in for the approval.
  const { hand } = await app(undefined, image => {
    const made = structuredClone(image.capsules['cas.file_save'])
    image.capsules['acme.save'] = { ...made, declaration: { ...made.declaration, id: 'acme.save' } }
  })
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  const preview = await screen.findByRole('dialog', { name: /Save this file\? expenses.csv/ })
  expect(preview).toHaveAttribute('data-dialog', 'cas.file_save')
  expect(within(preview).getAllByRole('cell').map(c => c.textContent)).toEqual(['-12.50', '2026-11-01', 'Smith, J', 'TX1'])
})

test('choosing no file once the save is approved writes nothing and ends the save failed', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const made = Date.now()
  const store: FakeStore = { image: await casImage(), values: [], requests: [{ id: 1, profile: PROFILE, revision: 0, effect: 'save_file',
    ports: JSON.stringify({ file }), state: 'awaiting', made_ms: made, expires_ms: made + 3600000, ended_ms: 0, reason: '' }] }
  const fake = fakeStore(store)
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).endsWith('/api/action')
    ? new Response(JSON.stringify({ status: 'success', value: WRITTEN, logLines: [] }), { headers: { 'content-type': 'application/json' } })
    : fake.fetch(input, init)))
  ;(window as Pickers).showSaveFilePicker = vi.fn(async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }) })
  await app(store)
  // A save waiting in the store when the app opens asks at once.
  await screen.findByRole('dialog', { name: /Save this file\? expenses.csv/ })
  fireEvent.click(button('Approve and choose where to save'))
  await waitFor(() => expect(button('Choose where to save')).toBeEnabled())
  fireEvent.click(button('Choose where to save'))
  expect(await screen.findByText('Not saved: no file was chosen.')).toBeInTheDocument()
  await waitFor(() => expect(fake.requests.map(r => [r.state, r.reason])).toEqual([['failed', 'no file was chosen']]))
  await waitFor(() => expect(saving()).toBeNull())
})

test('an approval of a save that no longer waits writes nothing; one that waits is settled, chosen, then written', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const written: string[] = []
  ;(window as Pickers).showSaveFilePicker = vi.fn(async () => ({ name: 'mine.csv', createWritable: async () => ({ write: async (blob: Blob) => { written.push(await blobText(blob)) }, close: async () => {} }) }))
  const { hand } = await app()
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  await screen.findByRole('dialog', { name: /Save this file/ })
  fireEvent.click(button('Deny'))
  await waitFor(() => expect(saving()).toBeNull())
  // The command line's Approve of the same request, still showing it awaiting, hands it here: it was denied, so nothing.
  hand({ action: 'save_file', ports: { file: known(file) }, request: 1 })
  expect(await screen.findByText('Not saved: Effect request 1 is not awaiting.')).toBeInTheDocument()
  expect(written).toEqual([])
  // A request that waits, approved on the command line, is written once the file is chosen.
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  await screen.findByRole('dialog', { name: /Save this file/ })
  hand({ action: 'save_file', ports: { file: known(file) }, request: 2 })
  await waitFor(() => expect(within(saving()!).queryByRole('button', { name: 'Choose where to save' })).not.toBeNull())
  fireEvent.click(button('Choose where to save'))
  expect(await screen.findByText('Saved expenses.csv')).toBeInTheDocument()
  expect(written).toEqual([WRITTEN])
  await waitFor(() => expect(saving()).toBeNull())
})

test('an existing file is never emptied for a save whose approval the store refuses (#647)', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  // Chromium's save picker empties the chosen file before it returns (File System Access, showSaveFilePicker step 7.7).
  let disk: string | undefined = 'the statement the person already had'
  const saver = vi.fn(async () => {
    disk = ''
    return { name: 'statement.csv', getFile: async () => new File([disk ?? ''], 'statement.csv'), remove: async () => { disk = undefined },
      createWritable: async () => ({ write: async (blob: Blob) => { disk = await blobText(blob) }, close: async () => {} }) }
  })
  ;(window as Pickers).showSaveFilePicker = saver
  const { hand } = await app()
  hand({ action: 'save_file', ports: { file: known(file) }, files: { [hash]: WRITTEN } })
  await screen.findByRole('dialog', { name: /Save this file/ })
  fireEvent.click(button('Deny'))
  await waitFor(() => expect(saving()).toBeNull())
  // The command line's Approve of the same request, denied meanwhile: the store refuses the approval.
  hand({ action: 'save_file', ports: { file: known(file) }, request: 1 })
  expect(await screen.findByText('Not saved: Effect request 1 is not awaiting.')).toBeInTheDocument()
  expect(saver).not.toHaveBeenCalled()
  expect(disk).toBe('the statement the person already had')
})

test('a write that fails after the approval leaves the request failed, saying why, and removes the empty file chosen', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const made = Date.now()
  const store: FakeStore = { image: await casImage(), values: [], requests: [{ id: 1, profile: PROFILE, revision: 0, effect: 'save_file',
    ports: JSON.stringify({ file }), state: 'awaiting', made_ms: made, expires_ms: made + 3600000, ended_ms: 0, reason: '' }] }
  const fake = fakeStore(store)
  // The store keeps the content (its read_file action); the fake answers the rest.
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).endsWith('/api/action')
    ? new Response(JSON.stringify({ status: 'success', value: WRITTEN, logLines: [] }), { headers: { 'content-type': 'application/json' } })
    : fake.fetch(input, init)))
  // Chromium's picker has made the chosen file, empty; the disk is full when it is written.
  const remove = vi.fn(async () => {})
  ;(window as Pickers).showSaveFilePicker = vi.fn(async () => ({ name: 'mine.csv', getFile: async () => new File([], 'mine.csv'), remove,
    createWritable: async () => ({ write: async () => { throw Error('The disk is full.') }, close: async () => {} }) }))
  await app(store)
  await screen.findByRole('dialog', { name: /Save this file\? expenses.csv/ })
  fireEvent.click(button('Approve and choose where to save'))
  await waitFor(() => expect(within(saving()!).queryByRole('button', { name: 'Choose where to save' })).not.toBeNull())
  fireEvent.click(button('Choose where to save'))
  expect(await screen.findByText('Not saved: The disk is full.')).toBeInTheDocument()
  await waitFor(() => expect(fake.requests.map(r => [r.state, r.reason])).toEqual([['failed', 'The disk is full.']]))
  expect(remove).toHaveBeenCalledTimes(1)
})

test('the save picker opens in the press of Choose where to save, so a slow approval record cannot outlast its activation (#650)', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const made = Date.now()
  const store: FakeStore = { image: await casImage(), values: [], requests: [{ id: 1, profile: PROFILE, revision: 0, effect: 'save_file',
    ports: JSON.stringify({ file }), state: 'awaiting', made_ms: made, expires_ms: made + 3600000, ended_ms: 0, reason: '' },
  { id: 2, profile: PROFILE, revision: 0, effect: 'save_file', ports: JSON.stringify({ file }),
    state: 'awaiting', made_ms: made, expires_ms: made + 3600000, ended_ms: 0, reason: '' }] }
  const fake = fakeStore(store)
  // A slow store: each round trip takes a while, as one over a poor connection does.
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    await new Promise(resolve => setTimeout(resolve, 30))
    return String(input).endsWith('/api/action')
      ? new Response(JSON.stringify({ status: 'success', value: WRITTEN, logLines: [] }), { headers: { 'content-type': 'application/json' } })
      : fake.fetch(input, init)
  }))
  // The picker needs transient user activation (File System Access, showSaveFilePicker step 5): here, only while a click
  // is being dispatched, from the window's capture to its bubble, so a call after an await inside the press is refused.
  let active = false
  const on = () => { active = true }, off = () => { active = false }
  window.addEventListener('click', on, true)
  window.addEventListener('click', off)
  const written: string[] = []
  ;(window as Pickers).showSaveFilePicker = vi.fn(() => active
    ? Promise.resolve({ name: 'mine.csv', createWritable: async () => ({ write: async (blob: Blob) => { written.push(await blobText(blob)) }, close: async () => {} }) })
    : Promise.reject(new DOMException('Must be handling a user gesture to show a file picker.', 'SecurityError')))
  try {
    await app(store)
    // Two saves wait: the dialog shows the first, then the next once it is settled.
    await screen.findByRole('dialog', { name: /Save this file\? expenses.csv/ })
    fireEvent.click(button('Approve and choose where to save'))
    await waitFor(() => expect(within(saving()!).queryByRole('button', { name: 'Choose where to save' })).not.toBeNull())
    fireEvent.click(button('Choose where to save'))
    expect(await screen.findByText('Saved expenses.csv')).toBeInTheDocument()
    expect(written).toEqual([WRITTEN])
    await waitFor(() => expect(fake.requests.map(r => r.state)).toEqual(['done', 'awaiting']))
    // One approved and never chosen ends failed when the page goes away.
    await waitFor(() => expect(within(saving()!).queryByRole('button', { name: 'Approve and choose where to save' })).not.toBeNull())
    fireEvent.click(button('Approve and choose where to save'))
    await waitFor(() => expect(within(saving()!).queryByRole('button', { name: 'Choose where to save' })).not.toBeNull())
    window.dispatchEvent(new Event('pagehide'))
    await waitFor(() => expect(fake.requests.map(r => [r.state, r.reason])).toEqual([['done', ''], ['failed', 'no file was chosen']]))
  } finally { window.removeEventListener('click', on, true); window.removeEventListener('click', off) }
})

test('csvRows reads quoted cells, doubled quotes and either line end', () => {
  expect(csvRows('a,"b,c"\r\n"say ""hi""",\nlast')).toEqual([['a', 'b,c'], ['say "hi"', ''], ['last']])
})

// BRN-0141: a folder the person picks, as Chromium's showDirectoryPicker gives it: its files on a pretend disk, a folder
// inside it, and the browser's write permission.
function folderOf(name: string, files: Record<string, string>, permission: PermissionState = 'granted') {
  const disk = { ...files }
  const handle = (file: string) => ({
    getFile: async () => new File([disk[file]], file, { type: file.endsWith('.csv') ? 'text/csv' : 'text/plain' }),
    createWritable: async () => ({ write: async (blob: Blob) => { disk[file] = await blobText(blob) }, close: async () => {} }),
  })
  return { name, disk, requestPermission: vi.fn(async () => permission),
    async *values() {
      yield { kind: 'directory' as const, name: 'old' }
      for (const file of Object.keys(disk)) yield { kind: 'file' as const, name: file, getFile: handle(file).getFile }
    },
    getFileHandle: vi.fn(async (file: string, options?: { create?: boolean }) => {
      if (!(file in disk)) { if (!options?.create) throw new DOMException('A requested file could not be found.', 'NotFoundError'); disk[file] = '' }
      return handle(file)
    }) }
}
type Folders = { showDirectoryPicker?: unknown }
const grant = (picked: ReturnType<typeof folderOf>) => {
  const picker = vi.fn(async () => picked)
  ;(window as Folders).showDirectoryPicker = picker
  return picker
}
afterEach(() => { delete (window as Folders).showDirectoryPicker })

test('open_folder grants the folder picked to its group capsule and lists the files directly in it, by name', async () => {
  const picker = grant(folderOf('Statements', { 'notes.txt': 'hi', 'march.csv': STATEMENT }))
  const { hand, raise } = setUp()
  hand({ action: 'open_folder', ports: { folder: known('app.folder') } })
  await waitFor(() => expect(raise).toHaveBeenCalled())
  expect(picker).toHaveBeenCalledWith({ mode: 'read' })
  expect(raise).toHaveBeenCalledWith('folder.listed', { capsule: 'app.folder', name: 'Statements', files: [
    { name: 'march.csv', type: 'text/csv', size: STATEMENT.length }, { name: 'notes.txt', type: 'text/plain', size: 2 }] }, true)
})

test('read_folder_file reads only a file directly in the folder granted to that capsule', async () => {
  const picked = folderOf('Statements', { 'march.csv': STATEMENT })
  grant(picked)
  const { hand, raise } = setUp()
  const read = (folder: string, name: string) => hand({ action: 'read_folder_file', ports: { capsule: known('app.script'), folder: known(folder), name: known(name) } })
  read('app.folder', 'march.csv')
  expect(await screen.findByText('No folder is granted here yet; choose the folder first.')).toBeInTheDocument()
  hand({ action: 'open_folder', ports: { folder: known('app.folder') } })
  await waitFor(() => expect(raise).toHaveBeenCalledTimes(1))
  read('app.folder', '../march.csv')
  expect(await screen.findByText("That isn't a file in the folder, so it wasn't opened: ../march.csv")).toBeInTheDocument()
  read('app.other', 'march.csv')
  expect(picked.getFileHandle).not.toHaveBeenCalled()
  read('app.folder', 'march.csv')
  await waitFor(() => expect(raise).toHaveBeenCalledTimes(2))
  expect(raise).toHaveBeenLastCalledWith('file.opened', { capsule: 'app.script', file: { name: 'march.csv', type: 'text/csv', size: STATEMENT.length,
    hash: await contentHash(STATEMENT) } }, true, [STATEMENT])
  expect(picked.getFileHandle).toHaveBeenCalledTimes(1)
})

test('save_to_folder waits for approval of a preview saying where it goes; Approve asks the browser, then writes it there', async () => {
  const hash = await contentHash(WRITTEN)
  const file = { name: 'expenses.csv', type: 'text/csv', size: WRITTEN.length, hash }
  const picked = folderOf('Statements', { 'expenses.csv': 'the old export' })
  grant(picked)
  const { hand, raise } = await app()
  hand({ action: 'open_folder', ports: { folder: known('app.folder') } })
  await waitFor(() => expect(raise).toHaveBeenCalledWith('folder.listed', expect.anything(), true))
  const save = () => hand({ action: 'save_to_folder', ports: { folder: known('app.folder'), file: known(file) }, files: { [hash]: WRITTEN } })
  save()
  const preview = await screen.findByRole('dialog', { name: /Save this file into the folder\? expenses.csv/ })
  await waitFor(() => expect(preview).toHaveTextContent('A file of this name is in the folder already; saving replaces it.'))
  expect(preview).toHaveTextContent('It goes into the folder Statements.')
  expect(picked.disk['expenses.csv']).toBe('the old export')
  fireEvent.click(button('Approve and save'))
  expect(await screen.findByText('Saved expenses.csv in Statements')).toBeInTheDocument()
  expect(picked.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
  expect(picked.disk['expenses.csv']).toBe(WRITTEN)
  await waitFor(() => expect(saving()).toBeNull())
  // The browser not allowed to change the folder: nothing is written.
  picked.disk['expenses.csv'] = 'kept'
  picked.requestPermission.mockResolvedValue('denied')
  save()
  await screen.findByRole('dialog', { name: /Save this file into the folder/ })
  fireEvent.click(button('Approve and save'))
  expect(await screen.findByText("Not saved: the browser wasn't allowed to change the folder.")).toBeInTheDocument()
  expect(picked.disk['expenses.csv']).toBe('kept')
})
