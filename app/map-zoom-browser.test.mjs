// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0035 ARC-0016 IMP-0021 TST-0019
// @vitest-environment node
// Ticket 2763: zooming in CAS's Map in the real browser with the real image, at 1440 and 375 px. Enter on a row, or the
// focused row's Zoom in, zooms to that capsule: breadcrumbs from the whole tree down to it, its children with their
// ports, the wires between them and a stub on a child for each wire crossing its edge. A breadcrumb zooms back there,
// Map returns to the tree with its search text, and Escape zooms out one level. Every control is reached by keyboard,
// shows its focus, and nothing is wider than the page.
// Goal 23 (decision map_wires): a stub is a button, reached by Tab, that zooms to where its other end is drawn and
// focuses that end's node; a script's zoom draws its steps as a diagram with thin value lines and thick order lines.
// Goal 23 (decision map_minimap): the minimap above the tree fits the width, a click on it focuses the row under the
// pointer and shows it, and its shading follows the rows on screen as the page scrolls.
// Goal 3: climate.guard's zoom draws the wire it declares from its child pick into climate.guard.check, a child of its
// child checks, as a wire between pick and checks.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const MAP = 'cas.pages.map', TREE = 'cas.pages.map.tree'
const outDir = tempFolder('map-zoom-browser')
let cas, server, browser, origin

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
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
const fill = (key, gaps) => Object.entries(gaps).reduce((words, [gap, value]) => words.replaceAll(`{${gap}}`, value), word(key))
const titleOf = id => cas.text['en-GB'][cas.capsules[id].text?.title_key]?.text ?? id

async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(`${origin}/`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  // Issue #659: the bundled image draws CAS's page tabs in the shell's side bar (the header is hidden).
  await page.locator('[data-capsule-id="cas.navigation.map"]').click()
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(e => e.dataset.capsuleId))).toEqual([MAP])
  return { page, errors }
}
// What has focus: a tree row, the search field, a row's Zoom in, a breadcrumb (all for Map), or else its tag.
const focused = page => page.evaluate(() => {
  const element = document.activeElement
  return element?.dataset.mapRow !== undefined ? `row:${element.dataset.mapRow}` : element?.hasAttribute('data-map-search') ? 'search' : element?.hasAttribute('data-map-layer') ? 'layer'
    : element?.classList.contains('app-map-locate') ? `locate:${element.closest('[data-map-row]').dataset.mapRow}`
    : element?.classList.contains('app-map-zoom') ? `zoom:${element.closest('[data-map-row]').dataset.mapRow}`
    : element?.hasAttribute('data-map-stub-go') ? `stub:${element.closest('[data-map-node]').dataset.mapNode}`
    : element?.hasAttribute('data-map-arrived') ? `arrived:${element.dataset.mapNode}`
    : element?.hasAttribute('data-map-diagram-box') ? 'diagram'
    : element?.closest('.app-map-path') ? `crumb:${element.dataset.mapCrumb ?? 'all'}` : element?.dataset.capsuleId ?? element?.tagName
})
// The focused element draws a visible outline.
const outlined = page => page.evaluate(() => {
  const style = getComputedStyle(document.activeElement)
  return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
})
// The zoom view as drawn: its breadcrumbs, each child's id, port lines and stubs, the wires, and the tree's rows.
const drawn = page => page.evaluate(TREE => {
  const map = document.querySelector(`[data-capsule-id="${TREE}"]`)
  const text = element => element.textContent.replace(/\s+/g, ' ').trim()
  return {
    crumbs: [...map.querySelectorAll('.app-map-path button')].map(button => ({ text: text(button), current: button.getAttribute('aria-current') })),
    nodes: [...map.querySelectorAll('[data-map-node]')].map(node => ({ id: node.dataset.mapNode,
      ports: [...node.querySelectorAll('.app-map-ports')].map(text), stubs: [...node.querySelectorAll('[data-map-stub]')].map(text) })),
    self: [...map.querySelectorAll('[data-map-self]')].filter(line => !line.closest('[data-map-node]')).map(text),
    wires: [...map.querySelectorAll('[data-map-wire]')].map(text),
    none: map.querySelector('.app-map-none') ? text(map.querySelector('.app-map-none')) : undefined,
    rows: map.querySelectorAll('[data-map-row]').length, search: map.querySelectorAll('[data-map-search]').length,
  }
}, TREE)
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

for (const width of [1440, 375]) {
  test(`at ${width} px Enter on a row zooms into a program capsule: its children, their ports, a wire and stubs both ways`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator(`[data-capsule-id="${TREE}"]`).focus()
      // Goal 23: the Layer choice is the stop before the search.
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('layer')
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('search')
      await page.keyboard.type('lib.min_level')
      await expect.poll(async () => (await drawn(page)).rows).toBe(3)
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('row:lib.min_level')
      // The focused row's Zoom in is the Tab stop after it.
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('zoom:lib.min_level')
      expect(await page.locator('.app-map-zoom').innerText()).toBe(word('cas.map.zoom_in'))
      expect(await page.locator('.app-map-zoom').count()).toBe(1)
      expect(await outlined(page)).toBe(true)
      expect((await page.locator('.app-map-zoom').boundingBox()).height).toBeGreaterThanOrEqual(24)
      // Goal 23: the row's Locate is the stop after Zoom in.
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('locate:lib.min_level')
      expect(await outlined(page)).toBe(true)
      expect((await page.locator('.app-map-locate').boundingBox()).height).toBeGreaterThanOrEqual(24)
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Shift+Tab')
      expect(await focused(page)).toBe('row:lib.min_level')
      await page.keyboard.press('Enter')
      await expect.poll(focused.bind(null, page)).toBe('crumb:lib.min_level')
      expect(await outlined(page)).toBe(true)
      expect(await drawn(page)).toEqual({
        crumbs: [{ text: word('cas.map.all'), current: null }, { text: titleOf('lib.min_level'), current: 'location' }],
        nodes: [
          { id: 'lib.min_level.cmp', ports: [fill('cas.map.in', { ports: 'a, b' }), fill('cas.map.out', { ports: 'out' })], stubs: [
            fill('cas.map.stub_in', { port: 'lib.min_level.cmp.a', end: 'lib.min_level.level' }),
            fill('cas.map.stub_out', { port: 'lib.min_level.cmp.out', end: 'lib.min_level.ok' })] },
          { id: 'lib.min_level.floor', ports: [fill('cas.map.out', { ports: 'out' })], stubs: [] }],
        wires: [fill('cas.map.wire', { from: 'lib.min_level.floor.out', to: 'lib.min_level.cmp.b' })],
        self: [], none: undefined, rows: 0, search: 0,
      })
      expect(await page.locator(`[data-capsule-id="${TREE}"] .app-map-wires-title`).innerText()).toBe(word('cas.map.wires'))
      expect(await fits(page)).toBe(true)
      // The breadcrumbs are Tab stops; Map goes back to the tree, with the search text, on the row it zoomed into.
      await page.keyboard.press('Shift+Tab')
      expect(await focused(page)).toBe('crumb:all')
      expect(await outlined(page)).toBe(true)
      await page.keyboard.press('Enter')
      await expect.poll(focused.bind(null, page)).toBe('row:lib.min_level')
      expect((await drawn(page)).rows).toBe(3)
      expect(await page.getByLabel(word('cas.map.search')).inputValue()).toBe('lib.min_level')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px Zoom in on a deeper capsule, a breadcrumb back up, then Escape out one level at a time`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.getByLabel(word('cas.map.search')).fill('climate.guard.checks')
      await expect.poll(async () => (await drawn(page)).rows).toBe(3)
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('row:climate.app')
      await page.keyboard.press('End')
      expect(await focused(page)).toBe('row:climate.guard.checks')
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('zoom:climate.guard.checks')
      await page.keyboard.press('Enter')
      await expect.poll(focused.bind(null, page)).toBe('crumb:climate.guard.checks')
      // A wire climate.guard declares from pick into check: a stub on check, naming pick's end.
      expect(await drawn(page)).toMatchObject({
        crumbs: [{ text: word('cas.map.all'), current: null }, { text: titleOf('climate.app'), current: null },
          { text: titleOf('climate.guard'), current: null }, { text: titleOf('climate.guard.checks'), current: 'location' }],
        nodes: [{ id: 'climate.guard.check', ports: [fill('cas.map.in', { ports: 'a, b' }), fill('cas.map.out', { ports: 'out' })],
          stubs: [fill('cas.map.stub_in', { port: 'climate.guard.check.b', end: 'climate.guard.pick.out' })] }],
        wires: [], rows: 0,
      })
      expect(await fits(page)).toBe(true)
      // A breadcrumb zooms back up to climate.guard: its five children and the four wires between them, the last into
      // checks' child check.
      await page.locator('[data-map-crumb="climate.guard"]').click()
      await expect.poll(focused.bind(null, page)).toBe('crumb:climate.guard')
      const guard = await drawn(page)
      expect(guard.crumbs.map(crumb => crumb.text)).toEqual([word('cas.map.all'), titleOf('climate.app'), titleOf('climate.guard')])
      expect(guard.nodes.map(node => node.id)).toEqual(['climate.guard.checks', 'climate.guard.default', 'climate.guard.limit',
        'climate.guard.pick', 'climate.guard.tight'])
      expect(guard.wires).toEqual([['climate.guard.default.out', 'climate.guard.limit.otherwise'], ['climate.guard.limit.out', 'climate.guard.pick.then'],
        ['climate.guard.tight.out', 'climate.guard.pick.else'], ['climate.guard.pick.out', 'climate.guard.check.b']].map(([from, to]) => fill('cas.map.wire', { from, to })))
      expect(await fits(page)).toBe(true)
      // Escape zooms out one level, to climate.app, then to the tree on the row it left; on the tree it does nothing.
      await page.keyboard.press('Escape')
      await expect.poll(focused.bind(null, page)).toBe('crumb:climate.app')
      expect((await drawn(page)).nodes.map(node => node.id)).toEqual(['climate.guard'])
      await page.keyboard.press('Escape')
      await expect.poll(focused.bind(null, page)).toBe('row:climate.app')
      expect((await drawn(page)).rows).toBe(3)
      await page.keyboard.press('Escape')
      expect((await drawn(page)).rows).toBe(3)
      expect(await page.getByLabel(word('cas.map.search')).inputValue()).toBe('climate.guard.checks')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a capsule with no children says so`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.getByLabel(word('cas.map.search')).fill('climate.guard.pick')
      await page.keyboard.press('Tab')
      await page.keyboard.press('End')
      expect(await focused(page)).toBe('row:climate.guard.pick')
      await page.keyboard.press('Enter')
      await expect.poll(focused.bind(null, page)).toBe('crumb:climate.guard.pick')
      expect(await drawn(page)).toMatchObject({ nodes: [], wires: [], none: word('cas.map.no_children'), rows: 0 })
      expect(await fits(page)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a capsule's own pass-through wire shows as a Through line in its zoom`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.getByLabel(word('cas.map.search')).fill('relayuse.pass')
      await page.locator('[data-map-row="relayuse.pass"]').focus()
      await page.locator('[data-map-row="relayuse.pass"] .app-map-zoom').click()
      await expect.poll(focused.bind(null, page)).toBe('crumb:relayuse.pass')
      expect(await drawn(page)).toMatchObject({ self: [fill('cas.map.self_wire', { from: 'key', to: 'passed' })], nodes: [], wires: [],
        none: word('cas.map.no_children') })
      expect(await fits(page)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a stub zooms to its other end by keyboard, and a script draws thin value and thick order lines`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.getByLabel(word('cas.map.search')).fill('climate.guard.checks')
      await page.locator('[data-map-row="climate.guard.checks"]').focus()
      await page.locator('[data-map-row="climate.guard.checks"] .app-map-zoom').click()
      await expect.poll(focused.bind(null, page)).toBe('crumb:climate.guard.checks')
      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('stub:climate.guard.check')
      expect(await outlined(page)).toBe(true)
      expect((await page.locator('[data-map-stub-go]').boundingBox()).height).toBeGreaterThanOrEqual(24)
      await page.keyboard.press('Enter')
      await expect.poll(focused.bind(null, page)).toBe('arrived:climate.guard.pick')
      expect(await outlined(page)).toBe(true)
      expect(await page.locator('[aria-current="location"]').innerText()).toBe(titleOf('climate.guard'))
      expect(await page.locator('[data-map-diagram] [data-map-line="value"]').count()).toBe(4)
      expect(await fits(page)).toBe(true)
      // A script's steps: a thin value line and a thick order line, the diagram no wider than the page.
      await page.locator('.app-map-path button').first().click()
      await page.getByLabel(word('cas.map.search')).fill('alerts.log')
      await page.locator('[data-map-row="alerts.log"]').focus()
      await page.locator('[data-map-row="alerts.log"] .app-map-zoom').click()
      await expect.poll(focused.bind(null, page)).toBe('crumb:alerts.log')
      const widths = await page.evaluate(() => [...document.querySelectorAll('[data-map-diagram] [data-map-line]')]
        .map(line => [line.dataset.mapLine, parseFloat(getComputedStyle(line).strokeWidth)]))
      expect(widths).toEqual([['value', 1.5], ['order', 4]])
      const box = await page.locator('[data-map-diagram]').boundingBox()
      expect(box.width).toBeGreaterThan(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(await page.locator('[data-map-order]').innerText()).toBe(fill('cas.map.order_edge', { from: 'alerts.log.start', to: 'alerts.log.end', exit: 'next' }))
      expect(await fits(page)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a click on the minimap focuses and shows the row under it, and its shading follows the scroll`, async () => {
    const { page, errors } = await open(width)
    try {
      const minimap = page.locator('[data-map-minimap]')
      const box = await minimap.boundingBox()
      expect(box.height).toBe(40)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      const rows = await page.locator('[data-map-row]').evaluateAll(each => each.map(row => row.dataset.mapRow))
      const seen = () => page.locator('[data-map-minimap-seen]').getAttribute('x').then(Number)
      const before = await seen()
      // A row three quarters along: the click makes the row under the pointer current, focused and on screen. At phone
      // width a row is under a pixel wide, so the pointer's pixel holds that row or its neighbour.
      const target = Math.floor(rows.length * 0.75), slack = Math.ceil(rows.length / box.width)
      await minimap.click({ position: { x: (target + 0.5) / rows.length * box.width, y: 20 } })
      await expect.poll(focused.bind(null, page)).toMatch(/^row:/)
      const picked = (await focused(page)).slice(4)
      expect(Math.abs(rows.indexOf(picked) - target)).toBeLessThanOrEqual(slack)
      const row = await page.locator(`[data-map-row="${picked}"]`).boundingBox()
      const viewport = page.viewportSize()
      expect(row.y).toBeGreaterThanOrEqual(0)
      expect(row.y + row.height).toBeLessThanOrEqual(viewport.height)
      expect(await page.locator('[data-map-minimap-current]').getAttribute('data-map-minimap-current')).toBe(picked)
      await expect.poll(seen).toBeGreaterThan(before)
      // The minimap stays in the window above the picked row, which it doesn't cover, and still does after more scrolling.
      const strip = await minimap.boundingBox()
      expect(strip.y).toBeGreaterThanOrEqual(0)
      expect(strip.y + strip.height).toBeLessThanOrEqual(row.y)
      // A wheel scroll lands after the call returns: wait for the page to arrive before the next step.
      const wheel = async dy => {
        const [from, most] = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight])
        await page.mouse.wheel(0, dy)
        await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(Math.round(Math.max(0, Math.min(most, from + dy))))
      }
      await wheel(2000)
      await expect.poll(() => minimap.boundingBox().then(after => Math.round(after.y))).toBe(0)
      // A floating bar (positioned, with no z-index, later in the page) still paints over the stuck strip.
      expect(await page.evaluate(() => {
        const strip = document.querySelector('[data-map-minimap]').getBoundingClientRect(), bar = document.createElement('div')
        bar.style.cssText = `position: fixed; left: ${strip.left}px; top: 0; width: 40px; height: 40px`
        document.body.append(bar)
        const over = document.elementFromPoint(strip.left + 20, 20) === bar
        bar.remove()
        return over
      })).toBe(true)
      // Keys and Tab never leave the focused row, or a button in it, under the strip, even with the row scrolled under it.
      const clear = () => page.evaluate(() => document.activeElement.getBoundingClientRect().top >=
        document.querySelector('[data-map-minimap]').getBoundingClientRect().bottom - 0.5)
      for (const key of ['ArrowUp', 'Home', 'End', 'ArrowUp']) {
        await page.keyboard.press(key)
        await expect.poll(clear, key).toBe(true)
      }
      await wheel((await page.evaluate(() => document.activeElement.getBoundingClientRect().top)) - 20)
      await page.keyboard.press('Tab')
      await expect.poll(clear, 'Tab').toBe(true)
      expect(await fits(page)).toBe(true)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px a wide diagram shrinks no further than it can be read, then scrolls in its own box, a focus stop`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.getByLabel(word('cas.map.search')).fill('lifetimes.run')
      await page.locator('[data-map-row="lifetimes.run"]').focus()
      await page.locator('[data-map-row="lifetimes.run"] .app-map-zoom').click()
      await expect.poll(focused.bind(null, page)).toBe('crumb:lifetimes.run')
      const shown = await page.evaluate(() => {
        const svg = document.querySelector('[data-map-diagram]'), box = svg.parentElement
        return { scale: svg.getBoundingClientRect().width / svg.viewBox.baseVal.width, scrolls: box.scrollWidth > box.clientWidth,
          stop: box.tabIndex === 0 && box.getAttribute('role') === 'img' && box.hasAttribute('data-focus-stop') }
      })
      expect(shown.scale).toBeGreaterThanOrEqual(0.8 - 0.001)
      // Every title fits inside its box as drawn.
      const spill = await page.evaluate(() => [...document.querySelectorAll('[data-map-diagram] g')].filter(group =>
        group.querySelector('text').getComputedTextLength() + 16 > Number(group.querySelector('rect').getAttribute('width'))).length)
      expect(spill).toBe(0)
      expect(shown.stop).toBe(shown.scrolls)
      // At 375 px lifetimes.run is too wide to fit at 0.8, so it scrolls.
      if (width === 375) expect(shown.scrolls).toBe(true)
      expect(await fits(page)).toBe(true)
      if (shown.scrolls) {
        await page.keyboard.press('Tab')
        expect(await focused(page)).toBe('diagram')
        expect(await outlined(page)).toBe(true)
        await page.keyboard.press('ArrowRight')
        await expect.poll(() => page.evaluate(() => document.querySelector('[data-map-diagram-box]').scrollLeft)).toBeGreaterThan(0)
        expect(await page.locator('[data-map-diagram-box]').getAttribute('aria-label')).toBe(word('cas.map.diagram'))
      }
      // The box's own size, not a new zoom, decides whether it scrolls: climate.guard fits at 1440, and narrowed in place
      // its box becomes a focus stop.
      if (width === 1440) {
        await page.keyboard.press('Escape')
        await page.getByLabel(word('cas.map.search')).fill('climate.guard')
        await page.locator('[data-map-row="climate.guard"]').focus()
        await page.locator('[data-map-row="climate.guard"] .app-map-zoom').click()
        await expect.poll(focused.bind(null, page)).toBe('crumb:climate.guard')
        expect(await page.evaluate(() => { const box = document.querySelector('[data-map-diagram-box]'); return box.scrollWidth > box.clientWidth })).toBe(false)
        expect(await page.evaluate(() => document.querySelector('[data-map-diagram-box]').tabIndex)).toBe(-1)
        await page.setViewportSize({ width: 320, height: 700 })
        await expect.poll(() => page.evaluate(() => document.querySelector('[data-map-diagram-box]').tabIndex)).toBe(0)
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
