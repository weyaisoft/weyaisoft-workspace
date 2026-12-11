// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// trace: BRN-0012
// Ticket 2083's unit/browser fixture. Both parcels start at home: exchanging the literal word "home" would do
// nothing, so the tests require the actual opposite host. Sibling orders deliberately are not consecutive indexes.
import type { AppImage, Capsule } from '../image'
import { setFixed } from './compiled'
import demo from '../../demo-image.json'

export const TARGET = 'placement.target', ORDER = 'placement.order'
export function parcel(id: string, parent = 'right', host = 'members', renderer = 'group'): Capsule {
  const template = Object.values(demo.capsules as unknown as AppImage['capsules']).find(c => c.renderer === 'app' && !c.home)!
  const c = structuredClone(template)
  c.declaration.id = id; c.declaration.type = { id: renderer, version: 1 }; c.renderer = renderer
  c.settings = {}; c.text.title_key = `${id}.title`; Object.assign(c.declaration, { text: { title_key: c.text.title_key } })
  if (parent) c.home = { capsule: parent, revision: 1, host }; else delete c.home
  setFixed(c, 'behaviour.pop_out', false)
  setFixed(c, 'placement.moves', 'nowhere')
  setFixed(c, TARGET, 'home'); setFixed(c, ORDER, 0)
  return c
}
export function swapFixture(): AppImage {
  const entries = [parcel('app', '', '', 'app'), parcel('left', 'app', 'contents'), parcel('right', 'app', 'contents'),
    parcel('before', 'left'), parcel('alpha', 'left'), parcel('after', 'left'), parcel('beta'), parcel('spare'),
    parcel('menus.default', '', '', 'menu'), parcel('keymaps.default', '', '', 'keymap')]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  for (const id of ['alpha', 'beta']) setFixed(capsules[id], 'placement.moves', 'anywhere')
  for (const [id, order] of [['before', 0], ['alpha', 5], ['after', 9], ['beta', 17], ['spare', 30]] as const)
    setFixed(capsules[id], ORDER, order)
  setFixed(capsules['menus.default'], 'content.menu.items', { items: [{ kind: 'action', action: 'move' }] })
  setFixed(capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [
    { trigger: { kind: 'chord', chord: { key: 'f10', modifiers: ['shift'] } }, target: { kind: 'action', action: 'open_menu' }, scope: 'focused' },
    { trigger: { kind: 'chord', chord: { key: 'escape', modifiers: [] } }, target: { kind: 'action', action: 'close' }, scope: 'focused' }] })
  const words: Record<string, string> = { 'action.move.label': 'Move', 'action.unavailable': 'Not available yet',
    'keys.close': 'Close', 'cas.place.home': 'Home', 'cas.place.float': 'Float', 'cas.place.earlier': 'Earlier',
    'cas.place.later': 'Later', 'cas.place.swap': 'Swap with', 'host.contents': 'Contents', 'host.members': 'Members',
    'host.toolbar': 'Toolbar', 'host.filters': 'Filters',
    ...Object.fromEntries(entries.map(c => [c.text.title_key, c.declaration.id])),
    'alpha.title': 'Red parcel', 'beta.title': 'Blue parcel', 'left.title': 'Left shelf', 'right.title': 'Right shelf' }
  const image: AppImage = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    theme: demo.theme as AppImage['theme'], capsules,
    text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) =>
      [key, { text, source: { text: 'en-GB', path: `/entries/${key}` } }])) } }
  // Implement round 1: the real Wasm reader refuses an image without these sections ("$ missing programs") or a text
  // entry without its source, which showed a runtime alert in the browser spec; the other browser fixtures carry both
  // (place-in-browser).
  return Object.assign(image, { programs: {}, scripts: {}, machines: {} })
}
