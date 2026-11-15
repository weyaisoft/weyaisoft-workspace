// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0013 REQ-0014 TST-0013
// TST-0013: accounts are matched by provider and provider user id only. Two provider accounts that share a login (the
// fake GitHub's profile has no email, and the provider never reads one) are two users; a changed login and name keep
// the same user; banned and deleted users get the one oauth_failed with no session and no session cookie set or
// cleared. The profile is bounded as the access-token claims are before it is stored, and the token's name and picture
// come from the stored user row.

import { describe, expect, it } from "vitest";
import { MAX_NAME_UNITS, cutName } from "../../src/tokens/claims.js";
import {
  Browser,
  REFUSED_LOCATION,
  type World,
  cookieValue,
  createWorld,
  onlyOAuthCleared,
  sessions,
  signInThrough,
} from "./support.js";

async function signInAs(w: World, profile: Parameters<World["fake"]["setProfile"]>[0], browser = new Browser()): Promise<Response> {
  w.fake.setProfile(profile);
  return (await signInThrough(w, browser)).response;
}

async function claimsOf(w: World, response: Response) {
  const verified = await w.verifier.verifyAccessToken(cookieValue(response, w.cookies.names.session) as string);
  if (!verified.ok) throw new Error("test: the access token did not verify");
  return verified.claims;
}

/** The completeSignIn calls' reads of the accounts table. */
function accountReads(w: World): string[] {
  return w.calls.filter((call) => call.operation === "completeSignIn").flatMap((call) => call.tx.filter((made) => made.includes(" accounts")));
}

describe("account identity (TST-0013, REQ-0014)", () => {
  it("two provider accounts with the same login are two users, and a changed login and name keep the same user", async () => {
    const w = await createWorld();
    await signInAs(w, { id: 1, login: "same", name: "First" });
    await signInAs(w, { id: 2, login: "same", name: "First" });
    expect(w.adapter.dump("users")).toHaveLength(2);
    expect(w.adapter.dump("accounts").map((account) => account.providerUserId).sort()).toEqual(["1", "2"]);

    const firstUser = w.adapter.dump("accounts").find((account) => account.providerUserId === "1")?.userId;
    await signInAs(w, { id: 1, login: "renamed", name: "Renamed" });
    expect(w.adapter.dump("users")).toHaveLength(2);
    const account = w.adapter.dump("accounts").find((row) => row.providerUserId === "1");
    expect(account?.userId).toBe(firstUser);
    expect(account?.login).toBe("renamed");
    expect(w.adapter.dump("users").find((user) => user._id === firstUser)?.displayName).toBe("Renamed");
    expect(sessions(w).filter((session) => session.userId === firstUser)).toHaveLength(2);

    // Every lookup is by provider and provider user id; no other read of the accounts table happens.
    expect(new Set(accountReads(w))).toEqual(new Set(["query accounts by_provider_providerUserId", "insert accounts", "patch accounts"]));
  });

  it("a banned and a deleted user get oauth_failed with no session row, no session cookie set or cleared, and the oauth cookie cleared", async () => {
    for (const flag of ["bannedAt", "deletedAt"] as const) {
      const w = await createWorld();
      await signInAs(w, { id: 7, login: "flagged" });
      const [user] = w.adapter.dump("users");
      await w.adapter.transact((tx) => tx.patch("users", user!._id, { [flag]: tx.now() }));
      const before = sessions(w);
      const browser = new Browser();
      const response = await signInAs(w, { id: 7, login: "flagged" }, browser);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(REFUSED_LOCATION);
      expect(onlyOAuthCleared(w, response)).toBe(true);
      expect(sessions(w)).toEqual(before);
      expect(w.adapter.dump("authEvents").filter((event) => event.type === "sign_in")).toHaveLength(1);
    }
  });

  it("a refused sign-in leaves whoever is signed in on that browser signed in", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const held = new Map(browser.jar);
    await signInAs(w, { id: 9, login: "banned-one" });
    const banned = w.adapter.dump("accounts").find((account) => account.providerUserId === "9");
    await w.adapter.transact((tx) => tx.patch("users", banned!.userId, { bannedAt: tx.now() }));
    const response = await signInAs(w, { id: 9, login: "banned-one" }, browser);
    expect(onlyOAuthCleared(w, response)).toBe(true);
    expect(browser.jar).toEqual(held);
    expect(sessions(w).every((session) => session.revokedAt === undefined)).toBe(true);
  });

  it("stores a 300-character name cut, a login with a control character cleaned and a 600-character avatar URL dropped", async () => {
    const w = await createWorld();
    const longName = "N".repeat(300);
    const response = await signInAs(w, { id: 11, login: "bad\u0007login", name: longName, avatar_url: `https://a.example.com/${"p".repeat(578)}` });
    const [user] = w.adapter.dump("users");
    const [account] = w.adapter.dump("accounts");
    expect(user?.displayName).toBe(cutName(longName));
    expect(user?.displayName).toHaveLength(MAX_NAME_UNITS);
    expect(account?.login).toBe("badlogin");
    expect(user?.avatarUrl).toBeNull();
    const claims = await claimsOf(w, response);
    expect(claims.name).toBe(user?.displayName);
    expect(claims.picture).toBeUndefined();
  });

  it("a provider that sends no name stores the login for a new user and keeps the stored name for a known one", async () => {
    const w = await createWorld();
    await signInAs(w, { id: 12, login: "nameless", name: null });
    expect(w.adapter.dump("users")[0]?.displayName).toBe("nameless");

    await signInAs(w, { id: 13, login: "ada", name: "Ada Lovelace" });
    const response = await signInAs(w, { id: 13, login: "ada-renamed", name: null });
    const ada = w.adapter.dump("users").find((user) => user._id === w.adapter.dump("accounts").find((account) => account.providerUserId === "13")?.userId);
    expect(ada?.displayName).toBe("Ada Lovelace");
    expect((await claimsOf(w, response)).name).toBe("Ada Lovelace");
  });

  it("the access token's name and picture come from the stored user row, for a new user and after the provider profile changed", async () => {
    const w = await createWorld();
    const first = await signInAs(w, { id: 21, login: "pic", name: "Before", avatar_url: "https://avatars.example.com/before.png" });
    const firstClaims = await claimsOf(w, first);
    let [user] = w.adapter.dump("users");
    expect([firstClaims.name, firstClaims.picture]).toEqual([user?.displayName, user?.avatarUrl]);
    expect(firstClaims.name).toBe("Before");

    const second = await signInAs(w, { id: 21, login: "pic", name: "After", avatar_url: "https://avatars.example.com/after.png" });
    const secondClaims = await claimsOf(w, second);
    [user] = w.adapter.dump("users");
    expect([secondClaims.name, secondClaims.picture]).toEqual(["After", "https://avatars.example.com/after.png"]);
    expect([secondClaims.name, secondClaims.picture]).toEqual([user?.displayName, user?.avatarUrl]);
  });
});
