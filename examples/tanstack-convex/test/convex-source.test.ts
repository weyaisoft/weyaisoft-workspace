// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 TST-0074
// A scan of the example's own source: registerRoutes is called once, the hooks and admin.ban are internal functions,
// the hooks declare their arguments with the package's validators, the invitation hook neither schedules, logs nor
// stores the link, nothing is public except the identity query, the organisation settings functions, each of which
// checks the settings permission with requireMembership before anything else, and the export, which asks for a recent
// confirmation of identity before anything else (review 16 section 18 point 6), neither the shared config nor its
// provider module reads an environment variable (Convex refuses a push whose auth config reads one that is not set),
// and no file imports the testing entry. The scan is by text because the generated api is a proxy at run time (TST-0074 checks the types).

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const SOURCE_FILE = /\.(ts|tsx|mts|js|jsx|mjs)$/;
// dist holds build output and the server tests' app copies, which other tests build and serve while this one runs.
const SKIPPED_FOLDERS = new Set(["node_modules", ".convex", "_generated", "test", "dist"]);

/** Source files under a folder of the example ("" is the whole example) without generated code, dependencies, the tests and build output, as [path relative to the example, code without comments]. base is the example folder. */
function sources(folder: string, base: string = root): [string, string][] {
  const found: [string, string][] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(join(base, directory), { withFileTypes: true })) {
      const relative = directory === "" ? entry.name : `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) walk(relative);
      } else if (SOURCE_FILE.test(entry.name)) {
        const code = readFileSync(join(base, relative), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        found.push([relative, code]);
      }
    }
  };
  walk(folder);
  return found;
}

const convex = sources("convex");
const shared = sources("shared");
const everything = sources("");
const code = (path: string): string => {
  const found = convex.find(([name]) => name === path);
  if (found === undefined) throw new Error(`${path} is missing from the example`);
  return found[1];
};

/** `export const name = constructor(` declarations of a file. */
function exportedFunctions(path: string): { name: string; constructor: string }[] {
  return [...code(path).matchAll(/export const (\w+) = (\w+)\(/g)].map((match) => ({ name: match[1]!, constructor: match[2]! }));
}

describe("the example's Convex source", () => {
  it("never reads build output or the server tests' app copies under dist", () => {
    // A scratch folder shaped like the example, with a copy under dist holding a file that would be a finding.
    const scratchRoot = fileURLToPath(new URL("../../../temp/", import.meta.url));
    mkdirSync(scratchRoot, { recursive: true });
    const scratch = mkdtempSync(join(scratchRoot, "source-scan-"));
    try {
      mkdirSync(join(scratch, "convex"));
      mkdirSync(join(scratch, "dist", "app-x", "convex"), { recursive: true });
      writeFileSync(join(scratch, "convex", "http.ts"), "registerRoutes(http);\n");
      writeFileSync(join(scratch, "dist", "app-x", "convex", "http.ts"), "registerRoutes(http);\n");
      expect(sources("", scratch).map(([path]) => path)).toEqual(["convex/http.ts"]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("calls registerRoutes once, in http.ts", () => {
    const calls = convex.flatMap(([path, text]) => [...text.matchAll(/\bregisterRoutes\(/g)].map(() => path));
    expect(calls).toEqual(["convex/http.ts"]);
  });

  it("passes every hook as an internal function reference, the invitation hook as an internal action", () => {
    const functions = exportedFunctions("convex/hooks.ts");
    expect(functions.map((fn) => `${fn.name}:${fn.constructor}`).sort()).toEqual([
      "onInvitationCreated:internalAction",
      "onSignIn:internalMutation",
      "onUserCreated:internalMutation",
      "onUserDeleted:internalMutation",
      "onUserUpdated:internalMutation",
      "recordInvitation:internalMutation",
    ]);
    const http = code("convex/http.ts");
    for (const name of ["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn", "onInvitationCreated"]) expect(http).toContain(`${name}: internal.hooks.${name}`);
    expect(http).not.toMatch(/\bapi\.hooks\b/);
  });

  it("delivers nothing from the invitation hook: it schedules nothing, logs nothing and passes on only the inviter", () => {
    const hooks = code("convex/hooks.ts");
    expect(hooks).not.toMatch(/\bscheduler\b|\bconsole\b/);
    // url appears once, in the hook's arguments; the handler takes only invitedBy.
    expect(hooks.match(/\burl\b/g)).toEqual(["url"]);
    expect(hooks).toMatch(/handler: async \(ctx, \{ invitedBy \}\) =>/);
    expect(hooks).toMatch(/ctx\.runMutation\(internal\.hooks\.recordInvitation, \{ invitedBy \}\)/);
  });

  it("defines admin.ban as an internalMutation and exports nothing else from admin.ts", () => {
    expect(exportedFunctions("convex/admin.ts")).toEqual([{ name: "ban", constructor: "internalMutation" }]);
  });

  it("makes the identity query, the organisation settings functions, the export and the development mailbox's list the only public functions", () => {
    const publicConstructors = new Set(["query", "mutation", "action", "httpAction"]);
    const exposed = convex.flatMap(([path]) =>
      exportedFunctions(path)
        .filter((fn) => publicConstructors.has(fn.constructor))
        .map((fn) => `${path}:${fn.name}`),
    );
    // devMailbox:list returns nothing except on a local backend in the development cookie mode (the next case).
    // account:exportData is the protected page's Export my data, an app action that asks for a recent confirmation
    // (review 16 section 18 point 6); it checks that first and returns only the caller's own name and id.
    expect(exposed.sort()).toEqual(["convex/account.ts:exportData", "convex/devMailbox.ts:list", "convex/settings.ts:get", "convex/settings.ts:save", "convex/whoami.ts:whoami"]);
  });

  it("checks a recent confirmation first in the export", () => {
    const account = code("convex/account.ts");
    const firstLines = [...account.matchAll(/handler: async \(ctx(?:, [^)]*)?\) => \{\s*([^;]*;)/g)].map((match) => match[1]);
    expect(firstLines).toEqual(["await requireRecentVerification(ctx, authConfig, { maxAgeSeconds: EXPORT_MAX_AGE_SECONDS });"]);
  });

  it("opens the development mailbox only on a local backend, checked first in send and list", () => {
    const mailbox = code("convex/devMailbox.ts");
    const firstLines = [...mailbox.matchAll(/handler: async \(ctx(?:, [^)]*)?\) => \{\s*([^;]*;)/g)].map((match) => match[1]);
    expect(firstLines).toEqual([
      'if (!localDevelopment()) throw new Error("the development mailbox works only on a local backend in the development cookie mode");',
      "await ctx.db.insert(\"devMailbox\", kept);",
      "if (!localDevelopment()) return [];",
    ]);
    // The cookie mode alone is not the guard: a cloud deployment made by npx convex dev has it too.
    expect(mailbox).toMatch(/if \(!authConfig\.cookies\.devMode\) return false;/);
    expect(mailbox).toMatch(/LOOPBACK_HOSTS\.has\(new URL\(process\.env\.CONVEX_CLOUD_URL \?\? ""\)\.hostname\)/);
  });

  it("checks the settings permission with requireMembership first in each settings function", () => {
    const settings = code("convex/settings.ts");
    const handlers = [...settings.matchAll(/handler: async \(ctx, \{ ([^}]*) \}\) => \{\s*([^;]*;)/g)].map((match) => match[2]);
    expect(handlers).toEqual([
      "await requireMembership(ctx, components.evoauth, organizationId, SETTINGS_PERMISSION, authConfig);",
      "await requireMembership(ctx, components.evoauth, organizationId, SETTINGS_PERMISSION, authConfig);",
    ]);
    const shared = sources("shared").find(([path]) => path === "shared/settings.ts")?.[1] ?? "";
    // A permission the default member role lacks and the default admin role holds.
    expect(shared).toMatch(/export const SETTINGS_PERMISSION = "org:profile:manage";/);
  });

  it("exposes no server API method but the ban", () => {
    for (const [path, text] of convex) {
      expect(text, path).not.toMatch(/\b(unbanUser|setPublicMetadata|setPrivateMetadata|listUsers|getUser|revokeSession|revokeAllSessions|deleteUserStart)\b/);
      if (path !== "convex/admin.ts") expect(text, path).not.toMatch(/\bbanUser\b/);
    }
  });

  it("declares every hook argument with the package's validators", () => {
    const hooks = code("convex/hooks.ts");
    expect(hooks.match(/user: evoUserValidator\b/g)).toHaveLength(4);
    expect(hooks.match(/sessionId: evoSessionIdValidator\b/g)).toHaveLength(1);
    expect(hooks.match(/organization: evoOrganizationValidator\b/g)).toHaveLength(1);
    // The invitation hook's other arguments are strings, which the package has no validator for; nothing else uses v.
    expect(hooks.match(/\bv\.\w+\(\)/g)).toEqual(["v.string()", "v.string()", "v.string()", "v.string()"]);
  });

  it("reads no environment variable in the shared config or its provider module", () => {
    expect(shared.map(([path]) => path).sort()).toEqual(["shared/auth-config.ts", "shared/export.ts", "shared/providers.ts", "shared/settings.ts"]);
    for (const [path, text] of shared) {
      expect(text, path).not.toMatch(/import\.meta\.env/);
      expect(text, path).not.toMatch(/\bprocess\b/);
    }
  });

  it("builds github() alone, and imports no file from the testing entry", () => {
    const providers = shared.find(([path]) => path === "shared/providers.ts")?.[1] ?? "";
    expect(providers).toMatch(/export const providers = \[github\(\)\];/);
    expect(everything.filter(([, text]) => /@evo-auth\/core\/testing/.test(text)).map(([path]) => path)).toEqual([]);
  });
});
