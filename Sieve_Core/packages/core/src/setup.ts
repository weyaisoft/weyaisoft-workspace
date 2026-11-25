/**
 * `sieve setup` (owner, 2026-11-21): fills this repository's systems.json. It finds what it can (this machine, the
 * others named, reached over SSH, the cliproxy and its models, where keys are kept), then lists the questions left
 * for the owner, each one skippable. Model and effort for each role are chosen with the owner when Sieve is set up in
 * a repository. A key's value is read in memory to reach the cliproxy and never written anywhere.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkConfig } from "./check.js";
import { loadConfig, type Config } from "./config.js";
import { realPost, type Post } from "./models.js";
import { effortsFor, isSkipped, NOT_TEXT, readKey, textModels, type Connection, type KeyEntry, type Machine, type Systems } from "./systems.js";

/** What setup uses to look around; tests give their own. Every command runs hidden, with arguments, never a shell line. */
export interface Probe {
  home: string;
  platform: NodeJS.Platform;
  run(command: string, args: string[], timeoutMs?: number): string | null;
  get(url: string, headers: Record<string, string>, timeoutMs?: number): Promise<{ status: number; body: unknown } | null>;
  /** Asks the cliproxy about each model; without it, setup doesn't. */
  post?: Post;
}

export function defaultProbe(home: string): Probe {
  return {
    home,
    post: realPost,
    platform: process.platform,
    // No time limit of Sieve's own (owner, 2026-11-21); a caller may pass one.
    run(command, args, timeoutMs) {
      const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, ...(timeoutMs ? { timeout: timeoutMs } : {}), stdio: ["ignore", "pipe", "pipe"] });
      if (result.error) return null;
      return result.status === 0 || /hostname=/.test(result.stdout ?? "") ? (result.stdout ?? "") : null;
    },
    async get(url, headers, timeoutMs) {
      try {
        const response = await fetch(url, { headers, ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
        return { status: response.status, body: await response.json().catch(() => null) };
      } catch {
        return null;
      }
    },
  };
}

// Each prints key=value lines: what the machine is, its SSH hosts, and which cliproxy ports answer.
const SH = [
  'echo "hostname=$(hostname)"',
  'echo "os=$(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME") $(uname -r)"',
  "echo \"cpu=$(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | sed 's/^ *//')\"",
  'echo "cores=$(nproc)"',
  "echo \"ram_kb=$(awk '/MemTotal/{print $2}' /proc/meminfo)\"",
  // NVIDIA through nvidia-smi; otherwise each display card, named by lspci, with AMD's memory figure where it has one.
  "if command -v nvidia-smi >/dev/null 2>&1; then nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits 2>/dev/null | sed 's/^/gpu=/'; " +
    "else for d in /sys/class/drm/card[0-9] /sys/class/drm/card[0-9][0-9]; do [ -e \"$d/device/vendor\" ] || continue; " +
    "s=$(basename \"$(readlink -f \"$d/device\")\"); n=$(lspci -s \"$s\" 2>/dev/null | cut -d: -f3- | sed 's/^ *//'); " +
    "v=$(cat \"$d/device/mem_info_vram_total\" 2>/dev/null || echo 0); echo \"gpu=${n:-unknown}, $((v / 1048576))\"; done; fi",
  'echo "user=$(whoami)"',
  'echo "shell=$(basename "${SHELL:-sh}")"',
  "[ -f ~/.ssh/config ] && grep -iE '^[[:space:]]*(Host|HostName|User)[[:space:]]' ~/.ssh/config | sed 's/^/ssh=/'",
  "for p in 18317 8317; do c=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$p/v1/models); [ \"$c\" != 000 ] && echo \"proxy=$p:$c\"; done",
  "true",
].join("; ");

const PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$o=Get-CimInstance Win32_OperatingSystem; $c=Get-CimInstance Win32_Processor | Select-Object -First 1",
  '"hostname=$env:COMPUTERNAME"',
  '"os=$($o.Caption) $($o.Version)"',
  '"cpu=$($c.Name.Trim())"',
  '"cores=$($c.NumberOfLogicalProcessors)"',
  '"ram_kb=$($o.TotalVisibleMemorySize)"',
  // The display cards present, each with the memory its driver records (AdapterRAM stops at 4 GB).
  "$m=@{}; Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | ForEach-Object { $q=$_.'HardwareInformation.qwMemorySize'; if ($q -and $_.DriverDesc -and (-not $m[$_.DriverDesc] -or $m[$_.DriverDesc] -lt $q)) { $m[$_.DriverDesc]=[int64]$q } }",
  'Get-CimInstance Win32_VideoController | ForEach-Object { $b = if ($m[$_.Name]) { $m[$_.Name] } else { $_.AdapterRAM }; "gpu=$($_.Name), $([math]::Round($b/1MB))" }',
  '"user=$env:USERNAME"',
  '"shell=powershell"',
  "$f=\"$HOME\\.ssh\\config\"; if (Test-Path $f) { Get-Content $f | Where-Object { $_ -match '^\\s*(Host|HostName|User)\\s' } | ForEach-Object { \"ssh=$_\" } }",
  'foreach ($p in 18317,8317) { try { $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$p/v1/models"; "proxy=${p}:$($r.StatusCode)" } catch { if ($_.Exception.Response) { "proxy=${p}:$([int]$_.Exception.Response.StatusCode)" } } }',
].join("\n");

const encoded = (script: string) => Buffer.from(script, "utf16le").toString("base64");
const SSH = ["-o", "BatchMode=yes"];

interface Found {
  machine: Machine;
  ssh: { host: string; address?: string; user?: string }[];
  proxyPorts: number[];
}

function parse(out: string | null): Found | null {
  if (!out || !/^hostname=\S/m.test(out)) return null;
  const machine: Machine = { gpus: [] };
  const ssh: Found["ssh"] = [];
  const proxyPorts: number[] = [];
  for (const line of out.split(/\r?\n/)) {
    const at = line.indexOf("=");
    if (at < 0) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (!value) continue;
    if (key === "hostname") machine.hostname = value;
    else if (key === "os") machine.os = value;
    else if (key === "cpu") machine.cpu = value;
    else if (key === "cores") machine.cores = Number(value) || undefined;
    else if (key === "ram_kb") machine.ram_gb = Math.round(Number(value) / 1048576) || undefined;
    else if (key === "user") machine.user = value;
    else if (key === "shell") machine.shell = value;
    else if (key === "gpu") {
      // "name, MiB": anything else is a tool's message, not a GPU.
      const m = /^(.+?),\s*(\d+)\s*$/.exec(value);
      if (m) machine.gpus!.push({ name: m[1]!.trim(), vram_gb: Number(m[2]) > 0 ? Math.round(Number(m[2]) / 1024) : null });
    } else if (key === "ssh") {
      const m = /^\s*(Host|HostName|User)\s+(\S+)/i.exec(value);
      if (!m) continue;
      const word = m[1]!.toLowerCase();
      if (word === "host") ssh.push({ host: m[2]! });
      else if (ssh.length && word === "hostname") ssh[ssh.length - 1]!.address = m[2]!;
      else if (ssh.length && word === "user") ssh[ssh.length - 1]!.user = m[2]!;
    } else if (key === "proxy") {
      const port = Number(value.split(":")[0]);
      if (port) proxyPorts.push(port);
    }
  }
  return { machine, ssh, proxyPorts };
}

function network(address?: string): Connection["network"] {
  if (!address) return undefined;
  const parts = address.split(".").map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n))) {
    const [a, b] = parts as [number, number];
    if (a === 100 && b >= 64 && b <= 127) return "tailscale";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "lan";
    return "internet";
  }
  return "name";
}

function sshConfig(text: string): Found["ssh"] {
  return parse(`hostname=x\n${text.split(/\r?\n/).map((l) => `ssh=${l}`).join("\n")}`)!.ssh;
}

function addConnections(repo: Partial<Systems>, from: string, hosts: Found["ssh"]): void {
  repo.connections ??= {};
  for (const host of hosts) {
    if (/[*?]/.test(host.host)) continue;
    const entry: Connection = { from, ssh: host.host };
    if (host.address) entry.address = host.address;
    if (host.user) entry.user = host.user;
    const net = network(host.address);
    if (net) entry.network = net;
    repo.connections[`${from}->${host.host}`] = entry;
  }
}

const repoPath = (project: string) => join(project, ".sieve", "config", "systems.json");

function readRepo(project: string): Partial<Systems> & Record<string, unknown> {
  const path = repoPath(project);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

function writeRepo(project: string, value: object): void {
  const path = repoPath(project);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
}

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/;

// Where Claude Code keeps what it sends to the cliproxy: entries Sieve can read the same way.
const CLAUDE_KEYS: { suffix: string; field: string; read_with: string; header: (k: string) => Record<string, string> }[] = [
  { suffix: "claude-proxy-header", field: "env.ANTHROPIC_CUSTOM_HEADERS#X-Api-Key", read_with: "json-header", header: (k) => ({ "X-Api-Key": k }) },
  { suffix: "claude-auth-token", field: "env.ANTHROPIC_AUTH_TOKEN", read_with: "json", header: (k) => ({ Authorization: `Bearer ${k}` }) },
  { suffix: "claude-api-key", field: "env.ANTHROPIC_API_KEY", read_with: "json", header: (k) => ({ "X-Api-Key": k }) },
];

/**
 * What the cliproxy says about the models: each one's effort levels (asked with a level it can't know, which it
 * refuses by listing the valid ones, without calling the provider), and whether the models a role suggests or uses
 * run at all (a one-token call each).
 */
async function askModels(repo: Partial<Systems>, config: Config, post: Post, url: string, headers: Record<string, string>): Promise<void> {
  const entries = Object.values(repo.providers ?? {}).flatMap((p) => Object.entries(p.models));
  const chat = `${url}/v1/chat/completions`;
  for (const [id, entry] of entries) {
    if (NOT_TEXT.test(id)) continue;
    // max_tokens 1: this only asks the cliproxy to name the model's valid efforts, so the answer itself isn't wanted.
    const response = await post(chat, headers, { model: id, max_tokens: 1, messages: [{ role: "user", content: "." }], reasoning_effort: "sieve-probe" }, Infinity);
    const body = response?.body as { error?: { message?: string } } | null;
    const levels = /valid levels:\s*([a-z]+(?:\s*,\s*[a-z]+)*)/i.exec(body?.error?.message ?? "");
    if (response?.status === 400 && levels) {
      entry.efforts = levels[1]!.split(",").map((l) => l.trim());
      entry.efforts_from = "cliproxy";
    }
  }
  const roles = { ...config.systems.roles, ...(repo.roles ?? {}) };
  const wanted = new Set<string>();
  for (const role of Object.values(roles)) {
    for (const m of [role?.model, ...(role?.fallbacks ?? []).map((f) => f.model), ...(role?.suggest?.models ?? [])]) if (m) wanted.add(m);
  }
  for (const [id, entry] of entries) {
    if (!wanted.has(id)) continue;
    // max_tokens 1: this only asks whether the model answers at all, so one token is the whole need.
    const response = await post(chat, headers, { model: id, max_tokens: 1, messages: [{ role: "user", content: "Reply with one word." }] }, Infinity);
    if (response?.status === 200) delete entry.unavailable;
    else {
      const message = (response?.body as { error?: { message?: string } } | null)?.error?.message;
      entry.unavailable = response ? `${response.status}${message ? `: ${message}` : ""}` : "no answer";
    }
  }
}

/**
 * What the cliproxy's management interface says (owner, 2026-11-21: "it uses subscriptions or API but what tier
 * doesn't matter; it's either available or it isn't"): a model served by a sign-in is on a subscription, one served
 * by an API-key group is paid per use, and a subscription model with no sign-in available is unavailable. Account
 * names, sign-in files and plans are read in memory and never stored.
 */
async function readManagement(repo: Partial<Systems>, probe: Probe, url: string, key: string): Promise<void> {
  const headers = { authorization: `Bearer ${key}` };
  const base = `${url}/v8/management`;
  const entries = new Map(Object.values(repo.providers ?? {}).flatMap((p) => Object.entries(p.models)));
  const credentials = await probe.get(`${base}/credentials`, headers);
  const files = ((credentials?.body as { files?: unknown[] } | null)?.files ?? []) as { name?: string; disabled?: boolean; unavailable?: boolean }[];
  const counts = new Map<string, { available: number; total: number }>();
  for (const file of files) {
    if (!file?.name) continue;
    const served = await probe.get(`${base}/credentials/models?name=${encodeURIComponent(file.name)}`, headers);
    const ok = !file.disabled && !file.unavailable;
    for (const model of ((served?.body as { models?: { id?: string }[] } | null)?.models ?? [])) {
      if (!model?.id) continue;
      const c = counts.get(model.id) ?? { available: 0, total: 0 };
      c.total++;
      if (ok) c.available++;
      counts.set(model.id, c);
    }
  }
  for (const [id, c] of counts) {
    const entry = entries.get(id);
    if (!entry) continue;
    entry.billing = "subscription";
    entry.sign_ins = c;
    delete entry.api_group;
    if (c.available) delete entry.unavailable;
    else entry.unavailable = `every sign-in that serves it is unavailable (0 of ${c.total})`;
  }
  const groups = (await probe.get(`${base}/config/api-keys`, headers))?.body as Record<string, { name?: string; models?: { name?: string; alias?: string }[] }[]> | null;
  for (const list of Object.values(groups ?? {})) {
    for (const group of Array.isArray(list) ? list : []) {
      for (const model of group?.models ?? []) {
        const entry = entries.get(model?.alias || model?.name || "");
        if (!entry || entry.billing === "subscription") continue;
        entry.billing = "api";
        if (group.name) entry.api_group = group.name;
      }
    }
  }
}

export interface DetectResult {
  file: string;
  notes: string[];
}

export async function detect(project: string, env: NodeJS.ProcessEnv, probe: Probe, options: { remotes?: string[] } = {}): Promise<DetectResult> {
  const config = loadConfig(project, env);
  const repo = readRepo(project);
  const notes: string[] = [];
  repo.machines ??= {};
  repo.keys ??= {};
  repo.proxies ??= {};

  // This machine.
  const local = parse(probe.platform === "win32" ? probe.run("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(PS)]) : probe.run("bash", ["-c", SH]));
  const hostname = local?.machine.hostname ?? "this-machine";
  const known = Object.entries(repo.machines).find(([, m]) => m?.hostname?.toLowerCase() === hostname.toLowerCase());
  const here = known?.[0] ?? hostname.toLowerCase();
  if (local) repo.machines[here] = { ...repo.machines[here], ...local.machine };
  else notes.push("this machine: could not read its details");
  const sshFile = join(probe.home, ".ssh", "config");
  if (existsSync(sshFile)) addConnections(repo, here, sshConfig(readFileSync(sshFile, "utf8")));

  // The other machines, over SSH.
  for (const alias of options.remotes ?? repo.remotes ?? config.systems.remotes ?? []) {
    let found = parse(probe.run("ssh", [...SSH, alias, SH]));
    found ??= parse(probe.run("ssh", [...SSH, alias, `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded(PS)}`]));
    if (!found) {
      notes.push(`${alias}: not reachable over SSH (BatchMode, 8 seconds); its details were left as they were`);
      continue;
    }
    repo.machines[alias] = { ...repo.machines[alias], ...found.machine };
    addConnections(repo, alias, found.ssh);
    for (const port of found.proxyPorts) {
      const name = found.proxyPorts.length > 1 && port !== found.proxyPorts[0] ? `${alias}-${port}` : alias;
      repo.proxies[name] = { ...repo.proxies[name], machine: alias, url: `http://127.0.0.1:${port}`, key: repo.proxies[name]?.key ?? null };
    }
  }
  if (options.remotes) repo.remotes = options.remotes;

  // Where this machine keeps what reaches the cliproxy: Claude Code's settings, and the project's .env.
  const settings = join(probe.home, ".claude", "settings.json");
  const keyNames: { name: string; header: (k: string) => Record<string, string> }[] = [];
  for (const candidate of CLAUDE_KEYS) {
    const name = `${here}-${candidate.suffix}`;
    const entry: KeyEntry = { machine: here, file: "~/.claude/settings.json", field: candidate.field, read_with: candidate.read_with };
    if (existsSync(settings) && readKey({ keys: { [name]: entry } } as unknown as Systems, name, probe.home) !== null) {
      repo.keys[name] = { ...entry, ...(repo.keys[name]?.used_for ? { used_for: repo.keys[name]!.used_for } : {}) };
      keyNames.push({ name, header: candidate.header });
    }
  }
  const dotenv = join(project, ".env");
  if (existsSync(dotenv)) {
    for (const line of readFileSync(dotenv, "utf8").split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      if (m) repo.keys[`${here}-env-${m[1]}`] = { machine: here, file: dotenv, field: m[1]!, read_with: "dotenv", ...(repo.keys[`${here}-env-${m[1]}`]?.used_for ? { used_for: repo.keys[`${here}-env-${m[1]}`]!.used_for } : {}) };
    }
  }

  // The cliproxy on this machine, and the models it offers.
  let claudeUrl: unknown;
  try {
    claudeUrl = existsSync(settings) ? (JSON.parse(readFileSync(settings, "utf8")) as { env?: Record<string, unknown> }).env?.ANTHROPIC_BASE_URL : undefined;
  } catch {
    claudeUrl = undefined;
  }
  const urls = [claudeUrl, env.ANTHROPIC_BASE_URL, "http://127.0.0.1:18317", "http://127.0.0.1:8317"]
    .filter((u): u is string => typeof u === "string" && LOOPBACK.test(u))
    .map((u) => u.replace(/\/$/, ""));
  const lookup = { keys: repo.keys } as unknown as Systems;
  let listed = false;
  for (const url of [...new Set(urls)]) {
    const name = Object.values(repo.proxies).some((p) => p.machine === here && p.url !== url) ? `${here}-${url.split(":").pop()}` : here;
    let answered = false;
    for (const key of [...keyNames, null]) {
      const value = key ? readKey(lookup, key.name, probe.home) : null;
      const response = await probe.get(`${url}/v1/models`, value && key ? key.header(value) : {});
      if (!response) break;
      answered = true;
      const data = (response.body as { data?: { id?: string; owned_by?: string }[] } | null)?.data;
      if (response.status === 200 && Array.isArray(data)) {
        repo.proxies[name] = { ...repo.proxies[name], machine: here, url, key: key?.name ?? null };
        if (key) repo.keys[key.name]!.used_for = `the cliproxy at ${url}`;
        if (!listed) {
          const before = repo.providers ?? {};
          const providers: Systems["providers"] = {};
          for (const model of data) {
            if (!model?.id) continue;
            const owner = model.owned_by || "unknown";
            const old = before[owner]?.models?.[model.id];
            (providers[owner] ??= { ...before[owner], models: {} }).models[model.id] = old ?? {};
          }
          repo.providers = providers;
          listed = true;
          const managementKey = repo.proxies[name]!.management_key;
          const managementValue = managementKey ? readKey(lookup, managementKey, probe.home) : null;
          if (managementValue) await readManagement(repo, probe, url, managementValue);
          else if (managementKey) notes.push(`${url}: the cliproxy's management key (${managementKey}) could not be read`);
          if (probe.post) await askModels(repo, config, probe.post, url, value && key ? key.header(value) : {});
        }
        break;
      }
    }
    if (answered && !repo.proxies[name]) {
      repo.proxies[name] = { machine: here, url, key: null };
      notes.push(`${url}: the cliproxy answered but none of the keys found here opened it`);
    }
  }
  if (!listed) notes.push("no cliproxy on this machine listed its models; the providers were left as they were");

  writeRepo(project, repo);
  return { file: repoPath(project), notes };
}

export interface Question {
  path: string;
  question: string;
  suggestion: string | null;
  why: string | null;
  options: string[];
}

/** What is still unknown and not skipped, in the order to ask it. */
export function openQuestions(config: Config): Question[] {
  const s = config.systems;
  const set = (path: string) => (config.origin[`systems.${path}`] ?? "core") !== "core";
  const out: Question[] = [];
  const ask = (q: Question) => {
    if (!isSkipped(s, q.path)) out.push(q);
  };
  const hosts = [...new Set(Object.values(s.connections ?? {}).map((c) => c.ssh))];
  if (!set("remotes")) {
    ask({ path: "remotes", question: "Which other machines should Sieve describe? It reaches them over SSH.", suggestion: null, why: null, options: hosts });
  }
  for (const [name, machine] of Object.entries(s.machines ?? {})) {
    if (!machine?.purpose) ask({ path: `machines.${name}.purpose`, question: `What is ${name} used for?`, suggestion: null, why: null, options: [] });
  }
  for (const [name, proxy] of Object.entries(s.proxies ?? {})) {
    if (!proxy.tunnel_to && !proxy.management_key) {
      ask({
        path: `proxies.${name}.management_key`,
        question: `Where is the management key for the cliproxy on ${proxy.machine} (${proxy.url}) kept? A keys entry: a file and the field in it; the key itself is never stored.`,
        suggestion: null,
        why: "with it, Sieve reads from the cliproxy which models come through a subscription or API, and which are available",
        options: Object.keys(s.keys ?? {}),
      });
    }
    if (!proxy.key) {
      ask({
        path: `proxies.${name}.key`,
        question: `Where is the key for the cliproxy on ${proxy.machine} (${proxy.url}) kept? A file and the variable or field in it; the key itself is never stored.`,
        suggestion: null,
        why: "Sieve reads it in memory only when it calls that cliproxy",
        options: Object.keys(s.keys ?? {}),
      });
    }
  }
  const models = textModels(s);
  const stated = new Set(
    Object.values(s.providers ?? {}).flatMap((p) => Object.entries(p?.models ?? {}).filter(([, m]) => m?.efforts_from === "cliproxy").map(([id]) => id)),
  );
  for (const [name, family] of Object.entries(s.known_efforts ?? {})) {
    if (family.confirmed) continue;
    let matches: string[] = [];
    try {
      matches = models.filter((m) => !stated.has(m) && new RegExp(family.match).test(m));
    } catch {
      continue;
    }
    if (!matches.length) continue;
    ask({
      path: `known_efforts.${name}.confirmed`,
      question: `Do models like ${matches.join(", ")} offer these effort levels: ${family.levels.join(", ")}? (${family.source})`,
      suggestion: "true",
      why: "the cliproxy doesn't list effort levels, so these come from the tools that use them",
      options: ["true"],
    });
  }
  for (const [name, role] of Object.entries(s.roles ?? {})) {
    const suggest = role.suggest;
    const offered = (suggest?.models ?? []).filter((m) => models.includes(m));
    if (!role.model) {
      ask({
        path: `roles.${name}.model`,
        question: `Which model should do Sieve's ${name} job? ${role.what}`,
        suggestion: offered[0] ?? null,
        why: suggest ? `${suggest.why}; suggested effort: ${suggest.effort}` : null,
        options: models,
      });
      continue;
    }
    const levels = effortsFor(s, role.model);
    if (!role.effort && levels.length && !set(`roles.${name}.effort`)) {
      ask({
        path: `roles.${name}.effort`,
        question: `Which effort level should ${role.model} use for the ${name} job?`,
        suggestion: suggest && levels.includes(suggest.effort) ? suggest.effort : (levels[0] ?? null),
        why: suggest?.why ?? null,
        options: levels,
      });
      continue;
    }
    if (!(role.fallbacks ?? []).length && !set(`roles.${name}.fallbacks`)) {
      const fallbacks = offered
        .filter((m) => m !== role.model)
        .map((model) => {
          const own = effortsFor(s, model);
          return { model, effort: role.effort && own.includes(role.effort) ? role.effort : (own[0] ?? null) };
        });
      ask({
        path: `roles.${name}.fallbacks`,
        question: `If ${role.model} fails for the ${name} job, which models should Sieve try next, in order? Every switch is announced. After the last, it ${role.when_all_fail === "patterns" ? "uses the patterns" : "skips the step"} and says so.`,
        suggestion: JSON.stringify(fallbacks),
        why: "a list of {model, effort}; [] for none",
        options: models,
      });
    }
  }
  return out;
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split(".");
  let at = target;
  for (const key of keys.slice(0, -1)) {
    if (!at[key] || typeof at[key] !== "object" || Array.isArray(at[key])) at[key] = {};
    at = at[key] as Record<string, unknown>;
  }
  at[keys[keys.length - 1]!] = value;
}

function systemsProblems(project: string, env: NodeJS.ProcessEnv): string[] {
  return checkConfig(project, env).problems.filter((p) => p.startsWith("systems"));
}

function writeChecked(project: string, env: NodeJS.ProcessEnv, change: (repo: Record<string, unknown>) => void): { problems: string[] } {
  const path = repoPath(project);
  const before = existsSync(path) ? readFileSync(path, "utf8") : null;
  const known = new Set(systemsProblems(project, env));
  const repo = readRepo(project);
  change(repo);
  writeRepo(project, repo);
  const problems = systemsProblems(project, env).filter((p) => !known.has(p));
  if (problems.length) {
    if (before === null) rmSync(path, { force: true });
    else writeFileSync(path, before);
  }
  return { problems };
}

/** Records the owner's answer at a path in systems.json: JSON when it parses as JSON, else the text. */
export function answer(project: string, env: NodeJS.ProcessEnv, path: string, text: string): { problems: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = text;
  }
  if (path === "remotes" && typeof value === "string") value = value.split(/[\s,]+/).filter(Boolean);
  return writeChecked(project, env, (repo) => setPath(repo, path, value));
}

/** Records that the owner skipped a question, or everything under a path. */
export function skip(project: string, env: NodeJS.ProcessEnv, path: string): { problems: string[] } {
  return writeChecked(project, env, (repo) => {
    const skipped = Array.isArray(repo.skipped) ? (repo.skipped as string[]) : [];
    if (!skipped.includes(path)) skipped.push(path);
    repo.skipped = skipped;
  });
}
