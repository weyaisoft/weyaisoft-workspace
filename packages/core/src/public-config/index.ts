// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0018 IMP-0018
// publicConfig(config) (ARC-0018): the part of a validated config the browser receives, as plain data. Exactly thirteen
// fields, and a fourteenth, password, only while emailAuth.password is on (a provider's icon, a picture already public, rides in its provider entry); each extra one would show the browser something about the deployment it does not need. Core is the only
// place that can derive the uat cookie name and the loop-guard marker name from a validated config, so the builder
// lives here and React keeps its own structural type. It reads no environment and no secret.

import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import { createCookies, loopGuardMarker } from "../cookies/index.js";
import type { ProviderIcon } from "../providers/types.js";

/** What the browser receives. React's PublicConfig has the same shape, declared there so the bundle imports nothing from core. */
export interface PublicConfig {
  /** The path the auth routes are mounted under. */
  readonly basePath: string;
  readonly signInUrl: string;
  readonly afterSignOutUrl: string;
  /** The uat cookie's name, which follows the cookie prefix and the development cookie mode. */
  readonly uatCookieName: string;
  /** The loop-guard marker's query parameter name, {prefix}_hs. */
  readonly loopGuardParam: string;
  /**
   * One entry per configured provider, in the config's order: its id, its button label and, when it has one, its tile
   * picture (review 14 section 15.1), which an older React ignores (ARC-0070).
   */
  readonly providers: readonly { readonly id: string; readonly label: string; readonly icon?: ProviderIcon }[];
  /** True when passkeys.enabled is true, so React offers passkeys (ARC-0073); an older React ignores it (ARC-0070). */
  readonly passkeys: boolean;
  /**
   * True when passkeys.signUp is true, so the sign-up card offers an address and a passkey (ARC-0125, ARC-0130). Always
   * present; React reads a missing member as false and an older React ignores it (ARC-0070).
   */
  readonly passkeySignUp: boolean;
  /**
   * Whether organisations are on, and each role's key and label in the config's order (empty while they are off), so
   * React can name roles (ARC-0090). Labels are public: a signed-out visitor sees them. No permission list is sent; the
   * routes decide what a member may do. An older React ignores the field (ARC-0070).
   */
  readonly organizations: {
    readonly enabled: boolean;
    readonly roles: readonly { readonly key: string; readonly label: string }[];
  };
  /**
   * The email sign-in settings, the booleans only (review 15 section 2, ARC-0099), so React shows the right steps: a code
   * field, the link landing, the password step and whether an unknown address may sign up. The password rules are in
   * `password`, below. An older React ignores the field (ARC-0070).
   */
  readonly emailAuth: { readonly password: boolean; readonly code: boolean; readonly link: boolean; readonly signUp: boolean };
  /**
   * The password rules, mirroring the config's password block, so the password field can say "At least {minLength}
   * characters" and, when breachCheck is true, "Checked for data breaches before it's saved" (review 15 section 5). Present
   * only while emailAuth.password is true and absent otherwise (the key is left out, not undefined). Neither value is
   * worth anything to an attacker: one sign-up attempt shows each. An older React ignores the member.
   */
  readonly password?: { readonly minLength: number; readonly breachCheck: boolean };
  /**
   * Two-step sign-in (ARC-0111, REQ-0188): the two booleans of the secondFactor setting, present only while
   * secondFactor.enabled is true and absent otherwise (the key is left out), so an absent member means the second factor
   * is off. An older React ignores it (ARC-0070).
   */
  readonly secondFactor?: { readonly enabled: boolean; readonly required: boolean };
  /**
   * True when usernames.enabled is true (ARC-0134, review 18 section 2), so the sign-in card's field takes a username and
   * the profile offers one. Always present; React reads a missing member as false and an older React ignores it (ARC-0070).
   * The reserved list stays on the server: a refusal names it.
   */
  readonly usernames: boolean;
  /**
   * True when email.sender is configured, so React offers what needs email, such as the address field of the invitation
   * form (review 15 section 5: emailDelivery). The sender itself never reaches the browser.
   */
  readonly emailDelivery: boolean;
  /**
   * The appName setting, or null while it is unset (review 15 section 5), so the link landing is titled with the app's
   * name; with null the browser shows the page's host name. An older React ignores the field (ARC-0070).
   */
  readonly appName: string | null;
}

const CONFIG_REFUSED = "publicConfig: config must be the object validateConfig returned";

/** Builds the browser's config from a config validateConfig returned. Returns a deeply frozen object; refuses any other value. */
export function publicConfig(config: AuthConfig): PublicConfig {
  if (!isValidatedConfig(config)) throw new TypeError(CONFIG_REFUSED);
  const providers = config.providers.map((provider) =>
    Object.freeze(provider.icon === undefined ? { id: provider.id, label: provider.label } : { id: provider.id, label: provider.label, icon: provider.icon }),
  );
  const { enabled, roles } = config.organizations;
  const publicRoles = enabled ? Object.entries(roles).map(([key, role]) => Object.freeze({ key, label: role.label })) : [];
  return Object.freeze({
    basePath: config.basePath,
    signInUrl: config.signInUrl,
    afterSignOutUrl: config.afterSignOutUrl,
    uatCookieName: createCookies(config).names.uat,
    loopGuardParam: loopGuardMarker(config).name,
    providers: Object.freeze(providers),
    passkeys: config.passkeys.enabled,
    passkeySignUp: config.passkeys.signUp,
    organizations: Object.freeze({ enabled, roles: Object.freeze(publicRoles) }),
    emailAuth: Object.freeze({
      password: config.emailAuth.password,
      code: config.emailAuth.code, link: config.emailAuth.link, signUp: config.emailAuth.signUp }),
    ...(config.emailAuth.password
      ? { password: Object.freeze({ minLength: config.password.minLength, breachCheck: config.password.breachCheck }) }
      : {}),
    ...(config.secondFactor.enabled
      ? { secondFactor: Object.freeze({ enabled: true, required: config.secondFactor.required }) }
      : {}),
    usernames: config.usernames.enabled,
    emailDelivery: config.email.sender !== null,
    appName: config.appName,
  });
}
