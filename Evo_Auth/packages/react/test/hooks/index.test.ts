// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050, the package entry: the index exports what it exported before plus exactly the hooks, controls and
// localization names, and none of the provider's internals.

import { describe, expect, it } from "vitest";

import * as api from "../../src/index.js";
import { ORGANIZATION_EXPORTS } from "../organizations/names.js";

describe("index", () => {
  it("exports exactly AuthProvider and the names of the hooks, controls and localization", () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        "AuthLoading",
        "AuthProvider",
        "RevokeError",
        "RedirectToSignIn",
        "SignInButton",
        "SignOutButton",
        "SignedIn",
        "SignedOut",
        "SignIn",
        "SignUp",
        "UserButton",
        "UserProfile",
        "defaultLocalization",
        "isUnauthenticated",
        "useAuth",
        "useAuthTransitions",
        "useForceRefresh",
        "usePasskeys",
        "useReverification",
        "useSessions",
        "useUser",
        ...ORGANIZATION_EXPORTS,
      ].sort(),
    );
  });

  it("does not export the context, its accessor or useLocalization", () => {
    for (const name of ["AuthContext", "useAuthContext", "useLocalization", "mergeLocalization", "formatMessage", "navigation", "publicConfig"]) {
      expect(name in api, name).toBe(false);
    }
  });

  it("exports components and hooks as functions and the defaults as a frozen object", () => {
    for (const name of ["AuthProvider", "SignedIn", "SignedOut", "AuthLoading", "RedirectToSignIn", "SignInButton", "SignOutButton", "useAuth", "useUser", "useSessions"] as const) {
      expect(typeof api[name], name).toBe("function");
    }
    expect(Object.isFrozen(api.defaultLocalization)).toBe(true);
  });
});
