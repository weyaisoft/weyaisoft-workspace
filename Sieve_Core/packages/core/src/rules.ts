/**
 * The Rules bucket (part 2 of the buckets and hook moments; docs/design/buckets.md, 1). Rules are what the written
 * rule files say: CLAUDE.md and the files it loads, the way Claude Code loads them (the user's global file, every
 * CLAUDE.md and CLAUDE.local.md from the root down to the project, and each file named with @path, up to five deep).
 * One rule is one line of such a file: a bullet, numbered item, paragraph or table row, with its wrapped lines joined.
 * A rule changes only when its file changes; each change is kept in rules-history.jsonl.
 *
 * Each line also gets (buckets.md, 1; the reference's S12 and S35): its kind (a rule the agent must keep, a pointer to
 * where something is written, or a fact about the project), when it applies (a pointer or a fact never applies; a rule
 * always, or under the condition its words give: "before a commit", "on Windows"), the parts of Sieve that enforce it
 * (each core or switched-on extension rule whose `enforces` pattern matches its words), and the hook moments those
 * parts check it at. A rule no part enforces is listed as unenforced (`sieve rules`, `sieve check`): Claude Code loads
 * it, and nothing checks it. The patterns are the core's rules.* patterns in rules.json, each with its examples.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, parse as parsePath, resolve } from "node:path";
import { CORE_CONFIG, compile, loadConfig, type Config, type Pattern } from "./config.js";
import { save } from "./state.js";

export type RuleKind = "rule" | "pointer" | "fact";

export interface Rule {
  id: string;
  text: string;
  file: string;
  line: number;
  section: string;
  /** A rule the agent must keep, a pointer to where something is written, or a fact about the project. */
  kind: RuleKind;
  /** "never" for a pointer or a fact; for a rule "always", or the condition its words give. */
  applies: string | null;
  /** The hook moments that check it: those of the parts that enforce it; null when none does. */
  moments: string[] | null;
  /** The core and extension rules that enforce it; empty when nothing does (only Claude Code loading it). */
  enforced: string[];
}

const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);

type Patterns = Record<string, Pattern>;
let corePatterns: Patterns | null = null;
/** The core's own patterns, for reading rules without a project's config. */
function core(): Patterns {
  if (!corePatterns) corePatterns = (JSON.parse(readFileSync(join(CORE_CONFIG, "rules.json"), "utf8")) as { patterns: Patterns }).patterns;
  return corePatterns;
}
const re = (patterns: Patterns, name: string) => compile((patterns[name] ?? core()[name])!);

/** What kind of line a rule file's line is, and when it applies. */
export function classify(text: string, section: string, table: boolean, patterns: Patterns = core()): { kind: RuleKind; applies: string } {
  // Emphasis and code marks out; underscores stay (rule ids like done_means_checked).
  const plain = text.replace(/[*`]/g, "");
  const directive = re(patterns, "rules.kind_directive").test(plain);
  let kind: RuleKind;
  // A line that is neither clearly a pointer nor clearly a fact is a rule: shown as unenforced, rather than hidden as
  // one that never applies.
  if (re(patterns, "rules.kind_pointer").test(plain) && !directive) kind = "pointer";
  else if (table) kind = re(patterns, "rules.rule_section").test(section) && directive ? "rule" : "fact";
  else if (directive || re(patterns, "rules.rule_section").test(section)) kind = "rule";
  else kind = re(patterns, "rules.kind_fact").test(plain) ? "fact" : "rule";
  if (kind !== "rule") return { kind, applies: "never" };
  const when = re(patterns, "rules.applies_when").exec(plain);
  return { kind, applies: when ? when[0].replace(/[\s.,;:]+$/, "").trim() : "always" };
}

/** The core and switched-on extension rules whose `enforces` pattern matches a rule's words, and their moments. */
export function enforcement(config: Config | null, text: string): { enforced: string[]; moments: string[] | null } {
  if (!config) return { enforced: [], moments: null };
  const plain = text.replace(/[*`]/g, "");
  const by = (config.rules.rules ?? []).filter((r) => {
    const name = (r as { enforces?: string }).enforces;
    const p = name ? config.rules.patterns[name] : undefined;
    return r.enabled !== false && p && compile(p).test(plain);
  });
  const moments = [...new Set(by.flatMap((r) => r.moments ?? []))];
  return { enforced: by.map((r) => r.id), moments: moments.length ? moments : null };
}

/** The rules in one file's text, each with its kind and when it applies (not yet what enforces it: annotate()). */
export function parseRules(text: string, file: string, patterns?: Patterns): Rule[] {
  const rules: Rule[] = [];
  const headings: string[] = [];
  let current: { lines: string[]; line: number } | null = null;
  let table: { headers: string[] } | null = null;
  let fence: string | null = null;
  let comment = false;
  const flush = () => {
    if (current) {
      const joined = current.lines.join(" ").replace(/\s+/g, " ").trim();
      if (joined) {
        const section = headings.filter(Boolean).join(" > ");
        rules.push({ id: hash(`${file}\n${joined}`), text: joined, file, line: current.line, section, ...classify(joined, section, false, patterns), moments: null, enforced: [] });
      }
    }
    current = null;
  };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  lines.forEach((raw, i) => {
    const number = i + 1;
    const line = raw.trimEnd();
    if (fence) {
      if (line.trim().startsWith(fence)) fence = null;
      return;
    }
    if (comment) {
      if (line.includes("-->")) comment = false;
      return;
    }
    const fenceOpen = /^\s*(```|~~~)/.exec(line);
    if (fenceOpen) {
      flush();
      fence = fenceOpen[1]!;
      return;
    }
    if (/^\s*<!--/.test(line)) {
      flush();
      if (!line.includes("-->")) comment = true;
      return;
    }
    if (!line.trim()) {
      flush();
      table = null;
      return;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      table = null;
      const level = heading[1]!.length;
      headings.length = level;
      headings[level - 1] = heading[2]!.replace(/[*_`]/g, "").trim();
      return;
    }
    if (/^\s*\|/.test(line)) {
      flush();
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) return;
      if (!table) {
        table = { headers: cells };
        return;
      }
      const t: { headers: string[] } = table;
      const row = cells.map((c, j) => (t.headers[j] ? `${t.headers[j]}: ${c}` : c)).join("; ");
      const section = headings.filter(Boolean).join(" > ");
      rules.push({ id: hash(`${file}\n${row}`), text: row, file, line: number, section, ...classify(row, section, true, patterns), moments: null, enforced: [] });
      return;
    }
    if (/^\s*@\S+\s*$/.test(line)) {
      flush();
      return;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      current = { lines: [item[1]!], line: number };
      return;
    }
    if (current) current.lines.push(line.trim());
    else current = { lines: [line.trim()], line: number };
  });
  flush();
  return rules;
}

/** The files a rule file loads with @path: outside code, starting a word, and only those that exist. */
function imports(file: string, home: string): string[] {
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const found: string[] = [];
  for (const m of text.matchAll(/(?:^|\s)@([^\s`<>"']+)/g)) {
    const target = m[1]!.replace(/[.,;:)\]]+$/, "");
    const path = target.startsWith("~/") ? join(home, target.slice(2)) : resolve(dirname(file), target);
    try {
      if (statSync(path).isFile()) found.push(path);
    } catch {
      // not a file: an email, a package name or a missing path
    }
  }
  return found;
}

/** Every rule file in the order Claude Code loads them. */
export function ruleFiles(project: string, home: string): string[] {
  const out: string[] = [];
  const add = (file: string, depth: number) => {
    if (out.includes(file) || !existsSync(file) || depth > 5) return;
    out.push(file);
    for (const next of imports(file, home)) add(next, depth + 1);
  };
  add(join(home, ".claude", "CLAUDE.md"), 0);
  const dirs: string[] = [];
  for (let dir = resolve(project); ; dir = dirname(dir)) {
    dirs.unshift(dir);
    if (dir === parsePath(dir).root) break;
  }
  for (const dir of dirs) {
    add(join(dir, "CLAUDE.md"), 0);
    add(join(dir, "CLAUDE.local.md"), 0);
  }
  return out;
}

export interface RulesBucket {
  fingerprint: string;
  files: { file: string; hash: string }[];
  rules: Rule[];
}

/**
 * Each rule with what enforces it now and the moments that check it (the config can change while the rule files
 * don't: an extension switched on). A rule's `applies` or `moments` set by hand, or by an earlier reading, is kept.
 */
function annotate(config: Config | null, rules: Rule[], known: Map<string, Partial<Rule>>): Rule[] {
  return rules.map((r) => {
    const before = known.get(r.id);
    // A bucket written before kinds were kept: its rules are read now.
    const { kind, applies } = r.kind ? { kind: r.kind, applies: r.applies } : classify(r.text, r.section, false, config?.rules.patterns);
    const { enforced, moments } = enforcement(config, r.text);
    return { ...r, kind, applies: before?.applies ?? applies, moments: before?.moments ?? r.moments ?? moments, enforced };
  });
}

/** The project's config, for what enforces each rule; null when it can't be read (no rule is then shown as enforced). */
function configFor(project: string, home: string): Config | null {
  try {
    return loadConfig(project, { ...process.env, HOME: home, USERPROFILE: home });
  } catch {
    return null;
  }
}

/** Rebuilds the Rules bucket when a rule file has changed, keeping what was learned about unchanged rules. */
export function refreshRules(
  project: string,
  home: string,
  stateDir: string,
  now: string,
  config: Config | null = configFor(project, home),
): { changed: boolean; added: number; removed: number; rules: Rule[] } {
  const bucketFile = join(stateDir, "buckets", "rules.json");
  const files = ruleFiles(project, home).map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const fingerprint = hash(files.map((f) => `${f.file}\n${f.text}`).join("\n\u0000"));
  let old: RulesBucket | null = null;
  try {
    old = JSON.parse(readFileSync(bucketFile, "utf8")) as RulesBucket;
  } catch {
    old = null;
  }
  if (old?.fingerprint === fingerprint) return { changed: false, added: 0, removed: 0, rules: annotate(config, old.rules, new Map()) };
  const known = new Map((old?.rules ?? []).map((r) => [r.id, r]));
  const parsed = files.flatMap((f) => parseRules(f.text, f.file, config?.rules.patterns));
  // What was learned about a rule (applies, moments) is kept only where it was set apart from the patterns' reading.
  const learned = new Map(
    [...known].map(([id, r]) => {
      const fresh = parsed.find((p) => p.id === id);
      const set: Partial<Rule> = {};
      if (fresh && r.applies != null && r.applies !== fresh.applies) set.applies = r.applies;
      if (fresh && r.moments != null && JSON.stringify(r.moments) !== JSON.stringify(enforcement(config, r.text).moments)) set.moments = r.moments;
      return [id, set];
    }),
  );
  const rules = annotate(config, parsed, learned);
  const ids = new Set(rules.map((r) => r.id));
  const added = rules.filter((r) => !known.has(r.id));
  const removed = [...known.values()].filter((r) => !ids.has(r.id));
  save(bucketFile, { fingerprint, files: files.map((f) => ({ file: f.file, hash: hash(f.text) })), rules } satisfies RulesBucket);
  mkdirSync(dirname(bucketFile), { recursive: true });
  appendFileSync(
    join(stateDir, "buckets", "rules-history.jsonl"),
    `${JSON.stringify({ at: now, files: files.map((f) => ({ file: f.file, hash: hash(f.text) })), added: added.map((r) => r.text), removed: removed.map((r) => r.text) })}\n`,
  );
  return { changed: true, added: added.length, removed: removed.length, rules };
}
