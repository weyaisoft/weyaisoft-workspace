// TST-0163, the hashing half: the stored format with 600,000 iterations, the pepper, the 2,000,000 bound checked before
// anything is derived, another prefix refused, and the dummy hash. The route half (rehash on sign-in, the dummy hash on
// the same code path as a wrong password, start-up without the pepper) is in test/email/passwords.test.ts. Peppers are
// random bytes made here; no real secret is used.

import { afterEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "../../src/crypto/random.js";
import {
  DUMMY_PASSWORD_HASH,
  MAX_PASSWORD_ITERATIONS,
  PASSWORD_ITERATIONS,
  hashPassword,
  hashPasswordWithIterations,
  isPasswordHash,
  verifyPassword,
} from "../../src/passwords/hash.js";
import { SETTINGS } from "../../src/config/definition.js";

const PASSWORD = "correct horse battery staple";
const FORMAT = /^\$evo-pbkdf2-sha256\$i=600000\$p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("TST-0163: password hashing", () => {
  it("stores a self-describing string with 600,000 iterations, a fresh salt each time, and no setting for the count", async () => {
    const pepper = randomBytes(32);
    const first = await hashPassword(PASSWORD, pepper);
    const second = await hashPassword(PASSWORD, pepper);
    expect(first).toMatch(FORMAT);
    expect(second).toMatch(FORMAT);
    expect(first).not.toBe(second);
    expect(PASSWORD_ITERATIONS).toBe(600_000);
    expect(SETTINGS.some((setting) => /iteration/i.test(setting.name))).toBe(false);
  });

  it("verifies the right password and refuses a wrong one or another pepper", async () => {
    const pepper = randomBytes(32);
    const stored = await hashPassword(PASSWORD, pepper);
    expect(await verifyPassword(PASSWORD, stored, pepper)).toEqual({ ok: true, rehash: false });
    expect(await verifyPassword(`${PASSWORD}!`, stored, pepper)).toEqual({ ok: false });
    expect(await verifyPassword(PASSWORD, stored, randomBytes(32))).toEqual({ ok: false });
  });

  it("says a value made with fewer iterations needs a rehash", async () => {
    const pepper = randomBytes(32);
    const older = await hashPasswordWithIterations(PASSWORD, pepper, 1_000);
    expect(older).toContain("$i=1000$");
    expect(await verifyPassword(PASSWORD, older, pepper)).toEqual({ ok: true, rehash: true });
  });

  it("reads a stored count of 2,000,000 and refuses 2,000,001 before deriving anything", async () => {
    const pepper = randomBytes(32);
    const atBound = await hashPasswordWithIterations(PASSWORD, pepper, MAX_PASSWORD_ITERATIONS);
    expect(await verifyPassword(PASSWORD, atBound, pepper)).toEqual({ ok: true, rehash: false });
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const above = atBound.replace("$i=2000000$", "$i=2000001$");
    expect(await verifyPassword(PASSWORD, above, pepper)).toEqual({ ok: false });
    expect(isPasswordHash(above)).toBe(false);
    expect(derive).not.toHaveBeenCalled();
  });

  it("refuses a value of another prefix, or a malformed one, without deriving", async () => {
    const pepper = randomBytes(32);
    const stored = await hashPassword(PASSWORD, pepper);
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    for (const other of [
      stored.replace("$evo-pbkdf2-sha256$", "$argon2id$"),
      stored.replace("$p=1$", "$p=2$"),
      stored.replace("$i=600000$", "$i=0$"),
      stored.slice(0, -1),
      "",
    ]) {
      expect(await verifyPassword(PASSWORD, other, pepper)).toEqual({ ok: false });
    }
    expect(derive).not.toHaveBeenCalled();
  });

  it("has a dummy hash of the current parameters that no password verifies against", async () => {
    expect(DUMMY_PASSWORD_HASH).toMatch(FORMAT);
    expect(isPasswordHash(DUMMY_PASSWORD_HASH)).toBe(true);
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    expect(await verifyPassword(PASSWORD, DUMMY_PASSWORD_HASH, randomBytes(32))).toEqual({ ok: false });
    expect(derive).toHaveBeenCalledTimes(1);
    const params = derive.mock.calls[0]![0] as Pbkdf2Params;
    expect(params.iterations).toBe(600_000);
  });
});
