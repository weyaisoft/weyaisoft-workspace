// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077 TST-0115 TST-0116
// TST-0116: delivery, retries and give-up, with a receiver on loopback and the adapter's clock. The tests move the
// clock and drive the loop with step(); a send that waits past its timeout is tested with a timeout of a moment.

import { describe, expect, it } from "vitest";
import { createMemoryClock } from "@evo-auth/core/testing";
import { DELIVERY_EVENTS, DELIVERY_TIMEOUT_MS, GIVE_UP_AFTER_MS, RETRY_DELAYS_MS, RETRY_STEADY_MS, retryDelayMs, signatureHeader } from "../../src/webhooks/delivery.js";
import { createWebhooks, readWebhookEndpointsUnsigned, redeliverWebhook } from "../../src/webhooks/index.js";
import { freshPath, openAdapter } from "../storage/support.js";
import { deliveryRows, newSecret, signIn, startReceiver, webhookContext, webhooksOver, type Receiver } from "./support.js";

const HOUR = 3_600_000;

/** A storage with one endpoint at `receiver`, a started loop, and one user.created delivery written. */
async function oneDelivery(receiver: Receiver, timeoutMs?: number) {
  const clock = createMemoryClock();
  const path = freshPath();
  const adapter = openAdapter(clock, path);
  const events: string[] = [];
  const webhooks = webhooksOver(adapter, [{ id: "app", url: receiver.url, secret: newSecret() }], {}, events, timeoutMs);
  const storage = adapter.operations(webhookContext(webhooks));
  webhooks.loop.start();
  await signIn(storage);
  // The commit wakes the loop; step() runs after that pass, so the first attempt has been made and recorded.
  await webhooks.loop.step();
  const row = () => {
    const [only] = deliveryRows(path);
    if (only === undefined) throw new Error("test: no delivery row");
    return only;
  };
  return { clock, path, adapter, webhooks, events, row };
}

describe("the schedule", () => {
  it("retries after 5 s, 30 s, 2 min, 10 min, 30 min, 1 h, 3 h and 6 h, then every 6 h, and waits 10 s for an answer", () => {
    expect(RETRY_DELAYS_MS).toEqual([5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000, 10_800_000, 21_600_000]);
    expect([9, 10, 30].map(retryDelayMs)).toEqual([RETRY_STEADY_MS, RETRY_STEADY_MS, RETRY_STEADY_MS]);
    expect(RETRY_STEADY_MS).toBe(6 * HOUR);
    expect(GIVE_UP_AFTER_MS).toBe(72 * HOUR);
    expect(DELIVERY_TIMEOUT_MS).toBe(10_000);
  });
});

describe("an endpoint without its keys", () => {
  it("is never sent to: its loop refuses to start, naming the endpoint and not its URL, and no header is signed without a key", async () => {
    const receiver = await startReceiver();
    const adapter = openAdapter(createMemoryClock(), freshPath());
    const webhooks = createWebhooks({ storage: adapter, endpoints: readWebhookEndpointsUnsigned([{ id: "app", url: receiver.url }]), hooks: {}, logger: () => undefined });
    await signIn(adapter.operations(webhookContext(webhooks)));

    let refusal = "";
    try {
      webhooks.loop.start();
    } catch (error) {
      refusal = (error as Error).message;
    }
    expect(refusal).toBe("webhooks: endpoint app has no signing key, so the delivery loop cannot send to it");
    expect(refusal).not.toContain(receiver.url);
    expect(webhooks.loop.state).toBe("new");
    expect(receiver.received).toEqual([]);
    expect(() => signatureHeader([], "msg_a", 1, "{}")).toThrow("webhooks: a delivery cannot be signed without a key");
  });
});

describe("delivery", () => {
  it("marks a 2xx answer delivered and sends it once", async () => {
    const receiver = await startReceiver();
    receiver.answer = 204;
    const { clock, webhooks, row } = await oneDelivery(receiver);
    expect(receiver.received).toHaveLength(1);
    expect(row()).toMatchObject({ state: "delivered", attempts: 1, firstAttemptAt: clock.now() });
    clock.advance(100 * HOUR);
    await webhooks.loop.step();
    expect(receiver.received).toHaveLength(1);
  });

  it("retries a failing endpoint on the schedule with the same webhook-id, gives up after 72 hours keeping the row, and sends it again on redelivery", async () => {
    const receiver = await startReceiver();
    receiver.answer = 500;
    const { clock, adapter, webhooks, events, row } = await oneDelivery(receiver);
    const firstAttemptAt = clock.now();
    const id = row().id;

    let attempts = 1;
    while (row().state === "pending") {
      const delay = retryDelayMs(attempts);
      expect(row()).toMatchObject({ attempts, nextAttemptAt: clock.now() + delay, firstAttemptAt });
      // Not before it is due.
      clock.advance(delay - 1);
      await webhooks.loop.step();
      expect(receiver.received).toHaveLength(attempts);
      clock.advance(1);
      await webhooks.loop.step();
      attempts += 1;
      expect(receiver.received).toHaveLength(attempts);
    }
    // 0, 5 s, 35 s, 2 min 35 s, 12 min 35 s, 42 min 35 s, 1 h 42 min 35 s, 4 h 42 min 35 s, 10 h 42 min 35 s, then
    // every 6 h: the attempt at 76 h 42 min 35 s is the first failure 72 hours or more after the first attempt.
    expect(attempts).toBe(20);
    expect(clock.now() - firstAttemptAt).toBe(38_555_000 + 11 * 6 * HOUR);
    expect(row()).toMatchObject({ state: "failed", attempts: 20, firstAttemptAt });
    expect(new Set(receiver.received.map((request) => request.headers["webhook-id"]))).toEqual(new Set([id]));
    expect(events.filter((event) => event === DELIVERY_EVENTS.attemptFailed)).toHaveLength(19);
    expect(events.filter((event) => event === DELIVERY_EVENTS.failed)).toHaveLength(1);

    // Failed is kept and no longer sent.
    clock.advance(24 * HOUR);
    await webhooks.loop.step();
    expect(receiver.received).toHaveLength(20);

    receiver.answer = 200;
    expect(await redeliverWebhook(adapter, "msg_unknown")).toEqual({ outcome: "not_found" });
    expect(await redeliverWebhook(adapter, id)).toEqual({ outcome: "redelivered" });
    await webhooks.loop.step();
    expect(receiver.received).toHaveLength(21);
    expect(receiver.received[20]?.headers["webhook-id"]).toBe(id);
    expect(row()).toMatchObject({ state: "delivered", attempts: 1, firstAttemptAt: clock.now() });
    expect(await redeliverWebhook(adapter, id)).toEqual({ outcome: "not_failed", state: "delivered" });
  });

  it("does not follow a redirect: a 3xx is a failed attempt", async () => {
    const receiver = await startReceiver();
    receiver.answer = 302;
    const { clock, row } = await oneDelivery(receiver);
    expect(receiver.received.map((request) => request.path)).toEqual(["/hook"]);
    expect(row()).toMatchObject({ state: "pending", attempts: 1, nextAttemptAt: clock.now() + 5_000 });
  });

  it("counts an answer later than the timeout, and no answer at all, as failed attempts", async () => {
    const slow = await startReceiver();
    slow.answer = "hang";
    const late = await oneDelivery(slow, 200);
    expect(slow.received).toHaveLength(1);
    expect(late.row()).toMatchObject({ state: "pending", attempts: 1 });

    const silent = await startReceiver();
    silent.answer = "drop";
    const dropped = await oneDelivery(silent);
    expect(silent.received).toHaveLength(1);
    expect(dropped.row()).toMatchObject({ state: "pending", attempts: 1 });
  });

  it("sends a delivery again with the same id when the process stopped after sending it and before writing the result", async () => {
    const receiver = await startReceiver();
    const clock = createMemoryClock();
    const path = freshPath();
    const first = openAdapter(clock, path);
    const secret = newSecret();
    const before = webhooksOver(first, [{ id: "app", url: receiver.url, secret }]);
    await signIn(first.operations(webhookContext(before)));
    // The storage is closed while the request is in flight, so the attempt's result can never be written.
    receiver.answer = async () => {
      await first.close();
      return 200;
    };
    before.loop.start();
    await receiver.waitFor(1);
    await before.loop.stop();
    const [unrecorded] = deliveryRows(path);
    expect(unrecorded).toMatchObject({ state: "pending", attempts: 0, firstAttemptAt: null });

    receiver.answer = 200;
    const second = openAdapter(clock, path);
    const after = webhooksOver(second, [{ id: "app", url: receiver.url, secret }]);
    after.loop.start();
    await after.loop.step();
    expect(receiver.received.map((request) => request.headers["webhook-id"])).toEqual([unrecorded?.id, unrecorded?.id]);
    expect(deliveryRows(path)[0]).toMatchObject({ state: "delivered", attempts: 1 });
  });
});
