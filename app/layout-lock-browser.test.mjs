// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// #2248 spec. Real CAS and real store client, fake HTTP/live transport only.
// Expected red: CAS has no field bound to cas.app/layout.locked.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore, stored } from './src/fixtures/store'

const ROOT = 'cas.app', LOCK = 'layout.locked', PERSON = 'ann', PAGE = 'cas.pages.settings'
const outDir = join(tmpdir(), `capsuleer-layout-lock-${process.pid}`)
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let cas, browser, server, origin
const lockFields = image => Object.values(image.capsules).filter(c => c.renderer === 'setting_field' &&
  c.family?.binding?.kind === 'setting' && c.family.binding.key === `${ROOT}/${LOCK}`)
beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir, emptyOutDir: true }, plugins: [{ name: 'layout-lock-test-transport', enforce: 'pre',
      transform(code, id) {
        if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/module_bindings/index.ts'))
          return code + `\nimport { DbConnection as Fake, live } from ${JSON.stringify(liveFixture)};
            DbConnection.builder = Fake.builder; live.tables = tables; window.__lockLive = live;\n`
      } }] })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
    build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
})
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

test('D3: CAS source, emitted CAS image and regenerated manual contain the app lock field', async () => {
  const fields = lockFields(cas)
  expect(fields).toHaveLength(1)
  const field = fields[0], id = field.declaration.id
  expect(field.home).toMatchObject({ capsule: PAGE, host: 'main' })
  const documents = await Promise.all((await readdir('../packages/cas/frame')).filter(n => n.endsWith('.json'))
    .map(async name => JSON.parse(await readFile(`../packages/cas/frame/${name}`, 'utf8'))))
  expect(documents.filter(c => c.id === id && c.family?.binding?.key === `${ROOT}/${LOCK}`)).toHaveLength(1)
  const words = JSON.parse(await readFile('../packages/cas/frame/text.en-GB.json', 'utf8')).entries
  expect(words[field.text.title_key]).toMatch(/\S/)
  expect(words[field.text.help_key]).toMatch(/\S/)
  const manual = await readFile('../packages/cas/manual.md', 'utf8')
  expect(manual).toContain(id)
})

for (const width of [1440, 375]) test(`D2/D3/D4: CAS personal lock, live updates, cog and restoration at ${width}px`, async () => {
  const fields = lockFields(cas)
  expect(fields, 'one compiled field, not a test-generated field').toHaveLength(1)
  const fieldId = fields[0].declaration.id
  const fake = fakeStore({ image: structuredClone(cas), values: [], at: origin }), errors = []
  const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/v1/database/**`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  const field = () => capsule(fieldId)
  const toggle = () => field().getByRole('switch')
  const grips = () => page.locator('.move-grip, .resize-grip, .bar-grip')
  const notify = async () => {
    await expect.poll(() => page.evaluate(() => window.__lockLive?.connections.some(c => c.isActive))).toBe(true)
    await page.evaluate(revision => window.__lockLive.publish(BigInt(revision), BigInt(revision)), fake.world.revision)
  }
  const moveDisabled = async () => {
    // A header tab has an ordinary Place-in menu even while Settings is selected.
    await capsule('cas.header.home').click({ button: 'right' })
    const move = page.getByRole('menuitem', { name: /^Move/ })
    expect(await move.getAttribute('aria-disabled')).toBe('true')
    expect(await move.textContent()).toContain('The layout is locked')
    // Deliver a click to the disabled item to check its refusal; Playwright's
    // ordinary click waits for aria-disabled to become false.
    await move.click({ force: true })
    expect(await page.getByRole('menu').count()).toBe(1)
    await page.keyboard.press('Escape')
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${PAGE}`)
    await toggle().waitFor()
    expect(await toggle().isEnabled()).toBe(true)
    expect(await toggle().isChecked()).toBe(false)
    const count = await grips().count()
    expect(count, 'unlocked CAS has real handles').toBeGreaterThan(0)
    await toggle().click()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({ replaces_revision: null,
      value: expect.objectContaining({ capsule: ROOT, setting: LOCK, scope: 'personal', person: PERSON, value: true }) })])
    await expect.poll(() => grips().count()).toBe(0)
    await moveDisabled()
    if (width === 1440) await page.screenshot({ path: join(outDir, 'cas-locked-1440.png'), fullPage: true })
    // Settings remains usable while locked, and the app's cog lists this same compiled field.
    await capsule(ROOT).focus()
    await page.keyboard.press('Shift+F10')
    const settings = page.getByRole('menuitem', { name: /^Settings/ })
    expect(await settings.getAttribute('aria-disabled')).not.toBe('true')
    await settings.click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    expect(await dialog.locator(`[data-capsule-id="${fieldId}"]`).count()).toBe(1)
    await page.keyboard.press('Escape')
    await toggle().click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1].set).toEqual([expect.objectContaining({ replaces_revision: 1,
      value: expect.objectContaining({ capsule: ROOT, setting: LOCK, scope: 'personal', person: PERSON, value: false }) })])
    await expect.poll(() => grips().count()).toBe(count)
    if (width === 1440) await page.screenshot({ path: join(outDir, 'cas-unlocked-1440.png'), fullPage: true })
    // Another writer turns it on and off: no reload, no new writes from this page.
    for (const [value, revision] of [[true, 3], [false, 4]]) {
      fake.writeValue(stored(ROOT, LOCK, 'personal', value, { person: PERSON, changed_by: PERSON, revision }))
      await notify()
      await expect.poll(() => toggle().isChecked()).toBe(value)
      await expect.poll(() => grips().count()).toBe(value ? 0 : count)
      if (value) await moveDisabled()
    }
    expect(fake.changeSets()).toHaveLength(2)
    await page.reload()
    await expect.poll(() => toggle().isChecked()).toBe(false)
    await expect.poll(() => grips().count()).toBe(count)
    expect(errors).toEqual([])
  } finally { await context.close() }
})
