// TST-0130, the hub's part (REQ-0151, ARC-0083): organisations are per app and the hub carries none. With organisations
// on at the hub and the hub session holding an active organisation, the hub's own access token carries o, while the
// id_token its token route gives a client app does not.

import { describe, expect, it } from "vitest";

import { organizationPolicy } from "../../src/config/organizations.js";
import { base64urlDecode } from "../../src/crypto/index.js";
import { flows } from "../../src/storage/index.js";
import { signInThrough } from "../handler/support.js";
import { codeFor, exchange, goodForm, hubWorld, newAttempt } from "./support.js";

function payload(jwt: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(jwt.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

describe("TST-0130: the hub's id_token", () => {
  it("carries no o, though the hub session has an active organisation its own access token carries", async () => {
    const world = await hubWorld({ config: { organizations: { enabled: true, invitationUrl: "https://app.example.com/join" } } });
    const { browser, response } = await signInThrough(world);
    expect(response.status).toBe(303);
    const [user] = world.adapter.dump("users");
    const [session] = world.adapter.dump("sessions");
    const userId = user?._id as string;
    const created = await world.adapter.transact((tx) =>
      flows.createOrganization(tx, { kind: "app" }, userId, { name: "Hub Org", slug: "hub-org", imageUrl: null }, organizationPolicy(world.config)),
    );
    if (created.outcome !== "created") throw new Error("test setup: createOrganization refused");
    const set = await world.adapter.transact((tx) => flows.setActiveOrganization(tx, session?.sessionId as string, created.organization.id));
    expect(set.outcome).toBe("set");

    const refreshed = await browser.send("/token", { method: "POST" });
    expect(refreshed.status).toBe(200);
    expect(payload(((await refreshed.json()) as { accessToken: string }).accessToken).o).toEqual({ id: created.organization.id, slg: "hub-org", rol: "admin" });

    const attempt = await newAttempt();
    const exchanged = await exchange(world, goodForm(await codeFor(browser, attempt), attempt));
    expect(exchanged.status).toBe(200);
    const claims = payload(((await exchanged.json()) as { id_token: string }).id_token);
    expect(claims["sub"]).toBe(userId);
    expect(claims).not.toHaveProperty("o");
  });
});
