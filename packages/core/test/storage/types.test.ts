// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039's type tests: runs the TypeScript compiler (hidden) over two fixtures. The first must compile clean: every
// operation has its exact arguments and outcome, the in-memory adapter is a Storage, and an object literal
// { generation, nonceHash } is refused where a VerifiedCandidate is expected. The second must fail on those forgeries.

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
    { cwd: fixtures, encoding: "utf8", windowsHide: true, timeout: 180_000 },
  );
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

describe("storage types", () => {
  it("pin every operation, accept the in-memory adapter as Storage and refuse a forged candidate", () => {
    const result = typecheck("storage-types.ts");
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 180_000);

  it("fail when a forgery is not marked as expected to fail", () => {
    const result = typecheck("storage-control.ts");
    expect(result.status).not.toBe(0);
    // The brand is the reason: the [verified] property missing, in a declaration and in an operation's argument.
    expect(result.output).toMatch(/storage-control\.ts\(\d+,\d+\): error TS2741: Property '\[verified\]' is missing/);
    expect(result.output.match(/error TS\d+:.*\[verified\]/g)?.length).toBe(2);
  }, 180_000);
});
