// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0018 REQ-0019 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0090 TST-0011 TST-0036
// TST-0036's failed sign on the callback and on POST /token, and TST-0011's signing_failed, through auth.handler.
// createAuth takes no signer, so the access-token signer module is replaced for this file: the real signer, made to
// throw on demand after the commit. A signing key whose d belongs to another key fails at the preflight instead.

import { describe, expect, it, vi } from "vitest";
import { exportPrivateJwk } from "../../src/crypto/index.js";
import { authorize, cookieHeader, cookieLine, createWorld, expectRefusal, request, sessionRow, signInDirect, Browser } from "./support.js";

const control = vi.hoisted(() => ({ fail: false }));

vi.mock("../../src/tokens/sign.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/tokens/sign.js")>();
  return {
    ...real,
    createAccessTokenSigner: (...args: Parameters<typeof real.createAccessTokenSigner>) => {
      const signer = real.createAccessTokenSigner(...args);
      return {
        signAccessToken: (...input: Parameters<typeof signer.signAccessToken>) => {
          if (control.fail) throw new Error("the signer was told to fail");
          return signer.signAccessToken(...input);
        },
      };
    },
  };
});

describe("a signer that fails after the commit", () => {
  it("POST /token answers 503 signing_failed with no Set-Cookie header at all; the rotation stands", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    control.fail = true;
    try {
      const response = await world.handle(request(world, "/token", { method: "POST", cookie: cookieHeader(world, session.uat, [session.first.value]) }));
      await expectRefusal(response, 503, "signing_failed");
      expect(response.headers.getSetCookie()).toEqual([]);
    } finally {
      control.fail = false;
    }
    expect(sessionRow(world, session.sessionId).currentGeneration).toBe(1);
  });

  it("the callback answers signing_failed and sets no session, refresh or uat cookie; the new session is revoked", async () => {
    const world = await createWorld();
    const browser = new Browser(world);
    const started = await browser.send("/github/start");
    const back = await authorize(started.headers.get("location") as string);
    control.fail = true;
    let response: Response;
    try {
      response = await browser.send(back);
    } finally {
      control.fail = false;
    }
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=signing_failed");
    for (const name of [world.cookies.names.session, world.cookies.names.refresh, world.cookies.names.uat]) {
      expect(cookieLine(response, name)).toBeUndefined();
    }
    // The built callback clears its own oauth cookie on every refusal, this one included.
    expect(response.headers.getSetCookie()).toEqual([world.cookies.clearOAuth()]);
    const sessions = world.adapter.dump("sessions");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.revokeReason).toBe("sign_failed");
  });
});

describe("a signing key whose d belongs to another key", () => {
  it("POST /token answers 503 signing_failed at the preflight, with no Set-Cookie and no storage call", async () => {
    const other = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const foreignD = (await exportPrivateJwk(other.privateKey)).d;
    const probe = await createWorld();
    const mixed = { ...(JSON.parse(probe.env.EVO_AUTH_SIGNING_KEY as string) as Record<string, string>), d: foreignD };
    const world = await createWorld({ env: { EVO_AUTH_SIGNING_KEY: JSON.stringify(mixed) } });
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/token", { method: "POST", cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    await expectRefusal(response, 503, "signing_failed");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(world.calls).toEqual([]);
  });
});
