// TST-0175: discord(), facebook(), x() and spotify() (review 15 section 3, REQ-0174), each signed in through createAuth's
// handler and the in-memory adapter against the OAuth 2 fake set to that service's quirk: Discord's avatar address built
// from the id and the hash, Facebook's Graph fields and its secret-in-the-body token call, X's Basic-only token call and
// its profile under data (no email asked), Spotify's Basic token call and /v1/me profile. Each case checks the mapped
// profile, what the authorize and profile requests carried, and the account rule: an account is found by provider and
// the provider's user id alone, and an email is display data.

import { readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { discord, discordAt } from "../../src/providers/discord.js";
import { facebook, facebookAt } from "../../src/providers/facebook.js";
import { spotify, spotifyAt } from "../../src/providers/spotify.js";
import { x, xAt } from "../../src/providers/x.js";
import { type OAuth2PresetEndpoints, oauth2 } from "../../src/providers/oauth2.js";
import type { Provider } from "../../src/providers/types.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeGithub, type FakePresetQuirk, createFakeGithub } from "../../test-support/fake-github.js";
import { PUBLIC_URL, createOidcWorld, roundTrip, sharedClock } from "./oidc-support.js";

beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
});

function signedIn(response: Response): boolean {
  const location = response.headers.get("location");
  return response.status === 303 && location !== null && !new URL(location, PUBLIC_URL).searchParams.has("error");
}

/** The fake's addresses in the shape a preset takes. */
const endpointsOf = (base: { loginBase: string; apiBase: string }): OAuth2PresetEndpoints => ({
  authorizationEndpoint: `${base.loginBase}/login/oauth/authorize`,
  tokenEndpoint: `${base.loginBase}/login/oauth/access_token`,
  userinfoEndpoint: `${base.apiBase}/user`,
});

interface Who {
  readonly id: string;
  readonly email: string;
}

interface Case {
  readonly name: string;
  /** The provider id, which names the callback path and the credential variables. */
  readonly id: string;
  readonly quirk: FakePresetQuirk;
  readonly make: (endpoints: OAuth2PresetEndpoints) => Provider;
  /** What the service answers for the account `who`. */
  readonly answer: (who: Who) => Record<string, unknown>;
  readonly scope: string;
  readonly clientAuth: "basic" | "post";
  /** The query the profile request must carry. */
  readonly userQuery: Readonly<Record<string, string>>;
  /** What the first sign-in stores. */
  readonly account: Record<string, unknown>;
  readonly user: Record<string, unknown>;
}

const ADA: Who = { id: "80351110224678912", email: "ada@example.com" };

const CASES: readonly Case[] = [
  {
    name: "discord()",
    id: "discord",
    quirk: "discord",
    make: discordAt,
    answer: (who) => ({
      id: who.id,
      username: "ada",
      global_name: "Ada Lovelace",
      avatar: "8342729096ea3675442027381ff50dfe",
      email: who.email,
      verified: true,
    }),
    scope: "identify email",
    clientAuth: "basic",
    userQuery: {},
    account: { provider: "discord", providerUserId: ADA.id, login: "ada", email: ADA.email, emailVerified: true },
    user: { displayName: "Ada Lovelace", avatarUrl: `https://cdn.discordapp.com/avatars/${ADA.id}/8342729096ea3675442027381ff50dfe.png` },
  },
  {
    name: "facebook()",
    id: "facebook",
    quirk: "facebook",
    make: facebookAt,
    answer: (who) => ({ id: who.id, name: "Ada Lovelace", email: who.email, picture: { data: { url: "https://platform-lookaside.example/ada.jpg", is_silhouette: false } } }),
    scope: "email",
    clientAuth: "post",
    userQuery: { fields: "id,name,email,picture" },
    account: { provider: "facebook", providerUserId: ADA.id, email: ADA.email },
    user: { displayName: "Ada Lovelace", avatarUrl: "https://platform-lookaside.example/ada.jpg" },
  },
  {
    name: "x()",
    id: "twitter",
    quirk: "x",
    make: xAt,
    answer: (who) => ({ data: { id: who.id, name: "Ada Lovelace", username: "ada", profile_image_url: "https://pbs.example/ada_normal.jpg" } }),
    scope: "users.read tweet.read",
    clientAuth: "basic",
    userQuery: { "user.fields": "profile_image_url" },
    account: { provider: "twitter", providerUserId: ADA.id, login: "ada" },
    user: { displayName: "Ada Lovelace", avatarUrl: "https://pbs.example/ada_normal.jpg" },
  },
  {
    name: "spotify()",
    id: "spotify",
    quirk: "spotify",
    make: spotifyAt,
    answer: (who) => ({ account_id: who.id, id: "ada.lovelace", display_name: "Ada Lovelace", email: who.email, images: [{ url: "https://i.scdn.example/ada", height: null, width: null }] }),
    scope: "user-read-email",
    clientAuth: "basic",
    userQuery: {},
    account: { provider: "spotify", providerUserId: ADA.id, login: "ada.lovelace", email: ADA.email, emailVerified: false },
    user: { displayName: "Ada Lovelace" },
  },
];

describe.each(CASES)("$name against its fake", (spec) => {
  let fake: FakeGithub;
  let base: { loginBase: string; apiBase: string };
  beforeAll(async () => {
    fake = createFakeGithub({ quirk: spec.quirk });
    base = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });

  /** A world listing the preset, with the fake's credentials under the preset's own variable names and none under acme's. */
  async function world(provider: Provider = spec.make(endpointsOf(base))) {
    const upper = spec.id.toUpperCase();
    return createOidcWorld(fake, [provider], {}, {
      EVO_AUTH_ACME_CLIENT_ID: undefined,
      EVO_AUTH_ACME_CLIENT_SECRET: undefined,
      [`EVO_AUTH_${upper}_CLIENT_ID`]: fake.clientId,
      [`EVO_AUTH_${upper}_CLIENT_SECRET`]: fake.clientSecret,
    } as never);
  }

  it("signs in, creates a session and maps the profile", async () => {
    fake.setExtraClaims(spec.answer(ADA));
    const w = await world();
    const trip = await roundTrip(w, "", spec.id);
    expect(signedIn(trip.callback)).toBe(true);
    expect(w.adapter.dump("sessions")).toHaveLength(1);
    expect(w.adapter.dump("accounts")[0]).toMatchObject(spec.account);
    expect(w.adapter.dump("users")[0]).toMatchObject(spec.user);
    expect(JSON.stringify(w.logLines)).not.toContain(fake.clientSecret);
  });

  it("sends its scopes and a PKCE S256 challenge, authenticates the client one way, and names the profile fields it reads", async () => {
    fake.setExtraClaims(spec.answer(ADA));
    const w = await world();
    const trip = await roundTrip(w, "", spec.id);
    expect(signedIn(trip.callback)).toBe(true);
    expect(trip.authorizeUrl.searchParams.get("scope")).toBe(spec.scope);
    expect(fake.authorizeRequests.at(-1)).toMatchObject({ codeChallengeMethod: "S256", responseType: "code" });
    expect(fake.tokenRequests.at(-1)?.clientAuth).toBe(spec.clientAuth);
    expect(Object.fromEntries(fake.userQueries.at(-1) ?? [])).toEqual(spec.userQuery);
  });

  it("finds the account by the service's user id alone: a new email is the same user, the same email on another id is a new one", async () => {
    fake.setExtraClaims(spec.answer(ADA));
    const w = await world();
    expect(signedIn((await roundTrip(w, "", spec.id)).callback)).toBe(true);
    fake.setExtraClaims(spec.answer({ id: ADA.id, email: "ada.new@example.com" }));
    expect(signedIn((await roundTrip(w, "", spec.id)).callback)).toBe(true);
    expect(w.adapter.dump("users")).toHaveLength(1);
    expect(w.adapter.dump("accounts")).toHaveLength(1);
    fake.setExtraClaims(spec.answer({ id: "104729000000000000002", email: "ada.new@example.com" }));
    expect(signedIn((await roundTrip(w, "", spec.id)).callback)).toBe(true);
    expect(w.adapter.dump("users")).toHaveLength(2);
  });

  it("refuses an option, since it takes none, and is the provider of its kind with no icon, so its button shows the letter", () => {
    const factory = { "discord()": discord, "facebook()": facebook, "x()": x, "spotify()": spotify }[spec.name] as (options?: unknown) => Provider;
    const name = spec.name.slice(0, -2);
    expect(() => factory({ tenant: "x" })).toThrow(`${name}(): options has tenant, which is not an option`);
    const provider = factory();
    expect(provider).toMatchObject({ id: spec.id, kind: "oauth2" });
    expect(provider).not.toHaveProperty("icon");
    expect(Object.isFrozen(provider)).toBe(true);
  });
});

describe("the real endpoints, as each service's documentation gives them", () => {
  it.each([
    [discord(), "Discord", ["https://discord.com/oauth2/authorize", "https://discord.com/api/oauth2/token", "https://discord.com/api/v10/users/@me"]],
    [facebook(), "Facebook", ["https://www.facebook.com/v27.0/dialog/oauth", "https://graph.facebook.com/v27.0/oauth/access_token", "https://graph.facebook.com/v27.0/me"]],
    [x(), "X", ["https://x.com/i/oauth2/authorize", "https://api.x.com/2/oauth2/token", "https://api.x.com/2/users/me"]],
    [spotify(), "Spotify", ["https://accounts.spotify.com/authorize", "https://accounts.spotify.com/api/token", "https://api.spotify.com/v1/me"]],
  ])("%# keeps its three addresses and its button text", (provider, label, endpoints) => {
    expect(provider.label).toBe(label);
    expect(provider.endpoints).toEqual(endpoints);
  });

  it("starts a sign-in at each service's own authorize address with the shared parameters", () => {
    const input = { clientId: "cid", state: "s", codeChallenge: "c", redirectUri: `${PUBLIC_URL}/p/callback`, nonce: "n", reauthenticate: false };
    for (const provider of [discord(), facebook(), x(), spotify()]) {
      const url = new URL(provider.authorizationUrl(input));
      expect(`${url.origin}${url.pathname}`).toBe((provider.endpoints as readonly string[])[0]);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", client_id: "cid", state: "s", code_challenge: "c", code_challenge_method: "S256" });
    }
  });
});

describe("what each service's quirk leaves out", () => {
  let fake: FakeGithub;
  let base: { loginBase: string; apiBase: string };
  beforeAll(async () => {
    fake = createFakeGithub({ quirk: "facebook" });
    base = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });

  async function signInAt(quirkFake: FakeGithub, quirkBase: typeof base, provider: Provider, id: string) {
    const upper = id.toUpperCase();
    const w = await createOidcWorld(quirkFake, [provider], {}, {
      EVO_AUTH_ACME_CLIENT_ID: undefined,
      EVO_AUTH_ACME_CLIENT_SECRET: undefined,
      [`EVO_AUTH_${upper}_CLIENT_ID`]: quirkFake.clientId,
      [`EVO_AUTH_${upper}_CLIENT_SECRET`]: quirkFake.clientSecret,
    } as never);
    const trip = await roundTrip(w, "", id);
    return { w, trip };
  }

  it("facebook(): signs a user in who has no email or picture, and stores no email", async () => {
    fake.setExtraClaims({ id: "2468", name: "Grace Hopper" });
    const { w, trip } = await signInAt(fake, base, facebookAt(endpointsOf(base)), "facebook");
    expect(signedIn(trip.callback)).toBe(true);
    expect(w.adapter.dump("accounts")[0]).toMatchObject({ providerUserId: "2468" });
    expect(w.adapter.dump("accounts")[0]?.["email"]).toBeUndefined();
    expect(w.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper", avatarUrl: null });
  });

  it("facebook(): is refused by a service that takes the secret in the body when the client sends Basic", async () => {
    const { w, trip } = await signInAt(fake, base, oauth2({ id: "facebook", label: "Facebook", ...endpointsOf(base), profile: { providerUserId: "id" } }), "facebook");
    expect(signedIn(trip.callback)).toBe(false);
    expect(fake.tokenRequests.at(-1)?.clientAuth).toBe("basic");
    expect(w.adapter.dump("sessions")).toHaveLength(0);
  });

  it("discord(): leaves the avatar out for an account with no avatar hash", async () => {
    const discordFake = createFakeGithub({ quirk: "discord" });
    const discordBase = await discordFake.start();
    try {
      discordFake.setExtraClaims({ id: ADA.id, username: "ada", global_name: null, avatar: null, email: null, verified: false });
      const { w, trip } = await signInAt(discordFake, discordBase, discordAt(endpointsOf(discordBase)), "discord");
      expect(signedIn(trip.callback)).toBe(true);
      expect(w.adapter.dump("users")[0]).toMatchObject({ avatarUrl: null });
      expect(w.adapter.dump("accounts")[0]?.["emailVerified"]).toBe(false);
    } finally {
      await discordFake.stop();
    }
  });

  it("x(): asks for no email scope or field and stores no email even when the answer carries one", async () => {
    const xFake = createFakeGithub({ quirk: "x" });
    const xBase = await xFake.start();
    try {
      xFake.setExtraClaims({ data: { id: "2244994945", name: "Ada", username: "ada", email: "ada@example.com", confirmed_email: "ada@example.com" } });
      const { w, trip } = await signInAt(xFake, xBase, xAt(endpointsOf(xBase)), "twitter");
      expect(signedIn(trip.callback)).toBe(true);
      expect(trip.authorizeUrl.searchParams.get("scope")).not.toContain("email");
      expect(xFake.userQueries.at(-1)?.get("user.fields")).not.toContain("email");
      expect(w.adapter.dump("accounts")[0]?.["email"]).toBeUndefined();
    } finally {
      await xFake.stop();
    }
  });

  it("x(): reads the profile from data, so an answer with no data member is refused", async () => {
    const xFake = createFakeGithub({ quirk: "x" });
    const xBase = await xFake.start();
    try {
      xFake.setExtraClaims({ id: "2244994945", name: "Ada", username: "ada" });
      const { w, trip } = await signInAt(xFake, xBase, xAt(endpointsOf(xBase)), "twitter");
      expect(signedIn(trip.callback)).toBe(false);
      expect(w.adapter.dump("sessions")).toHaveLength(0);
    } finally {
      await xFake.stop();
    }
  });

  it("spotify(): keys the account on account_id, with id kept as the login and the email never verified", async () => {
    const spotifyFake = createFakeGithub({ quirk: "spotify" });
    const spotifyBase = await spotifyFake.start();
    try {
      spotifyFake.setExtraClaims({ id: "ada.lovelace", account_id: "a1b2c3d4", display_name: null, email: "ada@example.com" });
      const { w, trip } = await signInAt(spotifyFake, spotifyBase, spotifyAt(endpointsOf(spotifyBase)), "spotify");
      expect(signedIn(trip.callback)).toBe(true);
      expect(w.adapter.dump("accounts")[0]).toMatchObject({ providerUserId: "a1b2c3d4", login: "ada.lovelace", emailVerified: false });
    } finally {
      await spotifyFake.stop();
    }
  });

  it("spotify(): a profile without account_id is refused, and id is no fallback", async () => {
    const spotifyFake = createFakeGithub({ quirk: "spotify" });
    const spotifyBase = await spotifyFake.start();
    try {
      spotifyFake.setExtraClaims({ id: "ada.lovelace", display_name: "Ada", email: "ada@example.com" });
      const { w, trip } = await signInAt(spotifyFake, spotifyBase, spotifyAt(endpointsOf(spotifyBase)), "spotify");
      expect(signedIn(trip.callback)).toBe(false);
      expect(w.adapter.dump("sessions")).toHaveLength(0);
      expect(w.adapter.dump("accounts")).toHaveLength(0);
    } finally {
      await spotifyFake.stop();
    }
  });
});

// TST-0174, the share core can check for these four: none carries a mark (the rule of each brand names no sign-in button),
// validateConfig accepts each as it is, and TRADEMARKS.md and logos.ts record each brand, its source page, the date and the rule.
describe("the letter tile for discord(), facebook(), x() and spotify(), and the records that say why", () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
  const trademarks = read("../../../../TRADEMARKS.md");
  const logos = read("../../src/providers/logos.ts");

  it("passes validateConfig with no icon member", () => {
    const checked = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [discord(), facebook(), x(), spotify()] });
    expect(checked.providers.map((provider) => provider.id)).toEqual(["discord", "facebook", "twitter", "spotify"]);
    for (const provider of checked.providers) expect(provider).not.toHaveProperty("icon");
  });

  it.each([
    ["Discord", "discord.com/branding"],
    ["Facebook", "meta.com/brand/resources/facebook/logo"],
    ["X", "about.x.com/en/who-we-are/brand-toolkit"],
    ["Spotify", "developer.spotify.com/documentation/design"],
  ])("%s: its source page, the date and the rule are written in logos.ts and its source page in TRADEMARKS.md", (brand, source) => {
    expect(logos).toContain(source);
    expect(trademarks).toContain(source);
    expect(trademarks).toContain(`- ${brand}: `);
    expect(logos).toMatch(new RegExp(`^//   ${brand}\\s`, "m"));
  });

  it("states the date the rules were read and that no file was downloaded", () => {
    expect(logos).toContain("15 November 2026");
    expect(logos).toContain("Nothing was downloaded");
    expect(trademarks).toContain("15 November 2026");
  });
});
