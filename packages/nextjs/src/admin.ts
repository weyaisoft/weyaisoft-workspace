// SPDX-License-Identifier: MIT
"use client";
// The entry point @evo-auth/nextjs/admin (review 19 section 17): a client module, so a server page can render the admin
// panel directly. @evo-auth/react/admin has no "use client" line and uses hooks, so a server page cannot import it. A
// separate entry keeps the admin code out of other pages' bundles. One named re-export, never export *: export * in a
// "use client" module of an installed package fails under webpack (review 19 section 12 point 9).

export { AdminPanel, type AdminPanelProps } from "@evo-auth/react/admin";
