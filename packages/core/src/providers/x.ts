// SPDX-License-Identifier: MIT
// x() (review 15 section 3, REQ-0174): sign-in with X, an oauth2() provider with X's settings written out. Nothing is
// discovered when it is made or when it runs. Every setting below was read from X's own documentation (read 15 November
// 2026):
//   authorize   https://x.com/i/oauth2/authorize                 docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code:
//                                                                response_type=code, client_id, redirect_uri, scope, state,
//                                                                code_challenge and code_challenge_method (S256 or plain)
//   token       https://api.x.com/2/oauth2/token                 docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token:
//                                                                a confidential client uses a Basic Authorization header, the
//                                                                body holds code, grant_type, redirect_uri and code_verifier
//   user        https://api.x.com/2/users/me?user.fields=profile_image_url
//                                                                docs.x.com/x-api/users/get-my-user: data.id, data.name,
//                                                                data.username and data.profile_image_url; the page does not say
//                                                                which fields come back by default, so the ones used are named
//   scopes      users.read tweet.read                            same pages: users.read is the scope /2/users/me asks for with
//                                                                tweet.read; offline.access (a refresh token) is not asked
// Email: the user fields list confirmed_email, and this preset does not ask for it. No email is requested or mapped.
// Where the documentation is silent: whether the code exchange accepts S256 (its examples use plain; oauth2() sends S256),
// and the token answer's token_type (no page shows a response).
// ID (ruled, review 15 section 5). A provider id is a lower-case letter followed by 1 to 31 lower-case letters or digits,
// so "x" is refused, and the shortest id is two characters. The exported function stays x() and the button reads X, but
// this preset's id is "twitter", the name X's API has answered to since before its rename: its callback is
// {publicUrl}/twitter/callback and its credentials are EVO_AUTH_TWITTER_CLIENT_ID and EVO_AUTH_TWITTER_CLIENT_SECRET. The
// id is permanent once account rows store it, and the id rule is not widened for one preset.
// The account is found by data.id alone. It carries X's own logo in both colourways: the black PNG resampled to 64 px for a
// light page, and the white SVG unmodified for a dark one (X_ICON in logos.ts).

import { X_ICON } from "./logos.js";
import { type OAuth2PresetEndpoints, noPresetOptions, oauth2Preset } from "./oauth2.js";
import type { OAuth2Provider } from "./types.js";

/** X's endpoints, as its documentation gives them. */
export const X_ENDPOINTS: OAuth2PresetEndpoints = Object.freeze({
  authorizationEndpoint: "https://x.com/i/oauth2/authorize",
  tokenEndpoint: "https://api.x.com/2/oauth2/token",
  userinfoEndpoint: "https://api.x.com/2/users/me",
});

/**
 * Builds the X provider against the given endpoints. x() passes X's own; the provider tests pass a fake's. Not exported
 * from the provider module's index or the package.
 */
export function xAt(endpoints: OAuth2PresetEndpoints): OAuth2Provider {
  return oauth2Preset(
    {
      id: "twitter",
      label: "X",
      ...endpoints,
      scopes: ["users.read", "tweet.read"],
      profile: { providerUserId: "data.id", login: "data.username", name: "data.name", avatarUrl: "data.profile_image_url" },
    },
    { userinfoQuery: [["user.fields", "profile_image_url"]], icon: X_ICON },
  );
}

/** The provider for X. Its endpoints are fixed, so a config cannot point it elsewhere; it takes no option. */
export function x(options?: Record<string, never>): OAuth2Provider {
  noPresetOptions("x", options);
  return xAt(X_ENDPOINTS);
}
