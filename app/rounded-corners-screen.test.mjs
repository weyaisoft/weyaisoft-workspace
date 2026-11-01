// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0012 IMP-0013 TST-0011
// @vitest-environment node
// Ticket 2197: each rounded-corner pass is expected red; the checker currently probes only 1px inside the box.
// Fully covered, undeclared overlay and square-corner controls must keep their existing verdicts.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setFixed } from './src/fixtures/compiled'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'

const SUBJECT = 'test.rounded', COVER = 'test.cover'
let directory, app, css, cas, source
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-rounded-corners-')); app = join(directory, 'app')
  await cp(process.cwd(), app, { recursive: true,
    filter: path => !['node_modules', 'vendor', 'dist', 'screenshots'].includes(basename(path)) })
  for (const [from, to] of [[resolve('node_modules'), join(app, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(from, to, 'junction')
  css = await readFile('src/style.css', 'utf8'); source = await readFile('screen-check.mjs', 'utf8')
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
}, 250000)
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

// Each notch exposes just one corner, including its radius-inset point, but covers the centre and other corners.
// Different radii catch a checker that uses only borderTopLeftRadius for all four corners.
const corners = [
  ['top-left', 'polygon(24px 0,100% 0,100% 100%,0 100%,0 24px)'],
  ['top-right', 'polygon(0 0,calc(100% - 136px) 0,100% 136px,100% 100%,0 100%)'],
  ['bottom-left', 'polygon(0 0,100% 0,100% 100%,88px 100%,0 calc(100% - 88px))'],
  ['bottom-right', 'polygon(0 0,100% 0,100% calc(100% - 120px),calc(100% - 120px) 100%,0 100%)'],
]
function fixture() {
  const image = structuredClone(cas)
  // Keep runtime/menu definitions, but remove their drawn placements; page placement settings are type-locked.
  for (const capsule of Object.values(image.capsules)) delete capsule.home
  for (const [id, order] of [[SUBJECT, 1], [COVER, 2]]) {
    const capsule = structuredClone(cas.capsules['cas.pages.home.text'])
    capsule.declaration.id = id; capsule.home = { capsule: 'cas.app', host: 'contents', revision: image.capsules['cas.app'].declaration.revision }
    for (const [key, value] of Object.entries({ 'placement.target': 'home', 'placement.shown': true,
      'placement.moves': 'nowhere', 'placement.order': order,
      'appearance.frameless': false, 'placement.display': 'full' })) setFixed(capsule, key, value)
    image.capsules[id] = capsule
  }
  return image
}
async function check(width, clip, radius = '8px 64px 56px 40px', declared = true) {
  const image = fixture()
  if (!declared) setFixed(image.capsules[COVER], 'placement.order', 0)
  const file = join(directory, 'rounded.json'), command = join(app, 'rounded-screen-check.mjs')
  await writeFile(file, JSON.stringify(image))
  await writeFile(join(app, 'src/style.css'), `${css}\n
    [data-capsule-id="${SUBJECT}"], [data-capsule-id="${COVER}"] {
      position:fixed!important;left:48px!important;top:120px!important;width:200px!important;height:160px!important;
      min-width:0!important;max-width:none!important;background:#123456!important;
    }
    [data-capsule-id="${SUBJECT}"] {border-radius:${radius}!important}
    [data-capsule-id="${COVER}"] {border-radius:0!important;z-index:999!important;clip-path:${clip}!important}
  `)
  // Only the viewport order changes in the disposable CLI: inspect, keyboard, fault and responsiveness code stays intact.
  await writeFile(command, source.replace('[[1440, 900], [375, 812]]', width === 375 ? '[[375, 812], [1440, 900]]' : '[[1440, 900], [375, 812]]'))
  try {
    return { code: 0, ...await promisify(execFile)(process.execPath, [command, file],
      { cwd: app, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 }) }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
for (const width of [1440, 375]) {
  for (const [name, clip] of corners) test(`Done 2: rounded capsule with only its ${name} corner exposed passes, ${width}px first`, async () => {
    const result = await check(width, clip)
    expect(result.code, result.stderr).toBe(0)
    for (const checked of [1440, 375]) expect(result.stdout).toContain(`${checked}px passed`)
  })
  test(`Done 2 control: a covered centre and every covered inset corner still fails at ${width}px`, async () => {
    const result = await check(width, 'none')
    expect(result.code, result.stdout).toBe(1)
    expect(result.stderr).toContain(`${width}px: ${SUBJECT}: not visible at its centre`)
  })
  test(`Done 2 control: a visible side sliver cannot replace the covered centre and corners at ${width}px`, async () => {
    const result = await check(width, 'polygon(0 0,100% 0,100% 100%,0 100%,0 100px,20px 100px,20px 60px,0 60px)')
    expect(result.code, result.stdout).toBe(1)
    expect(result.stderr).toContain(`${width}px: ${SUBJECT}: not visible at its centre`)
  })
  test(`Done 2 control: a square corner still uses the 1px sample, ${width}px first`, async () => {
    const result = await check(width, corners[0][1], '0px')
    expect(result.code, result.stderr).toBe(0)
    for (const checked of [1440, 375]) expect(result.stdout).toContain(`${checked}px passed`)
  })
  test(`Done 2 control: an undeclared higher overlay cannot excuse a covered centre at ${width}px`, async () => {
    const result = await check(width, corners[0][1], '0px', false)
    expect(result.code, result.stdout).toBe(1)
    expect(result.stderr).toContain(`${width}px: ${SUBJECT}: not visible at its centre`)
  })
}
