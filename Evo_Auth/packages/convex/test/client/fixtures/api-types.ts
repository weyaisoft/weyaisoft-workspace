// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0051 REQ-0072 TST-0049
// Must compile clean. The server API createAuthApi gives has its nine methods and none of exchangeRefresh, signOut,
// reverifyStart or completeSignIn, and the package entry exports no storage adapter: each @ts-expect-error below is
// needed, and an unneeded one is itself a compile error.

import type { AuthConfig } from "@evo-auth/core";
import { createAuthApi, type AuthApiCtx, type EvoAuthComponent } from "../../../src/client/index.js";
// @ts-expect-error The convex storage adapter is not exported from the package entry.
import { createStorageAdapter } from "../../../src/client/index.js";

declare const component: EvoAuthComponent;
declare const config: AuthConfig;
declare const ctx: AuthApiCtx;

const api = createAuthApi(component, { config })(ctx);

export const methods = [
  api.getUser,
  api.listUsers,
  api.banUser,
  api.unbanUser,
  api.revokeSession,
  api.revokeAllSessions,
  api.setPublicMetadata,
  api.setPrivateMetadata,
  api.deleteUser,
];

// @ts-expect-error exchangeRefresh is not part of the server API.
export const exchange = api.exchangeRefresh;
// @ts-expect-error signOut is not part of the server API.
export const out = api.signOut;
// @ts-expect-error reverifyStart is not part of the server API.
export const reverify = api.reverifyStart;
// @ts-expect-error completeSignIn is not part of the server API.
export const complete = api.completeSignIn;

export const adapter: unknown = createStorageAdapter;
