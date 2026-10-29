// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage } from './image'
import { displays } from './forms'
import { formsImage } from './fixtures/forms'
import { frameImage } from './fixtures/frame'
import demo from '../demo-image.json'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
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

test('an icon is the capsule\'s appearance.icon, named by its title', () => {
  const { at } = draw(formsImage(base, { 'forms.icon': { 'appearance.icon': 'star' } }))
  const icon = within(at('forms.icon')!).getByRole('img')
  expect([icon.getAttribute('aria-label'), icon.dataset.icon]).toEqual(['Shown icon', 'star'])
  cleanup()
  expect(within(draw(formsImage(base)).at('forms.icon')!).getByRole('img').dataset.icon).toBe('capsule')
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
  expect(within(at('forms.line')!).getByRole('alert').textContent)
    .toBe('placement.display must be one of full, compact, icon, plain, inline, control, line, toolbar.')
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
