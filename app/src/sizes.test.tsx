// trace: REQ-0005 IMP-0004
// Issue 679: layout.width, layout.height and their min and max are drawn for any capsule in full, not only floating
// capsules and bar bodies; a capsule that never sets them (or sets the default, -1 for auto) gets no size of its own.
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ImageView } from './App'
import type { AppImage, Capsule } from './image'
import demo from '../demo-image.json'

// jsdom has Crypto but no SubtleCrypto. Use the host's real SHA-256 implementation.
beforeEach(async () => vi.stubGlobal('crypto', (await vi.importActual<{ webcrypto: Crypto }>('node:crypto')).webcrypto))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function capsule(id: string, renderer: string, parent = 'app', host = 'contents'): Capsule {
  return { declaration: { id, revision: 1, type: { id: renderer === 'frame' ? 'panel' : renderer, version: 1 } }, renderer,
    text: { title_key: `capsule.${id}.title` }, ports: [], settings: {}, ...(parent ? { home: { capsule: parent, revision: 1, host } } : {}) }
}
function own(c: Capsule, values: Record<string, unknown>) {
  for (const [key, value] of Object.entries(values)) c.settings[key] = { policy: 'on', layers: { own: { value } } }
  return c
}
function image(...entries: Capsule[]): AppImage {
  const all = [capsule('app', 'app', ''), ...entries]
  return { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against, theme: demo.theme as AppImage['theme'],
    capsules: Object.fromEntries(all.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(all.map(c => [c.text.title_key, { text: `Title ${c.declaration.id}` }])) } }
}

test('a capsule draws its own width, height and bounds; one that never sets them, or sets auto, draws none', () => {
  const { container } = render(<ImageView image={image(
    own(capsule('sized', 'frame'), { 'layout.width': 300, 'layout.height': 200 }),
    own(capsule('bounded', 'text'), { 'layout.min_width': 120, 'layout.max_width': 480, 'layout.min_height': 60, 'layout.max_height': 90 }),
    own(capsule('auto', 'text'), { 'layout.width': -1, 'layout.height': -1 }),
    capsule('plain', 'text'))} />)
  const style = (id: string) => container.querySelector<HTMLElement>(`[data-capsule-id="${id}"]`)!.style
  expect(style('sized')).toMatchObject({ width: '300px', height: '200px', overflow: 'auto' })
  expect(style('bounded')).toMatchObject({ minWidth: '120px', maxWidth: '480px', minHeight: '60px', maxHeight: '90px', width: '', height: '', overflow: 'auto' })
  for (const id of ['auto', 'plain', 'app']) {
    expect(style(id)).toMatchObject({ width: '', height: '', minWidth: '', maxWidth: '', minHeight: '', maxHeight: '', overflow: '' })
  }
})
