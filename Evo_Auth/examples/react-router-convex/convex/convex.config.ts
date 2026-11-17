// SPDX-License-Identifier: MIT
// Installs the evo-auth component (ARC-0024). Its tables live inside the component; the app never reads them.

import { defineApp } from "convex/server";
import evoauth from "@evo-auth/convex/convex.config";

const app = defineApp();
app.use(evoauth);
export default app;
