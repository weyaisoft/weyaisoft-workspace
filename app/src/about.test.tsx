// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
// trace: REQ-0032 IMP-0018 TST-0016
// Tickets 2095/2141: the header's brand opens an About panel. Through ImageView and the emitted CAS image, as a person
// meets it. The contract these tests read:
// - The brand is a button inside cas.header's heading (its bar_head part) whose visible text is cas.header's title,
//   "Capsuleer". A click, Enter or Space on it opens the panel. It's a focus stop of its own (data-focus-stop, so keys.ts
//   leaves the keyboard on it). Its name interpolates the visible title into cas.about.open_named (ticket 2141).
// - The panel is a modal dialog (role dialog) named by the text of cas.about.title. It shows the app root capsule's title
//   and its text.description; built_against.core, built_against.setting_catalogue and the first 12 characters of
//   built_against.schema_index; and the number of capsules in the loaded image. Its labels are the CAS keys
//   cas.about.title, cas.about.core, cas.about.setting_catalogue, cas.about.schema_index and cas.about.capsules, each with
//   an English fallback when the table lacks it, as the setting field's reasons do: no key is ever shown.
// - Its close button has the focus when it opens; Escape or Close shuts it and gives the focus back to the brand.
// jsdom has no native dialog API (as keys.test.tsx); about-browser.test.mjs checks the real modal, fit and focus.
// Ticket 2141 expected red: the brand still uses cas.about.open, without its visible title; the new named key is
// missing from CAS. Existing panel activation, content, fit and focus assertions are retained.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import cas from '../cas-image.json'

const KEYS = ['cas.about.open_named', 'cas.about.title', 'cas.about.core', 'cas.about.setting_catalogue', 'cas.about.schema_index',
  'cas.about.capsules', 'cas.about.close'] as const
// Words unlike any the image has, so each shows where its key is read.
const WORDS: Record<(typeof KEYS)[number], string> = { 'cas.about.open_named': 'Details about {name}', 'cas.about.title': 'Application details',
  'cas.about.core': 'Core catalogue edition', 'cas.about.setting_catalogue': 'Setting catalogue edition',
  'cas.about.schema_index': 'Schema index digest', 'cas.about.capsules': 'Capsules loaded', 'cas.about.close': 'Dismiss details' }
// English defaults for the acceptance contract. A missing label must remain readable, not merely disappear.
const FALLBACK: typeof WORDS = { 'cas.about.open_named': 'About {name}', 'cas.about.title': 'About',
  'cas.about.core': 'Core', 'cas.about.setting_catalogue': 'Setting catalogue', 'cas.about.schema_index': 'Schema index',
  'cas.about.capsules': 'Capsules', 'cas.about.close': 'Close' }

function image(words: Partial<typeof WORDS> = WORDS, change?: (image: AppImage) => void): AppImage {
  const copy = structuredClone(cas) as unknown as AppImage
  for (const key of KEYS) delete copy.text['en-GB'][key]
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
  // Preserve word boundaries between adjacent definition-list/table cells without prescribing the markup.
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), parts: string[] = []
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '')
  return parts.join(' ').replace(/\s+/g, ' ')
}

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

// Native keyboard activation is checked in the browser, rather than simulated by a second click in jsdom.
test('D1 a click on the brand opens one About panel', () => {
  const { container } = render(<ImageView image={image()} />)
  const button = brand(container)
  act(() => button.focus())
  fireEvent.click(button)
  expect(screen.getAllByRole('dialog'), 'one panel').toHaveLength(1)
  expect(dialog()).toHaveAccessibleName(WORDS['cas.about.title'])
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

// ---------- Done 2: what the panel shows ----------
test('D2 the panel shows the app\'s title and description, the build facts and the capsule count, each labelled', () => {
  const shown = image()
  const { container } = render(<ImageView image={shown} />)
  fireEvent.click(brand(container))
  const panel = dialog()!
  const content = said(panel)
  expect(content).toContain('CAS') // cas.app's title_key, cas.app.title
  expect(content).toContain((shown.capsules['cas.app'].text as unknown as { description: string }).description)
  const facts = shown.built_against as { core: number; setting_catalogue: number; schema_index: string }
  expect(content).toContain(facts.schema_index.slice(0, 12))
  expect(content, 'only the first 12 characters of the digest').not.toContain(facts.schema_index.slice(0, 13))
  for (const key of ['cas.about.core', 'cas.about.setting_catalogue', 'cas.about.schema_index', 'cas.about.capsules'] as const)
    expect(content, `${key} labels its fact`).toContain(WORDS[key])
  // Each label sits with its own value (a definition list, a table or "label: value" text all satisfy this).
  const near = (label: string, value: string) => new RegExp(`${label}\\W*${value}\\b`).test(content)
  expect(near(WORDS['cas.about.core'], String(facts.core))).toBe(true)
  expect(near(WORDS['cas.about.setting_catalogue'], String(facts.setting_catalogue))).toBe(true)
  expect(near(WORDS['cas.about.capsules'], String(Object.keys(shown.capsules).length))).toBe(true)
})

test('D2 the facts are the loaded image\'s, not fixed numbers', () => {
  const shown = image(WORDS, copy => {
    copy.built_against = { ...copy.built_against, core: 7, setting_catalogue: 9, schema_index: 'abcdef0123456789'.repeat(4) }
    copy.capsules['spec.extra'] = { ...structuredClone(copy.capsules['cas.pages.home.text']),
      declaration: { ...copy.capsules['cas.pages.home.text'].declaration, id: 'spec.extra' } }
    ;(copy.capsules['cas.app'].text as unknown as { description: string }).description = 'A workspace described differently.'
    copy.capsules['cas.app'].text.title_key = 'spec.app.title'
    copy.text['en-GB']['spec.app.title'] = { text: 'A different workspace' }
  })
  const { container } = render(<ImageView image={shown} />)
  fireEvent.click(brand(container))
  const content = said(dialog()!)
  expect(content).toMatch(new RegExp(`${WORDS['cas.about.core']}\\W*7\\b`))
  expect(content).toMatch(new RegExp(`${WORDS['cas.about.setting_catalogue']}\\W*9\\b`))
  expect(content).toContain('abcdef012345')
  expect(content).toMatch(new RegExp(`${WORDS['cas.about.capsules']}\\W*${Object.keys(shown.capsules).length}\\b`))
  expect(content).toContain('A workspace described differently.')
  expect(content).toContain('A different workspace')
})

test('D2 with every About key missing the panel still opens, in English, and shows no key', () => {
  const { container } = render(<ImageView image={image({})} />)
  const button = brand(container)
  expect(button).toHaveAccessibleName('About Capsuleer')
  fireEvent.click(button)
  const panel = dialog()!
  expect(panel, 'the panel opens without its words').not.toBeNull()
  expect(panel.getAttribute('aria-label') ?? panel.getAttribute('aria-labelledby') ?? '', 'the dialog keeps a name').toMatch(/\S/)
  expect(panel).toHaveAccessibleName(FALLBACK['cas.about.title'])
  for (const key of ['cas.about.core', 'cas.about.setting_catalogue', 'cas.about.schema_index', 'cas.about.capsules'] as const)
    expect(said(panel)).toContain(FALLBACK[key])
  expect(within(panel).getByRole('button', { name: FALLBACK['cas.about.close'] })).toBeInTheDocument()
  expect(said(panel)).not.toMatch(/cas\.about\./)
  expect(button.outerHTML).not.toMatch(/cas\.about\./)
  expect(said(panel)).toContain(cas.built_against.schema_index.slice(0, 12))
  expect(within(panel).queryAllByRole('alert'), 'a missing word is a fallback, not an error').toEqual([])
})

test.each(KEYS)('D2 missing %s falls back on its own; the other labels still come from the table', missing => {
  const words: Partial<typeof WORDS> = { ...WORDS }; delete words[missing]
  const { container } = render(<ImageView image={image(words)} />)
  const button = brand(container)
  expect(button).toHaveAccessibleName((words['cas.about.open_named'] ?? FALLBACK['cas.about.open_named']).replace('{name}', 'Capsuleer'))
  fireEvent.click(button)
  const panel = dialog()!
  const content = said(panel)
  expect(panel).toHaveAccessibleName(words['cas.about.title'] ?? FALLBACK['cas.about.title'])
  expect(within(panel).getByRole('button', { name: words['cas.about.close'] ?? FALLBACK['cas.about.close'] })).toBeInTheDocument()
  for (const key of ['cas.about.core', 'cas.about.setting_catalogue', 'cas.about.schema_index', 'cas.about.capsules'] as const)
    expect(content, `${key} remains readable`).toContain(words[key] ?? FALLBACK[key])
  expect(content).not.toMatch(/cas\.about\./)
})

// ---------- Done 2: focus and closing ----------
test.each(['Escape', 'Close'] as const)('D2 the close button has the focus; %s shuts the panel and gives focus back to the brand', how => {
  const { container } = render(<ImageView image={image()} />)
  const button = brand(container)
  act(() => button.focus())
  fireEvent.click(button)
  const panel = dialog()!
  const close = within(panel).getByRole('button', { name: WORDS['cas.about.close'] })
  expect(close, 'focus moves to the panel\'s close button').toHaveFocus()
  if (how === 'Escape') fireEvent(panel, new Event('cancel', { cancelable: true }))
  else fireEvent.click(close!)
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(brand(container))
})

// ---------- Done 3: the frame stays as it is ----------
test('D3 the panel sits outside every capsule and leaves the frame drawn as it was', () => {
  const { container } = render(<ImageView image={image()} />)
  const states = () => [...container.querySelectorAll<HTMLElement>('[data-renderer="bar"]')]
    .map(bar => [bar.dataset.capsuleId, bar.dataset.state, bar.dataset.form])
  const before = states()
  fireEvent.click(brand(container))
  const panel = dialog()!
  expect(panel.closest('[data-capsule-id]'), 'like Help, beside the app root').toBeNull()
  expect(panel.hasAttribute('data-over-frame'), 'the frame keeps its bars open while it is up (src/frame.tsx)').toBe(true)
  expect(states(), 'no bar opens, closes or changes form').toEqual(before)
})

// ---------- CAS publishes the words ----------
test('2141 D3 CAS publishes About {name} in the text source and emitted image', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../capsuleer-schemas/catalogue/text.en-GB.json', 'utf8')) as { entries: Record<string, string> }
  expect.soft(source.entries['cas.about.open_named']).toBe('About {name}')
  expect((cas as unknown as AppImage).text['en-GB']['cas.about.open_named']?.text).toBe('About {name}')
})
test('2141 D3 the shipped CAS brand has its visible text in its accessible name', () => {
  const { container } = render(<ImageView image={cas as unknown as AppImage} />)
  expect(brand(container)).toHaveTextContent(/^Capsuleer$/)
  expect(brand(container)).toHaveAccessibleName('About Capsuleer')
})
test.each(['', ' \t '])('2141 D3 an empty named template %j falls back to About {name}', value => {
  const { container } = render(<ImageView image={image({ ...WORDS, 'cas.about.open_named': value })} />)
  expect(brand(container)).toHaveAccessibleName('About Capsuleer')
})
test('2141 edge: a named template without its placeholder keeps the visible brand in the name', () => {
  const { container } = render(<ImageView image={image({ ...WORDS, 'cas.about.open_named': 'Application details' })} />)
  expect(brand(container)).toHaveAccessibleName('About Capsuleer')
})
test('2141 edge: brand interpolation preserves literal replacement syntax and placeholder text in a name', () => {
  const copy = image()
  copy.text['en-GB'][copy.capsules['cas.header'].text.title_key].text = '$& {name}'
  const { container } = render(<ImageView image={copy} />)
  const button = header(container).querySelector<HTMLElement>('[data-about-brand]')!
  expect(button).toHaveTextContent('$& {name}')
  expect(button).toHaveAccessibleName('Details about $& {name}')
})
test('CAS\'s text and the committed image carry the About words', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const source = JSON.parse(await readFile('../capsuleer-schemas/catalogue/text.en-GB.json', 'utf8')) as { entries: Record<string, string> }
  for (const key of KEYS) {
    expect(source.entries[key] ?? '', `${key} in capsuleer-schemas/catalogue/text.en-GB.json`).toMatch(/\S/)
    expect((cas as unknown as AppImage).text['en-GB'][key]?.text, `${key} in cas-image.json`).toBe(source.entries[key])
  }
})

// Goal 2 (TST-0013): the brand is the bar renderer's about input, written in the header's own document
// (packages/cas/frame/header.json, content.props.about), not the id cas.header. Expected red on the base commit: the
// header is the brand whatever its document says, and a bar contract with no about input refuses the prop.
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
