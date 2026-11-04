// trace: BRN-0025 REQ-0024 ARC-0009 IMP-0007 BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0038 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 TST-0007 BRN-0022 BRN-0024 BRN-0028
// trace: ARC-0014 IMP-0010 REQ-0022
// trace: IMP-0008 REQ-0025 REQ-0026 TST-0008 BRN-0023 BRN-0039
// trace: REQ-0040
// trace: IMP-0015 IMP-0022 REQ-0027 REQ-0029 REQ-0037 REQ-0038 REQ-0039 REQ-0041 REQ-0051 TST-0013
// Reference execution belongs in this test, never in the Rust checker.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs'
import { tmpdir, availableParallelism } from 'node:os'
import { createHash } from 'node:crypto'
import { resolve, relative, join, basename, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

const [binaryInput, schemaDirectory] = process.argv.slice(2)
const probesOnly = process.argv[4] === '--probes-only'
assert(binaryInput && schemaDirectory, 'usage: differential.mjs CAPC SCHEMA_DIRECTORY [--probes-only]')
const binary = resolve(binaryInput)
const root = resolve(schemaDirectory)
const { BASE, VALID, parseJson, structure, newWorld, load, meaning, checkChangeSet, accessOf } = await import(pathToFileURL(join(root, 'validate.mjs')))
const schemaCommit = 'ce3189f87c9cb3f029cb53a91f7aa4bba234b917'
const schemas = readdirSync(join(root, 'schemas')).filter(f => f.endsWith('.json')).sort().map(f => join(root, 'schemas', f))
const invalid = readdirSync(join(root, 'examples/invalid')).filter(f => f.endsWith('.json') && f !== 'expect.json').sort().map(f => join(root, 'examples/invalid', f))
const expectations = JSON.parse(readFileSync(join(root, 'examples/invalid/expect.json'), 'utf8'))
const digest = createHash('sha256')
for (const path of [join(root, 'validate.mjs'), join(root, 'tzdata/zones.json'), ...schemas, ...BASE, ...VALID, ...invalid]) digest.update(readFileSync(path))
console.log(`Schema baseline commit: ${schemaCommit}; source SHA-256: ${digest.digest('hex')}`)

// Expose the private dictionary in a throwaway copy by appending an export, without
// parsing source text or modifying the reference file. This also catches aliases
// that have no matching document tag in an installed schema or corpus example.
const dispatchRoot = mkdtempSync(join(tmpdir(), 'capsule-compiler-dispatch-'))
let referenceTypes
try {
  cpSync(join(root, 'schemas'), join(dispatchRoot, 'schemas'), { recursive: true })
  cpSync(join(root, 'tzdata'), join(dispatchRoot, 'tzdata'), { recursive: true })
  const module = join(dispatchRoot, 'validate.mjs')
  writeFileSync(module, readFileSync(join(root, 'validate.mjs'), 'utf8') + '\nexport const __capcDocumentTypes = Object.keys(BY_SCHEMA)\n')
  referenceTypes = (await import(pathToFileURL(module))).__capcDocumentTypes.sort()
} finally {
  assert(resolve(dispatchRoot).startsWith(resolve(tmpdir()) + sep))
  rmSync(dispatchRoot, { recursive: true, force: true })
}
const dispatch = spawnSync(binary, ['document-types'], { encoding: 'utf8', windowsHide: true })
assert.ifError(dispatch.error)
assert.equal(dispatch.status, 0, dispatch.stderr)
const nativeTypes = JSON.parse(dispatch.stdout)
assert.equal(nativeTypes.length, new Set(nativeTypes).size)
const candidateTags = new Set([...nativeTypes, ...schemas.map(path => JSON.parse(readFileSync(path, 'utf8')).properties?.schema?.const).filter(Boolean)])
const checkDocumentTypes = types => assert.deepEqual([...types].sort(), referenceTypes, 'compiler document types equal validate.mjs BY_SCHEMA in both directions')
checkDocumentTypes(nativeTypes)
for (const schema of candidateTags) assert.equal(!structure({ schema }, 'document-type').includes(`document-type: unknown "schema" ${JSON.stringify(schema)}`), referenceTypes.includes(schema), `reference dispatch for ${schema}`)
assert(referenceTypes.includes('capsuleer/trace@1'))
assert.throws(() => checkDocumentTypes(nativeTypes.filter(tag => tag !== 'capsuleer/trace@1')))
assert.throws(() => checkDocumentTypes([...nativeTypes, 'capsuleer/foreign@1']))
console.log(`PASS document dispatch parity: ${nativeTypes.length} types; missing and extra type controls`)
if (process.argv[4] === '--document-types-only') process.exit(0)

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
  const result = { parse: [], schema: errors, tag: doc?.schema }
  cache.set(path, result)
  return result
}
// The reference has one semantic pass. Project its real diagnostics onto ARC-0009's
// resolve boundary; do not use fixture names, expect.json, or the native result.
// Units, port/type compatibility, access, execution graphs and text stay deferred.
function isResolve(error, world) {
  const separator = error.indexOf(': ')
  const label = error.slice(0, separator), message = error.slice(separator + 2)
  if (label.startsWith('value ') && /^unknown (?:setting|capsule)$/.test(message)) return true
  if ([
    /(?:setting|unit|type|capsule|event|effect action) \S+ (?:defined|is declared) twice/,
    /(?:error code|trigger kind) \S+ is declared twice|op \S+ has two signatures/,
    /missing run error code|missing trigger kind|op \S+ has no signature|gesture\.press is missing/,
    /depends on unknown setting|replaced by unknown setting|policy names unknown (?:setting|group)|default for unknown setting|value for unknown setting/,
    /renderer ".*" is not shipped|needs renderer ".*", which this app does not ship|host \S+ accepts unknown type/,
    /(?:type|family|home capsule) \S+ does not exist|type \S+ is version|\S+ has no host "/,
    /an app is the root|host \S+ does not accept type|home chain loops back/,
    /a family member's id must start with/,
    /binding reads unknown setting|binding reads .*which is not a variable/,
    /unknown op |unknown trigger kind|trigger names unknown event|trigger button .* does not exist/,
    /(?:wait|debounce|throttle|emit) names unknown event|effect names unknown action|secret names unknown effect action|fail names unknown error code|catch names unknown error code/,
    /recording event \S+ is uncatalogued/,
    /use names unknown component|use names .*which is not a program or script|use pins .*revision/,
    /(?:map|filter|reduce|group) requires a program component|(?:map|filter|reduce|group) pins a future component revision/,
    /set names .*which is not a variable|change trigger names unknown variable/,
    /(?:state_get|state_set|change trigger) names undeclared state field|change trigger requires catalogued event/,
    /machine transition names unknown event/,
    /^behaviour\.(?:show_machine|pop_out_machine) names /,
    /log names unknown level|trace log names unknown level/,
    /target must name a program or script|target revision must match an available snapshot|trace world_revision is newer than the loaded snapshot/,
    /a change set stores a trace only at the revision it produces/,
    /test names unknown expected error code|unknown error code /,
    /trace access names unknown capsule/,
    /wire names unknown capsule|its (?:menu|keymap) capsule .* does not exist/,
    /(?:setting|type|capsule) "[^"]+" does not exist|menu offers unknown setting|binds unknown setting/,
    /menu capsule .* does not exist|capsule \S+ does not exist/,
    /renames to unknown setting|retypes to unknown type/,
    /expected world revision .*current revision|capsule \S+ (?:occurs more than once in put\/delete|replaces revision .*current revision|deletes revision .*current revision|has stored revision .*expected|is still used by)/,
    /setting value \S+ (?:occurs more than once in set\/reset|replaces revision .*current revision|has revision .*expected|has no stored value to reset|resets revision .*current revision)/,
    /type \S+ (?:occurs more than once in types|is a core type; |belongs to package |replaces version .*held version|has version .*expected)|capsule \S+ still pins type /,
    // Ticket 2625: the setting catalogue's next version in a change set's catalogues.
    /^setting catalogue (?:replaces version .*held version|has version .*expected)|^catalogue core changes only with a release|^there is no new setting catalogue|^the setting catalogue occurs more than once in catalogues/,
    /^setting \S+ (?:already exists$|is since \S+, not the new version |doesn't exist$|changes its (?:group|since) from |drops scope \S+, which a stored value uses$)/,
    /^the migration must move the setting catalogue |^the world already holds the setting catalogue's migration |^the setting catalogue's step from \S+ to \S+ needs a migration/,
    // Ticket 2665: a change set's schemas adopt an installed schema's next version.
    /^schema \S+ (?:occurs more than once in schemas$|already has held version |replaces version \S+, held version )|^urn:capsuleer:\S+ isn't an installed schema$|^adopts (?:schema \S+, but replaces schema |version \S+ after )|^stored document \S+ fails /,
    /state \S+(?:: (?:unknown capsule|undeclared state field|only person-lifetime state can be stored)| occurs more than once in state\/state_reset)/,
    /a (?:personal|locale) reset needs its |unchecked: the put of capsule \S+ was refused/,
  ].some(pattern => pattern.exec(message)?.index === 0)) return true
  // These compound reference diagnostics also cover later-phase constraints.
  // Select the missing identity case only; an existing target's ports/flow are deferred.
  const missing = /^(?:flow starts at|flow leads to|finally entry|machine (?:entry|exit) action) ([^\s,]+)/.exec(message)
    ?? /^compensation (\S+) must be an effect step/.exec(message)
  if (missing && !world.capsules.has(missing[1])) return true
  if (/^timer_(?:start|cancel) requires a timer owned by the same script/.test(message)) {
    const id = /capsule (\S+) \(/.exec(error)?.[1], c = world.capsules.get(id)
    return c && !world.capsules.has(c.logic?.op?.timer)
  }
  if (/^machine guard must read an owned boolean output port/.test(message)) {
    const c = world.capsules.get(/capsule (\S+) \(/.exec(error)?.[1])
    return Boolean(c?.machine?.transitions.some(t => t.guard && !world.capsules.has(t.guard.capsule)))
  }
  if (/^fixed binding must name|^fixed trigger must belong|^expected exit must belong|^stub must name/.test(message)) {
    const test = world.capsules.get(/^test (\S+) \(/.exec(label)?.[1])?.test
    const entries = message.startsWith('fixed binding') ? test?.bindings : message.startsWith('fixed trigger') ? test?.triggers
      : message.startsWith('expected exit') ? test?.expect.exits : test?.effects.responses
    return Boolean(entries?.some(e => !world.capsules.has(e.capsule)))
  }
  if (/^trace step must belong|^trace step op differs/.test(message)) {
    const run = /^trace (\S+) \(/.exec(label)?.[1]
    const trace = [...world.traces.map(t => t.doc), ...[...world.capsules.values()].map(c => c.trace)].find(t => t?.run_id === run)
    return Boolean(trace?.steps.some(step => message.startsWith('trace step must belong') ? !world.capsules.has(step.capsule) : !world.ops.has(step.op)))
  }
  return false
}
const baselineFiles = [...BASE, ...VALID]
// Type rules are projected from the reference diagnostics, independently of Rust.
// Access, wire compatibility, execution graphs and text remain later phases.
function isTypes(error, world) {
  // trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0033 ARC-0015 IMP-0019 TST-0017
  const separator = error.indexOf(': '), label = error.slice(0, separator), message = error.slice(separator + 2)
  if (/^T_CONTRAST:|^T_TOKEN: theme |^T_STATUS_PORT:/.test(message)) return true
  if (/^unit ".*" is not declared|uses undeclared type variable/.test(message)) return true
  if (/^setting /.test(label) && / default| depends_on /.test(label)) return true
  if (/^type /.test(label) && / default /.test(label)) return true
  // Ticket 2536: a type with no renderer has no forms or hosts; one with a renderer has forms.
  if (/^a type with (?:no renderer has no forms or hosts|a renderer needs its forms)$/.test(message)) return true
  if (/^value /.test(label) && !/^(unknown |setting allows |a personal |a locale |only an override |setting is )/.test(message)) return true
  if (/\.state\[\d+\]\.value(?:\.|\[|$)/.test(label)) return true
  if (/^test /.test(label) && (/\) (inputs|expected outputs|trigger |stub |binding |recording event \S+ payload)/.test(label) || /^signal .* takes|^signal marker requires|^fixed signal binding requires|^undeclared (in|out) port|^missing fixed input|^recording event payload:/.test(message))) return true
  if (/^trace /.test(label) && (/\) [a-z][a-z0-9_.-]+\.[a-z][a-z0-9_-]*/.test(label) || /^trace names undeclared|^trace value source has unknown or mismatched type|^trace records \S+ with provenance that no longer resolves, at a step a secret can reach/.test(message))) return true
  if (/^capsule /.test(label)) {
    if (/\) (const|variable)(\.|\[|$)|\) state_fields\.\S+ default|\) range\[|\) timeout_ms$| effective op/.test(label)) return true
    const rest = label.slice(label.indexOf(')') + 2)
    if ([...world.settings.keys()].some(k => rest === k || rest.startsWith(k + '.') || rest.startsWith(k + '['))) return true
    // Ticket 2536: a named layout's entries, its field and home, and its entries' values.
    if (/^layout entry \d+(?: names unknown | repeats |: \S+ is not a placement or layout setting$)|^only a layout capsule declares a layout$|^layout capsule requires a layout$|^a capsule whose type has no renderer has no home$/.test(message)) return true
    if (/\) layout\.entries\[\d+\]\.value(?:\.|\[|$)/.test(label)) return true
    // Ticket 2507: content.props against the renderer's contract - a prop it doesn't name or lacks, or a prop's value.
    if (/^\S+: (?:unknown prop |missing required prop )/.test(message)) return true
    if ([...world.renderers.keys()].some(r => rest.startsWith(r + '.'))) return true
  }
  if (/^(record_get names unknown field|record_make field ports|union_(make|read) names unknown case|interval_math requires numeric|sort requires ordered|branch ranges require interval-compatible)/.test(message)) return true
  if (/ component interface must be .*matching types and units$/.test(message)) return true
  if (/^convert to .*units convert only within one dimension/.test(message)) return true
  if (/^port names repeat$|^binding for unknown port|^port .* but variable |^port \S+ takes a secret; /.test(message)) return true
  if (/^type .* runs .*not /.test(message)) return true
  if (/^renderer .*cannot draw form/.test(message)) return true
  if ([...world.ops.keys()].some(name => message.startsWith(name + "'s ") || message.startsWith(name + ' has no port ') || message.startsWith(name + ' needs its ') || message.startsWith(name + ' cannot resolve type of port '))) return true
  return false
}
// Static graph/run rules only. Test execution expectations, UI policy, confidentiality and traces remain deferred.
function isLogic(error, world) {
  const separator = error.indexOf(': '), label = error.slice(0, separator), message = error.slice(separator + 2)
  if (/^trace |^test /.test(label)) return false
  if (/ effective action op /.test(label)) return true
  return [
    /^wire |^input .*more than one writer|^wires make a loop|^required input /,
    /^\S+ has no port |^\S+\.\S+ is an .* port, wired as |^the verdict must be/,
    /^only a (?:program|script|state_machine)|^only a program, script|^state_machine requires|^machine /,
    /^flow (?:starts|leads)|^finally entry |^a finally exit |^finally path |^catch exits |^codes are only|^exit .*leads to more than one/,
    /^\S+ \([^)]*\) has no .* exit$|^a script needs a trigger|^the flow loops|^step .*can't be reached|^multi-way branch /,
    /^script directly re-triggers|^loop index |^timer_cancel .*must follow/,
    /^may run up to .*effects|^program may emit|^script must declare max_effects/,
    /^has .*nodes, over logic.max_nodes|^use depth |^.* fan (?:in|out) .*over logic.max_fan_/,
    /^uses itself, directly|^set by more than one script/,
    /^period .*below logic.min_period_ms|^timeout_ms |^missing timeout setting/,
    /^branch exits must|^branch cases must|^a port is bound twice|^binding reads .*a local variable/,
    /^a local variable lives|^(?:state_get|state_set) cannot access local|^timer_(?:start|cancel) requires|^timer_start must wire/,
    /^fail runs on |^a step capsule runs|^\S+ is a script step; only|^a \S+ step lives inside/,
    /^a (?:event|button|clock|change) trigger|^an (?:event|button) trigger|^variable change triggers|^change trigger cannot observe/,
    /^source and field are only|^every_ms is only|^ref is only/,
    /^effect .*moves money|^effect .*needs approval|^effect .*can move money|^compensation .*must be|^compensation chain is recursive/,
    /^moves money, so|^request handler always|^emit names .*which only|^emit cannot lower|^emit must declare/,
    /^use each and max_items|^type .*has logic switched off/,
    // Ticket 2564: a money-moving effect, or a use of a script that can move money, in a loop without batch_approval.
    /^money-moving effect \S+ runs in loop |^\S+ uses \S+, which can move money, in loop |^effect \S+ is undone by money-moving \S+, in loop /,
  ].some(pattern => pattern.test(message))
}
function isText(error) {
  const message = error.slice(error.indexOf(': ') + 2)
  return [
    /^text key .+ (?:has no \S+ text|defined twice for \S+)/,
    /^needs an intent:|^needs a description:/,
    /^its (?:intent|description) (?:is a placeholder|only repeats)/,
    /^log needs a resolving message_key|^fail needs a non-empty reason/,
  ].some(pattern => pattern.test(message))
}
function isFamily(error) {
  return /^type .+ does not make family members|^members of type .+ bind to /.test(error.slice(error.indexOf(': ') + 2))
}
function isCatalogue(error) {
  const message = error.slice(error.indexOf(': ') + 2)
  return [
    /^is since version|^isn't in the setting ledger|^is in the ledger but gone/,
    /^the chain has a gap:|^is at version .+ but has no migration|^a migration moves exactly one version/,
    /^(?:setting|unit|event|effect action|type|capsule) .+ must (?:be namespaced|start with|be owned by package)/,
    /^event .+ can't be raised by the renderer or engine|^type .+ uses renderer .+ without declaring it/,
  ].some(pattern => pattern.test(message))
}
function isPolicy(error) {
  const message = error.slice(error.indexOf(': ') + 2)
  return [
    /^a logic type must leave the logic group on/,
    /^setting .* is (?:locked|off) for type|^setting is (?:locked|off) for this capsule/,
    /^setting allows |^a personal value needs|^a locale value needs|^only an override has enabled/,
    /^menu links loop|^menu .* (?:offers|shows|writes|styles)|^menu .*nested deeper/,
    /^keymap .* changes .*which is off for type/,
    /^\S+ is an? \S+, not a (?:menu|keymap)/,
    /^type .* has no part |^.* is bound app-wide here and in /,
    /^trace access must include|^trace access must name everything|^trace access names .+which its target can't reach/,
  ].some(pattern => pattern.test(message))
}
function isAcceptance(error) {
  const message = error.slice(error.indexOf(': ') + 2)
  return [
    /^clock readings must not go backwards|^event time \S+ is before the start/,
    /^a stub completion time requires|^stub completion \S+ is before/,
    /^fixed binding (?:must name|is declared twice)|^missing fixed binding /,
    /^expected verdict requires|^fixed trigger (?:must belong|is declared twice)/,
    /^script test requires|^program test cannot|^test requires an output/,
    /^expected exit (?:must belong|of .+ differs from its effect stub)/,
    /^null exit requires|^unknown exit |^stub must name|^effect stub is declared twice|^missing effect stub /,
    /^trace step must belong|^trace step op differs|^trace log differs|^trace log step must record/,
    /^trace must redact (?:the outcome of .+, whose exits|.+, whose port) (?:have|has) since changed/,
  ].some(pattern => pattern.test(message))
}
// The program-counter label's verdicts, secret effect reachability, and older traces' secret records (today's are
// types', by their port-suffixed label).
function isConfidentiality(error) {
  const message = error.slice(error.indexOf(': ') + 2)
  return [
    /^secret \S+ reaches effect action /,
    /^trace must not record .+, reached through (?:a|its own) redacted outcome$/,
    /^trace redacts an outcome whole|^trace must redact a secret or derived (?:outcome|value)$/,
    /^trace (?:must not name the secret handle at|names .+ as the (?:secret|source) at|names revision .+ of secret|must name the secret handle recorded at|names a secret handle at)/,
  ].some(pattern => pattern.test(message))
}
// Phases in order. `accepted` is the whole verdict: validate.mjs reports nothing at all, capc refuses nothing.
const PHASES = ['parse', 'schema', 'resolve', 'types', 'logic', 'text', 'family', 'catalogue', 'policy', 'acceptance', 'confidentiality']
const SEMANTIC = PHASES.slice(2)
const empty = () => Object.fromEntries([...SEMANTIC, 'other'].map(phase => [phase, []]))
function project(errors, world) {
  const result = empty()
  for (const error of errors) {
    if (isResolve(error, world)) result.resolve.push(error)
    else if (isTypes(error, world)) result.types.push(error)
    else if (isLogic(error, world)) result.logic.push(error)
    else if (isText(error)) result.text.push(error)
    else if (isFamily(error)) result.family.push(error)
    else if (isCatalogue(error)) result.catalogue.push(error)
    else if (isPolicy(error)) result.policy.push(error)
    else if (isAcceptance(error)) result.acceptance.push(error)
    else if (isConfidentiality(error)) result.confidentiality.push(error)
    else result.other.push(error)
  }
  return result
}
let referenceBaseline
const referenceMeaning = new Map()
function referenceResolve(files, revision = 0) {
  if (!referenceBaseline) {
    const world = newWorld(), errors = []
    load(baselineFiles, world, errors)
    referenceBaseline = { world, errors }
  }
  const world = structuredClone(referenceBaseline.world), errors = [...referenceBaseline.errors]
  world.revision = revision
  const extra = files.slice(baselineFiles.length)
  if (extra.length) { world.changeSets = []; load(extra, world, errors) }
  // Queued change sets do not alter declarations until checkChangeSet builds its trial.
  // Reuse the real baseline diagnostics only in that case, keyed by world revision.
  const unchanged = extra.every(path => document(path).tag === 'capsuleer/change-set@1')
  if (unchanged && !referenceMeaning.has(revision)) referenceMeaning.set(revision, meaning(world))
  const semantic = unchanged ? referenceMeaning.get(revision) : meaning(world)
  const projected = project([...errors, ...semantic], world)
  for (const { doc, label } of world.changeSets) {
    const trial = structuredClone(world)
    for (const { capsule } of doc.put) trial.capsules.set(capsule.id, capsule)
    for (const { id } of doc.delete) trial.capsules.delete(id)
    const diagnostics = checkChangeSet(world, doc, label).map(e => e.startsWith(label + ': ') ? e.slice(label.length + 2) : e)
    const result = project(diagnostics, trial)
    for (const phase of [...SEMANTIC, 'other']) projected[phase].push(...result[phase])
  }
  return projected
}
function reference(files, revision = 0) {
  const documents = [...schemas, ...files].map(document)
  // Schema documents are loaded/audited by the reference module at import; do not validate them as world documents.
  const parse = documents.every(d => d.parse.length === 0)
  const schema = parse ? files.every(path => document(path).schema.length === 0) : null
  let errors = schema ? referenceResolve(files, revision) : empty(), semantic = schema
  // A change set is checked as one unit (checkChangeSet, ticket 373): when only change sets fail their shape, the
  // reasons beyond the shape errors (its sound puts') give the semantic verdicts. With none, as with a malformed
  // envelope, which checkChangeSet refuses outright, the semantic verdicts stay unreached.
  if (schema === false && files.every(path => !document(path).schema.length || document(path).tag === 'capsuleer/change-set@1')) {
    const unit = referenceResolve(files, revision)
    if (SEMANTIC.some(phase => unit[phase].length)) { errors = unit; semantic = true }
  }
  const resolved = semantic ? errors.resolve.length === 0 : null
  const typed = resolved ? errors.types.length === 0 : null
  const logic = typed ? errors.logic.length === 0 : null
  const text = logic ? errors.text.length === 0 : null
  const family = text ? errors.family.length === 0 : null
  const policy = family && errors.catalogue.length === 0 ? errors.policy.length === 0 : null
  const acceptance = policy ? errors.acceptance.length === 0 : null
  const confidentiality = acceptance ? errors.confidentiality.length === 0 : null
  return { parse, schema, resolve: resolved, types: typed, logic, text, family, catalogue: family ? errors.catalogue.length === 0 : null,
    policy, acceptance, confidentiality, accepted: Boolean(schema && confidentiality && errors.other.length === 0), errors }
}
let worker, responses
async function native(args, batchWorker = worker, batchResponses = responses) {
  if (!args.includes('--corpus-entry')) {
    const inputs = [...args], at = inputs.indexOf('--world-revision')
    const revision = at < 0 ? 0 : Number(inputs.splice(at, 2)[1])
    batchWorker.stdin.write(JSON.stringify([inputs, revision]) + '\n')
    const response = await batchResponses.next()
    assert(!response.done, 'batch worker must report every trial')
    const report = JSON.parse(response.value)
    return { ...verdict(report.refusals), skipped: report.skipped }
  }
  const result = spawnSync(binary, ['check', '--schemas', root, ...args], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.ifError(result.error)
  assert.equal(result.signal, null, `capc terminated: ${result.signal}`)
  assert([0, 1].includes(result.status), `capc failed to run: ${result.stderr}`)
  // An accepted world prints only its document count and exits 0; a refused one prints a diagnostic per line.
  if (result.status === 0) assert.match(result.stdout, /^PASS \d+ documents\n$/)
  const errors = result.status === 0 ? [] : result.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(result.status === 1, errors.length > 0, 'capc exits 1 exactly when it refuses')
  return verdict(errors)
}
function verdict(errors) {
  for (const error of errors) for (const field of ['phase', 'code', 'capsule', 'path', 'message']) {
    assert.equal(typeof error[field], 'string', `missing diagnostic ${field}`)
  }
  for (const error of errors) {
    assert.match(error.code, /^[A-Z][A-Z0-9_]+$/, 'diagnostic codes are stable identifiers')
    assert(error.path && error.message, 'a refusal identifies its field and reason')
  }
  // No refusal means every phase ran and passed: the world is accepted. Schema refusals may come with one semantic
  // phase's, when a change set's sound puts are still checked beside a put that fails its shape (ticket 373).
  const shape = errors.filter(e => e.phase === 'schema'), rest = errors.filter(e => e.phase !== 'schema')
  const phase = (rest.length ? rest : errors)[0]?.phase
  assert(rest.every(e => e.phase === phase), 'a refusing phase must stop all later phases')
  assert(phase === undefined || PHASES.includes(phase), `unexpected phase ${phase}`)
  assert(errors.every(e => typeof e.fix === 'string' && e.fix && Array.isArray(e.nearest)))
  const at = phase === undefined ? PHASES.length : PHASES.indexOf(phase)
  const verdicts = Object.fromEntries(PHASES.map((name, i) => [name, i > at ? null : i !== at]))
  if (shape.length) verdicts.schema = false
  return { ...verdicts, accepted: errors.length === 0, errors }
}
let checked = 0
const VERDICTS = [...PHASES, 'accepted']
const agreements = { corpus: Object.fromEntries(VERDICTS.map(v => [v, 0])), probes: Object.fromEntries(VERDICTS.map(v => [v, 0])) }
function assertAgreement(label, expected, actual) {
  for (const phase of VERDICTS) {
    assert.equal(actual[phase], expected[phase],
      `${label}: ${phase} disagreement (stopping at first failure)\n` +
      `validate.mjs: ${JSON.stringify(expected)}\ncapc: ${JSON.stringify(actual)}`)
  }
}
// Each nearest-name list the reference gives in the refusing phase, ranked by UTF-16 edit distance then lexical order,
// is one capc gives in that phase too (ticket 373). capc also suggests where the reference doesn't.
const suggestions = { corpus: 0, probes: 0 }
function compareSuggestions(label, expected, actual) {
  const phase = SEMANTIC.find(p => expected[p] === false)
  if (!phase) return
  if (phase === 'types') {
    const pairs = expected.errors.types.filter(e => e.includes(': T_CONTRAST:')).map(e => e.slice(e.indexOf('T_CONTRAST:')))
    assert.deepEqual(actual.errors.filter(e => e.code === 'T_CONTRAST').map(e => e.message), pairs,
      `${label}: identical contrast code, pairs, order, ratios and thresholds`)
  }
  for (const error of expected.errors[phase]) {
    const listed = /\(nearest: ([^)]*)\)/.exec(error)?.[1]
    if (listed === undefined) continue
    const names = JSON.stringify(listed.split(', '))
    assert(actual.errors.some(e => e.phase === phase && JSON.stringify(e.nearest) === names), `${label}: capc suggests ${listed} for "${error}"`)
    suggestions[label.startsWith('valid/') || label.startsWith('invalid/') ? 'corpus' : 'probes']++
  }
}
// trace: REQ-0037 TST-0022
// Ticket 1584. validate.mjs words a value that fits no branch of a oneOf as `P: matches none of oneOf (closest: Q: R)`,
// where Q: R is the closest branch's first reason (itself possibly another miss). Its [path, reason] steps, label removed.
function closestChain(error, label) {
  const chain = []
  for (let at = error; ;) {
    assert(at.startsWith(label), `${error}: reason outside ${label}`)
    const rest = at.slice(label.length), separator = rest.indexOf(': ')
    const step = [rest.slice(0, separator), rest.slice(separator + 2)]
    chain.push(step)
    const inner = /^matches none of oneOf \(closest: (.*)\)$/.exec(step[1])
    if (!inner) return chain
    at = inner[1]
  }
}
// Each of validate.mjs's reasons and the code capc gives it, with what capc's message names from it, if anything.
const REASON_CODES = [
  [/^(?:above|below) (\S+)$/, 'S_RANGE'], [/^missing (".+")$/, 'S_REQUIRED'], [/^unknown field "(.+)"$/, 'S_FIELD'],
  [/ does not match (.+)$/, 'S_PATTERN'], [/ is not one of (.+)$/, 'S_ENUM'], [/^must be (.+)$/, 'S_CONST'],
  [/^(expected \S+, got \S+)$/, 'S_TYPE'], [/^(?:shorter|longer) than \d+$|^(?:fewer|more) than \d+ (?:items|fields)$/, 'S_LENGTH'],
  [/^items repeat$/, 'S_UNIQUE'], [/^not allowed$/, 'S_FORBIDDEN'], [/^must not match$/, 'S_NOT'],
]
// A refused entry's oneOf misses: capc keeps S_ALTERNATIVE at the oneOf (no branch is the intended one, or more than one
// is), or gives the intended branch's own refusal, which must be the one validate.mjs names as its closest. The result
// is whether capc gave a specific reason for every miss of the entry, or null when validate.mjs reports none.
function compareOneOfReasons(label, reasons, referenceLabel, errors, nativeLabel) {
  const misses = reasons.filter(reason => / matches none of oneOf \(closest: /.test(reason)).map(reason => closestChain(reason, referenceLabel))
  const at = errors.filter(e => e.phase === 'schema' && e.path.startsWith(nativeLabel) && /^(?:$|[.[{])/.test(e.path.slice(nativeLabel.length)))
    .map(e => ({ ...e, path: e.path.slice(nativeLabel.length) }))
  let specific = misses.length ? true : null
  for (const chain of misses) {
    if (at.some(e => e.path === chain[0][0] && e.code === 'S_ALTERNATIVE')) { specific = false; continue }
    // Follow the reference's closest branch down: a nested miss capc can't place stays S_ALTERNATIVE where it is.
    for (const [path, reason] of chain.slice(1)) {
      if (/^matches none of oneOf /.test(reason)) {
        if (at.some(e => e.path === path && e.code === 'S_ALTERNATIVE')) break
        continue
      }
      const rule = REASON_CODES.find(([pattern]) => pattern.test(reason))
      assert(rule, `${label}: validate.mjs reason "${reason}" has a capc code`)
      const named = rule[0].exec(reason)[1]
      assert(at.some(e => e.path === path && e.code === rule[1] && (named === undefined || e.message.includes(named))),
        `${label}: capc gives validate.mjs's closest reason ${path}: ${reason} (${rule[1]}), got ${JSON.stringify(at.map(e => [e.code, e.path, e.message]))}`)
    }
  }
  return specific
}
const oneOfReasons = { specific: [], alternative: [] }
function compare(label, expected, actual) {
  checked++
  assertAgreement(label, expected, actual)
  compareSuggestions(label, expected, actual)
  for (const phase of VERDICTS) {
    if (expected[phase] !== null) {
      agreements[label.startsWith('valid/') || label.startsWith('invalid/') ? 'corpus' : 'probes'][phase]++
    }
  }
  if (checked % 25 === 0) console.log(`Checked ${checked} cases; ${VERDICTS.join('/')} disagreements: 0`)
}

const temporary = mkdtempSync(join(tmpdir(), 'capsule-compiler-phases-'))
worker = spawn(binary, ['check-batch', '--schemas', root], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
worker.on('error', error => { throw error })
responses = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
const workerExit = once(worker, 'exit')
const corpusWorkers = []
let completed = false
function startWorkers() {
  if (corpusWorkers.length) return
  for (let i = 0; i < Math.min(8, availableParallelism()); i++) {
    const process = spawn(binary, ['check-batch', '--schemas', root], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
    process.on('error', error => { throw error })
    corpusWorkers.push({ process, responses: createInterface({ input: process.stdout })[Symbol.asyncIterator](), exit: once(process, 'exit') })
  }
}
async function runTrials(jobs) {
  startWorkers()
  let nextTrial = 0, nextResult = 0, stopped = false
  const results = new Map()
  await Promise.all(corpusWorkers.map(async channel => {
    try {
      while (!stopped && nextTrial < jobs.length) {
        const i = nextTrial++, result = await jobs[i](channel)
        if (stopped) return
        // Compare arrivals immediately, but count and print in source order.
        assertAgreement(result.label, result.expected, result.actual)
        results.set(i, result)
        while (results.has(nextResult)) {
          const result = results.get(nextResult)
          results.delete(nextResult++)
          compare(result.label, result.expected, result.actual)
        }
      }
    } catch (error) { stopped = true; throw error }
  }))
  assert.equal(nextResult, jobs.length, 'every queued trial was compared exactly once')
}
try {
  const files = [...BASE, ...VALID]
  const nested = (levels, mixed = false) => {
    let value = '0'
    for (let i = 0; i < levels - 1; i++) value = mixed && i % 2 ? `{"item":${value}}` : `[${value}]`
    return `{"schema":"capsuleer/setting-value@1","capsule":"rooms.main","setting":"layout.width","scope":"shared","value":${value},"revision":1,"changed_ms":0,"changed_by":"probe"}`
  }
  const numberRangeMessage = 'JSON number exceeds finite double range'
  for (const [name, content, overflow] of [
    ['positive', nested(1).replace('"value":0', '"value":1e400'), true],
    ['negative', nested(1).replace('"value":0', '"value":-1e400'), true],
    ['root', '1e309', true],
    ['array', nested(1).replace('"value":0', '"value":[-1e309]'), true],
    ['integer', nested(1).replace('"value":0', '"value":' + '9'.repeat(400)), true],
    ['duplicate-property', nested(1).replace('"value":0', '"value":1e400,"value":0'), true],
    ['finite', nested(1).replace('"value":0',
      '"value":[1.7976931348623157e308,1.7976931348623158e308,-1.7976931348623158e308,1e-400,-1e-400,5e-324,0e400]'), false],
    ['strings', '{"schema":"capsuleer/text@1","locale":"en-GB","entries":{"1e400":"-1e400 \\"1e309\\""}}', false],
  ]) {
    const path = join(temporary, 'number-range-' + name + '.json')
    if (overflow) assert.throws(() => parseJson(content),
      error => error.code === 'P_JSON_NUMBER_RANGE' && error.message === numberRangeMessage)
    else assert.deepEqual(parseJson(content), JSON.parse(content))
    writeFileSync(path, content)
    const result = await native([path])
    compare('number-range-' + name, reference([...files, path]), result)
    assert.equal(result.parse, !overflow)
    if (overflow) {
      assert.deepEqual(result.errors.map(e => [e.phase, e.code, e.message]),
        [['parse', 'P_JSON_NUMBER_RANGE', numberRangeMessage]])
    }
  }
  console.log('PASS finite-double parse range: shared codes/messages, finite boundary rounding, underflow and numeric strings')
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
    const result = await native([path])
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
    ['app-image-document', readFileSync(join(root, 'examples/app-image/valid/machines.json'), 'utf8')],
    ['renderer-contracts-document', readFileSync(join(root, 'schemas/renderer-contracts.json'), 'utf8')],
  ]) {
    const path = join(temporary, `${name}.json`)
    writeFileSync(path, content)
    compare(name, reference([...files, path]), await native([path]))
  }
  const malformed = join(temporary, 'malformed-json.json'), trailing = join(temporary, 'trailing-json.json')
  const parseBatch = await native([malformed, trailing])
  compare('parse-batch', reference([...files, malformed, trailing]), parseBatch)
  assert.equal(parseBatch.errors.length, 2, 'all malformed entries are reported before leaving parse')

  // A broken schema index is reported whole: as a document, and installed as schemas/index.json at start-up.
  for (const path of invalid.filter(path => document(path).tag === 'capsuleer/schema-index@1')) {
    const result = await native([path])
    compare(`index/${basename(path)}`, reference([...files, path]), result)
    assert.equal(result.errors.length, document(path).schema.length, `${basename(path)}: capc and validate.mjs report as many index problems`)
  }
  // Object.prototype's names are unknown fields too, in the index, its entries and a capsule, and never a document schema.
  const indexText = readFileSync(join(root, 'schemas/index.json'), 'utf8')
  const capsuleText = readFileSync(join(root, 'examples/valid/menu-tables.json'), 'utf8')
  for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    for (const [where, content] of [['top', indexText.replace('{', `{ "${key}": 1,`)], ['entry', indexText.replace('{ "file"', `{ "${key}": 1, "file"`)],
      ['capsule', capsuleText.replace('{', `{ "${key}": 1,`)], ['document', `{"schema":"${key}"}`]]) {
      const path = join(temporary, `prototype-${where}-${key}.json`)
      writeFileSync(path, content)
      const expected = reference([...files, path]), result = await native([path])
      compare(`prototype-${where}-${key}`, expected, result)
      assert.equal(expected.schema, false, `${where} ${key} is refused`)
      assert.equal(result.errors.length, document(path).schema.length, `${where} ${key}: one problem from each checker`)
    }
  }
  const brokenIndex = join(root, 'examples/invalid/schema-index-every-problem.json')
  const indexProblems = document(brokenIndex).schema.map(e => e.replace(basename(brokenIndex), 'schemas/index.json'))
  assert.equal(indexProblems.length, 10, 'the broken index example has ten problems')
  const installed = join(temporary, 'broken-index')
  for (const part of ['validate.mjs', 'schemas', 'tzdata', 'catalogue', 'themes', 'examples/valid']) cpSync(join(root, part), join(installed, part), { recursive: true })
  cpSync(brokenIndex, join(installed, 'schemas/index.json'))
  const startup = spawnSync(process.execPath, [join(installed, 'validate.mjs')], { encoding: 'utf8', windowsHide: true })
  assert.equal(startup.status, 1, 'validate.mjs refuses a broken installed index')
  assert.equal(startup.stdout, '', 'and stops before checking any example')
  assert.deepEqual(startup.stderr.trim().split('\n'), indexProblems, 'listing every problem')
  const nativeStartup = spawnSync(binary, ['check', '--schemas', installed], { cwd: installed, encoding: 'utf8', windowsHide: true })
  assert.ifError(nativeStartup.error)
  assert.equal(nativeStartup.status, 1, nativeStartup.stderr)
  const startupErrors = nativeStartup.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert(startupErrors.every(e => e.phase === 'schema' && e.path.startsWith('schemas/index.json')), 'capc stops at the index too')
  assert.equal(startupErrors.length, indexProblems.length, 'capc lists every installed index problem')
  console.log(`PASS broken schema indexes: every problem reported by both checkers, as documents and at start-up (${indexProblems.length} in one index)`)
  // No setting, variable or event value is a secret, so a secret port is bound only to its component's secret input
  // of the same purpose (ticket 282 review). Each probe is the valid status report with the token bound, not wired.
  const report = JSON.parse(readFileSync(join(root, 'examples/valid/secrets.json'), 'utf8'))
  const statusKey = { kind: 'secret', purpose: 'status_api' }
  const secretTrials = []
  for (const [name, inputs, source, accepted] of [
    ['setting', [], { kind: 'setting', ref: 'text.name' }, false],
    ['event', [], { kind: 'context', ref: 'event.who' }, false],
    ['purpose', [{ name: 'key', direction: 'in', value_type: { kind: 'secret', purpose: 'other_api' }, required: true }], { kind: 'context', ref: 'key' }, false],
    ['input', [{ name: 'key', direction: 'in', value_type: statusKey, required: true }], { kind: 'context', ref: 'key' }, true],
  ]) {
    const pkg = `secretbind_${name}`
    const probe = JSON.parse(JSON.stringify({ ...report, name: pkg, effects: [] }).replaceAll('vault.report', `${pkg}.run`).replaceAll('"vault"', `"${pkg}"`))
    probe.capsules = probe.capsules.filter(c => !['secret', 'test'].includes(c.type.id))
    const script = probe.capsules.find(c => c.id === `${pkg}.run`)
    script.wires = []
    if (inputs.length) script.ports = inputs
    probe.capsules.find(c => c.id === `${pkg}.run.post`).bindings = [{ port: 'token', source }]
    const path = join(temporary, `secret-binding-${name}.json`)
    writeFileSync(path, JSON.stringify(probe))
    secretTrials.push(async channel => {
      const pending = native([path], channel.process, channel.responses)
      const expected = reference([...files, path]), result = await pending
      assert.equal(expected.types, accepted, `a secret port bound to ${name} is ${accepted ? 'accepted' : 'refused'} by its types`)
      return { label: `secret-binding-${name}`, expected, actual: result }
    })
  }

  // A trace record of a secret says only what the wiring fixes about which secret arrived (secretRecord and
  // secret_record, round 4). Two secrets reach the post through a select on a secret flag: the record is accepted
  // withheld (no handle, its own port as source) and each variant differing from it in one field is refused. With one
  // secret (the valid report), the handle is required and its capsule, revision and source are checked.
  const pick = JSON.parse(JSON.stringify({ ...report, name: 'secretpick', effects: [] }).replaceAll('vault.report', 'secretpick.run').replaceAll('"vault"', '"secretpick"'))
  pick.capsules = pick.capsules.filter(c => c.type.id !== 'test')
  const pickToken = pick.capsules.find(c => c.id === 'secretpick.run.token')
  const pickOther = { ...structuredClone(pickToken), id: 'secretpick.run.other', text: { ...pickToken.text, title_key: 'capsule.secretpick.run.other.title' } }
  pickOther.logic.op.handle = 'secretpick.other_token'
  const rule = (id, op, ports, extra = {}) => ({ ...structuredClone(pickToken), id, type: { id: 'rule', version: 1 }, logic: { op }, ports,
    text: { ...pickToken.text, title_key: `capsule.${id}.title` }, ...extra })
  pick.capsules.push(pickOther,
    rule('secretpick.run.flag', { name: 'const', value_type: { kind: 'bool' }, value: true }, [{ name: 'out', direction: 'out', value_type: { kind: 'bool' } }], { secret: true }),
    rule('secretpick.run.relay', { name: 'select' }, ['then', 'else', 'out'].map(name => ({ name, direction: name === 'out' ? 'out' : 'in', value_type: statusKey }))))
  Object.assign(pick.text, { 'capsule.secretpick.run.other.title': 'Other token', 'capsule.secretpick.run.flag.title': 'Token choice', 'capsule.secretpick.run.relay.title': 'Chosen token' })
  const wire = (from, fromPort, to, toPort) => ({ from: { capsule: `secretpick.run.${from}`, port: fromPort }, to: { capsule: `secretpick.run.${to}`, port: toPort } })
  pick.capsules.find(c => c.id === 'secretpick.run').wires = [wire('token', 'out', 'relay', 'then'), wire('other', 'out', 'relay', 'else'), wire('flag', 'out', 'relay', 'when'), wire('relay', 'out', 'post', 'token')]
  const pickPath = join(temporary, 'secret-record-package.json')
  writeFileSync(pickPath, JSON.stringify(pick))
  const recordTrace = (run, target, members, record) => ({ schema: 'capsuleer/trace@1', run_id: run, world_revision: 0, target: { capsule: target, revision: 1 },
    access: [target, ...members.map(m => `${target}.${m}`)], steps: [{ capsule: `${target}.post`, op: 'effect', inputs: { token: record }, outputs: {}, exit: { secret: true }, error_code: { secret: true } }] })
  const withheld = { secret: true, source: { kind: 'port', capsule: 'secretpick.run.post', port: 'token' } }
  const two = Object.entries({
    withheld,
    handle: { ...withheld, handle: { capsule: 'secretpick.run.token', revision: 1 } },
    'handle.capsule': { ...withheld, handle: { capsule: 'secretpick.run.other', revision: 1 } },
    'handle.revision': { ...withheld, handle: { capsule: 'secretpick.run.token', revision: 2 } },
    'source.capsule': { ...withheld, source: { kind: 'port', capsule: 'secretpick.run.other', port: 'out' } },
    'source.port': { ...withheld, source: { kind: 'port', capsule: 'secretpick.run.relay', port: 'else' } },
    'source.kind': { ...withheld, source: { kind: 'setting', capsule: 'secretpick.run.post', setting: 'text.name' } },
  }).map(([field, record]) => [`two-${field}`, 'secretpick.run', ['start', 'token', 'other', 'flag', 'relay', 'post', 'end'], record, field === 'withheld', [pickPath]])
  const single = { secret: true, handle: { capsule: 'vault.report.token', revision: 1 }, source: { kind: 'port', capsule: 'vault.report.token', port: 'out' } }
  const one = Object.entries({
    named: [single, true],
    'own-source': [{ ...single, source: { kind: 'port', capsule: 'vault.report.post', port: 'token' } }, true],
    'no-handle': [{ secret: true, source: single.source }, false],
    'handle.capsule': [{ ...single, handle: { capsule: 'vault.report.post', revision: 1 } }, false],
    'handle.revision': [{ ...single, handle: { capsule: 'vault.report.token', revision: 2 } }, false],
  }).map(([field, [record, accepted]]) => [`one-${field}`, 'vault.report', ['start', 'token', 'post', 'end'], record, accepted, []])
  for (const [name, target, members, record, accepted, extra] of [...two, ...one]) {
    const path = join(temporary, `secret-record-${name}.json`)
    writeFileSync(path, JSON.stringify(recordTrace(`probe.${name.replaceAll('.', '_')}`, target, members, record)))
    secretTrials.push(async channel => {
      const pending = native([...extra, path], channel.process, channel.responses)
      const expected = reference([...files, ...extra, path]), result = await pending
      assert.equal(expected.types, accepted, `secret record ${name} is ${accepted ? 'accepted' : 'refused'} by its types`)
      return { label: `secret-record-${name}`, expected, actual: result }
    })
  }

  // Round 5: the same fields against every other path a record can take. On today's traces both checkers run the rule
  // before anything else, so each varied field is refused whatever else the record gets wrong. On older traces capc
  // ports one rule (round 6): a record whose port or source doesn't resolve, at a step a secret can reach, is refused
  // withheld or not, including the reviewer's coordinated key and source.port pairs on the relay's outputs. The rest of
  // an older trace's acceptance isn't ported, so there the two must simply agree; at a step no secret reaches (the
  // flag), a renamed port is still accepted by both checkers' types.
  const recordPaths = {
    'current-port-undeclared': { port: 'retired' },
    'current-source-undeclared': { sourcePort: 'retired' },
    'step-outside-target': { step: 'vault.report.post' },
    'older-shape-holds': { older: true },
    'older-port-renamed': { older: true, port: 'retired', unresolved: true },
    'older-source-undeclared': { older: true, sourcePort: 'retired', unresolved: true },
    'older-relay-keyed-token': { older: true, step: 'secretpick.run.relay', group: 'outputs', port: 'token', unresolved: true },
    'older-relay-keyed-other': { older: true, step: 'secretpick.run.relay', group: 'outputs', port: 'other', unresolved: true },
    'older-no-secret-renamed': { older: true, step: 'secretpick.run.flag', group: 'outputs', port: 'retired', noSecret: true },
  }
  const recordFields = {
    handle: r => { r.handle = { capsule: 'secretpick.run.token', revision: 1 } },
    'handle.capsule': r => { r.handle = { capsule: 'secretpick.run.other', revision: 1 } },
    'handle.revision': r => { r.handle = { capsule: 'secretpick.run.token', revision: 2 } },
    'source.kind': r => { r.source = { kind: 'setting', capsule: r.source.capsule, setting: 'text.name' } },
    'source.capsule': r => { r.source.capsule = 'secretpick.run.token' },
    'source.port': r => { r.source.port = 'out' },
  }
  let pathCases = 0
  for (const [pathName, { older, port = 'token', sourcePort, step = 'secretpick.run.post', group = 'inputs', unresolved, noSecret }] of Object.entries(recordPaths)) {
    for (const [field, vary] of [['withheld'], ...Object.entries(recordFields)]) {
      const record = { secret: true, source: { kind: 'port', capsule: step, port } }
      vary?.(record)
      if (sourcePort && record.source.kind === 'port') record.source.port = sourcePort
      const trace = recordTrace(`probe.${pathName}.${field.replaceAll('.', '_')}`, 'secretpick.run', ['start', 'token', 'other', 'flag', 'relay', 'post', 'end'], record)
      trace.steps[0] = { ...trace.steps[0], capsule: step, inputs: {}, [group]: { [port]: record } }
      const path = join(temporary, `secret-path-${pathName}-${field}.json`), revision = older ? 1 : 0
      writeFileSync(path, JSON.stringify(trace))
      secretTrials.push(async channel => {
        const pending = native(['--world-revision', String(revision), pickPath, path], channel.process, channel.responses)
        const expected = reference([...files, pickPath, path], revision), result = await pending
        if ((!older && vary) || unresolved) assert.equal(expected.types, false, `${pathName}: ${field} is refused by both checkers' types`)
        if (unresolved) assert(expected.errors.types.some(e => e.includes('provenance that no longer resolves, at a step a secret can reach')), `${pathName}: ${field} is refused as unresolved provenance`)
        if (noSecret && !vary) assert.equal(expected.types, true, `${pathName}: a renamed port no secret reaches is accepted redacted`)
        return { label: `secret-path-${pathName}-${field}`, expected, actual: result }
      })
      pathCases++
    }
  }
  await runTrials(secretTrials)
  console.log('PASS secret port bindings: settings, event payloads and other purposes refused; a secret input of its component accepted')
  console.log(`PASS secret trace records: ${two.length + one.length} records; with two secrets only the withheld record, with one the named handle or own source`)
  console.log(`PASS secret record paths: ${pathCases} records, each identifying field on every path a record can take; unresolved provenance near a secret refused on older traces`)

  const seed = files.map(path => JSON.parse(readFileSync(path, 'utf8'))).flatMap(d => d.schema === 'capsuleer/capsule@1' ? [d] : d.capsules ?? [])[0]
  assert(seed, 'a capsule fixture is required for entry diagnostics')
  const members = ['first', 'second', 'sound'].map(name => ({ ...structuredClone(seed), id: `phaseprobe.${name}` }))
  delete members[0].revision
  delete members[1].origin
  members[2].type.id = 'phaseprobe.unresolved' // Resolve must wait until schema checking passes.
  const batchPath = join(temporary, 'schema-batch.json')
  writeFileSync(batchPath, JSON.stringify({ schema: 'capsuleer/package@1', name: 'phaseprobe', version: '1.0.0',
    publisher: 'capsuleer', requires: { schema_versions: {}, renderers: [] }, capsules: members }))
  const schemaBatch = await native([batchPath])
  compare('schema-batch', reference([...files, batchPath]), schemaBatch)
  assert(schemaBatch.errors.some(e => e.capsule === 'phaseprobe.first' && e.path.includes('capsules[0]')))
  assert(schemaBatch.errors.some(e => e.capsule === 'phaseprobe.second' && e.path.includes('capsules[1]')))
  assert(!schemaBatch.errors.some(e => e.capsule === 'phaseprobe.sound'), 'sound entries do not invent semantic refusals')
  assert.deepEqual((await native([batchPath])).errors, schemaBatch.errors, 'diagnostics are deterministic')

  for (const args of [['--schemas'], ['--corpus-entry'], ['--world-revision'], ['--world-revision', '-1'], ['--world-revision', '+1'], ['--world-revision', '9007199254740992']]) {
    const result = spawnSync(binary, ['check', ...args], { encoding: 'utf8', windowsHide: true })
    assert.ifError(result.error)
    assert.equal(result.status, 2, `usage error: ${args.join(' ')}`)
  }
  console.log('PASS phase cutoffs, complete entry diagnostics, stable codes and CLI argument refusals')
  for (const input of ['not JSON\n', '[[],9007199254740992]\n']) {
    const result = spawnSync(binary, ['check-batch', '--schemas', root], { input, encoding: 'utf8', windowsHide: true })
    assert.ifError(result.error)
    assert.equal(result.status, 2, 'malformed batch requests are usage errors')
  }

  // Every check is ported (ticket 353): the valid baseline is accepted by both, capc with no refusal and exit 0.
  const baseline = await native([])
  compare('baseline', reference(files), baseline)
  assert(baseline.accepted && baseline.errors.length === 0, 'capc accepts the valid baseline')
  compare('corpus-entry-cli', reference(files), await native(['--corpus-entry', VALID[0]]))

  const world = newWorld(), loaded = []
  load(files, world, loaded)
  assert.deepEqual(loaded, [])
  for (const deferred of [
    'capsule errorcases.s.work (probe): compensation chain is recursive',
    'capsule errorcases.s (probe): flow leads to errorcases.s.work, which is not a step of this script',
    'capsule sample (probe) const: expected text, got "effect names unknown action absent"',
  ]) assert.equal(isResolve(deferred, world), false, 'the adapter preserves the phase boundary')
  const sample = predicate => {
    const value = [...world.capsules.values()].find(predicate)
    assert(value, 'a baseline capsule must exercise this resolve channel')
    const copy = structuredClone(value); delete copy.label; return copy
  }
  const trialJobs = []
  const op = c => c.logic?.op ?? { name: world.types.get(c.type.id)?.logic?.op }
  for (const [name, predicate, edit, code, valid, floatField] of [
    ['wire-port', c => c.wires?.length, c => { c.wires[0].to.port = 'phaseprobe_absent' }, 'L_WIRE_PORT', false],
    ['flow-exit', c => op(c).name === 'script' && c.flow?.length,
      c => { c.flow[0].exit = 'phaseprobe_absent' }, 'L_FLOW_EXIT', false],
    ['flow-cycle', c => op(c).name === 'script' && c.flow?.length,
      c => { c.flow.push({ ...c.flow[0], to: c.flow[0].from }) }, 'L_FLOW_CYCLE', false],
    ['inherited-node-limit', c => op(c).name === 'program' && c.values?.['logic.max_nodes'],
      c => { delete c.logic; c.values['logic.max_nodes'] = 1 }, 'L_NODE_LIMIT', false, 'logic.max_nodes'],
    ['inherited-node-boundary', c => op(c).name === 'program' && c.values?.['logic.max_nodes'],
      c => { delete c.logic; c.values['logic.max_nodes'] = 100 }, null, true, 'logic.max_nodes'],
    ['joined-loop-budget', c => op(c).name === 'script' && op(c).max_effects === 4 && c.flow?.some(f => f.exit === 'body'),
      c => { c.logic.op.max_effects = 3 }, 'L_EFFECT_BUDGET', false, 'max_effects'],
  ]) {
    const capsule = sample(predicate); edit(capsule)
    capsule.revision++
    const doc = { schema: 'capsuleer/change-set@1', id: 'logicprobe.edit',
      made_by: { kind: 'agent', id: 'builder' }, intent: 'Check static graph rules.',
      base_world_revision: 0, check_only: true, put: [{ capsule, replaces_revision: capsule.revision - 1 }], delete: [], text: {} }
    let source = JSON.stringify(doc)
    if (floatField) source = source.replace('"' + floatField + '":' + (floatField === 'max_effects' ? 3 : valid ? 100 : 1),
      match => match + 'e0')
    const path = join(temporary, 'logic-' + name + '.json')
    assert.deepEqual(structure(parseJson(source), name), [])
    writeFileSync(path, source)
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.types, true, name); assert.equal(expected.logic, valid, name)

      if (code) {
        const refusal = actual.errors.find(e => e.code === code && e.capsule === capsule.id)
        assert(refusal, name)
        if (['L_WIRE_PORT', 'L_FLOW_EXIT'].includes(code)) assert(refusal.nearest.length, name)
      }
      return { label: 'logic-' + name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  assert.equal((await native([])).logic, true, 'failed graph trials leave the baseline unchanged')
  const change = capsule => ({ schema: 'capsuleer/change-set@1', id: 'resolveprobe.edit',
    made_by: { kind: 'person', id: 'probe' }, intent: 'Check compiler reference resolution.',
    base_world_revision: 0, check_only: true, put: [{ capsule: { ...capsule, revision: capsule.revision + 1 },
      replaces_revision: capsule.revision }], delete: [], text: {} })
  const stored = edit => c => { c.trace.world_revision = 1; edit(c) }
  const cases = [
    ['type', c => true, c => { c.type.id = 'absent_type' }, 'R_UNKNOWN_NAME', '.type.id'],
    ['type-version', c => true, c => { c.type.version++ }, 'R_TYPE_VERSION', '.type.version'],
    ['home', c => c.home, c => { c.home.capsule = 'absent.home' }, 'R_UNKNOWN_NAME', '.home.capsule'],
    ['host', c => c.home, c => { c.home.host = 'absent_host' }, 'R_UNKNOWN_HOST', '.home.host'],
    ['variable-binding', c => op(c).name === 'const', c => { c.bindings = [{ port: 'out', source: {kind: 'variable', ref: 'absent.variable'} }] }, 'R_UNKNOWN_NAME', '.source.ref'],
    ['setting-binding', c => op(c).name === 'const', c => { c.bindings = [{ port: 'out', source: {kind: 'setting', ref: 'layout.absent'} }] }, 'R_UNKNOWN_NAME', '.source.ref'],
    ['wire', c => c.wires?.length, c => { c.wires[0].from.capsule = 'absent.wire' }, 'R_UNKNOWN_NAME', '.from.capsule'],
    ['flow', c => op(c).name === 'script' && c.flow?.length, c => { c.flow[0].from = 'absent.flow' }, 'R_UNKNOWN_NAME', '.from'],
    ['family', c => c.family, c => { c.family.of = 'absent.family' }, 'R_UNKNOWN_NAME', '.family.of'],
    ['guard', c => op(c).name === 'state_machine' && c.machine.transitions.some(t => t.guard), c => { c.machine.transitions.find(t => t.guard).guard.capsule = 'absent.guard' }, 'R_UNKNOWN_NAME', '.guard.capsule'],
    ['component', c => op(c).name === 'use', c => { c.logic.op.component = 'absent.component' }, 'R_UNKNOWN_NAME', '.component'],
    ['component-kind', c => op(c).name === 'use', c => { c.logic.op.component = sample(x => op(x).name === 'const').id }, 'R_TARGET_KIND', '.component'],
    ['state', c => op(c).name === 'state_get', c => { c.logic.op.field = 'absent_field' }, 'R_UNKNOWN_STATE', '.field'],
    ['state-trigger-no-ref', c => op(c).name === 'trigger' && op(c).on === 'change' && op(c).source === 'state', c => { delete c.logic.op.ref }, 'R_UNKNOWN_NAME', '.ref'],
    ['timer', c => op(c).name === 'timer_cancel', c => { c.logic.op.timer = 'absent.timer' }, 'R_UNKNOWN_NAME', '.timer'],
    ['compensation', c => op(c).name === 'effect', c => { c.logic.op.compensate = 'absent.compensation' }, 'R_UNKNOWN_NAME', '.compensate'],
    ['event', c => op(c).name === 'emit', c => { c.logic.op.event = 'absent.event' }, 'R_UNKNOWN_NAME', '.event'],
    ['action', c => op(c).name === 'effect', c => { c.logic.op.action = 'absent.action' }, 'R_UNKNOWN_NAME', '.action'],
    ['error', c => op(c).name === 'fail', c => { c.logic.op.code = 'absent_code' }, 'R_UNKNOWN_NAME', '.code'],
    ['log-level', c => op(c).name === 'log', c => { c.logic.op.level = 'absent_level' }, 'R_UNKNOWN_NAME', '.level'],
    ['test-target', c => c.test, c => { c.test.target.capsule = 'absent.target' }, 'R_UNKNOWN_NAME', '.target.capsule'],
    ['test-revision', c => c.test, c => { c.test.target.revision = 999 }, 'R_TARGET_REVISION', '.target.revision'],
    ['test-binding', c => c.test?.bindings.length, c => { c.test.bindings[0].capsule = 'absent.binding' }, 'R_UNKNOWN_NAME', '.bindings[0].capsule'],
    ['test-error', c => c.test, c => { c.test.expect.error_code = 'absent_code' }, 'R_UNKNOWN_NAME', '.expect.error_code'],
    // A change set stores a trace at the revision it produces (1); each trace case starts there, so it shows one defect.
    ['trace-target', c => c.trace, stored(c => { c.trace.target.capsule = 'absent.target' }), 'R_UNKNOWN_NAME', '.target.capsule'],
    ['trace-revision', c => c.trace, stored(c => { c.trace.target.revision = 999 }), 'R_TARGET_REVISION', '.target.revision'],
    ['trace-world', c => c.trace, stored(c => { c.trace.world_revision = 2 }), 'R_TRACE_WORLD_REVISION', '.world_revision'],
    ['trace-stored', c => c.trace, stored(c => { c.trace.world_revision = 0 }), 'R_TRACE_STORED_REVISION', '.trace.world_revision'],
    ['trace-access', c => c.trace, stored(c => { c.trace.access.push('absent.access') }), 'R_UNKNOWN_NAME', c => `.access[${c.trace.access.length - 1}]`],
    ['trace-error', c => c.trace, stored(c => { c.trace.steps[0].error_code = 'absent_code' }), 'R_UNKNOWN_NAME', '.steps[0].error_code'],
  ]
  for (const [name, predicate, edit, code, suffix] of cases) {
    const capsule = sample(predicate); edit(capsule)
    const doc = change(capsule), path = join(temporary, `resolve-${name}.json`)
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending

      assert.equal(expected.resolve, false)
      const field = typeof suffix === 'function' ? suffix(capsule) : suffix
      const diagnostic = actual.errors.find(e => e.code === code && e.capsule === capsule.id && e.path.endsWith(field))
      assert(diagnostic, `coded field diagnostic for ${name}`)
      // Where the reference gives suggestions, require the same ordered candidates.
      const nearest = expected.errors.resolve.map(e => /\(nearest: ([^)]+)\)/.exec(e)).find(Boolean)
      if (nearest) assert.deepEqual(diagnostic.nearest, nearest[1].split(', '), name)
      return { label: `resolve-${name}`, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  const revisionCapsule = sample(c => c.revision === 1)
  for (const [name, edit, code] of [
    ['revision-public', d => {}, null],
    ['revision-stale', d => { d.put[0].replaces_revision++ }, 'R_REPLACES_REVISION'],
    ['revision-next', d => { d.put[0].capsule.revision++ }, 'R_CAPSULE_REVISION'],
    ['revision-world', d => { d.base_world_revision++ }, 'R_WORLD_REVISION'],
    ['revision-touch', d => { d.put.push(structuredClone(d.put[0])) }, 'R_DUPLICATE_TOUCH'],
    ['revision-delete', d => { d.put = []; d.delete = [{id:'absent.delete',revision:1}] }, 'R_DELETE_REVISION'],
  ]) {
    const doc = change(revisionCapsule); edit(doc)
    const path = join(temporary, `${name}.json`)
    // Exercise integer numeric aliases at every revision site as well.
    writeFileSync(path, JSON.stringify(doc).replace(/("(?:revision|replaces_revision|base_world_revision)":)(\d+)/g, '$1$2.0'))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending

      if (code) assert(actual.errors.some(e => e.code === code), name)
      else assert.equal(actual.resolve, true)
      return { label: name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  const matchedWorld = change(revisionCapsule); matchedWorld.base_world_revision = 7
  const worldPath = join(temporary, 'world-revision-matched.json')
  writeFileSync(worldPath, JSON.stringify(matchedWorld))
  compare('world-revision-matched', reference([...files, worldPath], 7), await native(['--world-revision', '7', worldPath]))
  console.log('PASS resolve channels, ordered nearest names, private trials and revision aliases')

  // trace: REQ-0037 TST-0022
  // Ticket 1527: the schema's own ceilings. Each refused example is otherwise valid, so the same document is accepted
  // at the ceiling (use.max_items 1024, loop.max_iterations 100000) and refused one above it, by both checkers.
  for (const [file, id, field, ceiling] of [['use-max-items-over', 'umi.caller.each', 'max_items', 1024],
                                             ['loop-max-iterations-over', 'lmi.s.spin', 'max_iterations', 100000]]) {
    for (const value of [ceiling, ceiling + 1]) {
      const doc = JSON.parse(readFileSync(join(root, 'examples/invalid', `${file}.json`), 'utf8'))
      doc.capsules.find(c => c.id === id).logic.op[field] = value
      const path = join(temporary, `${file}-${value}.json`)
      writeFileSync(path, JSON.stringify(doc))
      const expected = reference([...files, path]), actual = await native([path])
      const accepted = value === ceiling, label = `${file}: ${field} ${value}`
      assert.equal(expected.accepted, accepted, `${label}: validate.mjs verdict`)
      assert.equal(actual.accepted, accepted, `${label}: capc verdict`)
      const reasons = document(path).schema
      if (accepted) assert.deepEqual(reasons, [], `${label}: validate.mjs has no schema refusal`)
      else assert(reasons.some(reason => reason.includes(expectations[`${file}.json`])),
        `${label}: validate.mjs gives expect.json's reason`)
      // Ticket 1584: capc reports the use or loop branch's own refusal, the ceiling at the field validate.mjs names as
      // the closest branch's reason, instead of S_ALTERNATIVE at the op.
      assert.deepEqual(actual.errors.map(error => [error.phase, error.code, error.capsule]),
        accepted ? [] : [['schema', 'S_RANGE', id]], `${label}: capc diagnostic`)
      if (!accepted) {
        const [leafPath] = closestChain(reasons.find(reason => reason.includes(expectations[`${file}.json`])), path).at(-1)
        assert(leafPath.endsWith(`.logic.op.${field}`), `${label}: validate.mjs's closest reason is at ${field}`)
        assert.equal(actual.errors[0].path, path + leafPath, `${label}: capc refuses the field validate.mjs names`)
        assert.match(actual.errors[0].message, new RegExp(`(^|\\D)${ceiling}(\\D|$)`), `${label}: capc's reason names the ceiling`)
      }
      compare(`schema ceiling ${file} ${value}`, expected, actual)
    }
  }
  console.log('PASS schema ceilings: use.max_items 1024 and loop.max_iterations 100000 accepted, one above refused')

  const type = structuredClone(world.types.get('rule')); delete type.label
  type.id = 'resolveprobe_type'; type.policy['group:absent'] = 'off'
  const groupPath = join(temporary, 'resolve-group.json')
  assert.deepEqual(structure(type, groupPath), [])
  writeFileSync(groupPath, JSON.stringify(type))
  const groupResult = await native([groupPath])
  compare('resolve-group', reference([...files, groupPath]), groupResult)
  assert(groupResult.errors.some(e => e.code === 'R_UNKNOWN_GROUP' && e.nearest.length))

  const record = sample(c => op(c).name === 'const')
  record.logic.op = { name: 'const', value_type: { kind: 'object', fields: {
    lookup_key: {kind:'text',max_bytes:64,format:'plain'}, targets: {kind:'list',max_items:2,item:{kind:'ref',to:'capsule'}} },
    required: ['lookup_key','targets'] }, value: {lookup_key:'ordinary.data',targets:['absent.nested']} }
  delete record.ports // The catalogue derives the new const's output type.
  const nestedPath = join(temporary, 'resolve-nested-reference.json')
  writeFileSync(nestedPath, JSON.stringify(change(record)))
  assert.deepEqual(structure(change(record), nestedPath), [])
  const recordResult = await native([nestedPath])
  compare('resolve-nested-reference', reference([...files, nestedPath]), recordResult)
  assert(recordResult.errors.some(e => e.path.endsWith('.value.targets[0]')))
  assert(!recordResult.errors.some(e => e.path.includes('lookup_key')))

  const combined = change(sample(c => op(c).name === 'const'))
  combined.put[0].capsule.type.id = 'absent_type'
  const other = sample(c => c.home); other.revision++; other.home.capsule = 'absent.home'
  combined.put.push({ capsule: other, replaces_revision: other.revision - 1 })
  const combinedPath = join(temporary, 'resolve-independent.json')
  writeFileSync(combinedPath, JSON.stringify(combined))
  const independent = await native([combinedPath])
  compare('resolve-independent', reference([...files, combinedPath]), independent)
  assert(independent.errors.some(e => e.capsule === combined.put[0].capsule.id && e.path.endsWith('.type.id')))
  assert(independent.errors.some(e => e.capsule === other.id && e.path.endsWith('.home.capsule')))
  assert.deepEqual(independent.errors, (await native([combinedPath])).errors, 'resolve diagnostics are deterministic')
  // A failed trial cannot affect a later invocation of the same baseline.
  assert.deepEqual((await native([])).errors, baseline.errors)

  const boundedValues = [
    ['int-min', { kind: 'int', min: 1, max: 10 }, 1, 0],
    ['int-max', { kind: 'int', min: 0, max: 1 }, 1, 2],
    ['text-bytes', { kind: 'text', format: 'plain', max_bytes: 1 }, 'a', 'é'],
    ['list-min', { kind: 'list', item: { kind: 'bool' }, min_items: 1, max_items: 10 }, [true], []],
    ['list-max', { kind: 'list', item: { kind: 'bool' }, max_items: 1 }, [true], [true, false]],
    ['map-max', { kind: 'map', value: { kind: 'bool' }, max_entries: 1 }, { a: true }, { a: true, b: false }],
    ['length-min', { kind: 'length', units: ['px'], min_px: 1 }, '1px', '0px'],
    ['length-max', { kind: 'length', units: ['px'], max_px: 1 }, '1px', '2px'],
    ['duration-min', { kind: 'duration', min_ms: 1, max_ms: 10 }, 1, 0],
    ['duration-max', { kind: 'duration', min_ms: 0, max_ms: 1 }, 1, 2],
  ].flatMap(([name, type, good, bad]) => ['1.0', '1e0'].flatMap(spelling =>
    [[name + '-' + spelling + '-boundary', type, good, true, spelling],
      [name + '-' + spelling + '-outside', type, bad, false, spelling]]))
  const reservedChord = { modifiers: ['shift', 'ctrl'], key: 'tab' }
  const keymapValues = [
    ['reserved-chord', { kind: 'chord', chord: reservedChord }],
    ['reserved-prefix', { kind: 'sequence', steps: [reservedChord, { key: 'a' }] }],
  ].map(([name, trigger]) => [name, { kind: 'keymap' },
    { bindings: [{ scope: 'global', trigger, target: { kind: 'action', action: 'switch_tab' } }] }, false])
  // Independent capsules share a trial; check every refusal so one failure cannot hide another.
  for (const spelling of ['1.0', '1e0']) for (const valid of [true, false]) {
    const cases = boundedValues.filter(row => row[3] === valid && row[4] === spelling)
    const capsules = cases.map(([name, valueType, value], i) => {
      const capsule = sample(c => op(c).name === 'const')
      capsule.id = 'typeprobe.bound' + i; capsule.revision = 1
      delete capsule.ports; delete capsule.bindings
      capsule.logic.op = { name: 'const', value_type: valueType, value }
      return capsule
    })
    const doc = change(capsules[0])
    doc.put = capsules.map(capsule => ({ capsule, replaces_revision: null }))
    const source = JSON.stringify(doc).replace(/("(?:min|max|max_bytes|min_items|max_items|max_entries|min_px|max_px|min_ms|max_ms)":)1(?=[,}])/g,
      (match, field) => field + spelling)
    assert.deepEqual(structure(parseJson(source), 'numeric bounds'), [])
    const path = join(temporary, 'types-bounds-' + spelling + '-' + valid + '.json')
    writeFileSync(path, source)
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.resolve, true); assert.equal(expected.types, valid)

      if (!valid) for (const capsule of capsules) {
        assert(expected.errors.types.some(e => e.includes('capsule ' + capsule.id + ' (')), capsule.id)
        assert(actual.errors.some(e => e.code === 'T_VALUE' && e.capsule === capsule.id && e.path.endsWith('.logic.op.value')), capsule.id)
      }
      return { label: 'types-bounds-' + spelling + '-' + valid, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  const uriType = { kind: 'text', format: 'uri', max_bytes: 256 }
  const formatCases = [
    ['uri', uriType, 'https://example.com', true],
    ['uri-http', uriType, 'http://example.com', false],
    ['uri-empty-host', uriType, 'https://', false],
    ...['\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680',
      ...Array.from({ length: 11 }, (_, i) => String.fromCodePoint(0x2000 + i)),
      '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff']
      .map((space, i) => ['uri-space' + i, uriType, 'https://example.com/' + space, false]),
    ...['\u0085', '\u180e', '\u200b'].map((text, i) =>
      ['uri-nonspace' + i, uriType, 'https://example.com/' + text, true]),
    ['date-digits', { kind: 'date' }, '2024-02-29', true],
    ['date-nonascii-digits', { kind: 'date' }, '٢٠٢٤-02-29', false],
    ['length-digits', { kind: 'length', units: ['px'] }, '12px', true],
    ['length-nonascii-digits', { kind: 'length', units: ['px'] }, '١٢px', false],
  ]
  for (const valid of [true, false]) {
    const cases = formatCases.filter(row => row[3] === valid)
    const capsules = cases.map(([name, valueType, value], i) => {
      const capsule = sample(c => op(c).name === 'const')
      capsule.id = 'typeprobe.format' + i; capsule.revision = 1
      delete capsule.ports; delete capsule.bindings
      capsule.logic.op = { name: 'const', value_type: valueType, value }
      return capsule
    })
    const doc = change(capsules[0])
    doc.put = capsules.map(capsule => ({ capsule, replaces_revision: null }))
    const path = join(temporary, 'types-formats-' + valid + '.json')
    assert.deepEqual(structure(doc, 'value formats'), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.resolve, true); assert.equal(expected.types, valid)

      if (!valid) for (const capsule of capsules) {
        assert(expected.errors.types.some(e => e.includes('capsule ' + capsule.id + ' (')), capsule.id)
        assert(actual.errors.some(e => e.code === 'T_VALUE' && e.capsule === capsule.id && e.path.endsWith('.logic.op.value')), capsule.id)
      }
      return { label: 'types-formats-' + valid, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  for (const [name, valueType, value, valid] of [
    ['integer-alias', { kind: 'int', min: 0, max: 10 }, 1.0, true],
    ['fractional-integer', { kind: 'int', min: 0, max: 10 }, 1.5, false],
    ['optional-null', { kind: 'optional', of: { kind: 'bool' } }, null, true],
    ['optional-value', { kind: 'optional', of: { kind: 'bool' } }, 'false', false],
    ['exact-decimal-boundary', { kind: 'decimal', unit: 'ratio', min: '9007199254740992.000000003', max: '9007199254740992.000000003' }, '9007199254740992.000000003', true],
    ['exact-decimal-overflow', { kind: 'decimal', unit: 'ratio', min: '9007199254740992.000000003', max: '9007199254740992.000000003' }, '9007199254740992.000000004', false],
    ['invalid-calendar-date', { kind: 'date' }, '1900-02-29', false],
    ['leap-calendar-date', { kind: 'date' }, '2000-02-29', true],
    ...keymapValues,
  ]) {
    const capsule = sample(c => op(c).name === 'const')
    capsule.id = 'typeprobe.value'; delete capsule.ports; delete capsule.bindings
    capsule.logic.op = { name: 'const', value_type: valueType, value }
    const doc = change(capsule); doc.put[0].replaces_revision = null; doc.put[0].capsule.revision = 1
    const path = join(temporary, `types-${name}.json`)
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.resolve, true, name); assert.equal(expected.types, valid, name)

      if (!valid) assert(actual.errors.some(e => ['T_VALUE', 'T_KEYMAP'].includes(e.code) && e.capsule === capsule.id && e.path.includes('.logic.op.value')))
      return { label: `types-${name}`, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  console.log('PASS types: public/refused stored values, exact decimal boundaries, numeric aliases and calendar dates')

  const textSeed = () => sample(c => op(c).name === 'const' && !c.family)
  for (const valid of [true, false]) {
    const cases = valid ? [
      ['typed-data', c => {
        delete c.ports; delete c.bindings
        c.logic.op = { name: 'const', value_type: { kind: 'object',
          fields: { reason_key: { kind: 'text', format: 'plain', max_bytes: 64 } }, required: ['reason_key'] },
        value: { reason_key: 'not.a.locale.reference' } }
      }, null],
      ['prose', c => { c.text.intent = 'Shows how values are tested.'; c.text.description = 'A testing aid for a real workflow.' }, null],
    ] : [
      ['missing-key', c => { c.text.title_key = 'textprobe.absent' }, 'TXT_MISSING_KEY'],
      ['placeholder-intent', c => { c.text.intent = '\ufeff  TODO .    ' }, 'TXT_PLACEHOLDER'],
      ['placeholder-description', c => { c.text.description = 'Fill this in later please' }, 'TXT_PLACEHOLDER'],
      ['missing-intent', c => { delete c.text.intent }, 'TXT_INTENT_REQUIRED'],
      ['missing-description', c => { delete c.text.description }, 'TXT_DESCRIPTION_REQUIRED'],
      ['repeated-description', c => { c.text.description = c.text.intent }, 'TXT_DESCRIPTION_INTENT'],
      ['repeated-label', c => { c.text.intent = world.text.get('en-GB').get(c.text.title_key) }, 'TXT_INTENT_TITLE'],
    ]
    const capsules = cases.map(([name, edit], i) => {
      const c = textSeed(); c.id = 'textprobe.cap' + i; c.revision = 1; edit(c); return c
    })
    const doc = change(capsules[0])
    doc.put = capsules.map(capsule => ({ capsule, replaces_revision: null }))
    const path = join(temporary, 'text-capsules-' + valid + '.json')
    assert.deepEqual(structure(doc, 'text capsule controls'), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.logic, true); assert.equal(expected.text, valid)

      for (const [i, [name, edit, code]] of cases.entries()) if (code) {
        const refusal = actual.errors.find(e => e.code === code && e.capsule === capsules[i].id)
        assert(refusal, name)
        assert(refusal.path.includes('.put[' + i + '].capsule.'), name)
        if (code === 'TXT_MISSING_KEY') assert(refusal.nearest.length, name)
      }
      return { label: 'text-capsules-' + valid, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  const title = textSeed().text.title_key
  for (const [name, doc, valid, code] of [
    ['duplicate', { schema: 'capsuleer/text@1', locale: 'en-GB', entries: { [title]: 'Duplicate title' } }, false, 'TXT_DUPLICATE_KEY'],
    ['other-locale', { schema: 'capsuleer/text@1', locale: 'zz', entries: { [title]: 'Translated title' } }, true, null],
    ['upsert', { ...change(textSeed()), put: [], text: { 'en-GB': { [title]: 'Updated visible title' } } }, true, null],
    ['blank-reason', (() => {
      const c = sample(c => op(c).name === 'fail')
      return { ...change(c), put: [], text: { 'en-GB': { [op(c).reason_key]: ' ' } } }
    })(), false, 'TXT_EMPTY_REASON'],
  ]) {
    const path = join(temporary, 'text-' + name + '.json')
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.logic, true, name); assert.equal(expected.text, valid, name)

      if (code) assert(actual.errors.some(e => e.code === code), name)
      return { label: 'text-' + name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  assert.equal((await native([])).text, true, 'text trials leave the baseline unchanged')
  console.log('PASS text: references, placeholders, duplicate locales, typed data and trial updates')

  for (const valid of [false, true]) {
    const member = sample(c => c.family)
    delete member.text.intent; delete member.text.description
    if (!valid) member.family.binding.kind = member.family.binding.kind === 'cell' ? 'record' : 'cell'
    const doc = change(member)
    if (!valid) {
      const plain = sample(c => op(c).name === 'const' && !c.family)
      plain.id = member.family.of + '.evolutionprobe'; plain.revision = 1
      plain.family = structuredClone(member.family)
      delete plain.text.intent; delete plain.text.description
      doc.put.push({ capsule: plain, replaces_revision: null })
    }
    assert.deepEqual(structure(doc, 'family controls'), [])
    const path = join(temporary, 'family-' + valid + '.json')
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.text, true); assert.equal(expected.family, valid)

      if (!valid) for (const code of ['F_TYPE', 'F_BINDING_KIND']) {
        const e = actual.errors.find(e => e.code === code)
        assert(e && e.capsule && e.path.includes('.put[') && e.nearest.length)
      }
      return { label: 'family-' + valid, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  // Ticket 2507: content.props against the renderer's contract. No version 1 renderer takes props, so both checkers
  // refuse any prop in the types phase, naming the capsule, the prop and the renderer; props {} is accepted.
  for (const [name, predicate, props, valid] of [
    ['setting-field-setting', c => c.type.id === 'setting_field', { setting: 'layout.width' }, false],
    ['table-columns', c => c.type.id === 'table', { columns: ['room', 'temperature'] }, false],
    ['setting-field-empty', c => c.type.id === 'setting_field', {}, true],
  ]) {
    const capsule = sample(predicate)
    capsule.content = { props }
    const doc = change(capsule)
    assert.deepEqual(structure(doc, name), [])
    const path = join(temporary, 'props-' + name + '.json')
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses), expected = reference([...files, path]), actual = await pending
      assert.equal(expected.resolve, true, name); assert.equal(expected.types, valid, name)
      const prop = Object.keys(props)[0]
      if (!valid) assert(actual.errors.some(e => e.code === 'T_PROP_UNKNOWN' && e.capsule === capsule.id && e.message.endsWith(`unknown prop ${prop}`)), name)
      return { label: 'props-' + name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  const owned = sample(c => c.owner.kind === 'package')
  owned.owner.id = 'evolutionprobe'
  const evolutionPaths = [], evolutionCodes = new Set()
  for (const [name, doc, codes] of [
    ['owner', change(owned), ['E_PACKAGE_OWNER']],
    ['migration', { schema: 'capsuleer/migration@1', layer: 'theme', subject: 'evolutionprobe',
      from_version: 2, to_version: 4, steps: [{ op: 'retire_values', setting: 'layout.width', reason: 'Retire an old value.' }] },
      ['E_MIGRATION_STEP', 'E_MIGRATION_GAP']],
    ['package', (() => {
      const clean = value => { const copy = structuredClone(value); delete copy.label; return copy }
      const setting = clean(world.settings.get('content.acme.zoom')); setting.id = 'content.otherprobe.zoom'
      const type = clean(world.types.get('table')); type.id = 'otherprobe.table'
      const event = clean([...world.events.values()][0]); event.id = 'otherprobe.changed'; event.raised_by = ['renderer']
      const effect = clean([...world.effects.values()][0]); effect.id = 'otherprobe.send'
      const capsule = sample(c => op(c).name === 'const' && !c.family)
      capsule.id = 'otherprobe.value'; capsule.revision = 1
      return { schema: 'capsuleer/package@1', name: 'evolutionprobe', version: '1.0.0', publisher: 'Probe',
        requires: { schema_versions: { capsule: 1, 'capsule-type': 1 }, renderers: [] },
        settings: [setting], types: [type], events: [event], effects: [effect], capsules: [capsule],
        units: [{ id: 'otherprobe-lux', dimension: 'illuminance', scale: '1' }] }
    })(), ['E_PACKAGE_SETTING_NAMESPACE', 'E_PACKAGE_NAMESPACE', 'E_PACKAGE_EVENT_SOURCE', 'E_PACKAGE_RENDERER', 'E_PACKAGE_OWNER']],
  ]) {
    const path = join(temporary, 'evolution-' + name + '.json')
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc).replace('"from_version":2', '"from_version":2e0').replace('"to_version":4', '"to_version":4.0'))
    evolutionPaths.push(path)
    for (const code of codes) evolutionCodes.add(code)
  }
  // Gather independent catalogue failures together and require every targeted refusal to survive.
  const evolutionPending = native(evolutionPaths)
  const evolutionExpected = reference([...files, ...evolutionPaths]), evolutionActual = await evolutionPending
  assert.equal(evolutionExpected.family, true); assert.equal(evolutionExpected.catalogue, false)
  compare('evolution-contracts', evolutionExpected, evolutionActual)
  for (const code of evolutionCodes) assert(evolutionActual.errors.some(e => e.code === code), code)
  assert(evolutionActual.errors.some(e => e.code === 'E_PACKAGE_OWNER' && e.capsule === owned.id), 'trial package ownership is checked too')
  assert.equal((await native([])).catalogue, true, 'evolution trials leave the baseline unchanged')
  console.log('PASS family binding, inherited prose, catalogue chains, package membership and numeric aliases')

  // Access is today's full static read set, also for an older recorded snapshot.
  const accessSeed = sample(c => c.trace).trace
  const accessRoot = accessSeed.target.capsule, readable = [...accessOf(world, accessRoot)]
  const outside = [...world.capsules.keys()].find(id => !readable.includes(id))
  assert(outside && readable.length > 1)
  for (const revision of [0, 7]) for (const [name, edit, code] of [
    ['complete', doc => {}, null],
    ['missing-target', doc => { doc.access = doc.access.filter(id => id !== accessRoot) }, 'A_ACCESS_TARGET'],
    ['missing-reach', doc => { doc.access = doc.access.filter(id => id !== readable.find(id => id !== accessRoot)) }, 'A_ACCESS_MISSING'],
    ['unreachable', doc => { doc.access.push(outside) }, 'A_ACCESS_UNREACHABLE'],
  ]) {
    const doc = { ...structuredClone(accessSeed), schema: 'capsuleer/trace@1', access: [...readable] }
    doc.run_id = 'policyprobe.' + name.replaceAll('-', '_') + revision
    edit(doc)
    const path = join(temporary, 'access-' + name + revision + '.json')
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native(['--world-revision', String(revision), path], channel.process, channel.responses)
      const expected = reference([...files, path], revision), actual = await pending
      assert.equal(expected.catalogue, true, name)
      assert.equal(expected.policy, !code, name)
      if (code) assert(actual.errors.some(e => e.code === code && e.path.includes('.access')), name)
      return { label: 'policy-access-' + name + revision, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  assert.equal((await native([])).policy, true, 'access trials leave the baseline unchanged')
  console.log('PASS policy: complete, missing and unreachable access at current and older revisions')

  for (const [name, predicate, edit, code] of [
    ['stub-missing', c => c.test?.effects.responses.length, c => { c.test.effects.responses.pop() }, 'X_TEST_STUB_MISSING'],
    ['binding-duplicate', c => c.test?.bindings.length, c => { c.test.bindings.push(structuredClone(c.test.bindings[0])) }, 'X_TEST_DUPLICATE'],
    ['empty-expect', c => c.test, c => { c.test.expect = {} }, 'X_TEST_EXPECTATION'],
    ['trace-op', c => c.trace, c => { c.trace.world_revision = 1; c.trace.steps[0].op = c.trace.steps[0].op === 'log' ? 'const' : 'log' }, 'X_TRACE_OP'],
  ]) {
    const c = sample(predicate); edit(c)
    const path = join(temporary, 'acceptance-' + name + '.json'), doc = change(c)
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses)
      const expected = reference([...files, path]), actual = await pending
      assert.equal(expected.policy, true, name); assert.equal(expected.acceptance, false, name)
      assert(actual.errors.some(e => e.code === code && e.capsule === c.id), name)
      return { label: 'acceptance-' + name, expected, actual }
    })
  }
  for (const opaque of [false, true]) {
    const doc = { ...structuredClone(accessSeed), schema: 'capsuleer/trace@1' }
    doc.run_id = 'acceptanceprobe.outcome' + opaque
    doc.steps[0].exit = opaque ? { secret: true } : 'acceptanceprobe_absent'
    doc.steps[0].error_code = opaque ? { secret: true } : null
    const path = join(temporary, 'acceptance-old-exit-' + opaque + '.json')
    assert.deepEqual(structure(doc, 'older outcome'), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native(['--world-revision', '7', path], channel.process, channel.responses)
      const expected = reference([...files, path], 7), actual = await pending
      assert.equal(expected.policy, true); assert.equal(expected.acceptance, opaque)
      if (!opaque) assert(actual.errors.some(e => e.code === 'X_TRACE_OLD_SHAPE'))
      return { label: 'acceptance-old-exit-' + opaque, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  assert.equal((await native([])).acceptance, true, 'acceptance trials leave the baseline unchanged')
  console.log('PASS acceptance: missing stubs, duplicate bindings, expectations, trace ops and older outcome shapes')

  // Confidentiality (ticket 353), on the secret run's trace: half and open outcomes of the effect consuming the secret,
  // that confidential decision recorded twice, and an older trace naming a later revision of its secret, each refused by
  // both checkers' confidentiality with its code; the same older trace, unchanged, is accepted. The corpus covers
  // value redaction, paths reached through a redacted outcome and per-use effect reachability.
  // On an older trace, a derived value recorded open is refused only for its secrecy, whatever its value: a value that
  // doesn't fit its port isn't a changed port shape (acceptance) when the record had to be redacted anyway.
  const secretRun = JSON.parse(readFileSync(join(root, 'examples/valid/secret-trace.json'), 'utf8'))
  const derivedRun = JSON.parse(readFileSync(join(root, 'examples/valid/trace-record.json'), 'utf8'))
  const open = value => t => { t.steps[2].outputs.out = { ...t.steps[2].outputs.out, secret: false, value } }
  for (const [name, base, edit, code, revision = 0] of [
    ['outcome-half', secretRun, t => { t.steps[2].error_code = null }, 'C_TRACE_OUTCOME'],
    ['outcome-open', secretRun, t => { t.steps[2].exit = 'next'; t.steps[2].error_code = null }, 'C_TRACE_OUTCOME'],
    ['decided-twice', secretRun, t => { t.steps.push(structuredClone(t.steps[2])) }, 'C_TRACE_PATH'],
    ['older-later-revision', secretRun, t => { t.steps[2].inputs.token.handle.revision = 2 }, 'C_SECRET_RECORD', 1],
    ['older-unchanged', secretRun, () => {}, null, 1],
    ['derived-open', derivedRun, open(true), 'C_TRACE_VALUE'],
    ['older-derived-open', derivedRun, open(true), 'C_TRACE_VALUE', 1],
    ['older-derived-open-ill-typed', derivedRun, open('not a bool'), 'C_TRACE_VALUE', 1],
  ]) {
    const doc = { ...structuredClone(base), run_id: 'confidentialityprobe.' + name.replaceAll('-', '_') }
    edit(doc)
    const path = join(temporary, 'confidentiality-' + name + '.json')
    assert.deepEqual(structure(doc, name), [])
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native(['--world-revision', String(revision), path], channel.process, channel.responses)
      const expected = reference([...files, path], revision), actual = await pending
      assert.equal(expected.acceptance, true, name); assert.equal(expected.confidentiality, !code, name)
      if (code) assert(actual.errors.some(e => e.code === code && e.path.startsWith(path)), name)
      return { label: 'confidentiality-' + name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  assert.equal((await native([])).accepted, true, 'confidentiality trials leave the baseline accepted')
  console.log('PASS confidentiality: outcome halves and open outcomes, decisions recorded twice, older secret records, open derived values today and on older traces; the valid world accepted')

  // Change sets as one unit (ticket 373): beside a put whose capsule fails its shape (no owner), a sound put is still
  // checked through every phase - a stale replaces revision, an unknown type, an unknown unit - and with nothing wrong
  // with it, only the shape is refused. A malformed envelope (a put without replaces_revision) is refused outright, so
  // its stale sound put is never checked.
  const unitSound = sample(c => c.ports?.some(p => p.value_type?.unit) && c.type.id === 'rule')
  const unitBroken = sample(c => c.id !== unitSound.id && c.type.id === 'rule')
  delete unitBroken.owner
  // Its misspelt op fails the shape too, and suggests the catalogue's ops (only capc suggests here).
  const brokenOp = unitBroken.logic.op.name
  unitBroken.logic.op.name = brokenOp + 'x'
  const later = ['schema', ...SEMANTIC, 'emit']
  for (const [name, edit, envelope, phase] of [
    ['sound', () => {}, () => {}, null],
    ['stale', p => { p.replaces_revision = 99 }, () => {}, 'resolve'],
    ['unknown-type', p => { p.capsule.type.id = 'absent_type' }, () => {}, 'resolve'],
    ['unknown-unit', p => { p.capsule.ports.find(q => q.value_type?.unit).value_type.unit = 'absent_unit' }, () => {}, 'types'],
    ['malformed-envelope', p => { p.replaces_revision = 99 }, d => { delete d.put[0].replaces_revision }, null],
  ]) {
    const doc = { ...change(structuredClone(unitSound)), id: 'unitprobe.edit' }
    doc.put.unshift({ capsule: { ...structuredClone(unitBroken), revision: unitBroken.revision + 1 }, replaces_revision: unitBroken.revision })
    edit(doc.put[1]); envelope(doc)
    const path = join(temporary, 'change-set-unit-' + name + '.json')
    assert(structure(doc, name).length, name)
    writeFileSync(path, JSON.stringify(doc))
    trialJobs.push(async channel => {
      const pending = native([path], channel.process, channel.responses)
      const expected = reference([...files, path]), actual = await pending
      assert.equal(expected.schema, false, name)
      if (phase) assert.equal(expected[phase], false, name)
      else assert(SEMANTIC.every(p => expected[p] === null), name)
      assert(actual.errors.some(e => e.phase === 'schema' && e.path.endsWith('.put[0].capsule.logic.op') && e.nearest.includes(brokenOp)), name)
      // Only the phases after the last one that ran are unchecked: none when the sound puts pass every phase.
      assert.deepEqual(actual.skipped, name === 'sound' ? [] : later.slice(later.indexOf(phase ?? 'schema') + 1), name)
      return { label: 'change-set-unit-' + name, expected, actual }
    })
  }
  await runTrials(trialJobs.splice(0))
  console.log('PASS change sets as one unit: a shape-failing put beside sound puts that are stale, of an unknown type or unit, or sound; a malformed envelope refused outright; its unknown op suggests catalogue ops; only phases after the last that ran are unchecked')

  if (!probesOnly) {
  // Parse and structure have no cross-document dependencies. Batch the corpus through the real command,
  // attributing diagnostics to each input. Relative arguments also keep Windows command lines short.
  const matches = (error, path) => error.path === path || error.path.startsWith(path + '.') || error.path.startsWith(path + '[')
  const paths = invalid.map(path => relative(root, path))
  const parsed = await native(paths)
  const syntaxErrors = parsed.errors.filter(e => e.phase === 'parse')
  const sound = paths.filter(path => !syntaxErrors.some(e => matches(e, path)))
  const shaped = parsed.parse ? parsed : await native(sound)
  const schemaErrors = shaped.errors.filter(e => e.phase === 'schema')
  for (const error of [...syntaxErrors, ...schemaErrors]) assert(paths.some(path => matches(error, path)), 'corpus diagnostics belong to a supplied entry')
  const baselineReference = reference(files)
  for (const file of VALID) {
    // All valid documents occur together in the checked baseline.
    compare(`valid/${basename(file)}`, baselineReference, baseline)
  }
  assert.deepEqual((await native([])).errors, baseline.errors)
  // Reuse the same private sessions for the corpus after all supplemental probes.
  await runTrials(invalid.map((path, i) => async channel => {
    const parse = !syntaxErrors.some(e => matches(e, paths[i]))
    const schema = parse ? !schemaErrors.some(e => matches(e, paths[i])) : null
    // Never combine unrelated changes. The reference independently evaluates the same world.
    const pending = schema ? native([paths[i]], channel.process, channel.responses) : null
    const expected = reference([...files, path])
    const actual = schema ? await pending : { ...Object.fromEntries(SEMANTIC.map(phase => [phase, null])), parse, schema, accepted: false,
      errors: [...syntaxErrors, ...schemaErrors].filter(e => matches(e, paths[i])) }
    const label = `invalid/${basename(path)}`
    // Every refused example is refused by capc too; a confidentiality refusal gives expect.json's reason.
    assert.equal(actual.accepted, false, `${label} is refused by capc`)
    if (actual.confidentiality === false) assert(actual.errors.some(e => e.message.includes(expectations[basename(path)])), `${label}: capc's reason is expect.json's`)
    const specific = compareOneOfReasons(label, document(path).schema, path, actual.errors, paths[i])
    if (specific !== null) oneOfReasons[specific ? 'specific' : 'alternative'].push(basename(path))
    return { label, expected, actual }
  }))
  // Ticket 1584: the refused entries whose oneOf miss capc now gives the intended branch's reason for, as validate.mjs
  // does; the rest keep S_ALTERNATIVE. Both of ticket 1527's ceilings are among them.
  for (const file of ['use-max-items-over.json', 'loop-max-iterations-over.json'])
    assert(oneOfReasons.specific.includes(file), `invalid/${file}: capc gives the intended branch's reason, not S_ALTERNATIVE`)
  console.log(`PASS oneOf misses: ${oneOfReasons.specific.length} of ${oneOfReasons.specific.length + oneOfReasons.alternative.length} refused corpus entries give validate.mjs's closest-branch reason instead of S_ALTERNATIVE; still S_ALTERNATIVE: ${oneOfReasons.alternative.join(', ') || 'none'}`)
  assert.deepEqual((await native([])).errors, baseline.errors, 'failed trials do not mutate the baseline')
  }
  for (const channel of corpusWorkers) assert.deepEqual((await native([], channel.process, channel.responses)).errors, baseline.errors, 'each worker retains its baseline after probes and failed trials')
  completed = true
} finally {
  // A rejected in-flight comparison stops every worker before another batch can begin.
  for (const channel of corpusWorkers) {
    if (!completed) channel.process.kill()
    else channel.process.stdin.end()
  }
  for (const channel of corpusWorkers) {
    const [code, signal] = await channel.exit
    if (completed) { assert.equal(signal, null); assert.equal(code, 0, 'corpus worker exits cleanly') }
  }
  worker.stdin.end()
  const [code, signal] = await workerExit
  assert.equal(signal, null)
  assert.equal(code, 0, 'batch worker must exit cleanly')
  assert(resolve(temporary).startsWith(resolve(tmpdir()) + sep), 'cleanup stays inside the temporary directory')
  rmSync(temporary, { recursive: true, force: true })
}
for (const [name, counts] of [['corpus', agreements.corpus], ['supplemental', agreements.probes]])
  console.log(`PASS ${name} ${VERDICTS.map(v => `${v}: ${counts[v]} agreements`).join('; ')}; disagreements: 0`)
console.log(`PASS nearest-name lists: ${suggestions.corpus} corpus and ${suggestions.probes} supplemental suggestion lists agree`)
if (!probesOnly) console.log(`PASS ${VALID.length} valid and ${invalid.length} refused corpus entries; capc accepts the valid world and refuses every refused entry, with no unported checks`)
