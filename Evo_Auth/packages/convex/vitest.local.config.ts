// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The local-backend suite (ARC-0025): run only by pnpm test:local-backend, never by the per-package unit scripts. Its files end in
// .check.ts, .harness.ts and .deploy.ts, which no vitest.config.ts includes. Three projects: the harness's own
// safeguards, which need no backend; the cases, which the global setup's backend serves; and the example app's push,
// which starts a backend of its own because a push replaces every function. One file at a time, on worker threads of this
// process, so the global setup's throwaway values stay in memory; the run stops at the first failure.

import { defineConfig } from "vitest/config";

const shared = {
  root: import.meta.dirname,
  environment: "node",
  pool: "threads",
  testTimeout: 600_000,
  hookTimeout: 600_000,
  teardownTimeout: 120_000,
} as const;

export default defineConfig({
  test: {
    fileParallelism: false,
    maxWorkers: 1,
    bail: 1,
    projects: [
      { test: { ...shared, name: "convex-local-backend-harness", include: ["test/local-backend/**/*.harness.ts"] } },
      {
        test: {
          ...shared,
          name: "convex-local-backend",
          include: ["test/local-backend/**/*.check.ts"],
          globalSetup: ["test/local-backend/harness/global-setup.ts"],
        },
      },
      { test: { ...shared, name: "convex-local-backend-example", include: ["test/local-backend/**/*.deploy.ts"] } },
    ],
  },
});
