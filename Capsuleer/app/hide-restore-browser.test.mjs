// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// trace: TST-0013
// trace: REQ-0029 IMP-0015
// @vitest-environment node
// Ticket 2745: hide a capsule and bring it back from the Map, in the real browser with the real CAS image against the
// store's fake (src/fixtures/store.ts), at 1440 px. The floating note's menu Hide saves its placement.shown =
// false and it leaves the shell, with focus on its host; the Map marks its row Hidden; the keyboard reaches the row's
// Restore, which saves true, and the note is back where it was.
// Ticket 2755: the Gallery's Protected capsule, the Map's tree and both Map tabs offer Hide disabled with Protected, and
// choosing it keeps them; the note's Hide still works.
// Ticket 2788: Hide asks first. By keyboard at 1440 px the question fits, keeps focus inside, Escape keeps the
// note, Enter hides it, and "Don't ask again" saves lifecycle.ask_before_remove = false beside placement.shown so the next
// Hide goes at once; the Gallery's quiet capsule hides with no question.
// Removable and restorable: the Gallery's Can't be removed capsule offers Hide disabled with its reason; the Can't be
// brought back capsule asks with the final line, hides, and the Map marks it Hidden with the reason and no Restore.
// Runs hidden and transient (goal 2, TST-0013), by keyboard: the Gallery's Keeps running while hidden capsule's count
// badge counts up once a second; hidden from its menu, it goes on counting, and restored from the Map it shows the count reached. The
// Goes for good when closed capsule asks with the final line and hides; the Map has no row for it, a reload doesn't
// bring it back, and resetting the person's Shown value from the command line does.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { fakeStore, PROFILE, STORE } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const NOTE = 'cas.floating', MAP = 'cas.pages.map', TREE = 'cas.pages.map.tree', SHOWN = 'placement.shown'
const outDir = tempFolder('hide-restore')
let cas, server, browser, origin

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 120000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const word = key => cas.text['en-GB'][key].text

// A page at width against a fresh store fake holding the CAS image.
async function open(width) {
  const image = structuredClone(cas)
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  const source = { image, values: [] }, fake = fakeStore(source)
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  // The fake answers the store's calls, not its live socket, so only page errors count (as rename-browser.test.mjs).
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  return { page, source, fake, errors }
}

for (const width of [1440]) test(`at ${width} px the note hidden from its menu is marked Hidden in the Map and Restore brings it back`, async () => {
  const { page, source, fake, errors } = await open(width)
  const note = page.locator(`[data-capsule-id="${NOTE}"]`)
  const focused = () => page.evaluate(() => {
    const element = document.activeElement
    return element?.dataset.mapRow !== undefined ? `row:${element.dataset.mapRow}` : element?.classList.contains('app-map-restore')
      ? `restore:${element.closest('[data-map-row]').dataset.mapRow}` : element?.hasAttribute('data-map-search') ? 'search' : element?.hasAttribute('data-map-layer') ? 'layer' : element?.dataset.mapMode !== undefined ? `mode:${element.dataset.mapMode}`
        : element?.dataset.capsuleId ?? element?.tagName
  })
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
  const box = async () => { const b = await note.boundingBox(); return b && [b.x, b.y, b.width, b.height].map(Math.round) }
  const set = n => fake.changeSets()[n].set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.scope,
    entry.value.value, entry.replaces_revision])
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await note.waitFor()
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await expect.poll(box).not.toBeNull()
    const place = await box()
    const host = await note.evaluate(element => element.parentElement.closest('[data-capsule-id]').dataset.capsuleId)

    // Hide from the note's own menu.
    await note.focus()
    await page.keyboard.press('Shift+F10')
    const hide = page.getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
    await hide.waitFor()
    expect(await hide.getAttribute('aria-disabled')).not.toBe('true')
    await hide.click()
    // The note asks first; its Hide button has focus, so Enter hides it.
    await page.locator('dialog[data-dialog="cas.hide"]').waitFor()
    expect(fake.changeSets()).toHaveLength(0)
    await page.keyboard.press('Enter')
    await expect.poll(() => note.count()).toBe(0)
    expect(fake.changeSets()).toHaveLength(1)
    expect(set(0)).toEqual([[NOTE, SHOWN, 'personal', false, null]])
    await expect.poll(focused).toBe(host)
    expect(await page.getByRole('menu').count()).toBe(0)

    // The Map lists it, marked Hidden, and the keyboard reaches its Restore.
    await page.locator('[data-capsule-id="cas.header.map"]').click()
    await expect.poll(shown).toEqual([MAP])
    const row = page.locator(`[data-map-row="${NOTE}"]`)
    expect(await row.locator('.app-map-hidden').innerText()).toBe(word('cas.map.hidden'))
    // Issue #659: the image hides some capsules of its own (the tabs of Expenses' page, now its own app); every other
    // hidden row is one of those.
    const hiddenRows = await page.locator('[data-map-row]:has(> .app-map-hidden), [data-map-row]:has(.app-map-hidden)').evaluateAll(rows =>
      [...new Set(rows.map(row => row.getAttribute('data-map-row')))])
    const hiddenBefore = Object.keys(cas.capsules).filter(id => cas.capsules[id].settings['placement.shown']?.layers?.own?.value === false)
    expect(hiddenRows).toContain(NOTE)
    expect(hiddenRows.filter(id => id !== NOTE).every(id => hiddenBefore.includes(id)), hiddenRows.join(', ')).toBe(true)
    const restore = row.getByRole('button', { name: word('action.restore.label') })
    expect(await restore.getAttribute('aria-disabled')).toBeNull()
    expect((await restore.boundingBox()).height).toBeGreaterThanOrEqual(24)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    await page.locator(`[data-capsule-id="${TREE}"]`).focus()
    // IMP-0012: the Structure | Canvas switch comes first; then (goal 23) the Layer choice is the stop before the search.
    for (const mode of ['structure', 'canvas']) {
      await page.keyboard.press('Tab')
      expect(await focused()).toBe(`mode:${mode}`)
    }
    await page.keyboard.press('Tab')
    expect(await focused()).toBe('layer')
    await page.keyboard.press('Tab')
    expect(await focused()).toBe('search')
    await page.keyboard.type(NOTE)
    await page.keyboard.press('Tab')
    await expect.poll(focused).toMatch(/^row:/)
    await page.keyboard.press('End')
    await expect.poll(focused).toBe(`row:${NOTE}`)
    await page.keyboard.press('Tab')
    await expect.poll(focused).toBe(`restore:${NOTE}`)
    await page.keyboard.press('Enter')
    await expect.poll(() => row.locator('.app-map-hidden').count()).toBe(0)
    expect(fake.changeSets()).toHaveLength(2)
    expect(set(1)).toEqual([[NOTE, SHOWN, 'personal', true, 1]])
    await expect.poll(focused).toBe(`row:${NOTE}`)
    expect(await page.getByLabel(word('cas.map.search')).inputValue()).toBe(NOTE)
    expect(source.values.map(v => [v.capsule, v.setting, v.value])).toEqual([[NOTE, SHOWN, true]])

    // Back on Home it is drawn again where it was.
    await page.locator('[data-capsule-id="cas.header.home"]').click()
    await expect.poll(shown).toEqual(['cas.pages.home'])
    await note.waitFor()
    await expect.poll(box).toEqual(place)
    expect(await note.getAttribute('data-floating')).toBe('true')
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px the Gallery's Protected capsule, the Map's tree and both Map tabs can't be hidden; the note can`, async () => {
  const { page, fake, errors } = await open(width)
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  const hide = page.getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
  // Opens id's menu from the keyboard and reads its Hide: disabled or not, and the reason it gives.
  const hideOf = async id => {
    await capsule(id).focus()
    await page.keyboard.press('Shift+F10')
    await hide.waitFor()
    return hide.evaluate(item => [item.getAttribute('aria-disabled'), (item.getAttribute('aria-describedby') ?? '').split(/\s+/)
      .filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '').join(' ')])
  }
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
  const kept = async id => {
    expect(await hideOf(id)).toEqual(['true', word('cas.setting.protected')])
    await hide.click({ force: true })
    expect(await capsule(id).count()).toBe(1)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('menu').count()).toBe(0)
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await capsule(NOTE).waitFor()
    await capsule('cas.header.gallery').click()
    await expect.poll(shown).toEqual(['cas.pages.showcase'])
    await kept('cas.pages.showcase.protected')
    await capsule('cas.header.map').click()
    await expect.poll(shown).toEqual([MAP])
    for (const id of [TREE, 'cas.header.map', 'cas.navigation.map']) await kept(id)
    expect(fake.changeSets()).toEqual([])

    // The note's Hide still works.
    await capsule('cas.header.home').click()
    await expect.poll(shown).toEqual(['cas.pages.home'])
    expect(await hideOf(NOTE)).toEqual([null, ''])
    await hide.click()
    await page.locator('dialog[data-dialog="cas.hide"]').waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(NOTE).count()).toBe(0)
    expect(fake.changeSets().map(change => change.set.map(entry => [entry.value.capsule, entry.value.value]))).toEqual([[[NOTE, false]]])
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px Hide asks first, by keyboard; Don't ask again hides at once next time; the quiet capsule never asks`, async () => {
  const { page, fake, errors } = await open(width)
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  const dialog = page.locator('dialog[data-dialog="cas.hide"]')
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
  const focused = () => page.evaluate(() => {
    const element = document.activeElement
    // Inside the question: the control's capsule, or the dialog's own close button.
    return element?.closest('dialog[data-dialog="cas.hide"]') ? `dialog:${element.closest('[data-capsule-id]')?.dataset.capsuleId ?? element.className}`
      : element?.dataset.capsuleId ?? element?.tagName
  })
  const sets = () => fake.changeSets().map(change => change.set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  // Hide from id's menu by keyboard: Shift+F10 opens it, then Hide is focused and pressed with Enter.
  const hideByKeys = async id => {
    await capsule(id).focus()
    await page.keyboard.press('Shift+F10')
    const hide = page.getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
    await hide.waitFor()
    await hide.focus()
    await page.keyboard.press('Enter')
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await capsule(NOTE).waitFor()

    // The question: titled, inside the viewport, focus on Hide, and Tab stays inside it.
    await hideByKeys(NOTE)
    await dialog.waitFor()
    const title = word(cas.capsules[NOTE].text.title_key)
    expect(await dialog.getByRole('heading').innerText()).toBe(word('cas.hide.title').replace('{title}', title))
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(await fits()).toBe(true)
    expect(await focused()).toBe('dialog:cas.hide.hide')
    const seen = new Set()
    for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); seen.add(await focused()) }
    expect([...seen].sort()).toEqual(['dialog:capsule-dialog-close', 'dialog:cas.hide.cancel', 'dialog:cas.hide.dont_ask', 'dialog:cas.hide.hide'])

    // Escape keeps the note and saves nothing; focus goes back to it.
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    expect(fake.changeSets()).toEqual([])
    expect(await capsule(NOTE).count()).toBe(1)
    await expect.poll(focused).toBe(NOTE)

    // Don't ask again, ticked with Space, then Enter: one change set with both values.
    await hideByKeys(NOTE)
    await dialog.waitFor()
    await page.keyboard.press('Shift+Tab')
    expect(await focused()).toBe('dialog:cas.hide.dont_ask')
    await page.keyboard.press('Space')
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(NOTE).count()).toBe(0)
    expect(sets()).toEqual([[[NOTE, 'placement.shown', false], [NOTE, 'lifecycle.ask_before_remove', false]]])

    // Restored from the Map, the note's next Hide goes at once.
    await capsule('cas.header.map').click()
    await expect.poll(shown).toEqual([MAP])
    await page.locator(`[data-map-row="${NOTE}"]`).getByRole('button', { name: word('action.restore.label') }).click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    await capsule('cas.header.home').click()
    await capsule(NOTE).waitFor()
    await hideByKeys(NOTE)
    await expect.poll(() => capsule(NOTE).count()).toBe(0)
    expect(await dialog.count()).toBe(0)
    expect(sets()[2]).toEqual([[NOTE, 'placement.shown', false]])

    // The Gallery's quiet capsule never asks.
    await capsule('cas.header.gallery').click()
    await expect.poll(shown).toEqual(['cas.pages.showcase'])
    await capsule('cas.pages.showcase.quiet').waitFor()
    await hideByKeys('cas.pages.showcase.quiet')
    await expect.poll(() => capsule('cas.pages.showcase.quiet').count()).toBe(0)
    expect(await dialog.count()).toBe(0)
    expect(sets()[3]).toEqual([['cas.pages.showcase.quiet', 'placement.shown', false]])
    expect(await fits()).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px by keyboard the Can't be removed capsule's Hide is disabled; the Hides for good capsule asks with the final line, hides and has no Restore`, async () => {
  const { page, fake, errors } = await open(width)
  const UNREMOVABLE = 'cas.pages.showcase.unremovable', FINAL = 'cas.pages.showcase.final'
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  const dialog = page.locator('dialog[data-dialog="cas.hide"]')
  const hide = page.getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  const menuOf = async id => {
    await capsule(id).focus()
    await page.keyboard.press('Shift+F10')
    await hide.waitFor()
    await hide.focus()
    return hide.evaluate(item => [item.getAttribute('aria-disabled'), (item.getAttribute('aria-describedby') ?? '').split(/\s+/)
      .filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '').join(' ')])
  }
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
    await capsule(NOTE).waitFor()
    await capsule('cas.header.gallery').click()
    await expect.poll(shown).toEqual(['cas.pages.showcase'])

    // Can't be removed: Hide is disabled with its reason, and Enter on it keeps the capsule.
    await capsule(UNREMOVABLE).waitFor()
    expect(await menuOf(UNREMOVABLE)).toEqual(['true', word('cas.setting.not_removable')])
    await page.keyboard.press('Enter')
    expect(await dialog.count()).toBe(0)
    expect(await capsule(UNREMOVABLE).count()).toBe(1)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('menu').count()).toBe(0)
    expect(fake.changeSets()).toEqual([])

    // Hides for good: Hide asks, says it can't come back, and Enter hides it.
    expect(await menuOf(FINAL)).toEqual([null, ''])
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    const line = await dialog.evaluate(element => document.getElementById(element.getAttribute('aria-describedby'))?.textContent)
    expect(line).toBe(word('cas.hide.final'))
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(await fits()).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(FINAL).count()).toBe(0)
    expect(fake.changeSets().map(change => change.set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value])))
      .toEqual([[[FINAL, SHOWN, false]]])

    // The Map marks it Hidden, says why, and offers no Restore.
    await capsule('cas.header.map').click()
    await expect.poll(shown).toEqual([MAP])
    const row = page.locator(`[data-map-row="${FINAL}"]`)
    expect(await row.locator('.app-map-hidden').innerText()).toBe(word('cas.map.hidden'))
    expect(await row.locator('.app-map-reason').innerText()).toBe(word('cas.map.final'))
    expect(await row.getByRole('button', { name: word('action.restore.label') }).count()).toBe(0)
    expect(await fits()).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px by keyboard the running capsule counts on while hidden; the transient capsule goes for good until its value is reset`, async () => {
  const { page, fake, errors } = await open(width)
  const RUNNING = 'cas.pages.showcase.running', GONE = 'cas.pages.showcase.transient', LINE = 'cas.bar.bottom.command'
  const capsule = id => page.locator(`[data-capsule-id="${id}"]`)
  const dialog = page.locator('dialog[data-dialog="cas.hide"]')
  const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
  const sets = () => fake.changeSets().map(change => change.set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
  // The running capsule's count, read from its count badge.
  const count = async () => Number(await capsule(RUNNING).locator('[data-part="count_badge"]').innerText())
  const tab = async id => { await capsule(id).focus(); await page.keyboard.press('Enter') }
  const hideByKeys = async id => {
    await capsule(id).focus()
    await page.keyboard.press('Shift+F10')
    const hide = page.getByRole('menuitem', { name: new RegExp(`^${word('action.hide.label')}`) })
    await hide.waitFor()
    await hide.focus()
    await page.keyboard.press('Enter')
  }
  const toGallery = async () => { await tab('cas.header.gallery'); await expect.poll(shown).toEqual(['cas.pages.showcase']) }
  const toMap = async () => { await tab('cas.header.map'); await expect.poll(shown).toEqual([MAP]) }
  // Types text into the Map's search, Tabbing past the Layer choice; with a row to reach, Tab enters the rows it keeps and the arrows move to that row.
  const row = () => page.evaluate(() => document.activeElement?.dataset.mapRow)
  const search = async (text, target) => {
    await capsule(TREE).focus()
    // Past the Structure | Canvas switch (IMP-0012) and the Layer choice (goal 23) to the search.
    for (let n = 0; n < 4; n++) await page.keyboard.press('Tab')
    await page.keyboard.type(text)
    if (!target) return
    await page.keyboard.press('Tab')
    for (let n = 0; n < 20 && await row() !== target; n++) await page.keyboard.press('ArrowDown')
  }
  const start = `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`
  try {
    await page.goto(start)
    await capsule(NOTE).waitFor()
    await toGallery()

    // It counts on screen, a second at a time.
    await capsule(RUNNING).waitFor()
    expect(await capsule(RUNNING).getAttribute('data-form')).toBe('compact')
    await expect.poll(count).toBeGreaterThanOrEqual(1)
    // Hidden from its menu, it asks, then goes.
    await hideByKeys(RUNNING)
    await dialog.waitFor()
    const before = await count()
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(RUNNING).count()).toBe(0)
    expect(sets()).toEqual([[[RUNNING, SHOWN, false]]])
    // Three seconds hidden, then restored from the Map by keyboard: the count has gone on by at least three.
    await page.waitForTimeout(3000)
    await toMap()
    await search(RUNNING, RUNNING)
    expect(await row()).toBe(RUNNING)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(2)
    await toGallery()
    await capsule(RUNNING).waitFor()
    expect(await count()).toBeGreaterThanOrEqual(before + 3)

    // The transient capsule asks with the final line, then goes.
    await capsule(GONE).waitFor()
    await hideByKeys(GONE)
    await dialog.waitFor()
    expect(await dialog.evaluate(element => document.getElementById(element.getAttribute('aria-describedby'))?.textContent))
      .toBe(word('cas.hide.final'))
    expect(await fits()).toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(GONE).count()).toBe(0)
    expect(sets()[2]).toEqual([[GONE, SHOWN, false]])
    // The Map has no row for it, or its content: searching its id finds nothing.
    await toMap()
    await search(GONE)
    expect(await page.locator(`[data-map-row^="${GONE}"]`).count()).toBe(0)
    expect(await page.getByText(word('cas.map.none')).count()).toBe(1)
    expect(await fits()).toBe(true)

    // A reload keeps it gone. The address keeps the page last opened, so it opens again from its start address, on Home.
    await page.goto(start)
    await capsule(NOTE).waitFor()
    await toGallery()
    await capsule(RUNNING).waitFor()
    expect(await capsule(GONE).count()).toBe(0)

    // Resetting the person's Shown value from the command line brings it back.
    // Tab to the command line's field, as a person would: Enter on the closed bottom bar opens it on the way.
    const focus = () => page.evaluate(() => `${document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId}:${document.activeElement?.tagName}`)
    for (let n = 0; n < 300 && await focus() !== `${LINE}:INPUT`; n++) {
      await page.keyboard.press('Tab')
      const bar = capsule('cas.bar.bottom')
      if (await focus() === 'cas.bar.bottom:SECTION' && await bar.getAttribute('data-state') === 'closed') {
        await page.keyboard.press('Enter')
        await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
      }
    }
    expect(await focus()).toBe(`${LINE}:INPUT`)
    await page.keyboard.type(`${GONE} reset setting ${SHOWN}`)
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.changeSets().length).toBe(4)
    expect(fake.changeSets()[3].reset.map(entry => [entry.capsule, entry.setting])).toEqual([[GONE, SHOWN]])
    await capsule(GONE).waitFor()
    expect(await fits()).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
