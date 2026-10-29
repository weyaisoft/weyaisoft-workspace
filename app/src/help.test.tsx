// trace: BRN-0007 REQ-0034 IMP-0020 TST-0018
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
    'a.intent.title': { text: 'Activity' }, 'a.missing.title': { text: 'Reference' },
  } },
} as unknown as AppImage

test('help shows the title and help text from the text table, not the intent', () => {
  expect(helpText(image, 'en-GB', 'a.helped')).toEqual({ title: 'Notes', label: 'Help', text: 'Notes keeps workspace notes within reach.', errors: [] })
})

test('a capsule with no help key shows its intent, labelled as the intent', () => {
  expect(helpText(image, 'en-GB', 'a.intent')).toEqual({ title: 'Activity', label: 'Intent', text: 'Keep notes within reach.', errors: [] })
})

test('a key the text table lacks is the capsule\'s own error, and no key or id is shown', () => {
  const missing = helpText(image, 'en-GB', 'a.missing')
  expect(missing).toEqual({ title: 'Reference', label: 'Help', errors: ['Its help text is missing from the text table.'] })
  const untitled = helpText(image, 'en-GB', 'a.untitled')
  expect(untitled).toEqual({ title: undefined, label: 'Help', text: 'Notes keeps workspace notes within reach.', errors: ['Its title is missing from the text table.'] })
  // Another locale has no entries at all.
  expect(helpText(image, 'fr-FR', 'a.helped').errors).toEqual(['Its title is missing from the text table.', 'Its help text is missing from the text table.'])
  for (const shown of [missing, untitled].flatMap(h => [h.title, h.text, ...h.errors]))
    expect(String(shown)).not.toMatch(/a\.(missing|untitled|helped)/)
})

test('a capsule with neither help nor intent says so', () => {
  expect(helpText(image, 'en-GB', 'a.bare')).toEqual({ title: 'Notes', label: 'Help', errors: ['It has no help text or intent.'] })
})
