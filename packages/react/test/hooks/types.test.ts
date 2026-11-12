// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050's type cases: runs the TypeScript compiler (hidden) over fixtures. The first must compile clean: publicMetadata
// is typed by the app, the exported result types are nameable, and the response types match a hand-written copy of core's
// MeBody, SessionsBody and SessionListEntry. The second must fail, so the check is not vacuous.
// @vitest-environment node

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
      "--jsx", "react-jsx",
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

describe("hook types", () => {
  it("publicMetadata takes the app's type, the result types can be named, and the response types match core's", () => {
    const result = typecheck("hooks-accept.ts");
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  });

  it("refuses publicMetadata used as a type the app did not give", () => {
    const result = typecheck("hooks-refuse.ts");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("hooks-refuse.ts");
    expect(result.output).toContain("Type 'string' is not assignable to type 'number'");
  });
});
