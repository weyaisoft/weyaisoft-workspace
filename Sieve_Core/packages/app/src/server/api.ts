/**
 * The app's read side: each view's data, read from the project's Sieve files through the core's own functions
 * (loadConfig for the merged layers, explainConfig for where each value came from, runExamples for the patterns,
 * checkConfig for the check, the Rules bucket's own parser). Nothing here writes, and nothing re-implements the
 * merging. Anything read from Sieve's state that looks like a secret is shown as <redacted> (the core's own
 * systems.secret_value pattern); systems.json holds only where keys are kept, which is shown as it is.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  groupLabel,
  checkConfig,
  explainConfig,
  FILES,
  layers,
  layersOf,
  loadBucket,
  loadConfig,
  parseRules,
  ruleFiles,
  runExamples,
  sessionFolder,
  stateRoot,
  type Config,
  type RulesBucket,
} from "sieve-core";
import type {
  BucketView,
  CheckResponse,
  ClaudeRuleFile,
  Item,
  ModelsResponse,
  Overview,
  PatternView,
  RulesResponse,
  RuleView,
  SessionDetail,
  SessionSummary,
  SettingsResponse,
} from "./types.js";

/**
 * The statuses the brief leaves out (brief.ts): the item is settled. A fixed or retracted problem is (2026-11-24); a
 * deferred task isn't: the owner put it off, and it is still to do.
 */
const SETTLED = new Set(["answered", "superseded", "rejected", "completed", "dropped", "fixed", "retracted"]);

/** Buckets whose content isn't kept as items, and where it is instead. */
const ELSEWHERE: Record<string, string> = {
  rules: "Read from CLAUDE.md and the files it loads: see Rules.",
  actions: "Kept in each session's after-tool record (actions.jsonl): see Sessions.",
  results_evidence: "Kept in each session's after-tool record (actions.jsonl), each result tied to its call: see Sessions.",
};

const rootOf = (project: string, config: Config, env: NodeJS.ProcessEnv) => stateRoot(project, config.settings.state_dir, env);

/** Every string in a value with anything secret-looking replaced, by the core's own pattern. */
function redactor(config: Config): <T>(value: T) => T {
  const found = config.rules.patterns["systems.secret_value"];
  if (!found) return <T>(value: T) => value;
  const secret = new RegExp(found.regex, found.flags.includes("g") ? found.flags : `${found.flags}g`);
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return value.replace(secret, "<redacted>");
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return value;
  };
  return <T>(value: T) => walk(value) as T;
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function readJsonl(path: string): Record<string, unknown>[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: Record<string, unknown>[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // a line still being written, or a broken one: left out
    }
  }
  return out;
}

export function getOverview(project: string, env: NodeJS.ProcessEnv): Overview {
  const config = loadConfig(project, env);
  return {
    project,
    stateRoot: rootOf(project, config, env),
    layers: layers(project, env).map((layer) => ({ name: layer.name, dir: layer.dir, files: FILES.filter((f) => existsSync(join(layer.dir, f))) })),
  };
}

export function getBuckets(project: string, env: NodeJS.ProcessEnv, settled: boolean): { buckets: BucketView[] } {
  const config = loadConfig(project, env);
  const root = rootOf(project, config, env);
  const redact = redactor(config);
  const buckets = Object.entries(config.buckets.buckets)
    .sort(([, a], [, b]) => a.number - b.number)
    .map(([key, bucket]): BucketView => {
      // A bucket kept elsewhere has a file of its own shape (the Rules bucket's holds rules, not items), so it is
      // not read as items; any other file without an items list reads as empty.
      const loaded = ELSEWHERE[key] ? [] : loadBucket(root, key);
      // Who wrote the words each item came from (author.ts); items filed before that was kept say "author not recorded";
      // the owner's approval of the agent's read-back wording says so (groupLabel).
      const all: Item[] = (Array.isArray(loaded) ? loaded : []).map((item) => ({ ...item, settled: SETTLED.has(item.status), author: groupLabel(item) }));
      const shown = settled ? all : all.filter((item) => !item.settled);
      return {
        key,
        number: bucket.number,
        name: bucket.name,
        contains: bucket.contains,
        statuses: bucket.statuses ?? [],
        items: shown,
        settledCount: all.length - shown.length,
        ...(ELSEWHERE[key] ? { note: ELSEWHERE[key] } : {}),
      };
    });
  return redact({ buckets });
}

export function getRules(project: string, env: NodeJS.ProcessEnv): RulesResponse {
  const config = loadConfig(project, env);
  const rules = config.rules.rules.map((rule): RuleView => {
    const r = rule as typeof rule & { patterns?: string[] };
    return {
      id: r.id,
      what: r.what,
      source: r.source,
      moments: r.moments ?? [],
      enabled: r.enabled !== false,
      enabledBy: config.origin[`rules.rules.${r.id}.enabled`] ?? null,
      layers: layersOf(config, `rules.rules.${r.id}`),
      checks: r.checks ?? [],
      patterns: r.patterns ?? [],
    };
  });

  const patterns = runExamples(config).map((result): PatternView => {
    const failed = new Set(result.failures);
    if (result.kind === "pattern") {
      const p = config.rules.patterns[result.name]!;
      return {
        name: result.name,
        kind: "pattern",
        what: p.what,
        regex: p.regex,
        flags: p.flags,
        layers: result.layers,
        examples: [
          ...(p.must_match ?? []).map((text) => ({ text, must: "match" as const, pass: !failed.has(`must match: ${text}`) })),
          ...(p.must_not_match ?? []).map((text) => ({ text, must: "not match" as const, pass: !failed.has(`must not match: ${text}`) })),
        ],
        failures: result.failures,
      };
    }
    const list = (config.rules.lists[result.name] ?? {}) as { what?: string; must_pass?: string[]; must_hold?: string[] };
    return {
      name: result.name,
      kind: "list",
      what: list.what ?? "",
      layers: result.layers,
      examples: [
        ...(list.must_pass ?? []).map((text) => ({ text, must: "pass" as const, pass: !failed.has(`must pass: ${text}`) })),
        ...(list.must_hold ?? []).map((text) => ({ text, must: "hold" as const, pass: !failed.has(`must hold: ${text}`) })),
      ],
      failures: result.failures,
    };
  });

  // The Rules bucket, parsed from the files as the hook does, without writing state; what the reading pass learned
  // about each rule (when it applies, which moment checks it) comes from the saved bucket.
  const home = env.HOME || env.USERPROFILE || homedir();
  const saved = readJsonFile(join(rootOf(project, config, env), "buckets", "rules.json")) as RulesBucket | null;
  const known = new Map((saved?.rules ?? []).map((r) => [r.id, r]));
  const claudeRules: ClaudeRuleFile[] = [];
  for (const file of ruleFiles(project, home)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const parsed = parseRules(text, file).map((r) => {
      const before = known.get(r.id);
      return { id: r.id, line: r.line, section: r.section, text: r.text, applies: before?.applies ?? r.applies, moments: before?.moments ?? r.moments };
    });
    claudeRules.push({ file, rules: parsed });
  }
  return { rules, patterns, claudeRules };
}

export function getSettings(project: string, env: NodeJS.ProcessEnv): SettingsResponse {
  const config = loadConfig(project, env);
  const repo = layers(project, env).find((l) => l.name === "repo")!;
  const momentOf = (event: string) => Object.entries(config.hooks.moments ?? {}).find(([, m]) => (m.events ?? []).includes(event))?.[0] ?? null;
  const events = Object.values(config.hooks.moments ?? {}).flatMap((m) => m.events ?? []);
  for (const event of Object.keys(config.hooks.parts ?? {})) if (!events.includes(event)) events.push(event);
  return {
    settings: explainConfig(config, "settings"),
    hooksLines: explainConfig(config, "hooks"),
    removed: config.removed,
    repo: { dir: repo.dir, settings: readJsonFile(join(repo.dir, "settings.json")), hooks: readJsonFile(join(repo.dir, "hooks.json")) },
    hooks: {
      command: config.hooks.command ?? null,
      events: events.map((event) => ({
        event,
        moment: momentOf(event),
        parts: config.hooks.parts?.[event] ?? [],
        async: config.hooks.events?.[event]?.async === true,
        timeout_seconds: config.hooks.events?.[event]?.timeout_seconds ?? config.hooks.timeout_seconds ?? null,
      })),
    },
  };
}

export function getModels(project: string, env: NodeJS.ProcessEnv): ModelsResponse {
  const config = loadConfig(project, env);
  const s = config.systems;
  const redact = redactor(config);
  return redact({
    roles: (s.roles ?? {}) as Record<string, unknown>,
    proxies: (s.proxies ?? {}) as Record<string, unknown>,
    keys: (s.keys ?? {}) as Record<string, unknown>,
    providers: (s.providers ?? {}) as Record<string, { models: Record<string, unknown> }>,
    machines: (s.machines ?? {}) as Record<string, unknown>,
    connections: (s.connections ?? {}) as Record<string, unknown>,
    history: readJsonl(join(rootOf(project, config, env), "models.jsonl")),
  });
}

function sessionIds(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== "buckets")
      .map((d) => d.name);
  } catch {
    return [];
  }
}

function latestChange(folder: string): number {
  let latest = 0;
  try {
    latest = statSync(folder).mtimeMs;
    for (const name of readdirSync(folder)) latest = Math.max(latest, statSync(join(folder, name)).mtimeMs);
  } catch {
    // a folder removed while reading it: its time so far
  }
  return latest;
}

export function getSessions(project: string, env: NodeJS.ProcessEnv): { sessions: SessionSummary[] } {
  const config = loadConfig(project, env);
  const root = rootOf(project, config, env);
  const sessions = sessionIds(root)
    .map((id) => {
      const folder = join(root, id);
      const readback = readJsonFile(join(folder, "readback.json")) as { pending?: unknown } | null;
      const modified = latestChange(folder);
      return { id, modified, actions: readJsonl(join(folder, "actions.jsonl")).length, pending: !!readback?.pending };
    })
    .sort((a, b) => b.modified - a.modified)
    .map((s) => ({ ...s, modified: new Date(s.modified).toISOString() }));
  return { sessions };
}

/** One session's record, or null when there is no such session (or the id names anything but a session folder). */
export function getSession(project: string, env: NodeJS.ProcessEnv, id: string): SessionDetail | null {
  const config = loadConfig(project, env);
  const root = rootOf(project, config, env);
  const folder = sessionFolder(root, id);
  if (basename(folder) !== id || id === "buckets" || !existsSync(folder) || !statSync(folder).isDirectory()) return null;
  const redact = redactor(config);
  const position = readJsonFile(join(folder, "reading.json")) as { offset?: number } | null;
  return redact({
    id,
    actions: readJsonl(join(folder, "actions.jsonl")),
    readback: readJsonFile(join(folder, "readback.json")),
    reading: { offset: typeof position?.offset === "number" ? position.offset : null, log: readJsonl(join(root, "reading.jsonl")).filter((l) => l.session === id) },
    stopcheck: readJsonFile(join(folder, "stopcheck.json")),
    compaction: readJsonFile(join(folder, "compaction.json")),
    models: readJsonl(join(root, "models.jsonl")).filter((l) => l.session === id),
  });
}

export function getCheck(project: string, env: NodeJS.ProcessEnv): CheckResponse {
  return checkConfig(project, env);
}
