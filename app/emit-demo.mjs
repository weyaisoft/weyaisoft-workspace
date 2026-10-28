// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const app = fileURLToPath(new URL('.', import.meta.url)), repo = fileURLToPath(new URL('..', import.meta.url))
const cache = join(app, 'node_modules', '.cache')
mkdirSync(cache, { recursive: true })
const selected = mkdtempSync(join(cache, 'demo-schemas-'))
if (!selected.startsWith(cache + sep)) throw Error('Demo scratch root is outside the app cache.')
try {
  // capc always loads its schemas root's baseline. Select a complete example without importing
  // unrelated packages whose setting definitions the stage-one reader does not ship.
  for (const folder of ['schemas', 'catalogue', 'themes'])
    cpSync(join(repo, 'capsuleer-schemas', folder), join(selected, folder), { recursive: true })
  mkdirSync(join(selected, 'examples', 'valid'), { recursive: true })
  for (const file of ['logic-variables-select.json', 'text.en-GB.json'])
    cpSync(join(repo, 'capsuleer-schemas', 'examples', 'valid', file), join(selected, 'examples', 'valid', file))
  const args = ['run', '--offline', '-p', 'capsule-compiler', '--bin', 'capc', '--', 'emit', '--schemas', selected, '--output', join(app, 'demo-image.json')]
  const result = spawnSync('cargo', args, { cwd: repo, windowsHide: true, stdio: 'inherit' })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  rmSync(selected, { recursive: true, force: true })
}
