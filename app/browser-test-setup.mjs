// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 REQ-0040 ARC-0012 IMP-0012 IMP-0017 TST-0014 TST-0016
// Ticket 2003: machine patience for the browser project, including screen-check subprocesses. Product deadlines
// remain in their callers. This module has no Vitest dependency, so Node can preload it in a screen-check child.
import * as playwright from 'playwright-core'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const BROWSER_TIMEOUT = 120000
// A screen child performs many actions at two widths; leave cleanup time inside the project's 250 s test timeout.
export const SCREEN_PROCESS_TIMEOUT = 240000
// Ticket 2337: a time budget is judged on its own on a quiet host (decision timing_on_a_quiet_host), and GitHub's
// shared two-core runner is not one. D6 reports its elapsed time there and asserts the budget everywhere else.
export function enforcesTimingBudget(env = process.env) { return env.GITHUB_ACTIONS !== 'true' }
// The same holds for the screen check's 200-frame floor when a browser test file starts one (D6, the isolation test,
// the screen tests): its children inherit this, so on GitHub they report a low count. Elsewhere the floor fails them.
if (!enforcesTimingBudget()) process.env.CAPSULEER_SCREEN_FRAME_FLOOR = 'report'
// Screen checks of one test run take turns sampling the responsiveness fixture through this shared path.
export const SCREEN_SAMPLE_LOCK = join(tmpdir(), 'capsuleer-screen-sample.lock')
const configured = Symbol.for('capsuleer.browser-test-patience')
function defaults(object) {
  if (!object || object[configured]) return false
  Object.defineProperty(object, configured, { value: true })
  for (const name of ['setDefaultTimeout', 'setDefaultNavigationTimeout']) {
    if (typeof object[name] !== 'function') continue // screen-isolation's test doubles have no timeout settings
    const original = object[name].bind(object)
    object[name] = timeout => {
      if (!Number.isFinite(timeout) || (timeout !== 0 && timeout < BROWSER_TIMEOUT))
        throw Error(`${name} must allow at least ${BROWSER_TIMEOUT} ms in browser tests`)
      return original(timeout)
    }
    object[name](BROWSER_TIMEOUT)
  }
  return true
}
function wrap(object, name, configure) {
  if (typeof object[name] !== 'function') return
  const original = object[name]
  object[name] = async function (...args) { return configure(await original.apply(this, args)) }
}
function page(value) {
  if (defaults(value)) context(value.context?.())
  return value
}
function context(value) {
  if (defaults(value)) {
    wrap(value, 'newPage', page)
    value.on?.('page', page) // popups inherit the context's patience and cannot lower their own defaults
    value.pages?.().forEach(page)
  }
  return value
}
function browser(value) {
  if (defaults(value)) {
    wrap(value, 'newContext', context)
    wrap(value, 'newPage', page) // Browser.newPage owns an implicit context
    value.contexts?.().forEach(context)
  }
  return value
}
for (const name of ['chromium', 'firefox', 'webkit']) {
  const type = playwright[name]
  if (!type || !defaults(type)) continue
  const launch = type.launch.bind(type)
  type.launch = async options => browser(await launch({ timeout: BROWSER_TIMEOUT, ...options }))
  const persistent = type.launchPersistentContext?.bind(type)
  if (persistent) type.launchPersistentContext = async (directory, options) =>
    context(await persistent(directory, { timeout: BROWSER_TIMEOUT, ...options }))
  for (const method of ['connect', 'connectOverCDP']) wrap(type, method, browser)
}

// Test-launched screen checks get the same defaults without editing screen-check.mjs or its product budgets.
const preload = `--import=${new URL('./browser-test-setup.mjs', import.meta.url).href}`
if (!(process.env.NODE_OPTIONS ?? '').includes(preload))
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, preload].filter(Boolean).join(' ')
