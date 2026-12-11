// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 IMP-0018 TST-0016
// @vitest-environment node
// Goal 8's last proof (REQ-0032): "Unplug the mouse and do goals 1 to 7 by keyboard." In the built app against the
// store's fake with CAS's image, at 1440 px, one person does owner's check for each of goals 1 to 7 in order with
// the keyboard alone, as keyboard-reach-browser.test.mjs drives it (a pointer counter proves no pointer press reaches the
// page). One page carries goals 1 to 5 and 7, so each goal starts from what the one before left; goal 6 needs a broken
// image, so it loads its own pages.
// 1 Themes: Light picked on Settings restyles every drawn capsule on every CAS page with no reload (theme-browser's
//   check); Try a theme… with the low-contrast fixture is refused with its failing pair named (the file chooser is
//   answered with setInputFiles, the keyboard path for choosing a file, as try-theme-browser does).
// 2 Forms and lifecycles: the floating note's Hide, from its menu (Shift+F10), asks first; Escape keeps the note; Hide
//   again and Enter hides it. On the Gallery the Protected capsule's Hide is disabled and Enter on it keeps it.
// 3 App map: search "note" finds the hidden note, Enter on the header's row zooms into it (its tabs are its children),
//   Escape zooms out, and the note's Restore brings it back.
// 4 Command language: a two-step command (the note's float_x and the Help tab's name) saves one change set; a wrong
//   action name is refused with the choices.
// 5 Command bar: suggestions appear as you type, the preview shows before Enter, Escape leaves nothing changed, and
//   Enter saves.
// 6 One failing capsule: with Home's text capsule broken, only it shows its error and every other tab stop on Home is
//   still reached by Tab, in the same order as with the whole image.
// 7 History and rollback: three changes from the command line, then History's "Roll back to here…" on the entry before
//   them, all but the note's row unticked, and Roll back: only the note goes back, and History's top entry is the
//   rollback by the person.
// Throughout: focus returns where it was after each menu or dialog, nothing scrolls sideways, the page raises no error,
// and the pointer count stays 0.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { STORE, fakeStore } from './src/fixtures/store'
import unlocked from './src/fixtures/cas-unlocked'
import { tempFolder } from './test-temp.mjs'

const heights = { 1440: 900 }
// A profile token the fake host accepts for person-state writes (fixtures/store.ts's TOKEN), as keyboard-reach does.
const PERSON = 'ann'
const ROOT = 'cas.app', NOTE = 'cas.floating', HOME = 'cas.pages.home', SETTINGS = 'cas.pages.settings'
const GALLERY = 'cas.pages.showcase', MAP = 'cas.pages.map', TREE = 'cas.pages.map.tree', HISTORY = 'cas.pages.revisions'
const LIST = 'cas.pages.revisions.list', LINE = 'cas.bar.bottom.command', BAR = 'cas.bar.bottom', BROKEN = 'cas.pages.home.text'
const THEME_FIELD = 'cas.pages.settings.theme', PROTECTED = 'cas.pages.showcase.protected'
const CAS_PAGES = [['cas.header.home', HOME], ['cas.header.settings', SETTINGS], ['cas.header.help', 'cas.pages.support'],
  ['cas.header.gallery', GALLERY], ['cas.header.map', MAP], ['cas.header.history', HISTORY], ['cas.header.wholesale', 'cas.pages.wholesale'],
  ['cas.header.tally', 'cas.pages.tally']]
const TRANSPARENT = 'rgba(0, 0, 0, 0)'
const outDir = tempFolder('keyboard-pass')
const fixture = name => fileURLToPath(new URL(`./fixtures/themes/${name}.json`, import.meta.url))
const themeFile = async id => JSON.parse(await readFile(new URL(`../capsuleer-schemas/themes/${id}.json`, import.meta.url), 'utf8'))
let server, browser, origin, cas

beforeAll(async () => {
  // Issue #659: goals 1 to 7 use the header's tabs, the floating note and the bottom bar's command line, which CAS's
  // shell now hides, and move capsules, which its locked layout stops; this copy draws them again and unlocks it.
  cas = structuredClone(unlocked)
  // React's production build, as the app ships: goal 6's broken capsule is caught by its boundary, and React's development
  // build would report that caught error to the page as uncaught (broken-capsule-browser.test.mjs).
  const nodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try { await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } }) }
  finally { process.env.NODE_ENV = nodeEnv }
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
    preview: { host: '127.0.0.1', port: 0 } })
  origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
}, 180000)
afterAll(async () => {
  await browser?.close()
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
})

const word = key => cas.text['en-GB'][key]?.text
// The names the Theme field offers: the image's themes, by id order, each as the text of its label_key; extra adds a saved one.
const themeNames = (extra = {}) => Object.entries({ ...Object.fromEntries(Object.entries(cas.themes).map(([id, theme]) => [id, cas.text['en-GB'][theme.label_key].text])), ...extra })
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, name]) => name)
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The app against the fake store, as keyboard-reach-browser.test.mjs opens it. Every pointer press is counted, so the
// pass can prove it used the keyboard alone.
async function open(width, { image = cas } = {}) {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, deviceScaleFactor: 1 })
  await page.bringToFront() // keys.ts forgets the focused capsule when the window loses focus
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // A pointer press is what a person would have made; a scroll can make Chrome send a bare mousemove, so moves aren't
  // counted, but every button press and release is.
  await page.addInitScript(() => {
    window.__pointerEvents = 0
    for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup'])
      window.addEventListener(name, () => { window.__pointerEvents += 1 }, true)
  })
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  const fake = fakeStore({ image, values: [] })
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator(`[data-capsule-id="${ROOT}"]`).waitFor()
  return { page, errors, fake }
}

// The capsule holding focus, the focused menu entry's text, and how many pointer events the page saw.
const focused = page => page.evaluate(() => document.activeElement?.closest?.('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? null)
const menuFocus = page => page.evaluate(() => document.activeElement?.getAttribute('role') === 'menuitem' ? document.activeElement.innerText.trim() : '')
const pointers = page => page.evaluate(() => window.__pointerEvents)
const menus = page => page.getByRole('menu')
const capsule = (page, id) => page.locator(`[data-capsule-id="${id}"]`)
const shownPages = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
// What the History page's controls answer to: a capsule, a labelled control, or History's own focus marks.
const historyFocus = page => page.evaluate(() => {
  const e = document.activeElement
  // Inside the Roll back dialog: a row's check box by its row's key, else the control's capsule (cas.rollback.save).
  const row = e?.closest('dialog') && (e.closest('tr')?.dataset.key ?? e.closest('[data-capsule-id]')?.dataset.capsuleId)
  if (row) return `dialog:${row}`
  return e?.dataset.capsuleId ?? e?.getAttribute('aria-label') ?? e?.getAttribute('data-history-focus') ?? e?.tagName
})
// What the Map's controls answer to: a tree row, the search, a row's Restore or Zoom in, a breadcrumb, else the capsule.
const mapFocus = page => page.evaluate(() => {
  const element = document.activeElement
  return element?.dataset.mapRow !== undefined ? `row:${element.dataset.mapRow}` : element?.hasAttribute('data-map-search') ? 'search'
    : element?.classList.contains('app-map-restore') ? `restore:${element.closest('[data-map-row]').dataset.mapRow}`
      : element?.classList.contains('app-map-locate') ? `locate:${element.closest('[data-map-row]').dataset.mapRow}`
      : element?.classList.contains('app-map-zoom') ? `zoom:${element.closest('[data-map-row]').dataset.mapRow}`
        : element?.closest('.app-map-path') ? `crumb:${element.dataset.mapCrumb ?? 'all'}` : element?.dataset.capsuleId ?? element?.tagName
})

// Tab until holds(arg), run in the page, is true: within two laps of the page's focusable elements; the walk is the evidence.
async function tabUntil(page, holds, what, arg) {
  const limit = 2 * await page.evaluate(() => document.querySelectorAll('[tabindex], button, input, select, textarea, a[href]').length) + 4
  const path = []
  for (let i = 0; i < limit; i++) {
    if (await page.evaluate(holds, arg)) return
    path.push(await page.evaluate(() => `${document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId}:${document.activeElement?.tagName}`))
    await page.keyboard.press('Tab')
  }
  throw Error(`Tab never reached ${what}; the walk: ${path.slice(-40).join(' ')}`)
}
// Tab until the capsule itself holds focus.
const tabTo = (page, id) => tabUntil(page, id => document.activeElement?.getAttribute('data-capsule-id') === id, id, id)
// Show a page the way the keyboard does: Tab to its header tab and press Enter.
async function showPage(page, tab, pageId) {
  await tabTo(page, tab)
  await page.keyboard.press('Enter')
  await expect.poll(() => shownPages(page)).toEqual([pageId])
}
async function openMenu(page) {
  await page.keyboard.press('Shift+F10')
  await expect.poll(() => menus(page).count()).toBe(1)
}
// Move focus to the entry whose label starts with label, with Home and ArrowDown only.
async function focusEntry(page, label, limit = 16) {
  await page.keyboard.press('Home')
  for (let i = 0; i < limit; i++) {
    if ((await menuFocus(page)).startsWith(label)) return
    await page.keyboard.press('ArrowDown')
  }
  throw Error(`No menu entry ${label}; focus is on ${await menuFocus(page)}`)
}
// Tab to the command line's field, as a person would: the bottom bar opens manually (its behaviour.opens), so Enter on
// its closed strip opens it and the next Tab enters it (command-browser.test.mjs).
async function tabToLine(page) {
  const path = []
  for (let n = 0; n < 200; n++) {
    const at = await page.evaluate(() => `${document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId}:${document.activeElement?.tagName}`)
    if (at === `${LINE}:INPUT`) return
    if (at === `${BAR}:SECTION` && await capsule(page, BAR).getAttribute('data-state') === 'closed') {
      await page.keyboard.press('Enter')
      await expect.poll(() => capsule(page, BAR).getAttribute('data-state')).toBe('open')
    }
    path.push(at)
    await page.keyboard.press('Tab')
  }
  throw Error(`Tab never reached the command line: ${path.slice(-40).join(' ')}`)
}
const lineInput = page => capsule(page, LINE).locator('input')
// Type a command into the focused command line, wait for its preview as a person would, and press Enter; it saves one
// change set and the line says Saved. Enter before the preview, on a world that moved, asks for Enter again (goal 25b).
async function runCommand(session, text) {
  const { page, fake } = session, before = fake.changeSets().length
  await page.keyboard.type(text)
  await expect.poll(() => capsule(page, LINE).locator('[role="status"]').textContent(), `${text}: previewed`).toBe(word('cas.command.preview'))
  await page.keyboard.press('Enter')
  await expect.poll(() => fake.changeSets().length, `${text}: one change set`).toBe(before + 1)
  await expect.poll(() => capsule(page, LINE).locator('[role="status"]').textContent()).toBe(word('cas.command.saved'))
  expect(await lineInput(page).evaluate(e => e === document.activeElement), 'focus stays in the command line').toBe(true)
  return fake.changeSets().at(-1)
}
// Throughout: nothing scrolls sideways, no pointer press reached the page, and the page raised no error.
async function steady(session, where) {
  expect(await sideways(session.page), `${where}: no sideways scroll`).toBeLessThanOrEqual(0)
  expect(await pointers(session.page), `${where}: no pointer events reached the page`).toBe(0)
  expect(session.errors, `${where}: no page errors`).toEqual([])
}

// Goal 1's colour reads (theme-browser.test.mjs): every drawn capsule's computed colours, and each token's computed value.
const capsuleColours = p => p.evaluate(() => [...document.querySelectorAll('[data-capsule-id]')].filter(element => {
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true })
}).map(element => {
  const style = getComputedStyle(element)
  return [element.dataset.capsuleId, { background: style.backgroundColor, text: style.color, 'border-top': style.borderTopColor,
    'border-right': style.borderRightColor, 'border-bottom': style.borderBottomColor, 'border-left': style.borderLeftColor }]
}))
const tokenColours = (p, tokens) => p.evaluate(tokens => {
  const probe = document.body.appendChild(document.createElement('i'))
  const out = Object.fromEntries(Object.entries(tokens).filter(([, token]) => token.kind === 'colour').map(([name, token]) => {
    probe.style.color = token.value
    return [name, getComputedStyle(probe).color]
  }))
  probe.remove()
  return out
}, tokens)
const rootBackground = p => capsule(p, ROOT).evaluate(element => getComputedStyle(element).backgroundColor)

// Goal 6: one lap of Tab from the document, every element focus lands on, described, until it comes back round.
async function tabLap(page) {
  await page.evaluate(() => { document.activeElement?.blur?.(); window.__lap = 0 })
  const visited = []
  for (let i = 0; i < 600; i++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => {
      const element = document.activeElement
      if (!element || element === document.body) return null
      if (element.__lapKey) return { again: true, key: element.__lapKey }
      const id = element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? '-'
      const label = (element.getAttribute('aria-label') || element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)
      element.__lapKey = element.hasAttribute('data-capsule-id') ? id : `${id} ${element.tagName.toLowerCase()} "${label}"`
      return { again: false, key: element.__lapKey, capsule: id }
    })
    if (at === null) { if (visited.length) return visited; continue }
    if (at.again) return visited
    visited.push(at)
  }
  throw Error(`Tab did not come back round: ${visited.map(at => at.key).join(', ')}`)
}

for (const width of [1440]) describe(`at ${width} px, keyboard only`, () => {
  // One person's session for goals 1 to 5 and 7; what each goal leaves is where the next starts.
  let session, anchor
  beforeAll(async () => { session = await open(width) })
  afterAll(async () => { await session?.page.close() })

  test(`at ${width} px goal 1: Light picked on Settings restyles every capsule with no reload; a low-contrast theme is refused with its pair`, async () => {
    const { page, fake } = session
    const files = { dark: await themeFile('dark'), light: await themeFile('light') }
    const colours = { dark: await tokenColours(page, files.dark.tokens), light: await tokenColours(page, files.light.tokens) }
    await expect.poll(() => rootBackground(page)).toBe(colours.dark.surface)
    // A navigation or reload would drop this mark, so it still being there shows every change drew in place.
    await page.evaluate(() => { window.__passMark = true })
    const read = async theme => {
      const seen = {}
      for (const [tab, id] of CAS_PAGES) {
        await showPage(page, tab, id)
        await expect.poll(() => rootBackground(page), `${id} draws ${theme}`).toBe(colours[theme].surface)
        const list = await capsuleColours(page)
        expect(list.length, `${id}: every capsule id is drawn once`).toBe(new Set(list.map(([id]) => id)).size)
        seen[id] = Object.fromEntries(list)
        expect(await page.evaluate(() => window.__passMark === true), `${id} in ${theme}: no reload`).toBe(true)
      }
      return seen
    }
    const dark = await read('dark')
    // Settings, then Light: Tab to the Theme field's choice and ArrowDown to Light.
    await showPage(page, 'cas.header.settings', SETTINGS)
    const choice = page.locator(`[data-capsule-id="${THEME_FIELD}"] select`)
    await tabUntil(page, () => document.activeElement?.matches('[data-capsule-id="cas.pages.settings.theme"] select'), 'the Theme field')
    expect(await choice.inputValue()).toBe('dark')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => choice.inputValue()).toBe('light')
    await expect.poll(() => fake.changeSets().length).toBe(1)
    expect(fake.changeSets()[0].set).toEqual([expect.objectContaining({
      value: expect.objectContaining({ capsule: ROOT, setting: 'appearance.theme', scope: 'personal', person: PERSON, value: 'light' }) })])
    await expect.poll(() => rootBackground(page)).toBe(colours.light.surface)
    expect(await page.evaluate(() => window.__passMark === true), 'Light drew with no reload').toBe(true)
    const light = await read('light')
    // Each dark colour is traced to the dark tokens that draw it; its light read must be one of those tokens' light values.
    const darkTokens = colour => Object.keys(colours.dark).filter(name => colours.dark[name] === colour)
    const failures = [], unchanged = []
    for (const [, id] of CAS_PAGES) {
      expect(Object.keys(light[id]).sort(), `${id}: the same capsules are drawn in both themes`).toEqual(Object.keys(dark[id]).sort())
      for (const [drawnId, before] of Object.entries(dark[id])) for (const [property, was] of Object.entries(before)) {
        const now = light[id][drawnId][property], tokens = darkTokens(was)
        const allowed = tokens.length ? tokens.map(name => colours.light[name]) : was === TRANSPARENT ? [TRANSPARENT] : []
        if (!allowed.includes(now)) failures.push({ page: id, capsule: drawnId, property, dark: was, light: now, allowed })
        else if (now === was && tokens.length) unchanged.push({ capsule: drawnId, property, tokens })
      }
      expect(Object.keys(dark[id]).length, `${id} draws capsules`).toBeGreaterThan(2)
    }
    expect(failures, 'every drawn capsule restyles to its tokens\' light values').toEqual([])
    for (const { capsule: drawnId, property, tokens } of unchanged)
      expect(tokens.some(name => files.dark.tokens[name].value === files.light.tokens[name].value),
        `${drawnId} ${property} stays only where both themes agree`).toBe(true)
    await steady(session, 'Light')

    // Try a theme… with the low-contrast fixture: Tab from the Theme field to it, Enter opens the file chooser. The
    // chooser is awaited before the first key: Playwright turns on file chooser interception when the first listener is
    // added, and a chooser that opens before that has taken effect is the headless browser's own, which no event reports.
    const chosen = page.waitForEvent('filechooser')
    await showPage(page, 'cas.header.settings', SETTINGS)
    await tabUntil(page, () => document.activeElement?.matches('[data-capsule-id="cas.pages.settings.theme"] select'), 'the Theme field')
    const tryLabel = 'Try a theme…'
    const onTry = () => page.evaluate(label => document.activeElement?.textContent === label, tryLabel)
    for (let presses = 0; presses < 8 && !await onTry(); presses++) await page.keyboard.press('Tab')
    expect(await onTry(), 'Tab reaches Try a theme…').toBe(true)
    const before = fake.changeSets().length
    // A file chooser opens only from a page in front with the keyboard's activation, as a person's would.
    await page.bringToFront()
    await page.keyboard.press('Enter')
    const chooser = await chosen
    await chooser.setFiles(fixture('low-contrast'))
    const field = capsule(page, THEME_FIELD), refusal = field.locator('[data-part="refusal"]')
    await expect.poll(() => refusal.textContent()).toContain('theme low-contrast frame pair text_2 on surface_2')
    expect(await refusal.textContent()).toContain('is 4.26:1; requires 4.5:1')
    expect(fake.changeSets().slice(before).map(change => change.check_only), 'only the check-only run').toEqual([true])
    expect(await field.locator('option').allTextContents(), 'the refused theme is not offered').toEqual(themeNames())
    expect(await onTry(), 'focus is back on Try a theme… after the file chooser').toBe(true)
    expect(await rootBackground(page), 'the shell keeps Light').toBe(colours.light.surface)
    await steady(session, 'Try a theme')
  })

  test(`at ${width} px goal 2: the note's Hide asks, Escape keeps it, Enter hides it; the Protected capsule's Hide is disabled`, async () => {
    const { page, fake } = session
    const hideLabel = word('action.hide.label'), dialog = page.locator('dialog[data-dialog="cas.hide"]')
    const before = fake.changeSets().length
    await showPage(page, 'cas.header.home', HOME)
    await tabTo(page, NOTE)
    // Hide from the note's menu: the question shows, with focus inside it.
    await openMenu(page)
    await focusEntry(page, hideLabel)
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    expect(await menus(page).count(), 'the menu gave way to the question').toBe(0)
    expect(await dialog.getByRole('heading').innerText()).toBe(word('cas.hide.title').replace('{title}', word(cas.capsules[NOTE].text.title_key)))
    expect(await dialog.evaluate(element => element.contains(document.activeElement)), 'focus is inside the question').toBe(true)
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width)
    // Escape keeps the note, saves nothing, and focus returns to it.
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    expect(await capsule(page, NOTE).count()).toBe(1)
    await expect.poll(() => focused(page), 'Escape returns focus to the note').toBe(NOTE)
    expect(fake.changeSets()).toHaveLength(before)
    // Hide again; Enter on the question's Hide hides it, and focus goes to the note's host.
    await openMenu(page)
    await focusEntry(page, hideLabel)
    await page.keyboard.press('Enter')
    await dialog.waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => capsule(page, NOTE).count()).toBe(0)
    expect(fake.changeSets()).toHaveLength(before + 1)
    expect(fake.changeSets().at(-1).set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
      .toEqual([[NOTE, 'placement.shown', false]])
    await expect.poll(() => focused(page), 'focus goes to the note\'s host').toBe(HOME)
    await steady(session, 'the note hidden')

    // On the Gallery the Protected capsule's Hide is disabled; Enter on it keeps the capsule, and Escape returns focus.
    await showPage(page, 'cas.header.gallery', GALLERY)
    await tabTo(page, PROTECTED)
    await openMenu(page)
    await focusEntry(page, hideLabel)
    const hide = menus(page).first().getByRole('menuitem', { name: new RegExp(`^${escape(hideLabel)}`) })
    expect(await hide.getAttribute('aria-disabled'), 'Protected: Hide is disabled').toBe('true')
    await page.keyboard.press('Enter')
    expect(await dialog.count()).toBe(0)
    expect(await capsule(page, PROTECTED).count()).toBe(1)
    await page.keyboard.press('Escape')
    await expect.poll(() => menus(page).count()).toBe(0)
    expect(await focused(page), 'Escape returns focus to the Protected capsule').toBe(PROTECTED)
    expect(fake.changeSets()).toHaveLength(before + 1)
    await steady(session, 'the Gallery')
  })

  test(`at ${width} px goal 3: the Map's search finds the note, Enter zooms into the header, and Restore brings the note back`, async () => {
    const { page, fake } = session
    const rows = () => page.locator('[data-map-row]').evaluateAll(list => list.map(row => row.dataset.mapRow))
    await showPage(page, 'cas.header.map', MAP)
    // Search "note": the hidden note is found, marked Hidden.
    await tabUntil(page, () => document.activeElement?.hasAttribute('data-map-search'), 'the Map search')
    await page.keyboard.type('note')
    await expect.poll(rows).toContain(NOTE)
    const row = page.locator(`[data-map-row="${NOTE}"]`)
    expect(await row.locator('.app-map-hidden').innerText()).toBe(word('cas.map.hidden'))
    // Zoom into the header: search for it, Tab into the tree, arrow to its row, Enter.
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('cas.header')
    await expect.poll(rows).toContain('cas.header')
    await page.keyboard.press('Tab')
    await expect.poll(() => mapFocus(page)).toMatch(/^row:/)
    for (let i = 0; i < 20 && await mapFocus(page) !== 'row:cas.header'; i++) await page.keyboard.press('ArrowDown')
    expect(await mapFocus(page)).toBe('row:cas.header')
    await page.keyboard.press('Enter')
    await expect.poll(() => mapFocus(page)).toBe('crumb:cas.header')
    const children = Object.entries(cas.capsules).filter(([, entry]) => entry.home?.capsule === 'cas.header').map(([id]) => id).sort()
    expect(await page.locator(`[data-capsule-id="${TREE}"] [data-map-node]`).evaluateAll(list => list.map(node => node.dataset.mapNode).sort()),
      'the header\'s zoom shows its tabs').toEqual(children)
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    // The Map breadcrumb, reached by Shift+Tab, goes back to the tree with focus on the header's row. (Escape zooms out
    // one level at a time, to cas.app first, as map-zoom-browser.test.mjs checks.)
    for (let i = 0; i < 6 && await mapFocus(page) !== 'crumb:all'; i++) await page.keyboard.press('Shift+Tab')
    expect(await mapFocus(page)).toBe('crumb:all')
    await page.keyboard.press('Enter')
    await expect.poll(() => mapFocus(page), 'focus returns to the header\'s row').toBe('row:cas.header')
    expect(await page.getByLabel(word('cas.map.search')).inputValue()).toBe('cas.header')
    // Back to the search, "note" again, Tab into the tree, arrow to the note's row, Tab to its Restore, Enter.
    await page.keyboard.press('Shift+Tab')
    expect(await mapFocus(page)).toBe('search')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type('note')
    await expect.poll(rows).toContain(NOTE)
    await page.keyboard.press('Tab')
    await expect.poll(() => mapFocus(page)).toMatch(/^row:/)
    for (let i = 0; i < 40 && await mapFocus(page) !== `row:${NOTE}`; i++) await page.keyboard.press('ArrowDown')
    expect(await mapFocus(page)).toBe(`row:${NOTE}`)
    await page.keyboard.press('Tab')
    expect(await mapFocus(page)).toBe(`restore:${NOTE}`)
    const before = fake.changeSets().length
    await page.keyboard.press('Enter')
    await expect.poll(() => row.locator('.app-map-hidden').count()).toBe(0)
    expect(fake.changeSets()).toHaveLength(before + 1)
    expect(fake.changeSets().at(-1).set.map(entry => [entry.value.capsule, entry.value.setting, entry.value.value]))
      .toEqual([[NOTE, 'placement.shown', true]])
    await expect.poll(() => mapFocus(page), 'focus returns to the note\'s row').toBe(`row:${NOTE}`)
    await steady(session, 'the Map')
    // Home draws the note again.
    await showPage(page, 'cas.header.home', HOME)
    await capsule(page, NOTE).waitFor()
    await steady(session, 'Home after Restore')
  })

  test(`at ${width} px goal 4: a two-step command moves the note and renames a tab as one change; a wrong name shows the choices`, async () => {
    const { page, fake } = session
    const command = `${NOTE} set setting placement.float_x value 40 : cas.header.help set setting text.name value "Guide"`
    const was = await capsule(page, NOTE).boundingBox()
    await tabToLine(page)
    const log = fake.world.log.length
    const change = await runCommand(session, command)
    expect(fake.world.log.length, 'one History entry').toBe(log + 1)
    expect(change.intent).toBe(`Command: ${command}`)
    expect(change.set.map(s => [s.value.capsule, s.value.setting, s.value.value, s.value.person])).toEqual([
      [NOTE, 'placement.float_x', 40, PERSON], ['cas.header.help', 'text.name', 'Guide', PERSON]])
    await expect.poll(() => capsule(page, 'cas.header.help').textContent()).toContain('Guide')
    await expect.poll(async () => (await capsule(page, NOTE).boundingBox()).x, 'the note moved').not.toBe(was.x)
    // A wrong name: refused with the reason and the choices, nothing saved; Escape clears it.
    await page.keyboard.type(`${NOTE} fly value x`)
    await page.keyboard.press('Enter')
    const alert = capsule(page, LINE).getByRole('alert')
    await expect.poll(() => alert.textContent()).toContain(`${NOTE} has no action fly.`)
    expect(await alert.textContent()).toContain('Choices: focus, hide, move, rename, reset, set, show')
    expect(fake.world.log.length, 'the wrong name saves nothing').toBe(log + 1)
    await page.keyboard.press('Escape')
    expect(await lineInput(page).inputValue()).toBe('')
    expect(await capsule(page, LINE).getByRole('alert').count()).toBe(0)
    expect(await lineInput(page).evaluate(e => e === document.activeElement), 'Escape keeps focus in the field').toBe(true)
    await steady(session, 'the command language')
  })

  test(`at ${width} px goal 5: the command bar suggests as you type, previews before Enter, Escape changes nothing and Enter saves`, async () => {
    const { page, fake } = session
    const command = 'cas.header.home set setting text.name value "Start"'
    const home = () => capsule(page, 'cas.header.home').textContent()
    const status = capsule(page, LINE).locator('[role="status"]'), list = capsule(page, LINE).getByRole('listbox')
    await tabToLine(page)
    const saved = await home(), count = fake.changeSets().length
    expect(saved).not.toContain('Start')
    // Suggestions appear as you type.
    await page.keyboard.type('cas.he')
    await expect.poll(() => list.isVisible(), 'suggestions show while typing').toBe(true)
    expect(await lineInput(page).getAttribute('aria-expanded')).toBe('true')
    const options = await list.getByRole('option').allTextContents()
    expect(options.length).toBeGreaterThan(0)
    expect(options.some(option => option.includes('cas.header')), `the suggestions offer the header's capsules: ${options.join(', ')}`).toBe(true)
    // The rest of the command: the preview shows it before Enter, and nothing is saved.
    await page.keyboard.type(command.slice('cas.he'.length))
    expect(await lineInput(page).inputValue()).toBe(command)
    await expect.poll(home, 'the preview draws the change').toContain('Start')
    expect(await status.textContent()).toBe(word('cas.command.preview'))
    expect(fake.changeSets()).toHaveLength(count)
    // Escape (a second one if the first only closes the suggestions) clears the text and draws the world as saved.
    for (let i = 0; i < 3 && await lineInput(page).inputValue() !== ''; i++) await page.keyboard.press('Escape')
    expect(await lineInput(page).inputValue()).toBe('')
    await expect.poll(home, 'Escape leaves nothing changed').toBe(saved)
    expect(fake.changeSets()).toHaveLength(count)
    expect(await lineInput(page).evaluate(e => e === document.activeElement)).toBe(true)
    expect(await capsule(page, BAR).getAttribute('data-state'), 'Escape keeps the bar open').toBe('open')
    // Typed again, Enter saves it as one change set.
    const change = await runCommand(session, command)
    expect(change.intent).toBe(`Command: ${command}`)
    expect(fake.changeSets()).toHaveLength(count + 1)
    expect(await home()).toContain('Start')
    anchor = fake.world.log.at(-1).revision
    await steady(session, 'the command bar')
  })

  test(`at ${width} px goal 6: one broken capsule shows its error alone and every other tab stop on Home is still reached by Tab`, async () => {
    // What a whole image's Tab lap on Home visits, then the same with Home's text capsule broken.
    const whole = await open(width)
    let reached
    try {
      await expect.poll(() => capsule(whole.page, BROKEN).textContent()).not.toBe('')
      expect(await whole.page.getByRole('alert').count()).toBe(0)
      reached = await tabLap(whole.page)
      await steady(whole, 'the whole image')
    } finally { await whole.page.close() }
    const image = structuredClone(cas)
    image.capsules[BROKEN].declaration.content = { props: null }
    const broken = await open(width, { image })
    try {
      const { page } = broken
      const alerts = () => page.evaluate(() => [...document.querySelectorAll('[role="alert"]')].map(alert =>
        alert.closest('[data-capsule-id]')?.dataset.capsuleId))
      await expect.poll(alerts, 'only the broken capsule shows an error').toEqual([BROKEN, BROKEN])
      expect(await capsule(page, BROKEN).getByRole('alert').first().textContent()).toBe('text: content.props must be an object.')
      const lap = await tabLap(page)
      const others = list => list.filter(at => at.capsule !== BROKEN).map(at => at.key)
      expect(others(lap), 'every other tab stop is reached by Tab, in order').toEqual(others(reached))
      expect(others(lap).length).toBeGreaterThan(5)
      // The rest still work: the note's menu opens with Shift+F10 and Escape gives focus back.
      await tabTo(page, NOTE)
      await openMenu(page)
      await page.keyboard.press('Escape')
      await expect.poll(() => menus(page).count()).toBe(0)
      expect(await focused(page)).toBe(NOTE)
      await steady(broken, 'the broken image')
    } finally { await broken.page.close() }
  })

  test(`at ${width} px goal 7: three changes, one rolled back from History, and only that one goes back`, async () => {
    const { page, fake } = session
    await page.bringToFront()
    expect(anchor, 'goal 5 left its saved change as the anchor').toBeDefined()
    // Three changes from the command line, each its own change set.
    await tabToLine(page)
    const changes = [
      'cas.header.settings set setting text.name value "Prefs"',
      `${NOTE} set setting appearance.opacity value 60`,
      'cas.header.map set setting text.name value "Atlas"',
    ]
    for (const command of changes) await runCommand(session, command)
    await expect.poll(() => capsule(page, NOTE).evaluate(e => getComputedStyle(e).opacity)).toBe('0.6')
    const log = fake.world.log.length
    // History, by its header tab; the entry before the three changes has Roll back to here….
    await showPage(page, 'cas.header.history', HISTORY)
    const rows = page.locator(`[data-capsule-id="${LIST}"] li.history-entry`)
    await expect.poll(() => rows.count()).toBe(log)
    const control = word('cas.history.rollback.label').replace('{revision}', String(anchor))
    await tabUntil(page, label => document.activeElement?.getAttribute('aria-label') === label, control, control)
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: word('cas.history.rollback.title').replace('{revision}', String(anchor)) })
    await panel.waitFor()
    expect(await panel.evaluate(e => e.contains(document.activeElement)), 'focus is in the dialog').toBe(true)
    await expect.poll(() => panel.getByRole('checkbox').count()).toBe(3)
    const listed = await panel.locator('tbody tr').evaluateAll(list => list.map(row => row.dataset.key))
    expect([...listed].sort()).toEqual(['cas.floating', 'cas.header.map', 'cas.header.settings'])
    // From the close button, untick all but the note's row with Space, then Tab to Roll back and press Enter.
    await panel.getByRole('button', { name: word('keys.close') }).focus()
    for (const id of listed) {
      await page.keyboard.press('Tab')
      expect(await historyFocus(page)).toBe(`dialog:${id}`)
      if (id !== NOTE) await page.keyboard.press('Space')
    }
    expect(await panel.getByRole('checkbox').evaluateAll(boxes => boxes.map(box => box.checked)))
      .toEqual(listed.map(id => id === NOTE))
    await page.keyboard.press('Tab')
    expect(await historyFocus(page)).toBe('dialog:cas.rollback.save')
    await steady(session, 'the Roll back dialog')
    await page.keyboard.press('Enter')
    await expect.poll(() => fake.world.log.length).toBe(log + 1)
    expect(fake.changeSets().at(-1)).toMatchObject({ intent: `Roll back ${word(cas.capsules[NOTE].text.title_key)} to revision ${anchor}`,
      set: [], reset: [{ capsule: NOTE, setting: 'appearance.opacity', scope: 'personal', person: PERSON }] })
    // The dialog closes with focus back on its control; History's top entry is the rollback, by the person.
    await expect.poll(() => panel.count()).toBe(0)
    await expect.poll(() => historyFocus(page), 'focus returns to Roll back to here…').toBe(control)
    await expect.poll(() => rows.count()).toBe(log + 1)
    expect(await rows.first().locator('.history-intent').textContent())
      .toBe(`Roll back ${word(cas.capsules[NOTE].text.title_key)} to revision ${anchor}`)
    expect(await rows.first().locator('.history-maker').textContent()).toBe(PERSON)
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    // Only the note went back: both tabs keep their new names, and on Home the note's opacity is back.
    expect(await capsule(page, 'cas.header.settings').textContent()).toContain('Prefs')
    expect(await capsule(page, 'cas.header.map').textContent()).toContain('Atlas')
    await showPage(page, 'cas.header.home', HOME)
    await capsule(page, NOTE).waitFor()
    await expect.poll(() => capsule(page, NOTE).evaluate(e => getComputedStyle(e).opacity)).toBe('1')
    await steady(session, 'after the rollback')
  })
})
