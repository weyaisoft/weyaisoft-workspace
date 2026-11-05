// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// trace: ARC-0015
// @vitest-environment node
// Ticket 2682: CAS's Gallery page (packages/cas/frame/pages.showcase*.json) in the real browser with the real runtime,
// at 1440 and 375 px. It is reached from its header tab and its navigation entry, and each of its capsules draws the
// parts its form has: a frame or none, a title or none, its content or only its heading, a row for toolbar and one
// line for line. The compact program draws its status line and count badge from its own outputs, and the full panel
// folds. The expected form of each capsule is read from its resolved settings in the image, never from its id.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

const GALLERY = 'cas.pages.showcase'
const outDir = join(tmpdir(), `capsuleer-gallery-browser-${process.pid}`)
let cas, catalogue, server, browser, origin

beforeAll(async () => {
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
  catalogue = JSON.parse(await readFile('../capsuleer-schemas/catalogue/settings.json', 'utf8')).settings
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
const titleOf = id => word(cas.capsules[id].text.title_key)
// A setting's resolved value: the highest layer that holds one. A setting the image doesn't list for the capsule
// resolves to the catalogue default.
const resolved = (id, key) => {
  const layers = cas.capsules[id].settings[key]?.layers ?? {}
  const holding = ['global_override', 'personal', 'shared', 'own', 'type_default', 'catalogue_default'].find(layer => layers[layer] && Object.hasOwn(layers[layer], 'value'))
  return holding ? layers[holding].value : catalogue.find(setting => setting.id === key).default
}
// The Gallery's capsules: everything its page hosts.
const gallery = () => Object.keys(cas.capsules).filter(id => cas.capsules[id].home?.capsule === GALLERY)
const childrenOf = id => Object.keys(cas.capsules).filter(child => cas.capsules[child].home?.capsule === id)

// What a form draws (REQ-0029, capsuleer-schemas/README.md): whether it has a frame, its title or none, its content or
// only its heading. frameless and plain draw no frame; control and toolbar are controls, frameless by their type.
function expected(id) {
  const form = resolved(id, 'placement.display'), frameless = resolved(id, 'appearance.frameless') === true
  const content = ['full', 'plain', 'toolbar'].includes(form) && cas.capsules[id].renderer === 'frame'
  return { form, frame: !frameless && ['full', 'compact', 'icon'].includes(form),
    title: form === 'icon' || form === 'plain' ? null : titleOf(id), icon: form === 'icon' ? titleOf(id) : null,
    content: content ? childrenOf(id).map(titleOf) : [] }
}

async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(`${origin}/`)
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
  return { page, errors }
}
const shown = page => page.evaluate(() => [...document.querySelectorAll('[data-renderer="page"]')].map(element => element.dataset.capsuleId))

// Each capsule's drawn parts, measured in the page.
const measure = (page, ids) => page.evaluate(ids => Object.fromEntries(ids.map(id => {
  const element = document.querySelector(`[data-capsule-id="${id}"]`)
  if (!element) return [id, null]
  const visible = node => !!node && node.getClientRects().length > 0 && getComputedStyle(node).display !== 'none'
  const style = getComputedStyle(element)
  const heading = element.querySelector(':scope > .capsule-heading')
  const name = heading?.querySelector('[data-part="title"], [data-part="label"]') ?? heading
  // Its parts in the flow; the move grip sits apart, absolutely placed.
  const parts = [...element.querySelectorAll(':scope > *')].filter(part => visible(part) &&
    !['absolute', 'fixed'].includes(getComputedStyle(part).position)).map(part => part.getBoundingClientRect())
  const line = heading && visible(heading) ? heading.getBoundingClientRect().height / parseFloat(getComputedStyle(heading).lineHeight) : 0
  return [id, {
    form: element.dataset.form,
    frame: ['Top', 'Right', 'Bottom', 'Left'].every(side => style[`border${side}Width`] !== '0px'),
    title: visible(heading) ? name.textContent : null,
    icon: element.querySelector(':scope > [role="img"]')?.getAttribute('aria-label') ?? null,
    content: [...element.querySelectorAll('[data-capsule-id]')].filter(visible).map(child => child.querySelector('.capsule-heading')?.textContent ?? ''),
    status: element.querySelector(':scope [data-part="status_line"]')?.textContent ?? null,
    badge: element.querySelector(':scope [data-part="count_badge"]')?.textContent ?? null,
    row: style.display.endsWith('flex') && style.flexDirection === 'row' && new Set(parts.map(part => Math.round(part.top))).size === 1,
    lines: Math.round(line),
    display: style.display, flowed: !!element.closest('.capsule-flow'),
    floating: element.dataset.floating === 'true', popOut: element.dataset.popOut ?? null,
  }]
})), ids)

for (const width of [1440, 375]) {
  test(`at ${width} px the header tab and the navigation entry open the Gallery`, async () => {
    const { page, errors } = await open(width)
    try {
      expect(await shown(page)).toEqual(['cas.pages.home'])
      await page.locator('[data-capsule-id="cas.header.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      await page.locator('[data-capsule-id="cas.header.home"]').click()
      await expect.poll(() => shown(page)).toEqual(['cas.pages.home'])
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px each Gallery capsule draws the parts its form has`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.header.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      const ids = gallery()
      // One capsule per form the catalogue offers, plus one floating, one that pops out and one frameless.
      expect(new Set(ids.map(id => resolved(id, 'placement.display')))).toEqual(new Set(['full', 'compact', 'icon', 'plain', 'inline', 'control', 'line', 'toolbar']))
      const floating = ids.filter(id => resolved(id, 'placement.target') === 'float')
      const popOut = ids.filter(id => resolved(id, 'behaviour.pop_out') === true)
      // A panel set frameless; control and toolbar are frameless by their type.
      const frameless = ids.filter(id => resolved(id, 'appearance.frameless') === true && cas.capsules[id].renderer === 'frame')
      expect([floating.length, popOut.length, frameless.length]).toEqual([1, 1, 1])
      const drawn = await measure(page, ids)
      for (const id of ids) {
        const { form, frame, title, icon, content } = drawn[id]
        expect({ form, frame, title, icon, content }, id).toEqual(expected(id))
      }
      const by = form => ids.find(id => resolved(id, 'placement.display') === form && ![...floating, ...popOut, ...frameless].includes(id))
      // compact: only its heading, with its count badge, and its status line from its own outputs.
      expect([drawn[by('compact')].status, drawn[by('compact')].badge]).toEqual(['Two notes are waiting', '2'])
      expect(ids.filter(id => id !== by('compact') && (drawn[id].status !== null || drawn[id].badge !== null))).toEqual([])
      // toolbar is a row; line is one line; inline flows in its host's text; control is a single control.
      expect(drawn[by('toolbar')].row).toBe(true)
      expect(drawn[by('line')].lines).toBe(1)
      expect(['inline', 'inline-block']).toContain(drawn[by('inline')].display)
      expect(drawn[by('inline')].flowed).toBe(true)
      expect(drawn[by('control')].lines).toBe(1)
      const control = page.locator(`[data-capsule-id="${by('control')}"]`)
      // Nothing inside it is a control of its own, apart from the move grip every docked capsule has.
      expect(await control.evaluate(element => [...element.querySelectorAll('button, input, select, textarea, a[href], [tabindex], [data-capsule-id]')]
        .filter(inner => !inner.classList.contains('move-grip')).length)).toBe(0)
      expect(await control.getAttribute('tabindex')).toBe('0')
      // Floating sits over the page; the pop-out capsule is docked until its menu pops it out.
      expect(drawn[floating[0]].floating).toBe(true)
      expect(drawn[popOut[0]]).toMatchObject({ floating: false, popOut: 'docked' })
      await page.locator(`[data-capsule-id="${popOut[0]}"] > .capsule-heading`).click({ button: 'right' })
      await page.getByRole('menuitem', { name: word('cas.menu.pop_out') }).click()
      await expect.poll(async () => (await measure(page, popOut))[popOut[0]].popOut).toBe('floating')
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px the full Gallery capsule folds to its heading and unfolds`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.header.gallery"]').click()
      const full = gallery().find(id => resolved(id, 'behaviour.foldable') === true)
      expect(resolved(full, 'placement.display')).toBe('full')
      const toggle = page.locator(`[data-capsule-id="${full}"] > .capsule-heading [data-part="fold_toggle"]`)
      expect(await toggle.count()).toBe(1)
      const content = async () => (await measure(page, [full]))[full].content
      expect(await content()).toEqual(childrenOf(full).map(titleOf))
      await toggle.click()
      await expect.poll(content).toEqual([])
      expect((await measure(page, [full]))[full].title).toBe(titleOf(full))
      await toggle.click()
      await expect.poll(content).toEqual(childrenOf(full).map(titleOf))
      expect(errors).toEqual([])
    } finally { await page.close() }
  })
}
