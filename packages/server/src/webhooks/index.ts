// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// Signed webhooks for the server (ARC-0064, REQ-0118), in one call: createWebhooks takes the open storage, the
// endpoints with their secrets (readWebhookEndpoints), the app's hooks and the logger, and returns what the operations'
// context carries and the delivery loop.
//
// The writer sits in three places, each inside the operation's transaction: the webhook slot gives user.updated for
// every operation that writes a user's row or accounts other than creation and deletion, and the organisation and
// membership events (ARC-0089), and the app's onUserCreated and onUserDeleted are wrapped to give user.created and
// user.deleted. A delivery is written only for an endpoint whose events list takes the type; an endpoint without a list
// takes the three user events. A wrapped hook calls the app's own first, with
// the same event, and writes only when it returns, so a hook that throws discards the change and its deliveries
// alike. onUserUpdated and onSignIn are the app's own, unchanged, so the app's hooks run exactly as they would without
// webhooks (REQ-0024). With no endpoint, the hooks are the app's and no slot is set.

import type { Logger } from "@evo-auth/core";
import type { Hooks, OperationContext } from "@evo-auth/core/storage";
import type { SqliteAdapter } from "../storage/adapter.js";
import { createDeliveryLoop, type DeliveryInternals, type DeliveryLoop } from "./delivery.js";
import type { WebhookEndpoint } from "./endpoints.js";
import { writeDeliveries } from "./outbox.js";

export interface WebhooksOptions {
  /** The open storage the deliveries are written to and read from. */
  readonly storage: SqliteAdapter;
  /** The endpoints, as readWebhookEndpoints returns them. */
  readonly endpoints: readonly WebhookEndpoint[];
  /** The app's own hooks. */
  readonly hooks: Hooks;
  /** Core's logger: the loop passes it event names only. */
  readonly logger: Logger;
}

/** What the server's operations run with, and the loop that sends. */
export interface Webhooks {
  /** The app's hooks, with onUserCreated and onUserDeleted also writing their deliveries. */
  readonly hooks: Hooks;
  /** The webhook slot of the operations' context; absent when there is no endpoint. */
  readonly webhookSlot?: NonNullable<OperationContext["webhookSlot"]>;
  /** The delivery loop: the running server starts it after the job runner, and stops it before. */
  readonly loop: DeliveryLoop;
}

const HOOK_NAMES = ["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn"] as const;

/** The app's hooks, read once: an object whose hooks are functions or absent. */
function readHooks(hooks: unknown): Hooks {
  if (hooks === null || typeof hooks !== "object") throw new TypeError("webhooks: the app's hooks must be an object");
  const read: Record<string, unknown> = {};
  for (const name of HOOK_NAMES) {
    const hook = (hooks as Record<string, unknown>)[name];
    if (hook !== undefined && typeof hook !== "function") throw new TypeError(`webhooks: the hook ${name} must be a function`);
    if (hook !== undefined) read[name] = hook;
  }
  return read as Hooks;
}

/** Builds the writer around the app's hooks and the delivery loop of `endpoints`. */
export function createWebhooks(options: WebhooksOptions, internals: DeliveryInternals = {}): Webhooks {
  const { storage, endpoints, logger } = options;
  const app = readHooks(options.hooks);
  const loop = createDeliveryLoop(storage, endpoints, logger, internals);
  if (endpoints.length === 0) return Object.freeze({ hooks: Object.freeze(app), loop });

  const taking = Object.freeze(endpoints.map((endpoint) => ({ id: endpoint.id, events: endpoint.events })));
  const { onUserCreated, onUserDeleted } = app;
  const hooks: Hooks = Object.freeze<Hooks>({
    ...app,
    onUserCreated: async (event) => {
      await onUserCreated?.(event);
      writeDeliveries(storage, taking, { type: "user.created", user: event.user });
    },
    onUserDeleted: async (event) => {
      await onUserDeleted?.(event);
      writeDeliveries(storage, taking, { type: "user.deleted", user: event.user });
    },
  });
  const webhookSlot: NonNullable<OperationContext["webhookSlot"]> = (event) => {
    writeDeliveries(storage, taking, event);
  };
  return Object.freeze({ hooks, webhookSlot, loop });
}

export {
  DEFAULT_WEBHOOK_EVENT_TYPES,
  WEBHOOK_EVENT_TYPES,
  readWebhookEndpoints,
  readWebhookEndpointsUnsigned,
  webhookSecretVariables,
  type WebhookEndpoint,
  type WebhookEndpointInput,
  type WebhookEventType,
} from "./endpoints.js";
export { redeliverWebhook, type RedeliverOutcome } from "./outbox.js";
export type { DeliveryLoop, DeliveryStep } from "./delivery.js";
