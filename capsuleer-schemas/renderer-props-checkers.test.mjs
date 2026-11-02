// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 IMP-0022 TST-0022
// trace: BRN-0008 BRN-0009 BRN-0020 BRN-0039 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051
// Ticket 2507 spec: validate.mjs checks every capsule's content.props against the contract its renderer declares in
// schemas/renderer-contracts.json (renderer-props.test.mjs only checks the example props on their own). In version 1 no
// renderer takes props, so any prop on a chart or a setting field is "unknown prop <name>". The reason names the capsule,
// the prop and the renderer's contract; a capsule with no props, or props {}, is untouched. The three refused examples in
// examples/renderer-props/invalid are pinned in an expect.json beside them. The same cases run through capc in
// crates/capsule-compiler/tests/renderer_props_checkers.rs.
// Expected red on the base commit: validate.mjs accepts the props, and no expect.json exists beside the examples.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, VALID, ROOT, newWorld, load, add, meaning } from './validate.mjs'

const field = JSON.parse(readFileSync(`${ROOT}/examples/valid/setting-field-width.json`, 'utf8'))
// The valid examples as one world, then a capsule of this renderer's type carrying these props (none when undefined).
function verdict(id, type, props) {
  const w = newWorld(), errors = []
  load([...BASE, ...VALID], w, errors)
  assert.deepEqual([...errors, ...meaning(w)], [], 'the valid examples load as one world')
  const c = structuredClone(field)
  c.id = id; c.type = { id: type, version: 1 }
  if (type !== 'setting_field') {
    delete c.family
    c.text = { ...c.text, intent: 'Shows readings so the chart renderer has a capsule.', description: 'A chart capsule written to check what its renderer reads from content.props.' }
  }
  if (props !== undefined) c.content = { props }
  add(w, c, errors)
  return [...errors, ...meaning(w)].filter(e => e.includes(id))
}

test('a setting field that names its setting as a prop is refused, naming the capsule, the prop and the contract', () => {
  const all = verdict('fields.props-setting', 'setting_field', { setting: 'layout.width' })
  assert.ok(all.some(e => /unknown prop setting/.test(e) && /setting_field/.test(e)), `refused with the prop and the contract: ${all.join(' | ')}`)
})

test('a chart that gives a series prop is refused, naming the capsule, the prop and the contract', () => {
  const all = verdict('fields.props-chart', 'chart', { series: [{ field: 'readings.humidity' }] })
  assert.ok(all.some(e => /unknown prop series/.test(e) && /chart/.test(e)), `refused with the prop and the contract: ${all.join(' | ')}`)
})

test('control: a capsule with no props, or props {}, is accepted as before', () => {
  for (const type of ['setting_field', 'chart'])
    for (const props of [undefined, {}]) assert.deepEqual(verdict('fields.props-none', type, props), [], type)
})

test('the three refused renderer-props examples are pinned in an expect.json beside them', () => {
  const path = `${ROOT}/examples/renderer-props/invalid/expect.json`
  assert.ok(existsSync(path), 'examples/renderer-props/invalid/expect.json exists')
  const expect = JSON.parse(readFileSync(path, 'utf8'))
  for (const name of ['chart-series-prop.json', 'missing-required-prop.json', 'setting-field-setting-prop.json'])
    assert.ok(typeof expect[name] === 'string' && expect[name].trim(), `${name} is pinned with a reason`)
})
