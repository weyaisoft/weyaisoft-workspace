// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The fixture's two validated configs. devConfig is the development cookie mode, mounted at /auth: auth.config.ts,
// getEvoIdentity and the token probe use it. strictConfig has the development cookie mode off, mounted at /strict on
// the same deployment, so the proxy-secret rule can be seen with no second push. hubConfig is hub mode on the same
// deployment, with its own issuer and an appId that is not an origin, as a hub sets it (ARC-0050); auth.config.ts lists
// its provider beside devConfig's, as the hub's own deployment does, and HUB_CLIENT is a client the hub allows. None
// reads an environment variable. orgConfig is devConfig's issuer and audience with organisations on, so a token devConfig's
// provider accepts reads under it (TST-0130). CLEANUP_BATCH is the batch the limits probe deletes in one mutation, the component's
// own cleanup size.

import { github, validateConfig } from "@evo-auth/core";
import { CLEANUP_BATCH_SIZE } from "../../../../../core/dist/storage/flows/revoke.js";

export const devConfig = validateConfig({
  publicUrl: "http://localhost:3000/auth",
  cookies: { devMode: true },
  providers: [github()],
});

export const orgConfig = validateConfig({
  publicUrl: "http://localhost:3000/auth",
  cookies: { devMode: true },
  organizations: {
    enabled: true,
    invitationUrl: "http://localhost:3000/join",
    roles: {
      admin: {
        label: "Admin",
        permissions: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
      },
      member: { label: "Member", permissions: ["org:memberships:read", "docs:read"] },
    },
  },
  providers: [github()],
});

export const strictConfig = validateConfig({
  publicUrl: "https://app.example.com/strict",
  basePath: "/strict",
  providers: [github()],
});

export const hubConfig = validateConfig({
  publicUrl: "http://127.0.0.1:3001/auth",
  appId: "evo-hub-fixture",
  cookies: { devMode: true },
  hub: { enabled: true, allowedClients: ["http://localhost/auth/evo/callback"] },
  providers: [github()],
});

export const HUB_CLIENT = "http://localhost:5173";

export const CLEANUP_BATCH = CLEANUP_BATCH_SIZE;
