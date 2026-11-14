// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 ARC-0002 ARC-0009
// The GitHub provider against origins the caller names, for the fake-GitHub suites and an app's own tests. The public
// github() cannot be pointed anywhere; this entry can, and it is not part of the package root.

import { githubAt } from "../providers/index.js";
import type { OAuth2Provider } from "../providers/types.js";

/** The two origins the provider talks to. Both are required: each is an origin, https or http on a loopback host. */
export interface GithubTestingOrigins {
  /** Serves /login/oauth/*. */
  readonly loginBase: string;
  /** Serves /user. */
  readonly apiBase: string;
  /** As github()'s option: whether every sign-in asks for the account picker. On by default. */
  readonly selectAccount?: boolean;
}

/** Builds the same provider as github(), against the given origins. Throws a TypeError naming the option, never its value. */
export function githubForTesting(origins: GithubTestingOrigins): OAuth2Provider {
  return githubAt("githubForTesting", origins);
}
