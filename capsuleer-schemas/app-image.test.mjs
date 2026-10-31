// trace: REQ-0008 REQ-0009 REQ-0010 REQ-0015 ARC-0013 IMP-0011 TST-0022
// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0023 REQ-0024 ARC-0011 IMP-0009 TST-0007
// trace: ARC-0018 BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0023 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0039 IMP-0022 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0026
// Checks the app image schema on its examples: each valid image passes, is canonical, matches the world it was built
// from and every source it names exists there; each refused image fails for its stated reason.
//   node capsuleer-schemas/app-image.test.mjs
// trace: ARC-0009 ARC-0012
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// Importing validate.mjs also audits every schema, the image schema included, against its keyword subset.
import { BASE, ROOT, canonical, newWorld, load, meaning, effectiveOp, checkChangeSet } from './validate.mjs'
import { assertIntendedBranches } from './oneof-cases.mjs'
import { intendedAlternative } from './oneof.mjs'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const jsonIn = dir => readdirSync(dir).filter(f => f.endsWith('.json')).sort()
const IMAGES = join(ROOT, 'examples/app-image')
// Each valid image is built from its world: the catalogue and core with these valid examples.
const WORLDS = {
  'alerts-and-errors.json': ['logic-script', 'error-handling', 'text.en-GB'],
  'damp-and-loop.json': ['program-damp', 'rule-gate', 'rule-minimum', 'cell-family', 'cell-humidity', 'loop-exits-effects', 'text.en-GB'],
  'machines.json': ['state-machines'],
  'confidential-ports.json': ['observability', 'table-rooms', 'text.en-GB', 'keymap-tables', 'menu-tables', 'page-rooms', 'menu-layout', 'menu-place'],
  'package-units.json': ['package-acme', 'text.en-GB'],
}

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
const imageSchema = schemas.get('urn:capsuleer:app-image:1')
// Every declared port field has a slot in the resolved image, with identical confidentiality semantics.
const capsulePort = schemas.get('urn:capsuleer:capsule:1').$defs.Port
assert.deepEqual(imageSchema.$defs.Port.properties.secret, capsulePort.properties.secret)
assert.deepEqual(Object.keys(capsulePort.properties).filter(k => !Object.hasOwn(imageSchema.$defs.Port.properties, k)), [])
const checkImage = (image, label) => { const errs = []; check(imageSchema, image, label, imageSchema, errs); return errs }
// Ticket 1606: a oneOf miss names the branch capc names (oneof-cases.mjs).
const oneOfCases = assertIntendedBranches(check, 'app image checker')
{
  for (const change of [
    c => { delete c.execution },
    c => { delete c.execution.op.max_effects },
    c => { c.execution.op.max_effects = -1 },
    c => { delete c.execution.source },
  ]) {
    const image = read(join(IMAGES, 'valid', 'alerts-and-errors.json'))
    change(image.capsules['alerts.on_alert'])
    assert(checkImage(image, 'execution').length, 'missing or malformed execution metadata is refused')
  }
}

// JSON Pointer (RFC 6901), for the refused images' changes and for checking sources.
const steps = pointer => pointer.split('/').slice(1).map(p => p.replaceAll('~1', '/').replaceAll('~0', '~'))
const at = (doc, pointer) => steps(pointer).reduce((node, key) => node?.[key], doc)
// A catalogue, type or package source steps into a list by an entry's name or id (NamedPointer), which must match
// exactly one entry; a step of digits is never a position there.
function atNamed(doc, pointer) {
  return steps(pointer).reduce((node, key) => {
    if (!Array.isArray(node)) return node?.[key]
    const found = node.filter(entry => entry?.name === key || entry?.id === key)
    assert(found.length <= 1, `${pointer}: ${key} names ${found.length} entries`)
    return found[0]
  }, doc)
}

const settingsDoc = read(join(ROOT, 'catalogue/settings.json')), core = read(join(ROOT, 'catalogue/core.json'))
const sortedCanonical = list => [...list].sort((a, b) => canonical(a) < canonical(b) ? -1 : canonical(a) > canonical(b) ? 1 : 0)
const wireKeys = wires => sortedCanonical(wires.map(w => [w.from.capsule, w.from.port, w.to.capsule, w.to.port]))

// The image carries each capsule's declaration as the capsule schema defines it, so every capsule field is carried.
// Each field must also be named in DeclarationFields, which says whether it needs a compiled, pinned form: a field the
// capsule schema gains fails here until someone decides how the image carries it.
const CAPSULE = 'urn:capsuleer:capsule:1'
const unlisted = capsuleSchema => Object.keys(capsuleSchema.properties).filter(field => !Object.hasOwn(imageSchema.$defs.DeclarationFields.properties, field))
assert.deepEqual(unlisted(schemas.get(CAPSULE)), [], 'every capsule schema field says how the image carries it (app-image.schema.json DeclarationFields)')
assert.deepEqual(Object.keys(imageSchema.$defs.DeclarationFields.properties).filter(f => !Object.hasOwn(schemas.get(CAPSULE).properties, f)), [], 'DeclarationFields names only capsule schema fields')
assert.deepEqual(imageSchema.$defs.Capsule.properties.declaration.$ref, CAPSULE, 'the declaration is checked by the capsule schema itself')
{
  // A future schema field is carried by the declaration with no change to the image schema, and
  // flagged until DeclarationFields names it.
  const original = schemas.get(CAPSULE), grown = structuredClone(original)
  grown.properties.future_field = { type: 'object', properties: { level: { enum: ['info', 'debug'] } } }
  const image = read(join(IMAGES, 'valid', 'damp-and-loop.json'))
  image.capsules['monitor.damp'].declaration.future_field = { level: 'debug' }
  assert(checkImage(image, 'grown').length, 'today\'s capsule schema refuses the unknown future field')
  schemas.set(CAPSULE, grown)
  try {
    assert.deepEqual(checkImage(image, 'grown'), [], 'once the capsule schema has the field, the image carries it unchanged')
    assert.deepEqual(unlisted(grown), ['future_field'], 'and the new field is flagged until DeclarationFields names it')
  } finally { schemas.set(CAPSULE, original) }
}

// built_against.schema_index: a sha256 over the sorted $ids of the schemas an image is checked against, each listed in
// schemas/index.json: the image schema, every schema validate.mjs checks a value of one of the image's value-type
// kinds against (KIND_SCHEMAS: a keymap value against the keymap schema, say), and every schema those reach through
// $ref. A schema the image doesn't use (the renderer contracts, or the keymap schema for an image with no keymap
// value) can be added or bumped without touching the image; a new major version of one it uses can't.
const ESC = k => k.replaceAll('~', '~0').replaceAll('/', '~1')
// Observe the reference checker's private schema map through its synchronous Map lookups.
// World lookups have ordinary IDs; schema lookups return documents carrying a schema $id.
function schemaLookups(run) {
  const get = Map.prototype.get, ids = new Set()
  try {
    Map.prototype.get = function (key) {
      const value = get.call(this, key)
      if (typeof key === 'string' && key.startsWith('urn:capsuleer:') && typeof value?.$id === 'string') ids.add(value.$id)
      return value
    }
    return { ids, result: run() }
  } finally { Map.prototype.get = get }
}
function kindSchemas(samples) {
  const probe = (kind, value) => schemaLookups(() => {
    const world = newWorld()
    world.settings.set('content.probe', { id: 'content.probe', group: 'content', value_type: { kind }, default: value })
    return meaning(world)
  })
  // meaning also loads schemas for the surrounding world. A scalar control removes those shared lookups.
  const control = probe('bool', false), table = {}
  for (const [kind, value] of Object.entries(samples)) {
    const observed = probe(kind, value)
    assert.deepEqual(observed.result, control.result, `${kind}: sample adds no validation errors`)
    table[kind] = [...observed.ids].filter(id => !control.ids.has(id)).sort()
  }
  return table
}
const KIND_SAMPLES = {
  keymap: { bindings: [{ scope: 'focused', trigger: { kind: 'chord', chord: { key: 'h' } }, target: { kind: 'action', action: 'help' } }] },
  menu: { items: [{ kind: 'action', action: 'help' }] },
  style: { base: { text_colour: '#123456' } },
}
const KIND_SCHEMAS = kindSchemas(KIND_SAMPLES)
assert.deepEqual(KIND_SCHEMAS.keymap, ['urn:capsuleer:keymap:1'], 'validate.mjs checks keymap values against the keymap schema')
assert.deepEqual(KIND_SCHEMAS.menu, ['urn:capsuleer:menu:1'], 'validate.mjs checks menu values against the menu schema')
assert.deepEqual(KIND_SCHEMAS.style, ['urn:capsuleer:design:1'], 'style checks load the design schema through their helper')
// JSON inputs with either line ending produce the same observed dependencies. No source text is inspected.
for (const eol of ['\n', '\r\n']) assert.deepEqual(kindSchemas(JSON.parse(JSON.stringify(KIND_SAMPLES, null, 2).replaceAll('\n', eol))), KIND_SCHEMAS)
{
  const get = Map.prototype.get, failure = new Error('probe failure')
  assert.throws(() => schemaLookups(() => { throw failure }), error => error === failure)
  assert.equal(Map.prototype.get, get, 'lookup observation restores Map.get even when a check throws')
}
// kinds: the value-type kinds among the image's values (imageKinds); kindSchemas lets a regression bump one.
function schemaIndexDigest(set, kinds, kindSchemas = KIND_SCHEMAS) {
  const reached = new Set(), pending = ['urn:capsuleer:app-image:1', ...[...kinds].flatMap(k => kindSchemas[k] ?? [])]
  while (pending.length) {
    const id = pending.pop()
    if (reached.has(id)) continue
    assert(set.has(id), `the image depends on ${id}, which isn't in the schema set`)
    reached.add(id)
    const walk = node => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node || typeof node !== 'object') return
      if (typeof node.$ref === 'string' && node.$ref.split('#')[0]) pending.push(node.$ref.split('#')[0])
      Object.values(node).forEach(walk)
    }
    walk(set.get(id))
  }
  return createHash('sha256').update(canonical([...reached].sort())).digest('hex')
}
const indexed = new Set(read(join(ROOT, 'schemas/index.json')).schemas.map(s => s.$id))
const INDEXED = new Map([...schemas].filter(([id]) => indexed.has(id)))
// The kinds among an image's values, walked by declared type (eachTyped) from the fields known to be typed: each
// capsule's typedFields (the same ones pins read) and every setting layer value, read by the setting's type. Data
// inside a value is read by its own declared type, never by its shape.
function imageKinds(image, settings) {
  const kinds = new Set(), add = (vt, value) => eachTyped(vt, value, '', settings, t => kinds.add(t.kind))
  const setting = id => { assert(settings.has(id), `the image sets ${id}, which the world doesn't define`); return settings.get(id).value_type }
  for (const entry of Object.values(image.capsules)) {
    Object.keys(entry.declaration.values ?? {}).forEach(setting)
    for (const [vt, value] of typedFields(entry.declaration, settings)) add(vt, value)
    for (const [id, s] of Object.entries(entry.settings ?? {})) for (const layer of Object.values(s.layers ?? {})) if ('value' in layer) add(setting(id), layer.value)
  }
  return kinds
}

// Residual references: a field whose declared meaning is a capsule (ResidualReferences in the image schema), outside
// the fields compiled with pins, needs a pins entry in its capsule's entry - keyed by the pointer to it - with that
// capsule's revision. No pin may point anywhere else. A string that merely equals a capsule id (prose, say) is no
// reference.
const REFS = imageSchema.$defs.ResidualReferences.const
// Visits a value of a value type and every value inside it, by declared type, with its pointer: through optional, list,
// map, record, union and interval types, and into the value a keymap target sets, read by that setting's own value
// type (settings: the world's settings).
function eachTyped(vt, value, path, settings, visit) {
  if (value === undefined || value === null || !vt) return
  visit(vt, value, path)
  const walk = (type, x, at) => eachTyped(type, x, at, settings, visit)
  switch (vt.kind) {
    case 'optional': walk(vt.of, value, path); break
    case 'list': if (Array.isArray(value)) value.forEach((x, i) => walk(vt.item, x, `${path}/${i}`)); break
    case 'map': for (const [k, x] of Object.entries(value)) walk(vt.value, x, `${path}/${ESC(k)}`); break
    case 'object': for (const [k, x] of Object.entries(value)) walk(vt.fields?.[k], x, `${path}/${ESC(k)}`); break
    case 'union': walk(vt.cases?.[value.case], value.value, `${path}/value`); break
    case 'interval': for (const k of ['lo', 'hi', 'best']) walk(vt.of, value[k], `${path}/${k}`); break
    case 'keymap': (value.bindings ?? []).forEach((b, i) => {
      if (b.target?.kind === 'setting' && 'value' in b.target) walk(settings.get(b.target.setting)?.value_type, b.target.value, `${path}/bindings/${i}/target/value`)
    }); break
  }
}
// The capsule references inside a value of a value type: a ref to capsule, a menu's link items, a keymap's targets.
function typedReferences(vt, value, path, found, settings) {
  eachTyped(vt, value, path, settings, (t, v, at) => {
    if (t.kind === 'ref' && t.to === 'capsule' && typeof v === 'string') found[at] = v
    if (t.kind === 'menu') {
      const items = (list, under) => (list ?? []).forEach((item, i) => {
        if (item.kind === 'menu') found[`${under}/${i}/menu`] = item.menu
        if (item.kind === 'submenu') items(item.items, `${under}/${i}/items`)
      })
      items(v.items, `${at}/items`)
    }
    if (t.kind === 'keymap') (v.bindings ?? []).forEach((b, i) => {
      for (const k of ['capsule', 'menu']) if (typeof b.target?.[k] === 'string') found[`${at}/bindings/${i}/target/${k}`] = b.target[k]
    })
  })
}
function residualReferences(declaration, world) {
  const found = {}, o = declaration.logic?.op
  for (const { ops, param, when_on } of REFS.op_params)
    if (o && ops.includes(o.name) && typeof o[param] === 'string' && (!when_on || when_on.includes(o.on))) found[`/declaration/logic/op/${param}`] = o[param]
  for (const [i, b] of (declaration.bindings ?? []).entries()) if (REFS.binding_kinds.includes(b.source?.kind)) found[`/declaration/bindings/${i}/source/ref`] = b.source.ref
  for (const [vt, value, path] of typedFields(declaration, world.settings)) typedReferences(vt, value, path, found, world.settings)
  return found
}
// The typed values a declaration carries, each with its declared type and its pointer: a setting value by the
// setting's value type, a state field's default and an op's value by their value_type. Pins and the schema digest
// both start here, so data that merely looks like a type declaration is never read as one.
function typedFields(declaration, settings) {
  const fields = [], o = declaration.logic?.op
  for (const [k, v] of Object.entries(declaration.values ?? {})) fields.push([settings.get(k)?.value_type, v, `/declaration/values/${ESC(k)}`])
  for (const [k, f] of Object.entries(declaration.state_fields ?? {})) fields.push([f.value_type, f.default, `/declaration/state_fields/${ESC(k)}/default`])
  if (o && 'value' in o) fields.push([o.value_type, o.value, '/declaration/logic/op/value'])
  return fields
}
function pinErrors(image, world) {
  const errs = []
  for (const [id, entry] of Object.entries(image.capsules)) {
    const expected = residualReferences(entry.declaration, world), pins = entry.pins ?? {}
    for (const [pointer, target] of Object.entries(expected)) {
      const revision = world.capsules.get(target)?.revision
      if (revision === undefined) errs.push(`${id}: ${pointer} names ${target}, which isn't in the world`)
      else if (!Object.hasOwn(pins, pointer)) errs.push(`${id}: ${pointer} names ${target} but has no pin`)
      else if (pins[pointer].capsule !== target || pins[pointer].revision !== revision) errs.push(`${id}: pin ${pointer} must be ${target} at revision ${revision}`)
    }
    for (const pointer of Object.keys(pins)) if (!Object.hasOwn(expected, pointer)) errs.push(`${id}: pin ${pointer} names no capsule reference`)
  }
  return errs
}

// Each valid image: passes, is written canonically and holds exactly its world, with every source resolvable.
assert.deepEqual(jsonIn(join(IMAGES, 'valid')), Object.keys(WORLDS).sort(), 'every valid image names its world')
const summary = [], worlds = new Map()
for (const [validName, files] of Object.entries(WORLDS)) {
  const bytes = readFileSync(join(IMAGES, 'valid', validName), 'utf8'), image = JSON.parse(bytes)
  assert.deepEqual(checkImage(image, validName), [], `${validName} is a valid image`)
  assert.deepEqual(image.theme, read(join(ROOT, 'themes/dark.json')), `${validName} carries every checked theme token`)
  const badTheme = structuredClone(image)
  badTheme.theme.tokens.surface.kind = 'unknown'
  assert(checkImage(badTheme, validName).some(e => e.includes('.theme.tokens.surface')), 'unknown theme token kinds are refused')
  const missingTheme = structuredClone(image)
  delete missingTheme.theme
  assert(checkImage(missingTheme, validName).some(e => e.includes('missing "theme"')), 'an image needs its theme')
  assert.equal(bytes, canonical(image) + '\n', `${validName} is canonical JSON with one closing line feed`)

  const world = newWorld(), loadErrors = []
  load([...BASE, ...files.map(name => join(ROOT, 'examples/valid', `${name}.json`))], world, loadErrors)
  assert.deepEqual([...loadErrors, ...meaning(world)], [], `${validName}: its world is valid on its own`)
  worlds.set(validName, world)
  const builtAgainst = { setting_catalogue: settingsDoc.version, core: core.version, schema_index: schemaIndexDigest(INDEXED, imageKinds(image, world.settings)) }
  if (process.argv.includes('--write-digests') && image.built_against.schema_index !== builtAgainst.schema_index) {
    image.built_against.schema_index = builtAgainst.schema_index
    writeFileSync(join(IMAGES, 'valid', validName), canonical(image) + '\n')
    console.log(`Updated schema digest: ${validName}`)
  }
  assert.deepEqual(image.built_against, builtAgainst,
    `${validName} records the catalogue, core and schema index it was built against`)
  assert.deepEqual(pinErrors(image, world), [], `${validName} pins every residual capsule reference`)
  const pins = Object.values(image.capsules).reduce((n, entry) => n + Object.keys(entry.pins ?? {}).length, 0)
  assert.deepEqual(Object.keys(image.capsules).sort(), [...world.capsules.keys()].sort(), `${validName}: every capsule in the world, and only those`)
  const written = new Map([...core.capsules, ...files.map(name => read(join(ROOT, 'examples/valid', `${name}.json`)))
    .flatMap(d => d.schema === 'capsuleer/capsule@1' ? [d] : d.capsules ?? [])].map(c => [c.id, c]))
  for (const [id, entry] of Object.entries(image.capsules)) {
    const c = world.capsules.get(id)
    assert.deepEqual(entry.declaration, written.get(id), `${id} declaration is the capsule exactly as written`)
    const op = effectiveOp(world, c)
    assert.deepEqual(entry.execution?.op ?? null, op ?? null, `${id} preserves its effective operation and limits`)
    assert.equal(entry.execution === null, !op, `${id} has no execution only when it has no op`)
    assert.deepEqual([entry.declaration.revision, entry.declaration.type, entry.renderer], [c.revision, c.type, world.types.get(c.type.id).renderer], `${id} identity and renderer`)
    const names = entry.ports.map(p => `${p.direction} ${p.name}`)
    assert.deepEqual(names, [...names].sort(), `${id} ports in order`)
    const declared = [...(world.types.get(c.type.id).ports ?? []), ...(c.ports ?? [])]
    for (const port of entry.ports) {
      const original = declared.find(p => p.name === port.name)
      assert.equal(port.secret, original?.secret, `${id}.${port.name} keeps declared confidentiality`)
      assert.equal(Object.hasOwn(port, 'secret'), Boolean(original && Object.hasOwn(original, 'secret')), `${id}.${port.name} keeps absent flags absent`)
    }
  }
  const byOp = name => [...world.capsules.values()].filter(c => effectiveOp(world, c)?.name === name).map(c => c.id).sort()
  assert.deepEqual(Object.keys(image.programs).sort(), byOp('program'))
  assert.deepEqual(Object.keys(image.scripts).sort(), byOp('script'))
  for (const [id, program] of Object.entries(image.programs)) {
    const place = new Map(program.order.map((n, i) => [n.capsule, i]))
    // Interface wires cross the program boundary; only internal nodes appear in its evaluation order.
    for (const w of program.wires) if (place.has(w.from.capsule) && place.has(w.to.capsule)) assert(place.get(w.from.capsule) < place.get(w.to.capsule), `${id} evaluates ${w.from.capsule} before ${w.to.capsule}`)
    const targets = program.wires.map(w => `${w.to.capsule} ${w.to.port}`)
    assert.deepEqual(targets, [...targets].sort(), `${id} wires in order`)
    assert.deepEqual(wireKeys(program.wires), wireKeys(world.capsules.get(id).wires ?? []), `${id} keeps every wire`)
  }
  for (const [id, script] of Object.entries(image.scripts)) {
    const c = world.capsules.get(id), stepIds = script.steps.map(s => s.capsule)
    const edges = script.edges.map(e => [e.from.capsule, e.exit, e.to.capsule, e.codes ?? []])
    assert.deepEqual(stepIds, [...stepIds].sort(), `${id} steps in order`)
    assert.deepEqual(edges, sortedCanonical(edges), `${id} edges in order`)
    for (const e of script.edges) if (e.codes) assert.deepEqual(e.codes, [...e.codes].sort(), `${id} catch codes in order`)
    // Every flow edge, with its catch codes, every data wire and the finally entry survive compilation.
    assert.deepEqual(sortedCanonical(edges), sortedCanonical(c.flow.map(e => [e.from, e.exit, e.to, [...(e.codes ?? [])].sort()])), `${id} keeps every flow edge and catch filter`)
    const targets = script.wires.map(w => `${w.to.capsule} ${w.to.port}`)
    assert.deepEqual(targets, [...targets].sort(), `${id} wires in order`)
    assert.deepEqual(wireKeys(script.wires), wireKeys(c.wires ?? []), `${id} keeps every data wire`)
    assert.equal(script.finally?.capsule, c.finally ?? undefined, `${id} keeps its finally entry`)
  }
  assert.deepEqual(Object.keys(image.machines).sort(), byOp('state_machine'))
  for (const [id, machine] of Object.entries(image.machines)) {
    // Every state with its entry and exit actions in run order, every transition with its guard, the initial state,
    // the step limit, the owned capsules and the wires survive compilation.
    const m = world.capsules.get(id).machine
    assert.deepEqual([machine.initial, machine.max_steps_per_event], [m.initial, m.max_steps_per_event], `${id} keeps its initial state and step limit`)
    assert.deepEqual(Object.keys(machine.states).sort(), m.states.map(s => s.name).sort(), `${id} keeps every state`)
    for (const s of m.states) for (const phase of ['entry', 'exit'])
      assert.deepEqual(machine.states[s.name][phase].map(a => a.capsule), s[phase], `${id} ${s.name} keeps its ${phase} actions in order`)
    const row = t => [t.from, t.event, t.priority, t.to, t.guard ? `${t.guard.capsule} ${t.guard.port}` : '']
    const text = (a, b) => a < b ? -1 : a > b ? 1 : 0
    const byRule = (a, b) => text(a[0], b[0]) || text(a[1], b[1]) || b[2] - a[2] || text(a[3], b[3])
    const transitions = machine.transitions.map(row)
    assert.deepEqual(transitions, [...transitions].sort(byRule), `${id} transitions by state, event, priority (highest first), target`)
    assert.deepEqual(sortedCanonical(transitions), sortedCanonical(m.transitions.map(row)), `${id} keeps every transition and guard`)
    const nodes = machine.nodes.map(n => n.capsule)
    assert.deepEqual(nodes, [...world.capsules.values()].filter(c => c.home?.capsule === id).map(c => c.id).sort(), `${id} keeps every owned capsule, in order`)
    for (const s of Object.values(machine.states)) for (const a of [...s.entry, ...s.exit]) assert(nodes.includes(a.capsule), `${id} action ${a.capsule} is owned`)
    assert.deepEqual(wireKeys(machine.wires), wireKeys(world.capsules.get(id).wires ?? []), `${id} keeps every wire`)
  }

  // Every source points at a field that exists in the document it names.
  const docs = files.map(name => read(join(ROOT, 'examples/valid', `${name}.json`)))
  const packages = new Map(docs.filter(d => d.schema === 'capsuleer/package@1').map(d => [d.name, d]))
  const textDocs = [...BASE.map(read), ...docs].filter(d => d.schema === 'capsuleer/text@1')
  const documentOf = s => s.capsule ? world.capsules.get(s.capsule) : s.type ? world.types.get(s.type)
    : s.catalogue ? { settings: settingsDoc, core }[s.catalogue] : s.package ? packages.get(s.package)
    : textDocs.find(d => d.locale === s.text && at(d, s.path) !== undefined)
  let sources = 0
  const visit = (node, where) => {
    if (Array.isArray(node)) return node.forEach((n, i) => visit(n, `${where}[${i}]`))
    if (!node || typeof node !== 'object') return
    if (node.source && typeof node.source === 'object' && 'path' in node.source) {
      const doc = documentOf(node.source)
      const resolve = node.source.capsule || node.source.text ? at : atNamed
      assert(doc && resolve(doc, node.source.path) !== undefined, `${where}: source ${canonical(node.source)} does not exist in the world`)
      sources++
    }
    for (const [k, v] of Object.entries(node)) if (k !== 'source') visit(v, `${where}.${k}`)
  }
  visit(image, validName)
  for (const [id, entry] of Object.entries(image.capsules)) for (const p of entry.family?.provides ?? [])
    assert.deepEqual(at(entry, p), at(world.capsules.get(entry.family.of.capsule), p), `${id} takes ${p} from its family`)
  summary.push(`${validName} (${Object.keys(image.capsules).length} capsules, ${Object.keys(image.scripts).length} scripts, ${Object.keys(image.machines).length} machines, ${pins} pins, ${sources} sources)`)
}

// Observe which op parameters and binding sources deletion actually treats as references.
// Strings equal to capsule IDs only select mutation candidates; the checker decides whether they are references.
let observedReferences = 0
for (const world of worlds.values()) {
  const candidates = new Map()
  for (const c of world.capsules.values()) {
    const o = effectiveOp(world, c)
    const add = (target, path, covers) => {
      if (!world.capsules.has(target)) return
      if (!candidates.has(target)) candidates.set(target, [])
      candidates.get(target).push({ capsule: c.id, path, covers })
    }
    for (const [param, target] of Object.entries(o ?? {})) if (typeof target === 'string')
      add(target, `logic.op.${param}`, () => REFS.op_params.some(r => r.param === param && r.ops.includes(o.name)))
    for (const [i, b] of (c.bindings ?? []).entries())
      add(b.source.ref, `bindings[${i}].source.ref`, () => REFS.binding_kinds.includes(b.source.kind))
  }
  for (const [target, uses] of candidates) {
    const errors = checkChangeSet(world, { schema: 'capsuleer/change-set@1', id: 'image.reference_probe',
      made_by: { kind: 'person', id: 'probe' }, intent: 'Check residual reference coverage through deletion.',
      base_world_revision: world.revision, check_only: true, put: [], delete: [{ id: target, revision: world.capsules.get(target).revision }], text: {} }, 'reference-probe')
    for (const use of uses) if (errors.some(e => e.endsWith(`capsule ${target} is still used by ${use.capsule} at ${use.path}`))) {
      assert(use.covers(), `ResidualReferences covers ${use.capsule}.${use.path}, which deletion counts`)
      observedReferences++
    }
  }
}
assert(observedReferences, 'deletion probes observe actual residual references')

// schema_index follows the schemas an image uses. Adding an unused schema leaves it; a new major version of the capsule
// schema (reached through $ref) changes it; so does one of the keymap or menu schema (chosen by value-type kind) for
// an image with a value of that kind, while the same image less those capsules keeps its digest. The example images
// carry keymaps.default's bindings; here menus.default also carries its own items (the examples take the catalogue's).
{
  const image = read(join(IMAGES, 'valid', 'damp-and-loop.json')), settings = worlds.get('damp-and-loop.json').settings
  const items = { items: [{ kind: 'action', action: 'settings' }, { kind: 'action', action: 'help' }] }, menu = schemas.get('urn:capsuleer:menu:1'), errs = []
  check(menu.$defs.Menu, items, 'items', menu, errs)
  assert.deepEqual(errs, [], 'the menu value is a valid menu')
  image.capsules['menus.default'].declaration.values = { 'content.menu.items': items }
  const kinds = imageKinds(image, settings), digest = schemaIndexDigest(INDEXED, kinds)
  const grown = new Map(INDEXED).set('urn:capsuleer:unused-example:1', { $id: 'urn:capsuleer:unused-example:1', type: 'object' })
  assert.equal(schemaIndexDigest(grown, kinds), digest, 'adding a schema the image does not use leaves schema_index unchanged')
  const bumped = new Map(INDEXED), capsule = structuredClone(INDEXED.get(CAPSULE))
  bumped.set(CAPSULE, { ...capsule, properties: { ...capsule.properties, logic: { $ref: 'urn:capsuleer:capsule:2#/properties/logic' } } })
  bumped.set('urn:capsuleer:capsule:2', capsule)
  assert.notEqual(schemaIndexDigest(bumped, kinds), digest, 'a new major version of a schema the image uses changes it')
  for (const kind of ['keymap', 'menu']) {
    assert(kinds.has(kind), `damp-and-loop.json carries a ${kind} value`)
    const without = structuredClone(image)
    for (const [id, entry] of Object.entries(without.capsules)) if (imageKinds({ capsules: { [id]: entry } }, settings).has(kind)) delete without.capsules[id]
    const withoutKinds = imageKinds(without, settings)
    assert(Object.keys(without.capsules).length && !withoutKinds.has(kind), `damp-and-loop.json less its ${kind} capsules carries no ${kind} value`)
    const previous = `urn:capsuleer:${kind}:1`, next = `urn:capsuleer:${kind}:2`
    const replacement = { ...structuredClone(INDEXED.get(previous)), $id: next }
    // Let the reference checker consume the new document version at its existing lookup.
    // Dependency discovery must observe that version itself, without editing the kind table.
    const get = Map.prototype.get
    let table
    try {
      Map.prototype.get = function (key) {
        const value = get.call(this, key)
        return key === previous && value?.$id === previous ? replacement : value
      }
      table = kindSchemas(KIND_SAMPLES)
    } finally { Map.prototype.get = get }
    assert.deepEqual(table[kind], [next], `dependency observation sees the ${kind} schema version actually checked`)
    const set = new Map(INDEXED).set(next, replacement)
    assert.notEqual(schemaIndexDigest(set, kinds, table), digest, `a new major version of the ${kind} schema changes the digest of an image with a ${kind} value`)
    assert.equal(schemaIndexDigest(set, withoutKinds, table), schemaIndexDigest(INDEXED, withoutKinds), `and leaves an image without one unchanged`)
  }
  // Record data shaped like a type declaration is data. A state field whose record type holds a text-only
  // {value_type: {kind: 'keymap'}, value: 'ordinary data'} adds no keymap dependency, so a new keymap schema leaves
  // the digest alone.
  const plain = structuredClone(image), text = { kind: 'text', max_bytes: 64, format: 'plain' }
  for (const [id, entry] of Object.entries(plain.capsules)) if (imageKinds({ capsules: { [id]: entry } }, settings).has('keymap')) delete plain.capsules[id]
  Object.values(plain.capsules)[0].declaration.state_fields = { note: { lifetime: 'session', audience: 'local',
    value_type: { kind: 'object', fields: { value_type: { kind: 'object', fields: { kind: text } }, value: text } },
    default: { value_type: { kind: 'keymap' }, value: 'ordinary data' } } }
  const plainKinds = imageKinds(plain, settings), next = 'urn:capsuleer:keymap:2'
  assert(plainKinds.has('object') && !plainKinds.has('keymap'), 'a record holding keymap-shaped text adds no keymap dependency')
  const bumpedKeymap = new Map(INDEXED).set(next, { ...structuredClone(INDEXED.get('urn:capsuleer:keymap:1')), $id: next })
  assert.equal(schemaIndexDigest(bumpedKeymap, plainKinds, { ...KIND_SCHEMAS, keymap: [next] }), schemaIndexDigest(INDEXED, plainKinds),
    'and a new keymap schema leaves its digest unchanged')
}

{
  // Text that happens to equal a capsule id is prose, not a reference, and needs no pin; a typed reference does.
  const prose = read(join(IMAGES, 'valid', 'alerts-and-errors.json'))
  prose.capsules['alerts.on_alert.one'].declaration.text.description = 'errorcases.uncaught.wait'
  assert.deepEqual(pinErrors(prose, worlds.get('alerts-and-errors.json')), [], 'a description equal to a capsule id needs no pin')
  const typed = read(join(IMAGES, 'valid', 'damp-and-loop.json'))
  typed.capsules['monitor.damp.gate'].declaration.values = { 'interaction.menu': 'menus.default' }
  assert.deepEqual(pinErrors(typed, worlds.get('damp-and-loop.json')), ['monitor.damp.gate: /declaration/values/interaction.menu names menus.default but has no pin'],
    'a setting value typed as a ref to capsule needs a pin')
  typed.capsules['monitor.damp.gate'].pins = { '/declaration/values/interaction.menu': { capsule: 'menus.default', revision: 1 } }
  assert.deepEqual(pinErrors(typed, worlds.get('damp-and-loop.json')), [], 'and passes once pinned')
  // A keymap target that sets a setting carries a value of that setting's type, so setting interaction.menu names a
  // capsule; a text setting set to a capsule-id-shaped string doesn't.
  const keymap = read(join(IMAGES, 'valid', 'damp-and-loop.json')), gate = keymap.capsules['monitor.damp.gate']
  gate.declaration.state_fields = { keys: { lifetime: 'session', audience: 'local', value_type: { kind: 'keymap' }, default: { bindings: [
    { scope: 'focused', trigger: { kind: 'chord', chord: { key: 'm' } }, target: { kind: 'setting', setting: 'interaction.menu', do: 'set', value: 'menus.default' } },
    { scope: 'focused', trigger: { kind: 'chord', chord: { key: 'n' } }, target: { kind: 'setting', setting: 'text.name', do: 'set', value: 'menus.default' } },
  ] } } }
  const set = '/declaration/state_fields/keys/default/bindings/0/target/value'
  assert.deepEqual(pinErrors(keymap, worlds.get('damp-and-loop.json')), [`monitor.damp.gate: ${set} names menus.default but has no pin`],
    'a keymap target setting a capsule-typed setting needs a pin; one setting text does not')
  gate.pins = { [set]: { capsule: 'menus.default', revision: 1 } }
  assert.deepEqual(pinErrors(keymap, worlds.get('damp-and-loop.json')), [], 'and passes once pinned')
  // A reference nested in a list of records is found by the record field's type; a text field beside it is not.
  const nested = read(join(IMAGES, 'valid', 'damp-and-loop.json')), holder = nested.capsules['monitor.damp.gate']
  holder.declaration.state_fields = { links: { lifetime: 'session', audience: 'local', value_type: { kind: 'list', max_items: 4, item: { kind: 'object', fields: {
    target: { kind: 'ref', to: 'capsule' }, note: { kind: 'text', max_bytes: 64, format: 'plain' } } } }, default: [{ target: 'menus.default', note: 'menus.default' }] } }
  const item = '/declaration/state_fields/links/default/0/target'
  assert.deepEqual(pinErrors(nested, worlds.get('damp-and-loop.json')), [`monitor.damp.gate: ${item} names menus.default but has no pin`],
    'a capsule ref inside a record inside a list needs a pin')
  holder.pins = { [item]: { capsule: 'menus.default', revision: 1 } }
  assert.deepEqual(pinErrors(nested, worlds.get('damp-and-loop.json')), [], 'and passes once pinned')
}

// Each refused image is a valid one with stated changes and fails for its stated reason. A fix, where given, makes it
// valid again, so it fails only for that reason.
const apply = (doc, changes, name) => {
  for (const change of changes) {
    const keys = steps(change.path), last = keys.pop(), parent = keys.reduce((node, key) => node?.[key], doc)
    assert(parent && (!change.remove || last in parent), `${name}: ${change.path} exists`)
    if (change.remove) delete parent[last]; else parent[last] = change.value
  }
  return doc
}
const refused = jsonIn(join(IMAGES, 'invalid'))
assert(refused.length >= 5, 'refused images exist')
// Ticket 1606: the reason each refused image's oneOf miss names, which capc names too (crates/capsule-compiler/tests/
// app_image.rs). policy "locked" picks the locked branch, so locked-own-value's reason is its own layer, not the off
// branch's unknown "layers". The other misses have no unique discriminator and keep their fewest-errors reason.
const ONE_OF_REASONS = {
  'locked-own-value.json': ['.capsules.menus.default.settings.appearance.show_title.layers.own: missing "closed"',
    '.capsules.menus.default.settings.appearance.show_title: unknown field "layers"'],
  'positional-catalogue-source.json': ['.capsules.loopboth.script.each.ports[0].source.path: "/ops/32/ports/2" does not match'],
  'setting-missing-layer.json': ['.capsules.menus.default.settings.appearance.show_title.layers: missing "personal"'],
}
for (const name of refused) {
  const spec = read(join(IMAGES, 'invalid', name)), copy = apply(structuredClone(read(join(IMAGES, 'valid', spec.base))), spec.changes, name)
  const refusals = image => [...checkImage(image, name), ...pinErrors(image, worlds.get(spec.base))]
  const errs = refusals(copy)
  assert(errs.some(e => e.includes(spec.expect)), `${name} is refused with "${spec.expect}"; got ${JSON.stringify(errs)}`)
  const [reason, not] = ONE_OF_REASONS[name] ?? []
  if (errs.some(e => e.includes(' of oneOf'))) assert(reason, `${name}: its oneOf miss's reason is listed in ONE_OF_REASONS`)
  if (reason) assert(errs.some(e => e.includes(name + reason)), `${name} names "${reason}"; got ${JSON.stringify(errs)}`)
  if (not) assert(!errs.some(e => e.includes(name + not)), `${name} doesn't name "${not}"; got ${JSON.stringify(errs)}`)
  if (spec.fix) assert.deepEqual(refusals(apply(copy, spec.fix, name)), [], `${name} passes once fixed`)
}
console.log(`PASS app image: ${summary.join(', ')} and ${refused.length} refused images; ${oneOfCases} oneOf branch cases`)

export { checkImage }
