// Review 15 section 3: evo-auth check's discovery comparison for an oidc() provider with tokenAuth "post". A document
// whose token_endpoint_auth_methods_supported names client_secret_post passes; one that names only client_secret_basic
// is a problem, since an absent or basic-only list means the service takes no secret in the body.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compareDiscovery } from "../../src/cli/check.js";
import { type OidcSettings, oidc, oidcSettingsOf } from "../../src/providers/oidc.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";

let postOnly: FakeOidc;
let basicOnly: FakeOidc;
let postUrls: FakeOidcUrls;
let basicUrls: FakeOidcUrls;
beforeAll(async () => {
  postOnly = createFakeOidc({ clientAuthMethod: "post" });
  basicOnly = createFakeOidc();
  postUrls = await postOnly.start();
  basicUrls = await basicOnly.start();
});
afterAll(async () => {
  await postOnly.stop();
  await basicOnly.stop();
});

const settingsFor = (urls: FakeOidcUrls): OidcSettings =>
  oidcSettingsOf(
    oidc({ id: "acme", label: "Acme", issuer: urls.issuer, authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri, tokenAuth: "post" }),
  ) as OidcSettings;

describe("evo-auth check with tokenAuth post", () => {
  it("passes a document that lists client_secret_post", async () => {
    expect(await compareDiscovery("acme", settingsFor(postUrls))).toEqual([]);
  });

  it("reports a document that lists only client_secret_basic", async () => {
    const problems = await compareDiscovery("acme", settingsFor(basicUrls));
    expect(problems.map((each) => each.problem)).toEqual([
      "token_endpoint_auth_methods_supported does not list client_secret_post, the method this provider uses, so sign-in through it cannot work",
    ]);
  });
});
