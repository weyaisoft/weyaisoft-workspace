// TST-0190 and the route half of TST-0191 and TST-0192: POST /second-factor/reverify (ARC-0120) through auth.handler on
// the in-memory adapter and its clock. A person with an authenticator confirms identity with a code computed from the
// secret the start answer gave, as an authenticator app would, or with a backup code; each confirms once, a wrong one is
// counted in the second-step buckets, and the answer carries a new token whose vat is the stamp just written. An app's
// own requireRecentVerification leaves that confirmation for Evo Auth's own change that follows. The key is obviously
// fake fixed bytes.

import { describe, expect, it, vi } from "vitest";
import { base64urlEncode } from "../../src/crypto/index.js";
import { requireRecentVerification } from "../../src/index.js";
import { computeTotp, stepAt } from "../../src/second-factor/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, expectRefusal, sessionRow, signInDirect } from "./support.js";

const FAKE_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const ADDRESS = "ada@example.com";

interface Person {
  readonly browser: Browser;
  readonly sessionId: string;
  readonly userId: string;
}

async function reverifyWorld(config: Record<string, unknown> = {}): Promise<{ readonly world: World; readonly mail: MemorySender }> {
  const mail = memorySender();
  const world = await createWorld({
    config: { secondFactor: { enabled: true }, email: { sender: mail }, ...config },
    env: { EVO_AUTH_SECOND_FACTOR_KEY: FAKE_KEY },
  });
  return { world, mail };
}

/** A browser signed in on the adapter with its uat and refresh cookies, holding an access token from POST /token. */
async function signIn(world: World, address = ADDRESS): Promise<Person> {
  const direct = await signInDirect(world);
  const browser = new Browser(world);
  browser.jar.set(world.cookies.names.uat, direct.uat);
  browser.jar.set(world.cookies.names.refresh, direct.first.value);
  expect((await browser.send("/token", { method: "POST" })).status).toBe(200);
  await world.adapter.transact((tx) =>
    tx.insert("accounts", { userId: direct.userId, provider: "email", providerUserId: address, login: address, linkedAt: tx.now(), email: address, emailVerified: true, emailLower: address }),
  );
  return { browser, sessionId: direct.sessionId, userId: direct.userId };
}

function post(person: Person, path: string, body?: unknown, cookie?: string): Promise<Response> {
  return person.browser.send(path, {
    method: "POST",
    bearer: person.browser.accessToken(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(cookie === undefined ? {} : { cookie }),
  });
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

function fromBase32(text: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const character of text) {
    acc = (acc << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

async function codeFor(world: World, secret: string, offset = 0): Promise<string> {
  return computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)) + offset);
}

async function wrongCodeFor(world: World, secret: string): Promise<string> {
  const window = await Promise.all([-1, 0, 1].map((offset) => codeFor(world, secret, offset)));
  for (let n = 0; ; n++) {
    const candidate = String(n).padStart(6, "0");
    if (!window.includes(candidate)) return candidate;
  }
}

async function stamp(world: World, sessionId: string, value: number | undefined): Promise<void> {
  const row = sessionRow(world, sessionId);
  await world.adapter.transact((tx) => tx.patch("sessions", row._id, { lastVerifiedAt: value }));
}

/** Turns two-step sign-in on through the routes; the verification the start used is gone afterwards. */
async function enrolled(world: World, person: Person): Promise<{ readonly secret: string; readonly codes: string[] }> {
  await stamp(world, person.sessionId, world.clock.now());
  const started = await post(person, "/second-factor/totp/start");
  expect(started.status).toBe(200);
  const secret = (await json(started)).secret as string;
  const confirmed = await post(person, "/second-factor/totp/confirm", { code: await codeFor(world, secret) });
  expect(confirmed.status).toBe(200);
  expect(sessionRow(world, person.sessionId).lastVerifiedAt).toBeUndefined();
  return { secret, codes: (await json(confirmed)).backupCodes as string[] };
}

function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(atob((token.split(".")[1] as string).replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
}

/** The answer of a confirmation: 200 { done, accessToken, expiresAt }, the token the browser now holds, vat the stamp. */
async function expectConfirmed(world: World, person: Person, response: Response): Promise<void> {
  expect(response.status).toBe(200);
  const body = await json(response);
  expect(Object.keys(body).sort()).toEqual(["accessToken", "done", "expiresAt"]);
  expect(body.accessToken).toBe(person.browser.accessToken());
  const stamped = sessionRow(world, person.sessionId).lastVerifiedAt;
  expect(stamped).toBe(world.clock.now());
  expect(claimsOf(body.accessToken as string).vat).toBe(Math.floor((stamped as number) / 1000));
}

async function expectWrongCode(response: Response): Promise<void> {
  expect(response.status).toBe(400);
  expect(await json(response)).toEqual({ error: "invalid_request", reason: "wrong_code" });
}

const bucketCount = (world: World, prefix: string): number =>
  world.adapter
    .dump("rateLimits")
    .filter((row) => row.key.startsWith(prefix))
    .reduce((sum, row) => sum + row.count, 0);

describe("TST-0190: POST /second-factor/reverify", () => {
  it("is not listed while secondFactor.enabled is off", async () => {
    const { world } = await reverifyWorld({ secondFactor: { enabled: false } });
    const ada = await signIn(world);
    await expectRefusal(await post(ada, "/second-factor/reverify", { method: "authenticator", code: "123456" }), 404, "not_found");
  });

  it("confirms with an authenticator code once, answering a new token whose vat is the stamp; the same code again is wrong", async () => {
    const { world } = await reverifyWorld();
    const ada = await signIn(world);
    const { secret } = await enrolled(world, ada);
    const me = await json(await ada.browser.send("/me", { bearer: ada.browser.accessToken() }));
    expect((me.secondFactor as { authenticator: boolean }).authenticator).toBe(true);

    world.clock.advance(30_000);
    const code = await codeFor(world, secret);
    await expectConfirmed(world, ada, await post(ada, "/second-factor/reverify", { method: "authenticator", code }));
    expect(world.adapter.dump("authEvents").filter((event) => event.type === "reverified" && event.sessionId === ada.sessionId)).toHaveLength(1);
    expect(bucketCount(world, "second_factor_")).toBe(0);

    await stamp(world, ada.sessionId, undefined);
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "authenticator", code }));
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    expect([bucketCount(world, "second_factor_user:"), bucketCount(world, "second_factor_address:")]).toEqual([1, 1]);
  });

  it("refuses a wrong code, counting both buckets and stamping nothing", async () => {
    const { world } = await reverifyWorld();
    const ada = await signIn(world);
    const { secret } = await enrolled(world, ada);
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "authenticator", code: await wrongCodeFor(world, secret) }));
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "backup_code", code: "AAAAA-AAAAA" }));
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "backup_code", code: "not a code" }));
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    expect([bucketCount(world, "second_factor_user:"), bucketCount(world, "second_factor_address:")]).toEqual([3, 3]);
  });

  it("confirms with a backup code, which is used up, records backup_code_used and sends its notice; the code is then wrong", async () => {
    const { world, mail } = await reverifyWorld();
    const ada = await signIn(world);
    const { codes } = await enrolled(world, ada);
    await world.runJobs();
    mail.clear();
    const code = (codes[3] as string).toLowerCase().replace("-", " ");
    await expectConfirmed(world, ada, await post(ada, "/second-factor/reverify", { method: "backup_code", code }));
    expect(world.adapter.dump("secondFactors")[0]?.backupCodeHashes).toHaveLength(9);
    expect(world.adapter.dump("authEvents").filter((event) => event.type === "backup_code_used")).toHaveLength(1);
    await world.runJobs();
    expect(mail.lastTo(ADDRESS)?.type).toBe("backup_code_used");
    await stamp(world, ada.sessionId, undefined);
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "backup_code", code: codes[3] }));
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
  });

  it("refuses a body that is not exactly { method, code } with a method it takes, counting nothing", async () => {
    const { world } = await reverifyWorld();
    const ada = await signIn(world);
    await enrolled(world, ada);
    for (const body of [{ method: "sms", code: "123456" }, { method: "passkey", code: "123456" }, { code: "123456" }, { method: "authenticator", code: 123456 }, { method: "authenticator", code: "1", extra: true }]) {
      await expectRefusal(await post(ada, "/second-factor/reverify", body), 400, "invalid_request");
    }
    expect(bucketCount(world, "second_factor_")).toBe(0);
  });

  it("answers not_found for a person with no second factor, and invalid_refresh without the session's refresh cookie, stamping and using nothing", async () => {
    const { world } = await reverifyWorld();
    const bob = await signIn(world, "bob@example.com");
    await expectRefusal(await post(bob, "/second-factor/reverify", { method: "authenticator", code: "123456" }), 404, "not_found");
    const ada = await signIn(world);
    const { codes } = await enrolled(world, ada);
    await expectRefusal(await post(ada, "/second-factor/reverify", { method: "backup_code", code: codes[0] }, ""), 401, "invalid_refresh");
    expect(world.adapter.dump("secondFactors").find((row) => row.userId === ada.userId)?.backupCodeHashes).toHaveLength(10);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
  });

  it("refuses with 429 and Retry-After while the person's bucket is full, a right code included", async () => {
    const { world } = await reverifyWorld({ rateLimits: { second_factor_user: { limit: 2, windowSeconds: 900 } } });
    const ada = await signIn(world);
    const { secret } = await enrolled(world, ada);
    const wrong = await wrongCodeFor(world, secret);
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "authenticator", code: wrong }));
    await expectWrongCode(await post(ada, "/second-factor/reverify", { method: "authenticator", code: wrong }));
    const limited = await post(ada, "/second-factor/reverify", { method: "authenticator", code: await codeFor(world, secret) });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    expect(world.adapter.dump("secondFactors")[0]?.confirmedAt).toBeDefined();
  });
});

describe("TST-0192: an app's own step-up leaves the confirmation for Evo Auth's own change", () => {
  it("requireRecentVerification on the answer's token is ok, writes nothing, and new backup codes then use the confirmation up", async () => {
    const { world } = await reverifyWorld();
    const ada = await signIn(world);
    const { secret } = await enrolled(world, ada);
    world.clock.advance(30_000);
    const response = await post(ada, "/second-factor/reverify", { method: "authenticator", code: await codeFor(world, secret) });
    await expectConfirmed(world, ada, response);
    const vat = claimsOf((await json(response)).accessToken as string).vat as number;
    const before = JSON.stringify(world.adapter.dump("sessions"));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(world.clock.now());
      expect(requireRecentVerification({ verifiedAt: vat * 1000 }, { maxAgeSeconds: 600 })).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
    expect(JSON.stringify(world.adapter.dump("sessions"))).toBe(before);
    expect((await post(ada, "/second-factor/backup-codes/regenerate")).status).toBe(200);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    await expectRefusal(await post(ada, "/second-factor/backup-codes/regenerate"), 403, "reverification_required");
  });
});
