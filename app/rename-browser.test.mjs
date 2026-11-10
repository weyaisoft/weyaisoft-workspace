// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 ARC-0015 IMP-0018 TST-0016
// @vitest-environment node
// Ticket 2104 spec: keyboard Rename on a real header tab, live tab/Move labels, reload and Reset at both widths.
// Expected red: the app and fixture load, but Rename still has aria-disabled=true. No production code is replaced.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { NAME, TAB, OTHER_TAB, renameFixture, renameTransport } from './src/fixtures/rename'
import { schemaDigests } from './src/schema-digest'
import { PROFILE, STORE } from './src/fixtures/store'

const outDir = join(tmpdir(), `capsuleer-rename-${process.pid}`)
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

for (const width of [1440, 375]) test(`D5 at ${width}px: keyboard Rename updates tab and Move labels, persists and resets`, async () => {
  const image = renameFixture(), height = width === 375 ? 812 : 900
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source = { image, values: [] }, fake = renameTransport(source)
  const page = await browser.newPage({ viewport: { width, height } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetcher(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  const tab = page.locator(`[data-capsule-id="${TAB}"]`)
  const isFocused = locator => locator.evaluate(element => document.activeElement === element)
  // Ticket 2653: a key that opens a menu or submenu is followed by the next key only once that menu is drawn and its
  // first item has focus, and each focus check after a key polls rather than reading once.
  const opened = async level => {
    await expect.poll(() => page.getByRole('menu').count()).toBe(level)
    await expect.poll(() => isFocused(page.getByRole('menu').nth(level - 1).getByRole('menuitem').first())).toBe(true)
  }
  const openRename = async () => {
    await tab.focus(); await page.keyboard.press('Shift+F10'); await opened(1); await page.keyboard.press('Home')
    const item = page.getByRole('menuitem', { name: /^Rename\b/ })
    await expect.poll(() => isFocused(item)).toBe(true)
    expect(await item.getAttribute('aria-disabled'), 'personal text.name with a store enables Rename').not.toBe('true')
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Rename', exact: true })
    await panel.waitFor()
    expect(await panel.evaluate(element => element.matches(':modal'))).toBe(true)
    await expect.poll(() => isFocused(panel.getByRole('textbox', { name: 'Name', exact: true }))).toBe(true)
    return panel
  }
  const tabTo = async button => {
    for (let n = 0; n < 5; n++) {
      if (await isFocused(button)) return
      await page.keyboard.press('Tab')
    }
    await expect.poll(() => isFocused(button), 'the action is reachable by Tab').toBe(true)
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await tab.waitFor()
    expect(await tab.getAttribute('aria-label')).toBe('Home')
    let panel = await openRename()
    const box = await panel.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(height + 1)
    // Tab stays inside the modal; an unsaved draft is discarded by Escape.
    for (let n = 0; n < 6; n++) {
      await page.keyboard.press('Tab')
      await expect.poll(() => panel.evaluate(element => element.contains(document.activeElement))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect.poll(() => isFocused(tab)).toBe(true)
    panel = await openRename()
    await page.keyboard.type('Discard this')
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => isFocused(tab)).toBe(true); expect(fake.changeSets()).toEqual([])
    panel = await openRename()
    const field = panel.getByRole('textbox', { name: 'Name', exact: true })
    expect(await field.inputValue()).toBe('Home')
    await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('  My header page  ')
    await tabTo(panel.getByRole('button', { name: 'Save', exact: true })); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    await expect.poll(() => tab.getAttribute('aria-label')).toBe('My header page')
    // The heading's title, less goal 21's state word: this page has no live connection, so its capsules read Stale.
    expect(await tab.locator(':scope > .capsule-heading').evaluate(heading => {
      const title = heading.cloneNode(true); title.querySelectorAll('[data-state-word]').forEach(word => word.remove()); return title.textContent
    })).toBe('My header page')
    const change = fake.changeSets()[0]
    expect(change.set).toEqual([{ replaces_revision: null, value: { schema: 'capsuleer/setting-value@1', capsule: TAB,
      setting: NAME, scope: 'personal', person: PROFILE, value: 'My header page', revision: 1,
      changed_ms: expect.any(Number), changed_by: PROFILE } }])
    expect(change.reset ?? []).toEqual([])
    // Rename the header tab, then inspect its title as a Swap with partner from the navigation tab.
    // Ticket 2529: the docked tab's menu ends with Pop out, just after Move and (ticket 2580) the Layouts that follows it.
    await page.locator(`[data-capsule-id="${OTHER_TAB}"]`).focus(); await page.keyboard.press('Shift+F10'); await opened(1)
    // Ticket 2653: the save's live image keeps the machines on screen until its own have started (src/bar-runtime.ts), so
    // Pop out is offered at once and End right after the save reaches it.
    await page.keyboard.press('End')
    await expect.poll(() => isFocused(page.getByRole('menuitem', { name: /^Pop out$/ }))).toBe(true)
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => isFocused(page.getByRole('menuitem', { name: /^Layouts$/ }))).toBe(true)
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => isFocused(page.getByRole('menuitem', { name: /^Move\b/ }))).toBe(true)
    await page.keyboard.press('Enter'); await opened(2); await page.keyboard.press('End')
    await expect.poll(() => isFocused(page.getByRole('menuitem', { name: /^Swap with\b/ }))).toBe(true)
    await page.keyboard.press('Enter'); await opened(3)
    expect(await page.getByRole('menu').last().getByRole('menuitem').allTextContents()).toEqual(expect.arrayContaining([
      expect.stringMatching(/^My header page \(/) ]))
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    expect(fake.changeSets()).toHaveLength(1)
    await page.reload(); await tab.waitFor()
    expect(await tab.getAttribute('aria-label')).toBe('My header page')
    panel = await openRename()
    expect(await panel.getByRole('textbox').inputValue()).toBe('My header page')
    await tabTo(panel.getByRole('button', { name: 'Reset', exact: true })); await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1]).toMatchObject({ set: [], reset: [
      { capsule: TAB, setting: NAME, scope: 'personal', person: PROFILE, revision: 1 } ] })
    await expect.poll(() => tab.getAttribute('aria-label')).toBe('Home')
    await page.reload(); await tab.waitFor()
    expect(await tab.getAttribute('aria-label')).toBe('Home'); expect(fake.changeSets()).toHaveLength(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.getByRole('alert').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// Ticket 2141 D4: keep CAS's paragraph intact, but name it briefly when another capsule lists it.
// Expected red: Swap with draws the complete paragraph and the brand is named "About this app".
// No per-test timeout: inherit the browser project's patience (ticket 2003 owns that setting).
for (const width of [1440, 375]) test(`2141 D4 at ${width}px: navigation Swap with uses a short Home label and brand label includes its text`, async () => {
  const image = renameFixture(), height = width === 375 ? 812 : 900
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const fake = renameTransport({ image, values: [] })
  const page = await browser.newPage({ viewport: { width, height } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/v1/database/**/call/*`, async route => {
    const request = route.request(), response = await fake.fetcher(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    const navigationTab = page.locator(`[data-capsule-id="${OTHER_TAB}"]`)
    await navigationTab.waitFor()
    const brand = page.locator('[data-part="bar_head"][data-part-of="cas.header"]').getByRole('button').filter({ hasText: /^Capsuleer$/ })
    const visibleBrand = (await brand.innerText()).trim()
    expect(visibleBrand).toBe('Capsuleer')
    // Soft assertions inventory both faults in one workflow; each still fails the acceptance test.
    expect.soft(await page.getByRole('button', { name: `About ${visibleBrand}`, exact: true }).count()).toBe(1)
    await navigationTab.focus(); await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Move', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Swap with', exact: true }).click()
    const partners = page.getByRole('menu').last()
    const home = partners.getByRole('menuitem').filter({ hasText: /^Home is the starting point/ })
    expect(await home.count(), 'the actual Home text capsule is an eligible partner').toBe(1)
    const label = 'Home is the starting point for your… (Home: Main)'
    expect.soft((await home.innerText()).trim()).toBe(label)
    expect.soft(await partners.getByRole('menuitem', { name: label, exact: true }).count()).toBe(1)
    expect(await page.locator('[data-capsule-id="cas.pages.home.text"]').innerText())
      .toContain('Home is the starting point for your workspace. Use the header tabs or navigation to find Settings and Help.')
    expect(fake.changeSets()).toEqual([])
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
})
