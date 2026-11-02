// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
// @vitest-environment node
// Ticket 2250 spec. Only compiled fixture data, host extents and the store transport are supplied here.
// No CSS gives children a width, height, flex-grow or weight. The zero-weight drawing supplies content sizes;
// the independent oracle adds proportional free space to those sizes and measures actual capsule boxes.
// Expected red: children keep their content sizes and stored weights are unknown. CAS controls already pass.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { schemaDigests } from './src/schema-digest'
import { setFixed } from './src/fixtures/compiled'
import { fakeStore, stored, PROFILE } from './src/fixtures/store'

const demo = JSON.parse(await readFile('demo-image.json', 'utf8'))
const cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
const WEIGHT = 'layout.weight', ids = ['one', 'two', 'three']
const liveFixture = fileURLToPath(new URL('./src/fixtures/live-connection.ts', import.meta.url))
const evidence = fileURLToPath(new URL('../temp/ticket-2250/', import.meta.url))
const outDir = join(tmpdir(), `capsuleer-weight-${process.pid}`)
function weight(capsule, value) {
  setFixed(capsule, WEIGHT, value)
  // The setting is not in the base catalogue yet; the test image still needs a valid compiled default slot.
  capsule.settings[WEIGHT].layers.catalogue_default = { value: 1,
    source: { catalogue: 'settings', path: '/settings/layout.weight/default' } }
}
let browser, server, origin
beforeAll(async () => {
  await mkdir(evidence, { recursive: true })
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'silent', build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'weight-spec-live-transport', enforce: 'pre', transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/').endsWith('/src/module_bindings/index.ts')) return code +
        `\nimport { DbConnection as Fake, live } from ${JSON.stringify(liveFixture)};\nDbConnection.builder = Fake.builder; live.tables = tables; window.__weightLive = live;\n`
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

function capsule(id, renderer, parent, host) {
  const entry = structuredClone(Object.values(demo.capsules).find(c => c.renderer === 'app' && !c.home))
  entry.declaration.id = id; entry.declaration.type = { id: renderer === 'frame' ? 'panel' : renderer, version: 1 }
  entry.renderer = renderer; entry.settings = {}; entry.text.title_key = `${id}.title`
  if (entry.declaration.text) entry.declaration.text.title_key = entry.text.title_key
  if (parent) entry.home = { capsule: parent, revision: 1, host }; else delete entry.home
  setFixed(entry, 'behaviour.pop_out', false)
  return entry
}
async function fixture(kind, weights, change = () => {}) {
  const bar = ['left', 'right', 'top', 'bottom'].includes(kind)
  const host = bar ? 'body' : kind === 'column' ? 'children' : kind
  const entries = [capsule('app', 'app'), capsule('dest', bar ? 'bar' : kind === 'column' ? 'frame' : 'table', 'app', 'contents'),
    ...ids.map(id => capsule(id, 'text', 'dest', host))]
  const capsules = Object.fromEntries(entries.map(c => [c.declaration.id, c]))
  ids.forEach((id, order) => {
    setFixed(capsules[id], 'placement.order', order)
    if (weights[order] !== undefined) weight(capsules[id], weights[order])
  })
  setFixed(capsules.dest, 'layout.child_gap', 12)
  if (bar) {
    setFixed(capsules.dest, 'layout.edge', kind)
    setFixed(capsules.dest, 'behaviour.show', 'always')
    setFixed(capsules.dest, 'layout.thickness', ['left', 'right'].includes(kind) ? 180 : 140)
  }
  change(capsules)
  const image = { schema: 'capsuleer/app-image@1', format_version: 1, built_against: demo.built_against,
    programs: {}, scripts: {}, machines: {}, theme: demo.theme, capsules,
    text: { 'en-GB': Object.fromEntries(entries.map(c => [c.text.title_key,
      { text: c.declaration.id, source: { text: 'en-GB', path: `/entries/${c.text.title_key}` } }])) } }
  image.built_against = { ...image.built_against, schema_index: [...await schemaDigests(image)][0] }
  return image
}
// Explicit fixture extents create real room. Content-sized columns and CAS get no such styles.
function hostCss(kind, width) {
  if (kind === 'column') return ''
  return `[data-capsule-id="dest"] > .capsule-host { ${['left', 'right'].includes(kind)
    ? 'height: 480px; align-content: start;'
    : `width: ${width === 1440 ? 600 : 300}px;`} }` // 300 at 375 px: Linux fonts leave under 20 px of room at 260
}
async function open(width, image, css = '', store) {
  const page = await browser.newPage({ viewport: { width, height: width === 1440 ? 900 : 812 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', r => r.request().url().startsWith(`${origin}/`) ? r.continue() : r.abort())
  if (css) await page.route('**/*.css', async r => {
    const response = await r.fetch(); await r.fulfill({ response, body: `${await response.text()}\n${css}` })
  })
  await page.route(`${origin}/__weight__.json`, r => r.fulfill({ json: image }))
  if (store) await page.route(`${origin}/v1/database/**`, async r => {
    const q = r.request(), response = await store.fetch(q.url(), { method: q.method(), headers: q.headers(), body: q.postData() })
    await r.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  await page.goto(store ? `${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PROFILE}` : `${origin}/?image=/__weight__.json`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  await page.locator(`[data-capsule-id="${image === cas ? 'cas.navigation.home' : 'one'}"]`).waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  return { page, errors }
}
async function measure(page, vertical = false, children = ids) {
  return page.evaluate(({ ids, vertical }) => {
    const host = document.querySelector('[data-capsule-id="dest"] > .capsule-host')
    const boxes = ids.map(id => document.querySelector(`[data-capsule-id="${id}"]`).getBoundingClientRect())
    const size = b => vertical ? b.height : b.width
    return { sizes: boxes.map(size), extent: size(host.getBoundingClientRect()),
      gaps: boxes.slice(1).map((b, i) => vertical ? b.top - boxes[i].bottom : b.left - boxes[i].right) }
  }, { ids: children, vertical })
}
async function drawing(width, kind, weights, change) {
  const view = await open(width, await fixture(kind, weights, change), hostCss(kind, width))
  try {
    const result = await measure(view.page, ['left', 'right', 'column'].includes(kind))
    expect(view.errors).toEqual([])
    return result
  } finally { await view.page.close() }
}
function shares(basis, actual, weights) {
  const room = basis.extent - basis.sizes.reduce((a, b) => a + b, 0) - basis.gaps.reduce((a, b) => a + b, 0)
  expect(room, 'fixture has positive room to distribute').toBeGreaterThan(20)
  const sum = weights.reduce((a, b) => a + b, 0)
  actual.sizes.forEach((size, i) => expect(size, `child ${ids[i]} content + weighted free space`)
    .toBeCloseTo(basis.sizes[i] + (sum ? room * weights[i] / sum : 0), 0))
  actual.gaps.forEach((gap, i) => expect(gap, 'gaps are not consumed as free space').toBeCloseTo(basis.gaps[i], 0))
}

for (const width of [1440, 375]) {
  for (const kind of ['toolbar', 'filters', 'left', 'right', 'top', 'bottom']) {
    test(`D2 ${kind} distributes existing room by 1:3:0 at ${width}px`, async () => {
      const basis = await drawing(width, kind, [0, 0, 0])
      shares(basis, await drawing(width, kind, [1, 3, 0]), [1, 3, 0])
    })
  }
  test(`D2 default equal weights and all-zero weights in a row at ${width}px`, async () => {
    const basis = await drawing(width, 'toolbar', [0, 0, 0])
    shares(basis, await drawing(width, 'toolbar', [undefined, undefined, undefined]), [1, 1, 1])
    shares(basis, await drawing(width, 'toolbar', [0, 0, 0]), [0, 0, 0])
  })
  test(`D2 all-zero weights leave room unused at ${width}px`, async () => {
    const first = await drawing(width, 'toolbar', [0, 0, 0])
    shares(first, await drawing(width, 'toolbar', [0, 0, 0]), [0, 0, 0])
  })
  for (const kind of ['toolbar', 'left']) for (const bound of ['min', 'max']) {
    test(`D2 ${bound} size bounds ${kind} allocation at ${width}px`, async () => {
      const vertical = kind === 'left', target = bound === 'min' ? 100 : 110
      const image = await fixture(kind, [bound === 'min' ? 0 : 1, 0, 0], c => {
        setFixed(c.one, `layout.${bound}_${vertical ? 'height' : 'width'}`, target)
        setFixed(c.two, 'placement.shown', false); setFixed(c.three, 'placement.shown', false)
      })
      const { page, errors } = await open(width, image, hostCss(kind, width))
      try {
        expect((await measure(page, vertical, ['one'])).sizes[0]).toBeCloseTo(target, 0)
        expect(errors).toEqual([])
      } finally { await page.close() }
    })
  }
  for (const mode of ['hidden', 'float']) test(`Edge ${mode} children take no share at ${width}px`, async () => {
      const change = c => mode === 'hidden' ? setFixed(c.three, 'placement.shown', false)
        : setFixed(c.three, 'placement.target', 'float')
      const draw = async weights => {
        const { page } = await open(width, await fixture('toolbar', weights, change), hostCss('toolbar', width))
        try { return await measure(page, false, ['one', 'two']) } finally { await page.close() }
      }
      shares(await draw([0, 0, 100]), await draw([1, 3, 100]), [1, 3])
  })
  test(`D2 weight leaves child gap overrides intact at ${width}px`, async () => {
    const change = c => { setFixed(c.two, 'layout.gap_before', 24); setFixed(c.two, 'layout.gap_after', 8) }
    const basis = await drawing(width, 'filters', [0, 0, 0], change)
    expect(basis.gaps[0]).toBeCloseTo(24, 0); expect(basis.gaps[1]).toBeCloseTo(8, 0)
    shares(basis, await drawing(width, 'filters', [1, 2, 1], change), [1, 2, 1])
  })
  test(`D3 shared then personal weight redraws on a subscription at ${width}px`, async () => {
    const basis = await drawing(width, 'toolbar', [0, 0, 0])
    const image = await fixture('toolbar', [1, 1, 0])
    const source = { image, values: [stored('two', WEIGHT, 'shared', 3)], at: origin }
    const fake = fakeStore(source), { page, errors } = await open(width, image, hostCss('toolbar', width), fake)
    try {
      const navigations = []; page.on('framenavigated', f => { if (f === page.mainFrame()) navigations.push(f.url()) })
      await expect.poll(() => page.evaluate(() => window.__weightLive?.connections.some(c => c.isActive))).toBe(true)
      const initial = await measure(page)
      const reads = fake.valueReads().length
      fake.writeValue(stored('two', WEIGHT, 'personal', 1))
      await page.evaluate(r => window.__weightLive.publish(BigInt(r), BigInt(r)), fake.world.revision)
      await expect.poll(() => fake.valueReads().length).toBeGreaterThan(reads)
      await expect.poll(async () => (await measure(page)).sizes,
        { message: 'a live personal weight changes the shared allocation' }).not.toEqual(initial.sizes)
      const updated = await measure(page)
      shares(basis, updated, [1, 1, 0])
      fake.writeValue(stored('two', WEIGHT, 'personal', 101, { revision: 2 }))
      const rereads = fake.valueReads().length
      await page.evaluate(r => window.__weightLive.publish(BigInt(r), BigInt(r)), fake.world.revision)
      await expect.poll(() => fake.valueReads().length).toBeGreaterThan(rereads)
      const refusal = page.locator('[data-capsule-id="two"] .capsule-error').filter({ hasText: 'layout.weight' })
      await refusal.waitFor()
      expect((await refusal.allTextContents()).join('\n')).not.toMatch(/no known value type/)
      // An error changes this child's content size. Layer fallback is checked independently in the unit tests.
      expect(navigations, 'no reload').toEqual([]); expect(errors).toEqual([])
    } finally { await page.close() }
  })
  test(`D3 a refused personal weight is shown on its capsule at ${width}px`, async () => {
    const image = await fixture('toolbar', [1, 1, 0])
    const fake = fakeStore({ image, at: origin,
      values: [stored('two', WEIGHT, 'shared', 3), stored('two', WEIGHT, 'personal', 101)] })
    const { page, errors } = await open(width, image, hostCss('toolbar', width), fake)
    try {
      const message = await page.locator('[data-capsule-id="two"] .capsule-error').allTextContents()
      expect(message).toHaveLength(1)
      expect(message[0]).toMatch(/layout\.weight.*101.*ignored/)
      expect(message[0]).not.toMatch(/no known value type|does not exist/)
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}

test('D2 content-sized column has no vertical space to share', async () => {
  const basis = await drawing(1440, 'column', [0, 0, 0])
  const weighted = await drawing(1440, 'column', [1, 100, 1])
  // In this column widths stretch as before; the main axis is vertical.
  expect(weighted).toEqual(basis)
})

test('Edge host resize recomputes shares in place, including after a viewport change', async () => {
  const basis = await open(1440, await fixture('toolbar', [0, 0, 0]), hostCss('toolbar', 1440))
  const weighted = await open(1440, await fixture('toolbar', [1, 3, 0]), hostCss('toolbar', 1440))
  try {
    // Resize the host itself first; no image replacement and no window resize event can do the work for it.
    for (const { page } of [basis, weighted]) {
      await page.locator('[data-capsule-id="dest"] > .capsule-host').evaluate(e => { e.style.width = '420px' })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    shares(await measure(basis.page), await measure(weighted.page), [1, 3, 0])
    for (const { page } of [basis, weighted]) {
      await page.setViewportSize({ width: 375, height: 812 })
      await page.locator('[data-capsule-id="dest"] > .capsule-host').evaluate(e => { e.style.width = '300px' })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    shares(await measure(basis.page), await measure(weighted.page), [1, 3, 0])
  } finally { await basis.page.close(); await weighted.page.close() }
})

for (const width of [1440, 375, 320]) test(`D4 CAS default weights preserve the zero-growth drawing at ${width}px`, async () => {
  // Zero is the pre-feature layout control. This detects an implementation stretching CAS bodies to fill bars.
  const zero = structuredClone(cas)
  // Every capsule gets weight 0, so no child can grow: a pure pre-feature drawing. (The earlier guard skipped
  // capsules whose layout.child_gap policy is 'off'; no CAS capsule has that policy, so it skipped nothing.)
  for (const c of Object.values(zero.capsules)) weight(c, 0)
  const a = await open(width, cas), b = await open(width, cas)
  try {
    // Serve the same CAS shape with explicit zero weights in the second page.
    await b.page.route(`${origin}/__weight__.json`, r => r.fulfill({ json: zero }))
    await b.page.reload(); await b.page.locator('[data-capsule-id="cas.navigation.home"]').waitFor()
    const before = await b.page.screenshot({ path: join(evidence, `cas-zero-${width}.png`), animations: 'disabled', fullPage: true })
    const after = await a.page.screenshot({ path: join(evidence, `cas-default-${width}.png`), animations: 'disabled', fullPage: true })
    expect(after.equals(before), 'equal default weights must keep CAS exactly as the zero-growth control; otherwise stop for lead').toBe(true)
    expect(a.errors).toEqual([]); expect(b.errors).toEqual([])
  } finally { await a.page.close(); await b.page.close() }
})
