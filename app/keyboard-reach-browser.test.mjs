// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 IMP-0018 TST-0016
// @vitest-environment node
// Ticket 2287 spec, in the built app against a fake store with CAS's emitted image, driven with the keyboard alone
// (a pointer counter proves no pointer press reaches the page). At 1440 px it walks the Home, Settings and
// Help pages and, for a header tab, a navigation item, a page body capsule and a setting field, Tabs to the capsule,
// opens its menu with the context-menu key and with Shift+F10, moves through the entries with ArrowDown and ArrowUp
// (wrapping as the menu does), enters the Move submenu with ArrowRight and with Enter, and leaves it with ArrowLeft and
// with the Back entry; it activates Fold, Help, Rename, Settings and each Move entry with Enter and checks each effect;
// it checks Escape closes only the topmost layer (submenu, then menu, then a dialog) with focus back where it was; and
// it checks a keyboard move cancelled with Escape puts the capsule back exactly and saves nothing.
// Goal 8 adds the Gallery, Map and History pages and the bottom bar's command line: Tab and Shift+Tab each reach every
// tab stop the page has, each capsule's menu opens with Shift+F10 and Escape returns focus to it.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { STORE, fakeStore } from './src/fixtures/store'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const heights = { 1440: 900 }
// A profile token the fake host accepts for person-state writes (fixtures/store.ts's TOKEN), as float-move-browser does.
const PERSON = 'ann'
const outDir = tempFolder('keyboard-reach')
let server, browser, origin, cas

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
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
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// The image's word for Back: a text key named back, else any word that is exactly "Back". A missing word is the first
// expected failure: the ticket needs a Back entry and the catalogue has no word for one yet (the lead's design call).
// The submenu's Back entry reads cas.menu.back (src/menu.tsx); other keys end in back too (cas.branch.back, REQ-0015).
const backWord = () => word('cas.menu.back')
// The catalogue default of content.menu.items, in order, minus its separator (src/menu.tsx draws every action).
const labels = () => ['settings', 'move', 'fold', 'rename', 'help', 'hide'].map(action => word(`action.${action}.label`))

// The app against the fake store, as menu-browser.test.mjs routes it. Every pointer press is counted, so a test that
// means to use the keyboard alone can prove it did.
async function open(width, { image = cas, history } = {}) {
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
  // The store's world revision is its newest History entry's, so a change set the page saves (opening the bottom bar saves
  // its opening counts, goal 12d) comes after it.
  const fake = fakeStore({ image, values: [], history, revision: history?.at(-1)?.revision })
  await page.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url().replace(origin, STORE),
      { method: request.method(), headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
  })
  await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator('[data-capsule-id="cas.app"]').waitFor()
  return { page, errors, fake }
}

// The capsule holding focus, the focused menu entry's text, and how many pointer events the page saw.
const focused = page => page.evaluate(() => document.activeElement?.closest?.('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? null)
const menuFocus = page => page.evaluate(() => document.activeElement?.getAttribute('role') === 'menuitem' ? document.activeElement.innerText.trim() : '')
const pointers = page => page.evaluate(() => window.__pointerEvents)
const menus = page => page.getByRole('menu')
const dialogs = page => page.getByRole('dialog')
// Where a capsule is drawn: its nearest enclosing capsule, whether it floats, and its box.
const place = (page, id) => page.evaluate(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return null
  const box = element.getBoundingClientRect()
  return { parent: element.parentElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? null,
    floating: element.dataset.floating === 'true', box: [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)] }
}, id)
const box = (page, id) => page.locator(`[data-capsule-id="${id}"]`).boundingBox()
// A box once it holds still for two readings 200 ms apart: under a loaded full run the page can still be settling its
// layout when the capsule first has focus, which moved the floating capsule 104 px between two readings.
async function settledBox(page, id) {
  let last = await box(page, id)
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(200)
    const now = await box(page, id)
    if (JSON.stringify(now) === JSON.stringify(last)) return now
    last = now
  }
  throw Error(`${id} never held still`)
}

// Tab until the capsule holds focus, as a keyboard-only person would.
async function tabTo(page, id, limit = 90) {
  for (let i = 0; i < limit; i++) {
    if (await focused(page) === id) return
    await page.keyboard.press('Tab')
  }
  throw Error(`Tab never reached ${id}; focus is on ${await focused(page)}`)
}
// Show a page the way the keyboard does: Tab to its header tab and activate it with Enter.
async function showPage(page, tab, pageId) {
  await tabTo(page, tab)
  await page.keyboard.press('Enter')
  await page.locator(`[data-capsule-id="${pageId}"]`).waitFor()
}
async function openMenu(page, key = 'Shift+F10') {
  await page.keyboard.press(key)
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
// Open the Move submenu of the open menu and focus its entry at index (0-based, separators and the Back entry excluded:
// ticket 2287 draws Back first in every submenu, and Back is not a Move entry).
async function focusMoveEntry(page, index) {
  await focusEntry(page, word('action.move.label'))
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => menus(page).count()).toBe(2)
  await page.keyboard.press('Home')
  // Home lands on Back; step past it to the first entry this list moves with.
  await page.keyboard.press('ArrowDown')
  for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown')
}

// Done 1: one capsule of each kind on each page, opened with the context-menu key and Shift+F10, arrows wrapping, and
// the Move submenu in and out with ArrowRight and ArrowLeft.
const surfaces = [
  { tab: 'cas.header.home', page: 'cas.pages.home',
    capsules: ['cas.header.home', 'cas.navigation.home', 'cas.pages.home.text'] },
  { tab: 'cas.header.settings', page: 'cas.pages.settings',
    capsules: ['cas.header.settings', 'cas.navigation.settings', 'cas.pages.settings.text', 'cas.pages.settings.note-opacity'] },
  { tab: 'cas.header.help', page: 'cas.pages.support',
    capsules: ['cas.header.help', 'cas.navigation.help', 'cas.pages.support.text'] },
]
for (const width of [1440]) test(`at ${width} px the keyboard opens every capsule kind's menu on Home, Settings and Help`, async () => {
  const { page, errors } = await open(width)
  try {
    const names = labels()
    for (const surface of surfaces) {
      await showPage(page, surface.tab, surface.page)
      for (const id of surface.capsules) {
        await tabTo(page, id)
        for (const key of ['ContextMenu', 'Shift+F10']) {
          await openMenu(page, key)
          expect(await menus(page).count(), `${id}: one menu`).toBe(1)
          const items = menus(page).first().getByRole('menuitem')
          // Ticket 2529: a docked capsule with a pop-out machine ends its menu with Pop out. Ticket 2580: Layouts follows Move.
          const popOut = await page.evaluate(id => window.capsuleMachines?.()[id]?.pop_out, id)
          const listed = [...names.slice(0, 2), word('cas.layouts.title'), ...names.slice(2)]
          const entries = popOut ? [...listed, word('cas.menu.pop_out')] : listed
          expect(await items.count(), `${id}: every default entry`).toBe(entries.length)
          expect((await menuFocus(page)).startsWith(names[0]), `${id}: the first entry holds focus`).toBe(true)
          // Up from the first wraps to the last; Down from the last wraps to the first.
          await page.keyboard.press('ArrowUp')
          expect((await menuFocus(page)).startsWith(entries.at(-1)), `${id}: ArrowUp wraps`).toBe(true)
          await page.keyboard.press('ArrowDown')
          expect((await menuFocus(page)).startsWith(names[0]), `${id}: ArrowDown wraps`).toBe(true)
          await page.keyboard.press('ArrowDown')
          expect((await menuFocus(page)).startsWith(names[1]), `${id}: ArrowDown steps on`).toBe(true)
          await page.keyboard.press('ArrowUp')
          expect((await menuFocus(page)).startsWith(names[0]), `${id}: ArrowUp steps back`).toBe(true)
          // The Move submenu opens with ArrowRight and ArrowLeft leaves it with focus on Move.
          await focusEntry(page, names[1])
          await page.keyboard.press('ArrowRight')
          await expect.poll(() => menus(page).count()).toBe(2)
          expect(await menus(page).nth(1).evaluate(element => element.contains(document.activeElement))).toBe(true)
          await page.keyboard.press('ArrowLeft')
          await expect.poll(() => menus(page).count()).toBe(1)
          expect((await menuFocus(page)).startsWith(names[1]), `${id}: ArrowLeft returns to Move`).toBe(true)
          await page.keyboard.press('Escape')
          await expect.poll(() => menus(page).count()).toBe(0)
          expect(await focused(page), `${id}: Escape returns focus`).toBe(id)
        }
      }
    }
    expect(await pointers(page), 'no pointer events reached the page').toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Done 1: the Back entry leaves the Move submenu for the Move item, as ArrowLeft does.
for (const width of [1440]) test(`at ${width} px the Move submenu has a Back entry that steps out to Move`, async () => {
  const { page, errors } = await open(width)
  try {
    const back = backWord(), move = word('action.move.label')
    expect(back, 'CAS names the Back entry: a text key whose word is Back').toBeTruthy()
    await tabTo(page, 'cas.navigation.home')
    await openMenu(page)
    // ArrowLeft leaves the submenu first, so the Back check below is a second way out.
    await focusEntry(page, move)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => menus(page).count()).toBe(2)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => menus(page).count()).toBe(1)
    expect((await menuFocus(page)).startsWith(move)).toBe(true)
    // Enter opens the submenu too; the Back entry leaves it and focus returns to Move.
    await page.keyboard.press('Enter')
    await expect.poll(() => menus(page).count()).toBe(2)
    const submenu = menus(page).nth(1)
    expect(await submenu.getByRole('menuitem', { name: new RegExp(`^${escape(back)}\\b`) }).count(),
      'the Move submenu draws a Back entry').toBe(1)
    await page.keyboard.press('Home')
    for (let i = 0; i < 20 && !(await menuFocus(page)).startsWith(back); i++) await page.keyboard.press('ArrowDown')
    expect((await menuFocus(page)).startsWith(back), 'Tab-free: Home and ArrowDown reach Back').toBe(true)
    await page.keyboard.press('Enter')
    await expect.poll(() => menus(page).count()).toBe(1)
    expect((await menuFocus(page)).startsWith(move), 'Back returns focus to Move').toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => menus(page).count()).toBe(0)
    expect(await focused(page)).toBe('cas.navigation.home')
    expect(await pointers(page)).toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Done 1: Fold, Help, Rename and Settings each work from the keyboard and each returns focus to the capsule.
for (const width of [1440]) test(`at ${width} px Fold, Help, Rename and Settings work from the capsule menu`, async () => {
  // Issue #659: the side bar holds the tabs and the thickness field's setting, and CAS ships it unfoldable; this copy
  // lets it fold so the menu's Fold has something to do.
  const image = structuredClone(cas)
  setFixed(image.capsules['cas.sidebar'], 'behaviour.foldable', true)
  const { page, errors } = await open(width, { image })
  try {
    const tab = 'cas.sidebar'
    const tabShown = () => page.locator('[data-capsule-id="cas.navigation.home"]').count()
    await tabTo(page, tab)
    // Fold: the bar's tabs go; Fold again brings them back.
    await openMenu(page)
    await focusEntry(page, word('action.fold.label'))
    await page.keyboard.press('Enter')
    await expect.poll(tabShown).toBe(0)
    expect(await focused(page), 'Fold keeps focus on the capsule').toBe(tab)
    await openMenu(page)
    await focusEntry(page, word('action.fold.label'))
    await page.keyboard.press('Enter')
    await expect.poll(tabShown).toBe(1)
    expect(await focused(page)).toBe(tab)
    // Help: its panel opens and Escape closes it back to the capsule.
    await openMenu(page)
    await focusEntry(page, word('action.help.label'))
    await page.keyboard.press('Enter')
    const help = dialogs(page).and(page.getByRole('dialog', { name: word('cas.help.title') }))
    await expect.poll(() => help.count()).toBe(1)
    expect(await menus(page).count()).toBe(0)
    expect(await help.evaluate(element => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => help.count()).toBe(0)
    expect(await focused(page)).toBe(tab)
    // Rename: the name field takes focus; Escape closes back to the capsule.
    await openMenu(page)
    await focusEntry(page, word('action.rename.label'))
    await page.keyboard.press('Enter')
    await expect.poll(() => dialogs(page).count()).toBe(1)
    expect(await page.evaluate(() => document.activeElement?.tagName), 'the rename field takes focus').toBe('INPUT')
    await page.keyboard.press('Escape')
    await expect.poll(() => dialogs(page).count()).toBe(0)
    expect(await focused(page)).toBe(tab)
    // Settings: its dialog lists this capsule's field; Escape closes back to the capsule.
    await openMenu(page)
    await focusEntry(page, word('action.settings.label'))
    expect(await menus(page).first().getByRole('menuitem', { name: new RegExp(`^${escape(word('action.settings.label'))}`) })
      .getAttribute('aria-disabled'), 'Settings is enabled for a capsule with a field').toBeNull()
    await page.keyboard.press('Enter')
    const settings = dialogs(page)
    await expect.poll(() => settings.count()).toBe(1)
    expect(await settings.locator('[data-capsule-id="cas.pages.settings.navigation-thickness"]').count()).toBe(1)
    await page.keyboard.press('Escape')
    await expect.poll(() => settings.count()).toBe(0)
    expect(await focused(page)).toBe(tab)
    expect(await pointers(page)).toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Done 1: every Move entry, activated with Enter, puts the capsule in its new place (a place, an order step or a swap).
for (const width of [1440]) test(`at ${width} px each Move entry activated with Enter moves the capsule`, async () => {
  const id = 'cas.navigation.home'
  // Count the Move entries once, on a throwaway page.
  const probe = await open(width)
  let count
  try {
    await tabTo(probe.page, id)
    await openMenu(probe.page)
    await focusMoveEntry(probe.page, 0)
    // Every entry that moves the capsule, not the Back entry ticket 2287 draws first in the submenu.
    count = await menus(probe.page).nth(1).getByRole('menuitem')
      .evaluateAll(entries => entries.filter(entry => entry.dataset.index !== '-1').length)
  } finally { await probe.page.close() }
  expect(count, 'the Move submenu has entries').toBeGreaterThan(0)
  for (let index = 0; index < count; index++) {
    const { page, errors, fake } = await open(width)
    try {
      await tabTo(page, id)
      const before = await place(page, id)
      await openMenu(page)
      await focusMoveEntry(page, index)
      const entry = await menuFocus(page)
      const swap = await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup') === 'menu')
      if (swap) {
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => menus(page).count()).toBe(3)
        // The partner list is a submenu too, so ticket 2287's Back is its first entry: step past it to the partners.
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
      } else await page.keyboard.press('Enter')
      await expect.poll(() => fake.changeSets().length, `${entry}: saved through the store`).toBeGreaterThan(0)
      // A refusal is drawn on the capsule as an alert; an accepted move shows none.
      expect(await page.locator('[role="alert"]').allTextContents(), `${entry}: the store accepted the move`).toEqual([])
      await expect.poll(async () => {
        const now = await place(page, id)
        return now === null || JSON.stringify(now) !== JSON.stringify(before) ? 'moved' : JSON.stringify(now)
      }, `${entry}: drawn in its new place`).toBe('moved')
      // The keyboard stays on the capsule it moved.
      if (await page.locator(`[data-capsule-id="${id}"]`).count())
        await expect.poll(() => focused(page), `${entry}: focus stays on the capsule`).toBe(id)
      expect(await pointers(page)).toBe(0)
      expect(errors).toEqual([])
    } finally { await page.close() }
  }
})

// Done 2: Escape closes only the topmost layer each time, and focus returns where it was.
for (const width of [1440]) test(`at ${width} px Escape closes the submenu, then the menu, then a dialog it opened`, async () => {
  const { page, errors } = await open(width)
  try {
    const id = 'cas.navigation.home', move = word('action.move.label')
    await tabTo(page, id)
    await openMenu(page)
    await focusMoveEntry(page, 0)
    // 1. the submenu closes, focus back on Move.
    await page.keyboard.press('Escape')
    await expect.poll(() => menus(page).count()).toBe(1)
    expect((await menuFocus(page)).startsWith(move), 'only the submenu closed').toBe(true)
    // 2. the menu closes, focus back on the capsule.
    await page.keyboard.press('Escape')
    await expect.poll(() => menus(page).count()).toBe(0)
    expect(await focused(page)).toBe(id)
    // 3. a dialog the menu opened closes, focus back on the capsule. The side bar (issue #659: it holds the navigation)
    // has a setting field, so its Settings item opens a dialog too.
    const dialogCapsule = 'cas.sidebar'
    await tabTo(page, dialogCapsule)
    for (const action of ['help', 'rename', 'settings']) {
      await openMenu(page)
      await focusEntry(page, word(`action.${action}.label`))
      await page.keyboard.press('Enter')
      await expect.poll(() => dialogs(page).count(), `${action}: its dialog opened`).toBe(1)
      expect(await menus(page).count(), `${action}: the menu gave way to its dialog`).toBe(0)
      await page.keyboard.press('Escape')
      await expect.poll(() => dialogs(page).count(), `${action}: Escape closed its dialog`).toBe(0)
      expect(await focused(page), `${action}: focus returns to the capsule`).toBe(dialogCapsule)
    }
    expect(await pointers(page)).toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Done 3: a keyboard move cancelled with Escape goes back exactly and saves nothing.
for (const width of [1440]) test(`at ${width} px a keyboard move cancelled with Escape goes back and saves nothing`, async () => {
  const { page, errors, fake } = await open(width)
  try {
    const id = 'cas.floating', move = word('cas.app.move')
    await tabTo(page, id)
    let onGrip = false
    for (let i = 0; i < 4 && !onGrip; i++) {
      await page.keyboard.press('Tab')
      onGrip = await page.evaluate(name => document.activeElement?.tagName === 'BUTTON' &&
        document.activeElement.getAttribute('aria-label') === name, move)
    }
    expect(onGrip, 'Tab reaches the floating capsule\'s move grip').toBe(true)
    const before = await settledBox(page, id)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowDown')
    const moved = await box(page, id)
    expect([moved.x - before.x, moved.y - before.y], 'the arrow keys started the move').toEqual([-10, 10])
    await page.keyboard.press('Escape')
    expect(await box(page, id), 'Escape puts the capsule back exactly').toEqual(before)
    await page.waitForTimeout(900)
    expect(fake.changeSets(), 'a cancelled move saves nothing').toEqual([])
    expect(await pointers(page)).toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Goal 8: on the Gallery, Map and History pages, with the bottom bar opened by keyboard so its command line is drawn,
// a lap of Tab alone visits every tab stop the DOM draws on the way: every element it makes sequentially focusable
// (tabIndex 0 or more), drawn and not disabled, and nothing else; a lap of Shift+Tab alone does the same backwards. aria-disabled controls stay tab stops, as a refused Restore does. Roving rows
// and items (tabIndex -1: the Map tree's other rows, menu entries, docked move grips) are reached by arrow keys inside
// their widget, so they aren't tab stops. Then each capsule Tab reached opens its menu with Shift+F10 and Escape returns
// focus to it. The Map's tree is one tab stop, its current row, whose Restore and Zoom in are tab stops; typing into the
// search and End in the tree make the hidden note that row, so Restore is one. History holds one of the person's own
// setting saves, so Undo is one; a "Roll back to here..." control is held to the same rule wherever one is drawn.
// Every tab stop on the page, each tagged with a key that names it, in document order.
const tabStops = page => page.evaluate(() => {
  const describe = element => {
    const capsule = element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? '-'
    const label = element.getAttribute('aria-label') || element.labels?.[0]?.textContent || element.textContent || ''
    const role = element.getAttribute('role')
    if (element.hasAttribute('data-zone-for')) return `zone ${element.getAttribute('data-zone-for')}`
    return `${capsule} ${element.tagName.toLowerCase()}${role ? `[${role}]` : ''}` +
      `${element.hasAttribute('data-capsule-id') ? '' : ` "${label.trim().replace(/\s+/g, ' ').slice(0, 40)}"`}`
  }
  window.__describe = describe
  const seen = new Map()
  return [...document.querySelectorAll('*')].filter(element => element.tabIndex >= 0 && !element.matches(':disabled') &&
      !element.closest('[inert]') && element.checkVisibility({ visibilityProperty: true }) &&
      element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0 &&
      (element.matches('a[href], button, input, select, textarea, summary, [contenteditable="true"]') || element.hasAttribute('tabindex')))
    .map(element => {
      const base = describe(element), n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      element.__reachKey = n === 1 ? base : `${base} #${n}`
      return element.__reachKey
    })
})
// The key of the element holding focus: its tag from tabStops, or a description when it wasn't one.
const focusKey = page => page.evaluate(() => {
  const element = document.activeElement
  if (!element || element === document.body || element === document.documentElement) return null
  return element.__reachKey ?? `untagged ${window.__describe?.(element) ??
    `${element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')} ${element.tagName.toLowerCase()}`}`
})
// One lap of key from the document: every element focus lands on, in order, until it comes back round, every tab
// stop the DOM drew on the way (a bar that opens on focus draws its controls only while it holds focus), and every bar
// slot focus was inside.
async function lap(page, key, limit) {
  await page.evaluate(() => { document.activeElement?.blur?.() })
  const visited = [], drawn = new Set(await tabStops(page)), slots = new Set()
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press(key)
    for (const stop of await tabStops(page)) drawn.add(stop)
    const at = await focusKey(page)
    if (at === null) { if (visited.length) return { visited, drawn, slots }; continue }
    if (at === visited[0]) return { visited, drawn, slots }
    visited.push(at)
    const slot = await page.evaluate(() => document.activeElement?.closest('[data-slot-for]')?.getAttribute('data-slot-for'))
    if (slot) slots.add(slot)
  }
  throw Error(`${key} did not come back round in ${limit} presses: ${visited.join(', ')}`)
}
const shownPages = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))
// Tab, from wherever focus is, to the element matching selector, within two laps of the page's elements.
async function tabToElement(page, selector) {
  const limit = 2 * await page.evaluate(() => document.querySelectorAll('[tabindex], button, input, select, textarea, a[href]').length) + 4
  for (let i = 0; i < limit; i++) {
    if (await page.evaluate(selector => document.activeElement?.matches(selector) === true, selector)) return
    await page.keyboard.press('Tab')
  }
  throw Error(`Tab never reached ${selector}; focus is on ${await focusKey(page)}`)
}
const goal8 = [
  { tab: 'cas.header.gallery', page: 'cas.pages.showcase', must: [] },
  { tab: 'cas.header.map', page: 'cas.pages.map', search: 'cas.floating',
    must: [() => word('action.restore.label'), () => word('cas.map.zoom_in'), () => word('cas.map.search')] },
  { tab: 'cas.header.history', page: 'cas.pages.revisions', must: [() => 'Undo revision 4'] },
]
for (const width of [1440]) test(`at ${width} px Tab and Shift+Tab reach every control on the Gallery, Map, History and the command line, and every capsule's menu opens by Shift+F10`, async () => {
  const image = structuredClone(cas)
  // A hidden note gives the Map a Restore; the person's own setting save gives History an Undo.
  setFixed(image.capsules['cas.floating'], 'placement.shown', false)
  const saved = { revision: 4, name: 'settings', made_by: { kind: 'person', id: PERSON }, saved_ms: Date.UTC(2026, 10, 7, 9, 0),
    intent: 'Save navigation thickness', counts: { put: 0, delete: 0, set: 1, reset: 0, text: 0, state: 0, themes: 0, catalogues: 0, types: 0 } }
  const { page, errors, fake } = await open(width, { image, history: [saved] })
  const unreached = []
  try {
    for (const surface of goal8) {
      await tabToElement(page, `[data-capsule-id="${surface.tab}"]`)
      await page.keyboard.press('Enter')
      await expect.poll(() => shownPages(page)).toEqual([surface.page])
      // The bottom bar opens by Enter on its closed strip; its command line is then drawn.
      const bar = page.locator('[data-capsule-id="cas.bar.bottom"]')
      // Opening it saves its opening count (goal 12d) and the page reads the store back; that read redraws the app in place,
      // so the controls the laps count are the ones already drawn (a new tree mid-lap replaced them, failing main twice).
      if (await bar.getAttribute('data-state') !== 'open') {
        const saves = fake.changeSets().length
        await page.evaluate(() => { window.__drawnApp = document.querySelector('[data-capsule-id="cas.app"]') })
        await tabToElement(page, '[data-capsule-id="cas.bar.bottom"]')
        await page.keyboard.press('Enter')
        await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
        await expect.poll(() => fake.changeSets().length, `${surface.page}: opening the bottom bar saves its count`).toBeGreaterThan(saves)
        await expect.poll(() => fake.procedures().lastIndexOf('setting_values') > fake.procedures().lastIndexOf('apply_change_set'),
          `${surface.page}: the page reads the store back after the save`).toBe(true)
        await expect.poll(() => bar.getAttribute('data-state')).toBe('open')
      }
      if (surface.search) {
        await tabToElement(page, '[data-map-search]')
        await page.keyboard.type(surface.search)
        // The search keeps the note and its ancestors; End, the tree's own key, makes the note the row Tab reaches.
        await expect.poll(() => page.locator('[data-map-row]').evaluateAll(rows => rows.map(row => row.dataset.mapRow)))
          .toEqual(['cas.app', 'cas.pages.home', surface.search])
        await tabToElement(page, '[data-map-row][tabindex="0"]')
        await page.keyboard.press('End')
        await expect.poll(() => page.locator('[data-map-row][tabindex="0"]').getAttribute('data-map-row')).toBe(surface.search)
      }
      if (surface.page === 'cas.pages.revisions') await page.locator('.history-undo').first().waitFor()
      const stops = await tabStops(page)
      expect(stops.length, `${surface.page}: one key per tab stop`).toBe(new Set(stops).size)
      expect(stops.some(stop => stop.startsWith('cas.bar.bottom.command input')), `${surface.page}: the command field is a tab stop`).toBe(true)
      for (const name of surface.must.map(get => get()))
        expect(stops.some(stop => stop.includes(`"${name}`)), `${surface.page}: ${name} is a tab stop`).toBe(true)
      const limit = 3 * stops.length + 6
      await page.evaluate(() => { window.__lapApp = document.querySelector('[data-capsule-id="cas.app"]') })
      const forward = await lap(page, 'Tab', limit)
      const backward = await lap(page, 'Shift+Tab', limit)
      expect(await page.evaluate(() => window.__lapApp.isConnected), `${surface.page}: nothing redrew the app during the laps`).toBe(true)
      expect(await page.evaluate(() => window.__drawnApp.isConnected), `${surface.page}: the bar's save and its read redrew the app in place`).toBe(true)
      // Tab alone reaches every tab stop the DOM draws on its lap, and Shift+Tab alone reaches every stop it draws on its
      // own, the same as Tab backwards. A hidden bar's zone opens the bar when focus reaches it and hands focus into it
      // (src/frame.tsx): going forward to the bar itself, going backward to the bar's last control. So the zone is
      // reached when focus went inside the bar's slot on that lap.
      for (const [key, { visited, drawn, slots }] of [['Tab', forward], ['Shift+Tab', backward]]) {
        const reached = stop => visited.includes(stop) || (stop.startsWith('zone ') && slots.has(stop.slice(5)))
        const missed = [...drawn].filter(stop => !reached(stop)), extra = visited.filter(stop => !drawn.has(stop))
        if (missed.length || extra.length) unreached.push({ page: surface.page, key, missed, extra })
      }
      // Each capsule Tab reached: Shift+F10 opens its menu and Escape gives focus back to it.
      const capsules = forward.visited.filter(stop => !stop.includes('"')).map(stop => stop.split(' ')[0])
      expect(capsules.length, `${surface.page}: Tab reached capsules`).toBeGreaterThan(3)
      for (const id of capsules) {
        await tabToElement(page, `[data-capsule-id="${id}"]`)
        await page.keyboard.press('Shift+F10')
        await expect.poll(() => menus(page).count(), `${surface.page}: Shift+F10 opens ${id}'s menu`).toBe(1)
        await page.keyboard.press('Escape')
        await expect.poll(() => menus(page).count()).toBe(0)
        expect(await page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id')),
          `${surface.page}: Escape returns focus to ${id} itself`).toBe(id)
      }
    }
    expect(unreached, 'every tab stop is reached by Tab and by Shift+Tab, and nothing else is').toEqual([])
    expect(await pointers(page), 'no pointer events reached the page').toBe(0)
    expect(errors).toEqual([])
  } finally { await page.close() }
})
