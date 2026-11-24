// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// Ticket 2497 spec: the words a setting field draws come from the image's text table (the Help dialog's are its capsules'
// text keys since BRN-0124: help.test.tsx). Expected red: the
// field's Reset, Reset all and Make default and the panel's labels, title and close fallbacks and error lines are literals,
// and CAS has no cas.setting.reset*, cas.setting.make_default or cas.help.* keys yet.
// A key the table lacks is the capsule's own "Missing text in <locale>." error (as the menu draws it), never a blank and
// never a stand-in English word.
import '@testing-library/jest-dom/vitest'
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { setFixed } from './fixtures/compiled'
import { PROFILE } from './fixtures/store'
import { withStoredValues } from './store'
import cas from '../cas-image.json'
import demo from '../demo-image.json'
import english from '../../capsuleer-schemas/catalogue/text.en-GB.json'

vi.mock('./bar-runtime', async () => {
  const machines = (await import('./fixtures/machines')).machineStub()
  return { useBarRuntime: () => ({ ready: true, hasBindings: false,
  has: () => false, draw() {}, isOpen: () => false, setOpen() {}, errorFor: () => undefined,
  popOut: () => undefined, floating: () => false, hasPopOut: () => false, press() {}, longPress() {}, ...machines }) }
})

const NAV = 'cas.sidebar', FIELD = 'spec.keyed', PAGE = 'cas.pages.settings', SETTING = 'layout.thickness'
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

// Issue 1050 (PR 1055): the agent harness's fail reasons and notices (cas.agent.reason.*) are in the source text, and both
// committed images carry them as the source writes them, so the next emit adds nothing to an unrelated change (as #1024).
test('the agent harness\'s cas.agent.reason.* words are in the source text and both emitted images', () => {
  const reasons = Object.keys(source).filter(key => key.startsWith('cas.agent.reason.'))
  expect(reasons.length, 'source cas.agent.reason.* keys').toBeGreaterThanOrEqual(5)
  for (const [name, image] of [['cas-image.json', cas], ['demo-image.json', demo]] as const) {
    const table = image.text['en-GB'] as Record<string, { text: string }>
    for (const key of reasons) expect(table[key]?.text, `${key} in ${name}`).toBe(source[key])
  }
})
