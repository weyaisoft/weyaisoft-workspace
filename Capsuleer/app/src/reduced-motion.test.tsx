// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
// #2317 spec. Expected red: ./theme exports no reducedMotion, and the app ignores state.reduced_motion.
// The seam is theme.ts's reducedMotion(image, root, device): true when the app must not animate. It reads the drawn
// app capsule (the one ImageView draws, as place-in.ts reads layout.locked from it) and the device's
// prefers-reduced-motion: reduce answer. on wins over the device, off wins over the device, and follow_device is the
// device's answer, including when the capsule's setting entry was left out of the image.
import { expect, test } from 'vitest'
import * as theme from './theme'
import { setting, type AppImage } from './image'
import { withStoredValues } from './store'
import { setFixed } from './fixtures/compiled'
import { PROFILE, stored } from './fixtures/store'
import cas from '../cas-image.json'

const ROOT = 'cas.app', MOTION = 'state.reduced_motion', OTHER = 'cas.navigation.home'
type Value = 'follow_device' | 'on' | 'off'
type Policy = (image: AppImage, root: string, device: boolean) => boolean
const policyFunction = () => (theme as unknown as { reducedMotion?: Policy }).reducedMotion
function image(value?: Value): AppImage {
  const copy = structuredClone(cas) as unknown as AppImage
  if (value !== undefined) setFixed(copy.capsules[ROOT], MOTION, value)
  return copy
}
function reducedMotion(copy: AppImage, root: string, device: boolean) {
  const fn = policyFunction()
  expect(fn, 'theme.ts exports reducedMotion(image, root, device), the app motion policy').toBeTypeOf('function')
  return fn!(copy, root, device)
}
const policy = (value: Value | undefined, device: boolean) => reducedMotion(image(value), ROOT, device)

test.each([
  ['on', true, true], ['on', false, true],
  ['off', true, false], ['off', false, false],
  ['follow_device', true, true], ['follow_device', false, false],
] as const)('D1 setting %s with the device asking for reduced motion %s reduces motion %s', (value, device, expected) => {
  expect(policy(value, device)).toBe(expected)
})

test('D1 the catalogue default follows the device, including when the entry was left out', () => {
  // cas-image.json leaves state.reduced_motion out of every capsule: the catalogue's follow_device default applies.
  expect(policy(undefined, true)).toBe(true)
  expect(policy(undefined, false)).toBe(false)
})

test('D1 only the drawn app capsule decides, never a child capsule', () => {
  const copy = image('off')
  setFixed(copy.capsules[OTHER], MOTION, 'on')
  expect(reducedMotion(copy, ROOT, false)).toBe(false)
  expect(reducedMotion(copy, ROOT, true)).toBe(false)
  // A root the image does not draw cannot carry a setting, so the device decides rather than throwing.
  expect(reducedMotion(copy, 'cas.not.drawn', true)).toBe(true)
  expect(reducedMotion(copy, 'cas.not.drawn', false)).toBe(false)
})

test.each(['shared', 'personal'] as const)('D2 a stored %s value applies on the next redraw without a reload', scope => {
  const before = image()
  expect(reducedMotion(before, ROOT, false), 'the compiled image has no stored value yet').toBe(false)
  const { image: after, errors } = withStoredValues(before, [stored(ROOT, MOTION, scope, 'on')], PROFILE)
  expect(errors).toEqual([])
  expect(setting(after.capsules[ROOT], MOTION), 'the stored value is the one the app resolves').toBe('on')
  expect(reducedMotion(after, ROOT, false)).toBe(true)
  // The redraw that a live update produces uses the new snapshot; the compiled source is untouched.
  expect(reducedMotion(before, ROOT, false)).toBe(false)
})

test.each([
  ['a word that is not a choice', 'sometimes'],
  ['a number', 1],
  ['a boolean', true],
] as const)('D2 a refused stored value (%s) is reported and the next layer is used', (_name, value) => {
  const { image: resolved, errors } = withStoredValues(image('off'), [stored(ROOT, MOTION, 'personal', value)], PROFILE)
  expect(errors).toHaveLength(1)
  expect(errors[0]).toMatchObject({ capsule: ROOT, setting: MOTION })
  expect(errors[0].message).toMatch(/state\.reduced_motion.*ignored/)
  expect(errors[0].message).not.toMatch(/no known value type|does not exist/)
  expect(setting(resolved.capsules[ROOT], MOTION), 'the refused value left the own layer in place').toBe('off')
  // The own layer's off still decides, whatever the device asks.
  expect(reducedMotion(resolved, ROOT, true)).toBe(false)
  expect(reducedMotion(resolved, ROOT, false)).toBe(false)
})

test('D2 a refused value with no other layer falls back to the catalogue default', () => {
  const { image: resolved, errors } = withStoredValues(image(), [stored(ROOT, MOTION, 'shared', 'yes')], PROFILE)
  expect(errors).toHaveLength(1)
  expect(setting(resolved.capsules[ROOT], MOTION), 'the catalogue default stands in for the refused value').toBe('follow_device')
  expect(reducedMotion(resolved, ROOT, true)).toBe(true)
  expect(reducedMotion(resolved, ROOT, false)).toBe(false)
})

test('D2 a personal value wins over a shared one, as every setting layer does', () => {
  const { image: resolved, errors } = withStoredValues(image(),
    [stored(ROOT, MOTION, 'shared', 'on'), stored(ROOT, MOTION, 'personal', 'off')], PROFILE)
  expect(errors).toEqual([])
  expect(setting(resolved.capsules[ROOT], MOTION)).toBe('off')
  expect(reducedMotion(resolved, ROOT, true), 'the personal off keeps motion on a device that asks for less').toBe(false)
})
