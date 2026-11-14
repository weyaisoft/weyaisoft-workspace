// SPDX-License-Identifier: MIT
// The organisation policy (ARC-0082): what the organisation operations decide by, built from the validated config by
// the code that calls them, because a flow reads no config. Roles map to their permissions only; a label is for people.

import type { OrganizationPolicy } from "../storage/operations.js";
import type { AuthConfig } from "./validate.js";

/** The policy of a validated config: each role's permissions, the creator's role, who may create, the admins and the bucket. */
export function organizationPolicy(config: AuthConfig): OrganizationPolicy {
  const { organizations } = config;
  const roles: Record<string, readonly string[]> = {};
  for (const key of Object.keys(organizations.roles)) {
    Object.defineProperty(roles, key, {
      value: Object.freeze([...(organizations.roles[key]?.permissions ?? [])]),
      enumerable: true,
      writable: false,
      configurable: false,
    });
  }
  const bucket = config.rateLimits.organization_create;
  return Object.freeze({
    roles: Object.freeze(roles),
    creatorRole: organizations.creatorRole,
    creation: organizations.creation,
    adminUserIds: Object.freeze([...config.admins.userIds]),
    createLimit: Object.freeze({ limit: bucket.limit, windowSeconds: bucket.windowSeconds }),
  });
}
