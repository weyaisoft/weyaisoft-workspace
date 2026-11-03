// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0023 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0012 ARC-0018 IMP-0022 TST-0009
// Checks the renderer contract table (schemas/renderer-contracts.json): one contract per catalogue renderer and no
// other, valid against renderer-props.schema.json; every valid example capsule's content.props passes its renderer's
// contract; props are checked against a contract's inputs (unknown, missing required, value type, defaults), shown with
// a synthetic contract that has inputs; each refused props example and refused contract fails for its stated reason.
//   node capsuleer-schemas/renderer-props.test.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
// Importing validate.mjs also audits every top-level schema, the two renderer contract files included, against its subset.
import { BASE, VALID, ROOT, canonical, newWorld, load, add, meaning } from './validate.mjs'
import { assertIntendedBranches } from './oneof-cases.mjs'
import { intendedAlternative } from './oneof.mjs'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const jsonIn = dir => readdirSync(dir).filter(f => f.endsWith('.json')).sort()
const EXAMPLES = join(ROOT, 'examples/renderer-props')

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
    if (ok > 1) errs.push(`${path}: matches ${ok} of oneOf`)
    else if (!ok) {
      const intended = intendedAlternative(s.oneOf, v, base, resolve, same)
      const closest = intended === undefined ? results.sort((a, b) => a.length - b.length)[0] : results[intended]
      errs.push(`${path}: matches none of oneOf (closest: ${closest[0]})`)
    }
  }
  if (s.not) { const e = []; check(s.not, v, path, base, e); if (!e.length) errs.push(`${path}: must not match`) }
}
const format = schemas.get('urn:capsuleer:renderer-props:1')
// Ticket 1606: a oneOf miss names the branch capc names (oneof-cases.mjs).
const oneOfCases = assertIntendedBranches(check, 'renderer props checker')

// A value against a value type, by validate.mjs's own value checker. It runs that checker on a capsule's setting
// values, so a probe world gets one setting with the value type and one capsule holding the value, and only that
// capsule's errors for that setting are kept. validate.mjs doesn't export the checker, and this ticket doesn't change it.
const baseWorld = newWorld(), baseErrors = []
load(BASE, baseWorld, baseErrors)
assert.deepEqual(baseErrors, [], 'the catalogue loads')
const PROBE_SETTING = 'content.renderer_props_probe', PROBE = 'renderer_props.probe'
const template = baseWorld.settings.values().next().value
function valueErrors(valueType, value, path) {
  const world = structuredClone(baseWorld), errs = []
  world.settings.set(PROBE_SETTING, { ...structuredClone(template), id: PROBE_SETTING, group: 'content', value_type: valueType })
  add(world, { schema: 'capsuleer/capsule@1', id: PROBE, type: { id: 'panel', version: world.types.get('panel').version }, revision: 1,
    owner: { kind: 'system', id: 'capsuleer' }, origin: { made_by: { kind: 'system', id: 'capsuleer' }, created_ms: 1793059200000 },
    text: { title_key: 'capsule.menus.default.title', intent: 'Holds one renderer prop value for the value checker.', description: 'A probe capsule whose one setting value is the renderer prop value being checked.' },
    values: { [PROBE_SETTING]: value } }, errs, 'probe')
  assert.deepEqual(errs, [], 'the probe capsule loads')
  const prefix = `capsule ${PROBE} (probe) ${PROBE_SETTING}`
  return meaning(world).filter(e => e.startsWith(prefix)).map(e => path + e.slice(prefix.length))
}

// A contract (or a whole table) against the format, then every optional input's default against its value type.
function checkContracts(node, ref, label) {
  const errs = []
  check({ $ref: ref }, node, label, format, errs)
  if (errs.length) return errs
  const contracts = ref === '#/$defs/Contract' ? { [label]: node } : Object.fromEntries(Object.entries(node.renderers).map(([id, c]) => [`${label}.renderers.${id}`, c]))
  for (const [where, contract] of Object.entries(contracts)) for (const [name, input] of Object.entries(contract.props))
    if (!input.required) errs.push(...valueErrors(input.value_type, input.default, `${where}.props.${name}.default`))
  return errs
}

// A capsule's content.props against its renderer's contract: no prop the contract doesn't name, every required input
// given, every value fitting its input's value type. Optional inputs left out take their defaults.
function checkProps(renderer, contract, props) {
  const errs = [], resolved = {}
  for (const name of Object.keys(props)) if (!Object.hasOwn(contract.props, name)) errs.push(`${renderer}: unknown prop ${name}`)
  for (const [name, input] of Object.entries(contract.props)) {
    if (Object.hasOwn(props, name)) { errs.push(...valueErrors(input.value_type, props[name], `${renderer}.${name}`)); resolved[name] = props[name] }
    else if (input.required) errs.push(`${renderer}: missing required prop ${name}`)
    else resolved[name] = input.default
  }
  return { errs, resolved }
}

const world = newWorld(), loadErrors = []
load([...BASE, ...VALID], world, loadErrors)
assert.deepEqual([...loadErrors, ...meaning(world)], [], 'the valid examples load as one world')

// The catalogue table: one contract per catalogue renderer, keyed by its id, for its catalogue version, and no other.
const catalogue = read(join(ROOT, 'schemas/renderer-contracts.json'))
assert.deepEqual(Object.keys(catalogue).sort(), ['$id', '$schema', 'const', 'description', 'title'], 'renderer-contracts.json is the table as a const')
const tables = { catalogue: catalogue.const, 'synthetic-contracts.json': read(join(EXAMPLES, 'synthetic-contracts.json')) }
for (const [name, table] of Object.entries(tables)) assert.deepEqual(checkContracts(table, '#', name), [], `${name} is a valid contract table`)
const contracts = tables.catalogue.renderers
assert.deepEqual(Object.keys(contracts).sort(), [...world.renderers.keys()].sort(), 'every catalogue renderer has a contract, and only those')
for (const [id, contract] of Object.entries(contracts)) assert.equal(contract.version, world.renderers.get(id).version, `${id} contract is for its catalogue version`)
const synthetic = Object.keys(tables['synthetic-contracts.json'].renderers)
assert(synthetic.every(id => !world.renderers.has(id)) && synthetic.some(id => Object.keys(tables['synthetic-contracts.json'].renderers[id].props).length),
  'the synthetic contracts have inputs and are for no catalogue renderer')

// Every valid example capsule's props pass its renderer's contract (no example sets content.props yet).
const used = new Map()
for (const c of world.capsules.values()) {
  const renderer = world.types.get(c.type.id).renderer
  if (renderer === undefined) continue // a type with no renderer (a named layout) is never drawn and has no contract
  assert.deepEqual(checkProps(renderer, contracts[renderer], c.content?.props ?? {}).errs, [], `${c.id} props pass the ${renderer} contract`)
  used.set(renderer, (used.get(renderer) ?? 0) + 1)
}

// Props examples against the catalogue table or the synthetic one: valid ones resolve with their defaults, refused
// ones fail for their stated reason.
const contractFor = spec => tables[spec.table ?? 'catalogue'].renderers[spec.renderer]
const validProps = jsonIn(join(EXAMPLES, 'valid'))
for (const name of validProps) {
  const spec = read(join(EXAMPLES, 'valid', name)), result = checkProps(spec.renderer, contractFor(spec), spec.props)
  assert.deepEqual(result.errs, [], `${name} passes`)
  assert.deepEqual(result.resolved, spec.resolved, `${name} resolves to its inputs and defaults`)
}
const refusedProps = jsonIn(join(EXAMPLES, 'invalid')).filter(f => f !== 'expect.json') // expect.json pins the checkers' reasons (validate.mjs)
for (const name of refusedProps) {
  const spec = read(join(EXAMPLES, 'invalid', name)), { errs } = checkProps(spec.renderer, contractFor(spec), spec.props)
  assert(errs.some(e => e.includes(spec.expect)), `${name} is refused with "${spec.expect}"; got ${JSON.stringify(errs)}`)
}
// A refused contract's fix (JSON Pointer changes) makes it valid, so it fails only for its stated flaw.
const refusedContracts = jsonIn(join(EXAMPLES, 'invalid-contracts'))
// Ticket 1606: the reason each refused contract's oneOf miss names, which capc names too (crates/capsule-compiler/tests/
// renderer_props.rs). required: false picks the optional input's branch, so optional-without-default's reason is its
// missing default, not the required branch's "must be true". The other misses keep their reason: required-with-default's
// discriminator picks the branch with the fewest errors anyway, and the rest have no unique discriminator.
const ONE_OF_REASONS = {
  'optional-without-default.json': ['.props.key: missing "default"', '.props.key.required: must be true'],
  'no-props-unstated.json': [': missing "no_props"'],
  'required-with-default.json': ['.props.key: unknown field "default"'],
  'unknown-value-type.json': ['.props.key.value_type.kind: must be "date"'],
}
for (const name of refusedContracts) {
  const spec = read(join(EXAMPLES, 'invalid-contracts', name)), errs = checkContracts(spec.contract, '#/$defs/Contract', name)
  assert(errs.some(e => e.includes(spec.expect)), `${name} is refused with "${spec.expect}"; got ${JSON.stringify(errs)}`)
  const [reason, not] = ONE_OF_REASONS[name] ?? []
  if (errs.some(e => e.includes(' of oneOf'))) assert(reason, `${name}: its oneOf miss's reason is listed in ONE_OF_REASONS`)
  if (reason) assert(errs.some(e => e.includes(name + reason)), `${name} names "${reason}"; got ${JSON.stringify(errs)}`)
  if (not) assert(!errs.some(e => e.includes(name + not)), `${name} doesn't name "${not}"; got ${JSON.stringify(errs)}`)
  const fixed = structuredClone(spec.contract)
  for (const change of spec.fix) {
    const keys = change.path.split('/').slice(1).map(p => p.replaceAll('~1', '/').replaceAll('~0', '~'))
    const last = keys.pop(), parent = keys.reduce((node, key) => node[key], fixed)
    if (change.remove) delete parent[last]; else parent[last] = change.value
  }
  assert.deepEqual(checkContracts(fixed, '#/$defs/Contract', name), [], `${name} passes once fixed`)
}
const unused = Object.keys(contracts).filter(r => !used.has(r)).sort()
console.log(`PASS renderer contracts: ${Object.keys(contracts).length} renderers, ${world.capsules.size} example capsules (no example uses ${unused.join(', ')}), ${validProps.length} valid and ${refusedProps.length} refused props, ${refusedContracts.length} refused contracts, ${oneOfCases} oneOf branch cases`)
