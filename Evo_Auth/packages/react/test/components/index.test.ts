// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, the package entry: it exports what it exported before plus exactly SignIn, UserButton and UserProfile as
// values, and their prop types and the part-name type as types; none of the components' internals. SignUp joins them
// with the email-and-password screens (ARC-0104).

import { describe, expect, it } from "vitest";

import * as api from "../../src/index.js";
import type { AppearancePart, SignInProps, SignUpProps, UserButtonProps, UserProfileProps } from "../../src/index.js";
import { ORGANIZATION_EXPORTS } from "../organizations/names.js";

const BEFORE = [
  "AuthLoading",
  "AuthProvider",
  "RevokeError",
  "RedirectToSignIn",
  "SignInButton",
  "SignOutButton",
  "SignedIn",
  "SignedOut",
  "defaultLocalization",
  "useAuth",
  "usePasskeys",
  // The hook that reopens a refused action behind the confirm-identity dialog (ARC-0121, IMP-0113).
  "useReverification",
  // The shared page pieces the framework packages wrap (ARC-0156, IMP-0125).
  "isUnauthenticated",
  "useAuthTransitions",
  "useForceRefresh",
  "useSessions",
  "useUser",
  ...ORGANIZATION_EXPORTS,
];

describe("index", () => {
  it("exports exactly the earlier names plus SignIn, SignUp, UserButton and UserProfile", () => {
    expect(Object.keys(api).sort()).toEqual([...BEFORE, "SignIn", "SignUp", "UserButton", "UserProfile"].sort());
  });

  it("the components are functions", () => {
    for (const name of ["SignIn", "SignUp", "UserButton", "UserProfile"] as const) expect(typeof api[name], name).toBe("function");
  });

  it("does not export the part map, the dialog, the helpers or the host context", () => {
    for (const name of ["parts", "usePartClass", "useVariablesRef", "Dialog", "Avatar", "describeUserAgent", "readMarkers", "ProfileHostContext", "ROOT_CLASS"]) {
      expect(name in api, name).toBe(false);
    }
  });

  it("exports the prop types and the part-name type", () => {
    const props: [SignInProps, SignUpProps, UserButtonProps, UserProfileProps] = [{ redirect: "/x", signUpUrl: "/sign-up" }, { signInUrl: "/sign-in" }, {}, {}];
    const part: AppearancePart = "providerButton";
    expect(props).toHaveLength(4);
    expect(part).toBe("providerButton");
  });
});
