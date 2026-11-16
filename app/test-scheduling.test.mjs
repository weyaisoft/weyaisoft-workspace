// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 REQ-0040 ARC-0012 IMP-0012 TST-0016
// trace: BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036
// @vitest-environment node
// Ticket 2003: inspect the real runner's discovery and resolved per-file settings without running a nested suite.
// Expected red: browser/build and real-timer files share unrestricted workers and default machine patience.
// Three loaded full runs, Windows sign-off and before/after duration remain implementation evidence;
// a deterministic configuration check cannot establish those measurements.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createVitest, parseCLI } from 'vitest/node'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { ASYNC_UTIL_TIMEOUT } from './test-setup.mjs'

const app = dirname(fileURLToPath(import.meta.url))
const slash = path => path.replaceAll('\\', '/')
const browserFile = path => /(?:-browser|-screen|(?:^|\/)screen-[^/]+)\.test\.mjs$/.test(path)
// These files use actual elapsed time (settle/setTimeout), sometimes mixed with fake-clock cases.
const timerFiles = ['src/float-move.test.tsx', 'src/fold-device.test.tsx',
  'src/fold-store.test.tsx', 'src/live-store.test.tsx', 'src/setting-field-edit.test.tsx', 'src/place-in.test.tsx',
  'src/drag-move.test.tsx']
const fastFiles = ['src/registry.test.ts', 'src/schema-digest.test.ts', 'src/keys.test.tsx',
  'src/frame.test.tsx', 'src/opacity.test.tsx']
let runner, specifications, files
beforeAll(async () => {
  const { scripts } = JSON.parse(await readFile(join(app, 'package.json'), 'utf8'))
  const { options, filter } = parseCLI(scripts.test)
  runner = await createVitest('test', { ...options, root: app, watch: false, reporters: [] })
  specifications = await runner.globTestSpecifications(filter)
  // Discover independently of Vitest include/exclude so excluding a troublesome file cannot make this pass.
  const top = await readdir(app), source = await readdir(join(app, 'src'), { recursive: true })
  const convex = await readdir(join(app, 'convex'), { recursive: true })
  files = [...top, ...source.map(path => `src/${slash(path)}`), ...convex.map(path => `convex/${slash(path)}`)]
    .filter(path => /\.test\.(?:mjs|tsx?)$/.test(path)).sort()
}, 30000)
afterAll(async () => { await runner?.close() })

const specsFor = path => specifications.filter(spec => slash(relative(app, spec.moduleId)) === path)
function configFor(path) {
  const specs = specsFor(path)
  expect(specs, `${path} must run exactly once`).toHaveLength(1)
  return specs[0].project.config
}
function workerLimit(config) {
  const name = config.pool ?? runner.config.pool ?? 'forks'
  const pool = runner.config.poolOptions?.[name] ?? {}, projectPool = config.poolOptions?.[name] ?? {}
  const single = name === 'threads' ? 'singleThread' : 'singleFork'
  if (runner.config.fileParallelism === false || pool[single] || projectPool[single]) return 1
  // Vitest 3 sizes the shared pool from ROOT options. A project-local maxWorkers/fileParallelism
  // setting alone is not an effective bound; project singleFork/singleThread is honored separately.
  return (name === 'threads' ? pool.maxThreads : pool.maxForks) ?? runner.config.maxWorkers
}
function bounded(config) {
  const limit = workerLimit(config)
  // Percentages are deliberate limits too; the unconfigured CPU-sized default is undefined in Vitest 3.
  return typeof limit === 'number' ? Number.isFinite(limit) && limit > 0
    : typeof limit === 'string' && /^\d+(?:\.\d+)?%$/.test(limit) && parseFloat(limit) > 0 && parseFloat(limit) < 100
}

// Also accept the ticket's alternative of scoped hook/test patience, including existing explicit per-call
// timeouts. Parse callbacks rather than searching strings: comments and test titles cannot supply a timeout.
function rootName(expression) {
  if (ts.isIdentifier(expression)) return expression.text
  if (ts.isPropertyAccessExpression(expression)) return rootName(expression.expression)
  if (ts.isCallExpression(expression)) return rootName(expression.expression)
}
function timeoutValue(node) {
  if (!node) return undefined
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isObjectLiteralExpression(node)) {
    const property = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText().replace(/['"]/g, '') === 'timeout')
    return property && timeoutValue(property.initializer)
  }
}
async function lacksHeadroom(path, config, browser) {
  const source = ts.createSourceFile(path, await readFile(join(app, path), 'utf8'), ts.ScriptTarget.Latest, true)
  const missing = []
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const name = rootName(node.expression)
      if (['test', 'it', 'beforeAll', 'beforeEach', 'afterAll', 'afterEach'].includes(name)) {
        const callback = node.arguments.find(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))
        const body = callback?.body.getText(source) ?? ''
        const asynchronous = callback?.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword)
        // Metadata-only assertions in a browser file need no browser timeout.
        const slow = browser ? /\b(?:page|browser|build|launch|exec|execFile|screen)\b/.test(body) : asynchronous
        const hook = name !== 'test' && name !== 'it'
        // The initial browser failure was afterAll's browser.close(). Dedicated checks below also enforce shared
        // whole-test patience after a later loaded run exceeded an explicit test timeout.
        if (callback && slow && !(browser && !hook)) {
          const explicit = node.arguments.find(arg => ts.isNumericLiteral(arg) || ts.isObjectLiteralExpression(arg))
          const patience = timeoutValue(explicit) ?? (hook ? config.hookTimeout : config.testTimeout)
          if (!Number.isFinite(patience) || !(patience > (hook ? 10000 : 5000))) {
            const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
            missing.push(`${path}:${line} ${name}=${patience}ms`)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return missing
}

test('D1 all browser and screen file families have a worker bound or scoped machine patience', async () => {
  const browserFiles = files.filter(browserFile)
  // In particular, do not miss the nested src browser file, or either screen naming convention.
  for (const path of ['src/forms-browser.test.mjs', 'live-store-browser.test.mjs', 'motion-browser.test.mjs',
    'setting-field-browser.test.mjs', 'opacity-screen.test.mjs', 'screen-isolation.test.mjs', 'screen-timing.test.mjs'])
    expect(browserFiles).toContain(path)
  const missing = []
  for (const path of browserFiles) {
    const config = configFor(path)
    if (!bounded(config)) missing.push(...await lacksHeadroom(path, config, true))
  }
  expect(missing, 'real builds/browsers still compete without scoped headroom').toEqual([])
})

test('D1 real-timer unit files receive the same starvation protection', async () => {
  const missing = []
  for (const path of timerFiles) {
    const config = configFor(path)
    if (!bounded(config)) missing.push(...await lacksHeadroom(path, config, false))
  }
  expect(missing, 'real timers still compete without scoped headroom').toEqual([])
})

test('D1 fast jsdom units retain file parallelism and shared machine patience', () => {
  for (const path of fastFiles) {
    const config = configFor(path), limit = workerLimit(config)
    expect(config.environment, path).toBe('jsdom')
    expect(runner.config.fileParallelism, path).toBe(true)
    if (typeof limit === 'number') expect(limit, path).toBeGreaterThan(1)
    expect(config.testTimeout, `${path}: allow async assertions to finish`).toBeGreaterThan(ASYNC_UTIL_TIMEOUT)
    expect(config.hookTimeout, `${path}: avoid a global hook timeout increase`).toBe(10000)
  }
})

// Review round 1 (finding 2): the timer list is hand-written, so a unit file that starts waiting on real time would
// silently keep sharing two workers with everything else. Read each unit file's code (comments stripped, since a
// comment naming setTimeout is not a wait) and require a real-time wait to live in the timers project.
// Round 2: a file mixing fake-clock cases with real waits isn't exempt, and the fake store's latency option waits too.
const code = async path => (await readFile(join(app, path), 'utf8'))
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const waitsOnRealTime = async path => /setTimeout\s*\(|\blatency\s*:/.test(await code(path))
// Sign-off round 1: runtime-edges.test.mjs launched Chrome under a unit name and hit the 10 s hook under load.
const startsBrowser = async path =>
  /\bfrom\s*['"](?:playwright|playwright-core|@playwright\/test)['"]|\bimport\(\s*['"]playwright/.test(await code(path))
const inProject = name => specifications.filter(spec => spec.project.config.name === name)
  .map(spec => slash(relative(app, spec.moduleId))).sort()

test('D1 a unit file that waits on real time is in the timers project', async () => {
  const missing = []
  for (const path of inProject('unit')) if (await waitsOnRealTime(path)) missing.push(path)
  expect(missing, 'real-time waits must not share the parallel unit project').toEqual([])
})

test('D1 a file that imports Playwright runs in the browser project, whatever its name', async () => {
  const missing = []
  for (const path of [...inProject('unit'), ...inProject('timers')]) if (await startsBrowser(path)) missing.push(path)
  expect(missing, 'a real browser needs the browser project\'s hook and poll patience').toEqual([])
  expect(inProject('browser')).toContain('runtime-edges.test.mjs')
})

test('D1 browser files have shared test, hook and poll patience; unit polling is unchanged', () => {
  for (const path of inProject('browser')) {
    const config = configFor(path)
    expect(config.hookTimeout, `${path}: afterAll's browser.close() under load`).toBeGreaterThanOrEqual(60000)
    expect(config.expect?.poll?.timeout, `${path}: expect.poll on a loaded machine`).toBeGreaterThanOrEqual(60000)
    expect(config.testTimeout, `${path}: multi-window edits under full CPU load`).toBeGreaterThanOrEqual(180000)
    expect(config.setupFiles.some(file => slash(file).endsWith('/browser-test-setup.mjs')),
      `${path}: Playwright defaults and screen subprocesses`).toBe(true)
  }
  for (const path of [...fastFiles, ...timerFiles]) expect(configFor(path).expect?.poll?.timeout ?? 1000, path).toBe(1000)
})

// Sign-off round 3: a per-test 60 s override bypassed the browser project's shared patience. Inspect test/it calls,
// including each/only chains and both options syntaxes; hooks and deadlines inside callbacks are separate settings.
function shorterTestTimeouts(path, contents, shared) {
  const source = ts.createSourceFile(path, contents, ts.ScriptTarget.Latest, true), shorter = []
  function visit(node) {
    const configure = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      ['vi', 'vitest'].includes(rootName(node.expression)) && node.expression.name.text === 'setConfig'
    if (ts.isCallExpression(node) && (configure || ['test', 'it', 'describe', 'suite'].includes(rootName(node.expression)))) {
      const options = configure ? node.arguments[0] : node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])
        ? node.arguments[1] : node.arguments[2]
      if (options) {
        const key = configure ? 'testTimeout' : 'timeout'
        const property = ts.isObjectLiteralExpression(options) && options.properties.find(p =>
          ts.isPropertyAssignment(p) && p.name.getText(source).replace(/['"]/g, '') === key)
        const timeout = configure ? property && timeoutValue(property.initializer) : timeoutValue(options)
        // A spread can override a preceding timeout; a computed key can name it. Require inspectable options.
        const dynamic = ts.isObjectLiteralExpression(options) && options.properties.some(p =>
          !ts.isPropertyAssignment(p) || ts.isComputedPropertyName(p.name))
        const inherits = ts.isObjectLiteralExpression(options) && !options.properties.some(p =>
          !ts.isPropertyAssignment(p) || p.name.getText(source).replace(/['"]/g, '') === key)
        if (dynamic || (!inherits && (!Number.isFinite(timeout) || timeout < shared))) {
          const line = source.getLineAndCharacterOfPosition(options.getStart(source)).line + 1
          shorter.push(`${path}:${line} ${rootName(node.expression)} timeout=${options.getText(source)}`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return shorter
}

test('D1 browser tests cannot override the shared timeout with shorter patience', async () => {
  const shorter = []
  for (const path of inProject('browser'))
    shorter.push(...shorterTestTimeouts(path, await readFile(join(app, path), 'utf8'), configFor(path).testTimeout))
  expect(shorter, 'browser tests must inherit shared patience or allow at least as much time').toEqual([])
})

test.each([
  ["test('edit', async () => {}, 60000)", true],
  ["test.each([1])('edit %s', async () => {}, 90000)", true],
  ["test('edit', { timeout: 120000 }, async () => {})", true],
  ["it.only('edit', async () => {}, { timeout: 60000 })", true],
  ["test('edit', async () => {}, machineTimeout)", true],
  ["test('edit', editBothWindows, 60000)", true],
  ["test('edit', { ...options }, async () => {})", true],
  ["test('edit', { timeout: 250000, ...options }, async () => {})", true],
  ["test('edit', { ['timeout']: 60000 }, async () => {})", true],
  ["test('edit', async () => {})", false],
  ["test('edit', async () => {}, 250000)", false],
  ["test('edit', { timeout: 300000 }, async () => {})", false],
  ["test('edit', { 'timeout': 250000 }, editBothWindows)", false],
  ["test('edit', { retry: 1 }, editBothWindows)", false],
  ["beforeAll(async () => {}, 60000)", false],
  ["test('drop', async () => { await expect.poll(saved, { timeout: 600 }).toBe(true) })", false],
])('D1 timeout guard checks test patience and preserves inner deadlines: %s', (contents, rejects) => {
  expect(shorterTestTimeouts('probe.test.mjs', contents, 250000).length > 0).toBe(rejects)
})

// Sign-off round 8: a 10 s waitFor could outlive the whole test's former 5 s allowance. Cover every discovered
// unit/timer file, including future files, and reject shorter per-test, suite and runtime defaults.
test('D1 unit and timers share a test timeout above async patience and reject shorter overrides', async () => {
  const shorter = [], timeouts = new Set()
  for (const path of [...inProject('unit'), ...inProject('timers')]) {
    const config = configFor(path)
    expect(config.testTimeout, `${path}: async assertions plus real waits under load`).toBeGreaterThanOrEqual(60000)
    expect(config.testTimeout, `${path}: waitFor must finish before the whole test`).toBeGreaterThan(ASYNC_UTIL_TIMEOUT)
    timeouts.add(config.testTimeout)
    shorter.push(...shorterTestTimeouts(path, await readFile(join(app, path), 'utf8'), config.testTimeout))
  }
  expect(timeouts.size, 'unit and timers use the same whole-test patience').toBe(1)
  expect(shorter, 'jsdom tests must inherit shared patience or allow at least as much time').toEqual([])
})

test.each([
  ["test('save', async () => {}, 5000)", true],
  ["it.each([1])('save %s', { timeout: 10000 }, async () => {})", true],
  ["test.only('save', async () => {}, { timeout: 59999 })", true],
  ["describe('save', { timeout: 5000 }, () => {})", true],
  ["suite.each([1])('save %s', { timeout: 10000 }, () => {})", true],
  ["vi.setConfig({ testTimeout: 5000 })", true],
  ["vitest.setConfig({ testTimeout: 60000, ...options })", true],
  ["test('save', async () => {}, 60000)", false],
  ["describe('save', { timeout: 90000 }, () => {})", false],
  ["vi.setConfig({ testTimeout: 60000 })", false],
  ["vi.setConfig({ hookTimeout: 10000 })", false],
  ["test('drop', async () => { await waitFor(saved, { timeout: 600 }) })", false],
])('D1 jsdom timeout guard covers test, suite and runtime overrides: %s', (contents, rejects) => {
  expect(shorterTestTimeouts('probe.test.tsx', contents, 60000).length > 0).toBe(rejects)
})

// Sign-off round 4: Playwright's own 30 s locator/navigation defaults can fail before Vitest's deadline.
// The shared setup also rejects shorter defaults at runtime (including aliases/computed calls and popups).
function shorterPlaywrightTimeouts(path, contents) {
  const source = ts.createSourceFile(path, contents, ts.ScriptTarget.Latest, true), shorter = []
  const shared = new Set(), processes = new Set(), objects = new Map()
  for (const statement of source.statements) if (ts.isImportDeclaration(statement)) {
    for (const binding of statement.importClause?.namedBindings?.elements ?? []) {
      const original = (binding.propertyName ?? binding.name).text
      if (statement.moduleSpecifier.text === './browser-test-setup.mjs' && original === 'SCREEN_PROCESS_TIMEOUT')
        shared.add(binding.name.text)
      if (statement.moduleSpecifier.text === 'node:child_process' && ['execFile', 'exec'].includes(original))
        processes.add(binding.name.text)
    }
  }
  const processFunction = node => ts.isIdentifier(node) && processes.has(node.text) ||
    ts.isCallExpression(node) && rootName(node.expression) === 'promisify' &&
      node.arguments.some(arg => ts.isIdentifier(arg) && processes.has(arg.text))
  function declarations(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isObjectLiteralExpression(node.initializer)) objects.set(node.name.text, node.initializer)
      if (processFunction(node.initializer)) processes.add(node.name.text)
    }
    ts.forEachChild(node, declarations)
  }
  declarations(source)
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const expression = node.expression
      const method = ts.isPropertyAccessExpression(expression) ? expression.name.text
        : ts.isElementAccessExpression(expression) && ts.isStringLiteral(expression.argumentExpression)
          ? expression.argumentExpression.text : undefined
      const check = (value, minimum) => {
        const time = value && ts.isIdentifier(value) && shared.has(value.text) ? 240000 : timeoutValue(value)
        if (time !== 0 && (!Number.isFinite(time) || time < minimum))
          shorter.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${node.getText(source)}`)
      }
      if (['setDefaultTimeout', 'setDefaultNavigationTimeout'].includes(method)) check(node.arguments[0], 120000)
      else if (['beforeAll', 'beforeEach', 'afterAll', 'afterEach'].includes(rootName(expression))) {
        if (node.arguments[1]) check(node.arguments[1], 60000)
      }
      else if (!['test', 'it', 'beforeAll', 'beforeEach', 'afterAll', 'afterEach'].includes(rootName(expression))) {
        for (const arg of node.arguments) {
          const options = ts.isIdentifier(arg) ? objects.get(arg.text) : arg
          if (options && ts.isObjectLiteralExpression(options))
            for (const property of options.properties) if (ts.isPropertyAssignment(property) &&
              property.name.getText(source).replace(/['"]/g, '') === 'timeout')
              check(property.initializer, processFunction(expression) ? 240000 : 60000)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return shorter
}

test('D1 browser files cannot shorten Playwright defaults or machine-only per-call patience', async () => {
  const shorter = []
  for (const path of inProject('browser'))
    shorter.push(...shorterPlaywrightTimeouts(path, await readFile(join(app, path), 'utf8')))
  expect(shorter, 'use the shared defaults; product deadlines belong in their explicit budget checks').toEqual([])
})

test.each([
  ["context.setDefaultTimeout(30000)", true],
  ["page.setDefaultNavigationTimeout(30000)", true],
  ["page['setDefaultTimeout'](30000)", true],
  ["page.setDefaultTimeout(machineTimeout)", true],
  ["page.locator('input').waitFor({ timeout: 30000 })", true],
  ["page.goto('/', { timeout: 30000 })", true],
  ["expect.poll(saved, { timeout: 3000 }).toBe(1)", true],
  ["chromium.launch({ timeout: 30000 })", true],
  ["page.setDefaultTimeout(120000)", false],
  ["context.setDefaultNavigationTimeout(180000)", false],
  ["page.setDefaultTimeout(0)", false],
  ["expect.poll(saved, { timeout: 60000 }).toBe(1)", false],
  ["page.waitForTimeout(650)", false],
  ["withDeadline(sample, () => start, 200)", false],
  ["import { execFile } from 'node:child_process'; execFile('node', [], { timeout: 120000 })", true],
  ["import { execFile } from 'node:child_process'; promisify(execFile)('node', [], { timeout: 120000 })", true],
  ["import { execFile as run } from 'node:child_process'; const exec = promisify(run); const options = { timeout: 150000 }; exec('node', [], options)", true],
  ["import { execFile } from 'node:child_process'; execFile('node', [], { timeout: SCREEN_PROCESS_TIMEOUT })", true],
  ["import { execFile } from 'node:child_process'; import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'; execFile('node', [], { timeout: SCREEN_PROCESS_TIMEOUT })", false],
  ["beforeAll(async () => {}, 30000)", true],
  ["beforeAll(async () => {}, 120000)", false],
])('D1 Playwright patience guard preserves product delays and budgets: %s', (contents, rejects) => {
  expect(shorterPlaywrightTimeouts('probe.test.mjs', contents).length > 0).toBe(rejects)
})

test('D2 splitting projects neither drops nor duplicates any existing test file', () => {
  const discovered = specifications.map(spec => slash(relative(app, spec.moduleId))).sort()
  expect(discovered).toEqual(files)
  for (const path of [...timerFiles, ...fastFiles]) expect(discovered).toContain(path)
})
