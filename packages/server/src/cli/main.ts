// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// The evo-auth-server command line (ARC-0067): reads the arguments and runs one command, in the way core's evo-auth
// command line does. Exit codes: 0 done, 1 refused or failed, 2 unknown command or option. Every command reads the
// server options file (options.ts). Messages name files, members and options, never values.

import { checkCommand } from "./check.js";
import { backupCommand, migrateCommand } from "./database.js";
import { Refusal } from "./refusal.js";
import { startCommand } from "./start.js";
import { secondFactorResealCommand } from "./second-factor.js";
import { usersCommand } from "./users.js";
import { webhooksFailedCommand, webhooksRedeliverCommand } from "./webhooks.js";

/** Where a command runs and where its output goes. Every line written is free of secret values. */
export interface CliIo {
  readonly cwd: string;
  /** The environment the secrets are read from: the process's own. */
  readonly env: Readonly<Record<string, string | undefined>>;
  out(line: string): void;
  err(line: string): void;
  /** Calls `handler` once the process is asked to stop (SIGTERM or SIGINT); returns the function that stops listening for it. */
  onStop(handler: () => void): () => void;
}

export const EXIT_OK = 0;
export const EXIT_REFUSED = 1;
export const EXIT_USAGE = 2;

export const USAGE = `Usage: evo-auth-server <command> [--options <file>]

Commands:
  start                       Run the server: take the runner lease, run the background work and listen. On SIGTERM it
                              finishes the requests in flight, releases the lease and exits 0.
  migrate                     Bring the database file to the schema version this release reads. An older file is first
                              copied beside itself as <file>.pre-v<N>-<timestamp>.bak; a newer file is refused, naming
                              both versions, and nothing is changed.
  backup <dest>               Write a consistent copy of the database to <dest>, a file that does not exist yet. Safe
                              while the server runs.
  check                       Report the database's schema version, the runner lease, each webhook URL and whether each
                              secret it needs is present, by name and never by value. Exits 1 if anything is missing.
  users ban <id>              Ban the user.
  users unban <id>            Lift the ban.
  users delete <id>           Delete the user.
  users second-factor remove <id>
                              Remove the user's second factor, for someone locked out: their sessions end.
  second-factor reseal        While EVO_AUTH_SECOND_FACTOR_KEY is replaced: seal again under it every second factor
                              still under EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS. Prints the counts; exits 1 until it
                              reports 0 and 0. Refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS.
  webhooks failed             List the webhook deliveries that gave up.
  webhooks redeliver <id>     Make a failed delivery due again, with the same id.

Options (every command):
  --options <file>            The server options file. Default: evo-auth.server.mjs in this folder. evo-auth init
                              --server writes it.
  --                          Ends the options: every word after it is an argument, for an id that starts with --.

Commands that write to the database (users, second-factor reseal, webhooks redeliver) create their delivery rows but never deliver them: the
running server sends them. No command except start runs jobs or takes the lease. No command prints a secret.

Exit codes: 0 done; 1 refused or failed; 2 unknown command or option.`;

class UsageError extends Error {}

interface Parsed {
  readonly optionsFile: string | undefined;
  readonly positionals: readonly string[];
}

/**
 * Reads the one option every command has, `--options <file>`, and the command's named positional arguments, in order.
 * Anything else, an option given twice, a missing or an extra argument is a usage error. Only a word that starts with
 * two hyphens is an option: a user id is random base64url text and may start with one hyphen. After a lone `--` every
 * word is an argument, for an id that starts with two.
 */
function parseArguments(args: readonly string[], positionalNames: readonly string[] = []): Parsed {
  let optionsFile: string | undefined;
  const positionals: string[] = [];
  let optionsEnded = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!optionsEnded && arg === "--") {
      optionsEnded = true;
    } else if (!optionsEnded && arg === "--options") {
      if (optionsFile !== undefined) throw new UsageError("--options is given more than once.");
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError("--options needs a value.");
      optionsFile = value;
      i++;
    } else if (!optionsEnded && arg.startsWith("--")) {
      throw new UsageError(`${arg} is not an option of this command.`);
    } else if (positionals.length >= positionalNames.length) {
      throw new UsageError(`${arg} is not expected here.`);
    } else {
      positionals.push(arg);
    }
  }
  const missing = positionalNames[positionals.length];
  if (missing !== undefined) throw new UsageError(`${missing} is needed.`);
  return { optionsFile, positionals };
}

async function dispatch(io: CliIo, argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) throw new UsageError("No command given.");
  if ((command === "--help" || command === "-h") && rest.length === 0) {
    io.out(USAGE);
    return EXIT_OK;
  }
  switch (command) {
    case "start":
      await startCommand(io, parseArguments(rest).optionsFile);
      return EXIT_OK;
    case "migrate":
      await migrateCommand(io, parseArguments(rest).optionsFile);
      return EXIT_OK;
    case "backup": {
      const { optionsFile, positionals } = parseArguments(rest, ["<dest>"]);
      await backupCommand(io, positionals[0]!, optionsFile);
      return EXIT_OK;
    }
    case "check":
      return (await checkCommand(io, parseArguments(rest).optionsFile)) ? EXIT_OK : EXIT_REFUSED;
    case "users": {
      const [sub, ...args] = rest;
      if (sub === "second-factor") {
        const [action, ...idArgs] = args;
        if (action !== "remove") {
          throw new UsageError(action === undefined ? "users second-factor needs remove." : `users second-factor ${action} is not a command.`);
        }
        const { optionsFile, positionals } = parseArguments(idArgs, ["<id>"]);
        await usersCommand(io, "second-factor remove", positionals[0]!, optionsFile);
        return EXIT_OK;
      }
      if (sub !== "ban" && sub !== "unban" && sub !== "delete") {
        throw new UsageError(sub === undefined ? "users needs ban, unban, delete or second-factor." : `users ${sub} is not a command.`);
      }
      const { optionsFile, positionals } = parseArguments(args, ["<id>"]);
      await usersCommand(io, sub, positionals[0]!, optionsFile);
      return EXIT_OK;
    }
    case "second-factor": {
      const [sub, ...args] = rest;
      if (sub !== "reseal") throw new UsageError(sub === undefined ? "second-factor needs reseal." : `second-factor ${sub} is not a command.`);
      return (await secondFactorResealCommand(io, parseArguments(args).optionsFile)) ? EXIT_OK : EXIT_REFUSED;
    }
    case "webhooks": {
      const [sub, ...args] = rest;
      if (sub !== "failed" && sub !== "redeliver") {
        throw new UsageError(sub === undefined ? "webhooks needs failed or redeliver." : `webhooks ${sub} is not a command.`);
      }
      if (sub === "failed") {
        await webhooksFailedCommand(io, parseArguments(args).optionsFile);
      } else {
        const { optionsFile, positionals } = parseArguments(args, ["<id>"]);
        await webhooksRedeliverCommand(io, positionals[0]!, optionsFile);
      }
      return EXIT_OK;
    }
    default:
      throw new UsageError(`${command} is not a command.`);
  }
}

/** Runs one command line and returns its exit code. Messages name files, members and options, never values. */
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
    io.err(`evo-auth-server stopped on an unexpected ${error instanceof Error ? error.name : "error"}.`);
    return EXIT_REFUSED;
  }
}
