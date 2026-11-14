// Issue #659 gave CAS one shell whose Edit layout switch keeps the layout locked until it is switched on, and hid the
// header, the bottom and right bars, the floating note, Home's text and three tabs (two open Expenses' page, now its own
// app, and stay hidden here). Tests that move, resize or float capsules, or use
// those capsules as fixtures, read this copy of the image: the shell's layout unlocked, those capsules drawn again and the
// command line back in the bottom bar.
import image from '../../cas-image.json'

type Layers = { capsules: Record<string, { declaration: { revision: number }; home?: { capsule: string; host: string; revision: number }
  settings: Record<string, { layers: { own: { value: unknown } } }> }> }
const copy = structuredClone(image) as unknown as Layers
copy.capsules['cas.shell'].settings['layout.locked'].layers.own.value = false
for (const id of ['cas.header', 'cas.bar.bottom', 'cas.bar.right', 'cas.floating', 'cas.pages.home.text', 'cas.navigation.help'])
  copy.capsules[id].settings['placement.shown'].layers.own.value = true
copy.capsules['cas.bar.bottom.command'].home = { capsule: 'cas.bar.bottom', host: 'body',
  revision: copy.capsules['cas.bar.bottom'].declaration.revision }
// In the side bar the line hides its title; in the bottom bar it showed it.
copy.capsules['cas.bar.bottom.command'].settings['appearance.show_title'].layers.own.value = true

export default copy as unknown as typeof image
