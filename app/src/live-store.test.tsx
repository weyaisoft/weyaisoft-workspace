// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0022 REQ-0023 REQ-0025 REQ-0026 REQ-0036 ARC-0012 ARC-0014 IMP-0010 IMP-0012 TST-0008 TST-0034 TST-0015 REQ-0031 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015
// Ticket 1741 acceptance contract. Expected red: App never builds a connection,
// reacts to revisions or retries. Preservation/security controls already pass.
// Run: npm test -- --bail 1 src/live-store.test.tsx (use -t to show each red).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import { givenImage, readImage, type AppImage } from './image'
import { keptTypes } from './live-store'
import { imageKinds, kindSchemas, schemaDigests, schemaIds } from './schema-digest'
import cas from './fixtures/cas-unlocked'
import { fakeStore, stored, STORE, DB, type FakeStore, callOf } from './fixtures/store'
import { live } from './fixtures/live-connection'
import { revisedType, setFixed } from './fixtures/compiled'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
// Runtime behaviour is covered by its existing tests; no Wasm is needed to test reads.
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.sidebar', HEADER = 'cas.header', PROFILE = 'ann'
const query = (store = STORE) => `/?store=${encodeURIComponent(store)}&db=${DB}&profile=${PROFILE}`
function image(label = 'Before live update'): AppImage {
  const result = structuredClone(cas) as unknown as AppImage
  result.text['en-GB']['cas.header.title'].text = label
  // Issue #659: CAS's bar is the shell's side bar, which hides its title and doesn't fold; here it shows and folds.
  setFixed(result.capsules[NAV], 'appearance.show_title', true)
  setFixed(result.capsules[NAV], 'behaviour.foldable', true)
  return result
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)
const count = (fake: ReturnType<typeof fakeStore>, procedure: string) => fake.procedures().filter(p => p === procedure).length
const settle = (ms = 50) => act(() => new Promise(resolve => setTimeout(resolve, ms)))
beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  window.history.replaceState(null, '', '/')
})
async function start(overrides: FakeStore = {}, address = STORE) {
  const source: FakeStore = { image: image(), values: [], ...overrides, at: address }
  const fake = fakeStore(source)
  window.history.replaceState(null, '', query(address))
  vi.stubGlobal('fetch', fake.fetch)
  const rendered = render(<App />)
  await waitFor(() => expect(at(rendered.container, HEADER)).not.toBeNull())
  await settle()
  return { ...rendered, fake, source }
}
async function changed(container: HTMLElement, label: string) {
  await waitFor(() => expect(at(container, HEADER)?.textContent).toContain(label))
}
function publish(fake: ReturnType<typeof fakeStore>, world: bigint, emitted: bigint | undefined) {
  fake.world.revision = Number(world)
  act(() => live.publish(world, emitted))
}

// Review regressions: an accepted write can reach the subscription before its HTTP acknowledgement.
test.each(['refresh before acknowledgement', 'refresh after acknowledgement', 'newer row before acknowledgement'])(
  'fold revision reconciliation: %s', async order => {
    const { container, source, fake } = await start()
    let release!: () => void, accepted = false
    const held = new Promise<void>(resolve => { release = resolve })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await fake.fetch(input, init)
      if (!accepted && callOf(init) === 'apply_change_set') { accepted = true; await held }
      return response
    }))
    const fold = () => at(container, NAV)!.querySelector<HTMLButtonElement>('.fold-toggle')!
    try {
      fireEvent.click(fold())
      await waitFor(() => expect(accepted).toBe(true))
      expect(fake.world.revision).toBe(4)
      if (order === 'refresh after acknowledgement') { release(); await settle() }
      if (order === 'newer row before acknowledgement')
        fake.write({ capsule: NAV, field: 'folded', profile: PROFILE, value: false, revision: 2 })
      // Round 4: the settled save is read back from the store at once, so a new image comes with its own revision, as
      // the store emits one (the fake's image revision is its world revision).
      if (order === 'refresh after acknowledgement') fake.world.revision += 1
      const revision = fake.world.revision, rowRevision = fake.world.state[0].revision
      source.image = image('Refresh observed during fold')
      publish(fake, BigInt(revision), BigInt(revision))
      await changed(container, 'Refresh observed during fold')
      release(); await settle()
      // Round 3 (task 1776): once the save settles, the fold shows the stored row, the newer one if a live read brought it.
      await waitFor(() => expect(fold().getAttribute('aria-expanded')).toBe(order === 'newer row before acknowledgement' ? 'true' : 'false'))
      fireEvent.click(fold())
      await waitFor(() => expect(fake.world.revision).toBe(revision + 1))
      expect(fake.changeSets().map(change => change.base_world_revision)).toEqual([3, revision])
      expect((fake.changeSets()[1].state as { replaces_revision: number }[])[0].replaces_revision).toBe(rowRevision)
      expect(screen.queryAllByRole('alert')).toEqual([])
    } finally { release(); await settle() }
  })

// Round 4 (task 1782): the store, not an older acknowledgement, decides the fold. A fold is accepted at world revision 4
// and its acknowledgement waits; meanwhile another writer resets the row (no row: the default, unfolded), or resets it and
// recreates it at revision 1 with false. After the acknowledgement the fold shows the store's state, and the next fold
// replaces exactly the row the store holds.
test.each(['reset', 'reset and recreated'] as const)('a newer remote %s wins over an older fold acknowledgement', async kind => {
  const { container, fake } = await start()
  let release!: () => void, accepted = false
  const held = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake.fetch(input, init)
    if (!accepted && callOf(init) === 'apply_change_set') { accepted = true; await held }
    return response
  }))
  const fold = () => at(container, NAV)!.querySelector<HTMLButtonElement>('.fold-toggle')!
  try {
    fireEvent.click(fold())
    await waitFor(() => expect(accepted).toBe(true))
    expect(fake.world.revision).toBe(4)
    fake.world.state = kind === 'reset' ? [] : [{ capsule: NAV, field: 'folded', profile: PROFILE, value: false, revision: 1 }]
    publish(fake, 5n, 3n)
    await waitFor(() => expect(fake.stateReads().length).toBeGreaterThanOrEqual(2))
    expect(fold().getAttribute('aria-expanded'), 'the save is still pending: the toggle stays drawn').toBe('false')
    release()
    await waitFor(() => expect(fold().getAttribute('aria-expanded')).toBe('true'))
    await settle()
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(fold())
    await waitFor(() => expect(fake.changeSets()).toHaveLength(2))
    expect(fake.changeSets()[1].base_world_revision).toBe(5)
    expect((fake.changeSets()[1].state as { replaces_revision: number | null }[])[0].replaces_revision).toBe(kind === 'reset' ? null : 1)
    await waitFor(() => expect(fake.world.revision).toBe(6))
    expect(screen.queryAllByRole('alert')).toEqual([])
  } finally { release(); await settle() }
})

// Round 3 (task 1776): queued edits keep the latest toggle drawn until the last of their saves settles.
test('queued folds keep the latest toggle until their last save settles, then follow the stored row', async () => {
  const { container, fake } = await start()
  const releases: (() => void)[] = []
  let sent = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (callOf(init) === 'apply_change_set' && sent++ < 2) await new Promise<void>(resolve => releases.push(resolve))
    return fake.fetch(input, init)
  }))
  const fold = () => at(container, NAV)!.querySelector<HTMLButtonElement>('.fold-toggle')!
  try {
    fireEvent.click(fold()); fireEvent.click(fold()); fireEvent.click(fold()) // fold, unfold, fold
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(releases).toHaveLength(1))
    act(() => releases[0]()); await waitFor(() => expect(releases).toHaveLength(2))
    await settle()
    expect(fold().getAttribute('aria-expanded'), 'two saves still pending: the latest toggle stays drawn').toBe('false')
    act(() => releases[1]())
    await waitFor(() => expect(fake.world.state).toEqual([{ capsule: NAV, field: 'folded', profile: PROFILE, value: true, revision: 3 }]))
    await settle()
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryAllByRole('alert')).toEqual([])
  } finally { releases.forEach(release => release()); await settle() }
})

test.each(['tab', 'query'])(
  'a live refresh drops a removed page selected by %s, even if it later returns', async selection => {
    const source: FakeStore = { image: image(), values: [] }, fake = fakeStore(source)
    window.history.replaceState(null, '', query() + (selection === 'query' ? '&page=cas.pages.settings' : ''))
    vi.stubGlobal('fetch', fake.fetch)
    const { container } = render(<App />)
    await changed(container, 'Before live update')
    await settle()
    if (selection === 'tab') fireEvent.click(at(container, 'cas.header.settings')!)
    expect(at(container, 'cas.pages.settings')).not.toBeNull()
    const next = image('Selected page removed')
    for (const id of Object.keys(next.capsules))
      if (id === 'cas.pages.settings' || id.startsWith('cas.pages.settings.')) delete next.capsules[id]
    source.image = next; publish(fake, 4n, 4n)
    await changed(container, 'Selected page removed')
    expect(at(container, 'cas.pages.settings')).toBeNull()
    expect(at(container, 'cas.pages.home')).not.toBeNull()
    expect(screen.queryAllByRole('alert')).toEqual([])
    source.image = image('Removed page restored'); publish(fake, 5n, 5n)
    await changed(container, 'Removed page restored')
    expect(at(container, 'cas.pages.settings')).toBeNull()
    expect(at(container, 'cas.pages.home')).not.toBeNull()
  })

test('a live refresh can remove every page and later restore them without restoring the old selection', async () => {
  const { container, source, fake } = await start()
  fireEvent.click(at(container, 'cas.header.settings')!)
  const next = image('No pages remain')
  for (const id of Object.keys(next.capsules)) if (id.startsWith('cas.pages.')) delete next.capsules[id]
  source.image = next; publish(fake, 4n, 4n)
  await changed(container, 'No pages remain')
  expect(container.querySelector('[data-renderer="page"]')).toBeNull()
  // Goal 6: cas.floating's home was Home, so it now has nowhere to be drawn, and says so once on the app root.
  expect(screen.queryAllByRole('alert').map(alert => alert.textContent))
    .toEqual(['cas.floating: Placement names an unknown capsule or host.'])
  source.image = image('Pages restored'); publish(fake, 5n, 5n)
  await changed(container, 'Pages restored')
  expect(screen.queryAllByRole('alert')).toEqual([])
  expect(at(container, 'cas.pages.home')).not.toBeNull()
  expect(at(container, 'cas.pages.settings')).toBeNull()
})

test('fixture: the fake watcher subscribes the revision notice and sends its row on subscribe and on every change', async () => {
  const { watchRevision } = await import('./fixtures/live-connection')
  const { REVISION_QUERY } = await vi.importActual<typeof import('./store-watch')>('./store-watch')
  const rows: unknown[] = []
  let connected = 0
  const watcher = watchRevision(STORE, { connected: () => connected++, row: row => rows.push(row), lost: () => {} })
  await settle()
  expect(connected).toBe(1)
  expect(rows).toEqual([{ world_revision: 3, image_revision: 3 }])
  live.publish(4n, undefined)
  expect(rows).toEqual([{ world_revision: 3, image_revision: 3 }, { world_revision: 4, image_revision: null }])
  expect(live.connections[0].queries).toEqual([REVISION_QUERY])
  watcher.close()
  live.publish(5n, 5n)
  expect(rows).toHaveLength(2)
})

test.each(['http://127.0.0.1:3000', 'https://localhost:3299', 'http://[::1]:3299'])('Done 1: connects only to the accepted loopback store %s and subscribes only to its revision notice', async address => {
  const { fake } = await start({}, address)
  await waitFor(() => expect(live.connections).toHaveLength(1))
  const connection = live.connections[0]
  expect(new URL(connection.uri).origin).toBe(address)
  expect(connection.queries).toEqual(['store:read_world_revision'])
  // client_world: the world the app checks change sets against before sending them (goal 26b). effect_requests: the
  // command line, open in the side bar from the start (issue #659), lists the profile's requests awaiting approval (goal 25c).
  expect(fake.procedures().filter(p => !['app_image', 'setting_values', 'person_state', 'lasting', 'client_world', 'effect_requests'].includes(p!)), 'procedures beyond the load\'s').toEqual([])
  expect(fake.valueReads()).toEqual([[undefined, PROFILE]])
  expect(fake.stateReads()).toEqual([[PROFILE, undefined]])
})

test.each(['https://example.com', 'http://127.0.0.2:3000', 'http://localhost.example.com', 'http://user@localhost:3000'])('Done 1 edge: refused address %s causes neither HTTP nor socket access', async address => {
  const fake = fakeStore({ image: image(), values: [] })
  vi.stubGlobal('fetch', fake.fetch); window.history.replaceState(null, '', query(address))
  render(<App />)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/loopback/))
  expect(fake.calls).toEqual([]); expect(live.connections).toEqual([])
})

test('Done 2: an image revision rise rereads the image, profile values and person state and renders them', async () => {
  const { container, source, fake } = await start()
  const baseline = fake.calls.length
  source.image = image('New compiled screen')
  source.values = [stored(NAV, 'layout.thickness', 'personal', 280, { person: PROFILE })]
  fake.world.state = [{ capsule: NAV, field: 'folded', profile: PROFILE, value: true, revision: 1 }]
  publish(fake, 4n, 4n)
  await changed(container, 'New compiled screen')
  expect(at(container, NAV)?.style.width).toBe('280px')
  expect(at(container, NAV)?.querySelector('.fold-toggle')?.getAttribute('aria-expanded')).toBe('false')
  // Each revision reached also reads the world the app checks change sets against (goal 26b).
  await waitFor(() => expect(fake.procedures().slice(baseline).sort()).toEqual(['app_image', 'client_world', 'lasting', 'person_state', 'setting_values']))
  expect(fake.valueReads().at(-1)).toEqual([undefined, PROFILE])
  expect(fake.stateReads().at(-1)).toEqual([PROFILE, undefined])
})

test('Done 2: a world-only rise refreshes values and person state without reading the image', async () => {
  const { container, source, fake } = await start()
  const images = count(fake, 'app_image')
  source.values = [stored(NAV, 'layout.thickness', 'personal', 296, { person: PROFILE })]
  fake.world.state = [{ capsule: NAV, field: 'folded', profile: PROFILE, value: true, revision: 1 }]
  publish(fake, 4n, 3n)
  await waitFor(() => expect(at(container, NAV)?.style.width).toBe('296px'))
  expect(at(container, NAV)?.querySelector('.fold-toggle')?.getAttribute('aria-expanded')).toBe('false')
  expect(count(fake, 'app_image')).toBe(images)
  expect(fake.valueReads()).toHaveLength(2); expect(fake.stateReads()).toHaveLength(2)
})

test('Done 2 edge: image-only advancement is handled even when world_revision is unchanged', async () => {
  const { container, source, fake } = await start()
  // A write advanced the world; its asynchronous image emission catches up later.
  publish(fake, 4n, 3n)
  await waitFor(() => expect(fake.valueReads()).toHaveLength(2))
  source.image = image('Emission caught up')
  publish(fake, 4n, 4n)
  await changed(container, 'Emission caught up')
})

// #1118: the store re-emits the image after every save, but a save of values alone leaves its text as it was and keeps
// image_changed, so the page reads only the values; an image whose text changed moves image_changed and is read.
test('an image revision rise with the same image_changed reads the values without the image; a moved one reads it', async () => {
  live.latest = { worldRevision: 3n, imageRevision: 3n, imageChanged: 3n }
  const { container, source, fake } = await start()
  const images = count(fake, 'app_image')
  source.values = [stored(NAV, 'layout.thickness', 'personal', 296, { person: PROFILE })]
  fake.world.revision = 5
  act(() => live.publish(5n, 5n, 3n))
  await waitFor(() => expect(at(container, NAV)?.style.width).toBe('296px'))
  await settle()
  expect(count(fake, 'app_image'), 'the same text is not read again').toBe(images)
  source.image = image('Text changed')
  fake.world.revision = 6
  act(() => live.publish(6n, 6n, 6n))
  await changed(container, 'Text changed')
  expect(count(fake, 'app_image')).toBe(images + 1)
})

test('Done 2 edge: a revision arriving during initial load wins over the older startup response', async () => {
  const source: FakeStore = { image: image(), values: [] }, fake = fakeStore(source)
  let release!: () => void, captured = false
  const held = new Promise<void>(resolve => { release = resolve })
  window.history.replaceState(null, '', query())
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake.fetch(input, init)
    if (!captured && callOf(init) === 'app_image') { captured = true; await held }
    return response
  }))
  const { container } = render(<App />)
  try {
    await waitFor(() => expect(captured).toBe(true))
    source.image = image('Newer than startup'); publish(fake, 4n, 4n)
  } finally { release() }
  await changed(container, 'Newer than startup')
})

test('Done 2: duplicate or decreasing revisions cause no reread and no polling', async () => {
  const { fake } = await start()
  await waitFor(() => expect(live.connections[0]?.queries).toHaveLength(1))
  const baseline = fake.calls.length
  act(() => { live.publish(3n, 3n); live.publish(2n, 2n); live.publish(3n, 3n) })
  await settle(150)
  expect(fake.calls).toHaveLength(baseline)
})

test('Done 2: a burst coalesces to one reread of the newest image', async () => {
  const { container, source, fake } = await start()
  const baseline = fake.calls.length
  source.image = image('Newest burst')
  act(() => { live.publish(4n, 4n); live.publish(5n, 5n); live.publish(6n, 6n) })
  fake.world.revision = 6
  await changed(container, 'Newest burst'); await settle()
  // Each revision reached also reads the world the app checks change sets against (goal 26b).
  await waitFor(() => expect(fake.procedures().slice(baseline).sort()).toEqual(['app_image', 'client_world', 'lasting', 'person_state', 'setting_values']))
})

test('Done 2 edge: a newer revision arriving during a read is not lost or applied out of order', async () => {
  const { container, source, fake } = await start()
  const fetcher = fake.fetch
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  let captured = false
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetcher(input, init)
    if (!captured && callOf(init) === 'app_image') { captured = true; await held }
    return response
  }))
  source.image = image('Intermediate screen'); publish(fake, 4n, 4n)
  await waitFor(() => expect(captured).toBe(true))
  // Goal 21: a read lasting longer than state.loading_after_ms (300 ms by default) marks the capsules it draws loading.
  await waitFor(() => expect(at(container, HEADER)?.dataset.capsuleState).toBe('loading'), { timeout: 3000 })
  source.image = image('Newest in-flight screen')
  act(() => { live.publish(5n, 5n); live.publish(6n, 6n); live.publish(7n, 7n) })
  fake.world.revision = 7
  release()
  await changed(container, 'Newest in-flight screen'); await settle()
  expect(count(fake, 'app_image')).toBe(3) // startup, in-flight read, one catch-up
  expect(at(container, HEADER)?.dataset.capsuleState).toBeUndefined()
})

test('Done 3: rereading preserves the chosen page, open menu and its keyboard focus', async () => {
  const { container, source, fake } = await start()
  fireEvent.click(at(container, 'cas.header.settings')!)
  expect(at(container, 'cas.pages.settings')).not.toBeNull()
  fireEvent.contextMenu(at(container, NAV)!, { button: 2, clientX: 40, clientY: 40 })
  const menu = screen.getByRole('menu'), item = within(menu).getAllByRole('menuitem')[0]
  const focusedName = item.textContent
  act(() => item.focus())
  source.image = image('Updated with menu'); publish(fake, 4n, 4n)
  await changed(container, 'Updated with menu')
  expect(at(container, 'cas.pages.settings')).not.toBeNull()
  expect(screen.getByRole('menu').textContent).toBe(menu.textContent)
  expect(document.activeElement?.getAttribute('role')).toBe('menuitem')
  expect(document.activeElement?.textContent).toBe(focusedName)
})

test('Done 3: an open Help dialog and its focused control survive an image reread', async () => {
  const { container, source, fake } = await start()
  fireEvent.contextMenu(at(container, NAV)!, { button: 2 })
  fireEvent.click(screen.getByRole('menuitem', { name: /^Help/ }))
  const dialog = screen.getByRole('dialog'), close = within(dialog).getByRole('button', { name: 'Close' })
  act(() => close.focus())
  source.image = image('Updated with dialog'); publish(fake, 4n, 4n)
  await changed(container, 'Updated with dialog')
  expect(screen.getByRole('dialog').getAttribute('open')).not.toBeNull()
  expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
})

test('Done 3: keyboard focus on a surviving capsule stays there across an image reread', async () => {
  const { container, source, fake } = await start()
  act(() => at(container, NAV)!.focus())
  expect(document.activeElement?.getAttribute('data-capsule-id')).toBe(NAV)
  source.image = image('Updated with capsule focus'); publish(fake, 4n, 4n)
  await changed(container, 'Updated with capsule focus')
  expect(document.activeElement?.getAttribute('data-capsule-id')).toBe(NAV)
})

test('Done 3: an unsaved local fold survives refresh despite an older stored fold', async () => {
  const { container, source, fake } = await start()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (callOf(init) === 'apply_change_set') await held
    return fake.fetch(input, init)
  }))
  const fold = () => at(container, NAV)!.querySelector<HTMLButtonElement>('.fold-toggle')!
  fireEvent.click(fold()); expect(fold().getAttribute('aria-expanded')).toBe('false')
  fake.world.state = [{ capsule: NAV, field: 'folded', profile: PROFILE, value: false, revision: 1 }]
  source.image = image('Updated during unsaved fold'); publish(fake, 4n, 4n)
  try {
    await changed(container, 'Updated during unsaved fold')
    expect(fold().getAttribute('aria-expanded')).toBe('false')
  } finally { release(); await settle() }
})

test.each(['menu', 'dialog'] as const)('Done 3 edge: a disappeared capsule quietly drops its open %s', async kind => {
  const { container, source, fake } = await start()
  fireEvent.contextMenu(at(container, NAV)!, { button: 2 })
  if (kind === 'dialog') fireEvent.click(screen.getByRole('menuitem', { name: /^Help/ }))
  expect(screen.getByRole(kind)).toBeDefined()
  const next = image('Owner removed')
  for (const id of Object.keys(next.capsules)) if (id === NAV || id.startsWith(NAV + '.')) delete next.capsules[id]
  source.image = next; publish(fake, 4n, 4n)
  await changed(container, 'Owner removed')
  expect(at(container, NAV)).toBeNull(); expect(screen.queryByRole(kind)).toBeNull()
  expect(screen.queryAllByRole('alert')).toEqual([])
})

test('Done 3: a failed reread keeps the last good screen, reports one error and retries on the next rise', async () => {
  const { container, source, fake } = await start()
  const initial = count(fake, 'app_image')
  source.reply = { app_image: { status: 503, body: 'unavailable' } }; publish(fake, 4n, 4n)
  await waitFor(() => expect(count(fake, 'app_image')).toBe(initial + 1))
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
  expect(at(container, HEADER)?.textContent).toContain('Before live update')
  expect(screen.getByRole('alert').textContent).toMatch(/503|store|read/i)
  // Goal 21: the last good screen is stale until a read succeeds.
  expect(at(container, HEADER)?.dataset.capsuleState).toBe('stale')
  source.reply = undefined; source.image = image('Recovered screen'); publish(fake, 5n, 5n)
  await changed(container, 'Recovered screen'); expect(screen.queryAllByRole('alert')).toEqual([])
  expect(at(container, HEADER)?.dataset.capsuleState).toBeUndefined()
})

test('Done 3 edge: malformed person state fails the reread atomically and never publishes its new image', async () => {
  const { container, source, fake } = await start()
  const initial = count(fake, 'app_image')
  source.image = image('Must not be published')
  source.reply = { person_state: { body: JSON.stringify([{ capsule: NAV, field: 'folded', profile: 'someone_else', value: 'true', revision: 1 }]) } }
  publish(fake, 4n, 4n)
  await waitFor(() => expect(count(fake, 'app_image')).toBe(initial + 1))
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
  expect(at(container, HEADER)?.textContent).toContain('Before live update')
  expect(at(container, HEADER)?.textContent).not.toContain('Must not be published')
})

test('Done 4: connection loss shows a non-modal status, backs off and catches a missed revision after reconnect', async () => {
  const { container, source, fake } = await start()
  await waitFor(() => expect(live.connections).toHaveLength(1))
  vi.useFakeTimers()
  act(() => live.connections[0].lose())
  expect(screen.getByRole('status').textContent).toMatch(/connect|offline|retry/i)
  expect(screen.queryByRole('dialog')).toBeNull(); expect(at(container, HEADER)).not.toBeNull()
  expect(at(container, HEADER)?.dataset.capsuleState).toBe('stale') // goal 21: stale while disconnected
  expect(live.connections).toHaveLength(1) // no immediate reconnect loop
  source.image = image('Changed while offline'); publish(fake, 8n, 8n)
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(live.connections).toHaveLength(2)
  vi.useRealTimers()
  await changed(container, 'Changed while offline')
  expect(screen.queryByRole('status')).toBeNull()
  expect(at(container, HEADER)?.dataset.capsuleState).toBeUndefined()
  for (const connection of live.connections) {
    expect(new URL(connection.uri.replace(/^ws/, 'http')).origin).toBe(STORE)
    expect(connection.queries).toHaveLength(1)
    expect(connection.queries[0]).toMatch(/world_revision/)
  }
})

test('Done 4 edge: an initial connection error leaves the screen usable and shows a status note', async () => {
  // Ticket 2435: the first retry is due 0.5 to 1 s after the failure, which a loaded runner can reach before a real-timer
  // wait reads. Fake timers would also stop testing-library's own setTimeout(0) drain, so this holds back only the
  // retry's timer and fires it by hand when the test says. With Math.random at 0.5 the first delay is exactly 750 ms
  // (1000 * (0.5 + 0.5 / 2)); no other timer in the page or in testing-library uses that value.
  const real = globalThis.setTimeout.bind(globalThis), held: (() => void)[] = []
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (typeof handler === 'function' && ms === 750) { held.push(() => handler(...args)); return 0 as unknown as ReturnType<typeof setTimeout> }
    return real(handler, ms, ...args)
  }) as typeof setTimeout)
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  live.failNextConnect = true
  const { container } = await start()
  await waitFor(() => expect(live.connections).toHaveLength(1))
  expect(held, 'the first retry is scheduled and not yet due').toHaveLength(1)
  expect(live.connections, 'so exactly one connection exists').toHaveLength(1)
  expect(screen.getByRole('status')).toBeDefined()
  expect(at(container, HEADER)?.textContent).toContain('Before live update')
  expect(screen.queryByRole('dialog')).toBeNull()
  // The first retry fires and connects: the screen stays usable and the note goes.
  await act(async () => { held.shift()!() })
  await waitFor(() => expect(live.connections).toHaveLength(2))
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  expect(at(container, HEADER)?.textContent).toContain('Before live update')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Done 4 edge: repeated connection errors increase retry delays and unmount cancels retries', async () => {
  const { unmount } = await start()
  await waitFor(() => expect(live.connections).toHaveLength(1))
  vi.useFakeTimers(); vi.setSystemTime(0); vi.spyOn(Math, 'random').mockReturnValue(0.5); live.failNextConnect = true
  act(() => live.connections[0].lose())
  await act(async () => { await vi.advanceTimersToNextTimerAsync() })
  expect(live.connections).toHaveLength(2)
  const firstDelay = Date.now()
  live.failNextConnect = true
  await act(async () => { await vi.advanceTimersToNextTimerAsync() })
  expect(live.connections).toHaveLength(3)
  expect(Date.now() - firstDelay).toBeGreaterThan(firstDelay)
  unmount()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(live.connections).toHaveLength(3)
})

test('Done 3 edge: a removed capsule loses its local fold even if its id later reappears', async () => {
  const local = image()
  setFixed(local.capsules[NAV], 'state.fold_kept', 'none')
  const { container, source, fake } = await start({ image: local })
  fireEvent.click(at(container, NAV)!.querySelector('.fold-toggle')!)
  expect(at(container, NAV)!.querySelector('.fold-toggle')!.getAttribute('aria-expanded')).toBe('false')
  const removed = image('Removed folded capsule')
  for (const id of Object.keys(removed.capsules)) if (id === NAV || id.startsWith(NAV + '.')) delete removed.capsules[id]
  source.image = removed; publish(fake, 4n, 4n)
  await changed(container, 'Removed folded capsule')
  expect(at(container, NAV)).toBeNull()
  source.image = local; publish(fake, 5n, 5n)
  await changed(container, 'Before live update')
  expect(at(container, NAV)!.querySelector('.fold-toggle')!.getAttribute('aria-expanded')).toBe('true')
})

test('Done 4: without store the static image is loaded and no connection is constructed', async () => {
  window.history.replaceState(null, '', '/?image=/static.json')
  const fetcher = vi.fn(async () => new Response(JSON.stringify(image())))
  vi.stubGlobal('fetch', fetcher)
  const { container } = render(<App />)
  await changed(container, 'Before live update')
  expect(live.connections).toEqual([]); expect(fetcher).toHaveBeenCalledTimes(1)
})

test('Done 1/4 edge: unmount closes the connection and later revisions cannot start reads or reconnect', async () => {
  const { fake, unmount } = await start()
  await waitFor(() => expect(live.connections).toHaveLength(1))
  const connection = live.connections[0], baseline = fake.calls.length
  vi.useFakeTimers()
  unmount(); expect(connection.isActive).toBe(false)
  // A socket's queued close notification can arrive after effect cleanup.
  act(() => { connection.lose(); live.publish(10n, 10n) })
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(fake.calls).toHaveLength(baseline); expect(live.connections).toHaveLength(1)
})

test('Done 5: local-store documentation explains live revisions, static mode, reconnect and the Convex store', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const section = (await readFile('README.md', 'utf8')).split('### Start against a local store')[1]?.split('\n## ')[0] ?? ''
  expect(section).toMatch(/world_revision/); expect(section).toMatch(/image_revision/)
  expect(section).toMatch(/person.state/i); expect(section).toMatch(/stored values|setting_values/i)
  expect(section).toMatch(/live|without.*reload/i); expect(section).toMatch(/reconnect|backoff/i)
  expect(section).toMatch(/without.*store|static/i)
  expect(section).toMatch(/Convex/); expect(section).toMatch(/read_world_revision/)
})

// Goal 20 (REQ-0010): a running app keeps the type versions it started on until it restarts. A new image whose
// capsules are pinned to a newer version of their type keeps those capsules as drawn, says the type is waiting for a
// restart, and still takes every other change and the stored values live; a restart takes the new type.
test('a newer type version waits for a restart while values and other changes still arrive live', async () => {
  const { container, source, fake } = await start()
  const width = at(container, NAV)?.style.width
  const bumped = image('Other changes arrive')
  // A type revision re-puts every capsule of that type at its next revision, pinned to the new version.
  revisedType(bumped, bumped.capsules[NAV].declaration.type.id, 2)
  setFixed(bumped.capsules[NAV], 'layout.thickness', 300)
  source.image = bumped
  publish(fake, 4n, 4n)
  await changed(container, 'Other changes arrive')
  expect(at(container, NAV)?.style.width).toBe(width)
  // The kept bars' children still find their homes: nothing shows a placement or runtime error.
  expect(container.querySelector('.capsule-error')).toBeNull()
  expect(container.querySelector('.live-waiting')?.textContent).toBe('A newer type is waiting for a restart: bar revision 2. Their capsules stay as they are until you reload the app.')
  // A stored value still reaches the kept capsule.
  source.values = [stored(NAV, 'layout.thickness', 'personal', 320, { person: PROFILE })]
  publish(fake, 5n, 4n)
  await waitFor(() => expect(at(container, NAV)?.style.width).toBe('320px'))
  // A restart takes the new type: its own value draws, and nothing waits.
  cleanup()
  source.values = []
  const restarted = render(<App />)
  await waitFor(() => expect(at(restarted.container, NAV)?.style.width).toBe('300px'))
  expect(restarted.container.querySelector('.live-waiting')).toBeNull()
})

// keptTypes on its own (goal 20 review): which entries it keeps, what waits, and the image the runtime gets.
const BAR = 'bar'
function revised(source: AppImage, type: string, version: number, change?: (image: AppImage) => void) {
  const result = revisedType(structuredClone(source), type, version)
  change?.(result)
  return result
}
// Every revision pin in an image names the revision of the entry it holds (what the app's home check and the runtime's
// member checks need).
function pinsDisagree(image: AppImage) {
  const wrong: string[] = []
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) { value.forEach((item, index) => walk(item, `${path}/${index}`)); return }
    if (value === null || typeof value !== 'object') return
    const fields = value as Record<string, unknown>
    if (typeof fields.capsule === 'string' && typeof fields.revision === 'number' && !('component' in fields)
      && image.capsules[fields.capsule] && image.capsules[fields.capsule].declaration.revision !== fields.revision) wrong.push(path)
    for (const [key, item] of Object.entries(fields)) walk(item, `${path}/${key}`)
  }
  walk(image.capsules, '')
  return wrong
}
const given = (image: AppImage) => givenImage(image) as AppImage
async function indexed(raw: AppImage) { raw.built_against = { ...raw.built_against, schema_index: [...await schemaDigests(raw)][0] }; return readImage(raw) }

test('keptTypes starts on the newest version of each type, takes a type new since then as it comes, and commits nothing itself', async () => {
  const first = await readImage(image())
  const empty = new Map<string, number>()
  const start = await keptTypes(empty, undefined, first)
  expect(empty.size).toBe(0)
  expect(start.compiled).toBe(first)
  expect(start.waiting).toEqual([])
  expect(start.started.get(BAR)).toBe(first.capsules[NAV].declaration.type.version)
  // A type the app hasn't seen arrives at version 3: drawn as it comes, nothing waits.
  const withNew = await readImage(revised(given(first), 'live.fresh', 3, raw => {
    raw.capsules['live.fresh.one'] = { ...structuredClone(raw.capsules[HEADER]), declaration: { ...structuredClone(raw.capsules[HEADER].declaration), id: 'live.fresh.one', type: { id: 'live.fresh', version: 3 } } }
  }))
  const later = await keptTypes(start.started, first, withNew)
  expect(later.waiting).toEqual([])
  expect(later.started.get('live.fresh')).toBe(3)
  expect(later.compiled).toBe(withNew)
})

test('keptTypes keeps drawn entries through two revisions, draws a capsule new at the newer version, drops a deleted one, and hands the runtime the kept entries', async () => {
  const first = await readImage(image())
  const { started } = await keptTypes(new Map(), undefined, first)
  const bars = Object.keys(first.capsules).filter(id => first.capsules[id].declaration.type.id === BAR)
  const gone = bars.find(id => id !== NAV)!
  const two = await readImage(revised(given(first), BAR, 2, raw => { setFixed(raw.capsules[NAV], 'layout.thickness', 300) }))
  const kept = await keptTypes(started, first, two)
  expect(kept.waiting).toEqual([{ type: BAR, version: 2 }])
  expect(pinsDisagree(given(two))).toEqual([])
  expect(pinsDisagree(given(kept.compiled))).toEqual([])
  expect(kept.compiled.capsules[NAV].declaration.type.version).toBe(1)
  expect((given(kept.compiled).capsules[NAV] as unknown as { declaration: { type: { version: number } } }).declaration.type.version).toBe(1)
  // Revised again, with one capsule of the type deleted and one new: v1 stays drawn, v3 waits.
  const three = await readImage(revised(given(first), BAR, 3, raw => {
    delete raw.capsules[gone]
    raw.capsules['live.bar.new'] = { ...structuredClone(raw.capsules[NAV]), declaration: { ...structuredClone(raw.capsules[NAV].declaration), id: 'live.bar.new' } }
  }))
  const again = await keptTypes(kept.started, kept.compiled, three)
  expect(again.waiting).toEqual([{ type: BAR, version: 3 }])
  expect(again.compiled.capsules[NAV].declaration.type.version).toBe(1)
  expect(again.compiled.capsules[gone]).toBeUndefined()
  expect(again.compiled.capsules['live.bar.new'].declaration.type.version).toBe(3)
  expect(pinsDisagree(given(again.compiled))).toEqual([])
})

test('keptTypes works the schema index out again when a kept entry uses a value kind the newer image dropped', async () => {
  // A small image whose kinds come from its capsules alone, so one state field decides a kind.
  const small = (raw: AppImage) => {
    raw.settings = {}
    for (const id of Object.keys(raw.capsules)) if (id !== 'cas.app' && id !== NAV && id !== HEADER) delete raw.capsules[id]
    return raw
  }
  const base = small(image())
  // A kind whose schema the small image doesn't need yet.
  const used = imageKinds(base), needs = (kinds: Set<string>) => schemaIds(kinds).length
  const unused = Object.keys(kindSchemas).find(kind => needs(new Set([...used, kind])) > needs(used))!
  expect(unused).toBeDefined()
  const before = structuredClone(base)
  const declaration = before.capsules[NAV].declaration as unknown as { state_fields?: Record<string, unknown> }
  declaration.state_fields = { ...declaration.state_fields, marked: { value_type: { kind: unused }, default: {}, lifetime: 'session', audience: 'local' } }
  expect(needs(imageKinds(before))).toBeGreaterThan(needs(used))
  const first = await indexed(before)
  const { started } = await keptTypes(new Map(), undefined, first)
  const next = await indexed(revised(base, BAR, 2))
  expect(next.built_against.schema_index).not.toBe(first.built_against.schema_index)
  const kept = await keptTypes(started, first, next)
  expect((kept.compiled.capsules[NAV].declaration as unknown as { state_fields?: Record<string, unknown> }).state_fields?.marked).toBeDefined()
  expect((await schemaDigests(given(kept.compiled))).has(kept.compiled.built_against.schema_index)).toBe(true)
})
