// SPDX-License-Identifier: MIT
// TST-0240, isUnauthenticated and the forced-refresh step (ARC-0156), against a context the test controls.

import { afterEach, describe, expect, it } from "vitest";

import { isUnauthenticated, useForceRefresh } from "../../src/hooks/freshSession.js";
import { installEnvironment, makeContext, mountHook } from "./harness.js";

installEnvironment();

describe("isUnauthenticated", () => {
  it("is true for the unauthenticated failure, frozen or not", () => {
    expect(isUnauthenticated(Object.freeze({ ok: false, error: "unauthenticated" }))).toBe(true);
    expect(isUnauthenticated({ ok: false, error: "unauthenticated", extra: 1 })).toBe(true);
  });

  it("is false for every other answer", () => {
    for (const other of [
      null,
      undefined,
      "unauthenticated",
      0,
      {},
      { ok: true },
      { ok: true, error: "unauthenticated" },
      { ok: false },
      { ok: false, error: "reverification_required" },
      { ok: "false", error: "unauthenticated" },
    ]) {
      expect(isUnauthenticated(other), JSON.stringify(other)).toBe(false);
    }
  });
});

describe("useForceRefresh", () => {
  afterEach(() => undefined);

  it("calls getToken once with force, each time the step runs, and resolves to nothing", async () => {
    const context = makeContext();
    const mounted = await mountHook(context.value, useForceRefresh);
    expect(context.tokenCalls).toEqual([]);
    await expect(mounted.last()()).resolves.toBeUndefined();
    expect(context.tokenCalls).toEqual([{ force: true }]);
    await mounted.last()();
    expect(context.tokenCalls).toEqual([{ force: true }, { force: true }]);
  });

  it("gives the same function while getToken stays the same", async () => {
    const context = makeContext();
    const mounted = await mountHook(context.value, useForceRefresh);
    await mounted.setContext({ ...context.value, identityChanged: false });
    expect(mounted.results[0]).toBe(mounted.last());
  });
});
