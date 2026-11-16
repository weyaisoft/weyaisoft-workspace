// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0028 REQ-0029 REQ-0030 REQ-0032 REQ-0036 ARC-0012 ARC-0015 IMP-0012 IMP-0013 IMP-0014 IMP-0015 IMP-0017 TST-0011 TST-0012 TST-0014 TST-0016 TST-0020
// @vitest-environment node
// Ticket 1985. Expected red: the CLI leaves partial builds behind and both real runs use app/dist.
// Fault injection changes only dependency boundaries; the CLI source is copied byte-for-byte.
import { beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { SCREEN_PROCESS_TIMEOUT, enforcesTimingBudget } from './browser-test-setup.mjs'
import { tempFolder } from './test-temp.mjs'

const exec = promisify(execFile), appSource = process.cwd()
const directory = tempFolder('screen-isolation')
let loader
beforeAll(async () => {
  loader = join(directory, 'dependencies.mjs')
  await writeFile(loader, `
    export async function resolve(specifier, context, next) {
      if (specifier === 'vite' || specifier === 'playwright-core') return {
        url: new URL(process.env.CAPSULEER_SCREEN_TEST_REAL === '1'
          ? specifier === 'vite' ? './observe-vite.mjs' : './observe-playwright.mjs'
          : './fake-dependencies.mjs', import.meta.url).href,
        shortCircuit: true,
      }
      return next(specifier, context)
    }
  `)
  await writeFile(join(directory, 'fake-dependencies.mjs'), `
    import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
    import { join, resolve } from 'node:path'
    const phase = process.env.CAPSULEER_SCREEN_TEST_PHASE
    const record = event => appendFileSync(process.env.CAPSULEER_SCREEN_TEST_TRACE, JSON.stringify(event) + '\\n')
    const output = options => resolve(options.root ?? process.cwd(), options.build?.outDir ?? 'dist')
    export async function build(options) {
      const outDir = output(options)
      record({ kind: 'build', outDir })
      mkdirSync(join(outDir, 'assets'), { recursive: true })
      writeFileSync(join(outDir, 'screen-harness.html'), '<!-- partial build -->')
      writeFileSync(join(outDir, 'assets', 'partial.js'), '// partial build')
      if (phase === 'build') throw Error('injected build failure')
    }
    export async function preview(options) {
      record({ kind: 'preview', outDir: output(options) })
      if (phase === 'preview') throw Error('injected preview failure')
      return { httpServer: {
        address: () => ({ port: 12345 }),
        close(callback) { record({ kind: 'close' }); callback(phase === 'close' ? Error('injected close failure') : undefined) },
      } }
    }
    export const chromium = { launch: async () => {
      if (['browser', 'close'].includes(phase)) throw Error('injected browser failure')
      return {
        newPage: async () => { throw Error('injected page failure') },
        async close() {
          record({ kind: 'browser-close' })
          if (phase === 'browser-close') throw Error('injected browser-close failure')
        },
      }
    } }
  `)
  const vite = pathToFileURL(createRequire(join(appSource, 'package.json')).resolve('vite')).href
  await writeFile(join(directory, 'observe-vite.mjs'), `
    export * from ${JSON.stringify(vite)}
    import { build as originalBuild, preview as originalPreview } from ${JSON.stringify(vite)}
    import { appendFile, readFile } from 'node:fs/promises'
    import { createHash } from 'node:crypto'
    import { join, resolve } from 'node:path'
    const output = options => resolve(options.root ?? process.cwd(), options.build?.outDir ?? 'dist')
    const record = event => appendFile(process.env.CAPSULEER_SCREEN_TEST_TRACE, JSON.stringify(event) + '\\n')
    export async function build(options) {
      const result = await originalBuild(options), outDir = output(options)
      const html = join(outDir, 'screen-harness.html')
      // Distinct valid comments make a hash read from the other run detectable even if HTTP happens to survive.
      await appendFile(html, '\\n<!-- isolation run ' + process.env.CAPSULEER_SCREEN_TEST_RUN + ' -->\\n')
      const hash = createHash('sha256').update(await readFile(html)).digest('hex')
      await record({ kind: 'build', outDir, hash })
      return result
    }
    export async function preview(options) {
      const server = await originalPreview(options)
      await record({ kind: 'preview', outDir: output(options) })
      return server
    }
  `)
  const playwright = pathToFileURL(createRequire(join(appSource, 'package.json')).resolve('playwright-core')).href
  // Ticket 2246: builds and width checks remain concurrent. Isolate the measured workload from its sibling's
  // checks, just as a standalone screen-check invocation isolates its own fixture from its width pages.
  // The append-only trace below independently verifies that coordination, including both real samples.
  await writeFile(join(directory, 'observe-playwright.mjs'), `
    import playwright from ${JSON.stringify(playwright)}
    import { appendFileSync, existsSync, watch, writeFileSync } from 'node:fs'
    import { dirname, join } from 'node:path'
    const originalChromium = playwright.chromium
    const run = process.env.CAPSULEER_SCREEN_TEST_RUN
    const flag = name => join(dirname(process.env.CAPSULEER_SCREEN_TEST_TIMING), name)
    const until = predicate => new Promise(resolve => {
      const watcher = watch(dirname(process.env.CAPSULEER_SCREEN_TEST_TIMING), () => check())
      const check = () => { if (predicate()) { watcher.close(); resolve() } }
      check()
    })
    const record = (kind, page) => appendFileSync(process.env.CAPSULEER_SCREEN_TEST_TIMING,
      JSON.stringify({kind, page, run:process.env.CAPSULEER_SCREEN_TEST_RUN}) + '\\n')
    export const chromium = { launch: async options => {
      const browser = await originalChromium.launch(options), newPage = browser.newPage.bind(browser)
      let next = 0, widthsClosed = 0
      browser.newPage = async (...args) => {
        const page = await newPage(...args), id = ++next
        const goto = page.goto.bind(page), evaluate = page.evaluate.bind(page), close = page.close.bind(page)
        let role
        page.goto = async (url, ...rest) => {
          const next = new URL(url).pathname === '/screen-harness.html' ? 'fixture' : 'width'
          if (next === 'fixture') {
            await until(() => ['first', 'second'].every(name => existsSync(flag(name + '-widths-done'))))
            if (run === 'second') await until(() => existsSync(flag('first-fixture-done')))
          }
          if (role !== next) {
            if (role) record(role + '-end', id)
            role = next; record(role + '-start', id)
          }
          return goto(url, ...rest)
        }
        page.evaluate = async (fn, ...rest) => {
          const sample = typeof fn === 'function' && fn.name === 'measureFrames'
          if (sample) record('sample-start', id)
          try { return await evaluate(fn, ...rest) }
          finally { if (sample) record('sample-end', id) }
        }
        page.close = async (...args) => {
          try { return await close(...args) }
          finally {
            if (role) record(role + '-end', id)
            if (role === 'width' && ++widthsClosed === 2) writeFileSync(flag(run + '-widths-done'), '')
            if (role === 'fixture') writeFileSync(flag(run + '-fixture-done'), '')
          }
        }
        return page
      }
      return browser
    } }
  `)
})

async function exists(path) {
  try { await access(path); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error }
}
async function events(path) {
  return (await readFile(path, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}
async function launch(app, args, trace, extra = {}) {
  const scratch = await mkdtemp(join(directory, 'child-temp-'))
  const options = { cwd: app, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch,
      CAPSULEER_SCREEN_TEST_TRACE: trace, ...extra } }
  try {
    return { code: 0, ...await exec(process.execPath, ['--loader', pathToFileURL(loader).href, 'screen-check.mjs', ...args], options) }
  } catch (error) {
    if (typeof error.code !== 'number') throw error // A timeout or launch error is not an expected refusal.
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
async function fakeApp() {
  const root = await mkdtemp(join(directory, 'failure-')), app = join(root, 'app')
  await mkdir(app)
  await cp(join(appSource, 'screen-check.mjs'), join(app, 'screen-check.mjs'))
  // Issue 660: the CLI takes its temp folder from temp-runs.mjs, so it is part of the CLI's source.
  await cp(join(appSource, 'temp-runs.mjs'), join(app, 'temp-runs.mjs'))
  await cp(join(appSource, 'demo-image.json'), join(app, 'demo-image.json'))
  // The CLI reads the dialog placement targets from src/image.ts (DIALOG_TARGETS).
  await mkdir(join(app, 'src'))
  await cp(join(appSource, 'src', 'image.ts'), join(app, 'src', 'image.ts'))
  const catalogue = join(root, 'capsuleer-schemas', 'catalogue')
  await mkdir(catalogue, { recursive: true })
  for (const file of ['settings.json', 'core.json']) await cp(resolve('../capsuleer-schemas/catalogue', file), join(catalogue, file))
  return { root, app, trace: join(root, 'trace.jsonl') }
}

for (const phase of ['build', 'preview', 'browser', 'page', 'browser-close', 'close'])
test(`D1 removes its complete output tree after a ${phase} failure`, async () => {
  const { app, trace } = await fakeApp()
  const result = await launch(app, [], trace, { CAPSULEER_SCREEN_TEST_PHASE: phase })
  expect(result.code).not.toBe(0)
  expect(result.stderr).toContain(`injected ${phase} failure`)
  const log = await events(trace), built = log.find(e => e.kind === 'build')
  expect(built).toBeDefined()
  // A real partial build was written, including nested assets. Removing only a file is insufficient.
  expect(await exists(built.outDir), `${phase} left ${built.outDir}`).toBe(false)
  expect(built.outDir).not.toBe(join(app, 'dist'))
  if (['browser', 'close'].includes(phase)) expect(log.some(e => e.kind === 'close')).toBe(true)
  if (['page', 'browser-close'].includes(phase)) expect(log.some(e => e.kind === 'browser-close')).toBe(true)
})

test('D1 preview uses the same private output as build and never writes an existing app/dist', async () => {
  const { app, trace } = await fakeApp(), dist = join(app, 'dist')
  await mkdir(dist); await writeFile(join(dist, 'keep.txt'), 'existing caller-owned build')
  await launch(app, [], trace, { CAPSULEER_SCREEN_TEST_PHASE: 'browser' })
  const log = await events(trace), built = log.find(e => e.kind === 'build'), served = log.find(e => e.kind === 'preview')
  expect(built.outDir).not.toBe(dist)
  expect(served.outDir).toBe(built.outDir)
  expect(await readFile(join(dist, 'keep.txt'), 'utf8')).toBe('existing caller-owned build')
  expect(await exists(join(dist, 'screen-harness.html'))).toBe(false)
})

test('D2 D3 two real screen checks on one checkout pass with independent builds, reports and cleanup', async () => {
  // One shared source copy for BOTH children, rather than separate copies hiding the race. The original checkout
  // and other test files' dist folders remain untouched when this regression runs against the broken base.
  const root = await mkdtemp(join(directory, 'parallel-')), app = join(root, 'app')
  await cp(appSource, app, { recursive: true,
    filter: path => !['node_modules', 'vendor', 'dist', 'screenshots'].includes(basename(path)) })
  for (const [source, target] of [[join(appSource, 'node_modules'), join(app, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(root, 'capsuleer-schemas')], [resolve('../target'), join(root, 'target')]])
    await symlink(source, target, 'junction')
  const dist = join(app, 'dist'), sentinel = join(dist, 'keep.txt')
  await mkdir(dist); await writeFile(sentinel, 'existing caller-owned build')
  // Exercise both the default image and --faults plus an explicit image argument containing spaces.
  const image = join(root, 'explicit image.json')
  await cp(join(app, 'demo-image.json'), image)
  const traces = ['first', 'second'].map(name => join(root, `${name}.jsonl`))
  const timing = join(root, 'timing.jsonl')
  // Ticket 2337: one shared sample lock, so the two children take turns sampling the responsiveness fixture.
  const sampleLock = join(root, 'sample.lock')
  // Start both promises before awaiting either; both processes build and serve this exact same app directory.
  const first = launch(app, [], traces[0], { CAPSULEER_SCREEN_TEST_REAL: '1', CAPSULEER_SCREEN_TEST_RUN: 'first',
    CAPSULEER_SCREEN_TEST_TIMING: timing, CAPSULEER_SCREEN_SAMPLE_LOCK: sampleLock })
  const second = launch(app, ['--faults', image], traces[1], { CAPSULEER_SCREEN_TEST_REAL: '1', CAPSULEER_SCREEN_TEST_RUN: 'second',
    CAPSULEER_SCREEN_TEST_TIMING: timing, CAPSULEER_SCREEN_SAMPLE_LOCK: sampleLock })
  const results = await Promise.all([first, second]), outputs = []
  for (const result of results) expect(result.code, result.stdout + result.stderr).toBe(0)
  for (const [index, result] of results.entries()) {
    expect(result.stderr).not.toContain('screen-check:')
    const file = index === 0 ? 'demo-image.json' : image
    for (const width of [1440]) {
      expect(result.stdout).toContain(`${file}: ${width}px passed`)
      if (index === 1) for (const fault of ['hidden', 'transparent', 'overlay', 'unreachable-tab', 'focus-trap'])
        expect(result.stdout).toContain(`${width}px: caught ${fault} injection`)
    }
    const log = await events(traces[index]), built = log.find(e => e.kind === 'build'), served = log.find(e => e.kind === 'preview')
    expect(built).toBeDefined(); expect(served).toBeDefined()
    const report = result.stdout.match(/^responsiveness: (\d+) frames in window [\d.]+–[\d.]+ms; host .+; browser .+; build screen-harness\.html sha256 ([a-f0-9]{64}); CAS fixture world, 50 capsules, value updates through the live store path at 10 Hz \((\d+) values sent\)$/m)
    expect(report, result.stdout).not.toBeNull()
    if (enforcesTimingBudget()) expect(Number(report[1])).toBeGreaterThanOrEqual(200)
    expect(report[2]).toBe(built.hash)
    expect(Number(report[3])).toBeGreaterThanOrEqual(50 * 49)
    expect(served.outDir).toBe(built.outDir)
    outputs.push(built.outDir)
  }
  expect(new Set(outputs).size).toBe(2)
  for (const output of outputs) {
    expect(output).not.toBe(dist)
    expect(await exists(output), `successful run left ${output}`).toBe(false)
  }
  expect(await readFile(sentinel, 'utf8')).toBe('existing caller-owned build')
  expect(await exists(join(dist, 'screen-harness.html'))).toBe(false)
  // Expected red on 2220's base: the quicker child samples frames while its sibling still exercises width pages.
  // Keep both CLIs running together, but measure the responsiveness fixture without competing screen-test work.
  const phases = await events(timing), active = new Map(), overlaps = []
  expect(phases.filter(event => event.kind === 'sample-start').map(event => event.run).sort()).toEqual(['first', 'second'])
  for (const event of phases) {
    const key = `${event.run}/${event.page}/${event.kind.split('-')[0]}`
    const competing = [...active.values()].filter(value =>
      !(value.kind === 'fixture-start' && value.run === event.run && value.page === event.page))
    if (event.kind === 'sample-start' && competing.length) overlaps.push({ sample: key, competing })
    // Work starting during an existing sample is just as noisy as work already active when it starts.
    if (['width-start', 'fixture-start'].includes(event.kind) && [...active.values()].some(value => value.kind === 'sample-start'))
      overlaps.push({ work: key, competing: [...active.values()] })
    if (event.kind.endsWith('-start')) active.set(key, event)
    else active.delete(key)
  }
  expect(active.size).toBe(0)
  expect(overlaps, '2246: responsiveness samples must not include competing screen-test work').toEqual([])
  // Control (2337): the two checks stay concurrent; each has width pages open while the other does too.
  const open = new Map(), count = run => open.get(run) ?? 0
  let together = false
  for (const event of phases) {
    if (event.kind === 'width-start') open.set(event.run, count(event.run) + 1)
    if (event.kind === 'width-end') open.set(event.run, count(event.run) - 1)
    if (count('first') > 0 && count('second') > 0) together = true
  }
  expect(together, '2337: both checks run their width pages at the same time').toBe(true)
})

// Ticket 2337 spec. Expected red: screen-check.mjs does not read a shared sample lock, so its responsiveness sample starts
// while another screen check holds the lock. Sibling runs' flags are pre-written so this one-child run is not gated.
test('D2 D3 a responsiveness sample waits while another screen check holds the sample lock', async () => {
  // Until browser-test-setup.mjs exports the shared path (checked by D6's unit test), this run uses the same default.
  const lock = (await import('./browser-test-setup.mjs')).SCREEN_SAMPLE_LOCK ?? join(tmpdir(), 'capsuleer-screen-sample.lock')
  const dir = join(directory, 'sample-lock'), timing = join(dir, 'timing.jsonl'), trace = join(dir, 'trace.jsonl')
  await mkdir(dir)
  for (const name of ['first-widths-done', 'second-widths-done']) await writeFile(join(dir, name), '')
  await writeFile(lock, 'a sibling screen check is sampling')
  const child = launch(appSource, ['demo-image.json'], trace, { CAPSULEER_SCREEN_TEST_REAL: '1', CAPSULEER_SCREEN_TEST_RUN: 'locked',
    CAPSULEER_SCREEN_TEST_TIMING: timing, CAPSULEER_SCREEN_SAMPLE_LOCK: lock })
  const kinds = async () => (await readFile(timing, 'utf8').catch(() => '')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line).kind)
  try {
    // Give the child up to 15 s after its fixture page to start sampling; a sample that starts now breaks the lock.
    for (let i = 0; i < 300 && !(await kinds()).includes('sample-start'); i++) await new Promise(resolve => setTimeout(resolve, 50))
    expect(await kinds(), '2337: no responsiveness sample starts while another check holds the lock').not.toContain('sample-start')
  } finally { await rm(lock, { force: true }) }
  const result = await child
  expect(result.code, result.stderr).toBe(0)
  expect(await kinds(), '2337: the sample runs once the lock is released').toContain('sample-start')
})
