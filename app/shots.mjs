// Issue 660: the one maintained way to take screenshots of the app on this PC, so proof runs stop writing their own
// scripts that build into the system temp folder and leave it there. It builds and serves the app (or uses a running
// CAS from scripts/cas.py with --url), drives a hidden headless Chrome through the visits asked for and writes a PNG
// for each into --out. Its build, Vite and Chrome's profile live in one run folder (temp-runs.mjs), removed when it
// ends, fails or is interrupted; a killed run's folder goes the next time this, a screen check or a test run starts.
//
// node shots.mjs --out DIR [--url URL | --image FILE] [--size 1440x900] [--page PATH ...] [--steps FILE] [--timeout MS]
//
// --url      a running app (scripts/cas.py prints its address); without it the app is built and served from this checkout
// --image    an image JSON file to draw, served to the page as /__shots__/image.json (the page is ?image= that file)
// --page     a page to shoot, relative to the app's address; repeat for more (default: the address itself)
// --steps    a JSON file listing visits, for clicks, keys and waits before a shot (see app/README.md, Screenshots)
// --size     the window's width x height for every visit that doesn't set its own (default 1440x900)
// --timeout  how long a page or step may take, in ms (default 30000)
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { startRun } from './temp-runs.mjs'

const APP = dirname(fileURLToPath(import.meta.url)), IMAGE_PATH = '/__shots__/image.json'
const NAME = /^[\w.-]+$/, STEPS = ['click', 'choose', 'press', 'fill', 'select', 'hover', 'waitFor', 'gone', 'wait', 'shot', 'boxes', 'time', 'resize', 'drag', 'scroll', 'dblclick', 'release']

export function size(text) {
  const match = /^(\d+)x(\d+)$/.exec(text ?? '')
  if (!match) throw Error(`size must be WIDTHxHEIGHT, like 1440x900: ${text}`)
  return { width: Number(match[1]), height: Number(match[2]) }
}

// Reads the command line into { out, url, image, timeout, visits }, with paths resolved from the caller's folder.
export async function options(argv, cwd = process.cwd()) {
  const valued = ['--out', '--url', '--image', '--size', '--page', '--steps', '--timeout'], found = {}, pages = []
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]]
    if (!valued.includes(name)) throw Error(`unknown argument ${name}`)
    if (value === undefined || value.startsWith('--')) throw Error(`${name} needs a value`)
    if (name === '--page') pages.push(value)
    else if (name in found) throw Error(`${name} given twice`)
    else found[name] = value
  }
  if (!found['--out']) throw Error('--out DIR is required: the folder the PNGs go in')
  if (found['--steps'] && pages.length) throw Error('--page and --steps don\'t go together; list the pages in the steps file')
  const timeout = Number(found['--timeout'] ?? 30000), base = size(found['--size'] ?? '1440x900')
  if (!Number.isInteger(timeout) || timeout <= 0) throw Error(`--timeout must be a whole number of ms: ${found['--timeout']}`)
  const image = found['--image'] && resolve(cwd, found['--image'])
  const fallback = image ? `?image=${IMAGE_PATH}` : ''
  const visits = found['--steps'] ? JSON.parse(await readFile(resolve(cwd, found['--steps']), 'utf8'))
    : (pages.length ? pages : [fallback]).map((page, i) => ({ name: `page-${i + 1}`, page }))
  if (!Array.isArray(visits) || !visits.length) throw Error('the steps file must list at least one visit')
  const names = new Set()
  for (const visit of visits) {
    if (!NAME.test(visit?.name ?? '')) throw Error(`each visit needs a name of letters, digits, - _ or .: ${JSON.stringify(visit?.name)}`)
    visit.page ??= fallback
    // Git Bash rewrites an argument starting with / into a Windows path (/ becomes C:/Program Files/Git/).
    if (/^[A-Za-z]:[\\/]/.test(visit.page)) throw Error(`${visit.name}: page ${visit.page} is a Windows path, not a page; `
      + 'Git Bash rewrote it from /..., so drop the leading / (pages are relative to the address) or use a steps file')
    visit.size = visit.size ? size(visit.size) : base
    if (visit.clock !== undefined && Number.isNaN(Date.parse(visit.clock)))
      throw Error(`${visit.name}: clock is a date and time such as 2026-12-03T10:00:00Z: ${JSON.stringify(visit.clock)}`)
    visit.steps ??= []
    for (const step of visit.steps) {
      const kind = STEPS.filter(key => key in (step ?? {}))
      if (kind.length !== 1) throw Error(`${visit.name}: each step is one of ${STEPS.join(', ')}: ${JSON.stringify(step)}`)
      if (kind[0] === 'shot' && !NAME.test(step.shot)) throw Error(`${visit.name}: shot names are letters, digits, - _ or .`)
      // textEnv names an environment variable holding the text, for a secret that mustn't sit in the steps file; only
      // the name is ever shown.
      if (kind[0] === 'fill' && (typeof step.text === 'string') === (typeof step.textEnv === 'string'))
        throw Error(`${visit.name}: a fill step needs text or textEnv, not both`)
      if (kind[0] === 'fill' && typeof step.textEnv === 'string' && !process.env[step.textEnv])
        throw Error(`${visit.name}: the environment variable ${step.textEnv} is not set`)
      if (kind[0] === 'choose') {
        if (!Array.isArray(step.files) || !step.files.length || !step.files.every(file => typeof file === 'string'))
          throw Error(`${visit.name}: a choose step needs files, a list of paths`)
        step.files = step.files.map(file => resolve(cwd, file))
      }
      if (kind[0] === 'select' && typeof step.value !== 'string') throw Error(`${visit.name}: a select step needs the value to choose`)
      if ('button' in step && (kind[0] !== 'click' || !['left', 'right', 'middle'].includes(step.button)))
        throw Error(`${visit.name}: button goes on a click step and is left, right or middle: ${JSON.stringify(step)}`)
      if (kind[0] === 'boxes' && !NAME.test(step.boxes)) throw Error(`${visit.name}: box map names are letters, digits, - _ or .`)
      if (kind[0] === 'time' && !NAME.test(step.time)) throw Error(`${visit.name}: timing names are letters, digits, - _ or .`)
      if (kind[0] === 'resize') step.resize = size(step.resize)
      if ((kind[0] === 'dblclick' || kind[0] === 'drag') && step.at !== undefined && !(Array.isArray(step.at) && step.at.length === 2 && step.at.every(Number.isFinite)))
        throw Error(`${visit.name}: a dblclick or drag step's at is the pixels across and down from the first match's top left: [700, 300]`)
      if (kind[0] === 'drag' && !(Array.isArray(step.by) && step.by.length === 2 && step.by.every(Number.isFinite)) === (typeof step.to !== 'string'))
        throw Error(`${visit.name}: a drag step needs by, the pixels to move across and down ([0, 40]), or to, a selector to let go on; not both`)
      if ('hold' in step && (kind[0] !== 'drag' || typeof step.hold !== 'boolean')) throw Error(`${visit.name}: hold goes on a drag step and is true or false`)
    }
    const shots = visit.steps.filter(step => 'shot' in step).map(step => step.shot)
    if (!('shot' in (visit.steps.at(-1) ?? {}))) shots.push(visit.name)
    for (const shot of shots) {
      if (names.has(shot)) throw Error(`two shots are named ${shot}`)
      names.add(shot)
    }
    for (const map of visit.steps.filter(step => 'boxes' in step).map(step => step.boxes)) {
      if (names.has(`boxes:${map}`)) throw Error(`two box maps are named ${map}`)
      names.add(`boxes:${map}`)
    }
    for (const timing of visit.steps.filter(step => 'time' in step).map(step => step.time)) {
      if (names.has(`time:${timing}`)) throw Error(`two timings are named ${timing}`)
      names.add(`time:${timing}`)
    }
  }
  return { out: resolve(cwd, found['--out']), url: found['--url'], image, timeout, visits }
}

async function step(page, entry, out, timeout) {
  if ('click' in entry) await page.click(entry.click, entry.button ? { button: entry.button } : undefined)
  // A click that opens a file chooser, which is given the step's files.
  else if ('choose' in entry) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout }), page.click(entry.choose)])
    await chooser.setFiles(entry.files)
  }
  else if ('press' in entry) await page.keyboard.press(entry.press)
  else if ('fill' in entry) await page.fill(entry.fill, entry.textEnv === undefined ? entry.text : process.env[entry.textEnv])
  else if ('select' in entry) await page.selectOption(entry.select, entry.value)
  else if ('hover' in entry) await page.hover(entry.hover)
  // A double-click on the first match, at its middle or at `at` pixels from its top left (the Map canvas's empty space).
  else if ('dblclick' in entry) await page.locator(entry.dblclick).first().dblclick(entry.at ? { position: { x: entry.at[0], y: entry.at[1] } } : undefined)
  // Scrolls the window so the top of the first match is at the top of the window (or as near as the page allows).
  else if ('scroll' in entry) await page.locator(entry.scroll).first().evaluate(element => element.scrollIntoView({ block: 'start' }))
  else if ('waitFor' in entry) await visible(page, entry.waitFor, timeout)
  // Waits until no match has shown for `for` ms in a row (3000 by default), within the visit's timeout: the end of work
  // that shows an indicator while it runs and may pause between parts, such as an agent's turns (REQ-0014).
  else if ('gone' in entry) await gone(page, entry.gone, entry.for ?? 3000, timeout)
  else if ('wait' in entry) await page.waitForTimeout(entry.wait)
  else if ('boxes' in entry) await boxes(page, entry.boxes, out, timeout)
  else if ('time' in entry) await time(page, entry.time, out, timeout)
  else if ('resize' in entry) await page.setViewportSize(entry.resize)
  else if ('drag' in entry) {
    const box = await page.locator(entry.drag).first().boundingBox()
    if (!box) throw Error(`drag: ${entry.drag} is not drawn`)
    // It presses at the middle of the first match, or at `at` pixels from its top left (a Map canvas box's edge).
    const x = box.x + (entry.at ? entry.at[0] : box.width / 2), y = box.y + (entry.at ? entry.at[1] : box.height / 2)
    const end = entry.to === undefined ? { x: x + entry.by[0], y: y + entry.by[1] } : await page.locator(entry.to).first().boundingBox()
    if (!end) throw Error(`drag: ${entry.to} is not drawn`)
    const [tx, ty] = entry.to === undefined ? [end.x, end.y] : [end.x + end.width / 2, end.y + end.height / 2]
    await page.mouse.move(x, y); await page.mouse.down()
    await page.mouse.move(tx, ty, { steps: 6 })
    if (!entry.hold) await page.mouse.up()
  }
  else if ('release' in entry) await page.mouse.up()
  else return shoot(page, entry.shot, out, entry.fullPage)
}

// IMP-0004: the page's box map (window.capsuleBoxes, src/App.tsx), the window's size and the page's address, as
// <name>.boxes.json: each drawn capsule's box, centre and corners in page pixels, in document order, and parent: the
// drawn capsule it is drawn in (null for none), wherever its placement put it and however far it scrolls or spills; and
// spills: how far, in px, a capsule's content runs past the right and bottom of its own box where the box lets it show
// (a row of choices wider than its field, drawn over the capsule beside it), so the agent's positions sees it (FAIL-0156).
async function boxes(page, name, out, timeout) {
  await page.waitForFunction(() => typeof window.capsuleBoxes === 'function', null, { timeout })
  const map = await page.evaluate(() => {
    const boxes = window.capsuleBoxes(), ids = new Set(boxes.map(b => b.id))
    const up = element => element?.parentElement?.closest('[data-capsule-id]')
    for (const entry of boxes) {
      const element = document.querySelector(`[data-capsule-id="${CSS.escape(entry.id)}"]`)
      let at = up(element)
      while (at && !ids.has(at.dataset.capsuleId)) at = up(at)
      entry.parent = at?.dataset.capsuleId ?? null
      if (!element) continue
      const style = getComputedStyle(element), past = (scroll, client, overflow) => overflow === 'visible' && scroll - client > 1 ? Math.round(scroll - client) : 0
      const right = past(element.scrollWidth, element.clientWidth, style.overflowX), bottom = past(element.scrollHeight, element.clientHeight, style.overflowY)
      if (right || bottom) entry.spills = { right, bottom }
    }
    return { screen: { width: window.innerWidth, height: window.innerHeight }, boxes }
  })
  const path = join(out, `${name}.boxes.json`)
  await writeFile(path, `${JSON.stringify({ page: page.url(), ...map }, null, 1)}\n`)
  console.log(path)
}

// Issue 1004: how long the page's runtime took to open its image, timed in the page. Before the page loads, a visit with
// a time step wraps the runtime module's capr_call (src/runtime.ts calls it for every request) so each call whose request
// is an open is timed with the page's clock, as crates/capsule-runtime-wasm/measure.mjs times it in Node. The step waits
// for the first open to return and writes <name>.time.json: each open's ms and request bytes, in order, and the ms from
// the page's navigation to the step.
function timeOpens() {
  const opens = window.capsuleShotsOpens = [], instantiate = WebAssembly.instantiate, head = new TextDecoder()
  const timed = instance => {
    const { capr_call: call, memory } = instance.exports
    if (typeof call !== 'function') return instance
    return { exports: { ...instance.exports, capr_call(pointer, length) {
      if (!head.decode(new Uint8Array(memory.buffer, pointer, Math.min(length, 12))).startsWith('{"op":"open"')) return call(pointer, length)
      const started = performance.now(), result = call(pointer, length)
      opens.push({ ms: performance.now() - started, request_bytes: length })
      return result
    } } }
  }
  WebAssembly.instantiate = async (...args) => {
    const made = await instantiate(...args)
    return made instanceof WebAssembly.Instance ? timed(made) : { ...made, instance: timed(made.instance) }
  }
}
async function time(page, name, out, timeout) {
  await page.waitForFunction(() => window.capsuleShotsOpens?.length > 0, null, { timeout })
  const timing = await page.evaluate(() => ({ since_navigation_ms: performance.now(), opens: window.capsuleShotsOpens }))
  const path = join(out, `${name}.time.json`)
  await writeFile(path, `${JSON.stringify({ page: page.url(), ...timing }, null, 1)}\n`)
  console.log(path)
}

// Waits for any element the selector matches to show, not only the first (CAS keeps some capsules hidden).
const visible = (page, selector, timeout) => page.locator(selector).filter({ visible: true }).first().waitFor({ timeout })
async function gone(page, selector, quiet, timeout) {
  const until = Date.now() + timeout
  let since = Date.now()
  while (Date.now() - since < quiet) {
    if (Date.now() > until) throw Error(`gone: ${selector} still showed within ${timeout} ms`)
    if (await page.locator(selector).filter({ visible: true }).count()) since = Date.now()
    await page.waitForTimeout(250)
  }
}

async function shoot(page, name, out, fullPage = false) {
  const path = join(out, `${name}.png`)
  await page.screenshot({ path, fullPage })
  console.log(path)
}

// Called from a test, `store` answers the app's store calls in place of a running store, so a page can be shot against
// convex-test's store module without starting one: every request to `store.origin`/api/<query|mutation|action> goes to
// `store.answer(kind, path, args)`, which gives `{ value }` or `{ refused }` (the ConvexError's data), replied to as Convex
// replies. The page's store address is that origin (?store=<origin>&db=...&profile=...).
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' }
async function answerStore(route, store) {
  const request = route.request()
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
  const kind = new URL(request.url()).pathname.split('/').pop(), { path, args } = request.postDataJSON()
  const outcome = await store.answer(kind, path, Array.isArray(args) ? args[0] ?? {} : {})
  return route.fulfill('refused' in outcome
    ? { status: 560, headers: CORS, json: { status: 'error', errorMessage: `Uncaught ConvexError: ${outcome.refused}`, errorData: outcome.refused, logLines: [] } }
    : { headers: CORS, json: { status: 'success', value: outcome.value, logLines: [] } })
}

export async function shots({ out, url, image, timeout, visits, store }, run) {
  let server, browser, origin = url
  run.defer(() => server && new Promise((done, fail) => server.httpServer.close(error => error ? fail(error) : done())))
  run.defer(() => browser?.close())
  if (!origin) {
    // The build reads vite.config.ts and the runtime module relative to app/.
    process.chdir(APP)
    await access('../target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm')
      .catch(() => { throw Error('the runtime module is missing: run `npm run build` in app/ first') })
    const { build, preview } = await import('vite')
    const outDir = join(run.folder, 'dist')
    await build({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'error', build: { outDir, emptyOutDir: true } })
    server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', logLevel: 'error', build: { outDir },
      preview: { host: '127.0.0.1', port: 0 } })
    origin = `http://127.0.0.1:${server.httpServer.address().port}/`
  }
  const json = image && JSON.parse(await readFile(image, 'utf8'))
  await mkdir(out, { recursive: true })
  // The run's signal handlers close the browser before removing its profile, so Playwright's own (which exit at once) are off.
  // playwright-core brings no browser; its own message ends in a box naming another package's installer, so the line
  // that says what is missing comes first and points at the setup step (README.md, Setup).
  const chrome = process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1'
  // A running app on the server host (--url at its LAN address) is not a secure context, so the page would have no
  // crypto.subtle; Chrome treats that one origin as secure, as it does localhost.
  const secure = url ? [`--unsafely-treat-insecure-origin-as-secure=${new URL(url).origin}`] : []
  browser = await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    args: secure, ...(chrome ? { channel: 'chrome' } : {}) }).catch(error => {
    throw Error(`no browser to take screenshots with (${error.message.split('\n')[0]}); ${chrome ? 'install Google Chrome'
      : 'run `npx playwright-core install --with-deps --only-shell chromium` in app/'} (README.md, Setup)`)
  })
  for (const visit of visits) {
    const context = await browser.newContext({ viewport: visit.size })
    // "pickers": false takes away the browser's file pickers, so the app opens a file through its file input (which a
    // choose step drives) and saves one as a download, both of which a headless browser can do.
    if (visit.pickers === false)
      await context.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker })
    if (visit.steps.some(entry => 'time' in entry)) await context.addInitScript(timeOpens)
    try {
      // A visit's clock fixes the time the page reads (Date.now and new Date), so it shows as on that day; timers still run.
      if (visit.clock !== undefined) await context.clock.setFixedTime(new Date(visit.clock))
      const page = await context.newPage()
      page.setDefaultTimeout(timeout)
      page.on('pageerror', error => console.error(`${visit.name}: page error: ${error.message}`))
      page.on('console', message => { if (message.type() === 'error') console.error(`${visit.name}: console error: ${message.text()}`) })
      if (json) await page.route(new URL(IMAGE_PATH, origin).href, route => route.fulfill({ json }))
      if (store) await page.route(at => at.origin === new URL(store.origin).origin && /^\/api\/(query|mutation|action)$/.test(at.pathname),
        route => answerStore(route, store))
      await page.goto(new URL(visit.page, origin).href)
      // CAS draws each capsule with data-capsule-id; a visit with "ready": null shoots whatever loaded.
      const ready = visit.ready === undefined ? '[data-capsule-id]' : visit.ready
      if (ready) await visible(page, ready, timeout).catch(error => {
        throw Error(`${visit.name}: nothing matching ${ready} showed at ${page.url()} (${error.message.split('\n')[0]})`)
      })
      for (const entry of visit.steps) await step(page, entry, out, timeout)
      if (!('shot' in (visit.steps.at(-1) ?? {}))) await shoot(page, visit.name, out, visit.fullPage)
    } finally { await context.close() }
  }
}

async function main() {
  const wanted = await options(process.argv.slice(2))
  const run = await startRun('screenshot', { signals: true })
  try { await shots(wanted, run) } finally { await run.end() }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await main().catch(error => { console.error(`shots: ${error.message}`); process.exitCode = 1 })
