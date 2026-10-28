// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generate, writeWorld } from './generate.mjs'

// Independent trials against one immutable world, with a stable mixture of paths
// through all five phases. No random seed or installed corpus mutation is hidden.
export function trials(size, seed = 'cas-s4') {
  const world = generate(size, seed)
  const capsules = world.documents.flatMap(d => d.capsules ?? [])
  const variable = capsules.find(c => c.logic?.op?.name === 'variable')
  const program = capsules.find(c => c.logic?.op?.name === 'program' && c.wires?.length)
  assert(variable && program, 'generated world must contain variables and a wired program')
  const names = new Set(capsules.map(c => c.id)), incoming = new Set()
  const visit = (v, own) => {
    if (typeof v === 'string') { if (v !== own && names.has(v)) incoming.add(v) }
    else if (v && typeof v === 'object') Object.values(v).forEach(x => visit(x, own))
  }
  capsules.forEach(c => visit(c, c.id))
  const leaves = capsules.filter(c => !incoming.has(c.id))
  assert(leaves.length, 'generated world must contain independently deletable leaves')
  const kinds = ['replace', 'new', 'delete', 'shape', 'unknown', 'revision', 'duplicate', 'type', 'logic', 'delete-used', 'text', 'home', 'cross-read', 'shared-text', 'envelope', 'inherit', 'unknown-reference']
  const cases = Array.from({ length: 204 }, (_, i) => {
    const kind = kinds[i % kinds.length]
    const original = kind === 'logic' ? program : kind === 'text' ? variable : capsules[(i * 31) % capsules.length]
    const c = structuredClone(original)
    c.revision++
    c.text.description += ` Trial ${i} retains a useful description.`
    const d = { schema: 'capsuleer/change-set@1', id: `incremental.trial${i}`, made_by: { kind: 'agent', id: 'worldgen' },
      intent: `Check incremental equivalence for ${kind} trial ${i}.`, base_world_revision: 0, check_only: true,
      put: [{ capsule: c, replaces_revision: original.revision }], delete: [], text: {} }
    if (kind === 'new') {
      const fresh = structuredClone(variable)
      fresh.id = `${variable.owner.id}.incremental_${i}`
      delete fresh.home
      fresh.revision = 1
      d.put = [{ capsule: fresh, replaces_revision: null }]
    }
    if (kind === 'delete' || kind === 'delete-used') {
      d.put = []
      const target = kind === 'delete-used' ? program : leaves[i % leaves.length]
      d.delete = [{ id: target.id, revision: target.revision }]
    }
    if (kind === 'shape') { c.revision = 'bad'; d.put.push({ capsule: structuredClone(variable), replaces_revision: variable.revision }) }
    if (kind === 'unknown') c.type.id = `absent_type_${i}`
    if (kind === 'revision') d.put[0].replaces_revision = c.revision + 2
    if (kind === 'duplicate') d.put.push(structuredClone(d.put[0]))
    if (kind === 'type') {
      d.put[0] = { capsule: structuredClone(variable), replaces_revision: variable.revision }
      d.put[0].capsule.revision++
      d.put[0].capsule.logic.op.value_type = { kind: 'bool' }
      d.put[0].capsule.logic.op.value = 'not a boolean'
    }
    if (kind === 'logic') c.wires.push(structuredClone(c.wires[0]))
    if (kind === 'text') c.text.intent = 'TODO replace this intent'
    if (kind === 'home') c.home = { capsule: program.id, host: 'missing_host' }
    if (kind === 'cross-read') {
      const changed = structuredClone(variable)
      changed.revision++
      changed.logic.op.value_type = { kind: 'int', min: 0, max: 10 }
      changed.logic.op.value = 3
      d.put = [{ capsule: changed, replaces_revision: variable.revision }]
    }
    if (kind === 'shared-text') d.text = { 'en-GB': { [variable.text.title_key]: variable.text.intent } }
    if (kind === 'envelope') d.put = 'not a put array'
    if (kind === 'inherit') {
      const inherited = structuredClone(program)
      inherited.revision++
      delete inherited.logic
      d.put = [{ capsule: inherited, replaces_revision: program.revision }]
    }
    if (kind === 'unknown-reference') c.home = { capsule: `unknown_capsule_${i}`, host: 'children' }
    return { kind, change: d }
  })
  // Aim each refusal/selection boundary at the prose shortcut as well. The
  // original probes remain first so their phase-coverage checks stay meaningful.
  for (const trial of cases.slice(0, kinds.length)) {
    const combined = structuredClone(trial)
    combined.kind = `prose-plus-${trial.kind}`
    combined.change.id += '.prose'
    if (!Array.isArray(combined.change.put)) {
      combined.change.put = []
      combined.change.base_world_revision = 'invalid revision'
    }
    const prose = structuredClone(program)
    prose.revision++
    prose.text.description += ' This replacement changes only the explanation.'
    combined.change.put.push({ capsule: prose, replaces_revision: program.revision })
    cases.push(combined)
  }
  return cases
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [n, directory] = process.argv.slice(2)
  assert(n && directory && process.argv.length === 4, 'usage: change-sets.mjs SIZE DIRECTORY')
  mkdirSync(directory, { recursive: true })
  writeWorld(join(directory, 'world'), Number(n))
  writeFileSync(join(directory, 'trials.json'), JSON.stringify(trials(Number(n))) + '\n')
}
