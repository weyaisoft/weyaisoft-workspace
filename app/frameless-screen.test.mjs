// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
// trace: TST-0014
// Ticket 1657: real screen-check CLI tests. CSS in a disposable app copy supplies the frameless/title-less
// presentation independently of the missing app feature. The old checker incorrectly accepts an empty transparent
// box with padding, so the empty-content case is expected red. Content-bearing cases and fault refusals are guards.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setFixed } from './src/fixtures/compiled'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'

const PAGE = 'cas.pages.home', TEXT = 'cas.pages.home.text'
let directory, appDirectory, css, cas
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-frameless-screen-'))
  appDirectory = join(directory, 'app')
  // Isolate the CLI's dist/ from other browser suites. Only this copy is changed for fault injection.
  await cp(process.cwd(), appDirectory, { recursive: true,
    filter: path => !['node_modules', 'vendor', 'dist', 'screenshots'].includes(basename(path)) })
  for (const [source, target] of [[resolve('node_modules'), join(appDirectory, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(source, target, 'junction')
  css = await readFile(join(appDirectory, 'src/style.css'), 'utf8')
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
})
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })
const surface = id => `[data-capsule-id="${id}"]`
function fixture(id) {
  const image = structuredClone(cas)
  setFixed(image.capsules[id], 'appearance.frameless', true)
  setFixed(image.capsules[id], 'appearance.show_title', false)
  // Ticket 2123 adds painted move controls. Keep this visibility fixture about content, including its empty case.
  if (id === TEXT) setFixed(image.capsules[id], 'placement.moves', 'nowhere')
  return image
}
async function check(name, image, id, extra = '') {
  const path = join(directory, `${name}.json`)
  await writeFile(path, JSON.stringify(image))
  await writeFile(join(appDirectory, 'src/style.css'), `${css}\n${surface(id)} {background:none!important;border:0!important;box-shadow:none!important}\n` +
    `${surface(id)} > .capsule-heading {display:none!important}\n${extra}`)
  try {
    const result = await promisify(execFile)(process.execPath, ['screen-check.mjs', path],
      { cwd: appDirectory, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 })
    return { code: 0, ...result }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
test('a frameless title-less capsule with visible child text passes and keeps every box at both widths', async () => {
  const result = await check('visible-content', fixture(PAGE), PAGE)
  expect(result.code, result.stderr).toBe(0)
  for (const width of [1440, 375]) expect(result.stdout).toContain(`${width}px passed`)
})

test('a frameless title-less capsule with no visible content is refused despite its nonzero padded box', async () => {
  // TextRenderer's heading is its only painted content. Hiding it leaves the outer element and its layout intact.
  const result = await check('empty-content', fixture(TEXT), TEXT)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toContain(`${TEXT}: not visible`)
})

test('visible content away from a frameless capsule centre still counts as drawn', async () => {
  const result = await check('off-centre-content', fixture(PAGE), PAGE, `${surface(PAGE)} {padding-bottom:400px!important}`)
  expect(result.code, result.stderr).toBe(0)
  for (const width of [1440, 375]) expect(result.stdout).toContain(`${width}px passed`)
})

for (const [name, style] of [
  ['display none', 'display:none!important'], ['visibility hidden', 'visibility:hidden!important'],
  ['undeclared transparent content', 'opacity:0!important'], ['clipped content', 'clip-path:inset(50%)!important'],
]) test(`frameless does not excuse ${name}`, async () => {
  const result = await check(name.replaceAll(' ', '-'), fixture(PAGE), PAGE, `${surface(TEXT)} {${style}}`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toMatch(/not visible/)
})
