// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 ARC-0015 IMP-0014 TST-0012
// Rebuild the checked CAS image from the repository root, then run its test capsules: node packages/cas/emit.mjs
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const files = readdirSync(new URL('./frame/', import.meta.url)).filter(name => name.endsWith('.json')).sort()
  .map(name => `packages/cas/frame/${name}`)
const args = ['run', '--offline', '-p', 'capsule-compiler', '--bin', 'capc', '--', 'emit', '--output', 'app/cas-image.json', ...files]
console.log(`cargo ${args.join(' ')}`)
const result = spawnSync('cargo', args, { cwd: root, windowsHide: true, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
// BRN-0130 O3: every build runs CAS's test capsules on the image it has just emitted, with stubbed effects; a test
// that doesn't pass fails the build.
if (process.exitCode === 0) {
  const tests = ['run', '--offline', '-q', '-p', 'capsule-runtime', '--bin', 'capt', '--', 'app/cas-image.json', 'cas.']
  console.log(`cargo ${tests.join(' ')}`)
  const ran = spawnSync('cargo', tests, { cwd: root, windowsHide: true, stdio: 'inherit' })
  if (ran.error) throw ran.error
  process.exitCode = ran.status ?? 1
}
