// SPDX-License-Identifier: MIT
// useOrganization and useOrganizationList (ARC-0090, REQ-0152). While the server has organisations off
// (publicConfig.organizations.enabled false) nothing is loaded and every action resolves refused without a request.
//
// useOrganization: the active organisation is the one the access token's o claim names. Its name, picture and member
// count, the user's role and the permissions that role gives come from GET {basePath}/organizations/detail for that
// organisation, never from the role's name: has(permission) is true only for a permission the server listed. When a
// refreshed token names another role for the same organisation, the detail is loaded again. It shows UI only; the
// routes decide every action again.
//
// useOrganizationList: the user's organisations and whether they may create one, from GET {basePath}/organizations;
// setActive(id or null) goes through POST {basePath}/organizations/active, whose answer replaces the held access token;
// create({ name, slug, imageUrl? }) through POST {basePath}/organizations. After a create, rename, delete or leave
// anywhere on the page (the provider's organisation changes signal) the list and the active detail load again.

import { useCallback, useEffect, useMemo, useRef } from "react";

import {
  type CreatedOrganization,
  type OrganizationDetailData,
  type OrganizationMembershipData,
  type OrganizationProfileData,
  type OrganizationResult,
  createOrganization,
  parseDetail,
  parseOrganizationList,
} from "../organizations/api.js";
import { useAuthContext } from "../provider/index.js";
import { useOrganizationChanges } from "../provider/organizationChanges.js";
import { useIdentityResource } from "./resource.js";

export type {
  CreatedOrganization,
  OrganizationFailure,
  OrganizationMembershipData as OrganizationMembership,
  OrganizationProfileData as OrganizationResource,
  OrganizationResult,
} from "../organizations/api.js";

export interface UseOrganizationResult {
  /** Signed out, organisations off or none active: the provider's isLoaded. Otherwise true once the detail has answered. */
  readonly isLoaded: boolean;
  /** The active organisation as the server describes it; null when none is active, before it loads or when it failed. */
  readonly organization: OrganizationProfileData | null;
  /** The user's role key in it: the server's once loaded, the token's before; null when none is active. */
  readonly role: string | null;
  /** The permissions the role gives, as the server listed them; empty until loaded. */
  readonly permissions: readonly string[];
  /** True only when the server listed this permission for the user's role in the active organisation. */
  readonly has: (permission: string) => boolean;
  /** Loads the detail again, for example after a refusal said a permission changed. The same function every render. */
  readonly reload: () => void;
}

export interface UseOrganizationListResult {
  /** Signed out or organisations off: the provider's isLoaded. Otherwise true once GET /organizations has answered. */
  readonly isLoaded: boolean;
  /** True when the latest GET /organizations for this user and session ended without data. */
  readonly failed: boolean;
  /** The user's organisations, oldest membership first, each with the user's role key; empty until loaded. */
  readonly organizations: readonly OrganizationMembershipData[];
  /** Whether the server lets this user create an organisation. */
  readonly canCreate: boolean;
  readonly reload: () => void;
  /** Makes this organisation active for the session, or none with null. The held access token is replaced on success. */
  readonly setActive: (organizationId: string | null) => Promise<OrganizationResult<null>>;
  /** Creates an organisation with the user as its first member. It does not make it active. */
  readonly create: (input: { readonly name: string; readonly slug: string; readonly imageUrl?: string | null }) => Promise<OrganizationResult<CreatedOrganization>>;
}

const NONE: readonly never[] = Object.freeze([]);
const OFF = Object.freeze({ ok: false, error: "refused" }) as { readonly ok: false; readonly error: "refused" };

const detailPath = (organizationId: string): string => `/organizations/detail?organizationId=${encodeURIComponent(organizationId)}`;

export function useOrganization(): UseOrganizationResult {
  const { isLoaded, organization: claim, publicConfig } = useAuthContext();
  const enabled = publicConfig.organizations.enabled && claim !== null;
  const activeId = claim?.id ?? "";
  // The detail of another organisation (an earlier active one) is never taken for this one's.
  const parse = useCallback((body: unknown): OrganizationDetailData | null => {
    const detail = parseDetail(body);
    return detail !== null && detail.organization.id === activeId ? detail : null;
  }, [activeId]);
  const { value, failed, reload, restart } = useIdentityResource(detailPath(activeId), parse, enabled);
  // Someone else changed this user's role: the next access token names the new role, so the detail is loaded again
  // then. Only a change of the claim's role for the same organisation does that, so an ordinary refresh asks nothing.
  const claimRole = claim?.role ?? null;
  const seen = useRef({ id: activeId, role: claimRole });
  useEffect(() => {
    const before = seen.current;
    seen.current = { id: activeId, role: claimRole };
    if (enabled && before.id === activeId && before.role !== claimRole) restart();
  }, [enabled, activeId, claimRole, restart]);
  // Renamed, deleted or left elsewhere on the page: the name, or the organisation itself, may have changed.
  const changes = useOrganizationChanges();
  useEffect(() => changes.subscribe(restart), [changes, restart]);
  const detail = enabled && value !== undefined && value.organization.id === activeId ? value : undefined;
  const permissions = detail?.permissions ?? NONE;
  const has = useCallback((permission: string) => permissions.includes(permission), [permissions]);

  return useMemo(
    () => ({
      isLoaded: enabled ? detail !== undefined || failed : isLoaded,
      organization: detail?.organization ?? null,
      role: enabled ? (detail?.role ?? claim?.role ?? null) : null,
      permissions,
      has,
      reload,
    }),
    [enabled, detail, failed, isLoaded, claim, permissions, has, reload],
  );
}

export function useOrganizationList(): UseOrganizationListResult {
  const { isLoaded, isSignedIn, getToken, publicConfig, setActiveOrganization } = useAuthContext();
  const enabled = publicConfig.organizations.enabled;
  const { value, failed, reload, restart } = useIdentityResource("/organizations", parseOrganizationList, enabled);
  const changes = useOrganizationChanges();
  const { basePath } = publicConfig;

  // Created, renamed, deleted or left anywhere on the page: every list loads again.
  useEffect(() => changes.subscribe(restart), [changes, restart]);

  const setActive = useCallback(
    async (organizationId: string | null): Promise<OrganizationResult<null>> => {
      if (!enabled) return OFF;
      const outcome = await setActiveOrganization(organizationId);
      return outcome.ok ? { ok: true, value: null } : { ok: false, error: outcome.error };
    },
    [enabled, setActiveOrganization],
  );

  const create = useCallback(
    async (input: { readonly name: string; readonly slug: string; readonly imageUrl?: string | null }): Promise<OrganizationResult<CreatedOrganization>> => {
      if (!enabled) return OFF;
      const result = await createOrganization(getToken, basePath, input);
      if (result.ok) changes.changed();
      return result;
    },
    [enabled, getToken, basePath, changes],
  );

  return useMemo(
    () => ({
      isLoaded: isSignedIn && enabled ? value !== undefined || failed : isLoaded,
      failed,
      organizations: value?.organizations ?? NONE,
      canCreate: value?.canCreate ?? false,
      reload,
      setActive,
      create,
    }),
    [isSignedIn, enabled, value, isLoaded, failed, reload, setActive, create],
  );
}
