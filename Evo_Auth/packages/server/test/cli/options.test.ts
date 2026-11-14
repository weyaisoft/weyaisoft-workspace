// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (the options file): the one loader every evo-auth-server command uses reads a good file, resolves a relative
// database path against the file's own folder, and refuses a file that is missing, cannot be loaded or has a member
// that is wrong, naming the member and never the value it holds.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPTIONS_FILE, loadServerOptions, newFolder } from "./support.js";

function writeOptions(dir: string, source: string, name = OPTIONS_FILE): void {
  writeFileSync(join(dir, name), source);
}

describe("loading the server options file", () => {
  it("reads every member of a full file", async () => {
    const dir = newFolder();
    writeOptions(
      dir,
      `export default {
        config: { publicUrl: "http://localhost:3000/auth" },
        database: { path: "./data/auth.sqlite" },
        listen: { host: "0.0.0.0", port: 8080, public: true },
        trustedProxies: ["10.0.0.1"],
        webhooks: [{ id: "app", url: "https://app.example.com/hook" }],
        hooks: { onUserCreated: () => undefined },
      };`,
    );
    const loaded = await loadServerOptions(dir);
    expect(loaded.shown).toBe(OPTIONS_FILE);
    expect(loaded.file).toBe(join(dir, OPTIONS_FILE));
    expect(loaded.options.listen).toEqual({ host: "0.0.0.0", port: 8080, public: true });
    expect(loaded.options.trustedProxies).toEqual(["10.0.0.1"]);
    expect(loaded.options.webhooks).toEqual([{ id: "app", url: "https://app.example.com/hook" }]);
    expect(typeof loaded.options.hooks?.["onUserCreated"]).toBe("function");
    expect(loaded.databasePath).toBe(join(dir, "data", "auth.sqlite"));
  });

  it("takes the file --options names, and resolves its database path against that file's folder", async () => {
    const dir = newFolder();
    mkdirSync(join(dir, "deploy"));
    writeOptions(join(dir, "deploy"), `export default { config: {}, database: { path: "auth.sqlite" }, listen: { port: 3000 } };`, "prod.mjs");
    const loaded = await loadServerOptions(dir, join("deploy", "prod.mjs"));
    expect(loaded.shown).toBe(join("deploy", "prod.mjs"));
    expect(loaded.databasePath).toBe(join(dir, "deploy", "auth.sqlite"));
  });

  it("refuses a file that does not exist, naming it and the command that writes one", async () => {
    await expect(loadServerOptions(newFolder())).rejects.toThrow(
      "The server options file evo-auth.server.mjs does not exist. Run evo-auth init --server to write one, or name another with --options <file>.",
    );
  });

  it("refuses a file that cannot be loaded, with the error's name and not its message", async () => {
    const dir = newFolder();
    writeOptions(dir, `export default { config: {}, database: { path: "a" }, listen: { port: 3000 }; // a stray semicolon`);
    // Node names it SyntaxError; the test runner's module loader wraps it, so only the shape of the message is fixed.
    const error = await loadServerOptions(dir).then(
      () => null,
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toMatch(/^The server options file evo-auth\.server\.mjs could not be loaded \(\w+\)\. Run node evo-auth\.server\.mjs to see why\.$/);
    expect(error?.message).not.toContain("stray");
  });

  it("refuses a module with no default export", async () => {
    const dir = newFolder();
    writeOptions(dir, `export const listen = { port: 3000 };`);
    await expect(loadServerOptions(dir)).rejects.toThrow("evo-auth.server.mjs: the module has no default export; export default the options object.");
  });

  const valid = `config: {}, database: { path: "a.sqlite" }, listen: { port: 3000 }`;
  const wrong: readonly [string, string, string][] = [
    ["a default export that is not an object", `export default 42;`, "the default export must be an object."],
    ["an unknown member", `export default { ${valid}, secretKey: "x" };`, "secretKey is not an option; the options are config, database, listen, trustedProxies, webhooks, hooks."],
    ["no config", `export default { database: { path: "a" }, listen: { port: 3000 } };`, "config must be the object core's validateConfig returns."],
    ["no database", `export default { config: {}, listen: { port: 3000 } };`, "database must be { path }."],
    ["an empty database path", `export default { config: {}, database: { path: "" }, listen: { port: 3000 } };`, "database.path must be the path of the SQLite file."],
    ["an unknown database member", `export default { config: {}, database: { path: "a", wal: false }, listen: { port: 3000 } };`, "database.wal is not an option; the options are path."],
    ["no listen", `export default { config: {}, database: { path: "a" } };`, "listen must be { host?, port, public? }."],
    ["no port", `export default { config: {}, database: { path: "a" }, listen: { host: "127.0.0.1" } };`, "listen.port must be a whole number from 1 to 65535."],
    ["a port of zero", `export default { config: {}, database: { path: "a" }, listen: { port: 0 } };`, "listen.port must be a whole number from 1 to 65535."],
    ["a port above 65535", `export default { config: {}, database: { path: "a" }, listen: { port: 65536 } };`, "listen.port must be a whole number from 1 to 65535."],
    ["a port that is text", `export default { config: {}, database: { path: "a" }, listen: { port: "3000" } };`, "listen.port must be a whole number from 1 to 65535."],
    ["a host that is not text", `export default { config: {}, database: { path: "a" }, listen: { port: 3000, host: 1 } };`, "listen.host must be a host name or address."],
    ["a public that is not true or false", `export default { config: {}, database: { path: "a" }, listen: { port: 3000, public: "yes" } };`, "listen.public must be true or false."],
    ["trustedProxies that is not a list of strings", `export default { ${valid}, trustedProxies: [1] };`, "trustedProxies must be a list of IP addresses, each a string."],
    ["webhooks that is not a list", `export default { ${valid}, webhooks: {} };`, "webhooks must be a list of { id, url, events? }."],
    ["a webhook with no url", `export default { ${valid}, webhooks: [{ id: "app" }] };`, "webhooks[0].url must be a non-empty string."],
    ["a webhook with a secret member", `export default { ${valid}, webhooks: [{ id: "app", url: "https://a.example", secret: "x" }] };`, "webhooks[0].secret is not an option; the options are id, url, events."],
    ["hooks that are not functions", `export default { ${valid}, hooks: { onUserCreated: "nope" } };`, "hooks.onUserCreated must be a function."],
  ];
  for (const [what, source, message] of wrong) {
    it(`refuses ${what}, naming the member`, async () => {
      const dir = newFolder();
      writeOptions(dir, source);
      await expect(loadServerOptions(dir)).rejects.toThrow(`evo-auth.server.mjs: ${message}`);
    });
  }

  it("never prints the value of the member that is wrong", async () => {
    const dir = newFolder();
    const value = `value-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    writeOptions(dir, `export default { config: {}, database: { path: "a" }, listen: { port: ${JSON.stringify(value)} } };`);
    const error = await loadServerOptions(dir).then(
      () => null,
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toContain("listen.port");
    expect(error?.message).not.toContain(value);
  });
});
