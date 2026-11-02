// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
// Ticket 2250 spec. No allocator or setting is installed by this test. The arithmetic seam accepts the host's
// usable main-axis extent AFTER gaps, and returns sizes in input order. Browser tests independently check that
// the engine applies the result to real compiled children. Expected red: App exports no distributeWeight yet.
import '@testing-library/jest-dom/vitest'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import * as engine from './App'
import { setting, type AppImage } from './image'
import { renderers, type RendererView } from './renderers'
import { withStoredValues } from './store'
import { stored, PROFILE } from './fixtures/store'
import { setFixed } from './fixtures/compiled'
import demo from '../demo-image.json'

type Child = { id: string; size: number; weight?: number; min: number; max: number }
type Allocate = (available: number | undefined, children: readonly Child[]) => number[]
function allocate(available: number | undefined, children: readonly Child[]) {
  const fn = (engine as unknown as { distributeWeight?: Allocate }).distributeWeight
  expect(fn, 'the host allocation arithmetic is unit-testable through App.distributeWeight').toBeTypeOf('function')
  return fn!(available, children)
}
const child = (id: string, size: number, weight?: number, min = 0, max = 4000): Child => ({ id, size, weight, min, max })

test.each([
  ['equal', 300, [child('a', 40, 1), child('b', 60, 1)], [140, 160]],
  ['unequal', 300, [child('a', 40, 1), child('b', 60, 3)], [90, 210]],
  ['omitted weights default to one', 300, [child('a', 40), child('b', 60)], [140, 160]],
  ['zero never grows', 300, [child('a', 40, 0), child('b', 60, 2)], [40, 260]],
  ['all zero leaves room empty', 300, [child('a', 40, 0), child('b', 60, 0)], [40, 60]],
  ['zero room', 100, [child('a', 40, 1), child('b', 60, 3)], [40, 60]],
  ['overflow is not negative free space', 80, [child('a', 40, 1), child('b', 60, 3)], [40, 60]],
  ['content-sized column has no extent to share', undefined, [child('a', 40, 1), child('b', 60, 3)], [40, 60]],
  ['single child', 300, [child('a', 40, 100)], [300]],
  ['minimum is a bound even without room', 20, [child('a', 30, 1, 40)], [40]],
  ['maximum is a bound', 300, [child('a', 40, 1, 0, 100)], [100]],
  ['zero weight still respects minimum', 300, [child('a', 20, 0, 40)], [40]],
  ['empty host', 300, [], []],
] as const)('D2 arithmetic: %s', (_name, available, children, expected) => {
  const before = structuredClone(children)
  expect(allocate(available, children)).toEqual(expected)
  expect(children, 'measurement inputs remain reusable on the next resize').toEqual(before)
})
test('Edge: fractional shares conserve room and depend on id/weight, never declaration order', () => {
  const children = [child('z', 10, 1), child('a', 20, 1), child('m', 30, 1)]
  const sizes = allocate(61, children), reversed = allocate(61, [...children].reverse())
  expect(sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(61, 5)
  sizes.forEach((size, i) => expect(size).toBeCloseTo(children[i].size + 1 / 3, 5))
  expect(Object.fromEntries(children.map((c, i) => [c.id, sizes[i]])))
    .toEqual(Object.fromEntries([...children].reverse().map((c, i) => [c.id, reversed[i]])))
})

const WEIGHT = 'layout.weight'
function image() {
  const result = structuredClone(demo) as unknown as AppImage
  const capsule = result.capsules.header
  capsule.renderer = 'app'
  delete capsule.home
  // An own value is intentional: malformed stored values must fall through to this layer, not to an invented 1.
  setFixed(capsule, WEIGHT, 2)
  capsule.settings[WEIGHT].layers!.catalogue_default = {
    ...capsule.settings[WEIGHT].layers!.catalogue_default, value: 1 }
  return { result, id: capsule.declaration.id }
}
test.each(['shared', 'personal'] as const)('D3 a valid %s weight is used from the stored layer', scope => {
  const { result, id } = image()
  const resolved = withStoredValues(result, [stored(id, WEIGHT, scope, 5)], PROFILE)
  expect(resolved.errors).toEqual([])
  expect(setting(resolved.image.capsules[id], WEIGHT)).toBe(5)
  expect(setting(result.capsules[id], WEIGHT), 'the compiled source is unchanged').toBe(2)
})
test.each([101, -1, 1.5, '3'])('D3 refused stored weight %s names the setting and keeps the next layer', value => {
  const { result, id } = image()
  const resolved = withStoredValues(result, [stored(id, WEIGHT, 'personal', value)], PROFILE)
  expect(resolved.errors).toHaveLength(1)
  expect(resolved.errors[0]).toMatchObject({ capsule: id, setting: WEIGHT })
  expect(resolved.errors[0].message).toMatch(/layout\.weight.*ignored/)
  expect(resolved.errors[0].message).not.toMatch(/no known value type|does not exist/)
  expect(setting(resolved.image.capsules[id], WEIGHT)).toBe(2)
})
test('D3 a refused personal weight falls through to a valid shared weight', () => {
  const { result, id } = image()
  const resolved = withStoredValues(result, [stored(id, WEIGHT, 'shared', 3), stored(id, WEIGHT, 'personal', 101)], PROFILE)
  expect(resolved.errors).toHaveLength(1)
  expect(setting(resolved.image.capsules[id], WEIGHT)).toBe(3)
})
afterEach(cleanup)
test('D3 a newer snapshot redraws the resolved weight without a reload or changing the compiled source', () => {
  const { result, id } = image()
  const Echo = (view: RendererView) => <output data-weight-read="">{String(view.readSetting(WEIGHT))}</output>
  const registry = { ...renderers, app: Echo }
  const resolved = (value: number) => withStoredValues(result, [stored(id, WEIGHT, 'personal', value)], PROFILE).image
  const view = render(<engine.ImageView image={resolved(3)} appId={id} registry={registry} />)
  const read = () => view.container.querySelector(`[data-capsule-id="${id}"] [data-weight-read]`)
  expect(read()).toHaveTextContent('3')
  view.rerender(<engine.ImageView image={resolved(7)} appId={id} registry={registry} />)
  expect(read()).toHaveTextContent('7')
  expect(setting(result.capsules[id], WEIGHT)).toBe(2)
})
