// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 TST-0025
// Ticket 1513 red acceptance gates. Stops at the first failure. From the repository root:
// node crates/capsule-runtime-wasm/tests/acceptance.mjs [--case build|native|wasm|docs|gates]
// No production manifest/source is supplied in the spec stage, so build/native fail on missing Cargo.toml,
// wasm fails on the missing module, and docs fails on the missing README. A missing wasm target is NOT a pass:
// install the task's required target and rerun. The implement stage supplies the cdylib/rlib manifest and README.
// For gates on a seat without its own validation venv, set CAPSULEER_PYTHON to the validation interpreter.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true })
  assert.ifError(result.error)
  assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
  return result.stdout
}
const existing = new Set('adler2 equivalent foldhash hashbrown indexmap itoa memchr miniz_oxide proc-macro2 quote serde serde_core serde_derive serde_json syn unicode-ident zmij'.split(' '))
const checks = {
  build() {
    run('cargo', ['build', '-p', 'capsule-runtime-wasm', '--target', 'wasm32-unknown-unknown', '--release', '--offline'])
    const metadata = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--offline']))
    const boundary = metadata.packages.find(p => p.name === 'capsule-runtime-wasm')
    assert(boundary)
    const lib = boundary.targets.find(t => t.kind.includes('cdylib'))
    assert(lib && lib.crate_types.includes('rlib'), 'native tests must call the same library')
    const packages = new Map(metadata.packages.map(p => [p.id, p]))
    const nodes = new Map(metadata.resolve.nodes.map(n => [n.id, n]))
    const seen = new Set()
    function visit(id) {
      if (seen.has(id)) return
      seen.add(id)
      const p = packages.get(id)
      if (p.source) assert(existing.has(p.name), `new third-party crate: ${p.name}`)
      for (const dependency of nodes.get(id).dependencies) visit(dependency)
    }
    visit(boundary.id)
  },
  native() { run('cargo', ['test', '--offline', '-p', 'capsule-runtime-wasm', '--test', 'abi', '--', '--test-threads=1']) },
  wasm() { run(process.execPath, ['crates/capsule-runtime-wasm/harness.mjs']) },
  docs() {
    const text = readFileSync(resolve(ROOT, 'crates/capsule-runtime-wasm/README.md'), 'utf8')
    for (const term of ['wasm32-unknown-unknown', '--offline', 'capsule-runtime-wasm', 'harness.mjs', 'cargo test']) assert(text.includes(term), `README missing ${term}`)
  },
  gates() {
    const local = resolve(ROOT, process.platform === 'win32' ? 'temp/traceability-venv/Scripts/python.exe' : 'temp/traceability-venv/bin/python')
    const python = process.env.CAPSULEER_PYTHON || (existsSync(local) ? local : process.platform === 'win32' ? null : 'python3')
    assert(python, 'set CAPSULEER_PYTHON to the validation environment interpreter')
    run('cargo', ['test', '--offline'])
    run(python, ['-B', 'scripts/validate_traceability.py', '--base', 'origin/main'])
  },
}
const option = process.argv.indexOf('--case')
const selected = option >= 0 ? [process.argv[option + 1]] : Object.keys(checks)
for (const name of selected) {
  assert(Object.hasOwn(checks, name), `unknown acceptance case ${name}`)
  checks[name]()
  console.log(`PASS runtime-wasm ${name}`)
}
