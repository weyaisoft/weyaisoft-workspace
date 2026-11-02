// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0015 IMP-0022 REQ-0025 REQ-0026 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0013
// Ticket 2229 spec. T_STATUS_PORT is the shared stable refusal for the reserved interface.
// The base accepts input/non-text/no-part status ports, and uses a generic code for duplicates.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, ROOT, add, load, newWorld, meaning, structure, checkChangeSet } from './validate.mjs'

const read = path => JSON.parse(readFileSync(`${ROOT}/${path}`, 'utf8'))
const kinds = ['input', 'type', 'duplicate', 'no-part']
function world() {
  const w = newWorld(), errors = []
  load([...BASE, `${ROOT}/examples/valid/status-line.json`], w, errors)
  assert.deepEqual([...errors, ...meaning(w)], [], 'the wired panel and the panel without status are valid')
  return w
}
function prepared(kind, inherited = false) {
  const w = world(), c = read(`examples/invalid/status-port-${kind}.json`)
  if (inherited) {
    const type = structuredClone(w.types.get(c.type.id))
    delete type.label // loader provenance is not part of a capsule-type document
    type.id = `statusline.inherited_${kind.replaceAll('-', '_')}`
    type.ports = c.ports
    assert.deepEqual(structure(type, 'status-type.json'), [])
    add(w, type, [], 'status-type.json')
    c.type.id = type.id
    delete c.ports
  }
  assert.deepEqual(structure(c, 'status.json'), [], 'the witness is structurally valid')
  return { w, c }
}
function refusal(errors, c, kind) {
  const entries = errors.filter(e => e.includes(c.id) && e.includes('T_STATUS_PORT:'))
  assert(entries.length, `expected T_STATUS_PORT for ${c.id}; got ${errors.join('; ') || 'acceptance'}`)
  const reason = { input: /out(?:put)?/i, type: /text/i, duplicate: /one|twice|repeat|duplicate/i, 'no-part': /status_line/i }[kind]
  assert(entries.some(e => reason.test(e)), `a useful ${kind} explanation: ${entries.join('; ')}`)
}

for (const kind of kinds) {
  for (const inherited of [false, true]) test(`2229 ${kind}: ${inherited ? 'type-inherited' : 'capsule'} status is refused with the stable code`, () => {
    const { w, c } = prepared(kind, inherited)
    const errors = []
    add(w, c, errors, 'status.json')
    refusal([...errors, ...meaning(w)], c, kind)
  })
  test(`2229 ${kind}: a put cannot bypass the status contract or change the checked world`, () => {
    const { w, c } = prepared(kind), before = structuredClone(w)
    const change = { schema: 'capsuleer/change-set@1', id: 'statusline.change', made_by: { kind: 'system', id: 'capsuleer' },
      intent: 'Check the reserved status interface in a proposed edit.', base_world_revision: 0, check_only: true,
      put: [{ capsule: c, replaces_revision: null }], delete: [], text: {} }
    refusal(checkChangeSet(w, change, 'status-change.json'), c, kind)
    assert.deepEqual(w, before, 'a refused put never mutates the input world')
  })
  test(`2229 ${kind}: replacing an already checked capsule cannot bypass the status contract`, () => {
    const { w, c } = prepared(kind), baseline = structuredClone(c)
    if (kind === 'input') baseline.ports[0].direction = 'out'
    if (kind === 'type') baseline.ports[0].value_type = { kind: 'text', max_bytes: 128, format: 'plain' }
    if (kind === 'duplicate') baseline.ports.pop()
    if (kind === 'no-part') delete baseline.ports
    add(w, baseline, [], 'status-before.json')
    assert.deepEqual(meaning(w), [], 'correcting only the offending declaration makes the witness valid')
    c.revision = 2
    const before = structuredClone(w)
    const change = { schema: 'capsuleer/change-set@1', id: 'statusline.change', made_by: { kind: 'system', id: 'capsuleer' },
      intent: 'Check a changed status interface on an existing capsule.', base_world_revision: 0, check_only: false,
      put: [{ capsule: c, replaces_revision: 1 }], delete: [], text: {} }
    refusal(checkChangeSet(w, change, 'status-change.json'), c, kind)
    assert.deepEqual(w, before)
  })
}

test('2229 status declared once on the type and once on the capsule is still a duplicate', () => {
  const { w, c } = prepared('duplicate', true)
  c.ports = [structuredClone(w.types.get(c.type.id).ports.pop())]
  add(w, c, [], 'status.json')
  refusal(meaning(w), c, 'duplicate')
})

test('2229 the declared part, rather than renderer or show_status_line, controls eligibility', () => {
  const { w, c } = prepared('input')
  c.ports[0].direction = 'out'
  const type = structuredClone(w.types.get('panel'))
  delete type.label
  type.id = 'statusline.no_part_frame'
  type.parts = type.parts.filter(p => p.name !== 'status_line')
  assert.deepEqual(structure(type, 'status-type.json'), [])
  add(w, type, [], 'status-type.json')
  c.type.id = type.id
  c.values = { 'appearance.show_status_line': false }
  add(w, c, [], 'status.json')
  refusal(meaning(w), c, 'no-part')
})

test('2229 a valid inherited status, an empty status value and unrelated port names remain valid', () => {
  const w = world(), c = w.capsules.get('statusline.panel.main'), t = w.types.get('statusline.panel')
  t.ports = c.ports
  delete c.ports
  w.capsules.get('statusline.panel.main.message').logic.op.value = ''
  c.values = { 'appearance.show_status_line': false }
  const ordinary = w.capsules.get('statusline.no_status')
  ordinary.ports = [{ name: 'status_detail', direction: 'in', value_type: { kind: 'bool' } }]
  assert.deepEqual(meaning(w), [], 'optional/empty/hidden status and similarly named ordinary inputs are legal')
})

test('2229 status is optional and unique per capsule, rather than globally', () => {
  const w = world(), c = w.capsules.get('statusline.no_status')
  c.ports = [{ name: 'status', direction: 'out', value_type: { kind: 'text', max_bytes: 128, format: 'plain' } }]
  assert.deepEqual(meaning(w), [], 'two capsules may each declare one status output; an unwired one has no value yet')
})

test('2229 the positive example wires a rule text output to its panel status output', () => {
  const example = read('examples/valid/status-line.json'), [panel, rule] = example.capsules
  assert.equal(example.types.find(t => t.id === panel.type.id).renderer, 'frame')
  assert.equal(rule.type.id, 'rule')
  assert.equal(rule.logic.op.value_type.kind, 'text')
  assert.deepEqual(panel.wires, [{ from: { capsule: rule.id, port: 'out' }, to: { capsule: panel.id, port: 'status' } }])
  assert.equal(panel.ports[0].direction, 'out')
  assert.equal(panel.ports[0].value_type.kind, 'text')
  assert.deepEqual(meaning(world()), [])
})

test('2229 the ports description publishes the status output contract', () => {
  const description = read('schemas/capsule.schema.json').properties.ports.description
  for (const word of [/status/, /output/i, /text/i, /at most one|once|single/i, /status_line/]) assert.match(description, word)
})

test('2229 the Status line section explains when the declared text is shown', () => {
  const readme = readFileSync(`${ROOT}/README.md`, 'utf8')
  const section = /^##+ Status line\s*\r?\n([\s\S]*?)(?=^##? |$(?![\s\S]))/m.exec(readme)?.[1] ?? ''
  for (const word of [/status/, /output/i, /text/i, /appearance\.show_status_line/, /empty/i, /status_line/]) assert.match(section, word)
})

test('2229 text containers are not text status outputs, while ordinary status-like data is legal', () => {
  for (const value_type of [{ kind: 'list', item: { kind: 'text', max_bytes: 128, format: 'plain' }, max_items: 2 },
    { kind: 'object', fields: { status: { kind: 'text', max_bytes: 128, format: 'plain' } }, required: ['status'] }]) {
    const { w, c } = prepared('type')
    c.ports[0].value_type = value_type
    add(w, c, [], 'status.json')
    refusal(meaning(w), c, 'type')
    c.ports[0].name = 'result'
    assert.deepEqual(meaning(w), [], 'an ordinary output may carry data with a status field')
  }
})

test('2229 shipped examples and expectation manifest cover each refusal without adding CAS status ports', () => {
  const expected = read('examples/invalid/expect.json')
  for (const kind of kinds) assert.match(expected[`status-port-${kind}.json`], /T_STATUS_PORT/)
  const folder = new URL('../packages/cas/frame/', import.meta.url)
  const docs = readdirSync(folder).filter(name => name.endsWith('.json')).map(name => JSON.parse(readFileSync(new URL(name, folder), 'utf8')))
  for (const doc of docs) for (const c of doc.schema === 'capsuleer/capsule@1' ? [doc] : doc.capsules ?? [])
    assert(!(c.ports ?? []).some(p => p.name === 'status'), `${c.id}: CAS is outside this ticket`)
})
