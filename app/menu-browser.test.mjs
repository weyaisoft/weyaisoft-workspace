// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0032 REQ-0036 ARC-0012 ARC-0015 IMP-0012 IMP-0018 TST-0016
// @vitest-environment node
// trace: REQ-0031 IMP-0016 TST-0015
// Ticket 1517 real-browser acceptance tests: CAS's default menu (menus.default, the catalogue default of every capsule's
// interaction.menu) opens on CAS's navigation bar by right-click, the context-menu key and Shift+F10, at 1440 px.
// It sits at the pointer or anchored to the capsule as content.menu.opens says, stays inside the viewport,
// keeps the frame still, draws its parts through the theme, and its Fold and Help items work. Run by npm test; it
// builds the app into a temporary folder and needs the same browser as screen-check.mjs. On main nothing opens a menu,
// so each test fails at its first menu query. The labels and the disabled reason use the text keys src/menu.test.tsx
// names: action.<action>.label for an action without its own label_key, and action.unavailable.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setFixed } from './src/fixtures/compiled'
import { PROFILE, STORE, fakeStore, stored } from './src/fixtures/store'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const outDir = tempFolder('menu-browser')
let server, browser, origin, cas

// Ticket 2246: the runner renders in DejaVu Sans, so these runs force that face. The face is loaded from the
// committed test-fonts/DejaVuSans.ttf bytes into the page's own font set, not from the host's fonts: the Ubuntu
// runner, a seat's container (whose Chromium has its own font set) and Windows (no fontconfig, no DejaVu installed)
// all get the same face. The app's entry script waits for it, so the first frame already uses DejaVu and a font swap
// cannot masquerade as the layout shift under test.
const fontsDir = join(dirname(fileURLToPath(import.meta.url)), 'test-fonts')
let fontData

beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  // CAS's docked navigation bar is now the shell's side bar, which hides its title and doesn't fold; here it shows and
  // folds, as the navigation bar did, so its menu is the one under test.
  setFixed(cas.capsules[NAV], 'appearance.show_title', true)
  setFixed(cas.capsules[NAV], 'behaviour.foldable', true)
  fontData = (await readFile(join(fontsDir, 'DejaVuSans.ttf'))).toString('base64')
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

const heights = { 1440: 900 }
const word = key => cas.text['en-GB'][key]?.text
// The catalogue default of content.menu.items, which menus.default takes (capsuleer-schemas/catalogue/settings.json).
const NAV = 'cas.sidebar'
const actions = ['settings', 'move', 'fold', 'rename', 'help', 'hide']
const working = ['settings', 'fold', 'help']
function labels() {
  for (const key of [...actions.map(name => `action.${name}.label`), 'action.unavailable'])
    expect(word(key), `CAS's text table names ${key}`).toBeTypeOf('string')
  return actions.map(name => word(`action.${name}.label`))
}
// Changes menus.default's own settings in a copy of CAS. Ticket 2529: a capsule with a pop-out machine ends its menu
// with Pop out, so these copies turn the navigation's off and its menu holds only the items under test.
function withMenu(values) {
  const fixture = structuredClone(cas), menu = fixture.capsules['menus.default']
  for (const [key, value] of Object.entries(values)) setFixed(menu, key, value)
  setFixed(fixture.capsules[NAV], 'behaviour.pop_out', false)
  return fixture
}

// Resolves only when the browser has the font; rejects (NetworkError) when it lacks it. This is the gate's negative
// half: it must refuse a family the browser does not have.
function installed(page, family) {
  return page.evaluate(family => new FontFace('ticket2246-font-check', `local("${family}")`).load().then(() => true), family)
}

// The gate's positive half: the committed face really parses and loads from its bytes in this browser.
function loadDejaVu(page) {
  return page.evaluate(async b64 => {
    const face = new FontFace('DejaVu Sans', Uint8Array.from(atob(b64), c => c.charCodeAt(0)))
    await face.load()
    return face.status
  }, fontData)
}

// Adds the committed face to the page before the first render and forces the family. window.ticket2246Font resolves
// when the face is loaded, so the route below can hold the app's entry script until the first frame can use it.
function useDejaVu(page) {
  return page.addInitScript(b64 => {
    const face = new FontFace('DejaVu Sans', Uint8Array.from(atob(b64), c => c.charCodeAt(0)))
    document.fonts.add(face)
    window.ticket2246Font = face.load().then(() => face.status)
    const style = document.createElement('style')
    style.textContent = '* { font-family: "DejaVu Sans" !important; }'
    // An init script runs before the document has a head, so attach the style at the first mutation that gives it one.
    const attach = () => {
      const root = document.head ?? document.documentElement
      if (!root) return false
      root.append(style)
      return true
    }
    if (!attach()) {
      const observer = new MutationObserver(() => { if (attach()) observer.disconnect() })
      observer.observe(document, { childList: true, subtree: true })
    }
  }, fontData)
}

async function open(width, fixture = cas, values, runnerLike = false, prepare) {
  const page = await browser.newPage({ viewport: { width, height: heights[width] }, deviceScaleFactor: 1 })
  // Ticket 2366: a test may add its own init script before the page loads.
  await prepare?.(page)
  if (runnerLike) {
    // The committed face is in the page's font set before the first render, so the forced family never falls back.
    await useDejaVu(page)
    // Ticket 2246: slow the renderer rather than extending any test/action/poll deadline.
    const cpu = await page.context().newCDPSession(page)
    await cpu.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    if (runnerLike === 'deferred') await page.addInitScript(() => {
      // Capture readiness synchronously: another protocol round-trip could let the pending grip render finish
      // and hide the race. The geometry oracle must not expose the pre-grip header as a ready frame.
      let boxes
      Object.defineProperty(window, 'capsuleBoxes', { configurable: true,
        get: () => boxes,
        set(value) {
          boxes = value
          const title = document.querySelector('[data-capsule-id="cas.header.title"]')
          if (title && !window.ticket2246Ready) window.ticket2246Ready = {
            width: title.getBoundingClientRect().width, grip: !!title.querySelector('[data-docked-grip]') }
        },
      })
      // Fault injection: deliver scheduler messages after two rendering opportunities, as on a busy renderer.
      // Neither capsule data nor the geometry oracle changes. Readiness must follow the frame's condition.
      const Native = window.MessageChannel, descriptor = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')
      window.MessageChannel = class extends Native {
        constructor() {
          super()
          const port = this.port1
          Object.defineProperty(port, 'onmessage', {
            get() { return descriptor.get.call(port) },
            set(callback) { descriptor.set.call(port, typeof callback !== 'function' ? callback : event => requestAnimationFrame(() =>
              requestAnimationFrame(() => callback.call(port, event)))) },
          })
        }
      }
    })
  }
  // keys.ts forgets the focused capsule when the window loses focus.
  await page.bringToFront()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // The fake store answers HTTP only, so the app's live-update socket (ticket 1741, Convex's sync socket) is refused and
  // the browser logs that handshake; the app shows its reconnect note instead. Every other console error still fails.
  const socket = new RegExp(`^WebSocket connection to '${origin.replace(/^http/, 'ws').replace(/[.]/g, '\\.')}/api/[^/']+/sync\\b`)
  // A store query the store refuses answers HTTP 560 (Convex's reply for a function that threw), which the browser logs
  // as a failed load; the fake refuses client_world (it holds no documents), and the app then saves unchecked.
  const refusal = message => /status of 560 /.test(message.text()) && message.location()?.url === `${origin}/api/query`
  page.on('console', message => {
    if (message.type() === 'error' && !socket.test(message.text()) && !refusal(message)) errors.push(message.text())
  })
  // Runner-like runs hold the app's entry script until the committed face has loaded, so the first frame renders in
  // DejaVu rather than swapping into it after geometry was published.
  let heldFont = !runnerLike
  await page.route('**/*', async route => {
    if (!route.request().url().startsWith(`${origin}/`)) return route.abort()
    if (!heldFont && /\.js(\?|$)/.test(route.request().url())) {
      heldFont = true
      await page.evaluate(() => window.ticket2246Font ?? document.fonts.ready)
    }
    return route.continue()
  })
  await page.route(`${origin}/__menu__.json`, route => route.fulfill({ json: fixture }))
  const store = values ? fakeStore({ image: fixture, values }) : undefined
  if (store) {
    await page.route(`${origin}/api/*`, async route => {
      const request = route.request(), response = await store.fetch(request.url().replace(origin, STORE),
        { method: request.method(), headers: request.headers(), body: request.postData() })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    })
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}`)
  } else await page.goto(`${origin}/?image=/__menu__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  // The app's own web fonts (Inter) load after the first frame and move the text; a box map taken before that differs.
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
  const nav = page.locator(`[data-capsule-id="${NAV}"]`)
  const heading = nav.locator(':scope > .capsule-heading')
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id') ??
    document.activeElement?.getAttribute('role') ?? document.activeElement?.tagName)
  const menus = page.getByRole('menu')
  const tabs = () => Promise.all(['home', 'settings', 'help'].map(tab => page.locator(`[data-capsule-id="cas.navigation.${tab}"]`).isVisible()))
  return { page, errors, nav, heading, focused, menus, tabs, store }
}
const frame = page => page.evaluate(() => window.capsuleBoxes().map(({ id, box }) => ({ id, box })))
// Issue #659: scrolling to the side bar at a phone's page foot moves the floating note, which is kept in view, in a later
// draw; the frame is read once it holds still across four animation frames.
const frames = page => page.evaluate(() => new Promise(resolve => {
  let left = 4
  const next = () => --left ? requestAnimationFrame(next) : resolve()
  requestAnimationFrame(next)
}))
async function toFoot(page) {
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(async () => { const was = JSON.stringify(await frame(page)); await frames(page); return JSON.stringify(await frame(page)) === was }).toBe(true)
}
const box = locator => locator.evaluate(element => element.getBoundingClientRect().toJSON())
const near = (a, b) => Math.abs(a - b) <= 2

// The error view is another surface of the same menu owner, including at deliberately invisible opacity.
for (const width of [1440]) for (const percent of [0, 50, 100])
  test(`menu error view retains owner opacity ${percent}% and keyboard exit at ${width}px`, async () => {
    const fixture = withMenu({ 'appearance.opacity': percent, 'design.parts': { menu: { base: { opacity: 25 } } },
      'content.menu.items': { items: [{ kind: 'action', action: 'help', label_key: 'missing.menu.label' }] } })
    const { page, nav, menus, errors } = await open(width, fixture)
    try {
      // Issue #659: on a phone the side bar, which holds the navigation, sits at the foot of the page; start there, so neither
      // the focus nor the error view scrolls the page and moves the floating note, which is kept in view.
      await toFoot(page)
      const before = await frame(page)
      await nav.focus(); await page.keyboard.press('Shift+F10')
      const error = page.getByRole('alert')
      await error.waitFor()
      expect(await error.textContent()).toContain('Missing text')
      expect(await error.evaluate(element => Number(getComputedStyle(element).opacity))).toBeCloseTo(0.25 * percent / 100)
      const rect = await box(error)
      expect(rect.width).toBeGreaterThan(0)
      expect(rect.height).toBeGreaterThan(0)
      expect(await error.evaluate(element => element === document.activeElement)).toBe(true)
      expect(await frame(page)).toEqual(before)
      await page.keyboard.press('Escape')
      expect(await error.count()).toBe(0)
      expect(await menus.count()).toBe(0)
      expect(await nav.evaluate(element => element === document.activeElement)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

for (const width of [1440]) for (const percent of [0, 50])
  test(`opened menu opacity ${percent}% survives outer and item animations at ${width}px`, async () => {
    const fixture = withMenu({ 'appearance.opacity': percent, 'design.parts': {
      menu: { base: { opacity: 25, animation: 'pulse' } }, item: { base: { opacity: 50, animation: 'pulse' } },
    } })
    const { page, nav, menus, errors } = await open(width, fixture)
    try {
      await nav.focus(); await page.keyboard.press('Shift+F10')
      await expect.poll(() => menus.count()).toBe(1)
      const menu = menus.first(), item = menu.getByRole('menuitem').first()
      for (const part of [menu, item]) await part.evaluate(element => {
        const animations = element.getAnimations()
        if (animations.length !== 1) throw Error(`expected one opacity animation, found ${animations.length}`)
        animations[0].pause(); animations[0].currentTime = 800
      })
      expect(await menu.evaluate(element => Number(getComputedStyle(element).opacity))).toBeCloseTo(0.6 * percent / 100)
      expect(await item.evaluate(element => Number(getComputedStyle(element).opacity))).toBeCloseTo(0.6)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

test('separator-only menus keep focus for Escape and submenu Left at 1440 px', async () => {
  const fixture = withMenu({ 'content.menu.items': { items: [{ kind: 'separator' }] } })
  const { page, nav, menus } = await open(1440, fixture)
  try {
    await nav.focus()
    await page.keyboard.press('Shift+F10')
    await expect.poll(() => menus.count()).toBe(1)
    expect(await menus.first().evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => menus.count()).toBe(0)
    expect(await nav.evaluate(element => element === document.activeElement)).toBe(true)
  } finally { await page.close() }

  const nested = withMenu({ 'content.menu.items': { items: [
    { kind: 'submenu', label_key: 'action.help.label', items: [{ kind: 'separator' }] }] } })
  const view = await open(1440, nested)
  try {
    await view.nav.focus()
    await view.page.keyboard.press('Shift+F10')
    await expect.poll(() => view.menus.count()).toBe(1)
    const parent = view.menus.first().getByRole('menuitem').first()
    for (const closeKey of ['ArrowLeft', 'Escape']) {
      await view.page.keyboard.press('ArrowRight')
      await expect.poll(() => view.menus.count()).toBe(2)
      expect(await view.menus.nth(1).evaluate(element => element === document.activeElement)).toBe(true)
      await view.page.keyboard.press(closeKey)
      await expect.poll(() => view.menus.count()).toBe(1)
      expect(await parent.evaluate(element => element === document.activeElement)).toBe(true)
    }
    await view.page.keyboard.press('Escape')
    expect(await view.nav.evaluate(element => element === document.activeElement)).toBe(true)
  } finally { await view.page.close() }
})
// Inside the viewport, with nothing spilling sideways from the page.
async function fits(page, menu, width) {
  const shown = await box(menu)
  expect(shown.left).toBeGreaterThanOrEqual(0)
  expect(shown.top).toBeGreaterThanOrEqual(0)
  expect(shown.right).toBeLessThanOrEqual(width)
  expect(shown.bottom).toBeLessThanOrEqual(heights[width])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  return shown
}

// The runner-like runs below are only evidence if the gate refuses a family the browser does not have.
test('[2246] the DejaVu Sans gate refuses a family this browser lacks', async () => {
  const page = await browser.newPage()
  try {
    await expect(installed(page, 'Ticket 2246 No Such Family')).rejects.toThrow()
    await expect(loadDejaVu(page)).resolves.toBe('loaded')
  } finally { await page.close() }
})

// Keep the original cases and run the complete failing scenario twenty times with runner-like rendering pressure.
// Fresh pages exercise initial rendering too: a settled page reused twenty times would miss the reported failure.
// Expected failure if the reported race recurs: the exact frame comparison catches the header title's 12 px growth
// and the following capsule's movement. Opening/closing the menu must retain the same baseline, without tolerance.
for (const { width, run } of [
  ...[1440].map(width => ({ width })),
  ...Array.from({ length: 20 }, (_, index) => ({ width: 1440, run: index + 1 })),
  { width: 1440, run: 'deferred' },
]) test(`at ${width} px a right-click on CAS's navigation opens the default menu at the pointer${run === 'deferred' ? ' [2246 deferred scheduler]' : run ? ` [2246 DejaVu CPU x6 run ${run}/20]` : ''}`, async () => {
  const { page, errors, heading, focused, menus } = await open(width, cas, undefined, run)
  try {
    if (run === 'deferred') {
      await page.waitForFunction(() => !!window.ticket2246Ready)
      const painted = await page.evaluate(() => window.ticket2246Ready)
      expect(painted.grip, 'movable header reserves its grip space before publishing geometry').toBe(true)
      expect((await box(page.locator('[data-capsule-id="cas.header.title"]'))).width).toBe(painted.width)
    }
    // Issue #659: on a phone the side bar sits at the foot of the page; start there, as the error view's test does.
    await toFoot(page)
    const before = await frame(page)
    // Issue #659: a point the heading itself is drawn at, found again before each right-click; the side bar's other
    // capsules cover parts of its heading's box.
    const onHeading = () => heading.evaluate(element => {
      const r = element.getBoundingClientRect()
      for (let y = r.top + 2; y < r.bottom - 1; y += 2) for (let x = r.left + 2; x < r.right - 1; x += 4)
        if (element.contains(document.elementFromPoint(x, y))) return { x, y }
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    let pointer = await onHeading()
    await page.mouse.click(pointer.x, pointer.y, { button: 'right' })
    await expect.poll(() => menus.count()).toBe(1)
    const menu = menus.first(), names = labels()
    expect(await menu.getAttribute('aria-label') ?? await menu.evaluate(element =>
      document.getElementById(element.getAttribute('aria-labelledby'))?.textContent)).toBe(word('capsule.menus.default.title'))
    // Every item in the catalogue default's order, with one separator before Hide. Ticket 2529: the docked navigation
    // has a pop-out machine, so an enabled Pop out ends the menu. Ticket 2580: Layouts follows Move.
    const items = menu.getByRole('menuitem'), order = [...names.slice(0, 2), word('cas.layouts.title'), ...names.slice(2)]
    expect(await items.count()).toBe(order.length + 1)
    for (const [index, name] of order.entries()) expect((await items.nth(index).innerText()).startsWith(name)).toBe(true)
    expect(await items.last().innerText()).toBe(word('cas.menu.pop_out'))
    expect(await items.last().getAttribute('aria-disabled')).not.toBe('true')
    expect(await menu.getByRole('separator').count()).toBe(1)
    // Its compiled field enables Settings; Fold and Help work too. Remaining actions explain why they are disabled.
    for (const [index, action] of actions.entries()) {
      const entry = items.nth(order.indexOf(names[index]))
      const said = await entry.evaluate(element => [element.textContent, ...(element.getAttribute('aria-describedby') ?? '')
        .split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '')].join(' '))
      expect(await entry.getAttribute('aria-disabled') === 'true', action).toBe(!working.includes(action))
      // Ticket 2745: Hide, like Rename, gives the store's reason without a store.
      expect(said.includes(word(['rename', 'hide'].includes(action) ? 'cas.setting.no_store' : 'action.unavailable')), action).toBe(!working.includes(action))
      // A target at least 24 px tall (WCAG 2.2).
      expect((await box(entry)).height).toBeGreaterThanOrEqual(24)
    }
    expect(await menu.innerText()).not.toMatch(/keys\.|menu\.|menus\.|_key/)
    expect(await items.first().evaluate(element => element === document.activeElement)).toBe(true)
    // At the pointer: a corner of the menu is on it, unless the viewport's edge moved the menu in.
    const shown = await fits(page, menu, width)
    expect(near(shown.left, pointer.x) || near(shown.right, pointer.x) || near(shown.right, width)).toBe(true)
    expect(near(shown.top, pointer.y) || near(shown.bottom, pointer.y) || near(shown.bottom, heights[width])).toBe(true)
    // The frame behind it doesn't move.
    expect(await frame(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect.poll(() => menus.count()).toBe(0)
    expect(await focused()).toBe(NAV)
    // A click outside the menu closes it too, and focus goes back to the bar.
    pointer = await onHeading()
    await page.mouse.click(pointer.x, pointer.y, { button: 'right' })
    await expect.poll(() => menus.count()).toBe(1)
    // A point on the home page's text that the menu doesn't cover.
    const away = await box(page.locator('[data-capsule-id="cas.pages.home.text"]')), covered = await box(menu)
    const spot = [[away.left + 4, away.top + 4], [away.right - 4, away.top + 4], [away.left + 4, away.bottom - 4], [away.right - 4, away.bottom - 4]]
      .find(([x, y]) => x < covered.left || x > covered.right || y < covered.top || y > covered.bottom)
    expect(spot).toBeDefined()
    await page.mouse.click(spot[0], spot[1])
    await expect.poll(() => menus.count()).toBe(0)
    expect(await focused()).toBe(NAV)
    expect(await frame(page)).toEqual(before)
    expect(errors).toEqual([])
    if (run) expect(await heading.evaluate(element => getComputedStyle(element).fontFamily)).toContain('DejaVu Sans')
  } finally { await page.close() }
})

// Ticket 2366: the right-click test above reads the frame as soon as window.capsuleBoxes answers and expects it not to
// move. CAS's floating note is placed from the content host's top, which its first measure does not have yet (it came out
// 140 px higher until a later frame corrected it), so under a slowed renderer that read could land in the gap. The
// frame the app reports from its first answer on must already have the note where it settles. Every run records the note's
// top from the page's start, in animation frames, and nothing may change once capsuleBoxes exists. The content host's top
// is not 0 at 1440 px either (the header sits above it), so the origin-0 place the first measure gives is wrong here too.
for (const run of Array.from({ length: 5 }, (_, index) => index + 1)) test(`[2366] at 1440 px cas.floating is in its place from the first frame capsuleBoxes answers [DejaVu CPU x6 run ${run}/5]`, async () => {
  const { page, errors } = await open(1440, cas, undefined, run, page => page.addInitScript(() => {
    window.ticket2366 = { answered: null, tops: [] }
    const tick = () => {
      const note = document.querySelector('[data-capsule-id="cas.floating"]')
      if (typeof window.capsuleBoxes === 'function' && window.ticket2366.answered === null) window.ticket2366.answered = window.ticket2366.tops.length
      if (note) window.ticket2366.tops.push(Math.round(note.getBoundingClientRect().top))
      requestAnimationFrame(tick)
    }
    tick()
  }))
  try {
    await page.waitForTimeout(1500) // several slowed frames after the app is up
    const seen = await page.evaluate(() => window.ticket2366)
    expect(seen.answered, 'capsuleBoxes answered').not.toBeNull()
    const after = seen.tops.slice(seen.answered)
    expect(after.length, 'the note was sampled once capsuleBoxes answered').toBeGreaterThan(1)
    expect(new Set(after).size, `the note's top never changes once capsuleBoxes answers: ${after.join(', ')}`).toBe(1)
    expect(after[0], 'not the origin-0 place the first measure gives').not.toBe(260)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// Ticket 1652, task-1671-finding-1: menus render outside Draw but retain their owner's opacity and Design.
for (const width of [1440]) for (const scope of ['own', 'shared', 'personal']) for (const percent of [0, 50, 100])
  test(`opened menu opacity ${scope} ${percent}% preserves geometry, submenus and input at ${width}px`, async () => {
    const fixture = withMenu({ 'appearance.opacity': 100, 'content.menu.items': { items: [
      { kind: 'submenu', label_key: 'action.help.label', items: [{ kind: 'action', action: 'help' }] },
      { kind: 'menu', menu: 'menus.place' },
    ] }, 'design.parts': { menu: { base: { opacity: 25 }, hover: { opacity: 100 }, focus: { opacity: 80 } },
      item: { base: { opacity: 50 } } } })
    setFixed(fixture.capsules['menus.place'], 'appearance.opacity', 100)
    setFixed(fixture.capsules['menus.place'], 'design.parts', { menu: { base: { opacity: 50 } } })
    const values = scope === 'own' ? undefined : [stored('menus.default', 'appearance.opacity', scope, 100),
      stored('menus.default', 'appearance.opacity', 'personal', 25, { person: 'person.two' })]
    const { page, errors, nav, menus, store } = await open(width, fixture, values)
    const opacity = locator => locator.evaluate(element => Number(getComputedStyle(element).opacity))
    // Issue #659: each opening starts at the page's foot, where the side bar sits on a phone (toFoot).
    const openTop = async () => {
      await toFoot(page)
      await nav.focus(); await page.keyboard.press('Shift+F10')
      await expect.poll(() => menus.count()).toBe(1)
      await page.mouse.move(0, 0)
    }
    try {
      await toFoot(page)
      const beforeFrame = await frame(page)
      await openTop()
      const topBox = await box(menus.first())
      await page.keyboard.press('ArrowRight')
      await expect.poll(() => menus.count()).toBe(2)
      const inlineBox = await box(menus.nth(1))
      await page.keyboard.press('Escape'); await page.keyboard.press('End'); await page.keyboard.press('ArrowRight')
      await expect.poll(() => menus.count()).toBe(2)
      const linkedBox = await box(menus.nth(1))
      if (values) values[0].value = percent
      else setFixed(fixture.capsules['menus.default'], 'appearance.opacity', percent)
      setFixed(fixture.capsules['menus.place'], 'appearance.opacity', 100 - percent)
      await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      await openTop()
      const top = menus.first(), factor = percent / 100
      expect(await opacity(top)).toBeCloseTo(0.25 * factor)
      expect(await box(top)).toEqual(topBox)
      expect(await opacity(top.getByRole('menuitem').first())).toBeCloseTo(0.5)
      await top.focus()
      expect(await opacity(top)).toBeCloseTo(0.8 * factor)
      await top.getByRole('menuitem').first().focus()
      await top.hover()
      expect(await opacity(top)).toBeCloseTo(factor)
      await page.mouse.move(0, 0)
      await top.getByRole('menuitem').first().click()
      await expect.poll(() => menus.count()).toBe(2)
      await page.mouse.move(0, 0)
      expect(await opacity(menus.nth(1))).toBeCloseTo(0.25 * factor)
      expect(await box(menus.nth(1))).toEqual(inlineBox)
      await page.keyboard.press('Escape'); await page.keyboard.press('End'); await page.keyboard.press('ArrowRight')
      await expect.poll(() => menus.count()).toBe(2)
      expect(await opacity(menus.nth(1))).toBeCloseTo(0.5 * (100 - percent) / 100)
      expect(await box(menus.nth(1))).toEqual(linkedBox)
      expect(await frame(page)).toEqual(beforeFrame)
      if (scope === 'personal' && percent !== 100)
        await page.screenshot({ path: join(outDir, `opacity-menu-${percent}-${width}.png`) })
      await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
      expect(await menus.count()).toBe(0)
      expect(await nav.evaluate(element => element === document.activeElement)).toBe(true)
      if (store) expect(store.valueReads().every(([, profile]) => profile === PROFILE)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

for (const width of [1440]) test(`at ${width} px the keyboard opens the menu, moves through it, and Fold and Help work`, async () => {
  const { page, errors, nav, focused, menus, tabs } = await open(width)
  try {
    const names = labels()
    await nav.focus()
    for (const key of ['Shift+F10', 'ContextMenu']) {
      await page.keyboard.press(key)
      await expect.poll(() => menus.count()).toBe(1)
      await fits(page, menus.first(), width)
      const current = () => page.evaluate(() => document.activeElement?.getAttribute('role') === 'menuitem' ? document.activeElement.innerText : '')
      expect((await current()).startsWith(names[0])).toBe(true)
      // Ticket 2529: the navigation's menu ends with Pop out, after the catalogue default's last item.
      await page.keyboard.press('End')
      expect(await current()).toBe(word('cas.menu.pop_out'))
      await page.keyboard.press('ArrowUp')
      expect((await current()).startsWith(names.at(-1))).toBe(true)
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowDown')
      expect((await current()).startsWith(names[1])).toBe(true)
      await page.keyboard.press('Escape')
      await expect.poll(() => menus.count()).toBe(0)
      expect(await focused()).toBe(NAV)
    }
    // Fold, by Enter: the bar's tabs go, focus stays on the bar; again, by Space, they come back.
    for (const [key, shown] of [['Enter', [false, false, false]], ['Space', [true, true, true]]]) {
      await page.keyboard.press('Shift+F10')
      await menus.first().getByRole('menuitem', { name: new RegExp(`^${names[2]}`) }).focus()
      await page.keyboard.press(key)
      await expect.poll(tabs).toEqual(shown)
      expect(await menus.count()).toBe(0)
      expect(await focused()).toBe(NAV)
    }
    // Help opens the bar's Help (the cas.help dialog capsule); closing it gives focus back to the bar.
    await page.keyboard.press('Shift+F10')
    await menus.first().getByRole('menuitem', { name: new RegExp(`^${names[4]}`) }).focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: word('cas.help.title') })
    await expect.poll(() => dialog.count()).toBe(1)
    expect(await menus.count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => dialog.count()).toBe(0)
    expect(await focused()).toBe(NAV)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px a menu opened at the viewport's corner moves inside it`, async () => {
  const { page, errors, menus } = await open(width)
  try {
    await page.mouse.click(width - 3, heights[width] - 3, { button: 'right' })
    await expect.poll(() => menus.count()).toBe(1)
    await fits(page, menus.first(), width)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px an anchored menu sits against its capsule wherever the pointer was`, async () => {
  const { page, errors, nav, heading, menus } = await open(width, withMenu({ 'content.menu.opens': 'anchored' }))
  try {
    await toFoot(page) // Issue #659: on a phone the side bar sits at the page's foot.
    const head = await box(heading), places = []
    for (const [x, y] of [[head.left + 4, head.top + 4], [head.right - 4, head.bottom - 4]]) {
      await page.mouse.click(x, y, { button: 'right' })
      await expect.poll(() => menus.count()).toBe(1)
      places.push(await fits(page, menus.first(), width))
      await page.keyboard.press('Escape')
      await expect.poll(() => menus.count()).toBe(0)
    }
    expect(places[1]).toEqual(places[0])
    // One edge of the menu meets the opposite edge of the bar, and the two overlap along it.
    const bar = await box(nav), menu = places[0]
    const above = near(menu.bottom, bar.top), below = near(menu.top, bar.bottom)
    const before = near(menu.right, bar.left), after = near(menu.left, bar.right)
    const across = menu.left < bar.right && menu.right > bar.left, along = menu.top < bar.bottom && menu.bottom > bar.top
    // Issue #659: on a phone the side bar, stacked at the page's foot, fills nearly the whole window; with no room on any
    // side the menu only has to fit the window, which fits() checked.
    const height = menu.bottom - menu.top, wide = menu.right - menu.left
    const room = bar.top >= height || heights[width] - bar.bottom >= height || bar.left >= wide || width - bar.right >= wide
    if (room) expect(((above || below) && across) || ((before || after) && along)).toBe(true)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

for (const width of [1440]) test(`at ${width} px a linked menu opens as a submenu beside the menu, inside the viewport`, async () => {
  const items = [...cas.capsules['menus.default'].settings['content.menu.items']?.layers?.own?.value?.items ??
    [{ kind: 'action', action: 'settings' }, { kind: 'action', action: 'move' }, { kind: 'action', action: 'fold' },
      { kind: 'action', action: 'rename' }, { kind: 'action', action: 'help' }, { kind: 'separator' }, { kind: 'action', action: 'hide' }],
    { kind: 'menu', menu: 'menus.place' }]
  const { page, errors, nav, focused, menus } = await open(width, withMenu({ 'content.menu.items': { items } }))
  try {
    await nav.focus()
    await page.keyboard.press('Shift+F10')
    await expect.poll(() => menus.count()).toBe(1)
    const top = menus.first()
    await page.keyboard.press('End')
    const link = top.getByRole('menuitem', { name: new RegExp(`^${word('capsule.menus.place.title')}`) })
    expect(await link.evaluate(element => element === document.activeElement)).toBe(true)
    expect(await link.getAttribute('aria-haspopup')).toBe('menu')
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => menus.count()).toBe(2)
    expect(await link.getAttribute('aria-expanded')).toBe('true')
    const parent = await fits(page, top, width), sub = await fits(page, menus.nth(1), width)
    expect(await menus.nth(1).evaluate(element => element.contains(document.activeElement))).toBe(true)
    // Beside it where there is room.
    if (width === 1440) {
      expect(near(sub.left, parent.right) || near(sub.right, parent.left)).toBe(true)
      expect(sub.top < parent.bottom && sub.bottom > parent.top).toBe(true)
    }
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => menus.count()).toBe(1)
    expect(await link.evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => menus.count()).toBe(0)
    expect(await focused()).toBe(NAV)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

test('the menu\'s Design parts take their colours from the theme through design.parts', async () => {
  const fixture = withMenu({ 'design.parts': { menu: { base: { background: { token: 'surface' } } },
    item: { base: { background: { token: 'surface_2' } } } } })
  const { page, errors, heading, menus } = await open(1440, fixture)
  try {
    await heading.click({ button: 'right' })
    await expect.poll(() => menus.count()).toBe(1)
    const rgb = token => `rgb(${[1, 3, 5].map(i => parseInt(cas.theme.tokens[token].value.slice(i, i + 2), 16)).join(', ')})`
    const colours = await menus.first().evaluate(element => ({
      menu: getComputedStyle(element.closest('[data-part="menu"]')).backgroundColor,
      item: getComputedStyle(element.querySelector('[role="menuitem"]').closest('[data-part="item"]')).backgroundColor,
    }))
    expect(colours).toEqual({ menu: rgb('surface'), item: rgb('surface_2') })
    expect(errors).toEqual([])
  } finally { await page.close() }
})
