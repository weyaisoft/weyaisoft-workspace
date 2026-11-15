// SPDX-License-Identifier: MIT
// Review 14 section 15.1, React's half: a provider's tile shows its icon when its public config entry has one and its
// letter otherwise. The config here is core's own publicConfig over github(), google(), a custom oidc() provider and an
// app's provider given a data-URI icon, so the built-in two show their marks, the oidc() provider its letter, and the
// app's provider its own picture, each only as an <img> source with an empty alt. The config check refuses an icon
// that is not a PNG or SVG data URI.

import { apple, github, google, oidc, publicConfig, validateConfig } from "@evo-auth/core";
import { describe, expect, it } from "vitest";

import { SignIn } from "../../src/components/index.js";
import { checkPublicConfig } from "../../src/provider/config.js";
import type { PublicConfig } from "../../src/provider/types.js";
import { CONFIG, installComponents, makeContext, mount } from "./setup.js";

installComponents();

const ACME_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>')}`;

const APPLE_OPTIONS = { teamId: "TEAMID1234", keyId: "KEYID56789" };

/** A custom oidc() provider at its own made-up issuer. */
const custom = (id: string, label: string) =>
  oidc({
    id,
    label,
    issuer: `https://id.${id}.test`,
    authorizationEndpoint: `https://id.${id}.test/authorize`,
    tokenEndpoint: `https://id.${id}.test/token`,
    jwksUri: `https://id.${id}.test/jwks`,
  });

function browserConfig(): PublicConfig {
  const acme = custom("acme", "Acme");
  // An app adds its own icon to a provider by giving it the member.
  const corp = { ...custom("corp", "Corp"), icon: { light: ACME_ICON } };
  const core = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github(), google(), acme, corp, apple(APPLE_OPTIONS)] }));
  return { ...CONFIG, providers: checkPublicConfig(core).providers };
}

describe("ProviderTile", () => {
  it("shows the built-in marks, a custom oidc() provider's letter and an app's own icon on the sign-in card", async () => {
    const config = browserConfig();
    const tab = await mount(SignIn, makeContext({ isSignedIn: false, publicConfig: config }).value);
    const buttons = [...tab.container.querySelectorAll("button.evo-provider-button")];
    expect(buttons.map((button) => button.textContent)).toEqual(["Sign in with GitHub", "Sign in with Google", "Sign in with Acme", "Sign in with Corp", "Sign in with Apple"]);
    const tiles = buttons.map((button) => button.querySelector("[data-evo-tile]") as HTMLElement);
    const images = (tile: HTMLElement) => [...tile.querySelectorAll("img")].map((img) => [img.getAttribute("src"), img.getAttribute("alt"), img.dataset["evoTileImage"]]);

    const [githubIcon, googleIcon] = [github().icon, google().icon];
    // Equal weight (review 14 section 15.5), drawn from the icon's shape (review 15 section 5): GitHub's is a mark drawn at
    // a letter's size, Google's has shape "full", the whole tile, and Apple's has shape "square", masked and outlined.
    expect(tiles.map((tile) => tile?.dataset["evoTile"])).toEqual(["mark", "full", "3", "mark", "square"]);
    expect(images(tiles[0] as HTMLElement)).toEqual([[githubIcon?.light, "", "light"], [githubIcon?.dark, "", "dark"]]);
    expect(images(tiles[1] as HTMLElement)).toEqual([[googleIcon?.light, "", "light"], [googleIcon?.dark, "", "dark"]]);
    expect(tiles[2]?.dataset["evoTile"]).toBe("3");
    expect(tiles[2]?.dataset["evoGlyph"]).toBe("A");
    expect(tiles[2]?.querySelector("img")).toBeNull();
    expect(images(tiles[3] as HTMLElement)).toEqual([[ACME_ICON, "", "any"]]);
    expect(images(tiles[4] as HTMLElement)).toEqual([[apple(APPLE_OPTIONS).icon?.light, "", "any"]]);
    for (const tile of tiles) expect(tile.getAttribute("aria-hidden")).toBe("true");
    // The picture is only an image source: nothing of it becomes markup, a style or a CSS address.
    expect(tab.container.querySelectorAll("svg image, svg use, [style*='url(']")).toHaveLength(0);
  });

  it("draws from the icon's shape alone, never the provider id or the image format", async () => {
    // An own provider named apple with a mark is a mark; another id's square a square; an app's own "full" picture is
    // drawn edge to edge; a PNG with no shape is a mark like any other icon.
    const ownApple = { ...custom("apple", "Apple"), icon: { light: ACME_ICON, shape: "mark" as const } };
    const square = { ...custom("tile", "Tile"), icon: { light: ACME_ICON, shape: "square" as const } };
    const full = { ...custom("full", "Full"), icon: { light: ACME_ICON, shape: "full" as const } };
    const png = { ...custom("png", "Png"), icon: { light: google().icon?.light as string } };
    const core = publicConfig(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [ownApple, square, full, png] }));
    const tab = await mount(SignIn, makeContext({ isSignedIn: false, publicConfig: { ...CONFIG, providers: checkPublicConfig(core).providers } }).value);
    const tiles = [...tab.container.querySelectorAll("button.evo-provider-button [data-evo-tile]")] as HTMLElement[];
    expect(tiles.map((tile) => tile.dataset["evoTile"])).toEqual(["mark", "square", "full", "mark"]);
  });

  it("keeps the letter tile for every provider when the config carries no icon, as from an older server", async () => {
    const tab = await mount(SignIn, makeContext({ isSignedIn: false }).value);
    const tile = tab.container.querySelector("button.evo-provider-button [data-evo-tile]") as HTMLElement;
    expect(tile.dataset["evoTile"]).toBe("1");
    expect(tile.dataset["evoGlyph"]).toBe("G");
    expect(tile.querySelector("img")).toBeNull();
  });
});

describe("the config check and a provider's icon", () => {
  const withIcon = (icon: unknown) => ({ ...CONFIG, providers: [{ id: "acme", label: "Acme", icon }] });

  it("keeps a PNG or SVG data-URI icon, light alone or with dark", () => {
    expect(checkPublicConfig(withIcon({ light: ACME_ICON })).providers[0]?.icon).toEqual({ light: ACME_ICON });
    expect(checkPublicConfig(withIcon({ light: ACME_ICON, dark: "data:image/png;base64,iVBORw0KGgo=", extra: 1 })).providers[0]?.icon).toEqual({
      light: ACME_ICON,
      dark: "data:image/png;base64,iVBORw0KGgo=",
    });
  });

  it("keeps shape when it is mark, square or full, drops any other value, and ignores unknown members", () => {
    expect(checkPublicConfig(withIcon({ light: ACME_ICON, shape: "square", border: "thin" })).providers[0]?.icon).toEqual({ light: ACME_ICON, shape: "square" });
    expect(checkPublicConfig(withIcon({ light: ACME_ICON, shape: "full" })).providers[0]?.icon).toEqual({ light: ACME_ICON, shape: "full" });
    expect(checkPublicConfig(withIcon({ light: ACME_ICON, shape: "mark" })).providers[0]?.icon).toEqual({ light: ACME_ICON, shape: "mark" });
    expect(checkPublicConfig(withIcon({ light: ACME_ICON, shape: "round" })).providers[0]?.icon).toEqual({ light: ACME_ICON });
  });

  it.each([
    ["an https address", { light: "https://cdn.example.com/acme.svg" }],
    ["an HTML data URI", { light: "data:text/html,%3Cscript%3E" }],
    ["a URI over 8192 characters", { light: `data:image/png;base64,${"A".repeat(8192)}` }],
    ["a bad dark", { light: ACME_ICON, dark: "javascript:alert(1)" }],
    ["a bare string", ACME_ICON],
  ])("refuses %s by name, never by value", (_, icon) => {
    expect(() => checkPublicConfig(withIcon(icon))).toThrow(
      new TypeError("AuthProvider: publicConfig.providers[0].icon must be { light, dark? }, each a data:image/svg+xml or data:image/png URI of at most 8192 characters"),
    );
  });
});
