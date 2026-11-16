// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 TST-0049
// The boundary cases of TST-0049 (ARC-0015 condition 2): nothing exported from the package's entries gives a caller the
// convex storage adapter or any of exchangeRefresh, signOut, reverifyStart or completeSignIn, at run time and by type
// (the TypeScript compiler, hidden, over two fixtures); the entry's exact export list, its three hook validators Convex
// validators and evoUserValidator typed as core's UserDoc (a third fixture); the package's exports map names only its two entries; the lint
// rule that keeps the four and the adapter inside http-actions.ts and storage-adapter.ts covers those two files and the
// client sources pass it; and request metadata is read only by the HTTP action and interpreted only by
// convexClientAddress.
// @vitest-environment node

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const repoRoot = join(packageRoot, "..", "..");
const clientDir = join(packageRoot, "src", "client");
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const require = createRequire(import.meta.url);

const PUBLIC_FUNCTIONS = ["authConfigProvider", "convexClientAddress", "createAuthApi", "createEmailJob", "createSecondFactorReseal", "getEvoIdentity", "hasPermission", "registerRoutes", "requireMembership", "requireRecentVerification"];
const PUBLIC_VALIDATORS = ["evoEmailMessageValidator", "evoOrganizationValidator", "evoSessionIdValidator", "evoUserValidator"];
const FOUR = ["exchangeRefresh", "signOut", "reverifyStart", "completeSignIn"];

function clientSources(): Map<string, string> {
  const sources = new Map<string, string>();
  for (const file of readdirSync(clientDir)) if (file.endsWith(".ts")) sources.set(file, readFileSync(join(clientDir, file), "utf8"));
  return sources;
}

/** The source without its comments, so only code is searched. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function typecheck(file: string): { status: number | null; output: string } {
  const tsc = join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
  const result = spawnSync(
    process.execPath,
    [
      tsc,
      "--ignoreConfig",
      "--noEmit",
      "--strict",
      "--target", "ES2022",
      "--module", "NodeNext",
      "--moduleResolution", "NodeNext",
      "--lib", "ES2022,DOM",
      "--types", "",
      "--skipLibCheck",
      "--noUncheckedIndexedAccess",
      "--verbatimModuleSyntax",
      file,
    ],
    { cwd: fixtures, encoding: "utf8", windowsHide: true, timeout: 180_000 },
  );
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

describe("the package's public surface", () => {
  it("exports from the client entry exactly the ten public functions and the four validators (three for hooks, one for the email sender), and no storage adapter", async () => {
    const entry = (await import("../../src/client/index.js")) as Record<string, unknown>;
    expect(Object.keys(entry).sort()).toEqual([...PUBLIC_FUNCTIONS, ...PUBLIC_VALIDATORS].sort());
    for (const name of PUBLIC_FUNCTIONS) expect(typeof entry[name]).toBe("function");
    for (const name of PUBLIC_VALIDATORS) {
      const validator = entry[name] as { readonly isConvexValidator?: unknown };
      expect(typeof validator).toBe("object");
      expect(validator.isConvexValidator).toBe(true);
    }
    for (const name of [...FOUR, "createStorageAdapter"]) expect(name in entry).toBe(false);
  });

  it("types evoUserValidator as core's UserDoc in both directions, and not as the server API's AuthApiUser", () => {
    const clean = typecheck("validator-types.ts");
    expect(clean.output).toBe("");
    expect(clean.status).toBe(0);
  }, 180_000);

  it("names only the client entry and convex.config in its exports map, with no pattern, and convex.config exports only the component", async () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { exports: Record<string, Record<string, string>> };
    expect(manifest.exports).toEqual({
      ".": { types: "./dist/client/index.d.ts", default: "./dist/client/index.js" },
      "./convex.config": { types: "./dist/component/convex.config.d.ts", default: "./dist/component/convex.config.js" },
    });
    const config = (await import("../../src/component/convex.config.js")) as Record<string, unknown>;
    expect(Object.keys(config)).toEqual(["default"]);
  });

  it("gives createAuthApi's server API none of the four by type, and exports no storage adapter by type", () => {
    const clean = typecheck("api-types.ts");
    expect(clean.output).toBe("");
    expect(clean.status).toBe(0);
  }, 180_000);

  it("fails the control fixture, which reads completeSignIn from the server API, with exactly that one error", () => {
    const control = typecheck("api-control.ts");
    expect(control.status).not.toBe(0);
    expect(control.output).toMatch(/api-control\.ts\(\d+,\d+\): error TS2339: Property 'completeSignIn' does not exist on type 'AuthApi/);
    expect(control.output.match(/error TS\d+/g)?.length).toBe(1);
  }, 180_000);
});

describe("the component-reach lint rule", () => {
  it("lets only http-actions.ts import the storage adapter and only it and storage-adapter.ts reference the four", () => {
    const config = JSON.parse(readFileSync(join(repoRoot, ".oxlintrc.json"), "utf8")) as { overrides: { files: string[]; rules: Record<string, unknown> }[] };
    const importAllowed = config.overrides.filter((entry) => entry.files.some((file) => file.includes("packages/convex/src/client/")) && "no-restricted-imports" in entry.rules);
    expect(importAllowed.flatMap((entry) => entry.files.filter((file) => file.includes("src/client/")))).toEqual(["**/packages/convex/src/client/http-actions.ts"]);
    const propertiesOff = config.overrides.filter((entry) => entry.rules["no-restricted-properties"] === "off" && entry.files.some((file) => file.includes("packages/convex/src/client/")));
    expect(propertiesOff.flatMap((entry) => entry.files.filter((file) => file.includes("src/client/"))).sort()).toEqual([
      "**/packages/convex/src/client/http-actions.ts",
      "**/packages/convex/src/client/storage-adapter.ts",
    ]);
    const restricted = config.overrides.find((entry) => entry.files.includes("**/packages/convex/src/**") && Array.isArray(entry.rules["no-restricted-properties"]));
    expect(restricted).toBeDefined();
    const rules = (restricted as { rules: Record<string, unknown> }).rules["no-restricted-properties"] as unknown[];
    const properties = rules.slice(1).map((rule) => (rule as { property: string }).property);
    expect(properties.sort()).toEqual([...FOUR].sort());
  });

  it("finds nothing to report in the client sources", () => {
    const oxlintPackage = require.resolve("oxlint/package.json");
    const bin = (JSON.parse(readFileSync(oxlintPackage, "utf8")) as { bin: string | Record<string, string> }).bin;
    const script = join(dirname(oxlintPackage), typeof bin === "string" ? bin : (bin["oxlint"] as string));
    const result = spawnSync(process.execPath, [script, "-c", ".oxlintrc.json", "-f", "json", "packages/convex/src/client"], {
      cwd: repoRoot,
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
    });
    const report = JSON.parse(result.stdout) as { diagnostics: unknown[]; number_of_files: number };
    expect(report.number_of_files).toBe(clientSources().size);
    expect(report.diagnostics).toEqual([]);
    expect(result.status).toBe(0);
  }, 120_000);

  it("keeps the adapter's import in http-actions.ts and the four in storage-adapter.ts", () => {
    for (const [file, source] of clientSources()) {
      const body = code(source);
      expect(body.includes("./storage-adapter.js")).toBe(file === "http-actions.ts");
      for (const name of FOUR) {
        if (file !== "storage-adapter.ts") expect(new RegExp(`\\b${name}\\b`).test(body)).toBe(false);
      }
    }
  });
});

describe("request metadata", () => {
  it("is read only by the HTTP action and its address interpreted only by convexClientAddress", () => {
    for (const [file, source] of clientSources()) {
      const body = code(source);
      expect(body.includes("getRequestMetadata")).toBe(file === "http-actions.ts");
      expect(/\.ip\b/.test(body)).toBe(file === "address.ts");
    }
  });
});
