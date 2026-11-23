/**
 * SemAtlas's units: the pieces of code that get lasting ids (docs/design/core-config.md, "SemAtlas as an extension").
 *
 * - TypeScript and JavaScript (.ts .tsx .mts .cts .js .jsx .mjs .cjs) are read with the TypeScript compiler's parser:
 *   functions, classes and their methods, constructors, getters, setters and function-valued properties, functions
 *   and classes held in constants, other constants that span more than one line, interfaces, type aliases, enums and
 *   namespaces (with what is inside them). A function inside a function is part of its parent, not a unit.
 * - Python (.py) is read by a small parser of Sieve's own (indentation, brackets and triple-quoted strings): module
 *   functions and classes, and the functions and classes directly inside a class. Unlike the reference, which used
 *   Python's own parser, it can't tell that a file has a syntax error; a broken Python file is read as best it can.
 * - Any other file has no units; it still gets a file-level id (map.ts).
 *
 * A unit's body is its lines after the line that names it, trimmed, leaving out blank lines and lines of brackets
 * alone, so a rename leaves the body as it was and a closing brace isn't counted as shared code. The reference's
 * identity contract does the same with a Python def line (reference-2026-11-20, experiment/sematlas44/sa_identity.py,
 * units_of); the brackets are Sieve's addition for languages with braces, where "}" would otherwise be in every body.
 */
import { createRequire } from "node:module";
import type * as TS from "typescript";

export interface Nth {
  /** Its place (1-based, by line) among the units with its name in its file. */
  i: number;
  n: number;
  /** The other same-named units' bodies. */
  siblings: string[][];
}

export interface Unit {
  /** Qualified by its parents: "Box.add". */
  name: string;
  /** The last part of the name: "add". */
  short: string;
  kind: string;
  /** First and last line, 1-based, inclusive. */
  span: [number, number];
  body: string[];
  /**
   * The line(s) that name it, trimmed and joined: its first line up to the line its name ends on ("export function
   * alpha(n: number): number {"). Compared without the name, it tells a rewrite under the same signature from unrelated
   * code that took the name (identity.ts). Absent on units made by hand (tests): no evidence either way.
   */
  head?: string;
  /** The parent's qualified name, for a unit inside another. */
  parent?: string;
  /** Present only when other units in the file have the same name. */
  nth?: Nth;
}

export type Language = "typescript" | "python";

export interface Parsed {
  language: Language | null;
  units: Unit[];
  /** The file doesn't parse (common mid-edit); its units may be wrong. */
  broken: boolean;
}

const TS_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

export function languageOf(path: string): Language | null {
  if (TS_EXT.test(path) && !/\.d\.[cm]?ts$/i.test(path)) return "typescript";
  if (/\.py$/i.test(path)) return "python";
  return null;
}

/** A line as it counts in a body: trimmed; nothing when it is blank or only brackets and separators. */
export function bodyLine(line: string): string {
  const trimmed = line.trim();
  return /^[\s{}()[\];,]*$/.test(trimmed) ? "" : trimmed;
}

function bodyOf(lines: string[], from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) {
    const line = bodyLine(lines[i - 1] ?? "");
    if (line) out.push(line);
  }
  return out;
}

function headOf(lines: string[], from: number, to: number): string {
  const out: string[] = [];
  for (let i = from; i <= to; i++) {
    const line = (lines[i - 1] ?? "").trim();
    if (line) out.push(line);
  }
  return out.join(" ");
}

function lineList(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Same-named units in one file: each one's place among them, by line (the reference's "nth"). */
function numberSiblings(units: Unit[]): Unit[] {
  const byName = new Map<string, Unit[]>();
  for (const u of units) byName.set(u.name, [...(byName.get(u.name) ?? []), u]);
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    same.sort((a, b) => a.span[0] - b.span[0]);
    same.forEach((u, i) => {
      u.nth = { i: i + 1, n: same.length, siblings: same.filter((v) => v !== u).map((v) => v.body) };
    });
  }
  return units;
}

export function unitsOf(path: string, text: string): Parsed {
  const language = languageOf(path);
  if (language === "typescript") return { language, ...typescriptUnits(path, text) };
  if (language === "python") return { language, units: numberSiblings(pythonUnits(text)), broken: false };
  return { language: null, units: [], broken: false };
}

// ------------------------------------------------------------------------------------------- TypeScript

let compiler: typeof TS | null = null;
/** Loaded only when a TypeScript or JavaScript file is read: it takes 30-80 ms (measured; see open-commitments.md). */
function ts(): typeof TS {
  compiler ??= createRequire(import.meta.url)("typescript") as typeof TS;
  return compiler;
}

function scriptKind(t: typeof TS, path: string): TS.ScriptKind {
  if (/\.tsx$/i.test(path)) return t.ScriptKind.TSX;
  if (/\.jsx$/i.test(path)) return t.ScriptKind.JSX;
  if (/\.[cm]?js$/i.test(path)) return t.ScriptKind.JS;
  return t.ScriptKind.TS;
}

function typescriptUnits(path: string, text: string): { units: Unit[]; broken: boolean } {
  const t = ts();
  const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path));
  const lines = lineList(text);
  const line = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  const units: Unit[] = [];

  const add = (node: TS.Node, name: string, kind: string, nameNode: TS.Node | undefined, parent?: string): Unit => {
    const start = line(node.getStart(source));
    const end = line(node.getEnd());
    const header = nameNode ? line(nameNode.getEnd()) : start;
    const full = parent ? `${parent}.${name}` : name;
    const head = headOf(lines, start, header);
    const unit: Unit = { name: full, short: name, kind, span: [start, end], body: bodyOf(lines, header + 1, end), head, ...(parent ? { parent } : {}) };
    units.push(unit);
    return unit;
  };
  const nameText = (name: TS.Node | undefined): string | null => {
    if (!name) return null;
    if (t.isIdentifier(name) || t.isPrivateIdentifier(name) || t.isStringLiteral(name) || t.isNumericLiteral(name)) return name.text;
    return name.getText(source);
  };
  const isFunctionValue = (node: TS.Node | undefined) => !!node && (t.isArrowFunction(node) || t.isFunctionExpression(node));

  const members = (cls: TS.ClassLikeDeclaration, parent: string) => {
    for (const member of cls.members) {
      if (t.isConstructorDeclaration(member) && member.body) add(member, "constructor", "constructor", member.getFirstToken(source), parent);
      else if (t.isMethodDeclaration(member) && member.body) add(member, nameText(member.name) ?? "?", "method", member.name, parent);
      else if (t.isGetAccessorDeclaration(member) && member.body) add(member, `get ${nameText(member.name)}`, "getter", member.name, parent);
      else if (t.isSetAccessorDeclaration(member) && member.body) add(member, `set ${nameText(member.name)}`, "setter", member.name, parent);
      else if (t.isPropertyDeclaration(member) && isFunctionValue(member.initializer)) add(member, nameText(member.name) ?? "?", "method", member.name, parent);
    }
  };

  const statements = (list: readonly TS.Statement[], parent?: string) => {
    for (const statement of list) {
      if (t.isFunctionDeclaration(statement)) {
        if (statement.body) add(statement, nameText(statement.name) ?? "default", "function", statement.name, parent);
      } else if (t.isClassDeclaration(statement)) {
        const unit = add(statement, nameText(statement.name) ?? "default", "class", statement.name, parent);
        members(statement, unit.name);
      } else if (t.isInterfaceDeclaration(statement)) {
        add(statement, statement.name.text, "interface", statement.name, parent);
      } else if (t.isTypeAliasDeclaration(statement)) {
        add(statement, statement.name.text, "type", statement.name, parent);
      } else if (t.isEnumDeclaration(statement)) {
        add(statement, statement.name.text, "enum", statement.name, parent);
      } else if (t.isModuleDeclaration(statement) && statement.body && t.isModuleBlock(statement.body)) {
        const unit = add(statement, nameText(statement.name) ?? "?", "namespace", statement.name, parent);
        statements(statement.body.statements, unit.name);
      } else if (t.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!t.isIdentifier(declaration.name)) continue;
          const init = declaration.initializer;
          // The statement, so `export const` is in the span; with several declarations, each its own.
          const node = statement.declarationList.declarations.length === 1 ? statement : declaration;
          if (isFunctionValue(init)) add(node, declaration.name.text, "function", declaration.name, parent);
          else if (init && t.isClassExpression(init)) members(init, add(node, declaration.name.text, "class", declaration.name, parent).name);
          else if (line(node.getStart(source)) !== line(node.getEnd())) add(node, declaration.name.text, "variable", declaration.name, parent);
        }
      }
    }
  };
  statements(source.statements);
  const diagnostics = (source as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  return { units: numberSiblings(units), broken: diagnostics.length > 0 };
}

// ----------------------------------------------------------------------------------------------- Python

interface Open {
  unit: Unit;
  indent: number;
  /** A function: what is inside it is its own body, not units. */
  isFunction: boolean;
  last: number;
}

function indentOf(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width++;
    else if (ch === "\t") width += 8 - (width % 8);
    else break;
  }
  return width;
}

/** The structure of each line: whether it starts inside a string or brackets left open by an earlier line. */
function pythonLines(lines: string[]): { continued: boolean }[] {
  const out: { continued: boolean }[] = [];
  let quote: string | null = null; // an open triple-quoted string
  let depth = 0;
  for (const line of lines) {
    out.push({ continued: quote !== null || depth > 0 });
    for (let i = 0; i < line.length; i++) {
      const ch = line[i] as string;
      if (quote) {
        if (ch === "\\") i++;
        else if (line.startsWith(quote, i)) {
          i += 2;
          quote = null;
        }
        continue;
      }
      if (ch === "#") break;
      if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
        quote = line.slice(i, i + 3);
        i += 2;
      } else if (ch === '"' || ch === "'") {
        for (i++; i < line.length && line[i] !== ch; i++) if (line[i] === "\\") i++;
      } else if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    }
  }
  return out;
}

const PY_UNIT = /^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/;

function pythonUnits(text: string): Unit[] {
  const lines = lineList(text);
  const shape = pythonLines(lines);
  const units: Unit[] = [];
  const open: Open[] = [];
  const close = (indent: number) => {
    while (open.length && (open.at(-1) as Open).indent >= indent) {
      const done = open.pop() as Open;
      done.unit.span[1] = done.last;
      units.push(done.unit);
    }
  };
  lines.forEach((line, index) => {
    const number = index + 1;
    const stripped = line.trim();
    if (!stripped || stripped.startsWith("#") || shape[index]?.continued) {
      if (stripped && open.length) for (const o of open) o.last = number;
      return;
    }
    const indent = indentOf(line);
    close(indent);
    for (const o of open) o.last = number;
    const match = PY_UNIT.exec(stripped);
    if (!match) return;
    const parent = open.at(-1);
    if (parent?.isFunction) return; // a def inside a function is part of it
    const short = match[2] as string;
    const kind = match[1] === "class" ? "class" : parent ? "method" : "function";
    const name = parent ? `${parent.unit.name}.${short}` : short;
    const unit: Unit = { name, short, kind, span: [number, number], body: [], head: stripped, ...(parent ? { parent: parent.unit.name } : {}) };
    open.push({ unit, indent, isFunction: match[1] === "def", last: number });
  });
  close(-1);
  for (const unit of units) unit.body = bodyOf(lines, unit.span[0] + 1, unit.span[1]);
  return units.sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);
}
