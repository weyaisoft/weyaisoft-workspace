// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0012 ARC-0018 IMP-0022 TST-0009
// Checks the renderer input contracts in schemas/renderers/: one per catalogue renderer and no other, each valid
// against renderer-props.schema.json; every valid example capsule's content.props passes its renderer's contract;
// each refused props example and refused contract fails for its stated reason.
//   node capsuleer-schemas/renderer-props.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
// Importing validate.mjs also audits every top-level schema, renderer-props.schema.json included, against its subset.
import { BASE, VALID, ROOT, canonical, newWorld, load, meaning } from './validate.mjs'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const jsonIn = dir => readdirSync(dir).filter(f => f.endsWith('.json')).sort()
const EXAMPLES = join(ROOT, 'examples/renderer-props'), CONTRACTS = join(ROOT, 'schemas/renderers')

// validate.mjs's JSON Schema subset, the same keywords with the same meaning; it doesn't export its checker.
const schemas = new Map(jsonIn(join(ROOT, 'schemas')).filter(f => f !== 'index.json').map(f => read(join(ROOT, 'schemas', f))).map(s => [s.$id, s]))
const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v
const same = (a, b) => canonical(a) === canonical(b)
function resolve(ref, base) {
  const [uri, frag] = ref.split('#'), doc = uri ? schemas.get(uri) : base
  if (!doc) throw Error(`unknown schema ${uri}`)
  let node = doc
  for (const part of (frag ?? '').split('/').filter(Boolean)) node = node?.[part]
  if (node === undefined) throw Error(`unresolved $ref ${ref}`)
  return { node, base: doc }
}
function check(s, v, path, base, errs) {
  if (s === true || s === undefined) return
  if (s === false) return errs.push(`${path}: not allowed`)
  if (s.$ref) { const r = resolve(s.$ref, base); check(r.node, v, path, r.base, errs) }
  if (s.type) {
    const t = typeOf(v), want = [].concat(s.type)
    if (!want.some(w => w === t || (w === 'number' && t === 'integer'))) return errs.push(`${path}: expected ${want.join('|')}, got ${t}`)
  }
  if ('const' in s && !same(s.const, v)) errs.push(`${path}: must be ${JSON.stringify(s.const)}`)
  if (s.enum && !s.enum.some(e => same(e, v))) errs.push(`${path}: ${JSON.stringify(v)} is not one of ${JSON.stringify(s.enum)}`)
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) errs.push(`${path}: below ${s.minimum}`)
    if (s.maximum !== undefined && v > s.maximum) errs.push(`${path}: above ${s.maximum}`)
  }
  if (typeof v === 'string') {
    const n = [...v].length
    if (s.minLength !== undefined && n < s.minLength) errs.push(`${path}: shorter than ${s.minLength}`)
    if (s.maxLength !== undefined && n > s.maxLength) errs.push(`${path}: longer than ${s.maxLength}`)
    if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) errs.push(`${path}: ${JSON.stringify(v)} does not match ${s.pattern}`)
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) errs.push(`${path}: fewer than ${s.minItems} items`)
    if (s.maxItems !== undefined && v.length > s.maxItems) errs.push(`${path}: more than ${s.maxItems} items`)
    if (s.uniqueItems && new Set(v.map(canonical)).size !== v.length) errs.push(`${path}: items repeat`)
    if (s.items) v.forEach((x, i) => check(s.items, x, `${path}[${i}]`, base, errs))
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v)
    if (s.minProperties !== undefined && keys.length < s.minProperties) errs.push(`${path}: fewer than ${s.minProperties} fields`)
    if (s.maxProperties !== undefined && keys.length > s.maxProperties) errs.push(`${path}: more than ${s.maxProperties} fields`)
    for (const r of s.required ?? []) if (!(r in v)) errs.push(`${path}: missing "${r}"`)
    for (const k of keys) {
      if (s.propertyNames) check(s.propertyNames, k, `${path}{${k}}`, base, errs)
      if (s.properties && k in s.properties) { check(s.properties[k], v[k], `${path}.${k}`, base, errs); continue }
      const pat = Object.entries(s.patternProperties ?? {}).find(([p]) => new RegExp(p, 'u').test(k))
      if (pat) { check(pat[1], v[k], `${path}.${k}`, base, errs); continue }
      if (s.additionalProperties === false) errs.push(`${path}: unknown field "${k}"`)
      else if (typeof s.additionalProperties === 'object') check(s.additionalProperties, v[k], `${path}.${k}`, base, errs)
    }
  }
  for (const sub of s.allOf ?? []) check(sub, v, path, base, errs)
  if (s.anyOf && !s.anyOf.some(sub => { const e = []; check(sub, v, path, base, e); return !e.length })) errs.push(`${path}: matches none of anyOf`)
  if (s.oneOf) {
    const results = s.oneOf.map(sub => { const e = []; check(sub, v, path, base, e); return e })
    const ok = results.filter(e => !e.length).length
    if (ok !== 1) errs.push(ok ? `${path}: matches ${ok} of oneOf` : `${path}: matches none of oneOf (closest: ${results.sort((a, b) => a.length - b.length)[0][0]})`)
  }
  if (s.not) { const e = []; check(s.not, v, path, base, e); if (!e.length) errs.push(`${path}: must not match`) }
}
const format = schemas.get('urn:capsuleer:renderer-props:1')
const checkContract = (contract, label) => { const errs = []; check(format, contract, label, format, errs); return errs }

// A capsule's content.props against its renderer's contract. No contract takes props yet, so the only refusal there
// can be is a prop the contract doesn't name. The first contract that takes props also needs the missing-required and
// value-type checks (with validate.mjs's value checker), and this refuses to pass until they're added.
function checkProps(contract, props) {
  assert.equal(Object.keys(contract.props).length, 0, `${contract.renderer} takes props; add the required and value-type checks`)
  return Object.keys(props).map(name => `${contract.renderer}: unknown prop ${name}`)
}

const world = newWorld(), loadErrors = []
load([...BASE, ...VALID], world, loadErrors)
assert.deepEqual([...loadErrors, ...meaning(world)], [], 'the valid examples load as one world')

// One contract per catalogue renderer, named after it, for its catalogue version, and no other.
const contracts = new Map()
for (const file of jsonIn(CONTRACTS)) {
  const contract = read(join(CONTRACTS, file))
  assert.deepEqual(checkContract(contract, file), [], `${file} is a valid contract`)
  assert.equal(file, `${contract.renderer}.json`, `${file} is named after its renderer`)
  const renderer = world.renderers.get(contract.renderer)
  assert(renderer, `${file} is for a catalogue renderer`)
  assert.equal(contract.version, renderer.version, `${file} is for the catalogue version of ${contract.renderer}`)
  contracts.set(contract.renderer, contract)
}
assert.deepEqual([...contracts.keys()].sort(), [...world.renderers.keys()].sort(), 'every catalogue renderer has a contract')

// Every valid example capsule's props pass its renderer's contract (no example sets content.props yet).
const used = new Map()
for (const c of world.capsules.values()) {
  const renderer = world.types.get(c.type.id).renderer
  assert.deepEqual(checkProps(contracts.get(renderer), c.content?.props ?? {}), [], `${c.id} props pass the ${renderer} contract`)
  used.set(renderer, (used.get(renderer) ?? 0) + 1)
}

// Refused props and refused contracts each fail for their stated reason.
const refusedProps = jsonIn(join(EXAMPLES, 'invalid'))
for (const name of refusedProps) {
  const spec = read(join(EXAMPLES, 'invalid', name)), errs = checkProps(contracts.get(spec.renderer), spec.props)
  assert(errs.some(e => e.includes(spec.expect)), `${name} is refused with "${spec.expect}"; got ${JSON.stringify(errs)}`)
}
// A refused contract's fix (JSON Pointer changes) makes it valid, so it fails only for its stated flaw.
const refusedContracts = jsonIn(join(EXAMPLES, 'invalid-contracts'))
for (const name of refusedContracts) {
  const spec = read(join(EXAMPLES, 'invalid-contracts', name)), errs = checkContract(spec.contract, name)
  assert(errs.some(e => e.includes(spec.expect)), `${name} is refused with "${spec.expect}"; got ${JSON.stringify(errs)}`)
  const fixed = structuredClone(spec.contract)
  for (const change of spec.fix) {
    const keys = change.path.split('/').slice(1).map(p => p.replaceAll('~1', '/').replaceAll('~0', '~'))
    const last = keys.pop(), parent = keys.reduce((node, key) => node[key], fixed)
    if (change.remove) delete parent[last]; else parent[last] = change.value
  }
  assert.deepEqual(checkContract(fixed, name), [], `${name} passes once fixed`)
}
const unused = [...contracts.keys()].filter(r => !used.has(r)).sort()
console.log(`PASS renderer contracts: ${contracts.size} renderers, ${world.capsules.size} example capsules (no example uses ${unused.join(', ')}), ${refusedProps.length} refused props and ${refusedContracts.length} refused contracts`)
