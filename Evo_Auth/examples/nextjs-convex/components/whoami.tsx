// SPDX-License-Identifier: MIT
"use client";
// The signed-in user as a Convex function sees them: the whoami query, which reads the identity of the access token the
// client sends. Skipped until Convex has accepted the token, so the query never runs signed out and the server render,
// where Convex auth is still loading, opens no connection.

import { useConvexAuth, useQuery } from "convex/react";
import type { ReactNode } from "react";

import { api } from "../convex/_generated/api";

export function Whoami(): ReactNode {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const identity = useQuery(api.whoami.whoami, isAuthenticated ? {} : "skip");
  if (isLoading || (isAuthenticated && identity === undefined)) return <p className="muted">Loading…</p>;
  if (!isAuthenticated || identity === null || identity === undefined) return <p>Convex did not accept the sign-in.</p>;
  return (
    <dl className="facts">
      <dt>Name</dt>
      <dd>{identity.name}</dd>
      <dt>User id</dt>
      <dd>{identity.userId}</dd>
    </dl>
  );
}
