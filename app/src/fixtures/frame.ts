// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0028 ARC-0012 IMP-0014 TST-0012
// trace: REQ-0033 REQ-0036 IMP-0012 IMP-0019
// A small frame image in the shape of CAS's frame capsules (packages/cas/frame): a header bar on top with one tab per
// page, navigation on the left with the same tabs, three pages, a bar on each edge and a three-child dock. Built with
// the same compiled-capsule shape App.test.tsx's helpers use, so the tests don't wait for the CAS package to land.
import type { AppImage, Capsule } from '../image'
import demo from '../../demo-image.json'

type Values = Record<string, unknown>
function capsule(id: string, type: string, parent?: string, host?: string, values: Values = {}, types: Values = {}): Capsule {
  const settings: Capsule['settings'] = {}
  for (const [key, value] of Object.entries(types)) settings[key] = { policy: 'on', layers: { type_default: { value } } }
  for (const [key, value] of Object.entries(values)) settings[key] = { policy: 'on', layers: { ...settings[key]?.layers, own: { value } } }
  return { declaration: { id, revision: 1, type: { id: type, version: 1 } }, renderer: type,
    text: { title_key: `${id}.title` }, ports: [], settings,
    ...(parent ? { home: { capsule: parent, revision: 1, host: host! } } : {}) }
}
function tab(id: string, bar: string, page: string, order: number): Capsule {
  return { ...capsule(id, 'tab', bar, 'body', { 'placement.order': order }), family: { binding: { kind: 'record', key: page } } }
}

export const pages = ['cas.pages.home', 'cas.pages.settings', 'cas.pages.support']
export const edgeBars = ['cas.bar.top', 'cas.bar.left', 'cas.bar.right', 'cas.bar.bottom']

// values: own settings per capsule id, laid over the fixture's own. The bar type's layout.resizable default (on) and the
// dock type's behaviour.tabs default (on) are type_default layers, as capc emits them.
export function frameImage(values: Record<string, Values> = {}): AppImage {
  const bar = (id: string, own: Values) => capsule(id, 'bar', 'cas.app', 'contents', { ...own, ...values[id] }, { 'layout.resizable': true })
  const list: Capsule[] = [
    capsule('cas.app', 'app'),
    bar('cas.header', { 'layout.edge': 'top', 'layout.thickness': 72, 'behaviour.closed': 'strip' }),
    bar('cas.navigation', { 'layout.edge_order': 4, 'layout.thickness': 224, 'behaviour.opens': 'selection', 'placement.phone': 'bottom' }),
    ...pages.flatMap((page, n) => [tab(`cas.header.tab${n}`, 'cas.header', page, n), tab(`cas.navigation.tab${n}`, 'cas.navigation', page, n),
      capsule(page, 'page', 'cas.app', 'contents', { 'placement.order': n }), capsule(`${page}.text`, 'text', page, 'main')]),
    bar('cas.bar.top', { 'layout.edge': 'top', 'layout.edge_order': 2, 'layout.thickness': 40 }),
    bar('cas.bar.left', { 'layout.edge': 'left', 'layout.edge_order': 1, 'layout.thickness': 200 }),
    bar('cas.bar.right', { 'layout.edge': 'right', 'layout.thickness': 264 }),
    bar('cas.bar.bottom', { 'layout.edge': 'bottom', 'layout.thickness': 48 }),
    capsule('cas.bar.top.text', 'text', 'cas.bar.top', 'body'), capsule('cas.bar.left.text', 'text', 'cas.bar.left', 'body'),
    capsule('cas.bar.bottom.text', 'text', 'cas.bar.bottom', 'body'),
    capsule('cas.dock', 'dock', 'cas.bar.right', 'body', values['cas.dock'], { 'behaviour.tabs': true }),
    ...['notes', 'activity', 'reference'].map((name, n) => capsule(`cas.dock.${name}`, 'text', 'cas.dock', 'tabs', { 'placement.order': n })),
  ]
  for (const entry of list) for (const [key, value] of Object.entries(values[entry.declaration.id] ?? {}))
    if (!entry.settings[key]?.layers?.own) entry.settings[key] = { policy: 'on', layers: { ...entry.settings[key]?.layers, own: { value } } }
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against as AppImage['built_against'],
    theme: demo.theme as AppImage['theme'],
    capsules: Object.fromEntries(list.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(list.map(c => [c.text.title_key, { text: `Title ${c.declaration.id}` }])) } }
}
