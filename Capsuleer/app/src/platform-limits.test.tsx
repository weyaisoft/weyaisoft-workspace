// trace: REQ-0010 ARC-0007 TST-0006
// REQ-0010 step 5 (ARC-0007 point 5): Settings' Platform limits section is setting_field capsules in packages/cas/frame
// bound to platform.settings/<setting id>, each drawn from the catalogue's limit definition; a change is set_setting on
// platform.settings made by the person (runOperation), refused with the range or naming the app that keeps more; and the
// Map lists platform.settings beside the apps, its card giving the counts by evidence and Open in Settings. The store's
// side of runOperation is the boundary here: the operation itself, and the store judging it, are proved against the real
// store in app/convex/agent-tool.test.ts.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { FoldStore } from './fold'
import { PLATFORM, type AppImage } from './image'
import { live } from './fixtures/live-connection'
import { amountText, LIMITS, limitOf, shortAmountText, tally } from './platform-limits'
import { capsuleTitle } from './rename'
import { StoreRefused } from './store'
import { word, type Fills } from './words'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import cas from '../cas-image.json'

const run = vi.hoisted(() => vi.fn())
vi.mock('./map-operations', () => ({ runOperation: run }))
const undo = vi.hoisted(() => vi.fn())
vi.mock('./store', async original => ({ ...await original<typeof import('./store')>(), undoChangeSet: undo }))
vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(async () => {
  live.reset()
  run.mockReset()
  undo.mockReset()
  vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto)
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const SETTINGS = 'cas.pages.settings', MAP = 'cas.pages.map', LIST = 'data.list_items'
const image = () => structuredClone(cas) as unknown as AppImage
const say = (key: string, values?: Fills) => word(cas as unknown as AppImage, 'en-GB', key, values)
// A store the fields save through; a read after a write gives the same snapshot back.
const store: FoldStore = { address: { store: 'http://store.test', db: 'dev', profile: 'person.one' }, revision: 14, rows: [], values: [],
  refresh: async () => store }
// platform.settings's own value of a limit, as capc compiles a value the world set.
const worldValue = (drawn: AppImage, setting: string, value: number) => {
  const entry = drawn.capsules[PLATFORM].settings[setting] ??= { policy: 'on', layers: {} }
  entry.layers = { ...entry.layers, own: { value } }
}
const panel = () => document.querySelector<HTMLElement>('[data-limits="panel"]')!.closest<HTMLElement>('[data-capsule-id]')!
const row = (setting: string) => document.querySelector<HTMLElement>(`[data-limit-row="${setting}"]`)!
const say0 = (key: string) => say(key)
const written = (setting: string, value: number) => amountText(LIMITS.find(limit => limit.id === setting)!, value, 'en-GB', say0)

test('every limit the catalogue lists is one setting field bound to platform.settings, drawn under its catalogue section', () => {
  const drawn = image()
  render(<ImageView image={drawn} pageId={SETTINGS} />)
  const limits = (catalogue.settings as unknown[]).map(limitOf).filter(limit => limit !== undefined)
  expect(limits.map(limit => limit!.id)).toEqual(LIMITS.map(limit => limit.id))
  expect(LIMITS.length).toBeGreaterThan(0)
  const fields = Object.entries(drawn.capsules).filter(([, capsule]) => capsule.family?.binding?.key?.startsWith(`${PLATFORM}/`))
  expect(fields.map(([, capsule]) => capsule.family!.binding.key.slice(PLATFORM.length + 1)).sort()).toEqual(LIMITS.map(limit => limit.id).sort())
  for (const limit of LIMITS) {
    const drawnRow = row(limit.id)
    expect(drawnRow, limit.id).not.toBeNull()
    // The label, range and evidence are the catalogue's: the row's words name them.
    const line = within(drawnRow).getByRole('button', { name: new RegExp(`^${say(limit.label_key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`) })
    expect(line).toHaveAccessibleName(say('cas.limit.summary', { label: say(limit.label_key), value: written(limit.id, limit.default),
      min: written(limit.id, limit.min), max: written(limit.id, limit.max), who: say('cas.limit.default'), evidence: say(`cas.limit.evidence.${limit.evidence.kind}`) }))
    // Its section is the one its catalogue definition names: the panel it sits in is marked with that section.
    const section = drawnRow.closest('[data-capsule-id]')!.parentElement!.closest<HTMLElement>('[data-renderer="frame"]')!
    expect(section.querySelector(':scope > .capsule-heading [data-limits]')).toHaveAttribute('data-limits', limit.section)
    expect(drawnRow).toHaveAttribute('data-evidence', limit.evidence.kind)
  }
  // The panel's heading tallies the evidence and what the world set, from the catalogue.
  const counts = tally(drawn)
  const tallyGroup = within(panel()).getByRole('group', { name: say('cas.limit.tally') })
  expect(tallyGroup).toHaveTextContent(say('cas.limit.tally.measured', { count: counts.measured }))
  expect(tallyGroup).toHaveTextContent(say('cas.limit.tally.unproven', { count: counts.unproven }))
  expect(tallyGroup).toHaveTextContent(say('cas.limit.tally.world', { count: 0 }))
  // Issue 1020: the screen check reads each tally count, and each row's top value, as a drawn value ([data-filled]) beside
  // its word, and the top value's unit as a word of the text table ([data-word]).
  for (const kind of ['measured', 'unproven', 'world']) expect(tallyGroup.querySelector(`[data-tally="${kind}"] > b`), kind).toHaveAttribute('data-filled')
  for (const limit of LIMITS) {
    const top = row(limit.id).querySelector('.limit-max')!
    expect(top.querySelectorAll('[data-filled]'), limit.id).toHaveLength(1)
    expect(top.textContent, limit.id).toBe(shortAmountText(limit, limit.max, 'en-GB', say0))
  }
})

test('a limit the world set shows its value, Set by this world, and the default it moved from; opening it shows its range and evidence', () => {
  const drawn = image()
  worldValue(drawn, 'logic.memory_bytes', 32 * 1048576)
  render(<ImageView image={drawn} pageId={SETTINGS} />)
  const memory = row('logic.memory_bytes')
  expect(memory).toHaveAttribute('data-world')
  expect(memory.querySelector('.limit-value')).toHaveTextContent(`32${say('cas.limit.unit.mib')}`)
  expect(memory.querySelector('.limit-default')).not.toBeNull()
  expect(within(panel()).getByRole('group', { name: say('cas.limit.tally') })).toHaveTextContent(say('cas.limit.tally.world', { count: 1 }))
  // The list limit: measured, with its figure's source and date, and its range and default.
  const list = LIMITS.find(limit => limit.id === LIST)!
  fireEvent.click(within(row(LIST)).getByRole('button', { expanded: false }))
  const edit = row(LIST).querySelector<HTMLElement>('.limit-edit')!
  expect(edit).toHaveTextContent(say('cas.limit.range.default', { min: '1', max: '49,641', default: '4,963' }))
  expect(edit).toHaveTextContent(say(list.evidence.note_key!))
  expect(edit).toHaveTextContent(list.evidence.ref!)
  expect(edit).toHaveTextContent(say('cas.limit.where', { max: '49,641' }))
})

test('a byte limit that is no whole KB or MiB is written short on its line, and exactly in its title and open row', () => {
  // Catalogue 16's measured memory budget: 4,994,186 bytes by default, 79,906,987 at most.
  render(<ImageView image={image()} pageId={SETTINGS} />)
  const memory = row('logic.memory_bytes'), mib = say('cas.limit.unit.mib')
  expect(memory.querySelector('.limit-value')).toHaveTextContent(`4.76${mib}`)
  expect(memory.querySelector('.limit-max')).toHaveTextContent(`76.2 ${mib}`)
  const line = within(memory).getByRole('button', { expanded: false })
  expect(line.getAttribute('title')).toContain(written('logic.memory_bytes', 4994186))
  expect(written('logic.memory_bytes', 4994186)).toBe(`4,994,186 ${say('cas.limit.unit.bytes')}`)
  fireEvent.click(line)
  const edit = memory.querySelector<HTMLElement>('.limit-edit')!
  expect(within(edit).getByRole('textbox', { name: say('cas.limit.new_value') })).toHaveValue('4,994,186')
  expect(edit).toHaveTextContent(say('cas.limit.range.default', { min: written('logic.memory_bytes', 1),
    max: written('logic.memory_bytes', 79906987), default: written('logic.memory_bytes', 4994186) }))
})

test('a value past the range is refused with the range and nothing changes; one below what an app keeps is refused naming the app', async () => {
  const drawn = image()
  // A capsule in an app that keeps more than the value typed, as the store's compiler names it (T_LIMIT).
  const kept = Object.keys(drawn.capsules).sort().find(id => drawn.capsules[id].home?.capsule && id !== PLATFORM
    && drawn.capsules[drawn.capsules[id].home!.capsule]?.renderer === 'app')!
  const app = drawn.capsules[kept].home!.capsule
  run.mockImplementation(async (_address, action, args, _image, _locale, heard) => {
    if (action !== 'set_setting') return { content: [{ type: 'text', text: '{}' }] }
    const refusal = args.value > 49641
      ? { code: 'T_VALUE', capsule: PLATFORM, message: `platform.settings: ${LIST} ${args.value} is outside 1..49641` }
      : { code: 'T_LIMIT', capsule: kept, message: `max_items 1024 is above ${LIST}, which is ${args.value} in this world` }
    heard?.(new StoreRefused(JSON.stringify({ refusals: [refusal] }), refusal.message))
    return { isError: true, content: [{ type: 'text', text: `The store refused this change: ${refusal.message}` }] }
  })
  render(<ImageView image={drawn} pageId={SETTINGS} store={store} />)
  fireEvent.click(within(row(LIST)).getByRole('button', { expanded: false }))
  const input = within(row(LIST)).getByRole('textbox', { name: say('cas.limit.new_value') })
  fireEvent.change(input, { target: { value: '50,000' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  // One change set: set_setting on platform.settings, which the store refuses with its range.
  await waitFor(() => expect(within(row(LIST)).getByRole('alert')).toHaveTextContent(
    `${say('cas.limit.above', { value: '50,000', max: '49,641' })} ${say('cas.limit.unchanged')}`))
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: PLATFORM, setting: LIST, value: 50000 }, undefined, 'en-GB', expect.any(Function))
  expect(row(LIST)).toHaveTextContent(say('cas.limit.range.default', { min: '1', max: '49,641', default: '4,963' }))
  expect(row(LIST).querySelector('.limit-value')).toHaveTextContent('4,963')
  fireEvent.change(input, { target: { value: '500' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(within(row(LIST)).getByRole('alert')).toHaveTextContent(`${say('cas.limit.kept', {
    app: capsuleTitle(drawn, 'en-GB', app), capsule: capsuleTitle(drawn, 'en-GB', kept), count: '1,024' })} ${say('cas.limit.unchanged')}`))
  expect(row(LIST).querySelector('.limit-value')).toHaveTextContent('4,963')
  expect(row(LIST)).not.toHaveAttribute('data-world')
})

test('an accepted change is one set_setting by the person, with a line saying so, whose Undo undoes that change\'s revision', async () => {
  run.mockResolvedValue({ content: [{ type: 'text', text: '{"revision": 15}' }] })
  render(<ImageView image={image()} pageId={SETTINGS} store={store} />)
  fireEvent.click(within(row('logic.step_budget')).getByRole('button', { expanded: false }))
  const input = within(row('logic.step_budget')).getByRole('textbox', { name: say('cas.limit.new_value') })
  fireEvent.change(input, { target: { value: '20000' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  const label = say(LIMITS.find(limit => limit.id === 'logic.step_budget')!.label_key)
  const notice = await waitFor(() => within(row('logic.step_budget')).getByRole('status'))
  expect(notice).toHaveTextContent(say('cas.limit.saved', { label, value: '20,000' }))
  // The row closes and shows the accepted value, set by this world, before the store's next image carries it.
  expect(row('logic.step_budget').querySelector('.limit-edit')).toBeNull()
  expect(row('logic.step_budget').querySelector('.limit-value')).toHaveTextContent('20,000')
  expect(row('logic.step_budget')).toHaveAttribute('data-world')
  expect(run).toHaveBeenCalledWith(store.address, 'set_setting', { capsule: PLATFORM, setting: 'logic.step_budget', value: 20000 },
    undefined, 'en-GB', expect.any(Function))
  await act(async () => { fireEvent.click(within(notice).getByRole('button', { name: say('cas.limit.undo') })) })
  // The revision set_setting reported, not the person's last change: a fold or a bar opened since is not the one undone.
  await waitFor(() => expect(undo).toHaveBeenCalledWith(store.address, 15))
  expect(run).not.toHaveBeenCalledWith(store.address, 'undo', expect.anything(), undefined, 'en-GB')
})

test('a refused value in another row keeps the line of the change accepted before it, with its Undo', async () => {
  run.mockImplementation(async (_address, action, args, _image, _locale, heard) => {
    if (args?.setting !== LIST) return { content: [{ type: 'text', text: '{"revision": 15}' }] }
    const refusal = { code: 'T_VALUE', capsule: PLATFORM, message: `platform.settings: ${LIST} ${args.value} is outside 1..49641` }
    heard?.(new StoreRefused(JSON.stringify({ refusals: [refusal] }), refusal.message))
    return { isError: true, content: [{ type: 'text', text: `The store refused this change: ${refusal.message}` }] }
  })
  render(<ImageView image={image()} pageId={SETTINGS} store={store} />)
  const commit = (setting: string, value: string) => {
    fireEvent.click(within(row(setting)).getByRole('button', { expanded: false }))
    const input = within(row(setting)).getByRole('textbox', { name: say('cas.limit.new_value') })
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }
  commit('logic.step_budget', '20000')
  const label = say(LIMITS.find(limit => limit.id === 'logic.step_budget')!.label_key)
  await waitFor(() => expect(within(row('logic.step_budget')).getByRole('status')).toHaveTextContent(say('cas.limit.saved', { label, value: '20,000' })))
  commit(LIST, '250000')
  await waitFor(() => expect(within(row(LIST)).getByRole('alert')).toBeInTheDocument())
  const notice = within(row('logic.step_budget')).getByRole('status')
  expect(notice).toHaveTextContent(say('cas.limit.saved', { label, value: '20,000' }))
  expect(within(notice).getByRole('button', { name: say('cas.limit.undo') })).toBeInTheDocument()
})

test('the Map lists platform.settings beside the apps; its card counts the evidence and Open in Settings shows the section', () => {
  const drawn = image()
  // Catalogue 16 keeps every default under its ceiling, so the world puts one limit at its ceiling for the card to list.
  expect(LIMITS.filter(limit => limit.default >= limit.max)).toEqual([])
  worldValue(drawn, LIST, LIMITS.find(limit => limit.id === LIST)!.max)
  render(<ImageView image={drawn} pageId={MAP} />)
  const map = document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
  fireEvent.click(within(map).getByRole('button', { name: say('cas.map.views.canvas') }))
  const boxes = [...map.querySelectorAll('[data-map-canvas-box]')].map(each => each.getAttribute('data-map-canvas-box'))
  expect(boxes).toContain(PLATFORM)
  expect(boxes).toContain('cas.app')
  const settingsBox = map.querySelector<HTMLElement>(`[data-map-canvas-box="${PLATFORM}"]`)!
  expect(settingsBox).toHaveTextContent(say('cas.limit.map.note', { count: LIMITS.length }))
  fireEvent.pointerDown(settingsBox)
  fireEvent.focus(settingsBox)
  const card = map.querySelector<HTMLElement>(`[data-map-canvas-side="${PLATFORM}"]`)!
  const counts = tally(drawn)
  for (const kind of ['measured', 'unproven', 'world'] as const)
    expect(card.querySelector(`[data-map-canvas-limits="${kind}"]`)).toHaveTextContent(String(counts[kind]))
  // The limits at their ceilings, by their catalogue labels.
  const full = LIMITS.filter(limit => limit.id === LIST).map(limit => say(limit.label_key))
  for (const label of full) expect(card).toHaveTextContent(label)
  fireEvent.click(within(card).getByRole('button', { name: say('cas.limit.map.open') }))
  expect(document.querySelector('[data-limits="panel"]')).not.toBeNull()
})

test('the Map offers no Move or Delete for platform.settings, which Settings\' Platform limits section binds to', () => {
  render(<ImageView image={image()} pageId={MAP} store={store} />)
  const map = document.querySelector<HTMLElement>('[data-capsule-id="cas.pages.map.tree"]')!
  fireEvent.click(within(map).getByRole('button', { name: say('cas.map.views.canvas') }))
  const pick = (id: string) => {
    const box = map.querySelector<HTMLElement>(`[data-map-canvas-box="${id}"]`)!
    fireEvent.pointerDown(box)
    fireEvent.focus(box)
    return map.querySelector<HTMLElement>('.map-canvas-actions')!
  }
  // An app keeps them; the world's Platform settings has neither.
  expect(pick('cas.app').querySelector('[data-map-canvas-delete]')).not.toBeNull()
  const toolbar = pick(PLATFORM)
  expect(toolbar.querySelector('[data-map-canvas-delete]')).toBeNull()
  expect(toolbar.querySelector('[data-map-canvas-move]')).toBeNull()
})
