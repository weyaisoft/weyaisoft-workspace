// SPDX-License-Identifier: MIT
// The email job (review 15 section 5): the app's own action that decides whether a sign-in code and link are sent and
// sends them, after POST /email/sign-in/code has answered. It is one line here and one option of registerRoutes in
// http.ts (emailJob: internal.auth.emailJob), as the Convex guide shows.

import { createEmailJob } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config.js";
import { components } from "./_generated/api.js";

export const emailJob = createEmailJob(components.evoauth, { config: authConfig });
