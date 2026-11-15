// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0015 IMP-0040
// getEvoIdentity (REQ-0026, ARC-0015): the signed-in user as an app function sees them, from ctx.auth, which Convex
// fills after verifying a token against one of the providers in auth.config.ts. An app may list another provider
// beside authConfigProvider's entry, so the identity is evo-auth's only when its issuer is exactly config.publicUrl,
// the iss this package's tokens carry; any other identity is not ours and gives null. Convex hands the token's claims
// through as written: subject (sub), name, picture and the custom sid. At runtime the field is picture, not the
// pictureUrl the Convex types declare (docs/spikes/convex.md, Q6), so picture is read.
//
// The organisation (ARC-0088). Convex hands the token's o claim over as three dotted keys, o.id, o.slg and o.rol, and
// not as an object (measured on the local backend, docs/spikes/convex.md); an o object is accepted too, in case a
// runtime passes it whole. The identity's organization is that claim with the permissions the config's
// organizations.roles gives its role (none for a role the config does not list), and null while organisations are off
// or no claim is present. hasPermission, core's own, answers from it. The claim is up to one access-token lifetime
// old: requireMembership reads the component instead, for a function that must not trust it.
//
// The verification claim vat (ARC-0121). Convex hands a number claim over as a number (v arrives as 1; vat measured on
// the local backend, docs/spikes/convex.md). The identity's verifiedAt is vat times 1000, null when the token has none;
// requireRecentVerification, core's own check, decides from it and throws the ConvexError an app's client can act on.

import { hasPermission, requireRecentVerification as recentVerification, type AuthConfig, type AuthOrganization, type RecentVerificationOptions } from "@evo-auth/core";
import { ConvexError } from "convex/values";
import type { UserIdentity } from "convex/server";
import type { ComponentCtx, EvoAuthComponent } from "./component.js";
import { requireValidatedConfig } from "./validated.js";

export { hasPermission };

/**
 * The signed-in user: the user id, the session id, the name, the picture URL (null when the token has none), the
 * active organisation (null while organisations are off or the session has none) and when the person last confirmed
 * their identity (verifiedAt, from the vat claim, in milliseconds since the epoch; null for a session never verified).
 */
export interface EvoIdentity {
  readonly userId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly picture: string | null;
  readonly organization: AuthOrganization | null;
  readonly verifiedAt: number | null;
}

/** What getEvoIdentity reads from a Convex function's ctx. */
export interface IdentityCtx {
  readonly auth: { getUserIdentity(): Promise<UserIdentity | null> };
}

/** What requireMembership reads from a Convex function's ctx: the identity and a way to run the component's query. */
export interface MembershipCtx extends IdentityCtx {
  runQuery: ComponentCtx["runQuery"];
}

/** The membership requireMembership confirmed: read from the component now, not from the token. */
export interface EvoMembership {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: string;
  readonly permissions: readonly string[];
}

// The rules core's verifier applies to the claim's members (ARC-0083): the storage id bound, the slug rule and the role
// key rule. Convex checked the token's signature; these keep a malformed claim from reading as an organisation.
const ORGANIZATION_ID = /^[\x21\x23-\x5B\x5D-\x7E]{1,64}$/;
const ORGANIZATION_SLUG = /^[a-z0-9-]{1,40}$/;
const ROLE_KEY = /^[a-z][a-z0-9_-]{0,31}$/;

function own(record: object, name: string): unknown {
  return Object.hasOwn(record, name) ? (record as Record<string, unknown>)[name] : undefined;
}

/** The o claim's members, from the dotted keys or from an o object; null when neither form holds a claim. */
function organizationClaim(identity: UserIdentity): { id: string; slg: string; rol: string } | null {
  let id = own(identity, "o.id");
  let slg = own(identity, "o.slg");
  let rol = own(identity, "o.rol");
  const whole = own(identity, "o");
  if (id === undefined && slg === undefined && rol === undefined && whole !== undefined) {
    if (whole === null || typeof whole !== "object" || Array.isArray(whole)) throw claimRefused();
    id = own(whole, "id");
    slg = own(whole, "slg");
    rol = own(whole, "rol");
  }
  if (id === undefined && slg === undefined && rol === undefined) return null;
  if (typeof id !== "string" || !ORGANIZATION_ID.test(id)) throw claimRefused();
  if (typeof slg !== "string" || !ORGANIZATION_SLUG.test(slg)) throw claimRefused();
  if (typeof rol !== "string" || !ROLE_KEY.test(rol)) throw claimRefused();
  return { id, slg, rol };
}

function claimRefused(claimName = "o"): Error {
  return new Error(`getEvoIdentity: an identity from this deployment's issuer has a malformed ${claimName} claim`);
}

/** The vat claim in milliseconds since the epoch, null when absent; a value that is not a NumericDate is refused. */
function verifiedAtOf(identity: UserIdentity): number | null {
  const vat = own(identity, "vat");
  if (vat === undefined) return null;
  if (typeof vat !== "number" || !Number.isSafeInteger(vat) || vat < 0) throw claimRefused("vat");
  return vat * 1000;
}

/** The permissions a role holds in the config, none for a role it does not list; own keys only. */
function permissionsOf(config: AuthConfig, role: string): readonly string[] {
  const { roles } = config.organizations;
  return Object.freeze(Object.hasOwn(roles, role) ? [...(roles[role]?.permissions ?? [])] : []);
}

/**
 * The evo-auth identity of the caller, or null when the request carries no verified token or its issuer is not exactly
 * config.publicUrl (compared as strings: no trimming, no trailing-slash or case tolerance). An identity from our own
 * issuer without the sid or name claim our tokens always carry, or with a malformed o claim, is refused, naming the
 * claim and no value. A config validateConfig did not return is refused first.
 */
export async function getEvoIdentity(ctx: IdentityCtx, config: AuthConfig): Promise<EvoIdentity | null> {
  requireValidatedConfig(config);
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null || identity.issuer !== config.publicUrl) return null;
  const { subject, sid, name, picture } = identity;
  const claim = (value: unknown, claimName: string): string => {
    if (typeof value !== "string" || value === "") {
      throw new Error(`getEvoIdentity: an identity from this deployment's issuer has no ${claimName} claim`);
    }
    return value;
  };
  const o = organizationClaim(identity);
  const organization: AuthOrganization | null =
    o === null || !config.organizations.enabled
      ? null
      : Object.freeze({ id: o.id, slug: o.slg, role: o.rol, permissions: permissionsOf(config, o.rol) });
  return Object.freeze({
    userId: subject,
    sessionId: claim(sid, "sid"),
    name: claim(name, "name"),
    picture: typeof picture === "string" ? picture : null,
    organization,
    verifiedAt: verifiedAtOf(identity),
  });
}

/**
 * For an app's own sensitive action (ARC-0121, REQ-0187): returns when the caller's token carries a verification no more
 * than `maxAgeSeconds` old, and otherwise throws a ConvexError whose data is { code: "reverification_required",
 * maxAgeSeconds }; a caller with no evo-auth identity gets { code: "unauthenticated" }, as from requireMembership
 * (review 16 section 17 point 6). useReverification in @evo-auth/react opens the confirm-identity dialog on the first
 * and calls again. maxAgeSeconds is a whole number from 60 to 3600, the bounds of reverification.maxAgeSeconds; another
 * value is a TypeError naming it, as is a config validateConfig did not return. It reads the token's claim and writes
 * nothing, so it never uses the confirmation up.
 */
export async function requireRecentVerification(ctx: IdentityCtx, config: AuthConfig, options: RecentVerificationOptions): Promise<void> {
  requireValidatedConfig(config);
  // The bounds are checked before the identity is read, so a fault in the app's code shows whoever calls.
  recentVerification(null, options);
  const identity = await getEvoIdentity(ctx, config);
  if (identity === null) throw new ConvexError({ code: "unauthenticated" });
  const result = recentVerification(identity, options);
  if (!result.ok) throw new ConvexError({ code: result.error, maxAgeSeconds: result.maxAgeSeconds });
}

/** The component's organisation policy for `config`, as the organisation operations take it (ARC-0082). */
function policyOf(config: AuthConfig) {
  const roles: Record<string, string[]> = {};
  for (const key of Object.keys(config.organizations.roles)) roles[key] = [...permissionsOf(config, key)];
  const bucket = config.rateLimits.organization_create;
  return {
    roles,
    creatorRole: config.organizations.creatorRole,
    creation: config.organizations.creation,
    adminUserIds: [...config.admins.userIds],
    createLimit: { limit: bucket.limit, windowSeconds: bucket.windowSeconds },
  };
}

/**
 * For a query or mutation that must not trust a claim up to one access-token lifetime old (ARC-0088): reads the
 * caller's membership of `organizationId` from the component now and returns it when the caller is a live member whose
 * current role holds `permission`. Otherwise it throws a ConvexError whose data is { code }: "unauthenticated" when the
 * request carries no evo-auth identity, "forbidden" when the caller is not a live member or the role lacks the
 * permission. It never says which. A config validateConfig did not return is refused first, and a config with
 * organisations off is a configuration error, a TypeError naming organizations.enabled, whoever calls (review 14
 * section 13 ruling 2): the developer's mistake, not the caller's.
 */
export async function requireMembership(
  ctx: MembershipCtx,
  component: EvoAuthComponent,
  organizationId: string,
  permission: string,
  config: AuthConfig,
): Promise<EvoMembership> {
  requireValidatedConfig(config);
  if (typeof organizationId !== "string") throw new TypeError("requireMembership: organizationId must be a string");
  if (typeof permission !== "string") throw new TypeError("requireMembership: permission must be a string");
  if (!config.organizations.enabled) throw new TypeError("requireMembership: organisations are off; set organizations.enabled to true");
  const identity = await getEvoIdentity(ctx, config);
  if (identity === null) throw new ConvexError({ code: "unauthenticated" });
  if (organizationId === "") throw new ConvexError({ code: "forbidden" });
  const membership = (await ctx.runQuery(component.queries.getMembership, {
    organizationId,
    userId: identity.userId,
    policy: policyOf(config),
  })) as EvoMembership | null;
  if (membership === null || membership.userId !== identity.userId || !membership.permissions.includes(permission)) {
    throw new ConvexError({ code: "forbidden" });
  }
  return Object.freeze({
    organizationId: membership.organizationId,
    userId: membership.userId,
    role: membership.role,
    permissions: Object.freeze([...membership.permissions]),
  });
}
