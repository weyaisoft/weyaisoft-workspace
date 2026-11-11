// trace: BRN-0008 BRN-0009 BRN-0010 BRN-0012 REQ-0006 REQ-0007 REQ-0008 REQ-0010 ARC-0006 IMP-0006
// trace: BRN-0005 REQ-0005 ARC-0005 IMP-0005
// Run the guard without a shell; any adapter failure denies the tool call.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../..');
const started = performance.now();
const runId = `guard-${Date.now()}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
let event = { hook_event_name: 'PreToolUse', session_id: 'invalid-input' };
let output;
let failure;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function denyOutput(kind) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Pre-tool guard could not verify this call (${kind}).`,
      additionalContext: `Guard run: ${runId}\nThe tool call is denied. Resolve the guard failure before retrying.`
    }
  };
}

try {
  const parsed = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!isObject(parsed) || parsed.hook_event_name !== 'PreToolUse'
      || typeof parsed.session_id !== 'string' || !parsed.session_id.trim()) {
    throw new Error('Invalid input');
  }
  // The host flag comes from the hook command line, never from hook input.
  event = { ...parsed, guard_run_id: runId,
    riker_host: (process.argv || []).includes('--host=claude') ? 'claude' : 'codex' };
} catch {
  failure = 'adapter_invalid_input';
}

if (!failure) {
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
  const worker = path.join(__dirname, 'pretool_guard.py');
  try {
    if (!fs.statSync(worker).isFile() || !fs.statSync(python).isFile()) {
      throw new Error('Missing worker');
    }
  } catch {
    failure = 'adapter_worker_unavailable';
  }
  if (!failure) {
    try {
      const result = spawnSync(python, [worker], {
        input: JSON.stringify(event), encoding: 'utf8', cwd: root,
        windowsHide: true, shell: false, timeout: 18000, maxBuffer: 1024 * 1024,
        env: { ...process.env, PYTHONUTF8: '1' }
      });
      if (result.error || result.status !== 0) {
        failure = result.error?.code === 'ETIMEDOUT'
          ? 'adapter_timeout' : 'adapter_process_failure';
      } else {
        output = JSON.parse(result.stdout);
        const specific = output?.hookSpecificOutput;
        if (!isObject(output) || !isObject(specific)
            || specific.hookEventName !== 'PreToolUse'
            || !['allow', 'deny'].includes(specific.permissionDecision)
            || typeof specific.permissionDecisionReason !== 'string'
            || !specific.permissionDecisionReason.trim()
            || typeof specific.additionalContext !== 'string') {
          throw new Error('Invalid output');
        }
        // Return only the checked protocol fields, not unchecked worker controls.
        output = { hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: specific.permissionDecision,
          permissionDecisionReason: specific.permissionDecisionReason,
          additionalContext: specific.additionalContext
        } };
      }
    } catch {
      failure ||= 'adapter_invalid_output';
    }
  }
}

// No request text, command, environment values, stderr or raw exception is logged.
const folder = path.join(root, 'temp', 'pretool-guard',
  crypto.createHash('sha256').update(event.session_id).digest('hex').slice(0, 24));
const auditPath = path.join(folder, `${runId}.json`);
let audit = {};
let auditDirectoryChecked = false;

function rejectRedirect(target) {
  let stat;
  try { stat = fs.lstatSync(target); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (stat.isSymbolicLink()) {
    throw new Error('Redirected audit path');
  }
}

// Windows refuses to replace a file that a concurrent hook is reading or
// replacing (shared last-run.json); retry briefly instead of denying the call.
function renameRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try { return fs.renameSync(from, to); } catch (error) {
      if (attempt >= 59 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.floor(Math.random() * 20));
    }
  }
}

function writeAtomic(target, value) {
  rejectRedirect(target);
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value) + '\n', { encoding: 'utf8', flag: 'wx' });
    renameRetry(temporary, target);
  } finally {
    // This temporary file belongs to this invocation only.
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function completedAudit() {
  return {
    ...audit,
    run_id: runId,
    event: 'PreToolUse',
    telemetry_version: 1,
    origin: ['hook', 'manual', 'benchmark'].includes(event.guard_origin) ? event.guard_origin : 'hook',
    utc: audit.utc || new Date().toISOString(),
    hook_elapsed_seconds: audit.metrics_enabled === false ? null : Number(((performance.now() - started) / 1000).toFixed(4)),
    failure_kind: failure || audit.failure_kind || null,
    decision: failure ? 'deny' : output.hookSpecificOutput.permissionDecision,
    adapter_permission_decision: failure ? 'deny' : output.hookSpecificOutput.permissionDecision,
    host_output_format: failure || output.hookSpecificOutput.permissionDecision === 'deny' ? 'explicit_deny' : 'context_only'
  };
}

try {
  let cursor = root;
  for (const part of path.relative(root, folder).split(path.sep)) {
    cursor = path.join(cursor, part);
    rejectRedirect(cursor);
  }
  fs.mkdirSync(folder, { recursive: true });
  auditDirectoryChecked = true;
  rejectRedirect(auditPath);
  try {
    const parsed = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    if (!isObject(parsed) || parsed.run_id !== runId) throw new Error('Invalid audit');
    audit = parsed;
  } catch {
    failure ||= 'guard_missing_or_invalid_audit';
  }
  audit = completedAudit();
  writeAtomic(auditPath, audit);
  writeAtomic(path.join(folder, 'last-run.json'), audit);
} catch {
  failure = 'audit_unavailable';
  // Preserve a denied result if the run audit is writable but the cursor is not.
  // If storage itself is unavailable, stdout still carries an explicit denial.
  if (auditDirectoryChecked) {
    try { writeAtomic(auditPath, completedAudit()); } catch {}
  }
}

if (failure) output = denyOutput(failure);
// Native PreToolUse accepts context-only continuation. Bare permissionDecision
// "allow" is invalid without updatedInput; never rewrite input just to permit it.
if (output.hookSpecificOutput.permissionDecision === 'allow') {
  output = { hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    additionalContext: output.hookSpecificOutput.additionalContext
  } };
}
process.stdout.write(JSON.stringify(output) + '\n');
