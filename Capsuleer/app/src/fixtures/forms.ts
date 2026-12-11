// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// One capsule in each display form, with two text children each, under its own app (forms.app), added to a copy of
// a compiled image so the reader still accepts it. The capsules are a package type drawn by the frame renderer,
// whose forms include all eight; only their placement.display differs. Two more inline capsules sit either side of
// forms.inline, the text it flows in.
import type { AppImage, Capsule } from '../image'
import { displays } from '../forms'
import { setFixed } from './compiled'

type Values = Record<string, unknown>
export function formsImage(base: AppImage, values: Record<string, Values> = {}): AppImage {
  const image = structuredClone(base)
  const add = (id: string, type: string, renderer: string, title: string, home?: { capsule: string; host: string }, own: Values = {}) => {
    const samples = Object.values(base.capsules)
    // The climate image has no frame/text renderer samples; an app supplies the same compiled capsule envelope.
    const sample = structuredClone((samples.find(c => c.renderer === renderer) ?? samples.find(c => c.renderer === 'app'))!)
    const capsule = { ...sample, declaration: { ...sample.declaration, id, revision: 1, type: { id: type, version: 1 } }, renderer,
      text: { title_key: `${id}.title` }, ports: [], settings: {} as Capsule['settings'], source: { capsule: id, path: '' } }
    delete capsule.home
    if (home) capsule.home = { ...home, revision: 1 }
    for (const [key, value] of Object.entries({ ...own, ...values[id] })) setFixed(capsule, key, value)
    image.capsules[id] = capsule
    const entry = { text: title, source: { text: 'en-GB', path: `/entries/${id}.title` } }
    image.text['en-GB'][`${id}.title`] = entry
  }
  // An app in the shared shell draws no title of its own, as CAS's apps don't since the CAS look (PR 673): the side bar
  // names it.
  add('forms.app', 'app', 'app', 'Forms', undefined, { 'appearance.show_title': false })
  for (const [order, form] of displays.entries()) {
    add(`forms.${form}`, 'forms.panel', 'frame', `Shown ${form}`, { capsule: 'forms.app', host: 'contents' },
      { 'placement.display': form, 'placement.order': order * 10 })
    for (const n of [1, 2]) add(`forms.${form}.child${n}`, 'text', 'text', `${form} child ${n}`, { capsule: `forms.${form}`, host: 'children' })
  }
  const inline = displays.indexOf('inline') * 10
  add('forms.before', 'forms.panel', 'frame', 'Text before', { capsule: 'forms.app', host: 'contents' },
    { 'placement.display': 'inline', 'placement.order': inline - 1 })
  add('forms.after', 'forms.panel', 'frame', 'and text after.', { capsule: 'forms.app', host: 'contents' },
    { 'placement.display': 'inline', 'placement.order': inline + 1 })
  return image
}
