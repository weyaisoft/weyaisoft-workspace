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

// Plants text in the disposable copy's source file, runs the check on CAS and puts the file back.
async function planted(file, anchor, replace) {
  const path = join(appDirectory, file)
  const source = await readFile(path, 'utf8')
  expect(source, `${file} holds the planting anchor`).toContain(anchor)
  await writeFile(path, source.replace(anchor, replace(anchor)))
  try { return await run('cas-image.json') } finally { await writeFile(path, source) }
}

// Issue 588: a text body fills each {placeholder} into its own element, so the check reads a filled paragraph whole
// against its body_key word; every CAS page passing (above) includes the Wholesale summary. A literal beside a filled
// value, where a template's "any filling" would swallow it, is still refused.
test('a literal planted beside a filled value in a text body is refused', async () => {
  // Only a paragraph with a placeholder, so the word is met beside a filled value, not alone in a plain paragraph.
  const result = await planted('src/text-body.tsx', '<p key={n}>', anchor => `${anchor}{/\{[^{}]+\}/.test(paragraph) ? 'Plantedword ' : null}`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toMatch(/: unkeyed text inside a capsule: "Plantedword [^"]/)
})

// Issue 596: a table's cells and a chart's ticks are values drawn from bound data, marked data-filled, but a word the
// renderer writes itself is a word like any other: beside the pager's filled numbers, or loose in the chart's axis.
test('a fixed word planted beside the table pager numbers is refused', async () => {
  const anchor = 'fill(say(key, english), values, {}).map((part, i) => part.filled ? <span key={i} data-filled="">{part.text}</span> : part.text)'
  const result = await planted('src/table.tsx', anchor, anchor => `['Plantedpager ', ...${anchor}]`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toMatch(/cas\.pages\.wholesale\.table: unkeyed text inside a capsule: "Plantedpager /)
})

test('a fixed word planted in a chart axis is refused', async () => {
  const anchor = `<g className="chart-axis" {...view.part('axis')}>`
  const result = await planted('src/chart.tsx', anchor, anchor => `${anchor}<text x={PAD.left} y={PAD.top + 12}>Plantedaxis</text>`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toContain('cas.pages.wholesale.channels: unkeyed text inside a capsule: "Plantedaxis"')
})

// A word of the table the renderer adds to a bound value (a date's month, an axis tick's k) is marked data-word inside
// the value's data-filled element and checked as a word: a fixed word in its place is refused.
test("a fixed word planted as a table date's month is refused", async () => {
  const anchor = 'say(`cas.content.month.${month.format(date)}`, part.value)'
  const result = await planted('src/content.ts', anchor, () => `'Plantedmonth'`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toContain('cas.pages.wholesale.table: unkeyed text inside a capsule: "Plantedmonth"')
})

test("a fixed word planted as a chart tick's thousands is refused", async () => {
  const anchor = "say('cas.chart.thousands', 'k')"
  const result = await planted('src/chart.tsx', anchor, () => `'Plantedk'`)
  expect(result.code, result.stdout).toBe(1)
  expect(result.stderr).toContain('cas.pages.wholesale.channels: unkeyed text inside a capsule: "Plantedk"')
})

// Issue 588: a chart's or table's label_keys map holds a text key under each field, so its words are the capsule's own.
// The Wholesale chart's wholesale label is given a word nothing else in the image holds, so it passes only by that key;
// with the key gone the chart falls back to the field's name, which no key gives, and is refused.
test('a word reached only through label_keys passes, and the field-name fallback without it is refused', async () => {
  const image = JSON.parse(await readFile(join(appDirectory, 'cas-image.json'), 'utf8'))
  const chart = image.capsules['cas.pages.wholesale.channels']
  const key = chart.declaration.content.props.label_keys.wholesale
  expect(key, 'the Wholesale chart labels its wholesale line by a key').toBeTypeOf('string')
  image.text['en-GB'][key].text = 'Zephyrline'
  expect(JSON.stringify(image).match(/Zephyrline/g)).toHaveLength(1)
  await writeFile(join(appDirectory, 'label-keys-image.json'), JSON.stringify(image))
  const keyed = await run('label-keys-image.json')
  expect(keyed.code, keyed.stderr).toBe(0)
  for (const props of [chart.declaration.content.props, chart.inputs]) if (props?.label_keys) delete props.label_keys.wholesale
  await writeFile(join(appDirectory, 'label-keys-image.json'), JSON.stringify(image))
  const fallback = await run('label-keys-image.json')
  expect(fallback.code, fallback.stdout).toBe(1)
  expect(fallback.stderr).toContain('cas.pages.wholesale.channels: unkeyed text inside a capsule: "Wholesale"')
})
