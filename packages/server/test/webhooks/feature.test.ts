// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077 TST-0115 TST-0116
// TST-0115 and TST-0116, end to end: a storage with one endpoint pointing at a local receiver and a running delivery
// loop. A user created through core's sign-in flow, renamed, banned and deleted produces four deliveries, which arrive
// without any step being called (each commit wakes the loop) and which verifyWebhook accepts with the endpoint's
// secret.

import { describe, expect, it } from "vitest";
import { verifyWebhook } from "@evo-auth/core";
import { freshPath, openAdapter } from "../storage/support.js";
import { GITHUB, deliveryRows, newSecret, signIn, startReceiver, webhookContext, webhooksOver } from "./support.js";

describe("signed webhooks on a running server", () => {
  it("delivers user.created, user.updated twice and user.deleted, each verified by verifyWebhook", async () => {
    const receiver = await startReceiver();
    const secret = newSecret();
    const path = freshPath();
    const adapter = openAdapter({ now: () => Date.now() }, path);
    const webhooks = webhooksOver(adapter, [{ id: "app", url: receiver.url, secret }]);
    const storage = adapter.operations(webhookContext(webhooks));
    webhooks.loop.start();

    const { userId } = await signIn(storage);
    await signIn(storage, { ...GITHUB, displayName: "Ada Lovelace" });
    expect(await storage.banUser(userId)).toEqual({ outcome: "banned" });
    expect(await storage.deleteUserStart(userId)).toEqual({ outcome: "started" });

    await receiver.waitFor(4);
    const events = [];
    for (const request of receiver.received) events.push(await verifyWebhook({ secrets: [secret], headers: request.headers, body: request.body }));
    const summary = events.map((event) =>
      event.type === "user.deleted" ? { type: event.type, id: event.data.id } : { type: event.type, id: event.data.user.id, name: event.data.user.displayName, banned: event.data.user.bannedAt !== undefined },
    );
    expect(summary).toEqual([
      { type: "user.created", id: userId, name: "Ada", banned: false },
      { type: "user.updated", id: userId, name: "Ada Lovelace", banned: false },
      { type: "user.updated", id: userId, name: "Ada Lovelace", banned: true },
      { type: "user.deleted", id: userId },
    ]);
    await webhooks.loop.stop();
    expect(deliveryRows(path).map((row) => [row.state, row.attempts])).toEqual([
      ["delivered", 1],
      ["delivered", 1],
      ["delivered", 1],
      ["delivered", 1],
    ]);
  });
});
