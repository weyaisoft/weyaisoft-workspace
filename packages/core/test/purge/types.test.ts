// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076's type tests: runs the TypeScript compiler (hidden) over two fixtures. The first must compile clean:
// recordEvent's event type has no sessionId, recordSessionEvent needs one, and recordSessionEvent is a member of none of
// Operations, the flows object and Storage. The second must fail on each of those calls left unmarked.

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

describe("the types of the two event writers", () => {
  it("give recordEvent no sessionId, require one of recordSessionEvent, and keep recordSessionEvent out of every operation list", () => {
    const result = typecheck("session-event-types.ts");
    expect(result.output).toBe("");
    expect(result.status).toBe(0);
  }, 180_000);

  it("fail on a sessionId passed to recordEvent and on a recordSessionEvent call without one", () => {
    const result = typecheck("session-event-control.ts");
    expect(result.status).not.toBe(0);
    // sessionId is the reason each time: unknown to recordEvent's event, twice, and missing from recordSessionEvent's.
    expect(result.output.match(/error TS2353: Object literal may only specify known properties, and 'sessionId' does not exist/g)?.length).toBe(2);
    expect(result.output).toMatch(/error TS2345:[\s\S]*Property 'sessionId' is missing/);
    expect(result.output.match(/error TS\d+/g)?.length).toBe(3);
  }, 180_000);
});
