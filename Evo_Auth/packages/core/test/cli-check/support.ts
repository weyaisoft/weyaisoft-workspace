// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0033 REQ-0060 REQ-0071 TST-0052
// Shared helpers for the evo-auth check tests (TST-0052): keys and secrets generated in memory for one run, the env
// file text made from them, the fixture config with the port of a local JWKS server, that server, and a stand-in for
// the Convex command line that keeps a deployment's variables in a file of its scratch folder. Every value a helper
// generates is returned so a test can search all output for it; files holding one live only in a scratch folder the
// test removes.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { type Es256PrivateJwk, type Es256PublicJwk, exportPrivateJwk, exportPublicJwk } from "../../src/crypto/ecdsa.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { randomBytes } from "../../src/crypto/random.js";
import { type PublicKeySet, jwksBody, serializePublicSet } from "../../src/keys/index.js";

export const MASTER = "EVO_AUTH_SECRET";
export const PROXY = "EVO_AUTH_PROXY_SECRET";
export const SIGNING = "EVO_AUTH_SIGNING_KEY";
export const PUBLIC = "EVO_AUTH_PUBLIC_KEYS";
export const STAGED = "EVO_AUTH_STAGED_SIGNING_KEY";
export const GITHUB_ID = "EVO_AUTH_GITHUB_CLIENT_ID";
export const GITHUB_SECRET = "EVO_AUTH_GITHUB_CLIENT_SECRET";

/** The folder of the kept fixture config. */
export const FIXTURE_DIR = fileURLToPath(new URL("./fixture/", import.meta.url));
const FIXTURE_CONFIG = readFileSync(join(FIXTURE_DIR, "evo-auth.config.ts"), "utf8");
const FIXTURE_URL = "http://127.0.0.1:3000/auth";

/** The fixture config with the JWKS server's port, and the cookie mode as asked (off means an https publicUrl). */
export function configText(port: number, options: { readonly devMode?: boolean; readonly importFrom?: string } = {}): string {
  if (!FIXTURE_CONFIG.includes(FIXTURE_URL)) throw new Error("the fixture config no longer has its publicUrl");
  let text = FIXTURE_CONFIG;
  if (options.devMode === false) {
    // The fixture is checked out with LF or CRLF line endings, as git's autocrlf decides.
    text = text.replace(FIXTURE_URL, `https://127.0.0.1:${port}/auth`).replace(/ {2}cookies: \{ devMode: true \},\r?\n/, "");
    if (text.includes("devMode")) throw new Error("the fixture config no longer has its cookies line");
  } else {
    text = text.replace(FIXTURE_URL, `http://127.0.0.1:${port}/auth`);
  }
  if (options.importFrom !== undefined) text = text.replace('from "@evo-auth/core"', `from ${JSON.stringify(options.importFrom)}`);
  return text;
}

export interface KeyPair {
  readonly privateJwk: Es256PrivateJwk;
  readonly publicJwk: Es256PublicJwk;
  /** The variable text of the private key: kty, crv, x, y and d as JSON. */
  readonly text: string;
}

export function privateText(jwk: Es256PrivateJwk): string {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });
}

export async function newKey(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await exportPrivateJwk(pair.privateKey);
  return { privateJwk, publicJwk: await exportPublicJwk(pair.publicKey), text: privateText(privateJwk) };
}

/** A new secret: `bytes` random bytes as base64url without padding. */
export function newSecret(bytes = 32): string {
  return base64urlEncode(randomBytes(bytes));
}

export type Env = Record<string, string | undefined>;

/** A complete env for the fixture: master secret, one signing key published alone, and GitHub's credentials. */
export async function completeEnv(): Promise<{ readonly env: Env; readonly active: KeyPair }> {
  const active = await newKey();
  return {
    active,
    env: {
      [MASTER]: newSecret(),
      [SIGNING]: active.text,
      [PUBLIC]: serializePublicSet([active.publicJwk]),
      [GITHUB_ID]: `Iv1.${newSecret(8)}`,
      [GITHUB_SECRET]: newSecret(20),
    },
  };
}

/** The env file's text: one NAME=value line per set variable. */
export function envText(env: Env): string {
  return Object.entries(env)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([name, value]) => `${name}=${value}\n`)
    .join("");
}

/** Every secret value in an env, with each private key's d on its own, for the output searches. */
export function plantedValues(env: Env): string[] {
  const values: string[] = [];
  for (const name of [MASTER, PROXY, SIGNING, STAGED, GITHUB_SECRET]) {
    const value = env[name];
    if (value === undefined || value === "") continue;
    values.push(value);
    if (name === SIGNING || name === STAGED) {
      try {
        const d = (JSON.parse(value) as { d?: unknown }).d;
        if (typeof d === "string" && d.length > 0) values.push(d);
      } catch {
        // A malformed key is planted whole.
      }
    }
  }
  return values;
}

/** A local server for {publicUrl}/.well-known/jwks.json: serves the set it is given, or 404 before one is given. */
export async function jwksServer(): Promise<{
  readonly port: number;
  serve(set: PublicKeySet | null): void;
  close(): Promise<void>;
}> {
  let body: string | null = null;
  const server = createServer((request, response) => {
    if (body === null || request.url !== "/auth/.well-known/jwks.json") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    serve: (set) => {
      body = set === null ? null : jwksBody(set);
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * A stand-in for the Convex command line in the project at `app`: `env get NAME` prints the deployment's value, or
 * nothing on standard output and a notice on standard error when it is not set, as Convex's own does; `env set NAME`
 * stores standard input. Every call is recorded with its arguments.
 */
export function fakeConvex(app: string): {
  set(name: string, value: string | undefined): void;
  deployment(): Record<string, string>;
  calls(): { argv: string[]; input: string }[];
} {
  const pkg = join(app, "node_modules", "convex");
  mkdirSync(join(pkg, "bin"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "convex", version: "0.0.0", bin: { convex: "bin/main.cjs" } }));
  const deploymentFile = join(pkg, "deployment.json");
  const callsFile = join(pkg, "calls.json");
  writeFileSync(
    join(pkg, "bin", "main.cjs"),
    [
      'const fs = require("node:fs");',
      'const path = require("node:path");',
      'const root = path.join(__dirname, "..");',
      'const read = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);',
      'let input = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => { input += chunk; });',
      'process.stdin.on("end", () => {',
      "  const [command, sub, name] = process.argv.slice(2);",
      '  const calls = read(path.join(root, "calls.json"), []);',
      "  calls.push({ argv: process.argv.slice(2), input });",
      '  fs.writeFileSync(path.join(root, "calls.json"), JSON.stringify(calls));',
      '  const deployment = read(path.join(root, "deployment.json"), {});',
      '  if (command === "env" && sub === "get") {',
      "    if (deployment[name] === undefined) process.stderr.write(`Environment variable \"${name}\" not found.\\n`);",
      '    else process.stdout.write(deployment[name] + "\\n");',
      "    return;",
      "  }",
      '  if (command === "env" && sub === "set") {',
      "    deployment[name] = input;",
      '    fs.writeFileSync(path.join(root, "deployment.json"), JSON.stringify(deployment));',
      '    process.stdout.write("Successfully set " + name + "\\n");',
      "    return;",
      "  }",
      "  process.exit(2);",
      "});",
      "",
    ].join("\n"),
  );
  const read = <T>(file: string, empty: T): T => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {
      return empty;
    }
  };
  return {
    set: (name, value) => {
      const deployment = read<Record<string, string>>(deploymentFile, {});
      if (value === undefined) delete deployment[name];
      else deployment[name] = value;
      writeFileSync(deploymentFile, JSON.stringify(deployment));
    },
    deployment: () => read<Record<string, string>>(deploymentFile, {}),
    calls: () => read<{ argv: string[]; input: string }[]>(callsFile, []),
  };
}
