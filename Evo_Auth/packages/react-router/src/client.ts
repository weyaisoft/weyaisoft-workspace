// SPDX-License-Identifier: MIT
// The entry point @evo-auth/react-router/client (ARC-0159): AuthRefresh and useFreshFetcher, and nothing else. Framework
// mode is not React Server Components, so no "use client" directive is needed; the app imports the components and the
// provider from @evo-auth/react itself.

export { AuthRefresh } from "./client/auth-refresh.js";
export { useFreshFetcher } from "./client/use-fresh-fetcher.js";
