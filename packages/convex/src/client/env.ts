// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0015 ARC-0031 IMP-0040
// The app's Convex environment, the one place this package names process.env. Convex fills it with the deployment's
// environment variables in the app's own functions and modules; a component never sees it (ARC-0015). Only core's
// fromEnv interprets the EVO_AUTH_* variables (ARC-0031). registerRoutes' HTTP action also lists the EVO_AUTH_*
// entries and compares their values with those its setup was built from, to know when to build it again; it reads
// them for that comparison only. When Convex analyses http.ts at push time this environment is empty.

import type { SecretsEnv } from "@evo-auth/core";

declare const process: { readonly env: SecretsEnv };

/** The deployment's environment variables, as fromEnv takes them. */
export function deploymentEnv(): SecretsEnv {
  return process.env;
}
