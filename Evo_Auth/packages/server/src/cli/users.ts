// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// evo-auth-server users ban|unban|delete <id> (REQ-0121, ARC-0067): core's own operation through createAuthApi, on the
// database file the server options name, with the operation context the server uses. So a ban does what a ban through
// the admin API does, including writing its user.updated delivery rows, and the app's hooks run. Nothing is delivered,
// no job runs and no lease is taken: the command works while the server runs and while it is stopped, and the running
// server's delivery loop and job runner do the rest.
//
// evo-auth-server users second-factor remove <id> (ARC-0119) removes the user's second factor through the server API's
// removeSecondFactor: every session of the user ends with credential_removed, second_factor_removed is recorded with no
// actor, and, while email.sender is set, the administrator's wording of the second_factor_removed notice is queued for
// the user's email account, which the running server's job runner sends.

import { createAuthApi } from "@evo-auth/core";
import { openExistingDatabase, operationContext, validatedConfig } from "./context.js";
import type { CliIo } from "./main.js";
import { loadServerOptions } from "./options.js";
import { Refusal } from "./refusal.js";

export type UsersAction = "ban" | "unban" | "delete" | "second-factor remove";

export async function usersCommand(io: CliIo, action: UsersAction, id: string, optionsFile: string | undefined): Promise<void> {
  const loaded = await loadServerOptions(io.cwd, optionsFile);
  const adapter = openExistingDatabase(loaded, `users ${action}`);
  try {
    // The config goes to the server API so removeSecondFactor knows whether a sender is set to send its notice.
    const api = createAuthApi(adapter.operations(operationContext(loaded, adapter)), validatedConfig(loaded));
    const notFound = new Refusal(`No user has the id ${id}.`);
    switch (action) {
      case "ban": {
        if ((await api.banUser(id)).outcome === "not_found") throw notFound;
        io.out(`Banned user ${id}. Their sessions have ended and stay refused until users unban.`);
        return;
      }
      case "unban": {
        if ((await api.unbanUser(id)).outcome === "not_found") throw notFound;
        io.out(`Lifted the ban on user ${id}. Sessions from before the ban stay ended.`);
        return;
      }
      case "second-factor remove": {
        if ((await api.removeSecondFactor(id)).outcome === "not_found") throw new Refusal(`User ${id} does not exist or has no second factor.`);
        // Whether a notice was queued is not in the outcome, so the line says when one is sent and promises none.
        io.out(
          `Removed the second factor of user ${id}. Their sessions have ended. When email.sender is set and they have an email account, the running server emails them that it was turned off.`,
        );
        return;
      }
      case "delete": {
        const { outcome } = await api.deleteUser(id);
        if (outcome === "not_found") throw notFound;
        io.out(
          outcome === "already_deleted"
            ? `User ${id} is already deleted.`
            : `Started deleting user ${id}. Their access has ended, and the running server removes their rows.`,
        );
        return;
      }
    }
  } finally {
    await adapter.close();
  }
}
