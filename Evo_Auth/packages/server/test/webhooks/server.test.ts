// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077 TST-0115 TST-0116
// TST-0115 and TST-0116 through createServer: the webhooks option and the secrets in the environment. A server that
// listens, and an app that only mounts the handler and calls start(), each deliver user.created for a sign-in over
// HTTP to a local receiver, verified with verifyWebhook. A bad endpoint or a missing secret refuses createServer,
// naming the endpoint or the variable and never a value. A lost lease stops the delivery loop with the runner. The
// secrets are set in this process's environment in memory for each test and removed after it.

import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyWebhook } from "@evo-auth/core";
import type { AuthServer } from "../../src/index.js";
import { RUNNER_EVENTS } from "../../src/jobs/runner.js";
import { secondConnection } from "../storage/support.js";
import { Browser, PUBLIC_URL, makeSetup, serverOver, type Setup } from "../server/support.js";
import { deliveryRows, newSecret, startReceiver } from "./support.js";

const SECRET_VARIABLE = "EVO_AUTH_WEBHOOK_APP_SECRET";
const ORIGIN = new URL(PUBLIC_URL).origin;
const CLIENT = { remoteAddress: "203.0.113.7" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A sign-in through the handler alone, as an app that mounts it in its own Node server makes one. */
async function signInThroughHandler(server: AuthServer, setup: Setup): Promise<void> {
  const headers = { "user-agent": "Test Browser/1.0" };
  const started = await server.handler(new Request(`${ORIGIN}/auth/github/start`, { headers }), CLIENT);
  expect(started.status).toBe(302);
  const cookie = started.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const back = setup.fake.authorize(started.headers.get("location") as string);
  const signedIn = await server.handler(new Request(`${ORIGIN}${back}`, { headers: { ...headers, cookie } }), CLIENT);
  expect(signedIn.status).toBe(303);
}

describe("createServer({ webhooks })", () => {
  it("delivers user.created for a sign-in over HTTP to a server that listens", async () => {
    const receiver = await startReceiver();
    const secret = newSecret();
    vi.stubEnv(SECRET_VARIABLE, secret);
    const setup = await makeSetup();
    const { server } = serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url: receiver.url }] });
    const browser = new Browser((await server.listen()).port);

    const started = await browser.send("/auth/github/start");
    expect((await browser.send(setup.fake.authorize(started.headers["location"] as string))).status).toBe(303);

    await receiver.waitFor(1);
    const [request] = receiver.received;
    const event = await verifyWebhook({ secrets: [secret], headers: request?.headers ?? {}, body: request?.body ?? "" });
    expect(event).toMatchObject({ type: "user.created", data: { user: { displayName: "Ada Lovelace" } } });
  });

  it("delivers to an app that uses only the handler, once it has called start()", async () => {
    const receiver = await startReceiver();
    const secret = newSecret();
    vi.stubEnv(SECRET_VARIABLE, secret);
    const setup = await makeSetup();
    const { server, path } = serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url: receiver.url }] });

    // Before start() the change and its delivery are written, and nothing is sent.
    await signInThroughHandler(server, setup);
    expect(deliveryRows(path).map((row) => [row.type, row.state])).toEqual([["user.created", "pending"]]);
    expect(receiver.received).toHaveLength(0);

    await server.start();
    await receiver.waitFor(1);
    const [request] = receiver.received;
    expect(await verifyWebhook({ secrets: [secret], headers: request?.headers ?? {}, body: request?.body ?? "" })).toMatchObject({ type: "user.created" });
  });

  it("refuses a bad endpoint or a missing secret, naming the endpoint or the variable and never a value", async () => {
    const setup = await makeSetup();
    const url = "http://hooks.example.com/in?token=abc";
    expect(() => serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url }] })).toThrow(/webhook endpoint app/);
    try {
      serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url }] });
    } catch (error) {
      expect((error as Error).message).not.toContain(url);
    }
    expect(() => serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url: "https://hooks.example.com/in" }] })).toThrow(`${SECRET_VARIABLE} is not set`);
    const malformed = "whsec_not-a-secret";
    vi.stubEnv(SECRET_VARIABLE, malformed);
    let message = "";
    try {
      serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url: "https://hooks.example.com/in" }] });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(SECRET_VARIABLE);
    expect(message).not.toContain(malformed);
  });

  it("stops the delivery loop when the runner finds its lease lost", async () => {
    // Only the lease renewal's interval is under the test's control; every other timer is real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const receiver = await startReceiver();
    vi.stubEnv(SECRET_VARIABLE, newSecret());
    const setup = await makeSetup();
    const events: string[] = [];
    const { server, path } = serverOver(setup, { trustedProxies: ["127.0.0.1"], webhooks: [{ id: "app", url: receiver.url }], logger: (event) => void events.push(event) });
    await server.start();

    // Another server takes the lease. A wait inside SQLite would block this process's own transaction from finishing,
    // so a busy file is tried again after a moment.
    const other = secondConnection(path);
    await vi.waitFor(() => other.run(`UPDATE "runner_lease" SET "holder" = 'another-server'`, []), { interval: 20 });
    vi.advanceTimersByTime(10_000);
    await vi.waitFor(() => expect(events).toContain(RUNNER_EVENTS.leaseLost));

    await signInThroughHandler(server, setup);
    // A moment for a loop that was still running to send it.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(receiver.received).toHaveLength(0);
    expect(deliveryRows(path).map((row) => [row.type, row.state])).toEqual([["user.created", "pending"]]);
  });
});
