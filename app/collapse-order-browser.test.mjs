// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2259 spec, in the built app with a fixture built here (nothing emitted, no package or compiler change): a
// table's toolbar draws its three controls in one row at 1440 px, and when the table is narrowed to 320 px in the same
// 1440 px window (the host is narrowed, not the viewport) the row runs out of room, so the children give way to their
// icons in their layout.collapse_order (alpha 0, beta 10, gamma 20), lowest first, until the row fits again; widening
// brings them back, and the decision for one width is stable.
// The fixture is the app's own app/frame/text shape built from demo-image.json's compiled capsules: an app capsule
// whose contents hold a table (dest), whose toolbar host holds alpha, beta and gamma in placement order. The widths are
// the fixture's own CSS, so only what the person sees is asserted: the table is 1000 px wide but never wider than the
// page, and a control in a form other than its icon is 150 px wide, while style.css draws every icon at 40 px.
// Expected red on the base commit: the app reads no collapse order, so every child stays full at both widths of the
// table (the row simply wraps when it is narrowed).
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
const ORDER = 'layout.collapse_order'
// One compiled capsule shape from the demo image, with the renderer and home this fixture needs.
function capsule(id, renderer = 'control', parent = 'dest', host = 'toolbar') {
  const entry = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
  entry.declaration.id = id
  entry.declaration.type = { id: renderer, version: 1 }
  entry.renderer = renderer
  entry.settings = {}
  entry.text.title_key = `${id}.title`
  if (entry.declaration.text) entry.declaration.text.title_key = entry.text.title_key
  setFixed(entry, 'behaviour.pop_out', false)
  if (parent) entry.home = { capsule: parent, revision: 1, host }; else delete entry.home
  return entry
}
// One capsule's collapse order, written out as the compiler would: the catalogue's default 50 below the capsule's own
// value, with every layer the schema requires. (setFixed would leave catalogue_default empty until the catalogue
// defines the setting, which the runtime refuses as a malformed image.)
function ownOrder(entry, value) {
  const scope = { catalogue: 'settings', path: `/settings/${ORDER}/scopes` }
  entry.settings[ORDER] = { policy: 'on', source: scope, layers: {
    catalogue_default: { value: 50, source: { catalogue: 'settings', path: `/settings/${ORDER}/default` } },
    type_default: { empty: true },
    own: { value, source: { capsule: entry.declaration.id, path: `/values/${ORDER}` } },
    shared: { store: 'shared', source: scope },
    personal: { store: 'personal', source: scope },
    global_override: { store: 'override', source: scope } } }
}
// The workspace: app > dest (a table) > alpha, beta and gamma in its toolbar, drawn in that placement order.
async function fixture() {
  const entries = [capsule('app', 'app', ''), capsule('dest', 'table', 'app', 'contents'),
    capsule('alpha'), capsule('beta'), capsule('gamma')]
  for (const [order, id] of ['alpha', 'beta', 'gamma'].entries()) {
    const entry = entries.find(c => c.declaration.id === id)
    setFixed(entry, 'placement.order', order)
    ownOrder(entry, [0, 10, 20][order])
  }
  const capsules = Object.fromEntries(entries.map(entry => [entry.declaration.id, entry]))
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {}, theme: demo.theme, capsules,
    text: { 'en-GB': Object.fromEntries(entries.map(entry => [entry.text.title_key,
      { text: entry.declaration.id[0].toUpperCase() + entry.declaration.id.slice(1), source: { text: 'en-GB', path: `/entries/${entry.text.title_key}` } }])) } }
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}
// The fixture's own widths: the table fills the page up to 1000 px, and a control that is not an icon is 150 px wide.
const CSS = `
[data-capsule-id="dest"] { width: 1000px; }
html[data-narrow] [data-capsule-id="dest"] { width: 320px; }
[data-capsule-id="alpha"]:not([data-form="icon"]), [data-capsule-id="beta"]:not([data-form="icon"]),
[data-capsule-id="gamma"]:not([data-form="icon"]) { width: 150px; height: 40px; }
`

const outDir = tempFolder('collapse-order')
let server, browser, origin, current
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

async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__collapse__.json`, route => route.fulfill({ json: current }))
  await page.route('**/*.css', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}\n${CSS}` })
  })
  await page.goto(`${origin}/?image=/__collapse__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator('.host-toolbar [data-capsule-id="alpha"]').waitFor()
  return { page, errors }
}
// The window stays at 1440 px; the table is what gets narrower (the fixture's own CSS above).
const narrow = (page, on) => page.evaluate(on => document.documentElement.toggleAttribute('data-narrow', on), on)
// The room the toolbar really has beside a full child: enough for three full children when the table is wide, not when
// it is narrowed, so the fixture does create the overflow the ticket is about (a test that failed here proves nothing
// about collapsing).
const room = page => page.evaluate(() => {
  const host = document.querySelector('.host-toolbar').getBoundingClientRect().width
  const full = document.querySelector('[data-capsule-id="gamma"]').getBoundingClientRect().width
  return { host: Math.round(host), three: Math.round(full * 3 + 32) }
})
// The children the toolbar drew, in placement order, and the form each is drawn in.
const forms = page => page.evaluate(() => {
  const host = document.querySelector('.host-toolbar')
  return [...host.querySelectorAll('[data-capsule-id]')].filter(element => element.closest('.capsule-host') === host)
    .map(element => `${element.dataset.capsuleId}:${element.dataset.form}`)
})
const icons = page => page.evaluate(() => {
  const host = document.querySelector('.host-toolbar')
  return [...host.querySelectorAll('[data-capsule-id]')].filter(element => element.closest('.capsule-host') === host)
    .filter(element => element.dataset.form === 'icon').map(element => element.dataset.capsuleId)
})

beforeAll(async () => { current = await fixture() })

test('at 1440 px the toolbar row fits, so every child draws in full', async () => {
  const { page, errors } = await open(1440)
  try {
    await expect.poll(() => forms(page)).toEqual(['alpha:full', 'beta:full', 'gamma:full'])
    const space = await room(page)
    expect(space.host, 'three full children fit at 1440 px').toBeGreaterThanOrEqual(space.three)
    expect(await page.locator('[role="alert"]').allTextContents(), 'no capsule shows an error').toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

test('with the table narrowed to 320 px the two lowest collapse orders give way to their icons until the row fits', async () => {
  const { page, errors } = await open(1440)
  try {
    await narrow(page, true)
    // The fixture really does run out of room here, so a row that stayed full would be the defect under test.
    await expect.poll(async () => { const space = await room(page); return space.host < space.three }).toBe(true)
    await expect.poll(() => icons(page)).toEqual(['alpha', 'beta'])
    await expect.poll(() => forms(page)).toEqual(['alpha:icon', 'beta:icon', 'gamma:full'])
    // An icon is still the same capsule: its id tag, its name and the 40 px box style.css draws for it.
    await expect.poll(() => page.evaluate(() => window.capsuleBoxes().find(box => box.id === 'alpha')?.box.width)).toBe(40)
    expect(await page.locator('[data-capsule-id="alpha"]').getAttribute('aria-label')).toBe('Alpha')
    expect(await page.locator('[data-capsule-id="alpha"] [role="img"]').getAttribute('aria-label')).toBe('Alpha')
    expect(await page.locator('[role="alert"]').allTextContents(), 'no capsule shows an error').toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

test('the decision for a width is stable: widening and narrowing again gives the same row, with no reload', async () => {
  const { page, errors } = await open(1440)
  try {
    await expect.poll(() => forms(page)).toEqual(['alpha:full', 'beta:full', 'gamma:full'])
    await page.evaluate(() => { window.__kept = 'open' })
    const space = await room(page)
    expect(space.host, 'three full children fit in the wide table').toBeGreaterThanOrEqual(space.three)
    await narrow(page, true)
    await expect.poll(() => icons(page)).toEqual(['alpha', 'beta'])
    await narrow(page, false)
    await expect.poll(() => forms(page)).toEqual(['alpha:full', 'beta:full', 'gamma:full'])
    await narrow(page, true)
    await expect.poll(() => forms(page)).toEqual(['alpha:icon', 'beta:icon', 'gamma:full'])
    expect(await page.evaluate(() => window.__kept), 'the page did not reload').toBe('open')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)
