// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0023 REQ-0034 REQ-0036 ARC-0012 IMP-0012 IMP-0020 TST-0018
// @vitest-environment node
// Ticket 2497 spec: the screen check refuses visible text inside a capsule that no text key, value or number produced.
// Expected red: it only refuses text outside a capsule, so a literal word inside one passes and --faults injects no such word.
// The real CLI runs in a disposable copy of the app; only that copy is changed to plant a literal inside a capsule.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { SCREEN_PROCESS_TIMEOUT } from './browser-test-setup.mjs'

let directory, appDirectory
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'capsuleer-text-keys-screen-'))
  appDirectory = join(directory, 'app')
  await cp(process.cwd(), appDirectory, { recursive: true,
    filter: path => !['node_modules', 'vendor', 'dist', 'screenshots'].includes(basename(path)) })
  for (const [source, target] of [[resolve('node_modules'), join(appDirectory, 'node_modules')],
    [resolve('../capsuleer-schemas'), join(directory, 'capsuleer-schemas')], [resolve('../target'), join(directory, 'target')]])
    await symlink(source, target, 'junction')
})
afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

async function run(...args) {
  try {
    const result = await promisify(execFile)(process.execPath, ['screen-check.mjs', ...args],
      { cwd: appDirectory, windowsHide: true, timeout: SCREEN_PROCESS_TIMEOUT, maxBuffer: 8 * 1024 * 1024 })
    return { code: 0, ...result }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}
// The fault names the screen check already injects.
const KNOWN = ['unreachable-tab', 'no-focus-indicator', 'focus-trap', 'outside', 'zero-height', 'bare-text', 'hidden',
  'invisible-ancestor', 'transparent', 'transparent-ancestor', 'off-screen', 'clipped', 'overlay', 'overflow']

test('every CAS page passes the screen check at both widths, words from the table included', async () => {
  const result = await run('cas-image.json')
  expect(result.code, result.stderr).toBe(0)
  for (const width of [1440, 375]) expect(result.stdout).toContain(`${width}px passed`)
})

test('--faults injects a literal word inside a capsule at both widths and catches it', async () => {
  const result = await run('--faults', 'cas-image.json')
  expect(result.code, result.stderr).toBe(0)
  for (const width of [1440, 375]) {
    const caught = [...result.stdout.matchAll(new RegExp(`^${width}px: caught ([\\w-]+) injection`, 'gm'))].map(match => match[1])
    expect(caught.filter(name => !KNOWN.includes(name)), `${width}px: a new fault beside ${KNOWN.length} known ones`).not.toEqual([])
    for (const name of KNOWN.filter(name => name !== 'overflow' || width === 375)) expect(caught, `${width}px still catches ${name}`).toContain(name)
  }
})

test('a literal word inside a capsule is refused, naming the word', async () => {
  // The planted word sits in a setting field's markup as a bare string, as Reset, Reset all and Make default were.
  const path = join(appDirectory, 'src/setting-field.tsx')
  const source = await readFile(path, 'utf8')
  const anchor = '<div className="setting-field">'
  expect(source, 'the field\'s outer element is where the word is planted').toContain(anchor)
  await writeFile(path, source.replace(anchor, `${anchor}<span>Plantedword</span>`))
  try {
    const result = await run('cas-image.json')
    expect(result.code, result.stdout).toBe(1)
    expect(result.stderr).toContain('Plantedword')
    expect(result.stderr).not.toMatch(/outside a capsule/)
  } finally { await writeFile(path, source) }
})

// Issue 588: a text body fills each {placeholder} into its own element, so the check reads a filled paragraph whole
// against its body_key word. The Wholesale table and chart are left out of this image: they still fail the check for
// reasons of their own (issue 596), and the walk stops at the first failure.
async function wholesaleBodyImage() {
  const image = JSON.parse(await readFile(join(appDirectory, 'cas-image.json'), 'utf8'))
  for (const id of ['cas.pages.wholesale.table', 'cas.pages.wholesale.channels']) delete image.capsules[id]
  expect(image.capsules['cas.pages.wholesale.summary'].declaration.content.props.body_key, 'the summary is a filled text body').toBeTypeOf('string')
  await writeFile(join(appDirectory, 'wholesale-body-image.json'), JSON.stringify(image))
  return 'wholesale-body-image.json'
}

test('a text body with its placeholders filled passes as its own word', async () => {
  const result = await run(await wholesaleBodyImage())
  expect(result.code, result.stderr).toBe(0)
  for (const width of [1440, 375]) expect(result.stdout).toContain(`${width}px page cas.pages.wholesale passed`)
})

test('a literal planted beside a filled value in a text body is refused', async () => {
  // Planted at the start of each paragraph, next to the summary's first filled value, where a template's "any filling"
  // would swallow it.
  const path = join(appDirectory, 'src/text-body.tsx')
  const source = await readFile(path, 'utf8')
  const anchor = '<p key={n}>'
  expect(source, 'a paragraph of the body is where the word is planted').toContain(anchor)
  await writeFile(path, source.replace(anchor, `${anchor}Plantedword{' '}`))
  try {
    const result = await run(await wholesaleBodyImage())
    expect(result.code, result.stdout).toBe(1)
    expect(result.stderr).toMatch(/summary: unkeyed text inside a capsule: "Plantedword /)
  } finally { await writeFile(path, source) }
})
