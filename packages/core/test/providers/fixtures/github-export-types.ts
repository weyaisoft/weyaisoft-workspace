// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0059 ARC-0002 ARC-0009 TST-0060
// Compiled by export.test.ts, and it must compile without error: the root's github() takes no options, there is no
// public GithubOptions type, github() is a public Provider while the internal OAuth2Provider name is not exported, and
// githubForTesting needs both origins (the @ts-expect-error lines fail the build if any of that stops being true).

import * as root from "../../../src/index.js";
import { githubForTesting } from "../../../src/testing/index.js";

export const provider = root.github();
// @ts-expect-error github() takes no options
export const pointed = root.github({ apiBase: "http://127.0.0.1:1" });
// @ts-expect-error there is no public GithubOptions type
export type Gone = root.GithubOptions;
export const typed: root.Provider = root.github();
// @ts-expect-error the internal OAuth2Provider name is not exported; the public name is Provider
export type Hidden = root.OAuth2Provider;

export const testing = githubForTesting({ loginBase: "http://127.0.0.1:1", apiBase: "http://127.0.0.1:1" });
// @ts-expect-error both origins are required
export const missingLogin = githubForTesting({ apiBase: "http://127.0.0.1:1" });
// @ts-expect-error both origins are required
export const missingApi = githubForTesting({ loginBase: "http://127.0.0.1:1" });
