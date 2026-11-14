// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 REQ-0030 REQ-0032 ARC-0012 ARC-0015 IMP-0017 TST-0016
// Ticket 1693 test fixture. The image/text payload is a test renderer; placement is entirely the app's job.
import type { AppImage, Capsule } from '../image'
import { renderers, type RendererView } from '../renderers'
import { setFixed } from './compiled'

export const FLOAT = 'float.panel', ROOT = 'float.app', HOME = 'float.home'
export function floatingImage(base: AppImage, target = 'float', values: Record<string, unknown> = {}): AppImage {
  const image = structuredClone(base)
  const add = (id: string, renderer: string, parent?: string, host = 'contents', own: Record<string, unknown> = {}) => {
    const sample = structuredClone(Object.values(base.capsules).find(c => c.renderer === renderer)!)
    const capsule: Capsule = { ...sample, declaration: { ...sample.declaration, id, revision: 1, type: { id: renderer === 'frame' ? 'panel' : renderer, version: 1 },
      // Its own owner, so CAS's shell (issue #659), which frames only CAS's owner's apps, doesn't frame this one.
      owner: { kind: 'system', id: 'floating-fixture' } },
      renderer, text: { title_key: `${id}.title` }, ports: [], settings: {},
    }
    delete capsule.home
    if (parent) capsule.home = { capsule: parent, host, revision: 1 }
    for (const [key, value] of Object.entries(own)) setFixed(capsule, key, value)
    image.capsules[id] = capsule
    image.text['en-GB'][`${id}.title`] = { ...base.text['en-GB'][sample.text.title_key], text: id }
  }
  add(ROOT, 'app')
  add('float.header', 'bar', ROOT, 'contents', { 'layout.edge': 'top', 'layout.thickness': 64, 'behaviour.show': 'always' })
  add(HOME, 'page', ROOT)
  add('float.before', 'text', HOME, 'main', { 'placement.order': 1 })
  add(FLOAT, 'frame', HOME, 'main', { 'placement.target': target, 'placement.order': 2,
    'placement.float_x': 120, 'placement.float_y': 100, 'placement.float_width': 320, 'placement.float_layer': 5,
    'appearance.frameless': true, 'appearance.show_title': false, 'behaviour.foldable': false, 'behaviour.pop_out': true, ...values })
  add('float.payload', 'text', FLOAT, 'children')
  add('float.after', 'text', HOME, 'main', { 'placement.order': 3 })
  return image
}

function Payload(view: RendererView) {
  if (view.title !== 'float.payload') return <div style={{ height: 180 }}>{view.title}</div>
  return <><img alt="Floating sample" width="48" height="32"
    src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='32'%3E%3Cpath fill='red' d='M0 0h48v32H0z'/%3E%3C/svg%3E" />
    <p>Image and text above the page.</p><button type="button">Floating action</button></>
}
export const floatingRegistry = { ...renderers, text: Payload }
