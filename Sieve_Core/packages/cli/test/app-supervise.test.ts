// `sieve app` runs its server in a child process and starts it again on each new build, on the same address, so an
// app left running never reports from code older than the build (found live, 2026-11-25: an app started before the
// "promised" part was added read the new hooks.json with its old list of parts and said Sieve doesn't have it).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { supervise, type Supervised } from "../src/supervise.js";

let dir: string;
let open: Supervised[] = [];
const lines: string[] = [];

// A stand-in for the app's server: it answers with the version its build had when it started, and tells the
// supervisor where it listens, as the real one does.
const SERVER = `
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const version = readFileSync(process.env.VERSION_FILE, "utf8");
if (version === "broken") { console.log("this build doesn't start"); process.exit(1); }
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = createServer((_, res) => res.end(version)).listen(port, "127.0.0.1", () => {
  const at = server.address().port;
  process.send({ url: "http://127.0.0.1:" + at + "/", port: at });
});
process.on("disconnect", () => process.exit(0));
`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-supervise-"));
  writeFileSync(join(dir, "server.mjs"), SERVER);
  lines.length = 0;
});
afterEach(async () => {
  for (const s of open.splice(0)) await s.close();
  rmSync(dir, { recursive: true, force: true });
});

const build = (version: string, stamp: string) => {
  writeFileSync(join(dir, "version"), version);
  writeFileSync(join(dir, "stamp"), stamp);
};
const start = async () => {
  const s = await supervise({
    script: join(dir, "server.mjs"),
    args: [],
    env: { ...process.env, VERSION_FILE: join(dir, "version") },
    port: 0,
    stamp: () => readFileSync(join(dir, "stamp"), "utf8"),
    interval: 50,
    print: (line) => lines.push(line),
  });
  open.push(s);
  return s;
};
const get = async (url: string) => {
  try {
    return await (await fetch(url)).text();
  } catch {
    return "down";
  }
};
const until = async (url: string, want: string) => {
  const end = Date.now() + 15000;
  let got = await get(url);
  while (got !== want && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 50));
    got = await get(url);
  }
  return got;
};

describe("sieve app follows new builds", () => {
  it("starts the server again on a new build, at the same address, and it then runs the new build", async () => {
    build("1", "a");
    const s = await start();
    expect(await get(s.url)).toBe("1");
    build("2", "b");
    expect(await until(s.url, "2")).toBe("2");
    expect(lines.join("\n")).toMatch(/new build/);
    // Nothing changes while the build stays the same.
    writeFileSync(join(dir, "version"), "3");
    await new Promise((r) => setTimeout(r, 300));
    expect(await get(s.url)).toBe("2");
  });

  it("says why when the first start fails", async () => {
    build("broken", "a");
    await expect(start()).rejects.toThrow(/this build doesn't start/);
  });

  it("says so when a new build doesn't start, and starts the next build that does", async () => {
    build("1", "a");
    const s = await start();
    build("broken", "b");
    expect(await until(s.url, "down")).toBe("down");
    const end = Date.now() + 15000;
    while (!/doesn't start/.test(lines.join("\n")) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    expect(lines.join("\n")).toMatch(/this build doesn't start/);
    build("4", "c");
    expect(await until(s.url, "4")).toBe("4");
  });

  it("stops the server when closed", async () => {
    build("1", "a");
    const s = await start();
    await s.close();
    open = open.filter((o) => o !== s);
    expect(await get(s.url)).toBe("down");
  });
});
