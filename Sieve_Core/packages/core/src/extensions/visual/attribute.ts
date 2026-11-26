/**
 * `sieve visual attribute <screen> [from] [to]` (docs/design/visual-atlas.md §12, V7 in §9): the controlled
 * reproduction that alone can say a change was caused by one origin. Run only on request, never by default.
 *
 * The repo declares how to serve the screen from a copy of its declared data (`visual.reproduce`: a command with
 * `{port}`, `{data}` and `{project}` in it, and environment values with the same). From the two captures' kept data
 * (origins.ts), states are rebuilt in a throwaway folder, each served by its own throwaway server on a free port (never
 * the repo's running app) and captured into a throwaway store:
 * - the earlier state and the later state, rebuilt from the declared data alone (what they reproduce of the real
 *   change is reported; what they don't came from something else: the code, held at the checkout now, or an
 *   undeclared input);
 * - for each co-changed origin, the earlier state with only that origin's change applied, and the later state with
 *   only it reverted, the concurrent changes left in place.
 * A region's change is causally demonstrated for an origin when applying only it gives the region its later state and
 * reverting only it gives back its earlier state. The run is kept (`visual/attributions.jsonl`) and `sieve visual diff`
 * shows it.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Config } from "../../config.js";
import { captureScreen, settings, type Screen } from "./capture.js";
import { readBlob, readData, dataDiff, codeOrigins, putAttribution, type AttributionRun, type Origin, type RegionResult } from "./origins.js";
import { cropRgba } from "./crop.js";
import type { Region } from "./regions.js";
import { keysOf } from "./identity.js";
import { choosePair, diffReport, idsFor, imageOf, viewportOf } from "./report.js";
import { readCaptures, readRegions, type Capture } from "./store.js";

export interface Reproduce {
  serve: string[];
  env?: Record<string, string>;
}

export function reproduceSettings(c: Config): Reproduce | null {
  const r = (c.settings as unknown as { visual?: { reproduce?: Partial<Reproduce> } }).visual?.reproduce;
  return r && Array.isArray(r.serve) && r.serve.length ? { serve: r.serve.map(String), env: r.env ?? {} } : null;
}

export const placeholders = (args: string[], v: { port: number; data: string; project: string }) =>
  args.map((a) => a.replace(/\{port\}/g, String(v.port)).replace(/\{data\}/g, v.data.replace(/\\/g, "/")).replace(/\{project\}/g, v.project));

// ------------------------------------------------------------------------------------------ editing one origin

type Tok = { name: string } | { index: number } | { field: string; value: string };

function tokens(path: string): Tok[] | null {
  if (path === "(whole file)") return [];
  const out: Tok[] = [];
  let rest = path;
  const sel = /^(.*)\[(id|key|name)=(.*)\]$/.exec(path);
  let last: Tok | null = null;
  if (sel) {
    rest = sel[1]!;
    last = { field: sel[2]!, value: sel[3]! };
  }
  while (rest) {
    let m: RegExpExecArray | null;
    if ((m = /^\.?([A-Za-z_$][\w$-]*)/.exec(rest))) out.push({ name: m[1]! });
    else if ((m = /^\[(\d+)\]/.exec(rest))) out.push({ index: Number(m[1]) });
    else if ((m = /^\[("(?:[^"\\]|\\.)*")\]/.exec(rest))) out.push({ name: JSON.parse(m[1]!) as string });
    else return null;
    rest = rest.slice(m[0].length);
  }
  if (last) out.push(last);
  return out;
}

/** The container holding the last token, made where missing (for an entry put back). */
function parentOf(root: unknown, toks: Tok[]): unknown {
  let at = root as Record<string, unknown> | unknown[];
  for (const t of toks.slice(0, -1)) {
    const next = "name" in t ? (at as Record<string, unknown>)[t.name] : "index" in t ? (at as unknown[])[t.index] : undefined;
    if (next === undefined || next === null || typeof next !== "object") return null;
    at = next as Record<string, unknown>;
  }
  return at;
}

/**
 * One file's content with one origin applied to the earlier version (`apply`) or reverted from the later one
 * (`revert`); everything else in the file left as it is. `other`: the other version's bytes, for a whole-file origin.
 */
export function applyOrigin(text: string, file: string, o: Origin, mode: "apply" | "revert", other?: Buffer | null): Buffer | null {
  if (o.kind !== "entry" || !o.change) return other === undefined ? Buffer.from(text) : other;
  const ch = o.change;
  const jsonl = /\.(?:jsonl|ndjson)$/i.test(file);
  let doc: unknown;
  try {
    doc = jsonl ? text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown) : (JSON.parse(text.replace(/^﻿/, "")) as unknown);
  } catch {
    return null;
  }
  // What the entry becomes, and where it is (by its key) or goes (by the place it had in the other version).
  const want = mode === "apply" ? ch.to : ch.from;
  const here = mode === "apply" ? ch.from : ch.to;
  const toks = tokens(ch.key);
  if (!toks) return null;
  if (!toks.length) doc = want?.value;
  else {
    const parent = parentOf(doc, toks);
    const t = toks[toks.length - 1]!;
    if (parent === null) return null;
    if ("field" in t) {
      const list = parent as Record<string, unknown>[];
      if (!Array.isArray(list)) return null;
      const at = list.findIndex((x) => x && String(x[t.field]) === t.value);
      if (want && at >= 0) list[at] = want.value as Record<string, unknown>;
      else if (want) list.splice(Math.min(placeOf(want.path), list.length), 0, want.value as Record<string, unknown>);
      else if (at >= 0) list.splice(at, 1);
    } else if ("index" in t) {
      const list = parent as unknown[];
      if (!Array.isArray(list)) return null;
      if (want && here) list[t.index] = want.value;
      else if (want) list.splice(Math.min(t.index, list.length), 0, want.value);
      else list.splice(t.index, 1);
    } else {
      const obj = parent as Record<string, unknown>;
      if (want) obj[t.name] = want.value;
      else delete obj[t.name];
    }
  }
  return Buffer.from(jsonl ? `${(doc as unknown[]).map((x) => JSON.stringify(x)).join("\n")}\n` : JSON.stringify(doc, null, 2));
}

const placeOf = (path: string) => Number(/\[(\d+)\]$/.exec(path)?.[1] ?? Number.MAX_SAFE_INTEGER);

// ------------------------------------------------------------------------------------------ serving and capturing

const freePort = () =>
  new Promise<number>((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => done(p));
    });
  });

function stop(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      return;
    } catch {
      // fall through
    }
  }
  child.kill();
}

async function serve(project: string, r: Reproduce, data: string, wait: number): Promise<{ child: ChildProcess; port: number }> {
  const port = await freePort();
  const [cmd, ...args] = placeholders(r.serve, { port, data, project });
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(r.env ?? {})) env[k] = placeholders([v], { port, data, project })[0]!;
  const child = spawn(cmd === "node" ? process.execPath : cmd!, args, { cwd: project, env, windowsHide: true, stdio: "ignore" });
  const until = Date.now() + wait;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`the reproduction's server stopped at once (exit ${child.exitCode}): ${r.serve.join(" ")}`);
    const up = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then(
      (res) => res.status < 500,
      () => false,
    );
    if (up) return { child, port };
    await new Promise((res) => setTimeout(res, 100));
  }
  stop(child);
  throw new Error(`the reproduction's server didn't answer on port ${port} within ${wait} ms`);
}

/** A region's state for comparison: what the structure says of it and the exact pixels of its box. */
function stateOf(r: Region | undefined, img: ReturnType<typeof imageOf>, scale: number): string | null {
  if (!r) return null;
  const crop = img ? cropRgba(img, r.box, scale) : null;
  const look = crop ? createHash("sha256").update(crop.data).digest("hex").slice(0, 16) : "";
  return JSON.stringify([r.tag, r.text ?? "", r.name ?? "", r.role ?? "", r.styles, r.box, look]);
}

// ------------------------------------------------------------------------------------------ the command

export async function attribute(config: Config, project: string, root: string, screenName: string, fromId: string | undefined, toId: string | undefined, print: (l: string) => void): Promise<number> {
  const r = reproduceSettings(config);
  const s = settings(config);
  if (!r) {
    print(
      "sieve visual attribute: no reproduction is declared. Declare how to serve the app from a copy of its declared data in settings visual.reproduce: serve (the command, with {port}, {data} and {project} filled in) and env (values, the same). Sieve's own: serve [\"node\", \"packages/cli/dist/sieve.js\", \"app\", \"--port\", \"{port}\"], env {\"SIEVE_APP_SERVE\": \"1\", \"SIEVE_STATE\": \"{data}/.sieve/state\"}.",
    );
    return 1;
  }
  const screen = s.screens.find((x) => x.name === screenName);
  if (!screen) {
    print(`sieve visual attribute: no declared screen named ${screenName}.`);
    return 1;
  }
  const { captures } = readCaptures(root);
  const chosen = choosePair(captures, screenName, fromId, toId);
  if (!chosen.pair) {
    print(`sieve visual attribute: ${chosen.problem}.`);
    return 1;
  }
  const { from, to, comparison } = chosen.pair;
  if (comparison.verdict === "not comparable") {
    print(`sieve visual attribute: ${from.id} and ${to.id} aren't comparable (${comparison.differs.join("; ")}): no reproduction.`);
    return 1;
  }
  const da = readData(root, from.id);
  const db = readData(root, to.id);
  if (!da || !db) {
    print(`sieve visual attribute: no record of the declared data of ${!da ? from.id : to.id} (taken before part 6, or removed), so neither state can be rebuilt.`);
    return 1;
  }
  const { origins, unobserved } = dataDiff(root, from.id, to.id);
  if (!origins.length) {
    print(`sieve visual attribute: none of ${screenName}'s declared data changed between ${from.id} and ${to.id}; a reproduction varies declared data only, so there is nothing to try.${unobserved.length ? ` Not observed in both: ${unobserved.map((u) => u.source).join(", ")}.` : ""}`);
    return 1;
  }
  const held = codeOrigins(project, root, from, to).map((o) => o.label);
  // Each file of the sources observed in both, in each version.
  const observed = new Set(da.sources.filter((x) => x.seen === "observed" && db.sources.some((y) => y.source === x.source && y.seen === "observed")).map((x) => x.source));
  const filesOf = (rec: typeof da) => new Map(rec.sources.filter((x) => observed.has(x.source)).flatMap((x) => x.files.map((f) => [f.path, readBlob(root, f.sha)] as const)));
  const base = { from: filesOf(da), to: filesOf(db) };
  if ([...base.from.values(), ...base.to.values()].some((b) => b === null)) {
    print("sieve visual attribute: some of the kept data's bytes were removed, so the states can't be rebuilt exactly.");
    return 1;
  }
  const variant = (side: "from" | "to", o?: Origin): Map<string, Buffer> => {
    const files = new Map([...base[side]].map(([k, v]) => [k, v!]));
    if (!o) return files;
    const mode = side === "from" ? "apply" : "revert";
    const other = base[side === "from" ? "to" : "from"].get(o.file) ?? null;
    const mine = files.get(o.file);
    const next = o.kind === "entry" ? applyOrigin(mine?.toString("utf8") ?? (/\.(?:jsonl|ndjson)$/i.test(o.file) ? "" : "{}"), o.file, o, mode) : other;
    if (next === null) files.delete(o.file);
    else files.set(o.file, next);
    return files;
  };
  const states: { name: string; files: Map<string, Buffer>; origin?: Origin; side: "from" | "to" }[] = [
    { name: "earlier", files: variant("from"), side: "from" },
    { name: "later", files: variant("to"), side: "to" },
    ...origins.flatMap((o) => [
      { name: `earlier + ${o.label}`, files: variant("from", o), origin: o, side: "from" as const },
      { name: `later - ${o.label}`, files: variant("to", o), origin: o, side: "to" as const },
    ]),
  ];
  const work = mkdtempSync(join(tmpdir(), "sieve-reproduce-"));
  const store = join(work, "store");
  const vp = from.context.viewport;
  const shots: Capture[] = [];
  print(`Reproduction of ${screenName}, ${from.id} to ${to.id}: ${states.length} states (the earlier and the later, and each of ${origins.length} co-changed ${origins.length === 1 ? "origin" : "origins"} applied alone and reverted alone), each served by a throwaway server.`);
  try {
    for (const [i, st] of states.entries()) {
      const data = join(work, `data-${i}`);
      for (const [path, bytes] of st.files) {
        const file = join(data, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, bytes);
      }
      mkdirSync(data, { recursive: true });
      const { child, port } = await serve(project, r, data, s.load_wait_ms);
      try {
        const url = new URL(screen.url);
        url.host = `127.0.0.1:${port}`;
        const copy: Screen = { ...screen, url: url.toString(), data: (screen.data ?? []).filter((d) => observed.has(d)).map((d) => join(data, d)) };
        const { capture } = await captureScreen(config, project, store, copy, vp);
        shots.push(capture);
      } finally {
        stop(child);
      }
    }
    const all = readCaptures(store).captures;
    const ids = idsFor(store, screenName, viewportOf(shots[0]!), all).ids;
    const regionsOf = shots.map((c) => readRegions(store, c.id) ?? []);
    const imgs = shots.map((c) => imageOf(store, c));
    const byId = shots.map((c, i) => {
      const keys = keysOf(regionsOf[i]!);
      const m = new Map<string, { key: string; region: Region }>();
      keys.forEach((k, j) => {
        const id = ids[c.id]?.[k];
        if (id) m.set(id, { key: k, region: regionsOf[i]![j]! });
      });
      return m;
    });
    const state = (i: number, id: string) => stateOf(byId[i]!.get(id)?.region, imgs[i]!, vp.scale ?? 1);
    const every = new Set(byId.flatMap((m) => [...m.keys()]));
    const target = [...every].filter((id) => state(0, id) !== state(1, id));
    // The real captures' changed regions, to carry results onto and to say what the rebuilt states didn't reproduce.
    const real = diffReport(root, screenName, from.id, to.id).result;
    const realFrom = readRegions(root, from.id) ?? [];
    const realTo = readRegions(root, to.id) ?? [];
    const realAt = (side: "to" | "from", key: string) => {
      const list = side === "to" ? realTo : realFrom;
      return list[keysOf(list).indexOf(key)];
    };
    const carried = new Map<string, { key: string; side: "to" | "from" }>();
    for (const id of target) {
      const side = byId[1]!.has(id) ? "to" : "from";
      const h = byId[side === "to" ? 1 : 0]!.get(id)!;
      const rr = realAt(side, h.key);
      if (rr && rr.tag === h.region.tag && (rr.text ?? "") === (h.region.text ?? "")) carried.set(id, { key: h.key, side });
    }
    const covered = new Set([...carried.values()].map((c) => `${c.side}:${c.key}`));
    const notReproduced = (real?.changed ?? []).filter((c) => !covered.has(`${c.side}:${c.key}`)).map((c) => `${c.id} at ${c.key}`);
    const run: AttributionRun = { v: 1, id: `att-${randomBytes(4).toString("hex")}`, at: new Date().toISOString(), screen: screenName, from: from.id, to: to.id, origins: [], not_reproduced: notReproduced, held };
    print(
      `The earlier and later states rebuilt from the declared data alone show ${target.length} region ${target.length === 1 ? "change" : "changes"}; of the real captures' ${real?.changed.length ?? 0}, ${notReproduced.length} weren't reproduced${notReproduced.length ? ` (they come from something the reproduction held fixed or didn't declare): ${notReproduced.join(", ")}` : ""}.`,
    );
    if (held.length) print(`Held fixed though it differed between the captures (the code, as the checkout is now): ${held.join("; ")}.`);
    if (unobserved.length) print(`Not observed in both, so not varied and never credited: ${unobserved.map((u) => u.source).join(", ")}.`);
    origins.forEach((o, n) => {
      const ai = 2 + n * 2;
      const ri = ai + 1;
      const regions: RegionResult[] = [];
      for (const id of target) {
        const apply = state(ai, id) === state(1, id);
        const revert = state(ri, id) === state(0, id);
        const result = apply && revert ? "demonstrated" : apply ? "apply only" : revert ? "revert only" : "not shown";
        const c = carried.get(id);
        if (c) regions.push({ key: c.key, side: c.side, result });
        else regions.push({ key: byId[1]!.get(id)?.key ?? byId[0]!.get(id)?.key ?? id, side: byId[1]!.has(id) ? "to" : "from", id: `reproduction-only ${id}`, result });
      }
      run.origins.push({ label: o.label, regions });
      const shown = regions.filter((x) => x.result === "demonstrated");
      const partial = regions.filter((x) => x.result === "apply only" || x.result === "revert only");
      print(
        shown.length
          ? `  ${o.label}: causally demonstrated for ${shown.length} region ${shown.length === 1 ? "change" : "changes"} (${shown.map((x) => x.key).join(", ")})${partial.length ? `; one direction only, not shown to cause, for ${partial.length}` : ""}.`
          : `  ${o.label}: caused none of the region changes${partial.length ? ` (one direction only, not shown to cause, for ${partial.length}: ${partial.map((x) => `${x.key} ${x.result}`).join(", ")})` : ""}.`,
      );
    });
    putAttribution(root, run);
    print(`Kept as ${run.id}; \`sieve visual diff ${screenName} ${from.id} ${to.id}\` shows it per region.`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
