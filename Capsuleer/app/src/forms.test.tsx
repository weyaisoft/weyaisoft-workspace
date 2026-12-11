// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// trace: ARC-0015
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { displays, iconNames } from './forms'
import core from '../../capsuleer-schemas/catalogue/core.json'
import { formsImage } from './fixtures/forms'
import { frameImage } from './fixtures/frame'
import demo from '../demo-image.json'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

// Ticket 1158: documentation-only acceptance, separate from the Chrome lifecycle. Expected on main: no fold_kept limit.
test('README records that per-person fold state needs the store', async () => {
  // Typed in place, as the other tests import node:crypto: the app has no Node type declarations for tsc -b.
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const readme = await readFile('README.md', 'utf8')
  expect(readme).toMatch(/fold_kept/i)
  expect(readme).toMatch(/fold[^\n]*(?:store|persist)|(?:store|persist)[^\n]*fold/i)
  const limit = readme.split(/\n\s*\n/).find((paragraph: string) => paragraph.includes('state.fold_kept'))
  expect(limit).toMatch(/session/i)
  expect(limit).toMatch(/store/i)
  expect(limit).toMatch(/not|later|future|needs|requires|unavailable/i)
})

const base = demo as unknown as AppImage
function draw(image: AppImage) {
  const view = render(<ImageView image={image} appId="forms.app" />)
  return { ...view, at: (id: string) => view.container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`) }
}
const quietErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {})

test('each placement.display draws its form: full, plain and toolbar draw the body, the others a heading or an icon', () => {
  const { at } = draw(formsImage(base))
  const drawn = Object.fromEntries(displays.map(form => {
    const element = at(`forms.${form}`)!
    return [form, { form: element.dataset.form, focusable: element.tabIndex, heading: element.querySelector(':scope > .capsule-heading')?.textContent ?? null,
      children: [1, 2].map(n => at(`forms.${form}.child${n}`) !== null) }]
  }))
  expect(drawn).toEqual({
    full: { form: 'full', focusable: 0, heading: 'Shown full', children: [true, true] },
    compact: { form: 'compact', focusable: 0, heading: 'Shown compact', children: [false, false] },
    icon: { form: 'icon', focusable: 0, heading: null, children: [false, false] },
    plain: { form: 'plain', focusable: 0, heading: 'Shown plain', children: [true, true] },
    inline: { form: 'inline', focusable: 0, heading: 'Shown inline', children: [false, false] },
    control: { form: 'control', focusable: 0, heading: 'Shown control', children: [false, false] },
    line: { form: 'line', focusable: 0, heading: 'Shown line', children: [false, false] },
    toolbar: { form: 'toolbar', focusable: 0, heading: 'Shown toolbar', children: [true, true] },
  })
  expect(screen.queryByRole('alert')).toBeNull()
})

test('an icon draws the glyph its appearance.icon names, named by its title and marked as its icon part', () => {
  const icon = (name?: string) => {
    const element = within(draw(formsImage(base, name ? { 'forms.icon': { 'appearance.icon': name } } : {})).at('forms.icon')!).getByRole('img')
    const drawn = { label: element.getAttribute('aria-label'), name: element.dataset.icon, part: [element.dataset.part, element.dataset.partOf],
      svg: element.innerHTML }
    cleanup()
    return drawn
  }
  const [capsule, home, settings] = [icon(), icon('home'), icon('settings')]
  expect([capsule.label, capsule.name, capsule.part]).toEqual(['Shown icon', 'capsule', ['icon', 'forms.icon']])
  expect([home.name, settings.name]).toEqual(['home', 'settings'])
  expect(new Set([capsule.svg, home.svg, settings.svg]).size).toBe(3)
})

test('an icon name outside the set is the capsule\'s own error, never another glyph', () => {
  quietErrors()
  const { at } = draw(formsImage(base, { 'forms.icon': { 'appearance.icon': 'star' } }))
  expect(within(at('forms.icon')!).queryByRole('img')).toBeNull()
  expect(within(at('forms.icon')!).getByRole('alert').textContent)
    .toBe(`appearance.icon must be one of ${iconNames.join(', ')}.`)
  expect(iconNames, 'the set the error names holds the glyphs a capsule can ask for').toEqual(expect.arrayContaining(['capsule', 'home', 'settings', 'help', 'notes', 'activity', 'reference']))
  expect(iconNames, 'the glyphs drawn are the icons capc lets a capsule ask for (core.json icons)').toEqual(core.icons)
  expect(screen.getAllByRole('alert')).toHaveLength(1)
})

// Issue #659: capc refuses an appearance.icon the core catalogue doesn't list (R_UNKNOWN_ICON), so the app draws exactly
// the glyphs it lists, in its order.
test('the app draws a glyph for each icon the core catalogue lists, and no other', () => {
  expect(iconNames).toEqual(core.icons)
})

test('a capsule showing its error draws in full whatever its form, and a closed bar opens to fit it', () => {
  quietErrors()
  const broken = { 'design.parts': { head: { base: { background: { token: 'sunset' } } } } }
  const { at } = draw(formsImage(base, { 'forms.icon': { 'appearance.icon': 'star' }, 'forms.control': broken, 'forms.line': broken, 'forms.inline': broken }))
  for (const id of ['forms.icon', 'forms.control', 'forms.line', 'forms.inline']) {
    expect(at(id)!.dataset.form, id).toBe('full')
    expect(within(at(id)!).getByRole('alert')).toBeTruthy()
  }
  // Capsules with no error keep their forms.
  expect(at('forms.compact')!.dataset.form).toBe('compact')
  cleanup()
  const { container } = render(<ImageView image={frameImage({
    'cas.bar.left': { 'behaviour.show': 'slide', 'behaviour.closed': 'rail', ...broken },
    'cas.bar.top': { 'behaviour.show': 'slide', 'behaviour.closed': 'strip', ...broken } })} />)
  const bar = (id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!
  // The rail opens to its 200 px thickness across its edge; the 40 px strip takes the alert's height.
  expect([bar('cas.bar.left').dataset.form, bar('cas.bar.left').style.width, bar('cas.bar.top').dataset.form, bar('cas.bar.top').style.height])
    .toEqual(['full', '200px', 'full', ''])
})

test('inline capsules side by side flow as one run of text in their host; the other forms keep their own rows', () => {
  const { at, container } = draw(formsImage(base))
  const runs = [...container.querySelectorAll('.capsule-flow')]
  expect(runs).toHaveLength(1)
  expect([...runs[0].querySelectorAll(':scope > [data-stack-anchor] > [data-stack-surface] > [data-capsule-id]')].map(element => element.getAttribute('data-capsule-id'))).toEqual(['forms.before', 'forms.inline', 'forms.after'])
  expect(at('forms.line')!.closest('[data-stack-anchor]')!.parentElement!.classList.contains('capsule-host')).toBe(true)
})

test('the form comes from the resolved setting, type default then own value, never from the capsule\'s id', () => {
  const image = formsImage(base, { 'forms.icon': { 'placement.display': 'full' } })
  image.capsules['forms.compact'].settings['placement.display'] = { policy: 'on', layers: { type_default: { value: 'line' } } }
  image.capsules['forms.line'].settings['placement.display'] = { policy: 'on', layers: { type_default: { value: 'line' }, own: { value: 'plain' } } }
  const { at } = draw(image)
  expect(['forms.icon', 'forms.compact', 'forms.line'].map(id => at(id)!.dataset.form)).toEqual(['full', 'line', 'plain'])
})

test('a display that isn\'t a form, or one the capsule\'s type doesn\'t have, is that capsule\'s own error', () => {
  quietErrors()
  const { at } = draw(formsImage(base, { 'forms.line': { 'placement.display': 'banner' }, 'forms.full.child1': { 'placement.display': 'toolbar' } }))
  // Goal 6: a value that isn't one of the setting's choices is ignored before anything reads it (src/store.ts
  // fittedImage), and the capsule says so once.
  expect(within(at('forms.line')!).getByRole('alert').textContent).toBe('placement.display: the compiled own value is ignored: '
    + 'value: expected one of full, compact, icon, plain, inline, control, line, toolbar, got "banner".')
  expect(within(at('forms.full.child1')!).getByRole('alert').textContent).toBe('A text capsule can\'t be drawn toolbar.')
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  expect(at('forms.full.child2')!.dataset.form).toBe('full')
})

test('the frame\'s own forms come first: a rail\'s child is compact whatever its display, an open bar\'s child takes it', () => {
  const view = (closed: boolean) => {
    const { container } = render(<ImageView image={frameImage({
      'cas.bar.left': closed ? { 'behaviour.show': 'slide', 'behaviour.closed': 'rail' } : {},
      'cas.bar.left.text': { 'placement.display': 'plain' } })} />)
    const form = container.querySelector<HTMLElement>('[data-capsule-id="cas.bar.left.text"]')!.dataset.form
    cleanup()
    return form
  }
  expect([view(true), view(false)]).toEqual(['compact', 'plain'])
})
