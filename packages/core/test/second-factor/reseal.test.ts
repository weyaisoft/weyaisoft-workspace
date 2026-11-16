// TST-0227, core's part: resealSecondFactors over pages of rows on the in-memory adapter, through core's flows as io.
// A row under the previous key is resealed and counted, a row under the current key is left alone, a row with a value
// under neither key goes into `neither`, a changed answer is retried once, next is null after the last page, both keys
// are read whatever secondFactor.enabled says, and it refuses without the previous key. Keys are made in the test from
// obviously fake fixed bytes; nothing prints a key, a secret, a code or a sealed value.

import { describe, expect, it } from "vitest";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { deriveSecondFactorSecretKey } from "../../src/crypto/keys.js";
import { resealSecondFactors } from "../../src/index.js";
import { SecretsError } from "../../src/secrets/index.js";
import { type SecondFactorKeys, openRow, sealBackupCode, sealSecret } from "../../src/second-factor/index.js";
import { flows } from "../../src/storage/flows/index.js";
import type { SecondFactorSealedTexts } from "../../src/storage/operations.js";
import { type MemoryAdapter, createMemoryAdapter } from "../../src/testing/index.js";
import { createTestConfig } from "../../test-support/index.js";

const keyText = (fill: number): string => base64urlEncode(new Uint8Array(32).fill(fill));
const CURRENT = keyText(0x5f);
const PREVIOUS = keyText(0x61);
const THIRD = keyText(0x77);
const keyOf = (text: string): Promise<CryptoKey> => deriveSecondFactorSecretKey(new Uint8Array(Buffer.from(text, "base64url")));
const CODES = ["0123456789", "ABCDEFGHJK", "1123456789"];

async function setup(options: { readonly enabled?: boolean; readonly previous?: string | undefined; readonly pageSize?: number } = {}) {
  const { config, secrets } = await createTestConfig({
    config: { secondFactor: { enabled: options.enabled ?? true } },
    env: { EVO_AUTH_SECOND_FACTOR_KEY: CURRENT, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: "previous" in options ? options.previous : PREVIOUS },
  });
  const adapter = createMemoryAdapter();
  const reseals: string[] = [];
  const io = {
    readPage: (after: string | null) => adapter.transact((tx) => flows.readSecondFactorPage(tx, after, options.pageSize ?? 2)),
    reseal: (userId: string, kind: string, expected: SecondFactorSealedTexts, next: SecondFactorSealedTexts) => {
      reseals.push(userId);
      return adapter.transact((tx) => flows.resealSecondFactor(tx, userId, kind, expected, next));
    },
  };
  return { config, secrets, adapter, io, reseals };
}

/** A confirmed row for a new user: the secret under one key and the codes under another (the same by default). */
async function rowUnder(adapter: MemoryAdapter, secretKey: string, codeKey: string = secretKey, pendingKey?: string): Promise<string> {
  const forSecret = await keyOf(secretKey);
  const forCodes = await keyOf(codeKey);
  const secretSealed = await sealSecret(forSecret, new Uint8Array(20).fill(5));
  const backupCodeHashes: string[] = [];
  for (const code of CODES) backupCodeHashes.push(await sealBackupCode(forCodes, code));
  const pendingSecretSealed = pendingKey === undefined ? undefined : await sealSecret(await keyOf(pendingKey), new Uint8Array(20).fill(6));
  return adapter.transact(async (tx) => {
    const now = tx.now();
    const userId = await tx.insert("users", { displayName: "Someone", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
    await tx.insert("secondFactors", {
      userId,
      kind: "totp",
      secretSealed,
      lastUsedStep: 1,
      confirmedAt: now,
      backupCodeHashes,
      createdAt: now,
      ...(pendingSecretSealed === undefined ? {} : { pendingSecretSealed, pendingCreatedAt: now }),
    });
    return userId;
  });
}

/** Which key each value of the user's row opens under now. */
async function under(adapter: MemoryAdapter, userId: string): Promise<string[]> {
  const keys: SecondFactorKeys = { current: await keyOf(CURRENT), previous: await keyOf(PREVIOUS) };
  const row = adapter.dump("secondFactors").find((each) => each.userId === userId);
  if (row === undefined) throw new Error("test: no row");
  const opened = await openRow(keys, { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed ?? null, backupCodeHashes: row.backupCodeHashes });
  return [opened.secret?.under ?? "neither", ...(row.pendingSecretSealed === undefined ? [] : [opened.pending?.under ?? "neither"]), ...opened.codes.map((code) => code?.under ?? "neither")];
}

describe("TST-0227: resealSecondFactors", () => {
  it("over several pages reseals the rows under the previous key, leaves the current ones, lists the neither ones, and ends with next null", async () => {
    const t = await setup();
    const ids = {
      previous: [await rowUnder(t.adapter, PREVIOUS), await rowUnder(t.adapter, CURRENT, PREVIOUS, PREVIOUS)],
      current: [await rowUnder(t.adapter, CURRENT)],
      neither: [await rowUnder(t.adapter, PREVIOUS, THIRD), await rowUnder(t.adapter, PREVIOUS, PREVIOUS, THIRD)],
    };
    const result = await resealSecondFactors(t.config, t.secrets, t.io);
    expect(result).toEqual({ resealed: 2, stillPrevious: 0, neither: ids.neither, oldFormat: [], next: null });
    for (const id of ids.previous) expect((await under(t.adapter, id)).every((each) => each === "current")).toBe(true);
    expect((await under(t.adapter, ids.current[0] as string)).every((each) => each === "current")).toBe(true);
    // A row with a value under neither key is not resealed: its other values stay under the previous key.
    expect(await under(t.adapter, ids.neither[0] as string)).toEqual(["previous", "neither", "neither", "neither"]);
    expect(await under(t.adapter, ids.neither[1] as string)).toEqual(["previous", "neither", "previous", "previous", "previous"]);
    expect(t.reseals.filter((id) => ids.current.includes(id) || ids.neither.includes(id))).toEqual([]);
    // A second run finds nothing more to do.
    expect(await resealSecondFactors(t.config, t.secrets, t.io)).toEqual({ resealed: 0, stillPrevious: 0, neither: ids.neither, oldFormat: [], next: null });
  });

  it("stops between pages when asked and gives the cursor to run again from, which a later run finishes", async () => {
    const t = await setup({ pageSize: 1 });
    const rows = [await rowUnder(t.adapter, PREVIOUS), await rowUnder(t.adapter, PREVIOUS), await rowUnder(t.adapter, PREVIOUS)];
    const first = await resealSecondFactors(t.config, t.secrets, t.io, { stop: () => true });
    expect([first.resealed, first.stillPrevious, first.neither, first.oldFormat, typeof first.next]).toEqual([1, 0, [], [], "string"]);
    const rest = await resealSecondFactors(t.config, t.secrets, t.io, { after: first.next });
    expect(rest).toEqual({ resealed: 2, stillPrevious: 0, neither: [], oldFormat: [], next: null });
    for (const id of rows) expect((await under(t.adapter, id)).every((each) => each === "current")).toBe(true);
  });

  it("retries a changed row once with its fresh texts, and counts it in stillPrevious after a second changed", async () => {
    const t = await setup();
    const raced = await rowUnder(t.adapter, PREVIOUS);
    const other = await rowUnder(t.adapter, PREVIOUS);
    // A backup code used between the read and the reseal, once: the retry reseals the fresh row.
    let raceOnce = true;
    const io = {
      readPage: t.io.readPage,
      reseal: async (userId: string, kind: string, expected: SecondFactorSealedTexts, next: SecondFactorSealedTexts) => {
        if (userId === raced && raceOnce) {
          raceOnce = false;
          await t.adapter.transact(async (tx) => {
            const [row] = await tx.query("secondFactors", "by_userId_kind", { eq: [raced, "totp"] });
            await tx.patch("secondFactors", row?._id as string, { backupCodeHashes: row?.backupCodeHashes.slice(1) ?? [] });
          });
        }
        return t.io.reseal(userId, kind, expected, next);
      },
    };
    expect(await resealSecondFactors(t.config, t.secrets, io)).toEqual({ resealed: 2, stillPrevious: 0, neither: [], oldFormat: [], next: null });
    expect(await under(t.adapter, raced)).toEqual(["current", "current", "current"]);
    expect(t.reseals.filter((id) => id === other)).toHaveLength(1);

    // Changed every time: one retry, then the row counts in stillPrevious and stays under the previous key.
    const stubborn = await rowUnder(t.adapter, PREVIOUS);
    const always = { readPage: t.io.readPage, reseal: async () => ({ outcome: "changed" as const }) };
    expect(await resealSecondFactors(t.config, t.secrets, always)).toEqual({ resealed: 0, stillPrevious: 1, neither: [], oldFormat: [], next: null });
    expect((await under(t.adapter, stubborn)).every((each) => each === "previous")).toBe(true);
  });

  it("counts and lists a row once when a page read gives it again after a deleted cursor row (review 20 section 12 B1)", async () => {
    const t = await setup({ pageSize: 1 });
    const raced = await rowUnder(t.adapter, PREVIOUS);
    const lost = await rowUnder(t.adapter, PREVIOUS, THIRD);
    // The second page starts at the first page's creation time, as a read after a deleted cursor row may, and gives the
    // rows of the first page again.
    const firstPage = await t.io.readPage(null);
    const replaying = {
      readPage: async (after: string | null) => {
        const page = await t.io.readPage(after);
        return after === null ? page : { rows: [...firstPage.rows, ...page.rows], next: page.next };
      },
      reseal: async () => ({ outcome: "changed" as const }),
    };
    expect(await resealSecondFactors(t.config, t.secrets, replaying)).toEqual({ resealed: 0, stillPrevious: 1, neither: [lost], oldFormat: [], next: null });
    expect((await under(t.adapter, raced)).every((each) => each === "previous")).toBe(true);
  });

  it("lists a row whose backup codes are in the old format under oldFormat, not under neither, and leaves it as stored (section 12 B7, section 13 R15)", async () => {
    const t = await setup();
    const fine = await rowUnder(t.adapter, PREVIOUS);
    const old = await rowUnder(t.adapter, PREVIOUS);
    const oldCodes = ["A".repeat(43), "B".repeat(43)];
    await t.adapter.transact(async (tx) => {
      const [row] = await tx.query("secondFactors", "by_userId_kind", { eq: [old, "totp"] });
      await tx.patch("secondFactors", row?._id as string, { backupCodeHashes: oldCodes });
    });
    expect(await resealSecondFactors(t.config, t.secrets, t.io)).toEqual({ resealed: 1, stillPrevious: 0, neither: [], oldFormat: [old], next: null });
    expect(t.reseals).toEqual([fine]);
    expect(t.adapter.dump("secondFactors").find((each) => each.userId === old)?.backupCodeHashes).toEqual(oldCodes);
  });

  it("reads both keys whatever secondFactor.enabled says", async () => {
    const t = await setup({ enabled: false });
    const id = await rowUnder(t.adapter, PREVIOUS);
    expect(await resealSecondFactors(t.config, t.secrets, t.io)).toEqual({ resealed: 1, stillPrevious: 0, neither: [], oldFormat: [], next: null });
    expect((await under(t.adapter, id)).every((each) => each === "current")).toBe(true);
  });

  it("refuses without the previous key, naming EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS and no value, and touches nothing", async () => {
    const t = await setup({ previous: undefined });
    const id = await rowUnder(t.adapter, PREVIOUS);
    const thrown = await resealSecondFactors(t.config, t.secrets, t.io).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(SecretsError);
    expect((thrown as SecretsError).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS"]);
    expect(String((thrown as Error).message)).not.toContain(CURRENT);
    expect(t.reseals).toEqual([]);
    expect((await under(t.adapter, id)).every((each) => each === "previous")).toBe(true);
  });
});
