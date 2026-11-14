// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0112 ARC-0050 IMP-0066
// The hub (ARC-0050, ARC-0051, ARC-0053): the client rule, the hub's three routes and its id_token. The fetch handler
// reads it; it is not re-exported from the package root.
export {
  MAX_REDIRECT_URI_LENGTH,
  checkClient,
  hubWildcardDomain,
  parseClientEntry,
  type ClientCheck,
  type ClientEntry,
} from "./clients.js";
export { ID_TOKEN_LIFETIME_SECONDS, type IdTokenClaims, type IdTokenInput, mintIdToken } from "./id-token.js";
export {
  HUB_PATHS,
  HUB_RESPONSE_HEADERS,
  HUB_STORAGE_OPERATIONS,
  applyHubHeaders,
  holdsFrameAncestorsNone,
  ID_TOKEN_CLAIMS,
  MAX_TOKEN_BODY_BYTES,
  type HubRouteContext,
  type PresentedGrant,
  type StoredGrant,
  discoveryDocument,
  grantMatches,
  hubAuthorize,
  hubDiscovery,
  hubToken,
} from "./routes.js";
