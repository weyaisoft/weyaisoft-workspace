// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 REQ-0040 ARC-0012 IMP-0012 TST-0016
// @vitest-environment node
import { expect, test } from 'vitest'
import { chromium } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('D1 implicit contexts, explicit contexts and popups share Playwright action and navigation patience', async () => {
  const browser = await chromium.launch({ headless: true,
    ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
  try {
    const implicit = await browser.newPage()
    const context = await browser.newContext(), explicit = await context.newPage()
    const popup = await Promise.all([context.waitForEvent('page'), explicit.evaluate(() => window.open('about:blank'))])
    // Playwright is pinned: inspect its effective settings rather than waiting two minutes for an intentional timeout.
    for (const target of [implicit.context(), implicit, context, explicit, popup[0]]) {
      expect(target._timeoutSettings.timeout({}).timeout).toBe(120000)
      expect(target._timeoutSettings.navigationTimeout({}).timeout).toBe(120000)
      const actionDefault = target.setDefaultTimeout.bind(target), navigationDefault = target.setDefaultNavigationTimeout.bind(target)
      // Aliases cannot evade the runtime guard, even though a static scan cannot identify their receivers.
      expect(() => actionDefault(30000)).toThrow(/at least 120000/)
      expect(() => navigationDefault(30000)).toThrow(/at least 120000/)
    }
  } finally { await browser.close() }
})

test('D1 a persistent context and its first page share the same defaults', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capsuleer-patience-'))
  let context
  try {
    context = await chromium.launchPersistentContext(directory, { headless: true,
      ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
    for (const target of [context, ...context.pages()]) {
      expect(target._timeoutSettings.timeout({}).timeout).toBe(120000)
      expect(target._timeoutSettings.navigationTimeout({}).timeout).toBe(120000)
    }
  } finally { await context?.close(); await rm(directory, { recursive: true, force: true }) }
})

test('D1 screen subprocesses inherit the shared Playwright setup', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { chromium } from 'playwright-core'
    const browser = await chromium.launch({ headless: true,
      ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
    try {
      const page = await browser.newPage()
      console.log(JSON.stringify([page._timeoutSettings.timeout({}).timeout, page._timeoutSettings.navigationTimeout({}).timeout]))
    } finally { await browser.close() }
  `], { windowsHide: true })
  expect(JSON.parse(stdout.trim())).toEqual([120000, 120000])
})
