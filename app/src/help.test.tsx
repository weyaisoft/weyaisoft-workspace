// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// trace: REQ-0047 ARC-0022 TST-0032
import '@testing-library/jest-dom/vitest'
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { helpActions, helpText, HelpPanel } from './help'
import type { AppImage } from './image'
import catalogue from '../../capsuleer-schemas/catalogue/settings.json'
import cas from '../cas-image.json'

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
    'a.intent.title': { text: 'Activity' }, 'a.missing.title': { text: 'Reference' }, 'keys.close': { text: 'Close' },
    // Ticket 2497: the panel's own words are text keys, as the platform's capsuleer-schemas/catalogue/text.en-GB.json gives them.
    'cas.help.label': { text: 'Help' }, 'cas.help.intent_label': { text: 'Intent' }, 'cas.help.title': { text: 'Help' },
    'cas.help.title_missing': { text: 'Its title is missing from the text table.' },
    'cas.help.close_missing': { text: 'The close control\'s name is missing from the text table.' },
    'cas.help.text_missing': { text: 'Its help text is missing from the text table.' },
    'cas.help.none': { text: 'It has no help text or intent.' },
  } },
} as unknown as AppImage

test('help shows the title and help text from the text table, not the intent', () => {
  expect(helpText(image, 'en-GB', 'a.helped')).toEqual({ title: 'Notes', close: 'Close', label: 'Help', text: 'Notes keeps workspace notes within reach.', errors: [] })
})

test('a capsule with no help key shows its intent, labelled as the intent', () => {
  expect(helpText(image, 'en-GB', 'a.intent')).toEqual({ title: 'Activity', close: 'Close', label: 'Intent', text: 'Keep notes within reach.', errors: [] })
})

test('a key the text table lacks is the capsule\'s own error, and no key or id is shown', () => {
  const missing = helpText(image, 'en-GB', 'a.missing')
  expect(missing).toEqual({ title: 'Reference', close: 'Close', label: 'Help', errors: ['Its help text is missing from the text table.'] })
  const untitled = helpText(image, 'en-GB', 'a.untitled')
  expect(untitled).toEqual({ title: undefined, close: 'Close', label: 'Help', text: 'Notes keeps workspace notes within reach.', errors: ['Its title is missing from the text table.'] })
  // Another locale has no entries at all.
  expect(helpText(image, 'fr-FR', 'a.helped').errors).toEqual(['Its title is missing from the text table.',
    'The close control\'s name is missing from the text table.', 'Its help text is missing from the text table.'])
  for (const shown of [missing, untitled].flatMap(h => [h.title, h.text, ...h.errors]))
    expect(String(shown)).not.toMatch(/a\.(missing|untitled|helped)/)
})

test('the close control is named by keys.close, and a table without it is an error, never the key', () => {
  const unnamed = structuredClone(image)
  delete unnamed.text['en-GB']['keys.close']
  const shown = helpText(unnamed, 'en-GB', 'a.helped')
  expect(shown).toEqual({ title: 'Notes', close: undefined, label: 'Help', text: 'Notes keeps workspace notes within reach.',
    errors: ['The close control\'s name is missing from the text table.'] })
  expect(JSON.stringify(shown)).not.toContain('keys.close')
  unnamed.text['en-GB']['keys.close'] = { text: '  ' }
  expect(helpText(unnamed, 'en-GB', 'a.helped').close).toBeUndefined()
  expect(helpText(unnamed, 'en-GB', 'a.helped').errors).toContain("The close control's name is missing from the text table.")
})

test('a missing or blank locale close name falls back to the base text table', () => {
  const localized = structuredClone(image)
  localized.text['en-GB']['keys.close'] = { text: 'Dismiss' }
  localized.text['fr-FR'] = { ...localized.text['en-GB'] }
  delete localized.text['fr-FR']['keys.close']
  expect(helpText(localized, 'fr-FR', 'a.helped').close).toBe('Dismiss')
  localized.text['fr-FR']['keys.close'] = { text: '  ' }
  expect(helpText(localized, 'fr-FR', 'a.helped').close).toBe('Dismiss')
  localized.text['fr-FR']['keys.close'] = { text: 'Fermer' }
  expect(helpText(localized, 'fr-FR', 'a.helped').close).toBe('Fermer')
  delete localized.text['en-GB']['keys.close']
  expect(helpText(localized, 'de-DE', 'a.helped').close).toBe('Fermer')
})

test('a capsule with neither help nor intent says so', () => {
  expect(helpText(image, 'en-GB', 'a.bare')).toEqual({ title: 'Notes', close: 'Close', label: 'Help', errors: ['It has no help text or intent.'] })
})

// ---------- Ticket 2748: What you can do ----------

const all = catalogue.settings.map(s => s.id)
const off = (ids: string[]) => Object.fromEntries(ids.map(id => [id, { policy: 'off' }]))
function acting(settings: Record<string, unknown>, capabilities: unknown = ['reset', 'set'], packaged?: Record<string, unknown>) {
  const acted = structuredClone(image) as unknown as { capsules: Record<string, unknown>; settings?: unknown; text: Record<string, Record<string, unknown>> }
  acted.capsules['a.acting'] = { text: { title_key: 'a.helped.title', help_key: 'a.helped.help' }, settings, capabilities }
  if (packaged) acted.settings = packaged
  Object.assign(acted.text['en-GB'], {
    'cas.help.can_do': { text: 'What you can do' }, 'cas.help.setting_count': { text: '{count} settings' },
    'cas.help.setting_count_one': { text: '1 setting' }, 'action.set.label': { text: 'Set' },
    'action.set.help': { text: 'Give one of its settings a value of its own.' }, 'action.reset.label': { text: 'Reset' },
    'action.reset.help': { text: 'Clear its own value for a setting, so the setting takes the value it inherits.' },
  })
  return acted as unknown as AppImage
}

test('each action in the capabilities is listed by its words, with how many settings at policy on it can change', () => {
  const shown = helpActions(acting({ ...off(all.slice(0, 3)), [all[3]]: { policy: 'locked' } }), 'en-GB', 'a.acting')
  const settings = `${all.length - 4} settings`
  expect(shown).toEqual({ heading: 'What you can do', actions: [
    { id: 'reset', label: 'Reset', help: 'Clear its own value for a setting, so the setting takes the value it inherits.', settings },
    { id: 'set', label: 'Set', help: 'Give one of its settings a value of its own.', settings },
  ] })
  // A setting left out of the capsule's entry is on, and a package's settings in the image count as the catalogue's do.
  expect(helpActions(acting({}), 'en-GB', 'a.acting')?.actions[0].settings).toBe(`${all.length} settings`)
  const packaged = { 'content.acme.zoom': { definition: { value_type: { kind: 'int' }, default: 5 }, layers: {} } }
  expect(helpActions(acting({}, ['set'], packaged), 'en-GB', 'a.acting')?.actions[0].settings).toBe(`${all.length + 1} settings`)
  expect(helpActions(acting(off(all.slice(1))), 'en-GB', 'a.acting')?.actions[1].settings).toBe('1 setting')
})

test('an empty or missing capability list shows no section', () => {
  expect(helpActions(acting({}, []), 'en-GB', 'a.acting')).toBeUndefined()
  const unlisted = acting({})
  delete (unlisted.capsules['a.acting'] as { capabilities?: unknown }).capabilities
  expect(helpActions(unlisted, 'en-GB', 'a.acting')).toBeUndefined()
  expect(helpActions(image, 'en-GB', 'a.helped')).toBeUndefined()
  expect(helpActions(image, 'en-GB', 'a.gone')).toBeUndefined()
})

test('a missing action word is the missing-text line, never the key or the id', () => {
  const unworded = acting({})
  delete unworded.text['en-GB']['action.set.help']; delete unworded.text['en-GB']['cas.help.can_do']
  const shown = helpActions(unworded, 'fr-FR', 'a.acting')!
  expect(shown.heading).toBe('Missing text in fr-FR.')
  expect(shown.actions[1]).toEqual({ id: 'set', label: 'Set', help: 'Missing text in fr-FR.', settings: `${all.length} settings` })
  expect(JSON.stringify(shown)).not.toMatch(/action\.|cas\.help/)
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

test('the floating note\'s Help panel shows What you can do with Set and Reset; a capsule with none shows no section', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const built = cas as unknown as AppImage
  const note = built.capsules['cas.floating'] as unknown as { capabilities: string[] }
  expect(note.capabilities).toEqual(['reset', 'set'])
  const { unmount } = render(<HelpPanel image={built} locale="en-GB" capsule="cas.floating" close={() => {}} />)
  const section = within(document.querySelector('dialog')!).getByRole('region', { name: 'What you can do' })
  const rows = within(section).getAllByRole('listitem')
  expect(rows.map(row => row.querySelector('.help-action-name')?.textContent)).toEqual(['Reset', 'Set'])
  // The count is the catalogue's and the image's settings less those the note's type turns off or locks.
  const entries = built.capsules['cas.floating'].settings
  const on = [...all, ...Object.keys(built.settings ?? {})].filter(id => (entries[id]?.policy ?? 'on') === 'on').length
  expect(on).toBeGreaterThan(1)
  for (const row of rows) expect(row).toHaveTextContent(`${on} settings`)
  unmount()
  const none = structuredClone(built)
  ;(none.capsules['cas.floating'] as unknown as { capabilities: string[] }).capabilities = []
  render(<HelpPanel image={none} locale="en-GB" capsule="cas.floating" close={() => {}} />)
  expect(document.querySelector('.help-actions')).toBeNull()
  expect(within(document.querySelector('dialog')!).queryByText('What you can do')).toBeNull()
})
