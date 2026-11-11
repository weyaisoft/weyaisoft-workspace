// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 IMP-0014 TST-0012
// Ticket 2417 spec. IMP-0014 says each catalogue type the CAS frame needs comes with its examples; the 2026-11-02
// re-audit (PRD/research/imp-0014-audit.md) found none for dock or text and no refused one for page or setting_field.
// This guard names no file: it finds each type's examples by the capsule documents in them (an object with an id and a
// type.id), so the implement stage chooses the names. For every frame type listed:
// - dock and text each have a valid example (a dock's with at least two children, homed in it as CAS's dock has);
// - dock, text, page and setting_field each have a refused example, pinned in examples/expect-capc.json with a code
//   and a non-empty reason, and every example of the type is listed in the README's example tables.
// Validity and refusal themselves are checked by capc corpus (which also fails an unpinned or unrefused invalid file);
// this file proves the examples exist and are pinned. Ticket 2717: the pins moved from validate.mjs's
// examples/invalid/expect.json, deleted with that checker.
// Expected red on the base commit: no example names dock or text, and none refuses page or setting_field.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// The schemas folder; this guard reads the examples and the README as files and runs no checker.
const ROOT = dirname(fileURLToPath(import.meta.url))

const read = path => JSON.parse(readFileSync(`${ROOT}/${path}`, 'utf8'))
const files = dir => readdirSync(`${ROOT}/${dir}`).filter(name => name.endsWith('.json') && name !== 'expect.json')
const capsules = value => {
  const found = []
  const walk = node => {
    if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') {
      if (typeof node.id === 'string' && typeof node.type?.id === 'string') found.push(node)
      Object.values(node).forEach(walk)
    }
  }
  walk(value)
  return found
}
// A refused example that isn't JSON at all (json-broken.json, refused as P_JSON) holds no capsule.
const refusedJson = path => { try { return read(path) } catch (error) { if (error instanceof SyntaxError) return null; throw error } }
const examplesOf = (dir, type) => files(dir).filter(name =>
  capsules(dir === 'examples/invalid' ? refusedJson(`${dir}/${name}`) : read(`${dir}/${name}`)).some(c => c.type.id === type))
const expectations = read('examples/expect-capc.json')
const readme = readFileSync(`${ROOT}/README.md`, 'utf8')

for (const type of ['dock', 'text']) test(`${type} has a valid example`, () => {
  const valid = examplesOf('examples/valid', type)
  assert.ok(valid.length >= 1, `no file in examples/valid has a ${type} capsule`)
  for (const name of valid) assert.ok(readme.includes(`examples/valid/${name}`), `the README's example tables list valid/${name}`)
})

test('a valid dock example has at least two children, each homed in the dock', () => {
  const ok = examplesOf('examples/valid', 'dock').some(name => {
    const all = capsules(read(`examples/valid/${name}`))
    return all.filter(c => c.type.id === 'dock').some(dock => all.filter(c => c.home?.capsule === dock.id).length >= 2)
  })
  assert.ok(ok, 'a valid example holds a dock with two or more children homed in it')
})

for (const type of ['dock', 'text', 'page', 'setting_field']) test(`${type} has a refused example, pinned with a reason and listed in the README`, () => {
  const refused = examplesOf('examples/invalid', type)
  assert.ok(refused.length >= 1, `no file in examples/invalid has a ${type} capsule`)
  for (const name of refused) {
    assert.equal(typeof expectations[name]?.code, 'string', `expect-capc.json pins invalid/${name}`)
    assert.ok(expectations[name].code.trim().length > 0, `invalid/${name} has a code`)
    assert.ok(typeof expectations[name].message === 'string' && expectations[name].message.trim().length > 0,
      `invalid/${name} has a reason`)
    assert.ok(readme.includes(`examples/invalid/${name}`), `the README's example tables list invalid/${name}`)
  }
})
