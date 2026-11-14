// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0007 ARC-0023 IMP-0017
// --convex (ARC-0023): sets variables on the Convex deployment through the project's own Convex command line. The
// value goes to `convex env set NAME` on standard input, which that command reads when standard input is not a
// terminal, so it never appears in the child's arguments or the process list. The Convex command line is started
// with the running Node and its script path, hidden and without a shell. Its standard output and standard error are
// passed on with these replaced by [redacted]: each value as given; each value JSON-escaped (what JSON.stringify puts
// between the quotes); and, for a value that parses as JSON, every string inside it of eight characters or more, at
// any depth (a private key's d, x and y among them). Anything else the child prints is passed on as it is. This
// module reads no environment variable and no deployment credential: the Convex command line finds its own deployment.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { runHidden } from "./child.js";
import { Refusal } from "./key-file.js";

/** The script of the Convex command line installed in the project at `cwd`, or a refusal saying how to get it. */
export function convexCli(cwd: string): string {
  try {
    const manifestPath = createRequire(join(cwd, "package.json")).resolve("convex/package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { bin?: unknown };
    const bin = typeof manifest.bin === "string" ? manifest.bin : (manifest.bin as { convex?: unknown } | undefined)?.convex;
    if (typeof bin === "string") return join(dirname(manifestPath), bin);
  } catch {
    // Reported below.
  }
  throw new Refusal("--convex needs the convex package installed in this project. Install it (npm install convex), then run the command again.");
}

/** The shortest string inside a JSON value that is hidden on its own. */
const MIN_INNER_STRING = 8;

function innerStrings(value: unknown, into: Set<string>): void {
  if (typeof value === "string") {
    if (value.length >= MIN_INNER_STRING) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) innerStrings(item, into);
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) innerStrings(item, into);
  }
}

/** Every form of the values that is hidden in the child's output, longest first so a longer form is replaced whole. */
function hiddenForms(values: readonly string[]): string[] {
  const forms = new Set<string>();
  for (const value of values) {
    forms.add(value);
    forms.add(JSON.stringify(value).slice(1, -1));
    try {
      innerStrings(JSON.parse(value), forms);
    } catch {
      // Not JSON: the value and its escaped form are enough.
    }
  }
  forms.delete("");
  return [...forms].sort((a, b) => b.length - a.length);
}

/** The child's output with every hidden form of the values replaced by [redacted]; the rest is unchanged. */
export function redactValues(text: string, values: readonly string[]): string {
  let out = text;
  for (const form of hiddenForms(values)) out = out.split(form).join("[redacted]");
  return out;
}

/**
 * Sets each variable on the Convex deployment, one `convex env set NAME` per variable with the value on standard
 * input. Returns the names that could not be set; the caller says what to do about them.
 */
export function setOnConvex(
  cli: string,
  cwd: string,
  variables: ReadonlyMap<string, string>,
  print: (text: string) => void,
): string[] {
  const values = [...variables.values()];
  const failed: string[] = [];
  for (const [name, value] of variables) {
    const result = runHidden(process.execPath, [cli, "env", "set", name], cwd, value);
    const output = redactValues(`${result.stdout}${result.stderr}`, values).trim();
    if (output !== "") print(output);
    if (result.status !== 0) failed.push(name);
  }
  return failed;
}
