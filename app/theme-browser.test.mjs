// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 TST-0017
// @vitest-environment node
// #2679. The built CAS picks its theme through the real store client: Light from the app's Settings restyles the frame,
// a page, a bar and the floating note at once with no navigation, a reload keeps it and Reset brings dark back. Only the
// HTTP store and the generated live connection are replaced.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const ROOT = 'cas.app', SETTING = 'appearance.theme', PERSON = 'ann', HOME = 'cas.pages.home', SETTINGS = 'cas.pages.settings'
const BAR = 'cas.bar.bottom', NOTE = 'cas.floating'
const outDir = tempFolder('theme')
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
let cas, browser, server, origin
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'theme-test-transport', enforce: 'pre', transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/store-watch.ts')) return `export * from ${JSON.stringify(liveFixture)};\nimport { live } from ${JSON.stringify(liveFixture)}; window.__themeLive = live;\n`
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

const rgb = hex => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
// Every capsule's computed colours and form read in one go, so they show what one frame drew.
const drawn = (p, ids) => p.evaluate(ids => Object.fromEntries(ids.map(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return [id, null]
  const style = getComputedStyle(element)
  return [id, { background: style.backgroundColor, text: style.color, form: element.dataset.form }]
})), ids)
// Once the frame shows the theme, the frame, the page, the bar and (on Home) the floating note all do, in the same read:
// the frame draws on surface, other capsules on surface_2 and a bar's closed strip on line_2, all in text. A page (issue
// #659, the Workbench look) has no background of its own: it draws on the frame's surface.
async function drawnIn(p, theme, page) {
  const token = name => name === 'none' ? 'rgba(0, 0, 0, 0)' : rgb(cas.themes[theme].tokens[name].value)
  const ids = [ROOT, page, BAR, ...(page === HOME ? [NOTE] : [])]
  await expect.poll(async () => (await drawn(p, [ROOT]))[ROOT]?.background).toBe(token('surface'))
  const seen = await drawn(p, ids)
  const surface = id => id === ROOT ? 'surface' : id === page ? 'none' : seen[id]?.form === 'strip' ? 'line_2' : 'surface_2'
  expect(seen, `every capsule is ${theme} at once`).toEqual(Object.fromEntries(ids.map(id =>
    [id, { background: token(surface(id)), text: token('text'), form: seen[id]?.form }])))
}

test('the image carries both shipped themes and the Blueprint example, dark by default, and CAS has one field bound to the app\'s theme', () => {
  expect(Object.keys(cas.themes), 'the shipped themes include blueprint, dark and light').toEqual(expect.arrayContaining(['blueprint', 'dark', 'light']))
  expect(cas.theme).toEqual(cas.themes.dark)
  expect(cas.themes.light.colour_scheme).toBe('light')
  const fields = Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' && c.family?.binding?.key === `${ROOT}/${SETTING}`)
  expect(fields.map(c => c.declaration.id)).toEqual(['cas.pages.settings.theme'])
  expect(fields[0].home).toMatchObject({ capsule: SETTINGS, host: 'main' })
  expect(cas.text['en-GB'][fields[0].text.title_key].text).toBe('Theme')
})

for (const width of [1440]) test(`Light from Settings restyles the whole shell at once, a reload keeps it and Reset brings dark back at ${width}px`, async () => {
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  const fieldId = 'cas.pages.settings.theme'
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    if (response.ok && request.url().endsWith('/apply_change_set')) {
      const change = JSON.parse(JSON.parse(request.postData()).args[0].change_set)
      for (const reset of change.reset ?? []) source.values = source.values.filter(doc => !(doc.capsule === reset.capsule &&
        doc.setting === reset.setting && doc.scope === reset.scope && doc.person === reset.person))
    }
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const at = shown => `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${shown}`
  // A navigation or reload would drop this mark, so it still being there shows the change drew in place.
  const mark = () => page.evaluate(() => { window.__themeMark = true })
  const marked = () => page.evaluate(() => window.__themeMark === true)
  try {
    await page.goto(at(HOME))
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'dark', HOME)
    expect(await page.locator(`[data-capsule-id="${ROOT}"]`).evaluate(element => getComputedStyle(element).colorScheme)).toBe('dark')
    await mark()
    // The app capsule's Settings lists the same compiled field the Settings page has.
    await page.locator(`[data-capsule-id="${ROOT}"]`).focus()
    await page.keyboard.press('Shift+F10')
    await page.getByRole('menuitem', { name: /^Settings/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    const choice = dialog.locator(`[data-capsule-id="${fieldId}"] select`)
    expect(await choice.inputValue()).toBe('dark')
    expect(await choice.isEnabled(), 'a personal setting is editable with a store').toBe(true)
    await choice.selectOption('light')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({ replaces_revision: null,
      value: expect.objectContaining({ capsule: ROOT, setting: SETTING, scope: 'personal', person: PERSON, value: 'light' }) })])
    await drawnIn(page, 'light', HOME)
    expect(await page.locator(`[data-capsule-id="${ROOT}"]`).evaluate(element => getComputedStyle(element).colorScheme)).toBe('light')
    expect(await marked(), 'no navigation or reload').toBe(true)
    expect(page.url()).toBe(at(HOME))
    await page.screenshot({ path: join(outDir, `cas-light-${width}.png`), fullPage: true })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await page.reload()
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'light', HOME)

    // The Settings page's field shows the person's own Light, and its Reset brings dark back in place.
    await page.goto(at(SETTINGS))
    const field = page.locator(`[data-capsule-id="${fieldId}"]`)
    await expect.poll(() => field.locator('select').inputValue()).toBe('light')
    expect(await field.locator('[data-part="provenance_tag"]').textContent()).toBe('Yours')
    await drawnIn(page, 'light', SETTINGS)
    await mark()
    await field.getByRole('button', { name: /^Reset$/ }).click()
    await expect.poll(() => fake.changeSets().length).toBe(2)
    expect(fake.changeSets()[1]).toMatchObject({ set: [], reset: [
      { capsule: ROOT, setting: SETTING, scope: 'personal', person: PERSON, revision: 1 }] })
    await drawnIn(page, 'dark', SETTINGS)
    expect(await field.locator('select').inputValue()).toBe('dark')
    expect(await marked(), 'Reset draws in place').toBe(true)
    await page.goto(at(HOME))
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await drawnIn(page, 'dark', HOME)
    expect(errors).toEqual([])
  } finally { await context.close() }
})

// Goal 1: switching theme restyles every capsule with no reload. At each width, on every CAS page reached by its header
// tab, every drawn capsule's computed background, text and four border colours are read in Dark; Light is picked by
// keyboard from the Settings page's theme field; then every page is read again with the mark still set. Each dark colour
// is traced to the dark theme tokens (capsuleer-schemas/themes) that draw it, and the light read must be one of those
// tokens' light values, so a colour may stay the same only where both theme files give its token the same value. A
// colour no dark token draws must be transparent (the capsule draws none of its own) and stay so.
// Issue #659: CAS's page tabs are in the shell's side bar (the header is hidden), Help in its foot.
const CAS_PAGES = [['cas.navigation.home', HOME], ['cas.navigation.settings', SETTINGS], ['cas.sidebar.foot.help', 'cas.pages.support'],
  ['cas.navigation.gallery', 'cas.pages.showcase'], ['cas.navigation.map', 'cas.pages.map'], ['cas.navigation.history', 'cas.pages.revisions']]
const themeFile = async id => JSON.parse(await readFile(new URL(`../capsuleer-schemas/themes/${id}.json`, import.meta.url), 'utf8'))
const TRANSPARENT = 'rgba(0, 0, 0, 0)'
// Every drawn capsule (a box on screen) by id, with its computed colours.
const capsuleColours = p => p.evaluate(() => {
  const drawn = [...document.querySelectorAll('[data-capsule-id]')].filter(element => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true })
  })
  return drawn.map(element => {
    const style = getComputedStyle(element)
    return [element.dataset.capsuleId, { background: style.backgroundColor, text: style.color, 'border-top': style.borderTopColor,
      'border-right': style.borderRightColor, 'border-bottom': style.borderBottomColor, 'border-left': style.borderLeftColor }]
  })
})
// Each colour token's value as the browser computes it, so it compares exactly with a computed style.
const tokenColours = (p, tokens) => p.evaluate(tokens => {
  const probe = document.body.appendChild(document.createElement('i'))
  const out = Object.fromEntries(Object.entries(tokens).filter(([, token]) => token.kind === 'colour').map(([name, token]) => {
    probe.style.color = token.value
    return [name, getComputedStyle(probe).color]
  }))
  probe.remove()
  return out
}, tokens)
const focusedCapsule = p => p.evaluate(() => document.activeElement?.closest?.('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? null)
// Tab until reached(selector) holds: at most one full cycle of the page's focusable elements and the document itself.
async function tabUntil(p, selector, what) {
  const stops = await p.evaluate(() => document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]').length)
  for (let i = 0; i <= 2 * stops + 2; i++) {
    if (await p.evaluate(selector => document.activeElement === document.querySelector(selector), selector)) return
    await p.keyboard.press('Tab')
  }
  throw Error(`Tab never reached ${what}; focus is on ${await focusedCapsule(p)}`)
}
async function showByKeyboard(p, tab, id) {
  await tabUntil(p, `[data-capsule-id="${tab}"]`, tab)
  await p.keyboard.press('Enter')
  await expect.poll(() => p.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(e => e.dataset.capsuleId))).toEqual([id])
}

for (const width of [1440]) test(`at ${width} px Light picked by keyboard on Settings restyles every drawn capsule on every CAS page with no reload`, async () => {
  const files = { dark: await themeFile('dark'), light: await themeFile('light') }
  // The image ships the theme files' tokens, so what the files say is what the app draws with.
  for (const id of ['dark', 'light']) expect(cas.themes[id].tokens, `the image's ${id} theme is its theme file`).toEqual(files[id].tokens)
  const source = { image: structuredClone(cas), values: [], at: origin }
  const fake = fakeStore(source), errors = []
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    window.__pointerEvents = 0
    for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup'])
      window.addEventListener(name, () => { window.__pointerEvents += 1 }, true)
  })
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=${HOME}`)
    await page.locator(`[data-capsule-id="${NOTE}"]`).waitFor()
    await page.bringToFront() // keys.ts forgets the focused capsule when the window loses focus
    const colours = { dark: await tokenColours(page, files.dark.tokens), light: await tokenColours(page, files.light.tokens) }
    await expect.poll(async () => (await drawn(page, [ROOT]))[ROOT]?.background).toBe(colours.dark.surface)
    await page.evaluate(() => { window.__themeMark = true })
    const read = async theme => {
      const seen = {}
      for (const [tab, id] of CAS_PAGES) {
        await showByKeyboard(page, tab, id)
        await expect.poll(async () => (await drawn(page, [ROOT]))[ROOT]?.background, `${id} draws ${theme}`).toBe(colours[theme].surface)
        const list = await capsuleColours(page)
        const ids = list.map(([capsule]) => capsule)
        expect(ids.length, `${id}: every capsule id is drawn once`).toBe(new Set(ids).size)
        seen[id] = Object.fromEntries(list)
        expect(await page.evaluate(() => window.__themeMark === true), `${id} in ${theme}: no navigation or reload`).toBe(true)
      }
      return seen
    }
    const dark = await read('dark')
    // Light from the Settings page's theme field, by keyboard: Tab to its choice and ArrowDown to Light.
    await showByKeyboard(page, 'cas.navigation.settings', SETTINGS)
    const choice = '[data-capsule-id="cas.pages.settings.theme"] select'
    await tabUntil(page, choice, 'the theme field')
    expect(await page.locator(choice).inputValue()).toBe('dark')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => page.locator(choice).inputValue()).toBe('light')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({
      value: expect.objectContaining({ capsule: ROOT, setting: SETTING, scope: 'personal', person: PERSON, value: 'light' }) })])
    await expect.poll(async () => (await drawn(page, [ROOT]))[ROOT]?.background).toBe(colours.light.surface)
    const light = await read('light')

    // Each dark colour's tokens, and the light colours those tokens allow.
    const darkTokens = colour => Object.keys(colours.dark).filter(name => colours.dark[name] === colour)
    const unchanged = [], failures = []
    for (const [, id] of CAS_PAGES) {
      expect(Object.keys(light[id]).sort(), `${id}: the same capsules are drawn in both themes`).toEqual(Object.keys(dark[id]).sort())
      for (const [capsule, before] of Object.entries(dark[id])) for (const [property, was] of Object.entries(before)) {
        const now = light[id][capsule][property], tokens = darkTokens(was)
        const allowed = tokens.length ? tokens.map(name => colours.light[name]) : was === TRANSPARENT ? [TRANSPARENT] : []
        if (!allowed.includes(now)) failures.push({ page: id, capsule, property, dark: was, light: now,
          tokens: tokens.length ? tokens : 'no dark colour token draws this', allowed })
        else if (now === was && tokens.length) unchanged.push({ page: id, capsule, property, tokens })
      }
    }
    expect(failures, 'every drawn capsule restyles to its tokens\' light values').toEqual([])
    // A colour that stayed is one whose token both theme files give the same value.
    for (const { capsule, property, tokens } of unchanged)
      expect(tokens.some(name => files.dark.tokens[name].value === files.light.tokens[name].value),
        `${capsule} ${property} stays only where both themes agree`).toBe(true)
    for (const [, id] of CAS_PAGES) expect(Object.keys(dark[id]).length, `${id} draws capsules`).toBeGreaterThan(2)
    expect(await page.evaluate(() => window.__pointerEvents), 'no pointer events reached the page').toBe(0)
    expect(errors).toEqual([])
  } finally { await context.close() }
})
