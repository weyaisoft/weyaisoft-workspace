// SPDX-License-Identifier: MIT
// The held token's vat claim, the session's last confirmation of identity in whole seconds, or null when the token
// carries none. AuthProvider provides it inside the package only: the Convex bridge gives Convex a new token fetcher when
// it changes, so a Convex function that reads the confirmation sees the new one at once (docs/convex.md, "Recent
// confirmation in your own functions"). It is not part of the public context.

import { createContext } from "react";

export const ConfirmationTimeContext = createContext<number | null>(null);
ConfirmationTimeContext.displayName = "EvoConfirmationTime";
