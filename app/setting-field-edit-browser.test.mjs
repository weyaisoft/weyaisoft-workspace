// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// @vitest-environment node
// trace: REQ-0032 TST-0016
// #1972 D5/D6. The built CAS edits through the real store client, reloads and receives a revision in another window.
// Only the HTTP store and generated live connection are replaced. Expected red: the control is disabled.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

// Issue #659: CAS's navigation bar is the shell's side bar, whose thickness the Settings page's field sets.
const NAV = 'cas.sidebar', SETTING = 'layout.thickness', PAGE = 'cas.pages.settings', PERSON = 'ann'
const outDir = tempFolder('setting-edit')
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
// Diagnostics must survive a renderer that no longer answers CDP. This is a bound on collecting evidence,
// not more startup patience: the action/navigation limit remains the shared 120 s.
const DIAGNOSTIC_TIMEOUT = 2000
async function diagnostic(read) {
  let timer
  try {
    return await Promise.race([Promise.resolve().then(read), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Renderer diagnostic did not answer in ${DIAGNOSTIC_TIMEOUT} ms`)), DIAGNOSTIC_TIMEOUT)
    })])
  } finally { clearTimeout(timer) }
}
async function startupFailure(p, prefix, journal, error) {
  journal.error = String(error)
  // Console and request events arrive outside the page. Save them before content() or evaluate() can stall.
  await writeFile(`${prefix}.json`, JSON.stringify(journal, null, 2))
  const [html, state] = await Promise.allSettled([
    diagnostic(() => p.content()),
    diagnostic(() => p.evaluate(() => ({ visibility: document.visibilityState, ready: document.readyState,
      rootChildren: document.getElementById('root')?.childElementCount, text: document.body.innerText }))),
  ])
  if (html.status === 'fulfilled') await writeFile(`${prefix}.html`, html.value)
  else journal.domError = String(html.reason)
  if (state.status === 'fulfilled') journal.state = state.value
  else journal.stateError = String(state.reason)
  await writeFile(`${prefix}.json`, JSON.stringify(journal, null, 2))
}
function startupJournal(p, width, windowName, errors) {
  const started = performance.now(), requests = new Map()
  const journal = { window: windowName, width, started: new Date().toISOString(), messages: [], requests: [] }
  const elapsed = () => Math.round(performance.now() - started)
  p.on('pageerror', error => { errors.push(error.message); journal.messages.push({ at: elapsed(), pageerror: error.message }) })
  p.on('console', message => journal.messages.push({ at: elapsed(), type: message.type(), text: message.text() }))
  // Include the document, JS (including index-*.js), wasm, cas-image JSON and every store call. Record
  // only request metadata; the fake store's data is not needed to diagnose asset loading or a blocked main thread.
  p.on('request', request => {
    const entry = { url: request.url(), method: request.method(), type: request.resourceType(), start: elapsed() }
    requests.set(request, entry); journal.requests.push(entry)
  })
  p.on('response', response => {
    const entry = requests.get(response.request())
    if (entry) Object.assign(entry, { response: elapsed(), status: response.status() })
  })
  p.on('requestfinished', request => {
    const entry = requests.get(request)
    if (entry) entry.finish = elapsed()
  })
  p.on('requestfailed', request => {
    const entry = requests.get(request)
    if (entry) Object.assign(entry, { finish: elapsed(), failure: request.failure()?.errorText })
  })
  return journal
}
let browser, server, origin, cas
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'ticket-1972-live-transport', enforce: 'pre', transform(code, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (path.endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(liveFixture)};\nimport { live } from ${JSON.stringify(liveFixture)}; window.__settingsLive = live;\n`
    } }] })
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

test('D1 startup evidence is saved before querying an unresponsive renderer', async () => {
  const prefix = join(outDir, 'unresponsive-renderer-probe')
  const journal = { window: 'editor', messages: ['console before hang'], requests: [
    { url: '/assets/index-probe.js', start: 1, finish: 4 }, { url: '/assets/runtime.wasm', start: 5 },
  ] }
  let savedBeforeEvaluate
  const stalled = { content: async () => '<div id="root"></div>', evaluate: async () => {
    savedBeforeEvaluate = JSON.parse(await readFile(`${prefix}.json`, 'utf8'))
    return new Promise(() => {})
  } }
  await startupFailure(stalled, prefix, journal, new Error('startup probe'))
  expect(savedBeforeEvaluate).toMatchObject({ window: 'editor', messages: journal.messages, requests: journal.requests })
  const saved = JSON.parse(await readFile(`${prefix}.json`, 'utf8'))
  expect(saved.stateError).toContain('Renderer diagnostic did not answer')
  expect(await readFile(`${prefix}.html`, 'utf8')).toBe('<div id="root"></div>')
})

for (const width of [1440, 375]) test(`D5/D6 save, live second window, reload and reset navigation thickness at ${width}px`, async () => {
  const contexts = []
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  // Match the real field by its binding rather than requiring a particular capsule id.
  const fields = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' &&
    c.family?.binding?.key === `${NAV}/${SETTING}`)
  expect(fields).toHaveLength(1)
  const fieldId = fields[0].declaration.id
  const serve = async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    if (response.ok && request.url().endsWith('/apply_change_set')) {
      const change = JSON.parse(JSON.parse(request.postData()).args[0].change_set)
      for (const reset of change.reset ?? []) source.values = source.values.filter(doc => !(doc.capsule === reset.capsule &&
        doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  }
  const url = `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${PAGE}`
  const field = p => p.locator(`[data-capsule-id="${fieldId}"]`)
  const control = p => field(p).getByRole('spinbutton', { name: 'Thickness' })
  const nav = p => p.locator(`[data-capsule-id="${NAV}"]`)
  const notify = async p => {
    await p.bringToFront()
    await expect.poll(() => p.evaluate(() => window.__settingsLive?.connections.some(c => c.isActive))).toBe(true)
    await p.evaluate(revision => window.__settingsLive.publish(BigInt(revision), BigInt(revision)), fake.world.revision)
  }
  try {
    const pages = []
    // Model two independent windows and finish each first render before opening the next. Foreground startup
    // explicitly instead of depending on Chrome's choice after creating two tabs before either navigates.
    for (const windowName of ['editor', 'observer']) {
      const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 } })
      contexts.push(context)
      await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
      await context.route(`${origin}/api/*`, serve)
      const p = await context.newPage(), journal = startupJournal(p, width, windowName, errors)
      pages.push(p)
      const prefix = join(outDir, `startup-${width}-${windowName}`)
      try {
        await p.bringToFront()
        await p.goto(url)
        await control(p).waitFor()
        await writeFile(`${prefix}.json`, JSON.stringify({ ...journal, ready: true }, null, 2))
      } catch (error) {
        await startupFailure(p, prefix, journal, error)
        throw new Error(`${windowName} startup failed; DOM and console: ${prefix}.{html,json}`, { cause: error })
      }
    }
    const [page, second] = pages
    await page.bringToFront()
    const original = await control(page).inputValue()
    expect(await control(page).isEnabled(), 'a personal setting is editable with a store').toBe(true)
    // Round 3 (review finding task-2012-finding-1): edit the way a person does, with the mouse and the keyboard. The
    // control is a focus stop of its own, so a click leaves the keyboard in the editor; keys.ts used to hand focus
    // straight back to the field's capsule, and typing then went nowhere (fill() hid that by setting the value).
    await control(page).click()
    expect(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'a click leaves focus in the editor').toBe('number')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('320')
    expect(await control(page).inputValue()).toBe('320')
    await page.keyboard.press('Enter')
    await control(page).blur()
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toHaveLength(1)
    expect(fake.changeSets()[0].set[0]).toMatchObject({ replaces_revision: null,
      value: { capsule: NAV, setting: SETTING, scope: 'personal', person: PERSON, value: 320 } })
    await notify(second)
    await expect.poll(() => control(second).inputValue()).toBe('320')
    await page.bringToFront()
    await expect.poll(() => field(page).locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    // At 375px the phone rule fits the top bar to its contents. Check the saved side-bar thickness at desktop
    // width, then return to the requested width for Reset; do not replace the established mobile fitting rule.
    if (width === 375) await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(320)
    await page.reload()
    await expect.poll(() => control(page).inputValue()).toBe('320')
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(320)
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    // Tab from the field's capsule reaches the editor, and the next Tab reaches Reset: both are keyboard stops of
    // their own, so the field's capsule no longer swallows the keyboard.
    await field(page).focus()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'Tab reaches the editor').toBe('number')
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.className), 'Tab reaches Reset').toContain('reset-link')
    const reset = field(page).getByRole('button', { name: /^Reset$/ }) // exactly Reset: 2029 adds Reset all beside it
    expect(await reset.isEnabled()).toBe(true)
    await reset.click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1]).toMatchObject({ set: [], put: [], delete: [], state: [], text: {}, reset: [
      { capsule: NAV, setting: SETTING, scope: 'personal', person: PERSON, revision: 1 },
    ] })
    await expect.poll(() => control(page).inputValue()).toBe(original)
    await notify(second)
    await expect.poll(() => control(second).inputValue()).toBe(original)
    await page.bringToFront()
    expect(await reset.isDisabled()).toBe(true)
    if (width === 375) await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await nav(page).boundingBox()).width)).toBe(Number(original))
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    await field(page).scrollIntoViewIfNeeded()
    const box = await field(page).boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(-1); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(errors).toEqual([])
    await page.screenshot({ path: join(outDir, `settings-edit-${width}.png`), fullPage: true })
  } finally { await Promise.all(contexts.map(context => context.close())) }
})

// Ticket 2224 spec. Expected red: Settings is disabled, so no dialog can be opened yet.
// The built app, compiled CAS fields, editor, store client and modal focus behaviour are all real.
async function cogWindow(width, changeImage = () => {}) {
  const height = width === 320 ? 568 : width === 375 ? 812 : 900
  const source = { image: structuredClone(cas), values: [], at: origin }
  changeImage(source.image)
  const fake = fakeStore(source), page = await browser.newPage({ viewport: { width, height } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.bringToFront()
    await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await page.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
        headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
    })
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
    await page.locator(`[data-capsule-id="${NAV}"]`).waitFor()
    return { page, source, fake, errors, height }
  } catch (error) { await page.close(); throw error }
}
async function cogItem(page, target = NAV) {
  // Without scrolling: the test copy's header sits above the sticky side bar, and a plain focus scrolls to the bar's place.
  await page.locator(`[data-capsule-id="${target}"]`).evaluate(element => element.focus({ preventScroll: true }))
  await page.keyboard.press('Shift+F10')
  const item = page.getByRole('menu').first().getByRole('menuitem', { name: /^Settings\b/ })
  await item.waitFor()
  return item
}
async function openCog(page) {
  const item = await cogItem(page)
  expect(await item.getAttribute('aria-disabled'), 'a compiled navigation field enables Settings').not.toBe('true')
  await item.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  return dialog
}
const frameBoxes = page => page.evaluate(() => ['cas.app', 'cas.header', 'cas.sidebar', 'cas.bar.right'].map(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return { id }
  const { x, y, width, height } = element.getBoundingClientRect()
  return { id, x, y, width, height, state: element.getAttribute('data-state') }
}))

for (const width of [1440, 375]) test(`2224 D1 D2 CAS navigation cog saves thickness and the Settings page shares it at ${width}px`, async () => {
  const { page, source, fake, errors } = await cogWindow(width)
  try {
    const id = Object.values(source.image.capsules).find(c => c.renderer === 'setting_field' &&
      c.family?.binding?.key === `${NAV}/${SETTING}`).declaration.id
    const before = await frameBoxes(page), dialog = await openCog(page)
    expect(await frameBoxes(page), 'opening the cog does not rearrange the frame or bars').toEqual(before)
    expect(await dialog.getByRole('heading', { name: /Side bar/ }).count()).toBeGreaterThan(0)
    const field = dialog.locator(`[data-capsule-id="${id}"]`), control = field.getByRole('spinbutton', { name: 'Thickness' })
    expect(await field.getAttribute('data-renderer')).toBe('setting_field')
    expect(await control.isEnabled()).toBe(true)
    // Keep ticket evidence in the checkout; a hosted command's temporary directory disappears when it exits.
    const evidence = fileURLToPath(new URL('../temp/ticket-2224/', import.meta.url))
    await mkdir(evidence, { recursive: true })
    const screenshot = join(evidence, `settings-dialog-${width}.png`)
    await page.screenshot({ path: screenshot, fullPage: true })
    console.info(`2224 open dialog screenshot: ${screenshot}`)
    await control.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('320')
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toHaveLength(1)
    expect(fake.changeSets()[0].set[0]).toMatchObject({ replaces_revision: null,
      value: { capsule: NAV, setting: SETTING, scope: 'personal', person: PERSON, value: 320 } })
    await expect.poll(() => field.locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    // As ticket 1972's browser acceptance does: the phone bar fits contents; its saved side-bar width is drawn
    // after returning to desktop. Changing this established phone rule is outside the cog ticket.
    if (width === 375) await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await page.locator(`[data-capsule-id="${NAV}"]`).boundingBox()).width)).toBe(320)
    await page.getByRole('dialog').getByRole('button', { name: /^Close$/ }).click()
    if (width === 375) await page.setViewportSize({ width, height: 812 })
    // Navigate without reloading: page fields must read the same locally accepted value.
    // CAS tabs bind their page as a record; do not depend on a package-specific tab id.
    const settingsTab = Object.values(source.image.capsules).find(c => c.renderer === 'tab' &&
      c.family?.binding?.kind === 'record' && c.family.binding.key === PAGE && c.home?.capsule === 'cas.header')
    const settingsId = settingsTab?.declaration.id
    expect(settingsId, 'CAS has a Settings tab').toBeDefined()
    await page.locator(`[data-capsule-id="${settingsId}"]`).click()
    await expect.poll(() => page.locator(`[data-capsule-id="${id}"]`).getByRole('spinbutton', { name: 'Thickness' }).inputValue()).toBe('320')
    expect(fake.changeSets()).toHaveLength(1)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440, 375]) test(`2224 D3 a CAS capsule without fields explains why Settings is unavailable at ${width}px`, async () => {
  const { page } = await cogWindow(width)
  try {
    const item = await cogItem(page, 'cas.pages.home.text')
    expect(await item.getAttribute('aria-disabled')).toBe('true')
    const said = await item.evaluate(element => [element.textContent ?? '', ...(element.getAttribute('aria-describedby') ?? '')
      .split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '')].join(' '))
    expect(said).toContain('No settings for this capsule')
    expect(said).not.toContain('Not available yet')
    await item.focus(); await page.keyboard.press('Enter')
    expect(await page.getByRole('dialog').count()).toBe(0)
  } finally { await page.close() }
})

for (const width of [1440, 375, 320]) test(`2224 D4 modal fits, scrolls fields, traps focus and restores its owner at ${width}px`, async () => {
  const { page, height, errors } = await cogWindow(width, image => {
    const sample = Object.values(image.capsules).find(c => c.renderer === 'setting_field' && c.family?.binding?.key === `${NAV}/${SETTING}`)
    // Fixture-only copies force scrolling; the shipped CAS and its field set are unchanged.
    for (let i = 0; i < 20; i++) {
      const field = structuredClone(sample), id = `spec.cog.field${i}`
      field.declaration.id = id; setFixed(field, 'placement.order', i); image.capsules[id] = field
    }
  })
  try {
    const before = await frameBoxes(page), dialog = await openCog(page), close = dialog.getByRole('button', { name: /^Close$/ })
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(box.y + box.height).toBeLessThanOrEqual(height + 1)
    const focusInside = () => dialog.evaluate(element => element.contains(document.activeElement))
    expect(await focusInside()).toBe(true)
    const stops = await dialog.locator('input,select,button,a[href],[tabindex="0"]').count()
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < stops + 2; i++) {
      await page.keyboard.press(key); expect(await focusInside()).toBe(true)
    }
    const fields = dialog.locator('[data-renderer="setting_field"]')
    expect(await fields.count()).toBe(21)
    await fields.last().scrollIntoViewIfNeeded()
    expect(await dialog.evaluate(element => [element, ...element.querySelectorAll('*')].some(e =>
      e.scrollHeight > e.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY)))).toBe(true)
    const closeBox = await close.boundingBox()
    expect(closeBox.y).toBeGreaterThanOrEqual(0); expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(height + 1)
    expect(await close.evaluate(button => {
      const box = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })).toBe(true)
    expect(await frameBoxes(page)).toEqual(before)
    await page.keyboard.press('Escape')
    expect(await page.getByRole('dialog').count()).toBe(0)
    expect(await page.locator(`[data-capsule-id="${NAV}"]`).evaluate(e => e === document.activeElement)).toBe(true)
    await (await openCog(page)).getByRole('button', { name: /^Close$/ }).click()
    expect(await page.getByRole('dialog').count()).toBe(0)
    expect(await page.locator(`[data-capsule-id="${NAV}"]`).evaluate(e => e === document.activeElement)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
