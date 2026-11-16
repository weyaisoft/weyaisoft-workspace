// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0097 BRN-0098 REQ-0125 TST-0121
// TST-0121, React's half: checkPublicConfig accepts a publicConfig carrying a top-level field or a provider-entry member
// it does not know, returns a frozen copy of the known fields only, and still refuses a missing known field by name.
// The provider renders with such a publicConfig and passes on the known fields alone.

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { checkPublicConfig } from "../../src/provider/config.js";
import { AuthProvider, type AuthProviderProps, useAuthContext } from "../../src/provider/index.js";
import { CONFIG } from "./fakes.js";

const NEWER = {
  ...CONFIG,
  billing: { plans: true },
  providers: [
    { id: "github", label: "GitHub", badge: "github.svg" },
    { id: "acme-sso", label: "Acme", kind: "oidc", order: 2 },
  ],
};

describe("TST-0121: fields the package does not know", () => {
  it("are accepted at the top level and in a provider entry, and left out of the frozen copy", () => {
    const checked = checkPublicConfig(NEWER);
    expect(checked).toEqual({
      ...CONFIG,
      providers: [
        { id: "github", label: "GitHub" },
        { id: "acme-sso", label: "Acme" },
      ],
    });
    expect(Object.keys(checked)).not.toContain("billing");
    expect(Object.isFrozen(checked)).toBe(true);
    expect(Object.isFrozen(checked.providers)).toBe(true);
    for (const provider of checked.providers) {
      expect(Object.keys(provider)).toEqual(["id", "label"]);
      expect(Object.isFrozen(provider)).toBe(true);
    }
  });

  it("read passkeys as true only for true, as false when absent, and refuse any other value by name", () => {
    expect(checkPublicConfig({ ...NEWER, passkeys: true }).passkeys).toBe(true);
    expect(checkPublicConfig({ ...NEWER, passkeys: false }).passkeys).toBe(false);
    const { passkeys: _passkeys, ...older } = { ...NEWER, passkeys: true };
    expect(checkPublicConfig(older).passkeys).toBe(false);
    for (const value of ["true", 1, null, { enabled: true }]) {
      expect(() => checkPublicConfig({ ...NEWER, passkeys: value })).toThrow(new TypeError("AuthProvider: publicConfig.passkeys must be true or false"));
    }
  });

  it("read usernames as true only for true, as false when absent, and refuse any other value by name (ARC-0134)", () => {
    expect(checkPublicConfig({ ...NEWER, usernames: true }).usernames).toBe(true);
    expect(checkPublicConfig({ ...NEWER, usernames: false }).usernames).toBe(false);
    const { usernames: _usernames, ...older } = { ...NEWER, usernames: true };
    expect(checkPublicConfig(older).usernames).toBe(false);
    for (const value of ["true", 1, null, { enabled: true }]) {
      expect(() => checkPublicConfig({ ...NEWER, usernames: value })).toThrow(new TypeError("AuthProvider: publicConfig.usernames must be true or false"));
    }
  });

  it("read appName as the server sent it, as unset when null or absent, and refuse any other value by name", () => {
    expect(checkPublicConfig({ ...NEWER, appName: "Fernhill" }).appName).toBe("Fernhill");
    expect(checkPublicConfig({ ...NEWER, appName: null }).appName).toBeNull();
    const { appName: _appName, ...older } = { ...NEWER, appName: "Fernhill" };
    expect(checkPublicConfig(older).appName).toBeNull();
    for (const value of ["", 7, "Fern\nhill", "z".repeat(65), { name: "Fernhill" }]) {
      expect(() => checkPublicConfig({ ...NEWER, appName: value })).toThrow(new TypeError("AuthProvider: publicConfig.appName must be null or text of 1 to 64 characters with no control character"));
    }
  });

  it("read password as the server sent it, leave it absent when absent, and refuse a malformed one by name (review 15 section 5)", () => {
    const sent = { minLength: 10, breachCheck: false };
    const checked = checkPublicConfig({ ...NEWER, password: { ...sent, other: 1 } });
    expect(checked.password).toEqual(sent);
    expect(Object.isFrozen(checked.password)).toBe(true);
    expect("password" in checkPublicConfig(NEWER)).toBe(false);
    expect(checkPublicConfig({ ...NEWER, password: { minLength: 8, breachCheck: true } }).password).toEqual({ minLength: 8, breachCheck: true });
    expect(checkPublicConfig({ ...NEWER, password: { minLength: 128, breachCheck: true } }).password?.minLength).toBe(128);
    const cases: [unknown, string][] = [
      ["15", "AuthProvider: publicConfig.password must be an object { minLength, breachCheck }"],
      [null, "AuthProvider: publicConfig.password must be an object { minLength, breachCheck }"],
      [{ breachCheck: true }, "AuthProvider: publicConfig.password.minLength must be a whole number from 8 to 128"],
      [{ minLength: 7, breachCheck: true }, "AuthProvider: publicConfig.password.minLength must be a whole number from 8 to 128"],
      [{ minLength: 129, breachCheck: true }, "AuthProvider: publicConfig.password.minLength must be a whole number from 8 to 128"],
      [{ minLength: 10.5, breachCheck: true }, "AuthProvider: publicConfig.password.minLength must be a whole number from 8 to 128"],
      [{ minLength: "10", breachCheck: true }, "AuthProvider: publicConfig.password.minLength must be a whole number from 8 to 128"],
      [{ minLength: 10 }, "AuthProvider: publicConfig.password.breachCheck must be true or false"],
      [{ minLength: 10, breachCheck: "yes" }, "AuthProvider: publicConfig.password.breachCheck must be true or false"],
    ];
    for (const [value, message] of cases) expect(() => checkPublicConfig({ ...NEWER, password: value })).toThrow(new TypeError(message));
  });

  it("read organizations as off when absent or off, and keep each role's key and label alone (ARC-0090)", () => {
    const off = { enabled: false, roles: [] };
    expect(checkPublicConfig(NEWER).organizations).toEqual(off);
    expect(checkPublicConfig({ ...NEWER, organizations: { enabled: false, roles: [{ key: "admin", label: "Admin" }] } }).organizations).toEqual(off);
    const on = checkPublicConfig({
      ...NEWER,
      organizations: { enabled: true, roles: [{ key: "admin", label: "Admin", permissions: ["org:profile:manage"] }, { key: "member", label: "Member" }], creation: "anyone" },
    }).organizations;
    expect(on).toEqual({ enabled: true, roles: [{ key: "admin", label: "Admin" }, { key: "member", label: "Member" }] });
    expect(Object.isFrozen(on)).toBe(true);
    expect(Object.isFrozen(on.roles)).toBe(true);
  });

  it("refuse a malformed organizations field by name, never by value", () => {
    const cases: [unknown, string][] = [
      ["on", "AuthProvider: publicConfig.organizations must be an object { enabled, roles }"],
      [{ enabled: "yes", roles: [] }, "AuthProvider: publicConfig.organizations.enabled must be true or false"],
      [{ enabled: true }, "AuthProvider: publicConfig.organizations.roles must be an array of { key, label }"],
      [{ enabled: true, roles: [{ key: "Admin", label: "Admin" }] }, "AuthProvider: publicConfig.organizations.roles[0].key must be a role key"],
      [{ enabled: true, roles: [{ key: "admin", label: "" }] }, "AuthProvider: publicConfig.organizations.roles[0].label must be non-empty text"],
    ];
    for (const [value, message] of cases) expect(() => checkPublicConfig({ ...NEWER, organizations: value })).toThrow(message);
  });

  it("do not stop a missing or malformed known field being refused by name", () => {
    const { basePath: _basePath, ...missing } = NEWER;
    expect(() => checkPublicConfig(missing)).toThrow(new TypeError("AuthProvider: publicConfig.basePath must be one or more /segments with no trailing /, as the server config has it"));
    const badEntry = { ...NEWER, providers: [{ id: "Git Hub", label: "GitHub", badge: "github.svg" }] };
    expect(() => checkPublicConfig(badEntry)).toThrow("publicConfig.providers[0].id");
  });

  it("let the provider render and reach its children as the known fields only", () => {
    let seen: unknown;
    function Probe(): null {
      seen = useAuthContext().publicConfig;
      return null;
    }
    const props = { publicConfig: NEWER, initialState: { state: "signed-out" } } as unknown as AuthProviderProps;
    renderToString(createElement(AuthProvider, props, createElement(Probe)));
    expect(seen).toEqual(checkPublicConfig(NEWER));
    expect(Object.keys(seen as object)).not.toContain("billing");
  });
});
