// SPDX-License-Identifier: MIT
// <Protect permission role> (ARC-0090, REQ-0152): shows its children only to a user whose role in the active
// organisation holds that permission, as GET /organizations/detail lists it, and, when role is given, whose role key is
// that role. It only hides UI: it protects nothing. The data and actions behind it must be checked on the server, with
// requireMembership or the routes' own checks. While the detail is loading, signed out, with no active organisation or
// with organisations off, it renders nothing.

import type { ReactNode } from "react";

import { useOrganization } from "../../hooks/useOrganization.js";

export interface ProtectProps {
  /** A permission the user's role must hold, such as "org:profile:manage" or an app's "reports:read". */
  readonly permission?: string;
  /** A role key the user must have in the active organisation, such as "admin". */
  readonly role?: string;
  readonly children?: ReactNode;
}

/** Its children when every condition given holds; nothing otherwise. With neither given, any member of the active organisation. */
export function Protect({ permission, role, children }: ProtectProps): ReactNode {
  const organization = useOrganization();
  if (!organization.isLoaded || organization.organization === null) return null;
  if (permission !== undefined && !organization.has(permission)) return null;
  if (role !== undefined && organization.role !== role) return null;
  return children;
}
