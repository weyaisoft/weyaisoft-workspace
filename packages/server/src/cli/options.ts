// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// The server options file (ARC-0067): the one file that evo-auth init --server writes and every evo-auth-server command
// reads. It is a JavaScript module, because `hooks` are functions and `config` is the object core's validateConfig
// returns, and its default export is the options. A relative database path is relative to the file's own folder, so a
// command gives the same answer from any working directory. Secrets are never in it: they come from the environment
// through core. Loading checks the shape and refuses with the name of the member that is wrong, never its value.

import { statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { WebhookEndpointInput } from "../webhooks/index.js";
import { Refusal } from "./refusal.js";

/** The options file's default name, in the project folder; init --server writes it and --options names another. */
export const OPTIONS_FILE = "evo-auth.server.mjs";

/** One endpoint of the file's webhooks: id, url and the optional events list, whose rules are checked where the endpoints are read. */
export type WebhookEndpoint = WebhookEndpointInput;

/** The default export of the options file. */
export interface ServerOptions {
  /** What core's validateConfig returned: the same configuration the app uses. */
  readonly config: object;
  readonly database: { readonly path: string };
  readonly listen: { readonly host?: string; readonly port: number; readonly public?: boolean };
  /** Exact IP addresses of the reverse proxies whose X-Forwarded-For header is trusted. */
  readonly trustedProxies?: readonly string[];
  readonly webhooks?: readonly WebhookEndpoint[];
  /** The app's in-process hooks, run in each operation's transaction. */
  readonly hooks?: { readonly [name: string]: (...args: never[]) => unknown };
}

/** The options file as a command uses it. */
export interface LoadedOptions {
  /** The absolute path of the file. */
  readonly file: string;
  /** The file as the operator typed it or can recognise it: relative to the working directory when inside it. */
  readonly shown: string;
  readonly options: ServerOptions;
  /** The database file's absolute path: `options.database.path` resolved against the options file's folder. */
  readonly databasePath: string;
}

type Plain = { readonly [member: string]: unknown };

function isPlain(value: unknown): value is Plain {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shownFrom(base: string, path: string): string {
  const fromBase = relative(base, path);
  return fromBase === "" || fromBase.startsWith("..") || isAbsolute(fromBase) ? path : fromBase;
}

/** Refuses a member this object does not have; the name of the member is shown, never its value. */
function onlyMembers(object: Plain, allowed: readonly string[], where: string, problem: (message: string) => Refusal): void {
  for (const name of Object.keys(object)) {
    if (!allowed.includes(name)) throw problem(`${where === "" ? "" : `${where}.`}${name} is not an option; the options are ${allowed.join(", ")}.`);
  }
}

function checkShape(value: unknown, problem: (message: string) => Refusal): ServerOptions {
  if (!isPlain(value)) throw problem("the default export must be an object.");
  onlyMembers(value, ["config", "database", "listen", "trustedProxies", "webhooks", "hooks"], "", problem);

  if (!isPlain(value.config)) throw problem("config must be the object core's validateConfig returns.");

  const { database } = value;
  if (!isPlain(database)) throw problem("database must be { path }.");
  onlyMembers(database, ["path"], "database", problem);
  if (typeof database.path !== "string" || database.path === "" || database.path.includes("\0")) {
    throw problem("database.path must be the path of the SQLite file.");
  }

  const { listen } = value;
  if (!isPlain(listen)) throw problem("listen must be { host?, port, public? }.");
  onlyMembers(listen, ["host", "port", "public"], "listen", problem);
  if (listen.host !== undefined && (typeof listen.host !== "string" || listen.host === "")) throw problem("listen.host must be a host name or address.");
  if (typeof listen.port !== "number" || !Number.isInteger(listen.port) || listen.port < 1 || listen.port > 65535) {
    throw problem("listen.port must be a whole number from 1 to 65535.");
  }
  if (listen.public !== undefined && typeof listen.public !== "boolean") throw problem("listen.public must be true or false.");

  const { trustedProxies, webhooks, hooks } = value;
  if (trustedProxies !== undefined) {
    if (!Array.isArray(trustedProxies) || trustedProxies.some((entry) => typeof entry !== "string" || entry === "")) {
      throw problem("trustedProxies must be a list of IP addresses, each a string.");
    }
  }
  if (webhooks !== undefined) {
    if (!Array.isArray(webhooks)) throw problem("webhooks must be a list of { id, url, events? }.");
    webhooks.forEach((endpoint: unknown, index) => {
      if (!isPlain(endpoint)) throw problem(`webhooks[${index}] must be { id, url, events? }.`);
      onlyMembers(endpoint, ["id", "url", "events"], `webhooks[${index}]`, problem);
      for (const name of ["id", "url"]) {
        if (typeof endpoint[name] !== "string" || endpoint[name] === "") throw problem(`webhooks[${index}].${name} must be a non-empty string.`);
      }
    });
  }
  if (hooks !== undefined) {
    if (!isPlain(hooks)) throw problem("hooks must be an object of functions.");
    for (const name of Object.keys(hooks)) {
      if (typeof hooks[name] !== "function") throw problem(`hooks.${name} must be a function.`);
    }
  }
  return value as unknown as ServerOptions;
}

/**
 * Loads and checks the options file: `given` (from --options) or evo-auth.server.mjs in `cwd`. Refuses a file that is
 * missing, cannot be loaded or has a member that is wrong, naming the file and the member and never a value.
 */
export async function loadServerOptions(cwd: string, given?: string): Promise<LoadedOptions> {
  const file = resolve(cwd, given ?? OPTIONS_FILE);
  const shown = shownFrom(cwd, file);
  const isFile = statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  if (!isFile) {
    throw new Refusal(`The server options file ${shown} does not exist. Run evo-auth init --server to write one, or name another with --options <file>.`);
  }
  let loaded: { readonly default?: unknown };
  try {
    loaded = (await import(pathToFileURL(file).href)) as { readonly default?: unknown };
  } catch (error) {
    // The name and code only: a message from the module's own code or a library could quote a value.
    const code = (error as { readonly code?: unknown } | null)?.code;
    const what = `${error instanceof Error ? error.name : "error"}${typeof code === "string" ? ` ${code}` : ""}`;
    throw new Refusal(`The server options file ${shown} could not be loaded (${what}). Run node ${shown} to see why.`);
  }
  if (loaded.default === undefined) throw new Refusal(`${shown}: the module has no default export; export default the options object.`);
  const options = checkShape(loaded.default, (message) => new Refusal(`${shown}: ${message}`));
  return { file, shown, options, databasePath: resolve(dirname(file), options.database.path) };
}
