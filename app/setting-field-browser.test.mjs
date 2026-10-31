// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0031 ARC-0015 IMP-0016 TST-0015
// @vitest-environment node
// Ticket 1877. D4 is red because CAS has no setting fields; D6 checks the shipped image in a headless browser.
// Disabled controls cannot take focus, so keyboard reachability accepts the field or a focusable descendant.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { setting } from './src/image'

const cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
const bindings = ['cas.navigation/layout.thickness', 'cas.app/appearance.show_status_line', 'cas.floating/appearance.opacity']
const fieldsFor = key => Object.values(cas.capsules).filter(c => c.renderer === 'setting_field' &&
  c.family?.binding?.kind === 'setting' && c.family.binding.key === key)

test.each(bindings)('D4 CAS source, emitted Settings page and rebuilt manual include %s', async key => {
  const fields = fieldsFor(key)
  expect(fields, `one emitted setting_field for ${key}`).toHaveLength(1)
  const field = fields[0]
  expect(field.home).toMatchObject({ capsule: 'cas.pages.settings', host: 'main' })
  const names = (await readdir('../packages/cas/frame')).filter(name => name.endsWith('.json'))
  const sources = await Promise.all(names.map(async name => JSON.parse(await readFile(`../packages/cas/frame/${name}`, 'utf8'))))
  const source = sources.find(c => c.id === field.declaration.id)
  expect(source).toMatchObject({ type: { id: 'setting_field' }, family: { binding: { kind: 'setting', key } },
    home: { capsule: 'cas.pages.settings', host: 'main' } })
  const manual = await readFile('../packages/cas/manual.md', 'utf8')
  expect(manual.split(/\r?\n/)).toContain(`### ${source.id}`)
  const [target, id] = key.split('/')
  expect(cas.capsules[target]).toBeDefined()
  expect(setting(cas.capsules[target], id)).not.toBeUndefined()
})

// Round 3 (review finding task-1926-finding-1): every file ticket 1877 adds or changes is mapped to its planning items,
// in PRD/traceability.yaml and, for a file with trace comments, in those comments too.
const ticketFiles = ['app/README.md', 'app/cas-image.json', 'app/setting-field-browser.test.mjs', 'app/src/App.test.tsx',
  'app/src/App.tsx', 'app/src/image.ts', 'app/src/renderers.tsx', 'app/src/setting-field.test.tsx', 'app/src/setting-field.tsx',
  'app/src/store.ts', 'app/src/style.css', 'packages/cas/frame/app.json', 'packages/cas/frame/floating.json',
  'packages/cas/frame/pages.settings.navigation-thickness.json', 'packages/cas/frame/pages.settings.note-opacity.json',
  'packages/cas/frame/pages.settings.status-line.json', 'packages/cas/frame/text.en-GB.json', 'packages/cas/manual.md']
test.each(ticketFiles)('ticket 1877 traceability: %s cites REQ-0031 and IMP-0016', async path => {
  const map = await readFile('../PRD/traceability.yaml', 'utf8')
  const entry = map.split(/\r?\n(?=- path: )/).find(block => block.split(/\r?\n/)[0].replace(/^- path: /, '') === path)
  expect(entry, `${path} is mapped`).toBeDefined()
  const ids = [...entry.matchAll(/^ {2}- id: (\S+)$/gm)].map(match => match[1])
  for (const id of ['REQ-0031', 'IMP-0016']) expect(ids, `${path} references`).toContain(id)
  if (/^ {2}mode: inline$/m.test(entry)) {
    const comments = (await readFile(`../${path}`, 'utf8')).match(/trace: [A-Z0-9 -]+/g)?.join(' ') ?? ''
    for (const id of ['REQ-0031', 'IMP-0016']) expect(comments, `${path} trace comments`).toContain(id)
  }
})

describe('D6 shipped CAS Settings', () => {
  const outDir = join(tmpdir(), `capsuleer-setting-field-${process.pid}`)
  let server, browser, origin
  beforeAll(async () => {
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

  for (const width of [1440, 375]) test(`D6 three fields draw and receive keyboard focus at ${width}px`, async () => {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
      await page.goto(`${origin}/?page=cas.pages.settings`)
      await page.locator('[data-capsule-id="cas.pages.settings"]').waitFor()
      // Give the missing-feature failure an immediate, useful assertion instead of a locator timeout.
      const fields = bindings.map(key => {
        expect(fieldsFor(key), key).toHaveLength(1)
        return fieldsFor(key)[0]
      })
      for (const field of fields) {
        const capsule = page.locator(`[data-capsule-id="${field.declaration.id}"]`)
        await capsule.scrollIntoViewIfNeeded()
        expect(await capsule.isVisible()).toBe(true)
        for (const name of ['label', 'value', 'provenance_tag', 'reset_link'])
          expect(await capsule.locator(`[data-part="${name}"]`).isVisible(), name).toBe(true)
        const control = capsule.locator('input,select,textarea,[role="switch"]')
        expect(await control.count()).toBe(1)
        expect(await control.isDisabled()).toBe(true)
        const [target, id] = field.family.binding.key.split('/'), value = setting(cas.capsules[target], id)
        if (typeof value === 'boolean') expect(await control.isChecked()).toBe(value)
        else expect(await control.inputValue()).toBe(String(value))
        const box = await capsule.boundingBox()
        expect(box.width).toBeGreaterThan(0); expect(box.height).toBeGreaterThan(0)
        expect(box.x).toBeGreaterThanOrEqual(-1)
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
      }
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
      const visited = new Set()
      // One complete traversal, bounded by the actual number of candidate tab stops.
      const stops = await page.locator('[tabindex],a,button,input,select,textarea').count()
      for (let i = 0; i <= stops; i++) {
        await page.keyboard.press('Tab')
        visited.add(await page.evaluate(() => document.activeElement?.closest('[data-renderer="setting_field"]')?.getAttribute('data-capsule-id')))
      }
      for (const field of fields) expect(visited.has(field.declaration.id), `${field.declaration.id} reached by Tab`).toBe(true)
      expect(await page.locator('[role="alert"]').count()).toBe(0)
      expect(errors).toEqual([])
      await page.screenshot({ path: join(tmpdir(), `setting-fields-${width}.png`), fullPage: true })
    } finally { await page.close() }
  }, 60000)
})
