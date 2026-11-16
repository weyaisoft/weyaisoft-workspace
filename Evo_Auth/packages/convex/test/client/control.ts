// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// What a test case sets for the test app's functions, which run in the same JavaScript realm under convex-test: the hook
// that should throw, the server API the app's functions call, the config whoami hands getEvoIdentity, and the
// messages the app's email action received.

import type { AuthApi, AuthConfig, EmailMessage } from "@evo-auth/core";
import type { AuthApiCtx } from "../../src/client/index.js";

export const control: {
  /** The hook that writes its row and then throws, or null for none. */
  throwIn: string | null;
  /** The server API the app's functions use, made by the case with createAuthApi. */
  api: ((ctx: AuthApiCtx) => AuthApi) | null;
  /** The config whoami passes to getEvoIdentity. */
  config: AuthConfig | null;
  /** Every message the app's sendEmail action was given, oldest first. */
  mail: EmailMessage[];
  /** The config the app's email job action runs with: the case's, set by createWorld. */
  emailConfig: AuthConfig | null;
  /** Every component call the app's reseal action made, with its argument object and its answer, oldest first. */
  resealCalls: { kind: "query" | "mutation"; args: Record<string, unknown>; answer: unknown }[];
} = { throwIn: null, api: null, config: null, mail: [], emailConfig: null, resealCalls: [] };

export function resetControl(): void {
  control.throwIn = null;
  control.api = null;
  control.config = null;
  control.mail = [];
  control.emailConfig = null;
  control.resealCalls = [];
}
