// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0107 ARC-0054 TST-0102
// Compiled by export.test.ts, and it must compile without error: an app-written provider's exchangeCode reads
// credentials.clientSecret as a string, as before evoHub() existed; a ProviderCredentials without a secret is refused;
// the internal type of the credentials the evoHub() preset is given is exported from no entry point; and evoHub() is
// a public Provider (the @ts-expect-error lines fail the build if any of that stops being true).

import * as root from "../../../src/index.js";
import * as storage from "../../../src/storage/index.js";
import * as testing from "../../../src/testing/index.js";

const failed = { ok: false, error: new root.AuthError("oauth_failed") } as const;

export const appWritten: root.Provider = {
  id: "acme",
  kind: "oauth2",
  label: "Acme",
  authorizationUrl: () => "https://id.acme.example/oauth/authorize",
  async exchangeCode({ code, credentials }) {
    const secret: string = credentials.clientSecret;
    const form = new URLSearchParams({ code, client_id: credentials.clientId, client_secret: credentials.clientSecret });
    return secret === "" || form.size === 0 ? failed : failed;
  },
  fetchProfile: async () => failed,
};

// @ts-expect-error a provider's credentials always carry a secret
export const noSecret: root.ProviderCredentials = { clientId: "https://app.example.com" };
// @ts-expect-error the hub's credentials type is internal to the secrets module
export type HiddenRoot = root.HubClientCredentials;
// @ts-expect-error the hub's credentials type is internal to the secrets module
export type HiddenStorage = storage.HubClientCredentials;
// @ts-expect-error the hub's credentials type is internal to the secrets module
export type HiddenTesting = testing.HubClientCredentials;

export const hub: root.Provider = root.evoHub({ url: "https://auth.example.com/auth" });
