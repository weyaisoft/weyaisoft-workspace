// trace: BRN-0120
// BRN-0120: a capsule's settings as the stored values resolve them are kept in the app between live updates, keyed by the
// revisions of the values that reach it (store.ts resolvedSettings). What a live update draws must not change: only
// which capsules are filled again.
import { expect, test } from 'vitest'
import { resolvedSettings, withStoredValues, type StoredValue } from './store'
import type { AppImage } from './image'
import cas from '../cas-image.json'
import { PROFILE, stored } from './fixtures/store'

const POT = 'cas.pages.tea.pot', SUMMARY = 'cas.pages.wholesale.summary', PROBE = 'cas.pages.wholesale.probe'
const value = (capsule: string, order: unknown, revision = 1) =>
  stored(capsule, 'placement.order', 'personal', order, { revision }) as StoredValue

test('resolved settings draw what withStoredValues draws, filling again only the capsules whose stored values changed', () => {
  const image = cas as unknown as AppImage, resolve = resolvedSettings()
  const check = (compiled: AppImage, values: StoredValue[]) => {
    const drawn = resolve(compiled, values, PROFILE)
    expect(drawn).toEqual(withStoredValues(compiled, values, PROFILE))
    return drawn
  }
  // A value that doesn't fit is left out with its error, as before.
  const first = check(image, [value(POT, 2), value(SUMMARY, 3), value(PROBE, 'first')])
  expect(first.errors.map(error => error.capsule)).toEqual([PROBE])
  // A live update that changes the pot's value fills the pot again and keeps the summary the last update drew.
  const second = check(image, [value(POT, 5, 2), value(SUMMARY, 3), value(PROBE, 'first')])
  expect(second.image.capsules[SUMMARY]).toBe(first.image.capsules[SUMMARY])
  expect(second.image.capsules[POT]).not.toBe(first.image.capsules[POT])
  // Reset and saved again, the pot's value is back at revision 1 with another value: it is filled again, not reused.
  const third = check(image, [value(POT, 7), value(SUMMARY, 3), value(PROBE, 'first')])
  expect(third.image.capsules[POT]).not.toBe(first.image.capsules[POT])
  // A value reset and not saved again leaves the compiled capsule.
  const fourth = check(image, [value(POT, 7), value(PROBE, 'first')])
  expect(fourth.image.capsules[SUMMARY]).toBe(image.capsules[SUMMARY])
  // The store re-emits its image after every save: the same source at a later world revision keeps what was filled.
  const reemitted = { ...structuredClone(image), world_revision: ((image as { world_revision?: number }).world_revision ?? 0) + 1 } as AppImage
  const again = check(reemitted, [value(POT, 7), value(PROBE, 'first')])
  expect(again.image.capsules[POT]).toBe(fourth.image.capsules[POT])
  // A new compiled image fills every capsule from it.
  const recompiled = structuredClone(image)
  recompiled.capsules[POT] = { ...recompiled.capsules[POT], declaration: { ...recompiled.capsules[POT].declaration, revision: 2 } }
  const fifth = check(recompiled, [value(POT, 7), value(SUMMARY, 3), value(PROBE, 'first')])
  expect(fifth.image.capsules[POT]).not.toBe(fourth.image.capsules[POT])
})
