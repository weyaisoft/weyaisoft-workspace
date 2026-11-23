// trace: REQ-0030 IMP-0017
// trace: REQ-0034 IMP-0020 TST-0018
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0028 REQ-0036 ARC-0012 IMP-0013 IMP-0014 TST-0011 TST-0012 TST-0020
// trace: REQ-0029 REQ-0032 ARC-0015 IMP-0012 IMP-0015 TST-0014 TST-0016
// Run from app/: node screen-check.mjs [--faults] [image.json ...] [--store URL --profile NAME [--db NAME] [--data-dir DIR]]
import { readFile, rm, writeFile } from 'node:fs/promises'
import { createHash, createHmac } from 'node:crypto'
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { startRun } from './temp-runs.mjs'

export function measureFrames() {
  return new Promise(resolve => {
    let start, frames = 0
    function frame(now) {
      void window.screenFrameHeartbeat()
      if (start === undefined) start = now
      if (now < start + 5000) { frames++; requestAnimationFrame(frame) }
      else resolve({ frames, start, end: start + 5000 })
    }
    requestAnimationFrame(frame)
  })
}

// The 200-frame floor fails a screen check wherever it runs (goal 21, decision capsule_states): no test suite starts on
// GitHub's shared runner any more (decision no_github_push_run), so no run only reports a low count.
export function checkFrameResult(result) {
  if (!Number.isInteger(result.frames) || result.frames < 200) throw Error(`1440px fixture: only ${result.frames} frames in five seconds`)
}

export async function withDeadline(operation, lastFrame, milliseconds = 15000) {
  let timer
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(`responsiveness: page stalled (no frames for ${Math.round(performance.now() - lastFrame())} ms)`)), milliseconds)
    })])
  } finally { clearTimeout(timer) }
}

// Ticket 2337: test-only coordination. When the isolation test names a shared sample lock, take it around the
// responsiveness sample, so two screen checks of one run never sample at once. The 200-frame floor and
// checkFrameResult are unchanged; no product budget or fault moves.
export async function withSampleLock(lock, sample) {
  if (!lock) return sample()
  for (;;) {
    try { await writeFile(lock, String(process.pid), { flag: 'wx' }); break }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  try { return await sample() } finally { await rm(lock, { force: true }) }
}

// The store's access key (app/convex/store.ts unlock), from the admin key in its folder (<dataDir>/<db>/admin_key), as
// scripts/dev_store.py access_key derives it. Never print it.
export async function storeKey(dataDir, db) {
  const admin = (await readFile(join(dataDir, db, 'admin_key'), 'utf8')).trim()
  return createHmac('sha256', admin).update('capsuleer store access key').digest('hex')
}

async function run() {
const args = process.argv.slice(2), faults = args.includes('--faults')
// Goal 27c: --store checks the store-backed shell: the app opened on that store (a copy of the app's database, never
// owner's own) for the profile, and its window.capsuleSnapshot checked as a snapshot file is. The store refuses the app
// without its access key, so the build gets it as scripts/cas.py gives it to Vite, from --data-dir (cas.py's, by default).
const valued = ['--store', '--db', '--profile', '--data-dir'], option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const unknown = args.find((arg, i) => arg.startsWith('--') && arg !== '--faults' && !valued.includes(arg) && !valued.includes(args[i - 1]))
if (unknown) throw Error(`unknown option ${unknown}`)
for (const name of valued) if (args.includes(name) && (option(name) === undefined || option(name).startsWith('--'))) throw Error(`${name} needs a value`)
const store = args.includes('--store') ? new URL(option('--store')) : undefined
if (store && !args.includes('--profile')) throw Error('--store needs --profile')
if (!store && ['--db', '--profile', '--data-dir'].some(name => args.includes(name))) throw Error('--db, --profile and --data-dir go with --store')
if (store) process.env.VITE_CAS_STORE_KEY = await storeKey(option('--data-dir') ?? '../temp/cas', option('--db') ?? 'capsuleer-dev')
if (store && faults) throw Error('--faults runs on an image file, not the store-backed shell')
const images = args.filter((arg, i) => arg !== '--faults' && !valued.includes(arg) && !valued.includes(args[i - 1]))
if (!images.length && !store) images.push('demo-image.json')
const catalogue = JSON.parse(await readFile('../capsuleer-schemas/catalogue/settings.json', 'utf8')).settings
const defaults = Object.fromEntries(catalogue.map(s => [s.id, s.default]))
const core = JSON.parse(await readFile('../capsuleer-schemas/catalogue/core.json', 'utf8'))
// The placement targets that name a dialog, which the app keeps at their home (DIALOG_TARGETS in src/image.ts).
const dialogTargets = [...(/DIALOG_TARGETS = \[([^\]]*)\]/.exec(await readFile('src/image.ts', 'utf8'))?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1])
if (!dialogTargets.length) throw Error('src/image.ts: DIALOG_TARGETS not found')
// Tickets 2497 and 2539: the words each capsule may draw, by capsule id. Its own strings (its declaration, values and
// stored values, *_key names excepted), the text-table words its own *_key names and its type's label resolve to, the
// units and choices of the settings it carries, and its renderer's shared words: a setting field draws its bound
// setting's label, unit and choices and the cas.setting.* words every field uses. A table word with a {placeholder}
// matches any filling. Visible text inside a capsule that has a letter and is none of its words is unkeyed text, so a
// word only another capsule owns (or a table word no part of this capsule reaches) fails the check.
const definitions = new Map(catalogue.map(setting => [setting.id, setting]))
// Issue #659: a setting field drawn as a toolbar (the editing bar) draws the cas.editing.* words, and a requests capsule
// its cas.requests.* words (src/setting-field.tsx SettingBar, src/requests.tsx).
// Issue 1020: a Platform limits row (src/setting-field.tsx LimitRow) draws the cas.limit.* words: its evidence chip, units,
// range and the words of its open edit.
const shared = { setting_field: ['cas.setting.', 'cas.editing.', 'cas.limit.'], requests: ['cas.requests.'],
  // Issue #659: a hidden row's Restore and its refusal reason (src/app-map.tsx Restore, src/shown.ts shownReason).
  app_map: ['cas.map.', 'action.restore.label', 'cas.setting.no_store', 'cas.layout.locked', 'cas.setting.protected', 'cas.setting.not_removable'], history: ['cas.history.', 'cas.setting.no_store'],
  command: ['cas.command.', 'cas.setting.no_store'], control: ['cas.control.'], input: ['cas.input.'],
  // Issue 596: the content renderers' own words (a table's pager, a chart's months and label, a bool's Yes and No).
  text: ['cas.content.'], table: ['cas.table.', 'cas.content.'], chart: ['cas.chart.', 'cas.content.'],
  // Goal 28f: the launcher's own words (Open now, and what it says with no apps to list).
  launcher: ['cas.launcher.'],
  // Issue 1020: the Platform limits section's whole panel draws its evidence tally, each cas.limit.tally.* word with its
  // count in a [data-filled] <b> (src/renderers.tsx FrameRenderer).
  frame: ['cas.limit.tally.'] }
// Ticket 2618: while Ctrl+Alt is held over the wheel, the app root's caption names the layout it previews, or why it
// can't switch (src/layouts.tsx heldSwitch), so the root may draw those table words too.
const caption = { app: ['cas.layouts.switching', 'cas.layouts.own', 'cas.layouts.none', 'cas.layout.locked'] }
const FILLED = '￼'
const drawable = image => {
  const tables = Object.values(image.text ?? {})
  const tableWords = key => tables.flatMap(table => typeof table?.[key]?.text === 'string' ? [table[key].text] : [])
  const definition = id => definitions.get(id) ?? image.settings?.[id]?.definition
  const out = {}
  for (const [id, capsule] of Object.entries(image.capsules)) {
    // Issue 588: a text body (src/text-body.tsx) draws each blank-line paragraph of a word on its own, each {placeholder}
    // filled into its own [data-filled] element, so every paragraph of a word with a placeholder or more than one
    // paragraph is also kept as a unit, its placeholders standing as FILLED, to match a drawn paragraph read the same way.
    const found = new Set(), units = new Set(), squash = text => text.replace(/\s+/g, ' ').trim()
    const add = text => {
      if (typeof text !== 'string') return
      found.add(squash(text))
      if (/\{[^{}]+\}|\n\s*\n/.test(text)) for (const paragraph of text.split(/\n\s*\n/)) units.add(squash(paragraph.replace(/\{[^{}]+\}/g, FILLED)))
    }
    const settingWords = setting => {
      const value = definition(setting)
      if (!value) return
      add(value.value_type?.unit); for (const choice of value.value_type?.values ?? []) add(String(choice))
      for (const word of tableWords(value.label_key)) add(word)
    }
    const walk = (value, name = '') => {
      if (typeof value === 'string') { if (name.endsWith('_key')) tableWords(value).forEach(add); else add(value) }
      else if (Array.isArray(value)) for (const item of value) walk(item)
      // A *_keys map (a chart's or table's label_keys) holds a text key under each name, as a *_key name does.
      else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) walk(item, name.endsWith('_keys') ? '_key' : key)
    }
    walk(capsule)
    for (const word of tableWords(core.types.find(type => type.id === capsule.declaration?.type?.id)?.label_key)) add(word)
    for (const setting of Object.keys(capsule.settings ?? {})) settingWords(setting)
    const bound = capsule.renderer === 'setting_field' && /^[^/]+\/([^/]+)$/.exec(capsule.family?.binding?.key ?? '')?.[1]
    if (bound) settingWords(bound)
    // Issue 596: the frame draws any capsule's loading or stale mark in the table's cas.state.* words (src/renderers.tsx
    // Surface), and the empty state only for a data renderer's (src/capsule-state.ts isEmpty).
    const states = ['cas.state.loading', 'cas.state.stale', ...['table', 'chart', 'menu', 'logic_graph'].includes(capsule.renderer) ? ['cas.state.empty'] : []]
    for (const key of states) tableWords(key).forEach(add)
    for (const prefix of shared[capsule.renderer] ?? [])
      for (const table of tables) for (const [key, entry] of Object.entries(table ?? {})) if (key.startsWith(prefix)) add(entry?.text)
    for (const key of caption[capsule.renderer] ?? []) tableWords(key).forEach(add)
    // Ticket 2682: its status line is its own status output's value (src/status-line.ts), so it may draw the strings
    // of the logic wired into that port. Goal 15d: the values that logic passes on can come from further back (a select
    // passes on a format's words), so the steps feeding it give their words too, but not their op names or value types,
    // and not a select's when, which only chooses.
    const wires = capsule.declaration?.wires ?? [], feeding = new Set()
    const feed = (to, port) => {
      for (const wire of wires) {
        const from = wire?.from?.capsule
        if (wire?.to?.capsule !== to || (port ? wire.to.port !== port : wire.to.port === 'when') || typeof from !== 'string' || feeding.has(from)) continue
        feeding.add(from)
        const op = image.capsules[from]?.declaration?.logic?.op
        if (port) walk(image.capsules[from]?.declaration?.logic)
        else if (op && typeof op === 'object') for (const [key, value] of Object.entries(op)) if (key !== 'name' && key !== 'value_type') walk(value, key)
        feed(from)
      }
    }
    feed(id, 'status')
    // Ticket 2707: an app map draws every capsule in the image, each by its title (its id when it has none) and its id.
    if (capsule.renderer === 'app_map') for (const [other, each] of Object.entries(image.capsules)) {
      add(other); tableWords(each.text?.title_key).forEach(add)
    }
    // Goal 28f: a launcher (src/launcher.tsx) draws each app the store holds by its title (its id when it has none) and
    // its purpose, words of that app's own text keys. Issue #659: a tile also names the app's pages, each by its title
    // or the title of the tab that opens it.
    if (capsule.renderer === 'launcher') for (const [other, each] of Object.entries(image.capsules)) {
      if (each.renderer === 'page' || each.renderer === 'tab') { tableWords(each.text?.title_key).forEach(add); continue }
      if (each.renderer !== 'app' || each.home) continue
      add(other); tableWords(each.text?.title_key).forEach(add); tableWords(each.text?.purpose_key).forEach(add)
    }
    const words = [...found].filter(Boolean)
    out[id] = { words, templates: words.filter(word => /\{[^{}]+\}/.test(word)), units: [...units] }
  }
  return out
}
const declaredZero = image => Object.keys(image.capsules).filter(id => {
  const entry = image.capsules[id].settings?.['appearance.opacity']
  if (entry?.policy === 'off') return false
  let value = defaults['appearance.opacity']
  for (const layer of ['catalogue_default', 'type_default', 'own', 'shared', 'personal', 'global_override'])
    if (Object.hasOwn(entry?.layers?.[layer] ?? {}, 'value')) value = entry.layers[layer].value
  return value === 0
})
// Issue 660: the build, Vite and Chrome's profile go in a run folder that is removed when the check ends or is
// interrupted; starting it also clears the folders of runs that were killed (temp-runs.mjs).
const temp = await startRun('screen-check', { signals: true }), outDir = join(temp.folder, 'dist')
let server, browser
temp.defer(() => server && new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve())))
temp.defer(() => browser?.close())
try {
  await build({ configFile: 'vite.config.ts', configLoader: 'runner', build: { outDir, emptyOutDir: true,
    rollupOptions: { input: { main: 'index.html', harness: 'screen-harness.html' } } },
    // The timing fixture's fake store (src/fixtures/store.ts) wraps its fetch in vitest's vi.fn; in the page it is the plain
    // function. Only the fixture imports vitest, so the app's own entry is unchanged.
    plugins: [{ name: 'screen-harness-vi', enforce: 'pre', resolveId: id => id === 'vitest' ? '\0screen-harness-vi' : null,
      load: id => id === '\0screen-harness-vi' ? 'export const vi = { fn: f => f }' : null }] })
  server = await preview({ configFile: 'vite.config.ts', configLoader: 'runner', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  // The run's signal handlers close the browser before removing its profile, so Playwright's own (which exit at once) are off.
  browser = await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, ...(process.platform === 'win32' || process.env.CAPSULEER_CHROME === '1' ? { channel: 'chrome' } : {}) })
  // Goal 27c: with --store every page refuses the calls that write (store writes go only through Convex's HTTP mutation
  // route; the WebSocket only subscribes), so the check saves nothing to the store, and a refused write's 530 is the
  // check's own and isn't counted as a console error.
  const isWrite = url => Boolean(store) && url === `${store.origin}/api/mutation`
  // Each store-backed page proves it refuses writes: a malformed write call must get the check's own 530 (were the
  // refusal missing, the store would refuse the malformed call itself, so the probe writes nothing either way).
  async function refusesWrites(page) {
    const status = await page.evaluate(async url => (await fetch(url, { method: 'POST', body: '"screen-check probe"' })).status,
      `${store.origin}/api/mutation`)
    if (status !== 530) throw Error(`store-backed shell: a write call wasn't refused by the check (status ${status})`)
  }
  async function open(width, height) {
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('console', message => { if (message.type() === 'error' && !isWrite(message.location()?.url ?? '')) errors.push(message.text()) })
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (isWrite(url)) return route.fulfill({ status: 530, contentType: 'text/plain', body: 'The screen check saves nothing.' })
      return [origin, store?.origin].some(allowed => allowed && url.startsWith(`${allowed}/`)) ? route.continue() : route.abort()
    })
    return { page, errors }
  }
  // Faults are independent DOM mutations. Undo each one before the next, rather than reloading and rebuilding the
  // whole app (and its 2.8 MB image) for every fault on a loaded runner.
  async function clean(page) {
    await page.evaluate(() => {
      for (const restore of window.__screenCleanup ?? []) restore()
      window.__screenCleanup = []
    })
  }
  async function inspect(page, image, width, errors, selectedPage) {
    const problem = await page.evaluate(async ({ width, selectedPage, zeroOpacity, FILLED }) => {
      // Transfer JSON as an HTTP body, avoiding Playwright's recursive argument encoding of the full image per check.
      const { image, defaults, core, drawable, dialogTargets } = await (await fetch('/__screen_expected__.json')).json()
      // Anchored top-layer surfaces take the browser's next scroll snapshot, just as sticky/composited content does.
      const paintedFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const setting = (capsule, id) => {
        const entry = capsule.settings?.[id]
        if (entry?.policy === 'off') return undefined
        let value = defaults[id]
        for (const layer of ['catalogue_default', 'type_default', 'own', 'shared', 'personal', 'global_override']) if (Object.hasOwn(entry?.layers?.[layer] ?? {}, 'value')) value = entry.layers[layer].value
        return value
      }
      const placement = capsule => {
        const target = setting(capsule, 'placement.target')
        let parent = capsule.home?.capsule, host = capsule.home?.host
        if (target !== 'home' && target !== 'float' && target !== undefined && !dialogTargets.includes(target)) {
          if (typeof target !== 'string' || !/^[^/]+\/[^/]+$/.test(target)) throw Error('invalid placement target')
          ;[parent, host] = target.split('/')
        }
        return parent && host ? { parent, host, order: Number(setting(capsule, 'placement.order') ?? 0) } : undefined
      }
      const hostsFor = capsule => {
        const type = core.types.find(type => type.id === capsule.declaration.type.id)
        if (type) return (type.hosts ?? []).map(host => host.name)
        return ({ app: ['contents'], page: ['main'], bar: ['body'], frame: ['children'], group: ['members'], dock: ['tabs'], table: ['toolbar', 'filters'], chart: ['toolbar'], logic_graph: ['nodes', 'steps'] })[capsule.renderer] ?? []
      }
      const capsules = image.capsules, roots = Object.keys(capsules).filter(id => capsules[id].renderer === 'app' && !capsules[id].home).sort()
      const root = roots[0], children = new Map()
      if (!root) return 'no root app'
      for (const [id, capsule] of Object.entries(capsules)) {
        if (setting(capsule, 'placement.shown') === false) continue
        // An app's logic host holds its scripts, programs, variables and machines, which it never draws (heldLogic, src/App.tsx).
        if (capsule.home?.host === 'logic' && capsules[capsule.home.capsule]?.renderer === 'app') continue
        const where = placement(capsule)
        if (!where) continue
        if (!capsules[where.parent] || !hostsFor(capsules[where.parent]).includes(where.host)) return `${id}: invalid placement`
        const key = `${where.parent}/${where.host}`, list = children.get(key) ?? []
        list.push({ id, order: where.order }); children.set(key, list)
      }
      // Issue #659: a shell (a shell capsule with no home, of the root app's owner) frames the app, as src/App.tsx scene()
      // draws it: its contents join the app's contents, and a capsule another app put in one of its hosts isn't drawn.
      const ownerOf = id => capsules[id]?.declaration?.owner
      const shells = Object.keys(capsules).filter(id => capsules[id].renderer === 'shell' && !capsules[id].home &&
        ownerOf(id)?.kind === ownerOf(root)?.kind && ownerOf(id)?.id === ownerOf(root)?.id).sort()
      if (shells.length) {
        const top = id => { const seen = new Set(); let at = id
          while (!seen.has(at) && capsules[at]?.home) { seen.add(at); at = capsules[at].home.capsule }
          return at }
        const inShell = id => shells.includes(top(id))
        for (const [key, items] of children) if (inShell(key.split('/')[0]))
          children.set(key, items.filter(item => inShell(item.id) || top(item.id) === root))
        for (const shell of shells) {
          children.set(`${root}/contents`, [...children.get(`${root}/contents`) ?? [], ...children.get(`${shell}/contents`) ?? []])
          children.delete(`${shell}/contents`)
        }
      }
      // Bars follow the renderer's first-draw rules (src/frame.tsx): shown always is open; slide and hover start
      // closed, to a rail (children compact), a strip (nothing inside) or nothing. A setting the type turns off takes the catalogue default, as there.
      const barForm = capsule => {
        if ((setting(capsule, 'behaviour.show') ?? 'always') === 'always') return 'full'
        const closed = setting(capsule, 'behaviour.closed') ?? 'rail'
        return closed === 'hidden' ? undefined : closed
      }
      const expected = new Set()
      function visit(id, form = 'full') {
        if (expected.has(id)) throw Error(`${id}: repeated placement or cycle`)
        expected.add(id)
        // Where the frame draws a capsule in full, its placement.display is its form (src/forms.tsx); only full, rail,
        // plain and toolbar draw children.
        if (!['full', 'rail', 'plain', 'toolbar'].includes(form === 'full' ? setting(capsules[id], 'placement.display') ?? 'full' : form)) return
        for (const [key, items] of children) if (key.startsWith(`${id}/`)) {
          items.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id, 'en'))
          const pages = items.filter(item => capsules[item.id].renderer === 'page')
          const selected = id === root && selectedPage ? selectedPage : pages[0]?.id
          const visible = capsules[id].renderer === 'app' ? items.filter(item => capsules[item.id].renderer !== 'page' || item.id === selected) : items
          visible.forEach((item, index) => {
            const child = capsules[item.id]
            const shape = form === 'rail' ? 'compact' : child.renderer === 'bar' ? barForm(child) :
              capsules[id].renderer === 'dock' && index !== 0 ? 'compact' : 'full'
            if (shape) visit(item.id, shape)
          })
        }
      }
      if (setting(capsules[root], 'placement.shown') !== false) visit(root)
      const drawn = [...document.querySelectorAll('[data-capsule-id]')]
      const clippedAway = (element, bounds = element.getBoundingClientRect()) => {
        let rect = bounds
        let left = rect.left, right = rect.right, top = rect.top, bottom = rect.bottom
        for (let current = element; current; current = current.parentElement) {
          const style = getComputedStyle(current)
          // Only this capsule's declared zero excuses its CSS transparency. Still check every ancestor, so a
          // transparent host or an undeclared transparent descendant cannot hide behind a declared zero.
          if (style.display === 'none' || style.visibility !== 'visible' ||
              (Number(style.opacity) === 0 && !zeroOpacity.includes(current.dataset.capsuleId) &&
                !zeroOpacity.includes(current.dataset.stackZeroFor))) return true
          rect = current.getBoundingClientRect()
          const inset = /^inset\(([^)]*)\)$/.exec(style.clipPath)
          if (inset) {
            const parts = inset[1].split(/\s+round\s+/)[0].trim().split(/\s+/)
            const sides = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]] :
              parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]] :
              parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts
            const px = (value, size) => value.endsWith('%') ? parseFloat(value) * size / 100 : parseFloat(value)
            top = Math.max(top, rect.top + px(sides[0], rect.height))
            right = Math.min(right, rect.right - px(sides[1], rect.width))
            bottom = Math.min(bottom, rect.bottom - px(sides[2], rect.height))
            left = Math.max(left, rect.left + px(sides[3], rect.width))
          }
          const legacy = /^rect\(([^)]+)\)$/.exec(style.clip)
          if (legacy) {
            const sides = legacy[1].split(/[,\s]+/)
            const px = (value, fallback) => value === 'auto' ? fallback : parseFloat(value)
            top = Math.max(top, rect.top + px(sides[0], 0))
            right = Math.min(right, rect.left + px(sides[1], rect.width))
            bottom = Math.min(bottom, rect.top + px(sides[2], rect.height))
            left = Math.max(left, rect.left + px(sides[3], 0))
          }
          if (right <= left || bottom <= top) return true
          if (current.id === 'root') break
        }
        return false
      }
      // A transparent frame is drawn only if something inside it paints. Inspect actual text and painted
      // descendants, rather than its padded centre: content can lie elsewhere in a large, transparent box.
      const colourVisible = value => value !== 'transparent' && !/rgba\([^)]*,\s*0\s*\)$/.test(value)
      const paintedContent = async element => {
        const exposed = async (owner, rect) => {
          if (!rect.width || !rect.height || clippedAway(owner, rect)) return false
          // A declared zero on a descendant makes that descendant valid, but supplies no visible content
          // for its frameless parent. Only a zero on the parent or its ancestors excuses the whole surface.
          for (let current = owner; current; current = current.parentElement)
            if (Number(getComputedStyle(current).opacity) === 0) return false
          const floating = !!owner.closest('[data-floating="true"]'), placed = owner.getBoundingClientRect()
          if (!floating) scrollTo({ left: scrollX, top: scrollY + rect.top + rect.height / 2 - innerHeight / 2, behavior: 'instant' })
          await paintedFrame()
          // rect was measured before scrolling; follow the owner's own move, which is none for a bar that stays in view
          // while a long page scrolls (sticky left and right bars).
          const moved = owner.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.left + rect.width / 2 + (moved.left - placed.left), rect.top + rect.height / 2 + (moved.top - placed.top))
          return !!hit && (hit === owner || owner.contains(hit))
        }
        const svgPaint = async (owner, style) => {
          if (!(owner instanceof SVGGeometryElement)) return false
          const colour = value => value.toLowerCase() === 'currentcolor' ? style.color : value
          const fill = style.fill !== 'none' && colourVisible(colour(style.fill)) && Number(style.fillOpacity) > 0
          const stroke = style.stroke !== 'none' && colourVisible(colour(style.stroke)) &&
            Number(style.strokeOpacity) > 0 && parseFloat(style.strokeWidth) > 0
          if (!fill && !stroke) return false
          const bounds = owner.getBBox(), length = owner.getTotalLength()
          if ((!bounds.width && !bounds.height) || !length) return false
          const points = [new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
            ...[0, length / 4, length / 2, length * 3 / 4].map(distance => owner.getPointAtLength(distance))]
          for (const point of points) {
            if (!(fill && owner.isPointInFill(point)) && !(stroke && owner.isPointInStroke(point))) continue
            const matrix = owner.getScreenCTM()
            if (!matrix) continue
            const { x, y } = point.matrixTransform(matrix)
            if (await exposed(owner, { left: x - 0.5, right: x + 0.5, top: y - 0.5, bottom: y + 0.5, width: 1, height: 1 })) return true
          }
          return false
        }
        for (const owner of [element, ...element.querySelectorAll('*')]) {
          // A floating subtree paints independently and cannot supply its logical home's missing content.
          if (owner.closest('[data-floating="true"]') !== element.closest('[data-floating="true"]')) continue
          if (['STYLE', 'SCRIPT'].includes(owner.tagName)) continue
          const style = getComputedStyle(owner)
          const border = ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat(style[`border${side}Width`]) > 0 &&
            !['none', 'hidden'].includes(style[`border${side}Style`]) && colourVisible(style[`border${side}Color`]))
          if (colourVisible(style.backgroundColor) || style.backgroundImage !== 'none' || border || style.boxShadow !== 'none' ||
              ['IMG', 'CANVAS', 'VIDEO'].includes(owner.tagName.toUpperCase())) {
            if (await exposed(owner, owner.getBoundingClientRect())) return true
          }
          if (owner instanceof SVGElement && await svgPaint(owner, style)) return true
          if (!colourVisible(style.color) || parseFloat(style.fontSize) === 0) continue
          for (const node of owner.childNodes) {
            if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue
            const range = document.createRange(); range.selectNodeContents(node)
            for (let line = 0; line < range.getClientRects().length; line++) {
              if (await exposed(owner, range.getClientRects()[line])) return true
            }
          }
        }
        return false
      }
      for (const id of expected) {
        const matches = drawn.filter(element => element.getAttribute('data-capsule-id') === id)
        if (matches.length !== 1) return `${id}: expected once, found ${matches.length}`
        // Issue #659: a setting field drawn as a toolbar is a bar fixed at the foot of the screen while its setting is on and
        // draws nothing while it is off (src/setting-field.tsx); its own box takes no room, so its bar is what must show.
        const overlay = capsules[id].renderer === 'setting_field' && setting(capsules[id], 'placement.display') === 'toolbar'
        const bar = overlay && [...matches[0].children].find(child => !child.hidden && getComputedStyle(child).display !== 'none')
        if (overlay && !bar) continue
        const element = matches[0], box = overlay ? bar : element, rect = box.getBoundingClientRect()
        if (!rect.width || !rect.height || rect.right <= 0 || rect.left >= innerWidth ||
            rect.bottom + scrollY <= 0 || rect.top + scrollY >= document.documentElement.scrollHeight || clippedAway(box)) return `${id}: not visible`
        if (matches[0].getAttribute('data-renderer') !== capsules[id].renderer) return `${id}: wrong renderer`
        const declaredInvisible = [element]
        for (let parent = element.parentElement; parent; parent = parent.parentElement) declaredInvisible.push(parent)
        if (setting(capsules[id], 'appearance.frameless') === true &&
            !declaredInvisible.some(parent => zeroOpacity.includes(parent.dataset.capsuleId))) {
          if (!await paintedContent(element)) return `${id}: not visible (frameless content)`
          continue
        }
        if (!element.closest('[data-floating="true"]'))
          scrollTo({ left: scrollX, top: scrollY + rect.top + rect.height / 2 - innerHeight / 2, behavior: 'instant' })
        await paintedFrame()
        const visibleRect = element.getBoundingClientRect()
        const hit = document.elementFromPoint(visibleRect.left + visibleRect.width / 2, visibleRect.top + visibleRect.height / 2)
        if (!hit || (hit !== element && !element.contains(hit))) {
          // A declared higher layer can legitimately cover the centre of a lower capsule. Require an exposed
          // portion instead; an undeclared overlay or a completely covered capsule still fails.
          const priority = capsule => {
            const floating = setting(capsule,'placement.target') === 'float' ||
              drawn.find(e => e.dataset.capsuleId === capsule.declaration.id)?.dataset.floating === 'true'
            return floating ? 1000 + Number(setting(capsule,'layout.on_top') === true) * 1000000 +
              Number(setting(capsule,'placement.float_layer') ?? 5) * 10000 + Number(setting(capsule,'layout.layer') ?? 1) * 100 :
              Number(setting(capsule,'layout.layer') ?? 1) + Number(setting(capsule,'layout.on_top') === true) * 100
          }
          let above = false
          for (let cover = hit?.closest('[data-capsule-id]'); cover; cover = cover.parentElement?.closest('[data-capsule-id]')) {
            const coverId = cover.getAttribute('data-capsule-id')
            if (cover.contains(element) || !capsules[coverId]) continue
            if (priority(capsules[coverId]) > priority(capsules[id]) || (priority(capsules[coverId]) === priority(capsules[id]) &&
                !!(element.compareDocumentPosition(cover) & Node.DOCUMENT_POSITION_FOLLOWING))) { above = true; break }
          }
          const left = Math.max(0,visibleRect.left) + 1, right = Math.min(innerWidth,visibleRect.right) - 1
          const top = Math.max(0,visibleRect.top) + 1, bottom = Math.min(innerHeight,visibleRect.bottom) - 1
          const style = getComputedStyle(element)
          const radii = ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight'].map(corner => {
            const values = style[`border${corner}Radius`].split(/\s+/)
            const pixels = (value, size) => parseFloat(value) * (value.endsWith('%') ? size / 100 : 1)
            return [pixels(values[0], visibleRect.width), pixels(values[1] ?? values[0], visibleRect.height)]
          })
          // CSS scales overlapping corner radii together. Resolve percentages on each axis before applying it.
          const scale = Math.min(1, visibleRect.width / (radii[0][0] + radii[1][0]),
            visibleRect.width / (radii[2][0] + radii[3][0]), visibleRect.height / (radii[0][1] + radii[2][1]),
            visibleRect.height / (radii[1][1] + radii[3][1]))
          const corners = [[left,top],[right,top],[left,bottom],[right,bottom]]
          const inset = radii.map(([rx,ry], corner) => [
            corner % 2 ? Math.min(right,visibleRect.right - rx * scale - 1) : Math.max(left,visibleRect.left + rx * scale + 1),
            corner < 2 ? Math.max(top,visibleRect.top + ry * scale + 1) : Math.min(bottom,visibleRect.bottom - ry * scale - 1),
          ])
          const exposed = above && right > left && bottom > top && [...corners,...inset].some(([x,y]) => {
            const hit = document.elementFromPoint(x,y)
            return hit && element.contains(hit) && !clippedAway(element,{left:x,right:x+1,top:y,bottom:y+1,width:1,height:1})
          })
          if (!exposed) return `${id}: not visible at its centre`
        }
      }
      scrollTo(0, 0)
      await paintedFrame()
      for (const element of drawn) if (!expected.has(element.getAttribute('data-capsule-id'))) return `${element.getAttribute('data-capsule-id')}: unexpected capsule`
      const nonempty = rect => rect.width > 0 && rect.height > 0
      // The setting fields' live regions (setting-field.tsx SettingAnnouncer) are read by screen readers only: drawn
      // beside the capsules, clipped to nothing, so a redraw never re-inserts what they've said. The exemption holds
      // only for a region that is one text holder, no bigger than 1x1 px and clipping what overflows it.
      for (const element of document.querySelectorAll('[data-setting-announce]')) {
        const box = element.getBoundingClientRect()
        if (element.firstElementChild || box.width > 1 || box.height > 1 || getComputedStyle(element).overflow !== 'hidden')
          return `${element.tagName}: visible announce region`
      }
      const spoken = element => element.closest('[data-setting-announce]')
      for (const element of document.querySelectorAll('body *')) {
        if (element === document.getElementById('root') || element.tagName === 'SCRIPT' || spoken(element)) continue
        const style = getComputedStyle(element)
        if (style.display === 'none' || style.visibility !== 'visible' || element.closest('[data-capsule-id]')) continue
        const range = document.createRange()
        range.selectNodeContents(element)
        if (nonempty(element.getBoundingClientRect()) || [...range.getClientRects()].some(nonempty)) return `${element.tagName}: visible element outside a capsule`
      }
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        if (!node.textContent.trim() || !parent || parent.closest('[data-capsule-id], [data-setting-announce], script, style')) continue
        const style = getComputedStyle(parent)
        if (style.display === 'none' || style.visibility !== 'visible') continue
        const range = document.createRange()
        range.selectNodeContents(node)
        if ([...range.getClientRects()].some(nonempty)) return `${parent.tagName}: visible text outside a capsule`
      }
      if (document.querySelector('[role="alert"]')) return `${document.querySelector('[role="alert"]').closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? 'app'}: renderer error`
      // Tickets 2497 and 2539: visible text inside a capsule is one of that capsule's own words or a number (no letters).
      const allowed = new Map()
      const wordsOf = id => {
        if (!allowed.has(id)) {
          const own = drawable[id] ?? { words: [], templates: [], units: [] }
          allowed.set(id, { words: new Set(own.words), units: new Set(own.units), templates: own.templates.map(word => new RegExp(`^${word.split(/\{[^{}]+\}/)
            .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`)) })
        }
        return allowed.get(id)
      }
      const keyed = (text, id) => {
        if (!/\p{L}/u.test(text)) return true
        const { words, units, templates } = wordsOf(id)
        return words.has(text) || units.has(text) || templates.some(template => template.test(text))
      }
      // Issue 596: text inside a [data-filled] element is a value the renderer drew from its bound data (a filled
      // placeholder, a table cell, a chart's tick), not a word, so it is not checked against the capsule's words; a word
      // of the table the renderer adds to a value (a month, Yes or No, a tick's k) is marked [data-word] and is checked.
      const data = parent => parent.closest('[data-filled], [data-word], [data-capsule-id]')?.hasAttribute('data-filled')
      // Issue 588: an element holding [data-filled] values beside its own text is read whole, each value as FILLED, and
      // must be one of its capsule's units exactly, so a literal beside or between the values that its word lacks fails.
      const filledUnit = unit => {
        if (!unit.querySelector(':scope > [data-filled]')) return null
        const marked = [...unit.childNodes].map(child =>
          child.nodeType === Node.ELEMENT_NODE && child.hasAttribute('data-filled') ? FILLED : child.textContent).join('')
        return { marked: marked.replace(/\s+/g, ' ').trim(), text: unit.textContent.replace(/\s+/g, ' ').trim() }
      }
      const inside = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = inside.nextNode(); node; node = inside.nextNode()) {
        const parent = node.parentElement
        let text = node.textContent.replace(/\s+/g, ' ').trim()
        const owner = parent?.closest('[data-capsule-id]')
        if (!text || !owner || parent.closest('script, style') || data(parent)) continue
        const unit = filledUnit(parent), id = owner.getAttribute('data-capsule-id')
        if (unit ? wordsOf(id).units.has(unit.marked) : keyed(text, id)) continue
        if (unit) text = unit.text
        // Goal 28b: a chip shows its variable's value, which is data a person or a script set, not a word of the table.
        if (parent.closest('[data-renderer="control"] [data-value]')) continue
        const style = getComputedStyle(parent)
        if (style.display === 'none' || style.visibility !== 'visible') continue
        const range = document.createRange()
        range.selectNodeContents(node)
        if ([...range.getClientRects()].some(nonempty)) return `${owner.getAttribute('data-capsule-id')}: unkeyed text inside a capsule: "${text}"`
      }
      if (typeof window.capsuleBoxes !== 'function') return 'capsuleBoxes unavailable'
      const boxes = window.capsuleBoxes()
      if (boxes.length !== drawn.length) return `capsuleBoxes count ${boxes.length}, expected ${drawn.length}`
      for (const element of drawn) {
        const id = element.getAttribute('data-capsule-id'), matching = boxes.filter(box => box.id === id), rect = element.getBoundingClientRect()
        if (matching.length !== 1) return `${id}: missing or duplicate box`
        const b = matching[0].box
        if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || Math.abs(b.x - rect.left - scrollX) > 0.1 || Math.abs(b.y - rect.top - scrollY) > 0.1 || Math.abs(b.width - rect.width) > 0.1 || Math.abs(b.height - rect.height) > 0.1) return `${id}: incorrect geometry`
      }
      return null
    }, { width, selectedPage, zeroOpacity: declaredZero(image), FILLED })
    if (errors.length) throw Error(`${width}px: console error: ${errors[0]}`)
    if (problem) throw Error(`${width}px${selectedPage ? ` page ${selectedPage}` : ''}: ${problem}`)
  }
  async function walk(page, width, reverse = false, image) {
    const order = [], required = new Set(), insideDisclosure = new Set()
    const capsuleIds = Object.keys(image.capsules)
    for (let i = 0; i < 200; i++) {
      await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab')
      const state = await page.evaluate(({ capsuleIds, zeroOpacity }) => {
        const element = document.activeElement, style = getComputedStyle(element)
        // A focus stop is a capsule, a closed bar's edge zone, a capsule's fold control (src/fold.tsx), a floating
        // capsule's move grip (src/stacking.tsx), the header's About brand (src/about.tsx), or an app map's search field
        // or its tree, one stop at its current row, and that row's Zoom in (src/app-map.tsx, ticket 2763), the map's Layer
        // choice and its current row's Locate, a zoom's stubs and the node one arrived at (goal 23), or a command line's
        // field (src/command.tsx, ticket 2785).
        const identify = e => e.getAttribute('data-capsule-id') ?? (e.hasAttribute('data-zone-for') ? `zone:${e.getAttribute('data-zone-for')}` :
          e.classList.contains('fold-toggle') ? `fold:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.classList.contains('move-grip') ? `move:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-about-brand') ? `brand:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-search') ? `map-search:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-row') ? `map-tree:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.classList.contains('app-map-zoom') ? `map-zoom:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-layer') ? `map-layer:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-locate') ? `map-locate:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-stub-go') ? `map-stub:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-arrived') ? `map-arrived:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.hasAttribute('data-map-diagram-box') ? `map-diagram:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          // IMP-0012: the Map's Structure | Canvas switch (src/map-canvas.tsx).
          e.hasAttribute('data-map-mode') ? `map-mode:${e.getAttribute('data-map-mode')}:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          e.matches('[data-renderer="command"] input') ? `command:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          // Issue 1025: a Platform limits row's line, which opens its edit (src/setting-field.tsx LimitRow).
          e.matches('[data-renderer="setting_field"] button.limit-line') ? `limit:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}` :
          // Goal 28b: a control's button, switch or value field and its steps, or an input's field or choices. Issue 596:
          // a table's headings, rows and pager buttons (src/table.tsx). Goal 28f: a launcher's app tiles (src/launcher.tsx).
          // Goal 28g: a requests capsule's rail button, panel close and approve buttons (src/requests.tsx). Issue #659: the
          // editing bar's Undo and Done (a setting field drawn as a toolbar, src/setting-field.tsx SettingBar).
          e.matches(':is([data-renderer="control"], [data-renderer="input"], [data-renderer="table"], [data-renderer="launcher"], [data-renderer="requests"], [data-renderer="setting_field"][data-form="toolbar"]) [data-focus-stop]') ? `field:${e.closest('[data-capsule-id]')?.getAttribute('data-capsule-id')}:${
            [...e.closest('[data-capsule-id]').querySelectorAll('[data-focus-stop]')].indexOf(e)}` : null)
        const id = identify(element)
        const visible = e => {
          let r = e.getBoundingClientRect(), left = r.left, right = r.right, top = r.top, bottom = r.bottom
          if (!r.width || !r.height || right <= 0 || left >= innerWidth || bottom + scrollY <= 0 || top + scrollY >= document.documentElement.scrollHeight) return false
          for (let p = e; p; p = p.parentElement) {
            const s = getComputedStyle(p)
            if (s.display === 'none' || s.visibility !== 'visible' ||
                (Number(s.opacity) === 0 && !zeroOpacity.includes(p.dataset.capsuleId) &&
                  !zeroOpacity.includes(p.dataset.stackZeroFor))) return false
            r = p.getBoundingClientRect()
            const inset = /^inset\(([^)]*)\)$/.exec(s.clipPath)
            if (inset) {
              const parts = inset[1].split(/\s+round\s+/)[0].trim().split(/\s+/)
              const sides = parts.length === 1 ? [parts[0], parts[0], parts[0], parts[0]] : parts.length === 2 ? [parts[0], parts[1], parts[0], parts[1]] : parts.length === 3 ? [parts[0], parts[1], parts[2], parts[1]] : parts
              const px = (value, size) => value.endsWith('%') ? parseFloat(value) * size / 100 : parseFloat(value)
              top = Math.max(top, r.top + px(sides[0], r.height)); right = Math.min(right, r.right - px(sides[1], r.width))
              bottom = Math.min(bottom, r.bottom - px(sides[2], r.height)); left = Math.max(left, r.left + px(sides[3], r.width))
            }
            const legacy = /^rect\(([^)]+)\)$/.exec(s.clip)
            if (legacy) {
              const sides = legacy[1].split(/[,\s]+/), px = (value, fallback) => value === 'auto' ? fallback : parseFloat(value)
              top = Math.max(top, r.top + px(sides[0], 0)); right = Math.min(right, r.left + px(sides[1], r.width))
              bottom = Math.min(bottom, r.top + px(sides[2], r.height)); left = Math.max(left, r.left + px(sides[3], 0))
            }
            if (right <= left || bottom <= top) return false
            if (p.id === 'root') break
          }
          return true
        }
        // A disabled control takes no focus, so it is no stop (src/keys.ts focusStop): the editing bar's Undo without a store.
        const controls = [...document.querySelectorAll('[data-capsule-id], [data-focus-stop]')]
          .filter(e => (e.hasAttribute('data-focus-stop') || capsuleIds.includes(e.dataset.capsuleId)) && !e.matches(':disabled') && visible(e))
          .map(identify).filter(Boolean)
        const bar = element.parentElement?.closest('[data-renderer="bar"][data-show]:not([data-show="always"])')
        const colour = style.outlineColor, outline = style.outline, shadow = style.boxShadow
        const clone = element.cloneNode(false)
        element.after(clone)
        const unfocused = getComputedStyle(clone), plainOutline = unfocused.outline, plainShadow = unfocused.boxShadow
        clone.remove()
        return { id, landed: id ? null : `${element.tagName.toLowerCase()}${element.className ? '.' + String(element.className).trim().split(/\s+/).join('.') : ''} in ${element.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') ?? 'no capsule'}`, controls, disclosure: !!bar, indicator: (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none' && colour !== 'transparent' && !/rgba\([^)]*,\s*0\s*\)$/.test(colour) && outline !== plainOutline) || (shadow !== 'none' && shadow !== plainShadow) }
      }, { capsuleIds, zeroOpacity: declaredZero(image) })
      if (!state.id) throw Error(`${width}px: keyboard focus escaped the image (on ${state.landed})`)
      if (!state.indicator) throw Error(`${width}px: ${state.id} has no focus indicator`)
      if (i && state.id === order[0]) {
        if (i === 1) throw Error(`${width}px: keyboard focus trap at ${state.id}`)
        return { order, required, insideDisclosure }
      }
      if (order.includes(state.id)) throw Error(`${width}px: keyboard focus trap at ${state.id}`)
      order.push(state.id)
      state.controls.forEach(id => required.add(id))
      if (state.disclosure) insideDisclosure.add(state.id)
    }
    throw Error(`${width}px: keyboard focus did not return within 200 presses`)
  }
  function reachable(walked, width) {
    for (const id of walked.required) if (!walked.order.includes(id) && !(id.startsWith('zone:') && walked.order.includes(id.slice(5)))) throw Error(`${width}px: control ${id} is unreachable by keyboard`)
  }
  async function keyboard(page, image, width, label) {
    try {
      await page.evaluate(() => document.activeElement?.blur())
      const forward = await walk(page, width, false, image)
      reachable(forward, width)
      await page.evaluate(() => document.activeElement?.blur())
      const backward = await walk(page, width, true, image)
      const expectedReverse = forward.order.filter(id => !forward.insideDisclosure.has(id) || backward.order.includes(id)).reverse()
      const doubled = expectedReverse.concat(expectedReverse)
      if (backward.order.length !== expectedReverse.length || !doubled.some((_, i) => expectedReverse.every((id, j) => doubled[i + j] === backward.order[j])))
        throw Error(`${width}px: reverse keyboard order differs`)
      return forward
    } catch (error) { throw Error(`${label}: ${error.message}`) }
  }
  // Goal 27c: every distinct menu a capsule on the first page opens (Shift+F10, through keymaps.default), each of its
  // submenus, and every dialog one of their items opens, checked open at this width: it fits the viewport, nothing in
  // it is cut off or scrolls sideways, a dialog taller than the screen scrolls, focus is inside it, and Escape closes
  // it with focus back on the capsule that opened it. An item that opens no dialog may change what's drawn, so the page
  // is reloaded before the next one; a snapshot has no store, so nothing an item does is saved.
  async function overlayProblem(page, selector) {
    return page.evaluate(selector => {
      const root = document.documentElement, vw = root.clientWidth, vh = window.innerHeight
      if (root.scrollWidth > vw) return `horizontal overflow (${root.scrollWidth} > ${vw})`
      const boxes = [...document.querySelectorAll(selector)]
      if (!boxes.length) return `nothing open for ${selector}`
      const labelled = element => document.getElementById(element.getAttribute('aria-labelledby') ?? '')?.textContent?.trim()
      for (const box of boxes) {
        const r = box.getBoundingClientRect(), style = getComputedStyle(box)
        const name = box.getAttribute('aria-label') || labelled(box) || selector
        if (r.width < 1 || r.height < 1) return `${name} has no size`
        if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5)
          return `${name} doesn't fit the ${vw}x${vh} viewport (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`
        if (box.scrollWidth > box.clientWidth + 1) return `${name} scrolls sideways (${box.scrollWidth} > ${box.clientWidth})`
        if (box.scrollHeight > box.clientHeight + 1 && !['auto', 'scroll'].includes(style.overflowY))
          return `${name} is cut off: its content is taller than it and it doesn't scroll`
        for (const item of box.querySelectorAll('[role="menuitem"], button, a[href], input, select, textarea')) {
          if (item.closest('[hidden], [inert]') || getComputedStyle(item).display === 'none' || item.type === 'file') continue
          const words = (item.getAttribute('aria-label') || item.textContent || item.getAttribute('title') || '').trim()
            || (item.id && document.querySelector(`label[for="${CSS.escape(item.id)}"]`)?.textContent?.trim())
            || item.closest('label')?.textContent?.trim() || labelled(item)
          if (!words) return `${name}: a ${item.getAttribute('role') ?? item.tagName.toLowerCase()} has no name`
          const ir = item.getBoundingClientRect()
          if (ir.width && (ir.left < r.left - 0.5 || ir.right > r.right + 0.5)) return `${name}: ${words} is cut off at the side`
        }
        for (const label of box.querySelectorAll('.menu-label, h1, h2, h3, p, label, button')) {
          if (label.clientWidth && label.scrollWidth > label.clientWidth + 1 && getComputedStyle(label).overflowX !== 'visible')
            return `${name}: ${label.textContent.trim()} is cut off (${label.scrollWidth} > ${label.clientWidth})`
        }
      }
      if (!boxes.some(box => box.contains(document.activeElement))) return `focus is outside ${selector}`
      return ''
    }, selector)
  }
  async function overlays(page, image, width, errors, order, label) {
    const report = [], seen = new Set(), dialogs = new Set()
    const ready = async () => { await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function') }
    const levels = () => page.locator('.capsule-menu[role="menu"]')
    const fail = message => { throw Error(`${label}: ${width}px: ${message}`) }
    const openMenu = async id => {
      const capsule = page.locator(`[data-capsule-id="${id}"]`).first()
      if (!await capsule.count()) return false
      await capsule.focus()
      await page.keyboard.press('Shift+F10')
      return page.waitForSelector('.capsule-menu[role="menu"]', { timeout: 400 }).then(() => true, () => false)
    }
    const focusedIn = id => page.evaluate(id => document.activeElement?.closest('[data-capsule-id]')?.getAttribute('data-capsule-id') === id, id)
    for (const id of order.filter(id => image.capsules[id])) {
      if (!await openMenu(id)) continue
      const signature = await levels().first().evaluate(menu => `${menu.getAttribute('aria-label')}|${[...menu.querySelectorAll(':scope > [role="menuitem"]')].map(item => item.textContent.trim()).join('|')}`)
      if (seen.has(signature)) { await page.keyboard.press('Escape'); continue }
      seen.add(signature)
      const leaves = []
      const explore = async path => {
        const level = levels().nth(path.length)
        const problem = await overlayProblem(page, '.capsule-menu[role="menu"]')
        if (problem) fail(`menu of ${id}${path.length ? ` (submenu ${path.join('>')})` : ''}: ${problem}`)
        const items = await level.locator(':scope > [role="menuitem"]').evaluateAll(all => all.map(item => ({
          index: Number(item.dataset.index), submenu: item.getAttribute('aria-haspopup') === 'menu', disabled: item.getAttribute('aria-disabled') === 'true' })))
        for (const item of items) {
          if (item.index < 0 || item.disabled) continue
          if (!item.submenu) { leaves.push([...path, item.index]); continue }
          await level.locator(`:scope > [data-index="${item.index}"]`).focus()
          await page.keyboard.press('ArrowRight')
          if (await levels().count() !== path.length + 2) fail(`menu of ${id}: submenu ${[...path, item.index].join('>')} doesn't open`)
          await explore([...path, item.index])
          await page.keyboard.press('ArrowLeft')
        }
      }
      await explore([])
      // --faults: the first open menu is pushed off the screen, then one of its labels is squeezed, and each must be caught.
      if (faults && seen.size === 1) {
        for (const [fault, expected] of [['off-screen', "doesn't fit"], ['cut-off', 'is cut off']]) {
          await page.evaluate(fault => {
            const menu = document.querySelector('.capsule-menu[role="menu"]'), label = menu.querySelector('.menu-label')
            const element = fault === 'off-screen' ? menu : label, before = element.getAttribute('style')
            window.__screenCleanup = [() => before === null ? element.removeAttribute('style') : element.setAttribute('style', before)]
            if (fault === 'off-screen') element.style.setProperty('transform', 'translateX(-200vw)', 'important')
            else { element.style.setProperty('display', 'block'); element.style.setProperty('flex', '0 0 8px', 'important'); element.style.setProperty('width', '8px', 'important'); element.style.setProperty('overflow', 'hidden', 'important'); element.style.setProperty('white-space', 'nowrap', 'important') }
          }, fault)
          const caught = await overlayProblem(page, '.capsule-menu[role="menu"]')
          await clean(page)
          if (!caught.includes(expected)) fail(`menu of ${id}: failed to catch the ${fault} menu fault: ${caught || 'no problem found'}`)
          report.push(`${label}: ${width}px: caught ${fault} menu fault: ${caught}`)
        }
      }
      await page.keyboard.press('Escape')
      if (await levels().count()) fail(`menu of ${id}: Escape leaves it open`)
      if (!await focusedIn(id)) fail(`menu of ${id}: focus doesn't return to the capsule after Escape`)
      report.push(`${label}: ${width}px menu of ${id} passed (${leaves.length} items)`)
      for (const path of leaves) {
        await ready()
        if (!await openMenu(id)) fail(`menu of ${id} doesn't open again`)
        for (const [n, index] of path.entries()) {
          await levels().nth(n).locator(`:scope > [data-index="${index}"]`).focus()
          await page.keyboard.press(n < path.length - 1 ? 'ArrowRight' : 'Enter')
        }
        if (!await page.waitForSelector('dialog[open]', { timeout: 700 }).then(() => true, () => false)) continue
        // A capsule's Help and Settings dialogs carry the same title, so a dialog is named by its kind (class) and title.
        const name = await page.locator('dialog[open]').first().evaluate(box => `${box.className} ${box.getAttribute('aria-label')
          || document.getElementById(box.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() || ''}`.trim())
        if (dialogs.has(name)) continue
        dialogs.add(name)
        const problem = await overlayProblem(page, 'dialog[open]')
        if (problem) fail(`dialog ${name} (from ${id}'s menu): ${problem}`)
        await page.keyboard.press('Escape')
        if (await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 1000 }).then(() => false, () => true))
          fail(`dialog ${name}: Escape leaves it open`)
        // A dialog about the app itself gives focus back to the app's brand (data-about-brand, src/dialog.tsx), drawn in its header.
        if (!await focusedIn(id) && !await page.evaluate(id => { const active = document.activeElement
          return !!active?.hasAttribute('data-about-brand') && !!document.querySelector(`[data-capsule-id="${id}"]`)?.contains(active) }, id))
          fail(`dialog ${name}: focus doesn't return to ${id} after Escape`)
        report.push(`${label}: ${width}px dialog ${name} passed`)
      }
      await ready()
    }
    if (!seen.size) fail('no capsule on the first page opens a menu')
    if (errors.length) fail(`console error with menus and dialogs open: ${errors[0]}`)
    return report
  }
  // Goal 27c: the store-backed shell's menus and dialogs are checked live, since without a store the snapshot greys out
  // the items that open Settings, Rename, Hide and Save layout; open() refuses its writes.
  let storeFile, storePage
  async function live(width, height) {
    const { page, errors } = await open(width, height)
    await page.goto(storePage)
    await page.waitForFunction(() => typeof window.capsuleBoxes === 'function', null, { timeout: 60000 })
    await refusesWrites(page)
    return { page, errors }
  }
  if (store) {
    const { page, errors } = await open(1440, 900)
    const query = new URLSearchParams({ store: store.origin, db: option('--db') ?? 'capsuleer-dev', profile: option('--profile') })
    storePage = `${origin}/?${query}`
    const refused = []
    page.on('response', async response => { if (response.status() >= 400 && !isWrite(response.url())) refused.push(`${response.status()} ${response.url()}: ${(await response.text().catch(() => '')).slice(0, 200)}`) })
    await page.goto(storePage)
    try { await page.waitForFunction(() => typeof window.capsuleSnapshot === 'function', null, { timeout: 60000 }) }
    catch {
      const shown = (await page.locator('body').innerText().catch(() => '')).trim().replace(/\s+/g, ' ').slice(0, 300)
      throw Error(`store-backed shell: no snapshot from ${store.origin} within 60 s${refused.length ? `; HTTP ${refused[0]}` : errors.length ? `; console error: ${errors[0]}` : ''}${shown ? `; it shows: ${shown}` : ''}`)
    }
    await refusesWrites(page)
    const file = join(outDir, 'store-snapshot.json')
    await writeFile(file, JSON.stringify(await page.evaluate(() => window.capsuleSnapshot())))
    if (errors.length) throw Error(`store-backed shell: console error: ${errors[0]}`)
    await page.close()
    images.push(file)
    storeFile = file
  }
  for (const file of images) {
    // Goal 24f: a snapshot file ({image, values, profile}, as the store-backed app's window.capsuleSnapshot gives it) is
    // drawn as that app draws it, the image as the store emitted it with the profile's stored values fitted in; what each
    // capsule should show is read from the image the app drew (window.capsuleImage).
    const file_ = JSON.parse(await readFile(file, 'utf8'))
    const snapshot = file_ && typeof file_ === 'object' && !Object.hasOwn(file_, 'capsules') && Object.hasOwn(file_, 'image') ? file_ : undefined
    if (snapshot && !(Array.isArray(snapshot.values) && typeof snapshot.profile === 'string' && snapshot.profile))
      throw Error(`${file}: a snapshot is {image, values, profile}: the image, a list of stored values and their profile`)
    if (snapshot && faults) throw Error(`${file}: --faults runs on an image file, not a snapshot`)
    const given = snapshot ? snapshot.image : file_
    const expectedOf = image => JSON.stringify({ image, defaults, core, drawable: drawable(image), dialogTargets })
    // Each width owns its page/context, routes and fault mutations. Preserve width order for reports and failures.
    const reports = [[1440, 900]].map(async ([width, height]) => {
      const report = []
      const { page, errors } = await open(width, height)
      let image = given, expected = snapshot ? undefined : expectedOf(given), servedImage = given
      await page.route(`${origin}/__screen_image__.json`, route => route.fulfill({ json: servedImage }))
      await page.route(`${origin}/__screen_expected__.json`, route => route.fulfill({ contentType: 'application/json', body: expected }))
      if (snapshot) await page.route(`${origin}/__screen_values__.json`, route => route.fulfill({ json: snapshot.values }))
      const start = `${origin}/?image=/__screen_image__.json${snapshot ? `&values=/__screen_values__.json&profile=${encodeURIComponent(snapshot.profile)}` : ''}`
      await page.goto(start)
      await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      if (snapshot) {
        await page.waitForFunction(() => typeof window.capsuleImage === 'function')
        image = await page.evaluate(() => window.capsuleImage())
        expected = expectedOf(image)
      }
      await inspect(page, image, width, errors)
      report.push(`${file}: ${width}px passed`)
      const forward = await keyboard(page, image, width, `${file} initial page`)
      const roots = Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'app' && !capsule.home).map(([id]) => id).sort()
      const root = roots[0]
      const pages = Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'page' && capsule.home?.capsule === root).map(([id]) => id).sort()
      // Issue 596: a root with one page draws it from the start, checked above as the initial page, and has no other
      // page for a tab to open, so only a root with pages to choose between needs a tab to each.
      for (const id of pages.length > 1 ? pages : []) {
        await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
        const tabs = Object.entries(image.capsules).filter(([, capsule]) => capsule.renderer === 'tab' && capsule.family?.binding?.kind === 'record' && capsule.family.binding.key === id).map(([key]) => key)
        let reached = false
        for (let i = 0; i < 200; i++) {
          await page.keyboard.press('Tab')
          const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-capsule-id'))
          if (tabs.includes(focused)) { reached = true; await page.keyboard.press('Enter'); break }
        }
        if (!reached || !await page.locator(`[data-capsule-id="${id}"]`).count()) throw Error(`${width}px: page ${id} tab cannot be reached or activated`)
        await inspect(page, image, width, errors, id)
        await keyboard(page, image, width, `page ${id}`)
        report.push(`${file}: ${width}px page ${id} passed`)
        if (faults && id === 'cas.pages.settings') {
          const target = await page.locator(`[data-capsule-id="${id}"] [data-capsule-id]`).first().evaluate(element => { element.inert = true; return element.dataset.capsuleId })
          let reason = ''
          try { await keyboard(page, image, width, `page ${id}`) } catch (error) { reason = error.message }
          if (!reason.includes(`page ${id}: ${width}px: control ${target} is unreachable by keyboard`)) throw Error(`${width}px: page ${id}: failed to catch unreachable control ${target}: ${reason || 'no error'}`)
          report.push(`${width}px: page ${id}: caught unreachable control ${target}: ${reason}`)
        }
      }
      // The address keeps the page last opened (?page=), so the checks below go back to the first page by its start address.
      await page.goto(start); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      if (file === storeFile) {
        const shell = await live(width, height)
        report.push(...await overlays(shell.page, image, width, shell.errors, forward.order, `${file} (live store-backed shell)`))
        await shell.page.close()
      } else {
        report.push(...await overlays(page, image, width, errors, forward.order, file))
        // The last menu item activated may have changed the page; the fault checks below start from a fresh one.
        await page.goto(start); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
      }
      if (faults) {
        const floatBars = page.locator('[data-renderer="bar"][data-push="float"]')
        const floatBar = await floatBars.count() ? await floatBars.first().getAttribute('data-capsule-id') : null
        if (floatBar) {
          await page.locator(`[data-capsule-id="${floatBar}"]`).evaluate(element => {
            window.__screenCleanup = []
            const value = element.style.getPropertyValue('outline'), priority = element.style.getPropertyPriority('outline')
            element.style.setProperty('outline', 'none', 'important')
            window.__screenCleanup.push(() => element.style.setProperty('outline', value, priority))
          })
          let reason = ''
          try { await keyboard(page, image, width, `${file} floating bar`) } catch (error) { reason = error.message }
          if (!reason.includes(`${floatBar} has no focus indicator`)) throw Error(`${width}px: failed to catch floating-bar focus fault ${floatBar}: ${reason || 'no error'}`)
          report.push(`${width}px: caught floating-bar focus fault ${floatBar}: ${reason}`)
          await clean(page)
        }
        let dockTab = forward.order.find(id => image.capsules[id]?.home && image.capsules[image.capsules[id].home.capsule]?.renderer === 'dock')
        if (dockTab) {
          for (let i = 0; i < 200 && !await page.locator(`[data-capsule-id="${dockTab}"]`).count(); i++) await page.keyboard.press('Tab')
          await page.locator(`[data-capsule-id="${dockTab}"]`).evaluate(element => {
            window.__screenCleanup = []
            const inert = element.inert
            element.inert = true
            window.__screenCleanup.push(() => { element.inert = inert })
          })
          let reason = ''
          try { reachable(await walk(page, width, false, image), width) } catch (error) { reason = error.message }
          if (!reason.includes(`control ${dockTab} is unreachable by keyboard`)) throw Error(`${width}px: failed to catch unreachable dock tab ${dockTab}: ${reason || 'no error'}`)
          report.push(`${width}px: caught unreachable dock tab ${dockTab}: ${reason}`)
          await clean(page)
          servedImage = image
          await page.reload(); await page.waitForFunction(() => typeof window.capsuleBoxes === 'function')
        }
        for (const fault of ['unreachable-tab', 'no-focus-indicator', 'focus-trap']) {
          const target = await page.evaluate(fault => {
            window.__screenCleanup = []
            const element = document.querySelector('[data-renderer="tab"]') ?? [...document.querySelectorAll('[data-capsule-id]')].at(-1)
            if (!element) throw Error('no focusable capsule for keyboard fault')
            if (fault === 'unreachable-tab') {
              const role = element.getAttribute('role'), inert = element.inert
              if (element.dataset.renderer !== 'tab') element.setAttribute('role', 'button')
              element.inert = true
              window.__screenCleanup.push(() => { element.inert = inert; role === null ? element.removeAttribute('role') : element.setAttribute('role', role) })
            }
            if (fault === 'no-focus-indicator') {
              const outline = element.style.getPropertyValue('outline'), outlinePriority = element.style.getPropertyPriority('outline')
              const shadow = element.style.getPropertyValue('box-shadow'), shadowPriority = element.style.getPropertyPriority('box-shadow')
              element.style.setProperty('outline', 'none', 'important'); element.style.setProperty('box-shadow', 'none', 'important')
              window.__screenCleanup.push(() => {
                element.style.setProperty('outline', outline, outlinePriority)
                element.style.setProperty('box-shadow', shadow, shadowPriority)
              })
            }
            if (fault === 'focus-trap') {
              const trap = event => { if (event.key === 'Tab') { event.preventDefault(); event.stopImmediatePropagation(); element.focus() } }
              element.addEventListener('keydown', trap, true)
              window.__screenCleanup.push(() => element.removeEventListener('keydown', trap, true))
            }
            return element.getAttribute('data-capsule-id')
          }, fault)
          let reason = ''
          try { reachable(await walk(page, width, false, image), width) } catch (error) { reason = error.message }
          const expected = { 'unreachable-tab': `control ${target} is unreachable by keyboard`, 'no-focus-indicator': `${target} has no focus indicator`, 'focus-trap': `keyboard focus trap at ${target}` }[fault]
          if (!reason.includes(expected)) throw Error(`${width}px: failed to catch ${fault} injection: ${reason || 'no error'}`)
          report.push(`${width}px: caught ${fault} injection at ${target}: ${reason}`)
          await clean(page)
        }
        for (const fault of ['outside', 'zero-height', 'bare-text', 'unkeyed-text', 'foreign-text', 'hidden', 'invisible-ancestor', 'transparent', 'transparent-ancestor', 'off-screen', 'clipped', 'overlay', 'visible-announce']) {
          await page.evaluate(fault => {
            window.__screenCleanup = []
            const restore = fn => window.__screenCleanup.push(fn)
            const style = (element, property, value) => {
              const previous = element.style.getPropertyValue(property), priority = element.style.getPropertyPriority(property)
              element.style.setProperty(property, value, 'important')
              restore(() => element.style.setProperty(property, previous, priority))
            }
            const append = element => { document.body.append(element); restore(() => element.remove()) }
            if (fault === 'outside') { const e = document.createElement('div'); e.textContent = 'intruder'; e.id = 'injected'; append(e) }
            if (fault === 'zero-height') { const e = document.createElement('div'); e.style.height = '0'; e.textContent = 'intruder'; append(e) }
            if (fault === 'bare-text') { const node = document.createTextNode('intruder'); document.getElementById('root').append(node); restore(() => node.remove()) }
            // A literal word inside a capsule's own markup, as a hard-coded button word would be (ticket 2497).
            if (fault === 'unkeyed-text') {
              const owner = document.querySelector('[data-renderer="page"] [data-capsule-id]') ?? document.querySelector('[data-capsule-id]')
              const e = document.createElement('span'); e.textContent = 'Unkeyedword'; owner.append(e); restore(() => e.remove())
            }
            // Another capsule's word: CAS's setting fields draw "Reset" (cas.setting.reset), so a hard-coded "Reset" inside a
            // capsule that draws no setting field must still fail (ticket 2539).
            if (fault === 'foreign-text') {
              const owner = document.querySelector('[data-renderer="page"] [data-capsule-id]:not([data-renderer="setting_field"])') ??
                document.querySelector('[data-capsule-id]:not([data-renderer="setting_field"])')
              const e = document.createElement('span'); e.textContent = 'Reset'; owner.append(e); restore(() => e.remove())
            }
            if (fault === 'hidden') style(document.querySelector('[data-capsule-id]'), 'display', 'none')
            if (fault === 'invisible-ancestor') style(document.querySelector('[data-host]'), 'visibility', 'hidden')
            if (fault === 'transparent') style(document.querySelector('[data-capsule-id]'), 'opacity', '0')
            if (fault === 'transparent-ancestor') style(document.querySelector('[data-host]'), 'opacity', '0')
            if (fault === 'off-screen') style(document.querySelector('[data-capsule-id]'), 'transform', 'translateX(-100000px)')
            if (fault === 'clipped') style(document.querySelector('[data-capsule-id]'), 'clip-path', 'inset(50%)')
            // A visible element marked as a setting announce region must not slip past the exemption for those regions.
            if (fault === 'visible-announce') { const e = document.createElement('div'); e.dataset.settingAnnounce = 'refusal'; e.textContent = 'intruder'; append(e) }
            if (fault === 'overlay') { const e = document.createElement('div'); e.style.cssText = 'position:fixed;inset:0;z-index:99999;background:white'; append(e) }
          }, fault)
          let reason = ''
          try { await inspect(page, image, width, errors) } catch (error) { reason = error.message }
          const expected = { outside: 'visible element outside a capsule', 'zero-height': 'visible element outside a capsule', 'bare-text': 'visible text outside a capsule', 'unkeyed-text': 'unkeyed text inside a capsule: "Unkeyedword"', 'foreign-text': 'unkeyed text inside a capsule: "Reset"', hidden: 'not visible', 'invisible-ancestor': 'not visible', transparent: 'not visible', 'transparent-ancestor': 'not visible', 'off-screen': 'not visible', clipped: 'not visible', overlay: 'not visible', 'visible-announce': 'visible announce region' }[fault]
          if (!reason.includes(expected)) throw Error(`${width}px: failed to catch ${fault} injection: ${reason || 'no error'}`)
          report.push(`${width}px: caught ${fault} injection`)
          await clean(page)
        }
        // The next fault must start from the same clean page a reload used to provide.
        await inspect(page, image, width, errors)
        report.push(`${width}px: fault cleanup left a clean page`)
      }
      await page.close()
      return report
    }).map(pending => pending.then(report => ({ report }), error => ({ error })))
    for (const pending of reports) {
      const result = await pending
      if ('error' in result) throw result.error
      for (const line of result.report) console.log(line)
    }
  }
  const { page, errors } = await open(1440, 900)
  await page.goto(`${origin}/screen-harness.html`)
  // TST-0020: the CAS fixture world, drawn from the in-page store; start() picks the 50 capsules and begins the updates.
  await page.waitForFunction(() => typeof window.capsuleImage === 'function' && typeof window.capsuleBoxes === 'function')
  const targets = await page.evaluate(() => window.screenHarness.start())
  const sentBefore = await page.evaluate(() => window.screenHarness.sent())
  let lastFrame = performance.now()
  await page.exposeFunction('screenFrameHeartbeat', () => { lastFrame = performance.now() })
  const result = await withSampleLock(process.env.CAPSULEER_SCREEN_SAMPLE_LOCK,
    () => withDeadline(page.evaluate(measureFrames), () => lastFrame))
  checkFrameResult(result)
  if (errors.length) throw Error(`1440px fixture: console error: ${errors[0]}`)
  const sent = await page.evaluate(() => window.screenHarness.sent()) - sentBefore
  const buildId = createHash('sha256').update(await readFile(join(outDir, 'screen-harness.html'))).digest('hex')
  console.log(`responsiveness: ${result.frames} frames in window ${result.start.toFixed(1)}–${result.end.toFixed(1)}ms; host ${os.hostname()} (${os.platform()} ${os.arch()}); browser ${browser.version()}; build screen-harness.html sha256 ${buildId}; CAS fixture world, 50 capsules, value updates through the live store path at 10 Hz (${sent} values sent)`)
  // Keeping pace is a timing floor too, and fails the check as the frame floor above does: 50 capsules at 10 Hz for 5 s.
  if (sent < 50 * 49) throw Error(`1440px fixture: value updates did not keep pace (${sent} sent)`)
  await page.evaluate(() => window.screenHarness.stop())
  // Each update reaches the drawing: within a second of the last one the image the app drew holds the newest stored value for
  // every capsule. A value is compared as JSON, so an object value (design.parts) matches the one stored.
  const reached = () => { const image = window.capsuleImage(), values = window.screenHarness.values()
    return window.screenHarness.targets.map((t, i) =>
      JSON.stringify(image.capsules[t.capsule]?.settings?.[t.setting]?.layers?.shared?.value) === JSON.stringify(values[i])) }
  await page.waitForFunction(`(${reached})().every(Boolean)`, undefined, { timeout: 1000 }).catch(async () => {
    const late = await page.evaluate(`(${reached})()`).then(each => targets.filter((_, i) => !each[i]).map(t => `${t.capsule} ${t.setting}`))
    throw Error(`1440px fixture: stored values did not reach the drawn capsules: ${late.slice(0, 5).join(', ')}`)
  })
  await page.close()
} catch (error) {
  console.error(`screen-check: ${error.message}`)
  process.exitCode = 1
} finally { await temp.end() }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await run()
