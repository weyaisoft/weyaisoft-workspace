// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 ARC-0015 IMP-0018 TST-0016
// Ticket 2104 test fixture only. App, title resolution and the store client stay real. The transport extends the
// existing fake's accepted reducer replies to remove reset addresses, as setting-field-edit.test.tsx does.
import { vi } from 'vitest'
import cas from '../../cas-image.json'
import type { AppImage, Layer } from '../image'
import { setFixed } from './compiled'
import { fakeStore, type FakeStore } from './store'

export const TAB = 'cas.header.home', OTHER_TAB = 'cas.navigation.home', NAME = 'text.name'
export const RENAME_WORDS = { 'cas.rename.title': 'Rename', 'cas.rename.name': 'Name', 'cas.rename.save': 'Save',
  'cas.rename.reset': 'Reset', 'cas.rename.cancel': 'Cancel' }
export function renameFixture(): AppImage {
  const image = structuredClone(cas) as unknown as AppImage
  for (const [key, text] of Object.entries(RENAME_WORDS)) image.text['en-GB'][key] = { text,
    source: { text: 'en-GB', path: `/entries/${key}` } } as AppImage['text'][string][string]
  // Layouts follows Move as in the shipped default menu (goal 2: the item, not the menu's id, draws it).
  setFixed(image.capsules['menus.default'], 'content.menu.items', { items: [
    { kind: 'action', action: 'rename' }, { kind: 'action', action: 'move' }, { kind: 'layouts' }] })
  // Both sets of page tabs are drawn at phone width, so the renamed header tab can be found as a swap partner from
  // the navigation tab's Move menu. No swap is performed by the Rename tests.
  setFixed(image.capsules['cas.navigation'], 'placement.phone', 'keep')
  setFixed(image.capsules['cas.navigation'], 'layout.thickness', 80)
  for (const id of [TAB, OTHER_TAB]) setFixed(image.capsules[id], 'placement.moves', 'anywhere')
  return image
}
export function nameLayer(image: AppImage, id: string, layer: Layer, value: string) {
  const capsule = image.capsules[id]
  if (!capsule.settings[NAME]) setFixed(capsule, NAME, '')
  const entry = capsule.settings[NAME]
  entry.layers![layer] = { ...entry.layers![layer], value }
}
export function renameTransport(source: FakeStore) {
  const fake = fakeStore(source)
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fake.fetch(input, init)
    if (String(input).endsWith('/apply_change_set') && response.ok && typeof init?.body === 'string') {
      const change = JSON.parse(JSON.parse(init.body)[1])
      if (!change.check_only) for (const reset of change.reset ?? []) source.values = (source.values ?? []).filter(doc =>
        !(doc.capsule === reset.capsule && doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    return response
  })
  return { ...fake, fetcher }
}
