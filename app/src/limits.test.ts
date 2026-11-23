// trace: REQ-0010 ARC-0007 BRN-0161
// REQ-0010 step 4 (ARC-0007 point 5): the app reads each platform limit from the world's platform.settings in the image,
// else the catalogue default; the bounds it copied from the core catalogue are read from it; and a folder listing or a
// save's reason cut at its limit says so instead of cutting silently (REQ-0010 point 4).
import { expect, test } from 'vitest'
import { boundOf, relationsBound, typedTextBytes, worldLimit, type AppImage } from './image'
import { refusal } from './entries'
import { listFolder, reasonOf } from './file-effects'

const image = (layers?: Record<string, unknown>) => ({ capsules: layers === undefined ? {} : {
  'platform.settings': { settings: { 'data.list_items': { layers } } } } }) as unknown as AppImage

test("a limit's world value is platform.settings's own, else the catalogue default the image lists, else the catalogue's", () => {
  expect(worldLimit(image({ own: { value: 2100 }, catalogue_default: { value: 2499 } }), 'data.list_items')).toBe(2100)
  expect(worldLimit(image({ catalogue_default: { value: 2499 } }), 'data.list_items')).toBe(2499)
  expect(worldLimit(image(), 'data.list_items')).toBe(4963)
  expect(worldLimit(undefined, 'data.folder_files')).toBe(2717)
  expect(() => worldLimit(undefined, 'data.sample')).toThrow(/no platform limit/)
  // A bound naming a limit reads its world value; a number is itself.
  expect(boundOf(image({ own: { value: 7 } }), { limit: 'data.list_items' })).toBe(7)
  expect(boundOf(undefined, 12)).toBe(12)
})

test('the typed text and layout relations bounds are the core catalogue\'s, read from it', () => {
  // core 36 (issue 985): input.text's value names data.text_bytes and layout.box's relations data.list_items, so each
  // is the world's value: the catalogue default (2,497,103 and 4,963) with no platform.settings value, else that value.
  expect(typedTextBytes(undefined)).toBe(2497103)
  expect(relationsBound(undefined)).toBe(4963)
  expect(relationsBound(image({ own: { value: 3000 } }))).toBe(3000)
  expect(refusal({ kind: 'text' }, 'abcd', 4)).toBeUndefined()
  expect(refusal({ kind: 'text' }, 'abcde', 4)).toBe('too_long')
})

test('a folder holding more files than data.folder_files lists the first by name and says the listing is cut', async () => {
  const names = ['c.csv', 'a.csv', 'b.csv']
  const folder = { name: 'f', async *values() { for (const name of names) yield { kind: 'file', name, getFile: async () => ({ type: 'text/csv', size: 1 }) } } }
  const listed = await listFolder(folder as never, 2)
  expect(listed).toEqual({ files: [{ name: 'a.csv', type: 'text/csv', size: 1 }, { name: 'b.csv', type: 'text/csv', size: 1 }], cut: true })
  expect((await listFolder(folder as never, 3)).cut).toBe(false)
})

test("a save's reason past the world's data.text_bytes is cut and says so", () => {
  // issue 985: the reason's own 200 is gone; data.text_bytes bounds it, in bytes.
  const most = worldLimit(undefined, 'data.text_bytes')
  expect(reasonOf('short', most)).toBe('short')
  expect(reasonOf('x'.repeat(500), most)).toBe('x'.repeat(500))
  const cut = reasonOf('é'.repeat(300), 200)
  expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(200)
  expect(cut).toMatch(/^é+ … \(cut at 200 bytes\)$/)
})
