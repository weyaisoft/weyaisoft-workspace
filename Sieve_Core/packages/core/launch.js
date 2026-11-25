#!/usr/bin/env node
/**
 * Sieve's hook launcher: the command `sieve install` writes runs this file, never dist/hook.js itself, so a hook never
 * runs a half-written build (problem p-c2a3dea2, found live 2026-11-24: `npm run build` rewrites dist file by file,
 * and a hook that started meanwhile loaded a mix of old and new modules: "does not provide an export named 'isOpen'").
 *
 * `node launch.js --seal`, run by `npm run build` once the compile has finished, copies the complete dist to a sealed
 * build `.dist-<id>` beside it, then points `.dist-current` at it with an atomic rename. A hook reads that pointer and
 * runs the sealed build's hook.js; nothing ever writes into a sealed build's code again, so a hook keeps one complete
 * build (the old one or the new one) for its whole run, also for modules it loads late (an extension's code). Where
 * nothing was sealed (a published package, which ships a finished dist and never builds), the hook runs dist.
 *
 * A sealed build sits at the same depth as dist, so the code's paths relative to its own files (../config,
 * ../extensions, node_modules) find the same folders. A running hook is recorded in its build's .users/<pid>; a seal
 * removes an old build only when no live process is recorded there. This file is plain JavaScript outside dist, so a
 * build never rewrites it.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const POINTER = join(HERE, ".dist-current");
const PREFIX = ".dist-";
const USERS = ".users";

/**
 * How long a rename is tried again while Windows refuses it (EPERM, EACCES, EBUSY: another process is reading the file
 * at that moment). The same bound and measurement as state.ts's RETRY_MS (windows-host, 2026-11-23: the longest a
 * rename kept failing under 12 processes reading and replacing one file was 47-61 ms); it is there so a rename that
 * can never succeed fails the build instead of hanging it.
 */
const RETRY_MS = 1000;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

function renameRetrying(from, to) {
  const until = Date.now() + RETRY_MS;
  for (;;) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(String(error?.code)) || Date.now() >= until) throw error;
      Atomics.wait(sleeper, 0, 0, 5);
    }
  }
}

/** The build hooks run now: the sealed build the pointer names when it is there, else dist. */
export function currentBuild(here = HERE) {
  try {
    const id = JSON.parse(readFileSync(join(here, `${PREFIX}current`), "utf8")).build;
    if (typeof id === "string" && /^[A-Za-z0-9-]+$/.test(id) && existsSync(join(here, PREFIX + id, "hook.js"))) return PREFIX + id;
  } catch {
    // no pointer, or one being replaced that can't be read: dist
  }
  return "dist";
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** Copies the finished dist to a new sealed build, points hooks at it, and removes old builds no running hook uses. */
export function seal(here = HERE) {
  const dist = join(here, "dist");
  if (!existsSync(join(dist, "hook.js"))) throw new Error(`there is no finished build to seal: ${join(dist, "hook.js")} is missing`);
  const id = `${Date.now().toString(36)}-${process.pid.toString(36)}`;
  const temporary = join(here, `${PREFIX}${id}-partial`);
  cpSync(dist, temporary, { recursive: true });
  renameRetrying(temporary, join(here, PREFIX + id));
  const pointer = `${POINTER}.${process.pid}.tmp`;
  writeFileSync(pointer, JSON.stringify({ build: id }), "utf8");
  renameRetrying(pointer, POINTER);
  // Only after the switch: a hook that read the old pointer records itself, then reads the pointer again (below), so
  // it either is seen here or moves to the new build.
  const removed = [];
  for (const entry of readdirSync(here, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(PREFIX) || entry.name === PREFIX + id) continue;
    const users = join(here, entry.name, USERS);
    const live = existsSync(users) && readdirSync(users).some((pid) => /^\d+$/.test(pid) && alive(Number(pid)));
    if (live) continue;
    try {
      rmSync(join(here, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    } catch {
      // in use after all, or Windows refused: the next seal tries again
    }
  }
  return { build: PREFIX + id, removed };
}

function record(build) {
  if (build === "dist") return;
  try {
    mkdirSync(join(HERE, build, USERS), { recursive: true });
    writeFileSync(join(HERE, build, USERS, String(process.pid)), "");
  } catch {
    // a folder that can't be written: the build runs, only unrecorded
  }
}
function forget(build) {
  if (build === "dist") return;
  rmSync(join(HERE, build, USERS, String(process.pid)), { force: true });
}

async function launch() {
  // Record this hook in the build it read, then read the pointer again: if a seal switched it meanwhile, that seal
  // may not have seen the record, so move to the new build. The pointer changes only when a seal finishes, so this ends.
  let build = currentBuild();
  for (;;) {
    record(build);
    const again = currentBuild();
    if (again === build) break;
    forget(build);
    build = again;
  }
  process.on("exit", () => {
    try {
      forget(build);
    } catch {
      // the build was removed: nothing to forget
    }
  });
  const hook = await import(pathToFileURL(join(HERE, build, "hook.js")).href);
  await hook.main();
}

/** Started directly, also through npm's link (node_modules/.bin/sieve-hook): compare real paths, as entry.ts does. */
function startedDirectly() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedDirectly()) {
  if (process.argv.includes("--seal")) {
    const { build, removed } = seal();
    process.stdout.write(`Sealed the build for hooks: ${build}${removed.length ? ` (removed ${removed.join(", ")})` : ""}\n`);
  } else {
    await launch();
  }
}
