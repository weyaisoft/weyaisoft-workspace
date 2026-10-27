// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
// Reference execution belongs in this test, never in the Rust checker.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { resolve, relative, join, basename, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const [binary, schemaDirectory] = process.argv.slice(2)
assert(binary && schemaDirectory, 'usage: differential.mjs CAPC SCHEMA_DIRECTORY')
const root = resolve(schemaDirectory)
const { BASE, VALID, parseJson, structure, newWorld, load } = await import(pathToFileURL(join(root, 'validate.mjs')))
const schemaCommit = '5c6a19a3135c39a12a9f6a8bf3d043cbaaaad1da'
const schemas = readdirSync(join(root, 'schemas')).filter(f => f.endsWith('.json')).sort().map(f => join(root, 'schemas', f))
const invalid = readdirSync(join(root, 'examples/invalid')).filter(f => f.endsWith('.json') && f !== 'expect.json').sort().map(f => join(root, 'examples/invalid', f))
const digest = createHash('sha256')
for (const path of [join(root, 'validate.mjs'), ...schemas, ...BASE, ...VALID, ...invalid]) digest.update(readFileSync(path))
console.log(`Schema baseline commit: ${schemaCommit}; source SHA-256: ${digest.digest('hex')}`)

// Structural rules have no world dependencies. Cache their reference verdicts, without calling add/meaning.
const cache = new Map()
function document(path) {
  if (cache.has(path)) return cache.get(path)
  let doc
  try { doc = parseJson(readFileSync(path, 'utf8')) }
  catch (error) { return { parse: [`${error.code}: ${error.message}`], schema: [] } }
  let errors
  if (doc?.schema === 'capsuleer/schema-index@1') {
    errors = []
    load([path], newWorld(), errors) // The index has its own checker, reached through the exported loader.
  } else errors = structure(doc, path)
  const result = { parse: [], schema: errors }
  cache.set(path, result)
  return result
}
function reference(files) {
  const documents = [...schemas, ...files].map(document)
  // Schema documents are loaded/audited by the reference module at import; do not validate them as world documents.
  const parse = documents.every(d => d.parse.length === 0)
  return { parse, schema: parse ? files.every(path => document(path).schema.length === 0) : null }
}
function native(args) {
  const result = spawnSync(binary, ['check', '--schemas', root, ...args], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.ifError(result.error)
  assert.equal(result.signal, null, `capc terminated: ${result.signal}`)
  assert([0, 1].includes(result.status), `capc failed to run: ${result.stderr}`)
  assert.equal(result.status, 1, 'capc must not accept worlds while semantic phases are unported')
  const errors = result.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert(errors.length > 0, 'capc refusal must include a diagnostic')
  for (const error of errors) for (const field of ['phase', 'code', 'capsule', 'path', 'message']) {
    assert.equal(typeof error[field], 'string', `missing diagnostic ${field}`)
  }
  for (const error of errors) {
    assert.match(error.code, /^[A-Z][A-Z0-9_]+$/, 'diagnostic codes are stable identifiers')
    assert(error.path && error.message, 'a refusal identifies its field and reason')
  }
  const phase = errors[0].phase
  assert(errors.every(e => e.phase === phase), 'a refusing phase must stop all later phases')
  assert(['parse', 'schema', 'resolve'].includes(phase), `unexpected phase ${phase}`)
  if (phase === 'resolve') assert(errors.every(e => e.code === 'C_PHASE_UNIMPLEMENTED'))
  return { parse: phase !== 'parse', schema: phase === 'parse' ? null : phase !== 'schema', errors }
}
let checked = 0
const agreements = { corpus: { parse: 0, schema: 0 }, probes: { parse: 0, schema: 0 } }
function compare(label, expected, actual) {
  checked++
  for (const phase of ['parse', 'schema']) {
    assert.equal(actual[phase], expected[phase],
      `${label}: ${phase} disagreement after ${checked} cases (stopping at first failure)\n` +
      `validate.mjs: ${JSON.stringify(expected)}\ncapc: ${JSON.stringify(actual)}`)
    if (expected[phase] !== null) {
      agreements[label.startsWith('valid/') || label.startsWith('invalid/') ? 'corpus' : 'probes'][phase]++
    }
  }
  if (checked % 25 === 0) console.log(`Checked ${checked} cases; parse/schema disagreements: 0`)
}

const temporary = mkdtempSync(join(tmpdir(), 'capsule-compiler-phases-'))
try {
  const files = [...BASE, ...VALID]
  const nested = (levels, mixed = false) => {
    let value = '0'
    for (let i = 0; i < levels - 1; i++) value = mixed && i % 2 ? `{"item":${value}}` : `[${value}]`
    return `{"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"shared","value":${value},"revision":1,"changed_ms":0,"changed_by":"probe"}`
  }
  for (const [name, content, code] of [
    ['depth-64', nested(64), null],
    ['depth-65', nested(65), 'P_JSON_DEPTH'],
    ['depth-mixed-64', nested(64, true), null],
    ['depth-mixed-65', nested(65, true), 'P_JSON_DEPTH'],
    ['review-depth-131', nested(131), 'P_JSON_DEPTH'],
    ...[
      ['paired-surrogate', '\\ud800\\udc00', null],
      ['paired-surrogate-upper', '\\uDBFF\\uDFFF', null],
      ['high-surrogate', '\\ud800', 'P_JSON_SURROGATE'],
      ['low-surrogate', '\\udfff', 'P_JSON_SURROGATE'],
      ['reversed-surrogates', '\\udc00\\ud800', 'P_JSON_SURROGATE'],
      ['interrupted-pair', '\\ud800x\\udc00', 'P_JSON_SURROGATE'],
      ['two-high-surrogates', '\\ud800\\ud800', 'P_JSON_SURROGATE'],
      ['escaped-backslash', '\\\\ud800', null],
      ['quoted-brackets', '\\"' + '['.repeat(70) + '\\"', null],
      ['unicode-text', '𐀀', null],
    ].map(([name, value, code]) => [name, `{"schema":"capsuleer/text@1","locale":"en-GB","entries":{"probe":"${value}"}}`, code]),
    ['surrogate-key', nested(1).replace('"value":0', '"value":{"\\ud800":"value"}'), 'P_JSON_SURROGATE'],
  ]) {
    // These are valid JSON and schema shapes before applying the lead's additional parse contract.
    assert.deepEqual(structure(JSON.parse(content), name), [])
    if (code) assert.throws(() => parseJson(content), error => error.code === code)
    else assert.deepEqual(parseJson(content), JSON.parse(content))
    const path = join(temporary, `${name}.json`)
    writeFileSync(path, content)
    const result = native([path])
    compare(name, reference([...files, path]), result)
    if (code) assert.deepEqual(result.errors.map(e => e.code), [code])
    else assert.equal(result.schema, true)
  }
  console.log('PASS shared parse limits, exact depth boundaries, mixed containers and surrogate escapes')
  for (const [name, content] of [
    ['closed-document-tags', '{"schema":"capsuleer/value-types@1"}'],
    ['malformed-json', '{'],
    ['trailing-json', '{} true'],
    ['null-document', 'null'],
  ]) {
    const path = join(temporary, `${name}.json`)
    writeFileSync(path, content)
    compare(name, reference([...files, path]), native([path]))
  }
  const malformed = join(temporary, 'malformed-json.json'), trailing = join(temporary, 'trailing-json.json')
  const parseBatch = native([malformed, trailing])
  compare('parse-batch', reference([...files, malformed, trailing]), parseBatch)
  assert.equal(parseBatch.errors.length, 2, 'all malformed entries are reported before leaving parse')

  const seed = files.map(path => JSON.parse(readFileSync(path, 'utf8'))).flatMap(d => d.schema === 'capsuleer/capsule@1' ? [d] : d.capsules ?? [])[0]
  assert(seed, 'a capsule fixture is required for entry diagnostics')
  const members = ['first', 'second', 'sound'].map(name => ({ ...structuredClone(seed), id: `phaseprobe.${name}` }))
  delete members[0].revision
  delete members[1].origin
  members[2].type.id = 'phaseprobe.unresolved' // Resolving this name belongs to the next, unported phase.
  const batchPath = join(temporary, 'schema-batch.json')
  writeFileSync(batchPath, JSON.stringify({ schema: 'capsuleer/package@1', name: 'phaseprobe', version: '1.0.0',
    publisher: 'capsuleer', requires: { schema_versions: {}, renderers: [] }, capsules: members }))
  const schemaBatch = native([batchPath])
  compare('schema-batch', reference([...files, batchPath]), schemaBatch)
  assert(schemaBatch.errors.some(e => e.capsule === 'phaseprobe.first' && e.path.includes('capsules[0]')))
  assert(schemaBatch.errors.some(e => e.capsule === 'phaseprobe.second' && e.path.includes('capsules[1]')))
  assert(!schemaBatch.errors.some(e => e.capsule === 'phaseprobe.sound'), 'sound entries do not invent semantic refusals')
  assert.deepEqual(native([batchPath]).errors, schemaBatch.errors, 'diagnostics are deterministic')

  for (const args of [['--schemas'], ['--corpus-entry'], ['--world-revision'], ['--world-revision', '-1'], ['--world-revision', '+1'], ['--world-revision', '9007199254740992']]) {
    const result = spawnSync(binary, ['check', ...args], { encoding: 'utf8', windowsHide: true })
    assert.ifError(result.error)
    assert.equal(result.status, 2, `usage error: ${args.join(' ')}`)
  }
  console.log('PASS phase cutoffs, complete entry diagnostics, stable codes and CLI argument refusals')

  // No world is accepted: even a baseline whose ported phases agree must refuse at resolve.
  const baseline = native([])
  compare('baseline', reference(files), baseline)
  assert(baseline.errors.every(e => e.code === 'C_PHASE_UNIMPLEMENTED'))
  compare('corpus-entry-cli', reference(files), native(['--corpus-entry', VALID[0]]))

  // Parse and structure have no cross-document dependencies. Batch the corpus through the real command,
  // attributing diagnostics to each input. Relative arguments also keep Windows command lines short.
  const matches = (error, path) => error.path === path || error.path.startsWith(path + '.') || error.path.startsWith(path + '[')
  const paths = invalid.map(path => relative(root, path))
  const parsed = native(paths)
  const syntaxErrors = parsed.errors.filter(e => e.phase === 'parse')
  const sound = paths.filter(path => !syntaxErrors.some(e => matches(e, path)))
  const shaped = parsed.parse ? parsed : native(sound)
  const schemaErrors = shaped.errors.filter(e => e.phase === 'schema')
  for (const error of [...syntaxErrors, ...schemaErrors]) assert(paths.some(path => matches(error, path)), 'corpus diagnostics belong to a supplied entry')
  for (const file of VALID) {
    compare(`valid/${basename(file)}`, reference([file]), baseline)
  }
  for (const [i, path] of invalid.entries()) {
    const parse = !syntaxErrors.some(e => matches(e, paths[i]))
    const schema = parse ? !schemaErrors.some(e => matches(e, paths[i])) : null
    compare(`invalid/${basename(path)}`, reference([path]), { parse, schema,
      errors: [...syntaxErrors, ...schemaErrors].filter(e => matches(e, paths[i])) })
  }
} finally {
  assert(resolve(temporary).startsWith(resolve(tmpdir()) + sep), 'cleanup stays inside the temporary directory')
  rmSync(temporary, { recursive: true, force: true })
}
console.log(`PASS corpus parse: ${agreements.corpus.parse} agreements; schema: ${agreements.corpus.schema} agreements; disagreements: 0`)
console.log(`PASS supplemental parse: ${agreements.probes.parse} agreements; schema: ${agreements.probes.schema} agreements; disagreements: 0`)
console.log(`PASS ${VALID.length} valid and ${invalid.length} refused corpus entries; semantic phases remain unported`)
