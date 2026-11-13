// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// What the commands that act on the database share (ARC-0067): opening the file the server options name, and the
// operation context a command runs with. The context is the one the server builds: the settings read from the
// validated config, the app's hooks with the webhook writer around them, and the writer's slot. A command that writes
// through it creates the delivery rows its changes call for and never delivers them, because no delivery loop or job
// runner is started here and no lease is taken.

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { isValidatedConfig, type AuthConfig } from "@evo-auth/core";
import type { Hooks, OperationContext, StorageSettings } from "@evo-auth/core/storage";
import { openSqliteStorage, type SqliteAdapter } from "../storage/adapter.js";
import { createWebhooks, readWebhookEndpoints } from "../webhooks/index.js";
import type { CliIo } from "./main.js";
import type { LoadedOptions } from "./options.js";
import { Refusal } from "./refusal.js";

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "an unknown error";
}

/** The message as a sentence: the messages of the server's own checks name a setting or a variable and end without a full stop. */
export function sentence(message: string): string {
  return /[.!?]$/.test(message) ? message : `${message}.`;
}

/** The config of the options file, which must be what core's validateConfig returned. */
export function validatedConfig(loaded: LoadedOptions): AuthConfig {
  const { config } = loaded.options;
  if (!isValidatedConfig(config)) throw new Refusal(`${loaded.shown}: config must be the object core's validateConfig returns.`);
  return config;
}

/**
 * Opens the database file the options name. It must exist, so a mistyped path does not leave a new file behind: only
 * start creates the file. A file a newer release wrote is refused, naming both versions.
 */
export function openExistingDatabase(loaded: LoadedOptions, command: string): SqliteAdapter {
  if (!existsSync(loaded.databasePath)) {
    throw new Refusal(`${command} refused: there is no database file at ${basename(loaded.databasePath)}, the path the server options name.`);
  }
  try {
    return openSqliteStorage({ path: loaded.databasePath });
  } catch (error) {
    throw new Refusal(`${command} failed: ${sentence(messageOf(error))}`);
  }
}

/** The settings the flows read, each from the setting its StorageSettings doc names, as the server derives them. */
function storageSettings(config: AuthConfig): StorageSettings {
  const { sign_in_account: signIn, session_refresh: refresh } = config.rateLimits;
  return Object.freeze({
    sessionLifetimeSeconds: config.session.lifetimeSeconds,
    refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
    authEventsRetentionSeconds: config.authEvents.retentionSeconds,
    signInAccountLimit: Object.freeze({ limit: signIn.limit, windowSeconds: signIn.windowSeconds }),
    sessionRefreshLimit: Object.freeze({ limit: refresh.limit, windowSeconds: refresh.windowSeconds }),
  });
}

/**
 * The context the server's operations run with, for a command that changes users: a missing or malformed webhook secret
 * refuses it, naming the variable, as it refuses the server.
 */
export function operationContext(io: CliIo, loaded: LoadedOptions, adapter: SqliteAdapter): OperationContext {
  const config = validatedConfig(loaded);
  let webhooks: ReturnType<typeof createWebhooks>;
  try {
    webhooks = createWebhooks({
      storage: adapter,
      endpoints: readWebhookEndpoints(loaded.options.webhooks, io.env),
      hooks: (loaded.options.hooks ?? {}) as Hooks,
      logger: () => undefined,
    });
  } catch (error) {
    throw new Refusal(sentence(messageOf(error)));
  }
  return Object.freeze({
    settings: storageSettings(config),
    hooks: webhooks.hooks,
    ...(webhooks.webhookSlot === undefined ? {} : { webhookSlot: webhooks.webhookSlot }),
  });
}
