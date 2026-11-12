// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049
// getEvoIdentity(ctx, config), through the test app's whoami query under convex-test: the identity is evo-auth's only
// when its issuer is exactly config.publicUrl, the iss of the tokens the routes issue (TST-0034); another issuer's
// identity gives null whatever it carries; our own issuer's identity without sid or name is refused naming the claim;
// picture is read, not pictureUrl. convex-test hands the identity through as the case gives it, so each case gives the
// fields the real backend gives (docs/spikes/convex.md, Q6): subject, issuer and the custom claims as written.

import { describe, expect, it } from "vitest";
import { api } from "./app/_generated/api.js";
import { control } from "./control.js";
import { createWorld, decodeJwt, signIn, type World } from "./support.js";
import { CONFIG_REFUSED } from "../../src/client/validated.js";

const OTHER_ISSUER = "https://issuer.other-provider.example";

async function whoami(world: World, identity?: Record<string, unknown>): Promise<unknown> {
  const accessor = identity === undefined ? world.t : world.t.withIdentity(identity);
  return accessor.query(api["functions"]?.["whoami"], {});
}

/** A world whose config whoami uses, and the full identity of a token the routes issued. */
async function setUp(): Promise<{ world: World; identity: Record<string, unknown> }> {
  const world = await createWorld();
  control.config = world.config;
  const { browser } = await signIn(world);
  const { payload } = decodeJwt(browser.cookie("session") as string);
  return {
    world,
    identity: { subject: payload["sub"], issuer: payload["iss"], name: payload["name"], picture: payload["picture"], sid: payload["sid"], v: payload["v"] },
  };
}

describe("getEvoIdentity", () => {
  it("returns null when the request carries no identity", async () => {
    const { world } = await setUp();
    expect(await whoami(world)).toBeNull();
  });

  it("returns the user id, session id, name and picture for an identity from our issuer with every claim", async () => {
    const { world, identity } = await setUp();
    expect(identity["issuer"]).toBe(world.config.publicUrl);
    const result = await whoami(world, identity);
    expect(result).toEqual({ userId: identity["subject"], sessionId: identity["sid"], name: "Ada Lovelace", picture: "https://avatars.example.com/ada.png" });
    expect(Object.keys(result as object).sort()).toEqual(["name", "picture", "sessionId", "userId"]);
  });

  it("gives picture null when our issuer's identity has none, and does not read pictureUrl", async () => {
    const { world, identity } = await setUp();
    expect(((await whoami(world, { ...identity, picture: undefined })) as { picture: unknown }).picture).toBeNull();
    const typesOnly = await whoami(world, { ...identity, picture: undefined, pictureUrl: "https://elsewhere.example/p.png" });
    expect((typesOnly as { picture: unknown }).picture).toBeNull();
  });

  it("refuses an identity from our issuer without sid, naming the claim and no value", async () => {
    const { world, identity } = await setUp();
    const error = await whoami(world, { ...identity, sid: undefined }).catch((caught: unknown) => caught as Error);
    expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has no sid claim");
    for (const value of [identity["subject"], identity["name"], identity["issuer"]]) expect((error as Error).message.includes(String(value))).toBe(false);
  });

  it("refuses an identity from our issuer without name, naming the claim and no value", async () => {
    const { world, identity } = await setUp();
    const error = await whoami(world, { ...identity, name: undefined }).catch((caught: unknown) => caught as Error);
    expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has no name claim");
    for (const value of [identity["subject"], identity["sid"], identity["issuer"]]) expect((error as Error).message.includes(String(value))).toBe(false);
  });

  it("returns null for another issuer's identity that carries subject, sid and name", async () => {
    const { world, identity } = await setUp();
    expect(await whoami(world, { ...identity, issuer: OTHER_ISSUER })).toBeNull();
  });

  it("returns null, and does not throw, for another issuer's identity without sid", async () => {
    const { world } = await setUp();
    expect(await whoami(world, { subject: "other-user", issuer: OTHER_ISSUER, name: "Someone Else" })).toBeNull();
  });

  it("returns null for an issuer that differs from publicUrl only by a trailing slash or by letter case", async () => {
    const { world, identity } = await setUp();
    const publicUrl = world.config.publicUrl;
    for (const issuer of [`${publicUrl}/`, publicUrl.toUpperCase(), publicUrl.replace("app.example.com", "App.Example.com")]) {
      expect(issuer).not.toBe(publicUrl);
      expect(await whoami(world, { ...identity, issuer })).toBeNull();
    }
  });

  it("refuses a config validateConfig did not return", async () => {
    const { world, identity } = await setUp();
    control.config = { ...world.config };
    await expect(whoami(world, identity)).rejects.toThrow(CONFIG_REFUSED);
    await expect(whoami(world)).rejects.toThrow(CONFIG_REFUSED);
  });
});
