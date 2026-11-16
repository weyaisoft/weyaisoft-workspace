// TST-0224, and createAuth's half of TST-0226: the second-factor routes while EVO_AUTH_SECOND_FACTOR_KEY is replaced
// (review 20 section 3 as section 10 replaces it, Q2, Q5, Q7 to Q9; ARC-0144), through auth.handler on the in-memory
// adapter and its clock. A person's values are made through the routes under the current key and then sealed again here
// under the previous key, or under a third key that is neither, as a row written before the change would be. Every key is
// made in the test from obviously fake fixed bytes; no key, secret, code or sealed value is printed.

import { describe, expect, it, vi } from "vitest";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { deriveSecondFactorSecretKey } from "../../src/crypto/keys.js";
import {
  type SecondFactorKeys,
  computeTotp,
  matchBackupCode,
  openRow,
  sealBackupCode,
  sealSecret,
  stepAt,
} from "../../src/second-factor/index.js";
import { flows } from "../../src/storage/flows/index.js";
import type { SecondFactorDoc } from "../../src/storage/records.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, sessionRow } from "./support.js";

// Every key material deriveSecondFactorSecretKey is given, copied before createAuth wipes it, for TST-0226's check.
const derived = vi.hoisted(() => ({ bytes: [] as Uint8Array[] }));
vi.mock("../../src/crypto/keys.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/crypto/keys.js")>();
  return {
    ...actual,
    deriveSecondFactorSecretKey: (bytes: Uint8Array) => {
      derived.bytes.push(Uint8Array.from(bytes));
      return actual.deriveSecondFactorSecretKey(bytes);
    },
  };
});

const keyText = (fill: number): string => base64urlEncode(new Uint8Array(32).fill(fill));
const CURRENT = keyText(0x5f);
const PREVIOUS = keyText(0x61);
const THIRD = keyText(0x77);
const PEPPER = keyText(0x3c);
const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";

/** What a replaced storage operation runs after the real readSecondFactor, once per call while it is set. */
interface Hooks {
  world?: World;
  afterRead?: () => Promise<void>;
}

interface RotationWorld {
  readonly world: World;
  readonly mail: MemorySender;
  readonly hooks: Hooks;
}

async function rotationWorld(previous: string | undefined = PREVIOUS): Promise<RotationWorld> {
  const mail = memorySender();
  const hooks: Hooks = {};
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: true, link: false },
      password: { breachCheck: false },
      secondFactor: { enabled: true },
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: PEPPER, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: previous },
    replace: {
      readSecondFactor: async (...args: unknown[]) => {
        const read = await (hooks.world as World).adapter.transact((tx) => flows.readSecondFactor(tx, args[0] as string));
        await hooks.afterRead?.();
        return read;
      },
    },
  });
  hooks.world = world;
  return { world, mail, hooks };
}

const decoded = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "base64url"));
const keyOf = (text: string): Promise<CryptoKey> => deriveSecondFactorSecretKey(decoded(text));

async function send(browser: Browser, path: string, body?: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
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

const codeFor = (world: World, secret: string, offset = 0): Promise<string> => computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)) + offset);

async function wrongCode(world: World, secret: string): Promise<string> {
  const window = await Promise.all([-1, 0, 1].map((offset) => codeFor(world, secret, offset)));
  for (let n = 0; ; n++) {
    const candidate = String(n).padStart(6, "0");
    if (!window.includes(candidate)) return candidate;
  }
}

function sessionIdOf(browser: Browser): string {
  return JSON.parse(atob(browser.accessToken().split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
}

const factorOf = (world: World): SecondFactorDoc => {
  const row = world.adapter.dump("secondFactors")[0];
  if (row === undefined) throw new Error("test: no second factor");
  return row;
};

async function patchFactor(world: World, patch: Partial<SecondFactorDoc>): Promise<void> {
  const row = factorOf(world);
  await world.adapter.transact((tx) => tx.patch("secondFactors", row._id, patch));
}

/** Ada signed up and signed in, with a fresh verification; her browser and token. */
async function adaSignedIn(t: RotationWorld): Promise<{ readonly browser: Browser; readonly token: string }> {
  const browser = new Browser(t.world);
  expect((await send(browser, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
  expect((await send(browser, "/email/verify", { code: t.mail.lastTo(ADA)?.code })).status).toBe(200);
  const row = sessionRow(t.world, sessionIdOf(browser));
  await t.world.adapter.transact((tx) => tx.patch("sessions", row._id, { lastVerifiedAt: tx.now() }));
  return { browser, token: browser.accessToken() };
}

/** Ada with an authenticator turned on through the routes; the secret as base32 and the ten codes as shown. */
async function adaEnrolled(t: RotationWorld): Promise<{ readonly secret: string; readonly codes: string[]; readonly browser: Browser }> {
  const { browser, token } = await adaSignedIn(t);
  const started = await send(browser, "/second-factor/totp/start", undefined, token);
  const secret = (await bodyOf(started)).secret as string;
  const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, secret) }, token);
  expect(confirmed.status).toBe(200);
  t.world.clock.advance(30_000);
  return { secret, codes: (await bodyOf(confirmed)).backupCodes as string[], browser };
}

/** Seals Ada's secret and codes again under the given keys, as values written before the key changed. */
async function sealedAgain(t: RotationWorld, secret: string, codes: readonly string[], secretKey: string, codeKey: string = secretKey): Promise<void> {
  const forSecret = await keyOf(secretKey);
  const forCodes = await keyOf(codeKey);
  const backupCodeHashes: string[] = [];
  for (const code of codes) backupCodeHashes.push(await sealBackupCode(forCodes, code));
  await patchFactor(t.world, { secretSealed: await sealSecret(forSecret, fromBase32(secret)), backupCodeHashes });
}

/** Which key each value of Ada's row opens under now. */
async function underWhich(world: World): Promise<{ readonly secret: string; readonly codes: string[] }> {
  const keys: SecondFactorKeys = { current: await keyOf(CURRENT), previous: await keyOf(PREVIOUS) };
  const row = factorOf(world);
  const opened = await openRow(keys, { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed ?? null, backupCodeHashes: row.backupCodeHashes });
  return { secret: opened.secret?.under ?? "neither", codes: opened.codes.map((code) => code?.under ?? "neither") };
}

/** A password sign-in in a new browser that stops at the second step. */
async function pending(world: World): Promise<Browser> {
  const browser = new Browser(world);
  const response = await send(browser, "/email/sign-in/password", { email: ADA, password: PASSWORD });
  expect(Object.keys(await bodyOf(response))).toEqual(["secondFactor"]);
  return browser;
}

const verify = (browser: Browser, method: "authenticator" | "backup_code", code: string): Promise<Response> => send(browser, "/signin/second-factor/verify", { method, code });

const attempts = (world: World): number | undefined => world.adapter.dump("signInChallenges")[0]?.attempts;
const bucketRows = (world: World): number => world.adapter.dump("rateLimits").filter((row) => row.key.startsWith("second_factor")).length;
const unusableLines = (world: World) => world.logLines.filter(([event]) => event === "second_factor.key_unusable");

async function expectUnavailable(response: Response): Promise<void> {
  expect(response.status).toBe(503);
  expect(await bodyOf(response)).toEqual({ error: "unavailable" });
}

describe("TST-0224: the open order", () => {
  it("opens a value under the current key, then the previous one, and gives nothing for neither", async () => {
    const current = await keyOf(CURRENT);
    const previous = await keyOf(PREVIOUS);
    const third = await keyOf(THIRD);
    const secret = new Uint8Array(20).fill(7);
    const texts = {
      secretSealed: await sealSecret(current, secret),
      pendingSecretSealed: await sealSecret(previous, secret),
      backupCodeHashes: [await sealBackupCode(previous, "0123456789"), await sealBackupCode(third, "ABCDEFGHJK"), await sealBackupCode(current, "1123456789")],
    };
    const both = await openRow({ current, previous }, texts);
    expect([both.secret?.under, both.pending?.under, both.codes.map((code) => code?.under ?? null)]).toEqual(["current", "previous", ["previous", null, "current"]]);
    const currentOnly = await openRow({ current, previous: null }, texts);
    expect([currentOnly.secret?.under, currentOnly.pending, currentOnly.codes.map((code) => code?.under ?? null)]).toEqual(["current", null, [null, null, "current"]]);
    // Every opened code is compared, whichever matches: the first and the last are both found.
    expect(await matchBackupCode(both, "01234-56789")).toBe(0);
    expect(await matchBackupCode(both, "1123456789")).toBe(2);
    expect(await matchBackupCode(both, "ABCDEFGHJK")).toBe(-1);
  });
});

describe("TST-0224: the sign-in second step under two keys", () => {
  it("an authenticator code against a secret under the current key signs in as today and changes nothing else", async () => {
    const t = await rotationWorld();
    const { secret } = await adaEnrolled(t);
    const before = factorOf(t.world).secretSealed;
    const response = await verify(await pending(t.world), "authenticator", await codeFor(t.world, secret));
    expect(response.status).toBe(200);
    expect(factorOf(t.world).secretSealed).toBe(before);
    expect(await underWhich(t.world)).toEqual({ secret: "current", codes: Array(10).fill("current") });
  });

  it("an authenticator code against values under the previous key signs in and moves the whole row to the current key", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    expect(await underWhich(t.world)).toEqual({ secret: "previous", codes: Array(10).fill("previous") });
    const response = await verify(await pending(t.world), "authenticator", await codeFor(t.world, secret));
    expect(response.status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "current", codes: Array(10).fill("current") });
    // The codes stay the same codes: one of them still signs in.
    t.world.clock.advance(1_000);
    expect((await verify(await pending(t.world), "backup_code", codes[4] as string)).status).toBe(200);
  });

  it("a backup code under the previous key signs in, is used up, and the rest move to the current key", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const response = await verify(await pending(t.world), "backup_code", (codes[9] as string).toLowerCase());
    expect(response.status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "current", codes: Array(9).fill("current") });
    expect(await verify(await pending(t.world), "backup_code", codes[9] as string).then((r) => bodyOf(r))).toEqual({ error: "invalid_request", reason: "wrong_code" });
  });

  it("a secret under neither key is 503, logged by its cause alone, with no attempt, no bucket and no audit event", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, THIRD, PREVIOUS);
    const browser = await pending(t.world);
    const events = t.world.adapter.dump("authEvents").length;
    await expectUnavailable(await verify(browser, "authenticator", await codeFor(t.world, secret)));
    expect([attempts(t.world), bucketRows(t.world), t.world.adapter.dump("authEvents").length]).toEqual([0, 0, events]);
    expect(unusableLines(t.world)).toEqual([["second_factor.key_unusable", "unavailable"]]);
    const userId = factorOf(t.world).userId;
    for (const [event, code] of t.world.logLines) expect(`${event} ${code ?? ""}`).not.toContain(userId);
    // A backup code of that row still opens, so it is checked and signs in: the 503 depends on the value checked.
    expect((await verify(browser, "backup_code", codes[0] as string)).status).toBe(200);
    expect((await underWhich(t.world)).secret).toBe("neither");
  });

  it("a backup code is 503 when any one of the row's codes opens under neither key, while an authenticator code passes and the reseal is skipped", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const row = factorOf(t.world);
    await patchFactor(t.world, { backupCodeHashes: [...row.backupCodeHashes.slice(0, 9), await sealBackupCode(await keyOf(THIRD), codes[9] as string)] });
    const browser = await pending(t.world);
    await expectUnavailable(await verify(browser, "backup_code", codes[0] as string));
    expect([attempts(t.world), bucketRows(t.world)]).toEqual([0, 0]);
    expect((await verify(browser, "authenticator", await codeFor(t.world, secret))).status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "previous", codes: [...Array(9).fill("previous"), "neither"] });
  });

  it("a pending secret that opens under neither key only stops the reseal", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    await patchFactor(t.world, { pendingSecretSealed: await sealSecret(await keyOf(THIRD), new Uint8Array(20).fill(3)), pendingCreatedAt: t.world.clock.now() });
    expect((await verify(await pending(t.world), "authenticator", await codeFor(t.world, secret))).status).toBe(200);
    expect((await underWhich(t.world)).secret).toBe("previous");
  });

  it("a wrong backup code counts one wrong attempt in both buckets, as a wrong authenticator code does, with no code consumed", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    expect(await bodyOf(await verify(browser, "backup_code", "ZZZZZ-ZZZZZ"))).toEqual({ error: "invalid_request", reason: "wrong_code" });
    expect([attempts(t.world), bucketRows(t.world), factorOf(t.world).backupCodeHashes.length]).toEqual([1, 2, 10]);
    const committed = t.world.calls.filter((call) => call.operation === "completeSignInChallenge").at(-1);
    expect((committed?.args[2] as { matchedSealedCode: unknown } | undefined)?.matchedSealedCode).toBeNull();
    expect(committed).toBeDefined();
    expect(await bodyOf(await verify(browser, "authenticator", await wrongCode(t.world, secret)))).toEqual({ error: "invalid_request", reason: "wrong_code" });
    expect(attempts(t.world)).toBe(2);
    expect(t.world.adapter.dump("rateLimits").filter((row) => row.key.startsWith("second_factor")).map((row) => row.count)).toEqual([2, 2]);
    expect((await underWhich(t.world)).secret).toBe("previous");
  });

  it("a reseal dropped because the row changed between the read and the write does not block the step", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    t.hooks.afterRead = async () => {
      t.hooks.afterRead = undefined;
      // Another tab used a backup code: the working secret is unchanged, the list is not.
      await patchFactor(t.world, { backupCodeHashes: factorOf(t.world).backupCodeHashes.slice(1) });
    };
    expect((await verify(browser, "authenticator", await codeFor(t.world, secret))).status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "previous", codes: Array(9).fill("previous") });
  });

  it("changed is retried once from the read and signs in, counting nothing", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    const reads = t.world.calls.filter((call) => call.operation === "readSecondFactor").length;
    t.hooks.afterRead = async () => {
      t.hooks.afterRead = undefined;
      // The reseal command lands between the route's read and its write.
      await patchFactor(t.world, { secretSealed: await sealSecret(await keyOf(CURRENT), fromBase32(secret)) });
    };
    expect((await verify(browser, "authenticator", await codeFor(t.world, secret))).status).toBe(200);
    expect(t.world.calls.filter((call) => call.operation === "readSecondFactor")).toHaveLength(reads + 2);
    expect(bucketRows(t.world)).toBe(0);
  });

  it("a second changed answers 503 with nothing counted", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    t.hooks.afterRead = async () => {
      await patchFactor(t.world, { secretSealed: await sealSecret(await keyOf(CURRENT), fromBase32(secret)) });
    };
    await expectUnavailable(await verify(browser, "authenticator", await codeFor(t.world, secret)));
    expect([attempts(t.world), bucketRows(t.world)]).toEqual([0, 0]);
    expect(t.world.calls.filter((call) => call.operation === "completeSignInChallenge")).toHaveLength(2);
  });

  it("a replacement confirmed between the read and the write still refuses the old authenticator's code on the retry, as a wrong attempt", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    t.hooks.afterRead = async () => {
      t.hooks.afterRead = undefined;
      await patchFactor(t.world, { secretSealed: await sealSecret(await keyOf(CURRENT), new Uint8Array(20).fill(9)) });
    };
    expect(await bodyOf(await verify(browser, "authenticator", await codeFor(t.world, secret)))).toEqual({ error: "invalid_request", reason: "wrong_code" });
    expect([attempts(t.world), bucketRows(t.world)]).toEqual([1, 2]);
  });

  it("a backup code used in another tab between the read and the write is wrong on the retry", async () => {
    const t = await rotationWorld();
    const { secret, codes } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const browser = await pending(t.world);
    t.hooks.afterRead = async () => {
      t.hooks.afterRead = undefined;
      await patchFactor(t.world, { backupCodeHashes: factorOf(t.world).backupCodeHashes.slice(1) });
    };
    expect(await bodyOf(await verify(browser, "backup_code", codes[0] as string))).toEqual({ error: "invalid_request", reason: "wrong_code" });
    expect([attempts(t.world), factorOf(t.world).backupCodeHashes.length]).toEqual([1, 9]);
  });
});

describe("TST-0224: confirming identity and confirming an authenticator under two keys", () => {
  it("confirms identity with a code under the previous key and moves the row; a secret under neither key is 503 with no bucket", async () => {
    const t = await rotationWorld();
    const { secret, codes, browser } = await adaEnrolled(t);
    await sealedAgain(t, secret, codes, PREVIOUS);
    const confirmed = await send(browser, "/second-factor/reverify", { method: "authenticator", code: await codeFor(t.world, secret) }, browser.accessToken());
    expect(confirmed.status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "current", codes: Array(10).fill("current") });

    t.world.clock.advance(30_000);
    await sealedAgain(t, secret, codes, THIRD, PREVIOUS);
    await expectUnavailable(await send(browser, "/second-factor/reverify", { method: "authenticator", code: await codeFor(t.world, secret) }, browser.accessToken()));
    expect(bucketRows(t.world)).toBe(0);
    expect(unusableLines(t.world)).toEqual([["second_factor.key_unusable", "unavailable"]]);
    // A backup code of that row opens, and confirms.
    expect((await send(browser, "/second-factor/reverify", { method: "backup_code", code: codes[2] as string }, browser.accessToken())).status).toBe(200);
  });

  it("confirms a first set-up begun before the key changed under the current key, and a set-up under neither key is 503", async () => {
    const t = await rotationWorld();
    const { browser, token } = await adaSignedIn(t);
    const secret = (await bodyOf(await send(browser, "/second-factor/totp/start", undefined, token))).secret as string;
    await patchFactor(t.world, { secretSealed: await sealSecret(await keyOf(PREVIOUS), fromBase32(secret)) });
    expect((await underWhich(t.world)).secret).toBe("previous");
    const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, secret) }, token);
    expect(confirmed.status).toBe(200);
    expect(await underWhich(t.world)).toEqual({ secret: "current", codes: Array(10).fill("current") });

    const other = await rotationWorld();
    const ada = await adaSignedIn(other);
    const lost = (await bodyOf(await send(ada.browser, "/second-factor/totp/start", undefined, ada.token))).secret as string;
    await patchFactor(other.world, { secretSealed: await sealSecret(await keyOf(THIRD), fromBase32(lost)) });
    await expectUnavailable(await send(ada.browser, "/second-factor/totp/confirm", { code: await codeFor(other.world, lost) }, ada.token));
    expect(factorOf(other.world).confirmedAt).toBeUndefined();
  });

  it("confirms a replacement sealed under the previous key under the current key, keeping the backup codes", async () => {
    const t = await rotationWorld();
    const { browser } = await adaEnrolled(t);
    const token = browser.accessToken();
    const row = sessionRow(t.world, sessionIdOf(browser));
    await t.world.adapter.transact((tx) => tx.patch("sessions", row._id, { lastVerifiedAt: tx.now() }));
    const replacement = (await bodyOf(await send(browser, "/second-factor/totp/start", undefined, token))).secret as string;
    await patchFactor(t.world, { pendingSecretSealed: await sealSecret(await keyOf(PREVIOUS), fromBase32(replacement)) });
    const codesBefore = factorOf(t.world).backupCodeHashes;
    const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, replacement) }, token);
    expect(await bodyOf(confirmed)).toEqual({ replaced: true });
    expect([(await underWhich(t.world)).secret, factorOf(t.world).backupCodeHashes]).toEqual(["current", codesBefore]);
  });
});

describe("TST-0226: createAuth and the previous key", () => {
  it("derives a key from EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS only while secondFactor.enabled is on", async () => {
    const previousBytes = decoded(PREVIOUS);
    const fromPrevious = () => derived.bytes.filter((bytes) => bytes.length === previousBytes.length && bytes.every((byte, i) => byte === previousBytes[i])).length;
    const env = { EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: PREVIOUS };
    // The keys are derived on the first request that needs them: a refresh does.
    const refresh = (world: World) => new Browser(world).send("/token", { method: "POST" });
    const off = await createWorld({ config: { secondFactor: { enabled: false } }, env });
    derived.bytes.length = 0;
    await refresh(off);
    expect([derived.bytes.length, fromPrevious()]).toEqual([0, 0]);
    const on = await createWorld({ config: { secondFactor: { enabled: true } }, env });
    derived.bytes.length = 0;
    await refresh(on);
    expect([derived.bytes.length, fromPrevious()]).toEqual([2, 1]);
    const plain = await createWorld({ config: { secondFactor: { enabled: true } }, env: { EVO_AUTH_SECOND_FACTOR_KEY: CURRENT } });
    derived.bytes.length = 0;
    await refresh(plain);
    expect([derived.bytes.length, fromPrevious()]).toEqual([1, 0]);
  });
});
