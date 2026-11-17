// trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// capc's baseline, in the order it reads it: the catalogue files, themes and platform capsules, then every valid example.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../capsuleer-schemas')
const jsonFiles = dir => readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => join(dir, f))
export const BASE = [...['settings', 'setting-ledger', 'text.en-GB', 'core'].map(n => join(ROOT, `catalogue/${n}.json`)), ...jsonFiles(join(ROOT, 'themes')),
  ...jsonFiles(join(ROOT, 'platform'))]
export const VALID = jsonFiles(join(ROOT, 'examples/valid'))
// Canonical JSON: keys sorted at every level, arrays in order (the encoding capc and its images use).
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  return JSON.stringify(value)
}

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const example = name => read(join(ROOT, 'examples/valid', `${name}.json`))
const raw = [...BASE, ...VALID].map(read)
// The baseline's capsules: each capsule document and each catalogue's or package's list (capc's test proves the count).
const originals = new Map(raw.flatMap(d => d.schema === 'capsuleer/capsule@1' ? [d] : d.capsules ?? []).map(c => [c.id, c]))
assert.equal(originals.size, raw.reduce((n, d) => n + (d.schema === 'capsuleer/capsule@1' ? 1 : d.capsules?.length ?? 0), 0), 'capsule ids are unique')
export const baselineCount = originals.size
const packageLimit = read(join(ROOT, 'schemas/package.schema.json')).properties.capsules.maxItems

function rewrite(value, names) {
  if (typeof value === 'string') return names.get(value) ?? value
  if (Array.isArray(value)) return value.map(v => rewrite(v, names))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [names.get(k) ?? k, rewrite(v, names)]))
  return value
}

// N includes the installed example baseline. Graph components are copied whole, never truncated.
export function generate(size, seed = 'cas-s4') {
  if (!Number.isSafeInteger(size) || size < baselineCount) throw Error(`size must be an integer >= installed baseline (${baselineCount})`)
  const hash = createHash('sha256').update(seed).digest('hex')
  let random = Number.parseInt(hash.slice(0, 8), 16), serial = 0, remaining = size - baselineCount
  const next = () => { random ^= random << 13; random ^= random >>> 17; random ^= random << 5; return random >>> 0 }
  const documents = [], generated = [], profiles = {}
  let pkg, form, families
  function copy(capsules, profile, overrides = new Map()) {
    const prefix = `${pkg.name}.c${++serial}`
    const names = new Map(capsules.map(c => [c.id, `${prefix}.${c.id}`]))
    for (const [a, b] of overrides) names.set(a, b)
    for (const original of capsules) {
      const c = rewrite(original, names)
      c.owner = { kind: 'package', id: pkg.name }
      c.origin = { ...c.origin, made_by: { kind: 'package', id: pkg.name }, package: `${pkg.name}@${pkg.version}` }
      c.text.title_key = `capsule.${c.id}.title`
      pkg.text[c.text.title_key] = `Workspace ${serial}: ${original.id.split('.').at(-1)} ${next() % 1000}`
      pkg.capsules.push(c); generated.push(c); remaining--
    }
    profiles[profile] = (profiles[profile] ?? 0) + capsules.length
    return capsules.map(c => names.get(c.id))
  }
  function startPackage() {
    pkg = { schema: 'capsuleer/package@1', name: `wg${hash.slice(0, 8)}_${documents.length}`, version: '1.0.0', publisher: 'Capsuleer S4 world generator', requires: { schema_versions: {}, renderers: [] }, capsules: [], text: {} }
    documents.push(pkg)
    form = undefined; families = undefined
    startForm()
  }
  function startForm() {
    if (remaining >= 7) {
      const ids = ['climate.app', 'rooms', 'header', 'climate.guard.checks', 'fields', 'cells', 'header.tabs']
      const caps = ids.map(id => structuredClone(originals.get(id)))
      caps[1].home = { capsule: caps[0].id, host: 'contents' }
      caps[2].home = { capsule: caps[1].id, host: 'main' }
      caps[3].home = { capsule: caps[2].id, host: 'children' }
      const copied = copy(caps, 'shell-and-families')
      form = { panel: copied[2], group: copied[3], app: copied[0], started: pkg.capsules.length }; families = { fields: copied[4], cells: copied[5], tabs: copied[6] }
    }
  }
  const bundles = [
    ['program', ['monitor.damp', 'monitor.damp.minimum', 'monitor.damp.gate', 'cells', 'cells.humidity'].map(id => originals.get(id))],
    ['script', example('logic-script').capsules],
    ['machine', example('state-machines').capsules.filter(c => c.id === 'casmachines.drag' || c.id.startsWith('casmachines.drag.'))],
    ['secret', example('secrets').capsules],
    ['trace-and-test', example('observability').capsules.filter(c => ['observability.data_program', 'observability.data_program.value', 'observability.data_test', 'observability.data_trace'].includes(c.id))],
  ]
  const ui = [...Array(8).fill('fields.rooms-main-layout-width'), ...Array(5).fill('cells.humidity'),
    ...Array(2).fill('header'), 'rooms', ...Array(2).fill('climate.guard.checks'),
    ...Array(3).fill('header.tabs.lounge'), 'menus.layout', 'keymaps.tables']
    .map(id => originals.get(id)).filter(Boolean)
  let cycle = 0
  while (remaining) {
    if (!pkg || pkg.capsules.length === packageLimit) startPackage()
    if (form && pkg.capsules.length - form.started >= 128 && Math.min(remaining, packageLimit - pkg.capsules.length) >= 7) startForm()
    if (!remaining) break
    if (pkg.capsules.length === packageLimit) continue
    const room = Math.min(remaining, packageLimit - pkg.capsules.length)
    const bundle = bundles[Math.floor(cycle / 10) % bundles.length]
    if (cycle % 10 === 0 && bundle[1].length <= room) copy(bundle[1], bundle[0])
    else {
      let c = structuredClone(ui[next() % ui.length])
      const overrides = new Map()
      if (c.family && !families) c = structuredClone(originals.get('fields'))
      if (c.family && families) {
        const parent = c.type.id === 'cell' ? families.cells : c.type.id === 'tab' ? families.tabs : families.fields
        overrides.set(c.family.of, parent)
        overrides.set(c.id, `${parent}.member${serial + 1}`)
      }
      if (form && ['panel', 'group', 'setting_field', 'cell', 'tab'].includes(c.type.id)) c.home = { capsule: form.panel, host: 'children' }
      if (form && c.type.id === 'page') c.home = { capsule: form.app, host: 'contents' }
      copy([c], c.type.id === 'setting_field' ? 'settings-form' : 'ui', overrides)
    }
    cycle++
  }
  const edits = generated.slice(0, 10).map(c => ({ capsule: { ...structuredClone(c), revision: c.revision + 1, text: { ...c.text, description: (c.text.description ?? '') + ' Updated during the S4 change-set measurement.' } }, replaces_revision: c.revision }))
  const change = { schema: 'capsuleer/change-set@1', id: `wg${hash.slice(0, 8)}.edit`, made_by: { kind: 'agent', id: 'worldgen' }, intent: 'Measure ten capsule replacements in one private trial.', base_world_revision: 0, check_only: true, put: edits, delete: [], text: {} }
  const types = {}
  for (const c of [...originals.values(), ...generated]) types[c.type.id] = (types[c.type.id] ?? 0) + 1
  return { documents, change, manifest: { format: 1, seed, capsules: size, baseline_capsules: baselineCount, generated_capsules: generated.length, profiles, types, packages_added: documents.length, change_capsules: edits.length } }
}

export function writeWorld(directory, size, seed = 'cas-s4') {
  const result = generate(size, seed)
  mkdirSync(directory, { recursive: true })
  if (readdirSync(directory).length) throw Error(`output directory must be empty: ${directory}`)
  const write = (name, value) => writeFileSync(join(directory, name), canonical(value) + '\n')
  result.documents.forEach((d, i) => write(`package-${String(i).padStart(4, '0')}.json`, d))
  write('change-ten.json', result.change)
  write('manifest.json', { ...result.manifest, inputs: result.documents.map((_, i) => `package-${String(i).padStart(4, '0')}.json`) })
  return result.manifest
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [size, output, seed = 'cas-s4', ...extra] = process.argv.slice(2)
  if (!size || !output || extra.length) throw Error('Usage: node tools/worldgen/generate.mjs N OUTPUT_DIRECTORY [SEED]')
  console.log(JSON.stringify(writeWorld(resolve(output), Number(size), seed)))
}
