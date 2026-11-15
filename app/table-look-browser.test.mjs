// @vitest-environment node
// A table's heading and cells in the built app (src/table.tsx, style.css), on CAS's Wholesale page, whose table has text,
// number, date and choice columns. Fernhouse's walkthrough found the sort mark left of the label on number columns and
// right of it on the others, small and faint, and "Fiddle-leaf fig" drawn with a gap round the hyphen: tabular figures,
// set on the whole table, widen Inter's hyphen. Every column's mark now follows its label and is plain to see, and only
// number cells take tabular figures.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { tempFolder } from './test-temp.mjs'

const TABLE = 'cas.pages.wholesale.table'
const outDir = tempFolder('table-look-browser')
let browser, server, origin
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

test('every column\'s sort mark follows its label and is plain to see; only number cells take tabular figures', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`${origin}/?page=cas.pages.wholesale`)
    const table = page.locator(`[data-capsule-id="${TABLE}"] .table-grid`)
    await table.locator('tbody tr').first().waitFor()
    const look = await table.evaluate(grid => ({
      heads: [...grid.querySelectorAll('thead th')].map(th => {
        const label = th.querySelector('.table-sort > span').getBoundingClientRect(), mark = th.querySelector('.table-sort-mark')
        const box = mark.getBoundingClientRect()
        return { numeric: th.hasAttribute('data-numeric'), after: box.left >= label.right, size: Math.round(box.width), opacity: Number(getComputedStyle(mark).opacity) }
      }),
      cells: [...grid.querySelector('tbody tr').querySelectorAll('td')].map(td => ({ numeric: td.hasAttribute('data-numeric'), figures: getComputedStyle(td).fontVariantNumeric })),
    }))
    expect(look.heads.some(h => h.numeric) && look.heads.some(h => !h.numeric), 'the table has number and other columns').toBe(true)
    for (const head of look.heads) expect({ ...head, opacity: head.opacity >= 0.6 }).toMatchObject({ after: true, size: 11, opacity: true })
    expect(look.cells.some(c => c.numeric) && look.cells.some(c => !c.numeric)).toBe(true)
    for (const cell of look.cells) expect(cell.figures).toBe(cell.numeric ? 'tabular-nums' : 'normal')
    expect(errors).toEqual([])
  } finally { await page.close() }
}, 60000)
