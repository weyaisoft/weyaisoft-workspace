// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0071 REQ-0074 ARC-0023 IMP-0017 IMP-0042
// The evo-auth command line (ARC-0023): reads the arguments and runs init, keys generate, keys rotate, keys activate
// or check. There is no ban command (REQ-0025). Exit codes: 0 done, 1 refused or failed, 2 unknown command or option.

import { activate } from "./activate.js";
import { check } from "./check.js";
import { init } from "./init.js";
import { initStack } from "./init-stack.js";
import { Refusal } from "./key-file.js";
import { keysGenerate, keysRotate } from "./keys.js";
import { STACKS, isStack } from "./stack.js";

/** Where a command runs and where its output goes. Every line written is free of secret values. */
export interface CliIo {
  readonly cwd: string;
  /** npm_config_user_agent, which names the package manager the command was run under; unset when node ran it directly. */
  readonly userAgent?: string;
  out(line: string): void;
  err(line: string): void;
}

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;

export const USAGE = `Usage: evo-auth <command> [options]

Commands:
  init                  Write evo-auth.config.ts and .env.example, write a new EVO_AUTH_SECRET to the env file,
                        and print the command that installs the packages, for the package manager it was run under.
    --stack <stack>     Write a working starting point for tanstack-server, tanstack-convex or nextjs-server: the
                        config (email and password, the development sender, no provider), the auth route, the
                        sign-in and sign-up pages and the server files, never over an existing file. Every secret
                        and the signing keys go to .env.local, which git must ignore; for Convex they are also
                        set on the deployment. The edits to existing files are printed, never made.
    --from <where>      Install from the release tarballs instead of the registry: an http or https URL prefix, or
                        a folder.
    --file <file>       The env file for the master secret. Default: .env.local
    --hub <url>         Sign in through the shared sign-in server at <url>, its publicUrl: the config lists
                        evoHub({ url }) instead of github(), and .env.example has no provider variable.
    --server            A project that runs @evo-auth/server: also write evo-auth.server.mjs, the options file every
                        evo-auth-server command reads (database file, listen address, proxies, webhooks, hooks),
                        and print the install command with the server package in place of the Convex one.
  keys generate         Make a P-256 signing key and write EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS to the
                        env file. Refused when the file already holds keys.
  keys rotate           Stage a new signing key: add its public key to EVO_AUTH_PUBLIC_KEYS and keep its private
                        key as EVO_AUTH_STAGED_SIGNING_KEY. Signing does not change until keys activate.
    --file <file>       The env file. Default: .env.local
    --convex            Also set the changed variables on the Convex deployment with the project's Convex command
                        line. Each value is passed on standard input, never on a command line.
  keys activate <kid>   Make the staged key the signing key once you type yes. <kid> must be the staged key's kid.
                        EVO_AUTH_SIGNING_KEY becomes the staged key; the previous signing key is kept as
                        EVO_AUTH_STAGED_SIGNING_KEY and stays in EVO_AUTH_PUBLIC_KEYS until its removeAfter, so
                        keys activate <previous kid> rolls back until then.
    --file <file>       The env file. Default: .env.local
    --convex            Refused until the Convex deployment's EVO_AUTH_PUBLIC_KEYS lists the staged key; then set
                        EVO_AUTH_SIGNING_KEY and EVO_AUTH_PUBLIC_KEYS there, each value on standard input.
  check                 Check evo-auth.config.ts and the env file, compare the public key sets with the published
                        JWKS, and print the callback URLs, the client-address mode and the cookie mode. Names
                        every missing, weak or differing item, never a value, and exits 1 if there is any.
    --file <file>       The env file. Default: .env.local
    --convex            Also compare with the Convex deployment's EVO_AUTH_PUBLIC_KEYS.

Key files: init and the keys commands write only to an env file that git confirms is ignored, never through a
symbolic link, and never replace an existing key. The file is created with mode 0600 (read and write for its owner
only). On Windows the mode does not restrict access: the file gets its folder's permissions, so keep the project in
a folder only your account can read. No command prints a secret or key value.

Exit codes: 0 done; 1 refused or failed; 2 unknown command or option.`;

class UsageError extends Error {}

interface Parsed {
  readonly values: Map<string, string>;
  readonly switches: Set<string>;
}

/** Reads `--name value` options and `--name` switches; anything else, or an option given twice, is a usage error. */
function parseOptions(args: readonly string[], withValue: readonly string[], switches: readonly string[]): Parsed {
  const parsed: Parsed = { values: new Map(), switches: new Set() };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (parsed.values.has(arg) || parsed.switches.has(arg)) throw new UsageError(`${arg} is given more than once.`);
    if (withValue.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value.`);
      parsed.values.set(arg, value);
      i++;
    } else if (switches.includes(arg)) {
      parsed.switches.add(arg);
    } else {
      throw new UsageError(arg.startsWith("-") ? `${arg} is not an option of this command.` : `${arg} is not expected here.`);
    }
  }
  return parsed;
}

async function dispatch(io: CliIo, argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) throw new UsageError("No command given.");
  if ((command === "--help" || command === "-h") && rest.length === 0) {
    io.out(USAGE);
    return EXIT_OK;
  }
  switch (command) {
    case "init": {
      const options = parseOptions(rest, ["--from", "--file", "--hub", "--stack"], ["--server", "--convex"]);
      const stack = options.values.get("--stack");
      if (stack !== undefined) {
        if (!isStack(stack)) throw new UsageError(`--stack must be one of ${STACKS.join(", ")}.`);
        const others = ["--file", "--hub"].filter((name) => options.values.has(name)).concat(["--server", "--convex"].filter((name) => options.switches.has(name)));
        if (others.length > 0) {
          throw new Refusal(`${others.join(" and ")} cannot be given with --stack: a stack writes its own config and server files, and its secrets to .env.local. init changed nothing.`);
        }
        await initStack(io, { stack, from: options.values.get("--from") });
        return EXIT_OK;
      }
      const server = options.switches.has("--server");
      if (options.switches.has("--convex")) {
        // --convex belongs to the keys commands; a server project has no Convex deployment (ARC-0067).
        if (server) throw new Refusal("--convex has no meaning with --server: a server project has no Convex deployment. init changed nothing.");
        throw new UsageError("--convex is not an option of this command.");
      }
      init(io, { from: options.values.get("--from"), envFile: options.values.get("--file"), hub: options.values.get("--hub"), server });
      return EXIT_OK;
    }
    case "keys": {
      const [sub, ...args] = rest;
      if (sub === "activate") return activate(io, args);
      if (sub !== "generate" && sub !== "rotate") {
        throw new UsageError(sub === undefined ? "keys needs generate, rotate or activate." : `keys ${sub} is not a command.`);
      }
      const options = parseOptions(args, ["--file"], ["--convex"]);
      const keysOptions = { envFile: options.values.get("--file"), convex: options.switches.has("--convex") };
      await (sub === "generate" ? keysGenerate(io, keysOptions) : keysRotate(io, keysOptions));
      return EXIT_OK;
    }
    case "check":
      return check(io, rest);
    default:
      throw new UsageError(`${command} is not a command.`);
  }
}

/** Runs one command line and returns its exit code. Messages name files, variables and options, never values. */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  if (argv.length > 0 && argv.slice(1).some((arg) => arg === "--help" || arg === "-h")) {
    io.out(USAGE);
    return EXIT_OK;
  }
  try {
    return await dispatch(io, argv);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(error.message);
      io.err(USAGE);
      return EXIT_USAGE;
    }
    if (error instanceof Refusal) {
      io.err(error.message);
      return EXIT_REFUSED;
    }
    // An unexpected fault: its name only, since a message from a library could quote a value.
    io.err(`evo-auth stopped on an unexpected ${error instanceof Error ? error.name : "error"}.`);
    return EXIT_REFUSED;
  }
}
