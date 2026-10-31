// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0030 REQ-0032 REQ-0036 ARC-0012 IMP-0012 IMP-0017 TST-0016
// @vitest-environment node
import { beforeAll, expect, test } from 'vitest'
import { cp, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setFixed } from './src/fixtures/compiled'
const exec = promisify(execFile), PAGE = 'cas.pages.home', TEXT = 'cas.pages.home.text'
let directory, app, original
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-frameless-edges-')); app = join(directory, 'app')
  await cp(process.cwd(), app, { recursive: true, filter: source => !/[\\/](node_modules|vendor|dist|screenshots)([\\/]|$)/.test(source) })
  for (const [source, target] of [[resolve('node_modules'), join(app, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(source, target, 'junction')
  original = JSON.parse(await readFile('cas-image.json', 'utf8'))
}, 120000)
for (const zero of ['child', 'parent']) test(`a declared zero on the ${zero} ${zero === 'child' ? 'cannot supply visible content for' : 'excuses'} a frameless parent`, async () => {
  const image = structuredClone(original)
  setFixed(image.capsules[PAGE], 'appearance.frameless', true)
  setFixed(image.capsules[PAGE], 'appearance.show_title', false)
  setFixed(image.capsules[zero === 'child' ? TEXT : PAGE], 'appearance.opacity', 0)
  const file = join(directory, `zero-${zero}.json`); await writeFile(file, JSON.stringify(image))
  let result
  try { result = { code: 0, ...await exec(process.execPath, ['screen-check.mjs', file], { cwd: app, windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 }) } }
  catch (error) { result = { code: error.code, stdout: error.stdout, stderr: error.stderr } }
  expect(result.code, result.stderr).toBe(zero === 'child' ? 1 : 0)
  if (zero === 'child') expect(result.stderr).toContain(`${PAGE}: not visible`)
  else { expect(result.stdout).toContain('1440px passed'); expect(result.stdout).toContain('375px passed') }
}, 150000)
