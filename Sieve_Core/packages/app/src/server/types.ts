/** What the app's JSON API returns, shared by the server and the UI (no imports, so the UI can use it as it is). */

export interface Item {
  id: string;
  text: string;
  status: string;
  reason?: string;
  quote?: string;
  source?: { session: string; role: string; at: string };
  history?: { at: string; status: string; session: string; quote?: string }[];
  /** Answered, superseded, rejected, completed or dropped: left out of the brief. */
  settled: boolean;
  /** Who wrote the words it was filed from, as the brief says it ("the owner's", "author not recorded" …). */
  author?: string;
  /**
   * Why it is unsure: not every reading of the reading pass filed it, or made its last change (S59), and the tie-break
   * reading didn't settle it. Shown here; left out of the brief.
   */
  unsure?: string;
}

export interface BucketView {
  key: string;
  number: number;
  name: string;
  contains: string;
  statuses: string[];
  items: Item[];
  /** How many settled items are left out (when they aren't asked for). */
  settledCount: number;
  /** Where this bucket's content lives when it isn't kept as items. */
  note?: string;
}

export interface Overview {
  project: string;
  stateRoot: string;
  layers: { name: string; dir: string; files: string[] }[];
}

export interface RuleCheckView {
  what?: string;
  tools: string[];
  pattern?: string;
  /** The files it applies to, by a pattern's name. */
  paths?: string;
  /** The skill that keeps the rule once used in the session. */
  requires_skill?: string;
  allow?: string;
  except_paths?: string;
  action: string;
}

export interface RuleView {
  id: string;
  what: string;
  source: string;
  moments: string[];
  enabled: boolean;
  /** The layer that set `enabled`, when one did. */
  enabledBy: string | null;
  layers: string[];
  checks: RuleCheckView[];
  patterns: string[];
}

export interface PatternView {
  name: string;
  kind: "pattern" | "list";
  what: string;
  regex?: string;
  flags?: string;
  layers: string[];
  examples: { text: string; must: "match" | "not match" | "pass" | "hold"; pass: boolean }[];
  failures: string[];
}

export interface ClaudeRuleFile {
  file: string;
  rules: { id: string; line: number; section: string; text: string; applies: string | null; moments: string[] | null }[];
}

export interface RulesResponse {
  rules: RuleView[];
  patterns: PatternView[];
  claudeRules: ClaudeRuleFile[];
}

export interface SettingLine {
  path: string;
  value: string;
  layer: string;
}

export interface SettingsResponse {
  settings: SettingLine[];
  hooksLines: SettingLine[];
  removed: { path: string; layer: string; items: string[] }[];
  repo: { dir: string; settings: unknown; hooks: unknown };
  hooks: {
    command: string | null;
    events: { event: string; moment: string | null; parts: string[]; async: boolean; timeout_seconds: number | null }[];
  };
}

export interface ModelsResponse {
  roles: Record<string, unknown>;
  proxies: Record<string, unknown>;
  keys: Record<string, unknown>;
  providers: Record<string, { models: Record<string, unknown> }>;
  machines: Record<string, unknown>;
  connections: Record<string, unknown>;
  history: Record<string, unknown>[];
}

export interface SessionSummary {
  id: string;
  modified: string;
  actions: number;
  pending: boolean;
}

export interface SessionDetail {
  id: string;
  actions: Record<string, unknown>[];
  readback: unknown;
  reading: { offset: number | null; log: Record<string, unknown>[] };
  stopcheck: unknown;
  compaction: unknown;
  models: Record<string, unknown>[];
}

export interface CheckResponse {
  problems: string[];
  warnings: string[];
  layers: string[];
}

export interface SkillCountsView {
  suggested: number;
  used: number;
  ignored: number;
  stopped: number;
  turns_used: number;
  problems_when_used: number;
  turns_not: number;
  problems_when_not: number;
}

export interface SkillRow {
  name: string;
  description: string;
  source: "user" | "project" | "command" | "plugin";
  plugin: string | null;
  /** Claude may run it itself; otherwise only the owner, by typing it. */
  model_invocable: boolean;
  /** Allowed in this repo. */
  allowed: boolean;
  /** The layer that decides it: the one that set skills.list for a skill the list names, skills.mode's for the rest. */
  decidedBy: string;
  counts: SkillCountsView | null;
}

export interface SkillsResponse {
  enabled: boolean;
  mode: "all_except" | "only";
  list: string[];
  suggest: boolean;
  skills: SkillRow[];
  turns: { all: number; with_skill: number; problems_with_skill: number; without_skill: number; problems_without_skill: number; problems_unplaced: number };
  /** How problems are linked to turns: a link, not proof. */
  note: string;
}

export interface ExtensionRow {
  name: string;
  what: string;
  /** On in this repo. */
  enabled: boolean;
  /** Ships with Sieve, named by its folder, or not found. */
  source: "shipped" | "path" | "unknown";
  dir: string;
  /** The layer whose settings switched it; null when none mentions it (off). */
  switchedBy: "core" | "user" | "repo" | null;
  problems: string[];
  /** The numbers it counts (its extension.json `metrics`); null while it is off or counts none. */
  metrics: { name: string; value: number; what?: string }[] | null;
  /** Why some or all of its numbers couldn't be read. */
  metricsProblem?: string;
}

export interface ExtensionsResponse {
  extensions: ExtensionRow[];
}

export interface WriteResult {
  saved: boolean;
  problems: string[];
  warnings: string[];
  /** The file written, in the repo layer. */
  file: string;
  /** hooks.json changed: `sieve install` must run before Claude Code uses it. */
  install: boolean;
}
