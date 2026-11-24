// trace: REQ-0007 REQ-0014 ARC-0004
// The agent's camera (sight.ts's Camera): a shot, and the box map when asked, of a world's running app, taken with
// app/shots.mjs in a hidden headless Chrome after the page has had a moment to settle its layout passes. The MCP server
// (server.ts) takes it for Claude Code's agent; the local handler beside the store (app/outside-server.mjs, /__cas/sight)
// takes it for the agent inside CAS (REQ-0014). The PNGs and box maps go in temp/agent-shots/; the steps file lives only
// while a shot is taken.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Refused } from './tools.ts'
import type { Camera, Taken } from './sight.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const SHOTS = join(ROOT, 'temp', 'agent-shots')
const stamp = () => {
  const d = new Date(), two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`
}
// app/shots.mjs, run hidden, with its exit code and what it wrote to stderr.
function runShots(args: string[]) {
  return new Promise<{ code: number | null; stderr: string }>((done, fail) => {
    const child = spawn(process.execPath, [join(ROOT, 'app', 'shots.mjs'), ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', fail)
    child.on('close', code => done({ code, stderr }))
  })
}

/** A camera on the app at the address address() gives (refused when no app runs for the world). */
export function shotsCamera(address: () => Promise<string>): Camera {
  return { async take({ name, width, height, boxes }): Promise<Taken> {
    const at = await address()
    mkdirSync(SHOTS, { recursive: true })
    const stem = `${stamp()}-${name}`, steps = join(SHOTS, `${stem}.steps.json`)
    writeFileSync(steps, JSON.stringify([{ name: stem, size: `${width}x${height}`,
      steps: [{ wait: 500 }, ...(boxes ? [{ boxes: stem }] : []), { shot: stem }] }]))
    let result
    try { result = await runShots(['--url', at, '--steps', steps, '--out', SHOTS]) } finally { rmSync(steps, { force: true }) }
    const lines = result.stderr.split(/\r?\n/).filter(Boolean)
    if (result.code !== 0) throw new Refused(`The screenshot tool failed:\n${lines.slice(-5).join('\n')}`)
    const mapPath = join(SHOTS, `${stem}.boxes.json`), png = join(SHOTS, `${stem}.png`)
    const bytes = readFileSync(png)
    return { png, picture: { size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') }, pageErrors: lines.filter(line => / (page|console) error: /.test(line)),
      ...(boxes ? { boxMap: { path: mapPath, map: JSON.parse(readFileSync(mapPath, 'utf8')) } } : {}) }
  } }
}
