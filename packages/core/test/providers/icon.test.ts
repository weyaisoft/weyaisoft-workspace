// SPDX-License-Identifier: MIT
// Review 14 section 15.1, core's half: a provider's icon. validateConfig accepts { light, dark? } of PNG or SVG data
// URIs of at most 8192 characters and refuses anything else (a web address, a longer URI, another type) naming the
// provider and the fault; github() and google() carry their official marks and oidc(), oauth2() and evoHub() none;
// publicConfig passes the icon on; the hub's sign-in page draws it as an <img> source only, under its own policy, and
// the letter tile for a provider without one.

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";
import { AuthError } from "../../src/errors/index.js";
import { chooserPage, hubPagePolicy } from "../../src/hub/page.js";
import { apple, evoHub, github, google, oauth2, oidc, type Provider } from "../../src/providers/index.js";
import { APPLE_ICON, GITHUB_ICON, GOOGLE_ICON } from "../../src/providers/logos.js";
import { publicConfig } from "../../src/public-config/index.js";

const failed = { ok: false as const, error: new AuthError("oauth_failed") };
const SVG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>')}`;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** An app's own provider, with whatever members are given on top. */
function acme(over: Record<string, unknown> = {}): Record<string, unknown> {
  const provider: Provider = {
    id: "acme",
    kind: "oauth2",
    label: "Acme",
    authorizationUrl: () => "https://id.acme.test/authorize",
    exchangeCode: async () => failed,
    fetchProfile: async () => failed,
  };
  return { ...provider, ...over };
}

const config = (providers: unknown[]) => validateConfig({ publicUrl: "https://app.example.com/auth", providers });

function issuesOf(providers: unknown[]): readonly { setting: string; problem: string }[] {
  try {
    config(providers);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).issues;
  }
  throw new Error("expected validateConfig to refuse");
}

const TYPE_RULE = "must be a data:image/svg+xml or data:image/png URI";

describe("validateConfig and a provider's icon", () => {
  it("accepts a data-URI icon, light alone or with dark, and keeps a frozen copy", () => {
    const light = { light: SVG };
    const checked = config([acme({ icon: light }), acme({ id: "beta", icon: { light: SVG, dark: PNG } })]);
    expect(checked.providers[0]?.icon).toEqual({ light: SVG });
    expect(checked.providers[0]?.icon).not.toBe(light);
    expect(Object.isFrozen(checked.providers[0]?.icon)).toBe(true);
    expect(checked.providers[1]?.icon).toEqual({ light: SVG, dark: PNG });
  });

  it("takes an icon of exactly 8192 characters and treats icon: undefined as none", () => {
    const longest = `data:image/png;base64,${"A".repeat(8192 - "data:image/png;base64,".length)}`;
    expect(config([acme({ icon: { light: longest } })]).providers[0]?.icon?.light).toBe(longest);
    expect(config([{ ...github(), icon: undefined }]).providers[0]).not.toHaveProperty("icon");
  });

  it.each([
    ["an https address", "https://cdn.example.com/acme.svg", `${TYPE_RULE}, not a web address: the image travels inside the page, which loads none`],
    ["an http address", "http://cdn.example.com/acme.png", `${TYPE_RULE}, not a web address: the image travels inside the page, which loads none`],
    ["a GIF data URI", "data:image/gif;base64,R0lGODlhAQABAAAAACw=", TYPE_RULE],
    ["an HTML data URI", "data:text/html,%3Cscript%3Ealert(1)%3C%2Fscript%3E", TYPE_RULE],
    ["a javascript: URL", "javascript:alert(1)", TYPE_RULE],
    ["a URI with a space", "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", "must be a data URI with its data after a comma and no space, control or non-ASCII character (percent-encode it, or use base64)"],
    ["a URI with no data", "data:image/png;base64", "must be a data URI with its data after a comma and no space, control or non-ASCII character (percent-encode it, or use base64)"],
    ["a number", 7, TYPE_RULE],
  ])("refuses %s as light, naming the provider and never quoting the value", (_, light, problem) => {
    const issues = issuesOf([acme({ icon: { light } })]);
    expect(issues).toEqual([{ setting: "providers[0].icon.light", problem: `${problem} (provider acme)` }]);
    if (typeof light === "string") expect(JSON.stringify(issues)).not.toContain(light);
  });

  it("refuses an icon over 8 KB, the whole URI counted", () => {
    const over = `data:image/png;base64,${"A".repeat(8193 - "data:image/png;base64,".length)}`;
    expect(issuesOf([acme({ icon: { light: SVG, dark: over } })])).toEqual([
      { setting: "providers[0].icon.dark", problem: "is over 8 KB: at most 8192 characters, the whole URI counted (provider acme)" },
    ]);
  });

  it("keeps shape mark, square or full and refuses any fourth value", () => {
    const checked = config([
      acme({ icon: { light: SVG, shape: "square" } }),
      acme({ id: "beta", icon: { light: SVG, dark: PNG, shape: "mark" } }),
      acme({ id: "gamma", icon: { light: PNG, shape: "full" } }),
    ]);
    expect(checked.providers.map((provider) => provider.icon)).toEqual([
      { light: SVG, shape: "square" },
      { light: SVG, dark: PNG, shape: "mark" },
      { light: PNG, shape: "full" },
    ]);
    for (const shape of ["tile", "round", "Full", "", 1, null]) {
      expect(issuesOf([acme({ icon: { light: SVG, shape } })])).toEqual([
        { setting: "providers[0].icon.shape", problem: 'must be "mark", "square" or "full" (provider acme)' },
      ]);
    }
  });

  const SHAPE = { setting: "providers[0].icon", problem: "must be an object with light and, optionally, dark and shape (provider acme)" };
  it.each([
    ["a bare string", SVG, SHAPE],
    ["null", null, SHAPE],
    ["a list", [SVG], SHAPE],
    ["an object with another member", { light: SVG, src: SVG }, SHAPE],
    ["a getter", Object.defineProperty({}, "light", { get: () => SVG, enumerable: true }), SHAPE],
    ["an object without light", { dark: SVG }, { setting: "providers[0].icon.light", problem: `${TYPE_RULE} (provider acme)` }],
  ])("refuses %s as the icon", (_, icon, expected) => {
    expect(issuesOf([acme({ icon })])).toEqual([expected]);
  });
});

describe("which providers carry an icon", () => {
  it("github() and google() carry their official marks, which pass the rule", () => {
    expect(github().icon).toBe(GITHUB_ICON);
    expect(google().icon).toBe(GOOGLE_ICON);
    const checked = config([github(), google()]);
    expect(checked.providers.map((provider) => provider.icon)).toEqual([GITHUB_ICON, GOOGLE_ICON]);
    expect(GITHUB_ICON.light.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(GOOGLE_ICON.light.startsWith("data:image/png;base64,")).toBe(true);
    expect(google().icon?.shape).toBe("full");
  });

  it("oidc(), oauth2() and evoHub() carry none, so they keep the letter tile unless the app adds one", () => {
    const endpoints = { authorizationEndpoint: "https://id.acme.test/a", tokenEndpoint: "https://id.acme.test/t" };
    const plain = [
      oidc({ id: "acme", label: "Acme", issuer: "https://id.acme.test", ...endpoints, jwksUri: "https://id.acme.test/j" }),
      oauth2({ id: "corp", label: "Corp", ...endpoints, userinfoEndpoint: "https://id.acme.test/u", profile: { providerUserId: "id" } }),
      evoHub({ url: "https://auth.example.com/auth" }),
    ];
    for (const provider of plain) expect(provider).not.toHaveProperty("icon");
    const added = config([{ ...plain[0], icon: { light: SVG } }]);
    expect(added.providers[0]?.icon).toEqual({ light: SVG });
  });
});

describe("publicConfig and the hub page carry the icon", () => {
  it("puts each provider's icon in its entry, and none for a provider without one", () => {
    const browser = publicConfig(config([github(), acme(), apple({ teamId: "TEAMID1234", keyId: "KEYID56789" })]));
    expect(browser.providers).toEqual([
      { id: "github", label: "GitHub", icon: GITHUB_ICON },
      { id: "acme", label: "Acme" },
      { id: "apple", label: "Apple", icon: APPLE_ICON },
    ]);
    expect(browser.providers[2]?.icon?.shape).toBe("square");
  });

  it("draws an icon as <img> sources inside the page's policy, and the letter tile otherwise", async () => {
    const quoted = `data:image/svg+xml,${encodeURIComponent("<svg/>")}%22onerror=%22x`; // a URI holding characters HTML must escape
    const html = await chooserPage({
      publicUrl: "https://auth.example.com/auth",
      clientId: "https://notes.example.com",
      providers: [
        { label: "GitHub", href: "/auth/github/start", icon: GITHUB_ICON },
        { label: "Acme", href: "/auth/acme/start" },
        { label: "Light only", href: "/auth/light/start", icon: { light: `data:image/svg+xml,"${quoted}` } },
        { label: "Google", href: "/auth/google/start", icon: GOOGLE_ICON },
        { label: "Apple", href: "/auth/apple/start", icon: APPLE_ICON },
        { label: "Own mark", href: "/auth/apple/start", icon: { light: APPLE_ICON.light, shape: "mark" } },
        { label: "Own square", href: "/auth/tile/start", icon: { light: SVG, shape: "square" } },
        { label: "Own full", href: "/auth/full/start", icon: { light: SVG, shape: "full" } },
        { label: "Own PNG", href: "/auth/png/start", icon: { light: PNG } },
      ],
      cancelHref: "https://notes.example.com/auth/evo/callback?error=access_denied",
    });
    const { document } = new JSDOM(html).window;
    const tiles = [...document.querySelectorAll(".pbtn .ptile")];
    // Equal weight (review 14 section 15.5), drawn from the shape alone (review 15 section 5): GitHub's mark on a plain
    // tile; Google's full square, edge to edge; an app's own "full" SVG the same; an app's PNG with no shape is a mark.
    expect(tiles[0]?.className).toBe("ptile plogo pmark");
    expect(tiles[3]?.className).toBe("ptile plogo");
    expect(tiles[7]?.className).toBe("ptile plogo");
    expect(tiles[8]?.className).toBe("ptile plogo pmark");
    // The icon's shape alone draws a square (review 15 section 5): Apple's, and another provider's square; Apple's own
    // artwork given as a mark is a mark.
    expect(tiles[4]?.className).toBe("ptile plogo psquare");
    expect(tiles[4]?.querySelector("img")?.getAttribute("src")).toBe(APPLE_ICON.light);
    expect(tiles[5]?.className).toBe("ptile plogo pmark");
    expect(tiles[6]?.className).toBe("ptile plogo psquare");
    expect([...(tiles[0]?.querySelectorAll("img") ?? [])].map((img) => [img.className, img.getAttribute("src"), img.getAttribute("alt")])).toEqual([
      ["plight", GITHUB_ICON.light, ""],
      ["pdark", GITHUB_ICON.dark, ""],
    ]);
    expect(tiles[1]?.className).toBe("ptile t2");
    expect(tiles[1]?.textContent).toBe("A");
    const lone = tiles[2]?.querySelectorAll("img") ?? [];
    expect(lone).toHaveLength(1);
    expect(lone[0]?.getAttribute("src")).toBe(`data:image/svg+xml,"${quoted}`);
    expect(lone[0]?.getAttributeNames().sort()).toEqual(["alt", "class", "src"]);
    expect(document.querySelectorAll("svg image, [style], script")).toHaveLength(0);
    expect(await hubPagePolicy()).toContain("img-src data:;");
  });
});
