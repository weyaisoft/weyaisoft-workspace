// TST-0227, the command's part: evo-auth-server second-factor reseal on a real SQLite file, in-process with the
// project's environment. It prints the three counts, the user ids counted in K and the rows whose backup codes are in the
// old format, exits 0 at 0 and 0 and 1 while M, K or those are above 0, and refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, naming it. The sealed values are made here with
// WebCrypto as core makes them (HKDF-SHA-256 with the salt evo-auth and the label evo-auth/v1/second-factor-secret, then
// AES-256-GCM with the seal name as additional data), an implementation of its own; keys are obviously fake fixed
// bytes, and no output may hold one, a secret or a sealed value.

import { describe, expect, it } from "vitest";
import { printResealReport } from "../../src/cli/second-factor.js";
import { openSqliteStorage } from "../../src/storage/adapter.js";
import { context } from "../storage/support.js";
import { GITHUB, signIn } from "../webhooks/support.js";
import { liveProject, runWith, type LiveProject } from "./support.js";

const keyText = (fill: number): string => Buffer.alloc(32, fill).toString("base64url");
const CURRENT = keyText(0x5f);
const PREVIOUS = keyText(0x61);
const THIRD = keyText(0x77);
const CODES = ["0123456789", "ABCDEFGHJK", "1123456789"];

async function aesKey(text: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", Buffer.from(text, "base64url"), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("evo-auth"), info: new TextEncoder().encode("evo-auth/v1/second-factor-secret") },
    base,
    256,
  );
  return crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(key: CryptoKey, name: string, payload: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(name) }, key, new TextEncoder().encode(payload)));
  return Buffer.concat([iv, sealed]).toString("base64url");
}

async function opens(key: CryptoKey, name: string, value: string): Promise<boolean> {
  const bytes = Buffer.from(value, "base64url");
  try {
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(name) }, key, bytes.subarray(12));
    return true;
  } catch {
    return false;
  }
}

const digest = async (code: string): Promise<string> => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code))).toString("base64url");

/** A signed-in user with a confirmed second factor: the secret sealed under one key, the codes under another. */
async function seedFactor(live: LiveProject, providerUserId: string, secretKey: string, codeKey: string = secretKey): Promise<string> {
  const adapter = openSqliteStorage({ path: live.database });
  try {
    const { userId } = await signIn(adapter.operations(context()), { ...GITHUB, providerUserId, login: `user${providerUserId}` });
    const secretSealed = await seal(await aesKey(secretKey), "second-factor-secret", Buffer.alloc(20, 9).toString("base64url"));
    const codeAes = await aesKey(codeKey);
    const backupCodeHashes: string[] = [];
    for (const code of CODES) backupCodeHashes.push(await seal(codeAes, "evo-auth backup code", await digest(code)));
    await adapter.transact(context(), async (tx) => {
      const now = tx.now();
      await tx.insert("secondFactors", { userId, kind: "totp", secretSealed, lastUsedStep: 1, confirmedAt: now, backupCodeHashes, createdAt: now });
    });
    return userId;
  } finally {
    await adapter.close();
  }
}

/** Whether every value of the user's row opens under the current key. */
async function allCurrent(live: LiveProject, userId: string): Promise<boolean> {
  const adapter = openSqliteStorage({ path: live.database });
  try {
    const page = await adapter.operations(context()).readSecondFactorPage(null, 100);
    const row = page.rows.find((each) => each.userId === userId);
    if (row === undefined) throw new Error("test: no row");
    const current = await aesKey(CURRENT);
    const checks = [await opens(current, "second-factor-secret", row.secretSealed)];
    for (const code of row.backupCodeHashes) checks.push(await opens(current, "evo-auth backup code", code));
    return checks.every(Boolean);
  } finally {
    await adapter.close();
  }
}

function expectNoValue(text: string, values: readonly string[]): void {
  for (const value of values) expect(text).not.toContain(value);
}

describe("evo-auth-server second-factor reseal", () => {
  it("reseals every row under the previous key, prints 0 and 0 then, exits 0, and a second run finds nothing", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    const env = { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: PREVIOUS };
    const users = [await seedFactor(live, "2001", PREVIOUS), await seedFactor(live, "2002", PREVIOUS), await seedFactor(live, "2003", CURRENT, PREVIOUS)];
    const first = await runWith(live.dir, { env }, "second-factor", "reseal");
    expect(first.code).toBe(0);
    expect(first.out.split("\n").slice(0, 3)).toEqual(["Resealed: 3", "Still under the previous key: 0", "Open under neither key: 0"]);
    for (const userId of users) expect(await allCurrent(live, userId)).toBe(true);
    const again = await runWith(live.dir, { env }, "second-factor", "reseal");
    expect([again.code, again.out.split("\n").slice(0, 3)]).toEqual([0, ["Resealed: 0", "Still under the previous key: 0", "Open under neither key: 0"]]);
    expectNoValue(first.out + first.err + again.out + again.err, Object.values(env));
  });

  it("lists a row under a third key by user id only, says to remove it, and exits 1 while it is there", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    const env = { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: PREVIOUS };
    const fine = await seedFactor(live, "3001", PREVIOUS);
    const lost = await seedFactor(live, "3002", PREVIOUS, THIRD);
    const ran = await runWith(live.dir, { env }, "second-factor", "reseal");
    expect(ran.code).toBe(1);
    const lines = ran.out.split("\n");
    expect(lines.slice(0, 3)).toEqual(["Resealed: 1", "Still under the previous key: 0", "Open under neither key: 1"]);
    expect(ran.out).toContain("users second-factor remove <id>");
    expect(lines).toContain(`  ${lost}`);
    expect(await allCurrent(live, fine)).toBe(true);
    expectNoValue(ran.out + ran.err, Object.values(env));
    // Removed as the line says, the next run reports 0 and 0.
    expect((await runWith(live.dir, { env }, "users", "second-factor", "remove", lost)).code).toBe(0);
    expect((await runWith(live.dir, { env }, "second-factor", "reseal")).code).toBe(0);
  });

  it("exits 1 while rows are still under the previous key after a lost race, and says to run it again", () => {
    const out: string[] = [];
    const io = { out: (line: string) => out.push(line) };
    expect(printResealReport(io, { resealed: 4, stillPrevious: 2, neither: [], oldFormat: [], next: null })).toBe(false);
    expect(out.slice(0, 3)).toEqual(["Resealed: 4", "Still under the previous key: 2", "Open under neither key: 0"]);
    expect(out.at(-1)).toBe("Some rows changed while they were resealed: run the command again.");
    out.length = 0;
    expect(printResealReport(io, { resealed: 0, stillPrevious: 0, neither: [], oldFormat: [], next: null })).toBe(true);
  });

  it("prints the rows whose backup codes are in the old format on their own line, not under neither key, and exits 1 while they are there", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    const env = { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: PREVIOUS };
    const old = await seedFactor(live, "5001", PREVIOUS);
    const adapter = openSqliteStorage({ path: live.database });
    try {
      await adapter.transact(context(), async (tx) => {
        const [row] = await tx.query("secondFactors", "by_userId_kind", { eq: [old, "totp"] });
        await tx.patch("secondFactors", row?._id as string, { backupCodeHashes: ["A".repeat(43), "B".repeat(43)] });
      });
    } finally {
      await adapter.close();
    }
    const ran = await runWith(live.dir, { env }, "second-factor", "reseal");
    expect(ran.code).toBe(1);
    const lines = ran.out.split("\n");
    expect(lines.slice(0, 5)).toEqual([
      "Resealed: 0",
      "Still under the previous key: 0",
      "Open under neither key: 0",
      "Backup codes in the old format: 1 (the person makes new codes, or the factor is removed)",
      `  ${old}`,
    ]);
    expect(ran.out).not.toContain("Nothing is left under the previous key");
    expectNoValue(ran.out + ran.err, Object.values(env));
  });

  it("refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, naming it and no value, and changes nothing", async () => {
    const live = await liveProject({ config: { secondFactor: { enabled: true } } });
    const env = { ...live.env, EVO_AUTH_SECOND_FACTOR_KEY: CURRENT };
    const userId = await seedFactor(live, "4001", CURRENT);
    const ran = await runWith(live.dir, { env }, "second-factor", "reseal");
    expect(ran.code).toBe(1);
    expect(ran.err).toContain("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is not set");
    expect(ran.out).toBe("");
    expectNoValue(ran.out + ran.err, Object.values(env));
    expect(await allCurrent(live, userId)).toBe(true);
    const unknown = await runWith(live.dir, { env }, "second-factor", "rotate");
    expect(unknown.code).toBe(2);
  });
});
