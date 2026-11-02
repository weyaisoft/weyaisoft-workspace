// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
import { expect, test } from 'vitest'
import { helpText } from './help'
import type { AppImage } from './image'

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
    // Ticket 2497: the panel's own words are text keys, as CAS's packages/cas/frame/text.en-GB.json gives them.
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
