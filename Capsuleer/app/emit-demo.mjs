// trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0036 ARC-0012 IMP-0012
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const app = fileURLToPath(new URL('.', import.meta.url)), repo = fileURLToPath(new URL('..', import.meta.url))
const args = ['run', '--offline', '-p', 'capsule-compiler', '--bin', 'capc', '--', 'emit', '--output', join(app, 'demo-image.json')]
const result = spawnSync('cargo', args, { cwd: repo, windowsHide: true, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
