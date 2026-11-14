// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0113 TST-0103
// TST-0103, the core half: the hub's sign-in page and its refused-site page, through auth.handler on the in-memory
// adapter. The hub has two providers here, both fake GitHubs on loopback (github and gitlab), so a person can sign in
// through either and the rerun's provider can be told from the first one configured. With one provider there is no
// page; with two the page names the client's validated origin, escaped, links each provider's start with the rebuilt
// authorize request, carries a policy that allows nothing but its own stylesheet and no script, form or external
// resource, and has Cancel back to the site; a signed-in hub user gets no page; the refused-site page quotes nothing; a
// rerun goes to the provider of the user's primary account. Pages are read with jsdom, which runs no script.

import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { base64urlDecode, sha256 } from "../../src/crypto/index.js";
import { applyHubHeaders, holdsFrameAncestorsNone } from "../../src/hub/index.js";
import { refusedPage } from "../../src/hub/page.js";
import { validateRedirect } from "../../src/redirect/index.js";
import { githubForTesting } from "../../src/testing/index.js";
import { FAKE_GITHUB_CLIENT_ID, type FakeGithub, createFakeGithub } from "../../test-support/index.js";
import { Browser, ORIGIN, SECOND, type World, authorize, signInDirect, cookieHeader } from "../handler/support.js";
import {
  AUTHORIZE,
  CLIENT,
  REDIRECT,
  type Attempt,
  authorizePath,
  codeFor,
  exchange,
  expectRefusedPage,
  expectShownOnHub,
  follow,
  goodForm,
  hubWorld,
  locationOf,
  newAttempt,
  sendHub,
} from "./support.js";

const fakes: FakeGithub[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const fake of fakes.splice(0)) await fake.stop();
});

/** A fake GitHub with its own user, started. */
async function fakeProvider(id: number, login: string): Promise<{ fake: FakeGithub; urls: { loginBase: string; apiBase: string } }> {
  const fake = createFakeGithub();
  fakes.push(fake);
  const urls = await fake.start();
  fake.setProfile({ id, login, name: login, avatar_url: null });
  return { fake, urls };
}

interface ChooserWorld {
  readonly world: World;
  readonly github: FakeGithub;
  readonly gitlab: FakeGithub;
}

/** A hub with two providers, github then gitlab, each a fake GitHub with its own user, and a wildcard client entry. */
async function chooserWorld(): Promise<ChooserWorld> {
  const github = await fakeProvider(101, "ada");
  const gitlab = await fakeProvider(202, "grace");
  const world = await hubWorld({
    config: {
      providers: [githubForTesting(github.urls), { ...githubForTesting(gitlab.urls), id: "gitlab", label: "GitLab", icon: undefined }],
      hub: { enabled: true, allowedClients: [REDIRECT, "https://*.example.com/auth/evo/callback", "http://localhost/auth/evo/callback"] },
    },
    env: {
      EVO_AUTH_GITHUB_CLIENT_SECRET: github.fake.clientSecret,
      EVO_AUTH_GITLAB_CLIENT_ID: FAKE_GITHUB_CLIENT_ID,
      EVO_AUTH_GITLAB_CLIENT_SECRET: gitlab.fake.clientSecret,
    },
  });
  return { world, github: github.fake, gitlab: gitlab.fake };
}

function parse(html: string): Document {
  return new JSDOM(html).window.document;
}

/**
 * The whole policy a page must be sent with, its style-src hash computed here from the page's own inline stylesheet,
 * byte for byte as the body carries it.
 */
async function expectedPolicy(html: string): Promise<string> {
  const open = html.indexOf("<style>");
  const close = html.indexOf("</style>");
  expect(open).toBeGreaterThan(-1);
  expect(html.indexOf("<style", open + 1)).toBe(-1);
  const digest = Buffer.from(await sha256(html.slice(open + "<style>".length, close))).toString("base64");
  return `default-src 'none'; style-src 'sha256-${digest}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}

/** The page's provider links, in order. */
function providerLinks(document: Document): URL[] {
  return [...document.querySelectorAll<HTMLAnchorElement>("a.pbtn")].map((link) => new URL(link.getAttribute("href") as string));
}

/** Shows the page for an attempt with no hub session and returns the response, the body and the parsed document. */
async function showPage(world: World, attempt: Attempt, browser = new Browser(world)): Promise<{ response: Response; html: string; document: Document }> {
  const response = await sendHub(browser, authorizePath(attempt));
  expect(response.status).toBe(200);
  const html = await response.text();
  return { response, html, document: parse(html) };
}

/** Follows one of the page's links through the provider and the callback; returns the callback's answer. */
async function signInThroughLink(browser: Browser, link: URL): Promise<Response> {
  const started = await browser.send(link.href);
  expect(started.status).toBe(302);
  const back = await authorize(started.headers.get("location") as string);
  return browser.send(back);
}

function decodePayload(jwt: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(jwt.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

describe("TST-0103: when the page shows", () => {
  it("with one provider there is no page: the provider's start follows", async () => {
    const world = await hubWorld();
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt()));
    expect(response.status).toBe(302);
    const start = locationOf(response);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/github/start`);
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("with two providers and no hub session the page names the client's origin and has a button for each, in configured order", async () => {
    const { world } = await chooserWorld();
    const { response, document } = await showPage(world, await newAttempt());
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(document.querySelector("h1")?.textContent).toBe("Sign in to continue to");
    expect(document.querySelector(".origin-text")?.textContent).toBe(CLIENT);
    // GitHub's tile is its mark, an image with no text; GitLab here has no icon, so its tile is its letter.
    expect([...document.querySelectorAll("a.pbtn")].map((link) => link.textContent)).toEqual(["Continue with GitHub", "GContinue with GitLab"]);
    expect(document.querySelector("a.pbtn .plogo img")?.getAttribute("alt")).toBe("");
    expect(providerLinks(document).map((link) => link.pathname)).toEqual([`${world.config.basePath}/github/start`, `${world.config.basePath}/gitlab/start`]);
  });

  it("a user signed in to the hub gets no page: a code at once", async () => {
    const { world } = await chooserWorld();
    const browser = new Browser(world);
    const { document } = await showPage(world, await newAttempt(), browser);
    const back = await signInThroughLink(browser, providerLinks(document)[0] as URL);
    expect(back.status).toBe(303);
    const attempt = await newAttempt();
    expect(await codeFor(browser, attempt)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("with prompt=login and no hub session shows the page, whose links are a plain sign-in, not a rerun", async () => {
    const { world } = await chooserWorld();
    const { document } = await showPage(world, await newAttempt({ prompt: "login" }));
    for (const link of providerLinks(document)) expect([...link.searchParams.keys()]).toEqual(["redirect"]);
  });
});

describe("TST-0103: what the page carries", () => {
  it("is sent with the whole policy in its header, the style hash matching its inline stylesheet, and no meta policy", async () => {
    const { world } = await chooserWorld();
    const { response, html, document } = await showPage(world, await newAttempt());
    const policy = response.headers.get("content-security-policy");
    expect(policy).toBe(await expectedPolicy(html));
    expect(policy).not.toContain("unsafe");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(document.querySelectorAll("meta[http-equiv]")).toHaveLength(0);
    expect(html.toLowerCase()).not.toContain("http-equiv");
  });

  it("carries no script, no inline event handler, no style attribute, no form and no external resource of any kind", async () => {
    const { world } = await chooserWorld();
    const { html, document } = await showPage(world, await newAttempt());
    expect(document.querySelectorAll("script, form, input, button, iframe, object, embed, base")).toHaveLength(0);
    // One link element: the page's icon, written into the page as a data: address, so no icon is fetched.
    const links = [...document.querySelectorAll("link")];
    expect(links.map((link) => link.getAttribute("rel"))).toEqual(["icon"]);
    expect(links[0]?.getAttribute("href")).toMatch(/^data:image\/svg\+xml,/);
    // The only images are GitHub's mark on its tile, light and dark, each a data: image (review 14 section 15.1).
    const images = [...document.querySelectorAll("img")];
    expect(images.map((img) => img.parentElement?.className)).toEqual(["ptile plogo pmark", "ptile plogo pmark"]);
    for (const element of document.querySelectorAll("*")) {
      for (const attribute of element.getAttributeNames()) {
        expect(attribute.startsWith("on"), attribute).toBe(false);
        if (attribute === "src" && element.tagName === "IMG") expect(element.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
        else expect(["src", "srcset", "style", "action", "formaction", "background", "poster", "data"]).not.toContain(attribute);
      }
    }
    const css = document.querySelector("style")?.textContent as string;
    expect(css).not.toMatch(/url\(|@import|@font-face/i);
    // The only URLs in the document are its links: the providers' starts on the hub, and Cancel to the site.
    const hrefs = [...document.querySelectorAll("a[href]")].map((element) => element.getAttribute("href") as string);
    expect(hrefs).toHaveLength(3);
    expect(html.match(/https?:\/\//g)?.length).toBe(
      // The three links, the hub's origin in the title, and the client's origin's scheme on the page.
      hrefs.length + 2,
    );
  });

  it("has a real heading, the page language, a title naming the hub's origin, and the hub's own host by its mark", async () => {
    const { world } = await chooserWorld();
    const { document } = await showPage(world, await newAttempt());
    const hub = new URL(world.config.publicUrl);
    expect(document.documentElement.lang).toBe("en-GB");
    expect(document.title).toBe(`Sign in · ${hub.origin}`);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(document.querySelector("main")).not.toBeNull();
    expect(document.querySelector(".lockup-host")?.textContent).toBe(hub.host);
    expect(document.querySelector(".hub-foot code")?.textContent).toBe(hub.host);
    for (const svg of document.querySelectorAll("svg")) expect(svg.getAttribute("aria-hidden")).toBe("true");
  });

  it("links each provider to exactly its start with the rebuilt authorize request as the redirect, which passes the redirect rule", async () => {
    const { world } = await chooserWorld();
    // An unknown parameter and a name or logo an app might send are not carried: the request is rebuilt from the
    // checked values only.
    const attempt = await newAttempt();
    const { document } = await showPage(world, { ...attempt, params: { ...attempt.params, client_name: "Zq Evil", logo_uri: "https://evil.example.org/l.png" } });
    const links = providerLinks(document);
    expect(links).toHaveLength(2);
    for (const [index, id] of ["github", "gitlab"].entries()) {
      const link = links[index] as URL;
      expect(link.origin + link.pathname).toBe(`${world.config.publicUrl}/${id}/start`);
      expect([...link.searchParams.keys()]).toEqual(["redirect"]);
      const redirect = link.searchParams.get("redirect") as string;
      expect(redirect.startsWith(`${world.config.basePath}${AUTHORIZE}?`)).toBe(true);
      expect(Object.fromEntries(new URL(redirect, ORIGIN).searchParams)).toEqual(attempt.params);
      expect(validateRedirect(redirect, { config: world.config, relativeOnly: true })).toEqual({ target: redirect, fellBack: false });
    }
    expect(document.body.textContent).not.toContain("Zq Evil");
    expect(document.documentElement.outerHTML).not.toContain("evil.example.org");
  });

  it("links Cancel to the validated redirect_uri with only error=access_denied and the state added", async () => {
    const { world } = await chooserWorld();
    // A listed callback address has no query (review 14 section 16.3), so only the two parameters are on the link.
    const attempt = await newAttempt({ redirect_uri: REDIRECT });
    const { document } = await showPage(world, attempt);
    const cancel = document.querySelector("a.cancel");
    expect(cancel?.textContent).toBe("Cancel and go back");
    const url = new URL(cancel?.getAttribute("href") as string);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect([...url.searchParams]).toEqual([
      ["error", "access_denied"],
      ["state", attempt.state],
    ]);
  });

  it("writes an origin holding characters that need escaping as text, with no element or attribute the site chose", async () => {
    const { world } = await chooserWorld();
    const client = `https://zq"onfocus='alert(1)'&b.example.com`;
    const attempt = await newAttempt({ client_id: client, redirect_uri: `${client}/auth/evo/callback` });
    const { html, document } = await showPage(world, attempt);
    expect(new URL(client).origin).toBe(client);
    expect(html).not.toContain(`zq"onfocus`);
    expect(html).toContain("zq&#34;onfocus=&#39;alert(1)&#39;&#38;b.<wbr>example.<wbr>com");
    expect(document.querySelector(".origin-text")?.textContent).toBe(client);
    for (const element of document.querySelectorAll("*")) {
      for (const attribute of element.getAttributeNames()) expect(attribute.startsWith("on"), attribute).toBe(false);
    }
    const tags = new Set([...document.querySelectorAll("*")].map((element) => element.localName));
    expect([...tags].filter((tag) => !["html", "head", "meta", "title", "style", "body", "div", "main", "span", "svg", "path", "rect", "circle", "section", "h1", "p", "ul", "li", "a", "wbr", "footer", "code", "link", "img"].includes(tag))).toEqual([]);
  });

  it("breaks a long origin after its dots without changing its text", async () => {
    const { world } = await chooserWorld();
    const client = "https://a-rather-long-subdomain.example.com";
    const { html, document } = await showPage(world, await newAttempt({ client_id: client, redirect_uri: `${client}/auth/evo/callback` }));
    expect(html).toContain('<span class="origin-host">a-rather-long-subdomain.<wbr>example.<wbr>com</span>');
    expect(document.querySelector(".origin-text")?.textContent).toBe(client);
  });

  it("marks a site on this computer, and only such a site", async () => {
    const { world } = await chooserWorld();
    const local = "http://localhost:3000";
    const { document } = await showPage(world, await newAttempt({ client_id: local, redirect_uri: `${local}/auth/evo/callback` }));
    expect(document.querySelector(".origin")?.classList.contains("origin-local")).toBe(true);
    expect(document.querySelector(".origin-tag")?.textContent).toBe("This computer");
    expect(document.querySelector(".origin-host")?.textContent).toBe("localhost");
    expect(document.querySelector(".origin-port")?.textContent).toBe("3000");
    const remote = (await showPage(world, await newAttempt())).document;
    expect(remote.querySelector(".origin-local, .origin-tag")).toBeNull();
  });
});

describe("TST-0103: after the page", () => {
  for (const [index, id] of [
    [0, "github"],
    [1, "gitlab"],
  ] as const) {
    it(`picking ${id} signs in at the hub and returns a code at once, with no consent step, that the token route accepts`, async () => {
      const { world } = await chooserWorld();
      const browser = new Browser(world);
      const attempt = await newAttempt();
      const { document } = await showPage(world, attempt, browser);
      const back = await signInThroughLink(browser, providerLinks(document)[index] as URL);
      expect(back.status).toBe(303);
      const answer = await follow(browser, back);
      expect(answer.status).toBe(303);
      const location = locationOf(answer);
      expect(location.origin + location.pathname).toBe(REDIRECT);
      expect(location.searchParams.get("state")).toBe(attempt.state);
      const code = location.searchParams.get("code") as string;
      const token = await exchange(world, goodForm(code, attempt));
      expect(token.status).toBe(200);
      const [account] = world.adapter.dump("accounts");
      expect(account?.provider).toBe(id);
    });
  }
});

describe("TST-0103: the refused-site page", () => {
  it("is the same bytes whatever the refused request held, and quotes none of it", async () => {
    const { world } = await chooserWorld();
    const requests = [
      { client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" },
      { redirect_uri: "https://evil.example.org/auth/evo/callback" },
      { client_id: null },
      { client_id: "https://zq\"<script>.example.org", redirect_uri: "https://zq\"<script>.example.org/cb" },
      { client_id: `${CLIENT}/path`, state: "zq-state-sentinel" },
    ];
    const bodies: string[] = [];
    for (const overrides of requests) {
      const attempt = await newAttempt(overrides);
      const body = await expectRefusedPage(world, await sendHub(new Browser(world), authorizePath(attempt)));
      for (const name of ["client_id", "redirect_uri", "state", "nonce", "code_challenge"]) {
        const value = attempt.params[name];
        if (value !== undefined) expect(body.includes(value), name).toBe(false);
      }
      bodies.push(body);
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toBe(await refusedPage(world.config.publicUrl));
  });

  it("has the error code invalid_request, no button, no link and no form, and is sent with the whole policy in its header", async () => {
    const { world } = await chooserWorld();
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt({ client_id: "https://evil.example.org" })));
    const html = await expectRefusedPage(world, response);
    expect(response.headers.get("content-security-policy")).toBe(await expectedPolicy(html));
    const document = parse(html);
    expect(document.querySelector("h1")?.textContent).toBe("Sign-in refused");
    expect(document.querySelector(".refused-foot code")?.textContent).toBe("invalid_request");
    expect(document.querySelectorAll("a, button, form, script, input")).toHaveLength(0);
    expect(document.title).toBe(`Sign-in refused · ${new URL(world.config.publicUrl).origin}`);
    expect(document.querySelectorAll("meta[http-equiv]")).toHaveLength(0);
  });
});

describe("TST-0103: a rerun with more than one provider", () => {
  /** Signs a browser in to the hub through the page's link at `index`; returns the browser. */
  async function signedInThrough(world: World, index: number): Promise<Browser> {
    const browser = new Browser(world);
    const { document } = await showPage(world, await newAttempt(), browser);
    expect((await signInThroughLink(browser, providerLinks(document)[index] as URL)).status).toBe(303);
    return browser;
  }

  it("goes to the provider of the user's primary account, not the first configured, and shows no page", async () => {
    const { world } = await chooserWorld();
    const browser = await signedInThrough(world, 1);
    world.clock.advance(120 * SECOND);
    const rerunAt = world.clock.now();
    const attempt = await newAttempt({ prompt: "login" });
    const toReverify = await sendHub(browser, authorizePath(attempt));
    expect(toReverify.status).toBe(302);
    const start = locationOf(toReverify);
    expect(start.origin + start.pathname).toBe(`${world.config.publicUrl}/gitlab/start`);
    expect(start.searchParams.get("intent")).toBe("reverify");
    const reverified = await signInThroughLink(browser, start);
    expect(reverified.status).toBe(303);
    const answer = await follow(browser, reverified);
    const code = locationOf(answer).searchParams.get("code") as string;
    const token = await exchange(world, goodForm(code, attempt));
    const { id_token: idToken } = (await token.json()) as { id_token: string };
    expect(decodePayload(idToken)["auth_time"]).toBe(Math.floor(rerunAt / 1000));
  });

  it("stays with the earliest-linked account's provider after another provider's account is linked", async () => {
    const { world } = await chooserWorld();
    const browser = await signedInThrough(world, 1);
    // A second account, at the first provider configured, linked later to the same user.
    world.clock.advance(SECOND);
    const [user] = world.adapter.dump("users");
    await world.adapter.transact(async (tx) => {
      await tx.insert("accounts", { userId: user?._id as string, provider: "github", providerUserId: "101", login: "ada", linkedAt: tx.now() });
    });
    expect(world.adapter.dump("accounts").map((row) => row.provider)).toEqual(["gitlab", "github"]);
    const toReverify = await sendHub(browser, authorizePath(await newAttempt({ max_age: "0" })));
    expect(locationOf(toReverify).pathname).toBe(`${world.config.basePath}/gitlab/start`);
  });

  it("a rerun refused upstream (an account at the primary account's provider not linked to the user) answers login_required and no code", async () => {
    const { world, gitlab } = await chooserWorld();
    const browser = await signedInThrough(world, 1);
    world.clock.advance(120 * SECOND);
    const attempt = await newAttempt({ prompt: "login" });
    const toReverify = await sendHub(browser, authorizePath(attempt));
    expect(locationOf(toReverify).pathname).toBe(`${world.config.basePath}/gitlab/start`);
    gitlab.setProfile({ id: 303, login: "mallory", name: "mallory" });
    const back = await signInThroughLink(browser, locationOf(toReverify));
    expect(back.status).toBe(303);
    const answer = await sendHub(browser, locationOf(back).href);
    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect([...location.searchParams]).toEqual([
      ["error", "login_required"],
      ["state", attempt.state],
    ]);
    expect(world.adapter.dump("authCodes")).toEqual([]);
    expect(world.adapter.dump("accounts").map((row) => row.providerUserId)).toEqual(["202"]);
  });

  it("a rerun that succeeds issues a code whose auth_time is at or after the rerun's start", async () => {
    const { world } = await chooserWorld();
    const browser = await signedInThrough(world, 1);
    world.clock.advance(120 * SECOND);
    const startedAt = world.clock.now();
    const attempt = await newAttempt({ max_age: "0" });
    const toReverify = await sendHub(browser, authorizePath(attempt));
    // The rerun is sealed in the oauth cookie on the way to the primary account's provider, not in the URL.
    expect(toReverify.headers.getSetCookie().some((line) => line.startsWith(`${world.cookies.names.oauth}=`))).toBe(true);
    expect(locationOf(toReverify).searchParams.get("redirect")).not.toMatch(/prompt|max_age/);
    world.clock.advance(5 * SECOND);
    const back = await signInThroughLink(browser, locationOf(toReverify));
    const answer = await sendHub(browser, locationOf(back).href);
    const code = locationOf(answer).searchParams.get("code") as string;
    const token = await exchange(world, goodForm(code, attempt));
    const { id_token: idToken } = (await token.json()) as { id_token: string };
    expect(decodePayload(idToken)["auth_time"]).toBeGreaterThanOrEqual(Math.floor(startedAt / 1000));
  });

  it("a rerun never shows the page, at any step", async () => {
    const { world } = await chooserWorld();
    const browser = await signedInThrough(world, 0);
    const before = world.responses.length;
    const attempt = await newAttempt({ prompt: "login" });
    const toReverify = await sendHub(browser, authorizePath(attempt));
    expect(toReverify.status).toBe(302);
    expect(locationOf(toReverify).pathname).toBe(`${world.config.basePath}/github/start`);
    const back = await signInThroughLink(browser, locationOf(toReverify));
    const answer = await sendHub(browser, locationOf(back).href);
    expect(locationOf(answer).searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const response of world.responses.slice(before)) {
      expect(response.headers.get("content-type")?.startsWith("text/html") ?? false).toBe(false);
    }
  });

  it("is refused on the hub when the hub no longer lists the provider of the user's primary account", async () => {
    const { world } = await chooserWorld();
    const direct = await signInDirect(world);
    await world.adapter.transact(async (tx) => {
      await tx.insert("accounts", { userId: direct.userId, provider: "acme", providerUserId: "1", login: "zq", linkedAt: tx.now() });
    });
    const response = await sendHub(new Browser(world), authorizePath(await newAttempt({ prompt: "login" })), {
      cookie: cookieHeader(world, direct.uat, [direct.first.value]),
    });
    expectShownOnHub(world, response, "oauth_failed");
  });
});

describe("TST-0103: the hub's headers keep a route's policy only when it holds frame-ancestors 'none'", () => {
  const FULL = "default-src 'none'; style-src 'sha256-AAAA'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  function applied(policy: string | null): string | null {
    const headers = new Headers(policy === null ? {} : { "Content-Security-Policy": policy });
    applyHubHeaders(headers);
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    return headers.get("content-security-policy");
  }

  it("keeps a policy that holds the directive exactly", () => {
    expect(applied(FULL)).toBe(FULL);
    expect(applied("frame-ancestors 'none'")).toBe("frame-ancestors 'none'");
    expect(applied("FRAME-ANCESTORS   'none' ;default-src 'none'")).toBe("FRAME-ANCESTORS   'none' ;default-src 'none'");
  });

  it("gives a response with no policy frame-ancestors 'none'", () => {
    expect(applied(null)).toBe("frame-ancestors 'none'");
  });

  for (const [what, policy] of [
    ["a policy without the directive", "default-src 'none'; style-src 'sha256-AAAA'"],
    ["'none' with a host added", "default-src 'none'; frame-ancestors 'none' https://x.example"],
    ["another source list", "frame-ancestors 'self'"],
    ["an empty directive", "frame-ancestors"],
    ["a later 'none' after a first directive that allows framing", "frame-ancestors *; frame-ancestors 'none'"],
    ["the directive's name inside another directive's value", "default-src frame-ancestors 'none'"],
    ["two policies joined by a comma", "frame-ancestors 'none', frame-ancestors *"],
    ["the keyword unquoted", "frame-ancestors none"],
  ] as const) {
    it(`replaces ${what} with frame-ancestors 'none'`, () => {
      expect(holdsFrameAncestorsNone(policy)).toBe(false);
      expect(applied(policy)).toBe("frame-ancestors 'none'");
    });
  }
});

describe("TST-0103: prompt=none with more than one provider", () => {
  /** The silent answer: a 303 to the validated redirect_uri with login_required and the state, and no page. */
  function expectLoginRequired(response: Response, attempt: Attempt): void {
    expect(response.status).toBe(303);
    expect(response.headers.get("content-type")).toBeNull();
    const location = locationOf(response);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect([...location.searchParams]).toEqual([
      ["error", "login_required"],
      ["state", attempt.state],
    ]);
  }

  it("with no hub session answers login_required and shows no page", async () => {
    const { world } = await chooserWorld();
    const attempt = await newAttempt({ prompt: "none" });
    expectLoginRequired(await sendHub(new Browser(world), authorizePath(attempt)), attempt);
    expect(world.adapter.dump("authCodes")).toEqual([]);
  });

  it("with a live hub session issues a code", async () => {
    const { world } = await chooserWorld();
    const browser = new Browser(world);
    const { document } = await showPage(world, await newAttempt(), browser);
    expect((await signInThroughLink(browser, providerLinks(document)[1] as URL)).status).toBe(303);
    expect(await codeFor(browser, await newAttempt({ prompt: "none" }))).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("with an ended hub session answers login_required and shows no page", async () => {
    const { world } = await chooserWorld();
    const browser = new Browser(world);
    const { document } = await showPage(world, await newAttempt(), browser);
    await signInThroughLink(browser, providerLinks(document)[0] as URL);
    const [session] = world.adapter.dump("sessions");
    expect((await world.storage.revokeSession(session?.sessionId as string, "self")).outcome).toBe("revoked");
    const attempt = await newAttempt({ prompt: "none" });
    expectLoginRequired(await sendHub(browser, authorizePath(attempt)), attempt);
  });

  it("with a banned hub user answers login_required and shows no page", async () => {
    const { world } = await chooserWorld();
    const browser = new Browser(world);
    const { document } = await showPage(world, await newAttempt(), browser);
    await signInThroughLink(browser, providerLinks(document)[0] as URL);
    const [user] = world.adapter.dump("users");
    expect((await world.storage.banUser(user?._id as string)).outcome).toBe("banned");
    const attempt = await newAttempt({ prompt: "none" });
    expectLoginRequired(await sendHub(browser, authorizePath(attempt)), attempt);
  });

  it("still shows the refused-site page for a client off the list", async () => {
    const { world } = await chooserWorld();
    const attempt = await newAttempt({ prompt: "none", client_id: "https://evil.example.org", redirect_uri: "https://evil.example.org/cb" });
    await expectRefusedPage(world, await sendHub(new Browser(world), authorizePath(attempt)));
  });
});

describe("TST-0103: a first sign-in through the page with prompt=login or max_age=0", () => {
  for (const extra of [{ prompt: "login" }, { max_age: "0" }]) {
    it(`with ${Object.keys(extra)[0]} is satisfied by that sign-in: a code at once, with no rerun`, async () => {
      const { world } = await chooserWorld();
      const browser = new Browser(world);
      const attempt = await newAttempt(extra);
      const { document } = await showPage(world, attempt, browser);
      const back = await signInThroughLink(browser, providerLinks(document)[1] as URL);
      expect(back.status).toBe(303);
      const answer = await sendHub(browser, locationOf(back).href);
      expect(answer.status).toBe(303);
      const location = locationOf(answer);
      expect(location.origin + location.pathname).toBe(REDIRECT);
      expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect((await exchange(world, goodForm(location.searchParams.get("code") as string, attempt))).status).toBe(200);
    });
  }
});
