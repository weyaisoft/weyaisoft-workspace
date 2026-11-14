// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0060 REQ-0071 TST-0052
// The fixture config evo-auth check loads in TST-0052, written as an app writes it: one module that imports the
// package by name. Inside packages/core the name resolves to the package itself (its exports map, so the built dist),
// which is what a fresh clone has after a build. The tests replace the publicUrl's port with the port of the local
// JWKS server they start, and may switch the development cookie mode off; every secret lives in an env file the
// test writes for one run and removes.
import { github, validateConfig } from "@evo-auth/core";

export default validateConfig({
  publicUrl: "http://127.0.0.1:3000/auth",
  cookies: { devMode: true },
  providers: [github()],
});
