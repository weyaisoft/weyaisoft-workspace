// SPDX-License-Identifier: MIT
// discord() (review 15 section 3, REQ-0174): sign-in with Discord, an oauth2() provider with Discord's settings written
// out. Nothing is discovered when it is made or when it runs. Every setting below was read from Discord's own
// documentation (read 15 November 2026):
//   authorize   https://discord.com/oauth2/authorize                    docs.discord.com/developers/topics/oauth2
//   token       https://discord.com/api/oauth2/token                    same page; HTTP Basic or client_id and client_secret
//                                                                      in the form body are both documented, Basic is used
//   user        https://discord.com/api/v10/users/@me                   docs.discord.com/developers/reference (API versioning:
//                                                                      v10 is available; an unversioned call goes to a default
//                                                                      the page does not name, so the version is written)
//   scopes      identify email                                          the OAuth2 page: identify allows /users/@me without
//                                                                      email, email makes it return one
//   profile     id, username, global_name (nullable), avatar (nullable hash), email (nullable) and verified (boolean)
//                                                                      docs.discord.com/developers/resources/user, the User object
//   avatar      https://cdn.discordapp.com/avatars/{id}/{avatar}.png    docs.discord.com/developers/reference, Image Formatting:
//                                                                      the CDN base, the avatars/user_id/user_avatar path and
//                                                                      .png as an allowed extension; an animated avatar's hash
//                                                                      starts a_ and its .png is the still image
// The account is found by id, Discord's snowflake, alone. The email is display data, and verified, which counts only when
// it is the boolean true, says whether Discord verified it. Credentials are EVO_AUTH_DISCORD_CLIENT_ID and
// EVO_AUTH_DISCORD_CLIENT_SECRET. Discord's pages do not say whether the authorize endpoint takes a PKCE S256 challenge
// (its pages for game SDKs require PKCE of mobile apps, confidential ones too); oauth2() always sends one. Its button
// carries Discord's mark (DISCORD_ICON in logos.ts).

import { DISCORD_ICON } from "./logos.js";
import { type OAuth2PresetEndpoints, noPresetOptions, oauth2Preset } from "./oauth2.js";
import type { OAuth2Provider } from "./types.js";

/** Discord's endpoints, as its documentation gives them. */
export const DISCORD_ENDPOINTS: OAuth2PresetEndpoints = Object.freeze({
  authorizationEndpoint: "https://discord.com/oauth2/authorize",
  tokenEndpoint: "https://discord.com/api/oauth2/token",
  userinfoEndpoint: "https://discord.com/api/v10/users/@me",
});

/**
 * Builds the Discord provider against the given endpoints. discord() passes Discord's own; the provider tests pass a
 * fake's. Not exported from the provider module's index or the package.
 */
export function discordAt(endpoints: OAuth2PresetEndpoints): OAuth2Provider {
  return oauth2Preset(
    {
      id: "discord",
      label: "Discord",
      ...endpoints,
      scopes: ["identify", "email"],
      profile: {
        providerUserId: "id",
        login: "username",
        name: "global_name",
        avatarUrl: { template: "https://cdn.discordapp.com/avatars/{id}/{avatar}.png" },
        email: "email",
        emailVerified: "verified",
      },
    },
    { userinfoQuery: [], icon: DISCORD_ICON },
  );
}

/** The provider for Discord. Its endpoints are fixed, so a config cannot point it elsewhere; it takes no option. */
export function discord(options?: Record<string, never>): OAuth2Provider {
  noPresetOptions("discord", options);
  return discordAt(DISCORD_ENDPOINTS);
}
