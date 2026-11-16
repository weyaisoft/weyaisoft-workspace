// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0060 REQ-0071 TST-0052
// TST-0052: evo-auth check names every missing, weak or differing item and exits non-zero, exits 0 on the complete
// fixture, prints the callback URL with the wildcard-redirect warning, the client-address mode and the cookie mode,
// and never prints a value; keys activate writes only after the operator confirms, refuses on Convex until the
// Convex environment lists the staged key, and prints the rollback command. Each case runs the command line in its
// own throwaway git repository under temp/ with the fixture config and an env file made for that case; the published
// JWKS comes from a local server and the Convex deployment from a stand-in for its command line, so no case reaches
// a real backend, deployment or network. Every planted secret is searched for in each failing case's output and,
// at the end, in everything any case printed or logged.
import type * as Fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  type Env,
  GITHUB_ID,
  GITHUB_SECRET,
  type KeyPair,
  MASTER,
  PROXY,
  PUBLIC,
  SIGNING,
  STAGED,
  completeEnv,
  configText,
  envText,
  fakeConvex,
  jwksServer,
  newKey,
  newSecret,
  plantedValues,
  privateText,
} from "./support.js";
import { REPO_ROOT, gitProject, newScratch, removeScratch } from "../cli/support.js";
import { CONVEX_ORDER, secretValues, whenRemoved } from "../../src/cli/check.js";
import { main } from "../../src/cli/main.js";
import { jwkThumbprintSync } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, base64urlEncode } from "../../src/crypto/encoding.js";
import { type PublicKeyRecord, loadSigningKey, serializePublicSet } from "../../src/keys/index.js";
import { fromEnv } from "../../src/secrets/index.js";

const injected = vi.hoisted(() => ({ failRename: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();
  const renameSync: typeof actual.renameSync = (from, to) => {
    if (injected.failRename) {
      injected.failRename = false;
      throw Object.assign(new Error("injected rename failure"), { code: "EIO" });
    }
    actual.renameSync(from, to);
  };
  return { ...actual, renameSync };
});

/** The library as the config module imports it in these in-process cases: the source, by absolute file URL. */
const SOURCE_INDEX = pathToFileURL(join(REPO_ROOT, "packages/core/src/index.ts")).href;

let jwks: Awaited<ReturnType<typeof jwksServer>>;
beforeAll(async () => {
  jwks = await jwksServer();
});
afterAll(async () => {
  await jwks.close();
});

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) removeScratch(dir);
  jwks.serve(null);
});

/** Everything any case printed or logged, and every secret any case planted; the last case compares them. */
const transcript: string[] = [];
const planted = new Set<string>();
const logged: string[] = [];
for (const method of ["log", "info", "warn", "error", "debug"] as const) {
  const original = console[method].bind(console);
  vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
    original(...args);
  });
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly all: string;
  readonly asked: number;
}

/** Runs the command line in `cwd`; keys activate gets `answer` when it asks (no answer: input ends). */
async function run(cwd: string, argv: readonly string[], answer?: string | ((question: string) => string | null)): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  let asked = 0;
  const io = {
    cwd,
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    confirm: async (question: string) => {
      asked++;
      return typeof answer === "function" ? answer(question) : (answer ?? null);
    },
  };
  const code = await main([...argv], io);
  transcript.push(...out, ...err);
  return { code, out: out.join("\n"), err: err.join("\n"), all: [...out, ...err].join("\n"), asked };
}

/** Plants the env's secrets for the searches and checks that none is in the text. */
function expectNoValue(text: string, env: Env): void {
  for (const value of plantedValues(env)) planted.add(value);
  for (const value of plantedValues(env)) expect(text.includes(value)).toBe(false);
}

/** A throwaway project: a git repository ignoring .env.local, the fixture config and the env file. */
function project(env: Env, options: { readonly devMode?: boolean; readonly config?: string } = {}): string {
  for (const value of plantedValues(env)) planted.add(value);
  const dir = newScratch();
  scratches.push(dir);
  const app = join(dir, "app");
  mkdirSync(app);
  gitProject(spawnSync, app);
  writeFileSync(join(app, "evo-auth.config.ts"), options.config ?? configText(jwks.port, { devMode: options.devMode, importFrom: SOURCE_INDEX }));
  writeFileSync(join(app, ".env.local"), envText(env));
  return app;
}

function kidOf(key: KeyPair): string {
  return jwkThumbprintSync(key.publicJwk);
}

/** A check that must fail: exit 1, the fault named, and no planted value in any output. */
async function expectProblem(app: string, env: Env, argv: readonly string[], ...named: string[]): Promise<Run> {
  const result = await run(app, argv);
  expect(result.code).toBe(1);
  for (const text of named) expect(result.out).toContain(text);
  expect(result.out).toMatch(/check found \d+ problems?\.$/);
  expectNoValue(result.all, env);
  return result;
}

/** The secrets module's two refusals of a key whose d is not its own: at import, or by the signature check. */
const PAIR_REFUSED = (variable: string): RegExp => new RegExp(String.raw`problem: ${variable}: (is not a valid P-256 private key|its d does not belong to its x and y)$`, "m");

/** The base64url text with its last byte changed: still 32 bytes, so it passes every shape check. */
function flipped(coordinate: string): string {
  const bytes = base64urlDecode(coordinate)!;
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0x01;
  return base64urlEncode(bytes);
}

describe("evo-auth check", () => {
  it("exits 0 on the complete fixture and prints the callback URL with the wildcard warning, the address mode and the cookie mode", async () => {
    const { env, active } = await completeEnv();
    const app = project(env);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check"]);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).not.toContain("problem:");
    expect(result.out).toContain(`Register this callback URL with GitHub: http://127.0.0.1:${jwks.port}/auth/github/callback`);
    expect(result.out).toContain("WARNING: wildcard redirect matching must be off on the GitHub OAuth app.");
    expect(result.out).toContain("Client-address mode: connection_address");
    expect(result.out).toContain("Development cookie mode: on");
    expect(result.out).toContain(`the JWKS at http://127.0.0.1:${jwks.port}/auth/.well-known/jwks.json: the same keys as .env.local.`);
    expect(result.out).toContain(`${PUBLIC} lists kid ${kidOf(active)} (active).`);
    expect(result.out.endsWith("check found no problems.")).toBe(true);
    expectNoValue(result.all, env);
  });

  it("reports a missing variable by name", async () => {
    const { env, active } = await completeEnv();
    delete env[MASTER];
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${MASTER}: is not set`);
  });

  it("reports EVO_AUTH_SECOND_FACTOR_KEY missing while secondFactor.enabled is on, and nothing about it with the key set (ARC-0111)", async () => {
    const { env, active } = await completeEnv();
    const config = configText(jwks.port, { importFrom: SOURCE_INDEX }).replace("cookies: { devMode: true },", "cookies: { devMode: true }, secondFactor: { enabled: true },");
    expect(config).toContain("secondFactor: { enabled: true }");
    const app = project(env, { config });
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], "problem: EVO_AUTH_SECOND_FACTOR_KEY: is not set, and the config turns on secondFactor.enabled");
    const withKey = { ...env, EVO_AUTH_SECOND_FACTOR_KEY: newSecret() };
    const ready = project(withKey, { config });
    const result = await run(ready, ["check"]);
    expect(result.out).not.toContain("EVO_AUTH_SECOND_FACTOR_KEY");
    expect(result.code).toBe(0);
    expectNoValue(result.all, withKey);
  });

  it("warns while EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set, naming it and never a value, and keeps the exit code (TST-0226)", async () => {
    const { env, active } = await completeEnv();
    const config = configText(jwks.port, { importFrom: SOURCE_INDEX }).replace("cookies: { devMode: true },", "cookies: { devMode: true }, secondFactor: { enabled: true },");
    jwks.serve([active.publicJwk]);
    const key = newSecret();
    const rotating = { ...env, EVO_AUTH_SECOND_FACTOR_KEY: newSecret(), EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: key };
    const result = await run(project(rotating, { config }), ["check"]);
    expect(result.out).toContain("WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set: the second-factor key is being replaced.");
    expect(result.code).toBe(0);
    expectNoValue(result.all, rotating);
    const starting = { ...env, EVO_AUTH_SECOND_FACTOR_KEY: key, EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: key };
    const first = await run(project(starting, { config }), ["check"]);
    expect(first.out).toContain("WARNING: EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS is set to the same value as EVO_AUTH_SECOND_FACTOR_KEY");
    expect(first.code).toBe(0);
    expectNoValue(first.all, starting);
    const done = await run(project({ ...env, EVO_AUTH_SECOND_FACTOR_KEY: key }, { config }), ["check"]);
    expect(done.out).not.toContain("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS");
  });

  it("reports a missing config setting by name", async () => {
    const { env, active } = await completeEnv();
    const config = `import { github, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};\nexport default validateConfig({ providers: [github()] });\n`;
    const app = project(env, { config });
    jwks.serve([active.publicJwk]);
    const result = await expectProblem(app, env, ["check"], "problem: publicUrl: is required");
    expect(result.out).toContain("The published JWKS is not compared: the config did not load");
  });

  it("prints the roles fingerprint from the config alone: the SHA-256 of the roles' canonical JSON in base64url", async () => {
    const { env, active } = await completeEnv();
    const permissions = ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"];
    const roles = { member: { permissions: ["org:memberships:read", "notes:read"], label: "Member" }, admin: { label: "Admin", permissions } };
    const config = [
      `import { github, validateConfig } from ${JSON.stringify(SOURCE_INDEX)};`,
      `export default validateConfig({ publicUrl: "http://127.0.0.1:${jwks.port}/auth", cookies: { devMode: true }, providers: [github()],`,
      `  organizations: { enabled: true, invitationUrl: "/join", roles: ${JSON.stringify(roles)} } });`,
    ].join("\n");
    const app = project(env, { config });
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check"]);
    expect(result.code).toBe(0);
    // Keys sorted at every level, lists in their order, no whitespace: the form evo-auth-server check hashes.
    const canonical = `{"admin":{"label":"Admin","permissions":${JSON.stringify(permissions)}},"member":{"label":"Member","permissions":["org:memberships:read","notes:read"]}}`;
    const expected = createHash("sha256").update(canonical).digest("base64url");
    expect(result.out).toContain(`Organisation roles: fingerprint ${expected}`);
    expectNoValue(result.all, env);

    // The default roles have a fingerprint too, printed whether organisations are on or off.
    const plain = project(env);
    const defaults = await run(plain, ["check"]);
    expect(defaults.out).toMatch(/Organisation roles: fingerprint [A-Za-z0-9_-]{43}$/m);
    expect(defaults.out).not.toContain(expected);
  });

  it("reports every missing setting by name when there is no env file", async () => {
    const { env } = await completeEnv();
    const app = project({});
    writeFileSync(join(app, ".env.local"), "");
    const result = await expectProblem(
      app,
      env,
      ["check"],
      `problem: ${MASTER}: is not set`,
      `problem: ${SIGNING}: is not set`,
      `problem: ${PUBLIC}: is not set`,
      `problem: ${GITHUB_ID} and ${GITHUB_SECRET}: are not set, and the config enables github`,
    );
    expect(result.out).toContain("check found 4 problems.");
  });

  it("reports a master secret that is not base64url", async () => {
    const { env, active } = await completeEnv();
    env[MASTER] = `${newSecret()}+/=`;
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${MASTER}: is not base64url text without padding`);
  });

  it("reports a master secret that decodes to 31 bytes", async () => {
    const { env, active } = await completeEnv();
    env[MASTER] = newSecret(31);
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${MASTER}: decodes to fewer than 32 bytes`);
  });

  it("reports a proxy secret that decodes to 31 bytes", async () => {
    const { env, active } = await completeEnv();
    env[PROXY] = newSecret(31);
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${PROXY}: decodes to fewer than 32 bytes`);
  });

  it("reports a proxy secret equal to the master secret", async () => {
    const { env, active } = await completeEnv();
    env[PROXY] = env[MASTER];
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${PROXY}: decodes to the same bytes as ${MASTER}; they must differ`);
  });

  it("reports a malformed signing key", async () => {
    const { env, active } = await completeEnv();
    const { d, x } = active.privateJwk;
    env[SIGNING] = JSON.stringify({ kty: "EC", crv: "P-256", x, d });
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${SIGNING}: is not an ES256 private JWK`);
  });

  it("reports a key of the right shape that is not on the curve", async () => {
    const { env, active } = await completeEnv();
    const offCurve = { ...active.privateJwk, y: flipped(active.privateJwk.y) };
    env[SIGNING] = privateText(offCurve);
    env[PUBLIC] = JSON.stringify([{ kty: "EC", crv: "P-256", x: offCurve.x, y: offCurve.y }]);
    const app = project(env);
    await expectProblem(
      app,
      env,
      ["check"],
      `problem: ${SIGNING}: is not a valid P-256 private key`,
      `problem: ${PUBLIC}: entry 0 is not a valid P-256 public key`,
    );
  });

  it("reports a signing key whose d does not belong to its x and y", async () => {
    const { env, active } = await completeEnv();
    const other = await newKey();
    env[SIGNING] = privateText({ ...active.privateJwk, d: other.privateJwk.d });
    planted.add(other.privateJwk.d);
    const app = project(env);
    jwks.serve([active.publicJwk]);
    const result = await expectProblem(app, env, ["check"]);
    // Node's Web Crypto refuses the pair at import; a runtime that imports it is caught by the signature check.
    expect(result.out).toMatch(PAIR_REFUSED(SIGNING));
    expect(result.all).not.toContain(other.privateJwk.d);
  });

  it("reports an active key whose recomputed thumbprint is missing from the public set", async () => {
    const { env } = await completeEnv();
    const other = await newKey();
    env[PUBLIC] = serializePublicSet([other.publicJwk]);
    const app = project(env);
    jwks.serve([other.publicJwk]);
    await expectProblem(app, env, ["check"], `problem: ${SIGNING}: its public key is not in ${PUBLIC}`);
  });

  it("reports a local public set that differs from the published JWKS, naming the kids", async () => {
    const { env, active } = await completeEnv();
    const other = await newKey();
    const app = project(env);
    jwks.serve([other.publicJwk]);
    await expectProblem(
      app,
      env,
      ["check"],
      `the JWKS at http://127.0.0.1:${jwks.port}/auth/.well-known/jwks.json: differs from .env.local: it lacks kid ${kidOf(active)}; it has kid ${kidOf(other)}, which .env.local lacks`,
    );
  });

  it("reports a published JWKS that cannot be read", async () => {
    const { env } = await completeEnv();
    const app = project(env);
    await expectProblem(app, env, ["check"], `the JWKS at http://127.0.0.1:${jwks.port}/auth/.well-known/jwks.json: answered HTTP 404`);
  });

  it("reports a local public set that differs from the Convex environment's", async () => {
    const { env, active } = await completeEnv();
    const other = await newKey();
    env[PROXY] = newSecret();
    const app = project(env);
    const convex = fakeConvex(app);
    convex.set(PUBLIC, serializePublicSet([active.publicJwk, other.publicJwk]));
    jwks.serve([active.publicJwk]);
    await expectProblem(
      app,
      env,
      ["check", "--convex"],
      `the Convex deployment's ${PUBLIC}: differs from .env.local: it has kid ${kidOf(other)}, which .env.local lacks`,
    );
    expect(convex.calls()).toEqual([{ argv: ["env", "get", PUBLIC], input: "" }]);
  });

  it("reports a public set the Convex environment does not have", async () => {
    const { env, active } = await completeEnv();
    env[PROXY] = newSecret();
    const app = project(env);
    fakeConvex(app);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, env, ["check", "--convex"], `the Convex deployment's ${PUBLIC}: is not set on the Convex deployment`);
  });

  it("reports a public key past its removeAfter", async () => {
    const { env, active } = await completeEnv();
    const old = await newKey();
    const removeAfter = Math.floor(Date.now() / 1000) - 3600;
    const set: PublicKeyRecord[] = [active.publicJwk, { ...old.publicJwk, removeAfter }];
    env[PUBLIC] = serializePublicSet(set);
    const app = project(env);
    jwks.serve(set);
    await expectProblem(app, env, ["check"], `problem: ${PUBLIC}: kid ${kidOf(old)} is past its removeAfter`);
  });

  it("reports missing provider credentials, both and one of the pair", async () => {
    const { env, active } = await completeEnv();
    const both = { ...env, [GITHUB_ID]: undefined, [GITHUB_SECRET]: undefined };
    let app = project(both);
    jwks.serve([active.publicJwk]);
    await expectProblem(app, both, ["check"], `problem: ${GITHUB_ID} and ${GITHUB_SECRET}: are not set, and the config enables github`);
    const one = { ...env, [GITHUB_SECRET]: undefined };
    app = project(one);
    await expectProblem(app, one, ["check"], `problem: ${GITHUB_SECRET}: is not set`);
  });

  it("prints the proxy mode with a proxy secret and the connection-address mode without one", async () => {
    const { env, active } = await completeEnv();
    jwks.serve([active.publicJwk]);
    const withProxy = { ...env, [PROXY]: newSecret() };
    let result = await run(project(withProxy), ["check"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Client-address mode: proxy");
    expectNoValue(result.all, withProxy);
    result = await run(project(env), ["check"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("Client-address mode: connection_address");
  });

  it("on Convex outside the development cookie mode, reports a missing proxy secret", async () => {
    const { env, active } = await completeEnv();
    const app = project(env, { devMode: false });
    fakeConvex(app).set(PUBLIC, env[PUBLIC]);
    jwks.serve([active.publicJwk]);
    const result = await expectProblem(
      app,
      env,
      ["check", "--convex"],
      `problem: ${PROXY}: is not set; on Convex, outside the development cookie mode, every auth route answers unavailable until it is set`,
    );
    expect(result.out).toContain("Development cookie mode: off");
    expect(result.out).toContain("Client-address mode: none");
  });

  it("on Convex outside the development cookie mode, accepts a proxy secret and prints the proxy mode", async () => {
    const { env, active } = await completeEnv();
    env[PROXY] = newSecret();
    const app = project(env, { devMode: false });
    fakeConvex(app).set(PUBLIC, env[PUBLIC]);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check", "--convex"]);
    expect(result.out).not.toContain(`problem: ${PROXY}`);
    expect(result.out).toContain("Client-address mode: proxy");
    expect(result.out).toContain("Development cookie mode: off");
    expectNoValue(result.all, env);
  });

  it("on Convex in the development cookie mode, needs no proxy secret and prints convex_dev_metadata", async () => {
    const { env, active } = await completeEnv();
    const app = project(env);
    fakeConvex(app).set(PUBLIC, env[PUBLIC]);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check", "--convex"]);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("Client-address mode: convex_dev_metadata");
    expect(result.out).toContain("Development cookie mode: on");
    expect(result.out).toContain(`the Convex deployment's ${PUBLIC}: the same keys as .env.local.`);
  });

  it("prints the cookie mode off when the config has it off", async () => {
    const { env } = await completeEnv();
    const result = await run(project(env, { devMode: false }), ["check"]);
    expect(result.out).toContain("Development cookie mode: off");
    expect(result.out).toContain(`Register this callback URL with GitHub: https://127.0.0.1:${jwks.port}/auth/github/callback`);
    expectNoValue(result.all, env);
  });

  it("on Convex, gives the operator's order first: set the variables, push, then run check", async () => {
    const { env, active } = await completeEnv();
    const app = project(env);
    fakeConvex(app).set(PUBLIC, env[PUBLIC]);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check", "--convex"]);
    const lines = result.out.split("\n");
    expect(lines[1]).toBe(CONVEX_ORDER);
    expect(CONVEX_ORDER).toBe("On Convex the order is: set the variables, push, then run evo-auth check.");
    const order = ["Config", "Environment (.env.local)", "Keys", "Public key sets", "Deployment"].map((heading) => lines.indexOf(heading));
    expect(order.every((at) => at > 1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("refuses an unknown option with usage and exit 2", async () => {
    const result = await run(project({}), ["check", "--fix"]);
    expect(result.code).toBe(2);
    expect(result.err).toContain("--fix is not an option of this command.");
  });
});

/** A project in the middle of a rotation: the active key, a staged key, and both public keys. */
async function rotatingProject(options: { readonly config?: string } = {}): Promise<{ app: string; env: Env; active: KeyPair; staged: KeyPair }> {
  const { env, active } = await completeEnv();
  const staged = await newKey();
  env[PUBLIC] = serializePublicSet([active.publicJwk, staged.publicJwk]);
  env[STAGED] = staged.text;
  const app = project(env, options);
  jwks.serve([active.publicJwk, staged.publicJwk]);
  return { app, env, active, staged };
}

describe("evo-auth keys activate", () => {
  it("activates the staged key once confirmed: writes it as the signing key, keeps the previous key as the staged key and retires it", async () => {
    const { app, env, active, staged } = await rotatingProject();
    const before = Math.floor(Date.now() / 1000);
    let question = "";
    const result = await run(app, ["keys", "activate", kidOf(staged)], (asked) => {
      question = asked;
      return "yes";
    });
    const after = Math.floor(Date.now() / 1000);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(question).toBe(`Make kid ${kidOf(staged)} the signing key and retire kid ${kidOf(active)}? Type yes to confirm:`);
    const text = readFileSync(join(app, ".env.local"), "utf8");
    const written = parseEnv(text) as Record<string, string>;
    expect(written[SIGNING]).toBe(staged.text);
    expect(written[STAGED]).toBe(active.text);
    expect(written[MASTER]).toBe(env[MASTER]);
    const set = JSON.parse(written[PUBLIC]!) as PublicKeyRecord[];
    expect(set.map((record) => jwkThumbprintSync(record))).toEqual([kidOf(active), kidOf(staged)]);
    // The retiring key stays for the access-token lifetime (300 s), the skew (5 s) and the JWKS cache (300 s).
    expect(set[0]!.removeAfter).toBeGreaterThanOrEqual(before + 605);
    expect(set[0]!.removeAfter).toBeLessThanOrEqual(after + 605);
    expect(set[1]!.removeAfter).toBeUndefined();
    expect(result.out).toContain(`the JWKS at http://127.0.0.1:${jwks.port}/auth/.well-known/jwks.json: lists the staged key (kid ${kidOf(staged)}).`);
    expect(result.out).toContain(`To roll back: evo-auth keys activate ${kidOf(active)} (available until ${whenRemoved(set[0]!.removeAfter!)})`);
    expect(whenRemoved(set[0]!.removeAfter!)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expectNoValue(result.all, env);
  });

  for (const [what, answer] of [
    ["no answer (input ends)", undefined],
    ["an answer other than yes", "y"],
  ] as const) {
    it(`refuses without the confirmation (${what}) and leaves the key file's bytes as they were`, async () => {
      const { app, env, staged } = await rotatingProject();
      const before = readFileSync(join(app, ".env.local"));
      const result = await run(app, ["keys", "activate", kidOf(staged)], answer);
      expect(result.code).toBe(1);
      expect(result.asked).toBe(1);
      expect(result.err).toBe("Not confirmed. Nothing was written.");
      expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
      expect(readdirSync(app).filter((name) => name.endsWith(".tmp"))).toEqual([]);
      expectNoValue(result.all, env);
    });
  }

  it("on Convex, refuses before asking while the Convex environment's public set lacks the staged key, then activates once it lists it", async () => {
    const { app, env, active, staged } = await rotatingProject();
    const convex = fakeConvex(app);
    convex.set(PUBLIC, serializePublicSet([active.publicJwk]));
    const before = readFileSync(join(app, ".env.local"));
    let result = await run(app, ["keys", "activate", kidOf(staged), "--convex"], "yes");
    expect(result.code).toBe(1);
    expect(result.asked).toBe(0);
    expect(result.err).toContain(`keys activate is refused: check does not show the staged key (kid ${kidOf(staged)}) in the Convex deployment's ${PUBLIC}.`);
    expect(result.err).toContain(CONVEX_ORDER);
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    expect(convex.calls().filter((call) => call.argv[1] === "set")).toEqual([]);
    expectNoValue(result.all, env);

    // The operator sets the variable; check now shows the staged thumbprint in the Convex environment.
    convex.set(PUBLIC, env[PUBLIC]);
    const checked = await run(app, ["check", "--convex"]);
    expect(checked.out).toContain(`the Convex deployment's ${PUBLIC}: lists the staged key (kid ${kidOf(staged)}).`);

    result = await run(app, ["keys", "activate", kidOf(staged), "--convex"], "yes");
    expect(result.code).toBe(0);
    expect(result.asked).toBe(1);
    const written = parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>;
    expect(convex.deployment()[SIGNING]).toBe(staged.text);
    expect(convex.deployment()[PUBLIC]).toBe(written[PUBLIC]);
    const sets = convex.calls().filter((call) => call.argv[1] === "set");
    expect(sets.map((call) => call.argv)).toEqual([
      ["env", "set", PUBLIC],
      ["env", "set", SIGNING],
    ]);
    expect(result.out).toContain(`Set ${PUBLIC} and ${SIGNING} on the Convex deployment.`);
    expect(result.out).toContain(`To roll back: evo-auth keys activate ${kidOf(active)} (available until`);
    // The previous key, now the staged key in the file, never goes to Convex: neither the name nor the value.
    expect(written[STAGED]).toBe(active.text);
    for (const call of convex.calls()) {
      expect(call.argv).not.toContain(STAGED);
      expect(call.input).not.toContain(active.privateJwk.d);
    }
    expectNoValue(result.all, env);

    // The rollback by the printed command, also with --convex: again only the two runtime variables are set.
    const callsBefore = convex.calls().length;
    result = await run(app, ["keys", "activate", kidOf(active), "--convex"], "yes");
    expect(result.code).toBe(0);
    const rolledBack = parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>;
    expect(rolledBack[SIGNING]).toBe(active.text);
    expect(rolledBack[STAGED]).toBe(staged.text);
    const rollbackCalls = convex.calls().slice(callsBefore).filter((call) => call.argv[1] === "set");
    expect(rollbackCalls.map((call) => call.argv)).toEqual([
      ["env", "set", PUBLIC],
      ["env", "set", SIGNING],
    ]);
    for (const call of convex.calls().slice(callsBefore)) {
      expect(call.argv).not.toContain(STAGED);
      expect(call.input).not.toContain(staged.privateJwk.d);
    }
    expect(convex.deployment()[SIGNING]).toBe(active.text);
    expect(convex.deployment()[STAGED]).toBeUndefined();
    expectNoValue(result.all, env);
  });

  it("has no redeploy flag: --confirm-redeployed is a usage error", async () => {
    const { app } = await rotatingProject();
    const before = readFileSync(join(app, ".env.local"));
    const result = await run(app, ["keys", "activate", "--convex", "--confirm-redeployed"], "yes");
    expect(result.code).toBe(2);
    expect(result.err).toContain("--confirm-redeployed is not an option of this command.");
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
  });

  it("refuses a kid that is not the staged key", async () => {
    const { app, env, active, staged } = await rotatingProject();
    const before = readFileSync(join(app, ".env.local"));
    const result = await run(app, ["keys", "activate", kidOf(active)], "yes");
    expect(result.code).toBe(1);
    expect(result.err).toContain(`kid ${kidOf(active)} is not the staged key in .env.local (that is kid ${kidOf(staged)}).`);
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    expectNoValue(result.all, env);
  });

  it("accepts the staged key's own kid", async () => {
    const { app, staged } = await rotatingProject();
    const result = await run(app, ["keys", "activate", kidOf(staged)], "yes");
    expect(result.code).toBe(0);
  });

  it("refuses when there is no staged key", async () => {
    const { env, active } = await completeEnv();
    const app = project(env);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["keys", "activate", kidOf(active)], "yes");
    expect(result.code).toBe(1);
    expect(result.err).toBe(`.env.local holds no staged key (${STAGED}). Run evo-auth keys rotate first. Nothing was written.`);
  });

  it("refuses a staged key whose d does not belong to its x and y", async () => {
    const { app, env, staged } = await rotatingProject();
    const other = await newKey();
    planted.add(other.privateJwk.d);
    const text = readFileSync(join(app, ".env.local"), "utf8").replace(staged.text, privateText({ ...staged.privateJwk, d: other.privateJwk.d }));
    writeFileSync(join(app, ".env.local"), text);
    const result = await run(app, ["keys", "activate", kidOf(staged)], "yes");
    expect(result.code).toBe(1);
    expect(result.err).toMatch(new RegExp(String.raw`^${STAGED} in \.env\.local (is not a valid P-256 private key|its d does not belong to its x and y)\. Nothing was written\.$`));
    expect(readFileSync(join(app, ".env.local"), "utf8")).toBe(text);
    expect(result.all).not.toContain(other.privateJwk.d);
    expectNoValue(result.all, env);
  });

  it("leaves the old file whole when the write fails part-way", async () => {
    const { app, env, staged } = await rotatingProject();
    const before = readFileSync(join(app, ".env.local"));
    injected.failRename = true;
    try {
      const result = await run(app, ["keys", "activate", kidOf(staged)], "yes");
      expect(result.code).toBe(1);
      expect(result.err).toBe("Could not write .env.local (EIO); it was not changed.");
      expectNoValue(result.all, env);
    } finally {
      injected.failRename = false;
    }
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    expect(readdirSync(app).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("writes nothing when the key file changed while it waited for the answer", async () => {
    const { app, staged } = await rotatingProject();
    const changed = `${readFileSync(join(app, ".env.local"), "utf8")}OTHER=1\n`;
    const result = await run(app, ["keys", "activate", kidOf(staged)], () => {
      writeFileSync(join(app, ".env.local"), changed);
      return "yes";
    });
    expect(result.code).toBe(1);
    expect(result.err).toBe(".env.local changed while keys activate was waiting. Nothing was written. Run the command again.");
    expect(readFileSync(join(app, ".env.local"), "utf8")).toBe(changed);
  });

  it("keeps the key file's guards: refuses a key file git does not ignore", async () => {
    const { app, staged } = await rotatingProject();
    writeFileSync(join(app, ".gitignore"), "");
    const before = readFileSync(join(app, ".env.local"));
    const result = await run(app, ["keys", "activate", kidOf(staged)], "yes");
    expect(result.code).toBe(1);
    expect(result.err).toContain(".env.local is not ignored by git");
    expect(result.asked).toBe(0);
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
  });
});

/**
 * A project just after an activation: `current` signs, and `previous`, the key it replaced, is the staged key and in
 * the public set with a removeAfter `removeIn` seconds from now (negative: already passed).
 */
async function afterActivation(removeIn: number): Promise<{ app: string; env: Env; previous: KeyPair; current: KeyPair; removeAfter: number }> {
  const { env, active: current } = await completeEnv();
  const previous = await newKey();
  const removeAfter = Math.floor(Date.now() / 1000) + removeIn;
  const set: PublicKeyRecord[] = [{ ...previous.publicJwk, removeAfter }, current.publicJwk];
  env[PUBLIC] = serializePublicSet(set);
  env[STAGED] = previous.text;
  const app = project(env);
  jwks.serve(set);
  return { app, env, previous, current, removeAfter };
}

describe("rollback", () => {
  it("rotate, activate, then roll back by the printed command: the first key signs again and the second is kept as the staged key", async () => {
    const { env: start } = await completeEnv();
    const env: Env = { [MASTER]: start[MASTER], [GITHUB_ID]: start[GITHUB_ID], [GITHUB_SECRET]: start[GITHUB_SECRET] };
    const app = project(env);
    const file = join(app, ".env.local");
    const read = (): Record<string, string> => {
      const values = parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
      for (const value of plantedValues(values)) planted.add(value);
      return values;
    };
    const step = async (argv: readonly string[], answer?: string): Promise<Run> => {
      const result = await run(app, argv, answer);
      expect(result.err).toBe("");
      expect(result.code).toBe(0);
      expectNoValue(result.all, read());
      jwks.serve(JSON.parse(read()[PUBLIC]!) as PublicKeyRecord[]);
      return result;
    };

    await step(["keys", "generate"]);
    const first = read()[SIGNING]!;
    const firstKid = jwkThumbprintSync(JSON.parse(first) as object);
    const rotated = await step(["keys", "rotate"]);
    const second = read()[STAGED]!;
    const secondKid = jwkThumbprintSync(JSON.parse(second) as object);
    expect(rotated.out).toContain(`run evo-auth keys activate ${secondKid}.`);

    const activated = await step(["keys", "activate", secondKid], "yes");
    expect(read()[SIGNING]).toBe(second);
    expect(read()[STAGED]).toBe(first);
    const printed = /To roll back: (evo-auth keys activate (\S+)) \(available until (\S+)\)/.exec(activated.out);
    expect(printed?.[2]).toBe(firstKid);

    const rolledBack = await step(printed![1]!.split(" ").slice(1), "yes");
    const after = read();
    expect(after[SIGNING]).toBe(first);
    expect(after[STAGED]).toBe(second);
    const set = JSON.parse(after[PUBLIC]!) as PublicKeyRecord[];
    expect(set.map((record) => [jwkThumbprintSync(record), record.removeAfter === undefined])).toEqual([
      [firstKid, true],
      [secondKid, false],
    ]);
    expect(rolledBack.out).toContain(`To roll back: evo-auth keys activate ${secondKid} (available until ${whenRemoved(set[1]!.removeAfter!)})`);
    const signing = await loadSigningKey(fromEnv(after, "auth"));
    expect(signing.kid).toBe(firstKid);
    const checked = await run(app, ["check"]);
    expect(checked.code).toBe(0);
    expectNoValue(checked.all, after);
  });

  it("activate refuses the old kid once its removeAfter has passed, saying why", async () => {
    const { app, env, previous, removeAfter } = await afterActivation(-60);
    const before = readFileSync(join(app, ".env.local"));
    const result = await run(app, ["keys", "activate", kidOf(previous)], "yes");
    expect(result.code).toBe(1);
    expect(result.asked).toBe(0);
    expect(result.err).toBe(
      `kid ${kidOf(previous)} can no longer be activated: its rollback window closed at ${whenRemoved(removeAfter)}, its removeAfter. evo-auth keys rotate removes it and stages a new key. Nothing was written.`,
    );
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    expectNoValue(result.all, env);
  });

  it("a bare keys activate is a usage error that names the staged kid to type", async () => {
    const { app, env, previous } = await afterActivation(600);
    const before = readFileSync(join(app, ".env.local"));
    const result = await run(app, ["keys", "activate"], "yes");
    expect(result.code).toBe(2);
    expect(result.asked).toBe(0);
    expect(result.err).toContain(`keys activate needs the kid of the key to activate. The staged key in .env.local is kid ${kidOf(previous)}: run evo-auth keys activate ${kidOf(previous)}`);
    expect(result.err).toContain("Usage: evo-auth keys activate <kid>");
    expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    expectNoValue(result.all, env);
  });

  it("takes a kid that begins with a hyphen as the kid, not as an option", async () => {
    // About one thumbprint in 64 begins with "-"; make keys until the staged one does.
    let staged = await newKey();
    while (!kidOf(staged).startsWith("-")) staged = await newKey();
    const { env, active } = await completeEnv();
    env[PUBLIC] = serializePublicSet([active.publicJwk, staged.publicJwk]);
    env[STAGED] = staged.text;
    const app = project(env);
    jwks.serve([active.publicJwk, staged.publicJwk]);
    const result = await run(app, ["keys", "activate", kidOf(staged)], "yes");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect((parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>)[SIGNING]).toBe(staged.text);
    expectNoValue(result.all, env);
  });

  it("a bare keys activate with nothing staged is a usage error that says to rotate first", async () => {
    const { env, active } = await completeEnv();
    const app = project(env);
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["keys", "activate"], "yes");
    expect(result.code).toBe(2);
    expect(result.err).toContain(`keys activate needs the kid of the key to activate, and .env.local holds no staged key (${STAGED}) to activate. Run evo-auth keys rotate first.`);
  });

  it("the next keys rotate drops an expired rollback key: its staged line and its public entry", async () => {
    const { app, env, previous, current } = await afterActivation(-60);
    const result = await run(app, ["keys", "rotate"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain(`It dropped the expired rollback key kid ${kidOf(previous)}`);
    const text = readFileSync(join(app, ".env.local"), "utf8");
    const written = parseEnv(text) as Record<string, string>;
    for (const value of plantedValues(written)) planted.add(value);
    expect(text).not.toContain(previous.privateJwk.d);
    expect(written[STAGED]).not.toBe(previous.text);
    const kids = (JSON.parse(written[PUBLIC]!) as PublicKeyRecord[]).map((record) => jwkThumbprintSync(record));
    expect(kids).toEqual([kidOf(current), jwkThumbprintSync(JSON.parse(written[STAGED]!) as object)]);
    expectNoValue(result.all, written);
    expectNoValue(result.all, env);
  });

  it("keys rotate says when it replaces a kept rollback key, which closes the window early", async () => {
    const { app, env, previous, current, removeAfter } = await afterActivation(600);
    const result = await run(app, ["keys", "rotate"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      `It replaces the kept rollback key kid ${kidOf(previous)} in ${STAGED}, which closes the rollback window early: evo-auth keys activate ${kidOf(previous)} no longer rolls back. Kid ${kidOf(previous)} stays in ${PUBLIC} until ${whenRemoved(removeAfter)}.`,
    );
    const written = parseEnv(readFileSync(join(app, ".env.local"), "utf8")) as Record<string, string>;
    for (const value of plantedValues(written)) planted.add(value);
    const set = JSON.parse(written[PUBLIC]!) as PublicKeyRecord[];
    expect(set.map((record) => jwkThumbprintSync(record))).toEqual([kidOf(previous), kidOf(current), jwkThumbprintSync(JSON.parse(written[STAGED]!) as object)]);
    expect(set[0]!.removeAfter).toBe(removeAfter);
    expectNoValue(result.all, env);
  });

  it("check names a staged key whose removeAfter has passed and says to remove it", async () => {
    const { app, env, previous } = await afterActivation(-60);
    await expectProblem(app, env, ["check"], `problem: ${STAGED}: kid ${kidOf(previous)} is past its removeAfter`, `remove the ${STAGED} line`);
  });

  it("check names a staged key whose kid is not in the public set and says to remove it", async () => {
    const { env, active } = await completeEnv();
    const stray = await newKey();
    env[STAGED] = stray.text;
    const app = project(env);
    jwks.serve([active.publicJwk]);
    await expectProblem(
      app,
      env,
      ["check"],
      `problem: ${STAGED}: its kid ${kidOf(stray)} is not in ${PUBLIC}, so it can never be activated; remove the ${STAGED} line`,
    );
  });
});

describe("a repository git refuses for its owner", () => {
  for (const sub of ["generate", "activate"]) {
    it(`evo-auth keys ${sub} names the ownership problem, not a missing repository`, async () => {
      const { app, staged } = await rotatingProject();
      const argv = sub === "activate" ? ["keys", "activate", kidOf(staged)] : ["keys", "generate"];
      const before = readFileSync(join(app, ".env.local"));
      // git's own switch for its tests: it treats every repository as owned by another account, as it does for a
      // checkout another user owns. It reaches only the git processes this case starts.
      const saved = process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
      process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
      let result: Run;
      try {
        result = await run(app, argv, "yes");
      } finally {
        if (saved === undefined) delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER;
        else process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = saved;
      }
      expect(result.code).toBe(1);
      expect(result.err).toContain("because that folder is owned by another account (git calls this \"dubious ownership\")");
      expect(result.err).toContain("safe.directory");
      expect(result.err).not.toContain("not in a git repository");
      expect(readFileSync(join(app, ".env.local")).equals(before)).toBe(true);
    });
  }
});

describe("TST-0081 evo-auth check on a config naming acme", () => {
  const ACME_ID = "EVO_AUTH_ACME_CLIENT_ID";
  const ACME_SECRET = "EVO_AUTH_ACME_CLIENT_SECRET";

  /** The fixture config with an app's own provider object, id acme, beside github(). */
  function acmeConfig(): string {
    const text = configText(jwks.port, { importFrom: SOURCE_INDEX });
    const provider = [
      "{",
      '    id: "acme",',
      '    kind: "oauth2",',
      '    label: "Acme",',
      '    authorizationUrl: () => "https://id.acme.test/authorize",',
      "    exchangeCode: async () => ({ ok: false }),",
      "    fetchProfile: async () => ({ ok: false }),",
      "  }",
    ].join("\n");
    const changed = text.replace("providers: [github()],", `providers: [github(), ${provider}],`);
    if (changed === text) throw new Error("the fixture config no longer lists providers: [github()]");
    return changed;
  }

  it("reports both of acme's variables missing by name, and neither value", async () => {
    const { env, active } = await completeEnv();
    const app = project(env, { config: acmeConfig() });
    jwks.serve([active.publicJwk]);
    const result = await expectProblem(app, env, ["check"], `problem: ${ACME_ID} and ${ACME_SECRET}: are not set, and the config enables acme`);
    expect(result.out).toContain(`Register this callback URL with Acme: http://127.0.0.1:${jwks.port}/auth/acme/callback`);
  });

  it("reports acme's missing client secret by name when only its client id is set, and never the client id", async () => {
    const { env, active } = await completeEnv();
    const clientId = `acme-${newSecret(9)}`;
    const withId = { ...env, [ACME_ID]: clientId };
    const app = project(withId, { config: acmeConfig() });
    jwks.serve([active.publicJwk]);
    const result = await expectProblem(app, withId, ["check"], `problem: ${ACME_SECRET}: is not set`);
    expect(result.out).not.toContain(`problem: ${ACME_ID}`);
    expect(result.all).not.toContain(clientId);
  });

  it("passes with both of acme's variables set, and never prints acme's client secret", async () => {
    const { env, active } = await completeEnv();
    const clientSecret = newSecret(20);
    planted.add(clientSecret);
    const full = { ...env, [ACME_ID]: `acme-${newSecret(9)}`, [ACME_SECRET]: clientSecret };
    const app = project(full, { config: acmeConfig() });
    jwks.serve([active.publicJwk]);
    const result = await run(app, ["check"]);
    expect(result.code).toBe(0);
    expect(result.all).not.toContain(clientSecret);
  });

  it("counts every provider's client secret in the file among the values it hides from a child's output", () => {
    const acmeSecret = newSecret(20);
    planted.add(acmeSecret);
    const values = new Map([
      [ACME_ID, "acme-client"],
      [ACME_SECRET, acmeSecret],
      ["EVO_AUTH_NOT_A_PROVIDER_SECRET", "kept"],
    ]);
    expect(secretValues(values)).toEqual([acmeSecret]);
  });
});

describe("output", () => {
  it("printed and logged no planted secret value in any case", () => {
    expect(planted.size).toBeGreaterThan(40);
    const everything = [...transcript, ...logged].join("\n");
    for (const value of planted) expect(everything.includes(value)).toBe(false);
  });
});
