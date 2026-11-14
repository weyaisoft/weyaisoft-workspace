// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0106 REQ-0112 TST-0098
// TST-0098, the client rule: checkClient decides each client_id and redirect_uri as ARC-0050 says. redirect_uri must equal a listed callback address byte for byte (review 14 section 16.3). A wildcard matches
// exactly one label, loopback any port, the empty list nothing, and the hub's own origin never, whatever the list says.
// No answer carries any part of what was asked.

import { describe, expect, it } from "vitest";
import { validateConfig, type AuthConfig } from "../../src/config/index.js";
import { checkClient } from "../../src/hub/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

const HUB = "https://auth.example.org";
/** The callback path of an app using evoHub() with its default id and basePath. */
const P = "/auth/evo/callback";
const LIST = [`https://app.example.com${P}`, `https://*.example.org${P}`, `http://localhost${P}`, `http://127.0.0.1${P}`];

function hub(allowedClients: readonly string[], enabled = true): AuthConfig {
  return validateConfig({ publicUrl: `${HUB}/auth`, appId: "evo-hub", hub: { enabled, allowedClients }, providers: [github()] });
}

const listed = hub(LIST);

/** The answer for a client, with its listed callback address as redirect_uri unless one is given. */
function answer(config: AuthConfig, clientId: string, redirectUri = `${clientId}${P}`) {
  const result = checkClient(config, clientId, redirectUri);
  const shown = JSON.stringify(result);
  expect(shown.includes(clientId) || shown.includes(redirectUri), "the answer carries the input").toBe(false);
  return result;
}

const ACCEPTED = { ok: true };
const REFUSED_CLIENT = { ok: false, refused: "client_id" };
const REFUSED_REDIRECT = { ok: false, refused: "redirect_uri" };

describe("TST-0098: checkClient, the client id", () => {
  it("accepts a client on the list and refuses one off it", () => {
    expect(answer(listed, "https://app.example.com")).toEqual(ACCEPTED);
    expect(answer(listed, "https://evil.example.com")).toEqual(REFUSED_CLIENT);
  });

  it("refuses a client id with a path, a trailing slash, a query, user information or the default port", () => {
    for (const clientId of [
      "https://app.example.com/app",
      "https://app.example.com/",
      "https://app.example.com?x=1",
      "https://user@app.example.com",
      "https://app.example.com:443",
      "HTTPS://APP.EXAMPLE.COM",
      "app.example.com",
    ]) {
      expect(answer(listed, clientId), clientId).toEqual(REFUSED_CLIENT);
    }
  });

  it("refuses http on a host other than localhost or 127.0.0.1, even when that origin is listed exactly", () => {
    expect(answer(listed, "http://app.example.com")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "http://a.example.org")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "http://[::1]:3000")).toEqual(REFUSED_CLIENT);
  });

  it("matches a wildcard one label deep, never two labels deep or the bare domain", () => {
    expect(answer(listed, "https://a.example.org")).toEqual(ACCEPTED);
    expect(answer(listed, "https://xn--bcher-kva.example.org")).toEqual(ACCEPTED);
    expect(answer(listed, "https://a.b.example.org")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "https://example.org")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "https://a.example.org:8443")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "https://aexample.org")).toEqual(REFUSED_CLIENT);
  });

  it("matches loopback on any port, over http only", () => {
    for (const clientId of ["http://localhost:3000", "http://localhost:5173", "http://localhost", "http://127.0.0.1:8080", "http://127.0.0.1:3001"]) {
      expect(answer(listed, clientId), clientId).toEqual(ACCEPTED);
    }
    expect(answer(listed, "https://localhost:3000")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "http://127.0.0.2:3000")).toEqual(REFUSED_CLIENT);
  });

  it("refuses every client when the list is empty", () => {
    const empty = hub([]);
    for (const clientId of ["https://app.example.com", "https://a.example.org", "http://localhost:3000", "http://127.0.0.1:3000"]) {
      expect(answer(empty, clientId), clientId).toEqual(REFUSED_CLIENT);
    }
  });

  it("refuses the hub's own origin listed exactly, and matched by a wildcard, while another site under that wildcard is accepted", () => {
    expect(answer(hub([`${HUB}${P}`]), HUB)).toEqual(REFUSED_CLIENT);
    const wildcard = hub([`https://*.example.org${P}`]);
    expect(answer(wildcard, HUB)).toEqual(REFUSED_CLIENT);
    expect(answer(wildcard, "https://app.example.org")).toEqual(ACCEPTED);
  });

  it("refuses the hub's own origin on loopback, where the loopback entry matches every port", () => {
    const local = validateConfig({
      publicUrl: "http://127.0.0.1:3001/auth",
      appId: "evo-hub",
      cookies: { devMode: true },
      hub: { enabled: true, allowedClients: [`http://127.0.0.1${P}`, `http://localhost${P}`] },
      providers: [github()],
    });
    expect(answer(local, "http://127.0.0.1:3001")).toEqual(REFUSED_CLIENT);
    expect(answer(local, "http://localhost:3000")).toEqual(ACCEPTED);
  });

  it("refuses every client while hub.enabled is false, whatever the list says", () => {
    expect(answer(hub(LIST, false), "https://app.example.com")).toEqual(REFUSED_CLIENT);
  });

  it("refuses a client id or redirect_uri that is not a string, and throws only for a config validateConfig did not return", () => {
    expect(checkClient(listed, 42, "https://app.example.com/cb")).toEqual(REFUSED_CLIENT);
    expect(checkClient(listed, "https://app.example.com", null)).toEqual(REFUSED_REDIRECT);
    expect(() => checkClient({ ...listed } as AuthConfig, "https://app.example.com", "https://app.example.com/cb")).toThrow(TypeError);
  });
});

describe("TST-0098: checkClient with a wildcard over the hub's own parent domain", () => {
  const parent = validateConfig({
    publicUrl: "https://auth.example.com/auth",
    appId: "evo-hub",
    hub: { enabled: true, allowedClients: [`https://*.example.com${P}`] },
    providers: [github()],
  });

  it("accepts a site one label under the parent", () => {
    expect(answer(parent, "https://notes.example.com")).toEqual(ACCEPTED);
  });

  it("refuses a site two labels under the parent, and the parent itself", () => {
    expect(answer(parent, "https://a.b.example.com")).toEqual(REFUSED_CLIENT);
    expect(answer(parent, "https://example.com")).toEqual(REFUSED_CLIENT);
  });

  it("refuses the hub itself, which the wildcard over its parent would match", () => {
    expect(answer(parent, "https://auth.example.com")).toEqual(REFUSED_CLIENT);
  });
});

describe("TST-0098: checkClient, the redirect_uri", () => {
  const client = "https://app.example.com";

  it("accepts the listed callback address exactly", () => {
    expect(answer(listed, client, `${client}${P}`)).toEqual(ACCEPTED);
  });

  it("refuses another path on the same origin, an added query, a trailing slash, and an empty query or fragment", () => {
    for (const redirectUri of [`${client}/elsewhere`, `${client}/`, `${client}${P}/`, `${client}${P}?from=app`, `${client}${P}?`, `${client}${P}#`, `${client}/auth/evo/callbac`]) {
      expect(answer(listed, client, redirectUri), redirectUri).toEqual(REFUSED_REDIRECT);
    }
  });

  it("refuses the listed address in another spelling: path case, percent-encoding, a dot segment, mixed-case host, default port", () => {
    for (const redirectUri of [
      `${client}/Auth/evo/callback`,
      `${client}/auth/evo%2Fcallback`,
      `${client}/auth/%65vo/callback`,
      `${client}/auth/./evo/callback`,
      `${client}/auth/x/../evo/callback`,
      `${client}//auth/evo/callback`,
      `https://APP.example.com${P}`,
      `https://app.example.com:443${P}`,
    ]) {
      expect(answer(listed, client, redirectUri), redirectUri).toEqual(REFUSED_REDIRECT);
    }
  });

  it("refuses a redirect_uri off the client's origin", () => {
    expect(answer(listed, client, `https://other.example.com${P}`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, client, `http://app.example.com${P}`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, client, `https://app.example.com:8443${P}`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "http://localhost:3000", `http://localhost:3001${P}`)).toEqual(REFUSED_REDIRECT);
  });

  it("matches a wildcard entry for a matching host and the exact path, and refuses another path or another host", () => {
    expect(answer(listed, "https://notes.example.org", `https://notes.example.org${P}`)).toEqual(ACCEPTED);
    expect(answer(listed, "https://notes.example.org", "https://notes.example.org/elsewhere")).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "https://notes.example.org", `https://notes.example.org${P}?x=1`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "https://notes.example.org", `https://notes.example.org/auth/evo%2Fcallback`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "https://notes.example.org", `https://tasks.example.org${P}`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "https://a.b.example.org", `https://a.b.example.org${P}`)).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "https://notes.example.org", `https://NOTES.example.org${P}`)).toEqual(REFUSED_REDIRECT);
  });

  it("matches a loopback entry on the client's port with the exact path, and refuses another path or a trailing slash", () => {
    expect(answer(listed, "http://localhost:5173", `http://localhost:5173${P}`)).toEqual(ACCEPTED);
    expect(answer(listed, "http://localhost", `http://localhost${P}`)).toEqual(ACCEPTED);
    expect(answer(listed, "http://localhost:5173", "http://localhost:5173/elsewhere")).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "http://localhost:5173", `http://localhost:5173${P}/`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, "http://localhost", `http://localhost:80${P}`)).toEqual(REFUSED_REDIRECT);
  });

  it("an exact loopback entry with a port matches only that port", () => {
    const exact = hub([`http://localhost:3000${P}`]);
    expect(answer(exact, "http://localhost:3000")).toEqual(ACCEPTED);
    expect(answer(exact, "http://localhost:3002")).toEqual(REFUSED_CLIENT);
  });

  it("accepts any listed address of a client with two entries, and nothing between them", () => {
    const two = hub([`https://app.example.com${P}`, "https://app.example.com/other/callback"]);
    expect(answer(two, client, `${client}${P}`)).toEqual(ACCEPTED);
    expect(answer(two, client, `${client}/other/callback`)).toEqual(ACCEPTED);
    expect(answer(two, client, `${client}/other`)).toEqual(REFUSED_REDIRECT);
  });

  it("is refused by validateConfig for an origin-only entry, so no such config reaches checkClient", () => {
    expect(() => hub(["https://app.example.com"])).toThrow(/origin alone/);
    expect(() => hub(["https://*.example.org"])).toThrow(/origin alone/);
    expect(() => hub(["http://localhost"])).toThrow(/origin alone/);
  });

  it("refuses a redirect_uri with a fragment, even an empty one", () => {
    expect(answer(listed, client, `${client}${P}#top`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, client, `${client}${P}#`)).toEqual(REFUSED_REDIRECT);
  });

  it("refuses a redirect_uri with user information", () => {
    expect(answer(listed, client, `https://user@app.example.com${P}`)).toEqual(REFUSED_REDIRECT);
    expect(answer(listed, client, `https://user:pass@app.example.com${P}`)).toEqual(REFUSED_REDIRECT);
  });

  it("accepts a listed address of 2,048 characters and refuses a listed one of 2,049", () => {
    const address = (length: number) => `${client}/${"a".repeat(length - client.length - 1)}`;
    const long = hub([address(2_048), address(2_049)]);
    expect(answer(long, client, address(2_048))).toEqual(ACCEPTED);
    expect(answer(long, client, address(2_049))).toEqual(REFUSED_REDIRECT);
  });

  it("refuses a relative redirect_uri, and one with a space, a control character or a non-ASCII character", () => {
    for (const redirectUri of ["/auth/evo/callback", `${client}/cb\n`, `${client}/c b`, `\t${client}/cb`, `${client}/café`]) {
      expect(answer(listed, client, redirectUri), JSON.stringify(redirectUri)).toEqual(REFUSED_REDIRECT);
    }
  });
});

describe("one spelling per origin: a client_id whose host ends in a dot (review 12 section 10)", () => {
  it("is refused, whether an exact entry or a wildcard would otherwise cover it", () => {
    expect(answer(listed, "https://app.example.com.", "https://app.example.com./cb")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "https://notes.example.org.", "https://notes.example.org./cb")).toEqual(REFUSED_CLIENT);
    expect(answer(listed, "http://localhost.:3000", "http://localhost.:3000/cb")).toEqual(REFUSED_CLIENT);
  });

  it("keeps the hub's own origin refused: a publicUrl of https://auth.example.com./auth is refused, so the undotted origin can never pass under https://*.example.com", () => {
    expect(() =>
      validateConfig({ publicUrl: "https://auth.example.com./auth", appId: "evo-hub", hub: { enabled: true, allowedClients: [`https://*.example.com${P}`] }, providers: [github()] }),
    ).toThrow(/publicUrl/);
    const undotted = validateConfig({
      publicUrl: "https://auth.example.com/auth",
      appId: "evo-hub",
      hub: { enabled: true, allowedClients: [`https://*.example.com${P}`] },
      providers: [github()],
    });
    expect(answer(undotted, "https://auth.example.com")).toEqual(REFUSED_CLIENT);
    expect(answer(undotted, "https://notes.example.com")).toEqual(ACCEPTED);
  });
});
