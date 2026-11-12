// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0062
// The wait for the example's port (no browser, no stack): a held port makes the wait last until it is released, the
// limit raises the error that names the wait, and only a bind failure leads to a second attempt at starting.

import net from "node:net";
import { expect, test } from "@playwright/test";
import { type AttemptParts, attemptStopper, isPortTaken, startApp, startWhenPortFree, waitForPortFree } from "./stack.js";

/** Holds a loopback port; resolves with the port and a function that releases it. */
async function hold(): Promise<{ port: number; release(): Promise<void> }> {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as net.AddressInfo).port;
  return { port, release: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

test("a free port returns at once and prints nothing", async () => {
  const held = await hold();
  await held.release();
  const lines: string[] = [];
  expect(await waitForPortFree(held.port, { log: (line) => lines.push(line) })).toBe(0);
  expect(lines).toEqual([]);
});

test("a held port is waited for until it is released, with one line at each end", async () => {
  const held = await hold();
  const lines: string[] = [];
  const waiting = waitForPortFree(held.port, { pollMs: 50, limitMs: 30_000, log: (line) => lines.push(line) });
  let done = false;
  void waiting.then(() => {
    done = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(done).toBe(false);
  expect(lines).toHaveLength(1);
  await held.release();
  const waited = await waiting;
  expect(waited).toBeGreaterThanOrEqual(300);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain(`port ${held.port} is in use`);
  expect(lines[1]).toContain(`port ${held.port} is free after waiting`);
});

test("the limit raises the error, with the length of the wait", async () => {
  const held = await hold();
  try {
    await expect(waitForPortFree(held.port, { pollMs: 20, limitMs: 300, log: () => undefined })).rejects.toThrow(
      new RegExp(`port ${held.port} is in use .* this run stops no process it did not start; it waited [0-9]+ s`),
    );
  } finally {
    await held.release();
  }
});

test("a bind failure in the gap leads to a second attempt", async () => {
  const lines: string[] = [];
  let attempts = 0;
  const result = await startWhenPortFree(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("example dev server exited before it was ready:\nError: Port 3000 is already in use");
      return "started";
    },
    { port: (await (async () => { const h = await hold(); await h.release(); return h.port; })()), log: (line) => lines.push(line) },
  );
  expect(result).toBe("started");
  expect(attempts).toBe(2);
  expect(lines.some((line) => line.includes("was taken by another run"))).toBe(true);
});

test("a bind failure that keeps happening stops after the attempts given", async () => {
  const held = await hold();
  await held.release();
  let attempts = 0;
  await expect(
    startWhenPortFree(
      async () => {
        attempts += 1;
        throw new Error("listen EADDRINUSE: address already in use 127.0.0.1:3000");
      },
      { port: held.port, attempts: 3, log: () => undefined },
    ),
  ).rejects.toThrow("EADDRINUSE");
  expect(attempts).toBe(3);
});

test("a different start failure is not retried", async () => {
  const held = await hold();
  await held.release();
  let attempts = 0;
  await expect(
    startWhenPortFree(
      async () => {
        attempts += 1;
        throw new Error("example dev server was not ready after 120000 ms");
      },
      { port: held.port, log: () => undefined },
    ),
  ).rejects.toThrow("was not ready");
  expect(attempts).toBe(1);
});

test("a bind failure whose cleanup was incomplete is not retried", async () => {
  const held = await hold();
  await held.release();
  let attempts = 0;
  await expect(
    startWhenPortFree(
      async () => {
        attempts += 1;
        throw new Error("Port 3000 is already in use\nthe stack did not stop cleanly:\nexample dev server: still running");
      },
      { port: held.port, log: () => undefined },
    ),
  ).rejects.toThrow("did not stop cleanly");
  expect(attempts).toBe(1);
});

test("what counts as a taken port", async () => {
  expect(isPortTaken(new Error("Error: Port 3000 is already in use"))).toBe(true);
  expect(isPortTaken(new Error("listen EADDRINUSE: address already in use 127.0.0.1:3000"))).toBe(true);
  expect(isPortTaken(new Error("deploy failed"))).toBe(false);
  // A real bind failure from Node.
  const held = await hold();
  try {
    const error = await new Promise<Error>((resolve) => {
      const second = net.createServer();
      second.once("error", resolve);
      second.listen(held.port, "127.0.0.1");
    });
    expect(isPortTaken(error)).toBe(true);
  } finally {
    await held.release();
  }
});

// ---- the real stop path of an attempt, joined to a real bind failure ----
// What is still faked: the fake GitHub and OIDC servers (no-op stops), no Convex backend, no example copy, and a small
// Node script in place of Vite. The server process, its failed bind, the registry, the attempt's stop and the retry are
// the real ones.

const SERVER_SCRIPT = [
  "const net = require('node:net');",
  "const port = Number(process.argv[1]);",
  "const server = net.createServer((socket) => socket.destroy());",
  "server.once('error', () => { console.error('Error: Port ' + port + ' is already in use'); process.exit(1); });",
  "server.listen(port, '127.0.0.1', () => { console.log('ready http://127.0.0.1:' + port + '/'); });",
  "process.stdin.on('end', () => server.close(() => process.exit(0))); process.stdin.resume();",
].join("\n");

test("the gap: the port is taken after the wait's look, the attempt fails to bind, stops cleanly, waits and retries", async () => {
  const holder = await hold();
  await holder.release();
  const port = holder.port;
  const lines: string[] = [];
  let second: Awaited<ReturnType<typeof hold>> | undefined;
  let attempts = 0;
  const noop = { stop: async () => undefined };
  const results: string[] = [];
  const attempt = async (): Promise<string> => {
    attempts += 1;
    if (attempts === 1) {
      // The other run takes the port between this run's look and its server's bind.
      second = await new Promise((resolve) => {
        const server = net.createServer((socket) => socket.destroy());
        server.listen(port, "127.0.0.1", () => resolve({ port, release: () => new Promise<void>((done) => server.close(() => done())) }));
      });
    }
    const parts: AttemptParts = { app: undefined, appReady: false, appPort: port, run: undefined, copy: undefined, fake: noop, oidcFake: noop, ports: [], stops: [] };
    const stopper = attemptStopper(parts);
    try {
      await startApp(parts, {
        role: "bind test server",
        command: process.execPath,
        args: ["-e", SERVER_SCRIPT, String(port)],
        ready: { line: new RegExp(`ready http://127\.0\.0\.1:${port}/`) },
        readyTimeoutMs: 30_000,
      });
      await stopper.stop();
      results.push(`attempt ${attempts}: went on`);
      return "went on";
    } catch (error) {
      const failure = await stopper.failure(error);
      results.push(`attempt ${attempts}: ${failure.message.split("\n")[0]}`);
      throw failure;
    }
  };
  // The other run lets go of the port a moment after this run's failed attempt is reported.
  const log = (line: string): void => {
    lines.push(line);
    if (line.includes("was taken by another run")) setTimeout(() => void second?.release(), 400);
  };
  expect(await startWhenPortFree(attempt, { port, pollMs: 50, limitMs: 30_000, log })).toBe("went on");
  expect(attempts).toBe(2);
  expect(results[0]).toContain("exited before it was ready");
  expect(results.join("\n")).not.toContain("did not stop cleanly");
  expect(lines.some((line) => line.includes("was taken by another run"))).toBe(true);
  expect(lines.some((line) => line.includes("is free after waiting"))).toBe(true);
});

test("an app server that did bind but stays open after the stop is still an unclean stop", async () => {
  const held = await hold();
  const noop = { stop: async () => undefined };
  const parts: AttemptParts = { app: undefined, appReady: true, appPort: held.port, run: undefined, copy: undefined, fake: noop, oidcFake: noop, ports: [], stops: [] };
  try {
    await expect(attemptStopper(parts).stop()).rejects.toThrow(new RegExp(`example app port ${held.port}: Error: still accepts connections after the stop`));
  } finally {
    await held.release();
  }
});
