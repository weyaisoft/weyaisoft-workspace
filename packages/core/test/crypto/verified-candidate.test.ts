// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0056 REQ-0075 TST-0038
// TST-0038's type test: VerifiedCandidate cannot be constructed outside verifyRefresh. Runs the TypeScript
// compiler (hidden) over two fixtures: the forgeries must all be type errors, and the control must fail.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");

function typecheck(file: string): { status: number | null; output: string } {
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
    { cwd: fixtures, encoding: "utf8", windowsHide: true, timeout: 120_000 },
  );
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

describe("VerifiedCandidate (node)", () => {
  it("cannot be constructed outside verifyRefresh", () => {
    const result = typecheck("candidate-forgery.ts");
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 120_000);

  it("is rejected by the compiler when a forgery is not marked as expected to fail", () => {
    const result = typecheck("candidate-control.ts");
    expect(result.status).not.toBe(0);
    // The brand itself must be the reason: TS2741, the [verified] property missing from the literal.
    expect(result.output).toMatch(/candidate-control\.ts\(\d+,\d+\): error TS2741: Property '\[verified\]' is missing/);
  }, 120_000);
});
