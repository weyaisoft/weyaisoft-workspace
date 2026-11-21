/**
 * The Rules bucket (part 2 of the buckets and hook moments; docs/design/buckets.md, 1). Rules are what the written
 * rule files say: CLAUDE.md and the files it loads, the way Claude Code loads them (the user's global file, every
 * CLAUDE.md and CLAUDE.local.md from the root down to the project, and each file named with @path, up to five deep).
 * One rule is one line of such a file: a bullet, numbered item, paragraph or table row, with its wrapped lines joined.
 * A rule changes only when its file changes; each change is kept in rules-history.jsonl. When a rule applies and which
 * moment checks it are filled by the reading pass and kept while the rule's text stays the same.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, parse as parsePath, resolve } from "node:path";
import { save } from "./state.js";

export interface Rule {
  id: string;
  text: string;
  file: string;
  line: number;
  section: string;
  applies: string | null;
  moments: string[] | null;
}

const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);

/** The rules in one file's text. */
export function parseRules(text: string, file: string): Rule[] {
  const rules: Rule[] = [];
  const headings: string[] = [];
  let current: { lines: string[]; line: number } | null = null;
  let table: { headers: string[] } | null = null;
  let fence: string | null = null;
  let comment = false;
  const flush = () => {
    if (current) {
      const joined = current.lines.join(" ").replace(/\s+/g, " ").trim();
      if (joined) rules.push({ id: hash(`${file}\n${joined}`), text: joined, file, line: current.line, section: headings.filter(Boolean).join(" > "), applies: null, moments: null });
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
      rules.push({ id: hash(`${file}\n${row}`), text: row, file, line: number, section: headings.filter(Boolean).join(" > "), applies: null, moments: null });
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

/** Rebuilds the Rules bucket when a rule file has changed, keeping what was learned about unchanged rules. */
export function refreshRules(project: string, home: string, stateDir: string, now: string): { changed: boolean; added: number; removed: number; rules: Rule[] } {
  const bucketFile = join(stateDir, "buckets", "rules.json");
  const files = ruleFiles(project, home).map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const fingerprint = hash(files.map((f) => `${f.file}\n${f.text}`).join("\n\u0000"));
  let old: RulesBucket | null = null;
  try {
    old = JSON.parse(readFileSync(bucketFile, "utf8")) as RulesBucket;
  } catch {
    old = null;
  }
  if (old?.fingerprint === fingerprint) return { changed: false, added: 0, removed: 0, rules: old.rules };
  const known = new Map((old?.rules ?? []).map((r) => [r.id, r]));
  const rules = files.flatMap((f) => parseRules(f.text, f.file)).map((r) => {
    const before = known.get(r.id);
    return before ? { ...r, applies: before.applies, moments: before.moments } : r;
  });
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
