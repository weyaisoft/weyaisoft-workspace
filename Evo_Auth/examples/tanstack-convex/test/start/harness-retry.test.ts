// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0019 ARC-0024 TST-0075
// startApp starts the server again on a fresh port when the picked port was taken before the server bound it, and
// only then. No race is needed: the test holds a port open and makes the first pick return it.

import { writeFileSync } from "node:fs";
import { type Server, createServer } from "node:net";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { freePort, scratchDir, startApp, stopAll } from "./harness.js";

const folders: ReturnType<typeof scratchDir>[] = [];
const holders: Server[] = [];

/** A scratch folder holding a bare Vite config: enough for the server to start, with no plugin to load. */
function plainApp(config: string): string {
  const folder = scratchDir("retry-");
  folders.push(folder);
  writeFileSync(join(folder.path, "vite.config.ts"), config);
  return folder.path;
}

async function holdPort(): Promise<number> {
  const holder = createServer();
  holders.push(holder);
  holder.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    holder.once("listening", resolve);
    holder.once("error", reject);
  });
  return (holder.address() as { port: number }).port;
}

describe("startApp when the picked port is taken", () => {
  afterAll(async () => {
    await stopAll();
    for (const holder of holders) await new Promise<void>((resolve) => holder.close(() => resolve()));
    for (const folder of folders) folder.remove();
  });

  it("starts again on a fresh port", async () => {
    const taken = await holdPort();
    const dir = plainApp("export default {};\n");
    const picks: number[] = [];
    const pick = async () => {
      const port = picks.length === 0 ? taken : await freePort();
      picks.push(port);
      return port;
    };
    const app = await startApp("dev", dir, {}, pick);
    expect(picks).toHaveLength(2);
    expect(picks[1]).not.toBe(taken);
    expect(app.origin).toBe(`http://127.0.0.1:${picks[1]}`);
    expect((await fetch(app.origin)).status).toBeLessThan(500);
    await stopAll();
  }, 60_000);

  it("gives up after three starts when every pick is taken", async () => {
    const taken = await holdPort();
    const dir = plainApp("export default {};\n");
    let picks = 0;
    const pick = async () => (picks++, taken);
    await expect(startApp("dev", dir, {}, pick)).rejects.toThrow(/exited before listening[\s\S]*already in use/i);
    expect(picks).toBe(3);
  }, 60_000);

  it("does not retry an early exit that is not about the port", async () => {
    const dir = plainApp('throw new Error("config failed on purpose");\n');
    let picks = 0;
    const pick = async () => (picks++, freePort());
    await expect(startApp("dev", dir, {}, pick)).rejects.toThrow(/exited before listening/);
    expect(picks).toBe(1);
  }, 60_000);
});
