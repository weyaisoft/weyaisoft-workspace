// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// What only a real Convex backend can show (TST-0047, TST-0068): the real package deployed with registerRoutes and
// authConfigProvider, served by the pinned local backend, and checked where convex-test cannot reach: the environment
// as Convex really gives it, crypto that is refused in queries and mutations, the row limits, the cleanup batch, token
// acceptance through the data-URI JWKS, key pickup without a push, fetch features and how the runtime passes requests
// and responses, and how getUserIdentity hands over the organisation claim o (TST-0130). The global setup started the
// backend and pushed the fixture; the cases run in order.
//
// The backend's instance secret is on its command line for the length of a run, because the binary takes it no other
// way; it is random per run and guards a throwaway backend that listens on 127.0.0.1 only.
//
// The facts of the key-pickup, fetch and runtime cases, and the backend and CLI versions, are compared with
// recorded-facts.json: a fact that differs fails the run, naming it, until the file is rewritten on purpose with
// `pnpm test:local-backend --record`. No throwaway value is ever put in an assertion: values derived from secrets are
// compared as booleans.
//
// This folder imports core's crypto, token signer and cleanup batch size from packages/core/dist by relative path:
// the suite runs core's shipped internals inside the Convex runtime, and exporting them from a published entry would
// widen core's public surface.

import { afterAll, describe, expect, inject, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import {
  base64urlDecode,
  deriveOAuthFlowKey,
  deriveRefreshMacKey,
  importSigningKey,
  jwkThumbprint,
  newNonce,
  newSessionId,
  open,
  refreshMac,
  seal,
} from "../../../core/dist/crypto/index.js";
import { createAccessTokenSigner } from "../../../core/dist/tokens/sign.js";
import { HUB_CLIENT, devConfig, hubConfig } from "./app/shared/configs.js";
import { BACKEND_VERSION, CLI_VERSION, HERE, Run } from "./harness/backend.js";
import { writesUntilAccepted } from "./harness/retry.js";
import type { KeyPair } from "./harness/environment.js";

// oxlint-disable-next-line typescript/no-explicit-any
const api = anyApi as any;
const context = inject("localBackend");
const run = new Run(context.run);
const { environment } = context;
const FACTS_FILE = join(HERE, "recorded-facts.json");
const NEWLINE = "\n";

/** The facts a run measures and compares with recorded-facts.json. */
interface Facts {
  backendVersion: string;
  cliVersion: string;
  keyPickup: { acceptedWithoutPush: boolean; acceptedAfterPush: boolean | null };
  fetch: { abortSignalTimeout: string; redirectError: string };
  runtime: {
    moduleStateSurvivesRequests: boolean;
    processEnvKeysInHttpAction: string[];
    distinctCreationTimesOf50InOneMutation: number;
    /** Whether rows inserted by separate mutations fired together can share a _creationTime. */
    separateMutationsCanShareCreationTime: boolean;
  };
}

const measured: Partial<Facts> = { backendVersion: BACKEND_VERSION, cliVersion: CLI_VERSION };

const client = (token?: string): ConvexHttpClient => {
  const made = new ConvexHttpClient(run.cloudUrl, { logger: false });
  if (token !== undefined) made.setAuth(token);
  return made;
};

const site = (path: string): string => `${run.siteUrl}${path}`;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Whether a call was refused, and the first line of the refusal; the message of a Convex error names no value. */
async function outcome(call: () => Promise<unknown>): Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, message: run.scrub(error instanceof Error ? error.message : String(error)).split(NEWLINE).slice(0, 2).join(" ") };
  }
}

/** The backend log's entries, parsed. */
interface LogEntry {
  readonly topic?: string;
  readonly message?: string;
  readonly status?: string;
  readonly system_code?: string | null;
  readonly function?: { readonly path?: string; readonly component_path?: string };
  readonly usage?: { readonly database_write_documents?: number };
}

function logEntries(): LogEntry[] {
  return run
    .log()
    .split(NEWLINE)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as LogEntry);
}

/** Waits until the backend log has an entry the predicate accepts, up to 15 s. */
async function waitForLog(accept: (entry: LogEntry) => boolean): Promise<LogEntry | null> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const found = logEntries().find(accept);
    if (found !== undefined || Date.now() > deadline) return found ?? null;
    await pause(250);
  }
}

/** The handler's own unavailable refusal, compared exactly: status, body and headers, and no cookie. */
async function expectUnavailable(response: Response, what: string): Promise<void> {
  expect(response.status, what).toBe(503);
  expect(await response.text(), what).toBe('{"error":"unavailable"}');
  expect(response.headers.get("content-type"), what).toBe("application/json");
  expect(response.headers.get("cache-control"), what).toBe("private, no-store");
  expect(response.headers.get("vary"), what).toBe("Cookie");
  expect(response.headers.getSetCookie(), what).toEqual([]);
}

const IDENTITY = { userId: "local-backend-user", sessionId: newSessionId(), displayName: "Ada Lovelace", avatarUrl: "https://example.com/ada.png" };

/** An access token for IDENTITY signed in this process by core's signer with `pair`'s key. */
async function tokenSignedBy(pair: KeyPair): Promise<string> {
  const signingKey = { key: await importSigningKey(pair.privateJwk), kid: await jwkThumbprint(pair.publicJwk) };
  const now = Date.now();
  const { accessToken } = await createAccessTokenSigner(devConfig).signAccessToken(signingKey, {
    ...IDENTITY,
    expiresAt: now + 3_600_000,
    jti: newSessionId(),
    issuedAtMs: now,
  });
  return accessToken;
}

/** What getEvoIdentity returns for IDENTITY, its keys in sorted order as presented() writes them. */
const EXPECTED_IDENTITY = { name: IDENTITY.displayName, organization: null, picture: IDENTITY.avatarUrl, sessionId: IDENTITY.sessionId, userId: IDENTITY.userId, verifiedAt: null };

/** What ctx.auth made of a token: the identity getEvoIdentity returned, or the refusal's first line. */
async function presented(token: string): Promise<string> {
  const result = await outcome(() => client(token).query(api.probes.whoami, {}));
  if (!result.ok) return `refused: ${result.message}`;
  const value = result.value as Record<string, unknown> | null;
  return value === null ? "null" : JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
}

/** Whether ctx.auth accepted the token: getEvoIdentity returned IDENTITY. */
async function accepted(token: string): Promise<boolean> {
  return (await presented(token)) === JSON.stringify(EXPECTED_IDENTITY);
}

afterAll(async () => {
  const left = await run.registry.leftovers();
  if (left.length > 0) throw new Error(`a CLI run of the cases left processes running:\n${left.join(NEWLINE)}`);
});

describe("the real package on a local Convex backend", () => {
  it("listens on the loopback address only: the setup's bind check ran on all three ports and every non-loopback address refused", () => {
    const { bindCheck } = context;
    expect(bindCheck, "the setup's bind check report").toBeDefined();
    // The expected addresses are read here from the machine's own interface table, not from the function the setup
    // used, so a family or an address it dropped shows; the scope suffix is the harness table test's business.
    const machine = new Set(
      Object.values(os.networkInterfaces())
        .flatMap((entries) => entries ?? [])
        .filter((entry) => !entry.internal)
        .map((entry) => entry.address),
    );
    const tried = new Set(bindCheck.addresses.map((host) => host.split("%")[0]));
    expect([...tried].sort(), "every non-internal address of this machine, IPv4 and IPv6, was tried").toEqual([...machine].sort());
    const ports = [run.cloudUrl, run.siteUrl, context.fetchBase].map((origin) => new URL(origin).port);
    const expected = bindCheck.addresses.flatMap((host) => ports.map((port) => `${host} port ${port}: refused`));
    expect([...bindCheck.lines].sort()).toEqual(expected.sort());
  });

  it("deploys and serves: JWKS and sign-in start answer, a removed EVO_AUTH_SECRET gives the exact 503 and a log naming it, and setting it again needs no push", async () => {
    const jwks = await fetch(site("/auth/.well-known/jwks.json"));
    expect(jwks.status).toBe(200);
    const body = (await jwks.json()) as { keys: Record<string, unknown>[] };
    expect(body.keys).toHaveLength(1);
    const [key] = body.keys;
    expect(Object.keys(key ?? {}).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
    expect(key).toEqual({ ...environment.active.publicJwk, kid: await jwkThumbprint(environment.active.publicJwk) });

    const start = await fetch(site("/auth/github/start"), { redirect: "manual" });
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    const cookies = start.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    const [cookie = ""] = cookies;
    const cookieName = cookie.slice(0, cookie.indexOf("="));
    expect(cookieName).toBe("evo_oauth");
    expect(cookie).toMatch(/; HttpOnly(;|$)/);
    const value = cookie.slice(cookieName.length + 1, cookie.indexOf(";"));
    const sealed = value.slice(value.indexOf(".") + 1);
    const flowKey = await deriveOAuthFlowKey(base64urlDecode(environment.variables["EVO_AUTH_SECRET"]) ?? new Uint8Array());
    const opened = await open(flowKey, cookieName, sealed);
    const attempt = opened === null ? null : (JSON.parse(opened) as { state?: unknown });
    expect(attempt !== null && attempt.state === location.searchParams.get("state"), "the cookie opens under the deployment's secret and carries the redirect's state").toBe(true);

    await run.cliOk(["env", "remove", "EVO_AUTH_SECRET"]);
    await expectUnavailable(await fetch(site("/auth/.well-known/jwks.json")), "with EVO_AUTH_SECRET removed");
    const line = await waitForLog((entry) => entry.topic === "console" && (entry.message ?? "").includes("[evo-auth] register_routes.setup_failed EVO_AUTH_SECRET"));
    expect(line, "the deployment log names EVO_AUTH_SECRET").not.toBeNull();
    expect(run.holdsSecret(run.log()), "the deployment log holds no throwaway value").toBe(false);

    await run.setEnv("EVO_AUTH_SECRET", environment.variables["EVO_AUTH_SECRET"] ?? "");
    const again = await fetch(site("/auth/.well-known/jwks.json"));
    await again.body?.cancel();
    expect(again.status).toBe(200);
  });

  it("refuses every route of a config with the development cookie mode off and no proxy secret, and logs EVO_AUTH_PROXY_SECRET", async () => {
    const routes: [string, string][] = [
      ["GET", "/handshake"],
      ["POST", "/token"],
      ["POST", "/signout"],
      ["GET", "/me"],
      ["GET", "/sessions"],
      ["POST", "/sessions/revoke"],
      ["POST", "/account/delete"],
      ["GET", "/.well-known/jwks.json"],
      ["GET", "/github/start"],
      ["GET", "/github/callback"],
    ];
    for (const [method, path] of routes) {
      await expectUnavailable(await fetch(site(`/strict${path}`), { method, redirect: "manual" }), `${method} /strict${path}`);
    }
    const line = await waitForLog((entry) => entry.topic === "console" && (entry.message ?? "").includes("[evo-auth] register_routes.setup_failed EVO_AUTH_PROXY_SECRET"));
    expect(line, "the deployment log names EVO_AUTH_PROXY_SECRET").not.toBeNull();
    expect(run.holdsSecret(run.log()), "the deployment log holds no throwaway value").toBe(false);
  });

  it("refuses ECDSA sign and generateKey in a query and a mutation, and seals, opens and MACs with core in an HTTP action (TST-0068)", async () => {
    const refused = /^refused: Can't use cryptographic randomness in queries and mutations/;
    for (const name of ["cryptoInQuery", "cryptoInMutation"]) {
      const call = name === "cryptoInQuery" ? client().query(api.probes[name], {}) : client().mutation(api.probes[name], {});
      const result = (await call) as { sign: string; generateKey: string };
      expect(result.sign, `${name}: sign`).toMatch(refused);
      expect(result.generateKey, `${name}: generateKey`).toMatch(refused);
    }

    const master = base64urlDecode(environment.variables["EVO_AUTH_SECRET"]) ?? new Uint8Array();
    const nodeFlowKey = await deriveOAuthFlowKey(master);
    const nodeMacKey = await deriveRefreshMacKey(master);
    const name = "evo_oauth";
    const payload = JSON.stringify({ state: newNonce(), codeVerifier: newNonce(), provider: "github", redirect: "/", intent: "signin", sessionId: null, exp: 1 });
    const sid = newSessionId();
    const gen = 3;
    const nonce = newNonce();
    const response = await fetch(site("/probe/crypto"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, otherName: "evo_oauth_other", payload, nodeSealed: await seal(nodeFlowKey, name, payload), sid, gen, nonce }),
    });
    expect(response.status).toBe(200);
    const result = (await response.json()) as {
      ecdsa: { sign: string; generateKey: string };
      roundTrip: boolean;
      otherNameOpens: boolean;
      changedOpens: boolean;
      truncatedOpens: boolean;
      nodeSealedOpens: boolean;
      sealed: string;
      macKey: { extractable: boolean; algorithm: string; hash: string };
      mac: string;
    };
    expect(result.ecdsa).toEqual({ sign: "ok", generateKey: "ok" });
    expect(result.roundTrip, "sealed and opened under the cookie name").toBe(true);
    expect(result.otherNameOpens, "opened under another cookie name").toBe(false);
    expect(result.changedOpens, "opened after one character changed").toBe(false);
    expect(result.truncatedOpens, "opened after truncation").toBe(false);
    expect(result.nodeSealedOpens, "a value sealed in Node opens in the HTTP action").toBe(true);
    expect((await open(nodeFlowKey, name, result.sealed)) === payload, "a value sealed in the HTTP action opens in Node").toBe(true);
    expect(result.macKey).toEqual({ extractable: false, algorithm: "HMAC", hash: "SHA-256" });
    expect(result.mac === (await refreshMac(nodeMacKey, sid, gen, nonce)), "the refresh MAC equals Node's").toBe(true);
  });

  it("accepts an access token signed by core in an HTTP action through the data-URI JWKS, and refuses one signed by a key outside the set", async () => {
    const response = await fetch(site("/probe/token"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(IDENTITY) });
    expect(response.status).toBe(200);
    const { accessToken } = (await response.json()) as { accessToken: string };
    expect(await presented(accessToken), "getEvoIdentity returns the signed user and session").toBe(JSON.stringify(EXPECTED_IDENTITY));
    expect(await accepted(await tokenSignedBy(environment.foreign)), "a token signed by a key outside the set is accepted").toBe(false);
  });

  it("TST-0130: hands over o as dotted keys, and getEvoIdentity, hasPermission and requireMembership read it; requireMembership refuses at once after a removal", async () => {
    const fixture = (await client().mutation(api.probes.organizationFixture, {})) as { memberId: string; organizationId: string };
    const organization = { id: fixture.organizationId, slug: "acme-research", role: "member" };
    const response = await fetch(site("/probe/token"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...IDENTITY, userId: fixture.memberId, organization }),
    });
    expect(response.status).toBe(200);
    const { accessToken } = (await response.json()) as { accessToken: string };

    // What the runtime hands over: three dotted keys and no o member (docs/spikes/convex.md, the o claim).
    const raw = (await client(accessToken).query(api.probes.rawIdentity, {})) as Record<string, unknown>;
    expect(Object.keys(raw).filter((key) => key === "o" || key.startsWith("o."))).toEqual(["o.id", "o.rol", "o.slg"]);
    expect([raw["o.id"], raw["o.slg"], raw["o.rol"]]).toEqual([fixture.organizationId, "acme-research", "member"]);

    type Seen = { organization: unknown; canRead: boolean; required: unknown };
    const seen = async (): Promise<Seen> => (await client(accessToken).query(api.probes.organizationWhoami, { organizationId: fixture.organizationId })) as Seen;
    const before = await seen();
    expect(before.organization).toEqual({ ...organization, permissions: ["org:memberships:read", "docs:read"] });
    expect(before.canRead).toBe(true);
    expect(before.required).toEqual({ membership: { organizationId: fixture.organizationId, userId: fixture.memberId, role: "member", permissions: ["org:memberships:read", "docs:read"] } });

    await client().mutation(api.probes.removeFixtureMember, { organizationId: fixture.organizationId, userId: fixture.memberId });
    const after = await seen();
    // The claim still says member until the token is replaced; the component no longer does.
    expect(after.organization).toEqual(before.organization);
    expect(after.canRead).toBe(true);
    expect(after.required).toEqual({ refused: "forbidden" });
  });

  it("TST-0191 and TST-0192: hands vat over as a number, requireRecentVerification reads it, and a subscribed query re-runs once when vat changes and not when only iat and jti change", async () => {
    const mint = async (lastVerifiedAt?: number): Promise<string> => {
      const response = await fetch(site("/probe/token"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...IDENTITY, ...(lastVerifiedAt === undefined ? {} : { lastVerifiedAt }) }),
      });
      expect(response.status).toBe(200);
      return ((await response.json()) as { accessToken: string }).accessToken;
    };
    const plain = await mint();
    const verifiedAt = Date.now() - 5_000;
    const verified = await mint(verifiedAt);

    // How getUserIdentity hands a number claim over (ARC-0121): as a number, under its own name.
    const raw = (await client(verified).query(api.probes.rawIdentity, {})) as Record<string, unknown>;
    expect([typeof raw.vat, raw.vat]).toEqual(["number", Math.floor(verifiedAt / 1000)]);
    expect("vat" in ((await client(plain).query(api.probes.rawIdentity, {})) as Record<string, unknown>)).toBe(false);
    expect(await presented(verified)).toBe(JSON.stringify({ ...EXPECTED_IDENTITY, verifiedAt: Math.floor(verifiedAt / 1000) * 1000 }));
    expect(await client(verified).query(api.probes.recentVerification, { maxAgeSeconds: 60 })).toEqual({ ok: true });
    expect(await client(plain).query(api.probes.recentVerification, { maxAgeSeconds: 60 })).toEqual({ refused: { code: "reverification_required", maxAgeSeconds: 60 } });

    // A subscribed query under each token in turn: a refresh (only iat, nbf, exp and jti differ), a reverification
    // (vat appears), and a refresh after it. Each step waits long enough for any re-run to arrive.
    const live = new ConvexClient(run.cloudUrl, { logger: false });
    const runs: { vat: number | null; at: number }[] = [];
    let current = plain;
    const useToken = async (token: string): Promise<number> => {
      current = token;
      live.setAuth(async () => current);
      await pause(3_000);
      return runs.length;
    };
    try {
      live.setAuth(async () => current);
      const unsubscribe = live.onUpdate(api.probes.verificationRun, {}, (value: { vat: number | null; at: number }) => runs.push(value));
      const deadline = Date.now() + 15_000;
      while (runs.length === 0 && Date.now() < deadline) await pause(100);
      const first = runs.length;
      const afterRefresh = await useToken(await mint());
      const afterReverify = await useToken(await mint(verifiedAt));
      const afterNextRefresh = await useToken(await mint(verifiedAt));
      unsubscribe();
      const measured = { first, afterRefresh, afterReverify, afterNextRefresh, vats: runs.map((each) => each.vat) };
      console.info(`TST-0191 subscription runs: ${JSON.stringify(measured)}`);
      expect(first).toBe(1);
      expect([afterRefresh - first, afterReverify - afterRefresh, afterNextRefresh - afterReverify]).toEqual([0, 1, 0]);
      expect(runs.at(-1)?.vat).toBe(Math.floor(verifiedAt / 1000));
    } finally {
      await live.close();
    }
  });

  it("TST-0107: the hub's own deployment refuses an id_token signed with its key as a Bearer token, and accepts its live session's access token", async () => {
    const response = await fetch(site("/probe/hub-tokens"), { method: "POST" });
    expect(response.status).toBe(200);
    const tokens = (await response.json()) as {
      userId: string;
      sessionId: string;
      live: string;
      accessToken: string;
      idToken: string;
      idTokenForAppId: string;
      claimNames: string[];
    };
    expect(tokens.live, "the session the access token names").toBe("live");
    // The token mintIdToken minted, as the hub's token route gives an app: ARC-0053's claims and no sid.
    expect(tokens.claimNames).toEqual(["iss", "sub", "aud", "iat", "exp", "nonce", "auth_time", "name", "preferred_username"]);
    // The hub's mode, as TST-0107 requires it: on, with an appId that is not an origin, and the client's host listed in a loopback callback address.
    expect([hubConfig.hub.enabled, hubConfig.appId, new URL(HUB_CLIENT).hostname === new URL(hubConfig.hub.allowedClients[0] ?? "http://-").hostname]).toEqual([true, "evo-hub-fixture", true]);

    type Seen = { identity: { issuer: string; subject: string; sid: string | null } | null; evo: unknown };
    const seenWith = async (token: string): Promise<Seen | string> => {
      const result = await outcome(() => client(token).query(api.probes.hubWhoami, {}));
      return result.ok ? (result.value as Seen) : `refused: ${result.message}`;
    };

    const access = await seenWith(tokens.accessToken);
    expect(access, "the live session's access token").toEqual({
      identity: { issuer: hubConfig.publicUrl, subject: tokens.userId, sid: tokens.sessionId },
      evo: { userId: tokens.userId, sessionId: tokens.sessionId, name: "Hub User", picture: null, organization: null, verifiedAt: null },
    });

    // The id_token: aud is a client's origin, never the hub's appId, so no provider of the deployment accepts it.
    const idToken = await seenWith(tokens.idToken);
    const refusedOrNone = typeof idToken === "string" ? "refused" : idToken.identity === null ? "no identity" : "accepted";
    expect(["refused", "no identity"], `the id_token as a Bearer token was ${refusedOrNone}`).toContain(refusedOrNone);
    if (typeof idToken !== "string") expect(idToken.evo, "getEvoIdentity under the hub's config").toBeNull();

    // The control: the same token with aud the hub's own appId is accepted by Convex, which reads no sid, and only
    // getEvoIdentity refuses it for the missing sid. So what keeps an id_token out is the audience alone, which is why hub
    // mode refuses an appId that is an origin and the client rule refuses the hub's own origin (ARC-0050).
    const control = await seenWith(tokens.idTokenForAppId);
    expect(typeof control === "string" ? control : control.identity, "the token with aud the hub's appId").toEqual({
      issuer: hubConfig.publicUrl,
      subject: tokens.userId,
      sid: null,
    });
    expect(typeof control === "string" ? control : control.evo).toMatch(/^refused: .*no sid claim/);
  });

  it("records whether a key added to EVO_AUTH_PUBLIC_KEYS is accepted without a push, and after a push when it is not", async () => {
    const spareToken = await tokenSignedBy(environment.spare);
    expect(await accepted(spareToken), "the spare key is accepted before it is in the set").toBe(false);
    await run.setEnv("EVO_AUTH_PUBLIC_KEYS", JSON.stringify([environment.active.publicJwk, environment.spare.publicJwk]));
    let withoutPush = false;
    for (let attempt = 0; attempt < 20 && !withoutPush; attempt += 1) {
      withoutPush = await accepted(spareToken);
      if (!withoutPush) await pause(500);
    }
    let afterPush: boolean | null = null;
    if (!withoutPush) {
      await run.deploy();
      afterPush = await accepted(spareToken);
      expect(afterPush, "the spare key is accepted after a push").toBe(true);
    }
    expect(await accepted(await tokenSignedBy(environment.active)), "the active key is still accepted").toBe(true);
    measured.keyPickup = { acceptedWithoutPush: withoutPush, acceptedAfterPush: afterPush };
  });

  it("stops a mutation at 16,000 writes and at 4,096 reads with each delete counted as a read, and runs the cleanup batch of its real size (TST-0047)", async () => {
    const tooManyWrites = await outcome(() => client().mutation(api.probes.insertRows, { tag: "over", count: 16_001 }));
    expect(tooManyWrites.ok ? "accepted" : tooManyWrites.message).toMatch(/Too many writes in a single function execution \(limit: 16000\)/);
    // The refused attempt still counts against the deployment's per-second write rate, so the 16,000 writes are tried
    // until that limit lets them through; any other refusal reaches the assertion at once.
    const written = await writesUntilAccepted(() => outcome(() => client().mutation(api.probes.insertRows, { tag: "rows", count: 16_000 })));
    expect(written.ok ? written.value : written.message, "16,000 writes in one mutation").toBe(16_000);

    const readWarnings = (path: string): LogEntry[] =>
      logEntries().filter((entry) => entry.function?.path === path && entry.system_code === "warning:TooManyReads");
    /** Runs a mutation that succeeds and returns it with the reads the backend counted for it, from its warning. */
    const withReadsCounted = async (path: string, call: () => Promise<unknown>): Promise<{ value: unknown; reads: number }> => {
      const before = readWarnings(path).length;
      const value = await call();
      await waitForLog(() => readWarnings(path).length > before);
      const match = /actual: (\d+), limit: 4096/.exec(readWarnings(path).at(-1)?.message ?? "");
      return { value, reads: match === null ? Number.NaN : Number(match[1]) };
    };
    const tooManyReads = /Too many reads in a single function execution \(limit: 4096\)/;
    const ids = (): Promise<string[]> => client().query(api.probes.listRowIds, { tag: "rows", count: 4_200 });

    let rowIds = await ids();
    const reads4000 = await withReadsCounted("probes:readIds", () => client().mutation(api.probes.readIds, { ids: rowIds.slice(0, 4_000) }));
    expect(reads4000.value).toBe(4_000);
    const overhead = reads4000.reads - 4_000;
    expect(overhead, "reads a mutation counts besides its own gets").toBeGreaterThanOrEqual(0);
    const most = 4_096 - overhead;
    const readsMost = await withReadsCounted("probes:readIds", () => client().mutation(api.probes.readIds, { ids: rowIds.slice(0, most) }));
    expect(readsMost.value).toBe(most);
    expect(readsMost.reads, "reads counted at the most allowed").toBe(4_096);
    const overRead = await outcome(() => client().mutation(api.probes.readIds, { ids: rowIds.slice(0, most + 1) }));
    expect(overRead.ok ? "accepted" : overRead.message).toMatch(tooManyReads);

    const deletes4000 = await withReadsCounted("probes:deleteIds", () => client().mutation(api.probes.deleteIds, { ids: rowIds.slice(0, 4_000) }));
    expect(deletes4000.value).toBe(4_000);
    expect(deletes4000.reads, "4,000 deletes and no other read count as reads").toBe(4_000 + overhead);
    rowIds = await ids();
    const deletesMost = await withReadsCounted("probes:deleteIds", () => client().mutation(api.probes.deleteIds, { ids: rowIds.slice(0, most) }));
    expect(deletesMost.reads, "deletes counted at the most allowed").toBe(4_096);
    rowIds = await ids();
    const overDelete = await outcome(() => client().mutation(api.probes.deleteIds, { ids: rowIds.slice(0, most + 1) }));
    expect(overDelete.ok ? "accepted" : overDelete.message).toMatch(tooManyReads);

    const sized = await outcome(() => client().mutation(api.probes.cleanupSizedBatch, { tag: "rows" }));
    expect(sized.ok ? "not refused" : sized.message, "a delete batch of the fixture's cleanup size in one mutation").toBe("not refused");
    if (sized.ok) {
      const { batch, deleted } = sized.value as { batch: number; deleted: number };
      expect(deleted).toBe(batch);
    }

    // The component's own cleanup over one user with one account and 2,500 sessions: 2,501 rows.
    const seedDir = join(run.dir, "seed");
    mkdirSync(seedDir, { recursive: true });
    const now = Date.now();
    const importRows = async (table: string, rows: object[]): Promise<void> => {
      const file = join(seedDir, `${table}.jsonl`);
      writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join(NEWLINE)}${NEWLINE}`);
      await run.cliOk(["import", "--component", "evoauth", "--table", table, "--append", "--format", "jsonLines", "-y", file]);
    };
    await importRows("users", [{ displayName: "Seeded", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} }]);
    const users = await run.cliOk(["data", "users", "--component", "evoauth", "--format", "jsonLines"]);
    const seeded = users.stdout
      .split(NEWLINE)
      .filter((line) => line.trim().startsWith("{"))
      .map((line) => JSON.parse(line) as { _id: string; displayName: string })
      .find((user) => user.displayName === "Seeded");
    expect(seeded, "the seeded user").toBeDefined();
    const userId = seeded?._id ?? "";
    await importRows("accounts", [{ userId, provider: "github", providerUserId: "1", login: "seeded", linkedAt: now }]);
    await importRows(
      "sessions",
      Array.from({ length: 2_500 }, (_, n) => ({
        sessionId: `s${String(n).padStart(21, "0")}`,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: now + 86_400_000,
        // What createSession gives a row under the default retention of 90 days: the sign-in event's expiry, and
        // the row's own expiry plus the retention.
        eventsUntil: now + 7_776_000_000,
        purgeAt: now + 86_400_000 + 7_776_000_000,
        userAgent: "seeded",
        currentGeneration: 0,
        currentNonceHashes: ["seeded"],
      })),
    );
    expect(await client().mutation(api.probes.deleteSeededUser, { userId })).toEqual({ outcome: "started" });
    type SeededUser = { readonly displayName: string } | null;
    const readUser = async (): Promise<SeededUser> => (await client().query(api.probes.seededUser, { userId })) as SeededUser;
    let displayName = (await readUser())?.displayName;
    for (let attempt = 0; attempt < 120 && displayName !== ""; attempt += 1) {
      await pause(500);
      displayName = (await readUser())?.displayName;
    }
    expect(displayName, "the user is anonymised, so no row of theirs is left").toBe("");
    const cleanupRuns = (): LogEntry[] =>
      logEntries().filter(
        (entry) => entry.topic === "function_execution" && entry.function?.component_path === "evoauth" && entry.function.path === "jobs:cleanupBatch",
      );
    await waitForLog(() => cleanupRuns().length >= 3);
    // A fourth run would arrive straight after the third, since each run schedules the next with no delay.
    await pause(2_000);
    const batches = cleanupRuns();
    expect(batches.map((entry) => entry.status), "every cleanup batch of the 2,501-row user").toEqual(["success", "success", "success"]);
    expect(batches.map((entry) => entry.usage?.database_write_documents), "writes of each batch: 1,000 deletes, 1,000, then 501 and the events and user").toEqual([
      1_000, 1_000, 504,
    ]);
  });

  it("aborts a slow fetch with AbortSignal.timeout and refuses a redirect with redirect: error in an HTTP action", async () => {
    const response = await fetch(site(`/probe/fetch?base=${encodeURIComponent(context.fetchBase)}`));
    expect(response.status).toBe(200);
    const result = (await response.json()) as { timeout: string; timeoutMs: number; redirect: string; plain: string };
    expect(result.plain, "the fetch server answers a plain request").toBe("answered 200");
    expect(result.timeout, "a slow answer").toMatch(/^refused: /);
    expect(result.timeoutMs, "time before the abort").toBeLessThan(2_500);
    expect(result.redirect, "a redirect").toMatch(/^refused: /);
    measured.fetch = { abortSignalTimeout: result.timeout, redirectError: result.redirect };
  });

  it("answers HEAD on the handshake with 405 and Allow: GET, and delivers two Set-Cookie headers separately and unchanged", async () => {
    const head = await fetch(site("/auth/handshake"), { method: "HEAD" });
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("GET");
    const cookies = await fetch(site("/probe/cookies"));
    await cookies.body?.cancel();
    expect(cookies.headers.getSetCookie()).toEqual(["first=1; Path=/; HttpOnly", "second=2; Path=/; SameSite=Lax"]);
  });

  it("measures module state between requests, Object.keys(process.env) in an HTTP action and how rows share _creationTime", async () => {
    const first = (await (await fetch(site("/probe/state"))).json()) as { requestsSeen: number };
    const second = (await (await fetch(site("/probe/state"))).json()) as { requestsSeen: number };
    const keys = (await (await fetch(site("/probe/env-keys"))).json()) as { keys: string[] };
    const inOne = (await client().mutation(api.probes.stampMany, { batch: "one", count: 50 })) as number[];
    // Whether separate mutations share a value is a matter of timing, so rounds of 50 mutations fired together are
    // repeated, up to 20, until one round shows a shared value.
    let shared = false;
    for (let round = 0; round < 20 && !shared; round += 1) {
      const times = (await Promise.all(Array.from({ length: 50 }, () => client().mutation(api.probes.stampOne, { batch: `round-${round}` })))) as number[];
      shared = new Set(times).size < times.length;
    }
    expect(inOne).toHaveLength(50);
    measured.runtime = {
      moduleStateSurvivesRequests: second.requestsSeen > first.requestsSeen,
      processEnvKeysInHttpAction: [...keys.keys].sort(),
      distinctCreationTimesOf50InOneMutation: new Set(inOne).size,
      separateMutationsCanShareCreationTime: shared,
    };
  });

  it("matches recorded-facts.json, or rewrites it when asked with --record", () => {
    const facts = measured as Facts;
    for (const part of ["keyPickup", "fetch", "runtime"] as const) expect(facts[part], `${part} was measured`).toBeDefined();
    const text = `${JSON.stringify(facts, null, 2)}\n`;
    if (context.record) {
      writeFileSync(FACTS_FILE, text);
      return;
    }
    expect(existsSync(FACTS_FILE), "recorded-facts.json exists; run pnpm test:local-backend --record to write it").toBe(true);
    const recorded = JSON.parse(readFileSync(FACTS_FILE, "utf8")) as Record<string, unknown>;
    const differences: string[] = [];
    const compare = (path: string, was: unknown, now: unknown): void => {
      if (typeof was === "object" && was !== null && !Array.isArray(was) && typeof now === "object" && now !== null && !Array.isArray(now)) {
        for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) compare(`${path}.${key}`, (was as Record<string, unknown>)[key], (now as Record<string, unknown>)[key]);
        return;
      }
      if (JSON.stringify(was) !== JSON.stringify(now)) differences.push(`${path.slice(1)}: recorded ${JSON.stringify(was)}, measured ${JSON.stringify(now)}`);
    };
    compare("", recorded, JSON.parse(text));
    expect(differences, "facts that differ from recorded-facts.json (rewrite it on purpose with --record)").toEqual([]);
  });
});
