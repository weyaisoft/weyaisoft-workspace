// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 ARC-0012 IMP-0012 TST-0016
// Ticket 1652: opacity is a resolved capsule setting, applied to its outer element, independently of its Design parts.
// Expected red before implementation: 0 and 50 still compute to opacity 1. The 100 cases are compatibility guards.
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import { setting } from './image'
import { frameImage } from './fixtures/frame'
import { setFixed } from './fixtures/compiled'
import { PROFILE, stored } from './fixtures/store'
import { withStoredValues } from './store'

afterEach(cleanup)
const OPACITY = 'appearance.opacity', TEXT = 'cas.pages.home.text'
const opacity = (element: Element) => Number(getComputedStyle(element).opacity || '1')
const at = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!

for (const id of [TEXT, 'cas.header', 'cas.app']) for (const value of [0, 50, 100]) {
  test(`own opacity ${value}% reaches the outer element of ${id}, retaining its other styles`, () => {
    const image = frameImage({ [id]: { [OPACITY]: value } })
    const { container } = render(<ImageView image={image} />)
    expect(opacity(at(container, id))).toBe(value / 100)
    expect(at(container, id).tabIndex).toBe(0)
    expect(at(container, id).hasAttribute('hidden')).toBe(false)
    expect(at(container, id).getAttribute('aria-hidden')).not.toBe('true')
    if (id === 'cas.header') expect(at(container, id).style.minHeight).toBe('72px')
    if (id === 'cas.app') expect(at(container, id).style.getPropertyValue('--theme-pad')).toBe('12px')
  })
}

for (const scope of ['shared', 'personal'] as const) for (const value of [0, 50, 100]) {
  test(`stored ${scope} opacity ${value}% overrides own on the outer element`, () => {
    const original = frameImage()
    setFixed(original.capsules[TEXT], OPACITY, value === 100 ? 0 : 100)
    const values = [stored(TEXT, OPACITY, scope, value)]
    if (scope === 'personal') values.push(stored(TEXT, OPACITY, 'personal', 25, { person: 'person.two' }))
    const applied = withStoredValues(original, values, PROFILE)
    expect(applied.errors).toEqual([])
    expect(setting(applied.image.capsules[TEXT], OPACITY)).toBe(value)
    const { container } = render(<ImageView image={applied.image} />)
    expect(opacity(at(container, TEXT))).toBe(value / 100)
  })
}

test('a setting with no opacity value keeps the normal 100% appearance', () => {
  const { container } = render(<ImageView image={frameImage()} />)
  expect(opacity(at(container, TEXT))).toBe(1)
})

test('changing opacity retains the capsule focus and accessibility settings', () => {
  const image = frameImage({ [TEXT]: { [OPACITY]: 100 } })
  const view = render(<ImageView image={image} />), element = at(view.container, TEXT)
  element.focus()
  const name = element.getAttribute('aria-label')
  for (const value of [0, 50, 100]) {
    const next = structuredClone(image)
    setFixed(next.capsules[TEXT], OPACITY, value)
    view.rerender(<ImageView image={next} />)
    const current = at(view.container, TEXT)
    expect(opacity(current)).toBe(value / 100)
    // Image replacement may remount a capsule; opacity must not introduce hiding or input policy.
    expect(current.tabIndex).toBe(element.tabIndex)
    expect(current.getAttribute('aria-label')).toBe(name)
    expect(current.hasAttribute('inert')).toBe(false)
    expect(current.style.pointerEvents).not.toBe('none')
    expect(current.getAttribute('aria-hidden')).not.toBe('true')
    current.focus()
    expect(document.activeElement).toBe(current)
  }
})

test('the README explains that 0% retains placement and does not choose input or accessibility policy', async () => {
  const { readFile } = await vi.importActual<{ readFile: (path: string, encoding: 'utf8') => Promise<string> }>('node:fs/promises')
  const readme = await readFile('README.md', 'utf8')
  const paragraphs = readme.split(/\r?\n\s*\r?\n/)
  expect(paragraphs.some(paragraph => /opacity/i.test(paragraph) && /0\s*(?:%|percent)/i.test(paragraph) &&
    /pointer/i.test(paragraph) && /keyboard/i.test(paragraph) && /screen.reader/i.test(paragraph) &&
    /(?:other|existing) settings/i.test(paragraph))).toBe(true)
})
