// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The browser layer of ARC-0025 (REQ-0035): Playwright in Chromium, Firefox and WebKit, always headless. For each
// browser there is a cookie-probe project (tests/acceptance/cookies, TST-0072) and an acceptance project
// (tests/acceptance apart from setup and cookies) that depends on one setup project running
// tests/acceptance/app/**/*.setup.ts. The global setup refuses to start while an earlier run's process is still
// running and builds core; the global teardown confirms that no process the run started remains.

import { defineConfig, devices } from "@playwright/test";
import type { NextExample } from "./tests/acceptance/app/nextjs-convex-stack.js";
import type { RouterExample } from "./tests/acceptance/app/react-router-convex-stack.js";

const BROWSERS = [
  { name: "chromium", device: devices["Desktop Chrome"] },
  { name: "firefox", device: devices["Desktop Firefox"] },
  { name: "webkit", device: devices["Desktop Safari"] },
] as const;

/**
 * The Next.js spec files the Convex example's projects run: the server actions, sign-in, session and admin cases, and
 * the screenshots (which skip themselves unless EVO_NEXT_SHOTS names a folder).
 */
const NEXT_CONVEX_SPECS = [
  "**/nextjs-actions.spec.ts",
  "**/nextjs-signin.spec.ts",
  "**/nextjs-session.spec.ts",
  "**/nextjs-usernames-admin.spec.ts",
  "**/nextjs-shots.spec.ts",
];

/**
 * The React Router spec files the Convex example's projects run: the sign-in and session cases, and the screenshots (which
 * skip themselves unless EVO_RR_SHOTS names a folder).
 */
const RR_CONVEX_SPECS = ["**/react-router-signin.spec.ts", "**/react-router-session.spec.ts", "**/react-router-convex.spec.ts", "**/react-router-shots.spec.ts"];

/**
 * The cases of those files that do not apply to examples/react-router-convex (TST-0247), left out of its projects by title:
 * the basename and nginx setups, which rewrite the example's config and server (the Convex stack runs the production and
 * development setups only), and the two cases on the users page, which the Convex example swaps for the organisation and
 * settings pages.
 */
const RR_CONVEX_NOT_APPLICABLE = /under a basename|@nginx|RedirectToSignIn/;

export default defineConfig<object, { nextExample: NextExample; routerExample: RouterExample }>({
  testDir: "tests/acceptance",
  outputDir: "test-results",
  globalSetup: "./tests/acceptance/setup/global-setup.ts",
  globalTeardown: "./tests/acceptance/setup/global-teardown.ts",
  forbidOnly: true,
  fullyParallel: false,
  // One worker for the whole run: the browsers' probe legs run one after another.
  workers: 1,
  retries: 0,
  // The list reporter only: the HTML reporter can open a browser window to show its report.
  reporter: [["list"]],
  use: { headless: true, trace: "off", video: "off", screenshot: "off" },
  projects: [
    ...BROWSERS.map(({ name }) => ({
      name: `cookies-${name}`,
      testDir: "tests/acceptance/cookies",
      // A flaky probe result is a result to understand, not one to retry away.
      retries: 0,
      timeout: 300_000,
      use: { browserName: name, headless: true },
    })),
    {
      name: "acceptance-setup",
      testDir: "tests/acceptance/app",
      testMatch: "**/*.setup.ts",
      use: { headless: true },
    },
    ...BROWSERS.map(({ name, device }) => ({
      name: `acceptance-${name}`,
      testDir: "tests/acceptance",
      testIgnore: ["setup/**", "cookies/**", "**/*.setup.ts"],
      dependencies: ["acceptance-setup"],
      use: { ...device, browserName: name, headless: true },
    })),
    // The Next.js spec files that run against the Convex example too (IMP-0124): the same files, in a project of their own
    // per browser whose stack is examples/nextjs-convex and its local Convex backend (nextjs-convex-stack.ts). The
    // acceptance projects above run the same files against examples/nextjs-server. Select one example with its projects,
    // never both in one run: the two stacks share the app's port.
    ...BROWSERS.map(({ name, device }) => ({
      name: `acceptance-nextjs-convex-${name}`,
      testDir: "tests/acceptance",
      testMatch: NEXT_CONVEX_SPECS,
      dependencies: ["acceptance-setup"],
      use: { ...device, browserName: name, headless: true, nextExample: "convex" as const },
    })),
    // The React Router spec files that run against the Convex example too (IMP-0127): the same files, in a project of their
    // own per browser whose stack is examples/react-router-convex and its local Convex backend
    // (react-router-convex-stack.ts). The acceptance projects above run the same files against examples/react-router-server.
    // Select one example with its projects, never both in one run: the two stacks share the app's port.
    ...BROWSERS.map(({ name, device }) => ({
      name: `acceptance-react-router-convex-${name}`,
      testDir: "tests/acceptance",
      testMatch: RR_CONVEX_SPECS,
      grepInvert: RR_CONVEX_NOT_APPLICABLE,
      dependencies: ["acceptance-setup"],
      use: { ...device, browserName: name, headless: true, routerExample: "convex" as const },
    })),
  ],
});
