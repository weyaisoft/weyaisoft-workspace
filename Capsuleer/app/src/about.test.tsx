// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
// trace: REQ-0032 IMP-0018 TST-0016 BRN-0124
// Tickets 2095/2141 and BRN-0124: the header's brand opens the About dialog, which is the cas.about capsule
// (capsuleer-schemas/platform/about*.json) drawn by the frame and text renderers. Through ImageView and the emitted CAS image,
// as a person meets it. The contract these tests read:
// - The brand is a button inside cas.header's heading (its bar_head part) whose visible text is cas.header's title,
//   "Capsuleer". A click on it opens the dialog. It's a focus stop of its own (data-focus-stop, so keys.ts leaves the
//   keyboard on it). Its name interpolates the visible title into cas.about.open_named; without that word it is named
//   by its title alone.
// - The dialog (role dialog) is named by cas.about's title, cas.about.title. Its capsules show the app root's title and
//   text.description, and through cas.about.facts.body built_against.core, built_against.setting_catalogue, the first
//   12 characters of built_against.schema_index and the number of capsules in the loaded image. Every word is a text
//   key's: a word the table lacks is the capsule's missing-text error, never an English stand-in.
// - Its close button (named by keys.close) has the focus when it opens; Escape or Close shuts it and gives the focus
//   back to the brand.
// jsdom has no native dialog API (as keys.test.tsx); about-browser.test.mjs checks the real modal, fit and focus.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import cas from './fixtures/cas-unlocked'

// Words unlike any the image has, so each shows where its key is read.
const WORDS = { 'cas.about.open_named': 'Details about {name}', 'cas.about.title': 'Application details',
  'cas.about.facts.body': 'Core edition {core}\n\nSetting edition {setting_catalogue}\n\nIndex digest {schema_index}\n\nCapsules loaded {capsules}',
  'keys.close': 'Dismiss details' }

function image(words: Partial<typeof WORDS> = WORDS, change?: (image: AppImage) => void): AppImage {
  const copy = structuredClone(cas) as unknown as AppImage
  for (const key of Object.keys(WORDS)) delete copy.text['en-GB'][key]
  for (const [key, text] of Object.entries(words)) copy.text['en-GB'][key] = { text }
  change?.(copy)
  return copy
}
const header = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-capsule-id="cas.header"]')!
const heading = (container: HTMLElement) =>
  header(container).querySelector<HTMLElement>('[data-part="bar_head"][data-part-of="cas.header"]')!
// The brand: the one button in the header's heading whose visible text is the header's title.
function brand(container: HTMLElement) {
  expect(heading(container), 'the header draws its heading').not.toBeNull()
  const found = within(heading(container)).queryAllByRole('button').filter(b => b.textContent?.trim() === 'Capsuleer')
  expect(found, 'the header\'s brand is a button').toHaveLength(1)
  return found[0]
}
const dialog = () => screen.queryByRole('dialog')
const said = (element: HTMLElement) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), parts: string[] = []
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '')
  return parts.join(' ').replace(/\s+/g, ' ')
}
const count = (shown: AppImage) => Object.keys(shown.capsules).length.toLocaleString('en-GB')

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

// ---------- Done 1: the brand is a button ----------
test('2141 D3 the brand interpolates its visible title into cas.about.open_named and is a focus stop', () => {
  const { container } = render(<ImageView image={image()} />)
  const button = brand(container)
  expect(button).toHaveAccessibleName('Details about Capsuleer')
  expect(button.hasAttribute('data-focus-stop'), 'keys.ts leaves the keyboard on it').toBe(true)
  act(() => button.focus())
  expect(document.activeElement).toBe(button)
  expect(dialog(), 'nothing opens until it is activated').toBeNull()
})

test('D1 a click on the brand opens one About panel', () => {
  const { container } = render(<ImageView image={image()} />)
  const button = brand(container)
  act(() => button.focus())
  fireEvent.click(button)
  expect(screen.getAllByRole('dialog'), 'one panel').toHaveLength(1)
  expect(dialog()).toHaveAccessibleName(WORDS['cas.about.title'])
  expect(dialog()!.querySelector('[data-capsule-id="cas.about"]'), 'the dialog draws the cas.about capsule').not.toBeNull()
})

test('D1 only the header with the brand gets one: other bars\' titles stay plain text', () => {
  const { container } = render(<ImageView image={image()} />)
  brand(container)
  for (const bar of container.querySelectorAll<HTMLElement>('[data-renderer="bar"]')) {
    if (bar.dataset.capsuleId === 'cas.header') continue
    const name = bar.querySelector(`[data-part="bar_name"][data-part-of="${bar.dataset.capsuleId}"]`)
    if (name) expect(name.closest('button'), `${bar.dataset.capsuleId}'s title is no About button`).toBeNull()
  }
})

// ---------- Done 2: what the dialog shows ----------
test('D2 the panel shows the app\'s title and description, the build facts and the capsule count, each labelled', () => {
  const shown = image(WORDS, copy => {
    copy.built_against = { ...copy.built_against, core: 7, setting_catalogue: 9, schema_index: 'abcdef0123456789'.repeat(4) }
    ;(copy.capsules['cas.app'].text as unknown as { description: string }).description = 'A workspace described differently.'
    copy.capsules['cas.app'].text.title_key = 'spec.app.title'
    copy.text['en-GB']['spec.app.title'] = { text: 'A different workspace' }
  })
  const { container } = render(<ImageView image={shown} />)
  fireEvent.click(brand(container))
  const content = said(dialog()!)
  expect(content).toContain('A different workspace')
  expect(content).toContain('A workspace described differently.')
  expect(content).toMatch(/Core edition 7\b/)
  expect(content).toMatch(/Setting edition 9\b/)
  expect(content).toContain('Index digest abcdef012345 ')
  expect(content, 'only the first 12 characters of the digest').not.toContain('abcdef0123456')
  expect(content).toContain(`Capsules loaded ${count(shown)}`)
})

test('BRN-0124 every About word is a text key\'s: without them the brand is named by its title and nothing English is drawn', () => {
  const { container } = render(<ImageView image={image({ 'keys.close': WORDS['keys.close'] })} />)
  const button = brand(container)
  expect(button).toHaveAccessibleName('Capsuleer')
  fireEvent.click(button)
  const panel = dialog()!
  for (const word of ['About', 'Core', 'Setting catalogue', 'Schema index', 'Capsules']) expect(said(panel)).not.toMatch(new RegExp(`\\b${word}\\b`))
  expect(within(panel).getAllByRole('alert').map(alert => alert.textContent), 'each capsule missing a word says so')
    .toContain('Missing text in en-GB.')
  expect(said(panel), 'the app\'s own text still shows').toContain((cas.capsules['cas.app'].text as { description: string }).description)
})

// ---------- Done 2: focus and closing ----------
test.each(['Escape', 'Close'] as const)('D2 the close button has the focus; %s shuts the panel and gives focus back to the brand', how => {
  const { container } = render(<ImageView image={image()} />)
  const button = brand(container)
  act(() => button.focus())
  fireEvent.click(button)
  const panel = dialog()!
  const close = within(panel).getByRole('button', { name: WORDS['keys.close'] })
  expect(close, 'focus moves to the panel\'s close button').toHaveFocus()
  if (how === 'Escape') fireEvent(panel, new Event('cancel', { cancelable: true }))
  else fireEvent.click(close)
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(brand(container))
})

// ---------- Done 3: the frame stays as it is ----------
test('D3 the panel sits outside every capsule and leaves the frame drawn as it was', () => {
  const { container } = render(<ImageView image={image()} />)
  const states = () => [...container.querySelectorAll<HTMLElement>('[data-renderer="bar"]')]
    .map(bar => [bar.dataset.capsuleId, bar.dataset.state, bar.dataset.form])
  const before = states()
  expect(container.querySelector('[data-capsule-id="cas.about"]'), 'closed, it is drawn nowhere').toBeNull()
  fireEvent.click(brand(container))
  const panel = dialog()!
  expect(panel.closest('[data-capsule-id]'), 'like Help, beside the app root').toBeNull()
  expect(panel.hasAttribute('data-over-frame'), 'the frame keeps its bars open while it is up (src/frame.tsx)').toBe(true)
  expect(states(), 'no bar opens, closes or changes form').toEqual(before)
})

// ---------- CAS publishes the words ----------
test('2141 D3 the shipped CAS brand has its visible text in its accessible name', () => {
  const { container } = render(<ImageView image={cas as unknown as AppImage} />)
  expect(brand(container)).toHaveTextContent(/^Capsuleer$/)
  expect(brand(container)).toHaveAccessibleName('About Capsuleer')
})
test.each(['', ' \t ', 'Application details'])('2141 a named template %j without its placeholder names the brand by its title', value => {
  const { container } = render(<ImageView image={image({ ...WORDS, 'cas.about.open_named': value })} />)
  expect(brand(container)).toHaveAccessibleName('Capsuleer')
})
test('2141 edge: brand interpolation preserves literal replacement syntax and placeholder text in a name', () => {
  const copy = image()
  copy.text['en-GB'][copy.capsules['cas.header'].text.title_key].text = '$& {name}'
  const { container } = render(<ImageView image={copy} />)
  const button = header(container).querySelector<HTMLElement>('[data-about-brand]')!
  expect(button).toHaveTextContent('$& {name}')
  expect(button).toHaveAccessibleName('Details about $& {name}')
})
test('BRN-0124 the committed image carries every word the About capsules name', () => {
  const shipped = cas as unknown as AppImage
  const about = Object.keys(shipped.capsules).filter(id => id === 'cas.about' || id.startsWith('cas.about.'))
  expect(about.sort()).toEqual(['cas.about', 'cas.about.description', 'cas.about.facts', 'cas.about.name'])
  const keys: string[] = ['cas.about.open_named', 'keys.close']
  for (const id of about) {
    const declaration = shipped.capsules[id].declaration as { content?: { props?: { body_key?: string } } }
    keys.push(shipped.capsules[id].text.title_key, ...declaration.content?.props?.body_key ? [declaration.content.props.body_key] : [])
  }
  for (const key of keys) expect(shipped.text['en-GB'][key]?.text ?? '', `${key} in cas-image.json`).toMatch(/\S/)
})

// Goal 2 (TST-0013): the brand is the bar renderer's about input, written in the header's own document
// (packages/cas/frame/header.json, content.props.about), not the id cas.header.
const setAbout = (copy: AppImage, id: string, about?: boolean) => {
  const declaration = copy.capsules[id].declaration as { content?: unknown }
  if (about === undefined) delete declaration.content
  else declaration.content = { props: { about } }
}
const brands = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-about-brand]')]
  .map(b => b.closest<HTMLElement>('[data-capsule-id]')?.dataset.capsuleId)
test('goal 2: the shipped header is the brand because its document says so', () => {
  expect((cas.capsules['cas.header'].declaration as { content?: unknown }).content).toEqual({ props: { about: true } })
  const { container } = render(<ImageView image={image()} />)
  expect(brands(container)).toEqual(['cas.header'])
})
test.each([undefined, false])('goal 2: with about %j in its document the header\'s title is plain text', about => {
  const { container } = render(<ImageView image={image(WORDS, copy => setAbout(copy, 'cas.header', about))} />)
  expect(brands(container)).toEqual([])
  expect(heading(container)).toHaveTextContent('Capsuleer')
})
test('goal 2: another bar whose document says about: true is the brand and opens About', () => {
  const { container } = render(<ImageView image={image(WORDS, copy => {
    setAbout(copy, 'cas.header'); setAbout(copy, 'cas.bar.bottom', true)
  })} />)
  expect(brands(container)).toEqual(['cas.bar.bottom'])
  const button = container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.bottom"] [data-about-brand]')!
  expect(button).toHaveAccessibleName(`Details about ${button.textContent}`)
  fireEvent.click(button)
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
})
// A world with no About capsule has nothing to open: the brand stays a button, and a press opens nothing.
test('BRN-0124 a world without an about dialog capsule opens nothing from the brand', () => {
  const { container } = render(<ImageView image={image(WORDS, copy => {
    for (const id of Object.keys(copy.capsules)) if (id === 'cas.about' || id.startsWith('cas.about.')) delete copy.capsules[id]
  })} />)
  fireEvent.click(brand(container))
  expect(dialog()).toBeNull()
})
