// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// trace: REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: REQ-0038 TST-0023
// Ticket 2580: named layouts from the default menu. The pure parts first: the name rules, the entries a saved layout
// records, the save change set (which capc accepts against the CAS world), the apply plan and the preview
// image. Then the app against a fake store at profile ann: Layouts after Move with Save layout and ann's layouts by
// name, the lock's reason on them, Save layout's dialog and its one put, a preview on focus or hover that writes nothing,
// and an apply that writes one change set, or, refused, leaves the shell as it was with the reason on the app. CAS's
// navigation bar (a left bar whose layout.thickness jsdom draws as its inline width) is the capsule a layout moves.
// Goal 10 adds the store address's layout-switch fault: an apply the store refuses part way, its code on the app.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { App, ImageView } from './App'
import type { AppImage, Fields } from './image'
import { applyPlan, faulted, fittingEntries, heldSwitch, layoutCapsule, layoutEntries, nameReason, ownLayouts, steppedLayout, withLayout, type NamedLayout } from './layouts'
import { saveLayout, type StoredValue } from './store'
import { setFixed } from './fixtures/compiled'
import { DB, STORE, fakeStore, stored, type FakeStore } from './fixtures/store'
import { live } from './fixtures/live-connection'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const ROOT = 'cas.app', BAR = 'cas.sidebar', TAB = 'cas.navigation.home', ANN = 'ann'
const T = 'layout.thickness', ORDER = 'placement.order', OPACITY = 'appearance.opacity'
const MORNING = 'layouts.ann.morning'
// A layout capsule in the image as capc compiles one, cloned from CAS's own (Ann's Evening, over example capsules).
function image(layouts: { id: string; name: string; entries: Fields[]; owner?: string }[] = [], values: Record<string, unknown> = {}) {
  const copy = structuredClone(cas) as unknown as AppImage
  for (const [key, value] of Object.entries(values)) setFixed(copy.capsules[ROOT], key, value)
  // Issue #659: the shell's Edit layout switch locks CAS too; it follows the app's lock here, off unless a test sets it.
  setFixed(copy.capsules['cas.shell'], 'layout.locked', values['layout.locked'] ?? false)
  for (const { id, name, entries, owner = ANN } of layouts) {
    const capsule = structuredClone(copy.capsules['layouts.ann.evening']) as unknown as Fields
    const declaration = capsule.declaration as Fields
    Object.assign(declaration, { id, layout: { name, entries }, owner: { kind: 'person', id: owner } })
    capsule.source = { capsule: id, path: '' }
    copy.capsules[id] = capsule as unknown as AppImage['capsules'][string]
  }
  return copy
}
const morning = (thickness = 400) => ({ id: MORNING, name: 'Morning', entries: [{ capsule: BAR, setting: T, value: thickness }] })
const mine = (setting: string, value: unknown, capsule = BAR, revision = 1) =>
  stored(capsule, setting, 'personal', value, { person: ANN, changed_by: ANN, revision })

beforeEach(async () => {
  live.reset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440); vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, '', '/')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

async function start(source: FakeStore, extra = '') {
  const fake = fakeStore(source)
  history.replaceState(null, '', `/?store=${encodeURIComponent(STORE)}&db=${DB}&profile=${ANN}${extra}`)
  vi.stubGlobal('fetch', fake.fetch)
  const view = render(<App />)
  await waitFor(() => expect(bar(view.container)).not.toBeNull())
  return { ...view, fake }
}
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
const bar = (container: HTMLElement) => at(container, BAR)
const width = (container: HTMLElement) => bar(container).style.width
const menus = () => screen.queryAllByRole('menu')
const names = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map(item => item.querySelector('.menu-label')?.textContent)
const entry = (menu: HTMLElement, name: string) => within(menu).getAllByRole('menuitem').find(item =>
  item.querySelector('.menu-label')?.textContent === name)!
const press = (key: string, extra: Record<string, unknown> = {}) => fireEvent.keyDown(document.activeElement!, { key, ...extra })
// The capsule's menu by right-click, then its Layouts submenu.
function layoutsMenu(container: HTMLElement, id = BAR) {
  fireEvent.contextMenu(at(container, id), { button: 2 })
  fireEvent.click(entry(menus()[0], 'Layouts'))
  return menus()[1]
}
const alerts = (container: HTMLElement) => [...at(container, ROOT).querySelectorAll(':scope > [role="alert"]')].map(a => a.textContent ?? '')

test('D2 a layout name is refused when empty, over 80 characters or one the person already has, in any case', () => {
  const shown = image([morning()]), layouts = ownLayouts(shown, ANN)
  expect(nameReason(shown, 'en-GB', '', layouts)).toBe('Give the layout a name.')
  expect(nameReason(shown, 'en-GB', '   ', layouts)).toBe('Give the layout a name.')
  expect(nameReason(shown, 'en-GB', 'x'.repeat(80), layouts)).toBeUndefined()
  expect(nameReason(shown, 'en-GB', 'x'.repeat(81), layouts)).toBe('A layout name can be at most 80 characters.')
  expect(nameReason(shown, 'en-GB', '😀'.repeat(80), layouts), 'characters, not UTF-16 units or bytes').toBeUndefined()
  expect(nameReason(shown, 'en-GB', ` ${'x'.repeat(80)} `, layouts), 'the name is trimmed first').toBeUndefined()
  expect(nameReason(shown, 'en-GB', 'morning', layouts)).toBe('You already have a layout called Morning.')
  expect(nameReason(shown, 'en-GB', ' Evening ', layouts)).toBe('You already have a layout called Evening.')
  expect(nameReason(shown, 'en-GB', 'Night', layouts)).toBeUndefined()
  // Another person's layout of the same name doesn't count.
  expect(nameReason(image([{ ...morning(), id: 'layouts.bob.morning', owner: 'bob' }]), 'en-GB', 'Morning',
    ownLayouts(image([{ ...morning(), id: 'layouts.bob.morning', owner: 'bob' }]), ANN))).toBeUndefined()
})

test('D1 the person\'s layouts are theirs alone, by name', () => {
  const shown = image([morning(), { id: 'layouts.bob.night', name: 'Night', entries: [], owner: 'bob' },
    { id: 'layouts.ann.aa', name: 'Afternoon', entries: [] }])
  expect(ownLayouts(shown, ANN).map(l => [l.id, l.name])).toEqual([
    ['layouts.ann.aa', 'Afternoon'], ['layouts.ann.evening', 'Evening'], [MORNING, 'Morning']])
  expect(ownLayouts(shown, 'bob').map(l => l.name)).toEqual(['Night'])
})

const values: StoredValue[] = [
  mine(T, 300, BAR, 2), mine(ORDER, 3, TAB), mine(OPACITY, 50), mine('layout.locked', true, ROOT),
  mine(ORDER, 2, 'gone.capsule'), mine(T, 99999, 'cas.bar.right'),
  stored(BAR, 'layout.edge', 'shared', 'right') as unknown as StoredValue,
  stored(BAR, 'layout.edge', 'personal', 'right', { person: 'bob' }) as unknown as StoredValue,
] as StoredValue[]

test('D2 a saved layout records the person\'s own stored values of the layout settings and nothing else', () => {
  expect(layoutEntries(image(), values, ANN)).toEqual([{ capsule: TAB, setting: ORDER, value: 3 }, { capsule: BAR, setting: T, value: 300 }])
})

test('D2 Save layout writes one change set: one put of a layout capsule the person owns, which capc accepts', async () => {
  const sent: string[] = []
  const fetcher = async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).args[0].change_set)
    return new Response(JSON.stringify({ status: 'success', value: null }))
  }
  const shown = image(), { capsule, text } = layoutCapsule(shown, 'en-GB', ANN, 'Desk', layoutEntries(shown, values, ANN), 1793059200000, 'desk')
  await saveLayout({ store: STORE, db: DB, profile: ANN }, 0, capsule, text, 'Save layout Desk', fetcher)
  expect(sent).toHaveLength(1)
  const change = JSON.parse(sent[0])
  expect(change).toMatchObject({ schema: 'capsuleer/change-set@1', made_by: { kind: 'person', id: ANN }, base_world_revision: 0,
    check_only: false, delete: [], state: [], text: { 'en-GB': { 'capsule.layouts.desk.title': 'Desk' } } })
  expect(change.set ?? [], 'nothing else is written').toEqual([])
  expect(change.reset ?? []).toEqual([])
  expect(change.put).toEqual([{ replaces_revision: null, capsule: {
    schema: 'capsuleer/capsule@1', id: 'layouts.desk', type: { id: 'layout', version: 1 }, revision: 1,
    owner: { kind: 'person', id: ANN }, origin: { made_by: { kind: 'person', id: ANN }, created_ms: 1793059200000 },
    text: { title_key: 'capsule.layouts.desk.title', intent: 'Keeps the layout Desk so it can be applied again in one step.',
      description: 'A named layout: the placement and layout values its owner held when they saved it, applied together as their own.' },
    layout: { name: 'Desk', entries: [{ capsule: TAB, setting: ORDER, value: 3 }, { capsule: BAR, setting: T, value: 300 }] } } }])
  // A layout naming a setting it doesn't record is refused by the same checker, so the acceptance has teeth.
  const outside = structuredClone(change)
  outside.put[0].capsule.layout.entries.push({ capsule: BAR, setting: OPACITY, value: 50 })
  // capc, over the CAS world the entries name.
  const [accepted, refused] = await capc(change, outside)
  expect(accepted).toEqual([])
  expect(refused.join()).toContain('is not a placement or layout setting')
})

// Review round 2 (task-2604-finding-1): a profile is any string a person id allows, and the layout's id once held it,
// so a profile with capitals, spaces or dots made a capsule id the checkers refuse and Save layout always failed. The
// id is layouts.<uuid> now, whoever saves it.
test('D2 a layout saved by any profile a person id allows has a capsule id capc accepts', async () => {
  const shown = image(), profiles = ['Ann', 'Ann Smith', 'ann.o\'neil', 'Zoë', 'x'.repeat(128)], changes: unknown[] = []
  for (const profile of profiles) {
    const own = values.map(v => v.person === ANN ? { ...v, person: profile } : v)
    const { capsule, text } = layoutCapsule(shown, 'en-GB', profile, 'Desk', layoutEntries(shown, own, profile))
    expect(String(capsule.id)).toMatch(/^layouts\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(capsule.owner).toEqual({ kind: 'person', id: profile })
    expect((capsule.layout as Fields).entries, profile).toHaveLength(2)
    const change = { schema: 'capsuleer/change-set@1', id: 'layouts.probe', made_by: { kind: 'person', id: profile },
      intent: 'Save layout Desk', base_world_revision: 0, check_only: true, put: [{ capsule, replaces_revision: null }],
      delete: [], text, state: [] }
    changes.push(change)
  }
  const verdicts = await capc(...changes)
  profiles.forEach((profile, i) => expect(verdicts[i], profile).toEqual([]))
})

// capc's verdict on change sets over the CAS world: capc's baseline (the catalogues and the valid examples) with the CAS
// frame, which the layouts' entries name, as capc emits CAS's image. One check-batch run checks each change set on its
// own; each refusal reads `code capsule path: message`.
interface Run { status: number | null; stdout: string; stderr: string; error?: Error }
async function capc(...changes: unknown[]): Promise<string[][]> {
  const fs = await vi.importActual<{ readdirSync: (path: string) => string[]; mkdtempSync: (prefix: string) => string;
    writeFileSync: (path: string, text: string) => void; rmSync: (path: string, options: object) => void }>('node:fs')
  const { spawnSync } = await vi.importActual<{ spawnSync: (command: string, args: string[], options: object) => Run }>('node:child_process')
  const { tmpdir } = await vi.importActual<{ tmpdir: () => string }>('node:os')
  const { join } = await vi.importActual<{ join: (...parts: string[]) => string }>('node:path')
  const frame = join(REPO, 'packages/cas/frame')
  const files = fs.readdirSync(frame).filter(f => f.endsWith('.json')).sort().map(f => join(frame, f))
  const dir = fs.mkdtempSync(join(tmpdir(), 'capsuleer-layouts-'))
  try {
    const trials = changes.map((change, i) => {
      const path = join(dir, `save-layout-${i}.json`)
      fs.writeFileSync(path, JSON.stringify(change))
      return JSON.stringify([[...files, path], 0]) + '\n'
    })
    const run = spawnSync(binary, ['check-batch'], { cwd: REPO, input: trials.join(''), encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 })
    expect(run.error).toBeUndefined()
    expect(run.status, run.stderr).toBe(0)
    return run.stdout.trim().split('\n').map(line => (JSON.parse(line).refusals as Fields[])
      .map(d => `${String(d.code)} ${String(d.capsule)} ${String(d.path)}: ${String(d.message)}`))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
// Tests run from app/; capc is built once for the file (cargo build is a no-op when it's current). Where cargo itself
// isn't installed, the capc already in the target folder is used. The hook's limit covers a first build, not a check.
let REPO = '', binary = ''
beforeAll(async () => {
  const { cwd, env, platform } = await vi.importActual<{ cwd: () => string; env: Record<string, string | undefined>; platform: string }>('node:process')
  const { spawnSync } = await vi.importActual<{ spawnSync: (command: string, args: string[], options: object) => Run }>('node:child_process')
  const { existsSync } = await vi.importActual<{ existsSync: (path: string) => boolean }>('node:fs')
  REPO = `${cwd()}/..`
  const build = spawnSync('cargo', ['build', '--offline', '--quiet', '-p', 'capsule-compiler', '--bin', 'capc'],
    { cwd: REPO, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  if (!build.error) expect(build.status, build.stderr).toBe(0)
  binary = `${env.CARGO_TARGET_DIR ?? `${REPO}/target`}/debug/capc${platform === 'win32' ? '.exe' : ''}`
  expect(existsSync(binary), `capc at ${binary}`).toBe(true)
}, 600_000)

test('D4 applying sets each entry as the person\'s own at the revision it replaces and resets their other layout values', () => {
  const layout: NamedLayout = { id: MORNING, name: 'Morning', entries: [{ capsule: BAR, setting: T, value: 400 },
    { capsule: 'cas.navigation.settings', setting: ORDER, value: 0 }] }
  expect(applyPlan(image(), layout, values, ANN)).toEqual({
    set: [{ capsule: BAR, setting: T, value: 400, replaces_revision: 2 },
      { capsule: 'cas.navigation.settings', setting: ORDER, value: 0, replaces_revision: null }],
    // Not appearance.opacity, layout.locked, a shared value or another person's: only the person's layout values.
    reset: [{ capsule: TAB, setting: ORDER, revision: 1 }, { capsule: 'gone.capsule', setting: ORDER, revision: 1 },
      { capsule: 'cas.bar.right', setting: T, revision: 1 }],
  })
})

test('D3 the preview image draws the layout\'s values in place of the person\'s own and leaves the image as it was', async () => {
  const { withStoredValues } = await import('./store')
  const own = withStoredValues(image(), [mine(T, 300), mine(ORDER, 3, TAB), mine(OPACITY, 50)] as StoredValue[], ANN).image
  const before = JSON.stringify(own)
  const shown = withLayout(own, [{ capsule: BAR, setting: T, value: 400 }], ANN)
  expect(shown.capsules[BAR].settings[T].layers?.personal?.value).toBe(400)
  expect(Object.hasOwn(shown.capsules[TAB].settings[ORDER].layers?.personal ?? {}, 'value'), 'the person\'s other layout value is gone').toBe(false)
  expect(shown.capsules[BAR].settings[OPACITY].layers?.personal?.value, 'a value a layout doesn\'t record stays').toBe(50)
  expect(JSON.stringify(own)).toBe(before)
})

// Ticket 2658: a layout saved before one of its capsules was deleted, a setting retired or a value stopped fitting keeps
// those entries, and the checkers refuse a change set that writes them. Saving, applying and previewing keep only the
// entries the image as it is now can take, by the one rule.
const kept = { capsule: BAR, setting: T, value: 400 }, tab = { capsule: TAB, setting: ORDER, value: 1 }
const gone = { capsule: 'gone.capsule', setting: ORDER, value: 2 }, retired = { capsule: BAR, setting: 'layout.retired', value: 1 }
const misfit = { capsule: TAB, setting: T, value: 'wide' }
test('2658 a layout keeps only the entries the image can take: its capsule, a defined setting and a value that fits', () => {
  expect(fittingEntries(image(), [kept, gone, retired, misfit, tab])).toEqual([kept, tab])
  expect(fittingEntries(image(), [kept, tab]), 'all kept').toEqual([kept, tab])
  expect(fittingEntries(image(), [gone, retired, misfit])).toEqual([])
  // A capsule deleted from the image after the layout was saved: the same entry is kept until then.
  const deleted = image(); delete deleted.capsules[TAB]
  expect(fittingEntries(deleted, [kept, tab])).toEqual([kept])
  // Save layout records by the same rule.
  expect(layoutEntries(deleted, [mine(T, 400), mine(ORDER, 1, TAB)] as StoredValue[], ANN)).toEqual([kept])
})

test('2658 applying sets only the entries the image can take and resets the person\'s other layout values', () => {
  const layout: NamedLayout = { id: MORNING, name: 'Morning', entries: [kept, gone, retired, misfit, tab] }
  const held = [mine(T, 300, BAR, 2), mine(ORDER, 2, 'gone.capsule'), mine(T, 250, TAB, 4), mine(OPACITY, 50)] as StoredValue[]
  expect(applyPlan(image(), layout, held, ANN)).toEqual({
    set: [{ ...kept, replaces_revision: 2 }, { ...tab, replaces_revision: null }],
    reset: [{ capsule: 'gone.capsule', setting: ORDER, revision: 1 }, { capsule: TAB, setting: T, revision: 4 }],
  })
  expect(layout.entries, 'the layout itself is left as saved').toEqual([kept, gone, retired, misfit, tab])
  // None of its entries left: it resets the person's layout values, as an empty layout does.
  const none: NamedLayout = { id: MORNING, name: 'Morning', entries: [gone, retired, misfit] }
  expect(applyPlan(image(), none, held, ANN)).toEqual(applyPlan(image(), { ...none, entries: [] }, held, ANN))
  expect(applyPlan(image(), none, held, ANN).set).toEqual([])
  expect(applyPlan(image(), none, held, ANN).reset).toHaveLength(3)
})

test('2658 the preview draws the entries the image can take and none it can\'t', async () => {
  const { withStoredValues } = await import('./store')
  const own = withStoredValues(image(), [mine(T, 300), mine(ORDER, 3, TAB)] as StoredValue[], ANN).image
  const shown = withLayout(own, [kept, gone, retired, misfit], ANN)
  expect(shown.capsules[BAR].settings[T].layers?.personal?.value).toBe(400)
  expect(Object.hasOwn(shown.capsules[TAB].settings[T].layers?.personal ?? {}, 'value'), 'the misfit isn\'t drawn').toBe(false)
  expect(Object.hasOwn(shown.capsules, 'gone.capsule')).toBe(false)
  expect(Object.hasOwn(shown.capsules[BAR].settings, 'layout.retired')).toBe(false)
})

test("a layout can't hide what Hide can't: its hide of a protected or unremovable capsule is left out, the rest applies", async () => {
  const { withStoredValues } = await import('./store')
  const { resolvedSetting } = await import('./image')
  const TREE = 'cas.pages.map.tree', FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown'
  const hideTree = { capsule: TREE, setting: SHOWN, value: false }, hideFixed = { capsule: FIXED, setting: SHOWN, value: false }
  const hideTab = { capsule: TAB, setting: SHOWN, value: false }
  const layout: NamedLayout = { id: MORNING, name: 'Morning', entries: [kept, hideTree, hideFixed, hideTab] }
  expect(applyPlan(image(), layout, [], ANN).set).toEqual([{ ...kept, replaces_revision: null }, { ...hideTab, replaces_revision: null }])
  const shown = withLayout(image(), layout.entries, ANN), drawn = (id: string) => resolvedSetting(shown, shown.capsules[id], SHOWN)?.value
  expect([drawn(TREE), drawn(FIXED), drawn(TAB)]).toEqual([true, true, false])
  expect(shown.capsules[BAR].settings[T].layers?.personal?.value).toBe(400)
  // A protected capsule the person hid before it was protected is already hidden, so the layout's hide of it still applies.
  const hidden = withStoredValues(image(), [mine(SHOWN, false, TREE, 3)] as StoredValue[], ANN).image
  expect(applyPlan(hidden, layout, [mine(SHOWN, false, TREE, 3)] as StoredValue[], ANN).set)
    .toEqual([{ ...kept, replaces_revision: null }, { ...hideTree, replaces_revision: 3 }, { ...hideTab, replaces_revision: null }])
  // The tree shown only by the person's own true over a shared false: no layout resets that value, so none hides it.
  const over = [stored(TREE, SHOWN, 'shared', false), mine(SHOWN, true, TREE, 2)] as StoredValue[]
  const restored = withStoredValues(image(), over, ANN).image
  for (const entries of [[kept], [kept, hideTree]]) {
    const plan = applyPlan(restored, { id: MORNING, name: 'Morning', entries }, over, ANN)
    expect(plan).toEqual({ set: [{ ...kept, replaces_revision: null }], reset: [] })
    const drawnOver = withLayout(restored, entries, ANN)
    expect(resolvedSetting(drawnOver, drawnOver.capsules[TREE], SHOWN)?.value).toBe(true)
  }
})

test('D1 the default menu offers Layouts after Move, by pointer and keyboard, on every capsule', async () => {
  const view = await start({ image: image([morning(), { id: 'layouts.bob.night', name: 'Night', entries: [], owner: 'bob' }]), values: [] })
  for (const id of [BAR, ROOT, TAB]) {
    fireEvent.contextMenu(at(view.container, id), { button: 2 })
    const top = names(menus()[0])
    expect(top.indexOf('Layouts'), id).toBe(top.indexOf('Move') + 1)
    fireEvent.click(entry(menus()[0], 'Layouts'))
    expect(names(menus()[1])).toEqual(['Back', 'Save layout', 'Evening', 'Morning'])
    expect(within(menus()[1]).getAllByRole('menuitem').filter(item => item.getAttribute('aria-disabled'))).toEqual([])
    press('Escape'); press('Escape')
    expect(menus()).toHaveLength(0)
  }
  // The keyboard: Shift+F10 opens the menu on the focused capsule; Down reaches Layouts, Right opens it at Back (every
  // submenu's first entry) and Down reaches Save layout.
  bar(view.container).focus()
  press('F10', { shiftKey: true })
  const top = within(menus()[0]).getAllByRole('menuitem')
  for (let step = 0; document.activeElement !== entry(menus()[0], 'Layouts') && step < top.length; step++) press('ArrowDown')
  press('ArrowRight')
  expect(document.activeElement).toBe(entry(menus()[1], 'Back'))
  press('ArrowDown')
  expect(document.activeElement).toBe(entry(menus()[1], 'Save layout'))
  expect(view.fake.changeSets()).toEqual([])
})

test('D1 with layout.locked on Save layout stays and each layout gives the lock\'s reason, as Move does', async () => {
  const view = await start({ image: image([morning()], { 'layout.locked': true }), values: [mine(T, 300)] })
  fireEvent.contextMenu(bar(view.container), { button: 2 })
  expect(entry(menus()[0], 'Move').querySelector('.menu-reason')?.textContent).toBe('The layout is locked')
  const layouts = layoutsMenu(view.container, ROOT)
  expect(entry(layouts, 'Save layout')).not.toHaveAttribute('aria-disabled')
  for (const name of ['Evening', 'Morning']) {
    expect(entry(layouts, name)).toHaveAttribute('aria-disabled', 'true')
    expect(entry(layouts, name).querySelector('.menu-reason')?.textContent).toBe('The layout is locked')
  }
  // A locked layout neither previews nor applies: an apply would have read the store by the time pending work settles.
  const calls = view.fake.calls.length
  fireEvent.mouseEnter(entry(layouts, 'Morning')); fireEvent.click(entry(layouts, 'Morning'))
  await act(async () => {})
  expect(width(view.container)).toBe('300px')
  expect(view.fake.calls).toHaveLength(calls)
})

test('D1 without a store Save layout gives the store\'s reason and no layout is listed', () => {
  const view = render(<ImageView image={image([morning()])} />)
  const layouts = layoutsMenu(view.container)
  expect(names(layouts)).toEqual(['Back', 'Save layout'])
  expect(entry(layouts, 'Save layout')).toHaveAttribute('aria-disabled', 'true')
  expect(entry(layouts, 'Save layout').querySelector('.menu-reason')?.textContent).toBe('Read-only without a store')
})

test('D2 Save layout\'s dialog refuses an empty, long or used name with its reason; Escape cancels and gives focus back', async () => {
  const view = await start({ image: image([morning()]), values: [mine(T, 300)] })
  fireEvent.click(entry(layoutsMenu(view.container), 'Save layout'))
  const panel = screen.getByRole('dialog', { name: 'Save layout' })
  const name = within(panel).getByRole('textbox', { name: 'Name' })
  expect(document.activeElement).toBe(name)
  const calls = view.fake.calls.length
  for (const [typed, reason] of [['', 'Give the layout a name.'], ['x'.repeat(81), 'A layout name can be at most 80 characters.'],
    ['MORNING', 'You already have a layout called Morning.']]) {
    fireEvent.change(name, { target: { value: typed } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }))
    expect(within(panel).getByRole('alert').textContent).toBe(reason)
    expect(name).toHaveAttribute('aria-invalid', 'true')
  }
  expect(within(panel).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  fireEvent(panel, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(bar(view.container))
  await act(async () => {})
  expect(view.fake.calls, 'a refused name and a cancel write nothing and read nothing').toHaveLength(calls)
  expect(view.fake.changeSets()).toEqual([])
})

test('D2 saving puts one layout of the person\'s own layout values and the menu then lists it', async () => {
  const source: FakeStore = { image: image(), values: [mine(T, 300), mine(ORDER, 3, TAB), mine(OPACITY, 50)] }
  const view = await start(source)
  fireEvent.click(entry(layoutsMenu(view.container), 'Save layout'))
  const panel = screen.getByRole('dialog', { name: 'Save layout' })
  fireEvent.change(within(panel).getByRole('textbox', { name: 'Name' }), { target: { value: '  Desk  ' } })
  fireEvent.click(within(panel).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(view.fake.changeSets()).toHaveLength(1)
  const change = view.fake.changeSets()[0] as Fields & { put: { capsule: Fields }[] }
  expect(change.put).toHaveLength(1)
  expect(change.set ?? [], 'no setting value is written').toEqual([])
  expect(change.reset ?? []).toEqual([])
  expect(change.state).toEqual([])
  expect(change.put[0].capsule).toMatchObject({ type: { id: 'layout', version: 1 }, owner: { kind: 'person', id: ANN },
    layout: { name: 'Desk', entries: [{ capsule: TAB, setting: ORDER, value: 3 }, { capsule: BAR, setting: T, value: 300 }] } })
  expect(String(change.put[0].capsule.id)).toMatch(/^layouts\.[0-9a-f-]{36}$/)
  await waitFor(() => expect(names(layoutsMenu(view.container))).toEqual(['Back', 'Save layout', 'Desk', 'Evening']))
  expect(view.fake.changeSets()).toHaveLength(1)
})

test('D3 focusing or hovering a layout draws it and writes nothing; moving off, Escape or closing draws the person\'s own', async () => {
  const view = await start({ image: image([morning(400)]), values: [mine(T, 300)] })
  expect(width(view.container)).toBe('300px')
  let layouts = layoutsMenu(view.container)
  // The keyboard: Down from Save layout past Evening to Morning previews it; Up to Save layout draws Ann's own again.
  entry(layouts, 'Save layout').focus()
  press('ArrowDown'); press('ArrowDown')
  expect(document.activeElement).toBe(entry(layouts, 'Morning'))
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  press('ArrowUp'); press('ArrowUp')
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  // The pointer: over Morning previews, off it draws her own.
  fireEvent.mouseEnter(entry(layouts, 'Morning'))
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  fireEvent.mouseLeave(entry(layouts, 'Morning'))
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  // Escape leaves the submenu, and a second closes the menu: each draws her own.
  entry(layouts, 'Morning').focus()
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  press('Escape')
  expect(menus()).toHaveLength(1)
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  press('Escape')
  layouts = layoutsMenu(view.container)
  entry(layouts, 'Morning').focus()
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  fireEvent.mouseDown(document.body)
  expect(menus()).toHaveLength(0)
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  expect(view.fake.changeSets(), 'a preview saves nothing').toEqual([])
})

test('D4 choosing a layout applies it in one change set and the shell then draws it', async () => {
  const source: FakeStore = { image: image([morning(400)]), values: [mine(T, 300, BAR, 2), mine(ORDER, 3, TAB), mine(OPACITY, 50)] }
  const view = await start(source)
  fireEvent.click(entry(layoutsMenu(view.container), 'Morning'))
  expect(menus()).toHaveLength(0)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Fields & { set: Fields[]; reset: Fields[] }
  expect(change.put).toEqual([])
  expect(change.set).toEqual([{ replaces_revision: 2, value: expect.objectContaining({ capsule: BAR, setting: T, scope: 'personal',
    person: ANN, value: 400, revision: 3 }) }])
  expect(change.reset).toEqual([{ capsule: TAB, setting: ORDER, scope: 'personal', person: ANN, revision: 1 }])
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  expect(source.values?.map(v => [v.capsule, v.setting, v.value]).sort()).toEqual([[BAR, OPACITY, 50], [BAR, T, 400]].sort())
  expect(alerts(view.container)).toEqual([])
})

test.each([
  ['refused', { reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ message: 'cas.navigation is busy' }] }) } } },
    'The store refused the change: cas.navigation is busy.'],
  ['unreachable', { unreachableWrites: true }, 'Cannot reach the store'],
])('D4 a %s apply leaves the shell drawn as before and shows the reason on the app', async (_, failure, reason) => {
  const source: FakeStore = { image: image([morning(400)]), values: [mine(T, 300), mine(ORDER, 3, TAB)], ...failure as FakeStore }
  const view = await start(source)
  fireEvent.click(entry(layoutsMenu(view.container), 'Morning'))
  await waitFor(() => expect(alerts(view.container).join()).toContain('The layout Morning was not applied, so the shell keeps the layout it had.'))
  expect(alerts(view.container).join()).toContain(reason)
  expect(width(view.container)).toBe('300px')
  expect(source.values?.map(v => [v.capsule, v.setting, v.value])).toEqual([[BAR, T, 300], [TAB, ORDER, 3]])
})

// Ticket 2618: holding Ctrl+Alt and turning the wheel (keymaps.default's switch_layout) steps through ann's layouts in
// the menu's order, previewing each as the menu does, and letting go applies the chosen one through the menu's apply.
// Ann's own values and her layouts form one ring: 0 her own, then Evening (CAS's own, over example capsules) and Morning.
const ring = [{ id: 'a', name: 'A', entries: [] }, { id: 'b', name: 'B', entries: [] }, { id: 'c', name: 'C', entries: [] }]
test('2618 the held steps go through the layouts in order, wrap at both ends, and come back to the person\'s own', () => {
  expect([0, 1, 2, 3, 4, 5, 8, 9].map(steps => steppedLayout(ring, steps)?.id)).toEqual([undefined, 'a', 'b', 'c', undefined, 'a', undefined, 'a'])
  expect([-1, -2, -3, -4, -5].map(steps => steppedLayout(ring, steps)?.id)).toEqual(['c', 'b', 'a', undefined, 'c'])
  expect(steppedLayout([], 1)).toBeUndefined()
})

test('2618 the held keys say what letting go would do, and why nothing would under the lock or with no layouts', () => {
  const shown = image([morning()])
  expect(heldSwitch(shown, ROOT, 'en-GB', ANN, 2)).toMatchObject({ layout: { id: MORNING }, caption: 'Layout: Morning. Let go to apply it, or press Escape.' })
  expect(heldSwitch(shown, ROOT, 'en-GB', ANN, 3)).toEqual({ layout: undefined, caption: 'Your own layout. Let go to keep it.' })
  expect(heldSwitch(image([morning()], { 'layout.locked': true }), ROOT, 'en-GB', ANN, 2)).toEqual({ caption: 'The layout is locked', refused: true })
  const none = image(); delete none.capsules['layouts.ann.evening']
  for (const [shownBy, profile] of [[none, ANN], [shown, 'bob'], [shown, undefined]] as const)
    expect(heldSwitch(shownBy, ROOT, 'en-GB', profile, 1)).toEqual({
      caption: 'You have no saved layouts. Save one from a capsule\'s menu, under Layouts.', refused: true })
})

const caption = (container: HTMLElement) => at(container, ROOT).querySelector(':scope > [data-layout-caption]')?.textContent ?? null
const turn = (container: HTMLElement, deltaY = 100) => fireEvent.wheel(bar(container), { deltaY, ctrlKey: true, altKey: true })
const letGo = () => fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Control', code: 'ControlLeft', altKey: true })

test('2618 each held step previews without a write, Escape cancels, and letting go applies the chosen layout once', async () => {
  const source: FakeStore = { image: image([morning(400)]), values: [mine(T, 300, BAR, 2), mine(ORDER, 3, TAB), mine(OPACITY, 50)] }
  const view = await start(source)
  bar(view.container).focus()
  turn(view.container)
  await waitFor(() => expect(caption(view.container)).toBe('Layout: Evening. Let go to apply it, or press Escape.'))
  // Evening doesn't record the bar, so applying it would reset Ann's thickness: the bar draws at its own value, 224.
  expect(width(view.container)).toBe('248px')
  turn(view.container)
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  expect(caption(view.container)).toBe('Layout: Morning. Let go to apply it, or press Escape.')
  turn(view.container)
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  expect(caption(view.container)).toBe('Your own layout. Let go to keep it.')
  turn(view.container, -100)
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  expect(view.fake.changeSets(), 'a held preview writes nothing').toEqual([])
  // Escape ends the hold: Ann's own values draw again, and letting go then chooses nothing.
  fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape', ctrlKey: true, altKey: true })
  await waitFor(() => expect(width(view.container)).toBe('300px'))
  expect(caption(view.container)).toBeNull()
  letGo()
  await act(async () => {})
  expect(view.fake.changeSets()).toEqual([])
  // Stepping round to where it started and letting go writes nothing either.
  for (let step = 0; step < 3; step++) turn(view.container)
  await waitFor(() => expect(caption(view.container)).toBe('Your own layout. Let go to keep it.'))
  letGo()
  await waitFor(() => expect(caption(view.container)).toBeNull())
  await act(async () => {})
  expect(view.fake.changeSets()).toEqual([])
  // Two steps forward, one back, one forward: Morning; letting go applies it as the menu's apply does.
  for (const delta of [100, 100, -100, 100]) turn(view.container, delta)
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  letGo()
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Fields & { set: Fields[]; reset: Fields[] }
  const plan = applyPlan(image(), { id: MORNING, name: 'Morning', entries: [{ capsule: BAR, setting: T, value: 400 }] },
    [mine(T, 300, BAR, 2), mine(ORDER, 3, TAB), mine(OPACITY, 50)] as StoredValue[], ANN)
  expect(change.set.map(s => [s.replaces_revision, (s.value as Fields).capsule, (s.value as Fields).setting, (s.value as Fields).value]))
    .toEqual(plan.set.map(s => [s.replaces_revision, s.capsule, s.setting, s.value]))
  expect(change.reset.map(r => [r.capsule, r.setting, r.revision])).toEqual(plan.reset.map(r => [r.capsule, r.setting, r.revision]))
  expect(change.put).toEqual([])
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  expect(caption(view.container)).toBeNull()
  expect(source.values?.map(v => [v.capsule, v.setting, v.value]).sort()).toEqual([[BAR, OPACITY, 50], [BAR, T, 400]].sort())
})

test('2618 a refused apply on letting go leaves the shell as it was and shows the reason on the app', async () => {
  const source: FakeStore = { image: image([morning(400)]), values: [mine(T, 300)],
    reply: { apply_change_set: { status: 530, body: JSON.stringify({ refusals: [{ message: 'cas.navigation is busy' }] }) } } }
  const view = await start(source)
  turn(view.container); turn(view.container)
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  letGo()
  await waitFor(() => expect(alerts(view.container).join()).toContain('The layout Morning was not applied, so the shell keeps the layout it had.'))
  expect(alerts(view.container).join()).toContain('The store refused the change: cas.navigation is busy.')
  expect(width(view.container)).toBe('300px')
  expect(source.values?.map(v => [v.capsule, v.setting, v.value])).toEqual([[BAR, T, 300]])
})

test('goal 10 faulted names one revision past the store\'s at the plan\'s last entry, a reset before a set', () => {
  const set = [{ capsule: BAR, setting: T, value: 400, replaces_revision: 2 }, { capsule: TAB, setting: ORDER, value: 1, replaces_revision: null }]
  const reset = [{ capsule: BAR, setting: OPACITY, revision: 3 }, { capsule: TAB, setting: T, revision: 5 }]
  expect(faulted({ set, reset })).toEqual({ set, reset: [reset[0], { ...reset[1], revision: 6 }] })
  expect(faulted({ set, reset: [] })).toEqual({ set: [set[0], { ...set[1], replaces_revision: 1 }], reset: [] })
  expect(faulted({ set: set.slice(0, 1), reset: [] })).toEqual({ set: [{ ...set[0], replaces_revision: 3 }], reset: [] })
  expect(faulted({ set: [], reset: [] })).toEqual({ set: [], reset: [] })
  expect(set[1].replaces_revision).toBeNull()
  expect(reset[1].revision).toBe(5)
})

test('goal 10 under the layout-switch fault the store refuses a switch part way: nothing is written, the shell keeps its ' +
  'layout and the app names the code', async () => {
  // Morning moves the bar and reorders a tab, so its change set has two entries; the first is right, the last is not.
  const layout = { ...morning(400), entries: [{ capsule: BAR, setting: T, value: 400 }, { capsule: TAB, setting: ORDER, value: 1 }] }
  const source: FakeStore = { image: image([layout]), values: [mine(T, 300, BAR, 2), mine(ORDER, 3, TAB, 4), mine(OPACITY, 50)] }
  const view = await start(source, '&fault=layout-switch')
  const revision = view.fake.world.revision
  turn(view.container); turn(view.container)
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  letGo()
  await waitFor(() => expect(alerts(view.container).join()).toContain('The layout Morning was not applied, so the shell keeps the layout it had.'))
  expect(alerts(view.container).join()).toMatch(
    /The store refused the change: R_REPLACES_REVISION: .*"cas\.navigation\.home","placement\.order".* replaces revision 5, current revision 4\./)
  expect(width(view.container)).toBe('300px')
  // One change set went: the thickness entry names its stored revision, the tab's last entry one past its stored 4. The
  // store wrote neither, and its world revision is where it was.
  const sent = view.fake.changeSets() as (Fields & { set: Fields[]; reset: Fields[] })[]
  expect(sent.map(change => [change.set.map(s => [(s.value as Fields).capsule, (s.value as Fields).setting, s.replaces_revision]), change.reset]))
    .toEqual([[[[BAR, T, 2], [TAB, ORDER, 5]], []]])
  expect(source.values?.map(v => [v.capsule, v.setting, v.value, v.revision]).sort())
    .toEqual([[BAR, OPACITY, 50, 1], [BAR, T, 300, 2], [TAB, ORDER, 3, 4]].sort())
  expect(view.fake.world.revision).toBe(revision)
})

test.each([
  ['the layout lock', () => image([morning(400)], { 'layout.locked': true }), 'The layout is locked'],
  ['no saved layouts', () => { const none = image(); delete none.capsules['layouts.ann.evening']; return none },
    'You have no saved layouts. Save one from a capsule\'s menu, under Layouts.'],
])('2618 with %s the held keys change nothing and the caption says why', async (_, shown, reason) => {
  const view = await start({ image: shown(), values: [mine(T, 300)] })
  const calls = view.fake.calls.length
  turn(view.container); turn(view.container)
  await waitFor(() => expect(caption(view.container)).toBe(reason))
  expect(width(view.container)).toBe('300px')
  letGo()
  await waitFor(() => expect(caption(view.container)).toBeNull())
  await act(async () => {})
  expect(width(view.container)).toBe('300px')
  expect(view.fake.calls, 'no write, and no read for one').toHaveLength(calls)
})

// Ticket 2658: Morning records the bar's thickness and the help tab's order, and the help tab has since been deleted.
// The menu and the held keys each apply the rest in one change set the store accepts, and the saved layout stays.
const HELP = 'cas.navigation.help'
test.each([
  ['the menu', (container: HTMLElement) => { fireEvent.click(entry(layoutsMenu(container), 'Morning')) }],
  ['the held keys', async (container: HTMLElement) => {
    turn(container); turn(container)
    await waitFor(() => expect(caption(container)).toBe('Layout: Morning. Let go to apply it, or press Escape.'))
    await waitFor(() => expect(width(container)).toBe('400px'))
    letGo()
  }],
])('2658 by %s a layout whose capsule was deleted applies the rest in one accepted change set', async (_, choose) => {
  const shown = image([{ id: MORNING, name: 'Morning', entries: [{ capsule: BAR, setting: T, value: 400 }, { capsule: HELP, setting: ORDER, value: 1 }] }])
  delete shown.capsules[HELP]
  const source: FakeStore = { image: shown, values: [mine(T, 300, BAR, 2), mine(ORDER, 3, HELP), mine(OPACITY, 50)] }
  const view = await start(source)
  await choose(view.container)
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Fields & { set: Fields[]; reset: Fields[] }
  expect(change.set).toEqual([{ replaces_revision: 2, value: expect.objectContaining({ capsule: BAR, setting: T, value: 400, revision: 3 }) }])
  expect(change.reset, 'the person\'s other layout values are reset, as before').toEqual([{ capsule: HELP, setting: ORDER, scope: 'personal', person: ANN, revision: 1 }])
  expect(change.put, 'the saved layout isn\'t rewritten').toEqual([])
  expect(change.delete).toEqual([])
  await waitFor(() => expect(width(view.container)).toBe('400px'))
  expect(alerts(view.container)).toEqual([])
  expect(source.values?.map(v => [v.capsule, v.setting, v.value]).sort()).toEqual([[BAR, OPACITY, 50], [BAR, T, 400]].sort())
  expect(((shown.capsules[MORNING].declaration as unknown as Fields).layout as Fields).entries).toHaveLength(2)
})

test('2658 a layout none of whose entries remain resets the person\'s layout values, as an empty layout does', async () => {
  const shown = image([{ id: MORNING, name: 'Morning', entries: [{ capsule: HELP, setting: ORDER, value: 1 }] }])
  delete shown.capsules[HELP]
  const source: FakeStore = { image: shown, values: [mine(T, 300, BAR, 2), mine(ORDER, 3, HELP)] }
  const view = await start(source)
  fireEvent.mouseEnter(entry(layoutsMenu(view.container), 'Morning'))
  await waitFor(() => expect(width(view.container)).toBe('248px'))
  fireEvent.click(entry(menus()[1], 'Morning'))
  await waitFor(() => expect(view.fake.changeSets()).toHaveLength(1))
  const change = view.fake.changeSets()[0] as Fields & { set: Fields[]; reset: Fields[] }
  expect(change.set).toEqual([])
  expect(change.reset.map(r => [r.capsule, r.setting, r.revision])).toEqual([[BAR, T, 2], [HELP, ORDER, 1]])
  await waitFor(() => expect(width(view.container)).toBe('248px'))
  expect(alerts(view.container)).toEqual([])
  expect(source.values).toEqual([])
})

test('goal 12 a wheel step that ends one preview and shows the next in the same handler keeps the hold, so letting go applies', async () => {
  // keys.ts does this when the step lands on another binding or capsule: the deferred cancel must not settle the new hold.
  const source: FakeStore = { image: image([morning(400)]), values: [mine(T, 300, BAR, 2), mine(ORDER, 3, TAB), mine(OPACITY, 50)] }
  const view = await start(source)
  bar(view.container).focus()
  turn(view.container)
  await waitFor(() => expect(caption(view.container)).toBe('Layout: Evening. Let go to apply it, or press Escape.'))
  const preview = (detail: Fields | null) => bar(view.container).dispatchEvent(new CustomEvent('capsule-preview', { detail, bubbles: true }))
  await act(async () => { preview(null); preview({ target: { kind: 'action', action: 'switch_layout' }, steps: 2 }) })
  await waitFor(() => expect(caption(view.container)).toBe('Layout: Morning. Let go to apply it, or press Escape.'))
  letGo()
  await waitFor(() => expect(view.fake.changeSets(), 'the let-go applies a layout').toHaveLength(1))
})
