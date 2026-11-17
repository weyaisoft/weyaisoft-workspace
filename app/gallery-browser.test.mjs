// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0029 REQ-0036 ARC-0012 IMP-0012 IMP-0015 TST-0013
// trace: ARC-0015
// @vitest-environment node
// Ticket 2682: CAS's Gallery page (packages/cas/frame/pages.showcase*.json) in the real browser with the real runtime,
// at 1440 px. It is reached from its header tab and its navigation entry, and each of its capsules draws the
// parts its form has: a frame or none, a title or none, its content or only its heading, a row for toolbar and one
// line for line. The compact program draws its status line and count badge from its own outputs, and the full panel
// folds. The expected form of each capsule is read from its resolved settings in the image, never from its id.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const GALLERY = 'cas.pages.showcase'
const outDir = tempFolder('gallery-browser')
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
// A capsule's children in the order they are drawn: by placement.order, then by id.
const childrenOf = id => Object.keys(cas.capsules).filter(child => cas.capsules[child].home?.capsule === id)
  .sort((a, b) => resolved(a, 'placement.order') - resolved(b, 'placement.order') || a.localeCompare(b, 'en'))

// What a form draws (REQ-0029, capsuleer-schemas/README.md): whether it has a frame, its title or none, its content or
// only its heading. frameless and plain draw no frame; control and toolbar are controls, frameless by their type.
function expected(id) {
  const form = resolved(id, 'placement.display'), frameless = resolved(id, 'appearance.frameless') === true
  const content = ['full', 'plain', 'toolbar'].includes(form) && cas.capsules[id].renderer === 'frame'
  return { form, frame: !frameless && ['full', 'compact', 'icon'].includes(form),
    title: form === 'icon' || form === 'plain' ? null : titleOf(id), icon: form === 'icon' ? titleOf(id) : null,
    content: content ? childrenOf(id).map(titleOf) : [] }
}

async function open(width, image) {
  const page = await browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  if (image) await page.route(`${origin}/__gallery__.json`, route => route.fulfill({ json: image }))
  await page.goto(image ? `${origin}/?image=/__gallery__.json` : `${origin}/`)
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
  const own = part => [...element.querySelectorAll(`[data-part="${part}"]`)].find(node => node.closest('[data-capsule-id]') === element)?.textContent ?? null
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
    // The capsules drawn directly in it, not those drawn inside them.
    content: [...element.querySelectorAll('[data-capsule-id]')].filter(child => visible(child) && child.parentElement.closest('[data-capsule-id]') === element).map(child => child.querySelector('.capsule-heading')?.textContent ?? ''),
    // Its own status line and badge, not those of the capsules drawn inside it.
    status: own('status_line'), badge: own('count_badge'),
    row: style.display.endsWith('flex') && style.flexDirection === 'row' && new Set(parts.map(part => Math.round(part.top))).size === 1,
    lines: Math.round(line),
    display: style.display, flowed: !!element.closest('.capsule-flow'),
    floating: element.dataset.floating === 'true', popOut: element.dataset.popOut ?? null,
  }]
})), ids)

for (const width of [1440]) {
  test(`at ${width} px the header tab and the navigation entry open the Gallery`, async () => {
    const { page, errors } = await open(width)
    try {
      expect(await shown(page)).toEqual(['cas.pages.home'])
      // Issue #659: the bundled image draws CAS's page tabs in the shell's side bar (the header is hidden).
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      await page.locator('[data-capsule-id="cas.navigation.home"]').click()
      await expect.poll(() => shown(page)).toEqual(['cas.pages.home'])
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px each Gallery capsule draws the parts its form has`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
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
      // compact: only its heading, with its count badge, and its status line from its own outputs. The capsule that keeps
      // running while hidden is compact too, with no status line: its count badge, which isn't announced, is the count its
      // program moves on once a second.
      expect([drawn[by('compact')].status, drawn[by('compact')].badge]).toEqual(['Two notes are waiting', '2'])
      const running = ids.find(id => resolved(id, 'lifecycle.runs_hidden') === true)
      expect([resolved(running, 'placement.display'), drawn[running].status]).toEqual(['compact', null])
      expect(drawn[running].badge).toMatch(/^\d+$/)
      const first = Number(drawn[running].badge)
      await expect.poll(async () => Number((await measure(page, [running]))[running].badge)).toBeGreaterThan(first)
      expect(await page.locator(`[data-capsule-id="${running}"] [aria-live]`).count()).toBe(0)
      // Goal 12d's kept-values capsule is compact too: its status line gives the bottom bar's opening counts.
      expect(drawn[`${GALLERY}.kept`].status).toEqual(expect.any(String))
      // Goal 14's capsule that knows where it is: its status line gives the box layout.box reported for it, which is the
      // box the box map measures (window.capsuleBoxes, what agents read), that box as fractions of the window to two
      // places, and whether Kept between visits, the capsule it names, is above it and how far; and it follows a resize.
      const where = `${GALLERY}.where`
      const reported = () => page.evaluate(([id, kept]) => {
        const line = document.querySelector(`[data-capsule-id="${id}"] [data-part="status_line"]`)?.textContent ?? ''
        const at = name => window.capsuleBoxes().find(each => each.id === name)?.box
        const box = at(id), other = at(kept)
        if (!box || !other) return { line, map: 'unmeasured' }
        // Each value as layout.box gives it (src/spatial.ts decimal): at most nine places, no trailing zeros.
        const decimal = n => { const text = n.toFixed(9).replace(/\.?0+$/, ''); return text === '-0' ? '0' : text }
        // A fraction to two places; the runtime rounds half to even, which differs only at an exact half.
        const share = (n, of) => decimal(Math.round(n / of * 100) / 100)
        const gap = Math.hypot(Math.max(0, other.x - box.x - box.width, box.x - other.x - other.width),
          Math.max(0, other.y - box.y - box.height, box.y - other.y - other.height))
        return { line, map: `At ${decimal(box.x)}, ${decimal(box.y)} px, ${decimal(box.width)} × ${decimal(box.height)} px; `
          + `${share(box.x, innerWidth)}, ${share(box.y, innerHeight)}, ${share(box.width, innerWidth)} × ${share(box.height, innerHeight)} of the screen\n`
          + `Kept between visits: above ${other.y + other.height <= box.y}, left of ${other.x + other.width <= box.x}, inside false, `
          + `overlapping false, ${decimal(gap)} px away` }
      }, [where, `${GALLERY}.kept`])
      const follows = async () => {
        await expect.poll(async () => { const { line, map } = await reported(); return line === map ? line : `${line} ≠ ${map}` })
          .toMatch(/^At [\d.]+, [\d.]+ px, [\d.]+ × [\d.]+ px; [\d.]+, [\d.]+, [\d.]+ × [\d.]+ of the screen\nKept between visits: above true, left of false, inside false, overlapping false, [\d.]+ px away$/)
        return (await reported()).line
      }
      const before = await follows(), size = page.viewportSize()
      // BRN-0133: the relation starts a line of its own (the line break in its text), and at 1440 px neither line wraps.
      if (width === 1440) expect(await page.locator(`[data-capsule-id="${where}"] [data-part="status_line"]`).evaluate(line => {
        const text = document.createRange(), node = line.firstChild
        text.selectNodeContents(line)
        const kept = document.createRange(), at = node.textContent.indexOf('Kept')
        kept.setStart(node, at); kept.setEnd(node, at + 4)
        return { lines: new Set([...text.getClientRects()].map(rect => Math.round(rect.top))).size,
          starts: Math.round(kept.getBoundingClientRect().left - line.getBoundingClientRect().left) }
      })).toEqual({ lines: 2, starts: 0 })
      await page.setViewportSize({ width: 800, height: size.height })
      expect(await follows(), 'the box followed the resize').not.toBe(before)
      await page.setViewportSize(size)
      expect(await follows()).toBe(before)
      // Goal 15's capsule that watches its own signals has a status line too: the waiting words or the signals line.
      const signals = `${GALLERY}.signals`
      expect(drawn[signals].status).toMatch(/^(No signal has flipped yet|Changed (true|false) · moved (true|false) · visible (true|false) · focused (true|false) · \w+)$/)
      // Only a compact capsule (its status line from its own outputs, its count badge) or one of those named has either.
      expect(ids.filter(id => drawn[id].form !== 'compact' && ![running, `${GALLERY}.kept`, where, signals].includes(id) && (drawn[id].status !== null || drawn[id].badge !== null)))
        .toEqual([])
      // toolbar is a row; line is one line; inline flows in its host's text; control is a single control.
      expect(drawn[by('toolbar')].row).toBe(true)
      expect(drawn[by('line')].lines).toBe(1)
      expect(['inline', 'inline-block']).toContain(drawn[by('inline')].display)
      expect(drawn[by('inline')].flowed).toBe(true)
      expect(drawn[by('control')].lines).toBe(1)
      const control = page.locator(`[data-capsule-id="${by('control')}"]`)
      // Goal 28b (control v2): its one control of its own is the button its kind draws, named by its title, apart from the
      // move grip every docked capsule has.
      expect(await control.evaluate(element => [...element.querySelectorAll('button, input, select, textarea, a[href], [tabindex], [data-capsule-id]')]
        .filter(inner => !inner.classList.contains('move-grip')).map(inner => [inner.tagName, inner.textContent])))
        .toEqual([['BUTTON', titleOf(by('control'))]])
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

  // Sign-off round 1: a docked capsule's move grip covered the icon form's icon, the control form's label and, above
  // the inline form, the capsule before it. Each drawn grip must leave its own icon and label clear, cover no other
  // capsule and stay reachable itself. An icon or inline capsule has no room for one, so it draws its grip only on
  // hover or focus. Floating capsules sit over the page by design, so they are left out.
  test(`at ${width} px no Gallery capsule's move grip covers its icon, its label or another capsule`, async () => {
    // Issue #659: CAS's layout starts locked and draws no move grips; this test reads the unlocked copy.
    const { page, errors } = await open(width, unlocked)
    try {
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
      await expect.poll(() => shown(page)).toEqual([GALLERY])
      const icon = gallery().find(id => resolved(id, 'placement.display') === 'icon')
      const check = () => page.evaluate(({ GALLERY, icon }) => {
        const host = document.querySelector(`[data-capsule-id="${GALLERY}"]`)
        const capsules = [...host.querySelectorAll('[data-capsule-id]')].filter(element => !element.closest('[data-floating="true"]'))
        const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
        // The Gallery's floating capsule may sit over the compact one's corner, as a floating capsule may.
        const hit = element => {
          element.scrollIntoView({ block: 'center', inline: 'center' })
          const box = element.getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          return element.contains(top) || !!top?.closest('[data-floating="true"]')
        }
        const found = [], hidden = []
        for (const capsule of capsules) {
          const id = capsule.dataset.capsuleId, grip = capsule.querySelector(':scope > .move-grip')
          if (!grip) { found.push(`${id}: no move grip`); continue }
          if (!grip.getClientRects().length) { hidden.push(id); continue }
          if (!hit(grip)) found.push(`${id}: its move grip is covered`)
          const box = grip.getBoundingClientRect()
          const name = capsule.querySelector(':scope > .capsule-heading [data-part="title"], :scope > .capsule-heading [data-part="label"]')
          if (name) {
            const words = document.createRange()
            words.selectNodeContents(name)
            if ([...words.getClientRects()].some(line => overlaps(box, line))) found.push(`${id}: its move grip covers its label`)
          }
          const symbol = capsule.querySelector(':scope > [role="img"]')
          if (symbol && overlaps(box, symbol.getBoundingClientRect())) found.push(`${id}: its move grip covers its icon`)
          for (const other of capsules) if (!other.contains(capsule) && overlaps(box, other.getBoundingClientRect()))
            found.push(`${id}: its move grip covers ${other.dataset.capsuleId}`)
        }
        const symbol = document.querySelector(`[data-capsule-id="${icon}"] > [role="img"]`)
        if (!symbol?.getAttribute('aria-label')) found.push(`${icon}: its icon has no accessible name`)
        else if (!hit(symbol)) found.push(`${icon}: its icon is covered at its centre`)
        return { found, hidden }
      }, { GALLERY, icon })
      const atRest = await check()
      expect(atRest.found).toEqual([])
      // The grip is hidden at rest on an icon or inline capsule, among the page's own capsules and those drawn inside them
      // (the buttons of Alerts, Machine and Run behaviour are inline).
      const rests = id => ['icon', 'inline'].includes(resolved(id, 'placement.display'))
      expect(atRest.hidden.filter(id => !rests(id)).toSorted()).toEqual([])
      expect(gallery().filter(id => rests(id) && !atRest.hidden.includes(id)).toSorted()).toEqual([])
      // A pointer over the capsule, or the keyboard on it, draws its grip, which is then the element at its own centre.
      for (const id of atRest.hidden) for (const reach of ['hover', 'focus']) {
        const capsule = page.locator(`[data-capsule-id="${id}"]`), grip = capsule.locator(':scope > .move-grip')
        if (reach === 'hover') await capsule.hover({ position: { x: 2, y: 2 } }); else await capsule.focus()
        await expect.poll(() => grip.isVisible(), `${id}'s grip on ${reach}`).toBe(true)
        expect(await grip.evaluate(element => {
          const box = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
        }), `${id}'s grip is reachable on ${reach}`).toBe(true)
        if (reach === 'hover') {
          // A real drag from the grip it showed: the press focuses the capsule, so the grip stays drawn and holds the
          // pointer while the move's places are outlined; Escape drops the move.
          const start = await grip.boundingBox()
          await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
          await page.mouse.down()
          await page.mouse.move(start.x + 60, start.y + 60, { steps: 4 })
          await expect.poll(() => page.locator('[data-drop-target]').count(), `${id} is held by its grip`).toBeGreaterThan(0)
          expect(await grip.isVisible(), `${id}'s grip stays drawn while held`).toBe(true)
          await page.keyboard.press('Escape')
          await page.mouse.up()
          await expect.poll(() => page.locator('[data-drop-target]').count()).toBe(0)
        }
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.activeElement?.blur())
        await expect.poll(() => grip.isVisible(), `${id}'s grip after ${reach}`).toBe(false)
      }
      expect(errors).toEqual([])
    } finally { await page.close() }
  })

  test(`at ${width} px the full Gallery capsule folds to its heading and unfolds`, async () => {
    const { page, errors } = await open(width)
    try {
      await page.locator('[data-capsule-id="cas.navigation.gallery"]').click()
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
