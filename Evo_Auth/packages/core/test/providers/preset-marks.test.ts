// TST-0174, the part core can check, for the named presets that carry a mark (REQ-0175, ARC-0109): each mark is
// a data:image/svg+xml or data:image/png URI of at most 8 KB that validateConfig accepts and publicConfig passes on,
// and its bytes are those of the official file downloaded from the brand's page, pinned by SHA-256; each preset without
// a mark has no icon, so its tile is the letter; TRADEMARKS.md names the owner of every brand, and logos.ts records the
// source and the rule for every preset, with or without a mark. How the tiles look side by side is checked from a
// render, outside this suite.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { sha256 } from "../../src/crypto/digest.js";
import { publicConfig } from "../../src/public-config/index.js";
import { apple } from "../../src/providers/apple.js";
import { discord } from "../../src/providers/discord.js";
import { facebook } from "../../src/providers/facebook.js";
import { gitlab } from "../../src/providers/gitlab.js";
import { linkedin } from "../../src/providers/linkedin.js";
import { APPLE_ICON, DISCORD_ICON, GITLAB_ICON, MICROSOFT_ICON, SLACK_ICON, SPOTIFY_ICON, TWITCH_ICON } from "../../src/providers/logos.js";
import { microsoft } from "../../src/providers/microsoft.js";
import { slack } from "../../src/providers/slack.js";
import { spotify } from "../../src/providers/spotify.js";
import { twitch } from "../../src/providers/twitch.js";
import { x } from "../../src/providers/x.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..", "..");

/**
 * The SHA-256 (base64url) of each official file as downloaded on 2026-11-14, with its type: Microsoft's
 * ms-symbollockup_mssymbol_19.svg, Apple's Logo - SIWA - Logo-only - Black.svg (the black logo on its white square, 1,817
 * bytes, the one file for both themes: review 15 section 5), and Twitch's glitch_flat_purple.svg; and, downloaded on
 * 2026-11-15, GitLab's gitlab-logo-500-rgb.svg (2,116 bytes), Slack's SLA-Slack-icon-RGB.svg (1,827), Discord's
 * Discord-Symbol-Blurple.svg (1,242) and Spotify's Primary_Logo_Green_RGB.svg (1,255).
 */
const OFFICIAL = [
  ["microsoft light", MICROSOFT_ICON.light, "image/svg+xml", "929f48f88c8ca7f3f5d294be47ec4caf51acc28ac25340c19a903125d7ecd84a"],
  ["apple light", APPLE_ICON.light, "image/svg+xml", "7ee1bc1706bc228f37a937de914e2ebe1605aebba3c35f11c3963087573fc11f"],
  ["twitch light", TWITCH_ICON.light, "image/svg+xml", "7d18ac0c4b836855f913d51e88e97cb3cf2e0deabe8b21ef5c744a5dbe40e078"],
  ["gitlab light", GITLAB_ICON.light, "image/svg+xml", "d8522f9bb83b35bcf0ab6e7fc25a312c26120028af308bec1dd9d20e15c1a615"],
  ["slack light", SLACK_ICON.light, "image/svg+xml", "08f20f65a7d900c40358ca441caa7b834d82083356aa40d1f17d0844e8b3f73f"],
  ["discord light", DISCORD_ICON.light, "image/svg+xml", "d06eaa51e78a9984ebbd3fbc82f0245ac2ecb5bf0150f537204397c1da5c7bd8"],
  ["spotify light", SPOTIFY_ICON.light, "image/svg+xml", "ead72f82725038389cca09f439fdb7807640e122500c934f2500c7036bf40dbb"],
] as const;

const hex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

describe("the marks of the named presets", () => {
  it("are base64 data URIs of at most 8 KB whose bytes are the official files", async () => {
    for (const [name, uri, type, digest] of OFFICIAL) {
      const prefix = `data:${type};base64,`;
      expect([name, uri?.startsWith(prefix)]).toEqual([name, true]);
      expect([name, (uri as string).length <= 8192]).toEqual([name, true]);
      const bytes = Uint8Array.from(atob((uri as string).slice(prefix.length)), (char) => char.charCodeAt(0));
      expect([name, hex(await sha256(bytes))]).toEqual([name, digest]);
    }
    expect(MICROSOFT_ICON.dark).toBeUndefined();
    expect(APPLE_ICON.dark).toBeUndefined();
    expect(TWITCH_ICON.dark).toBeUndefined();
    for (const icon of [GITLAB_ICON, SLACK_ICON, DISCORD_ICON, SPOTIFY_ICON]) expect(icon.dark).toBeUndefined();
    expect([GITLAB_ICON.shape, SLACK_ICON.shape, DISCORD_ICON.shape, SPOTIFY_ICON.shape]).toEqual(["square", undefined, undefined, undefined]);
  });

  it("are carried by their presets, accepted by validateConfig and passed on by publicConfig; linkedin(), facebook() and x() show the letter", () => {
    const providers = [microsoft(), apple({ teamId: "TEAMID1234", keyId: "KEYID56789" }), gitlab(), slack(), twitch(), linkedin(), discord(), facebook(), x(), spotify()];
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers });
    expect(config.providers.map((provider) => [provider.id, provider.icon])).toEqual([
      ["microsoft", MICROSOFT_ICON],
      ["apple", APPLE_ICON],
      ["gitlab", GITLAB_ICON],
      ["slack", SLACK_ICON],
      ["twitch", TWITCH_ICON],
      ["linkedin", undefined],
      ["discord", DISCORD_ICON],
      ["facebook", undefined],
      ["twitter", undefined],
      ["spotify", SPOTIFY_ICON],
    ]);
    const shown = publicConfig(config).providers.map((provider) => [provider.label, provider.icon]);
    expect(shown).toEqual([
      ["Microsoft", MICROSOFT_ICON],
      ["Apple", APPLE_ICON],
      ["GitLab", GITLAB_ICON],
      ["Slack", SLACK_ICON],
      ["Twitch", TWITCH_ICON],
      ["LinkedIn", undefined],
      ["Discord", DISCORD_ICON],
      ["Facebook", undefined],
      ["X", undefined],
      ["Spotify", SPOTIFY_ICON],
    ]);
  });

  it("are recorded with their source and rule in logos.ts, and every brand's owner is named in TRADEMARKS.md", () => {
    const logos = readFileSync(join(here, "..", "..", "src", "providers", "logos.ts"), "utf8");
    for (const constant of ["MICROSOFT_ICON", "APPLE_ICON", "TWITCH_ICON", "GITLAB_ICON", "SLACK_ICON", "DISCORD_ICON", "SPOTIFY_ICON"]) {
      const comment = logos.slice(0, logos.indexOf(`export const ${constant}`)).split("/**").at(-1) ?? "";
      expect([constant, comment.includes("Source:"), comment.includes("Rule:")]).toEqual([constant, true, true]);
    }
    for (const preset of ["linkedin", "facebook", "x"]) expect(logos).toContain(`// ${preset}(): no icon, the letter tile.`);
    const trademarks = readFileSync(join(repo, "TRADEMARKS.md"), "utf8");
    for (const owner of ["Microsoft Corporation", "Apple Inc.", "Twitch Interactive, Inc.", "GitLab Inc.", "Slack Technologies, LLC", "LinkedIn Corporation", "Discord Inc.", "Spotify AB", "Meta Platforms, Inc.", "X Corp."]) {
      expect(trademarks).toContain(owner);
    }
  });
});
