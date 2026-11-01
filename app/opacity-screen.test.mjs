// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0032 REQ-0036 ARC-0012 IMP-0012 TST-0016
// @vitest-environment node
// Ticket 1652: exercise the real CLI, including its drawing and keyboard checks at both widths.
// Design opacity makes the fixture transparent even before appearance.opacity is implemented: the positive cases
// must fail on the old checker, independently of the app's missing opacity support. Existing CSS fault injections
// run after rendering, so they still force undeclared transparency even if the app uses inline opacity styles.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setFixed } from './src/fixtures/compiled'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'

const TEXT = 'cas.pages.home.text', PAGE = 'cas.pages.home', OPACITY = 'appearance.opacity'
let directory, appDirectory, css, cas
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-opacity-screen-'))
  appDirectory = join(directory, 'app')
  // The CLI owns dist/. Give it a temporary app copy so it cannot race screen-timing.test.mjs or alter the checkout.
  await cp(process.cwd(), appDirectory, { recursive: true,
    filter: path => !['node_modules', 'vendor', 'dist', 'screenshots'].includes(basename(path)) })
  for (const [source, target] of [[resolve('node_modules'), join(appDirectory, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(source, target, 'junction')
  css = await readFile(join(appDirectory, 'src/style.css'), 'utf8')
  cas = JSON.parse(await readFile('cas-image.json', 'utf8'))
})
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

function fixture(id, opacity = 0) {
  const image = structuredClone(cas)
  setFixed(image.capsules[id], OPACITY, opacity)
  setFixed(image.capsules[id], 'design.parts', { [id === PAGE ? 'page' : 'frame']: { base: { opacity: 0 } } })
  return image
}
async function check(name, image, faults = false, injected = '') {
  const path = join(directory, `${name}.json`)
  await writeFile(path, JSON.stringify(image))
  // CSS-only faults are applied after the setting, including inline styles. Only the disposable copy is changed.
  await writeFile(join(appDirectory, 'src/style.css'), css + '\n' + injected)
  try {
    const output = await promisify(execFile)(process.execPath, ['screen-check.mjs', ...(faults ? ['--faults'] : []), path],
      { cwd: appDirectory, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 })
    return { code: 0, ...output }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}

for (const [name, id] of [
  ['own zero', TEXT],
  ['ancestor zero with a normal child', PAGE],
]) test(`screen check accepts ${name} at both widths, retaining geometry and keyboard checks`, async () => {
  const output = await check(name.replaceAll(' ', '-'), fixture(id), name === 'own zero')
  expect(output.code, output.stderr).toBe(0)
  for (const width of [1440, 375]) {
    expect(output.stdout).toContain(`${width}px passed`)
    if (name === 'own zero') for (const fault of ['hidden', 'invisible-ancestor', 'transparent', 'transparent-ancestor', 'off-screen', 'clipped', 'overlay'])
      expect(output.stdout).toContain(`${width}px: caught ${fault} injection`)
  }
})

for (const [name, style] of [
  ['display none', 'display:none!important'],
  ['visibility hidden', 'visibility:hidden!important'],
  ['zero height', 'height:0!important;min-height:0!important;padding:0!important;border:0!important;overflow:hidden!important'],
  ['off screen', 'transform:translateX(-100000px)!important'],
  ['clipped away', 'clip-path:inset(50%)!important'],
]) test(`declared zero does not excuse ${name} on that capsule`, async () => {
  const output = await check(name.replaceAll(' ', '-'), fixture(TEXT), false, `[data-capsule-id="${TEXT}"] {${style}}`)
  expect(output.code, output.stderr).toBe(1)
  expect(output.stderr).toContain(`${TEXT}: not visible`)
})

test('an invisible ancestor does not excuse a hidden descendant', async () => {
  const output = await check('hidden-descendant', fixture(PAGE), false,
    `[data-capsule-id="${TEXT}"] {visibility:hidden!important}`)
  expect(output.code, output.stderr).toBe(1)
  expect(output.stderr).toContain(`${TEXT}: not visible`)
})

for (const [name, selector] of [
  ['capsule', `[data-capsule-id="${TEXT}"]`],
  ['host ancestor', `[data-capsule-id="${PAGE}"] [data-host="main"]`],
]) test(`undeclared CSS zero on a ${name} still fails`, async () => {
  const image = fixture(TEXT, 100)
  setFixed(image.capsules[TEXT], 'design.parts', {})
  // Both capsule settings are opaque; the host is not a capsule and cannot declare opacity on its own.
  const output = await check(`undeclared-${name.replaceAll(' ', '-')}`, image, false, `${selector} {opacity:0!important}`)
  expect(output.code, output.stderr).toBe(1)
  expect(output.stderr).toContain(`${TEXT}: not visible`)
})
