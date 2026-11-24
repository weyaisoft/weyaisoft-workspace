/**
 * The known-faults count (owner, 2026-11-23, the fix plan's read-back item 4: "`sieve check` reports how many fault
 * tests are still marked as known failures. Sieve also refuses a reply saying Sieve works, or that all its faults are
 * fixed, while any remain.").
 *
 * A repo names the tests whose known-failure marks count (settings known_faults.paths: folders or files, relative to
 * the project folder); with none named, nothing is counted and the gate does nothing. A mark is a test call written
 * at the start of a line as vitest's (and jest's) known-failure form: `it.fails(`, `test.fails(`, or a local alias
 * of either (`const fails = process.env.AUDIT_RAW ? it : it.fails;`, then `fails(`). A mark in a comment, in a string
 * or in prose (a README) is not one. Each mark is named by the ids at the head of its title ("S30, S31: ..." is
 * "S30, S31"), or by its title when it has none.
 *
 * `sieve check` prints the count (cli); the records rules' Stop part (parts/records.ts, rule known_faults) sends back a
 * reply that claims the whole system works while any mark remains.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Config } from "./config.js";

export interface Mark {
  /** The file, relative to the project folder, with forward slashes. */
  file: string;
  line: number;
  title: string;
  /** The ids at the head of the title ("S73"), if any. */
  ids: string[];
  /** How the mark is named in a report: its ids, or its title. */
  name: string;
}

export interface KnownFaults {
  /** The paths the repo named (settings known_faults.paths). */
  paths: string[];
  marks: Mark[];
  /** Named paths that aren't there. */
  missing: string[];
}

/** The paths a repo names (settings known_faults.paths); empty when it names none. */
export function faultPaths(config: Config): string[] {
  const paths = (config.settings as { known_faults?: { paths?: unknown } }).known_faults?.paths;
  return Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string" && !!p.trim()) : [];
}

/** Source files that can hold tests: JavaScript and TypeScript in all their extensions. */
const CODE = /\.(?:[cm]?[jt]sx?)$/i;

function filesUnder(at: string): string[] {
  const stat = statSync(at);
  if (stat.isFile()) return [at];
  return readdirSync(at, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      if (e.name === "node_modules" || e.name.startsWith(".")) return [];
      const path = join(at, e.name);
      return e.isDirectory() ? filesUnder(path) : e.isFile() && CODE.test(e.name) ? [path] : [];
    });
}

const escape = (s: string) => s.replace(/[$]/g, "\\$&");
/** The ids at the head of a title: "S30, S31: ..." or "B12 and L44: ...". */
const HEAD_IDS = /^\s*([A-Z]{1,4}\d+[a-z]?(?:\s*(?:,|&|\band\b)\s*[A-Z]{1,4}\d+[a-z]?)*)\s*:/;

/** The known-failure marks in one file's text. */
export function marksIn(text: string, file: string): Mark[] {
  // A local alias: a name given a value that holds it.fails or test.fails (outside any quotes).
  const aliases = [...text.matchAll(/^[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^;\n"'`]*\b(?:it|test)\.fails\b/gm)].map((m) => escape(m[1]!));
  const heads = ["it\\.fails", "test\\.fails", ...aliases];
  const marker = new RegExp(`^[ \\t]*(?:${heads.join("|")})[ \\t]*\\(\\s*(?:(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1)?`, "gm");
  const out: Mark[] = [];
  for (const m of text.matchAll(marker)) {
    const title = (m[2] ?? "").replace(/\\(.)/g, "$1");
    const head = HEAD_IDS.exec(title);
    const ids = head ? (head[1]!.match(/[A-Z]{1,4}\d+[a-z]?/g) ?? []) : [];
    const line = text.slice(0, m.index).split("\n").length;
    out.push({ file, line, title, ids, name: ids.length ? ids.join(", ") : title || `${file}:${line}` });
  }
  return out;
}

/** The marks in the paths a repo names, read in the given project folder (the checkout the session works in). */
export function knownFaults(config: Config, project: string): KnownFaults {
  const paths = faultPaths(config);
  const marks: Mark[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    const at = resolve(project, p);
    if (!existsSync(at)) {
      missing.push(p);
      continue;
    }
    for (const f of filesUnder(at)) {
      if (seen.has(f)) continue;
      seen.add(f);
      let text: string;
      try {
        text = readFileSync(f, "utf8");
      } catch {
        continue;
      }
      marks.push(...marksIn(text, relative(project, f).replace(/\\/g, "/")));
    }
  }
  return { paths, marks, missing };
}

/** The marks as one line for a report: "1 test is still marked as a known failure (in a, b): S73 (file:line)". */
export function faultsLine(k: KnownFaults): string {
  const n = k.marks.length;
  const where = k.paths.join(", ");
  if (!n) return `no test is marked as a known failure (in ${where})${k.missing.length ? `; not found: ${k.missing.join(", ")}` : ""}.`;
  const list = k.marks.map((m) => `${m.name} (${m.file}:${m.line})`).join("; ");
  return `${n} ${n === 1 ? "test is" : "tests are"} still marked as a known failure (in ${where}): ${list}${k.missing.length ? `; not found: ${k.missing.join(", ")}` : ""}.`;
}
