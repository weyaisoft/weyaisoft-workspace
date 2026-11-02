// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2058 spec: the built app, three siblings, keyboard-only Later, one personal change set, new drawn order
// and focus, then reload. The fixture lives in this test; no package or emitted image is changed for it.
// Expected red: Move opens Place-in, but its first entries are destinations rather than Earlier and Later.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { schemaDigests } from './src/schema-digest'
import { fakeStore, PROFILE, STORE } from './src/fixtures/store'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
async function fixture() {
  const capsule = (id, renderer = 'group', parent = 'shelf', host = 'members') => {
    const c = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
    c.declaration.id = id; c.declaration.type = { id: renderer, version: 1 }; c.renderer = renderer
    c.settings = {}; c.text.title_key = `${id}.title`; c.declaration.text.title_key = c.text.title_key
    if (parent) c.home = { capsule: parent, revision: 1, host }; else delete c.home
    setFixed(c, 'behaviour.pop_out', false); setFixed(c, 'placement.moves', 'anywhere')
    return c
  }
  const ids = ['alpha', 'beta', 'gamma']
  const entries = [capsule('app', 'app', ''), capsule('shelf', 'group', 'app', 'contents'),
    ...[...ids].reverse().map(id => { const c = capsule(id); setFixed(c, 'placement.order', ids.indexOf(id)); return c }),
    capsule('menus.default', 'menu', ''), capsule('keymaps.default', 'keymap', '')]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  setFixed(capsules['menus.default'], 'content.menu.items', { items: [{ kind: 'action', action: 'move' }] })
  setFixed(capsules['keymaps.default'], 'content.keymap.bindings', { bindings: [
    { trigger: { kind: 'chord', chord: { key: 'f10', modifiers: ['shift'] } }, target: { kind: 'action', action: 'open_menu' }, scope: 'focused' },
    { trigger: { kind: 'chord', chord: { key: 'escape', modifiers: [] } }, target: { kind: 'action', action: 'close' }, scope: 'focused' }] })
  const words = { 'action.move.label': 'Move', 'action.unavailable': 'Not available yet', 'keys.close': 'Close',
    'cas.place.home': 'Home', 'cas.place.float': 'Float', 'cas.place.earlier': 'Earlier', 'cas.place.later': 'Later',
    'host.contents': 'Contents', 'host.members': 'Members', ...Object.fromEntries(entries.map(c => [c.text.title_key, c.declaration.id])) }
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {}, theme: demo.theme, capsules,
    text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) => [key, { text,
      source: { text: 'en-GB', path: `/entries/${key}` } }])) } }
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

const outDir = join(tmpdir(), `capsuleer-reorder-${process.pid}`)
let browser, server, origin
beforeAll(async () => {
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

for (const width of [1440, 375]) test(`D4 at ${width}px: keyboard Later saves order, preserves focus and survives reload`, async () => {
  const source = { image: await fixture(), values: [] }, fake = fakeStore(source)
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  const sequence = () => page.locator('[data-capsule-id="shelf"]').evaluate(shelf =>
    [...shelf.querySelectorAll('[data-capsule-id]')].filter(c => c.parentElement?.closest('[data-capsule-id]') === shelf)
      .map(c => c.getAttribute('data-capsule-id')))
  const mover = () => page.locator('[data-capsule-id="beta"]')
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await mover().waitFor()
    expect(await sequence(), 'the fixture starts in its compiled order').toEqual(['alpha', 'beta', 'gamma'])
    await mover().focus(); await page.keyboard.press('Shift+F10')
    const move = page.getByRole('menuitem', { name: /^Move/ })
    expect(await move.getAttribute('aria-disabled')).not.toBe('true')
    // The opening menu focuses its first item; no pointer or direct focus of Later is used.
    expect(await move.evaluate(item => document.activeElement === item)).toBe(true)
    await page.keyboard.press('Enter')
    const list = page.getByRole('menu').last()
    const labels = (await list.getByRole('menuitem').allTextContents()).map(text => text.trim())
    // Ticket 2287's Back is the submenu's first entry, so the reorder actions follow it.
    expect(labels.slice(1, 3), 'reorder actions precede destinations').toEqual(['Earlier', 'Later'])
    // Home lands on Back; the next two steps reach Earlier and then Later.
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
    const later = list.getByRole('menuitem', { name: /^Later\b/ })
    expect(await later.evaluate(item => document.activeElement === item), 'arrows reach Later').toBe(true)
    const box = await list.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual((width === 375 ? 812 : 900) + 1)
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    await expect.poll(sequence).toEqual(['alpha', 'gamma', 'beta'])
    expect(await mover().evaluate(item => document.activeElement === item), 'focus follows the moved capsule').toBe(true)
    expect(await page.getByRole('menu').count()).toBe(0)
    const writes = fake.changeSets()[0].set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.scope,
      entry.value.person, entry.value.value, entry.replaces_revision]).sort()
    expect(writes).toEqual([
      ['beta', 'placement.order', 'personal', PROFILE, 2, null],
      ['gamma', 'placement.order', 'personal', PROFILE, 1, null],
    ])
    await page.reload(); await mover().waitFor()
    expect(await sequence(), 'the stored personal order survives a reload').toEqual(['alpha', 'gamma', 'beta'])
    expect(fake.changeSets(), 'reload writes nothing').toHaveLength(1)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
})
