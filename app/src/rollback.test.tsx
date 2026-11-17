// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0033 BRN-0034 BRN-0038 BRN-0039 REQ-0041 REQ-0045 REQ-0046 TST-0030
// trace: TST-0031
// Goal 7 (REQ-0046): rolling back a chosen set of capsules from the History page (src/history.tsx, src/rollback.tsx),
// on the real CAS image against the store's fake. Each entry's "Roll back to here…" opens the Roll back dialog listing every
// capsule whose values the person may change that differ between then and now, each checked, with what changes; a capsule
// the log can't account for is disabled with the store's reason. Roll back saves one change set that makes exactly the
// chosen capsules' values what they were then, by the person; a refusal shows in the panel and saves nothing; the rollback
// is a new History entry by the person that offers Undo. Escape and Cancel close the panel and focus returns to its control.
// Goal 24c: capsules put or deleted since are listed with how their definitions differ, and choosing one shows the
// capsules the store adds so no reference breaks, or why its check refuses, and saves through rollback_capsules.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from './App'
import type { AppImage } from './image'
import { schemaDigests } from './schema-digest'
import { loadStoredValues, rollbackPlan, saveSettings } from './store'
import { live } from './fixtures/live-connection'
import { fakeStore, row as valueRow, stored, STORE, DB, PROFILE, storeQuery, type FakeStore, type PlannedJson, type ValueDocument } from './fixtures/store'
import cas from './fixtures/cas-unlocked'

vi.mock('./store-watch', async () => ({ watchRevision: (await import('./fixtures/live-connection')).watchRevision }))
vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

beforeEach(() => {
  live.reset(); vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
  // jsdom has no modal dialogs; Roll back is the cas.rollback dialog capsule (src/dialog.tsx).
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

const PAGE = 'cas.pages.revisions', LIST = 'cas.pages.revisions.list'
const NAV = 'cas.sidebar', NOTE = 'cas.floating', APP = 'cas.app', BAR = 'cas.bar.bottom'
const THICKNESS = 'layout.thickness', OPACITY = 'appearance.opacity', STATUS = 'appearance.show_status_line'
const address = { store: STORE, db: DB, profile: PROFILE }
const words = (cas as unknown as AppImage).text['en-GB']
const word = (key: string) => { if (!Object.hasOwn(words, key)) throw Error(`no text ${key}`); return words[key].text }
const title = (id: string) => word((cas as unknown as AppImage).capsules[id].text!.title_key as string)
const list = () => document.querySelector<HTMLElement>(`[data-capsule-id="${LIST}"]`)!
const row = (revision: number) => list().querySelector<HTMLElement>(`li[data-revision="${revision}"]`)!
const control = (revision: number) => within(row(revision)).getByRole('button', { name: `Roll back to here… (revision ${revision})` })
const panel = (revision: number) => screen.getByRole('dialog', { name: `Roll back to revision ${revision}` })
const box = (revision: number, id: string) => within(panel(revision)).getByRole('checkbox', { name: new RegExp(`${title(id)}.*${id.replace('.', '\\.')}`) })
// What an element shows: its text without the design style sheets the dialog's capsules carry.
const shownText = (element: HTMLElement) => { const copy = element.cloneNode(true) as HTMLElement; copy.querySelectorAll('style').forEach(e => e.remove()); return copy.textContent ?? '' }
const mine = async (fake: ReturnType<typeof fakeStore>) => (await loadStoredValues(address, fake.fetch))
  .filter(v => v.scope === 'personal').map(v => [v.capsule, v.setting, v.value]).sort()

// The page against the fake store, after `before` (saves made through the fake) has run.
async function withStore(overrides: Partial<FakeStore> = {}, before?: (fake: ReturnType<typeof fakeStore>) => Promise<void>,
  edit?: (image: AppImage) => void) {
  const image = structuredClone(cas) as unknown as AppImage
  edit?.(image)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = fakeStore({ image, values: [], ...overrides })
  await before?.(fake)
  window.history.replaceState(null, '', storeQuery(`&page=${PAGE}`))
  vi.stubGlobal('fetch', fake.fetch)
  render(<App />)
  await waitFor(() => expect(list()).not.toBeNull())
  await waitFor(() => expect(list().querySelectorAll('li.history-entry').length).toBe(fake.world.log.length))
  return fake
}
// Three saves to three capsules at revisions 4, 5 and 6: the thickness, the note's opacity, the status line.
const threeSaves = async (fake: ReturnType<typeof fakeStore>) => {
  await saveSettings(address, 3, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
  await saveSettings(address, 4, [{ capsule: NOTE, setting: OPACITY, value: 55, replaces_revision: null }], 'Set opacity', fake.fetch)
  await saveSettings(address, 5, [{ capsule: APP, setting: STATUS, value: false, replaces_revision: null }], 'Hide status line', fake.fetch)
}
const open = async (revision: number) => {
  act(() => control(revision).click())
  await waitFor(() => expect(within(panel(revision)).queryAllByRole('checkbox').length).toBeGreaterThan(0))
}

test('every entry offers a compact Roll back to here… control, a Tab stop that names its revision', async () => {
  await withStore({}, threeSaves)
  for (const revision of [4, 5, 6]) {
    const button = control(revision)
    expect(button).toHaveTextContent(word('cas.history.rollback'))
    expect(button).toHaveAttribute('data-focus-stop')
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button).toHaveClass('reset-link')
  }
})

test('three saves to three capsules: rolling back one from History restores only that one', async () => {
  const fake = await withStore({}, threeSaves)
  await open(4)
  // Since revision 4 the opacity and the status line changed; the thickness, saved at 4, didn't.
  const rows = within(panel(4)).getAllByRole('checkbox')
  expect(rows.map(r => r.closest('tr')!.dataset.key)).toEqual([APP, NOTE])
  expect(rows.every(r => (r as HTMLInputElement).checked && !(r as HTMLInputElement).disabled)).toBe(true)
  expect(box(4, NOTE)).toHaveAccessibleDescription('Opacity 55 → 100')
  expect(box(4, APP)).toHaveAccessibleDescription('Show status line false → true')
  // Only the note goes back.
  act(() => box(4, APP).click())
  expect(box(4, APP)).not.toBeChecked()
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(await mine(fake)).toEqual([[APP, STATUS, false], [NAV, THICKNESS, 300]])
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Roll back to revision 4' })).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(control(4)))
})

test('a rename going back names the title it goes back to, not a blank', async () => {
  const TAB = 'cas.header.wholesale'
  await withStore({}, async fake => {
    await saveSettings(address, 3, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
    await saveSettings(address, 4, [{ capsule: TAB, setting: 'text.name', value: 'Trade', replaces_revision: null }], 'Rename', fake.fetch)
  })
  await open(4)
  // The row is labelled with the title now (Trade); its line says what the tab is called once rolled back.
  expect(panel(4).querySelector(`tr[data-key="${TAB}"] input`)).toHaveAccessibleDescription(`Name Trade → ${title(TAB)}`)
})

test('the change set holds only the chosen capsule\'s entries: a set back to the value then, or a reset of one saved since', async () => {
  const fake = await withStore({}, async fake => {
    await saveSettings(address, 3, [{ capsule: NOTE, setting: OPACITY, value: 70, replaces_revision: null }], 'Set opacity', fake.fetch)
    await saveSettings(address, 4, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
    await saveSettings(address, 5, [{ capsule: NOTE, setting: OPACITY, value: 40, replaces_revision: 1 }], 'Set opacity again', fake.fetch)
  })
  await open(4)
  expect(box(4, NOTE)).toHaveAccessibleDescription('Opacity 40 → 70')
  expect(box(4, NAV)).toHaveAccessibleDescription('Thickness 300 → 248')
  act(() => box(4, NAV).click())
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  const change = fake.changeSets().at(-1)!
  expect(change).toMatchObject({ made_by: { kind: 'person', id: PROFILE }, base_world_revision: 6,
    intent: `Roll back ${title(NOTE)} to revision 4`, put: [], delete: [], reset: [] })
  expect(String(change.id)).toMatch(/^rollback\./)
  expect(change.set).toEqual([{ replaces_revision: 2, value: expect.objectContaining({ schema: 'capsuleer/setting-value@1', capsule: NOTE,
    setting: OPACITY, scope: 'personal', person: PROFILE, value: 70, revision: 3, changed_by: PROFILE }) }])
  expect(await mine(fake)).toEqual([[NOTE, OPACITY, 70], [NAV, THICKNESS, 300]])
  // The note is as it was then, so only the thickness is left to roll back.
  await waitFor(() => expect(list().querySelectorAll('li.history-entry').length).toBe(4))
  await open(4)
  expect(within(panel(4)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([NAV])
})

test('rolling back two capsules saves one change set for both, its intent counting them', async () => {
  const fake = await withStore({}, threeSaves)
  await open(4)
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.changeSets()).toHaveLength(4)
  expect(fake.changeSets().at(-1)).toMatchObject({ intent: 'Roll back 2 capsules to revision 4', set: [],
    reset: [{ capsule: APP, setting: STATUS, scope: 'personal', person: PROFILE, revision: 1 },
      { capsule: NOTE, setting: OPACITY, scope: 'personal', person: PROFILE, revision: 1 }] })
  expect(await mine(fake)).toEqual([[NAV, THICKNESS, 300]])
})

test('a capsule the log can\'t account for is disabled with the store\'s reason, and the rest can still go back', async () => {
  // The person's opacity of 60 is from before the log began; revision 5 replaces it.
  const fake = await withStore({ values: [stored(NOTE, OPACITY, 'personal', 60)] }, async fake => {
    await saveSettings(address, 3, [{ capsule: NAV, setting: THICKNESS, value: 300, replaces_revision: null }], 'Set thickness', fake.fetch)
    await saveSettings(address, 4, [{ capsule: NOTE, setting: OPACITY, value: 30, replaces_revision: 1 }], 'Set opacity', fake.fetch)
    await saveSettings(address, 5, [{ capsule: APP, setting: STATUS, value: false, replaces_revision: null }], 'Hide status line', fake.fetch)
  })
  await open(4)
  const note = box(4, NOTE), status = box(4, APP)
  expect(note).toBeDisabled()
  expect(note).not.toBeChecked()
  expect(note).toHaveAccessibleDescription(expect.stringContaining(
    'Can\'t roll back Opacity. It was written before the log began; revision 5 replaced it.'))
  expect(note).not.toHaveAttribute('data-focus-stop')
  expect(status).toBeChecked()
  expect(status).not.toBeDisabled()
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.changeSets().at(-1)).toMatchObject({ intent: `Roll back ${title(APP)} to revision 4`, set: [],
    reset: [{ capsule: APP, setting: STATUS, scope: 'personal', person: PROFILE, revision: 1 }] })
  expect(await mine(fake)).toEqual([[NOTE, OPACITY, 30], [NAV, THICKNESS, 300]])
})

test("a rollback can't hide what Hide can't: a protected capsule is disabled with Hide's reason; removable going back with it hides", async () => {
  const TREE = 'cas.pages.map.tree', FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown', REMOVABLE = 'lifecycle.removable'
  const fake = await withStore({}, async fake => {
    // The tree hidden by a value written before its protection, then brought back; the unremovable panel hidden with the
    // person's own removable, then brought back with removable false.
    await saveSettings(address, 3, [{ capsule: TREE, setting: SHOWN, value: false, replaces_revision: null }], 'Hide tree', fake.fetch)
    await saveSettings(address, 4, [{ capsule: FIXED, setting: REMOVABLE, value: true, replaces_revision: null },
      { capsule: FIXED, setting: SHOWN, value: false, replaces_revision: null }], 'Hide panel', fake.fetch)
    await saveSettings(address, 5, [{ capsule: TREE, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore tree', fake.fetch)
    await saveSettings(address, 6, [{ capsule: FIXED, setting: REMOVABLE, value: false, replaces_revision: 1 },
      { capsule: FIXED, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore panel', fake.fetch)
  })
  await open(5)
  const tree = box(5, TREE), fixed = box(5, FIXED)
  expect(tree).toBeDisabled()
  expect(tree).not.toBeChecked()
  expect(tree).toHaveAccessibleDescription(expect.stringContaining(`${word('cas.setting.protected')}.`))
  expect(fixed).toBeChecked()
  expect(fixed).not.toBeDisabled()
  act(() => within(panel(5)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(8))
  expect(await mine(fake)).toEqual([[TREE, SHOWN, true], [FIXED, REMOVABLE, true], [FIXED, SHOWN, false]])
})

test("a rollback that would hide an unremovable capsule, its removable left false, is disabled with Hide's reason", async () => {
  const FIXED = 'cas.pages.showcase.unremovable', SHOWN = 'placement.shown'
  await withStore({}, async fake => {
    await saveSettings(address, 3, [{ capsule: FIXED, setting: SHOWN, value: false, replaces_revision: null }], 'Hide panel', fake.fetch)
    await saveSettings(address, 4, [{ capsule: FIXED, setting: SHOWN, value: true, replaces_revision: 1 }], 'Restore panel', fake.fetch)
  })
  await open(4)
  expect(box(4, FIXED)).toBeDisabled()
  expect(box(4, FIXED)).toHaveAccessibleDescription(expect.stringContaining(`${word('cas.setting.not_removable')}.`))
})

test('a refusal shows in the panel and nothing is saved', async () => {
  const reply: FakeStore['reply'] = {}
  const fake = await withStore({ reply }, threeSaves)
  await open(4)
  reply.apply_change_set = { status: 530, body: JSON.stringify({ refusals: [{ message: 'cas.floating appearance.opacity is locked' }] }) }
  const logged = fake.world.log.length, before = await mine(fake)
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(within(panel(4)).getByRole('alert')).toHaveTextContent(
    'Not rolled back. The store refused the change: cas.floating appearance.opacity is locked.'))
  // The one change set sent was refused: nothing logged, nothing written.
  expect(fake.changeSets().at(-1)).toMatchObject({ id: expect.stringMatching(/^rollback\./), intent: 'Roll back 2 capsules to revision 4' })
  expect(fake.world.log).toHaveLength(logged)
  expect(fake.world.revision).toBe(6)
  expect(await mine(fake)).toEqual(before)
  // The panel stays open with its choices.
  expect(box(4, NOTE)).toBeChecked()
})

test('the rollback is a new History entry by the person, and it offers Undo', async () => {
  const fake = await withStore({}, threeSaves)
  await open(5)
  expect(within(panel(5)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([APP])
  act(() => within(panel(5)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(list().querySelector<HTMLElement>('li.history-entry')!.dataset.revision).toBe('7'))
  const top = row(7)
  expect(top.querySelector('.history-maker')).toHaveTextContent(PROFILE)
  expect(top.querySelector('.history-intent')).toHaveTextContent(`Roll back ${title(APP)} to revision 5`)
  expect(top.querySelector('.history-counts')).toHaveTextContent('Values reset: 1')
  const undo = within(top).getByRole('button', { name: 'Undo revision 7' })
  act(() => undo.click())
  await waitFor(() => expect(fake.world.revision).toBe(8))
  expect(await mine(fake)).toEqual([[APP, STATUS, false], [NOTE, OPACITY, 55], [NAV, THICKNESS, 300]])
})

test('Roll back is a labelled dialog in keyboard order; Escape and Cancel close it and focus returns to its control', async () => {
  await withStore({}, threeSaves)
  await open(4)
  const dialog = panel(4), button = control(4)
  expect(button).toHaveAttribute('aria-haspopup', 'dialog')
  // Opening moves focus into the dialog; its close button, rows and buttons follow in that order, each a Tab stop.
  expect(dialog.contains(document.activeElement)).toBe(true)
  const stops = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')]
  expect(stops).toEqual([within(dialog).getByRole('button', { name: word('keys.close') }), box(4, APP), box(4, NOTE),
    within(dialog).getByRole('button', { name: word('cas.history.rollback.save') }),
    within(dialog).getByRole('button', { name: word('cas.history.rollback.cancel') })])
  expect(dialog).toHaveTextContent(`${title(NOTE)}`)
  expect(dialog).toHaveTextContent(NOTE)
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Roll back to revision 4' })).toBeNull())
  expect(document.activeElement).toBe(control(4))
  await open(4)
  act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.cancel') }).click())
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Roll back to revision 4' })).toBeNull())
  expect(document.activeElement).toBe(control(4))
})

test('with nothing to roll back the panel says so and offers no save', async () => {
  await withStore({}, threeSaves)
  act(() => control(6).click())
  await waitFor(() => expect(panel(6)).toHaveTextContent(word('cas.history.rollback.none').replace('{revision}', '6')))
  expect(within(panel(6)).queryByRole('checkbox')).toBeNull()
  expect(within(panel(6)).queryByRole('button', { name: word('cas.history.rollback.save') })).toBeNull()
})

test('a store update from elsewhere redraws the page in place and keeps the open panel, its choices and focus', async () => {
  const fake = await withStore({}, threeSaves)
  await open(4)
  act(() => box(4, APP).click())
  act(() => box(4, NOTE).focus())
  const section = list().closest('[data-capsule-id]')
  // Someone else saves the thickness; the live store reads it, which redraws every capsule in place (App.tsx's drawing).
  await saveSettings(address, 6, [{ capsule: NAV, setting: THICKNESS, value: 320, replaces_revision: 1 }], 'Set thickness elsewhere', fake.fetch)
  act(() => live.publish(BigInt(fake.world.revision), 3n))
  await waitFor(() => expect(list().querySelectorAll('li.history-entry')).toHaveLength(4))
  expect(list().closest('[data-capsule-id]')).toBe(section)
  // The thickness now differs from revision 4 too; the person's unchecked status line stays unchecked.
  await waitFor(() => expect(within(panel(4)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([APP, NOTE, NAV]))
  expect(box(4, APP)).not.toBeChecked()
  expect(box(4, NOTE)).toBeChecked()
  // The thickness is new to the panel since it opened, so it starts unchecked and says so.
  expect(box(4, NAV)).not.toBeChecked()
  expect(box(4, NAV)).toHaveAccessibleDescription('Thickness 320 → 300 New since you opened this')
  expect(document.activeElement).toBe(box(4, NOTE))
})

// A logged entry given without its text, as a store's older history is.
const logged = (revision: number, intent = `Save ${revision}`) => ({ revision, name: `settings.${revision}`, made_by: { kind: 'person', id: PROFILE },
  saved_ms: Date.UTC(2026, 10, 6, 9, revision), intent, counts: { put: 0, delete: 0, set: 1, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } })
// The store's as-of reply for revision: the values then, what it can't give, and each value's current form (forward:
// a document, null when a step retired it, or a reason), as crates/capsule-store/src/lib.rs's SettingValuesAsOf gives them.
const asOfReply = (revision: number, then: ValueDocument[], forward: (ValueDocument | null | string)[], unknown: unknown[] = []) =>
  ({ body: JSON.stringify({ revision, values: then.map((doc, n) => valueRow(doc, n)), unknown,
    forward: forward.map((now, n) => ({ id: `value-${n}`, body: now && typeof now === 'object' ? JSON.stringify(now) : null,
      reason: typeof now === 'string' ? now : null })) }) })
const save = () => act(() => within(panel(4)).getByRole('button', { name: word('cas.history.rollback.save') }).click())

test("values are compared and saved in their current form: a capsule only a catalogue step changed isn't listed", async () => {
  // As of revision 4 the person held opacity 90 and thickness 300, a status line of false and a bottom bar of 200. A step at
  // 5 mapped 90 to 50 and 300 to 310, and retired the bottom bar's value; the person set the thickness to 320 since. The
  // step's effect on the status line can't be worked out.
  const reason = "The setting catalogue step at revision 5 has no migration the store holds, so its form now can't be worked out"
  const then = [stored(NOTE, OPACITY, 'personal', 90), stored(NAV, THICKNESS, 'personal', 300), stored(APP, STATUS, 'personal', false),
    stored('cas.bar.bottom', THICKNESS, 'personal', 200)]
  const fake = await withStore({ revision: 6, history: [logged(4), logged(5, 'Step the setting catalogue'), logged(6)],
    values: [stored(NOTE, OPACITY, 'personal', 50), stored(NAV, THICKNESS, 'personal', 320, { revision: 2 }), stored(APP, STATUS, 'personal', false)],
    reply: { setting_values_as_of: asOfReply(4, then, [{ ...then[0], value: 50 }, { ...then[1], value: 310 }, reason, null]) } })
  await open(4)
  expect(within(panel(4)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([APP, NAV])
  // The thickness goes back to 300 in its current form, 310, over the person's 320.
  expect(box(4, NAV)).toHaveAccessibleDescription('Thickness 320 → 310')
  expect(box(4, APP)).toBeDisabled()
  expect(box(4, APP)).toHaveAccessibleDescription(expect.stringContaining(`Can't roll back Show status line. ${reason}.`))
  save()
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.changeSets().at(-1)).toMatchObject({ intent: `Roll back ${title(NAV)} to revision 4`, reset: [],
    set: [{ replaces_revision: 2, value: { capsule: NAV, setting: THICKNESS, scope: 'personal', person: PROFILE, value: 310, revision: 3 } }] })
  expect(await mine(fake)).toEqual([[APP, STATUS, false], [NOTE, OPACITY, 50], [NAV, THICKNESS, 310]])
})

test("a step's marker that it retired values from before the log goes only on changes of that setting", async () => {
  const marker = { id: '', capsule: '', setting: THICKNESS, scope: '', person: null, locale: null,
    reason: "The setting catalogue step at revision 5 retired every layout.thickness value; any held from before the log began can't be listed" }
  await withStore({ revision: 6, history: [logged(4), logged(5), logged(6)],
    values: [stored(NAV, THICKNESS, 'personal', 300), stored(BAR, OPACITY, 'personal', 55)],
    reply: { setting_values_as_of: asOfReply(4, [], [], [marker]) } })
  await open(4)
  expect(box(4, NAV)).toBeDisabled()
  expect(box(4, NAV)).toHaveAccessibleDescription(expect.stringContaining("Can't roll back Thickness. The setting catalogue step at revision 5 retired"))
  // The bottom bar's opacity isn't a thickness, though the bar holds one too: the marker isn't on it.
  expect(box(4, BAR)).not.toBeDisabled()
  expect(box(4, BAR)).toBeChecked()
  expect(box(4, BAR)).toHaveAccessibleDescription('Opacity 55 → 100')
})

test('after the last entry, Roll back to before revision <oldest>… opens the panel as of the revision before it', async () => {
  const fake = await withStore({}, threeSaves)
  const before = within(list()).getByRole('button', { name: 'Roll back to before revision 4…' })
  expect(before).toHaveAttribute('data-focus-stop')
  expect(before.compareDocumentPosition(row(4)) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  act(() => before.click())
  await waitFor(() => expect(within(panel(3)).getAllByRole('checkbox')).toHaveLength(3))
  expect(before).toHaveAttribute('aria-haspopup', 'dialog')
  expect(within(panel(3)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([APP, NOTE, NAV])
  act(() => within(panel(3)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.changeSets().at(-1)).toMatchObject({ intent: 'Roll back 3 capsules to revision 3', set: [] })
  expect(await mine(fake)).toEqual([])
  await waitFor(() => expect(document.activeElement).toBe(within(list()).getByRole('button', { name: 'Roll back to before revision 4…' })))
})

test('a stale base is refused; the read that follows clears the refusal, and a capsule new since then starts unchecked', async () => {
  const fake = await withStore({}, threeSaves)
  await open(4)
  // Someone else saves the thickness before the person presses Roll back; the page hasn't heard yet.
  await saveSettings(address, 6, [{ capsule: NAV, setting: THICKNESS, value: 320, replaces_revision: 1 }], 'Elsewhere', fake.fetch)
  save()
  await waitFor(() => expect(within(panel(4)).getByRole('alert')).toHaveTextContent(
    /^Not rolled back\. The store refused the change: R_WORLD_REVISION: expected world revision 6, current revision 7\.$/))
  expect(fake.world.log).toHaveLength(4)
  act(() => live.publish(BigInt(fake.world.revision), 3n))
  await waitFor(() => expect(within(panel(4)).queryByRole('alert')).toBeNull())
  expect(box(4, NAV)).not.toBeChecked()
  expect(box(4, NAV)).toHaveAccessibleDescription('Thickness 320 → 300 New since you opened this')
  expect([box(4, APP), box(4, NOTE)].every(b => (b as HTMLInputElement).checked)).toBe(true)
  save()
  await waitFor(() => expect(fake.world.revision).toBe(8))
  expect(fake.changeSets().at(-1)).toMatchObject({ base_world_revision: 7, intent: 'Roll back 2 capsules to revision 4' })
  expect(await mine(fake)).toEqual([[NAV, THICKNESS, 320]])
})

test("focus the person moved away isn't pulled back by a later redraw", async () => {
  const fake = await withStore({}, threeSaves)
  await open(4)
  act(() => box(4, NOTE).focus())
  act(() => box(4, NOTE).blur())
  expect(document.activeElement).toBe(document.body)
  await act(async () => { await Promise.resolve() })
  const section = list().closest('[data-capsule-id]')
  await saveSettings(address, 6, [{ capsule: NAV, setting: THICKNESS, value: 320, replaces_revision: 1 }], 'Elsewhere', fake.fetch)
  act(() => live.publish(BigInt(fake.world.revision), 3n))
  await waitFor(() => expect(within(panel(4)).getAllByRole('checkbox')).toHaveLength(3))
  expect(list().closest('[data-capsule-id]'), 'redrawn in place').toBe(section)
  expect(document.activeElement).not.toBe(box(4, NOTE))
  expect(panel(4).contains(document.activeElement)).toBe(false)
})

test('shared values: one the person may set is listed and saved; locked, closed and off ones are neither', async () => {
  const shared = async (fake: ReturnType<typeof fakeStore>, base: number, capsule: string, setting: string, value: unknown) => {
    const change = { schema: 'capsuleer/change-set@1', id: `settings.shared-${base}`, made_by: { kind: 'person', id: PROFILE }, intent: `Share ${capsule}`,
      base_world_revision: base, check_only: false, put: [], delete: [], text: {}, state: [], reset: [],
      set: [{ replaces_revision: null, value: stored(capsule, setting, 'shared', value) }] }
    const response = await fake.fetch(`${STORE}/api/mutation`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'store:apply_change_set', args: [{ name: change.id, change_set: JSON.stringify(change) }], format: 'convex_encoded_json' }) })
    expect(response.status).toBe(200)
  }
  const fake = await withStore({}, async fake => {
    await shared(fake, 3, NAV, THICKNESS, 260)
    await shared(fake, 4, NOTE, OPACITY, 30)
    await shared(fake, 5, APP, STATUS, false)
    await shared(fake, 6, 'cas.bar.bottom', THICKNESS, 100)
  }, image => {
    // The note's opacity is locked by its type, the status line off, and the bottom bar's shared layer closed.
    image.capsules[NOTE].settings![OPACITY].policy = 'locked'
    image.capsules[APP].settings![STATUS].policy = 'off'
    ;(image.capsules['cas.bar.bottom'].settings![THICKNESS].layers as Record<string, unknown>).shared = { closed: 'scope' }
  })
  act(() => within(list()).getByRole('button', { name: 'Roll back to before revision 4…' }).click())
  await waitFor(() => expect(within(panel(3)).getAllByRole('checkbox')).toHaveLength(1))
  expect(within(panel(3)).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([NAV])
  expect(box(3, NAV)).toHaveAccessibleDescription('Thickness 260 → 248')
  act(() => within(panel(3)).getByRole('button', { name: word('cas.history.rollback.save') }).click())
  await waitFor(() => expect(fake.world.revision).toBe(8))
  expect(fake.changeSets().at(-1)).toMatchObject({ set: [], reset: [{ capsule: NAV, setting: THICKNESS, scope: 'shared', revision: 1 }] })
  expect((fake.changeSets().at(-1)!.reset as Record<string, unknown>[])[0]).not.toHaveProperty('person')
  const kept = (await loadStoredValues(address, fake.fetch)).filter(v => v.scope === 'shared').map(v => [v.capsule, v.setting, v.value]).sort()
  expect(kept).toEqual([[APP, STATUS, false], ['cas.bar.bottom', THICKNESS, 100], [NOTE, OPACITY, 30]])
})

// Goal 13 (REQ-0041): a history records that a secret was used, never its value. A value stored as secret, or a setting the
// image's labels make confidential, is listed by its setting alone; rolling it back puts the value then back still secret.
const SECRET = word('cas.history.rollback.secret')
test('a secret stored value is listed without its values, and goes back still marked secret', async () => {
  const then = [stored(NOTE, OPACITY, 'personal', 91, { secret: true }), stored(NAV, THICKNESS, 'personal', 300)]
  const fake = await withStore({ revision: 6, history: [logged(4), logged(5), logged(6)],
    values: [stored(NOTE, OPACITY, 'personal', 57, { secret: true, revision: 2 }), stored(NAV, THICKNESS, 'personal', 320, { revision: 2 })],
    reply: { setting_values_as_of: asOfReply(4, then, then) } })
  await open(4)
  expect(box(4, NOTE)).toHaveAccessibleDescription(SECRET.replace('{setting}', 'Opacity'))
  expect(box(4, NAV)).toHaveAccessibleDescription('Thickness 320 → 300')
  expect(shownText(panel(4))).not.toMatch(/91|57/)
  save()
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.changeSets().at(-1)).toMatchObject({ set: expect.arrayContaining([
    { replaces_revision: 2, value: expect.objectContaining({ capsule: NOTE, setting: OPACITY, value: 91, secret: true }) }]) })
})

test('a setting the labels make confidential is listed without its values', async () => {
  await withStore({}, threeSaves, image => { image.confidential_settings = [OPACITY] })
  await open(4)
  expect(box(4, NOTE)).toHaveAccessibleDescription(SECRET.replace('{setting}', 'Opacity'))
  expect(box(4, APP)).toHaveAccessibleDescription('Show status line false → true')
  expect(shownText(panel(4))).not.toMatch(/55|100/)
})

test('a side worked out from a secret stored at another scope stays hidden', async () => {
  // The shared opacity is a secret 57, then and now; the person's own 60 is new since, so the side then is worked out
  // from the shared layer.
  const shared = stored(NOTE, OPACITY, 'shared', 57, { secret: true })
  await withStore({ revision: 6, history: [logged(4), logged(5), logged(6)],
    values: [shared, stored(NOTE, OPACITY, 'personal', 60)],
    reply: { setting_values_as_of: asOfReply(4, [shared], [shared]) } })
  await open(4)
  expect(box(4, NOTE)).toHaveAccessibleDescription(SECRET.replace('{setting}', 'Opacity'))
  expect(shownText(panel(4))).not.toMatch(/57|60/)
})

test('a secret stored then and removed since still hides the setting', async () => {
  // As of revision 4 the shared opacity was a secret 57; it has been removed since and the person stored 60.
  const shared = stored(NOTE, OPACITY, 'shared', 57, { secret: true })
  await withStore({ revision: 6, history: [logged(4), logged(5), logged(6)],
    values: [stored(NOTE, OPACITY, 'personal', 60)],
    reply: { setting_values_as_of: asOfReply(4, [shared], [shared]) } })
  await open(4)
  expect(box(4, NOTE)).toHaveAccessibleDescription(expect.stringContaining(SECRET.replace('{setting}', 'Opacity')))
  expect(shownText(panel(4))).not.toMatch(/57|60/)
})

// Goal 24c: what the store's plan lists since revision 4, and what it adds for the capsules chosen.
const LOST = "spec.lost was last written before the log began, so its definition as of revision 4 isn't known"
const LISTED: PlannedJson[] = [{ id: 'spec.room', now: true, then: 'absent' }, { id: 'spec.old', now: false, then: 'present' },
  { id: 'spec.both', now: false, then: 'absent' }, { id: 'spec.lost', now: true, then: 'unknown', reason: LOST }]
const definitionBox = (revision: number, id: string) => within(panel(revision)).getByRole('checkbox', { name: new RegExp(id.replace('.', '\\.')) })
const saveButton = (revision: number) => within(panel(revision)).getByRole('button', { name: word('cas.history.rollback.save') })

test('capsules put or deleted since are listed by how their definitions differ; one the log can\'t give is disabled with its reason', async () => {
  const asked: string[][] = []
  await withStore({ rollback: (revision, capsules) => {
    asked.push(capsules)
    return revision !== 4 ? {} : capsules.length ? { chosen: capsules.map(id => LISTED.find(c => c.id === id)!) } : { listed: LISTED }
  } }, threeSaves)
  await open(4)
  const region = panel(4)
  expect(within(region).getAllByRole('checkbox').map(r => r.closest('tr')!.dataset.key)).toEqual([APP, NOTE, 'spec.lost', 'spec.old', 'spec.room'])
  expect(region.querySelector('tr[data-key="spec.room"]')).toHaveTextContent(word('cas.history.rollback.definition.added'))
  expect(region.querySelector('tr[data-key="spec.old"]')).toHaveTextContent(word('cas.history.rollback.definition.removed'))
  // Added and removed since: nothing differs, so it isn't listed.
  expect(region.querySelector('tr[data-key="spec.both"]')).toBeNull()
  const lost = definitionBox(4, 'spec.lost')
  expect(lost).toBeDisabled()
  expect(lost).toHaveAccessibleDescription(expect.stringContaining(`Can't roll back its definition. ${LOST}.`))
  // A value row keeps its line; the listing was asked with no capsules, and the chosen definitions planned in row order.
  expect(region.querySelector(`tr[data-key="${NOTE}"]`)).toHaveTextContent('55 → 100')
  await waitFor(() => expect(asked).toContainEqual(['spec.old', 'spec.room']))
  expect(asked[0]).toEqual([])
})

test('choosing a definition lists what the store adds so no reference breaks, and Roll back saves it through rollback_capsules', async () => {
  const fake = await withStore({ rollback: (revision, capsules) => !capsules.length ? { listed: LISTED.slice(0, 1) } : { chosen: [
    { id: 'spec.room', now: true, then: 'absent' },
    { id: NAV, now: true, then: 'present', added_by: { capsule: 'spec.room', field: 'home.capsule', side: 'refers' } },
    { id: 'spec.host', now: false, then: 'present', added_by: { capsule: NAV, field: 'family.of', side: 'needed' } }] } }, threeSaves)
  await open(4)
  const region = panel(4)
  // The also table, after its line saying why they go too.
  await waitFor(() => expect(region).toHaveTextContent(word('cas.history.rollback.also')))
  const also = region.querySelector<HTMLElement>('[data-capsule-id="cas.rollback.also"]')!
  expect([...also.querySelectorAll('tbody tr')].map(tr => tr.textContent)).toEqual([
    `${title(NAV)} (${NAV}) - its home.capsule names spec.room, which goes`,
    `spec.host (spec.host) - ${title(NAV)}'s family.of names it as it was then`])
  expect(saveButton(4)).toBeEnabled()
  // Once the plan is read the dialog no longer says it is checking.
  expect(region).not.toHaveTextContent(word('cas.history.rollback.planning').replace('{revision}', '4'))
  act(() => saveButton(4).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  const call = fake.calls.find(c => c.name === 'rollback_capsules')!
  const { revision, capsules, change_set: text } = call.args as { revision: number; capsules: string[]; change_set: string }
  expect([revision, capsules]).toEqual([4, ['spec.room']])
  const change = JSON.parse(text)
  expect([change.put, change.delete, change.made_by, change.intent]).toEqual([[], [], { kind: 'person', id: PROFILE }, 'Roll back 3 capsules to revision 4'])
  expect(change.reset.map((r: { capsule: string }) => r.capsule).sort()).toEqual([APP, NOTE])
  expect(fake.calls.some(c => c.name === 'apply_change_set' && c.args?.name === change.id)).toBe(true)
})

test('a rollback the store\'s check refuses shows why and saves nothing; without the definition the values save as before', async () => {
  const refusal = 'R_DELETE_USED: spec.room is still named by cas.navigation home.capsule'
  const fake = await withStore({ rollback: (_, capsules) => !capsules.length ? { listed: LISTED.slice(0, 1) }
    : { chosen: [{ id: 'spec.room', now: true, then: 'absent' }], refusals: [refusal] } }, threeSaves)
  await open(4)
  const alert = await within(panel(4)).findByRole('alert')
  expect(alert).toHaveTextContent(`This can't be rolled back as chosen. R_ROLLBACK: ${refusal}`)
  expect(saveButton(4)).toBeDisabled()
  act(() => definitionBox(4, 'spec.room').click())
  await waitFor(() => expect(saveButton(4)).toBeEnabled())
  expect(within(panel(4)).queryByRole('alert')).toBeNull()
  act(() => saveButton(4).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  expect(fake.calls.some(c => c.name === 'rollback_capsules')).toBe(false)
  expect(await mine(fake)).toEqual([[NAV, THICKNESS, 300]])
})

test('a listing or plan the store can\'t give is named, never guessed', async () => {
  const outside = JSON.stringify({ refusals: [{ code: 'R_ROLLBACK', message: 'Revision 4 is outside the log; it can roll back to revisions 5 to 6' }] })
  const fake = await withStore({ reply: { rollback_plan: { status: 530, body: outside } } }, threeSaves)
  act(() => control(4).click())
  expect(await within(panel(4)).findByRole('alert')).toHaveTextContent("The capsules changed since revision 4 couldn't be listed: " +
    "The store can't plan a rollback to revision 4: R_ROLLBACK: Revision 4 is outside the log; it can roll back to revisions 5 to 6")
  // The values still roll back: their rows stay, and Roll back saves them.
  expect(panel(4).querySelector(`tr[data-key="${NOTE}"]`)).toHaveTextContent('55 → 100')
  expect(saveButton(4)).toBeEnabled()
  act(() => saveButton(4).click())
  await waitFor(() => expect(fake.world.revision).toBe(7))
  // A Convex reply: [0, value] answers with the value, [1, reason] refuses with the reason.
  const fetcher = ([tag, value]: [number, unknown]) => async () => new Response(JSON.stringify(tag === 0 ? { status: 'success', value }
    : { status: 'error', errorMessage: String(value), errorData: value }), { status: tag === 0 ? 200 : 560 })
  const plan = (body: [number, unknown]) => rollbackPlan(address, 4, ['spec.room'], 6, [], [], 'Roll back', fetcher(body))
  await expect(plan([0, '{"revision":5,"listed":[],"chosen":[],"report":{"refusals":[]}}'])).rejects.toThrow('is not a plan for revision 4')
  await expect(plan([0, '{"revision":4,"listed":[{"id":"a","now":true,"then":"unknown"}],"chosen":[],"report":{"refusals":[]}}']))
    .rejects.toThrow("names a capsule it doesn't describe")
  await expect(plan([0, 'not json'])).rejects.toThrow('is not a plan for revision 4')
  await expect(plan([0, '{"revision":4,"listed":[],"chosen":[],"report":{}}'])).rejects.toThrow('is not a plan for revision 4')
  await expect(plan([0, '{"revision":4,"listed":[],"chosen":[],"report":{"refusals":[{"code":"R_X"}]}}'])).rejects.toThrow('is not a plan for revision 4')
  await expect(plan([1, 'History holds no saved changes yet, so it can\'t roll back to revision 4']))
    .rejects.toThrow("The store can't plan a rollback to revision 4: History holds no saved changes yet")
  expect(await plan([0, JSON.stringify({ revision: 4, listed: [], report: { refusals: [] }, chosen: [{ id: 'spec.room', now: false, then: 'present',
    added_by: { capsule: 'spec.child', field: 'home.capsule', side: 'needed' } }] })])).toEqual({ revision: 4, listed: [], refusals: [],
    chosen: [{ id: 'spec.room', now: false, then: 'present', addedBy: { capsule: 'spec.child', field: 'home.capsule', side: 'needed' } }] })
})
