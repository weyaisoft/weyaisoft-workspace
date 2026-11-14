// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// Ticket 2497 spec: the words a setting field and the Help panel draw come from the image's text table. Expected red: the
// field's Reset, Reset all and Make default and the panel's labels, title and close fallbacks and error lines are literals,
// and CAS has no cas.setting.reset*, cas.setting.make_default or cas.help.* keys yet.
// A key the table lacks is the capsule's own "Missing text in <locale>." error (as the menu draws it), never a blank and
// never a stand-in English word.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { HelpPanel } from './help'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { PROFILE } from './fixtures/store'
import { withStoredValues } from './store'
import cas from '../cas-image.json'
import english from '../../capsuleer-schemas/catalogue/text.en-GB.json'

vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.navigation', FIELD = 'spec.keyed', PAGE = 'cas.pages.settings', SETTING = 'layout.thickness'
const source = english.entries as Record<string, string>
const emitted = cas.text['en-GB'] as Record<string, { text: string }>
const helpKeys = (table: Record<string, unknown>) => Object.keys(table).filter(key => key.startsWith('cas.help.'))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

// ---------- Done 1: CAS publishes the keys ----------

test.each([
  ['cas.setting.reset', 'Reset'], ['cas.setting.reset_all', 'Reset all ({count})'], ['cas.setting.make_default', 'Make default'],
  ['cas.help.label', 'Help'], ['cas.help.intent_label', 'Intent'], ['cas.help.title', 'Help'],
])('D1 CAS publishes %s as "%s" in its source text and its emitted table', (key, word) => {
  expect(source[key], 'source text key').toBe(word)
  expect(emitted[key]?.text, 'rebuilt CAS text key').toBe(word)
})

test('D1 the Help panel\'s four error lines and its close fallback each have a CAS key, in the source and the emitted table', () => {
  // The title label, the intent label and the title fallback are three cas.help keys; the lines for a missing title, a
  // missing close name, a missing help text and a capsule with neither help nor intent are four more.
  expect(helpKeys(source).length, 'source cas.help.* keys').toBeGreaterThanOrEqual(7)
  for (const key of helpKeys(source)) {
    expect(source[key].trim(), key).not.toBe('')
    expect(emitted[key]?.text, `${key} in the rebuilt CAS image`).toBe(source[key])
  }
  const lines = helpKeys(source).map(key => source[key])
  for (const old of ['Its title is missing from the text table.', 'Its help text is missing from the text table.',
    'It has no help text or intent.', 'The close control\'s name is missing from the text table.'])
    expect(lines, `a key says: ${old}`).toContain(old)
})

// ---------- The setting field ----------

function fieldImage() {
  const image = structuredClone(cas) as unknown as AppImage
  const sample = structuredClone(image.capsules['cas.pages.settings.text'])
  image.capsules[FIELD] = { ...sample, declaration: { ...sample.declaration, id: FIELD, type: { id: 'setting_field', version: 1 } },
    renderer: 'setting_field', text: { title_key: `${FIELD}.title` }, settings: {},
    home: { capsule: PAGE, revision: 1, host: 'main' }, family: { binding: { kind: 'setting', key: `${NAV}/${SETTING}` } } }
  image.text['en-GB'][`${FIELD}.title`] = { text: 'A capsule title, not the setting label' }
  setFixed(image.capsules[FIELD], 'placement.display', 'full')
  return image
}
function showField(image: AppImage) {
  const resolved = withStoredValues(image, [], PROFILE)
  const view = render(<ImageView image={resolved.image} storedErrors={resolved.errors} pageId={PAGE} />)
  const field = view.container.querySelector<HTMLElement>(`[data-capsule-id="${FIELD}"]`)!
  expect(field, 'the fixture field is drawn on Settings').not.toBeNull()
  return field
}
const SETTING_KEYS = ['cas.setting.reset', 'cas.setting.reset_all', 'cas.setting.make_default'] as const

test('D3 a setting field draws Reset, Reset all and Make default from the text table, and Reset all fills in its count', () => {
  const image = fieldImage()
  image.text['en-GB']['cas.setting.reset'] = { text: 'Wipe mine' }
  image.text['en-GB']['cas.setting.reset_all'] = { text: 'Wipe all ({count}) mine' }
  image.text['en-GB']['cas.setting.make_default'] = { text: 'Share mine' }
  const field = showField(image)
  expect(within(field).getByRole('button', { name: 'Wipe mine' })).toBeInTheDocument()
  expect(within(field).getByRole('button', { name: /^Wipe all \(\d+\) mine$/ })).toBeInTheDocument()
  expect(within(field).getByRole('button', { name: 'Share mine' })).toBeInTheDocument()
  expect(field.textContent, 'the placeholder is replaced').not.toContain('{count}')
  for (const old of [/^Reset/, /^Make default$/]) expect(within(field).queryByRole('button', { name: old }), String(old)).toBeNull()
  expect(within(field).queryByRole('alert')).toBeNull()
})

test('D3 the real CAS table gives the words the field has always drawn', () => {
  const field = showField(fieldImage())
  expect(within(field).getByRole('button', { name: 'Reset' })).toBeInTheDocument()
  expect(within(field).getByRole('button', { name: /^Reset all \(\d+\)$/ })).toBeInTheDocument()
  expect(within(field).getByRole('button', { name: 'Make default' })).toBeInTheDocument()
})

test.each(SETTING_KEYS)('D3 a table without %s makes the field show its error, never a blank or the English word', key => {
  const image = fieldImage()
  delete image.text['en-GB'][key]
  const field = showField(image)
  expect(within(field).getByRole('alert')).toHaveTextContent(/Missing text in en-GB/)
  expect(within(field).queryByRole('button', { name: /^(Reset|Make default)/ }), 'no English stand-in').toBeNull()
  expect(field.textContent).not.toContain(key)
})

// ---------- The Help panel ----------

const OLD_ENGLISH = ['Help', 'Intent', 'Close', 'Its title is missing from the text table.', 'Its help text is missing from the text table.',
  'It has no help text or intent.', 'The close control\'s name is missing from the text table.']
function helpImage() {
  const image = structuredClone(cas) as unknown as AppImage
  const table = image.text['en-GB']
  const add = (id: string, text: Record<string, string>) => { image.capsules[id] = { text } as unknown as AppImage['capsules'][string] }
  add('spec.helped', { title_key: 'spec.helped.title', help_key: 'spec.helped.help' })
  add('spec.intent', { title_key: 'spec.intent.title', intent: 'Spec intent body' })
  add('spec.bare', { title_key: 'spec.bare.title' })
  add('spec.untitled', { title_key: 'spec.untitled.title', help_key: 'spec.untitled.help' })
  for (const [key, text] of [['spec.helped.title', 'Spec Notes'], ['spec.helped.help', 'Spec help body'], ['spec.intent.title', 'Spec Activity'],
    ['spec.bare.title', 'Spec Bare']]) table[key] = { text }
  table['keys.close'] = { text: 'Dismiss it' }
  return image
}
function showHelp(image: AppImage, capsule: string) {
  const view = render(<HelpPanel image={image} locale="en-GB" capsule={capsule} close={() => {}} />)
  const dialog = view.container.querySelector('dialog')!
  return { dialog, alerts: [...dialog.querySelectorAll('[role="alert"]')].map(element => element.textContent ?? ''),
    heading: dialog.querySelector('h2')?.textContent, label: dialog.querySelector('h3')?.textContent,
    close: dialog.querySelector('button.help-close')?.getAttribute('aria-label') }
}
const mark = (key: string) => `«${key}»`

test('D3 the Help panel draws its labels, title fallback and error lines from the text table', () => {
  const image = helpImage()
  const table = image.text['en-GB']
  for (const key of helpKeys(table)) table[key] = { text: mark(key) }
  table['cas.about.close'] = { text: mark('cas.about.close') }
  const helped = showHelp(image, 'spec.helped'); cleanup()
  expect(helped.heading).toBe('Spec Notes')
  expect(helped.label).toBe(mark('cas.help.label'))
  expect(helped.close).toBe('Dismiss it')
  expect(helped.alerts).toEqual([])
  const intent = showHelp(image, 'spec.intent'); cleanup()
  expect(intent.label).toBe(mark('cas.help.intent_label'))
  // A capsule with neither help nor intent, a capsule whose title and help text the table lacks and whose close name the
  // table lacks too: every line of the panel is a table word, and the four lines are four different words.
  const bare = showHelp(image, 'spec.bare'); cleanup()
  delete table['keys.close']
  const untitled = showHelp(image, 'spec.untitled')
  expect(untitled.heading, 'the title fallback').toBe(mark('cas.help.title'))
  expect(untitled.close, 'the close-name fallback is a table word, not "Close"').toMatch(/^«cas\.(help|about)\./)
  const lines = [...bare.alerts, ...untitled.alerts]
  expect(bare.alerts).toHaveLength(1)
  expect(untitled.alerts).toHaveLength(3)
  for (const line of lines) expect(line).toMatch(/^«cas\.help\./)
  expect(new Set(lines).size, 'each error line has its own key').toBe(4)
})

test('D3 the Help panel follows a table whose words are changed', () => {
  const image = helpImage()
  const table = image.text['en-GB']
  table['cas.help.label'] = { text: 'Aide' }; table['cas.help.intent_label'] = { text: 'Intention' }; table['cas.help.title'] = { text: 'Aide ici' }
  expect(showHelp(image, 'spec.helped').label).toBe('Aide'); cleanup()
  expect(showHelp(image, 'spec.intent').label).toBe('Intention'); cleanup()
  expect(showHelp(image, 'spec.untitled').heading).toBe('Aide ici')
})

test('D3 the real CAS table gives the Help panel the words it has always drawn', () => {
  const image = helpImage()
  const helped = showHelp(image, 'spec.helped'); cleanup()
  expect([helped.label, helped.close, helped.alerts]).toEqual(['Help', 'Dismiss it', []])
  expect(showHelp(image, 'spec.intent').label).toBe('Intent'); cleanup()
  const bare = showHelp(image, 'spec.bare'); cleanup()
  expect(bare.alerts).toEqual(['It has no help text or intent.'])
  delete image.text['en-GB']['keys.close']
  const untitled = showHelp(image, 'spec.untitled')
  expect(untitled.heading).toBe('Help')
  expect(untitled.close).toBe('Close')
  expect(untitled.alerts).toEqual(['Its title is missing from the text table.', 'The close control\'s name is missing from the text table.',
    'Its help text is missing from the text table.'])
})

test.each(['spec.helped', 'spec.intent', 'spec.untitled', 'spec.bare'])('D3 with every cas.help key gone, the Help panel for %s says text is missing and draws none of the old English', capsule => {
  const image = helpImage()
  const table = image.text['en-GB']
  for (const key of helpKeys(table)) delete table[key]
  delete table['cas.about.close']; delete table['keys.close']
  const shown = showHelp(image, capsule)
  expect(shown.alerts.some(line => /Missing text in en-GB/.test(line)), `an error says text is missing: ${shown.alerts}`).toBe(true)
  for (const element of document.querySelectorAll('dialog *'))
    if (element.children.length === 0) expect(OLD_ENGLISH, 'a literal English word').not.toContain(element.textContent?.trim())
  expect(OLD_ENGLISH).not.toContain(shown.close)
  expect(document.querySelector('dialog')!.textContent).not.toMatch(/cas\.help\./)
})

test('D3 one missing label key is that panel\'s error, and the other words still follow the table', () => {
  const image = helpImage()
  delete image.text['en-GB']['cas.help.intent_label']
  const intent = showHelp(image, 'spec.intent'); cleanup()
  expect(intent.alerts.join(' ')).toMatch(/Missing text in en-GB/)
  expect(intent.label).not.toBe('Intent')
  const helped = showHelp(image, 'spec.helped')
  expect(helped.label).toBe('Help')
  expect(helped.alerts).toEqual([])
})

// Ticket 2539: with every close word gone, the close button still has a name (the missing-name line, else an error line).
test.each([
  ['the close names only', ['keys.close', 'cas.about.close']],
  ['the close names and the line that says they are missing', ['keys.close', 'cas.about.close', 'cas.help.close_missing']],
])('2539 with %s removed, the Help panel\'s close button keeps an accessible name', (_, keys) => {
  const image = helpImage()
  for (const key of keys) delete image.text['en-GB'][key]
  render(<HelpPanel image={image} locale="en-GB" capsule="spec.helped" close={() => {}} />)
  const button = document.querySelector<HTMLButtonElement>('dialog button.help-close')!
  expect(button).toHaveAccessibleName(/\S/)
  expect(button.getAttribute('aria-label')).not.toMatch(/cas\.|keys\./)
})
