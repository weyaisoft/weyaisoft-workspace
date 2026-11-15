// SPDX-License-Identifier: MIT
// facebook() (review 15 section 3, REQ-0174): sign-in with Facebook, an oauth2() provider with Facebook's settings
// written out. Facebook's OpenID Connect is for its iOS Limited Login only, so this is plain OAuth 2. Nothing is
// discovered when it is made or when it runs. Every setting below was read from Meta's own documentation (read 15
// November 2026):
//   authorize   https://www.facebook.com/v27.0/dialog/oauth       developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow
//   token       https://graph.facebook.com/v27.0/oauth/access_token   same page; client_id, redirect_uri, client_secret and code,
//                                                                    answered with access_token, token_type and expires_in
//   user        https://graph.facebook.com/v27.0/me?fields=id,name,email,picture
//                                                                  developers.facebook.com/docs/graph-api/reference/user/ (id is
//                                                                  the app-scoped id; name and picture are public_profile fields;
//                                                                  email is not returned when no valid address is available)
//   scopes      email                                             public_profile is always granted (manual-flow page, "always
//                                                                  required and greyed out"); email is the permission that
//                                                                  returns the address (developers.facebook.com/docs/permissions/)
//   version     v27.0, the latest the versioning page names; an unversioned call uses the version set in the app's dashboard, so
//               the version is written (developers.facebook.com/docs/graph-api/guides/versioning). A version is kept for at least
//               two years, then calls fall back to the next oldest that still works.
//   picture     picture.data.url                                  developers.facebook.com/docs/graph-api/reference/profile-picture-source/
//                                                                  lists url: the URL will expire
// Where the documentation is silent or differs from what this preset does:
//   - The token exchange is documented as a GET with client_secret in the query string. This preset POSTs the form with the
//     secret in the body, as oauth2() always does, so the secret never lands in a URL a proxy or a log can keep. The pages do
//     not say the endpoint accepts a POST.
//   - The pages do not say whether the plain code flow takes a PKCE challenge (the PKCE page is for the OpenID flow, scope
//     openid, and says it is in testing); oauth2() always sends one.
//   - The picture's address expires ("The URL will expire"), so an avatar address kept from sign-in may stop working.
//   - The pages show no sample of the picture field; picture.data.url is read from the picture edge's `data` wrapper and the
//     url field of the profile-picture-source page.
// The account is found by the app-scoped id alone. The email is display data, and Facebook has no verified flag, so it is
// stored as not verified. There is no login: Facebook has no handle. Credentials are EVO_AUTH_FACEBOOK_CLIENT_ID and
// EVO_AUTH_FACEBOOK_CLIENT_SECRET. Meta's logo page gives no rule for a sign-in button and its download is behind an accept
// box, so the button shows the letter tile: see logos.ts.

import { type OAuth2PresetEndpoints, noPresetOptions, oauth2Preset } from "./oauth2.js";
import type { OAuth2Provider } from "./types.js";

/** The Graph API version written into every address. */
const GRAPH_VERSION = "v27.0";

/** Facebook's endpoints, as its documentation gives them. */
export const FACEBOOK_ENDPOINTS: OAuth2PresetEndpoints = Object.freeze({
  authorizationEndpoint: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`,
  tokenEndpoint: `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`,
  userinfoEndpoint: `https://graph.facebook.com/${GRAPH_VERSION}/me`,
});

/** The fields the profile call names. */
const FIELDS = "id,name,email,picture";

/**
 * Builds the Facebook provider against the given endpoints. facebook() passes Facebook's own; the provider tests pass a
 * fake's. Not exported from the provider module's index or the package.
 */
export function facebookAt(endpoints: OAuth2PresetEndpoints): OAuth2Provider {
  return oauth2Preset(
    {
      id: "facebook",
      label: "Facebook",
      ...endpoints,
      scopes: ["email"],
      tokenAuth: "client_secret_post",
      profile: { providerUserId: "id", name: "name", avatarUrl: "picture.data.url", email: "email" },
    },
    { userinfoQuery: [["fields", FIELDS]], icon: null },
  );
}

/** The provider for Facebook. Its endpoints are fixed, so a config cannot point it elsewhere; it takes no option. */
export function facebook(options?: Record<string, never>): OAuth2Provider {
  noPresetOptions("facebook", options);
  return facebookAt(FACEBOOK_ENDPOINTS);
}
