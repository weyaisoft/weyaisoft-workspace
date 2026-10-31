// trace: BRN-0007 BRN-0025 REQ-0024 ARC-0011 TST-0007 REQ-0007 REQ-0011 REQ-0012 REQ-0014
// trace: IMP-0008 REQ-0025 REQ-0026
// trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0027 BRN-0028 BRN-0030 BRN-0038
// Ticket 1748: the same changed capsule must give the same ordered hints in both checkers.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const [binary, root, only] = process.argv.slice(2)
assert(binary && root, 'usage: nearest_names.mjs CAPC SCHEMA_DIRECTORY [CASE]')
const { BASE, VALID, newWorld, load, meaning, checkChangeSet, structure } = await import(pathToFileURL(join(resolve(root), 'validate.mjs')))
const here = fileURLToPath(new URL('.', import.meta.url))
const catalogue = join(here, 'nearest-name-catalogue.json')
const cases = JSON.parse(readFileSync(join(here, 'nearest-name-cases.json'), 'utf8'))
// Lead decision, 2026-10-31: every kind retains the op policy, with no distance cut-off.
const distantNearest = {
  event: ['gesture.resize', 'nearestnames.eventz', 'alerts.alert'],
  effect: ['nearestnames.effectz', 'nearestnames.effectaa', 'nearestnames.effectab'],
  type: ['nearestnames.typez', 'acme.heatmap', 'app'],
}
const world = newWorld(), errors = []
load([...BASE, ...VALID, catalogue], world, errors)
world.changeSets = []
assert.deepEqual([...errors, ...meaning(world)], [], 'the catalogue and baseline are valid before mutations')
const temporary = mkdtempSync(join(tmpdir(), 'nearest-names-'))
try {
  const probes = cases.flatMap(c => c.inherited ? [{ ...c, label: c.name }] : [
    { ...c, label: c.name },
    { ...c, label: `distant_${c.name}`, wrong: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', nearest: c.name.startsWith('emit')
      ? ['nearestnames.eventz', 'alerts.alert', 'lifetimes.finished']
      : c.name === 'secret_effect' ? ['relayuse.post_a', 'relayuse.post_b', 'vault.post_status'] : distantNearest[c.kind] },
  ])
  assert(!only || probes.some(c => c.label === only), `unknown case ${only}`)
  for (const c of probes.filter(c => !only || c.label === only)) {
    const capsule = structuredClone(world.capsules.get(c.capsule))
    if (c.flags) Object.assign(capsule.logic.op, c.flags)
    delete capsule.label
    const keys = c.pointer.split('/').slice(1), key = keys.pop()
    keys.reduce((v, k) => v[k], capsule)[key] = c.wrong
    if (c.inherited) {
      capsule.type.id = 'nearestnames.typez'
      delete capsule.logic
    }
    const revision = capsule.revision++
    const change = { schema: 'capsuleer/change-set@1', id: 'nearestnames.change',
      made_by: { kind: 'package', id: 'nearestnames' }, intent: 'Check nearest catalogue names without accepting an unknown name.',
      base_world_revision: 0, check_only: true, put: [{ capsule, replaces_revision: revision }], delete: [], text: {} }
    const path = join(temporary, `${c.label}.json`)
    assert.deepEqual(structure(change, path), [], c.label)
    writeFileSync(path, JSON.stringify(change))
    const reference = checkChangeSet(world, change, path)
    const start = c.kind === 'type' ? `type ${c.wrong} does not exist`
      : c.name === 'secret_effect' ? `secret names unknown effect action ${c.wrong}`
      : c.kind === 'effect' ? `effect names unknown action ${c.wrong}`
      : `${c.name === 'transition' ? 'machine transition' : c.name.startsWith('emit') ? 'emit' : c.name} names unknown event ${c.wrong}`
    const message = reference.find(e => e.includes(`: ${start}`))
    assert(message, `${c.label}: original reference refusal is retained: ${reference.join('; ')}`)
    const listed = /\(nearest: ([^)]*)\)/.exec(message)?.[1]
    const suggested = listed === undefined ? [] : listed.split(', ')
    if (c.name.startsWith('emit')) for (const name of suggested) {
      const event = world.events.get(name)
      assert(event.raised_by.includes('logic'), `${c.label}: emit must never suggest a renderer/engine-only event: ${name}`)
      assert(!event.needs_approval || capsule.logic?.op?.needs_approval, `${c.label}: emit must preserve the event's approval requirement: ${name}`)
    }
    if (c.nearest) assert.deepEqual(suggested, c.nearest, `${c.label}: reference nearest first, lexical ties, three hints even for distant names`)
    else {
      assert.equal(suggested[0], c.first, `${c.label}: reference suggests the closest catalogue name`)
      assert(suggested.length <= 3)
    }
    const result = spawnSync(binary, ['check', '--schemas', resolve(root), catalogue, path], { encoding: 'utf8', windowsHide: true })
    assert.ifError(result.error)
    assert.equal(result.status, 1, `${c.label}: capc still refuses: ${result.stderr}`)
    const diagnostics = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
    const diagnostic = diagnostics.find(d => d.capsule === c.capsule && d.path === `${path}.put[0].capsule${c.path}`)
    assert(diagnostic, `${c.label}: original field path is retained: ${result.stdout}`)
    assert.equal(diagnostic.phase, 'resolve')
    assert.equal(diagnostic.code, 'R_UNKNOWN_NAME')
    assert(diagnostic.message.startsWith(`unknown ${c.kind} ${c.wrong}`))
    assert.deepEqual(diagnostic.nearest, suggested, `${c.label}: native/reference suggestion parity`)
    console.log(`PASS ${c.label}: refusal retained; ordered nearest ${JSON.stringify(suggested)}`)
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
