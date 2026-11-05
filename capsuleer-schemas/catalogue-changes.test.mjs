// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0008
// Ticket 2625: setting catalogue revisions that need a world holding no migration for their step, so they can't be
// corpus examples: a missing migration, a carried one, a value the step's migration maps or retires, and a put in the
// same set, whose own values the migration leaves as written. Each shared case is also checked by the compiler's
// catalogue_changes.rs. Since ticket 2697 the shipped catalogue is at version 2 and the cases step from 2 to 3.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BASE, VALID, load, newWorld, meaning, checkChangeSet } from './validate.mjs'

const shared = JSON.parse(readFileSync(new URL('../crates/capsule-compiler/tests/catalogue-change-cases.json', import.meta.url)))
// The corpus, which holds no migration from the shipped version 2, without the corpus change set that steps from it.
const held = ['change-set-catalogue-revision.json']
const world = newWorld(), errors = []
load([...BASE, ...VALID.filter(path => !held.some(name => path.endsWith(name)))], world, errors)
assert.deepEqual([...errors, ...meaning(world)], [], 'the test world itself is valid')
assert(!world.migrations.some(({ doc }) => doc.layer === 'setting-catalogue' && doc.from_version === 2), 'the test world holds no setting-catalogue migration from 2')

for (const c of shared.cases) test(`catalogue change: ${c.name}`, () => {
  const catalogues = c.catalogues.map(entry => ({ ...structuredClone(entry),
    add: entry.add.map(name => structuredClone(shared.settings[name])), revise: entry.revise.map(name => structuredClone(shared.settings[name])) }))
  // A put is the held capsule's next revision with the given own values merged in.
  const put = (c.put ?? []).map(({ capsule, values }) => {
    const { label, ...held } = structuredClone(world.capsules.get(capsule))
    return { replaces_revision: held.revision, capsule: { ...held, revision: held.revision + 1, values: { ...held.values, ...values } } }
  })
  const doc = { schema: 'capsuleer/change-set@1', id: 'spec.catalogue', made_by: { kind: 'system', id: 'release' },
    intent: 'Check a setting catalogue revision.', base_world_revision: 0, check_only: true, catalogues, put, delete: [],
    text: structuredClone(shared.text) }
  const before = structuredClone(world)
  const refusals = checkChangeSet(world, doc, 'spec.catalogue.json')
  assert.deepEqual(world, before, `${c.name}: checking changes nothing`)
  if (c.reason === null) assert.deepEqual(refusals, [], c.name)
  else {
    const alternatives = Array.isArray(c.reason) ? c.reason : [c.reason]
    assert(refusals.some(refusal => alternatives.some(reason => refusal.includes(reason)) && refusal.includes(c.path ?? '')),
      `${c.name}: ${refusals.join('; ')}`)
  }
})
