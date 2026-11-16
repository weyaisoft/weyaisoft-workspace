// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 TST-0074
// .env.example lists every EVO_AUTH_* name the product defines. The product's list is its generated configuration
// reference, docs/reference/configuration.md, which `pnpm check:docs` keeps equal to the definition in core, so this
// test holds no second copy of the names. A variable the auth role requires is an empty assignment, and so is the
// proxy secret, which this example requires on both sides: without it the app server serves no page and proxies no
// request, and with it the deployment answers only requests that come through the proxy. Any other is commented out, so a copied template with
// its optional lines untouched still starts (fromEnv refuses an empty value).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** Variables the example requires beyond those the auth role requires. */
// The password pepper and the second factor's key too: the example has emailAuth.password and secondFactor.enabled on,
// and createAuth refuses to start without either then.
const REQUIRED_BY_EXAMPLE: ReadonlySet<string> = new Set(["EVO_AUTH_PROXY_SECRET", "EVO_AUTH_PASSWORD_PEPPER", "EVO_AUTH_SECOND_FACTOR_KEY"]);

/**
 * The ids of the providers the example's config lists, upper-cased as the reference's credential pattern
 * (EVO_AUTH_{ID}_CLIENT_ID and EVO_AUTH_{ID}_CLIENT_SECRET) writes them: the example signs in with github() only.
 */
const EXAMPLE_PROVIDER_IDS: readonly string[] = ["GITHUB"];

interface ProductVariable {
  readonly name: string;
  readonly requiredByAuth: boolean;
  /** True when the section carries the note that the command line writes the variable and .env.example leaves it out. */
  readonly commandLineOwned: boolean;
}

/**
 * Every `### \`EVO_AUTH_...\`` section of the reference, with whether its "Read by" line makes it required for role
 * auth and whether it carries the command line's note.
 */
function productVariables(): ProductVariable[] {
  const variables: ProductVariable[] = [];
  const reference = read("../../../docs/reference/configuration.md");
  const section = reference.slice(reference.indexOf("## Environment variables"));
  for (const part of section.split(/^### /m).slice(1)) {
    const name = /^`(EVO_AUTH_(?:\{ID\}_)?[A-Z0-9_]+)`/.exec(part)?.[1];
    const readBy = /^- Read by: (.*)$/m.exec(part)?.[1];
    if (name === undefined || readBy === undefined) throw new Error("the configuration reference has an environment variable section this test cannot read");
    // A provider credential pattern stands for one variable per provider the example configures.
    const names = name.includes("{ID}") ? EXAMPLE_PROVIDER_IDS.map((id) => name.replace("{ID}", id)) : [name];
    for (const each of names) {
      variables.push({
        name: each,
        requiredByAuth: readBy.includes("`auth` (required)"),
        commandLineOwned: /^- Note: the command line writes this variable/m.test(part),
      });
    }
  }
  return variables;
}

describe("the example's .env.example", () => {
  const lines = read("../.env.example").split("\n");
  const variables = productVariables();
  const listed = variables.filter((variable) => !variable.commandLineOwned);

  it("reads the product's list of variables", () => {
    expect(variables.length).toBeGreaterThan(0);
    expect(variables.some((variable) => variable.requiredByAuth)).toBe(true);
    expect(variables.some((variable) => !variable.requiredByAuth)).toBe(true);
  });

  it.each(listed)("lists $name in the form the example needs", ({ name, requiredByAuth }) => {
    expect(lines).toContain(requiredByAuth || REQUIRED_BY_EXAMPLE.has(name) ? `${name}=` : `# ${name}=`);
  });

  it("leaves out a variable the command line writes", () => {
    const owned = variables.filter((variable) => variable.commandLineOwned).map((variable) => variable.name);
    expect(owned).toContain("EVO_AUTH_STAGED_SIGNING_KEY");
    for (const name of owned) expect(lines.some((line) => line.includes(name))).toBe(false);
  });
});
