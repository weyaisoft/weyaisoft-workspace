// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// evo-auth-server start (REQ-0121, REQ-0123, ARC-0067): loads the server options, reads the secrets from the
// environment, opens the database file (creating it when it is missing), builds the server with createServer and
// listens. It prints one line saying where it listens and runs until it is told to stop: on SIGTERM or SIGINT it
// calls close(), so the requests in progress finish and the runner's lease is released, and it returns, which exits
// 0. A refusal at start, a bad option, a missing or malformed secret, the lease held by another server or the port in
// use, is printed with its message and exits 1; the lease and the storage are released first.

import { fromEnv, type AuthSecrets } from "@evo-auth/core";
import type { Hooks } from "@evo-auth/core/storage";
import { createServer, type AuthServer, type ListeningAddress } from "../server/create-server.js";
import { createSqliteStorage, type SqliteStorage } from "../storage/adapter.js";
import { readWebhookEndpoints } from "../webhooks/index.js";
import { messageOf, sentence, validatedConfig } from "./context.js";
import type { CliIo } from "./main.js";
import { loadServerOptions, type LoadedOptions } from "./options.js";
import { Refusal } from "./refusal.js";

/** A refusal that names the setting or variable and never a value, from a check the server or core made. */
function refused(error: unknown): Refusal {
  return new Refusal(sentence(messageOf(error)));
}

/** What went wrong in listen(): the port's own failures say which port, and the others are the server's own messages. */
function listenRefusal(error: unknown, loaded: LoadedOptions): Refusal {
  const { host = "127.0.0.1", port } = loaded.options.listen;
  const code = (error as { readonly code?: unknown } | null)?.code;
  if (code === "EADDRINUSE") {
    return new Refusal(`listen.port ${port} is already in use on ${host}; stop what holds it, or choose another port in ${loaded.shown}.`);
  }
  if (typeof code === "string") return new Refusal(`The server could not listen on ${host} port ${port} (${code}); check listen.host and listen.port in ${loaded.shown}.`);
  return refused(error);
}

function address({ host, port }: ListeningAddress): string {
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
}

export async function startCommand(io: CliIo, optionsFile: string | undefined): Promise<void> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const { options } = loaded;
  const config = validatedConfig(loaded);

  // Everything that comes from the environment is read before the database file is opened.
  let secrets: AuthSecrets;
  try {
    secrets = fromEnv(io.env, "auth");
    readWebhookEndpoints(options.webhooks, io.env);
  } catch (error) {
    throw refused(error);
  }

  let storage: SqliteStorage;
  try {
    storage = createSqliteStorage({ path: loaded.databasePath });
  } catch (error) {
    throw new Refusal(`start failed: ${sentence(messageOf(error))}`);
  }
  let server: AuthServer;
  try {
    server = createServer({
      config,
      secrets,
      storage,
      listen: options.listen,
      ...(options.trustedProxies === undefined ? {} : { trustedProxies: options.trustedProxies }),
      ...(options.webhooks === undefined ? {} : { webhooks: options.webhooks }),
      ...(options.hooks === undefined ? {} : { hooks: options.hooks as Hooks }),
    });
  } catch (error) {
    await storage.close();
    throw refused(error);
  }

  // The stop is armed before listening, so a signal that arrives while the server is starting is answered once it is up.
  let stop!: () => void;
  const stopRequested = new Promise<void>((resolve) => (stop = resolve));
  const disarm = io.onStop(stop);
  let bound: ListeningAddress;
  try {
    bound = await server.listen();
  } catch (error) {
    disarm();
    await server.close();
    throw listenRefusal(error, loaded);
  }
  io.out(`evo-auth-server is listening on ${address(bound)}, database ${loaded.databasePath}.`);
  await stopRequested;
  disarm();
  await server.close();
}
