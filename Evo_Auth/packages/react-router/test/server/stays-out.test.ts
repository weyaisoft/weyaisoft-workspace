// @vitest-environment node
// SPDX-License-Identifier: MIT
// TST-0241, what stays out (REQ-0232): no export or setting of the package is for React Server Components mode, SPA,
// Data or Declarative mode, react-router-serve, React Router 7, Remix 2, another adapter or the Edge runtime; and the
// guide, docs/react-router.md, lists each of them with its reason and names what stays unproven.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import * as client from "../../src/client.js";
import * as server from "../../src/index.js";

const guide = readFileSync(fileURLToPath(new URL("../../../../docs/react-router.md", import.meta.url)), "utf8");

/** The text of one ## section of the guide, up to the next ## heading. */
function section(title: string): string {
  const start = guide.indexOf(`\n## ${title}\n`);
  if (start < 0) throw new Error(`the guide has no section "${title}"`);
  const next = guide.indexOf("\n## ", start + 1);
  return guide.slice(start, next < 0 ? undefined : next);
}

describe("what stays out", () => {
  it("is in no export of either entry, nor in createEvoAuth's options", () => {
    const names = [...Object.keys(server), ...Object.keys(client)];
    for (const name of names) expect(name).not.toMatch(/rsc|server ?component|spa|declarative|serve|remix|v7|cloudflare|deno|edge|adapter/i);
    const options = readFileSync(fileURLToPath(new URL("../../src/server/create-evo-auth.ts", import.meta.url)), "utf8");
    const declared = /export interface EvoAuthOptions \{([\s\S]*?)\n\}/.exec(options)?.[1] ?? "";
    expect([...declared.matchAll(/readonly (\w+)\??:/g)].map((match) => match[1])).toEqual(["target", "secrets", "policy"]);
  });

  it("is listed in the guide, each with its reason", () => {
    const out = section("What stays out");
    for (const item of [
      /React Server Components mode:\*\* it is unstable/,
      /SPA mode \(`ssr: false`\), Data mode and Declarative mode:\*\* they have no server to hold the cookies/,
      /`react-router-serve` as a source of the client address:\*\* it gives the app none/,
      /React Router 7 and Remix 2/,
      /Cloudflare, Deno and the other adapters:\*\* Node only/,
      /The Edge runtime/,
    ]) {
      expect(out).toMatch(item);
    }
  });

  it("names in the guide what stays unproven", () => {
    const proof = section("What the tests prove, and what they do not");
    expect(proof).toMatch(/a real deployment \(a public host, HTTP\/2, a real certificate\)/);
    expect(proof).toMatch(/back-forward cache in Firefox and WebKit/);
    expect(proof).toMatch(/a really hidden WebKit tab by hand/);
  });
});
