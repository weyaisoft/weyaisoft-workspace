// trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
// trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
// Hidden Windows child; stdin/stdout implement the Codex and Claude Code command-hook protocol.
// Claude Code passes --host=claude so the brief fits its 10,000-character context cap.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const started = performance.now();
const runId = `run-${Date.now()}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
let event = { hook_event_name: 'UserPromptSubmit', session_id: 'invalid-input' };
let output, failure;
try {
  event = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!event || !['UserPromptSubmit', 'SessionStart'].includes(event.hook_event_name)) throw new Error('Invalid event');
  event.scout_run_id = runId;
  // The host flag comes from the hook command line, never from hook input.
  event.riker_host = process.argv.includes('--host=claude') ? 'claude' : 'codex';
  const python = (() => {
    // Fleet: resolve this seat's Python at run time; no machine paths are stored.
    const nodeFs = require('node:fs');
    const usable = (candidate) => { try { return Boolean(candidate) && nodeFs.statSync(candidate).isFile(); } catch { return false; } };
    if (usable(process.env.FLEET_PYTHON)) return process.env.FLEET_PYTHON;
    try {
      const configured = nodeFs.readFileSync(path.join(root, '.fleet', 'python'), 'utf8').split(/\r?\n/)[0].trim();
      if (usable(configured)) return configured;
    } catch { /* no seat configuration */ }
    for (const venv of ['fleet-venv', 'traceability-venv']) {
      const candidate = path.join(root, 'temp', venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      if (usable(candidate)) return candidate;
    }
    const names = process.platform === 'win32' ? ['python3.exe', 'python.exe'] : ['python3', 'python'];
    for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
      for (const name of names) {
        const candidate = path.join(directory, name);
        if (usable(candidate)) return candidate;
      }
    }
    return '';
  })();
  const result = spawnSync(python, [path.join(__dirname, 'memory_scout.py')], {
    input: JSON.stringify(event), encoding: 'utf8', cwd: root, windowsHide: true, shell: false,
    timeout: 18000, maxBuffer: 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1' }
  });
  if (result.error || result.status !== 0) {
    failure = result.error?.code === 'ETIMEDOUT' ? 'adapter_timeout' : 'adapter_process_failure';
    throw new Error('Process failed');
  }
  output = JSON.parse(result.stdout);
  if (typeof output.hookSpecificOutput?.additionalContext !== 'string') throw new Error('Invalid brief');
} catch {
  failure ||= 'adapter_invalid_output_or_input';
}
const eventName = ['UserPromptSubmit', 'SessionStart'].includes(event?.hook_event_name) ? event.hook_event_name : 'UserPromptSubmit';
// Merge into the Python audit, or create one if Python failed before writing.
// Never log request text, environment values, stderr or exception messages here.
try {
  const session = String(event?.session_id || 'manual');
  const folder = path.join(root, 'temp', 'memory-scout', crypto.createHash('sha256').update(session).digest('hex').slice(0, 24));
  let cursor = root;
  for (const part of path.relative(root, folder).split(path.sep)) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error('Redirected audit directory');
  }
  fs.mkdirSync(folder, { recursive: true });
  const auditPath = path.join(folder, runId + '.json');
  let audit = {};
  try { audit = JSON.parse(fs.readFileSync(auditPath, 'utf8')); } catch {}
  if (!audit.run_id && !failure) failure = 'scout_missing_audit';
  if (failure) {
    audit = { mode: 'local-fallback', failure_kind: failure, sources: [], manual_search_required: true,
      elapsed_seconds: (performance.now() - started) / 1000 };
  }
  Object.assign(audit, { run_id: runId, telemetry_version: 2, event: eventName,
    utc: audit.utc || new Date().toISOString(), origin: event?.scout_origin || 'hook',
    hook_elapsed_seconds: audit.metrics_enabled === false ? null : Number(((performance.now() - started) / 1000).toFixed(4)) });
  function writeAtomic(target, value) {
    const temporary = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(value) + '\n', 'utf8');
    // Windows refuses to replace a file a concurrent hook is reading or replacing; retry briefly.
    for (let attempt = 0; ; attempt += 1) {
      try { fs.renameSync(temporary, target); return; } catch (error) {
        if (attempt >= 59 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.floor(Math.random() * 20));
      }
    }
  }
  writeAtomic(auditPath, audit);
  writeAtomic(path.join(folder, 'last-run.json'), audit);
} catch {
  failure ||= 'audit_unavailable';
}
if (failure) {
  output = { hookSpecificOutput: { hookEventName: eventName, additionalContext:
    `Scout run: ${runId}\nMEMORY SCOUT unavailable (${failure}). Read the current records and search the repository directly. No retrieval result was verified.` } };
}
process.stdout.write(JSON.stringify(output) + '\n');
