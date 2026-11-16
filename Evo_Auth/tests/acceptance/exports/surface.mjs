// The release surface: check:api and the wire snapshots (review 21 A1, A2, Q10 and Q18; IMP-0129, TST-0251). Node built-ins
// only. check-exports.mjs and scripts/release.mjs both use this module, so the two read and judge the surface the same way.
//
// What is read, each from its one source:
//   api    every package's entry points (its exports map), and for each exported name its kind and its full declaration
//          text, read from the built .d.ts files. The text is the declaration as written, with export, declare and the
//          comments taken out and the spacing made single, followed by the text of every declaration it names that the
//          entry point does not export itself (a helper type of its options, say), so a change inside one shows too.
//          Kinds: value (a function or a variable), type (an interface or a type alias), class, enum, namespace, and
//          re-export for a name taken from another package; a name with two kinds (a value and a type) has both.
//   wire   from the built packages: the cookies (COOKIE_TABLE in core), the routes (routeTable() in core), the error codes
//          and their statuses (ERROR_CODES), the settings and their defaults (SETTINGS, which the configuration reference
//          is generated from), the variables and the roles that require them (ENV_VARIABLES), the email template keys
//          (EMAIL_MESSAGE_TYPES), the access token's claims (TOKEN_CLAIMS, o included), the localization keys and the admin strings'
//          keys in @evo-auth/react, the custom properties and class names of its styles.css (by pattern), and the webhook
//          event names (WEBHOOK_EVENT_TYPES in @evo-auth/server).
//
// What counts against a release snapshot (each problem is one line, `<kind>: <what>`, with the name the CHANGELOG entry
// must give):
//   package-removed, entry-removed, export-removed, export-rekinded     breaking; listed under ### Breaking changes
//   declaration-changed                                                 listed under ### Breaking changes with its upgrade
//                                                                       steps, or under ### Changed marked "not breaking"
//   cookie-removed, cookie-changed (name, prefix, Path or SameSite), route-removed (a path, or a method of one),
//   route-changed (the switches that list it), error-code-removed, error-status-changed, setting-removed, setting-default-changed, variable-removed,
//   variable-now-required, email-template-removed, claim-removed, localization-key-removed, admin-string-removed,
//   css-property-removed, css-class-removed, webhook-event-removed       breaking; listed under ### Breaking changes
// Anything added is not a problem. What the comparison cannot see is written in docs/upgrading.md: behaviour behind an
// unchanged declaration, a type reached only through import("..."), and the command line's flags.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const SNAPSHOT_FORMAT = 1;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// ---- the packages a release ships ----

/**
 * The packages a release ships, read from the workspace: every member that pnpm-workspace.yaml's packages list names and
 * whose package.json is not private, as [folder relative to treeRoot, package name], @evo-auth/core first and the rest by
 * name. A pattern is a folder or a folder followed by /*; any other form is refused rather than guessed at.
 */
export function workspacePackages(treeRoot) {
  const file = join(treeRoot, "pnpm-workspace.yaml");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error("pnpm-workspace.yaml could not be read");
  }
  const patterns = [];
  let inList = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^packages:\s*$/.test(line)) {
      inList = true;
      continue;
    }
    if (!inList || /^\s*(#.*)?$/.test(line)) continue;
    const item = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (item === null) {
      if (!/^\s/.test(line)) inList = false;
      continue;
    }
    patterns.push(item[1].replace(/^(["'])(.*)\1$/, "$2"));
  }
  if (patterns.length === 0) throw new Error("pnpm-workspace.yaml lists no packages");
  const folders = [];
  for (const pattern of patterns) {
    if (/^[\w.-]+(\/[\w.-]+)*\/\*$/.test(pattern)) {
      const parent = pattern.slice(0, -2);
      if (!existsSync(join(treeRoot, parent))) continue;
      for (const entry of readdirSync(join(treeRoot, parent), { withFileTypes: true })) if (entry.isDirectory()) folders.push(`${parent}/${entry.name}`);
    } else if (/^[\w.-]+(\/[\w.-]+)*$/.test(pattern)) folders.push(pattern);
    else throw new Error(`pnpm-workspace.yaml lists "${pattern}", a pattern this script does not read (a folder, or a folder followed by /*)`);
  }
  const packages = [];
  for (const folder of folders) {
    const manifestPath = join(treeRoot, folder, "package.json");
    if (!existsSync(manifestPath)) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      throw new Error(`${folder}/package.json is not valid JSON`);
    }
    if (manifest.private === true) continue;
    if (typeof manifest.name !== "string" || manifest.name === "") throw new Error(`${folder}/package.json has no name`);
    packages.push([folder, manifest.name]);
  }
  const CORE = "@evo-auth/core";
  return packages.sort(([, a], [, b]) => (a === CORE ? -1 : b === CORE ? 1 : a < b ? -1 : a > b ? 1 : 0));
}

// ---- declaration files: comments out, statements split ----

// The index just past the string or template literal that starts at i. A template literal's ${ } may hold braces.
function literalEnd(text, i) {
  const quote = text[i];
  let j = i + 1;
  if (quote !== "`") {
    while (j < text.length && text[j] !== quote && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
    return j + 1;
  }
  let inner = 0;
  while (j < text.length) {
    if (text[j] === "\\") j += 2;
    else if (inner === 0 && text[j] === "`") break;
    else if (text[j] === "$" && text[j + 1] === "{") {
      inner++;
      j += 2;
    } else if (inner > 0 && text[j] === "}") {
      inner--;
      j++;
    } else j++;
  }
  return j + 1;
}

// The text with every comment replaced by a space; string and template literals are kept whole.
export function stripComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      out += " ";
    } else if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else if (c === '"' || c === "'" || c === "`") {
      const end = literalEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const BLOCK_START = /^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:interface|class|enum|const\s+enum|namespace|module|global)\b|^declare\s+global\b/;

// Whether a block's header has closed every type parameter list it opened: a brace inside `<T = {}>` or
// `<T extends { id: string }>` is a type, not the body. The `>` of `=>` closes nothing.
const anglesClosed = (header) => (header.match(/</g) ?? []).length === (header.match(/(?<!=)>/g) ?? []).length;

// The top-level statements of a comment-free declaration file, each as its text. A statement ends at a semicolon outside
// brackets, or at the brace that closes the body of an interface, class, enum or namespace.
export function splitStatements(text) {
  const statements = [];
  let start = 0;
  let depth = 0;
  let openedAt = 0;
  let i = 0;
  const flush = (end) => {
    const statement = text.slice(start, end).trim();
    if (statement !== "") statements.push(statement);
    start = end;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      i = literalEnd(text, i);
      continue;
    }
    if (c === "(" || c === "[" || c === "{") {
      if (depth === 0) openedAt = i;
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth--;
      const header = text.slice(start, openedAt);
      if (c === "}" && depth === 0 && BLOCK_START.test(header.trim()) && anglesClosed(header)) {
        // an interface, class, enum or namespace body closed; a type alias's object type ends at its semicolon
        let j = i + 1;
        while (j < text.length && /[ \t]/.test(text[j])) j++;
        if (text[j] === ";") j++;
        flush(j);
        i = j;
        continue;
      }
    } else if (c === ";" && depth === 0) {
      flush(i + 1);
      i++;
      continue;
    }
    i++;
  }
  flush(text.length);
  return statements;
}

const oneLine = (text) => text.replace(/\s+/g, " ").replace(/\s*([(){}[\],;:<>|&=?])\s*/g, "$1").trim();

const KIND_OF = {
  function: "value",
  const: "value",
  let: "value",
  var: "value",
  class: "class",
  interface: "type",
  type: "type",
  enum: "enum",
  "const enum": "enum",
  namespace: "namespace",
  module: "namespace",
};

const DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(function\*?|const\s+enum|const|let|var|class|interface|type|enum|namespace|module)\s+([A-Za-z_$][\w$]*)/;
const NAMED = /^export\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s*["']([^"']+)["'])?\s*;?$/;
const STAR = /^export\s+(?:type\s+)?\*\s+from\s*["']([^"']+)["']\s*;?$/;
const STAR_AS = /^export\s+(?:type\s+)?\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']\s*;?$/;
const IMPORT = /^import\s+(?:type\s+)?([\s\S]*?)\s+from\s*["']([^"']+)["']\s*;?$/;

// One declaration file, read into what it declares, imports and exports.
function readFileModel(file) {
  const model = { file, decls: new Map(), exported: new Set(), named: [], stars: [], starsAs: [], imports: new Map(), defaultText: null };
  let text;
  try {
    text = stripComments(readFileSync(file, "utf8"));
  } catch {
    model.missing = true;
    return model;
  }
  for (const statement of splitStatements(text)) {
    const flat = statement.replace(/\s+/g, " ");
    let match;
    if ((match = IMPORT.exec(flat)) !== null) {
      const [, clause, from] = match;
      const braces = /\{([^}]*)\}/.exec(clause);
      if (braces !== null) {
        for (const item of braces[1].split(",")) {
          const cleaned = item.trim().replace(/^type\s+/, "");
          if (cleaned === "") continue;
          const [imported, local = imported] = cleaned.split(/\s+as\s+/).map((part) => part.trim());
          model.imports.set(local, { from, imported });
        }
      }
      const star = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
      if (star !== null) model.imports.set(star[1], { from, imported: "*" });
      const plain = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.trim());
      if (plain !== null && plain[1] !== "type") model.imports.set(plain[1], { from, imported: "default" });
    } else if ((match = STAR_AS.exec(flat)) !== null) {
      model.starsAs.push({ name: match[1], from: match[2] });
    } else if ((match = STAR.exec(flat)) !== null) {
      model.stars.push(match[1]);
    } else if ((match = NAMED.exec(flat)) !== null) {
      for (const item of match[1].split(",")) {
        const cleaned = item.trim().replace(/^type\s+/, "");
        if (cleaned === "") continue;
        const [local, exported = local] = cleaned.split(/\s+as\s+/).map((part) => part.trim());
        model.named.push({ local, exported, from: match[2] });
      }
    } else if (/^export\s+default\s+/.test(flat) && DECLARATION.exec(flat) === null) {
      model.defaultText = oneLine(flat.replace(/^export\s+default\s+/, ""));
    } else if (/^export\s*=/.test(flat)) {
      model.defaultText = oneLine(flat);
    } else if ((match = DECLARATION.exec(flat)) !== null) {
      const keyword = match[1].replace(/\s+/g, " ").replace("function*", "function");
      const name = match[2];
      const body = oneLine(statement.replace(/^export\s+/, "").replace(/^default\s+/, "").replace(/^declare\s+/, ""));
      const list = model.decls.get(name) ?? [];
      list.push({ kind: KIND_OF[keyword], text: body });
      model.decls.set(name, list);
      if (/^export\s/.test(flat)) model.exported.add(name);
      if (/^export\s+default\s/.test(flat)) model.exported.add("default");
    }
  }
  return model;
}

// The declaration file a relative module specifier names, or null for a package name or a file that is not there.
function resolveSpecifier(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(from), specifier);
  const candidates = [base.replace(/\.js$/, ".d.ts"), base.replace(/\.mjs$/, ".d.mts"), `${base}.d.ts`, join(base, "index.d.ts")];
  return candidates.find((path) => existsSync(path)) ?? null;
}

// Reads the declarations reachable from entry files, sharing what was read between entry points of one package.
class DeclarationReader {
  constructor() {
    this.models = new Map();
    this.exportCache = new Map();
  }

  model(file) {
    let model = this.models.get(file);
    if (model === undefined) {
      model = readFileModel(file);
      this.models.set(file, model);
    }
    return model;
  }

  // What a file exports: exported name -> { file, name } of the declaration, { external } or { namespace: file }.
  exportsOf(file, visiting = new Set()) {
    const cached = this.exportCache.get(file);
    if (cached !== undefined) return cached;
    if (visiting.has(file)) return new Map();
    visiting.add(file);
    const model = this.model(file);
    const out = new Map();
    const target = (specifier, imported) => {
      const path = resolveSpecifier(file, specifier);
      if (path === null) return { external: `${specifier}:${imported}` };
      if (imported === "*") return { namespace: path };
      return this.exportsOf(path, visiting).get(imported) ?? { missing: `${relative(dirname(file), path)}:${imported}` };
    };
    for (const name of model.exported) out.set(name, { file, name });
    if (model.defaultText !== null) out.set("default", { file, name: "default", text: model.defaultText });
    for (const { local, exported, from } of model.named) {
      if (from !== undefined) out.set(exported, target(from, local));
      else if (model.decls.has(local)) out.set(exported, { file, name: local });
      else if (model.imports.has(local)) {
        const imported = model.imports.get(local);
        out.set(exported, target(imported.from, imported.imported));
      } else out.set(exported, { missing: local });
    }
    for (const { name, from } of model.starsAs) out.set(name, target(from, "*"));
    for (const from of model.stars) {
      const path = resolveSpecifier(file, from);
      if (path === null) continue;
      for (const [name, value] of this.exportsOf(path, visiting)) if (name !== "default" && !out.has(name)) out.set(name, value);
    }
    visiting.delete(file);
    this.exportCache.set(file, out);
    return out;
  }

  // The declarations a name in a file stands for: [{ file, name, kind, text }], following imports.
  resolveName(file, name, depth = 0) {
    if (depth > 20) return [];
    const model = this.model(file);
    if (model.decls.has(name)) return model.decls.get(name).map((decl) => ({ file, name, ...decl }));
    if (model.imports.has(name)) {
      const { from, imported } = model.imports.get(name);
      const path = resolveSpecifier(file, from);
      if (path === null || imported === "*") return [];
      const found = this.exportsOf(path).get(imported);
      if (found === undefined || found.file === undefined) return [];
      return this.resolveName(found.file, found.name, depth + 1);
    }
    return [];
  }

  // { kind, text } of one export of an entry point, with the text of the hidden declarations it names.
  describe(entryFile, target, entryExports) {
    if (target.external !== undefined) return { kind: "re-export", text: target.external };
    if (target.missing !== undefined) return { kind: "unresolved", text: target.missing };
    if (target.namespace !== undefined) {
      const inner = [...this.exportsOf(target.namespace)].sort(([a], [b]) => (a < b ? -1 : 1));
      return { kind: "namespace", text: inner.map(([name, value]) => `${name}: ${JSON.stringify(this.describe(entryFile, value, entryExports))}`).join("\n") };
    }
    if (target.text !== undefined) return { kind: "value", text: target.text };
    const own = this.resolveName(target.file, target.name);
    if (own.length === 0) return { kind: "unresolved", text: target.name };
    const kinds = [...new Set(own.map((decl) => decl.kind))].sort();
    // The declarations this one names that the entry point does not export: followed one name at a time.
    const exportedKeys = new Set([...entryExports.values()].filter((value) => value.file !== undefined).map((value) => `${value.file}#${value.name}`));
    const seen = new Set(own.map((decl) => `${decl.file}#${decl.name}`));
    const hidden = [];
    const queue = [...own];
    while (queue.length > 0) {
      const decl = queue.shift();
      for (const ident of identifiersOf(decl.text)) {
        for (const used of this.resolveName(decl.file, ident)) {
          const key = `${used.file}#${used.name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (exportedKeys.has(key)) continue;
          hidden.push(used);
          queue.push(used);
        }
      }
    }
    const lines = own.map((decl) => decl.text);
    const hiddenLines = [...new Set(hidden.map((decl) => decl.text))].sort();
    return { kind: kinds.join("+"), text: hiddenLines.length === 0 ? lines.join("\n") : `${lines.join("\n")}\nuses:\n${hiddenLines.join("\n")}` };
  }
}

// The identifiers a declaration's text names, outside string literals and not after a dot.
function identifiersOf(text) {
  const bare = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  const found = new Set();
  for (const match of bare.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)) found.add(match[1]);
  return found;
}

// The entry points of a package.json's exports map, each with the declaration file it names (null for one with none).
function entryPoints(manifest) {
  const map = manifest.exports;
  if (!isRecord(map)) return new Map();
  const entries = new Map();
  for (const [subpath, target] of Object.entries(map)) {
    const types = typeof target === "string" ? target.replace(/\.js$/, ".d.ts") : isRecord(target) && typeof target.types === "string" ? target.types : null;
    entries.set(subpath, types !== null && /\.d\.ts$/.test(types) ? types : null);
  }
  return entries;
}

/**
 * The api surface of the packages under treeRoot/packages: { "<package>": { "<entry>": { "<name>": { kind, text } } } }.
 * An entry point with no declaration file (a stylesheet) has an empty object. Problems reading are returned, not thrown.
 */
export function readApi(treeRoot) {
  const api = {};
  const faults = [];
  const packagesDir = join(treeRoot, "packages");
  const folders = existsSync(packagesDir) ? readdirSync(packagesDir).sort() : [];
  for (const folder of folders) {
    const manifestPath = join(packagesDir, folder, "package.json");
    if (!existsSync(manifestPath)) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      faults.push(`packages/${folder}/package.json is not valid JSON`);
      continue;
    }
    if (!isRecord(manifest) || typeof manifest.name !== "string") {
      faults.push(`packages/${folder}/package.json has no name`);
      continue;
    }
    const reader = new DeclarationReader();
    const entries = {};
    for (const [subpath, types] of entryPoints(manifest)) {
      const names = {};
      if (types !== null) {
        const file = resolve(join(packagesDir, folder), types);
        if (!existsSync(file)) {
          faults.push(`${manifest.name} entry ${subpath} has no declaration file at ${types}: run pnpm build first`);
          continue;
        }
        const exported = reader.exportsOf(file);
        for (const name of [...exported.keys()].sort()) names[name] = reader.describe(file, exported.get(name), exported);
      }
      entries[subpath] = names;
    }
    api[manifest.name] = entries;
  }
  return { api, faults };
}

// ---- the wire surface ----

// The class names and custom properties a stylesheet defines: class names from every rule's selector, custom properties
// from every declaration of one. At-rule preludes (@media, @supports) are not selectors and are not read.
export function readCss(text) {
  const css = stripComments(text);
  const classes = new Set();
  const properties = new Set();
  let prelude = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      const selector = prelude.trim();
      if (!selector.startsWith("@")) {
        for (const match of selector.replace(/"[^"]*"|'[^']*'/g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) classes.add(match[1]);
      }
      prelude = "";
    } else if (c === "}" || c === ";") {
      const declaration = /^\s*(--[\w-]+)\s*:/.exec(prelude);
      if (declaration !== null) properties.add(declaration[1]);
      prelude = "";
    } else prelude += c;
  }
  return { classes: [...classes].sort(), properties: [...properties].sort() };
}

async function importBuilt(treeRoot, path) {
  const file = join(treeRoot, path);
  if (!existsSync(file)) throw new Error(`${path} is missing: run pnpm build first`);
  return import(pathToFileURL(file).href);
}

const sortedObject = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** The wire surface of the built packages under treeRoot, each part from its one source. */
export async function readWire(treeRoot) {
  const cookies = await importBuilt(treeRoot, "packages/core/dist/cookies/index.js");
  const table = await importBuilt(treeRoot, "packages/core/dist/handler/table.js");
  const errors = await importBuilt(treeRoot, "packages/core/dist/errors/index.js");
  const definition = await importBuilt(treeRoot, "packages/core/dist/config/definition.js");
  const email = await importBuilt(treeRoot, "packages/core/dist/email/message.js");
  const claims = await importBuilt(treeRoot, "packages/core/dist/tokens/claims.js");
  const localization = await importBuilt(treeRoot, "packages/react/dist/localization/index.js");
  const adminStrings = await importBuilt(treeRoot, "packages/react/dist/admin/strings.js");
  const webhooks = await importBuilt(treeRoot, "packages/server/dist/webhooks/endpoints.js");
  const routes = [];
  for (const row of table.routeTable()) for (const method of row.methods) routes.push([`${method} ${row.path}`, { name: row.name, query: row.query, listedWhen: row.listedWhen }]);
  const setting = (one) => {
    const value = { required: one.required === true };
    if (one.default !== undefined) value.default = one.default;
    if (one.derivedDefault !== undefined) value.derivedDefault = one.derivedDefault;
    return value;
  };
  return {
    cookies: sortedObject(cookies.COOKIE_TABLE.map((row) => [row.key, { suffix: row.suffix, namePrefix: row.namePrefix, path: row.path, httpOnly: row.httpOnly, sameSite: row.sameSite }])),
    routes: sortedObject(routes),
    errorCodes: sortedObject(errors.ERROR_CODES.map((row) => [row.code, row.status])),
    settings: sortedObject(definition.SETTINGS.map((one) => [one.name, setting(one)])),
    variables: sortedObject(definition.ENV_VARIABLES.map((one) => [one.name, { requiredIn: [...one.requiredIn].sort() }])),
    emailTemplates: [...email.EMAIL_MESSAGE_TYPES].sort(),
    claims: [...claims.TOKEN_CLAIMS].sort(),
    localizationKeys: Object.keys(localization.defaultLocalization).sort(),
    adminStrings: Object.keys(adminStrings.defaultAdminLocalization).sort(),
    css: readCss(readFileSync(join(treeRoot, "packages", "react", "dist", "styles.css"), "utf8")),
    webhookEvents: [...webhooks.WEBHOOK_EVENT_TYPES].sort(),
  };
}

/** The whole surface of the built packages under treeRoot, in the snapshot's form. Throws when something cannot be read. */
export async function readSurface(treeRoot) {
  const { api, faults } = readApi(treeRoot);
  if (faults.length > 0) throw new Error(faults.join("; "));
  return { format: SNAPSHOT_FORMAT, api, wire: await readWire(treeRoot) };
}

/** The snapshot at path, checked for its shape; throws naming what is wrong. */
export function readSnapshot(path, label) {
  let value;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${label} could not be read as JSON: ${error.message}`);
  }
  return checkSnapshot(value, label);
}

export function checkSnapshot(value, label) {
  if (!isRecord(value) || value.format !== SNAPSHOT_FORMAT || !isRecord(value.api) || !isRecord(value.wire)) {
    throw new Error(`${label} is not a surface snapshot: it needs format ${SNAPSHOT_FORMAT}, api and wire`);
  }
  return value;
}

// ---- comparing a surface with the release snapshot ----

/**
 * The problems of `current` against `released`: [{ kind, subject, line }]. `subject` is the name a CHANGELOG item must
 * give; `line` is `<kind>: <what>`. Parts of `released` that `current` lacks are compared as empty.
 */
export function compareSurface(released, current, { cookiePrefix } = {}) {
  const problems = [];
  const add = (kind, subject, what) => problems.push({ kind, subject, line: `${kind}: ${what}` });
  for (const [pkg, entries] of Object.entries(released.api ?? {})) {
    const now = current.api?.[pkg];
    if (now === undefined) {
      add("package-removed", pkg, `${pkg} is gone`);
      continue;
    }
    for (const [entry, names] of Object.entries(entries)) {
      const nowNames = now[entry];
      if (nowNames === undefined) {
        add("entry-removed", entry === "." ? pkg : `${pkg}/${entry.replace(/^\.\//, "")}`, `${pkg} entry ${entry} is gone`);
        continue;
      }
      for (const [name, was] of Object.entries(names)) {
        const is = nowNames[name];
        if (is === undefined) add("export-removed", name, `${pkg} entry ${entry} no longer exports ${name}`);
        else if (is.kind !== was.kind) add("export-rekinded", name, `${pkg} entry ${entry} exports ${name} as ${is.kind}, not ${was.kind}`);
        else if (is.text !== was.text) add("declaration-changed", name, `${pkg} entry ${entry}: the declaration of ${name} changed`);
      }
    }
  }
  const wasWire = released.wire ?? {};
  const isWire = current.wire ?? {};
  const prefix = cookiePrefix ?? isWire.settings?.["cookies.prefix"]?.default ?? wasWire.settings?.["cookies.prefix"]?.default ?? "evo";
  for (const [key, was] of Object.entries(wasWire.cookies ?? {})) {
    const is = isWire.cookies?.[key];
    const subject = `${prefix}${was.suffix}`;
    if (is === undefined) add("cookie-removed", subject, `the ${subject} cookie is gone`);
    else {
      const changed = [];
      if (is.suffix !== was.suffix) changed.push(`name ${prefix}${was.suffix} -> ${prefix}${is.suffix}`);
      if (is.namePrefix !== was.namePrefix) changed.push(`prefix ${was.namePrefix} -> ${is.namePrefix}`);
      if (is.path !== was.path) changed.push(`Path ${was.path} -> ${is.path}`);
      if (is.sameSite !== was.sameSite) changed.push(`SameSite ${was.sameSite} -> ${is.sameSite}`);
      if (changed.length > 0) add("cookie-changed", subject, `the ${subject} cookie changed: ${changed.join(", ")}`);
    }
  }
  const pathsNow = new Set(Object.keys(isWire.routes ?? {}).map((key) => key.slice(key.indexOf(" ") + 1)));
  for (const [key, was] of Object.entries(wasWire.routes ?? {})) {
    const path = key.slice(key.indexOf(" ") + 1);
    const is = isWire.routes?.[key];
    if (is !== undefined) {
      // A route moved to another group answers only under that group's switches, so an app without them loses it.
      if (is.listedWhen !== was.listedWhen) add("route-changed", path, `${key} is listed when ${is.listedWhen}, not ${was.listedWhen}`);
      continue;
    }
    add("route-removed", path, pathsNow.has(path) ? `${key} is gone (the path no longer takes ${key.split(" ")[0]})` : `${key} is gone`);
  }
  for (const [code, status] of Object.entries(wasWire.errorCodes ?? {})) {
    const now = isWire.errorCodes?.[code];
    if (now === undefined) add("error-code-removed", code, `the error code ${code} is gone`);
    else if (now !== status) add("error-status-changed", code, `the error code ${code} answers ${now}, not ${status}`);
  }
  for (const [name, was] of Object.entries(wasWire.settings ?? {})) {
    const is = isWire.settings?.[name];
    if (is === undefined) add("setting-removed", name, `the setting ${name} is gone`);
    else if (JSON.stringify(is) !== JSON.stringify(was)) add("setting-default-changed", name, `the setting ${name}'s default changed: ${JSON.stringify(was)} -> ${JSON.stringify(is)}`);
  }
  for (const [name, was] of Object.entries(wasWire.variables ?? {})) {
    const is = isWire.variables?.[name];
    if (is === undefined) add("variable-removed", name, `the variable ${name} is gone`);
    else {
      const added = is.requiredIn.filter((role) => !was.requiredIn.includes(role));
      if (added.length > 0) add("variable-now-required", name, `the variable ${name} is now required by ${added.join(", ")}`);
    }
  }
  const lists = [
    ["emailTemplates", "email-template-removed", (name) => `the email template key ${name} is gone`],
    ["claims", "claim-removed", (name) => `the access token claim ${name} is gone`],
    ["localizationKeys", "localization-key-removed", (name) => `the localization key ${name} is gone`],
    ["adminStrings", "admin-string-removed", (name) => `the admin string key ${name} is gone`],
    ["webhookEvents", "webhook-event-removed", (name) => `the webhook event ${name} is gone`],
  ];
  for (const [part, kind, what] of lists) {
    const now = new Set(isWire[part] ?? []);
    for (const name of wasWire[part] ?? []) if (!now.has(name)) add(kind, name, what(name));
  }
  const propertiesNow = new Set(isWire.css?.properties ?? []);
  for (const name of wasWire.css?.properties ?? []) if (!propertiesNow.has(name)) add("css-property-removed", name, `the custom property ${name} is gone from styles.css`);
  const classesNow = new Set(isWire.css?.classes ?? []);
  for (const name of wasWire.css?.classes ?? []) if (!classesNow.has(name)) add("css-class-removed", name, `the class ${name} is gone from styles.css`);
  return problems;
}

// ---- the CHANGELOG entry ----

/** The entry of `version` (or [Unreleased]) as { heading, lines }, or { fault }. */
export function entryFor(text, version) {
  const lines = text.split(/\r?\n/);
  const headings = [];
  lines.forEach((line, index) => {
    const match = /^## \[([^\]]*)\]/.exec(line);
    if (match) headings.push({ name: match[1], index });
    else if (line.startsWith("## ")) headings.push({ name: null, index });
  });
  const named = headings.filter((heading) => heading.name === version);
  if (named.length > 1) return { fault: `CHANGELOG.md has more than one entry headed [${version}]` };
  const chosen = named[0] ?? headings.find((heading) => heading.name === "Unreleased");
  if (chosen === undefined) {
    return { fault: `CHANGELOG.md has no entry for version ${version}: it needs a "## [${version}]" heading, or "## [Unreleased]" while the release is being prepared` };
  }
  const next = headings.find((heading) => heading.index > chosen.index);
  return { heading: chosen.name, lines: lines.slice(chosen.index + 1, next === undefined ? lines.length : next.index) };
}

/** The top-level list items under the entry's `### <heading>` (any case), each with its indented lines. */
export function sectionItems(lines, heading) {
  const items = [];
  let inSection = false;
  for (const line of lines) {
    const match = /^### (.*?)\s*$/.exec(line);
    if (match) {
      inSection = match[1].toLowerCase() === heading.toLowerCase();
      continue;
    }
    if (!inSection) continue;
    if (/^[-*] /.test(line)) items.push(line);
    else if (items.length > 0) items[items.length - 1] += `\n${line}`;
  }
  return items;
}

export const breakingItems = (lines) => sectionItems(lines, "Breaking changes");

export const hasUpgradeSteps = (item) => /^\s+\d+\.\s+\S/m.test(item) || /\bUpgrade:\s*\S/.test(item);

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether text names `word` as a whole name: not inside a longer name, a longer path or a longer dotted key. */
export function namesWord(text, word) {
  const before = word.startsWith("/") ? "" : "(?<![\\w$-])";
  return new RegExp(`${before}${escapeRegExp(word)}(?![\\w$/-]|\\.[\\w$])`).test(text);
}

const NOT_BREAKING = /\bnot breaking\b/i;

/**
 * The faults of the CHANGELOG rule for the surface's problems, against the entry's lines. Every problem must be named by
 * an item under ### Breaking changes that has upgrade steps; a changed declaration may instead be named by an item under
 * ### Changed that says "not breaking". Returns { faults, named }: `named` holds the Breaking-changes items that named a
 * problem, so the caller does not judge them twice.
 */
export function surfaceChangelogFaults(lines, label, problems) {
  const breaking = breakingItems(lines);
  const changed = sectionItems(lines, "Changed");
  const faults = [];
  const named = new Set();
  for (const problem of problems) {
    const listed = breaking.find((item) => namesWord(item, problem.subject));
    if (listed !== undefined) {
      named.add(listed);
      if (!hasUpgradeSteps(listed)) faults.push(`${label}: breaking change "${problem.line}" is listed without upgrade steps`);
      continue;
    }
    if (problem.kind === "declaration-changed" && changed.some((item) => namesWord(item, problem.subject) && NOT_BREAKING.test(item))) continue;
    const where = problem.kind === "declaration-changed" ? `under "### Breaking changes" with upgrade steps, or under "### Changed" marked "not breaking"` : `under "### Breaking changes"`;
    faults.push(`${label}: "${problem.line}" is not listed ${where}`);
  }
  return { faults, named };
}
