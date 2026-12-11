// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// trace: REQ-0047 ARC-0022 TST-0032 BRN-0124
// BRN-0124: the Help dialog is the cas.help capsule (capsuleer-schemas/platform/help*.json), drawn by the frame, text and table
// renderers; the frame gives its ports what it knows of the capsule the help action was raised on (src/dialog.tsx
// subjectFacts). First what the frame knows, then the dialog as a person meets it through ImageView and the emitted CAS
// image. help-browser.test.mjs checks F1, the real modal, its fit and focus.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { ImageView } from './App'
import { subjectFacts } from './dialog'
import type { AppImage } from './image'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import cas from './fixtures/cas-unlocked'
import demo from '../demo-image.json'

const image = {
  capsules: {
    'a.helped': { text: { title_key: 'a.helped.title', help_key: 'a.helped.help', intent: 'Not shown when there is help.' } },
    'a.intent': { text: { title_key: 'a.intent.title', intent: 'Keep notes within reach.' } },
    'a.missing': { text: { title_key: 'a.missing.title', help_key: 'a.missing.help', intent: 'Not a stand-in for the missing help.' } },
    'a.untitled': { text: { title_key: 'a.untitled.title', help_key: 'a.helped.help' } },
    'a.bare': { text: { title_key: 'a.helped.title' } },
  },
  text: { 'en-GB': {
    'a.helped.title': { text: 'Notes' }, 'a.helped.help': { text: 'Notes keeps workspace notes within reach.' },
    'a.intent.title': { text: 'Activity' }, 'a.missing.title': { text: 'Reference' },
    'action.set.label': { text: 'Set' }, 'action.set.help': { text: 'Give one of its settings a value of its own.' },
    'action.reset.label': { text: 'Reset' }, 'action.reset.help': { text: 'Clear its own value for a setting.' },
  } },
} as unknown as AppImage
const NAMES = ['title', 'has_title', 'title_missing', 'help', 'has_help', 'help_missing', 'intent', 'has_intent', 'has_nothing']
const facts = (shown: AppImage, id: string, locale = 'en-GB') => {
  const fact = subjectFacts(shown, locale, id)
  return Object.fromEntries(NAMES.map(name => [name, fact(name)]))
}

test('the frame gives the dialog the capsule\'s title and help text, its intent only without help, and flags what is missing', () => {
  expect(facts(image, 'a.helped')).toEqual({ title: 'Notes', has_title: true, title_missing: false, help: 'Notes keeps workspace notes within reach.',
    has_help: true, help_missing: false, intent: undefined, has_intent: false, has_nothing: false })
  expect(facts(image, 'a.intent')).toMatchObject({ title: 'Activity', help: undefined, has_help: false, intent: 'Keep notes within reach.', has_intent: true })
  expect(facts(image, 'a.missing')).toMatchObject({ help: undefined, has_help: false, help_missing: true, has_intent: false, has_nothing: false })
  expect(facts(image, 'a.untitled')).toMatchObject({ title: undefined, has_title: false, title_missing: true, has_help: true })
  expect(facts(image, 'a.bare')).toMatchObject({ has_help: false, has_intent: false, has_nothing: true })
  expect(subjectFacts(image, 'en-GB', 'a.helped')('a.helped.title'), 'a name it doesn\'t know gives nothing').toBeUndefined()
})

const all = catalogue.settings.map(s => s.id)
const off = (ids: string[]) => Object.fromEntries(ids.map(id => [id, { policy: 'off' }]))
function acting(settings: Record<string, unknown>, capabilities: unknown = ['reset', 'set'], packaged?: Record<string, unknown>) {
  const acted = structuredClone(image) as unknown as { capsules: Record<string, unknown>; settings?: unknown }
  acted.capsules['a.acting'] = { text: { title_key: 'a.helped.title', help_key: 'a.helped.help' }, settings, capabilities }
  if (packaged) acted.settings = packaged
  return acted as unknown as AppImage
}
test('each action in the capabilities is listed by its words, with how many settings at policy on it can change', () => {
  const actions = (shown: AppImage) => subjectFacts(shown, 'en-GB', 'a.acting')('actions') as { label: string; help: string; settings: string }[]
  const settings = String(all.length - 4)
  expect(actions(acting({ ...off(all.slice(0, 3)), [all[3]]: { policy: 'locked' } }))).toEqual([
    { label: 'Reset', help: 'Clear its own value for a setting.', settings }, { label: 'Set', help: 'Give one of its settings a value of its own.', settings }])
  // A setting left out of the capsule's entry is on, and a package's settings in the image count as the catalogue's do.
  const packaged = { 'content.acme.zoom': { definition: { value_type: { kind: 'int' }, default: 5 }, layers: {} } }
  expect(actions(acting({}, ['set'], packaged))[0].settings).toBe(String(all.length + 1))
  expect(subjectFacts(acting({}, []), 'en-GB', 'a.acting')('has_actions'), 'an empty list shows no table').toBe(false)
  expect(subjectFacts(image, 'en-GB', 'a.helped')('has_actions')).toBe(false)
  // A missing action word throws, so the table capsule shows its missing-text error; no key is ever a value.
  expect(() => subjectFacts(acting({}), 'fr-FR', 'a.acting')('actions')).toThrow('Missing text in fr-FR.')
})

// ---------- the dialog, as a person meets it ----------
const help = (container: HTMLElement, capsule: string) => act(() => {
  container.querySelector('[data-capsule-id="cas.app"]')!.dispatchEvent(new CustomEvent('capsule-dispatch',
    { bubbles: true, detail: { capsule, target: { kind: 'action', action: 'help' } } }))
})
const dialog = () => screen.queryByRole('dialog')
const shown = (id: string) => dialog()?.querySelector(`[data-capsule-id="${id}"]`) ?? null
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

test('the floating note\'s Help is the cas.help capsule: its title, its help text and What you can do, Reset and Set among it', () => {
  const built = cas as unknown as AppImage
  const { container } = render(<ImageView image={built} />)
  expect(container.querySelector('[data-capsule-id="cas.help"]'), 'closed, it is drawn nowhere').toBeNull()
  help(container, 'cas.floating')
  const panel = dialog()!
  expect(panel).toHaveAccessibleName('Help')
  expect(panel.closest('[data-capsule-id]'), 'beside the app root, outside every capsule').toBeNull()
  expect(shown('cas.help.subject')).toHaveTextContent('Floating note')
  expect(shown('cas.help.text')).toHaveTextContent(built.text['en-GB']['cas.floating.help'].text)
  for (const id of ['cas.help.intent', 'cas.help.none', 'cas.help.title_missing', 'cas.help.text_missing']) expect(shown(id), id).toBeNull()
  const table = shown('cas.help.actions')!
  expect(within(table as HTMLElement).getByText('What you can do')).toBeInTheDocument()
  const entries = built.capsules['cas.floating'].settings
  const on = [...all, ...Object.keys(built.settings ?? {})].filter(id => (entries[id]?.policy ?? 'on') === 'on').length
  const rows = [...table.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent))
  // Core 24 (BRN-0135): the orders a command can give it too, each with no settings to count.
  const word = (key: string) => built.text['en-GB'][key].text
  expect(rows).toEqual(['focus', 'hide', 'move', 'rename', 'reset', 'set', 'show'].map(action =>
    [word(`action.${action}.label`), action === 'reset' || action === 'set' ? String(on) : '', word(`action.${action}.help`)]))
})

test('a capsule with no help key shows its intent, labelled Intent; one with neither says so; none shows actions it hasn\'t', () => {
  const copy = structuredClone(cas) as unknown as AppImage
  const note = copy.capsules['cas.floating'] as unknown as { text: Record<string, unknown>; capabilities: string[] }
  delete note.text.help_key
  note.capabilities = []
  const { container } = render(<ImageView image={copy} />)
  help(container, 'cas.floating')
  expect(shown('cas.help.intent')).toHaveTextContent(`Intent${note.text.intent as string}`)
  expect(shown('cas.help.text')).toBeNull()
  expect(shown('cas.help.actions'), 'no capabilities, no table').toBeNull()
  fireEvent(dialog()!, new Event('cancel', { cancelable: true }))
  delete note.text.intent
  cleanup()
  const bare = render(<ImageView image={copy} />)
  help(bare.container, 'cas.floating')
  expect(shown('cas.help.none')).toHaveTextContent(copy.text['en-GB']['cas.help.none'].text)
})

test('a title or help text the table lacks shows its missing line, and no key or id is drawn', () => {
  const copy = structuredClone(cas) as unknown as AppImage
  delete copy.text['en-GB']['cas.floating.title']; delete copy.text['en-GB']['cas.floating.help']
  const { container } = render(<ImageView image={copy} />)
  help(container, 'cas.floating')
  expect(shown('cas.help.title_missing')).toHaveTextContent(copy.text['en-GB']['cas.help.title_missing'].text)
  expect(shown('cas.help.text_missing')).toHaveTextContent(copy.text['en-GB']['cas.help.text_missing'].text)
  expect(shown('cas.help.subject')).toBeNull()
  expect(dialog()!.textContent).not.toMatch(/cas\.floating/)
})

test('the close button is named by keys.close, from the base table when the locale lacks it, and is left out when neither has it', () => {
  const copy = structuredClone(cas) as unknown as AppImage
  copy.text['en-GB']['keys.close'] = { text: 'Dismiss' }
  copy.text['fr-FR'] = structuredClone(copy.text['en-GB'])
  delete copy.text['fr-FR']['keys.close']
  const french = render(<ImageView image={copy} locale="fr-FR" />)
  help(french.container, 'cas.floating')
  expect(within(dialog()!).getByRole('button', { name: 'Dismiss' })).toHaveFocus()
  cleanup()
  delete copy.text['en-GB']['keys.close']
  const unnamed = render(<ImageView image={copy} />)
  help(unnamed.container, 'cas.floating')
  expect(dialog()!.querySelector('.capsule-dialog-close'), 'no close button rather than a made-up name').toBeNull()
  fireEvent(dialog()!, new Event('cancel', { cancelable: true }))
  expect(dialog(), 'Escape still closes it').toBeNull()
})

test.each(['Escape', 'Close'] as const)('%s closes Help and gives focus back to the capsule it was about', how => {
  const { container } = render(<ImageView image={cas as unknown as AppImage} />)
  help(container, 'cas.floating')
  const panel = dialog()!
  if (how === 'Escape') fireEvent(panel, new Event('cancel', { cancelable: true }))
  else fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(container.querySelector('[data-capsule-id="cas.floating"]'))
})

test('Help is in every world: a world without CAS\'s frame (the climate demo) opens it on the help action', () => {
  // Issue 754: the dialogs are platform capsules in the store's baseline (capsuleer-schemas/platform), not CAS's frame.
  const { container } = render(<ImageView image={demo as unknown as AppImage} appId="climate.app" />)
  expect(container.querySelector('[data-capsule-id^="cas."]'), 'the demo draws nothing of CAS').toBeNull()
  act(() => {
    container.querySelector('[data-capsule-id="climate.app"]')!.dispatchEvent(new CustomEvent('capsule-dispatch',
      { bubbles: true, detail: { capsule: 'climate.guard', target: { kind: 'action', action: 'help' } } }))
  })
  expect(dialog()).toHaveAccessibleName('Help')
  expect(shown('cas.help.subject')).toHaveTextContent('Climate Guard')
})

test('a world without a help dialog capsule opens nothing on the help action', () => {
  const copy = structuredClone(cas) as unknown as AppImage
  for (const id of Object.keys(copy.capsules)) if (id === 'cas.help' || id.startsWith('cas.help.')) delete copy.capsules[id]
  const { container } = render(<ImageView image={copy} />)
  help(container, 'cas.floating')
  expect(dialog()).toBeNull()
})
