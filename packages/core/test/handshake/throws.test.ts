// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0009 REQ-0043 REQ-0080 REQ-0081 REQ-0090 TST-0031
// TST-0031, the loop guard when something throws: a throw from inside a soundly built pipeline and a cookie reader
// that rejects each end in the marked 307 with no cookie, the cache headers and the handshake.failed log line, with no
// token, cookie value or redirect logged. The key loader throws only SecretsError and KeysError for every real key
// fault, which the pipeline turns into signing_failed, so this file replaces it with one that can throw a plain Error,
// the one throw the pipeline passes through to the handshake.

import { afterEach, describe, expect, it, vi } from "vitest";
import { handshake } from "../../src/handshake/index.js";
import { type World, cookieHeader, createWorld, expectMarked307, handshakeRequest, sessionRow, signIn } from "./support.js";

const loader = vi.hoisted(() => ({ fail: false }));

vi.mock("../../src/keys/load.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/keys/load.js")>();
  return {
    ...real,
    loadSigningKey: async (given: Parameters<typeof real.loadSigningKey>[0]) => {
      if (loader.fail) throw new Error("key loader told to fail");
      return real.loadSigningKey(given);
    },
  };
});

afterEach(() => {
  loader.fail = false;
});

describe("the loop guard when something throws", () => {
  const queryText = "q9plainquery";

  function expectFailedTransient(world: World, response: Response, leaks: readonly string[]): void {
    expectMarked307(world, response);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get("retry-after")).toBeNull();
    expect(world.logLines).toContainEqual(["handshake.failed", "unavailable"]);
    const text = JSON.stringify(world.logLines);
    for (const leak of [...leaks, queryText]) expect(text).not.toContain(leak);
  }

  it("answers a throw from inside a soundly built pipeline (the key loader) with a marked 307 and no cookie", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    // The context is the sound one the other cases use; only the key loader fails, with a plain Error that is neither
    // a KeysError nor a SecretsError, which the pipeline passes through.
    loader.fail = true;
    const response = await handshake(
      handshakeRequest(cookieHeader(world, browser.uat, [browser.first.value]), { redirect: `/p?s=${queryText}` }),
      world.ctx(),
    );
    expectFailedTransient(world, response, [browser.first.value, browser.sessionId]);
    expect(world.operations).toEqual([]);
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(0);
  });

  it("answers a cookie reader that rejects with a marked 307 and no cookie", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    const cookies = {
      ...world.cookies,
      verifiedCandidates: (): Promise<never> => Promise.reject(new Error("cookie reader told to fail")),
    };
    const base = world.ctx();
    const response = await handshake(
      handshakeRequest(cookieHeader(world, browser.uat, [browser.first.value]), { redirect: `/p?s=${queryText}` }),
      { ...base, cookies, pipeline: { ...base.pipeline, cookies } },
    );
    expectFailedTransient(world, response, [browser.first.value, browser.sessionId]);
    expect(world.operations).toEqual([]);
  });
});
