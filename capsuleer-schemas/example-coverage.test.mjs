// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0022 TST-0024
// trace: REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051
// Ticket 2504 spec. Two guards over capsuleer-schemas/examples, which the 2026-11-02 re-audit (PRD/research/imp-0022-audit.md)
// found true only by a one-off probe:
// - a refused change-set example writes a setting at scope override (IMP-0022). No file names its path: any file in
//   examples/invalid holding a change set whose set[] has a value at scope "override" counts, and it must be pinned in
//   examples/expect-capc.json with a code and a message (capc corpus already fails an unpinned or unrefused file).
//   Ticket 2717: the pin read here moved from validate.mjs's examples/invalid/expect.json, deleted with that checker.
// - every value type and every op the catalogue declares keeps a valid and a refused example (TST-0024). A type is
//   used where an object with that kind sits under a type-like key (value_type, of, key, items...), an op where an object
//   has op "name" or op.name; a valid example must use it, a refused one must too. Today's gaps are listed below as KNOWN,
//   so the guard passes on the present catalogue and examples but fails, naming the type or op, for anything added
//   without both examples; a KNOWN entry that gains both examples must be removed from the list.
// Expected red on the base commit: no refused example writes at scope override.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// The schemas folder; this guard reads the catalogue and the examples as files and runs no checker.
const ROOT = dirname(fileURLToPath(import.meta.url))

const read = path => JSON.parse(readFileSync(`${ROOT}/${path}`, 'utf8'))
const files = dir => readdirSync(`${ROOT}/${dir}`).filter(name => name.endsWith('.json') && name !== 'expect.json')
  .map(name => [name, read(`${dir}/${name}`)])
const walk = (node, visit, key = '') => {
  if (Array.isArray(node)) node.forEach(item => walk(item, visit, key))
  else if (node && typeof node === 'object') { visit(node, key); for (const [k, v] of Object.entries(node)) walk(v, visit, k) }
}
const TYPE_KEY = /type|^of$|^key$|^items$|^value$|^members$|^fields$|^arms$/
const usage = examples => {
  const types = new Set(), ops = new Set()
  for (const [, doc] of examples) walk(doc, (node, key) => {
    if (typeof node.kind === 'string' && TYPE_KEY.test(key)) types.add(node.kind)
    if (typeof node.op === 'string') ops.add(node.op)
    if (node.op && typeof node.op === 'object' && typeof node.op.name === 'string') ops.add(node.op.name)
    if (typeof node.name === 'string' && key === 'op') ops.add(node.name)
  })
  return { types, ops }
}
const typeKinds = schema => Object.entries(schema.$defs).filter(([name, def]) => /Type$/.test(name) && def.properties?.kind)
  .map(([, def]) => def.properties.kind.const ?? def.properties.kind.enum?.[0])
// The names with no valid or no refused example when this ticket was specified; a new catalogue entry is never listed here.
const KNOWN = {
  types: { valid: ['colour', 'length', 'ref', 'style', 'keymap'],
    refused: ['choice', 'colour', 'length', 'timestamp', 'ref', 'style', 'keymap'] },
  ops: { valid: [], refused: ['state_machine', 'disabled', 'clock', 'range', 'member', 'clamp', 'round', 'any', 'cycle', 'latch',
    'sample', 'peak', 'fallback'] },
}
// What the guard reports: every catalogue name missing a valid or a refused example and not in KNOWN.
function uncovered(core, valueTypes, valid, invalid) {
  const v = usage(valid), i = usage(invalid), problems = []
  for (const kind of typeKinds(valueTypes)) {
    if (!v.types.has(kind) && !KNOWN.types.valid.includes(kind)) problems.push(`value type ${kind} has no valid example`)
    if (!i.types.has(kind) && !KNOWN.types.refused.includes(kind)) problems.push(`value type ${kind} has no refused example`)
  }
  for (const { name } of core.ops) {
    if (!v.ops.has(name) && !KNOWN.ops.valid.includes(name)) problems.push(`op ${name} has no valid example`)
    if (!i.ops.has(name) && !KNOWN.ops.refused.includes(name)) problems.push(`op ${name} has no refused example`)
  }
  return problems
}
const core = () => read('catalogue/core.json'), valueTypes = () => read('schemas/value-types.schema.json')

test('a refused change-set example writes a setting at scope override, pinned in expect-capc.json', () => {
  const expectations = read('examples/expect-capc.json')
  const writers = files('examples/invalid').filter(([, doc]) => {
    let found = false
    walk(doc, node => { if (node.scope === 'override' && node.setting && Object.hasOwn(node, 'value')) found = true })
    return found && doc.schema === 'capsuleer/change-set@1'
  })
  assert.ok(writers.length >= 1, 'no change set in examples/invalid writes a setting at scope override')
  for (const [name] of writers) {
    assert.equal(typeof expectations[name]?.code, 'string', `expect-capc.json pins invalid/${name}`)
    assert.ok(expectations[name].code.trim().length > 0, `invalid/${name} has a code`)
    assert.ok(typeof expectations[name].message === 'string' && expectations[name].message.trim().length > 0,
      `invalid/${name} has a reason`)
  }
})

test('every value type and op the catalogue declares has a valid and a refused example, apart from the known gaps', () => {
  assert.deepEqual(uncovered(core(), valueTypes(), files('examples/valid'), files('examples/invalid')), [])
})

test('a scratch catalogue entry with no examples fails the guard, naming it', () => {
  const scratch = core()
  scratch.ops.push({ name: 'scratch_op_with_no_examples', purpose: 'x', params: {}, ports: [], stateful: false })
  const types = valueTypes()
  types.$defs.ScratchType = { properties: { kind: { const: 'scratch_type_with_no_examples' } } }
  const problems = uncovered(scratch, types, files('examples/valid'), files('examples/invalid'))
  for (const name of ['op scratch_op_with_no_examples', 'value type scratch_type_with_no_examples'])
    for (const side of ['valid', 'refused'])
      assert.ok(problems.includes(`${name} has no ${side} example`), `${name} lacks a ${side} example and is named`)
})

test('the known gaps are real: none of them has both examples, so the list shrinks as examples arrive', () => {
  const v = usage(files('examples/valid')), i = usage(files('examples/invalid'))
  for (const kind of KNOWN.types.valid) assert.ok(!v.types.has(kind), `value type ${kind} now has a valid example: remove it from KNOWN`)
  for (const kind of KNOWN.types.refused) assert.ok(!i.types.has(kind), `value type ${kind} now has a refused example: remove it from KNOWN`)
  for (const name of KNOWN.ops.valid) assert.ok(!v.ops.has(name), `op ${name} now has a valid example: remove it from KNOWN`)
  for (const name of KNOWN.ops.refused) assert.ok(!i.ops.has(name), `op ${name} now has a refused example: remove it from KNOWN`)
})
