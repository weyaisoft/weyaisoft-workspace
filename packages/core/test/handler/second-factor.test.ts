// TST-0183 and the route half of TST-0185: the four second-factor routes (ARC-0119) through auth.handler on the
// in-memory adapter and its clock, a signed-in person turning two-step sign-in on, replacing the authenticator, making new
// backup codes and turning it off. Every code is computed from the secret the start answer gave, as an authenticator
// app would. The key is obviously fake fixed bytes. The Convex and SQLite adapters run the same operations through the
// storage contract.

import { describe, expect, it } from "vitest";
import { base64urlEncode } from "../../src/crypto/index.js";
import { computeTotp, stepAt } from "../../src/second-factor/index.js";
import type { AuthEventDoc, EmailChallengeDoc, SecondFactorDoc } from "../../src/storage/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, expectRefusal, request, sessionRow, signInDirect } from "./support.js";

const FAKE_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const ADDRESS = "ada@example.com";
const HOUR_MS = 3_600_000;

interface Signed {
  readonly sessionId: string;
  readonly userId: string;
  readonly token: string;
}

interface SecondFactorWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

async function secondFactorWorld(options: { readonly enabled?: boolean; readonly sender?: boolean } = {}): Promise<SecondFactorWorld> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      secondFactor: { enabled: options.enabled ?? true },
      ...(options.sender === false ? {} : { email: { sender: mail } }),
    },
    env: { EVO_AUTH_SECOND_FACTOR_KEY: FAKE_KEY },
  });
  return { world, mail };
}

/** Signs a browser in on the adapter (a new user, or `userId`'s) and takes its access token from POST /token. */
async function signIn(world: World, userId?: string): Promise<Signed> {
  const direct = await signInDirect(world, userId);
  const browser = new Browser(world);
  browser.jar.set(world.cookies.names.uat, direct.uat);
  browser.jar.set(world.cookies.names.refresh, direct.first.value);
  const issued = await browser.send("/token", { method: "POST" });
  expect(issued.status).toBe(200);
  return { sessionId: direct.sessionId, userId: direct.userId, token: browser.accessToken() };
}

/** Links an email account with ADDRESS to the user, so the notices have somewhere to go and the label is the address. */
async function withEmail(world: World, userId: string): Promise<void> {
  await world.adapter.transact((tx) =>
    tx.insert("accounts", { userId, provider: "email", providerUserId: ADDRESS, login: ADDRESS, linkedAt: tx.now(), email: ADDRESS, emailVerified: true, emailLower: ADDRESS }),
  );
}

/** Stamps the session's last verification now, as a confirmation of identity would. */
async function reverified(world: World, sessionId: string): Promise<void> {
  const row = sessionRow(world, sessionId);
  await world.adapter.transact((tx) => tx.patch("sessions", row._id, { lastVerifiedAt: tx.now() }));
}

function post(world: World, who: Signed, path: string, body?: unknown): Promise<Response> {
  return world.handle(request(world, path, { method: "POST", bearer: who.token, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

async function reasonOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(400);
  return (await json(response)).reason;
}

/** RFC 4648 base32 without padding, decoded: the secret as an authenticator app reads it. */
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

/** The code an authenticator app shows for the secret at the world's time, `offset` steps on. */
async function codeFor(world: World, secret: string, offset = 0): Promise<string> {
  return computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)) + offset);
}

/** A code that is not the secret's at any step of the window. */
async function wrongCode(world: World, secret: string): Promise<string> {
  const window = await Promise.all([-1, 0, 1].map((offset) => codeFor(world, secret, offset)));
  for (let n = 0; ; n++) {
    const candidate = String(n).padStart(6, "0");
    if (!window.includes(candidate)) return candidate;
  }
}

const factors = (world: World, userId: string): SecondFactorDoc[] => world.adapter.dump("secondFactors").filter((row) => row.userId === userId);
const events = (world: World, userId: string): AuthEventDoc[] => world.adapter.dump("authEvents").filter((row) => row.userId === userId);
const notices = (world: World, userId: string): EmailChallengeDoc[] => world.adapter.dump("emailChallenges").filter((row) => row.userId === userId);

/** Start with a fresh verification; the start answer. */
async function started(world: World, who: Signed): Promise<{ readonly secret: string; readonly uri: string; readonly qrSvg: string }> {
  await reverified(world, who.sessionId);
  const response = await post(world, who, "/second-factor/totp/start");
  expect(response.status).toBe(200);
  return (await json(response)) as { secret: string; uri: string; qrSvg: string };
}

/** Turns two-step sign-in on: start and a right code; the secret and the ten codes shown. */
async function enabled(world: World, who: Signed): Promise<{ readonly secret: string; readonly codes: string[] }> {
  const { secret } = await started(world, who);
  const response = await post(world, who, "/second-factor/totp/confirm", { code: await codeFor(world, secret) });
  expect(response.status).toBe(200);
  return { secret, codes: (await json(response)).backupCodes as string[] };
}

describe("the second factor's routes while secondFactor.enabled is off (TST-0185)", () => {
  it("answer every method the generic 404, as a path the table does not list", async () => {
    const { world } = await secondFactorWorld({ enabled: false });
    const ada = await signIn(world);
    for (const path of ["/second-factor/totp/start", "/second-factor/totp/confirm", "/second-factor/backup-codes/regenerate", "/second-factor/remove"]) {
      for (const method of ["POST", "GET"]) {
        await expectRefusal(await world.handle(request(world, path, { method, bearer: ada.token })), 404, "not_found");
      }
    }
    expect(world.adapter.dump("secondFactors")).toEqual([]);
  });
});

describe("TST-0183: turning two-step sign-in on, replacing the authenticator, new backup codes and turning it off", () => {
  it("start needs a recent verification and uses it up; it answers the secret, the URI with the address as label and the QR code", async () => {
    const { world } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);

    await expectRefusal(await post(world, ada, "/second-factor/totp/start"), 403, "reverification_required");
    expect(factors(world, ada.userId)).toEqual([]);

    const answer = await started(world, ada);
    expect(Object.keys(answer).sort()).toEqual(["qrSvg", "secret", "uri"]);
    expect(answer.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(answer.uri).toBe(
      `otpauth://totp/app.example.com:${encodeURIComponent(ADDRESS)}?secret=${answer.secret}&issuer=app.example.com&algorithm=SHA1&digits=6&period=30`,
    );
    expect(answer.qrSvg.startsWith("<svg")).toBe(true);
    // Stored sealed, unconfirmed, and the verification is used up: a second start is refused.
    const [row] = factors(world, ada.userId);
    expect([row?.confirmedAt, row?.secretSealed.includes(answer.secret)]).toEqual([undefined, false]);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    await expectRefusal(await post(world, ada, "/second-factor/totp/start"), 403, "reverification_required");
  });

  it("uses the display name as the label for a person with no email address", async () => {
    const { world } = await secondFactorWorld();
    const bob = await signIn(world);
    const { uri } = await started(world, bob);
    expect(uri.startsWith(`otpauth://totp/app.example.com:${encodeURIComponent("Handler Tester")}?`)).toBe(true);
  });

  it("confirm refuses a wrong code and a malformed body, then a right one turns it on and answers the ten codes once", async () => {
    const { world, mail } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    const { secret } = await started(world, ada);

    expect(await reasonOf(await post(world, ada, "/second-factor/totp/confirm", { code: await wrongCode(world, secret) }))).toBe("wrong_code");
    expect(await reasonOf(await post(world, ada, "/second-factor/totp/confirm", { code: "12345" }))).toBe("wrong_code");
    for (const body of [{}, { code: 123456 }, { code: "123456", extra: 1 }]) {
      await expectRefusal(await post(world, ada, "/second-factor/totp/confirm", body), 400, "invalid_request");
    }
    expect(factors(world, ada.userId)[0]?.confirmedAt).toBeUndefined();

    const response = await post(world, ada, "/second-factor/totp/confirm", { code: await codeFor(world, secret) });
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(Object.keys(body).sort()).toEqual(["backupCodes", "enabled"]);
    const codes = body.backupCodes as string[];
    expect(codes).toHaveLength(10);
    for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(new Set(codes).size).toBe(10);
    const [row] = factors(world, ada.userId);
    expect([row?.confirmedAt, row?.backupCodeHashes.length]).toEqual([world.clock.now(), 10]);
    expect(events(world, ada.userId).map((event) => event.type)).toContain("second_factor_enabled");

    // A second confirm finds nothing waiting.
    expect(await reasonOf(await post(world, ada, "/second-factor/totp/confirm", { code: await codeFor(world, secret, 1) }))).toBe("challenge_expired");

    // The notice: queued by the confirm, sent by the job, to the email account, with no link.
    expect(notices(world, ada.userId).map((row) => row.purpose)).toEqual(["second_factor_enabled"]);
    await world.runJobs();
    expect(mail.messages.map((message) => [message.to, message.subject])).toEqual([[ADDRESS, "Two-step sign-in is on for your app.example.com account"]]);
    expect(mail.messages[0]?.html).not.toMatch(/href=/);
  });

  it("refuses a set-up more than an hour old at confirm", async () => {
    const { world } = await secondFactorWorld();
    const ada = await signIn(world);
    const { secret } = await started(world, ada);
    world.clock.advance(HOUR_MS + 1);
    // The access token has lapsed by now; the same person signs in again.
    const again = await signIn(world, ada.userId);
    expect(await reasonOf(await post(world, again, "/second-factor/totp/confirm", { code: await codeFor(world, secret) }))).toBe("challenge_expired");
    expect(factors(world, ada.userId)[0]?.confirmedAt).toBeUndefined();
  });

  it("regenerate needs a recent verification and uses it up, replaces every code and answers the new ten once", async () => {
    const { world, mail } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    await expectRefusal(await post(world, ada, "/second-factor/backup-codes/regenerate"), 404, "not_found");
    const { codes } = await enabled(world, ada);
    const before = factors(world, ada.userId)[0]?.backupCodeHashes;

    await expectRefusal(await post(world, ada, "/second-factor/backup-codes/regenerate"), 403, "reverification_required");
    expect(factors(world, ada.userId)[0]?.backupCodeHashes).toEqual(before);

    await reverified(world, ada.sessionId);
    const response = await post(world, ada, "/second-factor/backup-codes/regenerate");
    expect(response.status).toBe(200);
    const fresh = (await json(response)).backupCodes as string[];
    expect(fresh).toHaveLength(10);
    expect(fresh.filter((code) => codes.includes(code))).toEqual([]);
    expect(factors(world, ada.userId)[0]?.backupCodeHashes.filter((hash) => before?.includes(hash))).toEqual([]);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    await expectRefusal(await post(world, ada, "/second-factor/backup-codes/regenerate"), 403, "reverification_required");
    expect(events(world, ada.userId).map((event) => event.type)).toContain("backup_codes_regenerated");

    await world.runJobs();
    const changed = mail.messages.find((message) => message.subject === "Two-step sign-in was changed for your app.example.com account");
    expect(changed?.text).toContain("New backup codes were made; the old ones no longer work.");
  });

  it("replaces a confirmed authenticator: the old one works until a right code for the new one, the codes and enabledAt are kept", async () => {
    const { world, mail } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    const old = await enabled(world, ada);
    const [first] = factors(world, ada.userId);
    world.clock.advance(60_000);

    const replacement = await started(world, ada);
    expect(replacement.secret).not.toBe(old.secret);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBeUndefined();
    const [pending] = factors(world, ada.userId);
    expect([pending?.secretSealed, pending?.confirmedAt, pending?.pendingSecretSealed === undefined]).toEqual([first?.secretSealed, first?.confirmedAt, false]);

    // A wrong code leaves the old authenticator in place; a code from the old app is no code for the new one.
    expect(await reasonOf(await post(world, ada, "/second-factor/totp/confirm", { code: await wrongCode(world, replacement.secret) }))).toBe("wrong_code");
    expect(factors(world, ada.userId)[0]?.secretSealed).toBe(first?.secretSealed);

    const response = await post(world, ada, "/second-factor/totp/confirm", { code: await codeFor(world, replacement.secret) });
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ replaced: true });
    const [swapped] = factors(world, ada.userId);
    expect(swapped?.secretSealed).toBe(pending?.pendingSecretSealed);
    expect([swapped?.pendingSecretSealed, swapped?.confirmedAt, swapped?.backupCodeHashes]).toEqual([undefined, first?.confirmedAt, first?.backupCodeHashes]);
    expect(events(world, ada.userId).map((event) => event.type).filter((type) => type.startsWith("second_factor"))).toEqual([
      "second_factor_enabled",
      "second_factor_replaced",
    ]);
    await world.runJobs();
    expect(mail.messages.map((message) => message.subject)).toEqual([
      "Two-step sign-in is on for your app.example.com account",
      "Two-step sign-in was changed for your app.example.com account",
    ]);
    expect(mail.messages[1]?.text).toContain("Your authenticator app was replaced.");
  });

  it("remove needs a recent verification and keeps it, ends the other sessions and spares the caller's", async () => {
    const { world, mail } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    const other = await signIn(world, ada.userId);
    await enabled(world, ada);

    await expectRefusal(await post(world, ada, "/second-factor/remove"), 403, "reverification_required");
    expect(factors(world, ada.userId)).toHaveLength(1);

    await reverified(world, ada.sessionId);
    const stamp = sessionRow(world, ada.sessionId).lastVerifiedAt;
    const response = await post(world, ada, "/second-factor/remove");
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ done: true });
    expect(factors(world, ada.userId)).toEqual([]);
    expect(sessionRow(world, ada.sessionId).lastVerifiedAt).toBe(stamp);
    expect((await world.storage.checkSession(ada.sessionId)).outcome).toBe("live");
    expect((await world.storage.checkSession(other.sessionId)).outcome).not.toBe("live");
    const types = events(world, ada.userId);
    expect(types.find((event) => event.type === "session_revoked")?.reason).toBe("credential_removed");
    expect(types.find((event) => event.type === "second_factor_removed")?.actorUserId).toBeUndefined();

    await expectRefusal(await post(world, ada, "/second-factor/remove"), 404, "not_found");
    await world.runJobs();
    const removed = mail.messages.find((message) => message.subject === "Two-step sign-in was turned off for your app.example.com account");
    expect(removed?.text).toContain("Your other devices were signed out.");
    expect(removed?.text).not.toContain("administrator");
  });

  it("makes every change with no email.sender, and queues no notice", async () => {
    const { world } = await secondFactorWorld({ sender: false });
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    await enabled(world, ada);
    await reverified(world, ada.sessionId);
    expect((await post(world, ada, "/second-factor/remove")).status).toBe(200);
    expect(notices(world, ada.userId)).toEqual([]);
  });

  it("shows the secret in the start answer alone and the codes in the confirm and regenerate answers alone, and logs none of them", async () => {
    const { world } = await secondFactorWorld();
    const ada = await signIn(world);
    await withEmail(world, ada.userId);
    const { secret, codes } = await enabled(world, ada);
    await reverified(world, ada.sessionId);
    const regenerated = (await json(await post(world, ada, "/second-factor/backup-codes/regenerate"))).backupCodes as string[];
    await reverified(world, ada.sessionId);
    await post(world, ada, "/second-factor/remove");
    await world.runJobs();

    const bodies = await Promise.all(world.responses.map(async (response) => [new URL(response.url || "http://x/").pathname, await response.clone().text()] as const));
    const holding = (needle: string) => bodies.filter(([, text]) => text.includes(needle)).length;
    expect(holding(secret)).toBe(1);
    for (const code of codes) expect(holding(code)).toBe(1);
    for (const code of regenerated) expect(holding(code)).toBe(1);
    // Nothing stored, logged or sent holds the secret or a code.
    const everything = JSON.stringify([
      world.adapter.dump("secondFactors"),
      world.adapter.dump("authEvents"),
      world.adapter.dump("emailChallenges"),
      world.adapter.jobs.list(),
      world.logLines,
    ]);
    for (const needle of [secret, ...codes, ...regenerated, ...codes.map((code) => code.replace("-", ""))]) expect(everything).not.toContain(needle);
  });
});

describe("GET /me's secondFactor member (TST-0185)", () => {
  const me = async (world: World, who: Signed) => {
    const response = await world.handle(request(world, "/me", { bearer: who.token }));
    expect(response.status).toBe(200);
    return (await json(response)).secondFactor;
  };

  it("carries the authenticator, the codes left and enabledAt for a person with one, and no enabledAt for one without", async () => {
    const { world } = await secondFactorWorld();
    const ada = await signIn(world);
    expect(await me(world, ada)).toEqual({ authenticator: false, backupCodesRemaining: 0 });
    await started(world, ada);
    // An unconfirmed set-up is no authenticator yet.
    expect(await me(world, ada)).toEqual({ authenticator: false, backupCodesRemaining: 0 });
    const bob = await signIn(world);
    await enabled(world, bob);
    expect(await me(world, bob)).toEqual({ authenticator: true, backupCodesRemaining: 10, enabledAt: factors(world, bob.userId)[0]?.confirmedAt });
  });

  it("carries the member while secondFactor.enabled is off", async () => {
    const { world } = await secondFactorWorld({ enabled: false });
    const ada = await signIn(world);
    expect(await me(world, ada)).toEqual({ authenticator: false, backupCodesRemaining: 0 });
  });
});
