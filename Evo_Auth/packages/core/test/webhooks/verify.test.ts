// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0118 TST-0115
// TST-0115, verifyWebhook's part: a delivery is signed here with Node's own crypto, independently of the code under
// test, over "{id}.{timestamp}." and the body's bytes, keyed with the bytes the base64 after whsec_ decodes to, as the
// Standard Webhooks specification describes. verifyWebhook must accept the valid delivery and return the parsed
// event, accept the second-listed secret and the second of two signatures, and throw WebhookError with a stable code
// for every other case, a wrong signature over a body that is not JSON being a signature failure. Every secret is
// generated in the test.

import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { WebhookError, verifyWebhook, type SignedDeliveryInput } from "../../src/index.js";

const MINUTE = 60_000;
const T = 1_790_000_000; // seconds
const NOW = T * 1000;

function newSecret(bytes = 32): string {
  return `whsec_${randomBytes(bytes).toString("base64")}`;
}

/** The Standard Webhooks v1 signature, computed with node:crypto over "{id}.{timestamp}." and the body's bytes. */
function sign(secret: string, id: string, timestamp: string, body: string | Uint8Array): string {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  const mac = createHmac("sha256", key).update(Buffer.concat([Buffer.from(`${id}.${timestamp}.`, "utf8"), bytes])).digest("base64");
  return `v1,${mac}`;
}

const USER = {
  id: "users:1",
  displayName: "Ada Lovelace",
  avatarUrl: null,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_790_000_000_000,
  publicMetadata: { plan: "pro" },
  privateMetadata: { note: "server only" },
  email: "ada@example.com",
  username: "ada.l",
};

const EVENT_BODY = JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: USER } });

interface Delivery {
  readonly secret: string;
  readonly id: string;
  readonly timestamp: string;
  readonly body: string;
  readonly signature: string;
}

function delivery(body = EVENT_BODY, secret = newSecret()): Delivery {
  const id = "msg_test_1";
  const timestamp = String(T);
  return { secret, id, timestamp, body, signature: sign(secret, id, timestamp, body) };
}

function input(d: Delivery, overrides: Partial<SignedDeliveryInput> = {}): SignedDeliveryInput {
  return {
    secrets: [d.secret],
    headers: { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": d.signature },
    body: d.body,
    now: NOW,
    ...overrides,
  };
}

/** The WebhookError the call throws, checked to quote none of the secrets, header values or body given. */
async function refusal(call: SignedDeliveryInput, secrets: readonly string[] = []): Promise<WebhookError> {
  let caught: unknown;
  try {
    await verifyWebhook(call);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(WebhookError);
  const error = caught as WebhookError;
  const headerValues = call.headers instanceof Headers ? [...call.headers.values()] : Object.values(call.headers);
  const quoted = [...secrets, ...call.secrets, ...headerValues, typeof call.body === "string" ? call.body : ""];
  for (const value of quoted) {
    if (typeof value !== "string") continue;
    for (const part of [value, ...value.split(/[ ,]/)]) if (part.length >= 8) expect(error.message).not.toContain(part);
  }
  return error;
}

async function code(call: SignedDeliveryInput): Promise<string> {
  return (await refusal(call)).code;
}

describe("verifyWebhook accepts", () => {
  it("a valid delivery, returning the parsed event", async () => {
    const d = delivery();
    expect(await verifyWebhook(input(d))).toEqual({ type: "user.updated", timestamp: NOW, data: { user: USER } });
  });

  it("user.created with the optional times, and user.deleted with the id", async () => {
    const user = { ...USER, bannedAt: 1, deletedAt: 2, revokedAllAt: 3, avatarUrl: "https://example.com/a.png", email: null };
    const created = JSON.stringify({ type: "user.created", timestamp: NOW, data: { user } });
    expect(await verifyWebhook(input(delivery(created)))).toEqual({ type: "user.created", timestamp: NOW, data: { user } });
    const deleted = JSON.stringify({ type: "user.deleted", timestamp: NOW, data: { id: "users:1" } });
    expect(await verifyWebhook(input(delivery(deleted)))).toEqual({ type: "user.deleted", timestamp: NOW, data: { id: "users:1" } });
  });

  it("TST-0221: a user without a username member, as a delivery signed before usernames, reading it as null; and null as sent", async () => {
    const { username: _dropped, ...older } = USER;
    const before = JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: older } });
    expect(await verifyWebhook(input(delivery(before)))).toEqual({ type: "user.updated", timestamp: NOW, data: { user: { ...older, username: null } } });
    const none = JSON.stringify({ type: "user.created", timestamp: NOW, data: { user: { ...USER, username: null } } });
    expect(await verifyWebhook(input(delivery(none)))).toEqual({ type: "user.created", timestamp: NOW, data: { user: { ...USER, username: null } } });
  });

  it("the six organisation event types, returning their payloads and leaving out private metadata", async () => {
    const organization = {
      id: "organizations:1",
      name: "Acme",
      slug: "acme",
      imageUrl: null,
      createdBy: "users:1",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_790_000_000_000,
      memberCount: 2,
      publicMetadata: { plan: "pro" },
    };
    const membership = { organizationId: "organizations:1", userId: "users:2", role: "member", createdAt: 1_700_000_000_000, updatedAt: 1_790_000_000_000 };
    for (const type of ["organization.created", "organization.updated"] as const) {
      const body = JSON.stringify({ type, timestamp: NOW, data: { organization: { ...organization, privateMetadata: { secret: "x" } } } });
      expect(await verifyWebhook(input(delivery(body)))).toEqual({ type, timestamp: NOW, data: { organization } });
    }
    const deleted = JSON.stringify({ type: "organization.deleted", timestamp: NOW, data: { id: "organizations:1" } });
    expect(await verifyWebhook(input(delivery(deleted)))).toEqual({ type: "organization.deleted", timestamp: NOW, data: { id: "organizations:1" } });
    for (const type of ["organizationMembership.created", "organizationMembership.updated", "organizationMembership.deleted"] as const) {
      const body = JSON.stringify({ type, timestamp: NOW, data: { membership: { ...membership, displayName: "dropped" } } });
      expect(await verifyWebhook(input(delivery(body)))).toEqual({ type, timestamp: NOW, data: { membership } });
    }
  });

  it("leaves out members the event does not name, and keeps metadata as sent", async () => {
    const body = JSON.stringify({
      type: "user.updated",
      timestamp: NOW,
      extra: true,
      data: { user: { ...USER, publicMetadata: { nested: { deep: [1, 2] } }, unknown: "dropped" }, other: 1 },
    });
    expect(await verifyWebhook(input(delivery(body)))).toEqual({
      type: "user.updated",
      timestamp: NOW,
      data: { user: { ...USER, publicMetadata: { nested: { deep: [1, 2] } } } },
    });
  });

  it("the right secret listed second", async () => {
    const d = delivery();
    expect((await verifyWebhook(input(d, { secrets: [newSecret(), d.secret] }))).type).toBe("user.updated");
  });

  it("two signatures in the header where the second is right, as during a rotation", async () => {
    const d = delivery();
    const other = sign(newSecret(), d.id, d.timestamp, d.body);
    const headers = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": `${other} ${d.signature}` };
    expect((await verifyWebhook(input(d, { headers }))).type).toBe("user.updated");
  });

  it("skips signatures of another version and entries in no version's form", async () => {
    const d = delivery();
    const headers = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": `v1a,abc v2,${d.signature.slice(3)} v1 ${d.signature}` };
    expect((await verifyWebhook(input(d, { headers }))).type).toBe("user.updated");
  });

  it("a timestamp exactly five minutes old or ahead", async () => {
    const d = delivery();
    expect((await verifyWebhook(input(d, { now: NOW + 5 * MINUTE }))).type).toBe("user.updated");
    expect((await verifyWebhook(input(d, { now: NOW - 5 * MINUTE }))).type).toBe("user.updated");
  });

  it("a body with multi-byte characters, given as text and as its UTF-8 bytes", async () => {
    const user = { ...USER, displayName: "Zoë Ångström 李 🦊" };
    const body = JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user } });
    const d = delivery(body);
    expect((await verifyWebhook(input(d))).data).toEqual({ user });
    expect((await verifyWebhook(input(d, { body: new TextEncoder().encode(body) }))).data).toEqual({ user });
  });

  it("a header record with mixed-case names, and a Headers object", async () => {
    const d = delivery();
    const record = { "Webhook-Id": d.id, "WEBHOOK-TIMESTAMP": d.timestamp, "webhook-Signature": d.signature, "Content-Type": "application/json" };
    expect((await verifyWebhook(input(d, { headers: record }))).type).toBe("user.updated");
    expect((await verifyWebhook(input(d, { headers: new Headers(record) }))).type).toBe("user.updated");
  });

  it("secrets of 24 and 64 bytes, and the current time when now is left out", async () => {
    for (const bytes of [24, 64]) expect((await verifyWebhook(input(delivery(EVENT_BODY, newSecret(bytes))))).type).toBe("user.updated");
    const id = "msg_now";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const secret = newSecret();
    const headers = { "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": sign(secret, id, timestamp, EVENT_BODY) };
    expect((await verifyWebhook({ secrets: [secret], headers, body: EVENT_BODY })).type).toBe("user.updated");
  });
});

describe("verifyWebhook refuses", () => {
  it("a timestamp 6 minutes old or 6 minutes ahead, and one a millisecond past either boundary", async () => {
    const d = delivery();
    expect(await code(input(d, { now: NOW + 6 * MINUTE }))).toBe("timestamp_out_of_range");
    expect(await code(input(d, { now: NOW - 6 * MINUTE }))).toBe("timestamp_out_of_range");
    expect(await code(input(d, { now: NOW + 5 * MINUTE + 1 }))).toBe("timestamp_out_of_range");
    expect(await code(input(d, { now: NOW - 5 * MINUTE - 1 }))).toBe("timestamp_out_of_range");
  });

  it("a changed body, a wrong secret and a wrong signature", async () => {
    const d = delivery();
    expect(await code(input(d, { body: d.body.replace("Ada", "Eve") }))).toBe("no_matching_signature");
    expect(await code(input(d, { secrets: [newSecret()] }))).toBe("no_matching_signature");
    const headers = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": sign(newSecret(), d.id, d.timestamp, d.body) };
    expect(await code(input(d, { headers }))).toBe("no_matching_signature");
  });

  it("a wrong signature over a body that is not valid JSON as a signature failure, before any parsing", async () => {
    const d = delivery("{not json");
    const headers = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": sign(newSecret(), d.id, d.timestamp, d.body) };
    expect(await code(input(d, { headers }))).toBe("no_matching_signature");
  });

  it("a tampered id, timestamp or body, each alone", async () => {
    const d = delivery();
    const headers = (id: string, timestamp: string) => ({ "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": d.signature });
    expect(await code(input(d, { headers: headers("msg_test_2", d.timestamp) }))).toBe("no_matching_signature");
    expect(await code(input(d, { headers: headers(d.id, String(T + 1)) }))).toBe("no_matching_signature");
    expect(await code(input(d, { body: `${d.body} ` }))).toBe("no_matching_signature");
  });

  it("a header holding only signatures of another version", async () => {
    const d = delivery();
    const headers = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": `v1a,${d.signature.slice(3)}` };
    expect(await code(input(d, { headers }))).toBe("no_matching_signature");
  });

  it("each missing header, by name", async () => {
    const d = delivery();
    const all = { "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": d.signature };
    for (const name of Object.keys(all)) {
      const headers = Object.fromEntries(Object.entries(all).filter(([key]) => key !== name));
      const error = await refusal(input(d, { headers }));
      expect([error.code, error.message]).toEqual(["missing_header", `verifyWebhook: the ${name} header is missing`]);
    }
  });

  it("a header given twice, in a record or appended to a Headers object", async () => {
    const d = delivery();
    const twice = { "webhook-id": d.id, "Webhook-Id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": d.signature };
    expect(await code(input(d, { headers: twice }))).toBe("invalid_header");
    for (const name of ["webhook-signature", "webhook-id"]) {
      const headers = new Headers({ "webhook-id": d.id, "webhook-timestamp": d.timestamp, "webhook-signature": d.signature });
      headers.append(name, headers.get(name) as string);
      expect(await code(input(d, { headers }))).toBe("invalid_header");
    }
  });

  it("a malformed id, signature list or timestamp", async () => {
    const d = delivery();
    const headers = (id: string, timestamp: string, signature: string) => ({ "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": signature });
    expect(await code(input(d, { headers: headers("msg.1", d.timestamp, d.signature) }))).toBe("invalid_header");
    expect(await code(input(d, { headers: headers("", d.timestamp, d.signature) }))).toBe("invalid_header");
    expect(await code(input(d, { headers: headers(d.id, d.timestamp, " ") }))).toBe("invalid_header");
    for (const timestamp of ["1.5", "-1", "", "17e8", "0x1", "99999999999999999999"]) {
      expect(await code(input(d, { headers: headers(d.id, timestamp, d.signature) }))).toBe("invalid_timestamp");
    }
  });

  it("an empty secret list, and a malformed secret named by its position, never its value", async () => {
    const d = delivery();
    expect(await code(input(d, { secrets: [] }))).toBe("invalid_secret");
    const raw = randomBytes(32).toString("base64");
    const bad = [raw, `whsec_${raw}!`, `whsec_${randomBytes(16).toString("base64")}`, `whsec_${randomBytes(65).toString("base64")}`, "whsec_", `whsec_${raw.replace(/=+$/, "")}===`];
    for (const secret of bad) {
      const error = await refusal(input(d, { secrets: [d.secret, secret] }), [secret]);
      expect(error.code).toBe("invalid_secret");
      expect(error.message).toContain("secret 2 of 2");
    }
  });

  it("arguments of the wrong type", async () => {
    const d = delivery();
    const cases: unknown[] = [
      null,
      { ...input(d), extra: 1 },
      { ...input(d), secrets: d.secret },
      { ...input(d), headers: [["webhook-id", d.id]] },
      { ...input(d), headers: { "webhook-id": 1, "webhook-timestamp": d.timestamp, "webhook-signature": d.signature } },
      { ...input(d), body: { text: d.body } },
      { ...input(d), now: "now" },
      { ...input(d), now: Number.NaN },
    ];
    for (const call of cases) {
      await expect(verifyWebhook(call as SignedDeliveryInput)).rejects.toSatisfy((error) => error instanceof WebhookError && error.code === "invalid_argument");
    }
  });

  it("after the signature passes, a body that is not JSON, not UTF-8 or not one of the nine events", async () => {
    const membership = { organizationId: "organizations:1", userId: "users:2", role: "member", createdAt: 1, updatedAt: 2 };
    const bodies = [
      "{not json",
      "[]",
      JSON.stringify({ type: "invitation.created", timestamp: NOW, data: { id: "invitations:1" } }),
      JSON.stringify({ type: "organization.created", timestamp: NOW, data: { organization: { id: "organizations:1" } } }),
      JSON.stringify({ type: "organization.deleted", timestamp: NOW, data: { id: "" } }),
      JSON.stringify({ type: "organizationMembership.created", timestamp: NOW, data: { membership: { ...membership, role: 1 } } }),
      JSON.stringify({ type: "organizationMembership.deleted", timestamp: NOW, data: { membership: { ...membership, updatedAt: "now" } } }),
      JSON.stringify({ type: "user.banned", timestamp: NOW, data: { user: USER } }),
      JSON.stringify({ type: "user.updated", timestamp: "now", data: { user: USER } }),
      JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: { ...USER, id: 1 } } }),
      JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: { ...USER, publicMetadata: [] } } }),
      JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: { ...USER, email: undefined } } }),
      JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: { ...USER, bannedAt: "yesterday" } } }),
      JSON.stringify({ type: "user.updated", timestamp: NOW, data: { user: { ...USER, username: 7 } } }),
      JSON.stringify({ type: "user.deleted", timestamp: NOW, data: { id: "" } }),
    ];
    for (const body of bodies) expect(await code(input(delivery(body)))).toBe("invalid_body");
    const bytes = Uint8Array.from([0x7b, 0xff, 0x7d]);
    const secret = newSecret();
    const headers = { "webhook-id": "msg_b", "webhook-timestamp": String(T), "webhook-signature": sign(secret, "msg_b", String(T), bytes) };
    expect(await code({ secrets: [secret], headers, body: bytes, now: NOW })).toBe("invalid_body");
  });

  it("with an error whose name, code and message cannot be changed", async () => {
    const error = await refusal(input(delivery(), { secrets: [newSecret()] }));
    expect(error.name).toBe("WebhookError");
    expect(error).toBeInstanceOf(Error);
    expect(() => Object.assign(error, { code: "other" })).toThrow(TypeError);
  });
});
