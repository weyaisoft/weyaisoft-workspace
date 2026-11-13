// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 TST-0074
// The shared config is the object validateConfig returned, with github as its only provider while no Google client is
// configured (EVO_AUTH_GOOGLE_CLIENT_ID unset, as these tests run).

import { describe, expect, it } from "vitest";
import { isValidatedConfig } from "@evo-auth/core";
import * as shared from "../shared/auth-config.js";
import { providers } from "../shared/providers.js";

const authorizeInput = { clientId: "client", state: "state", codeChallenge: "challenge", redirectUri: "http://localhost:3000/auth/callback", nonce: "nonce", reauthenticate: false };

describe("shared/auth-config", () => {
  it("exports only the config validateConfig returned", () => {
    expect(Object.keys(shared)).toEqual(["authConfig"]);
    expect(isValidatedConfig(shared.authConfig)).toBe(true);
    expect(isValidatedConfig({ ...shared.authConfig })).toBe(false);
  });

  it("serves the app's own origin plus /auth in the development cookie mode", () => {
    expect(shared.authConfig.publicUrl).toBe("http://localhost:3000/auth");
    expect(shared.authConfig.cookies.devMode).toBe(true);
  });

  it("has github as its only provider, pointed at github.com, while no Google client is configured", () => {
    expect(process.env["EVO_AUTH_GOOGLE_CLIENT_ID"]).toBeUndefined();
    expect(shared.authConfig.providers).toHaveLength(1);
    const [configured] = shared.authConfig.providers as unknown as (typeof providers)[number][];
    expect(configured?.id).toBe("github");
    expect(new URL(configured!.authorizationUrl(authorizeInput)).origin).toBe("https://github.com");
    expect(new URL(providers[0]!.authorizationUrl(authorizeInput)).href).toBe(new URL(configured!.authorizationUrl(authorizeInput)).href);
  });
});
