// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0030 IMP-0017 TST-0014
// Ticket 2259 spec: layout.collapse_order is a catalogue setting (a whole number from 0 to 99, default 50, shared and
// personal, in the layout group) that a one-row host reads to decide which children give way to their icons. These
// tests read the catalogue and the examples only, as validate.mjs and capc read them:
// - the definition, its ledger entry and its en-GB label and help, and the README's Layout row;
// - the valid example and a probe capsule holding either end of the range (0 and 99), accepted with the whole valid
//   corpus;
// - one refused example for each way out of range: 100 and -1 are outside 0..99, 1.5 and "50" are not whole numbers,
//   each refused with the reason examples/invalid/expect.json pins.
// Expected red on the base commit: no such setting exists, so every capsule naming it is refused with "value for
// unknown setting layout.collapse_order" and the catalogue, ledger and README checks find nothing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { BASE, ROOT, VALID, add, load, meaning, newWorld, structure } from './validate.mjs'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const ID = 'layout.collapse_order'
const catalogue = read(join(ROOT, 'catalogue/settings.json'))
const ledger = read(join(ROOT, 'catalogue/setting-ledger.json'))
const words = read(join(ROOT, 'catalogue/text.en-GB.json')).entries
const expect = read(join(ROOT, 'examples/invalid/expect.json'))
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')

// A capsule of the world, with one collapse order, built like the examples: the catalogue and the valid corpus give
// it everything else it needs (a menu capsule, a title key, an owner and an origin).
function probe(id, value) {
  return { schema: 'capsuleer/capsule@1', id, type: { id: 'panel', version: 1 }, revision: 1,
    owner: { kind: 'system', id: 'capsuleer' },
    text: { title_key: 'capsule.header.title', intent: 'Probes one collapse order against the catalogue.',
      description: 'A probe capsule checked by the same validator as ordinary documents.' },
    values: { [ID]: value },
    origin: { made_by: { kind: 'system', id: 'capsuleer' }, created_ms: 1793059200000 } }
}
// A world of the catalogue and every valid example, with these documents checked into it as load() would.
function world(documents) {
  const world = newWorld(), errors = []
  load([...BASE, ...VALID], world, errors)
  const errs = [...errors]
  for (const [label, doc] of documents) {
    const structural = structure(doc, label)
    errs.push(...structural)
    if (!structural.length) add(world, doc, errs, label)
  }
  return { world, errors: errs }
}

test('the catalogue defines layout.collapse_order as a whole number 0 to 99, default 50, for everyone and for you', () => {
  const setting = catalogue.settings.find(entry => entry.id === ID)
  assert.ok(setting, `the catalogue defines ${ID}`)
  assert.equal(setting.group, 'layout')
  assert.deepEqual(setting.value_type, { kind: 'int', min: 0, max: 99 })
  assert.equal(setting.default, 50)
  assert.deepEqual(setting.scopes, ['shared', 'personal'])
  assert.equal(setting.label_key, `setting.${ID}.label`)
  assert.equal(setting.help_key, `setting.${ID}.help`)
})

test('the setting ledger lists it, and English names what it does for a host that runs out of room', () => {
  assert.ok(ledger.settings.includes(ID), `the setting ledger lists ${ID}`)
  const label = words[`setting.${ID}.label`], help = words[`setting.${ID}.help`]
  assert.equal(typeof label, 'string')
  assert.match(label, /collapse/i)
  assert.equal(typeof help, 'string')
  assert.match(help, /0 to 99/)
  assert.match(help, /icon|narrow|room|order/i)
  assert.match(readme.split('\n').find(line => line.startsWith('| Layout')) ?? '', /collapse order/i,
    "the README's Layout row names the collapse order")
})

test('a capsule may hold either end of the range, and the valid example is accepted with the corpus', () => {
  const example = read(join(ROOT, 'examples/valid/collapse-order.json'))
  assert.equal(example.values[ID], 99)
  const { world: built, errors } = world([['probe-zero.json', probe('collapse.probe.zero', 0)],
    ['probe-ninety-nine.json', probe('collapse.probe.ninety_nine', 99)]])
  assert.deepEqual([...errors, ...meaning(built)], [], 'the valid corpus and both ends of the range are valid')
})

for (const [file, why] of [
  ['collapse-order-above.json', '100 is outside 0..99'],
  ['collapse-order-below.json', '-1 is outside 0..99'],
  ['collapse-order-fraction.json', 'expected a whole number'],
  ['collapse-order-text.json', 'expected a whole number'],
]) test(`the refused example ${file} is refused: ${why}`, () => {
  const doc = read(join(ROOT, 'examples/invalid', file))
  assert.equal(expect[file], why, 'expect.json pins the reason capc must give too')
  const { world: built, errors } = world([[file, doc]])
  const found = [...errors, ...meaning(built)]
  assert(found.some(error => error.toLowerCase().includes(why.toLowerCase())),
    `${file}: expected a refusal containing "${why}", got ${found.length ? found.join(' | ') : 'no refusal'}`)
})
