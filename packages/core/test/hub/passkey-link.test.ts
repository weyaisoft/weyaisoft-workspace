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
import { Browser, ORIGIN, type World, signInDirect } from "../handler/support.js";
import { type Authenticator, UP, UV, authData, clientData, concat, newEs256Authenticator } from "../passkeys/authenticator.js";
import { AUTHORIZE, REDIRECT, type Attempt, authorizePath, exchange, expectRefusedPage, goodForm, hubWorld, locationOf, newAttempt, sendHub } from "./support.js";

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

/** What the hub's sign-in page does with the passkey: the two sign-in routes, from the browser, with no session. */
async function passkeySignIn(browser: Browser, auth: Authenticator, userId: string): Promise<void> {
  const options = await browser.send("/passkeys/signin/options", { method: "POST" });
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
  const verified = await browser.send("/passkeys/signin/verify", { method: "POST", body: JSON.stringify({ credential }) });
  expect(verified.status).toBe(200);
}

/** The way back the link carries, as the URL the browser goes to on the hub's origin. */
function wayBack(link: URL): string {
  return new URL(link.searchParams.get("redirect") as string, ORIGIN).href;
}

function subOf(idToken: string): unknown {
  const payload = base64urlDecode(idToken.split(".")[1] as string) as Uint8Array;
  return (JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>)["sub"];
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
    expect(provider?.text).toBe("GContinue with GitHub");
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
    // Still no script, form or external resource; the passkey's tile is drawn inline and hidden from assistive technology.
    expect(document.querySelectorAll("script, form, input, button, iframe, object, embed, img, base")).toHaveLength(0);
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
