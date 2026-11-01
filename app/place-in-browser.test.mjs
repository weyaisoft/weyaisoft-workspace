// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2019 spec, in the built app against a fake store, with a fixture built here (nothing emitted, no package or
// compiler change). At 1440 and 375 px, crate's menu opens by keyboard (Shift+F10) or by right-click; Move opens the
// Place-in list; choosing Destination's Children host saves the target, crate draws inside dest without a reload, and a
// reload draws it there again from the store.
// Expected red on the base commit: Move is aria-disabled ("Not available yet"), so no Place-in list opens.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { setFixed } from './src/fixtures/compiled'
import { PROFILE, STORE, fakeStore } from './src/fixtures/store'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
const action = name => ({ kind: 'action', action: name })
const chord = (key, ...modifiers) => ({ kind: 'chord', chord: { key, modifiers } })
async function fixture(change = () => {}) {
  const capsule = (id, renderer = 'text', parent = 'app', host = 'contents') => {
    // Retain the compiled declaration/source envelope the real Wasm reader requires (as placement-home-browser does).
    const c = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
    c.declaration.id = id; c.declaration.type = { id: renderer === 'frame' ? 'panel' : renderer, version: 1 }
    c.renderer = renderer; c.settings = {}; c.text.title_key = `${id}.title`
    setFixed(c, 'behaviour.pop_out', false)
    c.declaration.text.title_key = c.text.title_key
    if (parent) c.home = { capsule: parent, revision: 1, host }; else delete c.home
    return c
  }
  const own = (c, key, value) => { setFixed(c, key, value); return c }
  const entries = [capsule('app', 'app', ''), capsule('shelf', 'group'),
    own(capsule('crate', 'group', 'shelf', 'members'), 'placement.moves', 'anywhere'), capsule('dest', 'frame'),
    own(capsule('menus.default', 'menu', ''), 'content.menu.items', { items: [action('move'), action('help')] }),
    own(capsule('keymaps.default', 'keymap', ''), 'content.keymap.bindings', { bindings: [
      { trigger: chord('f10', 'shift'), target: action('open_menu'), scope: 'focused' },
      { trigger: chord('escape'), target: action('close'), scope: 'focused' }] })]
  const titles = { app: 'Workspace', shelf: 'Home shelf', crate: 'Crate', dest: 'Destination' }
  const words = { 'action.move.label': 'Move', 'action.help.label': 'Help', 'action.unavailable': 'Not available yet',
    'keys.close': 'Close', 'cas.place.home': 'At home', 'cas.place.float': 'Floating over', 'host.contents': 'Contents',
    'host.members': 'Members', 'host.children': 'Children',
    ...Object.fromEntries(entries.map(c => [c.text.title_key, titles[c.declaration.id] ?? `Title ${c.declaration.id}`])) }
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {}, theme: demo.theme,
    capsules: Object.fromEntries(entries.map(c => [c.declaration.id, c])),
    text: { 'en-GB': Object.fromEntries(Object.entries(words).map(([key, text]) =>
      [key, { text, source: { text: 'en-GB', path: `/entries/${key}` } }])) } }
  change(image)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

const outDir = join(tmpdir(), `capsuleer-place-in-${process.pid}`)
let server, browser, origin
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

// The app against the fake store (as float-move-browser.test.mjs routes it), at a given width.
async function open(width, fake) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator('[data-capsule-id="crate"]').waitFor()
  return { page, errors }
}
// The capsule whose host draws crate: its nearest enclosing capsule.
const holder = page => page.locator('[data-capsule-id="crate"]').evaluate(element =>
  element.parentElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id'))

for (const width of [1440, 375]) for (const by of ['keyboard', 'right-click'])
test(`D4 at ${width}px, by ${by}, Place-in moves crate into Destination's Children and a reload keeps it there`, async () => {
  const fake = fakeStore({ image: await fixture(), values: [] })
  let { page, errors } = await open(width, fake)
  try {
    expect(await holder(page)).toBe('shelf')
    const crate = page.locator('[data-capsule-id="crate"]')
    if (by === 'keyboard') {
      await crate.focus()
      await page.keyboard.press('Shift+F10')
    } else {
      const box = await crate.boundingBox()
      await page.mouse.click(box.x + 8, box.y + 8, { button: 'right' })
    }
    const menu = page.getByRole('menu').first()
    await menu.waitFor()
    const move = menu.getByRole('menuitem', { name: /^Move/ })
    expect(await move.getAttribute('aria-disabled'), 'Move is enabled').not.toBe('true')
    if (by === 'keyboard') {
      await move.focus()
      await page.keyboard.press('Enter')
    } else await move.click()
    const list = page.getByRole('menu').last()
    const target = list.getByRole('menuitem', { name: /Destination.*Children|Children.*Destination/ })
    await target.waitFor()
    // The list sits inside the viewport at both widths.
    const at = await list.boundingBox()
    expect(at.x).toBeGreaterThanOrEqual(0); expect(at.x + at.width).toBeLessThanOrEqual(width + 1)
    if (by === 'keyboard') {
      await target.focus()
      await page.keyboard.press('Enter')
    } else await target.click()
    await page.waitForFunction(() => document.querySelector('[data-capsule-id="crate"]')?.parentElement
      ?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === 'dest', null, { timeout: 10000 })
    expect(await page.getByRole('menu').count(), 'the menu closed').toBe(0)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    const sets = fake.changeSets().map(c => c.set.map(s => [s.value.capsule, s.value.setting, s.value.scope, s.value.value]))
    expect(sets).toEqual([[['crate', 'placement.target', 'personal', 'dest/children']]])
    const box = await crate.boundingBox(), dest = await page.locator('[data-capsule-id="dest"]').boundingBox()
    expect(box.width).toBeGreaterThan(0); expect(box.x + box.width).toBeLessThanOrEqual(dest.x + dest.width + 1)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(errors).toEqual([])
    await page.close()
    ;({ page, errors } = await open(width, fake))
    expect(await holder(page), 'a reload draws it from the stored target').toBe('dest')
    expect(fake.changeSets(), 'the reload saves nothing').toHaveLength(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 90000)

// Round 3 sign-off regressions: an accepting host in the image can still be outside this app's drawing tree.
for (const width of [1440, 375]) for (const moves of ['anywhere', 'only'])
test(`D2 at ${width}px, ${moves} excludes an undrawn accepting host`, async () => {
  const image = await fixture(image => {
    const ghost = structuredClone(image.capsules.dest)
    ghost.declaration.id = 'ghost'; delete ghost.home
    ghost.text.title_key = 'ghost.title'; ghost.declaration.text.title_key = ghost.text.title_key
    image.capsules.ghost = ghost
    image.text['en-GB']['ghost.title'] = { text: 'Undrawn destination', source: { text: 'en-GB', path: '/entries/ghost.title' } }
    setFixed(image.capsules.crate, 'placement.moves', moves)
    setFixed(image.capsules.crate, 'placement.move_to', ['ghost/children', 'dest/children', 'float'])
  })
  const fake = fakeStore({ image, values: [] }), { page, errors } = await open(width, fake)
  try {
    expect(await page.locator('[data-capsule-id="ghost"]').count()).toBe(0)
    await page.locator('[data-capsule-id="crate"]').focus(); await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Move/ }).click()
    const list = page.getByRole('menu').last()
    expect(await list.getByRole('menuitem', { name: /Undrawn destination/ }).count()).toBe(0)
    await list.getByRole('menuitem', { name: /Destination.*Children/ }).click()
    await expect.poll(() => holder(page)).toBe('dest')
    expect(fake.changeSets()).toHaveLength(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 90000)

for (const width of [1440, 375]) test(`D1 at ${width}px, a type-locked target disables Move without a write`, async () => {
  const image = await fixture(image => {
    setFixed(image.capsules.crate, 'placement.target', 'home')
    image.capsules.crate.settings['placement.target'].policy = 'locked'
    image.capsules.crate.settings['placement.target'].layers.personal = { closed: 'locked' }
  })
  const fake = fakeStore({ image, values: [] }), { page, errors } = await open(width, fake)
  try {
    await page.locator('[data-capsule-id="crate"]').focus(); await page.keyboard.press('Shift+F10')
    const move = page.getByRole('menuitem', { name: /^Move/ })
    expect(await move.getAttribute('aria-disabled')).toBe('true')
    expect(await move.textContent()).toContain('Locked by its type')
    const box = await page.getByRole('menu').first().boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    if (process.env.CAPSULEER_CAPTURE === '1') await page.getByRole('menu').first().screenshot({
      path: `test-results/place-in-locked-${width}.png` })
    await move.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowRight')
    // Send a real mouse press to the aria-disabled div; Playwright otherwise waits for it to become enabled.
    await move.click({ force: true })
    expect(await page.getByRole('menu').count()).toBe(1)
    expect(await holder(page)).toBe('shelf')
    expect(fake.changeSets()).toHaveLength(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 90000)
