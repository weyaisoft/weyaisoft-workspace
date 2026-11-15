// IMP-0106: evo-auth check for two of the six OpenID Connect presets. microsoft()'s discovery document gives its issuer
// as a template (https://login.microsoftonline.com/{tenantid}/v2.0 for common and organizations, one tenant's id for
// consumers), and check accepts either form against the preset's issuer template while still reporting any other
// issuer; apple() is asked for EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY, and the key's value is among
// the secrets check redacts. A provider without a template is compared exactly, as before. linkedin()'s client_secret_post
// was settled from LinkedIn's own page, so check accepts its discovery document's missing token auth list and says why;
// an app's own oidc() with the same document is still told its list does not name client_secret_post.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { compareDiscovery, matchesIssuerTemplate, secretValues } from "../../src/cli/check.js";
import { apple } from "../../src/providers/apple.js";
import { LINKEDIN_TOKEN_AUTH_PAGE, linkedinAt } from "../../src/providers/linkedin.js";
import { microsoft } from "../../src/providers/microsoft.js";
import { type OidcSettings, oidc, oidcSettingsOf } from "../../src/providers/oidc.js";
import { providerCredentialIssues, providerCredentialNamesOf } from "../../src/secrets/index.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";

const TEMPLATE = "https://login.microsoftonline.com/{tid}/v2.0";

describe("an issuer template against a discovery document's issuer", () => {
  it("accepts the template with the document's own placeholder or one tenant's value, and nothing else", () => {
    expect(matchesIssuerTemplate("https://login.microsoftonline.com/{tenantid}/v2.0", TEMPLATE)).toBe(true);
    expect(matchesIssuerTemplate("https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0", TEMPLATE)).toBe(true);
    for (const listed of [
      "https://login.microsoftonline.com//v2.0",
      "https://login.microsoftonline.com/a/b/v2.0",
      "https://login.microsoftonline.com/a.b/v2.0",
      "https://login.microsoftonline.com/{tenantid}/v1.0",
      "https://login.example.com/{tenantid}/v2.0",
      "https://login.microsoftonline.com/v2.0",
      42,
    ]) {
      expect([listed, matchesIssuerTemplate(listed, TEMPLATE)]).toEqual([listed, false]);
    }
    expect(matchesIssuerTemplate("https://login.microsoftonline.com/{tenantid}/v2.0", null)).toBe(false);
  });

  it("is what microsoft() gives check, for every tenant", () => {
    for (const tenant of ["common", "organizations", "consumers", "72f988bf-86f1-41af-91ab-2d7cd011db47"]) {
      expect(oidcSettingsOf(microsoft({ tenant }))?.issuerTemplate).toBe(TEMPLATE);
    }
  });
});

describe("compareDiscovery with a templated issuer", () => {
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  let settings: OidcSettings;
  beforeAll(async () => {
    fake = createFakeOidc();
    urls = await fake.start();
    // The fake's own address stands in for Microsoft's: the provider's issuer is the fake's, with a template beside it.
    const base = oidcSettingsOf(oidc({ id: "acme", label: "Acme", issuer: urls.issuer, authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri })) as OidcSettings;
    settings = { ...base, issuerTemplate: `${urls.issuer}/{tid}/v2.0` };
  });
  afterAll(async () => {
    await fake.stop();
  });

  it("passes a document whose issuer is the template with its own placeholder or a tenant's id", async () => {
    for (const issuer of [`${urls.issuer}/{tenantid}/v2.0`, `${urls.issuer}/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0`, urls.issuer]) {
      fake.setDiscovery({ issuer });
      expect(await compareDiscovery("microsoft", settings)).toEqual([]);
    }
  });

  it("reports a document whose issuer is neither the configured issuer nor the template", async () => {
    fake.setDiscovery({ issuer: `${urls.issuer}/{tenantid}/v1.0` });
    const problems = await compareDiscovery("microsoft", settings);
    expect(problems.map((each) => each.problem)).toEqual([`issuer differs from the config; the config's issuer is ${urls.issuer}`]);
    fake.setDiscovery({ issuer: `${urls.issuer}/{tenantid}/v2.0` });
    expect(await compareDiscovery("acme", { ...settings, issuerTemplate: undefined })).toHaveLength(1);
  });
});

describe("compareDiscovery with no token_endpoint_auth_methods_supported", () => {
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  beforeAll(async () => {
    fake = createFakeOidc({ clientAuthMethod: "post" });
    urls = await fake.start();
    fake.setDiscovery({ token_endpoint_auth_methods_supported: undefined });
  });
  afterAll(async () => {
    await fake.stop();
  });
  const endpoints = () => ({ authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri, userinfoEndpoint: urls.userinfoEndpoint });

  it("accepts it for linkedin(), whose method LinkedIn's own page settled, and prints a line saying so and why", async () => {
    // The fake's own address stands in for LinkedIn's issuer, as the templated case above does for Microsoft's.
    const settings = { ...(oidcSettingsOf(linkedinAt("linkedin", endpoints())) as OidcSettings), issuer: urls.issuer };
    const notes: string[] = [];
    expect(await compareDiscovery("linkedin", settings, (line) => notes.push(line))).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("lists no token_endpoint_auth_methods_supported");
    expect(notes[0]).toContain(LINKEDIN_TOKEN_AUTH_PAGE);
  });

  it("keeps the strict reading for an app's own oidc() posting its secret: the absent list means Basic only", async () => {
    const settings = oidcSettingsOf(oidc({ id: "acme", label: "Acme", issuer: urls.issuer, ...endpoints(), tokenAuth: "post" })) as OidcSettings;
    expect(settings.tokenAuthDocumentedAt).toBeUndefined();
    const notes: string[] = [];
    const problems = await compareDiscovery("acme", settings, (line) => notes.push(line));
    expect(problems.map((each) => each.problem)).toEqual([
      "token_endpoint_auth_methods_supported does not list client_secret_post, the method this provider uses, so sign-in through it cannot work",
    ]);
    expect(notes).toEqual([]);
  });
});

describe("apple()'s variables in evo-auth check", () => {
  const provider = apple({ teamId: "TEAMID1234", keyId: "KEYID56789" });
  const key = "-----BEGIN PRIVATE KEY-----\\nTUlHSEFnRUFNQk1HQnlxR1NNNDlBZ0VHQ0NxR1NNNDlBd0VIQkcwd2F3SUJBUVFnZmFrZQ==\\n-----END PRIVATE KEY-----"; // pragma: allowlist secret (made-up text, not a key)

  it("names EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY, and reports a missing key by that name", () => {
    const names = providerCredentialNamesOf(provider);
    expect(names).toEqual({ clientId: "EVO_AUTH_APPLE_CLIENT_ID", clientSecret: "EVO_AUTH_APPLE_PRIVATE_KEY" });
    expect(providerCredentialIssues({ EVO_AUTH_APPLE_CLIENT_ID: "com.example.web", EVO_AUTH_APPLE_CLIENT_SECRET: "x" }, "apple", names)).toEqual([
      { variable: "EVO_AUTH_APPLE_PRIVATE_KEY", problem: "is not set" },
    ]);
    expect(providerCredentialNamesOf({ id: "apple" })).toEqual({ clientId: "EVO_AUTH_APPLE_CLIENT_ID", clientSecret: "EVO_AUTH_APPLE_CLIENT_SECRET" });
  });

  it("redacts the key's value with the other secrets", () => {
    const values = new Map([
      ["EVO_AUTH_APPLE_CLIENT_ID", "com.example.web"],
      ["EVO_AUTH_APPLE_PRIVATE_KEY", key],
    ]);
    expect(secretValues(values)).toEqual([key]);
  });
});
