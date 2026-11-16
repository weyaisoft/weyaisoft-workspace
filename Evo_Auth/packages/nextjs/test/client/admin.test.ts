// SPDX-License-Identifier: MIT
// The admin entry's shape (review 19 section 17): a "use client" module with one named re-export from
// @evo-auth/react/admin, so a server page can render AdminPanel.

import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("the admin entry", () => {
  const source = readFileSync(fileURLToPath(new NodeURL("../../src/admin.ts", import.meta.url)), "utf8");

  it('starts with the licence header and then the "use client" directive, before any code', () => {
    expect(source).toMatch(/^\/\/ SPDX-License-Identifier: MIT\r?\n"use client";\r?\n/);
  });

  it("re-exports AdminPanel and its props by name, never with export *", () => {
    const code = source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    expect(code).not.toMatch(/export\s+\*/);
    expect(code).toMatch(/export\s*\{\s*AdminPanel,\s*type AdminPanelProps\s*\}\s*from\s*"@evo-auth\/react\/admin";/);
  });
});
