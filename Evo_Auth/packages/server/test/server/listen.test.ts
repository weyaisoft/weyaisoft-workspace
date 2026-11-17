// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0119 TST-0117
// TST-0117: the listen rules, the client address and close().
//
// Each bad start is refused at createServer, naming the setting and never its value. Which client address core used is
// read from the rate-limit rows: a start with a refused redirect counts the per-address redirect_fallback bucket,
// whose key holds the address's keyed hash. A test compares the rows a request touched with the rows a reference
// request touched when it came straight from a known address through handler(request, { remoteAddress }), so the
// same rows mean the same address. The per-address limit is raised so that every probe is counted.

import { afterEach, describe, expect, it, vi } from "vitest";
import { devConsoleSender } from "@evo-auth/core";
import { createSqliteStorage, createServer, type AuthServer } from "../../src/index.js";
import { jobRows } from "../jobs/support.js";
import { freshPath, secondConnection } from "../storage/support.js";
import { Browser, PUBLIC_URL, bucketsTouched, makeSetup, send, serverOver, type Setup } from "./support.js";

const PROBE = "/auth/github/start?redirect=https%3A%2F%2Fother.example%2F";
const COUNT_EVERY_PROBE = { rateLimits: { redirect_fallback: { limit: 1000, windowSeconds: 600 } } };

/** The rows a probe straight from `address`, through the handler, touches. */
function reference(server: AuthServer, path: string, address: string, headers: Record<string, string> = {}): Promise<string[]> {
  return bucketsTouched(path, async () => {
    const response = await server.handler(new Request(`${new URL(PUBLIC_URL).origin}${PROBE}`, { headers }), { remoteAddress: address });
    expect(response.status).toBe(302);
  });
}

/** The rows a probe over HTTP with `headers` touches; the probe must be answered with the redirect. */
function overHttp(port: number, path: string, headers: Record<string, string | readonly string[]>): Promise<string[]> {
  return bucketsTouched(path, async () => {
    expect((await send(port, PROBE, { headers })).status).toBe(302);
  });
}

describe("the start refusals", () => {
  async function refusal(setup: Setup, options: Record<string, unknown>): Promise<string> {
    const storage = createSqliteStorage({ path: freshPath() });
    try {
      createServer({ config: setup.config, secrets: setup.secrets, storage, listen: { port: 0 }, trustedProxies: ["127.0.0.1"], ...options } as Parameters<typeof createServer>[0]);
    } catch (error) {
      return (error as Error).message;
    } finally {
      await storage.close();
    }
    throw new Error("test: createServer did not refuse");
  }

  it("refuses a missing port, naming listen.port", async () => {
    expect(await refusal(await makeSetup(), { listen: {} })).toMatch(/listen\.port is required/);
  });

  it("refuses a host that is not loopback unless listen.public is true, naming listen.public", async () => {
    const setup = await makeSetup();
    for (const host of ["0.0.0.0", "::", "192.0.2.1", "auth.example.com"]) {
      const message = await refusal(setup, { listen: { host, port: 0 } });
      expect(message).toMatch(/listen\.public/);
      expect(message).not.toContain(host);
    }
    // Allowed with listen.public, and loopback hosts need nothing; nothing here binds a port.
    for (const listen of [{ host: "0.0.0.0", port: 0, public: true }, { host: "::1", port: 0 }, { host: "localhost", port: 0 }, { host: "127.0.0.2", port: 0 }]) {
      const { server } = serverOver(setup, { listen, trustedProxies: ["127.0.0.1"] });
      expect(typeof server.handler).toBe("function");
    }
  });

  it("refuses to start outside devMode without the proxy secret or trustedProxies, naming both", async () => {
    const setup = await makeSetup();
    for (const trustedProxies of [undefined, []]) {
      const message = await refusal(setup, { trustedProxies });
      expect(message).toContain("EVO_AUTH_PROXY_SECRET");
      expect(message).toContain("trustedProxies");
    }
    // Either one is enough, and development mode needs neither.
    expect(typeof serverOver(await makeSetup({ proxy: true }), {}).server.handler).toBe("function");
    expect(typeof serverOver(setup, { trustedProxies: ["10.0.0.1"] }).server.handler).toBe("function");
    const dev = await makeSetup({ config: { publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } } });
    expect(typeof serverOver(dev, {}).server.handler).toBe("function");
  });

  it("refuses a trustedProxies entry that is not an IP address, naming the setting and not the entry", async () => {
    const setup = await makeSetup();
    for (const entry of ["10.0.0.0/8", "proxy.internal", "fe80::1%eth0", "[::1]", "127.0.0.1:8080", "010.0.0.1"]) {
      const message = await refusal(setup, { trustedProxies: [entry] });
      expect(message).toMatch(/trustedProxies/);
      expect(message).not.toContain(entry);
    }
  });
});

describe("the client address", () => {
  it("is the rightmost X-Forwarded-For entry from a listed peer, and the socket's from an unlisted one", async () => {
    const setup = await makeSetup({ config: COUNT_EVERY_PROBE });
    const listed = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const { port } = await listed.server.listen();
    const client = await reference(listed.server, listed.path, "203.0.113.9");
    expect(client.length).toBeGreaterThan(0);
    expect(await reference(listed.server, listed.path, "198.51.100.1")).not.toEqual(client);
    expect(await overHttp(port, listed.path, { "x-forwarded-for": "198.51.100.1, 192.0.2.5, 203.0.113.9" })).toEqual(client);
    // Repeated header lines are one list; the last entry of the last line counts.
    expect(await overHttp(port, listed.path, { "x-forwarded-for": ["198.51.100.1, 192.0.2.5", "203.0.113.9"] })).toEqual(client);

    // A listed peer that sends no X-Forwarded-For gives no address, never its own: the request is refused.
    const bare = await send(port, PROBE);
    expect(bare.status).toBe(503);
    expect(JSON.parse(bare.body)).toEqual({ error: "unavailable" });

    // From a peer not in trustedProxies the header is ignored and the socket's address is used.
    const unlisted = serverOver(setup, { trustedProxies: ["192.0.2.10"] });
    const other = await unlisted.server.listen();
    const socket = await reference(unlisted.server, unlisted.path, "127.0.0.1");
    expect(await reference(unlisted.server, unlisted.path, "203.0.113.9")).not.toEqual(socket);
    expect(await overHttp(other.port, unlisted.path, { "x-forwarded-for": "203.0.113.9" })).toEqual(socket);
    expect(await overHttp(other.port, unlisted.path, {})).toEqual(socket);
  });

  it("counts ::ffff:127.0.0.1 and 127.0.0.1 as one address, either way round", async () => {
    const setup = await makeSetup({ config: COUNT_EVERY_PROBE });
    const forwarded = { "x-forwarded-for": "198.51.100.1, 203.0.113.9" };

    // 127.0.0.1 listed: a peer shown as ::ffff:127.0.0.1 is listed.
    const v4 = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const v4Client = await reference(v4.server, v4.path, "203.0.113.9");
    expect(await reference(v4.server, v4.path, "::ffff:127.0.0.1", forwarded)).toEqual(v4Client);

    // ::ffff:127.0.0.1 listed: a peer shown as 127.0.0.1, here the real socket of a connection, is listed.
    const mapped = serverOver(setup, { trustedProxies: ["::ffff:127.0.0.1"] });
    const { port } = await mapped.server.listen();
    const mappedClient = await reference(mapped.server, mapped.path, "203.0.113.9");
    expect(await reference(mapped.server, mapped.path, "127.0.0.1", forwarded)).toEqual(mappedClient);
    expect(await overHttp(port, mapped.path, forwarded)).toEqual(mappedClient);
  });

  it("is the proxy's header when the proxy secret is set, whatever the connection or X-Forwarded-For say", async () => {
    const setup = await makeSetup({ proxy: true, config: COUNT_EVERY_PROBE });
    // trustedProxies is set as well and still has no say.
    const { server, path } = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const { port } = await server.listen();
    const proxied = (address: string) => ({ "x-evo-proxy-secret": setup.proxySecret as string, "x-evo-client-ip": address });

    const viaHandler = await bucketsTouched(path, async () => {
      expect((await server.handler(new Request(`${new URL(PUBLIC_URL).origin}${PROBE}`, { headers: proxied("203.0.113.9") }))).status).toBe(302);
    });
    expect(viaHandler.length).toBeGreaterThan(0);
    expect(await overHttp(port, path, { ...proxied("203.0.113.9"), "x-forwarded-for": "198.51.100.1" })).toEqual(viaHandler);
    expect(await reference(server, path, "127.0.0.1", proxied("127.0.0.1"))).not.toEqual(viaHandler);

    // Without the proxy's headers the request is refused, even with a peer address or a listed peer's X-Forwarded-For.
    expect((await send(port, PROBE, { headers: { "x-forwarded-for": "203.0.113.9" } })).status).toBe(403);
    expect((await server.handler(new Request(`${new URL(PUBLIC_URL).origin}${PROBE}`), { remoteAddress: "203.0.113.9" })).status).toBe(403);
  });

  it("through handler(request) without remoteAddress and without the proxy secret, gives no address", async () => {
    const setup = await makeSetup();
    const { server } = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const response = await server.handler(new Request(`${new URL(PUBLIC_URL).origin}${PROBE}`));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });
});

describe("close()", () => {
  it("lets the operation in progress finish, accepts nothing new, and releases the lease", async () => {
    const setup = await makeSetup();
    let entered!: () => void;
    const inHook = new Promise<void>((resolve) => (entered = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { server, path } = serverOver(setup, {
      trustedProxies: ["127.0.0.1"],
      hooks: {
        onSignIn: async () => {
          entered();
          await gate;
        },
      },
    });
    const { port } = await server.listen();
    const browser = new Browser(port);
    const started = await browser.send("/auth/github/start");
    const callback = browser.send(setup.fake.authorize(started.headers["location"] as string));
    await inHook;

    // The sign-in is inside its transaction; close() begins.
    const closed = server.close();
    expect(server.close()).toBe(closed);
    await expect(send(port, "/auth/jwks")).rejects.toMatchObject({ code: "ECONNREFUSED" });
    const late = await server.handler(new Request(`${new URL(PUBLIC_URL).origin}/auth/jwks`), { remoteAddress: "127.0.0.1" });
    expect(late.status).toBe(503);
    const leases = () => Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"]);
    expect(leases()).toBe(1);

    // The operation finishes and its answer arrives; only then does close() resolve, with the lease released.
    release();
    const signedIn = await callback;
    expect(signedIn.status).toBe(303);
    await closed;
    expect(leases()).toBe(0);
    expect(Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "sessions"`, [])?.["n"])).toBe(1);

    // The file is free: a new server takes the lease and serves on it.
    const next = serverOver(setup, { trustedProxies: ["127.0.0.1"] }, path);
    await next.server.listen();
    expect(leases()).toBe(1);
  });

  it("refuses listen() while another server holds the file's lease, with the runner's message", async () => {
    const setup = await makeSetup();
    const first = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    await first.server.listen();
    const second = serverOver(setup, { trustedProxies: ["127.0.0.1"] }, first.path);
    await expect(second.server.listen()).rejects.toThrow(/runner_lease/);
  });
});

// TST-0254 T3 (review 21, "devConsoleSender's local rule, by host" W4): the server tells core the auth side is local
// once listen() has bound a loopback address, so devConsoleSender prints a password sign-up's code; a server given only
// start(), its handler mounted by the app, never says so, and the same sign-up's send is refused.
describe("devConsoleSender on the server", () => {
  const DEV_ORIGIN = "http://localhost:3000";
  const SIGN_UP = JSON.stringify({ email: "ada@example.com", password: "a long enough passphrase" });

  async function devServer(): Promise<{ server: AuthServer; printed: string[]; events: string[] }> {
    const printed: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
    const events: string[] = [];
    const setup = await makeSetup({
      config: {
        publicUrl: `${DEV_ORIGIN}/auth`,
        cookies: { devMode: true },
        email: { sender: devConsoleSender() },
        emailAuth: { password: true, signUp: true, code: false, link: false },
        password: { breachCheck: false },
      },
      env: { EVO_AUTH_PASSWORD_PEPPER: Buffer.alloc(32, 0x5a).toString("base64url") },
    });
    const { server } = serverOver(setup, { listen: { host: "127.0.0.1", port: 0 }, logger: (event) => void events.push(event) });
    return { server, printed, events };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("prints a password sign-up's code once listen() has bound 127.0.0.1", async () => {
    const { server, printed, events } = await devServer();
    const { port } = await server.listen();
    const answer = await send(port, "/auth/email/sign-up", { method: "POST", headers: { origin: DEV_ORIGIN, "content-type": "application/json" }, body: SIGN_UP });
    expect(answer.status).toBe(200);
    await vi.waitFor(() => expect(printed.join("\n")).toMatch(/code: [0-9]{6}/));
    expect(printed.join("\n")).toContain("ada@example.com");
    expect(events).not.toContain("email.send_failed");
  });

  it("refuses the send of a server given only start(), its handler called directly", async () => {
    const { server, printed, events } = await devServer();
    const request = new Request(`${DEV_ORIGIN}/auth/email/sign-up`, { method: "POST", headers: { origin: DEV_ORIGIN, "content-type": "application/json" }, body: SIGN_UP });
    expect((await server.handler(request, { remoteAddress: "127.0.0.1" })).status).toBe(200);
    await server.start();
    await vi.waitFor(() => expect(events).toContain("email.send_failed"));
    expect(printed).toEqual([]);
  });
});

describe("start()", () => {
  /** A server used only through its handler, with a job due at once: the rate-limit sweep a new limiter row schedules. */
  async function handlerOnlyWithDueJob(): Promise<{ server: AuthServer; path: string; jobId: string }> {
    const setup = await makeSetup();
    const { server, path } = serverOver(setup, { trustedProxies: ["10.0.0.1"] });
    const response = await server.handler(new Request(`${new URL(PUBLIC_URL).origin}${PROBE}`), { remoteAddress: "203.0.113.9" });
    expect(response.status).toBe(302);
    const [job] = jobRows(path).filter((row) => row.operation === "sweepRateLimits");
    expect(job).toBeDefined();
    return { server, path, jobId: (job as { id: string }).id };
  }

  it("runs the due jobs of a server that only mounts the handler, starting them once", async () => {
    const { server, path, jobId } = await handlerOnlyWithDueJob();
    await Promise.all([server.start(), server.start()]);
    await server.start();
    await vi.waitFor(() => expect(jobRows(path).map((row) => row.id)).not.toContain(jobId));
    expect(Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"])).toBe(1);
  });

  it("runs nothing in the background until it is called", async () => {
    const { path, jobId } = await handlerOnlyWithDueJob();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(jobRows(path).map((row) => row.id)).toContain(jobId);
    expect(Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"])).toBe(0);
  });
});
