// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0004 ARC-0023 ARC-0031 IMP-0017
// The files init writes (ARC-0023) and the install command it prints (REQ-0074). The config skeleton exports
// validateConfig({...}) from @evo-auth/core (ARC-0004) and enables GitHub, providers: [github()]. .env.example is
// generated from the config definition's list of EVO_AUTH_* names, never from a second list: a variable the auth role
// requires is an empty assignment, and every other one (EVO_AUTH_PROXY_SECRET) is commented out, because fromEnv
// refuses a variable that is set but empty (ARC-0031). The definition's two provider credential patterns are written
// out by the naming rule (ARC-0043) as both variables, empty, for each provider the skeleton configures. A variable
// the command line owns (EVO_AUTH_STAGED_SIGNING_KEY) is left out: the command line writes it.
//
// With --hub <url> (ARC-0054) the skeleton enables the shared sign-in server instead, providers: [evoHub({ url })],
// and .env.example holds no provider variable: the hub provider has none.

import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, resolve } from "node:path";

import { Refusal } from "./key-file.js";
import { ENV_VARIABLES, providerCredentialNames, type EnvVariableDefinition } from "../config/definition.js";
import { github } from "../providers/github.js";
import { evoHub } from "../providers/oidc.js";

export const CONFIG_FILE = "evo-auth.config.ts";
export const ENV_EXAMPLE_FILE = ".env.example";
/** The server options file (ARC-0067). It is the name evo-auth-server reads by default; core does not import that package. */
export const SERVER_OPTIONS_FILE = "evo-auth.server.mjs";

/**
 * The server options file init --server writes: the default export evo-auth-server reads, with the starting values and
 * what each member is for. Its `config` is the module evo-auth.config.ts exports, so the app and the server share one
 * configuration. Secrets are never in it: they are EVO_AUTH_* environment variables.
 */
export function serverOptions(): string {
  return [
    "// evo-auth server options: read by every evo-auth-server command (start, migrate, backup, check, users, webhooks).",
    "// Secrets never go here. They are EVO_AUTH_* environment variables: see .env.example.",
    `import config from "./${CONFIG_FILE}";`,
    "",
    "export default {",
    "  // The auth configuration, shared with the app.",
    "  config,",
    "  database: {",
    "    // The SQLite file. A relative path is relative to this file's folder. start creates it when it is missing.",
    '    path: "./evo-auth.sqlite",',
    "  },",
    "  listen: {",
    "    // A host that is not loopback is refused unless public is true. There is no built-in TLS: put a reverse proxy",
    "    // such as Caddy or nginx in front.",
    '    host: "127.0.0.1",',
    "    port: 3000,",
    "    // public: true,",
    "  },",
    "  // The reverse proxies whose X-Forwarded-For header is trusted, as exact IP addresses.",
    '  // trustedProxies: ["127.0.0.1"],',
    "  // Signed webhooks: every endpoint gets every event. The URL is https, or http on localhost. Each endpoint's secret",
    "  // is the environment variable EVO_AUTH_WEBHOOK_<ID>_SECRET, with the id in upper case.",
    '  // webhooks: [{ id: "app", url: "https://app.example.com/webhooks/evo-auth" }],',
    "  // The app's in-process hooks, run inside each operation's transaction, as on Convex.",
    "  // hooks: {},",
    "};",
    "",
  ].join("\n");
}

/**
 * The ids of the providers the skeleton configures that take credential variables, read from the providers
 * themselves: GitHub's, or none for the hub skeleton, whose one provider has no variables (ARC-0054).
 */
function skeletonProviders(hub: boolean): readonly string[] {
  return hub ? [] : [github().id];
}

/**
 * The config skeleton: valid as written for local development. It enables GitHub, so the auth deployment refuses to
 * start until GitHub's client id and secret are set, rather than starting with no way to sign in. Given the hub's
 * publicUrl, which the caller has checked with hubUrlProblem, it enables the shared sign-in server instead.
 */
export function configSkeleton(hubUrl?: string): string {
  if (hubUrl !== undefined) {
    // The provider is made here, so a URL evoHub() would refuse never reaches the file.
    const provider = evoHub({ url: hubUrl });
    const publicUrl = "http://localhost:3000/auth";
    return [
      "// evo-auth configuration: one module, shared by the app server and the auth deployment.",
      "// Secrets never go here. They are EVO_AUTH_* environment variables: see .env.example.",
      'import { evoHub, validateConfig } from "@evo-auth/core";',
      "",
      "export default validateConfig({",
      "  // The absolute URL of the auth endpoints: your site's origin followed by basePath (default /auth).",
      `  publicUrl: ${JSON.stringify(publicUrl)},`,
      "  // Development cookie mode, for http on localhost only. Remove it, and use an https publicUrl, in production.",
      "  cookies: { devMode: true },",
      "  // The shared sign-in server. It needs no client id or secret here: this app's origin is its client id, and the",
      `  // server must list this app's callback address, ${publicUrl}/${provider.id}/callback, in hub.allowedClients.`,
      "  // evo-auth check prints it.",
      `  providers: [evoHub({ url: ${JSON.stringify(hubUrl)} })],`,
      "});",
      "",
    ].join("\n");
  }
  const credentials = providerCredentialNames(github().id);
  return [
    "// evo-auth configuration: one module, shared by the app server and the auth deployment.",
    "// Secrets never go here. They are EVO_AUTH_* environment variables: see .env.example.",
    'import { github, validateConfig } from "@evo-auth/core";',
    "",
    "export default validateConfig({",
    "  // The absolute URL of the auth endpoints: your site's origin followed by basePath (default /auth).",
    '  publicUrl: "http://localhost:3000/auth",',
    "  // Development cookie mode, for http on localhost only. Remove it, and use an https publicUrl, in production.",
    "  cookies: { devMode: true },",
    `  // GitHub needs its client id and secret in the environment: ${credentials.clientId} and ${credentials.clientSecret}.`,
    "  providers: [github()],",
    "});",
    "",
  ].join("\n");
}

/**
 * The variable names one definition row stands for: its own name, or for a provider credential pattern the name the
 * naming rule gives for each provider the skeleton configures.
 */
function namesOf(variable: EnvVariableDefinition, hub: boolean): readonly string[] {
  if (variable.provider === undefined) return [variable.name];
  const part = variable.secret ? "clientSecret" : "clientId";
  return skeletonProviders(hub).map((id) => providerCredentialNames(id)[part]);
}

/**
 * .env.example: every EVO_AUTH_* name of the config definition, the ones the auth role requires empty, the rest
 * commented out; both credential variables of each provider the skeleton configures, empty. For the hub skeleton
 * there is no provider variable, and a provider credential row whose names would be none is left out whole.
 */
export function envExample(hub = false): string {
  const lines = [
    "# evo-auth environment variables. Copy this file to a git-ignored env file and fill in the empty values.",
    "# evo-auth init writes EVO_AUTH_SECRET, EVO_AUTH_PASSWORD_PEPPER and EVO_AUTH_SECOND_FACTOR_KEY and evo-auth keys",
    "# generate writes the two key variables into .env.local.",
    "# A commented-out variable is optional: leave it commented out unless you use it. A variable that is set but",
    "# empty is refused at start-up.",
  ];
  // A variable the command line owns is written by the command line, so it is not in the template.
  for (const variable of ENV_VARIABLES.filter((candidate) => candidate.ownedBy === undefined)) {
    const names = namesOf(variable, hub);
    if (names.length === 0) continue;
    lines.push("", `# ${variable.purpose}`);
    if (variable.strength !== null) lines.push(`# Format: ${variable.strength}.`);
    const required = variable.requiredIn.includes("auth");
    for (const name of names) lines.push(required ? `${name}=` : `# ${name}=`);
  }
  return `${lines.join("\n")}\n`;
}

/** The version of this package, read from its own package.json (two folders up from src/cli or dist/cli). */
export function ownVersion(): string {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown };
  if (typeof manifest.version !== "string") throw new Error("the @evo-auth/core package.json has no version");
  return manifest.version;
}

/** The packages of an install: core, the backend package (convex, or server for a server project), react and any extra. */
function packageNames(server: boolean, extra: readonly string[]): readonly string[] {
  return ["core", server ? "server" : "convex", "react", ...extra];
}

/**
 * The release tarballs of a version, as pnpm pack names them: core, the backend package (convex, or server for a
 * server project), react, and any extra package (nextjs for the Next.js stack).
 */
export function tarballNames(version: string, server = false, extra: readonly string[] = []): readonly string[] {
  return packageNames(server, extra).map((name) => `evo-auth-${name}-${version}.tgz`);
}

/** The package managers whose add command the registry install line uses. */
export type PackageManager = "pnpm" | "npm" | "yarn" | "bun";

const ADD_COMMAND: Readonly<Record<PackageManager, string>> = { pnpm: "pnpm add", npm: "npm install", yarn: "yarn add", bun: "bun add" };

/**
 * The package manager init was run under, from npm_config_user_agent, which each of them sets for the programs it runs
 * (pnpm exec and npm exec were checked: "pnpm/10.16.0 npm/? node/v26.3.0 win32 x64", "npm/11.16.0 node/v26.3.0 …"). Its
 * first word names it; anything else, or no variable (node run directly), is npm.
 */
export function packageManager(userAgent: string | undefined): PackageManager {
  const name = userAgent?.trim().split("/")[0];
  return name === "pnpm" || name === "yarn" || name === "bun" ? name : "npm";
}

/** What the install line needs besides the version and --from: extra packages and the package manager's user agent. */
export interface InstallLineOptions {
  readonly extra?: readonly string[];
  /** npm_config_user_agent as the command line found it. */
  readonly userAgent?: string;
}

const PLAIN_PATH = /^[A-Za-z0-9._/\\:~@+-]+$/;

function quotedPath(path: string): string {
  return PLAIN_PATH.test(path) ? path : `"${path}"`;
}

function urlPrefix(from: string): URL | null {
  if (!/^https?:\/\//i.test(from)) return null;
  try {
    return new URL(from);
  } catch {
    return null;
  }
}

/**
 * The one install command for the packages of `version`. Without `from` it is the registry form for the package manager
 * init was run under: pnpm add, npm install, yarn add or bun add, each package at exactly this version. With `from` it
 * is npm install of the release tarballs: by URL when `from` is an http or https URL prefix, and by file path when it
 * is a folder. Nothing is fetched.
 */
export function installCommand(version: string, from: string | undefined, cwd: string, server = false, line: InstallLineOptions = {}): string {
  if (from === undefined) {
    const packages = packageNames(server, line.extra ?? []).map((name) => `@evo-auth/${name}@${version}`);
    return `${ADD_COMMAND[packageManager(line.userAgent)]} ${packages.join(" ")}`;
  }
  const names = tarballNames(version, server, line.extra);
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(from)) {
    const url = urlPrefix(from);
    if (url === null || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
      throw new Refusal(
        "--from is a URL that cannot hold the tarballs: give an http or https URL prefix with no user name, password, query or fragment, or a folder.",
      );
    }
    const base = url.href.endsWith("/") ? url.href : `${url.href}/`;
    return `npm install ${names.map((name) => base + name).join(" ")}`;
  }
  const folder = from;
  let isFolder = false;
  try {
    isFolder = statSync(resolve(cwd, folder)).isDirectory();
  } catch {
    isFolder = false;
  }
  if (!isFolder) {
    throw new Refusal("--from is neither an http or https URL prefix nor an existing folder: give the URL the tarballs are published under, or the folder they are in.");
  }
  const paths = names.map((name) => {
    const path = normalize(join(folder, name));
    return isAbsolute(path) || path.startsWith(".") ? path : `.${path.includes("\\") ? "\\" : "/"}${path}`;
  });
  return `npm install ${paths.map(quotedPath).join(" ")}`;
}
