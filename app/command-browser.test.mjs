// trace: BRN-0026 REQ-0047 REQ-0048 ARC-0022 TST-0032
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039
// @vitest-environment node
// Ticket 2785: CAS's command line (packages/cas/frame/bar.bottom.command.json) in the built app against the store's
// fake, as history-browser.test.mjs, at 1440 px and with the keyboard alone. Tab reaches the field with its focus
// visible; the done line's command saves one change set (one History entry), the note fades to 60% and the Home tab
// reads Start, and the field clears and says Saved, with the bar open around it throughout and focus still in the field:
// the store refresh after the save keeps the bar's machine state (src/bar-runtime.ts) and the line's Saved
// (src/command.tsx). A refused command keeps its text, shows its reason and choices under the field and saves nothing;
// Escape clears it. The command line fits the viewport. Goal 5's suggestions, preview and Undo are checked after these.
// Goal 25d (REQ-0048): the preview's latency while typing, each keystroke and deletion to the next frame the shell
// paints, is measured and reported at 1440 px.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { fakeStore } from './src/fixtures/store'
import { setFixed } from './src/fixtures/compiled'
import { tempFolder } from './test-temp.mjs'
import unlocked from './src/fixtures/cas-unlocked'

const PERSON = 'ann', LINE = 'cas.bar.bottom.command'
const DONE = 'cas.floating set setting appearance.opacity value 60 : cas.header.home set setting text.name value "Start"'
const outDir = tempFolder('command-browser')
let browser, server, origin, cas
beforeAll(async () => {
  // Issue #659: CAS's shell hides the header, bottom and right bars and the floating note, and locks the layout; this test uses
  // them as its fixture world, so it reads the copy that draws them again and unlocks it (src/fixtures/cas-unlocked.ts).
  cas = structuredClone(unlocked)
  // The bottom bar floats over the page, so these tests keep Home as short as it was before #659's app tiles: the tiles
  // are hidden here, and the open bar stays clear of the page.
  setFixed(cas.capsules['cas.pages.home.apps'], 'placement.shown', false)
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

const word = key => cas.text['en-GB'][key].text
// The command line's change sets: opening the bottom bar also saves its opening counts (goal 12d), which these tests don't count.
const commands = fake => fake.changeSets().filter(change => !String(change.id).startsWith('lasting.'))
async function withStore(width, run) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  const fake = fakeStore({ image: cas, values: [], at: origin }), errors = []
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  let pointer = 0
  await page.exposeFunction('countPointer', () => { pointer++ })
  await page.addInitScript(() => addEventListener('pointerdown', () => window.countPointer(), true))
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
    // The bottom bar starts closed to its strip; Tab opens it on the way to its field.
    await page.locator('[data-capsule-id="cas.bar.bottom"]').waitFor({ state: 'attached' })
    await run(page, fake)
    expect(pointer).toBe(0)
    expect(errors).toEqual([])
  } finally { await context.close() }
}
// Tab until the command line's field has focus, as a person would: the bottom bar opens manually (its behaviour.opens),
// so Enter on the bar opens it, and the next Tab enters it. Against a store, opening the bar saves its opening counts
// (goal 12d), and the store's next read redraws the frame as any live update does; the test goes on once that has landed.
async function tabTo(page, fake) {
  const path = []
  for (let n = 0; n < 200; n++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => `${document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId}:${document.activeElement?.tagName}`)
    if (at === `${LINE}:INPUT`) return
    if (at === 'cas.bar.bottom:SECTION' && await page.locator('[data-capsule-id="cas.bar.bottom"]').getAttribute('data-state') === 'closed') {
      const reads = fake?.procedures().filter(name => name === 'lasting').length
      await page.keyboard.press('Enter')
      await expect.poll(() => page.locator('[data-capsule-id="cas.bar.bottom"]').getAttribute('data-state')).toBe('open')
      if (fake) {
        await expect.poll(() => fake.procedures().filter(name => name === 'lasting').length).toBeGreaterThan(reads)
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      }
    }
    path.push(at)
  }
  throw Error(`Tab never reached the command line: ${path.slice(0, 60).join(' ')}`)
}

for (const width of [1440]) {
  test(`at ${width} px the command line saves the done line's command as one change set`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page, fake)
      expect(await line.getAttribute('data-renderer')).toBe('command')
      // Its label is the capsule's title, and its focus is visible.
      expect(await input.evaluate(e => e.labels[0].textContent)).toBe(word('cas.bar.bottom.command.title'))
      expect(await input.evaluate(e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none' &&
        parseFloat(getComputedStyle(e).outlineWidth) >= 2)).toBe(true)
      // It fits the viewport, with the field wide enough to type in.
      const box = await input.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(900)
      expect(box.width).toBeGreaterThanOrEqual(120)
      // Typing saves nothing.
      await page.keyboard.type(DONE)
      expect(commands(fake)).toHaveLength(0)
      const before = fake.world.log.length
      // From Enter on, every frame sees the bottom bar open with the field in it.
      await page.evaluate(line => {
        window.barSeen = new Set()
        const look = () => {
          const bar = document.querySelector('[data-capsule-id="cas.bar.bottom"]')
          window.barSeen.add(`${bar?.getAttribute('data-state')}:${!!bar?.querySelector(`[data-capsule-id="${line}"] input`)}`)
          requestAnimationFrame(look)
        }
        look()
      }, LINE)
      await page.keyboard.press('Enter')
      await expect.poll(() => commands(fake).length).toBe(1)
      expect(fake.world.log.length).toBe(before + 1)
      const [change] = commands(fake)
      expect(change.intent).toBe(`Command: ${DONE}`)
      expect(change.set.map(s => [s.value.capsule, s.value.setting, s.value.value, s.value.scope, s.value.person])).toEqual([
        ['cas.floating', 'appearance.opacity', 60, 'personal', PERSON], ['cas.header.home', 'text.name', 'Start', 'personal', PERSON]])
      expect(change.reset).toEqual([])
      // The note fades and the Home tab reads Start.
      await expect.poll(() => page.locator('[data-capsule-id="cas.floating"]').evaluate(e => getComputedStyle(e).opacity)).toBe('0.6')
      await expect.poll(() => page.locator('[data-capsule-id="cas.header.home"]').textContent()).toContain('Start')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      // The field is clear, still has focus, and says Saved.
      await expect.poll(() => line.locator('[role="status"]').textContent()).toBe(word('cas.command.saved'))
      expect(await input.inputValue()).toBe('')
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      expect(await page.evaluate(() => [...window.barSeen])).toEqual(['open:true'])
    })
  })

  test(`at ${width} px a refused command saves nothing and shows its reason and choices until Escape`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page, fake)
      const text = 'cas.floating fly value x'
      await page.keyboard.type(text)
      await page.keyboard.press('Enter')
      const alert = line.getByRole('alert')
      await expect.poll(() => alert.textContent()).toContain('cas.floating has no action fly.')
      expect(await alert.textContent()).toBe('Not saved. cas.floating has no action fly.Choices: focus, hide, move, rename, reset, set, show')
      expect(await input.inputValue()).toBe(text)
      expect(await input.getAttribute('aria-invalid')).toBe('true')
      // The reason sits under the field and inside the viewport.
      const [field, reason] = [await input.boundingBox(), await alert.boundingBox()]
      expect(reason.y).toBeGreaterThanOrEqual(field.y + field.height - 1)
      expect(reason.x + reason.width).toBeLessThanOrEqual(width + 1)
      expect(commands(fake)).toHaveLength(0)
      // Escape clears the text and the reason, keeps focus in the field, and closes nothing.
      await page.keyboard.press('Escape')
      expect(await input.inputValue()).toBe('')
      expect(await line.getByRole('alert').count()).toBe(0)
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      expect(commands(fake)).toHaveLength(0)
    })
  })
}

// Where the open bottom bar and what the command line shows lie: every part of the line inside the bar's box, with
// nothing scrolled or clipped inside the bar, the bar clear of the shown page, the line's move handle clear of its
// field, and no sideways scrolling.
const layout = page => page.evaluate(line => {
  const box = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom } }
  const bar = document.querySelector('[data-capsule-id="cas.bar.bottom"]'), command = document.querySelector(`[data-capsule-id="${line}"]`)
  const shown = [...command.querySelectorAll('label, input, [role="status"], [role="alert"] > p')]
    .filter(element => !element.hidden).map(element => ({ part: element.textContent || element.tagName, ...box(element) }))
  const grip = command.querySelector(':scope > [data-docked-grip]')
  return { bar: box(bar), scrolls: bar.scrollHeight > bar.clientHeight + 1 || bar.scrollWidth > bar.clientWidth + 1, shown,
    page: box(document.querySelector('[data-capsule-id="cas.pages.home"]')), field: box(command.querySelector('input')),
    grip: grip && getComputedStyle(grip).display !== 'none' ? box(grip) : undefined,
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth }
}, LINE)
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.right <= b.right + 0.5 && a.bottom <= b.bottom + 0.5
const meets = (a, b) => a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom
function holds(seen, parts) {
  expect(seen.shown.map(part => part.part)).toEqual(parts)
  for (const part of seen.shown) expect(inside(part, seen.bar), `${part.part} inside the bar`).toBe(true)
  expect(seen.scrolls).toBe(false)
  expect(meets(seen.bar, seen.page)).toBe(false)
  if (seen.grip) expect(meets(seen.grip, seen.field)).toBe(false)
  expect(seen.sideways).toBeLessThanOrEqual(0)
}

for (const width of [1440]) {
  test(`at ${width} px the open bar holds the line, its Saved, a refusal's reason and its choices, clear of the page`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`)
      await tabTo(page, fake)
      await page.keyboard.type(DONE)
      await page.keyboard.press('Enter')
      await expect.poll(() => commands(fake).length).toBe(1)
      await expect.poll(() => line.locator('[role="status"]').textContent()).toBe(word('cas.command.saved'))
      // The bar may still be growing; it settles with every part inside it.
      await expect.poll(async () => { const seen = await layout(page); return seen.shown.every(part => inside(part, seen.bar)) }).toBe(true)
      holds(await layout(page), [word('cas.bar.bottom.command.title'), 'INPUT', word('cas.command.saved')])
      await page.keyboard.type('cas.floating fly value x')
      await page.keyboard.press('Enter')
      await expect.poll(() => line.getByRole('alert').textContent()).toContain('Choices: focus, hide, move, rename, reset, set, show')
      await expect.poll(async () => { const seen = await layout(page); return seen.shown.every(part => inside(part, seen.bar)) }).toBe(true)
      holds(await layout(page), [word('cas.bar.bottom.command.title'), 'INPUT', 'Not saved. cas.floating has no action fly.',
        'Choices: focus, hide, move, rename, reset, set, show'])
      expect(commands(fake)).toHaveLength(1)
    })
  })
}

// Goal 5 (REQ-0048): the shell previews the text as it is typed, before Enter and without a change set; Escape draws the
// world as saved again; Enter saves one change set, which History lists. The suggestions sit under the field inside the
// bar, scroll past about eight rows, and push nothing sideways.
const shownState = page => page.evaluate(() => ({
  opacity: getComputedStyle(document.querySelector('[data-capsule-id="cas.floating"]')).opacity,
  home: document.querySelector('[data-capsule-id="cas.header.home"]').textContent,
}))
for (const width of [1440]) {
  test(`at ${width} px typing previews the change on screen before Enter, Escape restores it and Enter saves it to History`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page, fake)
      const saved = await shownState(page)
      expect(saved.opacity).toBe('1')
      expect(saved.home).not.toContain('Start')
      // Every keystroke lands, though the preview draws the shell anew, and focus stays in the field.
      await page.keyboard.type(DONE)
      expect(await input.inputValue()).toBe(DONE)
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      await expect.poll(() => shownState(page)).toEqual({ opacity: '0.6', home: expect.stringContaining('Start') })
      expect(await line.locator('[role="status"]').textContent()).toBe(word('cas.command.preview'))
      expect(commands(fake)).toHaveLength(0)
      // Escape clears the text and draws the world as saved.
      await page.keyboard.press('Escape')
      expect(await input.inputValue()).toBe('')
      await expect.poll(() => shownState(page)).toEqual(saved)
      expect(await line.locator('[role="status"]').count()).toBe(0)
      expect(commands(fake)).toHaveLength(0)
      // Enter saves one change set, which History lists.
      await page.keyboard.type(DONE)
      await expect.poll(() => shownState(page)).toEqual({ opacity: '0.6', home: expect.stringContaining('Start') })
      await page.keyboard.press('Enter')
      await expect.poll(() => commands(fake).length).toBe(1)
      await expect.poll(() => line.locator('[role="status"]').textContent()).toBe(word('cas.command.saved'))
      expect(await shownState(page)).toEqual({ opacity: '0.6', home: expect.stringContaining('Start') })
      await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}&page=cas.pages.revisions`)
      const top = page.locator('[data-capsule-id="cas.pages.revisions.list"] li').first()
      await expect.poll(() => top.locator('.history-intent').textContent()).toBe(`Command: ${DONE}`)
      expect(commands(fake)).toHaveLength(1)
    })
  })

  // Each keystroke's latency is from its keydown to the frame painted after it: a frame callback then a task, so the
  // render the text's preview causes, and its paint, are inside it. Keys go one at a time, each once the last is measured:
  // the command typed, then its last value edited over and over (deleting and typing digits), where most keys preview.
  test(`at ${width} px the preview's latency while typing and deleting is measured and reported`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input')
      await tabTo(page, fake)
      // Each sample also says whether the frame it waited for showed a preview (the status under the field says so).
      await page.evaluate(line => {
        window.keyLatency = []
        addEventListener('keydown', () => {
          const start = performance.now()
          requestAnimationFrame(() => setTimeout(() => window.keyLatency.push({ ms: performance.now() - start,
            preview: !!document.querySelector(`[data-capsule-id="${line}"] [role="status"]`)?.textContent?.startsWith('Preview') })))
        }, true)
      }, LINE)
      const measured = () => page.evaluate(() => window.keyLatency.length)
      const text = 'cas.header.home set setting text.name value "Start" : cas.floating set setting appearance.opacity value 60'
      const edits = Array(10).fill(['Backspace', 'Backspace', '4', '5', 'Backspace', 'Backspace', '6', '0']).flat()
      const keys = [...text.split(''), ...edits]
      for (const [n, key] of keys.entries()) {
        await page.keyboard.press(key === ' ' ? 'Space' : key)
        await expect.poll(measured).toBe(n + 1)
      }
      expect(await input.inputValue()).toBe(text)
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      expect(commands(fake)).toHaveLength(0)
      const taken = await page.evaluate(() => window.keyLatency)
      expect(taken).toHaveLength(keys.length)
      expect(taken.every(sample => Number.isFinite(sample.ms))).toBe(true)
      const previewed = taken.filter(sample => sample.preview)
      expect(previewed.length, 'some keystrokes draw a preview').toBeGreaterThan(0)
      const ms = value => `${value.toFixed(1)} ms`
      const summary = list => {
        const sorted = list.map(sample => sample.ms).sort((a, b) => a - b), max = sorted[sorted.length - 1]
        const at = q => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]
        return `median ${ms(at(0.5))}, p95 ${ms(at(0.95))}, max ${ms(max)} (key ${taken.findIndex(sample => sample.ms === max) + 1})`
      }
      console.log(`preview latency at ${width} px over ${taken.length} keystrokes (${text.length} typed, then ${edits.length} edits): ${summary(taken)};`,
        `the ${previewed.length} that drew a preview: ${summary(previewed)}`)
    })
  })

  test(`at ${width} px the suggestions fit inside the bar under the field and scroll past eight rows`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`), input = line.locator('input'), list = line.getByRole('listbox')
      await tabTo(page, fake)
      // Capsules are offered by title (BRN-0135): those starting with "a", more than eight.
      await page.keyboard.type('a')
      await expect.poll(() => list.isVisible()).toBe(true)
      expect(await input.getAttribute('aria-expanded')).toBe('true')
      // The arrows move the active option, which stays in view; Tab accepts it.
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      const second = list.getByRole('option').nth(1)
      expect(await second.getAttribute('aria-selected')).toBe('true')
      expect(await input.getAttribute('aria-activedescendant')).toBe(await second.getAttribute('id'))
      await expect.poll(async () => {
        const seen = await page.evaluate(() => {
          const box = e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom } }
          const bar = document.querySelector('[data-capsule-id="cas.bar.bottom"]'), list = document.querySelector('[role="listbox"]')
          const row = list.querySelector('[role="option"]').getBoundingClientRect().height
          return { bar: box(bar), list: box(list), field: box(document.querySelector('[role="combobox"]')), row,
            height: list.clientHeight, scrolls: list.scrollHeight > list.clientHeight, sideways: list.scrollWidth - list.clientWidth,
            page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            barScrolls: bar.scrollHeight > bar.clientHeight + 1 || bar.scrollWidth > bar.clientWidth + 1 }
        })
        return (inside(seen.list, seen.bar) && seen.list.y >= seen.field.bottom - 0.5 && seen.scrolls && seen.height <= 8.5 * seen.row &&
          seen.height >= 7.5 * seen.row && seen.sideways <= 0 && seen.page <= 0 && !seen.barScrolls) || JSON.stringify(seen)
      }).toBe(true)
      const chosen = await second.textContent()
      await page.keyboard.press('Tab')
      expect(await input.inputValue()).toBe(`${chosen} `)
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
      // Through the keymap's Escape: the first closes the next token's suggestions, the second clears the text, and
      // neither closes the bar.
      await expect.poll(() => list.isVisible()).toBe(true)
      await page.keyboard.press('Escape')
      await expect.poll(() => list.isVisible()).toBe(false)
      expect(await input.inputValue()).toBe(`${chosen} `)
      await page.keyboard.press('Escape')
      expect(await input.inputValue()).toBe('')
      expect(await page.locator('[data-capsule-id="cas.bar.bottom"]').getAttribute('data-state')).toBe('open')
      expect(await input.evaluate(e => e === document.activeElement)).toBe(true)
    })
  })
}

// Goal 5's last line (REQ-0048): Enter saves one change set that appears in History and rolls back. By keyboard alone,
// the done line's two-step command saves; History, reached by Tab and Enter on its header tab, lists it as one entry;
// that entry's Undo puts both changes back (the Home tab reads Home again, the note's opacity is back) and History shows
// the undo as a new entry at the top.
const HISTORY_LIST = 'cas.pages.revisions.list'
// Tab until fits(the focused element) holds, as a person would; the walk is the evidence if it never does.
async function tabUntil(page, fits, what) {
  const path = []
  for (let n = 0; n < 200; n++) {
    await page.keyboard.press('Tab')
    const at = await page.evaluate(() => ({ capsule: document.activeElement?.closest('[data-capsule-id]')?.dataset.capsuleId,
      tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute('aria-label') }))
    if (fits(at)) return
    path.push(`${at.capsule}:${at.tag}`)
  }
  throw Error(`Tab never reached ${what}: ${path.slice(0, 60).join(' ')}`)
}
for (const width of [1440]) {
  test(`at ${width} px the command's one History entry rolls back both changes with its Undo, by keyboard`, async () => {
    await withStore(width, async (page, fake) => {
      const line = page.locator(`[data-capsule-id="${LINE}"]`)
      await tabTo(page, fake)
      // History also lists the bar's opening count saved on the way in (goal 12d); the entries here are the ones after it.
      const opened = fake.world.log.at(-1)?.revision ?? 0
      const saved = await shownState(page)
      expect(saved).toEqual({ opacity: '1', home: expect.stringContaining(word('cas.header.home.title')) })
      await page.keyboard.type(DONE)
      await page.keyboard.press('Enter')
      await expect.poll(() => commands(fake).length).toBe(1)
      await expect.poll(() => line.locator('[role="status"]').textContent()).toBe(word('cas.command.saved'))
      await expect.poll(() => shownState(page)).toEqual({ opacity: '0.6', home: expect.stringContaining('Start') })
      const command = fake.world.log.at(-1)
      // To History by keyboard: Tab to its header tab and press Enter.
      await tabUntil(page, at => at.capsule === 'cas.header.history', 'the History tab')
      await page.keyboard.press('Enter')
      const rows = page.locator(`[data-capsule-id="${HISTORY_LIST}"] li`)
      const revisions = () => rows.evaluateAll((list, after) => list.map(row => row.dataset.revision).filter(revision => Number(revision) > after), opened)
      // The command is one entry: its revision, its intent and its two settings.
      await expect.poll(revisions).toEqual([String(command.revision)])
      expect(await rows.first().locator('.history-intent').textContent()).toBe(`Command: ${DONE}`)
      // BRN-0139: the person's suggestion uses are saved in the command's own change set, as one state entry.
      expect(await rows.first().locator('.history-counts').textContent())
        .toBe(`${word('cas.history.count.set')}: 2, ${word('cas.history.count.state')}: 1`)
      // Its Undo, reached by Tab and pressed with Enter.
      const undo = `Undo revision ${command.revision}`
      await tabUntil(page, at => at.label === undo, undo)
      await page.keyboard.press('Enter')
      // History shows the undo as a new entry at the top, by the person, resetting both settings in one change set.
      await expect.poll(revisions).toEqual([String(command.revision + 1), String(command.revision)])
      const top = rows.first()
      expect(await top.locator('.history-intent').textContent()).toBe(undo)
      expect(await top.locator('.history-maker').textContent()).toBe(PERSON)
      expect(await top.locator('.history-counts').textContent()).toBe(`${word('cas.history.count.reset')}: 2`)
      expect(commands(fake)).toHaveLength(2)
      expect(commands(fake).at(-1)).toMatchObject({ id: `undo.${command.revision}`, made_by: { kind: 'person', id: PERSON } })
      expect(await page.getByRole('alert').allTextContents()).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      // Both changes are back: the Home tab reads Home again, and on Home, reached by its tab, the note's opacity is back.
      const home = page.locator('[data-capsule-id="cas.header.home"]')
      await expect.poll(() => home.textContent()).toBe(saved.home)
      await tabUntil(page, at => at.capsule === 'cas.header.home', 'the Home tab')
      await page.keyboard.press('Enter')
      await page.locator('[data-capsule-id="cas.floating"]').waitFor()
      await expect.poll(() => shownState(page)).toEqual(saved)
    })
  })
}

test('without a store the command line says the store\'s reason and saves nothing', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`${origin}/`)
    const line = page.locator(`[data-capsule-id="${LINE}"]`)
    // The bundled image: since #659 the line sits in the shell's side bar, drawn from the start.
    await line.waitFor({ state: 'attached' })
    await tabTo(page)
    await page.keyboard.type('cas.floating set setting appearance.opacity value 60')
    await page.keyboard.press('Enter')
    await expect.poll(() => line.getByRole('alert').textContent()).toBe(`Not saved. ${word('cas.setting.no_store')}`)
    expect(errors).toEqual([])
  } finally { await page.close() }
})

// PR 673 review (Codex): in CAS's side bar the command line keeps its own list of the effects you asked for. The
// Requests capsule counts file saves only, so hiding the list there left a notify request nobody could approve.
test('at 1440 px the side bar\'s command line shows an awaiting request with its Approve', async () => {
  const image = JSON.parse(await readFile(new URL('./cas-image.json', import.meta.url), 'utf8'))
  const fake = fakeStore({ image, values: [], at: origin, requests: [{ id: 1, profile: PERSON, revision: 3, effect: 'notify',
    ports: '{"to":"owner","message":"cas.command.saved"}', state: 'awaiting', made_ms: Date.now(), expires_ms: Date.now() + 3600000,
    ended_ms: 0, reason: '' }] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
  await context.route(`${origin}/api/*`, async route => {
    const request = route.request(), response = await fake.fetch(request.url(), { method: request.method(),
      headers: request.headers(), body: request.postData() })
    await route.fulfill({ status: response.status, body: await response.text(), contentType: 'application/json' })
  })
  const page = await context.newPage()
  try {
    await page.goto(`${origin}/?store=${encodeURIComponent(origin)}&db=capsules&profile=${PERSON}`)
    const list = page.locator('[data-edge="left"]').getByRole('list', { name: word('cas.command.requests') })
    await expect.poll(() => list.isVisible()).toBe(true)
    await expect.poll(() => list.getByRole('button', { name: word('cas.command.request.approve') }).isVisible()).toBe(true)
  } finally { await context.close() }
})
