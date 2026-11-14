// The hub's sign-in page with passkeys on (ARC-0055, review 14 section 7 ruling 1), through auth.handler on the
// in-memory adapter. The hub has one provider here. With passkeys off nothing changes; with them on the page shows
// beside that one provider, with "Sign in with a passkey" to the hub's own signInUrl carrying the rebuilt authorize
// request as its redirect. A person whose only way in is a passkey signs in through the passkey routes, with a software
// authenticator (a P-256 key generated here, kept in memory), and the way back ends in a code; with prompt=login it
// does not loop; a tampered way back is refused by the checks authorize already makes. Pages are read with jsdom,
// which runs no script.

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { sha256 } from "../../src/crypto/digest.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { credentialIdHash } from "../../src/passkeys/ceremony.js";
import { validateRedirect } from "../../src/redirect/index.js";
import { Browser, ORIGIN, SECOND, type World, cookieHeader, signInDirect } from "../handler/support.js";
import { type Authenticator, UP, UV, authData, clientData, concat, newEs256Authenticator } from "../passkeys/authenticator.js";
import {
  AUTHORIZE,
  REDIRECT,
  type Attempt,
  authorizePath,
  exchange,
  expectRefusedPage,
  expectShownOnHub,
  goodForm,
  hubWorld,
  locationOf,
  newAttempt,
  sendHub,
} from "./support.js";

const RP_ID = new URL(ORIGIN).hostname;

function passkeyHub(config: Record<string, unknown> = {}): Promise<World> {
  return hubWorld({ config: { passkeys: { enabled: true }, ...config } });
}

/** The page for an attempt with no hub session: a 200 HTML document, parsed. */
async function showPage(world: World, attempt: Attempt, browser = new Browser(world)): Promise<Document> {
  const response = await sendHub(browser, authorizePath(attempt));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  return new JSDOM(await response.text()).window.document;
}

/** The page's links in the providers list, in order, with their text. */
function links(document: Document): { text: string; url: URL }[] {
  return [...document.querySelectorAll<HTMLAnchorElement>("ul.providers a.pbtn")].map((link) => ({
    text: link.textContent ?? "",
    url: new URL(link.getAttribute("href") as string),
  }));
}

/** The passkey link: the last in the list, by its text. */
function passkeyLink(document: Document): URL {
  const last = links(document).at(-1);
  expect(last?.text).toBe("Sign in with a passkey");
  return last?.url as URL;
}

/** A user who signs in only with a passkey: a user row and that passkey, no linked account. */
async function passkeyOnlyUser(world: World): Promise<{ userId: string; auth: Authenticator }> {
  const auth = await newEs256Authenticator();
  const { userId } = await signInDirect(world);
  const hash = await credentialIdHash(auth.credentialId);
  await world.adapter.transact(async (tx) => {
    await tx.insert("passkeys", {
      userId,
      credentialId: base64urlEncode(auth.credentialId),
      credentialIdHash: hash,
      publicKey: base64urlEncode(auth.cose),
      algorithm: auth.algorithm,
      signCount: 0,
      transports: ["internal"],
      backupEligible: false,
      backedUp: false,
      name: "Work laptop",
      createdAt: tx.now(),
    });
  });
  expect(world.adapter.dump("accounts")).toEqual([]);
  return { userId, auth };
}

/** A passkey assertion for the challenge in an options response, as a browser sends it. */
async function assertion(options: Response, auth: Authenticator, userId: string): Promise<Record<string, unknown>> {
  expect(options.status).toBe(200);
  const challenge = base64urlDecode(((await options.json()) as { challenge: string }).challenge) as Uint8Array;
  const data = clientData({ type: "webauthn.get", challenge, origin: ORIGIN });
  const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV });
  const signature = await auth.sign(concat(authenticatorData, await sha256(data)));
  const id = base64urlEncode(auth.credentialId);
  const credential = {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: base64urlEncode(data),
      authenticatorData: base64urlEncode(authenticatorData),
      signature: base64urlEncode(signature),
      userHandle: base64urlEncode(utf8(userId)),
    },
    clientExtensionResults: {},
  };
  return credential;
}

/**
 * What the hub's sign-in page does with the passkey: the two sign-in routes, from the browser, with no session.
 * Returns the access token the sign-in gave.
 */
async function passkeySignIn(browser: Browser, auth: Authenticator, userId: string): Promise<string> {
  const options = await browser.send("/passkeys/signin/options", { method: "POST" });
  const credential = await assertion(options, auth, userId);
  const verified = await browser.send("/passkeys/signin/verify", { method: "POST", body: JSON.stringify({ credential }) });
  expect(verified.status).toBe(200);
  return ((await verified.json()) as { accessToken: string }).accessToken;
}

/** What the hub's sign-in page does with intent=reverify: the two reverify routes, as the signed-in person. */
async function passkeyReverify(browser: Browser, bearer: string, auth: Authenticator, userId: string): Promise<void> {
  const options = await browser.send("/passkeys/reverify/options", { method: "POST", bearer });
  const credential = await assertion(options, auth, userId);
  const verified = await browser.send("/passkeys/reverify/verify", { method: "POST", bearer, body: JSON.stringify({ credential }) });
  expect(verified.status).toBe(200);
}

/** The way back the link carries, as the URL the browser goes to on the hub's origin. */
function wayBack(link: URL): string {
  return new URL(link.searchParams.get("redirect") as string, ORIGIN).href;
}

function claims(idToken: string): Record<string, unknown> {
  const payload = base64urlDecode(idToken.split(".")[1] as string) as Uint8Array;
  return JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
}

function subOf(idToken: string): unknown {
  return claims(idToken)["sub"];
}

describe("the hub's sign-in page with passkeys", () => {
  it("with passkeys off and one provider shows no page: the provider's start follows, as before", async () => {
    const world = await hubWorld({ config: { passkeys: { enabled: false } } });
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt()));
    expect(response.status).toBe(302);
    const start = locationOf(response);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
  });

  it("with one provider and passkeys on shows the page: the provider, then the passkey link to the hub's signInUrl with the same way back", async () => {
    const world = await passkeyHub();
    const attempt = await newAttempt();
    const document = await showPage(world, attempt);
    const [provider, passkey] = links(document);
    expect(links(document)).toHaveLength(2);
    expect(provider?.text).toBe("Continue with GitHub");
    expect(passkey?.text).toBe("Sign in with a passkey");
    const link = passkey?.url as URL;
    expect(link.origin + link.pathname).toBe(`${new URL(world.config.publicUrl).origin}${world.config.signInUrl}`);
    expect([...link.searchParams.keys()]).toEqual(["redirect"]);
    const redirect = link.searchParams.get("redirect") as string;
    // The same way back the provider's start carries: the authorize request rebuilt from its checked values.
    expect(redirect).toBe(provider?.url.searchParams.get("redirect"));
    expect(redirect.startsWith(`${world.config.basePath}${AUTHORIZE}?`)).toBe(true);
    expect(Object.fromEntries(new URL(redirect, ORIGIN).searchParams)).toEqual(attempt.params);
    expect(validateRedirect(redirect, { config: world.config, relativeOnly: true })).toEqual({ target: redirect, fellBack: false });
    // Still no script, form or external resource (GitHub's mark is a data: image); the passkey's tile is drawn inline
    // and hidden from assistive technology.
    expect(document.querySelectorAll("script, form, input, button, iframe, object, embed, base")).toHaveLength(0);
    expect([...document.querySelectorAll("img")].every((img) => img.getAttribute("src")?.startsWith("data:image/"))).toBe(true);
    expect(document.querySelector("a.pbtn .ptile.tpk")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("a person with only a passkey follows the link, signs in with it and gets a code the token route accepts", async () => {
    const world = await passkeyHub();
    const { userId, auth } = await passkeyOnlyUser(world);
    const browser = new Browser(world);
    const attempt = await newAttempt();
    const link = passkeyLink(await showPage(world, attempt, browser));
    await passkeySignIn(browser, auth, userId);
    const answer = await sendHub(browser, wayBack(link));
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe(attempt.state);
    const token = await exchange(world, goodForm(location.searchParams.get("code") as string, attempt));
    expect(token.status).toBe(200);
    expect(subOf(((await token.json()) as { id_token: string }).id_token)).toBe(userId);
  });

  it("with prompt=login the link's way back drops it, so the trip back ends in a code and never the page again", async () => {
    const world = await passkeyHub();
    const { userId, auth } = await passkeyOnlyUser(world);
    const browser = new Browser(world);
    const attempt = await newAttempt({ prompt: "login" });
    const link = passkeyLink(await showPage(world, attempt, browser));
    expect(link.searchParams.get("redirect")).not.toMatch(/prompt|max_age/);
    await passkeySignIn(browser, auth, userId);
    const answer = await sendHub(browser, wayBack(link));
    expect(answer.status).toBe(303);
    expect(answer.headers.get("content-type")).toBeNull();
    const location = locationOf(answer);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await exchange(world, goodForm(location.searchParams.get("code") as string, attempt))).status).toBe(200);
  });

  it("a way back changed to another site is refused by the client rule: the refused-site page, and no code", async () => {
    const world = await passkeyHub();
    const { userId, auth } = await passkeyOnlyUser(world);
    const browser = new Browser(world);
    const link = passkeyLink(await showPage(world, await newAttempt(), browser));
    await passkeySignIn(browser, auth, userId);
    const tampered = new URL(wayBack(link));
    tampered.searchParams.set("client_id", "https://evil.example.org");
    tampered.searchParams.set("redirect_uri", "https://evil.example.org/auth/evo/callback");
    await expectRefusedPage(world, await sendHub(browser, tampered.href));
    expect(world.adapter.dump("authCodes")).toEqual([]);
  });

  it("with prompt=none shows no page: login_required to the site", async () => {
    const world = await passkeyHub();
    const attempt = await newAttempt({ prompt: "none" });
    const response = await sendHub(new Browser(world), authorizePath(attempt));
    expect(response.status).toBe(303);
    expect([...locationOf(response).searchParams]).toEqual([
      ["error", "login_required"],
      ["state", attempt.state],
    ]);
  });

  it("offers no passkey link when signInUrl is on another origin than the hub's: one provider then goes straight to it", async () => {
    const world = await passkeyHub({ signInUrl: "https://www.example.com/sign-in", allowedRedirectOrigins: ["https://www.example.com"] });
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt()));
    expect(response.status).toBe(302);
    expect(locationOf(response).pathname).toBe(`${world.config.basePath}/github/start`);
  });
});

describe("a rerun for a person with no account at a listed provider", () => {
  /** A passkey-only person signed in to the hub with their passkey, some time ago. */
  async function signedInWithPasskey(world: World): Promise<{ browser: Browser; bearer: string; userId: string; auth: Authenticator }> {
    const { userId, auth } = await passkeyOnlyUser(world);
    const browser = new Browser(world);
    const bearer = await passkeySignIn(browser, auth, userId);
    world.clock.advance(120 * SECOND);
    return { browser, bearer, userId, auth };
  }

  /** Asks for a rerun with prompt=login; checks it is sent to the passkey link with the marker and the rerun sealed. */
  async function rerunToLink(world: World, browser: Browser, attempt: Attempt): Promise<URL> {
    const response = await sendHub(browser, authorizePath(attempt));
    expect(response.status).toBe(302);
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.getSetCookie().some((line) => line.startsWith(`${world.cookies.names.oauth}=`))).toBe(true);
    const link = locationOf(response);
    expect(link.origin + link.pathname).toBe(`${new URL(world.config.publicUrl).origin}${world.config.signInUrl}`);
    expect([...link.searchParams]).toEqual([
      ["intent", "reverify"],
      ["redirect", link.searchParams.get("redirect") as string],
    ]);
    const { prompt: _prompt, max_age: _maxAge, ...plain } = attempt.params;
    expect(Object.fromEntries(new URL(link.searchParams.get("redirect") as string, ORIGIN).searchParams)).toEqual(plain);
    return link;
  }

  it("signed in with only a passkey, prompt=login sends them to the passkey link with intent=reverify, not to a provider or the chooser", async () => {
    const world = await passkeyHub();
    const { browser } = await signedInWithPasskey(world);
    await rerunToLink(world, browser, await newAttempt({ prompt: "login" }));
  });

  it("after a passkey reverification the way back yields a code whose auth_time is the reverification's", async () => {
    const world = await passkeyHub();
    const { browser, bearer, userId, auth } = await signedInWithPasskey(world);
    const rerunAt = world.clock.now();
    const attempt = await newAttempt({ prompt: "login" });
    const link = await rerunToLink(world, browser, attempt);
    world.clock.advance(5 * SECOND);
    const reverifiedAt = world.clock.now();
    await passkeyReverify(browser, bearer, auth, userId);
    const answer = await sendHub(browser, wayBack(link));
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("state")).toBe(attempt.state);
    expect(answer.headers.getSetCookie().some((line) => line.startsWith(`${world.cookies.names.oauth}=`) && /; Max-Age=0(;|$)/.test(line))).toBe(true);
    const token = await exchange(world, goodForm(location.searchParams.get("code") as string, attempt));
    expect(token.status).toBe(200);
    const idToken = claims(((await token.json()) as { id_token: string }).id_token);
    expect(idToken["sub"]).toBe(userId);
    expect(idToken["auth_time"]).toBe(Math.floor(reverifiedAt / 1000));
    expect(idToken["auth_time"]).toBeGreaterThanOrEqual(Math.floor(rerunAt / 1000));
  });

  it("a way back with no fresh verification (the prompt cancelled) yields login_required at the client, never the sign-in page again", async () => {
    const world = await passkeyHub();
    const { browser } = await signedInWithPasskey(world);
    const attempt = await newAttempt({ max_age: "0" });
    const link = await rerunToLink(world, browser, attempt);
    const before = world.responses.length;
    const answer = await sendHub(browser, wayBack(link));
    expect(answer.status).toBe(303);
    expect(answer.headers.get("content-type")).toBeNull();
    const location = locationOf(answer);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect([...location.searchParams]).toEqual([
      ["error", "login_required"],
      ["state", attempt.state],
    ]);
    expect(world.adapter.dump("authCodes")).toEqual([]);
    for (const response of world.responses.slice(before)) {
      expect(response.headers.get("content-type")?.startsWith("text/html") ?? false).toBe(false);
      expect(response.headers.get("location") ?? "").not.toContain(world.config.signInUrl);
    }
  });

  it("a person whose only account is at a provider since removed reverifies with the passkey too", async () => {
    const world = await passkeyHub();
    const direct = await signInDirect(world);
    await world.adapter.transact(async (tx) => {
      await tx.insert("accounts", { userId: direct.userId, provider: "acme", providerUserId: "1", login: "zq", linkedAt: tx.now() });
    });
    world.clock.advance(SECOND);
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt({ prompt: "login" })), {
      cookie: cookieHeader(world, direct.uat, [direct.first.value]),
    });
    expect(response.status).toBe(302);
    const link = locationOf(response);
    expect(link.pathname).toBe(world.config.signInUrl);
    expect(link.searchParams.get("intent")).toBe("reverify");
  });

  it("a person with an account at a listed provider keeps the provider rerun, with passkeys on", async () => {
    const world = await passkeyHub();
    const direct = await signInDirect(world);
    await world.adapter.transact(async (tx) => {
      await tx.insert("accounts", { userId: direct.userId, provider: "github", providerUserId: "101", login: "ada", linkedAt: tx.now() });
    });
    world.clock.advance(SECOND);
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt({ prompt: "login" })), {
      cookie: cookieHeader(world, direct.uat, [direct.first.value]),
    });
    expect(response.status).toBe(302);
    const start = locationOf(response);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
    expect(start.searchParams.get("intent")).toBe("reverify");
  });

  it("with passkeys off a person with no account at a listed provider is refused on the hub as before", async () => {
    const world = await hubWorld();
    const direct = await signInDirect(world);
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt({ prompt: "login" })), {
      cookie: cookieHeader(world, direct.uat, [direct.first.value]),
    });
    expectShownOnHub(world, response, "oauth_failed");
  });
});
