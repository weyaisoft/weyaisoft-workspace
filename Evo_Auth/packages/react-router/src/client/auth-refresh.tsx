// SPDX-License-Identifier: MIT
// AuthRefresh (ARC-0159): the root Layout renders it inside AuthProvider, and it keeps the server-rendered page in step
// with the provider. It renders nothing. The decisions (reload on an identity change, reload a hidden tab or revalidate a
// visible one when the session ends, revalidate when the active organisation changes, nothing while this tab's own
// sign-out navigates) are @evo-auth/react's useAuthTransitions; this file gives it React Router's revalidate, which runs
// the loaders again on the server, so a protected loader sends a signed-out tab to sign in. It needs a data router: the
// development server runs Node with --conditions=development, so Node and Vite load the same copy of react-router.

import { useAuthTransitions } from "@evo-auth/react";
import { type ReactNode, useCallback } from "react";
import { useRevalidator } from "react-router";

export function AuthRefresh(): ReactNode {
  const { revalidate } = useRevalidator();
  const refresh = useCallback(() => void revalidate(), [revalidate]);
  useAuthTransitions({ refresh });
  return null;
}
