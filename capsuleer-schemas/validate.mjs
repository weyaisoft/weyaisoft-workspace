#!/usr/bin/env node
// trace: ARC-0014 IMP-0010 REQ-0022
// trace: ARC-0011 IMP-0008 REQ-0024 REQ-0025 REQ-0026
// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
// trace: BRN-0007 REQ-0007 BRN-0008 REQ-0008 BRN-0009 REQ-0009 BRN-0010 REQ-0010 BRN-0011 REQ-0011 BRN-0015 BRN-0016 REQ-0012 BRN-0019 REQ-0014 BRN-0020 REQ-0015
// Capsuleer schema validator. No dependencies (Node 18+).
// trace: IMP-0015 IMP-0022 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0013
// trace: ARC-0023 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0028 REQ-0050 TST-0035
//
//   node validate.mjs                 check the schemas, the catalogue, core types, every example in examples/valid
//                                     (which must pass together, as one world) and every file in examples/invalid
//                                     (each must fail, alone on top of the valid world, with the reason in
//                                     examples/invalid/expect.json)
//   node validate.mjs [--world-revision N] <file.json>...  check documents on top of the catalogue, core types and
//                                     ordinary valid examples; change sets are independent checks, never saves
//
// Two passes per document. Structure: the JSON Schema for its "schema" value (2020-12, the keyword subset below; a
// schema using any other keyword is refused, so nothing is silently unchecked). Meaning: cross-references, values
// against their setting's value type, declared units, type policies, parts, hosts, families, ports against their op's
// signature, events, effect actions, wires, packages and migrations. Reads files only; writes nothing.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

// trace: BRN-0027 BRN-0030 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0018 IMP-0022 TST-0009 TST-0024
// trace: BRN-0013 BRN-0021 BRN-0025
// trace: BRN-0022 BRN-0023 BRN-0024 BRN-0028 ARC-0012 TST-0025 TST-0026
// trace: TST-0008 BRN-0017 BRN-0026 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0012 BRN-0038 REQ-0051 BRN-0039

const ROOT = dirname(fileURLToPath(import.meta.url))
// Parse contract shared with capc: container depth, UTF-16 escapes and finite double literals.
// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 TST-0007
function parseJson(text) {
  const refuse = (code, message) => { throw Object.assign(new SyntaxError(message), { code }) }
  const hex = at => /^[0-9a-fA-F]{4}$/.test(text.slice(at, at + 4)) ? parseInt(text.slice(at, at + 4), 16) : null
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y
  let depth = 0, string = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (string) {
      if (c === '"') string = false
      else if (c === '\\') {
        if (text[i + 1] === 'u') {
          const unit = hex(i + 2)
          if (unit >= 0xD800 && unit <= 0xDBFF) {
            const low = text.slice(i + 6, i + 8) === '\\u' ? hex(i + 8) : null
            if (!(low >= 0xDC00 && low <= 0xDFFF)) refuse('P_JSON_SURROGATE', 'unpaired UTF-16 surrogate escape')
            i += 6 // Consume the paired escape as well.
          } else if (unit >= 0xDC00 && unit <= 0xDFFF) refuse('P_JSON_SURROGATE', 'unpaired UTF-16 surrogate escape')
          if (unit !== null) i += 4
        }
        i++
      }
    } else if (c === '"') string = true
    else if (c === '{' || c === '[') {
      if (++depth > 64) refuse('P_JSON_DEPTH', 'JSON nesting exceeds 64 container levels')
    } else if (c === '}' || c === ']') depth = Math.max(0, depth - 1)
    else if ((c === '-' || /[0-9]/.test(c)) && (i === 0 || /[\x20\t\r\n[:,]/.test(text[i - 1]))) {
      number.lastIndex = i
      const token = number.exec(text)
      if (token && (number.lastIndex === text.length || /[\x20\t\r\n,\]}]/.test(text[number.lastIndex]))) {
        if (!Number.isFinite(Number(token[0]))) refuse('P_JSON_NUMBER_RANGE', 'JSON number exceeds finite double range')
        i = number.lastIndex - 1
      }
    }
  }
  try { return JSON.parse(text) }
  catch (error) { error.code = 'P_JSON'; throw error }
}
const read = file => parseJson(readFileSync(file, 'utf8'))
// The zone rule table scripts/tzdata_table.py writes from the vendored tzdata release; capc compiles in the same file.
const TZDATA = JSON.parse(readFileSync(join(ROOT, 'tzdata/zones.json'), 'utf8'))
// A key from a document or schema names an own field only, never one Object.prototype supplies (toString, __proto__).
const ownField = (object, key) => object != null && Object.hasOwn(object, key) ? object[key] : undefined
const jsonFiles = dir => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => join(dir, f)) : []

// ---------- JSON Schema subset ----------
const KEYWORDS = new Set(['$schema', '$id', '$defs', '$ref', '$comment', 'title', 'description', 'type', 'properties', 'required',
  'additionalProperties', 'propertyNames', 'patternProperties', 'enum', 'const', 'minimum', 'maximum', 'minLength', 'maxLength',
  'pattern', 'items', 'minItems', 'maxItems', 'uniqueItems', 'oneOf', 'anyOf', 'allOf', 'not', 'minProperties', 'maxProperties'])
const schemas = new Map()
function audit(node, where) {
  if (Array.isArray(node)) return node.forEach((n, i) => audit(n, `${where}/${i}`))
  if (!node || typeof node !== 'object') return
  for (const [k, v] of Object.entries(node)) {
    if (!KEYWORDS.has(k)) throw Error(`schema ${where}: unsupported keyword "${k}"`)
    if (['properties', '$defs', 'patternProperties'].includes(k)) for (const [n, s] of Object.entries(v)) audit(s, `${where}/${k}/${n}`)
    else if (['additionalProperties', 'items', 'not', 'propertyNames'].includes(k) && typeof v === 'object') audit(v, `${where}/${k}`)
    else if (['oneOf', 'anyOf', 'allOf'].includes(k)) audit(v, `${where}/${k}`)
  }
}
const schemaFiles = jsonFiles(join(ROOT, 'schemas')).filter(file => basename(file) !== 'index.json')
const schemaIds = new Map()
for (const file of schemaFiles) {
  const s = read(file)
  if (!s.$id) throw Error(`${basename(file)}: no $id`)
  audit(s, basename(file))
  schemas.set(s.$id, s)
  schemaIds.set(basename(file), s.$id)
}
// The index's shape is its own schema's; only what needs the installed files or several entries is checked here.
const INDEX_SCHEMA = 'urn:capsuleer:schema-index:1'
function checkIndex(index, label) {
  const errs = [], seen = new Set()
  if (!schemas.has(INDEX_SCHEMA)) errs.push(`${label}: no installed schema has $id ${INDEX_SCHEMA}`)
  else check(schemas.get(INDEX_SCHEMA), index, label, schemas.get(INDEX_SCHEMA), errs)
  if (!Array.isArray(index?.schemas)) return errs
  for (const entry of index.schemas) {
    if (typeof entry?.file !== 'string') continue
    if (seen.has(entry.file)) errs.push(`${label}: duplicate file ${entry.file}`)
    seen.add(entry.file)
    if (!schemaIds.has(entry.file)) errs.push(`${label}: lists nonexistent schema ${entry.file}`)
    else if (entry.$id !== schemaIds.get(entry.file)) errs.push(`${label}: wrong $id for ${entry.file}`)
  }
  for (const file of schemaIds.keys()) if (!seen.has(file)) errs.push(`${label}: missing schema ${file}`)
  return errs
}
function resolve(ref, base) {
  const [uri, frag] = ref.split('#')
  const doc = uri ? schemas.get(uri) : base
  if (!doc) throw Error(`unknown schema ${uri}`)
  let node = doc
  for (const part of (frag ?? '').split('/').filter(Boolean)) node = ownField(node, part)
  if (node === undefined) throw Error(`unresolved $ref ${ref}`)
  return { node, base: doc }
}
const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}
const same = (a, b) => canonical(a) === canonical(b)
// Called only with value-type descriptors. Field-name maps and ordinary data are never defaulted.
function normaliseType(vt) {
  const result = { ...vt }
  if (vt.kind === 'list') {
    if (vt.unique === false) delete result.unique
    result.item = normaliseType(vt.item)
  } else if (vt.kind === 'map') result.value = normaliseType(vt.value)
  else if (vt.kind === 'object') result.fields = Object.fromEntries(Object.entries(vt.fields).map(([key, type]) => [key, normaliseType(type)]))
  else if (['optional', 'interval'].includes(vt.kind)) {
    result.of = normaliseType(vt.of)
    if (vt.kind === 'interval' && vt.with_best === false) delete result.with_best
  } else if (vt.kind === 'union') result.cases = Object.fromEntries(Object.entries(vt.cases).map(([key, type]) => [key, normaliseType(type)]))
  return result
}
const sameType = (a, b) => same(normaliseType(a), normaliseType(b))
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
    for (const r of s.required ?? []) if (!Object.hasOwn(v, r)) errs.push(`${path}: missing "${r}"`)
    for (const k of keys) {
      if (s.propertyNames) check(s.propertyNames, k, `${path}{${k}}`, base, errs)
      if (s.properties && Object.hasOwn(s.properties, k)) { check(s.properties[k], v[k], `${path}.${k}`, base, errs); continue }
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
    // Closest: an alternative whose name/kind/op/schema matches beats one that only has fewer errors, so the message is
    // about the field that's actually wrong ("missing max_age_ms"), not about a different op.
    const offKind = e => e.some(x => x.startsWith(path) && /^\.(name|kind|op|schema): /.test(x.slice(path.length))) ? 1 : 0
    if (ok !== 1) errs.push(ok ? `${path}: matches ${ok} of oneOf` : `${path}: matches none of oneOf (closest: ${results.sort((a, b) => offKind(a) - offKind(b) || a.length - b.length)[0][0]})`)
  }
  if (s.not) { const e = []; check(s.not, v, path, base, e); if (!e.length) errs.push(`${path}: must not match`) }
}
// A broken index stops the run before any example is checked, with every problem it has.
const INDEX = read(join(ROOT, 'schemas/index.json'))
const indexErrors = checkIndex(INDEX, 'schemas/index.json')
if (indexErrors.length) { for (const e of indexErrors) console.error(e); process.exit(1) }
// The $ids schemas/index.json lists, which a change set's schemas entry may adopt (ticket 2665).
const LISTED = new Set(INDEX.schemas.map(entry => entry.$id))
// Ticket 2665: the world document tags come from the schema set in force, not a fixed table. Tag capsuleer/<name>@<v>
// names urn:capsuleer:<name>:<v>, for each world document schema name at its version in force: the one a change set's
// schemas entry adopts in its trial, otherwise the held one. A world records only adoptions (world.adopted); in file
// mode every document carries a version-1 tag, so a name's held version is 1 (the lead's ruling), as it is for a name
// no document uses. BY_SCHEMA is the held set's table, shared with capc's document_types.
const DOCUMENT_NAMES = ['setting-catalogue', 'setting-value', 'capsule-type', 'capsule', 'theme', 'package', 'migration', 'core',
  'text', 'setting-ledger', 'change-set', 'trace']
const heldSchema = (adopted, name) => adopted?.get(name) ?? 1
const inForce = (adopted, name) => `urn:capsuleer:${name}:${heldSchema(adopted, name)}`
const documentTags = adopted => Object.assign(Object.create(null),
  Object.fromEntries(DOCUMENT_NAMES.map(name => [`capsuleer/${name}@${heldSchema(adopted, name)}`, inForce(adopted, name)])))
const BY_SCHEMA = documentTags(null)
function structure(doc, label, adopted = null) {
  const id = (adopted ? documentTags(adopted) : BY_SCHEMA)[doc?.schema]
  if (!id) return [`${label}: unknown "schema" ${JSON.stringify(doc?.schema)}`]
  const errs = []
  check(schemas.get(id), doc, label, schemas.get(id), errs)
  return errs
}

// ---------- the world: catalogue, core, themes, documents ----------
const GROUPS = ['identity', 'text', 'content', 'structure', 'placement', 'layout', 'behaviour', 'lifecycle', 'appearance', 'design', 'interaction', 'attention', 'data', 'logic', 'settings', 'access', 'state']
const stateAddress = entry => JSON.stringify([entry.capsule, entry.field, entry.profile])
function newWorld(revision = 0, heldState = null) {
  // Index once when constructing the snapshot; a declaration edit reads only that capsule's rows.
  const personState = new Map()
  for (const row of heldState ?? []) {
    if (!personState.has(row.capsule)) personState.set(row.capsule, new Map())
    personState.get(row.capsule).set(stateAddress(row), structuredClone(row))
  }
  return { revision, personState, personStateKnown: heldState !== null, changeSets: [], traces: [], logLevels: new Set(), settings: new Map(), units: new Map(), renderers: new Map(), types: new Map(), coreTypes: new Set(), capsules: new Map(), themes: new Map(), ops: new Map(), triggerKinds: new Map(), events: new Map(), effects: new Map(), values: [], migrations: [], packages: [], text: new Map(), keys: [], catalogues: [], ledger: null, adopted: new Map(), documents: [] }
}
const BASE_LOCALE = 'en-GB'
// Only declared document references are locale keys. Typed payloads are ordinary data.
const TEXT_KEYS = new Set(['title_key', 'purpose_key', 'help_key', 'label_key', 'locked_reason_key', 'reason_key', 'text_key', 'message_key'])
function collectKeys(world, node, label, capsule = null) {
  if (Array.isArray(node)) return node.forEach(n => collectKeys(world, n, label, capsule))
  if (!node || typeof node !== 'object') return
  if (node.schema === 'capsuleer/trace@1') {
    for (const step of node.steps) if (step.log) collectKeys(world, step.log, label, capsule)
    return
  }
  if (node.schema === 'capsuleer/capsule@1') {
    capsule = node.id; collectKeys(world, node.text, label, capsule)
    const operation = node.logic?.op
    if (operation?.name === 'fail') collectKeys(world, { reason_key: operation.reason_key }, label, capsule)
    if (operation?.name === 'format') collectKeys(world, { text_key: operation.text_key }, label, capsule)
    if (operation?.name === 'log') collectKeys(world, { message_key: operation.message_key }, label, capsule)
    for (const setting of ['content.menu.items', 'content.keymap.bindings']) collectKeys(world, node.values?.[setting], label, capsule)
    if (node.trace) collectKeys(world, node.trace, label, capsule)
    return
  }
  for (const [k, v] of Object.entries(node)) {
    if (TEXT_KEYS.has(k) && typeof v === 'string') world.keys.push({ key: v, label, capsule })
    else collectKeys(world, v, label, capsule)
  }
}
function addText(world, locale, entries, errs, label) {
  if (!world.text.has(locale)) world.text.set(locale, new Map())
  const table = world.text.get(locale)
  for (const [k, v] of Object.entries(entries)) table.has(k) ? errs.push(`${label}: text key ${k} defined twice for ${locale}`) : table.set(k, v)
}
function add(world, doc, errs, label) {
  const s = doc.schema
  if (s === 'capsuleer/change-set@1') { world.changeSets.push({ doc, label }); return }
  // Every stored document whole, so a change set adopting its schema's next version can check it against that.
  world.documents.push({ doc, label })
  if (s === 'capsuleer/trace@1') { world.traces.push({ doc, label }); collectKeys(world, doc, label); return }
  // Op parameter descriptions are documentation, including parameters named reason_key.
  if (s !== 'capsuleer/text@1') collectKeys(world, s === 'capsuleer/core@1'
    ? { ...doc, ops: doc.ops.map(({ params, ...signature }) => signature) } : doc, label)
  if (s === 'capsuleer/setting-catalogue@1') {
    world.catalogues.push({ version: doc.version, ids: doc.settings.map(d => d.id), since: doc.settings.map(d => [d.id, d.since]), label })
    for (const d of doc.settings) addSetting(world, d, errs, label)
  }
  else if (s === 'capsuleer/text@1') addText(world, doc.locale, doc.entries, errs, label)
  else if (s === 'capsuleer/setting-ledger@1') world.ledger = { ids: doc.settings, label }
  else if (s === 'capsuleer/core@1') {
    world.logLevels = new Set(doc.log_levels)
    world.errors ??= new Map()
    for (const e of doc.errors) {
      if (world.errors.has(e.id)) errs.push(`${label}: error code ${e.id} is declared twice`)
      else world.errors.set(e.id, e)
    }
    for (const r of doc.renderers) world.renderers.set(r.id, r)
    for (const u of doc.units) addUnit(world, u, errs, label)
    // Core types change only with a release, never by a change set's types (ticket 2583).
    for (const t of doc.types) { addType(world, t, errs, label); world.coreTypes.add(t.id) }
    for (const o of doc.ops) world.ops.has(o.name) ? errs.push(`${label}: op ${o.name} has two signatures`) : world.ops.set(o.name, o)
    for (const k of doc.trigger_kinds) world.triggerKinds.has(k.name) ? errs.push(`${label}: trigger kind ${k.name} is declared twice`) : world.triggerKinds.set(k.name, k)
    for (const e of doc.events) addEvent(world, e, errs, label)
    for (const a of doc.effects) addEffect(world, a, errs, label)
    for (const c of doc.capsules ?? []) addCapsule(world, c, errs, label)
  }
  else if (s === 'capsuleer/capsule-type@1') addType(world, doc, errs, label)
  else if (s === 'capsuleer/capsule@1') addCapsule(world, doc, errs, label)
  else if (s === 'capsuleer/theme@1') world.themes.set(doc.id, doc)
  else if (s === 'capsuleer/setting-value@1') world.values.push({ doc, label })
  else if (s === 'capsuleer/migration@1') world.migrations.push({ doc, label })
  else if (s === 'capsuleer/package@1') {
    world.packages.push({ doc, label })
    for (const d of doc.settings ?? []) addSetting(world, d, errs, label)
    for (const u of doc.units ?? []) addUnit(world, u, errs, label)
    for (const t of doc.types ?? []) addType(world, t, errs, label)
    for (const e of doc.events ?? []) addEvent(world, e, errs, label)
    for (const a of doc.effects ?? []) addEffect(world, a, errs, label)
    for (const c of doc.capsules ?? []) addCapsule(world, c, errs, label)
    for (const t of doc.themes ?? []) world.themes.set(t.id, t)
    if (doc.text) addText(world, BASE_LOCALE, doc.text, errs, label)
  }
}
const addSetting = (w, d, errs, label) => w.settings.has(d.id) ? errs.push(`${label}: setting ${d.id} defined twice`) : w.settings.set(d.id, d)
const addUnit = (w, u, errs, label) => w.units.has(u.id) ? errs.push(`${label}: unit ${u.id} is declared twice`) : w.units.set(u.id, { ...u, label })
const addType = (w, t, errs, label) => w.types.has(t.id) ? errs.push(`${label}: type ${t.id} defined twice`) : w.types.set(t.id, { ...t, label })
const addCapsule = (w, c, errs, label) => w.capsules.has(c.id) ? errs.push(`${label}: capsule ${c.id} defined twice`) : w.capsules.set(c.id, { ...c, label })
const addEvent = (w, e, errs, label) => w.events.has(e.id) ? errs.push(`${label}: event ${e.id} is declared twice`) : w.events.set(e.id, { ...e, label })
const addEffect = (w, a, errs, label) => w.effects.has(a.id) ? errs.push(`${label}: effect action ${a.id} is declared twice`) : w.effects.set(a.id, { ...a, label })

// The valid names closest to a wrong one, so a refusal says what was probably meant instead of leaving a guess.
function nearest(name, names) {
  const distance = (a, b) => {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
    for (let i = 1; i <= a.length; i++) {
      const row = [i]
      for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = row
    }
    return prev[b.length]
  }
  const ranked = [...new Set(names)].map(n => [n, distance(name, n)]).sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1))
  return ranked.length ? ` (nearest: ${ranked.slice(0, 3).map(([n]) => n).join(', ')})` : ' (there are none)'
}
const listed = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('')

// ---------- theme contrast ----------
// T_CONTRAST: one refusal per failing colour pair, theme, subject, part and state.
// A part without an effective background is not checked; renderer backgrounds are not guessed.
const CONTRAST_STATES = ['base', 'hover', 'focus', 'selected']
function contrastStyles(layers) {
  const result = new Map()
  for (const layer of layers) for (const [part, style] of Object.entries(layer ?? {})) {
    // Shape errors belong to checkStyle; contrast must not turn a refusal into an exception.
    if (!style || typeof style !== 'object' || Array.isArray(style)) continue
    if (!result.has(part)) result.set(part, {})
    const merged = result.get(part)
    for (const state of CONTRAST_STATES) if (style[state]) merged[state] = { ...merged[state], ...style[state] }
  }
  return new Map([...result].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}
const contrastProperties = (style, state) => ({ ...style.base, ...(state === 'base' ? {} : style[state]) })
const contrastValue = (theme, value) => value?.token ? ownField(theme.tokens, value.token)?.value : value
const contrastLabel = value => value?.token ? `token(${value.token})` : value
function contrastColour(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return
  return { rgb: [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255), alpha: hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1 }
}
function contrastRatio(front, back) {
  const composite = (front, back) => front.rgb.map((v, i) => v * front.alpha + back[i] * (1 - front.alpha))
  const luminance = rgb => rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  return Math.min(...[0, 1].map(underlay => {
    const background = composite(back, [underlay, underlay, underlay])
    const a = luminance(composite(front, background)), b = luminance(background)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }))
}
export function checkContrast(world) {
  const errors = [], subjects = [], defaults = world.settings.get('design.parts')?.default
  const sorted = map => [...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  for (const [id, type] of sorted(world.types)) {
    const styles = contrastStyles([defaults, type.defaults?.['design.parts']])
    if (styles.size) subjects.push(['type', id, styles])
  }
  for (const [id, capsule] of sorted(world.capsules)) {
    const styles = contrastStyles([defaults, world.types.get(capsule.type?.id)?.defaults?.['design.parts'], capsule.values?.['design.parts']])
    if (styles.size) subjects.push(['capsule', id, styles])
  }
  for (const [themeId, theme] of sorted(world.themes)) for (const [kind, id, styles] of subjects) {
    for (const [part, style] of styles) for (const state of CONTRAST_STATES) {
      const props = contrastProperties(style, state)
      if (props.background === undefined) continue
      const where = `theme ${themeId} ${kind} ${id} part ${part} state ${state}`
      const read = property => {
        const original = props[property], resolved = []
        for (const value of Array.isArray(original) ? original : [original]) {
          const result = contrastValue(theme, value)
          if (value?.token && result === undefined) {
            errors.push(`${kind} ${id}: T_TOKEN: ${where}: ${property} ${contrastLabel(value)} is absent from this theme`)
            return
          }
          resolved.push(result)
        }
        return Array.isArray(original) ? resolved : resolved[0]
      }
      const background = contrastColour(read('background'))
      if (!background) continue
      const size = read('font_size') ?? 0, weight = props.font_weight ?? 400
      const threshold = size >= 24 || size >= 19 && weight >= 700 ? 3 : 4.5
      const width = read('border_width'), positive = v => (v ?? 0) > 0
      const border = props.border_style !== undefined && props.border_style !== 'none' && (Array.isArray(width) ? width.some(positive) : positive(width))
      for (const [property, value, minimum] of [['text_colour', read('text_colour'), threshold], ['border_colour', border ? read('border_colour') : undefined, 3]]) {
        const foreground = contrastColour(value)
        if (!foreground) continue
        const ratio = contrastRatio(foreground, background)
        if (ratio < minimum) errors.push(`${kind} ${id}: T_CONTRAST: ${where}: ${property} ${contrastLabel(props[property])} against background ${contrastLabel(props.background)} is ${ratio.toFixed(2)}:1; requires ${minimum}:1`)
      }
    }
  }
  return errors
}
// ---------- values against value types ----------
const utf8 = s => Buffer.byteLength(s, 'utf8')
const TOKEN = /^[a-z][a-z0-9_-]{0,63}$/, DOTTED = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$/, DECIMAL = /^-?(0|[1-9][0-9]{0,26})(\.[0-9]{1,9})?$/
// Decimal values have at most nine places: scaled integers preserve every digit, including large bounds.
const decimalInteger = value => {
  const negative = value.startsWith('-'), [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.')
  return (negative ? -1n : 1n) * (BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, '0')))
}
const DESIGN_TOKEN_KIND = { __proto__: null, background: 'colour', text_colour: 'colour', border_colour: 'colour', border_width: 'px', radius: 'px', padding: 'px', shadow: 'shadow', font_family: 'font', font_size: 'font_size', animation: 'animation' }
function tokenKind(world, name) {
  const kinds = new Set([...world.themes.values()].map(t => ownField(t.tokens, name)?.kind).filter(Boolean))
  return kinds.size ? [...kinds] : null
}
function checkToken(world, ref, want, path, errs) {
  if (!world.themes.size) return
  const kinds = tokenKind(world, ref.token)
  if (!kinds) errs.push(`${path}: theme token "${ref.token}" is not in any theme`)
  else if (!kinds.every(k => k === want)) errs.push(`${path}: token "${ref.token}" is a ${kinds.join('/')} token, not ${want}`)
}
function checkStyle(world, v, path, errs) {
  const e = []
  const design = schemas.get(inForce(world.adopted, 'design'))
  check(design.$defs.PartStyle, v, path, design, e)
  errs.push(...e)
  if (e.length) return
  for (const [state, props] of Object.entries(v)) for (const [prop, val] of Object.entries(props)) {
    const refs = Array.isArray(val) ? val : [val]
    for (const r of refs) if (r && typeof r === 'object' && 'token' in r) checkToken(world, r, DESIGN_TOKEN_KIND[prop], `${path}.${state}.${prop}`, errs)
  }
}
function machineSetting(world, setting, value) {
  const states = setting === 'behaviour.show_machine' ? ['hidden', 'visible']
    : setting === 'behaviour.pop_out_machine' ? ['docked', 'floating'] : null
  if (!states || typeof value !== 'string' || !DOTTED.test(value)) return null
  const machine = world.capsules.get(value)
  if (!machine) return `${setting} names ${value}, which does not exist`
  if (effectiveOp(world, machine)?.name !== 'state_machine') return `${setting} names ${value}, a ${machine.type.id}, not a state_machine`
  const names = (machine.machine?.states ?? []).map(s => s.name).sort()
  if (names.length !== states.length || names.some((name, i) => name !== states[i]))
    return `${setting} names ${value}, whose states ${names.join(', ')} are not exactly ${states.join(', ')}`
  return null
}
function checkSettingValue(world, setting, type, value, path, errs) {
  const error = machineSetting(world, setting, value)
  if (!(error && typeof value === 'string' && !world.capsules.has(value))) checkValue(world, type, value, path, errs)
  if (error) errs.push(`${path}: ${error}`)
}
// Ticket 2536: the settings a named layout records - placement, layout except its lock, and the kept fold state.
const LAYOUT_SETTING = id => id.startsWith('placement.') || (id.startsWith('layout.') && id !== 'layout.locked') || id === 'state.fold_kept'
// Ticket 2507: props against a renderer's input contract (schemas/renderer-contracts.json, or a table in its format):
// no prop the contract doesn't name, every required input given, each value fitting its input's value type.
const rendererContracts = () => schemas.get('urn:capsuleer:renderer-contracts:1').const.renderers
function checkProps(world, renderer, contract, props, label, errs) {
  const at = label ? `${label}: ` : '', value = label ? `${label} ` : ''
  for (const name of Object.keys(props)) if (!Object.hasOwn(contract.props, name)) errs.push(`${at}${renderer}: unknown prop ${name}`)
  for (const [name, input] of Object.entries(contract.props)) {
    if (Object.hasOwn(props, name)) checkValue(world, input.value_type, props[name], `${value}${renderer}.${name}`, errs)
    else if (input.required) errs.push(`${at}${renderer}: missing required prop ${name}`)
  }
}
function checkValue(world, vt, v, path, errs) {
  const t = typeOf(v)
  const bad = msg => errs.push(`${path}: ${msg}`)
  switch (vt.kind) {
    case 'bool': if (t !== 'boolean') bad(`expected true/false, got ${JSON.stringify(v)}`); break
    case 'int':
      if (t !== 'integer') { bad(`expected a whole number, got ${JSON.stringify(v)}`); break }
      if ((v < vt.min || v > vt.max) && !(vt.special ?? []).some(s => s.value === v)) {
        const bounds = vt.min === undefined ? `${v} is above ${vt.max}` : vt.max === undefined ? `${v} is below ${vt.min}` : `${v} is outside ${vt.min}..${vt.max}`
        bad(`${bounds}${vt.unit ? ' ' + vt.unit : ''}`)
      }
      break
    case 'decimal':
      if (t !== 'string' || !DECIMAL.test(v)) { bad(`expected an exact decimal string, got ${JSON.stringify(v)}`); break }
      if (vt.min !== undefined && decimalInteger(v) < decimalInteger(vt.min)) bad(`${v} is below ${vt.min}`)
      if (vt.max !== undefined && decimalInteger(v) > decimalInteger(vt.max)) bad(`${v} is above ${vt.max}`)
      break
    case 'optional':
      if (v !== null) checkValue(world, vt.of, v, path, errs)
      break
    case 'union':
      if (t !== 'object') { bad('expected a tagged union record'); break }
      for (const k of Object.keys(v)) if (!['case', 'value'].includes(k)) bad(`unknown union field "${k}"`)
      if (typeof v.case !== 'string' || !Object.hasOwn(vt.cases, v.case)) { bad(`unknown union case ${JSON.stringify(v.case)}`); break }
      if (!Object.hasOwn(v, 'value')) bad('union is missing "value"')
      else checkValue(world, vt.cases[v.case], v.value, `${path}.value`, errs)
      break
    case 'interval': {
      if (t !== 'object') { bad('expected an interval record'); break }
      const before = errs.length
      for (const k of Object.keys(v)) if (!['lo', 'hi', 'best', 'lo_inclusive', 'hi_inclusive'].includes(k)) bad(`unknown interval field "${k}"`)
      for (const k of ['lo_inclusive', 'hi_inclusive']) if (Object.hasOwn(v, k) && typeof v[k] !== 'boolean') bad(`${k} must be true/false`)
      if (Object.hasOwn(v, 'best') && !vt.with_best) bad('best requires with_best: true')
      for (const k of ['lo', 'hi', 'best']) if (Object.hasOwn(v, k)) checkValue(world, vt.of, v[k], `${path}.${k}`, errs)
      if (errs.length !== before) break
      const number = value => vt.of.kind === 'decimal' ? decimalInteger(value) : value
      const has = k => Object.hasOwn(v, k)
      if (has('lo') && has('hi') && number(v.lo) > number(v.hi)) bad('interval lo is above hi')
      if (has('best')) {
        if (has('lo') && (number(v.best) < number(v.lo) || (number(v.best) === number(v.lo) && v.lo_inclusive === false))) bad('interval best is below its lower bound')
        if (has('hi') && (number(v.best) > number(v.hi) || (number(v.best) === number(v.hi) && v.hi_inclusive === false))) bad('interval best is above its upper bound')
      }
      break
    }
    case 'date': {
      const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
      if (!m) { bad('expected date YYYY-MM-DD'); break }
      const year = +m[1], month = +m[2], day = +m[3]
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
      if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) bad(`invalid calendar date ${v}`)
      break
    }
    case 'time_of_day':
      if (t !== 'integer' || v < 0 || v > 86399999) bad('expected time_of_day 0..86399999 ms after midnight')
      break
    case 'zone':
      if (typeof v !== 'string' || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z][A-Za-z0-9_+-]*)*$/.test(v)) bad('expected an IANA-shaped zone name')
      // Ticket 2559: a zone the pinned tzdata release doesn't have has no rules to pin.
      else if (!Object.hasOwn(TZDATA.zones, v) && !Object.hasOwn(TZDATA.links, v)) bad(`zone ${v} is not in tzdata ${TZDATA.version}`)
      break
    case 'text':
      if (t !== 'string') { bad(`expected text, got ${JSON.stringify(v)}`); break }
      if (utf8(v) > vt.max_bytes) bad(`text is ${utf8(v)} bytes, over ${vt.max_bytes}`)
      if (vt.format === 'token' && !TOKEN.test(v)) bad(`${JSON.stringify(v)} is not a token`)
      if (vt.format === 'text_key' && !DOTTED.test(v)) bad(`${JSON.stringify(v)} is not a text key`)
      if (vt.format === 'uri' && !/^https:\/\/[^\s]+$/.test(v)) bad(`${JSON.stringify(v)} is not an https address`)
      break
    case 'choice': if (!vt.values.includes(v)) bad(`${JSON.stringify(v)} is not one of ${vt.values.join(', ')}`); break
    case 'colour':
      if (t === 'string') { if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(v)) bad(`${JSON.stringify(v)} is not #rrggbb or #rrggbbaa`) }
      else if (t === 'object' && Object.keys(v).length === 1 && typeof v.token === 'string') checkToken(world, v, 'colour', path, errs)
      else bad(`expected a colour or {"token": name}`)
      break
    case 'length': {
      const m = t === 'string' && /^(?:(\d+)(px|%)|auto)$/.exec(v)
      if (!m) { bad(`expected "<n>px", "<n>%" or "auto"`); break }
      const unit = v === 'auto' ? 'auto' : m[2] === 'px' ? 'px' : 'percent'
      if (!vt.units.includes(unit)) bad(`${unit} is not allowed here`)
      if (unit === 'px' && ((vt.min_px !== undefined && +m[1] < vt.min_px) || (vt.max_px !== undefined && +m[1] > vt.max_px))) bad(`${v} is out of range`)
      break
    }
    case 'duration': if (t !== 'integer' || v < vt.min_ms || v > vt.max_ms) bad(`expected ${vt.min_ms}..${vt.max_ms} ms, got ${JSON.stringify(v)}`); break
    case 'timestamp': if (t !== 'integer' || v < 0) bad(`expected milliseconds since 1970, got ${JSON.stringify(v)}`); break
    case 'ref':
      if (t !== 'string' || !(['token', 'part'].includes(vt.to) ? TOKEN : DOTTED).test(v)) { bad(`expected a ${vt.to} id, got ${JSON.stringify(v)}`); break }
      if (vt.to === 'setting' && !world.settings.has(v)) bad(`setting "${v}" does not exist`)
      if (vt.to === 'type' && !world.types.has(v)) bad(`type "${v}" does not exist`)
      if (vt.to === 'capsule' && !world.capsules.has(v)) bad(`capsule "${v}" does not exist`)
      break
    case 'list':
      if (t !== 'array') { bad('expected a list'); break }
      if (v.length > vt.max_items) bad(`more than ${vt.max_items} items`)
      if (vt.min_items !== undefined && v.length < vt.min_items) bad(`fewer than ${vt.min_items} items`)
      if (vt.unique && new Set(v.map(canonical)).size !== v.length) bad('items repeat')
      v.forEach((x, i) => checkValue(world, vt.item, x, `${path}[${i}]`, errs))
      break
    case 'map':
      if (t !== 'object') { bad('expected keyed entries'); break }
      if (Object.keys(v).length > vt.max_entries) bad(`more than ${vt.max_entries} entries`)
      for (const [k, x] of Object.entries(v)) { if (!TOKEN.test(k)) bad(`key ${JSON.stringify(k)} is not a token`); checkValue(world, vt.value, x, `${path}.${k}`, errs) }
      break
    case 'object':
      if (t !== 'object') { bad('expected a record'); break }
      for (const k of Object.keys(v)) if (!Object.hasOwn(vt.fields, k)) bad(`unknown field "${k}"`)
      for (const r of vt.required ?? []) if (!Object.hasOwn(v, r)) bad(`missing "${r}"`)
      for (const [k, x] of Object.entries(v)) if (Object.hasOwn(vt.fields, k)) checkValue(world, vt.fields[k], x, `${path}.${k}`, errs)
      break
    case 'signal': bad('a signal has no stored value'); break
    case 'secret': bad('a secret has no value here; a record names only its handle and revision'); break
    case 'style': checkStyle(world, v, path, errs); break
    case 'keymap': {
      const e = [], km = schemas.get(inForce(world.adopted, 'keymap'))
      check(km.$defs.Keymap, v, path, km, e)
      errs.push(...e)
      if (!e.length) checkKeymapValue(world, v, path, errs)
      break
    }
    case 'menu': {
      const e = [], menu = schemas.get(inForce(world.adopted, 'menu'))
      check(menu.$defs.Menu, v, path, menu, e)
      errs.push(...e)
      if (!e.length) for (const { item, at } of menuItems(v.items, path)) if (item.kind === 'setting' && !world.settings.has(item.setting)) errs.push(`${at}: menu offers unknown setting ${item.setting}`)
      break
    }
    default: bad(`unknown value type ${vt.kind}`)
  }
}

const MENU_DEPTH = 6
function* menuItems(items, path, level = 0) {
  for (const [n, item] of items.entries()) {
    yield { item, at: `${path}[${n}]`, level }
    if (item.kind === 'submenu') yield* menuItems(item.items, `${path}[${n}]`, level + 1)
  }
}

// ---------- keymaps ----------
// Keys the browser or operating system keep for themselves: a binding to them would never fire.
const RESERVED = new Set(['ctrl+w', 'ctrl+t', 'ctrl+n', 'ctrl+shift+n', 'ctrl+shift+t', 'ctrl+shift+w', 'ctrl+tab', 'ctrl+shift+tab',
  'alt+f4', 'ctrl+alt+delete', 'meta+l', 'meta+d', 'meta+tab', 'alt+tab', 'ctrl+escape', 'ctrl+shift+escape'])
const STEPPABLE_ACTIONS = new Set(['switch_layout', 'switch_page', 'switch_tab', 'switch_theme', 'zoom'])
const ORDER = ['ctrl', 'alt', 'shift', 'meta']
const mods = list => [...(list ?? [])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
const chordName = c => [...mods(c.modifiers), c.key].join('+')
function triggerName(tr) {
  if (tr.kind === 'chord') return chordName(tr.chord)
  if (tr.kind === 'sequence') return tr.steps.map(chordName).join(' then ')
  if (tr.kind === 'hold_wheel') return `${mods(tr.hold).join('+')}+wheel`
  if (tr.kind === 'hold_click') return `${mods(tr.hold).join('+')}+${tr.button}_click`
  return `long_press`
}
function checkKeymapValue(world, v, path, errs) {
  const seen = new Map()
  for (const [n, b] of v.bindings.entries()) {
    const at = `${path}.bindings[${n}]`, name = triggerName(b.trigger), tg = b.target
    const first = b.trigger.kind === 'chord' ? name : b.trigger.kind === 'sequence' ? chordName(b.trigger.steps[0]) : null
    if (first && RESERVED.has(first)) errs.push(`${at}: ${first} is kept by the browser or operating system and would never reach the app`)
    if (b.enabled !== false) {
      const key = `${b.scope} ${name}`
      if (seen.has(key)) errs.push(`${at}: ${name} is already bound in this keymap (${seen.get(key)}) for the same scope`)
      else seen.set(key, `bindings[${n}]`)
    }
    if (tg.kind === 'setting') {
      const d = world.settings.get(tg.setting)
      if (!d) { errs.push(`${at}: binds unknown setting ${tg.setting}`); continue }
      const k = d.value_type.kind
      if (tg.do === 'toggle' && k !== 'bool') errs.push(`${at}: toggles ${tg.setting}, which is not on/off`)
      if (tg.do === 'cycle' && k !== 'choice') errs.push(`${at}: cycles ${tg.setting}, which is not a choice`)
      if (tg.do === 'step' && !['int', 'decimal'].includes(k)) errs.push(`${at}: steps ${tg.setting}, which is not a number`)
      if (tg.do === 'step' && tg.step === undefined) errs.push(`${at}: a step binding needs its step`)
      if (tg.do === 'set') { if (!('value' in tg)) errs.push(`${at}: a set binding needs its value`); else checkValue(world, d.value_type, tg.value, `${at}.value`, errs) }
      if (tg.scope && !d.scopes.includes(tg.scope)) errs.push(`${at}: writes ${tg.setting} as ${tg.scope}, which it doesn't allow`)
    }
    if (tg.kind === 'menu') { const m = world.capsules.get(tg.menu); if (!m) errs.push(`${at}: menu capsule ${tg.menu} does not exist`); else if (m.type.id !== 'menu') errs.push(`${at}: ${tg.menu} is a ${m.type.id}, not a menu`) }
    if ((tg.kind === 'capsule' || tg.capsule) && !world.capsules.has(tg.capsule)) errs.push(`${at}: capsule ${tg.capsule} does not exist`)
    if (b.trigger.kind === 'hold_wheel') {
      const steps = (tg.kind === 'action' && STEPPABLE_ACTIONS.has(tg.action)) || (tg.kind === 'setting' && ['step', 'cycle'].includes(tg.do))
      if (!steps) errs.push(`${at}: the wheel steps forward and back, but ${tg.kind === 'action' ? tg.action : tg.kind === 'setting' ? `${tg.do} ${tg.setting}` : tg.kind} can't`)
    }
  }
}

// ---------- policy ----------
function policyOf(type, settingId) {
  const p = type?.policy ?? {}
  return ownField(p, settingId) ?? ownField(p, `group:${settingId.split('.')[0]}`) ?? ownField(p, '*') ?? 'off'
}
function resolvedDefault(world, type, settingId) {
  return type && Object.hasOwn(type.defaults ?? {}, settingId) ? type.defaults[settingId] : world.settings.get(settingId)?.default
}

// ---------- meaning ----------
// trace: TST-0022
// trace: TST-0023
// A value that only holds a place: TODO, TBD, test, lorem ipsum, n/a, dashes or dots.
const placeholder = v => /^\s*(todo|tbd|tba|test|testing|placeholder|n\/a|none|x+|-+|\.+|\?+)\s*\.?\s*$/i.test(v) ||
  /\b(TODO|TBD|FIXME)\b/.test(v) || /\b(lorem ipsum|fill (this|me) in)\b/i.test(v)
function effectiveOp(world, c) {
  const declaration = world.types.get(c?.type?.id)?.logic
  return c?.logic?.op ?? (declaration ? { name: declaration.op, ...(declaration.max_effects !== undefined ? { max_effects: declaration.max_effects } : {}) } : undefined)
}
function hostAccepts(host, typeId) {
  return typeId !== 'app' && (typeId === 'group' || host.accepts.includes('*') || host.accepts.includes(typeId))
}
const EVENT_WAITS = new Set(['wait', 'debounce', 'throttle'])
// A button trigger is the press gesture on its capsule.
const PRESS = 'gesture.press'
// The event an op's payload ports come from: the one emit raises, the one wait, debounce or throttle waits for, or the
// one a trigger listens to (a change trigger hears state.changed). matrix.mjs finds an event's receivers with it.
function eventOf(o) {
  return o.name === 'emit' || EVENT_WAITS.has(o.name) ? o.event : o.on === 'event' ? o.ref : o.on === 'button' ? PRESS : o.on === 'change' ? 'state.changed' : null
}
// Confidentiality is one monotone dataflow; no operation declassifies its inputs. Values flow along bindings, wires,
// variables, state, events and component interfaces. Control flow follows one program-counter label: pc(x), how secret
// it is that step x runs at all (trace_confidentiality_pc_label).
// - Everything a step computes is at least as secret as its pc.
// - A step's decision (which exit it takes, how it fails) is at least as secret as its pc, its inputs, its own secrecy,
//   and for a call, a component or a list call, how the component ended (term).
// - The pc after a decision is at least as secret as the decision: every flow edge (catch and loop exits included)
//   leads from a step's decision to the next step's pc. A component's members run under its pc, and a call runs its
//   component under the call's pc, inputs or none, so a component is judged by its most confidential caller (a trace
//   doesn't say who called it). How a component ends (term) is at least as secret as every member's decision.
// - An emit fires its event under its pc and its when condition, and the receivers (triggers, waits) run under that;
//   a set or state_set fires the change triggers watching it under its pc.
// - A state machine's guards and transition events decide its actions through one decision node per machine.
// - Anything unresolved (a binding source, say) is secret: unknown dependence is never assumed public.
// trace: BRN-0030 REQ-0041 ARC-0018 IMP-0022 TST-0026
function confidentiality(world, portsOf, declaredPorts, container) {
  const key = (...parts) => JSON.stringify(parts), port = (id, name) => key('port', id, name)
  const state = (id, field) => key('state', id, field), setting = id => key('setting', id)
  const pc = id => key('pc', id), decision = id => key('decision', id), term = id => key('term', id)
  const fired = (...parts) => key('fired', ...parts)
  const edges = new Map(), hidden = new Set(), pending = []
  const connect = (from, to) => { if (!edges.has(from)) edges.set(from, new Set()); edges.get(from).add(to) }
  const mark = node => { if (!hidden.has(node)) { hidden.add(node); pending.push(node) } }
  const outputs = c => portsOf(c).filter(p => p.direction === 'out').map(p => port(c.id, p.name))
  const inputs = c => portsOf(c).filter(p => p.direction === 'in').map(p => port(c.id, p.name))
  const across = (from, to) => { for (const a of from) for (const b of to) connect(a, b) }
  for (const [id, declaration] of world.settings) if (declaration.secret) mark(setting(id))
  for (const { doc } of world.values) if (doc.secret) mark(setting(doc.setting))
  for (const c of world.capsules.values()) {
    const o = effectiveOp(world, c), owner = container(c.id), all = portsOf(c).map(p => port(c.id, p.name))
    if (c.secret) mark(key('capsule', c.id))
    connect(pc(c.id), key('capsule', c.id))
    across([key('capsule', c.id)], all)
    across([key('capsule', c.id), term(c.id), ...inputs(c)], [decision(c.id)])
    for (const f of c.flow ?? []) connect(decision(f.from), pc(f.to))
    for (const field of Object.keys(c.state_fields ?? {})) connect(key('capsule', c.id), state(c.id, field))
    for (const p of declaredPorts(c)) if (p.secret) mark(port(c.id, p.name))
    for (const p of portsOf(c)) if (p.value_type?.kind === 'secret') mark(port(c.id, p.name)) // Secret by its type.
    for (const b of c.bindings ?? []) {
      const to = port(c.id, b.port)
      const { kind, ref } = b.source
      let sources = []
      if (kind === 'setting' && world.settings.has(ref)) sources = [setting(ref)]
      else if (kind === 'variable' && effectiveOp(world, world.capsules.get(ref))?.name === 'variable') sources = [port(ref, 'value')]
      else if (kind === 'context' && owner) {
        if (ref.startsWith('event.')) {
          const field = ref.slice('event.'.length)
          const receivers = [...world.capsules.values()].filter(x => container(x.id)?.id === owner.id
            && (effectiveOp(world, x)?.name === 'trigger' || EVENT_WAITS.has(effectiveOp(world, x)?.name)))
          for (const receiver of receivers) {
            const event = eventOf(effectiveOp(world, receiver))
            if (world.events.get(event)?.payload.some(p => p.name === field)) sources.push(port(receiver.id, field))
            else mark(to) // Every possible receiving path must declare this context value.
          }
        } else if (portsOf(owner).some(p => p.direction === 'in' && p.name === ref)) sources = inputs(owner)
      }
      if (sources.length) across(sources, [to])
      else mark(to) // An unrecognised or unresolved source is confidential, never implicitly public.
    }
    for (const w of c.wires ?? []) connect(port(w.from.capsule, w.from.port), port(w.to.capsule, w.to.port))
    if (!o) continue
    if (owner && o.name !== 'variable') { connect(pc(owner.id), pc(c.id)); connect(decision(c.id), term(owner.id)) }
    if (c.machine) for (const [from, to] of machineDecision(c, port, fired, pc)) connect(from, to)
    if (o.name === 'emit' && o.event) across([pc(c.id), port(c.id, 'when')], [fired('event', o.event)])
    else if (eventOf(o) && world.ops.get(o.name)?.ports_from?.source === 'event') connect(fired('event', eventOf(o)), pc(c.id))
    if (o.name === 'set') connect(pc(c.id), fired('variable', o.variable))
    if (o.name === 'state_set') connect(pc(c.id), fired('state', o.capsule, o.field))
    if (o.name === 'trigger' && o.on === 'change') connect(o.source === 'variable' ? fired('variable', o.ref) : fired('state', o.ref, o.field), pc(c.id))
    // Includes record/list constructors and projections, selectors, transforms and stateful ops.
    across(inputs(c), outputs(c))
    if (o.name === 'set') connect(port(c.id, 'value'), port(o.variable, 'value'))
    if (o.name === 'state_set') connect(port(c.id, 'value'), state(o.capsule, o.field))
    if (o.name === 'state_get') connect(state(o.capsule, o.field), port(c.id, 'out'))
    if (world.ops.get(o.name)?.ports_from?.source === 'script_outputs' && owner)
      for (const p of portsOf(c)) connect(port(c.id, p.name), port(owner.id, p.name))
    // Components conservatively retain confidentiality from every internal value, including returns.
    if (owner && ['program', 'script', 'state_machine'].includes(effectiveOp(world, owner)?.name))
      across(all, outputs(owner))
    const component = world.capsules.get(o.component)
    if (component) {
      across(inputs(c), inputs(component))
      across(outputs(component), outputs(c))
      connect(key('capsule', component.id), key('capsule', c.id))
      connect(pc(c.id), pc(component.id))
      connect(term(component.id), decision(c.id))
    }
    const event = eventOf(o)
    if (world.ops.get(o.name)?.ports_from?.source === 'event' && event) {
      if (o.name === 'emit') across(inputs(c), [key('event', event)])
      else across([key('event', event)], outputs(c))
    }
    if (o.name === 'trigger' && o.on === 'change')
      across([o.source === 'variable' ? port(o.ref, 'value') : state(o.ref, o.field)], outputs(c))
  }
  for (let i = 0; i < pending.length; i++) for (const to of edges.get(pending[i]) ?? []) mark(to)
  return { port: (id, name) => hidden.has(port(id, name)), setting: id => hidden.has(setting(id)),
    outcome: id => hidden.has(decision(id)), reached: id => hidden.has(pc(id)) }
}
// A state machine's guards and transition events decide which actions run, and how often, through one decision node
// per machine: guards and events lead to it, and it leads to every action's pc. Edges grow with transitions plus
// actions, never with their product.
function machineDecision(c, port, fired, pc) {
  const node = JSON.stringify(['machine', c.id]), edges = []
  for (const t of c.machine.transitions) {
    if (t.guard) edges.push([port(t.guard.capsule, t.guard.port), node])
    edges.push([fired('event', t.event), node])
  }
  for (const action of new Set(c.machine.states.flatMap(s => [...s.entry, ...s.exit]))) edges.push([node, pc(action)])
  return edges
}
// Which secret capsules' handles each port can carry. A handle travels only between secret-typed ports: along wires,
// through an op that passes it on (from its secret inputs to its secret outputs), into a used component's interface
// inputs and back out of its outputs, from a component's interface input to the members bound to it, and from a
// return step to its script's outputs. Provenance is tracked per use of a component (ticket 326): each component has
// a summary, computed once and reused at every use, of which of its secret inputs reach which of its secret outputs
// inside it (its nested uses routed by their own summaries). A handle at a use's input leaves that use's outputs by
// the summary, so it comes back only through the use it went in by; it also enters the component, whose ports carry
// what every use sends in. A handle arriving at a component's outputs any other way (one that started inside it, or
// came in by a wire rather than a use) leaves through every use. A walk remembers the component it last entered
// through a use, and only that component's outputs hold back. A component reached again while its own summary is
// being computed (one using itself, refused elsewhere) sends every input to every output. Work is one walk per
// component input for the summaries and one per secret for the result, each over ports times the components they
// can have entered: polynomial, whatever the number of uses or the depth. Returns (capsule, port) => the set of
// secret capsule ids. capc's types phase mirrors it (secret_flow).
// trace: BRN-0038 REQ-0051 ARC-0018 IMP-0022 TST-0036
function secretFlow(world, portsOf, container) {
  const key = (id, name) => JSON.stringify([id, name]), seeds = []
  const edges = new Map(), callee = new Map(), uses = new Map(), sides = new Map()
  const connect = (from, to) => { if (!edges.has(from)) edges.set(from, []); edges.get(from).push(to) }
  const secrets = c => c ? portsOf(c).filter(p => p.value_type?.kind === 'secret') : []
  for (const c of world.capsules.values()) {
    const o = effectiveOp(world, c), owner = container(c.id), ports = secrets(c)
    for (const w of c.wires ?? []) connect(key(w.from.capsule, w.from.port), [w.to.capsule, w.to.port])
    for (const b of c.bindings ?? []) if (b.source.kind === 'context' && owner && !b.source.ref.startsWith('event.'))
      connect(key(owner.id, b.source.ref), [c.id, b.port])
    if (!o) continue
    if (o.name === 'secret') seeds.push(c.id)
    const from = world.ops.get(o.name)?.ports_from?.source, component = world.capsules.get(o.component)
    if (component) {
      callee.set(c.id, component.id)
      if (!uses.has(component.id)) {
        const side = direction => new Set(secrets(component).filter(p => p.direction === direction).map(p => p.name))
        uses.set(component.id, [])
        sides.set(component.id, { in: side('in'), out: side('out') })
      }
      uses.get(component.id).push(c.id)
    } else if (from === 'script_outputs' && owner) for (const p of ports) connect(key(c.id, p.name), [owner.id, p.name])
    else if (from !== 'interface') for (const a of ports) if (a.direction === 'in')
      for (const b of ports) if (b.direction === 'out') connect(key(c.id, a.name), [c.id, b.name])
  }
  const summaries = new Map()
  const summary = id => {
    if (!summaries.has(id)) {
      const { in: inputs, out: outputs } = sides.get(id)
      summaries.set(id, new Map([...inputs].map(i => [i, outputs])))
      summaries.set(id, new Map([...inputs].map(i => [i, new Set([...walk(id, i, id, false)].filter(([at, port]) => at === id && outputs.has(port)).map(([, port]) => port))])))
    }
    return summaries.get(id)
  }
  // Walks from a port with the component it last entered; inner also enters used components, which a summary doesn't.
  const walk = (id, name, entered, inner) => {
    const pending = [[id, name, entered]], seen = new Map()
    while (pending.length) {
      const state = pending.pop(), [at, port, last] = state, k = JSON.stringify(state)
      if (seen.has(k)) continue
      seen.set(k, state)
      for (const [to, toPort] of edges.get(key(at, port)) ?? []) pending.push([to, toPort, last])
      const component = callee.get(at)
      if (component && sides.get(component).in.has(port)) {
        for (const output of summary(component).get(port)) pending.push([at, output, last])
        if (inner) pending.push([component, port, component])
      }
      if (last !== at && sides.get(at)?.out.has(port)) for (const use of uses.get(at)) pending.push([use, port, last])
    }
    return seen.values()
  }
  const carried = new Map()
  for (const seed of seeds) for (const [id, name] of walk(seed, 'out', null, true)) {
    const k = key(id, name)
    if (!carried.has(k)) carried.set(k, new Set())
    carried.get(k).add(seed)
  }
  return (id, name) => carried.get(key(id, name)) ?? new Set()
}
// What a record of a port may say about which secret arrived there: the one rule for every field that could name or
// tell secrets apart. Those are handle (whether it's there, its capsule, its revision) and source (its kind, capsule
// and port). The rest can't: secret is true on every record of a secret, a redacted record has no value, and the step,
// op and port names are the step's own. Each is accepted only where the wiring alone fixes it, as one secret alone can
// arrive: then the handle names that secret at its revision and the source names the record's own port or that
// secret's output. Anywhere else the record has no handle and its source is its own port. A port left undefined is
// provenance that doesn't resolve (an older trace's port or source that no longer holds, at a step no secret can
// reach; near a secret such a record is refused before this): it fails closed, as if it could carry any secret
// (old_traces_fail_closed). capc's types phase mirrors it (secret_record). Returns problems for
// the port; revisionOf gives a capsule's revision today.
// trace: BRN-0038 REQ-0051 ARC-0018 IMP-0022 TST-0036
function secretRecord(record, port, id, name, arriving, revisionOf, older) {
  const at = `${id}.${name}`, { handle, source } = record
  if (port && port.value_type.kind !== 'secret') return handle ? [`trace names a secret handle at ${at}, which carries no secret`] : []
  const only = port && arriving.size === 1 ? [...arriving][0] : undefined, problems = []
  const why = port ? `${arriving.size} secrets could arrive there, and naming the one that did would show what chose it`
    : 'its provenance no longer resolves, so it names no secret'
  if (handle && !only) problems.push(`trace must not name the secret handle at ${at}: ${why}`)
  else if (handle && handle.capsule !== only) problems.push(`trace names ${handle.capsule} as the secret at ${at}; only ${only} can arrive there`)
  else if (handle && (handle.revision > revisionOf(only) || (!older && handle.revision !== revisionOf(only))))
    problems.push(`trace names revision ${handle.revision} of secret ${only}, which is at revision ${revisionOf(only)}`)
  else if (!handle && only && record.secret) problems.push(`trace must name the secret handle recorded at ${at}`)
  const own = source.capsule === id && source.port === name, fromOnly = only && source.capsule === only && source.port === 'out'
  if (source.kind !== 'port' || !(own || fromOnly))
    problems.push(`trace names ${source.capsule}.${source.port ?? source.setting} as the source at ${at}; only ${only ? `its own port or ${only}.out` : 'its own port'} is fixed by the wiring`)
  return problems
}
// What a component could reach, whatever a run takes: it, everything homed under it, and every component it calls.
// Tests' and traces' steps belong to it.
function reachOf(world, root) {
  const seen = new Set(), pending = [root]
  while (pending.length) {
    const id = pending.pop()
    if (seen.has(id)) continue
    seen.add(id)
    for (const c of world.capsules.values()) if (c.home?.capsule === id) pending.push(c.id)
    const o = effectiveOp(world, world.capsules.get(id))
    if (o?.component) pending.push(o.component)
  }
  return seen
}
// What a trace's access names: everything the target could reach, plus the data its executable members statically
// read from outside it - the variables they bind or watch, the state owners they read, and the capsules wired into
// them - since a recorded value's provenance can name those. Data capsules stay out of reach itself, so a step still
// can't name one. Like reach, it doesn't depend on the run, so it can't say what ran.
function accessOf(world, root) {
  const reach = reachOf(world, root), access = new Set(reach)
  for (const id of reach) {
    const c = world.capsules.get(id), o = effectiveOp(world, c)
    for (const b of c?.bindings ?? []) if (b.source.kind === 'variable') access.add(b.source.ref)
    for (const w of c?.wires ?? []) access.add(w.from.capsule)
    if (o?.name === 'state_get') access.add(o.capsule)
    if (o?.name === 'trigger' && o.on === 'change') access.add(o.ref)
  }
  return new Set([...access].filter(id => world.capsules.has(id)))
}
// Every trace a world stores: trace documents and trace capsules.
const recordedTraces = world => [...world.traces, ...[...world.capsules.values()].filter(c => c.trace).map(c => ({ doc: c.trace, label: c.id }))]
function meaning(world, resolvedPorts) {
  const errs = checkContrast(world)
  const E = (label, msg) => errs.push(`${label}: ${msg}`)
  for (const code of ['step_budget', 'time_budget', 'memory_budget', 'value_size', 'chain_budget', 'queue_full',
    'unknown_input', 'div_by_zero', 'overflow', 'timeout', 'refused', 'cancelled', 'not_approved', 'parse_failed', 'approval_expired'])
    if (!world.errors?.has(code)) E('errors catalogue', `missing run error code ${code}`)
  const base = world.text.get(BASE_LOCALE) ?? new Map()
  // Units: every unit a value type, port or op names is declared by the core catalogue or a package.
  const unitsOf = vt => !vt ? [] : [...(vt.unit ? [vt.unit] : []), ...unitsOf(vt.item), ...unitsOf(vt.value), ...unitsOf(vt.of), ...Object.values(vt.fields ?? {}).flatMap(unitsOf), ...Object.values(vt.cases ?? {}).flatMap(unitsOf)]
  const checkUnit = (u, L) => { if (!world.units.has(u)) E(L, `unit "${u}" is not declared`) }
  const checkUnits = (vt, L) => unitsOf(vt).forEach(u => checkUnit(u, L))
  for (const [id, d] of world.settings) {
    const L = `setting ${id}`
    checkUnits(d.value_type, L)
    if (id.split('.')[0] !== d.group) E(L, `id starts with "${id.split('.')[0]}" but group is "${d.group}"`)
    checkSettingValue(world, id, d.value_type, d.default, `${L} default`, errs)
    for (const dep of d.depends_on ?? []) {
      const other = world.settings.get(dep.setting)
      if (!other) E(L, `depends on unknown setting ${dep.setting}`)
      else checkValue(world, other.value_type, dep.equals, `${L} depends_on ${dep.setting}`, errs)
    }
    if (d.deprecated?.replaced_by && !world.settings.has(d.deprecated.replaced_by)) E(L, `replaced by unknown setting ${d.deprecated.replaced_by}`)
    if (d.value_type.kind === 'signal') E(L, 'a setting cannot be a signal')
  }
  for (const [id, t] of world.types) {
    const L = `type ${id} (${t.label})`
    // Ticket 2536: a type with no renderer (a named layout) is data that is never drawn: no forms and no hosts.
    if (t.renderer === undefined) { if (t.forms?.length || t.hosts?.length) E(L, 'a type with no renderer has no forms or hosts') }
    else if (!t.forms?.length) E(L, 'a type with a renderer needs its forms')
    const r = t.renderer === undefined ? undefined : world.renderers.get(t.renderer)
    if (t.renderer !== undefined && !r) E(L, `renderer "${t.renderer}" is not shipped`)
    else if (r) for (const f of t.forms ?? []) if (!r.forms.includes(f)) E(L, `renderer ${t.renderer} cannot draw form "${f}"`)
    for (const k of Object.keys(t.policy)) {
      if (k === '*') continue
      if (k.startsWith('group:')) { if (!GROUPS.includes(k.slice(6))) E(L, `policy names unknown group ${k}`) }
      else if (!world.settings.has(k)) E(L, `policy names unknown setting ${k}`)
    }
    for (const [k, v] of Object.entries(t.defaults ?? {})) {
      const d = world.settings.get(k)
      if (!d) { E(L, `default for unknown setting ${k}`); continue }
      checkSettingValue(world, k, d.value_type, v, `${L} default ${k}`, errs)
    }
    for (const p of t.ports ?? []) checkUnits(p.value_type, `${L} port ${p.name}`)
    const partNames = (t.parts ?? []).map(p => p.name)
    if (new Set(partNames).size !== partNames.length) E(L, 'part names repeat')
    for (const h of t.hosts ?? []) for (const a of h.accepts) if (a !== '*' && !world.types.has(a)) E(L, `host ${h.name} accepts unknown type ${a}`)
    if (new Set((t.hosts ?? []).map(h => h.name)).size !== (t.hosts ?? []).length) E(L, 'host names repeat')
    if (t.logic && policyOf(t, 'logic.bypassed') === 'off') E(L, 'a logic type must leave the logic group on')
    for (const [k, v] of Object.entries(t.defaults ?? {})) if (k === 'design.parts') for (const p of Object.keys(v)) if (!partNames.includes(p)) E(L, `default style for unknown part ${p}`)
  }
  const usedKeymaps = new Set()
  const op = c => effectiveOp(world, c)
  for (const name of schemas.get('urn:capsuleer:core:1').$defs.TriggerKindName.enum)
    if (!world.triggerKinds.has(name)) E('trigger catalogue', `missing trigger kind ${name}`)
  const effectBudget = c => op(c)?.max_effects ?? 0
  const LIST_CALLS = new Set(['map', 'filter', 'reduce', 'group'])
  const componentEffects = c => {
    const o = op(c)
    return o?.component ? (o.each ? o.max_items : LIST_CALLS.has(o.name) ? o.value_type.max_items : 1)
      * effectBudget(world.capsules.get(o.component)) : 0
  }
  // Program data graphs run within the containing run, including nested graphs and list applications.
  const programEffects = c => {
    const o = op(c)
    return o?.name === 'emit' ? 1 : o?.name === 'program' ? effectBudget(c)
      : op(world.capsules.get(o?.component))?.name === 'program' ? componentEffects(c) : 0
  }
  const ordered = ['int', 'decimal', 'duration', 'timestamp', 'date', 'time_of_day']
  // The ops catalogue: one signature for every op the capsule schema allows, each type variable it names declared.
  for (const name of schemas.get('urn:capsuleer:capsule:1').$defs.OpName.enum) if (!world.ops.has(name)) E('ops catalogue', `op ${name} has no signature`)
  for (const [name, e] of world.ops) for (const p of e.ports) {
    const v = typeof p.type === 'string' ? p.type : p.type.list_of
    if (v && !Object.hasOwn(e.type_vars ?? {}, v)) E(`op ${name}`, `port ${p.name} uses undeclared type variable ${v}`)
    if (!v && !p.type.from) checkUnits(p.type, `op ${name} port ${p.name}`)
  }
  const STATEFUL = new Set([...world.ops.values()].filter(e => e.stateful).map(e => e.name))
  const STEP_OPS = new Set([...world.ops.values()].filter(e => e.step).map(e => e.name))
  const EXITS = new Map([...world.ops.values()].map(e => [e.name, e.exits ?? []]))
  if (world.ops.size && !world.events.has(PRESS)) E('events catalogue', `${PRESS} is missing; button triggers listen to it`)
  for (const [id, ev] of world.events) for (const p of ev.payload) checkUnits(p.value_type, `event ${id} (${ev.label}) ${p.name}`)
  for (const [id, a] of world.effects) {
    for (const p of a.ports) checkUnits(p.value_type, `effect action ${id} (${a.label}) ${p.name}`)
    if (a.moves_money && !a.needs_approval) E(`effect action ${id} (${a.label})`, 'moves money, so it must need approval')
    if (a.handler === 'request' && !a.needs_approval) E(`effect action ${id} (${a.label})`, 'request handler always needs approval')
  }
  // A group only organises: for hosts and for belonging to a program or script, its members count as its parent's.
  const container = id => {
    let p = world.capsules.get(world.capsules.get(id)?.home?.capsule)
    const seen = new Set()
    while (p?.type.id === 'group' && p.home && !seen.has(p.id)) { seen.add(p.id); p = world.capsules.get(p.home.capsule) }
    return p
  }
  // An op's ports for one capsule, from its signature: fixed types, type variables, ports typed by its value_type or
  // its set's variable, and those that come from elsewhere (the component it uses, its event, its action or its
  // script's outputs). null when the capsule declares its own (a program's or script's interface).
  const given = (list, direction) => (list ?? []).map(p => ({ name: p.name, direction: direction ?? p.direction, type: p.value_type, required: p.required ?? direction === 'in', many: p.many }))
  const declaredPorts = c => [...(world.types.get(c?.type?.id)?.ports ?? []), ...(c?.ports ?? [])]
  const fieldOf = o => {
    const fields = world.capsules.get(o.capsule)?.state_fields ?? {}
    return Object.hasOwn(fields, o.field) ? fields[o.field] : undefined
  }
  const within = (c, target) => {
    const seen = new Set()
    while (c && !seen.has(c.id)) {
      if (c.id === target) return true
      seen.add(c.id); c = world.capsules.get(c.home?.capsule)
    }
    return false
  }
  const optional = of => of && ({ kind: 'optional', of })
  const list = (item, max_items) => item && ({ kind: 'list', item, max_items })
  const recordPort = (o, field) => Object.hasOwn(o.field_ports ?? {}, field) ? o.field_ports[field] : field
  const derivedType = (o, from) => {
    const vt = o.value_type, field = ownField(vt?.fields, o.field)
    const payload = Object.hasOwn(vt?.cases ?? {}, o.case) ? vt.cases[o.case] : undefined
    const result = declaredPorts(world.capsules.get(o.component)).find(p => p.name === 'out' && p.direction === 'out')?.value_type
    switch (from) {
      case 'value_type': return vt
      case 'variable': return op(world.capsules.get(o.variable))?.value_type
      case 'state_field': return fieldOf(o)?.value_type
      case 'inner': return vt?.of
      case 'field': return Object.hasOwn(vt?.fields ?? {}, o.field) ? (vt.required?.includes(o.field) ? field : optional(field)) : undefined
      case 'case_value': return payload
      case 'optional_case': return optional(payload)
      case 'optional_inner': return optional(vt?.of)
      case 'result_type': return o.result_type
      case 'list_result': return list(result, vt?.max_items)
      case 'filtered_list': return vt && { ...vt, min_items: 0 }
      case 'groups': return vt && { kind: 'map', value: list(vt.item, vt.max_items), max_entries: vt.max_items }
    }
  }
  for (const [name, e] of world.ops) for (const rule of Object.values(e.type_vars ?? {})) if (rule.unit) checkUnit(rule.unit, `op ${name} type variable`)
  const exitsOf = c => {
    const o = op(c)
    if (world.ops.get(o?.name)?.exits_from === 'branch_arms') return o.kind ? ['default', 'catch', 'finally', ...(o.cases ?? o.ranges ?? []).map(a => a.exit)] : ['then', 'else', 'catch', 'finally']
    return EXITS.get(o?.name) ?? []
  }
  const signature = (c, e) => {
    const o = op(c), from = e.ports_from
    const own = e.ports.filter(p => Object.entries(p.only_when ?? {}).every(([k, v]) => String(k.split('.').reduce(ownField, o) ?? (o.name === 'branch' && k === 'kind' ? 'boolean' : undefined)) === v)).map(p => ({
      ...p, type: p.type.from ? derivedType(o, p.type.from) : p.type,
    }))
    if (!from) return own
    if (from.source === 'interface') return null
    if (from.source === 'component') return [...own, ...given(declaredPorts(world.capsules.get(o.component)), from.direction).map(p => o.each ? { ...p, type: list(p.type, o.max_items) } : p)]
    if (from.source === 'record_fields') return [...own, ...Object.entries(o.value_type?.fields ?? {}).map(([field, type]) => ({ name: recordPort(o, field), direction: 'in', type, required: o.value_type.required?.includes(field) ?? false }))]
    if (from.source === 'script_outputs') return [...own, ...given(declaredPorts(container(c.id)).filter(p => p.direction === 'out'), from.direction)]
    if (from.source === 'action') return [...own, ...given(world.effects.get(o.action)?.ports, from.direction)]
    return [...own, ...given(world.events.get(eventOf(o))?.payload, from.direction)]
  }
  // A logic capsule's ports are exactly its op's: each declared port must be one of them, in its direction and type,
  // and each type variable is bound to one value type per capsule. Ports left out are filled in from the signature.
  const matchPorts = (c, L) => {
    const declarations = declaredPorts(c)
    const o = op(c), e = o && world.ops.get(o.name)
    // Only a capsule's own interface gives status its status-line meaning, not an op's signature.
    const ownInterface = !e || e.ports_from?.source === 'interface'
    const type = world.types.get(c.type.id)
    let statusSeen = false
    for (const [i, p] of declarations.entries()) if (ownInterface && p.name === 'status') {
      const problem = statusSeen ? 'declare at most one status output per capsule'
        : p.direction !== 'out' ? 'status must be an output port'
        : p.value_type.kind !== 'text' ? 'status output must have value type text'
        : !type?.parts?.some(part => part.name === 'status_line') ? 'status output requires a status_line part on its type' : null
      statusSeen = true
      if (problem) E(`${L} ports[${i}]`, `T_STATUS_PORT: ${problem}`)
    }
    if (o && !c.logic && ['variable', 'timer', 'trigger', 'state_get', 'state_set', 'debounce', 'throttle', 'timer_start', 'timer_cancel', 'secret'].includes(o.name)) {
      const schema = schemas.get('urn:capsuleer:capsule:1')
      check(schema.$defs.Op, o, `${L} effective op`, schema, errs)
    }
    const sig = e && signature(c, e)
    if (!sig) return declarations
    const vars = e.type_vars ?? {}, bound = new Map()
    const sharing = v => sig.filter(s => s.type === v || s.type?.list_of === v).map(s => s.name)
    // The value kinds a type variable allows on this capsule; undefined when it allows any.
    const kindsOf = v => {
      const rule = ownField(vars, v) ?? {}, when = rule.kinds_when
      return when && when.values.includes(ownField(o, when.param)) ? when.kinds : rule.kinds
    }
    const bind = (v, vt, name) => {
      const b = bound.get(v)
      if (b) { if (!sameType(b.vt, vt)) E(L, `${o.name}'s ${listed(sharing(v))} must share one value type: ${name} is ${JSON.stringify(vt)} but ${b.name} is ${JSON.stringify(b.vt)}`); return }
      bound.set(v, { vt, name })
      const rule = ownField(vars, v) ?? {}, kinds = kindsOf(v)
      if (kinds && !kinds.includes(vt.kind)) E(L, `${o.name}'s ${name} can't be ${vt.kind}; it must be ${kinds.join(', ')}`)
      if (rule.unit_param && vt.unit !== ownField(o, rule.unit_param)) E(L, `${o.name}'s ${name} must be in ${ownField(o, rule.unit_param)}, its ${rule.unit_param}`)
      if (rule.unit && vt.unit !== rule.unit) E(L, `${o.name}'s ${name} must be in ${rule.unit}`)
    }
    const declared = new Map()
    for (const d of declarations) {
      if (declared.has(d.name)) { E(L, 'port names repeat'); continue }
      declared.set(d.name, d)
      const s = sig.find(x => x.name === d.name)
      if (!s) { E(L, `${o.name} has no port "${d.name}"${nearest(d.name, sig.map(x => x.name))}`); continue }
      if (d.direction !== s.direction) E(L, `${o.name}'s ${d.name} is an ${s.direction} port, not ${d.direction}`)
      if ('required' in d && d.required !== Boolean(s.required)) E(L, `${o.name}'s ${d.name} is ${s.required ? '' : 'not '}a required input`)
      if ('many' in d && d.many !== Boolean(s.many)) E(L, `${o.name}'s ${d.name} ${s.many ? 'takes' : 'does not take'} several wires`)
      if (typeof s.type === 'string') bind(s.type, d.value_type, d.name)
      else if (s.type?.list_of) { if (d.value_type.kind === 'list') bind(s.type.list_of, d.value_type.item, d.name); else E(L, `${o.name}'s ${d.name} must be a list`) }
      else if (s.type && !sameType(s.type, d.value_type)) E(L, `${o.name}'s ${d.name} must be ${JSON.stringify(s.type)}, not ${JSON.stringify(d.value_type)}`)
    }
    const ports = []
    for (const s of sig) {
      const d = declared.get(s.name)
      const v = typeof s.type === 'string' ? s.type : s.type?.list_of
      const vt = d ? d.value_type : v ? (typeof s.type === 'string' ? bound.get(v)?.vt : undefined) : s.type
      if (!vt) { E(L, v ? `${o.name} needs its ${s.name} port declared, to say what ${s.type.list_of ? 'its list holds' : v} is` : `${o.name} cannot resolve type of port ${s.name}`); continue }
      ports.push({ name: s.name, direction: s.direction, value_type: vt, required: s.required, many: s.many })
    }
    // A secret is opaque (secrets_as_handles). An op passes one on only unchanged: a stateless op whose type variable
    // allows any kind (so the op can't compute with it) and carries it from an input to an output, or a port its
    // signature types as that secret (the secret op's output, an effect action's parameter, a component's or script's
    // interface). Any other op would read it.
    for (const p of ports) if (p.value_type?.kind === 'secret') {
      const s = sig.find(x => x.name === p.name)
      const passes = typeof s.type === 'string' && !kindsOf(s.type) && !e.stateful && sig.some(x => x.direction !== s.direction && x.type === s.type)
      if (!passes && s.type?.kind !== 'secret') E(L, `${o.name}'s ${p.name} would read a secret; an op only passes one on unchanged, to a port declared to take it`)
    }
    return ports
  }
  const portsByCapsule = new Map()
  for (const [id, c] of world.capsules) portsByCapsule.set(id, matchPorts(c, `capsule ${id} (${c.label})`))
  resolvedPorts?.(portsByCapsule)
  const portsOf = c => portsByCapsule.get(c.id) ?? []
  // System values bound per-component declarations. Omitted declarations inherit the catalogue/type default.
  const limit = (c, id, parents = []) => {
    const scopes = [c, ...parents], targets = new Set(scopes.map(cap => cap.id))
    const current = new Map()
    for (const { doc: v } of world.values) {
      if (v.setting !== id || v.scope !== 'system' || (v.capsule !== '*' && !targets.has(v.capsule))) continue
      if (!current.has(v.capsule) || v.revision > current.get(v.capsule).revision) current.set(v.capsule, v)
    }
    const combine = id === 'logic.min_period_ms' ? Math.max : Math.min
    const system = current.size ? combine(...[...current.values()].map(v => v.value)) : undefined
    const declaration = scopes.find(cap => Object.hasOwn(cap.values ?? {}, id))
    const typeDefault = scopes.map(cap => ownField(world.types.get(cap.type.id)?.defaults, id)).find(value => value !== undefined)
    const declared = ownField(declaration?.values, id) ?? typeDefault ?? world.settings.get(id)?.default
    if (system === undefined) return declared
    if (!declaration) return system
    return combine(system, declared)
  }
  const supplied = new Set([...world.capsules.values()].flatMap(c => (c.bindings ?? []).map(b => `${c.id}.${b.port}`)))
  const compensationChain = c => {
    const chain = [], seen = new Set([c.id])
    while (op(c)?.compensate) {
      const target = world.capsules.get(op(c).compensate)
      if (!target || seen.has(target.id)) break
      seen.add(target.id); chain.push(target); c = target
    }
    return chain
  }
  const setters = new Map()
  for (const [id, c] of world.capsules) {
    const L = `capsule ${id} (${c.label})`
    const t = world.types.get(c.type.id)
    if (!t) { E(L, `type ${c.type.id} does not exist${nearest(c.type.id, [...world.types.keys()])}`); continue }
    if (t.version !== c.type.version) E(L, `type ${c.type.id} is version ${t.version}, not ${c.type.version}`)
    // Every capsule says what it is and why it exists, except a family member, which takes its family's.
    if (!c.family) {
      const { intent, description } = c.text, label = base.get(c.text.title_key)
      if (!intent) E(L, 'needs an intent: one line on why it exists')
      if (!description) E(L, 'needs a description: what it does and how it behaves')
      for (const [name, v] of [['intent', intent], ['description', description]]) if (v && placeholder(v)) E(L, `its ${name} is a placeholder ("${v}")`)
      if (intent && label && intent.trim().toLowerCase() === label.trim().toLowerCase()) E(L, 'its intent only repeats its label')
      if (intent && description && intent.trim().toLowerCase() === description.trim().toLowerCase()) E(L, 'its description only repeats its intent')
    }
    if (c.family) {
      const fam = world.capsules.get(c.family.of)
      if (!fam) E(L, `family ${c.family.of} does not exist`)
      if (!id.startsWith(c.family.of + '.')) E(L, `a family member's id must start with "${c.family.of}."`)
      if (!t.family) E(L, `type ${t.id} does not make family members`)
      else if (t.family.binds_to !== c.family.binding.kind) E(L, `members of type ${t.id} bind to ${t.family.binds_to}, not ${c.family.binding.kind}`)
    }
    if (c.home) {
      const parent = world.capsules.get(c.home.capsule)
      const pt = parent && world.types.get(parent.type.id)
      const host = pt?.hosts?.find(h => h.name === c.home.host)
      if (t.id === 'app') E(L, 'an app is the root of its capsules and has no home')
      if (!parent) E(L, `home capsule ${c.home.capsule} does not exist`)
      else if (!host) E(L, `${c.home.capsule} has no host "${c.home.host}"`)
      else if (t.id !== 'group') {
        // Through any groups, the host that counts is the first one outside them.
        let holder = parent, h = host, at = `${c.home.capsule}/${c.home.host}`
        for (const seen = new Set(); holder.type.id === 'group' && holder.home && !seen.has(holder.id); seen.add(holder.id)) {
          const up = world.capsules.get(holder.home.capsule)
          h = up && world.types.get(up.type.id)?.hosts?.find(x => x.name === holder.home.host)
          at = `${holder.home.capsule}/${holder.home.host}`
          holder = up
          if (!h) break
        }
        if (h && !hostAccepts(h, t.id)) E(L, `host ${at} does not accept type ${t.id}`)
      }
      const seen = new Set([id])
      for (let p = parent; p?.home; p = world.capsules.get(p.home.capsule)) {
        if (seen.has(p.id)) { E(L, `home chain loops back through ${p.id}`); break }
        seen.add(p.id)
      }
    }
    const ports = portsOf(c)
    const operation = op(c)
    // Each effect a secret lists must be catalogued and take a secret of its purpose.
    if (operation?.name === 'secret') for (const action of operation.effects ?? []) {
      const a = world.effects.get(action)
      if (!a) E(L, `secret names unknown effect action ${action}${nearest(action, [...world.effects.values()].filter(a => a.ports.some(p => sameType(p.value_type, operation.value_type))).map(a => a.id))}`)
      else if (!a.ports.some(p => sameType(p.value_type, operation.value_type))) E(L, `secret's effect action ${action} takes no ${operation.value_type.purpose} secret`)
    }
    if (operation?.name === 'log') {
      if (!world.logLevels.has(operation.level)) E(L, `log names unknown level ${operation.level}`)
      if (!base.has(operation.message_key)) E(L, 'log needs a resolving message_key')
    }
    if (operation?.name === 'emit') {
      const ev = world.events.get(operation.event)
      if (!ev) E(L, `emit names unknown event ${operation.event}; it raises only a catalogued event that logic may raise${nearest(operation.event ?? '', [...world.events.values()].filter(e => e.raised_by.includes('logic') && (!e.needs_approval || operation.needs_approval)).map(e => e.id))}`)
      else if (!ev.raised_by.includes('logic')) E(L, `emit names ${operation.event}, which only the ${listed(ev.raised_by)} raises`)
      if (ev?.needs_approval && !operation.needs_approval) E(L, 'emit cannot lower its event approval requirement')
      if (operation.needs_approval === undefined) E(L, 'emit must declare needs_approval')
    }
    if (operation?.name === 'script' && operation.max_effects === undefined) E(L, 'script must declare max_effects on itself or its type')
    if (c.test && t.id !== 'test') E(L, 'only a test capsule declares a test')
    if (t.id === 'test' && !c.test) E(L, 'test capsule requires a test declaration')
    if (c.trace && t.id !== 'trace') E(L, 'only a trace capsule declares a trace')
    if (t.id === 'trace' && !c.trace) E(L, 'trace capsule requires a trace document')
    // Ticket 2536: a named layout records a person's placement and layout values; it is never drawn, so it has no home.
    if (c.layout && t.id !== 'layout') E(L, 'only a layout capsule declares a layout')
    if (t.id === 'layout' && !c.layout) E(L, 'layout capsule requires a layout')
    if (t.renderer === undefined && c.home) E(L, 'a capsule whose type has no renderer has no home')
    const recorded = new Set()
    for (const [i, entry] of (c.layout?.entries ?? []).entries()) {
      const d = world.settings.get(entry.setting), at = `layout entry ${i}`
      if (!world.capsules.has(entry.capsule)) E(L, `${at} names unknown capsule ${entry.capsule}`)
      if (!d) { E(L, `${at} names unknown setting ${entry.setting}`); continue }
      if (!LAYOUT_SETTING(entry.setting)) E(L, `${at}: ${entry.setting} is not a placement or layout setting`)
      else checkSettingValue(world, entry.setting, d.value_type, entry.value, `${L} layout.entries[${i}].value`, errs)
      const key = `${entry.capsule} ${entry.setting}`
      if (recorded.has(key)) E(L, `${at} repeats ${entry.capsule} ${entry.setting}`)
      recorded.add(key)
    }
    for (const [field, declaration] of Object.entries(c.state_fields ?? {})) {
      checkUnits(declaration.value_type, `${L} state_fields.${field}`)
      checkValue(world, declaration.value_type, declaration.default, `${L} state_fields.${field} default`, errs)
    }
    if (c.machine && op(c)?.name !== 'state_machine') E(L, 'only a state_machine capsule declares a machine')
    if (op(c)?.name === 'state_machine') {
      const m = c.machine
      if (!m) E(L, 'state_machine requires a machine declaration')
      else {
        const states = new Map(m.states.map(s => [s.name, s]))
        if (states.size !== m.states.length) E(L, 'machine state names repeat')
        if (!states.has(m.initial)) E(L, `machine initial names unknown state ${m.initial}`)
        const priorities = new Set(), edges = new Map(), unguarded = new Map(), indegree = new Map([...states.keys()].map(s => [s, 0]))
        const actions = new Set()
        for (const state of m.states) for (const phase of ['entry', 'exit']) for (const action of state[phase]) {
          actions.add(action)
          const target = world.capsules.get(action), operation = op(target)
          if (!target || container(action)?.id !== id) E(L, `machine ${phase} action ${action} must name an owned capsule`)
          if (!operation || !world.ops.has(operation.name)) E(L, `machine ${phase} action ${action} must run a catalogued op or effect`)
          else {
            const schema = schemas.get('urn:capsuleer:capsule:1')
            check(schema.$defs.Op, operation, `${L} effective action op ${action}`, schema, errs)
            if (['program', 'script', 'state_machine'].includes(operation.name) || (STEP_OPS.has(operation.name) && !['set', 'effect'].includes(operation.name)))
              E(L, `machine ${phase} action ${action} cannot run control op ${operation.name}; call a component through use`)
          }
        }
        for (const tr of m.transitions) {
          for (const end of ['from', 'to']) if (!states.has(tr[end])) E(L, `machine transition ${end} names unknown state ${tr[end]}`)
          if (!world.events.has(tr.event)) E(L, `machine transition names unknown event ${tr.event}${nearest(tr.event, [...world.events.keys()])}`)
          const key = JSON.stringify([tr.from, tr.event, tr.priority])
          if (priorities.has(key)) E(L, `machine transitions from ${tr.from} on ${tr.event} have equal priority ${tr.priority}`)
          priorities.add(key)
          if (tr.guard) {
            const owner = world.capsules.get(tr.guard.capsule)
            const guard = owner && portsOf(owner).find(p => p.name === tr.guard.port && p.direction === 'out')
            if (container(tr.guard.capsule)?.id !== id || !guard || !sameType(guard.value_type, { kind: 'bool' }) || STEP_OPS.has(op(owner)?.name))
              E(L, 'machine guard must read an owned boolean output port')
          }
          if (!states.has(tr.from) || !states.has(tr.to)) continue
          edges.set(tr.from, [...(edges.get(tr.from) ?? []), tr.to])
          if (!tr.guard) {
            unguarded.set(tr.from, [...(unguarded.get(tr.from) ?? []), tr.to])
            indegree.set(tr.to, indegree.get(tr.to) + 1)
          }
        }
        const reached = new Set(), pending = [m.initial]
        while (pending.length) {
          const state = pending.pop()
          if (reached.has(state)) continue
          reached.add(state); pending.push(...(edges.get(state) ?? []))
        }
        for (const state of states.keys()) if (!reached.has(state)) E(L, `machine state ${state} is unreachable from ${m.initial}`)
        const ready = [...states.keys()].filter(s => indegree.get(s) === 0)
        let removed = 0
        while (ready.length) {
          const state = ready.pop(); removed++
          for (const to of unguarded.get(state) ?? []) {
            indegree.set(to, indegree.get(to) - 1)
            if (indegree.get(to) === 0) ready.push(to)
          }
        }
        if (removed !== states.size) E(L, 'machine has a cycle of unguarded transitions')
        const ceiling = world.settings.get('logic.step_budget')?.value_type.max
        const budget = limit(c, 'logic.step_budget')
        if (m.max_steps_per_event > ceiling) E(L, `machine max_steps_per_event exceeds catalogue ceiling ${ceiling}`)
        // Conservative static bound: multiply the largest dispatch and action cost by the declared count;
        // the runtime takes at most one transition per event. Initial entry actions also consume steps.
        const cost = m.transitions.reduce((max, tr) => Math.max(max, 1 + (states.get(tr.from)?.exit.length ?? 0) + (states.get(tr.to)?.entry.length ?? 0)), 1)
        if (m.max_steps_per_event * cost + (states.get(m.initial)?.entry.length ?? 0) > budget)
          E(L, `machine work per event exceeds logic.step_budget ${budget}`)
        for (const child of world.capsules.values()) if (container(child.id)?.id === id && ['effect', 'set'].includes(op(child)?.name) && !actions.has(child.id))
          E(L, `machine action ${child.id} is not named in any entry or exit`)
      }
    }
    if (new Set(ports.map(p => p.name)).size !== ports.length) E(L, 'port names repeat')
    for (const p of c.ports ?? []) checkUnits(p.value_type, `${L} port ${p.name}`)
    // A binding feeds an input, or is the value of a data capsule's output (a cell); one binding per port.
    if (new Set((c.bindings ?? []).map(b => b.port)).size !== (c.bindings ?? []).length) E(L, 'a port is bound twice')
    for (const b of c.bindings ?? []) {
      if (!ports.some(x => x.name === b.port)) E(L, `binding for unknown port ${b.port}${nearest(b.port, ports.map(x => x.name))}`)
      if (b.source.kind === 'setting' && !world.settings.has(b.source.ref)) E(L, `binding reads unknown setting ${b.source.ref}`)
      if (b.source.kind === 'variable') {
        const v = op(world.capsules.get(b.source.ref)), p = ports.find(x => x.name === b.port)
        if (v?.name !== 'variable') E(L, `binding reads ${b.source.ref}, which is not a variable`)
        else if (v.audience !== 'shared') E(L, `binding reads ${b.source.ref}, a local variable; wire it inside its program or script instead`)
        else if (p && !sameType(p.value_type, v.value_type)) E(L, `port ${b.port} is ${JSON.stringify(p.value_type)} but variable ${b.source.ref} is ${JSON.stringify(v.value_type)}`)
      }
      // No setting, variable or event value is a secret, so a secret port is bound only to its component's secret
      // input of the same purpose.
      const bound = ports.find(x => x.name === b.port)
      if (bound?.value_type?.kind === 'secret') {
        const owner = b.source.kind === 'context' && container(id)
        const source = owner && portsOf(owner).find(x => x.direction === 'in' && x.name === b.source.ref)
        if (!source || !sameType(source.value_type, bound.value_type)) E(L, `port ${b.port} takes a secret; bind it only to a ${bound.value_type.purpose} secret input of its component`)
      }
    }
    if (c.logic) {
      const o = op(c)
      const period = ['timer', 'debounce', 'throttle'].includes(o.name) ? o.duration_ms : o.name === 'count_in_window' ? o.window_ms : o.name === 'trigger' && o.on === 'clock' ? o.every_ms : null
      if (period !== null) {
        const floor = limit(container(id) ?? c, 'logic.min_period_ms')
        if (period < floor) E(L, `period ${period} ms is below logic.min_period_ms ${floor}`)
      }
      if (policyOf(t, 'logic.bypassed') === 'off') E(L, `type ${t.id} has logic switched off`)
      if (t.logic && t.logic.op !== o.name) E(L, `type ${t.id} runs ${t.logic.op}, not ${o.name}`)
      checkUnits(o.value_type, `${L} ${o.name}`)
      checkUnits(o.result_type, `${L} ${o.name} result`)
      if (!world.ops.has(o.name)) E(L, `unknown op ${o.name}`)
      if (o.name === 'record_get' && !Object.hasOwn(o.value_type.fields, o.field)) E(L, `record_get names unknown field ${o.field}`)
      if (o.name === 'record_make') {
        const fields = o.value_type.fields, names = Object.keys(fields).map(k => recordPort(o, k))
        if (new Set(names).size !== names.length || names.includes('out') || Object.keys(o.field_ports ?? {}).some(k => !Object.hasOwn(fields, k))) E(L, 'record_make field ports must name declared fields, be unique and avoid output out')
      }
      if (['union_make', 'union_read'].includes(o.name) && !Object.hasOwn(o.value_type.cases, o.case)) E(L, `${o.name} names unknown case ${o.case}`)
      if (o.name === 'interval_math' && !['int', 'decimal', 'duration'].includes(o.value_type.of.kind)) E(L, 'interval_math requires numeric intervals, not timestamps')
      if (o.name === 'sort' && !ordered.includes(o.value_type.item.kind)) E(L, 'sort requires ordered scalar items')
      if (LIST_CALLS.has(o.name)) {
        const comp = world.capsules.get(o.component), iface = declaredPorts(comp)
        if (op(comp)?.name !== 'program') E(L, `${o.name} requires a program component`)
        if (comp && o.revision > comp.revision) E(L, `${o.name} pins a future component revision`)
        const result = iface.find(p => p.name === 'out' && p.direction === 'out')?.value_type
        const expected = [{ name: 'item', direction: 'in', value_type: o.value_type.item },
          ...(o.name === 'reduce' ? [{ name: 'accumulator', direction: 'in', value_type: o.result_type }] : []),
          { name: 'out', direction: 'out', value_type: o.name === 'filter' ? { kind: 'bool' } : o.name === 'group' ? { kind: 'text', max_bytes: 64, format: 'token' } : o.name === 'reduce' ? o.result_type : result }]
        if (!result || iface.length !== expected.length || expected.some(p => !iface.some(q => q.name === p.name && q.direction === p.direction && sameType(q.value_type, p.value_type) && !q.many)))
          E(L, `${o.name} component interface must be ${o.name === 'reduce' ? 'item, accumulator -> out' : 'item -> out'} with matching types and units`)
      }
      if (o.name === 'branch' && o.kind) {
        const arms = o.cases ?? o.ranges, exits = arms.map(a => a.exit)
        if (new Set(exits).size !== exits.length || exits.some(e => ['default', 'catch', 'finally', 'next', 'then', 'else', 'body', 'done'].includes(e))) E(L, 'branch exits must be unique and not reserved')
        if (o.kind === 'union') {
          const cases = arms.map(a => a.case)
          if (new Set(cases).size !== cases.length || cases.some(k => !Object.hasOwn(o.value_type.cases, k))) E(L, 'branch cases must be unique declared union cases')
        } else {
          if (!['int', 'decimal', 'duration', 'timestamp'].includes(o.value_type.kind)) E(L, 'branch ranges require interval-compatible scalar types')
          for (const [i, a] of arms.entries()) checkValue(world, { kind: 'interval', of: o.value_type }, a.interval, `${L} range[${i}]`, errs)
        }
      }
      if (o.unit) checkUnit(o.unit, `${L} ${o.name}`)
      // A convert changes scale within one dimension (percent to ratio), never what is measured (percent to ms).
      const to = o.name === 'convert' && world.units.get(o.unit)
      if (to) for (const p of ports) for (const u of unitsOf(p.value_type)) {
        const from = world.units.get(u)
        if (from && from.dimension !== to.dimension) E(L, `convert to ${o.unit} (${to.dimension}) can't take port ${p.name} in ${u} (${from.dimension}); units convert only within one dimension`)
      }
      if (o.name === 'const') checkValue(world, o.value_type, o.value, `${L} const`, errs)
      if (o.name === 'variable') {
        checkValue(world, o.value_type, o.value, `${L} variable`, errs)
        const box = op(container(id))?.name
        if (o.audience === 'local' && !['program', 'script', 'state_machine'].includes(box)) E(L, 'a local variable lives inside a program, script or state_machine')
      }
      if (['state_get', 'state_set'].includes(o.name)) {
        const field = fieldOf(o)
        if (!field) E(L, `${o.name} names undeclared state field ${o.capsule}.${o.field}`)
        else if (field.audience === 'local' && !within(c, o.capsule)) E(L, `${o.name} cannot access local state field ${o.capsule}.${o.field}`)
      }
      if (['timer_start', 'timer_cancel'].includes(o.name)) {
        const timer = world.capsules.get(o.timer), owner = container(id)
        if (op(timer)?.name !== 'timer' || op(owner)?.name !== 'script' || container(timer?.id)?.id !== owner?.id)
          E(L, `${o.name} requires a timer owned by the same script`)
        else if (o.name === 'timer_start' && !(owner.wires ?? []).some(w => w.from.capsule === id && w.from.port === 'started' && w.to.capsule === timer.id && w.to.port === 'start'))
          E(L, 'timer_start must wire started to its timer start input')
      }
      if (o.name === 'fail') {
        if (!['rule', 'step'].includes(t.id)) E(L, 'fail runs on a rule or step capsule')
        if (!world.errors?.has(o.code)) E(L, `fail names unknown error code ${o.code}`)
        if (base.has(o.reason_key) && !base.get(o.reason_key).trim()) E(L, 'fail needs a non-empty reason')
      } else if (STEP_OPS.has(o.name) !== (t.id === 'step')) E(L, STEP_OPS.has(o.name) ? `${o.name} is a script step; only a step capsule runs it` : `a step capsule runs a script step, not ${o.name}`)
      if (STEP_OPS.has(o.name) && t.id === 'step' && op(container(id))?.name !== 'script'
        && !(op(container(id))?.name === 'state_machine' && ['set', 'effect'].includes(o.name))) E(L, `a ${o.name} step lives inside a script`)
      if (EVENT_WAITS.has(o.name) && !world.events.has(o.event)) E(L, `${o.name} names unknown event ${o.event}${nearest(o.event, [...world.events.keys()])}`)
      const call = o.name === 'use' && op(world.capsules.get(o.component))?.name === 'script'
      const timeoutSetting = o.name === 'effect' ? 'logic.effect_timeout_ms' : EVENT_WAITS.has(o.name) ? 'logic.wait_timeout_ms' : call ? 'logic.call_timeout_ms' : null
      if (timeoutSetting) {
        const d = world.settings.get(timeoutSetting)
        if (!d) E(L, `missing timeout setting ${timeoutSetting}`)
        else {
          const owner = container(id)
          const effective = limit(o.timeout_ms === undefined ? c : { ...c, values: { ...c.values, [timeoutSetting]: o.timeout_ms } }, timeoutSetting, owner ? [owner] : [])
          checkValue(world, d.value_type, o.timeout_ms ?? effective, `${L} timeout_ms`, errs)
          if (o.timeout_ms !== undefined && o.timeout_ms > effective) E(L, `timeout_ms ${o.timeout_ms} exceeds system limit ${effective}`)
        }
      } else if (o.timeout_ms !== undefined) E(L, 'timeout_ms on a use is only for a script call')
      // Ports, their types and select's, fallback's and cache's shared value type are checked against the op's
      // signature (matchPorts); what follows is what a signature can't say.
      if (o.name === 'trigger') {
        if (!world.triggerKinds.has(o.on)) E(L, `unknown trigger kind ${o.on}`)
        if ((o.on === 'event' || o.on === 'button') && !o.ref) E(L, `a ${o.on} trigger names what it listens to (ref)`)
        if (o.on === 'event' && o.ref && !world.events.has(o.ref)) E(L, `trigger names unknown event ${o.ref}${nearest(o.ref, [...world.events.keys()])}`)
        if (o.on === 'button' && o.ref && !world.capsules.has(o.ref)) E(L, `trigger button ${o.ref} does not exist`)
        if (o.on === 'clock' && !o.every_ms) E(L, 'a clock trigger needs every_ms')
        if (o.on === 'change') {
          if (!world.events.has('state.changed')) E(L, 'change trigger requires catalogued event state.changed')
          if (o.source === 'variable') {
            const variable = op(world.capsules.get(o.ref))
            if (variable?.name !== 'variable') E(L, `change trigger names unknown variable ${o.ref}`)
            else if (variable.audience === 'local' && container(o.ref)?.id !== container(id)?.id) E(L, 'change trigger cannot observe a local variable in another component')
            if (o.field !== undefined) E(L, 'variable change triggers cannot declare field')
          } else if (o.source === 'state') {
            const field = fieldOf({ capsule: o.ref, field: o.field })
            if (!field) E(L, `change trigger names undeclared state field ${o.ref}.${o.field}`)
            else if (field.audience === 'local' && !within(c, o.ref)) E(L, 'change trigger cannot observe local state in another instance')
          } else E(L, 'a change trigger needs source variable or state')
        } else if (o.source !== undefined || o.field !== undefined) E(L, 'source and field are only for change triggers')
        if (o.on !== 'clock' && o.every_ms !== undefined) E(L, 'every_ms is only for clock triggers')
        if (['call', 'clock'].includes(o.on) && o.ref !== undefined) E(L, 'ref is only for event, button or change triggers')
      }
      if (o.name === 'set') {
        if (op(world.capsules.get(o.variable))?.name !== 'variable') E(L, `set names ${o.variable}, which is not a variable`)
        else { const s = container(id)?.id; setters.set(o.variable, new Set([...(setters.get(o.variable) ?? []), s])) }
      }
      if (o.name === 'effect') {
        const a = world.effects.get(o.action)
        if (!a) E(L, `effect names unknown action ${o.action}${nearest(o.action, [...world.effects.values()].filter(a => (!a.moves_money || o.moves_money) && (!(a.needs_approval || a.handler === 'request') || o.needs_approval)).map(a => a.id))}`)
        else {
          if (a.moves_money && !o.moves_money) E(L, `effect ${o.action} moves money in the catalogue, so this step can't say it doesn't`)
          if ((a.needs_approval || a.handler === 'request') && !o.needs_approval) E(L, `effect ${o.action} needs approval in the catalogue, so this step can't drop it`)
        }
        if (o.moves_money && !o.needs_approval) E(L, `effect ${o.action} can move money, so it must need approval`)
        if (o.compensate) {
          const undo = world.capsules.get(o.compensate)
          if (op(undo)?.name !== 'effect' || undo?.type.id !== 'step' || container(undo.id)?.id !== container(id)?.id)
            E(L, `compensation ${o.compensate} must be an effect step in the same script`)
          const seen = new Set([id])
          let at = c
          while (op(at)?.compensate && world.capsules.has(op(at).compensate)) {
            at = world.capsules.get(op(at).compensate)
            if (seen.has(at.id)) { E(L, 'compensation chain is recursive'); break }
            seen.add(at.id)
          }
        }
      }
      if (o.name === 'use') {
        if (Boolean(o.each) !== (o.max_items !== undefined)) E(L, 'use each and max_items must be declared together')
        const comp = world.capsules.get(o.component), kind = op(comp)?.name
        if (!comp) E(L, `use names unknown component ${o.component}`)
        else if (kind !== 'program' && kind !== 'script') E(L, `use names ${o.component}, which is not a program or script`)
        else if (o.revision > comp.revision) E(L, `use pins ${o.component} at revision ${o.revision}, but it is only at ${comp.revision}`)
      }
    }
    // content.props against the contract the type's renderer declares; a renderer with no contract is unchecked.
    const contract = rendererContracts()[t.renderer]
    if (contract) checkProps(world, t.renderer, contract, c.content?.props ?? {}, L, errs)
    for (const [k, v] of Object.entries(c.values ?? {})) {
      const d = world.settings.get(k)
      if (!d) { E(L, `value for unknown setting ${k}`); continue }
      const pol = policyOf(t, k)
      if (pol === 'locked' || pol === 'off') E(L, `setting ${k} is ${pol} for type ${t.id}`)
      checkSettingValue(world, k, d.value_type, v, `${L} ${k}`, errs)
      if (k === 'design.parts') for (const p of Object.keys(v)) if (!(t.parts ?? []).some(x => x.name === p)) E(L, `type ${t.id} has no part "${p}"`)
    }
    for (const k of ['behaviour.show_machine', 'behaviour.pop_out_machine']) if (policyOf(t, k) !== 'off' && !Object.hasOwn(c.values ?? {}, k)) {
      const error = machineSetting(world, k, resolvedDefault(world, t, k))
      if (error) E(L, error)
    }
    // Its right-click menu is a menu capsule; what that menu offers, through every nested and linked group, must make
    // sense for this capsule. Linked groups can't loop and stop at six levels.
    if (policyOf(t, 'interaction.menu') !== 'off') {
      const valueOf = (cap, ty, k) => Object.hasOwn(cap?.values ?? {}, k) ? cap.values[k] : resolvedDefault(world, ty, k)
      const walk = (menuId, trail, depth) => {
        const m = world.capsules.get(menuId)
        if (!m) return E(L, `its menu capsule ${menuId} does not exist`)
        if (m.type.id !== 'menu') return E(L, `${menuId} is a ${m.type.id}, not a menu`)
        if (trail.includes(menuId)) return E(L, `menu links loop: ${[...trail, menuId].join(' > ')}`)
        const items = valueOf(m, world.types.get('menu'), 'content.menu.items')?.items ?? []
        for (const { item, at, level } of menuItems(items, `menu ${menuId}`)) {
          if (depth + level > MENU_DEPTH) { E(L, `${at} is nested deeper than ${MENU_DEPTH} levels`); continue }
          if (item.kind === 'menu') { walk(item.menu, [...trail, menuId], depth + level + 1); continue }
          if (item.kind === 'setting') {
            const d = world.settings.get(item.setting)
            if (!d) continue
            if (policyOf(t, item.setting) === 'off') E(L, `${at} offers ${item.setting}, which is off for type ${t.id}`)
            if (item.show === 'toggle' && d.value_type.kind !== 'bool') E(L, `${at} shows ${item.setting} as a toggle, but it is not on/off`)
            if (item.show === 'picker' && d.value_type.kind !== 'choice') E(L, `${at} shows ${item.setting} as a picker, but it is not a choice`)
            if (item.scope && !d.scopes.includes(item.scope)) E(L, `${at} writes ${item.setting} as ${item.scope}, which it doesn't allow`)
          }
          if (item.kind === 'part_style' && !(t.parts ?? []).some(x => x.name === item.part)) E(L, `${at} styles part "${item.part}", which type ${t.id} doesn't have`)
        }
      }
      walk(valueOf(c, t, 'interaction.menu'), [], 1)
    }
    if (policyOf(t, 'interaction.keymap') !== 'off') {
      const kmId = c.values && 'interaction.keymap' in c.values ? c.values['interaction.keymap'] : resolvedDefault(world, t, 'interaction.keymap')
      const km = world.capsules.get(kmId)
      if (!km) E(L, `its keymap capsule ${kmId} does not exist`)
      else if (km.type.id !== 'keymap') E(L, `${kmId} is a ${km.type.id}, not a keymap`)
      else {
        usedKeymaps.add(kmId)
        const bindings = (km.values?.['content.keymap.bindings'] ?? resolvedDefault(world, world.types.get('keymap'), 'content.keymap.bindings'))?.bindings ?? []
        for (const [n, b] of bindings.entries()) {
          if (b.scope === 'global' || b.target.capsule) continue
          if (b.target.kind === 'setting' && policyOf(t, b.target.setting) === 'off') E(L, `keymap ${kmId} binding ${n} (${triggerName(b.trigger)}) changes ${b.target.setting}, which is off for type ${t.id}`)
        }
      }
    }
    if (c.flow && op(c)?.name !== 'script') E(L, 'only a script capsule has a flow')
    if (c.finally && op(c)?.name !== 'script') E(L, 'only a script capsule declares a finally entry')
    if (c.verdict && op(c)?.name !== 'program') E(L, 'only a program capsule has a verdict')
    if (c.wires || c.verdict || c.flow) {
      if (!['program', 'script', 'state_machine'].includes(op(c)?.name)) E(L, 'only a program, script or state_machine capsule has wires')
      const members = id => id === c.id || container(id)?.id === c.id
      // Inside, the capsule's own interface ports work the other way round: an input feeds its children, an output
      // is fed by them.
      const port = (ref, dir) => {
        const owner = world.capsules.get(ref.capsule)
        if (!owner) { E(L, `wire names unknown capsule ${ref.capsule}`); return null }
        if (!members(ref.capsule)) E(L, `wire capsule ${ref.capsule} is not inside this ${op(c)?.name ?? 'capsule'}`)
        const p = portsOf(owner).find(x => x.name === ref.port)
        if (!p) { E(L, `${ref.capsule} has no port ${ref.port}${nearest(ref.port, portsOf(owner).map(x => x.name))}`); return null }
        const want = ref.capsule === c.id && dir ? (dir === 'out' ? 'in' : 'out') : dir
        if (want && p.direction !== want) E(L, `${ref.capsule}.${ref.port} is an ${p.direction} port, wired as ${dir}`)
        return p
      }
      const writers = new Map(), edges = []
      for (const [cid, cap] of world.capsules) if (members(cid)) for (const b of cap.bindings ?? []) writers.set(`${cid}.${b.port}`, 1)
      for (const w of c.wires ?? []) {
        const a = port(w.from, 'out'), b = port(w.to, 'in')
        if (a && b) supplied.add(`${w.to.capsule}.${w.to.port}`)
        if (a && b && !sameType(a.value_type, b.value_type)) E(L, `wire ${w.from.capsule}.${w.from.port} -> ${w.to.capsule}.${w.to.port} joins ${JSON.stringify(a.value_type)} to ${JSON.stringify(b.value_type)}`)
        const key = `${w.to.capsule}.${w.to.port}`
        writers.set(key, (writers.get(key) ?? 0) + 1)
        if (b && !b.many && writers.get(key) > 1) E(L, `input ${key} has more than one writer`)
        if (w.from.capsule !== c.id && w.to.capsule !== c.id) edges.push([w.from.capsule, w.to.capsule])
      }
      // A loop is only allowed through a stateful op (latch, sample, peak, timer, cycle, window, cache), which reads last step's value.
      const next = new Map()
      for (const [a, b] of edges) if (!STATEFUL.has(op(world.capsules.get(b))?.name)) next.set(a, [...(next.get(a) ?? []), b])
      const state = new Map()
      const visit = n => {
        if (state.get(n) === 1) return true
        if (state.get(n) === 2) return false
        state.set(n, 1)
        for (const m of next.get(n) ?? []) if (visit(m)) return true
        state.set(n, 2); return false
      }
      for (const n of next.keys()) if (visit(n)) { E(L, 'wires make a loop with no stateful op on it'); break }
      if (c.verdict) {
        const v = port(c.verdict, 'out')
        if (v && v.value_type.kind !== 'bool') E(L, 'the verdict must be a true/false output')
      }
    }
    if (op(c)?.name === 'script') {
      // The steps run in flow order from a trigger: each exit leads to one step, every step is reachable, no cycles.
      // A use of a script is a call step in the flow; a use of a program is a value, wired like a rule.
      const calls = x => op(x)?.name === 'use' && op(world.capsules.get(op(x).component))?.name === 'script'
      const allSteps = [...world.capsules.values()].filter(x => container(x.id)?.id === c.id && (x.type.id === 'step' || calls(x)))
      const undoIds = new Set(allSteps.flatMap(x => compensationChain(x).map(u => u.id)))
      const steps = allSteps.filter(x => !undoIds.has(x.id))
      const isStep = new Set(steps.map(x => x.id)), next = new Map(), used = new Set()
      const caught = new Map()
      if (c.finally && !isStep.has(c.finally)) E(L, `finally entry ${c.finally} must be a normal step of this script`)
      for (const f of c.flow ?? []) {
        const from = world.capsules.get(f.from), to = world.capsules.get(f.to)
        if (!isStep.has(f.from)) { E(L, `flow starts at ${f.from}, which is not a step of this script`); continue }
        if (!isStep.has(f.to)) { E(L, `flow leads to ${f.to}, which is not a step of this script`); continue }
        if (!exitsOf(from).includes(f.exit)) E(L, `${f.from} (${op(from).name}) has no ${f.exit} exit`)
        if (f.exit === 'catch') {
          for (const code of f.codes ?? []) if (!world.errors?.has(code)) E(L, `catch names unknown error code ${code}`)
          const prior = caught.get(f.from) ?? []
          const codes = f.codes ?? ['*']
          if (prior.includes('*') || (codes.includes('*') && prior.length) || codes.some(code => prior.includes(code))) E(L, `catch exits from ${f.from} overlap`)
          caught.set(f.from, [...prior, ...codes])
        } else {
          if (f.codes) E(L, 'codes are only allowed on a catch exit')
          if (used.has(`${f.from}.${f.exit}`)) E(L, `exit ${f.from}.${f.exit} leads to more than one step`)
          used.add(`${f.from}.${f.exit}`)
        }
        if (f.exit === 'finally' && (!c.finally || f.to !== c.finally)) E(L, 'a finally exit must lead to the script finally entry')
        if (op(to)?.name === 'trigger') E(L, `flow leads into trigger ${f.to}; a trigger only starts a script`)
        next.set(f.from, [...(next.get(f.from) ?? []), f.to])
      }
      const triggers = steps.filter(x => op(x).name === 'trigger')
      const ownOps = [...world.capsules.values()].filter(x => x.id !== id && within(x, id)).map(op).filter(Boolean)
      for (const trigger of triggers) {
        const tr = op(trigger), event = tr.on === 'event' ? tr.ref : tr.on === 'change' ? 'state.changed' : null
        const retriggers = ownOps.some(write => {
          if (write.name === 'emit') return write.event === event
          if (!['set', 'state_set'].includes(write.name)) return false
          if (tr.on === 'event') return tr.ref === 'state.changed'
          return tr.on === 'change' && (tr.source === 'variable' ? write.name === 'set' && write.variable === tr.ref : write.name === 'state_set' && write.capsule === tr.ref && write.field === tr.field)
        })
        if (retriggers) E(L, `script directly re-triggers itself through ${trigger.id}`)
      }
      // Every path to an index consumer must enter through this loop's body exit.
      const reachableFrom = (start, skipExit) => {
        const found = new Set(), pending = start ? [start] : []
        while (pending.length) {
          const id = pending.pop()
          if (found.has(id)) continue
          found.add(id)
          const following = skipExit ? (c.flow ?? []).filter(f => f.from === id && !skipExit(f)).map(f => f.to) : next.get(id) ?? []
          pending.push(...following)
        }
        return found
      }
      for (const s of steps.filter(s => op(s)?.name === 'loop')) {
        const body = reachableFrom(c.flow?.find(f => f.from === s.id && f.exit === 'body')?.to)
        const done = reachableFrom(c.flow?.find(f => f.from === s.id && f.exit === 'done')?.to)
        const bypass = new Set(triggers.flatMap(t => [...reachableFrom(t.id, f => f.from === s.id && f.exit === 'body')]))
        for (const w of c.wires ?? []) if (w.from.capsule === s.id && w.from.port === 'index') {
          const consumers = new Set(), pending = [w.to.capsule], seen = new Set()
          while (pending.length) {
            const id = pending.pop()
            if (seen.has(id)) continue
            seen.add(id)
            if (isStep.has(id)) consumers.add(id)
            else pending.push(...(c.wires ?? []).filter(e => e.from.capsule === id).map(e => e.to.capsule))
          }
          if (!consumers.size || [...consumers].some(id => !body.has(id) || done.has(id) || bypass.has(id))) E(L, `loop index ${s.id} is only readable inside its body`)
        }
      }
      // Ticket 2564 (decision scripting_choices): a money-moving effect runs in a loop only under one approval of the whole
      // batch. A step a loop's body reaches runs once per pass; a money-moving effect there, or a use of a script that can
      // move money, needs that loop or an enclosing one (whose body reaches it too) to set batch_approval. Every path counts
      // (review round 2, task-2587-finding-1): a step is refused when some path from a trigger enters an unbatched loop's
      // body and reaches it without entering a batched loop's body, so a batched sibling sharing the step covers only its
      // own passes. An effect undone by a money-moving compensation moves money too (task-2587-finding-3).
      const ownMoney = x => op(x)?.name === 'effect' && (op(x).moves_money === true || world.effects.get(op(x).action)?.moves_money === true)
      const movesMoney = (x, seen = new Set()) => {
        if (!x || seen.has(x.id)) return false
        seen.add(x.id)
        if (op(x)?.name === 'effect') return [x, ...compensationChain(x)].some(ownMoney)
        if (!calls(x)) return false
        const callee = world.capsules.get(op(x).component)
        return [...world.capsules.values()].some(y => container(y.id)?.id === callee.id && movesMoney(y, seen))
      }
      const loops = steps.filter(s => op(s)?.name === 'loop')
        .map(s => ({ id: s.id, batch: op(s).batch_approval === true, start: c.flow?.find(f => f.from === s.id && f.exit === 'body')?.to }))
      const batched = new Set(loops.filter(l => l.batch).map(l => l.id)), unbatchedPass = f => batched.has(f.from) && f.exit === 'body'
      const free = new Set(triggers.flatMap(t => [...reachableFrom(t.id, unbatchedPass)]))
      for (const l of loops) {
        l.body = reachableFrom(l.start)
        l.unapproved = l.batch || !free.has(l.id) ? new Set() : reachableFrom(l.start, unbatchedPass)
      }
      for (const x of steps) {
        const around = loops.filter(l => l.unapproved.has(x.id))
        if (!around.length || !movesMoney(x)) continue
        const inner = around.reduce((a, b) => b.body.size < a.body.size ? b : a).id
        const undo = op(x).name === 'effect' && !ownMoney(x) && compensationChain(x).find(ownMoney)
        if (undo) E(L, `effect ${x.id} is undone by money-moving ${undo.id}, in loop ${inner}, and no loop around it sets batch_approval`)
        else if (op(x).name === 'effect') E(L, `money-moving effect ${x.id} runs in loop ${inner}, and no loop around it sets batch_approval`)
        else E(L, `${x.id} uses ${op(x).component}, which can move money, in loop ${inner}, and no loop around it sets batch_approval`)
      }
      for (const s of steps) if (op(s)?.name === 'branch' && op(s).kind)
        for (const exit of exitsOf(s).filter(e => !['catch', 'finally'].includes(e)))
          if (!used.has(`${s.id}.${exit}`)) E(L, `multi-way branch ${s.id} needs its ${exit} exit`)
      for (const cancel of steps.filter(s => op(s)?.name === 'timer_cancel')) {
        const starters = new Set(steps.filter(s => op(s)?.name === 'timer_start' && op(s).timer === op(cancel).timer).map(s => s.id))
        const bypass = new Set(triggers.flatMap(t => [...reachableFrom(t.id, f => starters.has(f.from) && f.exit === 'next')]))
        if (!starters.size || bypass.has(cancel.id)) E(L, `timer_cancel ${cancel.id} must follow a successful start of its timer by this script on every path`)
      }
      if (!triggers.length) E(L, 'a script needs a trigger')
      const reached = new Set(), state = new Map(), order = []
      let cyclic = false
      const walk = n => {
        reached.add(n)
        if (state.get(n) === 1) { cyclic = true; return }
        if (state.get(n) === 2) return
        state.set(n, 1)
        for (const m of next.get(n) ?? []) walk(m)
        state.set(n, 2)
        order.push(n)
      }
      for (const tr of triggers) walk(tr.id)
      if (cyclic) E(L, 'the flow loops back on itself; repeat steps with a loop step instead')
      for (const s of steps) if (!reached.has(s.id)) E(L, `step ${s.id} can't be reached from a trigger`)
      if (c.finally && isStep.has(c.finally)) {
        const cleanup = new Set(), pending = [c.finally]
        while (pending.length) {
          const id = pending.pop()
          if (cleanup.has(id)) continue
          cleanup.add(id); pending.push(...(next.get(id) ?? []))
        }
        const finalMemo = new Map()
        const guaranteed = (id, trail = new Set()) => {
          if (id === c.finally) return true
          if (trail.has(id)) return false
          if (finalMemo.has(id)) return finalMemo.get(id)
          const following = next.get(id) ?? []
          const result = following.length > 0 && following.every(to => guaranteed(to, new Set([...trail, id])))
          finalMemo.set(id, result)
          return result
        }
        for (const s of steps) if (!cleanup.has(s.id)) {
          // Every step can fail (including budgets); uncaught failures have an explicit cleanup route.
          if (!used.has(`${s.id}.finally`)) E(L, `finally path can be skipped: ${s.id} has no finally exit`)
          for (const exit of exitsOf(s).filter(e => !['catch', 'finally'].includes(e)))
            if (!used.has(`${s.id}.${exit}`)) E(L, `finally path can be skipped: ${s.id} has no ${exit} exit`)
          if (!guaranteed(s.id)) E(L, `finally path can be skipped from ${s.id}`)
        }
      }
      // Effects per run: an effect step counts once per pass of every loop body it sits in, and a call counts the
      // called script's own max_effects. Both branch paths and both loop exits count, even when they join.
      const passes = new Map(), outgoing = new Map(), forward = order.reverse()
      for (const f of c.flow ?? []) if (isStep.has(f.from) && isStep.has(f.to))
        outgoing.set(f.from, [...(outgoing.get(f.from) ?? []), f])
      for (const tr of triggers) {
        const visits = new Map([[tr.id, 1]])
        // Add all incoming executions before visiting a step. Separate triggers retain the previous maximum.
        for (const n of forward) {
          const k = visits.get(n) ?? 0
          if (!k) continue
          passes.set(n, Math.max(passes.get(n) ?? 0, k))
          const times = op(world.capsules.get(n))?.max_iterations ?? 1
          for (const f of outgoing.get(n) ?? [])
            visits.set(f.to, (visits.get(f.to) ?? 0) + (f.exit === 'body' ? k * times : k))
        }
      }
      let effects = [...world.capsules.values()].filter(x => container(x.id)?.id === c.id).reduce((sum, x) => sum + programEffects(x), 0)
      for (const [n, k] of passes) {
        const x = world.capsules.get(n)
        if (op(x)?.name === 'effect') effects += k * (1 + compensationChain(x).length)
        else if (calls(x)) effects += k * componentEffects(x)
      }
      const most = effectBudget(c)
      if (effects > most) E(L, `may run up to ${effects} effects, over its max_effects of ${most}`)
    }
  }
  const componentNodes = root => reachOf(world, root)
  const targetOf = (ref, L, exact = false) => {
    const c = world.capsules.get(ref.capsule)
    if (!['program', 'script'].includes(op(c)?.name)) { E(L, 'target must name a program or script'); return null }
    if (ref.revision > c.revision || exact && ref.revision !== c.revision) E(L, 'target revision must match an available snapshot')
    return c
  }
  // A signal carries no stored value: a fixed input, trigger payload, expected output or stub output on a signal port
  // marks one occurrence as {"signal": true}, as a fixed signal binding does.
  const valuesOf = (values, ports, direction, L, required = false) => {
    for (const [name, value] of Object.entries(values)) {
      const port = ports.find(p => p.name === name && p.direction === direction)
      if (!port) E(L, `undeclared ${direction} port ${name}`)
      else if (port.value_type.kind === 'signal') {
        const test = schemas.get('urn:capsuleer:test:1'), marker = []
        check(test.$defs.SignalOccurrence, value, `${L}.${name}`, test, marker)
        if (marker.length) E(L, `signal ${name} takes {"signal": true}, an occurrence, not a stored value`)
      } else checkValue(world, port.value_type, value, `${L}.${name}`, errs)
    }
    if (required) for (const port of ports) if (port.direction === direction && port.required && !Object.hasOwn(values, port.name)) E(L, `missing fixed input ${port.name}`)
  }
  // shape: where the exit's errors go (a trace older than this world may have taken an exit since renamed).
  const resultOf = (result, node, L, shape = errs) => {
    if (result.exit === null && exitsOf(node).some(e => !['catch', 'finally'].includes(e)) && result.error_code == null) shape.push(`${L}: null exit requires a terminal step or an error`)
    if (result.exit !== null && !exitsOf(node).includes(result.exit)) shape.push(`${L}: unknown exit ${result.exit}`)
    if (result.error_code !== undefined && result.error_code !== null && !world.errors.has(result.error_code)) E(L, `unknown error code ${result.error_code}`)
  }
  for (const c of world.capsules.values()) if (op(c)?.name === 'program') {
    let effects = 0
    for (const x of world.capsules.values()) if (container(x.id)?.id === c.id) {
      const o = op(x)
      if (o?.name === 'emit') effects++
      else if (o?.name === 'program') effects += effectBudget(x)
      else if (o?.component) effects += componentEffects(x)
    }
    if (effects > effectBudget(c)) E(`capsule ${c.id} (${c.label})`, `program may emit ${effects} events, over its max_effects of ${effectBudget(c)}`)
  }
  // A declaration-only test never resolves real effects; its entire call graph requires stubs.
  for (const c of world.capsules.values()) if (c.test) {
    const t = c.test, L = `test ${c.id} (${c.label})`, target = targetOf(t.target, L)
    if (!target) continue
    const nodes = componentNodes(target.id), ports = portsOf(target)
    const fixedBindings = new Set()
    if (t.recording) {
      let lastClock = t.recording.at
      for (const reading of t.recording.clock ?? []) {
        if (reading < lastClock) E(`${L} recording`, `clock readings must not go backwards: ${reading} is before ${lastClock}`)
        lastClock = reading
      }
      for (const record of t.recording.events) {
        if (record.at < t.recording.at) E(`${L} recording event ${record.event}`, `event time ${record.at} is before the start ${t.recording.at}`)
        const event = world.events.get(record.event)
        if (!event) { E(`${L} recording`, `recording event ${record.event} is uncatalogued`); continue }
        valuesOf(record.payload, event.payload.map(p => ({ ...p, direction: 'in', required: true })), 'in', `${L} recording event ${record.event} payload`, true)
      }
    }
    for (const binding of t.bindings) {
      const node = world.capsules.get(binding.capsule), key = `${binding.capsule}.${binding.port}`
      const p = node && portsOf(node).find(p => p.name === binding.port)
      if (!nodes.has(binding.capsule) || !p || !node.bindings?.some(b => b.port === binding.port)) { E(L, 'fixed binding must name a bound port in the target call graph'); continue }
      if (fixedBindings.has(key)) E(L, 'fixed binding is declared twice')
      fixedBindings.add(key)
      if (p.value_type.kind === 'signal') {
        if (binding.signal !== true) E(L, 'fixed signal binding requires signal: true and no stored value')
      } else if (binding.signal !== undefined) E(L, 'signal marker requires a signal port')
      else checkValue(world, p.value_type, binding.value, `${L} binding ${key}`, errs)
    }
    for (const id of nodes) for (const b of world.capsules.get(id)?.bindings ?? [])
      if (!fixedBindings.has(`${id}.${b.port}`)) E(L, `missing fixed binding ${id}.${b.port}`)
    valuesOf(t.inputs, ports, 'in', `${L} inputs`, true)
    valuesOf(t.expect.outputs ?? {}, ports, 'out', `${L} expected outputs`)
    if (t.expect.verdict !== undefined && (!target.verdict || op(target)?.name !== 'program')) E(L, 'expected verdict requires a program verdict')
    const triggers = new Set()
    for (const input of t.triggers) {
      const node = world.capsules.get(input.capsule)
      if (!nodes.has(input.capsule) || op(node)?.name !== 'trigger' || container(node.id)?.id !== target.id) { E(L, 'fixed trigger must belong to the target script'); continue }
      if (triggers.has(node.id)) E(L, 'fixed trigger is declared twice')
      triggers.add(node.id)
      const expected = portsOf(node).map(p => ({ ...p, direction: 'in', required: true }))
      valuesOf(input.payload, expected, 'in', `${L} trigger ${node.id}`, true)
    }
    if (op(target)?.name === 'script' && !triggers.size) E(L, 'script test requires a fixed trigger')
    if (op(target)?.name === 'program' && t.triggers.length) E(L, 'program test cannot fire script triggers')
    if (!Object.keys(t.expect.outputs ?? {}).length && !(t.expect.exits?.length) && t.expect.error_code == null && t.expect.verdict === undefined) E(L, 'test requires an output, exit or error expectation')
    // An expected exit may be null with the error the run stops on; a stubbed step's expected result is its stub's.
    for (const result of t.expect.exits ?? []) {
      const node = world.capsules.get(result.capsule)
      if (!nodes.has(result.capsule) || !node) { E(L, 'expected exit must belong to the target component'); continue }
      resultOf(result, node, L)
      const stub = t.effects.responses.find(s => s.capsule === result.capsule)
      if (stub && (stub.exit !== result.exit || stub.error_code !== (result.error_code ?? null)))
        E(L, `expected exit of ${result.capsule} differs from its effect stub`)
    }
    if (t.expect.error_code != null && !world.errors.has(t.expect.error_code)) E(L, 'test names unknown expected error code')
    const responses = new Set()
    for (const stub of t.effects.responses) {
      const node = world.capsules.get(stub.capsule)
      if (!nodes.has(stub.capsule) || !['effect', 'emit'].includes(op(node)?.name)) { E(L, 'stub must name an effect or emit in the target call graph'); continue }
      if (responses.has(stub.capsule)) E(L, 'effect stub is declared twice')
      responses.add(stub.capsule)
      if (stub.at != null) {
        // Only an effect's completion is recorded; an emit is answered at once and has no completion to time.
        if (op(node).name !== 'effect') E(`${L} effects.responses stub ${stub.capsule}`, 'an emit stub cannot declare a completion time (at); only an effect stub may')
        else if (!t.recording) E(`${L} effects.responses stub ${stub.capsule}`, 'a stub completion time requires the run recording')
        else if (stub.at < t.recording.at) E(`${L} effects.responses stub ${stub.capsule}`, `stub completion ${stub.at} is before the start ${t.recording.at}`)
      }
      valuesOf(stub.outputs, portsOf(node), 'out', `${L} stub ${node.id}`)
      resultOf(stub, node, L)
    }
    for (const id of nodes) if (['effect', 'emit'].includes(op(world.capsules.get(id))?.name) && !responses.has(id)) E(L, `missing effect stub for ${id}`)
  }
  const confidential = confidentiality(world, portsOf, declaredPorts, container)
  // A secret's handle reaches only the effects its secret capsule lists, wherever it is passed on to.
  const carries = secretFlow(world, portsOf, container)
  for (const [id, c] of world.capsules) {
    const o = op(c)
    if (o?.name === 'effect') for (const p of portsOf(c)) if (p.direction === 'in' && p.value_type?.kind === 'secret')
      for (const s of carries(id, p.name)) if (!(op(world.capsules.get(s)).effects ?? []).includes(o.action))
        E(`capsule ${id} (${c.label})`, `secret ${s} reaches effect action ${o.action} (${p.name}), which isn't among the effects it lists`)
  }
  // A trace is checked against the snapshot it recorded, and the validator holds one: this world. An older revision
  // proves nothing, so every trace gets every check that doesn't depend on its target's exact past form - access, step
  // membership and ops, and confidentiality and outcome redaction judged by today's declarations (a value secret today
  // is redacted in old traces too). A trace older than this world relaxes only what later revisions may have changed:
  // its target revision (at most the current one), and port and exit shapes - a port that no longer resolves to the
  // same type, or an exit no longer declared, is accepted only redacted, since nothing today says it was public.
  const redacted = outcome => outcome !== null && typeof outcome === 'object'
  for (const { doc: trace, label } of recordedTraces(world)) {
    const L = `trace ${trace.run_id} (${label})`, older = trace.world_revision < world.revision
    // What a record says about which secret arrived is checked first, on every record of every step, apart from every
    // other check and relaxation below (secretRecord), so no path that accepts or skips a record can bypass it. A record
    // whose port or source no longer resolves on an older trace has unresolved provenance: every field of it, its own
    // key included, is the trace's word alone. At a step a secret can reach today (a secret-typed port, or one a
    // secret's handle reaches) it is refused outright and the trace must be rewritten or dropped (unresolved provenance
    // near a secret, refining old_traces_fail_closed); elsewhere it fails closed, naming no handle and only its own port.
    // capc's types phase mirrors both: secret_record on today's traces, the refusal on older ones.
    for (const step of trace.steps) {
      const c = world.capsules.get(step.capsule)
      const nearSecret = c && portsOf(c).some(p => p.value_type?.kind === 'secret' || carries(c.id, p.name).size)
      if (c) for (const [group, direction] of [['inputs', 'in'], ['outputs', 'out']]) for (const [name, record] of Object.entries(step[group])) {
        const p = portsOf(c).find(x => x.name === name && x.direction === direction), source = record.source
        const sourceType = source.kind === 'setting' ? world.settings.get(source.setting)?.value_type
          : portsOf({ id: source.capsule }).find(x => x.name === source.port)?.value_type
        const resolved = p && (!older || (sourceType && sameType(sourceType, p.value_type)))
        if (older && !resolved && nearSecret) {
          E(L, `trace records ${c.id}.${name} with provenance that no longer resolves, at a step a secret can reach: rewrite or drop the trace`)
          continue
        }
        for (const problem of secretRecord(record, resolved ? p : undefined, c.id, name, carries(c.id, name), id => world.capsules.get(id)?.revision, older))
          E(older ? L : `${L} ${c.id}.${name}`, problem)
      }
    }
    if (trace.world_revision > world.revision) { E(L, 'trace world_revision is newer than the loaded snapshot'); continue }
    const target = targetOf(trace.target, L, !older)
    if (!target) continue
    const nodes = componentNodes(target.id), access = new Set(trace.access), decided = new Set()
    if (!access.has(target.id)) E(L, 'trace access must include its target')
    for (const id of access) if (!world.capsules.has(id)) E(L, 'trace access names unknown capsule')
    // Access names what a reader must be allowed to read, and must not depend on the run, or it would say which
    // branch ran: it names exactly what the target could reach, whatever the trace recorded. This holds at every
    // revision: an older revision is no evidence its target could reach anything it doesn't reach today, and an extra
    // name could still carry what ran (old_traces_fail_closed relaxes only target revisions and port and exit shapes).
    const readable = accessOf(world, target.id)
    const unnamed = [...readable].filter(id => id !== target.id && !access.has(id))
    const unreachable = [...access].filter(id => world.capsules.has(id) && !readable.has(id))
    if (unnamed.length) E(L, `trace access must name everything its target could reach, not only what ran (missing ${unnamed.join(', ')})`)
    if (unreachable.length) E(L, `trace access names ${unreachable.join(', ')}, which its target can't reach`)
    for (const step of trace.steps) {
      const c = world.capsules.get(step.capsule)
      if (!nodes.has(step.capsule) || !op(c)) { E(L, 'trace step must belong to its target component'); continue }
      if (!access.has(c.id)) E(L, 'trace access must include every recorded capsule')
      if (step.op !== op(c).name || !world.ops.has(step.op)) E(L, 'trace step op differs from the loaded snapshot')
      // Which way a step went is as confidential as what decided it: its outcome is recorded redacted, and a step
      // reached through a confidential outcome isn't recorded at all, since its presence would show the way.
      if (confidential.reached(c.id)) E(L, `trace must not record ${c.id}, reached through a redacted outcome`)
      // A step deciding on a confidential value is recorded at most once: another visit (a loop's next iteration) is
      // reached through that decision, and the count would show it.
      if (confidential.outcome(c.id)) {
        if (decided.has(c.id)) E(L, `trace must not record ${c.id} again, reached through its own redacted outcome`)
        decided.add(c.id)
      }
      if (redacted(step.exit) !== redacted(step.error_code)) E(L, 'trace redacts an outcome whole: its exit and error_code together')
      else if (!redacted(step.exit)) {
        if (confidential.outcome(c.id)) E(L, 'trace must redact a secret or derived outcome')
        const shape = []
        resultOf(step, c, L, shape)
        if (shape.length && older) E(L, `trace must redact the outcome of ${c.id}, whose exits have since changed`)
        else errs.push(...shape)
      }
      if (step.log) {
        if (op(c).name !== 'log' || step.log.level !== op(c).level || step.log.message_key !== op(c).message_key) E(L, 'trace log differs from its log op')
        if (!world.logLevels.has(step.log.level)) E(L, 'trace log names unknown level')
      } else if (op(c).name === 'log') E(L, 'trace log step must record its level and message key')
      for (const [group, direction] of [['inputs', 'in'], ['outputs', 'out']]) for (const [name, record] of Object.entries(step[group])) {
        const p = portsOf(c).find(p => p.name === name && p.direction === direction), source = record.source
        const origin = world.capsules.get(source.capsule)
        if (!origin || !access.has(source.capsule)) { E(L, 'trace access must include each value source capsule'); continue }
        const sourceType = source.kind === 'setting' ? world.settings.get(source.setting)?.value_type
          : portsOf(origin).find(p => p.name === source.port)?.value_type
        // The shape a record names: its port and its source's type. On an older trace a shape that no longer holds is
        // accepted only redacted; today's world can't vouch that it was public.
        const shape = !p ? [`trace names undeclared ${direction} port ${name}`]
          : !sourceType || !sameType(sourceType, p.value_type) ? ['trace value source has unknown or mismatched type'] : []
        if (shape.length) {
          if (!older) E(L, shape[0])
          else if (!record.secret) E(L, `trace must redact ${c.id}.${name}, whose port has since changed`)
          continue
        }
        const secret = origin.secret || confidential.port(c.id, name) || (source.kind === 'setting' ? confidential.setting(source.setting) : confidential.port(source.capsule, source.port))
        if (secret && !record.secret) {
          E(L, 'trace must redact a secret or derived value')
          // A value on a secret port is a type error too: a secret has no value.
          if (p.value_type.kind === 'secret' && !older) checkValue(world, p.value_type, record.value, `${L} ${c.id}.${name}`, errs)
        } else if (!record.secret) {
          const value = []
          checkValue(world, p.value_type, record.value, `${L} ${c.id}.${name}`, value)
          if (value.length && older) E(L, `trace must redact ${c.id}.${name}, whose port has since changed`)
          else errs.push(...value)
        }
      }
    }
  }
  // Component interface inputs are supplied by each use; required inputs of executable nodes need a source.
  for (const [id, c] of world.capsules) {
    if (!op(c) || ['program', 'script'].includes(op(c).name)) continue
    for (const p of portsOf(c)) if (p.direction === 'in' && p.required && !supplied.has(`${id}.${p.name}`))
      E(`capsule ${id} (${c.label})`, `required input ${p.name} needs a wire or binding`)
  }
  for (const [v, scripts] of setters) if (scripts.size > 1) E(`variable ${v}`, `set by more than one script (${[...scripts].join(', ')}); one script writes a variable`)
  // A component can't use itself, directly, through other components, or through the programs nested inside it.
  const parts = new Map()
  for (const [id, c] of world.capsules) {
    const box = container(id), kind = op(c)?.name
    if (!box) continue
    if (kind === 'use' || LIST_CALLS.has(kind)) parts.set(box.id, [...(parts.get(box.id) ?? []), op(c).component])
    if (kind === 'program' || kind === 'script') parts.set(box.id, [...(parts.get(box.id) ?? []), id])
  }
  const mark = new Map()
  const looped = n => {
    if (mark.get(n) === 1) return true
    if (mark.get(n) === 2) return false
    mark.set(n, 1)
    for (const m of parts.get(n) ?? []) if (looped(m)) return true
    mark.set(n, 2); return false
  }
  for (const n of parts.keys()) if (looped(n)) { E(`component ${n}`, 'uses itself, directly or through other components'); break }
  // Static bounds: physical descendants count once, including those inside groups and nested components.
  // Use depth counts calls (not containment); containment still exposes uses inside nested components.
  const children = new Map()
  for (const c of world.capsules.values()) if (c.home) children.set(c.home.capsule, [...(children.get(c.home.capsule) ?? []), c])
  const descendants = root => {
    const found = new Map(), pending = [...(children.get(root) ?? [])]
    while (pending.length) {
      const c = pending.pop()
      if (c.id === root || found.has(c.id)) continue
      found.set(c.id, c); pending.push(...(children.get(c.id) ?? []))
    }
    return [...found.values()]
  }
  const depthMemo = new Map()
  const useDepth = (id, trail = new Set()) => {
    if (trail.has(id)) return Infinity
    if (depthMemo.has(id)) return depthMemo.get(id)
    const next = new Set([...trail, id])
    let depth = 0
    for (const c of children.get(id) ?? []) {
      const kind = op(c)?.name
      if (kind === 'use' || LIST_CALLS.has(kind)) depth = Math.max(depth, 1 + useDepth(op(c).component, next))
      else if (children.has(c.id)) depth = Math.max(depth, useDepth(c.id, next))
    }
    depthMemo.set(id, depth)
    return depth
  }
  for (const c of world.capsules.values()) if (['program', 'script', 'state_machine'].includes(op(c)?.name)) {
    const L = `capsule ${c.id} (${c.label})`, nodes = descendants(c.id)
    const count = nodes.filter(x => op(x) || portsOf(x).length || world.types.get(x.type.id)?.logic).length
    if (count > limit(c, 'logic.max_nodes')) E(L, `has ${count} nodes, over logic.max_nodes ${limit(c, 'logic.max_nodes')}`)
    const depth = useDepth(c.id)
    if (depth > limit(c, 'logic.max_depth')) E(L, `use depth ${depth} is over logic.max_depth ${limit(c, 'logic.max_depth')}`)
    const incoming = new Map(), outgoing = new Map()
    const edge = (a, b) => {
      outgoing.set(a, (outgoing.get(a) ?? 0) + 1)
      incoming.set(b, (incoming.get(b) ?? 0) + 1)
    }
    for (const cap of [c, ...nodes]) {
      for (const w of cap.wires ?? []) edge(w.from.capsule, w.to.capsule)
      for (const f of cap.flow ?? []) edge(f.from, f.to)
      for (const b of cap.bindings ?? []) {
        if (b.source.kind === 'variable') edge(b.source.ref, cap.id)
        else incoming.set(cap.id, (incoming.get(cap.id) ?? 0) + 1)
      }
    }
    for (const [id, n] of incoming) if (n > limit(c, 'logic.max_fan_in')) E(L, `${id} fan in ${n} is over logic.max_fan_in ${limit(c, 'logic.max_fan_in')}`)
    for (const [id, n] of outgoing) if (n > limit(c, 'logic.max_fan_out')) E(L, `${id} fan out ${n} is over logic.max_fan_out ${limit(c, 'logic.max_fan_out')}`)
  }
  const globals = new Map()
  for (const kmId of usedKeymaps) {
    const km = world.capsules.get(kmId)
    for (const b of km.values?.['content.keymap.bindings']?.bindings ?? []) {
      if (b.scope !== 'global' || b.enabled === false) continue
      const name = triggerName(b.trigger)
      if (globals.has(name) && globals.get(name) !== kmId) E(`keymap ${kmId}`, `${name} is bound app-wide here and in ${globals.get(name)}`)
      else globals.set(name, kmId)
    }
  }
  for (const { doc: v, label } of world.values) {
    const L = `value ${v.capsule}/${v.setting} (${label})`
    const d = world.settings.get(v.setting)
    if (!d) { E(L, 'unknown setting'); continue }
    const c = v.capsule === '*' ? null : world.capsules.get(v.capsule)
    if (v.capsule !== '*' && !c) E(L, 'unknown capsule')
    if (v.scope !== 'override' && !d.scopes.includes(v.scope)) E(L, `setting allows ${d.scopes.join(', ')}, not ${v.scope}`)
    if (v.scope === 'personal' && !v.person) E(L, 'a personal value needs its person')
    if (v.scope === 'locale' && !v.locale) E(L, 'a locale value needs its locale')
    if (v.scope !== 'override' && 'enabled' in v) E(L, 'only an override has enabled')
    if (c) { const pol = policyOf(world.types.get(c.type.id), v.setting); if (pol === 'locked' || pol === 'off') E(L, `setting is ${pol} for this capsule's type`) }
    checkSettingValue(world, v.setting, d.value_type, v.value, L, errs)
  }
  // Text: every key resolves in the base locale, so no screen shows a raw key.
  for (const { key, label } of world.keys) if (!base.has(key)) E(label, `text key ${key} has no ${BASE_LOCALE} text`)
  // The catalogue never loses a setting, and no setting claims a version the catalogue hasn't reached.
  for (const cat of world.catalogues) {
    for (const [id, since] of cat.since) if (since > cat.version) E(`setting ${id} (${cat.label})`, `is since version ${since}, but the catalogue is only at version ${cat.version}`)
    if (world.ledger) for (const id of cat.ids) if (!world.ledger.ids.includes(id)) E(`setting ${id} (${cat.label})`, `isn't in the setting ledger; add it there when adding it to the catalogue`)
  }
  if (world.ledger) for (const id of world.ledger.ids) if (!world.settings.has(id)) E(`setting ${id} (${world.ledger.label})`, 'is in the ledger but gone from the catalogue; settings are never removed, retire their values with a migration instead')
  // Migrations: each layer's (and subject's) chain runs from version 1 with no gap, and reaches the catalogue's version.
  const chains = new Map()
  for (const { doc: m } of world.migrations) {
    const k = `${m.layer}${m.subject ? ' ' + m.subject : ''}`
    chains.set(k, [...(chains.get(k) ?? []), m.from_version])
  }
  for (const [k, froms] of chains) {
    const sorted = [...froms].sort((a, b) => a - b)
    sorted.forEach((v, i) => { if (v !== i + 1) E(`migrations ${k}`, `the chain has a gap: no migration from version ${i + 1}`) })
  }
  const catVersion = Math.max(0, ...world.catalogues.map(c => c.version))
  for (let v = 2; v <= catVersion; v++) if (!(chains.get('setting-catalogue') ?? []).includes(v - 1)) E('setting catalogue', `is at version ${catVersion} but has no migration from ${v - 1} to ${v}`)
  for (const { doc: m, label } of world.migrations) {
    const L = `migration ${m.layer} ${m.from_version}->${m.to_version} (${label})`
    if (m.to_version !== m.from_version + 1) E(L, 'a migration moves exactly one version')
    for (const s of m.steps) {
      if (m.layer === 'setting-catalogue' && s.op === 'rename_setting' && !world.settings.has(s.to)) E(L, `renames to unknown setting ${s.to}`)
      if (s.op === 'retype_capsules' && !world.types.has(s.to)) E(L, `retypes to unknown type ${s.to}`)
    }
  }
  for (const { doc: p, label } of world.packages) {
    const L = `package ${p.name}@${p.version} (${label})`
    for (const r of p.requires.renderers) if (!world.renderers.has(r)) E(L, `needs renderer "${r}", which this app does not ship`)
    for (const d of p.settings ?? []) if (d.id.split('.')[1] !== p.name) E(L, `setting ${d.id} must be namespaced as <group>.${p.name}.<name>`)
    for (const u of p.units ?? []) if (!u.id.startsWith(p.name + '-')) E(L, `unit ${u.id} must start with "${p.name}-"`)
    for (const ev of p.events ?? []) {
      if (!ev.id.startsWith(p.name + '.')) E(L, `event ${ev.id} must start with "${p.name}."`)
      if (ev.raised_by.some(kind => kind !== 'logic')) E(L, `event ${ev.id} can't be raised by the renderer or engine; only the core lists those events`)
    }
    for (const a of p.effects ?? []) if (!a.id.startsWith(p.name + '.')) E(L, `effect action ${a.id} must start with "${p.name}."`)
    for (const t of p.types ?? []) {
      if (!t.id.startsWith(p.name + '.')) E(L, `type ${t.id} must start with "${p.name}."`)
      if (t.renderer !== undefined && !p.requires.renderers.includes(t.renderer)) E(L, `type ${t.id} uses renderer ${t.renderer} without declaring it`)
    }
    for (const c of p.capsules ?? []) {
      if (!c.id.startsWith(p.name + '.')) E(L, `capsule ${c.id} must start with "${p.name}."`)
      if (c.owner.kind !== 'package' || c.owner.id !== p.name) E(L, `capsule ${c.id} must be owned by package ${p.name}`)
    }
  }
  return errs
}

// ---------- change sets: checks on a private world, never writes ----------
function personStateField(world, entry, path, errs) {
  const name = `${entry.capsule}/${entry.field}/${entry.profile}`
  const capsule = world.capsules.get(entry.capsule), field = ownField(capsule?.state_fields, entry.field)
  if (!capsule) errs.push(`${path}: state ${name}: unknown capsule ${entry.capsule}`)
  else if (!field) errs.push(`${path}: state ${name}: undeclared state field ${entry.field}`)
  else if (field.lifetime !== 'person') errs.push(`${path}: state ${name}: only person-lifetime state can be stored`)
  else return field
}
function checkChangeSet(world, doc, label) {
  const errs = structure(doc, label)
  if (errs.length) {
    // Keep checking sound entries when another capsule is structurally invalid, while refusing bad envelopes.
    const envelope = structuredClone(schemas.get('urn:capsuleer:change-set:1')), shape = []
    envelope.properties.put.items.properties.capsule = { type: 'object' }
    check(envelope, doc, label, envelope, shape)
    if (shape.length) return errs
  }
  if (doc.base_world_revision !== world.revision)
    errs.push(`${label}.base_world_revision: expected world revision ${doc.base_world_revision}, current revision ${world.revision}`)
  // The stored documents are only read, so the trial shares them.
  const trial = structuredClone({ ...world, documents: [] }), touched = new Set()
  trial.documents = world.documents
  const touch = (id, path) => {
    if (touched.has(id)) errs.push(`${path}: capsule ${id} occurs more than once in put/delete`)
    touched.add(id)
  }
  // Ticket 2665: schemas adopt by reference a schema the installed toolchain ships, never schema text, and apply to the
  // trial before its puts. The adopted $id is installed and listed in schemas/index.json; it names the same schema as
  // replaces, at exactly the next version; replaces is the name's held version, and is never null for a name that has
  // one (in file mode every name does); a name appears once. The trial then reads its document tags and its menu, keymap
  // and style value schemas through the adopted set, so its puts, the stored documents of an adopted name (below) and
  // every value meaning(trial) checks are checked against the adopted version.
  const SCHEMA_ID = /^urn:capsuleer:([a-z][a-z0-9-]*):([1-9][0-9]*)$/
  const adoptions = new Set(), adopted = []
  for (const [i, entry] of (doc.schemas ?? []).entries()) {
    const path = `${label}.schemas[${i}]`, [, name, version] = SCHEMA_ID.exec(entry.adopt), held = heldSchema(world.adopted, name)
    if (adoptions.has(name)) { errs.push(`${path}: schema ${name} occurs more than once in schemas`); continue }
    adoptions.add(name)
    const installed = schemas.has(entry.adopt) && LISTED.has(entry.adopt)
    if (!installed) errs.push(`${path}: ${entry.adopt} isn't an installed schema`)
    if (entry.replaces === null) errs.push(`${path}: schema ${name} already has held version ${held}; replaces must name urn:capsuleer:${name}:${held}`)
    else {
      const [, from, previous] = SCHEMA_ID.exec(entry.replaces)
      if (from !== name) errs.push(`${path}: adopts schema ${name}, but replaces schema ${from}`)
      else {
        if (Number(previous) !== held) errs.push(`${path}: schema ${name} replaces version ${previous}, held version ${held}`)
        if (Number(version) !== Number(previous) + 1) errs.push(`${path}: adopts version ${version} after ${previous}; expected ${Number(previous) + 1}`)
      }
    }
    if (installed) { trial.adopted.set(name, Number(version)); adopted.push({ name, path }) }
  }
  const validPuts = doc.put.map((entry, i) => ({ entry, i })).filter(({ entry, i }) =>
    entry.capsule.schema === `capsuleer/capsule@${heldSchema(trial.adopted, 'capsule')}`
      && !structure(entry.capsule, `${label}.put[${i}].capsule`, trial.adopted).length)
  for (const { entry, i } of validPuts) {
    const path = `${label}.put[${i}]`, c = entry.capsule, current = world.capsules.get(c.id)?.revision ?? null
    touch(c.id, path)
    if (entry.replaces_revision !== current)
      errs.push(`${path}: capsule ${c.id} replaces revision ${entry.replaces_revision}, current revision ${current}`)
    if (current !== null && c.revision !== current + 1)
      errs.push(`${path}.capsule.revision: capsule ${c.id} has stored revision ${current}, given revision ${c.revision}; expected ${current + 1}`)
    trial.capsules.set(c.id, { ...c, label: `${path}.capsule` })
  }
  for (const [i, entry] of doc.delete.entries()) {
    const path = `${label}.delete[${i}]`, current = world.capsules.get(entry.id)?.revision ?? null
    touch(entry.id, path)
    if (entry.revision !== current)
      errs.push(`${path}: capsule ${entry.id} deletes revision ${entry.revision}, current revision ${current}`)
    trial.capsules.delete(entry.id)
  }
  // Each stored document of an adopted name must pass the adopted schema; a capsule the set puts or deletes is checked
  // as its put instead, or is gone.
  for (const { name, path } of adopted) {
    if (!DOCUMENT_NAMES.includes(name)) continue
    const id = inForce(trial.adopted, name), tag = `capsuleer/${name}@${heldSchema(world.adopted, name)}`
    for (const { doc: stored, label: at } of world.documents) {
      if (stored.schema !== tag || (name === 'capsule' && touched.has(stored.id))) continue
      const e = []
      check(schemas.get(id), stored, at, schemas.get(id), e)
      if (e.length) errs.push(`${path}: stored document ${at} fails ${id}`, ...e)
    }
  }
  // Ticket 2583: types add a type or save its next version. The world holds one version per type id: a new type has
  // replaces_version null and version 1, a held one names its held version and gives exactly one more, and every
  // capsule that survives the set pinned to the replaced version must be re-put in it. A core type changes only with a
  // release; a package's type only in a set made by that package or the system. The trial checks the rest.
  const revised = new Set()
  for (const [i, entry] of (doc.types ?? []).entries()) {
    const path = `${label}.types[${i}]`, t = entry.type, held = world.types.get(t.id)?.version ?? null
    if (revised.has(t.id)) { errs.push(`${path}: type ${t.id} occurs more than once in types`); continue }
    revised.add(t.id)
    if (world.coreTypes.has(t.id)) { errs.push(`${path}: type ${t.id} is a core type; core types change only with a release`); continue }
    const owner = world.packages.find(p => (p.doc.types ?? []).some(x => x.id === t.id))?.doc.name
    if (owner && doc.made_by.kind !== 'system' && !(doc.made_by.kind === 'package' && doc.made_by.id === owner))
      errs.push(`${path}: type ${t.id} belongs to package ${owner}; only that package or the system may revise it`)
    if (entry.replaces_version !== held) errs.push(`${path}: type ${t.id} replaces version ${entry.replaces_version}, held version ${held}`)
    const next = (entry.replaces_version ?? 0) + 1
    if (t.version !== next) errs.push(`${path}.type.version: type ${t.id} has version ${t.version}, expected ${next}`)
    trial.types.set(t.id, { ...t, label: `${path}.type` })
    const pack = owner && trial.packages.find(p => p.doc.name === owner)
    if (pack) pack.doc.types = pack.doc.types.map(x => x.id === t.id ? t : x)
    collectKeys(trial, t, `${path}.type`)
    if (held !== null && held !== t.version) for (const c of trial.capsules.values())
      if (c.type.id === t.id && c.type.version === held) errs.push(`${path}: capsule ${c.id} still pins type ${t.id} version ${held}`)
  }
  // Ticket 2625: catalogues save the setting catalogue's next version as a delta. The core catalogue changes only with a
  // release, and there is no new setting catalogue. An added setting is new and since the new version, and joins the
  // ledger in order; a revised one exists and keeps its group, its since and every scope a stored value uses. The step
  // has exactly one migration, carried or already held, whose map_value and retire_values steps apply to the trial's held
  // stored and own values (never to the set's own puts or set entries); the trial then checks that every value still
  // fits and every migration target exists.
  const heldCatalogue = Math.max(0, ...world.catalogues.map(c => c.version))
  let catalogued = false
  for (const [i, entry] of (doc.catalogues ?? []).entries()) {
    const path = `${label}.catalogues[${i}]`
    if (entry.catalogue === 'core') { errs.push(`${path}: catalogue core changes only with a release, never by change set`); continue }
    if (entry.replaces_version === null) { errs.push(`${path}: there is no new setting catalogue; replaces_version must name the held version ${heldCatalogue}`); continue }
    if (catalogued) { errs.push(`${path}: the setting catalogue occurs more than once in catalogues`); continue }
    catalogued = true
    const from = entry.replaces_version, to = entry.version
    if (from !== heldCatalogue) errs.push(`${path}: setting catalogue replaces version ${from}, held version ${heldCatalogue}`)
    if (to !== from + 1) errs.push(`${path}.version: setting catalogue has version ${to}, expected ${from + 1}`)
    const cat = trial.catalogues.find(c => c.version === heldCatalogue)
    if (cat) cat.version = to
    for (const [j, d] of entry.add.entries()) {
      const at = `${path}.add[${j}]`
      if (world.settings.has(d.id)) { errs.push(`${at}: setting ${d.id} already exists`); continue }
      if (d.since !== to) errs.push(`${at}: setting ${d.id} is since ${d.since}, not the new version ${to}`)
      trial.settings.set(d.id, d)
      if (cat) { cat.ids.push(d.id); cat.since.push([d.id, d.since]) }
      if (trial.ledger) trial.ledger = { ...trial.ledger, ids: [...trial.ledger.ids, d.id] }
      collectKeys(trial, d, at)
    }
    for (const [j, d] of entry.revise.entries()) {
      const at = `${path}.revise[${j}]`, old = world.settings.get(d.id)
      if (!old) { errs.push(`${at}: setting ${d.id} doesn't exist`); continue }
      if (d.group !== old.group) errs.push(`${at}: setting ${d.id} changes its group from ${old.group} to ${d.group}`)
      if (d.since !== old.since) errs.push(`${at}: setting ${d.id} changes its since from ${old.since} to ${d.since}`)
      // An override isn't one of a setting's scopes: a global override is allowed on any setting.
      for (const scope of new Set(world.values.filter(({ doc: v }) => v.setting === d.id && v.scope !== 'override').map(({ doc: v }) => v.scope)))
        if (!d.scopes.includes(scope)) errs.push(`${at}: setting ${d.id} drops scope ${scope}, which a stored value uses`)
      trial.settings.set(d.id, d)
      collectKeys(trial, d, at)
    }
    const held = world.migrations.find(({ doc: m }) => m.layer === 'setting-catalogue' && !m.subject && m.from_version === from)
    const carried = entry.migration
    if (carried && (carried.layer !== 'setting-catalogue' || carried.subject || carried.from_version !== from || carried.to_version !== to))
      errs.push(`${path}.migration: the migration must move the setting catalogue from ${from} to ${to}`)
    if (carried && held) errs.push(`${path}.migration: the world already holds the setting catalogue's migration from ${from} to ${to}`)
    if (!carried && !held) errs.push(`${path}: the setting catalogue's step from ${from} to ${to} needs a migration, and the world holds none`)
    if (carried) trial.migrations.push({ doc: carried, label: `${path}.migration` })
    // The step's migration maps or retires held values before the trial checks them; the change set's own documents
    // (its puts here, its set entries below) stay as written, so a put's own value must fit the new version as given.
    const put = new Set(validPuts.map(({ entry }) => entry.capsule.id))
    for (const step of (carried ?? held?.doc)?.steps ?? []) {
      if (step.op !== 'map_value' && step.op !== 'retire_values') continue
      const mapped = v => step.op === 'map_value' ? step.map.find(m => same(m.from, v))?.to : undefined
      trial.values = trial.values.flatMap(item => {
        if (item.doc.setting !== step.setting) return [item]
        if (step.op === 'retire_values') return []
        const to = mapped(item.doc.value)
        return [to === undefined ? item : { ...item, doc: { ...item.doc, value: to } }]
      })
      for (const [id, c] of trial.capsules) {
        if (put.has(id) || !c.values || !Object.hasOwn(c.values, step.setting)) continue
        const values = { ...c.values }
        if (step.op === 'retire_values') delete values[step.setting]
        else if (mapped(values[step.setting]) !== undefined) values[step.setting] = mapped(values[step.setting])
        trial.capsules.set(id, { ...c, values })
      }
    }
  }
  // Stored setting values follow put's revision rule: replaces_revision names the stored revision (null for none) and the
  // value's own revision is one more. The trial's value checks then name each set entry by its path. An entry for a
  // capsule whose put failed its shape is unchecked, as that capsule never reaches the trial.
  const refused = new Set(doc.put.filter((entry, i) => !validPuts.some(v => v.i === i)).map(entry => entry.capsule?.id))
  // A person addresses only a personal value and a locale only a locale value; elsewhere they don't tell values apart.
  const addressOf = v => JSON.stringify([v.capsule, v.setting, v.scope,
    v.scope === 'personal' ? v.person ?? null : null, v.scope === 'locale' ? v.locale ?? null : null])
  const stored = new Map(world.values.map(({ doc: v }) => [addressOf(v), v.revision])), addressed = new Set()
  const unchecked = (v, path) => refused.has(v.capsule) && errs.push(`${path}: unchecked: the put of capsule ${v.capsule} was refused`)
  // Each address once per change set; its stored value leaves the trial, and a set entry's value takes its place.
  const settle = (v, path) => {
    const key = addressOf(v)
    if (addressed.has(key)) errs.push(`${path}: setting value ${v.capsule}/${v.setting} occurs more than once in set/reset`)
    addressed.add(key)
    trial.values = trial.values.filter(item => addressOf(item.doc) !== key)
    return stored.get(key) ?? null
  }
  for (const [i, entry] of (doc.set ?? []).entries()) {
    const path = `${label}.set[${i}]`, v = entry.value, name = `${v.capsule}/${v.setting}`
    if (unchecked(v, path)) continue
    const current = settle(v, path), next = (entry.replaces_revision ?? 0) + 1
    if (entry.replaces_revision !== current)
      errs.push(`${path}: setting value ${name} replaces revision ${entry.replaces_revision}, current revision ${current}`)
    if (v.revision !== next) errs.push(`${path}.value.revision: setting value ${name} has revision ${v.revision}, expected ${next}`)
    trial.values.push({ doc: v, label: `${path}.value` })
  }
  for (const [i, entry] of (doc.reset ?? []).entries()) {
    const path = `${label}.reset[${i}]`, field = { personal: 'person', locale: 'locale' }[entry.scope], name = `${entry.capsule}/${entry.setting}`
    if (field && !entry[field]) { errs.push(`${path}: a ${entry.scope} reset needs its ${field}`); continue }
    if (unchecked(entry, path)) continue
    const current = settle(entry, path)
    if (current === null) errs.push(`${path}: setting value ${name} has no stored value to reset`)
    else if (entry.revision !== current) errs.push(`${path}: setting value ${name} resets revision ${entry.revision}, current revision ${current}`)
  }
  // State is addressed by its declared field and local profile, never inferred from the value's shape.
  // File worlds have no state-row documents. A supplied held snapshot also checks revisions and surviving rows.
  const stateAddresses = new Set(), stateCounts = new Map(), removedState = new Set()
  for (const kind of ['state', 'state_reset']) for (const entry of doc[kind] ?? []) {
    const key = stateAddress(entry); stateCounts.set(key, (stateCounts.get(key) ?? 0) + 1)
  }
  for (const kind of ['state', 'state_reset']) for (const [i, entry] of (doc[kind] ?? []).entries()) {
    const path = `${label}.${kind}[${i}]`, name = `${entry.capsule}/${entry.field}/${entry.profile}`
    if (unchecked(entry, path)) continue
    const key = stateAddress(entry), current = world.personState?.get(entry.capsule)?.get(key)
    if (stateAddresses.has(key)) errs.push(`${path}: state ${name} occurs more than once in state/state_reset`)
    stateAddresses.add(key)
    // A held row can be reset even when this change removes its capsule or declaration.
    const field = kind === 'state_reset' && current ? null : personStateField(trial, entry, path, errs)
    if (!field && !(kind === 'state_reset' && current)) continue
    if (kind === 'state') {
      checkValue(trial, field.value_type, entry.value, `${path}.value`, errs)
      if (world.personStateKnown && stateCounts.get(key) === 1 && entry.replaces_revision !== (current?.revision ?? null))
        errs.push(`${path}: state ${name} replaces revision ${entry.replaces_revision}, current revision ${current?.revision ?? null}`)
    } else if (world.personStateKnown && stateCounts.get(key) === 1) {
      if (!current) errs.push(`${path}: state ${name} has no stored value to reset`)
      else if (entry.revision !== current.revision) errs.push(`${path}: state ${name} resets revision ${entry.revision}, current revision ${current.revision}`)
      else removedState.add(key)
    }
  }
  const stateTouches = [...validPuts.map(({ entry, i }) => [entry.capsule.id, `${label}.put[${i}]`]),
    ...doc.delete.map((entry, i) => [entry.id, `${label}.delete[${i}]`])]
  for (const [id, path] of stateTouches) for (const held of world.personState?.get(id)?.values() ?? []) {
    if (removedState.has(stateAddress(held))) continue
    const field = personStateField(trial, held, path, errs)
    if (field) {
      const invalid = []; checkValue(trial, field.value_type, held.value, `${path}.value`, invalid)
      errs.push(...invalid.map(error => `${error} (state ${held.capsule}/${held.field}/${held.profile})`))
    }
  }
  trial.keys = trial.keys.filter(k => !touched.has(k.capsule))
  for (const { entry, i } of validPuts) collectKeys(trial, entry.capsule, `${label}.put[${i}].capsule`)
  for (const [locale, entries] of Object.entries(doc.text)) {
    if (!trial.text.has(locale)) trial.text.set(locale, new Map())
    for (const [key, value] of Object.entries(entries)) trial.text.get(locale).set(key, value)
  }
  // Package membership checks must see the surviving, replaced capsules too.
  for (const pack of trial.packages) if (pack.doc.capsules)
    pack.doc.capsules = pack.doc.capsules.map(c => trial.capsules.get(c.id)).filter(Boolean)
  for (const [i, entry] of doc.delete.entries()) for (const c of trial.capsules.values()) {
    const refs = [['home.capsule', c.home?.capsule], ['family.of', c.family?.of], ['verdict.capsule', c.verdict?.capsule], ['finally', c.finally]]
    const o = effectiveOp(trial, c)
    if (['use', 'map', 'filter', 'reduce', 'group'].includes(o?.name)) refs.push(['logic.op.component', o.component])
    if (o?.name === 'set') refs.push(['logic.op.variable', o.variable])
    if (o?.name === 'effect') refs.push(['logic.op.compensate', o.compensate])
    if (o?.name === 'trigger' && ['button', 'change'].includes(o.on)) refs.push(['logic.op.ref', o.ref])
    if (['state_get', 'state_set'].includes(o?.name)) refs.push(['logic.op.capsule', o.capsule])
    if (['timer_start', 'timer_cancel'].includes(o?.name)) refs.push(['logic.op.timer', o.timer])
    for (const [n, w] of (c.wires ?? []).entries()) refs.push([`wires[${n}].from.capsule`, w.from.capsule], [`wires[${n}].to.capsule`, w.to.capsule])
    for (const [n, b] of (c.bindings ?? []).entries()) if (b.source.kind === 'variable') refs.push([`bindings[${n}].source.ref`, b.source.ref])
    for (const [n, f] of (c.flow ?? []).entries()) refs.push([`flow[${n}].from`, f.from], [`flow[${n}].to`, f.to])
    for (const [path, target] of refs) if (target === entry.id)
      errs.push(`${label}.delete[${i}]: capsule ${entry.id} is still used by ${c.id} at ${path}`)
  }
  // The proposed world is the revision this change set produces. Traces already stored are older than it and get the
  // older-trace checks; a trace this change set stores records a run on that revision, never an earlier one.
  trial.revision = world.revision + 1
  for (const { entry, i } of validPuts) if (entry.capsule.trace && entry.capsule.trace.world_revision !== trial.revision)
    errs.push(`${label}.put[${i}]: a change set stores a trace only at the revision it produces (${trial.revision}), not ${entry.capsule.trace.world_revision}`)
  errs.push(...meaning(trial).map(e => `${label}: ${e}`))
  return errs
}
function checkWorld(world) {
  return [...meaning(world), ...world.changeSets.flatMap(({ doc, label }) => checkChangeSet(world, doc, label))]
}

// ---------- run ----------
function load(files, world, errs) {
  for (const f of files) {
    let doc
    try { doc = read(f) } catch (e) { errs.push(`${basename(f)}: ${e.code ?? 'P_JSON'}: not JSON (${e.message})`); continue }
    if (doc?.schema === 'capsuleer/schema-index@1') { errs.push(...checkIndex(doc, basename(f))); continue }
    if (doc?.schema === 'capsuleer/change-set@1') { add(world, doc, errs, basename(f)); continue }
    const s = structure(doc, basename(f))
    errs.push(...s)
    if (!s.length) add(world, doc, errs, basename(f))
  }
}
const BASE = [join(ROOT, 'catalogue/settings.json'), join(ROOT, 'catalogue/setting-ledger.json'), join(ROOT, 'catalogue/text.en-GB.json'), join(ROOT, 'catalogue/core.json'), join(ROOT, 'catalogue/setting-migration-2.json'), ...jsonFiles(join(ROOT, 'themes'))]
const VALID = jsonFiles(join(ROOT, 'examples/valid'))
export { BASE, VALID, ROOT, parseJson, canonical, normaliseType, sameType, policyOf, resolvedDefault, hostAccepts, structure, newWorld, add, load, meaning, checkWorld, checkChangeSet, effectiveOp, eventOf, reachOf, accessOf }
export function inspectPorts(world) {
  let ports
  const errors = meaning(world, resolved => { ports = resolved })
  return { ports, errors }
}
function run() {
const args = process.argv.slice(2)
let worldRevision = 0
const revisionArg = args.indexOf('--world-revision')
if (revisionArg !== -1) {
  const value = args[revisionArg + 1]
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    console.error('Expected --world-revision followed by a non-negative safe integer'); process.exit(1)
  }
  worldRevision = Number(value)
  args.splice(revisionArg, 2)
}
let failed = false
if (args.length) {
  const world = newWorld(worldRevision), errs = []
  load([...BASE, ...VALID], world, errs)
  world.changeSets = [] // Example change sets are checks, not part of the supplied baseline world.
  load(args, world, errs)
  errs.push(...checkWorld(world))
  for (const e of errs) console.log('REFUSED', e)
  failed = errs.length > 0
  if (!failed) console.log(`PASS ${args.length} document(s)`)
} else {
  // WCAG edges and style layering are checked before the wider reference corpus.
  const white = contrastColour('#ffffff')
  assert(contrastRatio(contrastColour('#777777'), white) < 4.5)
  assert(contrastRatio(contrastColour('#767676'), white) > 4.5)
  assert.equal(contrastRatio(contrastColour('#000000'), white), 21)
  const contrastWorld = newWorld(), darkTheme = read(join(ROOT, 'themes/dark.json'))
  contrastWorld.themes.set(darkTheme.id, darkTheme)
  const styleType = { defaults: { 'design.parts': { title: {
    base: { background: '#ffffff', text_colour: '#000000' },
    hover: { background: '#000000', text_colour: '#ffffff' },
    disabled: { background: '#ffffff', text_colour: '#ffffff' },
    active: { background: '#ffffff', text_colour: '#ffffff' },
  } } } }
  contrastWorld.types.set('probe', styleType)
  const styled = { type: { id: 'probe' }, values: { 'design.parts': { title: { hover: { background: '#ffffff' } } } } }
  contrastWorld.capsules.set('probe.part', styled)
  assert.equal(checkContrast(contrastWorld).length, 1)
  assert(checkContrast(contrastWorld)[0].includes('capsule probe.part part title state hover'))
  styled.values['design.parts'].title.hover.text_colour = '#000000'
  assert.deepEqual(checkContrast(contrastWorld), [])
  contrastWorld.capsules.set('probe.malformed', { type: { id: 'none' }, values: { 'design.parts': { title: null } } })
  assert.deepEqual(checkContrast(contrastWorld), [])
  contrastWorld.capsules.delete('probe.malformed')
  delete styleType.defaults['design.parts'].title.base.background
  delete styleType.defaults['design.parts'].title.hover
  styled.values['design.parts'] = { title: { base: { text_colour: '#777777' } } }
  assert.deepEqual(checkContrast(contrastWorld), [])
  for (const [size, weight, passes] of [[24, 400, true], [23, 400, false], [19, 700, true], [19, 600, false], [18, 700, false]]) {
    styled.values['design.parts'] = { title: { base: { background: '#ffffff', text_colour: '#949494', font_size: size, font_weight: weight } } }
    assert.equal(checkContrast(contrastWorld).length === 0, passes)
  }
  for (const [style, width, passes] of [['none', 1, true], ['solid', 0, true], ['solid', [0, 1, 0, 0], false]]) {
    styled.values['design.parts'] = { title: { base: { background: '#ffffff', border_colour: '#aaaaaa', border_style: style, border_width: width } } }
    assert.equal(checkContrast(contrastWorld).length === 0, passes)
  }
  for (const [front, back, passes] of [['#00000080', '#ffffff', false], ['#000000c0', '#ffffff', true], ['#000000', '#ffffff00', false]]) {
    styled.values['design.parts'] = { title: { base: { background: back, text_colour: front } } }
    assert.equal(checkContrast(contrastWorld).length === 0, passes)
  }
  styled.values['design.parts'] = { title: { base: { background: { token: 'surface' }, text_colour: { token: 'text' } } } }
  const otherTheme = structuredClone(darkTheme); otherTheme.id = 'other'; otherTheme.tokens.text.value = otherTheme.tokens.surface.value
  contrastWorld.themes.set('other', otherTheme)
  assert.equal(checkContrast(contrastWorld).length, 4)
  assert(checkContrast(contrastWorld).every(e => e.includes('theme other')))
  delete otherTheme.tokens.text
  assert(checkContrast(contrastWorld).every(e => e.includes('T_TOKEN:') && e.includes('token(text)')))
  console.log('PASS WCAG contrast maths, layered states, font and border boundaries, alpha, absent backgrounds and independent theme tokens')
  // Regression checks cover the shared comparator's structural and value-validation callers.
  const descriptorLikeRecords = [{ kind: 'list', unique: false }, { kind: 'list' }]
  const openInterval = { kind: 'interval', of: { kind: 'decimal', unit: 'percent', min: '0', max: '100' }, with_best: true }
  for (const value of [{}, { lo: '0' }, { hi: '100' }, { lo: '0', hi: '100' }, { best: '50' }, { lo: '1', hi: '1', lo_inclusive: false }]) {
    const errors = []; checkValue(newWorld(), openInterval, value, 'open-interval', errors); assert.deepEqual(errors, [])
  }
  for (const [a, b] of [['-0.000000001', '0'], ['-9007199254740992.000000003', '-9007199254740992.000000002']]) assert(decimalInteger(a) < decimalInteger(b))
  const recordType = { kind: 'object', fields: { kind: { kind: 'choice', values: ['list'] }, unique: { kind: 'bool' } }, required: ['kind'] }
  const recordErrors = []
  checkValue(newWorld(), { kind: 'list', item: recordType, max_items: 2, unique: true }, descriptorLikeRecords, 'records', recordErrors)
  assert.deepEqual(recordErrors, [])
  const dataErrors = []
  check({ uniqueItems: true }, descriptorLikeRecords, 'records', {}, dataErrors)
  assert.deepEqual(dataErrors, [])
  for (const s of [{ const: descriptorLikeRecords[0] }, { enum: [descriptorLikeRecords[0]] }]) {
    const errs = []; check(s, descriptorLikeRecords[1], 'record', s, errs); assert(errs.length)
  }
  const a = { kind: 'list', item: { kind: 'object', fields: { first: { kind: 'bool' }, second: { kind: 'bool' } } }, max_items: 2 }
  const b = { unique: false, max_items: 2, item: { fields: { second: { kind: 'bool' }, first: { kind: 'bool' } }, kind: 'object' }, kind: 'list' }
  assert(sameType(a, b))
  assert(!sameType(a, { ...b, unique: true }))
  for (const wrap of [item => ({ kind: 'list', item, max_items: 2 }), value => ({ kind: 'map', value, max_entries: 2 }), field => ({ kind: 'object', fields: { kind: { kind: 'bool' }, unique: field } })]) {
    assert(sameType(wrap(a), wrap(b)))
    assert(!sameType(wrap(a), wrap({ ...b, unique: true })))
  }
  assert(!same([1, 2], [2, 1]))
  assert(!same({ unique: false }, {}))
  const reordered = { ...b }; delete reordered.unique
  for (const s of [{ const: a }, { enum: [a] }]) {
    const errs = []; check(s, reordered, 'comparison', s, errs); assert.deepEqual(errs, [])
    check(s, { ...b, max_items: 3 }, 'comparison', s, errs); assert(errs.length)
  }
  const records = [{ first: true, second: false }, { second: false, first: true }]
  const structural = []; check({ uniqueItems: true }, records, 'uniqueItems', {}, structural)
  assert.deepEqual(structural, ['uniqueItems: items repeat'])
  const values = []; checkValue(newWorld(), { ...a, unique: true }, records, 'list', values)
  assert.deepEqual(values, ['list: items repeat'])
  const index = read(join(ROOT, 'schemas/index.json'))
  assert.deepEqual(checkIndex(index, 'index'), [])
  assert(index.schemas.some(entry => entry.$id === INDEX_SCHEMA), 'the index lists its own schema')
  for (const broken of [null, [], { schema: 'capsuleer/schema-index@1' }, { ...index, schemas: {} }]) assert(checkIndex(broken, 'index').length)
  // Object.prototype's names are fields like any other: unknown in the index, its entries and a capsule, and no
  // document schema.
  const indexText = readFileSync(join(ROOT, 'schemas/index.json'), 'utf8')
  const capsuleText = readFileSync(join(ROOT, 'examples/valid/menu-tables.json'), 'utf8')
  assert.deepEqual(structure(parseJson(capsuleText), 'capsule'), [])
  for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.deepEqual(checkIndex(parseJson(indexText.replace('{', `{ "${key}": 1,`)), 'index'), [`index: unknown field "${key}"`])
    assert.deepEqual(checkIndex(parseJson(indexText.replace('{ "file"', `{ "${key}": 1, "file"`)), 'index'), [`index.schemas[0]: unknown field "${key}"`])
    assert.deepEqual(structure(parseJson(capsuleText.replace('{', `{ "${key}": 1,`)), 'capsule'), [`capsule: unknown field "${key}"`])
    assert.deepEqual(structure({ schema: key }, 'document'), [`document: unknown "schema" ${JSON.stringify(key)}`])
  }
  // One run reports every problem, the schema's and the file system's alike, in one list.
  const brokenIndex = [], every = 'schema-index-every-problem.json', pattern = schemas.get(INDEX_SCHEMA).$defs.Entry.properties.purpose.pattern
  load([join(ROOT, 'examples/invalid', every)], newWorld(), brokenIndex)
  assert.deepEqual(brokenIndex, [`${every}: unknown field "note"`, `${every}.schemas[0]: unknown field "deprecated"`,
    `${every}.schemas[2].purpose: " 　 " does not match ${pattern}`, `${every}.schemas[3]: missing "purpose"`,
    `${every}.schemas[8].purpose: "Named design parts and their styles\\nin each interaction state." does not match ${pattern}`,
    `${every}.schemas[23]: expected object, got string`, `${every}: wrong $id for test.schema.json`, `${every}: duplicate file core.schema.json`,
    `${every}: lists nonexistent schema missing.schema.json`, `${every}: missing schema value-types.schema.json`])
  console.log('PASS canonical comparisons, const, enum, uniqueItems, list unique and schema index regressions')
  const world = newWorld(worldRevision), errs = []
  load([...BASE, ...VALID], world, errs)
  const before = structuredClone(world)
  const runtimeSchema = schemas.get('urn:capsuleer:value-types:1').$defs.Runtime
  for (const code of world.errors.keys()) {
    assert([...world.capsules.values()].some(c => c.logic?.op?.name === 'fail' && c.logic.op.code === code), `error ${code} needs an example`)
    const errors = []; check(runtimeSchema, { state: 'error', code, reason: 'The declared operation failed.' }, 'runtime', schemas.get('urn:capsuleer:value-types:1'), errors)
    assert.deepEqual(errors, [])
  }
  for (const value of [{ state: 'error', reason: 'Missing code.' }, { state: 'error', code: 'refused', reason: '' }]) {
    const errors = []; check(runtimeSchema, value, 'runtime', schemas.get('urn:capsuleer:value-types:1'), errors); assert(errors.length)
  }
  for (const code of ['step_budget', 'time_budget', 'memory_budget', 'value_size', 'chain_budget', 'queue_full']) {
    const missing = structuredClone(world); missing.errors.delete(code)
    assert(meaning(missing).some(e => e.includes(`missing run error code ${code}`)))
  }
  errs.push(...checkWorld(world))
  assert.deepEqual(world, before, 'validation must not change the supplied world')
  if (errs.length) { for (const e of errs) console.log('FAIL', e); process.exit(1) }
  const coveredScripts = new Set([...world.capsules.values()].filter(c => c.test).map(c => c.test.target.capsule))
  for (const c of world.capsules.values()) if (effectiveOp(world, c)?.name === 'script') assert(coveredScripts.has(c.id), `script ${c.id} needs a test example`)
  const storedSecret = structuredClone(world)
  const variableWrite = read(join(ROOT, 'examples/invalid/observe-variable-write-secret.json'))
  assert(checkChangeSet(world, variableWrite, 'secret-variable-write').some(e => e.includes('trace must redact a secret or derived value')))
  const writeSource = variableWrite.put.find(p => p.capsule.id === 'alerts.on_alert.one').capsule
  writeSource.secret = false
  assert.deepEqual(checkChangeSet(world, variableWrite, 'public-variable-write'), [])
  writeSource.secret = true
  const writeRecord = variableWrite.put.find(p => p.capsule.trace).capsule.trace.steps[0].outputs.out
  writeRecord.secret = true; delete writeRecord.value
  assert.deepEqual(checkChangeSet(world, variableWrite, 'redacted-variable-write'), [])
  // Each value channel must accept public/redacted values and refuse an unredacted derived value.
  const variableReader = probe => {
    const input = probe.capsules.get('reviewchecks.secret_program.input')
    input.logic.op.value_type = { kind: 'decimal', unit: 'count' }
    input.bindings[0].source.ref = 'alerts.count'
  }
  const settingReader = probe => {
    const input = probe.capsules.get('reviewchecks.secret_program.input')
    input.bindings[0].source = { kind: 'setting', ref: 'content.observability.confidential' }
    probe.settings.get('content.observability.confidential').secret = false
    for (const { doc } of probe.values) if (doc.setting === 'content.observability.confidential') doc.secret = false
  }
  const confidentialityCases = [
    // name, source capsule, source port, target, recorded capsule, recorded port, public value, setup
    ['wire', 'alerts.on_alert.one', 'out', 'alerts.on_alert', 'alerts.on_alert.add', 'out', '1'],
    ['variable binding', 'alerts.count', 'value', 'reviewchecks.secret_program', 'reviewchecks.secret_program.input', 'out', '1', variableReader],
    ['variable write/read', 'alerts.on_alert.one', 'out', 'reviewchecks.secret_program', 'reviewchecks.secret_program.input', 'out', '1', variableReader],
    ['state write/read', 'lifetimes.run.state_set', 'value', 'lifetimes.run', 'lifetimes.run.state_get', 'out', true],
    ['state owner', 'lifetimes.panel', null, 'lifetimes.run', 'lifetimes.run.state_get', 'out', true],
    ['setting binding', null, null, 'reviewchecks.secret_program', 'reviewchecks.secret_program.input', 'out', true, settingReader],
    ['stored setting binding', null, null, 'reviewchecks.secret_program', 'reviewchecks.secret_program.input', 'out', true, settingReader],
    ['record constructor', 'typeops.p.record_make', 'reading', 'typeops.p', 'typeops.p.record_make', 'out', { reading: '1' }],
    ['record projection', 'typeops.p.record_get', 'record', 'typeops.p', 'typeops.p.record_get', 'out', '1'],
    ...['map', 'filter', 'reduce', 'sort', 'group'].map(name => [name, `typeops.p.${name}`, 'items', 'typeops.p', `typeops.p.${name}`, 'out', name === 'reduce' ? '1' : name === 'group' ? { group: ['1'] } : ['1']]),
    ['list call', 'typeops.p.each', 'item', 'typeops.p', 'typeops.p.each', 'out', ['1']],
    ['list body input', 'typeops.p.map', 'items', 'typeops.mapper', 'typeops.mapper', 'out', '1'],
    ['list body result', 'typeops.mapper', 'out', 'typeops.p', 'typeops.p.map', 'out', ['1']],
    ['call input', 'lib.check.minlevel', 'level', 'lib.min_level', 'lib.min_level.cmp', 'out', true],
    ['call output', 'lib.min_level.floor', 'out', 'lib.check', 'lib.check.minlevel', 'ok', true],
    ['inherited component op', 'lib.min_level.floor', 'out', 'lib.check', 'lib.check.minlevel', 'ok', true, probe => { delete probe.capsules.get('lib.min_level').logic }],
    ['return', 'alerts.log.end', 'logged', 'alerts.log', 'alerts.log', 'logged', true],
    ['script call result', 'alerts.log.end', 'logged', 'alerts.on_alert', 'alerts.on_alert.log', 'logged', true],
    // The step that reads the caller's context; a step after it is reached through its outcome (the outcome table).
    ['caller context', 'observability.script', 'input', 'observability.script', 'observability.script.open', 'capsule', 'rooms.main', probe => {
      probe.capsules.get('observability.script').ports.push({ name: 'input', direction: 'in', value_type: { kind: 'bool' } })
    }],
    ['event payload', 'lifetimes.run.emit', 'value', 'lifetimes.watch_event', 'lifetimes.watch_event.start', 'value', true, probe => {
      probe.capsules.get('lifetimes.watch_event.start').logic.op.ref = 'lifetimes.finished'
    }],
    ['variable change', 'lifetimes.person', 'value', 'lifetimes.watch_variable', 'lifetimes.watch_variable.start', 'field', 'person'],
    ['state change', 'lifetimes.run.state_set', 'value', 'lifetimes.watch_state', 'lifetimes.watch_state.start', 'field', 'person'],
  ]
  for (const [name, source, sourcePort, target, sink, sinkPort, value, setup] of confidentialityCases) {
    const probe = structuredClone(world)
    // Existing trace payloads remain valid when a probe makes additional values confidential.
    for (const c of probe.capsules.values()) for (const step of c.trace?.steps ?? []) {
      for (const record of [...Object.values(step.inputs), ...Object.values(step.outputs)]) { record.secret = true; delete record.value }
      step.exit = { secret: true }; step.error_code = { secret: true }
    }
    // Give public controls declared caller inputs instead of assuming opaque fixture context is public.
    const publicPorts = inspectPorts(probe).ports
    let publicInput = 0
    for (const c of probe.capsules.values()) for (const binding of c.bindings ?? []) {
      if (!['context', 'table_field'].includes(binding.source.kind)) continue
      const owner = probe.capsules.get(c.home?.capsule)
      if (!owner) continue
      const type = publicPorts.get(c.id).find(p => p.name === binding.port).value_type
      let input = publicPorts.get(owner.id).find(p => p.direction === 'in' && sameType(p.value_type, type))
      if (!input) {
        input = { name: `public_${publicInput++}`, direction: 'in', value_type: type }
        owner.ports = [...(owner.ports ?? []), input]
      }
      binding.source = { kind: 'context', ref: input.name }
    }
    setup?.(probe)
    // A setup can change what a target reads (a binding to another variable); stored traces name what it reads now.
    for (const doc of [...probe.traces.map(t => t.doc), ...[...probe.capsules.values()].map(c => c.trace).filter(Boolean)])
      doc.access = [...accessOf(probe, doc.target.capsule)]
    const resolved = inspectPorts(probe); assert.deepEqual(resolved.errors, [], name)
    const p = resolved.ports.get(sink).find(p => p.name === sinkPort)
    const record = { secret: false, value, source: { kind: 'port', capsule: sink, port: sinkPort } }
    const step = { capsule: sink, op: effectiveOp(probe, probe.capsules.get(sink)).name,
      inputs: {}, outputs: {}, exit: null, error_code: null }
    step[p.direction === 'in' ? 'inputs' : 'outputs'][sinkPort] = record
    if (['trigger', 'use', 'effect'].includes(step.op)) step.exit = 'next'
    const trace = { schema: 'capsuleer/trace@1', run_id: 'reviewchecks.channel', world_revision: 0,
      target: { capsule: target, revision: probe.capsules.get(target).revision }, access: [...accessOf(probe, target)], steps: [step] }
    assert.deepEqual(structure(trace, name), [])
    probe.traces.push({ doc: trace, label: name })
    assert.deepEqual(meaning(probe), [], `${name}: public`)
    if (source) {
      const c = probe.capsules.get(source)
      if (sourcePort === null) c.secret = true
      else {
        const { name, direction, value_type } = resolved.ports.get(source).find(p => p.name === sourcePort)
        const port = { name, direction, value_type, secret: true }
        c.ports = [...(c.ports ?? []).filter(p => p.name !== sourcePort), port]
      }
    } else if (name === 'setting binding') probe.settings.get('content.observability.confidential').secret = true
    else probe.values.find(({ doc }) => doc.setting === 'content.observability.confidential').doc.secret = true
    for (const c of probe.capsules.values()) { const { label, ...doc } = c; assert.deepEqual(structure(doc, name), [], name) }
    assert(meaning(probe).some(e => e.includes('trace must redact a secret or derived value')), `${name}: leak`)
    // Reversing capsule order also checks that propagation reaches a fixed point.
    probe.capsules = new Map([...probe.capsules].reverse())
    assert(meaning(probe).some(e => e.includes('trace must redact a secret or derived value')), `${name}: reversed`)
    record.secret = true; delete record.value
    step.exit = { secret: true }; step.error_code = { secret: true }
    assert.deepEqual(meaning(probe), [], `${name}: redacted`)
  }
  const stateWrite = read(join(ROOT, 'examples/invalid/observe-state-write-secret.json'))
  assert(checkChangeSet(world, stateWrite, 'state-write').some(e => e.includes('trace must redact a secret or derived value')))
  stateWrite.put[0].capsule.logic.op.field = 'session'
  assert.deepEqual(checkChangeSet(world, stateWrite, 'other-state-field'), [])
  const otherOwner = structuredClone(world.capsules.get('lifetimes.run'))
  delete otherOwner.label; otherOwner.revision++
  otherOwner.state_fields.person = structuredClone(world.capsules.get('lifetimes.panel').state_fields.person)
  stateWrite.put.push({ capsule: otherOwner, replaces_revision: 1 })
  stateWrite.put[0].capsule.logic.op = { name: 'state_set', capsule: 'lifetimes.run', field: 'person' }
  stateWrite.put[1].capsule.trace.target.revision = otherOwner.revision
  assert.deepEqual(checkChangeSet(world, stateWrite, 'other-state-owner'), [])
  console.log(`PASS confidentiality table: ${confidentialityCases.length} channels, public/leaking/redacted and reversed order; state fields remain distinct`)
  // The table's outcome rows: which way a step went is as confidential as the input that decided it. Each decision is
  // recorded public, then leaking once that input is secret, then redacted; a step reached through the redacted
  // outcome may not be recorded at all.
  const outcomeCases = [
    // name, deciding step, its deciding input, the exit recorded while it's public
    ['branch', 'runrules.s0.branch', 'when', 'then'],
    ['union choose', 'typeops.union.branch', 'value', 'reading'],
    ['ranges choose', 'typeops.ranges.branch', 'value', 'negative'],
    ['loop exit', 'typeops.indices.loop', 'until', 'body'],
    ['effect exit', 'observability.script.open', 'capsule', 'next'],
  ]
  for (const [name, id, decider, exit] of outcomeCases) {
    const probe = structuredClone(world)
    for (const c of probe.capsules.values()) for (const s of c.trace?.steps ?? []) { s.exit = { secret: true }; s.error_code = { secret: true } }
    const decision = probe.capsules.get(id), owner = probe.capsules.get(decision.home.capsule)
    const type = inspectPorts(probe).ports.get(id).find(p => p.name === decider).value_type
    // Feed the deciding input from a declared caller input, so it starts public.
    owner.ports = [...(owner.ports ?? []), { name: 'decide', direction: 'in', value_type: type, required: false }]
    decision.bindings = decision.bindings.map(b => b.port === decider ? { ...b, source: { kind: 'context', ref: 'decide' } } : b)
    const next = owner.flow.find(f => f.from === id && f.exit === exit).to
    const step = { capsule: id, op: effectiveOp(probe, decision).name, inputs: {}, outputs: {}, exit, error_code: null }
    const trace = { schema: 'capsuleer/trace@1', run_id: 'reviewchecks.outcome', world_revision: 0,
      target: { capsule: owner.id, revision: owner.revision }, access: [...accessOf(probe, owner.id)], steps: [step] }
    assert.deepEqual(structure(trace, name), [])
    probe.traces.push({ doc: trace, label: name })
    assert.deepEqual(meaning(probe), [], `${name}: public`)
    decision.ports = [...(decision.ports ?? []).filter(p => p.name !== decider), { name: decider, direction: 'in', value_type: type, secret: true }]
    assert(meaning(probe).some(e => e.includes('trace must redact a secret or derived outcome')), `${name}: leak`)
    probe.capsules = new Map([...probe.capsules].reverse())
    assert(meaning(probe).some(e => e.includes('trace must redact a secret or derived outcome')), `${name}: reversed`)
    step.exit = { secret: true }; step.error_code = { secret: true }
    assert.deepEqual(meaning(probe), [], `${name}: redacted`)
    trace.steps.push({ capsule: next, op: effectiveOp(probe, probe.capsules.get(next)).name, inputs: {}, outputs: {}, exit: { secret: true }, error_code: { secret: true } })
    assert(meaning(probe).some(e => e.includes(`trace must not record ${next}, reached through a redacted outcome`)), `${name}: path`)
    step.exit = exit
    assert(meaning(probe).some(e => e.includes('redacts an outcome whole')), `${name}: half redacted`)
  }
  console.log(`PASS confidentiality of outcomes: ${outcomeCases.length} decisions, public/leaking/redacted and reversed order; no step past a redacted outcome`)
  // The table's path rows (implicit flow): what runs only because of a decision is on its path, so a trace may show
  // neither its presence nor how often it ran. Each row records the decision and then steps on its path: public, then
  // leaking once the deciding input is secret (redacting values and outcomes isn't enough), then redacted by leaving
  // them out.
  const pathCases = [
    // name, deciding step, its deciding input, the exit taken, steps recorded after it with their exits
    ['call on a branch (review #209)', 'alerts.on_alert.big', 'when', 'else', [['alerts.log.start', 'next']]],
    ['loop count', 'typeops.indices.loop', 'until', 'body', [['typeops.indices.loop', 'done']]],
    ['conditional event occurrence (review #494)', 'observability.emitter.raise', 'when', null,
      [['observability.signal_script.start', 'next'], ['observability.signal_script.end', null]], probe => {
        // Isolate this producer from other emitters whose unresolved fixture inputs fail closed.
        const event = 'reviewchecks.conditional_changed'
        probe.events.set(event, { ...probe.events.get('observability.changed'), id: event })
        probe.capsules.get('observability.emitter.raise').logic.op.event = event
        probe.capsules.get('observability.signal_script.start').logic.op = {
          name: 'trigger', on: 'event', ref: event,
        }
        return 'observability.signal_script'
      }],
  ]
  const hide = s => { s.exit = { secret: true }; s.error_code = { secret: true } }
  for (const [name, id, decider, exit, after, setup] of pathCases) {
    const probe = structuredClone(world)
    for (const c of probe.capsules.values()) for (const s of c.trace?.steps ?? []) hide(s)
    const receivingTarget = setup?.(probe)
    const decision = probe.capsules.get(id), owner = probe.capsules.get(decision.home.capsule)
    const type = inspectPorts(probe).ports.get(id).find(p => p.name === decider).value_type
    // Feed the deciding input from a declared caller input, so it starts public: a wire into it is replaced, and the
    // tests that fix this step's bindings fix the new one.
    owner.ports = [...(owner.ports ?? []), { name: 'decide', direction: 'in', value_type: type, required: false }]
    owner.wires = (owner.wires ?? []).filter(w => !(w.to.capsule === id && w.to.port === decider))
    const wired = !(decision.bindings ?? []).some(b => b.port === decider)
    decision.bindings = [...(decision.bindings ?? []).filter(b => b.port !== decider), { port: decider, source: { kind: 'context', ref: 'decide' } }]
    if (wired) for (const c of probe.capsules.values()) if (c.test?.target.capsule === owner.id) c.test.bindings.push({ capsule: id, port: decider, value: false })
    const step = (capsule, e) => ({ capsule, op: effectiveOp(probe, probe.capsules.get(capsule)).name, inputs: {}, outputs: {}, exit: e, error_code: null })
    const first = step(id, exit), later = after.map(([capsule, e]) => step(capsule, e))
    const target = receivingTarget ? probe.capsules.get(receivingTarget) : owner
    const trace = { schema: 'capsuleer/trace@1', run_id: 'reviewchecks.path', world_revision: 0,
      target: { capsule: target.id, revision: target.revision }, access: [...accessOf(probe, target.id)],
      steps: receivingTarget ? later : [first, ...later] }
    assert.deepEqual(structure(trace, name), [])
    probe.traces.push({ doc: trace, label: name })
    assert.deepEqual(meaning(probe), [], `${name}: public`)
    decision.ports = [...(decision.ports ?? []).filter(p => p.name !== decider), { name: decider, direction: 'in', value_type: type, secret: true }]
    const onPath = () => {
      const errors = meaning(probe)
      return after.every(([capsule]) => errors.some(e => e.includes(`record ${capsule}`) && e.includes('reached through')))
    }
    hide(first)
    assert(onPath(), `${name}: leak`)
    later.forEach(hide)
    assert(onPath(), `${name}: redacting values and outcomes still shows presence and count`)
    probe.capsules = new Map([...probe.capsules].reverse())
    assert(onPath(), `${name}: reversed`)
    trace.steps = receivingTarget ? [] : [first]
    assert.deepEqual(meaning(probe), [], `${name}: redacted`)
  }
  console.log(`PASS confidentiality of paths: ${pathCases.length} implicit flows (a call on a branch, a loop's count, conditional event occurrence), public/leaking/redacted and reversed order`)
  // Codex on PR 69, finding 1: how a callee ended is part of its caller's decision. alerts.on_alert.log calls
  // alerts.log; once alerts.log.end returns a secret, the call's outcome is secret and the caller's next step is
  // reached through it.
  {
    const probe = structuredClone(world)
    for (const c of probe.capsules.values()) for (const s of c.trace?.steps ?? []) hide(s)
    // The branch before the call decides on a public caller input, so the call starts recordable.
    const owner = probe.capsules.get('alerts.on_alert'), big = probe.capsules.get('alerts.on_alert.big')
    owner.ports = [...(owner.ports ?? []), { name: 'decide', direction: 'in', value_type: { kind: 'bool' }, required: false }]
    owner.wires = owner.wires.filter(w => !(w.to.capsule === big.id && w.to.port === 'when'))
    big.bindings = [{ port: 'when', source: { kind: 'context', ref: 'decide' } }]
    for (const c of probe.capsules.values()) if (c.test?.target.capsule === owner.id) c.test.bindings.push({ capsule: big.id, port: 'when', value: false })
    const step = (capsule, exit) => ({ capsule, op: effectiveOp(probe, probe.capsules.get(capsule)).name, inputs: {}, outputs: {}, exit, error_code: null })
    const call = step('alerts.on_alert.log', 'next'), after = step('alerts.on_alert.end', null)
    const trace = { schema: 'capsuleer/trace@1', run_id: 'reviewchecks.callee', world_revision: 0,
      target: { capsule: owner.id, revision: owner.revision }, access: [...accessOf(probe, owner.id)], steps: [step(big.id, 'else'), call, after] }
    assert.deepEqual(structure(trace, 'callee'), [])
    probe.traces.push({ doc: trace, label: 'callee' })
    assert.deepEqual(meaning(probe), [], 'callee termination: public')
    const yes = probe.capsules.get('alerts.log.yes')
    yes.ports = yes.ports.map(p => ({ ...p, secret: true }))
    const errors = meaning(probe)
    assert(errors.some(e => e.includes('trace must redact a secret or derived outcome')), 'callee termination: the call\'s outcome leaks')
    assert(errors.some(e => e.includes('record alerts.on_alert.end, reached through')), 'callee termination: so does the caller\'s next step')
    hide(call)
    assert(meaning(probe).some(e => e.includes('record alerts.on_alert.end, reached through')), 'callee termination: redacting the outcome still shows the next step')
    trace.steps.pop()
    assert.deepEqual(meaning(probe), [], 'callee termination: redacted')
  }
  // Finding 2: access names exactly what the target could reach, so it can't say which arm ran. Public: a public
  // branch recorded with its taken arm, full access. Leaking: a secret branch whose access names only the arm taken.
  // Redacted: the same run, with full access and no arm recorded.
  {
    const probe = structuredClone(world), script = probe.capsules.get('observability.branch_script')
    const trace = probe.capsules.get('observability.branch_trace').trace, reach = [...accessOf(probe, script.id)]
    script.ports = script.ports.map(p => ({ ...p, secret: false }))
    trace.steps = trace.steps.map(s => s.capsule === 'observability.branch_script.branch'
      ? { ...s, inputs: { when: { secret: false, source: s.inputs.when.source, value: true } }, exit: 'then', error_code: null } : s)
    trace.steps.push({ capsule: 'observability.branch_script.yes', op: 'return', inputs: {}, outputs: {}, exit: null, error_code: null })
    assert.deepEqual(meaning(probe), [], 'access metadata: public')
    trace.access = reach.filter(id => id !== 'observability.branch_script.yes')
    assert(meaning(probe).some(e => e.includes('trace access must name everything its target could reach')), 'access metadata: even a public run lists the whole reach')
    const leak = structuredClone(world).capsules.get('observability.branch_trace').trace
    const secret = structuredClone(world)
    secret.capsules.get('observability.branch_trace').trace.access = reach.filter(id => id !== 'observability.branch_script.no')
    assert(meaning(secret).some(e => e.includes('trace access must name everything its target could reach, not only what ran (missing observability.branch_script.no)')), 'access metadata: naming the arm taken leaks')
    secret.capsules.get('observability.branch_trace').trace.access = [...reach, 'observability.script']
    assert(meaning(secret).some(e => e.includes('observability.script, which its target can\'t reach')), 'access metadata: and so would naming what it can\'t reach')
    secret.capsules.get('observability.branch_trace').trace = leak
    assert.deepEqual(meaning(secret), [], 'access metadata: redacted')
    // The rule holds at every revision (review #536): under a revision-1 world, the trace at revision 0 (older) and
    // at revision 1 (current) are both refused for an unreachable name, and both accepted with exactly the reach.
    const revisions = structuredClone(world), stored = revisions.capsules.get('observability.branch_trace').trace
    revisions.revision = 1
    for (const worldRevision of [0, 1]) {
      stored.world_revision = worldRevision
      stored.access = [...reach]
      assert.deepEqual(meaning(revisions), [], `access metadata at revision ${worldRevision}: exactly the reach`)
      stored.access = [...reach, 'observability.script']
      assert(meaning(revisions).some(e => e.includes('observability.script, which its target can\'t reach')), `access metadata at revision ${worldRevision}: an unreachable name`)
      stored.access = reach.filter(id => id !== 'observability.branch_script.no')
      assert(meaning(revisions).some(e => e.includes('not only what ran (missing observability.branch_script.no)')), `access metadata at revision ${worldRevision}: only the arm taken`)
    }
  }
  // Codex on PR 71: access also names the data the target statically reads from outside it. climate.guard.limit
  // reads the shared variable climate.max_humidity, so a trace recording that value with its provenance names the
  // variable; an unrelated variable is still refused, and so is leaving the variable out - at the current revision
  // and on an older trace alike.
  {
    const target = world.capsules.get('climate.guard'), readable = [...accessOf(world, target.id)]
    assert(readable.includes('climate.max_humidity') && !reachOf(world, target.id).has('climate.max_humidity'), 'the variable is data the target reads, not one of its steps')
    const trace = { schema: 'capsuleer/trace@1', run_id: 'reviewchecks.shared_read', world_revision: 0,
      target: { capsule: target.id, revision: target.revision }, access: readable,
      steps: [{ capsule: 'climate.guard.limit', op: 'fallback', outputs: {}, exit: null, error_code: null,
        inputs: { value: { secret: false, source: { kind: 'port', capsule: 'climate.max_humidity', port: 'value' }, value: '50' } } }] }
    assert.deepEqual(structure(trace, 'shared-read'), [])
    for (const [revision, label] of [[0, 'current'], [1, 'older']]) {
      const probe = structuredClone(world)
      probe.revision = revision
      const doc = structuredClone(trace)
      probe.traces.push({ doc, label: 'shared-read' })
      assert.deepEqual(meaning(probe), [], `shared variable, ${label} trace: access names the variable it reads`)
      doc.access = [...readable, 'alerts.count']
      assert(meaning(probe).some(e => e.includes('alerts.count, which its target can\'t reach')), `shared variable, ${label} trace: an unrelated variable`)
      doc.access = readable.filter(id => id !== 'climate.max_humidity')
      assert(meaning(probe).some(e => e.includes('missing climate.max_humidity')), `shared variable, ${label} trace: leaving the variable out`)
    }
  }
  console.log('PASS confidentiality of PR 69\'s cases: a callee\'s secret termination reaches its caller; access names the whole reach, never the arm taken; PR 71: and the data the target reads')
  // A state machine's decision is one node: its edges grow with transitions plus actions, never with their product,
  // and the schema bounds both.
  {
    const machine = [...world.capsules.values()].find(c => c.machine), id = (...parts) => JSON.stringify(parts)
    const many = n => Array.from({ length: n }, (_, i) => `big.action_${i}`)
    const big = { ...machine, machine: { ...machine.machine,
      states: [{ name: 'only', entry: many(3000), exit: [] }],
      transitions: Array.from({ length: 3000 }, (_, i) => ({ from: 'only', to: 'only', event: 'gesture.press', priority: i, guard: { capsule: 'big.guard', port: 'out' } })) } }
    assert.equal(machineDecision(big, (c, p) => id('port', c, p), (...p) => id('fired', ...p), c => id('pc', c)).length, 2 * 3000 + 3000,
      'a machine with thousands of transitions and actions adds edges linearly')
    const { label, ...doc } = big
    assert(structure(doc, 'big').some(e => e.includes('machine.transitions: more than 256 items')), 'the schema bounds transitions')
    assert(structure(doc, 'big').some(e => e.includes('entry: more than 32 items')), 'and actions')
  }
  console.log('PASS state machines decide through one node per machine; transitions and actions are bounded')
  // A trace keeps the snapshot it recorded. Raising its program's revision leaves it valid, in the change set and in
  // the world after it; a trace naming a snapshot that can't exist is refused.
  const bump = read(join(ROOT, 'examples/valid/change-set-trace-snapshot.json'))
  assert.deepEqual(checkChangeSet(world, bump, 'trace-snapshot'), [])
  const applied = structuredClone(world)
  applied.revision = 1
  applied.capsules.get('observability.program').revision = 2
  assert.deepEqual(meaning(applied), [], 'after the edit, stored traces still name the snapshot they recorded')
  const beyond = structuredClone(applied)
  beyond.capsules.get('observability.trace').trace.target.revision = 3
  assert(meaning(beyond).some(e => e.includes('target revision must match an available snapshot')), 'a target revision no snapshot had')
  const claimed = structuredClone(applied)
  claimed.capsules.get('observability.trace').trace.world_revision = 1
  assert(meaning(claimed).some(e => e.includes('target revision must match an available snapshot')), 'a trace claiming the current snapshot must match it')
  const ahead = structuredClone(world)
  ahead.capsules.get('observability.trace').trace.world_revision = 1
  assert(meaning(ahead).some(e => e.includes('trace world_revision is newer than the loaded snapshot')))
  // An older revision proves nothing: a leaking trace at revision 1 under a revision-2 world is refused, and so is one
  // whose access omits its target.
  const leak = read(join(ROOT, 'examples/invalid/trace-branch-outcome-secret.json')), later = structuredClone(world)
  later.revision = 2
  later.traces.push({ doc: { ...leak, world_revision: 1 }, label: 'older-leak' })
  assert(meaning(later).some(e => e.includes('older-leak') && e.includes('trace must redact a secret or derived outcome')), 'an older trace still redacts')
  later.traces[later.traces.length - 1].doc.access = leak.access.filter(id => id !== leak.target.capsule)
  assert(meaning(later).some(e => e.includes('older-leak') && e.includes('trace access must include its target')), 'an older trace still lists its target')
  // A port a later revision renamed: a return step takes its ports from its script's outputs. A redacted record of the
  // old port is accepted on an older trace; an unredacted one isn't, nor is the old port on a trace of today's revision.
  const renamed = structuredClone(world), signalScript = renamed.capsules.get('observability.signal_script')
  signalScript.ports.push({ name: 'seen', direction: 'out', value_type: { kind: 'bool' } })
  renamed.capsules.get('observability.signal_script.end').bindings = [{ port: 'seen', source: { kind: 'context', ref: 'tick' } }]
  renamed.capsules.get('observability.signal_test').test.bindings = [{ capsule: 'observability.signal_script.end', port: 'seen', value: true }]
  const seen = { secret: true, source: { kind: 'port', capsule: 'observability.signal_script.end', port: 'seen' } }
  const renamedTrace = { schema: 'capsuleer/trace@1', run_id: 'observability.seen_run', world_revision: 0,
    target: { capsule: 'observability.signal_script', revision: 1 }, access: [...accessOf(renamed, 'observability.signal_script')],
    steps: [{ capsule: 'observability.signal_script.end', op: 'return', inputs: { seen }, outputs: {}, exit: null, error_code: null }] }
  assert.deepEqual(structure(renamedTrace, 'renamed'), [])
  renamed.traces.push({ doc: renamedTrace, label: 'renamed' })
  assert.deepEqual(meaning(renamed), [], 'the trace holds at the revision it recorded')
  renamed.revision = 1
  signalScript.revision = 2
  signalScript.ports.find(p => p.name === 'seen').name = 'noticed'
  renamed.capsules.get('observability.signal_script.end').bindings[0].port = 'noticed'
  renamed.capsules.get('observability.signal_test').test.bindings[0].port = 'noticed'
  assert.deepEqual(meaning(renamed), [], 'a redacted record of a port since renamed is accepted on an older trace')
  seen.secret = false; seen.value = true
  assert(meaning(renamed).some(e => e.includes('trace must redact observability.signal_script.end.seen, whose port has since changed')), 'and only redacted')
  seen.secret = true; delete seen.value
  renamedTrace.world_revision = 1; renamedTrace.target.revision = 2
  assert(meaning(renamed).some(e => e.includes('trace names undeclared in port seen')), 'a trace of today\'s revision names today\'s ports')
  // A change set stores a trace only at the revision it produces.
  const stored = structuredClone(world.capsules.get('observability.branch_trace'))
  delete stored.label; stored.revision = 2
  const storing = { ...bump, put: [...bump.put, { capsule: stored, replaces_revision: 1 }] }
  assert(checkChangeSet(world, storing, 'older-trace').some(e => e.includes('a change set stores a trace only at the revision it produces (1), not 0')))
  stored.trace.world_revision = 1
  assert.deepEqual(checkChangeSet(world, storing, 'produced-trace'), [])
  console.log('PASS traces checked against their own snapshot: a change set or an applied edit leaves stored traces valid; misstated snapshots, older leaks and older-revision stores refused; renamed ports accepted only redacted')
  // A test may expect a step to stop with an error; a stubbed step's expected result must be its stub's.
  const errorTest = structuredClone(world), expected = errorTest.capsules.get('observability.script_refused_test').test.expect.exits[0]
  delete expected.error_code
  assert(meaning(errorTest).some(e => e.includes('expected exit of observability.script.open differs from its effect stub')), 'the error must be expected')
  expected.exit = 'next'; expected.error_code = null
  assert(meaning(errorTest).some(e => e.includes('expected exit of observability.script.open differs from its effect stub')), 'and not a success')
  const signalTest = structuredClone(world), signal = signalTest.capsules.get('observability.signal_test').test
  for (const value of [true, null, { signal: false }, { signal: true, value: 1 }]) {
    signal.inputs.tick = value
    assert(meaning(signalTest).some(e => e.includes('signal tick takes {"signal": true}')), JSON.stringify(value))
  }
  delete signal.inputs.tick
  assert(meaning(signalTest).some(e => e.includes('missing fixed input tick')), 'a required signal input must occur')
  console.log('PASS tests expect error exits matching their stubs, and mark signal inputs as occurrences')
  const eventContext = read(join(ROOT, 'examples/invalid/observe-event-context-secret.json'))
  const eventEmitter = eventContext.put.find(p => p.capsule.id === 'lifetimes.run.emit').capsule
  const contextReader = eventContext.put.find(p => p.capsule.id === 'lifetimes.watch_event.end').capsule
  const contextTrace = eventContext.put.find(p => p.capsule.trace).capsule.trace
  const contextRecord = contextTrace.steps[0].inputs.result
  const refusesContext = label => assert(checkChangeSet(world, eventContext, label).some(e => e.includes('trace must redact a secret or derived value')), label)
  refusesContext('emit-trigger-context-return leak')
  eventEmitter.ports[0].secret = false
  assert.deepEqual(checkChangeSet(world, eventContext, 'public-event-context'), [])
  eventEmitter.ports[0].secret = true
  contextRecord.secret = true; delete contextRecord.value
  contextTrace.steps[0].exit = { secret: true }; contextTrace.steps[0].error_code = { secret: true }
  assert.deepEqual(checkChangeSet(world, eventContext, 'redacted-event-context'), [])
  eventEmitter.ports[0].secret = false
  for (const source of [
    { kind: 'context', ref: 'event.undeclared' },
    { kind: 'context', ref: 'unknown.context' },
    { kind: 'table_field', ref: 'unknown.field' },
    { kind: 'table_field', ref: 'lifetimes.panel.person' },
  ]) {
    contextReader.bindings[0].source = source
    contextRecord.secret = false; contextRecord.value = true
    refusesContext(`unknown ${source.kind} source`)
    contextRecord.secret = true; delete contextRecord.value
    assert.deepEqual(checkChangeSet(world, eventContext, 'redacted-unknown-source'), [])
  }
  console.log('PASS composed emit/trigger/context/return confidentiality and unresolved-source redaction')
  // Secrets (secrets_as_handles): a handle passes on unchanged, only to the effects its secret lists, and records keep
  // only the handle and revision.
  {
    const secretErrors = mutate => { const probe = structuredClone(world); mutate(probe); return meaning(probe) }
    const token = p => p.capsules.get('vault.report.token'), trace = p => p.traces.find(t => t.doc.run_id === 'vault.report.run').doc
    assert(secretErrors(p => delete token(p).logic).some(e => e.startsWith('capsule vault.report.token') && e.includes('effective op')), 'a secret capsule without its own logic')
    assert(secretErrors(p => { token(p).logic.op.effects = ['vault.nothing'] }).some(e => e.includes('secret names unknown effect action vault.nothing')))
    assert(secretErrors(p => { token(p).logic.op.effects = ['vault.post_status', 'notify'] }).some(e => e.includes("secret's effect action notify takes no status_api secret")))
    // A stateless op whose type variable allows any kind passes a handle on unchanged; the handle still reaches only
    // the effects its secret lists. A stateful op would keep it, and so read it.
    const relayed = (p, op, inputs) => {
      p.traces = p.traces.filter(t => t.doc.run_id !== 'vault.report.run')
      const relay = structuredClone(token(p)), type = { kind: 'secret', purpose: 'status_api' }
      Object.assign(relay, { id: 'vault.report.relay', type: { id: 'rule', version: 1 }, logic: { op } })
      relay.ports = [...inputs.map(name => ({ name, direction: 'in', value_type: type })), { name: 'out', direction: 'out', value_type: type }]
      p.capsules.set(relay.id, relay)
      p.capsules.get('vault.report').wires = [...inputs.map(port => ({ from: { capsule: token(p).id, port: 'out' }, to: { capsule: relay.id, port } })),
        { from: { capsule: relay.id, port: 'out' }, to: { capsule: 'vault.report.post', port: 'token' } }]
    }
    assert.deepEqual(secretErrors(p => relayed(p, { name: 'fallback' }, ['value', 'otherwise'])), [], 'fallback passes a secret on')
    assert(secretErrors(p => relayed(p, { name: 'cache', max_age_ms: 1000 }, ['value'])).some(e => e.includes("cache's value would read a secret")))
    assert(secretErrors(p => {
      relayed(p, { name: 'fallback' }, ['value', 'otherwise'])
      p.effects.set('vault.copy', { ...p.effects.get('vault.post_status'), id: 'vault.copy' })
      p.capsules.get('vault.report.post').logic.op.action = 'vault.copy'
    }).some(e => e.includes('secret vault.report.token reaches effect action vault.copy (token)')), 'through a pass-through op')
    // A confidential flag choosing between two secrets (review of ticket 282 round 2): the record can't say which
    // arrived, so it withholds the handle; where one secret alone can arrive, it names it.
    const chosen = mutate => secretErrors(p => {
      const run = structuredClone(trace(p))
      relayed(p, { name: 'select' }, ['then', 'else'])
      const other = { ...structuredClone(token(p)), id: 'vault.report.other' }
      other.logic.op.handle = 'vault.other_token'
      const flag = { ...structuredClone(token(p)), id: 'vault.report.flag', secret: true, type: { id: 'rule', version: 1 },
        logic: { op: { name: 'const', value_type: { kind: 'bool' }, value: true } }, ports: [{ name: 'out', direction: 'out', value_type: { kind: 'bool' } }] }
      p.capsules.set(other.id, other); p.capsules.set(flag.id, flag)
      const wires = p.capsules.get('vault.report').wires
      wires.find(w => w.to.port === 'else').from.capsule = other.id
      wires.push({ from: { capsule: flag.id, port: 'out' }, to: { capsule: 'vault.report.relay', port: 'when' } })
      run.access.push('vault.report.relay', other.id, flag.id)
      mutate(run.steps[2].inputs.token, run, p)
      p.traces.push({ doc: run, label: 'secret-trace.json' })
    })
    assert(chosen(() => {}).some(e => e.includes('trace must not name the secret handle at vault.report.post.token: 2 secrets could arrive there')), 'a chosen secret')
    // Every field that could tell the two apart is withheld (round 4: the class, not the field). The withheld record
    // has no handle and names its own port as its source; each variant differs from it in one field and is refused.
    const withheld = r => { delete r.handle; r.source = { kind: 'port', capsule: 'vault.report.post', port: 'token' } }
    const fieldErrors = vary => chosen(r => { withheld(r); vary?.(r) }).filter(e => e.includes('at vault.report.post.token') || e.includes('mismatched type'))
    assert.deepEqual(fieldErrors(), [], 'withheld, the record says nothing about which secret arrived')
    for (const [field, variants] of Object.entries({
      handle: [r => { r.handle = { capsule: 'vault.report.token', revision: 1 } }],
      'handle.capsule': ['vault.report.token', 'vault.report.other'].map(capsule => r => { r.handle = { capsule, revision: 1 } }),
      'handle.revision': [1, 2].map(revision => r => { r.handle = { capsule: 'vault.report.token', revision } }),
      'source.capsule': ['vault.report.token', 'vault.report.other'].map(capsule => r => { r.source.capsule = capsule; r.source.port = 'out' }),
      'source.port': ['then', 'else'].map(port => r => { r.source.capsule = 'vault.report.relay'; r.source.port = port }),
      'source.kind': [r => { r.source = { kind: 'setting', capsule: 'vault.report.post', setting: 'text.name' } }],
    })) for (const vary of variants) assert(fieldErrors(vary).length, `${field} would tell the secrets apart`)
    // Every path a record can take (round 5), each field against each: the rule runs first, apart from any relaxation.
    // A path places the withheld record: at post's token on today's trace or an older one (the world at revision 1,
    // the trace at 0) whose shape holds; under a port post no longer has (renamed, on an older trace, or undeclared on
    // today's); with a source port that no longer resolves; or on a step outside the target. Unresolved provenance on
    // an older trace near a secret is refused outright, withheld or not (round 6): the record's own key and its source
    // port are the trace's word alone, so the reviewer's coordinated pairs (the relay's outputs keyed token and other,
    // each naming itself as source) are refused too.
    const ruled = /secret handle at|as the secret at|as the source at|of secret |provenance that no longer resolves, at a step a secret can reach/
    const paths = {
      current: {},
      'older, shape holds': { older: true },
      'older, port renamed': { older: true, port: 'retired', unresolved: true },
      'older, source port undeclared': { older: true, sourcePort: 'retired', unresolved: true },
      'older, relay output keyed token': { older: true, step: 'vault.report.relay', group: 'outputs', port: 'token', unresolved: true },
      'older, relay output keyed other': { older: true, step: 'vault.report.relay', group: 'outputs', port: 'other', unresolved: true },
      'current, port undeclared': { port: 'retired' },
      'step outside its target': { step: 'vault.report_test' },
    }
    const onPath = ({ older, port = 'token', sourcePort, step = 'vault.report.post', group = 'inputs' }, vary) => chosen((r, run, p) => {
      withheld(r); r.source = { kind: 'port', capsule: step, port }; vary?.(r)
      if (sourcePort && r.source.kind === 'port') r.source.port = sourcePort
      delete run.steps[2].inputs.token
      run.steps[2][group][port] = r
      run.steps[2].capsule = step
      if (older) { p.revision = 1; run.world_revision = 0 }
    }).filter(e => ruled.test(e))
    const fields = {
      handle: r => { r.handle = { capsule: 'vault.report.token', revision: 1 } },
      'handle.capsule': r => { r.handle = { capsule: 'vault.report.other', revision: 1 } },
      'handle.revision': r => { r.handle = { capsule: 'vault.report.token', revision: 2 } },
      'source.kind': r => { r.source = { kind: 'setting', capsule: r.source.capsule, setting: 'text.name' } },
      'source.capsule': r => { r.source.capsule = 'vault.report.token' },
      'source.port': r => { r.source.port = 'out' },
    }
    for (const [name, path] of Object.entries(paths)) {
      if (path.unresolved) assert(onPath(path).some(e => e.includes('provenance that no longer resolves')), `${name}: refused even withheld`)
      else assert.deepEqual(onPath(path), [], `${name}: the withheld record says nothing`)
      for (const [field, vary] of Object.entries(fields)) assert(onPath(path, vary).length, `${name}: ${field} is refused`)
    }
    // Away from secrets the older-trace relaxation stands: the renamed return port above (observability.signal_script.end,
    // which no secret reaches) is still accepted redacted.
    // No setting holds a secret, so a secret port bound to one is refused (review of ticket 282).
    assert(secretErrors(p => {
      p.traces = p.traces.filter(t => t.doc.run_id !== 'vault.report.run')
      p.capsules.get('vault.report').wires = []
      p.capsules.get('vault.report.post').bindings = [{ port: 'token', source: { kind: 'setting', ref: 'text.name' } }]
    }).some(e => e.includes('port token takes a secret; bind it only to a status_api secret input of its component')), 'a setting bound to a secret port')
    // A trace names the secret it carried and that secret's revision, and names a handle only on a secret's port.
    const traced = mutate => secretErrors(p => mutate(trace(p).steps[2].inputs.token))
    assert(traced(r => delete r.handle).some(e => e.includes('trace must name the secret handle recorded at vault.report.post.token')))
    assert(traced(r => { r.handle.capsule = 'vault.report.post' }).some(e => e.includes('trace names vault.report.post as the secret at vault.report.post.token; only vault.report.token can arrive there')))
    // With one secret, the source may name the record's own port or that secret's output, and nothing else.
    assert(!traced(r => { r.source = { kind: 'port', capsule: 'vault.report.post', port: 'token' } }).some(e => e.includes('at vault.report.post.token')), 'its own port')
    assert(traced(r => { r.source = { kind: 'port', capsule: 'vault.report.token', port: 'in' } }).length, 'a port the wiring does not fix')
    assert(traced(r => { r.handle.revision = 2 }).some(e => e.includes('trace names revision 2 of secret vault.report.token, which is at revision 1')))
    assert(secretErrors(p => { p.traces.find(t => t.doc.run_id === 'observability.run').doc.steps[1].outputs.out.handle = { capsule: 'vault.report.token', revision: 1 } })
      .some(e => e.includes('trace names a secret handle at observability.program.private.out, which carries no secret')))
    // Per use (ticket 326): the two uses of relayuse.pass each get back only the secret they sent in, so each reaches
    // its own effect. Each leak path is still refused per use: one use's secret at the other's effect, a use's secret at
    // an effect it doesn't list, and a secret started inside the component, which leaves through every use.
    const relayErrors = mutate => secretErrors(mutate).filter(e => e.includes('relayuse.'))
    assert.deepEqual(relayErrors(() => {}), [], 'each use carries its own secret to its own effect')
    const crossed = relayErrors(p => { const [, a, , b] = p.capsules.get('relayuse.report').wires; [a.to.capsule, b.to.capsule] = [b.to.capsule, a.to.capsule] })
    assert(crossed.some(e => e.includes('secret relayuse.report.key_a reaches effect action relayuse.post_b')), "one use's secret at the other use's effect")
    assert(crossed.some(e => e.includes('secret relayuse.report.key_b reaches effect action relayuse.post_a')), 'and the other way round')
    const unlisted = relayErrors(p => { p.capsules.get('relayuse.report.post_a').logic.op.action = 'vault.post_status' })
    assert(unlisted.some(e => e.includes('secret relayuse.report.key_a reaches effect action vault.post_status')), "a use's secret at an effect it doesn't list")
    assert(!unlisted.some(e => e.includes('relayuse.report.key_b reaches')), "the other use's secret doesn't reach it")
    assert(relayErrors(p => {
      const own = { ...structuredClone(p.capsules.get('relayuse.report.key_a')), id: 'relayuse.pass.own', home: { capsule: 'relayuse.pass', host: 'nodes' } }
      own.logic.op.handle = 'relayuse.own_token'
      p.capsules.set(own.id, own)
      p.capsules.get('relayuse.pass').wires = [{ from: { capsule: own.id, port: 'out' }, to: { capsule: 'relayuse.pass', port: 'passed' } }]
    }).some(e => e.includes('secret relayuse.pass.own reaches effect action relayuse.post_b')), 'a secret started inside a component leaves through every use')
    // A trace record is judged per use too: at the first post only the first use's secret can arrive, so the record
    // names it, and naming the other use's secret or withholding the handle is refused.
    const relayTrace = record => secretErrors(p => p.traces.push({ label: 'relay-trace', doc: { schema: 'capsuleer/trace@1', run_id: 'relayuse.report.probe',
      world_revision: 0, target: { capsule: 'relayuse.report', revision: 1 }, access: [...accessOf(p, 'relayuse.report')],
      steps: [{ capsule: 'relayuse.report.post_a', op: 'effect', inputs: { token: record }, outputs: {}, exit: { secret: true }, error_code: { secret: true } }] } }))
      .filter(e => e.includes('relay-trace'))
    const ownPort = { kind: 'port', capsule: 'relayuse.report.post_a', port: 'token' }
    assert.deepEqual(relayTrace({ secret: true, handle: { capsule: 'relayuse.report.key_a', revision: 1 }, source: ownPort }), [], "the use's own secret is named")
    assert(relayTrace({ secret: true, handle: { capsule: 'relayuse.report.key_b', revision: 1 }, source: ownPort })
      .some(e => e.includes('trace names relayuse.report.key_b as the secret at relayuse.report.post_a.token; only relayuse.report.key_a can arrive there')))
    assert(relayTrace({ secret: true, source: ownPort }).some(e => e.includes('trace must name the secret handle recorded at relayuse.report.post_a.token')))
    // A shared component DAG (review of ticket 326 round 1): 12 levels of programs, each using the next four times in a
    // chain, so 4^11 call paths reach the leaf, and both of relayuse.report's uses go through it. Each level is
    // summarised once, so the check stays quick and each use still gets back only its own secret.
    const dag = structuredClone(world), pass = dag.capsules.get('relayuse.pass'), useA = dag.capsules.get('relayuse.report.use_a')
    const hop = (from, fromPort, to, toPort) => ({ from: { capsule: from, port: fromPort }, to: { capsule: to, port: toPort } })
    for (let level = 0; level < 12; level++) {
      const id = `relayuse.dag.l${level}`, uses = level < 11 ? [1, 2, 3, 4].map(j => `${id}.u${j}`) : []
      const chain = [[id, 'key'], ...uses.flatMap(u => [[u, 'key'], [u, 'passed']]), [id, 'passed']]
      dag.capsules.set(id, { ...structuredClone(pass), id, wires: chain.filter((_, i) => i % 2 === 0).map(([a, p], i) => hop(a, p, ...chain[2 * i + 1])) })
      for (const u of uses) dag.capsules.set(u, { ...structuredClone(useA), id: u, home: { capsule: id, host: 'nodes' }, logic: { op: { name: 'use', component: `relayuse.dag.l${level + 1}`, revision: 1 } } })
    }
    for (const id of ['relayuse.report.use_a', 'relayuse.report.use_b']) dag.capsules.get(id).logic.op.component = 'relayuse.dag.l0'
    dag.traces = dag.traces.filter(t => t.doc.run_id !== 'relayuse.report.run')
    dag.values.push({ label: 'dag-depth', doc: { schema: 'capsuleer/setting-value@1', capsule: '*', setting: 'logic.max_depth', scope: 'system', value: 16, revision: 1, changed_ms: 0, changed_by: 'probe' } })
    const dagStarted = performance.now(), dagErrors = meaning(dag).filter(e => e.includes('relayuse.')), dagMs = performance.now() - dagStarted
    assert.deepEqual(dagErrors, [], 'a shared 12-level DAG keeps each use to its own secret')
    assert(dagMs < 10000, `a shared 12-level DAG is checked in ${Math.round(dagMs)} ms`)
    const dagCrossed = structuredClone(dag), [, toA, , toB] = dagCrossed.capsules.get('relayuse.report').wires;
    [toA.to.capsule, toB.to.capsule] = [toB.to.capsule, toA.to.capsule]
    assert(meaning(dagCrossed).some(e => e.includes('secret relayuse.report.key_a reaches effect action relayuse.post_b')), 'crossed through the DAG')
    dag.traces.push({ label: 'dag-trace', doc: { schema: 'capsuleer/trace@1', run_id: 'relayuse.report.dag', world_revision: 0, target: { capsule: 'relayuse.report', revision: 1 },
      access: [...accessOf(dag, 'relayuse.report')], steps: [{ capsule: 'relayuse.report.post_a', op: 'effect', outputs: {}, exit: { secret: true }, error_code: { secret: true },
        inputs: { token: { secret: true, handle: { capsule: 'relayuse.report.key_a', revision: 1 }, source: ownPort } } }] } })
    assert.deepEqual(meaning(dag).filter(e => e.includes('dag-trace')), [], "through the DAG, the first use's secret is still named at its effect")
    console.log(`PASS shared component DAG: 12 levels, four uses per level, each use kept to its own secret; checked in ${Math.round(dagMs)} ms`)
    // A token fingerprints a capsule's canonical resolved state. A secret capsule's names its handle, and no field
    // anywhere can hold the value, so neither can a token.
    const declared = read(join(ROOT, 'examples/valid/secrets.json')).capsules.find(c => c.id === 'vault.report.token')
    assert(canonical(declared).includes('"handle":"vault.status_token"'))
    assert(structure({ ...declared, logic: { op: { ...declared.logic.op, value: 'hunter2' } } }, 'secret').length, 'a secret op holds no value')
    for (const where of ['state_fields', 'variable']) {
      const holder = where === 'variable' ? { ...declared, logic: { op: { name: 'variable', value_type: declared.logic.op.value_type, value: 'hunter2', lifetime: 'session', audience: 'local' } } }
        : { ...declared, state_fields: { key: { value_type: declared.logic.op.value_type, default: 'hunter2', lifetime: 'session', audience: 'local' } } }
      assert(structure(holder, where).length, `no ${where} can hold a secret`)
    }
  }
  console.log('PASS secrets: logic-omitted, unknown and non-taking effects, pass-through and stateful ops, effects reached through a relay, provenance per use of a component, trace handles and handle-only tokens')
  // Exercise the dataflow fallback even if a later schema adds another binding kind.
  const futureBinding = structuredClone(world)
  futureBinding.capsules.get('reviewchecks.secret_program.input').bindings[0].source = { kind: 'future_source', ref: 'future.input' }
  futureBinding.capsules.get('reviewchecks.secret_trace').trace.access = [...accessOf(futureBinding, 'reviewchecks.secret_program')]
  const futureRecord = futureBinding.capsules.get('reviewchecks.secret_trace').trace.steps[0].outputs.out
  futureRecord.secret = false; futureRecord.value = true
  assert(meaning(futureBinding).some(e => e.includes('trace must redact a secret or derived value')))
  futureRecord.secret = true; delete futureRecord.value
  assert.deepEqual(meaning(futureBinding), [])
  storedSecret.settings.get('content.observability.confidential').secret = false
  assert.deepEqual(meaning(storedSecret), [])
  const record = storedSecret.capsules.get('observability.trace').trace.steps[3].outputs.out
  record.secret = false; record.value = false
  assert(meaning(storedSecret).some(e => e.includes('trace must redact a secret or derived value')))
  const portSecret = structuredClone(world)
  portSecret.capsules.get('observability.program.invert').ports = [{name:'out',direction:'out',value_type:{kind:'bool'},secret:true}]
  assert(meaning(portSecret).some(e => e.includes('trace must redact a secret or derived value')))
  const secretOrigin = structuredClone(world)
  secretOrigin.capsules.get('observability.trace').trace.steps[0].outputs.out.source = { kind:'setting',capsule:'observability.program.private',setting:'layout.resizable' }
  assert(meaning(secretOrigin).some(e => e.includes('trace must redact a secret or derived value')))
  for (const [typeId, capId, name, expected] of [
    ['step', 'observability.script.log', 'log', 'log names unknown level'],
    ['rule', 'observability.emitter.raise', 'emit', 'emit must declare needs_approval'],
  ]) {
    const implicit = structuredClone(world)
    implicit.types.get(typeId).logic = { op: name }
    delete implicit.capsules.get(capId).logic
    assert(meaning(implicit).some(e => e.includes(capId) && e.includes(expected)))
  }
  const noVolume = structuredClone(world)
  delete noVolume.types.get('script').logic.max_effects
  assert(meaning(noVolume).some(e => e.includes('script must declare max_effects')))
  console.log('PASS script test coverage, secret propagation, implicit log/emit contracts and inherited effect volume')
  const recordState = structuredClone(world.capsules.get('lifetimes.panel'))
  delete recordState.label; recordState.revision++
  assert.deepEqual(structure(recordState, 'record-state'), [])
  const stateUpdate = { ...read(join(ROOT, 'examples/valid/change-set-script.json')), text: {},
    put: [{ capsule: recordState, replaces_revision: recordState.revision - 1 }] }
  assert.deepEqual(checkChangeSet(world, stateUpdate, 'record-state'), [])
  recordState.state_fields.cache.default.lookup_key = 12
  assert(checkChangeSet(world, stateUpdate, 'record-state').some(e => e.includes('state_fields.cache default.lookup_key: expected text')))
  recordState.state_fields.cache.default.lookup_key = 'cache.entry'
  recordState.text.title_key = 'capsule.lifetimes.missing.title'
  assert(checkChangeSet(world, stateUpdate, 'record-state').some(e => e.includes('text key capsule.lifetimes.missing.title has no en-GB text')))
  console.log('PASS record state defaults are typed data; document text references still resolve')
  for (const name of ['call', 'event', 'button', 'clock', 'change']) {
    const missing = structuredClone(world); missing.triggerKinds.delete(name)
    assert(meaning(missing).some(e => e.includes(`missing trigger kind ${name}`)))
  }
  const implicitVariable = structuredClone(world)
  delete implicitVariable.capsules.get('lifetimes.person').logic
  assert(meaning(implicitVariable).some(e => e.includes('effective op')))
  for (const name of ['event', 'variable', 'field', 'all-writes']) {
    const probe = structuredClone(world)
    for (const c of probe.capsules.values()) if (effectiveOp(probe, c)?.name === 'script') delete c.logic
    const fixture = read(join(ROOT, `examples/invalid/state-${name}-self-trigger.json`))
    for (const p of fixture.put) if (p.capsule.type.id === 'script') delete p.capsule.logic
    assert(checkChangeSet(probe, fixture, 'implicit-state-script').some(e => e.includes('script directly re-triggers itself')))
  }
  for (const name of ['timer-cancel-foreign', 'timer-cancel-unstarted', 'timer-cancel-bypass']) {
    const probe = structuredClone(world)
    delete probe.capsules.get('lifetimes.run').logic
    const fixture = read(join(ROOT, `examples/invalid/state-${name}.json`))
    for (const p of fixture.put) if (p.capsule.id === 'lifetimes.run') delete p.capsule.logic
    assert(checkChangeSet(probe, fixture, 'implicit-timer-script').some(e => e.includes('same script') || e.includes('must follow a successful start')))
  }
  console.log('PASS lifetime declarations, closed trigger kinds and implicit-script state/timer checks')
  // Main's instance-state contract also applies to machines; record data is not a text-table reference.
  const machineState = structuredClone(world.capsules.get('casmachines.drag'))
  delete machineState.label
  machineState.revision++
  machineState.state_fields = { cache: { lifetime: 'session', audience: 'local',
    value_type: { kind: 'object', fields: { title_key: { kind: 'text', max_bytes: 64, format: 'plain' } }, required: ['title_key'] },
    default: { title_key: 'ordinary.machine.value' } } }
  assert.deepEqual(structure(machineState, 'machine-state'), [])
  assert.deepEqual(checkChangeSet(world, { ...stateUpdate,
    put: [{ capsule: machineState, replaces_revision: machineState.revision - 1 }] }, 'machine-state'), [])
  const machineVariable = structuredClone(world.capsules.get('casmachines.drag.value'))
  delete machineVariable.label
  assert.equal(machineVariable.logic.op.lifetime, 'session')
  assert.equal(machineVariable.logic.op.audience, 'local')
  delete machineVariable.logic.op.lifetime
  assert(structure(machineVariable, 'machine-variable').some(e => e.includes('missing "lifetime"')))
  console.log('PASS machine variables and instance state retain lifetime and text-data contracts')
  // Machine and action recognition must also work when logic.op comes from a type.
  const inheritedMachine = structuredClone(world), inheritedType = structuredClone(world.types.get('rule'))
  inheritedType.id = 'machine_probe.not'; inheritedType.logic = { op: 'not' }
  inheritedMachine.types.set(inheritedType.id, inheritedType)
  inheritedMachine.types.get('state_machine').hosts[0].accepts.push(inheritedType.id)
  const inheritedAction = inheritedMachine.capsules.get('casmachines.drag.allowed')
  inheritedAction.type.id = inheritedType.id; delete inheritedAction.logic
  inheritedAction.bindings = [{ port: 'in', source: { kind: 'context', ref: 'event.target_matches' } }]
  inheritedMachine.capsules.get('casmachines.drag').machine.states[0].entry.push(inheritedAction.id)
  assert.deepEqual(meaning(inheritedMachine), [])
  inheritedType.logic.op = 'emit'
  inheritedAction.bindings = [{ port: 'when', source: { kind: 'context', ref: 'event.target_matches' } }]
  assert(meaning(inheritedMachine).some(e => e.includes('effective action op') && e.includes('missing "event"')))
  console.log('PASS state machines and complete type-supplied action op contracts')
  // A reachable body consumer can still run without a loop pass through another flow path.
  for (const route of ['trigger', 'branch', 'catch']) {
    const probe = structuredClone(world), script = probe.capsules.get('typeops.indices')
    delete script.label
    const loop = 'typeops.indices.loop', consumer = 'typeops.indices.save'
    if (route === 'catch') script.flow.push({ from: loop, exit: 'catch', to: consumer })
    else {
      const bypass = structuredClone(probe.capsules.get('typeops.indices.start'))
      delete bypass.label; bypass.id = 'typeops.indices.bypass'
      if (route === 'branch') {
        bypass.logic.op = { name: 'branch' }
        bypass.bindings = [{ port: 'when', source: { kind: 'context', ref: 'example.input' } }]
        script.flow.find(f => f.from === 'typeops.indices.start').to = bypass.id
        script.flow.push({ from: bypass.id, exit: 'then', to: loop }, { from: bypass.id, exit: 'else', to: consumer })
      } else script.flow.push({ from: bypass.id, exit: 'next', to: consumer })
      assert.deepEqual(structure(bypass, 'index-bypass'), [])
      const errors = []; add(probe, bypass, errors, 'index-bypass'); assert.deepEqual(errors, [])
    }
    assert.deepEqual(structure(script, 'index-bypass-script'), [])
    assert(meaning(probe).some(e => e.includes(`loop index ${loop} is only readable inside its body`)), `${route} must not bypass the loop body`)
  }
  // Complete and split type-supplied interfaces work with implicit program ops and use.each too.
  for (const split of [false, true]) {
    const probe = structuredClone(world)
    for (const id of ['mapper', 'predicate', 'reducer', 'keyer']) {
      const component = probe.capsules.get(`typeops.${id}`), type = structuredClone(probe.types.get('program'))
      delete component.label; delete type.label
      type.id = `typeops.${id}_interface`
      type.ports = component.ports.filter(p => !split || p.direction === 'out')
      component.ports = split ? component.ports.filter(p => p.direction === 'in') : []
      component.type.id = type.id
      assert.equal(component.logic, undefined, 'exercise the type-declared program op')
      assert.deepEqual(structure(type, 'component-interface-type'), [])
      assert.deepEqual(structure(component, 'component-interface'), [])
      const errors = []; add(probe, type, errors, 'component-interface-type'); assert.deepEqual(errors, [])
    }
    assert.deepEqual(meaning(probe), [], `list calls must accept ${split ? 'split' : 'type-supplied'} interfaces`)
    // Inherited inputs, result types and extra ports still take part in refusal checks.
    for (const [id, port] of [['mapper', 'item'], ['predicate', 'out'], ['reducer', 'accumulator'], ['keyer', 'out']]) {
      const bad = structuredClone(probe), component = bad.capsules.get(`typeops.${id}`)
      const declaration = [...bad.types.get(component.type.id).ports, ...component.ports].find(p => p.name === port)
      declaration.value_type = { kind: 'zone' }
      assert(meaning(bad).some(e => e.includes('component interface must be')), `${id} must refuse a mismatched ${port}`)
    }
    const extra = structuredClone(probe)
    extra.types.get('typeops.mapper_interface').ports.push({ name: 'unexpected', direction: 'out', value_type: { kind: 'bool' } })
    assert(meaning(extra).some(e => e.includes('map component interface must be')))
  }
  console.log('PASS loop-index dominance and complete type-supplied list component interfaces')
  // Revisions order versions of one record, never app-wide versus capsule-specific limits.
  const systemProbe = (setting, records) => {
    const probe = structuredClone(world)
    for (const [capsule, value, revision] of records) {
      const doc = { schema: 'capsuleer/setting-value@1', capsule, setting, scope: 'system', value, revision,
        changed_ms: 1793059200000, changed_by: 'builder' }
      assert.deepEqual(structure(doc, 'system-limit'), [])
      const errors = []; add(probe, doc, errors, 'system-limit'); assert.deepEqual(errors, [])
    }
    return meaning(probe)
  }
  for (const records of [
    [['runrules.p', 1, 1], ['*', 100, 2]],
    [['*', 100, 2], ['runrules.p', 1, 1]],
    [['*', 1, 2], ['runrules.p', 100, 3]],
  ]) assert(systemProbe('logic.max_nodes', records).some(e => e.includes('runrules.p') && e.includes('over logic.max_nodes 1')))
  assert.deepEqual(systemProbe('logic.max_nodes', [['runrules.p', 100, 3], ['runrules.p', 1, 1], ['*', 100, 2]]), [])
  assert(systemProbe('logic.min_period_ms', [['runrules.p', 20, 1], ['*', 10, 2]])
    .some(e => e.includes('runrules.p.timer') && e.includes('below logic.min_period_ms 20')))
  console.log('PASS system limits resolve revisions per record and combine applicable ceilings and floors')
  for (const [setting, capsule, parent] of [
    ['logic.effect_timeout_ms', 'errorcases.s.undo', 'errorcases.s'],
    ['logic.wait_timeout_ms', 'typeduse.leaf_script.wait', 'typeduse.leaf_script'],
    ['logic.call_timeout_ms', 'typeduse.caller_script.call', 'typeduse.caller_script'],
  ]) {
    for (const records of [
      [[capsule, 10, 1], [parent, 100, 2], ['*', 1000, 3]],
      [[parent, 10, 1], [capsule, 100, 2], ['*', 1000, 3]],
      [['*', 10, 1], [parent, 100, 2], [capsule, 1000, 3]],
    ]) assert(systemProbe(setting, records).some(e => e.includes(`capsule ${capsule} (`) && e.includes('timeout_ms 300000 exceeds system limit 10')))
  }
  assert.deepEqual(systemProbe('logic.effect_timeout_ms', [['errorcases.s.undo', 300000, 1], ['errorcases.s', 300000, 2], ['*', 300000, 3]]), [])
  assert.deepEqual(systemProbe('logic.effect_timeout_ms', [['errorcases.s.work', 10, 1]]), [])
  const implicitPorts = structuredClone(world.capsules.get('typeduse.caller_program.use'))
  delete implicitPorts.label; implicitPorts.revision++; implicitPorts.ports = [{ name: 'wrong', direction: 'out', value_type: { kind: 'bool' } }]
  const implicitPortSet = { ...read(join(ROOT, 'examples/valid/change-set-script.json')), put: [{ capsule: implicitPorts, replaces_revision: 1 }], text: {} }
  assert(checkChangeSet(world, implicitPortSet, 'implicit-ports').some(e => e.includes('use has no port "wrong"')))
  for (const file of ['use-cycle.json', 'run-use-depth.json']) {
    const fixture = read(join(ROOT, `examples/invalid/${file}`))
    if (fixture.put) delete fixture.put[0].capsule.logic
    else for (const c of fixture.capsules ?? []) if (['program', 'script'].includes(c.logic?.op?.name)) delete c.logic
    const probe = structuredClone(world), errors = []
    add(probe, fixture, errors, 'implicit-use'); errors.push(...checkWorld(probe))
    assert(errors.some(e => file === 'use-cycle.json' ? e.includes('uses itself') : e.includes('over logic.max_depth 1')))
  }
  for (const name of ['program-max-nodes', 'program-max-fan-in', 'program-max-fan-out', 'script-max-nodes', 'script-max-fan-in', 'script-max-fan-out', 'use-depth']) {
    const fixture = read(join(ROOT, `examples/invalid/run-${name}.json`))
    delete fixture.put[0].capsule.logic
    const setting = name === 'use-depth' ? 'logic.max_depth' : `logic.${name.slice(name.indexOf('-') + 1).replaceAll('-', '_')}`
    assert(checkChangeSet(world, fixture, 'without-logic').some(e => e.includes(`over ${setting} 1`)))
  }
  // Change-set checks exercise rejected batches, revision conflicts and edits that remove deletion users.
  const rejected = read(join(ROOT, 'examples/invalid/change-set-bad-capsule.json'))
  const rejection = checkChangeSet(world, rejected, 'batch')
  const implicitHelper = structuredClone(world.capsules.get('errorcases.helper'))
  delete implicitHelper.label; delete implicitHelper.logic; implicitHelper.revision++
  assert.deepEqual(structure(implicitHelper, 'implicit-helper'), [])
  const helperSet = { ...read(join(ROOT, 'examples/valid/change-set-script.json')), put: [{ capsule: implicitHelper, replaces_revision: 1 }], text: {} }
  assert.deepEqual(checkChangeSet(world, helperSet, 'implicit-helper'), [])
  const helperEffect = structuredClone(world.capsules.get('errorcases.helper.end'))
  delete helperEffect.label; helperEffect.revision++
  helperEffect.logic.op = { name: 'effect', action: 'open_capsule', moves_money: false, needs_approval: false }
  helperEffect.bindings = [{ port: 'capsule', source: { kind: 'context', ref: 'layout.previous' } }]
  const withEffect = { ...helperSet, put: [...helperSet.put, { capsule: helperEffect, replaces_revision: 1 }] }
  assert(checkChangeSet(world, withEffect, 'implicit-helper-effect').some(e => e.includes('capsule errorcases.helper (') && e.includes('over its max_effects of 0')))
  const explicitHelper = { ...implicitHelper, logic: { op: { name: 'script', max_effects: 1 } } }
  const explicitSet = { ...withEffect, put: [{ capsule: explicitHelper, replaces_revision: 1 }, withEffect.put[1]] }
  assert(checkChangeSet(world, explicitSet, 'explicit-helper-effect').some(e => e.includes('capsule errorcases.uncaught (') && e.includes('over its max_effects of 0')))
  assert(rejection.some(e => e.includes('put[1].capsule')))
  assert.deepEqual(checkChangeSet(world, { ...rejected, check_only: true }, 'batch'), rejection)
  const mixed = structuredClone(rejected)
  mixed.put[0].capsule.type.id = 'missing_type'
  delete mixed.put[1].capsule.revision
  const mixedErrors = checkChangeSet(world, mixed, 'mixed')
  assert(mixedErrors.some(e => e.includes('put[0].capsule') && e.includes('missing_type')))
  assert(mixedErrors.some(e => e.includes('put[1].capsule') && e.includes('revision')))
  const wrongDocument = structuredClone(rejected)
  wrongDocument.put[0].capsule = read(join(ROOT, 'catalogue/text.en-GB.json'))
  assert(checkChangeSet(world, wrongDocument, 'wrong-document').some(e => e.includes('put[0].capsule')))
  const badExisting = structuredClone(world.capsules.get('rooms.main')); delete badExisting.label
  badExisting.type.id = 'missing_type'
  assert(checkChangeSet(world, { ...rejected, put: [{ capsule: badExisting, replaces_revision: badExisting.revision }] }, 'bad-type').some(e => e.includes('type missing_type does not exist')))
  const seed = structuredClone(world), creation = read(join(ROOT, 'examples/valid/change-set-script.json'))
  const wired = structuredClone(creation)
  for (const [suffix, operation] of [['source', { name: 'const', value_type: { kind: 'bool' }, value: true }], ['cache', { name: 'cache', max_age_ms: 1000 }]]) {
    const c = structuredClone(creation.put[1].capsule)
    c.id = `batch.script.${suffix}`; c.type.id = 'rule'; c.logic.op = operation
    c.text.title_key = `capsule.${c.id}.title`; wired.text['en-GB'][c.text.title_key] = suffix
    if (suffix === 'cache') c.ports = [{ name: 'out', direction: 'out', value_type: { kind: 'bool' } }]
    wired.put.push({ capsule: c, replaces_revision: null })
  }
  wired.put[0].capsule.wires = [{ from: { capsule: 'batch.script.source', port: 'out' }, to: { capsule: 'batch.script.cache', port: 'value' } }]
  assert.deepEqual(checkChangeSet(world, wired, 'new-wire-targets'), [])
  for (const p of creation.put) add(seed, p.capsule, [], 'seed')
  for (const [locale, entries] of Object.entries(creation.text)) addText(seed, locale, entries, [], 'seed')
  assert.deepEqual(meaning(seed), [])
  const deletion = { ...creation, put: [], text: {}, delete: creation.put.map(p => ({ id: p.capsule.id, revision: p.capsule.revision })) }
  assert.deepEqual(checkChangeSet(seed, deletion, 'delete-both'), [])
  const updated = structuredClone(creation.put[1].capsule)
  updated.type.id = 'control'; updated.revision = 2; delete updated.home; delete updated.logic
  assert.deepEqual(checkChangeSet(seed, { ...deletion, delete: [deletion.delete[0]], put: [{ capsule: updated, replaces_revision: 1 }] }, 'edit-user'), [])
  for (const revision of [1, 3]) {
    const put = { capsule: { ...updated, revision }, replaces_revision: 1 }
    assert(checkChangeSet(seed, { ...creation, put: [put] }, 'revision-step').some(e => e.includes(`stored revision 1, given revision ${revision}; expected 2`)))
  }
  assert(checkChangeSet(seed, { ...deletion, delete: [{ ...deletion.delete[0], revision: 9 }] }, 'stale-delete').some(e => e.includes('deletes revision 9, current revision 1')))
  assert(checkChangeSet(world, { ...creation, base_world_revision: world.revision + 1 }, 'stale-world').some(e => e.includes('base_world_revision')))
  assert.deepEqual(checkChangeSet({ ...world, revision: 412 }, { ...creation, base_world_revision: 412 }, 'current-world'), [])
  // A person or locale outside its scope doesn't make a stored value another one (crates/capsule-compiler/tests/
  // setting_addresses.rs checks capc alike): it can't skip the stored revision, dodge a reset or repeat an address.
  const settings = (set, reset) => ({ ...creation, put: [], text: {}, set, reset })
  const limit = { schema: 'capsuleer/setting-value@1', capsule: '*', setting: 'logic.max_nodes', scope: 'system', value: 801,
    revision: 1, changed_ms: 0, changed_by: 'probe' }
  const newPerson = checkChangeSet(world, settings([{ value: { ...limit, person: 'review' }, replaces_revision: null }], []), 'irrelevant-person')
  assert(newPerson.length === 1 && newPerson[0].includes('replaces revision null, current revision 1'), newPerson.join('; '))
  assert.deepEqual(checkChangeSet(world, settings([], [{ capsule: '*', setting: 'logic.max_nodes', scope: 'system', person: 'review',
    revision: 1 }]), 'irrelevant-reset'), [])
  const twice = checkChangeSet(world, settings([{ value: { ...limit, revision: 2 }, replaces_revision: 1 },
    { value: { ...limit, locale: 'en-GB', revision: 2 }, replaces_revision: 1 }], []), 'irrelevant-locale')
  assert(twice.length === 1 && twice[0].includes('set[1]: setting value */logic.max_nodes occurs more than once in set/reset'), twice.join('; '))
  assert.deepEqual(world, before, 'refused and successful checks must leave capsules, text and revisions unchanged')
  console.log('PASS change-set atomic checks, stale revisions, dry runs, deletion users and scope-aware setting addresses')
  console.log(`PASS schemas (${schemas.size}), catalogue (${world.settings.size} settings), core (${world.renderers.size} renderers, ${world.types.size} types, ${world.ops.size} ops, ${world.events.size} events, ${world.effects.size} effect actions), units (${world.units.size}), ${VALID.length} valid examples together`)
  const expect = read(join(ROOT, 'examples/invalid/expect.json'))
  const invalid = jsonFiles(join(ROOT, 'examples/invalid')).filter(f => basename(f) !== 'expect.json')
  for (const f of invalid) {
    const w = newWorld(worldRevision), e = []
    load([...BASE, ...VALID, f], w, e)
    const before = structuredClone(w)
    e.push(...checkWorld(w))
    assert.deepEqual(w, before, 'a refused example must not change the world')
    const want = expect[basename(f)]
    const hit = want && e.some(x => x.includes(want))
    if (!want) { console.log(`FAIL ${basename(f)}: no expected reason in expect.json`); failed = true }
    else if (!hit) { console.log(`FAIL ${basename(f)}: expected a refusal containing "${want}", got ${e.length ? e.join(' | ') : 'no refusal'}`); failed = true }
    else console.log(`PASS refused ${basename(f)}: ${e.find(x => x.includes(want))}`)
    if (failed) process.exit(1)
  }
  for (const k of Object.keys(expect)) if (!invalid.some(f => basename(f) === k)) { console.log(`FAIL expect.json names missing file ${k}`); failed = true }
  // Ticket 2507: renderer props examples against the catalogue's contracts or the synthetic table they name. Valid ones
  // pass; each refused one gives the reason pinned in examples/renderer-props/invalid/expect.json, as capc does.
  const PROPS = join(ROOT, 'examples/renderer-props')
  const contractFor = spec => (spec.table ? read(join(PROPS, spec.table)).renderers : rendererContracts())[spec.renderer]
  for (const f of jsonFiles(join(PROPS, 'valid'))) {
    const spec = read(f), e = []
    checkProps(world, spec.renderer, contractFor(spec), spec.props, '', e)
    if (e.length) { console.log(`FAIL renderer props ${basename(f)}: ${e.join(' | ')}`); failed = true }
  }
  const propsExpect = read(join(PROPS, 'invalid/expect.json'))
  const propsInvalid = jsonFiles(join(PROPS, 'invalid')).filter(f => basename(f) !== 'expect.json')
  for (const f of propsInvalid) {
    const spec = read(f), e = [], want = propsExpect[basename(f)]
    checkProps(world, spec.renderer, contractFor(spec), spec.props, '', e)
    if (!want) { console.log(`FAIL renderer props ${basename(f)}: no expected reason in expect.json`); failed = true }
    else if (!e.some(x => x.includes(want))) { console.log(`FAIL renderer props ${basename(f)}: expected a refusal containing "${want}", got ${e.length ? e.join(' | ') : 'no refusal'}`); failed = true }
    else console.log(`PASS refused renderer props ${basename(f)}: ${e.find(x => x.includes(want))}`)
  }
  for (const k of Object.keys(propsExpect)) if (!propsInvalid.some(f => basename(f) === k)) { console.log(`FAIL renderer props expect.json names missing file ${k}`); failed = true }
}
process.exit(failed ? 1 : 0)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) run()
