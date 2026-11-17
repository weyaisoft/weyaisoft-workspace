// SPDX-License-Identifier: MIT
// Tells Convex to accept evo-auth's access tokens: the provider entry reads the public key set from the deployment's
// environment (ARC-0024).

import { authConfigProvider } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config";

export default { providers: [authConfigProvider(authConfig)] };
