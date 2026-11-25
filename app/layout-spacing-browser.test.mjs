// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 ARC-0015 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2159 spec, in the built app with a fixture built here (nothing emitted, no package or compiler change). At
// 1440 px the space the host draws between its children is its resolved layout.child_gap - the catalogue's
// default 16 replaces the theme's 12 px --theme-pad. A child's layout.gap_before and layout.gap_after replace child_gap on their own
// side (40 px before the middle child, 8 px after it), and its layout.padding sets its inner padding; -1 leaves the
// padding at the theme's value, 12 px at 1440.
// The fixture is the app's own app/frame/text shape built from demo-image.json's compiled capsules: an app capsule whose
// contents hold a frame (dest), whose children host holds one, two and three in placement order. The distances are
// measured between the drawn boxes and the padding from the drawn style, so a stylesheet or an inline declaration both
// count; only what the person sees is asserted.
// Expected red on the base commit: every distance is the theme's 12 px and every padding the same, since
// the app reads none of the four settings.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
const CHILD_GAP = 'layout.child_gap', GAP_BEFORE = 'layout.gap_before', GAP_AFTER = 'layout.gap_after', PADDING = 'layout.padding'
// One compiled capsule shape from the demo image, with the renderer and home this fixture needs.
function capsule(id, renderer = 'text', parent = 'app', host = 'contents') {
  const entry = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
  entry.declaration.id = id
  entry.declaration.type = { id: renderer === 'frame' ? 'panel' : renderer, version: 1 }
  entry.renderer = renderer
  entry.settings = {}
  entry.text.title_key = `${id}.title`
  if (entry.declaration.text) entry.declaration.text.title_key = entry.text.title_key
  setFixed(entry, 'behaviour.pop_out', false)
  if (parent) entry.home = { capsule: parent, revision: 1, host }; else delete entry.home
  return entry
}
// The workspace: app > dest (a frame with a children host) > one, two, three, drawn in that placement order.
async function fixture(change = () => {}) {
  const entries = [capsule('app', 'app', ''), capsule('dest', 'frame'), capsule('one', 'text', 'dest', 'children'),
    capsule('two', 'text', 'dest', 'children'), capsule('three', 'text', 'dest', 'children')]
  for (const [order, id] of ['one', 'two', 'three'].entries()) setFixed(entries.find(c => c.declaration.id === id), 'placement.order', order)
  const capsules = Object.fromEntries(entries.map(entry => [entry.declaration.id, entry]))
  change(capsules)
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {}, theme: demo.theme, capsules,
    text: { 'en-GB': Object.fromEntries(entries.map(entry => [entry.text.title_key,
      { text: entry.declaration.id, source: { text: 'en-GB', path: `/entries/${entry.text.title_key}` } }])) } }
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}

const outDir = tempFolder('layout-spacing')
let server, browser, origin, current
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

// The app at a width, drawing whatever image the test has put in `current`.
async function open(width, css = '') {
  const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await page.route(`${origin}/__spacing__.json`, route => route.fulfill({ json: current }))
  if (css) await page.route('**/*.css', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: `${await response.text()}\n${css}` })
  })
  await page.goto(`${origin}/?image=/__spacing__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator('[data-capsule-id="one"]').waitFor()
  return { page, errors }
}
// What the person sees: the space between the drawn boxes of neighbouring children, and the capsule's inner padding.
const measure = page => page.evaluate(() => {
  const at = id => document.querySelector(`[data-capsule-id="${id}"]`)
  const box = id => at(id).getBoundingClientRect()
  const style = (id, property) => Number.parseFloat(getComputedStyle(at(id))[property])
  const host = document.querySelector('.capsule-host[data-host="children"]')
  return {
    betweenOneTwo: box('two').top - box('one').bottom,
    betweenTwoThree: box('three').top - box('two').bottom,
    paddingOne: style('one', 'paddingTop'), paddingTwo: style('two', 'paddingTop'),
    rowGap: Number.parseFloat(getComputedStyle(host).rowGap),
  }
})

for (const width of [1440]) test(`Done 1, 2 and 4 at ${width}px: child_gap, gap_before, gap_after and padding are the drawn spacing`, async () => {
  current = await fixture(capsules => {
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.two, GAP_BEFORE, 40)
    setFixed(capsules.two, GAP_AFTER, 8)
    setFixed(capsules.one, PADDING, 4)
  })
  const { page, errors } = await open(width)
  try {
    const drawn = await measure(page)
    expect(drawn.betweenOneTwo, 'gap_before replaces child_gap before the middle child').toBeCloseTo(40, 0)
    expect(drawn.betweenTwoThree, 'gap_after replaces child_gap after it').toBeCloseTo(8, 0)
    expect(drawn.paddingOne, 'layout.padding sets the inner padding').toBeCloseTo(4, 0)
    expect(drawn.paddingTwo, 'padding -1 keeps the theme padding at this width').toBeCloseTo(12, 0)
    expect(await page.locator('[role="alert"]').count(), 'no setting is refused').toBe(0)
    expect(errors).toEqual([])
    // The catalogue default: child_gap 16 replaces the theme's 12 px --theme-pad, and its two-thirds rule, everywhere.
    current = await fixture()
    await page.goto(`${origin}/?image=/__spacing__.json`)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
    await page.locator('[data-capsule-id="one"]').waitFor()
    const fallback = await measure(page)
    expect(fallback.betweenOneTwo, 'child_gap\'s default 16 at every width').toBeCloseTo(16, 0)
    expect(fallback.betweenTwoThree, 'the same on the next boundary').toBeCloseTo(16, 0)
    expect(fallback.paddingOne, 'padding -1 keeps today\'s padding here too').toBeCloseTo(12, 0)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// A side can itself cause a flex wrap. Removing its horizontal margin must not unwrap the child again and leave a
// stale vertical axis. Recheck the final boxes after layout has settled, then widen and narrow the same host. The host
// is narrowed here by its own width, in a 1440 px window.
test('Kind filters: a gap-induced wrap settles and follows host resizing', async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'table'; capsules.dest.declaration.type.id = 'table'
    // The host is narrowed to the children's own drawn widths, so they have to stay content-sized for the 40 px side
    // to force the wrap: since ticket 2250 the default weight 1 stretches them to fill a host with room left, which
    // would hide the wrap this test is about.
    for (const id of ['one', 'two']) { capsules[id].home.host = 'filters'; setFixed(capsules[id], PADDING, 40); setFixed(capsules[id], 'layout.weight', 0) }
    setFixed(capsules.three, 'placement.shown', false)
    setFixed(capsules.dest, CHILD_GAP, 24); setFixed(capsules.two, GAP_BEFORE, 40)
  })
  const { page, errors } = await open(1440)
  try {
    const narrow = await page.evaluate(() => {
      const host = document.querySelector('.host-filters')
      const a = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const b = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      const width = a.width + b.width + 32
      host.style.width = `${width}px`
      return width
    })
    const distance = () => page.evaluate(() => {
      const a = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const b = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      return [Math.round(b.top - a.bottom), Math.round(b.left - a.left)]
    })
    await expect.poll(distance).toEqual([40, 0])
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await distance()).toEqual([40, 0])
    await page.locator('.host-filters').evaluate(e => { e.style.width = '100%' })
    await expect.poll(() => page.evaluate(() => {
      const a = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const b = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      return [Math.round(b.left - a.right), Math.round(b.top - a.top)]
    })).toEqual([40, 0])
    await page.locator('.host-filters').evaluate((e, width) => { e.style.width = `${width}px` }, narrow)
    await expect.poll(distance).toEqual([40, 0])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// task-2169-finding-1: auto-fit grids keep their columns and choose the spacing axis from the rendered row.
for (const [renderer, host] of [['logic_graph', 'nodes'], ['logic_graph', 'steps'], ['dock', 'tabs']]) {
  test(`Responsive ${host}: gap overrides follow grid rows at 1440px`, async () => {
    current = await fixture(capsules => {
      capsules.dest.renderer = renderer; capsules.dest.declaration.type.id = renderer
      if (renderer === 'dock') setFixed(capsules.dest, 'behaviour.tabs', true)
      for (const id of ['one', 'two', 'three']) capsules[id].home.host = host
      setFixed(capsules.dest, CHILD_GAP, 24)
      setFixed(capsules.two, GAP_BEFORE, 40); setFixed(capsules.two, GAP_AFTER, 8)
    })
    const { page, errors } = await open(1440)
    const boxes = () => page.evaluate(() => ['one', 'two', 'three'].map(id =>
      document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect().toJSON()))
    try {
      await expect.poll(async () => {
        const [a, b, c] = await boxes()
        return [Math.round(b.left - a.right), Math.round(c.left - b.right), Math.round(b.top - a.top), Math.round(c.top - a.top)]
      }).toEqual([40, 8, 0, 0])
      expect(await page.locator('[role="alert"]').allTextContents()).toEqual([])
      expect(errors).toEqual([])
    } finally { await page.close() }
  }, 250000)
}

// Implement edges: measure the other flow axis and the frame host's main area, rather than only the plain grid.
for (const width of [1440]) test(`Responsive nodes at ${width}px: a maximum side cannot disguise the grid row`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'logic_graph'; capsules.dest.declaration.type.id = 'logic_graph'
    for (const id of ['one', 'two', 'three']) capsules[id].home.host = 'nodes'
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.two, GAP_BEFORE, 200); setFixed(capsules.two, GAP_AFTER, 0)
  })
  const { page, errors } = await open(width)
  try {
    await expect.poll(() => page.evaluate(width => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      return width === 1440
        ? [Math.round(box('two').left - box('one').right), Math.round(box('three').left - box('two').right), Math.round(box('two').top - box('one').top)]
        : [Math.round(box('two').top - box('one').bottom), Math.round(box('three').top - box('two').bottom), Math.round(box('two').left - box('one').left)]
    }, width)).toEqual([200, 0, 0])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

test('Responsive nodes: an inline run occupies one grid cell', async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'logic_graph'; capsules.dest.declaration.type.id = 'logic_graph'
    capsules.four = structuredClone(capsules.three); capsules.four.declaration.id = 'four'
    setFixed(capsules.four, 'placement.order', 3)
    for (const id of ['one', 'two', 'three', 'four']) capsules[id].home.host = 'nodes'
    for (const id of ['one', 'two']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.three, GAP_BEFORE, 40); setFixed(capsules.three, GAP_AFTER, 8)
  })
  const { page, errors } = await open(1440)
  try {
    await expect.poll(() => page.evaluate(() => {
      const a = document.querySelector('.capsule-flow').getBoundingClientRect()
      const b = document.querySelector('[data-capsule-id="three"]').getBoundingClientRect()
      const c = document.querySelector('[data-capsule-id="four"]').getBoundingClientRect()
      return [Math.round(b.left - a.right), Math.round(c.left - b.right), Math.round(b.top - a.top), Math.round(c.top - a.top)]
    })).toEqual([40, 8, 0, 0])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

for (const width of [1440]) test(`Edge at ${width}px: horizontal hosts and facing overrides use one gap`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'bar'; capsules.dest.declaration.type.id = 'bar'
    for (const id of ['one', 'two', 'three']) capsules[id].home.host = 'body'
    for (const [key, value] of Object.entries({ 'layout.edge': 'top', 'layout.thickness': 160,
      'behaviour.show': 'always', 'placement.phone': 'keep', [CHILD_GAP]: 24 })) setFixed(capsules.dest, key, value)
    setFixed(capsules.one, GAP_AFTER, 8); setFixed(capsules.two, GAP_BEFORE, 40); setFixed(capsules.two, GAP_AFTER, 0)
  })
  const { page, errors } = await open(width)
  try {
    const distances = await page.evaluate(() => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      return [box('two').left - box('one').right, box('three').left - box('two').right]
    })
    expect(distances).toEqual([40, 0])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

for (const width of [1440]) for (const undocked of [false, true]) test(
  `${undocked ? 'Kind undocked frame' : 'Edge'} at ${width}px: the app frame main is a column of the app's children`, async () => {
  current = await fixture(capsules => {
    const bar = capsule('edge', 'bar'); capsules.edge = bar
    for (const [key, value] of Object.entries({ 'layout.edge': 'top', 'layout.thickness': 80,
      'behaviour.show': 'always', 'placement.phone': 'keep' })) setFixed(bar, key, value)
    if (undocked) setFixed(bar, 'placement.target', 'float')
    for (const [order, id] of ['one', 'two', 'three'].entries()) {
      capsules[id].home = { capsule: 'app', host: 'contents', revision: 1 }; setFixed(capsules[id], 'placement.order', order)
    }
    setFixed(capsules.dest, 'placement.shown', false)
    setFixed(capsules.app, CHILD_GAP, 24)
    // The main area is one column, so a child's side spaces it from the child above it.
    setFixed(capsules.three, GAP_BEFORE, 40)
  })
  // The extra bar's title belongs to this in-memory fixture too.
  current.text['en-GB']['edge.title'] = { text: 'Edge' }
  current.text['en-GB']['cas.app.move'] = { text: 'Move' }
  const { page, errors } = await open(width)
  try {
    const distances = await page.evaluate(() => {
      const one = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const two = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      const three = document.querySelector('[data-capsule-id="three"]').getBoundingClientRect()
      return [Math.round(two.top - one.bottom), Math.round(three.top - two.bottom)]
    })
    expect(distances, 'child_gap, then the gap before the third child').toEqual([24, 40])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// PR 1079 review: an app whose settings hold no child_gap keeps the look's own spacing (workbench.css, pad x 1.67), not
// the catalogue's 16 that setting() falls back to.
test("an app with no child_gap of its own keeps the look's gap between its children at 1440px", async () => {
  // A bar beside the app gives it the frame whose main column the look spaces, as the Edge case above does.
  current = await fixture(capsules => {
    const bar = capsule('edge', 'bar'); capsules.edge = bar
    for (const [key, value] of Object.entries({ 'layout.edge': 'top', 'layout.thickness': 80,
      'behaviour.show': 'always', 'placement.phone': 'keep' })) setFixed(bar, key, value)
    for (const [order, id] of ['one', 'two', 'three'].entries()) {
      capsules[id].home = { capsule: 'app', host: 'contents', revision: 1 }; setFixed(capsules[id], 'placement.order', order)
    }
    setFixed(capsules.dest, 'placement.shown', false)
  })
  current.text['en-GB']['edge.title'] = { text: 'Edge' }
  current.text['en-GB']['cas.app.move'] = { text: 'Move' }
  const { page, errors } = await open(1440)
  try {
    expect(await page.locator('[data-capsule-id="app"] .frame-main').count(), 'the app draws its frame').toBe(1)
    const [gap, look] = await page.evaluate(() => {
      const one = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const two = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(document.querySelector('[data-capsule-id="app"]')).getPropertyValue('--theme-pad'))
      return [Math.round(two.top - one.bottom), Math.round(pad * 1.67)]
    })
    expect(look).toBeGreaterThan(16)
    expect(gap, "the look's gap, not the catalogue default").toBe(look)
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// Review round 2 (task-2178-finding-1): every way a host lays out its children reads the rows the host actually drew, so
// a child's gap_before and gap_after move the distance to its neighbour in the direction that neighbour was drawn:
// across a row, down a column, and down once a wrapping host puts each child on a line of its own. The middle child asks
// for 40 px before it and 8 px after it, and the children's 80 px padding keeps each on its own line in every
// host that wraps. Each kind below is measured at 1440 px.
const boxes = page => page.evaluate(() => ['one', 'two', 'three'].map(id =>
  document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect().toJSON()))
// The two gaps, and whether the three children share a line's top (across) or a column's left (down).
async function spacing(page) {
  const [one, two, three] = await boxes(page)
  return { across: [Math.round(two.left - one.right), Math.round(three.left - two.right)],
    down: [Math.round(two.top - one.bottom), Math.round(three.top - two.bottom)],
    line: Math.round(Math.abs(two.top - one.top)), column: Math.round(Math.abs(two.left - one.left)) }
}
// The overrides every kind sets, and the host that lays them out.
const spaced = (capsules, host) => {
  for (const id of ['one', 'two', 'three']) { capsules[id].home.host = host; setFixed(capsules[id], PADDING, 80) }
  setFixed(capsules.dest, CHILD_GAP, 24)
  setFixed(capsules.two, GAP_BEFORE, 40); setFixed(capsules.two, GAP_AFTER, 8)
}
async function expectSpacing(width, axis) {
  const { page, errors } = await open(width)
  try {
    await expect.poll(async () => {
      const at = await spacing(page)
      return axis === 'across' ? [...at.across, at.line] : [...at.down, at.column]
    }).toEqual([40, 8, 0])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([])
    expect(errors).toEqual([])
  } finally { await page.close() }
}
// .host-filters: a flex row that wraps.
for (const width of [1440]) test(`Kind filters at ${width}px: a wrapping filters host spaces its lines`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'table'; capsules.dest.declaration.type.id = 'table'
    spaced(capsules, 'filters')
  })
  await expectSpacing(width, 'across')
}, 250000)
// Child size changes can wrap or unwrap the same host without a window resize. The host is held at 375 px wide here (its
// own width, in a 1440 px window), where the children's 80 px padding puts each on a line of its own.
test('Kind filters: child size changes reflow at the same host width', async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'table'; capsules.dest.declaration.type.id = 'table'
    spaced(capsules, 'filters')
  })
  const { page, errors } = await open(1440)
  try {
    await page.locator('.host-filters').evaluate(e => { e.style.width = '375px' })
    await expect.poll(async () => { const at = await spacing(page); return [...at.down, at.column] }).toEqual([40, 8, 0])
    await page.locator('.host-filters [data-capsule-id]').evaluateAll(elements => elements.forEach(e => { e.style.padding = '0px' }))
    await expect.poll(async () => { const at = await spacing(page); return [...at.across, at.line] }).toEqual([40, 8, 0])
    await page.locator('.host-filters [data-capsule-id]').evaluateAll(elements => elements.forEach(e => { e.style.padding = '80px' }))
    await expect.poll(async () => { const at = await spacing(page); return [...at.down, at.column] }).toEqual([40, 8, 0])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)
// task-2211-finding-1: layout positions have more precision than CSSOM serializes. A fractional host width must not
// leave reserved trailing space behind when its children shrink, in any of the wrapping hosts or an inline run.
for (const width of [1440]) for (const kind of ['filters', 'toolbar host', 'toolbar form', 'inline run']) test(
  `Edge fractional reservation ${kind} at ${width}px: shrinking children releases wrap space`, async () => {
  current = await fixture(capsules => {
    const host = kind === 'filters' ? 'filters' : kind === 'toolbar host' ? 'toolbar' : 'children'
    if (kind === 'filters' || kind === 'toolbar host') {
      capsules.dest.renderer = 'table'; capsules.dest.declaration.type.id = 'table'
    } else if (kind === 'toolbar form') {
      capsules.dest.declaration.type.id = 'spacing.panel'; setFixed(capsules.dest, 'placement.display', 'toolbar')
    } else for (const id of ['one', 'two', 'three']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    spaced(capsules, host)
  })
  const { page, errors } = await open(width, '[data-capsule-id="dest"] > .capsule-host { width: 297.328125px; }')
  try {
    const selector = '[data-capsule-id="dest"] > .capsule-host'
    const drawn = async axis => {
      const at = await spacing(page)
      return axis === 'across' ? [...at.across, at.line] : [...at.down, at.column]
    }
    await expect.poll(() => drawn('down')).toEqual([40, 8, 0])
    // Repeat the transition: releasing one reservation must not prevent the next wrap from being reserved afresh.
    for (const padding of [0, 80, 0]) {
      await page.locator(`${selector} [data-capsule-id]`).evaluateAll((elements, value) => {
        for (const element of elements) element.style.padding = `${value}px`
      }, padding)
      await expect.poll(() => drawn(padding === 0 ? 'across' : 'down')).toEqual([40, 8, 0])
    }
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// .host-toolbar: the same flex row for a table's toolbar.
for (const width of [1440]) test(`Kind toolbar host at ${width}px: a wrapping toolbar host spaces its lines`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'table'; capsules.dest.declaration.type.id = 'table'
    spaced(capsules, 'toolbar')
  })
  await expectSpacing(width, 'across')
}, 250000)
// A capsule drawn in the toolbar form draws its own children in a wrapping flex row too.
for (const width of [1440]) test(`Kind toolbar form at ${width}px: a toolbar capsule spaces its children`, async () => {
  current = await fixture(capsules => {
    capsules.dest.declaration.type.id = 'spacing.panel'
    setFixed(capsules.dest, 'placement.display', 'toolbar')
    spaced(capsules, 'children')
  })
  await expectSpacing(width, 'across')
}, 250000)
// A top bar's body is one row of columns that scrolls sideways, at every width.
for (const width of [1440]) test(`Kind bar row at ${width}px: a top bar spaces its children across`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'bar'; capsules.dest.declaration.type.id = 'bar'
    for (const [key, value] of Object.entries({ 'layout.edge': 'top', 'layout.thickness': 160,
      'behaviour.show': 'always', 'placement.phone': 'keep' })) setFixed(capsules.dest, key, value)
    spaced(capsules, 'body')
  })
  await expectSpacing(width, 'across')
}, 250000)
// A left bar's body is a column of children.
for (const width of [1440]) test(`Kind bar column at ${width}px: a left bar spaces its children down`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'bar'; capsules.dest.declaration.type.id = 'bar'
    for (const [key, value] of Object.entries({ 'layout.edge': 'left', 'layout.thickness': 160,
      'behaviour.show': 'always', 'placement.phone': 'keep' })) setFixed(capsules.dest, key, value)
    spaced(capsules, 'body')
  })
  await expectSpacing(width, 'down')
}, 250000)
// Inline capsules wrap within one host cell. Their own overrides follow those internal rows too.
for (const width of [1440]) test(`Kind wrapping inline run at ${width}px: sides follow the run's rendered lines`, async () => {
  current = await fixture(capsules => {
    for (const id of ['one', 'two', 'three']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    spaced(capsules, 'children')
  })
  await expectSpacing(width, 'across')
}, 250000)

// An inline run is one cell of its host. At
// 1440 px the three cells share one grid row, so the middle cell's sides run across it.
for (const width of [1440]) test(`Kind inline run at ${width}px: an inline run spaces its capsules and its neighbour`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'logic_graph'; capsules.dest.declaration.type.id = 'logic_graph'
    capsules.four = structuredClone(capsules.three); capsules.four.declaration.id = 'four'
    setFixed(capsules.four, 'placement.order', 3)
    for (const id of ['one', 'two', 'three', 'four']) capsules[id].home.host = 'nodes'
    for (const id of ['one', 'two']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.two, GAP_BEFORE, 40)
    setFixed(capsules.three, GAP_BEFORE, 40); setFixed(capsules.three, GAP_AFTER, 8)
  })
  const { page, errors } = await open(width)
  try {
    await expect.poll(() => page.evaluate(w => {
      const one = document.querySelector('[data-capsule-id="one"]').getBoundingClientRect()
      const two = document.querySelector('[data-capsule-id="two"]').getBoundingClientRect()
      const run = document.querySelector('.capsule-flow').getBoundingClientRect()
      const three = document.querySelector('[data-capsule-id="three"]').getBoundingClientRect()
      const four = document.querySelector('[data-capsule-id="four"]').getBoundingClientRect()
      // The two capsules inside the run, then the run's neighbour's side, then the following side.
      return w === 1440
        ? [Math.round(two.left - one.right), Math.round(three.left - run.right), Math.round(four.left - three.right),
          Math.round(Math.abs(three.top - run.top))]
        : [Math.round(two.left - one.right), Math.round(three.top - run.bottom), Math.round(four.top - three.bottom),
          Math.round(Math.abs(three.left - run.left)), Math.round(Math.abs(four.left - run.left))]
    }, width)).toEqual(width === 1440 ? [40, 40, 8, 0] : [40, 40, 8, 0, 0])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

for (const width of [1440]) test(`Kind framed inline run at ${width}px: the frame main spaces the run and its neighbour`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'bar'; capsules.dest.declaration.type.id = 'bar'
    for (const [key, value] of Object.entries({ 'layout.edge': 'top', 'layout.thickness': 80,
      'behaviour.show': 'always', 'placement.phone': 'keep' })) setFixed(capsules.dest, key, value)
    for (const id of ['one', 'two', 'three']) capsules[id].home = { capsule: 'app', revision: 1, host: 'contents' }
    for (const id of ['one', 'two']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    setFixed(capsules.app, CHILD_GAP, 24)
    setFixed(capsules.two, GAP_BEFORE, 40)
    setFixed(capsules.three, GAP_BEFORE, 40)
  })
  const { page, errors } = await open(width)
  try {
    await expect.poll(() => page.evaluate(() => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      const run = document.querySelector('.frame-main > .capsule-flow').getBoundingClientRect()
      return [Math.round(box('two').left - box('one').right), Math.round(box('three').top - run.bottom)]
    })).toEqual([40, 40])
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// Review round 4 (task-2202-finding-1): an inline run's own first and last sides space the run itself against its
// host neighbours. They move the whole run the way the host drew that neighbour, and never indent the run or pad its
// inside. Each boundary at 1440 px, with the run before or after a block capsule.
for (const width of [1440]) for (const boundary of ['after', 'before']) test(
  `Edge inline run ${boundary} at ${width}px: the run's own side spaces the neighbouring host cell`, async () => {
  current = await fixture(capsules => {
    for (const id of ['one', 'two']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    setFixed(capsules.dest, CHILD_GAP, 24)
    if (boundary === 'after') setFixed(capsules.two, GAP_AFTER, 40)
    else {
      // The block capsule comes first, so the run follows it and its first capsule's side faces that cell.
      setFixed(capsules.one, GAP_BEFORE, 40)
      setFixed(capsules.three, 'placement.order', 0)
      setFixed(capsules.one, 'placement.order', 1); setFixed(capsules.two, 'placement.order', 2)
    }
  })
  const { page, errors } = await open(width)
  try {
    await expect.poll(() => page.evaluate(edge => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      const run = document.querySelector('.capsule-flow').getBoundingClientRect()
      const one = box('one'), two = box('two'), three = box('three')
      // The run's own internal spacing keeps child_gap, whichever way the two capsules wrapped.
      const inside = Math.round(Math.abs(two.top - one.top)) === 0 ? two.left - one.right : two.top - one.bottom
      return edge === 'after'
        ? [Math.round(three.top - run.bottom), Math.round(three.left - run.left), Math.round(inside)]
        : [Math.round(run.top - three.bottom), Math.round(run.left - three.left), Math.round(one.left - run.left), Math.round(inside)]
    }, boundary)).toEqual(boundary === 'after' ? [40, 0, 24] : [40, 0, 0, 24])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)

// The same run sides in an auto-fit grid: the run spaces the cells beside it in its row, and the run is never shifted
// sideways.
for (const width of [1440]) test(`Kind inline run endpoints at ${width}px: the run spaces both host neighbours`, async () => {
  current = await fixture(capsules => {
    capsules.dest.renderer = 'logic_graph'; capsules.dest.declaration.type.id = 'logic_graph'
    capsules.zero = structuredClone(capsules.three); capsules.zero.declaration.id = 'zero'
    for (const [order, id] of ['zero', 'one', 'two', 'three'].entries()) {
      capsules[id].home.host = 'nodes'; setFixed(capsules[id], 'placement.order', order)
    }
    for (const id of ['one', 'two']) {
      capsules[id].renderer = 'frame'; capsules[id].declaration.type.id = 'spacing.panel'
      setFixed(capsules[id], 'placement.display', 'inline')
    }
    setFixed(capsules.dest, CHILD_GAP, 24)
    setFixed(capsules.one, GAP_BEFORE, 40); setFixed(capsules.two, GAP_AFTER, 40)
  })
  const { page, errors } = await open(width)
  try {
    await expect.poll(() => page.evaluate(w => {
      const box = id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect()
      const run = document.querySelector('.capsule-flow').getBoundingClientRect()
      const zero = box('zero'), three = box('three')
      return w === 1440
        ? [Math.round(run.left - zero.right), Math.round(three.left - run.right), Math.round(run.top - zero.top)]
        : [Math.round(run.top - zero.bottom), Math.round(three.top - run.bottom), Math.round(run.left - zero.left)]
    }, width)).toEqual([40, 40, 0])
    expect(await page.locator('[role="alert"]').allTextContents()).toEqual([]); expect(errors).toEqual([])
  } finally { await page.close() }
}, 250000)
