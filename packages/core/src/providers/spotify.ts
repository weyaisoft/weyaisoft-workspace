// SPDX-License-Identifier: MIT
// spotify() (review 15 section 3, REQ-0174): sign-in with Spotify, an oauth2() provider with Spotify's settings written
// out. Nothing is discovered when it is made or when it runs. Every setting below was read from Spotify's own
// documentation (read 15 November 2026):
//   authorize   https://accounts.spotify.com/authorize           developer.spotify.com/documentation/web-api/tutorials/code-flow
//   token       https://accounts.spotify.com/api/token           same page: Authorization: Basic base64(client_id:client_secret),
//                                                                grant_type, code and redirect_uri in the form body
//   user        https://api.spotify.com/v1/me                    developer.spotify.com/documentation/web-api/reference/get-current-users-profile
//   scopes      user-read-email                                  same page: user-read-email returns the address; the page marks
//                                                                email deprecated and says it is unverified, "there is no proof
//                                                                that it actually belongs to the user"
//   profile     id, display_name (null when not available), email
// Where the documentation differs from the ruling or is silent:
//   - ACCOUNT ID. The profile page says of id: "Do not use this field for account linking: use account_id instead, which is
//     immutable", and describes account_id as "a public, immutable, pseudoanonymous identifier for the user's account".
//     Review 15 says the account is found by the provider's user id, so this preset maps id. Mapping account_id is a change of
//     the one line below; it is the spec author's to rule.
//   - PKCE. The code-flow page (Basic header, no PKCE parameters) and the PKCE page (client_id and code_verifier in the body,
//     no secret) are separate flows. oauth2() sends a PKCE S256 challenge and a client secret together, which neither page
//     documents.
//   - AVATAR. The profile's images is a list, and a claim path cannot name a list member, so no avatar is mapped.
// The account is found by id alone. The email is display data and is stored as not verified. Credentials are
// EVO_AUTH_SPOTIFY_CLIENT_ID and EVO_AUTH_SPOTIFY_CLIENT_SECRET. Spotify's design page has no rule for a sign-in button and
// forbids pairing its logo with other brands, so the button shows the letter tile: see logos.ts.

import { type OAuth2PresetEndpoints, noPresetOptions, oauth2Preset } from "./oauth2.js";
import type { OAuth2Provider } from "./types.js";

/** Spotify's endpoints, as its documentation gives them. */
export const SPOTIFY_ENDPOINTS: OAuth2PresetEndpoints = Object.freeze({
  authorizationEndpoint: "https://accounts.spotify.com/authorize",
  tokenEndpoint: "https://accounts.spotify.com/api/token",
  userinfoEndpoint: "https://api.spotify.com/v1/me",
});

/**
 * Builds the Spotify provider against the given endpoints. spotify() passes Spotify's own; the provider tests pass a
 * fake's. Not exported from the provider module's index or the package.
 */
export function spotifyAt(endpoints: OAuth2PresetEndpoints): OAuth2Provider {
  return oauth2Preset(
    {
      id: "spotify",
      label: "Spotify",
      ...endpoints,
      scopes: ["user-read-email"],
      profile: { providerUserId: "id", name: "display_name", email: "email" },
    },
    { userinfoQuery: [], icon: null },
  );
}

/** The provider for Spotify. Its endpoints are fixed, so a config cannot point it elsewhere; it takes no option. */
export function spotify(options?: Record<string, never>): OAuth2Provider {
  noPresetOptions("spotify", options);
  return spotifyAt(SPOTIFY_ENDPOINTS);
}
