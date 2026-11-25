// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0029 REQ-0030 REQ-0032 ARC-0012 ARC-0015 IMP-0017 TST-0014 TST-0016
// @vitest-environment node
// Ticket 1693 spec. Expected base failures: invalid float placement, unchanged flow, absent geometry/layers,
// omitted descendants, no shipped float fixture, and missing float documentation. Production source is unchanged.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { enforcesTimingBudget, SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { FLOAT, ROOT, HOME, floatingImage } from './src/fixtures/floating'
import { setting } from './src/image'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

test('D8 app README explains float target and all four settings', async () => {
  const readme = await readFile('README.md', 'utf8')
  const placement = readme.split(/\r?\n\s*\r?\n/).filter(paragraph => paragraph.includes('placement.target')).join('\n')
  expect(placement.includes('`float`')).toBe(true)
  for (const key of ['float_x', 'float_y', 'float_width', 'float_layer']) expect(readme.includes(`placement.${key}`)).toBe(true)
})
test('D8 schema README Placement row explains float', async () => {
  const readme = await readFile('../capsuleer-schemas/README.md', 'utf8')
  const row = readme.split(/\r?\n/).find(line => /^\|\s*Placement\s*\|/i.test(line))
  expect(/\bfloat\b/i.test(row ?? '')).toBe(true)
  expect(/position|screen|overlay|viewport/i.test(row ?? '')).toBe(true)
})

// Ticket 2337 spec. Expected red: browser-test-setup.mjs has no shared helper yet, so D6 cannot ask whether to enforce its budget.
test('D6 unit: the time budget is enforced everywhere except GitHub Actions, and only when GITHUB_ACTIONS is exactly "true"', async () => {
  const setup = await import('./browser-test-setup.mjs')
  expect(setup.enforcesTimingBudget, 'one shared helper decides whether D6 asserts its budget').toBeTypeOf('function')
  expect(setup.enforcesTimingBudget({})).toBe(true)
  expect(setup.enforcesTimingBudget({ GITHUB_ACTIONS: '' })).toBe(true)
  expect(setup.enforcesTimingBudget({ GITHUB_ACTIONS: 'false' })).toBe(true)
  expect(setup.enforcesTimingBudget({ GITHUB_ACTIONS: '1' })).toBe(true)
  expect(setup.enforcesTimingBudget({ GITHUB_ACTIONS: 'TRUE' })).toBe(true)
  expect(setup.enforcesTimingBudget({ GITHUB_ACTIONS: 'true' }), 'GitHub runs report D6 and do not assert its budget').toBe(false)
  expect(setup.SCREEN_SAMPLE_LOCK, 'screen checks of one test run share a sample lock path').toBeTypeOf('string')
})

// Issue 620: D6's budget is per page the screen check opens, so a new page doesn't break it while a slow page still does.
// The check opens the first root's initial page and, when it has more than one, each of its pages, at 1440 px
// (screen-check.mjs). Measured as D6 itself on PR 597 with its review fixes, windows-host, 1% and 7% CPU load before each
// run, when the check also ran at 375 px: 149,580 ms and 150,368 ms for 22 pages opened (10 pages and the initial one, at
// each of the two widths), so 6,799 ms a page, best of two. Each width's run costs the same, so the figure stands with
// one width. The budget keeps the headroom ticket 2220 set (120 s against 107.5 s unloaded, about 12%): 7,600 ms a
// page, 167.2 s for those 22. The child's process limit is the shared SCREEN_PROCESS_TIMEOUT (240 s), which test-scheduling.test.mjs
// requires of a process a browser file starts; the budget stays under half of it for up to 15 pages.
const PAGE_BUDGET = 7600
function pagesChecked(image) {
  const root = Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'app' && !capsule.home).map(([id]) => id).sort()[0]
  const pages = Object.values(image.capsules).filter(capsule => capsule.renderer === 'page' && capsule.home?.capsule === root).length
  return 1 + (pages > 1 ? pages : 0)
}
const D6_IMAGE = JSON.parse(await readFile('cas-image.json', 'utf8'))
const D6_BUDGET = pagesChecked(D6_IMAGE) * PAGE_BUDGET

test('D6 a shipped float passes the screen check with faults within half the process limit', async () => {
  // Ticket 2220: run this same assertion unloaded and with ticket 2003's 32 BelowNormal Node burners.
  const started = performance.now()
  const paths = ['cas-image.json', 'demo-image.json']
  const images = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))))
  const floatPaths = paths.filter((_, index) => Object.values(images[index].capsules)
    .some(capsule => setting(capsule, 'placement.target') === 'float'))
  expect(floatPaths.length, 'CAS or demo must ship a resolved float placement').toBeGreaterThan(0)
  // Run only after the fixture assertion: otherwise a green screen check never exercises target float.
  // One shipped float-bearing image proves D6; the workflow separately checks both complete images.
  // Ticket 2337: GitHub's shared runner is not a quiet host (decision timing_on_a_quiet_host), so there the run
  // reports its elapsed time and the budget instead of asserting the budget; everywhere else the assertion stands.
  expect(floatPaths[0], 'the per-page budget counts the pages of the image D6 checks').toBe('cas-image.json')
  const budget = D6_BUDGET, enforce = enforcesTimingBudget()
  const { stdout, stderr } = await promisify(execFile)(process.execPath,
    ['screen-check.mjs', '--faults', floatPaths[0]], { windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 })
    .finally(() => {
      const elapsed = performance.now() - started
      console.info(`D6 elapsed: ${elapsed.toFixed(0)} ms; half-limit budget: ${budget} ms (${pagesChecked(D6_IMAGE)} pages at ${PAGE_BUDGET} ms)${enforce ? '' : ' (reported, not asserted: GitHub Actions)'}`)
      // Also report the budget failure if the slower child reaches its process timeout.
      if (enforce) expect(elapsed, 'D6 must leave at least half its process limit free, including under CPU load')
        .toBeLessThanOrEqual(budget)
    })
  expect(stderr).not.toMatch(/screen-check:|failed to catch/)
  // The budget's page count is the check's own: it reports one "passed" line for each page it opened.
  expect(stdout.match(/^cas-image\.json: 1440px (?:page \S+ )?passed\r?$/gm)?.length,
    'the per-page budget counts the pages the screen check opened').toBe(pagesChecked(D6_IMAGE))
  // Fault evidence must belong to the float-bearing image, even if an implementation checks only one image.
  const runs = stdout.split(/(?=^[^\r\n]+\.json: 1440px passed\r?$)/m)
  const checkedFloat = floatPaths.find(path => [1440].every(width =>
    runs.some(run => run.startsWith(`${path}: ${width}px passed`))))
  expect(checkedFloat, 'a float-bearing image must pass the screen check').toBeDefined()
  for (const width of [1440]) {
    const run = runs.find(run => run.startsWith(`${checkedFloat}: ${width}px passed`))
    for (const fault of ['outside', 'zero-height', 'bare-text', 'hidden', 'invisible-ancestor',
      'transparent', 'transparent-ancestor', 'off-screen', 'clipped', 'overlay',
      'unreachable-tab', 'no-focus-indicator', 'focus-trap'])
      expect(run, `${checkedFloat} at ${width}px must catch ${fault}`).toContain(`${width}px: caught ${fault} injection`)
  }
  expect(stdout).toContain('CAS fixture world, 50 capsules, value updates through the live store path at 10 Hz')
})

describe('floating placement in the browser', () => {
  const outDir = tempFolder('floating-browser')
  let server, browser, origin, cas
  beforeAll(async () => {
    cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
    // A test-only entry supplies image/text content through ImageView's existing registry seam.
    // ImageView, settings resolution, runtime, styling and keyboard routing are the production modules.
    const harness = `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {ImageView} from '/src/App'; import {readImage} from '/src/image';
      import {useBarRuntime} from '/src/bar-runtime'; import {withStoredValues} from '/src/store';
      import {floatingRegistry} from '/src/fixtures/floating';
      const compiled = await readImage(await (await fetch('/__float__.json')).json());
      const values = await (await fetch('/__values__.json')).json();
      const applied = withStoredValues(compiled, values, 'person.one');
      function Fixture() { const machines = useBarRuntime(applied.image, 'en-GB', compiled);
        return React.createElement(ImageView, {image: applied.image, appId: '${ROOT}',
          registry: floatingRegistry, barRuntime: machines, storedErrors: applied.errors}); }
      createRoot(document.getElementById('root')).render(React.createElement(Fixture));`
    await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent',
      plugins: [{ name: 'floating-acceptance-entry', transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/src/main.tsx')) return { code: harness, map: null }
      } }], build: { outDir, emptyOutDir: true, target: 'esnext' } })
    server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir },
      preview: { host: '127.0.0.1', port: 0 } })
    origin = `http://127.0.0.1:${server.httpServer.address().port}`
    browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
  }, 120000)
  afterAll(async () => {
    await browser?.close()
    if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()))
  })
  async function open(width, target = 'float', values = {}, stored = [], change = () => {}) {
    const image = floatingImage(cas, target, values)
    change(image)
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.route(`${origin}/__float__.json`, route => route.fulfill({ json: image }))
    await page.route(`${origin}/__values__.json`, route => route.fulfill({ json: stored }))
    await page.goto(origin)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    return page
  }
  const at = (page, id = FLOAT) => page.locator(`[data-capsule-id="${id}"]`)
  const rect = locator => locator.boundingBox()
  const inside = (box, width, height = 900) => {
    expect(box).not.toBeNull(); expect(box.width).toBeGreaterThan(0); expect(box.height).toBeGreaterThan(0)
    expect(box.x).toBeGreaterThanOrEqual(-0.5); expect(box.y).toBeGreaterThanOrEqual(-0.5)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5); expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5)
  }
  const overlaps = (a, b) => {
    expect(Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)).toBeGreaterThan(0)
    expect(Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)).toBeGreaterThan(0)
  }
  // Ticket 2529: a long press opens a capsule's menu, whose Pop out floats it and whose Dock docks it again; by keyboard,
  // the menu opens with Shift+F10 and either entry is its last.
  async function choose(page, capsule, key) {
    const entry = page.getByRole('menu').getByRole('menuitem', { name: cas.text['en-GB'][key].text, exact: true })
    await capsule.dispatchEvent('pointerdown', { button: 0, pointerId: 1 })
    await entry.waitFor()
    await capsule.dispatchEvent('pointerup', { button: 0, pointerId: 1 })
    await entry.click()
  }
  async function chooseByKeyboard(page, capsule, key) {
    await capsule.focus(); await page.keyboard.press('Shift+F10'); await page.keyboard.press('End')
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(cas.text['en-GB'][key].text)
    await page.keyboard.press('Enter')
  }
  async function hit(page, box, owner) {
    expect(await page.evaluate(({ x, y, owner }) => {
      const element = document.elementFromPoint(x, y)
      return !!element?.closest(`[data-capsule-id="${owner}"]`)
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2, owner })).toBe(true)
  }

  for (const width of [1440]) {
    test(`D1 D3 D5 D9 frameless image/text float overlays the page and follows home tab order at ${width}px`, async () => {
      const page = await open(width)
      try {
        expect(await page.getByRole('alert').allTextContents()).toEqual([])
        const panel = at(page), box = await rect(panel), content = await rect(page.locator('.frame-main'))
        inside(box, width)
        expect(box.width).toBeCloseTo(320, 0)
        expect(box.x).toBeCloseTo(Math.min(content.x + 120, width - box.width), 0)
        expect(box.y).toBeCloseTo(content.y + 100, 0)
        expect(await panel.getByRole('img', { name: 'Floating sample' }).isVisible()).toBe(true)
        expect(await panel.getByText('Image and text above the page.').isVisible()).toBe(true)
        expect(await panel.locator(':scope > .capsule-heading').isVisible()).toBe(false)
        const style = await panel.evaluate(e => { const s = getComputedStyle(e); return { border: s.borderTopWidth, shadow: s.boxShadow } })
        expect(parseFloat(style.border)).toBe(0); expect(style.shadow).toBe('none')
        overlaps(box, await rect(at(page, HOME))); await hit(page, box, FLOAT)
        const before = await rect(at(page, 'float.before')), after = await rect(at(page, 'float.after'))
        // The float consumes no grid row or gap: removing it entirely produces the same sibling/page rectangles.
        const hidden = await open(width, 'float', { 'placement.shown': false })
        try {
          expect(await rect(at(hidden, 'float.before'))).toEqual(before)
          expect(await rect(at(hidden, 'float.after'))).toEqual(after)
          expect(await rect(at(hidden, HOME))).toEqual(await rect(at(page, HOME)))
        } finally { await hidden.close() }
        await at(page, 'float.before').focus(); await page.keyboard.press('Tab')
        expect(await panel.evaluate(e => e === document.activeElement)).toBe(true)
        await page.keyboard.press('Tab')
        expect(await at(page, 'float.payload').evaluate(e => e === document.activeElement)).toBe(true)
        await page.keyboard.press('Tab')
        expect(await panel.getByRole('button', { name: 'Floating action' }).evaluate(e => e === document.activeElement)).toBe(true)
        // Ticket 1901: the float's move grip is its last Tab stop.
        await page.keyboard.press('Tab')
        expect(await panel.locator(':scope > .move-grip').evaluate(e => e === document.activeElement)).toBe(true)
        await page.keyboard.press('Tab')
        expect(await at(page, 'float.after').evaluate(e => e === document.activeElement)).toBe(true)
        const mapped = await page.evaluate(id => window.capsuleBoxes().find(box => box.id === id), FLOAT)
        for (const key of ['x', 'y', 'width', 'height']) expect(mapped.box[key]).toBeCloseTo(box[key], 1)
        await page.screenshot({ path: join(outDir, `float-${width}.png`) })
      } finally { await page.close() }
    })

    test(`D3 extreme stored coordinates and width clamp on both axes and reclamp on resize at ${width}px`, async () => {
      const page = await open(width, 'float', { 'placement.float_x': 10000, 'placement.float_y': 10000, 'placement.float_width': 2000 })
      try {
        expect(await page.getByRole('alert').count()).toBe(0)
        inside(await rect(at(page)), width)
        await page.setViewportSize({ width: 800, height: 500 })
        await expect.poll(async () => {
          const b = await rect(at(page)); return b.x >= 0 && b.y >= 0 && b.x + b.width <= 800 + 0.5 && b.y + b.height <= 500.5
        }).toBe(true)
        await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
        inside(await rect(at(page)), 800, 500)
      } finally { await page.close() }
    })
  }

  test('D2 a real pop-out machine floats, keeps its marker, then returns to its home geometry', async () => {
    const page = await open(1440, 'home')
    try {
      await expect.poll(() => page.evaluate(id => ({ state: window.capsuleMachines?.()[id]?.pop_out,
        alerts: [...document.querySelectorAll('[role="alert"]')].map(e => e.textContent) }), FLOAT)).toEqual({ state: 'docked', alerts: [] })
      const docked = await rect(at(page)), after = await rect(at(page, 'float.after'))
      await choose(page, at(page), 'cas.menu.pop_out')
      await expect.poll(() => at(page).getAttribute('data-pop-out')).toBe('floating')
      expect(await at(page).locator('[data-pop-out-marker]').isVisible()).toBe(true)
      const target = await open(1440)
      try {
        const actual = await rect(at(page)), expected = await rect(at(target))
        for (const key of ['x', 'y', 'width']) expect(actual[key]).toBeCloseTo(expected[key], 1)
      } finally { await target.close() }
      expect((await rect(at(page, 'float.after'))).y).toBeLessThan(after.y)
      await chooseByKeyboard(page, at(page), 'cas.menu.dock')
      await expect.poll(() => at(page).getAttribute('data-pop-out')).toBe('docked')
      expect(await rect(at(page))).toEqual(docked)
      expect(await rect(at(page, 'float.after'))).toEqual(after)
    } finally { await page.close() }
  })

  // Round 2 (task 1800 finding 1): the real pop-out machine floats and docks the app's only bar; the page behind it is
  // neither remounted nor loses keyboard focus.
  test('floating and docking the only bar keeps the page node and keyboard focus', async () => {
    const page = await open(1440, 'home', {}, [], image => setFixed(image.capsules['float.header'], 'behaviour.pop_out', true))
    try {
      const bar = at(page, 'float.header')
      await expect.poll(() => page.evaluate(() => window.capsuleMachines?.()['float.header']?.pop_out)).toBe('docked')
      await page.evaluate(home => { document.querySelector(`[data-capsule-id="${home}"]`).dataset.marked = 'kept' }, HOME)
      await at(page, 'float.payload').focus()
      const kept = () => page.evaluate(home => ({ marked: document.querySelector(`[data-capsule-id="${home}"]`)?.dataset.marked,
        focused: document.activeElement?.getAttribute('data-capsule-id') }), HOME)
      // Ticket 2529: the menu's entries pop the bar out and dock it. Closing the menu gives focus back to the bar, which
      // keeps it as it floats and docks.
      for (const [key, state] of [['cas.menu.pop_out', 'floating'], ['cas.menu.dock', 'docked']]) {
        await choose(page, bar, key)
        await expect.poll(() => bar.getAttribute('data-pop-out')).toBe(state)
        expect(await kept()).toEqual({ marked: 'kept', focused: 'float.header' })
      }
    } finally { await page.close() }
  })

  // Round 3 (task 1811 finding 1): display: contents has no box; floats still use the app's content origin.
  test.each([1440])('all bars targeted to float use the content host origin at %ipx', async width => {
    const page = await open(width, 'float', { 'placement.float_x': 0, 'placement.float_y': 0, 'placement.float_width': 200 }, [], image => {
      for (const [key, value] of Object.entries({ 'placement.target': 'float', 'placement.float_x': 0,
        'placement.float_y': 0, 'placement.float_width': 200 })) setFixed(image.capsules['float.header'], key, value)
    })
    try {
      const content = await rect(at(page, ROOT).locator(':scope > .host-contents'))
      expect(content.x).toBeGreaterThan(0); expect(content.y).toBeGreaterThan(0)
      for (const id of [FLOAT, 'float.header']) {
        await expect.poll(async () => {
          const box = await rect(at(page, id))
          return { x: box.x, y: box.y }
        }).toEqual({ x: content.x, y: content.y })
        inside(await rect(at(page, id)), width)
      }
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
    } finally { await page.close() }
  })

  test.each([1440])('float origins follow the last bar floating and docking at %ipx', async width => {
    const page = await open(width, 'float', { 'placement.float_x': 0, 'placement.float_y': 0, 'placement.float_width': 200 }, [], image => {
      for (const [key, value] of Object.entries({ 'behaviour.pop_out': true, 'placement.float_x': 0,
        'placement.float_y': 0, 'placement.float_width': 200 })) setFixed(image.capsules['float.header'], key, value)
    })
    try {
      const bar = at(page, 'float.header'), home = await at(page, HOME).elementHandle()
      const followsContent = async floating => {
        const content = await rect(at(page, ROOT).locator(floating ? ':scope > .host-contents' : ':scope > .frame > .frame-main'))
        // The Workbench look draws the app root with no padding (workbench.css), so its main area can start at the page's
        // edge: the float must sit at the content's origin, wherever that is on the page (issue 1078).
        expect(content.x).toBeGreaterThanOrEqual(0); expect(content.y).toBeGreaterThanOrEqual(0)
        for (const id of floating ? [FLOAT, 'float.header'] : [FLOAT]) {
          await expect.poll(async () => {
            const box = await rect(at(page, id))
            return { x: box.x, y: box.y }
          }).toEqual({ x: content.x, y: content.y })
          inside(await rect(at(page, id)), width)
        }
        expect(await home.evaluate(e => e === document.querySelector(`[data-capsule-id="${e.dataset.capsuleId}"]`))).toBe(true)
      }
      await expect.poll(() => bar.getAttribute('data-pop-out')).toBe('docked')
      await followsContent(false)
      await choose(page, bar, 'cas.menu.pop_out')
      await expect.poll(() => bar.getAttribute('data-pop-out')).toBe('floating')
      await followsContent(true)
      await choose(page, bar, 'cas.menu.dock')
      await expect.poll(() => bar.getAttribute('data-pop-out')).toBe('docked')
      await followsContent(false)
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      await mkdir('../temp', { recursive: true })
      await page.screenshot({ path: join('..', 'temp', `floating-origin-${width}.png`) })
    } finally { await page.close() }
  })

  test('D7 a personal float_x overrides shared placement and still moves the capsule after reload', async () => {
    const value = (scope, x) => ({ schema: 'capsuleer/setting-value@1', capsule: FLOAT, setting: 'placement.float_x',
      scope, value: x, revision: 1, changed_ms: 1793059200000, changed_by: 'person.one', ...(scope === 'personal' ? { person: 'person.one' } : {}) })
    const page = await open(1440, 'float', {}, [value('shared', 180), value('personal', 260)])
    try {
      for (const reload of [false, true]) {
        if (reload) { await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function') }
        expect(await page.getByRole('alert').allTextContents()).toEqual([])
        const content = await rect(page.locator('.frame-main'))
        expect((await rect(at(page))).x).toBeCloseTo(content.x + 260, 0)
      }
    } finally { await page.close() }
  })

  test.each([
    ['on_top first', { 'layout.on_top': true, 'placement.float_layer': 1 }, { 'placement.float_layer': 99 }],
    ['float_layer second', { 'placement.float_layer': 6, 'layout.layer': 1 }, { 'placement.float_layer': 5, 'layout.layer': 99 }],
    ['layout.layer third', { 'layout.layer': 9, 'placement.order': 1 }, { 'layout.layer': 1, 'placement.order': 9 }],
    ['current order last', { 'placement.order': 9 }, { 'placement.order': 1 }],
  ])('D4 overlapping floats hit-test in priority order: %s', async (_, higher, lower) => {
    const image = floatingImage(cas, 'float', higher)
    const other = floatingImage(cas, 'float', lower).capsules[FLOAT]
    other.declaration.id = 'float.other'; other.text = { title_key: 'float.other.title' }
    other.renderer = 'text'; other.declaration.type = { id: 'text', version: 1 }
    image.capsules['float.other'] = other
    image.text['en-GB']['float.other.title'] = { ...image.text['en-GB'][`${FLOAT}.title`], text: 'Other float' }
    const page = await open(1440)
    try {
      await page.route(`${origin}/__float__.json`, route => route.fulfill({ json: image }))
      await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      const a = await rect(at(page)), b = await rect(at(page, 'float.other'))
      overlaps(a, b)
      // Sample the common area, so a displaced float cannot make this assertion pass.
      const left = Math.max(a.x, b.x), top = Math.max(a.y, b.y)
      await hit(page, { x: left, y: top, width: Math.min(a.x + a.width, b.x + b.width) - left,
        height: Math.min(a.y + a.height, b.y + b.height) - top }, FLOAT)
    } finally { await page.close() }
  })

  test('D4 menus and dialogs hit-test above even the highest floating capsule', async () => {
    const page = await open(1440, 'float', { 'layout.on_top': true, 'layout.layer': 99, 'placement.float_layer': 99 })
    try {
      expect(await page.getByRole('alert').count()).toBe(0)
      const panel = at(page), box = await rect(panel)
      await panel.click({ button: 'right', position: { x: 30, y: 30 } })
      const menu = page.getByRole('menu').first()
      await expect.poll(() => menu.count()).toBe(1)
      const menuBox = await rect(menu); overlaps(box, menuBox)
      expect(await menu.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)
      await page.keyboard.press('Escape')
      await panel.focus(); await page.keyboard.press('F1')
      const dialog = page.getByRole('dialog')
      await expect.poll(() => dialog.isVisible()).toBe(true)
      expect(await dialog.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)
      await page.keyboard.press('Escape')
      expect(await panel.evaluate(e => e === document.activeElement)).toBe(true)
    } finally { await page.close() }
  })

  test('a tall float escapes a transformed, clipped home and scrolls within the viewport', async () => {
    const page = await open(1440)
    try {
      await page.addStyleTag({ content: `[data-capsule-id="${HOME}"] { transform: translate(30px,20px); overflow:hidden; height:100px; opacity:.8 }
        [data-capsule-id="float.payload"] { height:1800px }` })
      await page.waitForFunction(id => {
        const e = document.querySelector(`[data-capsule-id="${id}"]`), r = e.getBoundingClientRect()
        return e.scrollHeight > e.clientHeight && r.top >= 0 && r.bottom <= innerHeight
      }, FLOAT)
      const box = await rect(at(page))
      inside(box,1440)
      await hit(page,box,FLOAT)
      expect(await at(page).evaluate(e => getComputedStyle(e).overflowY)).toBe('auto')
    } finally { await page.close() }
  })

  test.each([1440])('native float controls skip disabled buttons and keep reverse Tab order at %ipx', async width => {
    const page = await open(width)
    try {
      const payload = at(page,'float.payload'), action = at(page).getByRole('button',{name:'Floating action'})
      await payload.evaluate(e => {
        const disabled = document.createElement('button')
        disabled.textContent = 'Disabled action'; disabled.disabled = true; disabled.tabIndex = 0
        e.insertBefore(disabled,e.querySelector('button'))
      })
      await payload.focus(); await page.keyboard.press('Tab')
      expect(await action.evaluate(e => e === document.activeElement)).toBe(true)
      await page.keyboard.press('Shift+Tab')
      expect(await payload.evaluate(e => e === document.activeElement)).toBe(true)
      await page.keyboard.press('Shift+Tab')
      expect(await at(page).evaluate(e => e === document.activeElement)).toBe(true)
      await mkdir('../temp/floating-evidence',{recursive:true})
      await page.screenshot({path:`../temp/floating-evidence/float-${width}.png`})
    } finally { await page.close() }
  })

  test.each(['inline','bar','bar-machine'])('%s floating capsules leave no line or edge-slot gap', async kind => {
    const image = floatingImage(cas,'home'), id = kind.startsWith('bar') ? 'float.header' : FLOAT
    const capsule = image.capsules[id]
    if (kind !== 'bar-machine') setFixed(capsule,'placement.target','float')
    if (kind === 'inline') {
      capsule.declaration.type = {id:'float.inline',version:1}
      setFixed(capsule,'placement.display','inline')
      setFixed(capsule,'appearance.show_title',true)
    }
    const page = await open(1440,'home'), hidden = await open(1440,'home')
    try {
      await page.route(`${origin}/__float__.json`,route => route.fulfill({json:image}))
      const removed = structuredClone(image)
      setFixed(removed.capsules[id],'placement.shown',false)
      await hidden.route(`${origin}/__float__.json`,route => route.fulfill({json:removed}))
      for (const view of [page,hidden]) { await view.reload(); await view.waitForFunction(() => typeof window.capsuleBoxes === 'function') }
      const docked = await rect(at(page,HOME))
      if (kind === 'bar-machine') {
        await expect.poll(() => at(page,id).getAttribute('data-pop-out')).toBe('docked')
        await choose(page,at(page,id),'cas.menu.pop_out')
        await expect.poll(() => at(page,id).getAttribute('data-pop-out')).toBe('floating')
      }
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      inside(await rect(at(page,id)),1440)
      // No line or gap: Home starts where it does with the capsule removed and is as wide, and what follows it is placed
      // the same. Under the Workbench look a frame whose bar floats keeps its full-height main area, so Home, which draws
      // nothing of its own, is 900 px tall against 715 with the capsule removed: nothing on the page moves (issue 1078).
      const { height: _floating, ...homeFloating } = await rect(at(page,HOME)), { height: _removed, ...homeRemoved } = await rect(at(hidden,HOME))
      expect(homeFloating).toEqual(homeRemoved)
      expect(await rect(at(page,'float.after'))).toEqual(await rect(at(hidden,'float.after')))
      if (kind.startsWith('bar')) expect(await at(page,id).evaluate(e => e.style.height)).toBe('auto')
      if (kind === 'bar-machine') {
        await chooseByKeyboard(page,at(page,id),'cas.menu.dock')
        await expect.poll(() => at(page,id).getAttribute('data-pop-out')).toBe('docked')
        expect(await rect(at(page,HOME))).toEqual(docked)
      }
    } finally { await page.close(); await hidden.close() }
  })
})
