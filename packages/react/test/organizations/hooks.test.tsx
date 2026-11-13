// The organisation hooks: useOrganization takes the active organisation from the token's o claim and its permissions from
// GET /organizations/detail, never from the role's name; useOrganizationList lists the user's organisations with
// canCreate, creates one, and setActive replaces the held access token through POST /organizations/active inside the
// refresh lock. With organisations off nothing is requested.

import { type ReactNode, act, createElement } from "react";
import { describe, expect, it } from "vitest";

import { useOrganization, useOrganizationList, type UseOrganizationListResult, type UseOrganizationResult } from "../../src/hooks/index.js";
import { useAuthContext } from "../../src/provider/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { SID_A, channelLog, makeToken, signedIn, tokenReply } from "../provider/fakes.js";
import { CONFIG, installEnvironment, makeContext, mountHook, mountProvided, ok, server, settle } from "../hooks/harness.js";

installEnvironment();

const ORGS: PublicConfig = Object.freeze({ ...CONFIG, organizations: Object.freeze({ enabled: true, roles: Object.freeze([{ key: "admin", label: "Admin" }, { key: "member", label: "Member" }]) }) });
const HARBOUR = { id: "org_harbour", slg: "harbour-lights", rol: "admin" };
const KESTREL = { id: "org_kestrel", slg: "kestrel", rol: "member" };
const profile = (id: string, name: string) => ({ id, name, slug: name.toLowerCase().replaceAll(" ", "-"), imageUrl: null, createdAt: 1_700_000_000_000, memberCount: 3 });

const listBody = {
  organizations: [
    { id: "org_harbour", name: "Harbour Lights", slug: "harbour-lights", imageUrl: null, memberCount: 6, role: "admin" },
    { id: "org_kestrel", name: "Kestrel", slug: "kestrel", imageUrl: null, memberCount: 2, role: "member" },
  ],
  canCreate: false,
};

interface Seen {
  readonly org: UseOrganizationResult;
  readonly list: UseOrganizationListResult;
  readonly token: () => Promise<string | null>;
}

/** Mounts the real provider, signed in with a token, and records both hooks on every render. */
async function provided(token: string, config: PublicConfig = ORGS): Promise<{ last(): Seen }> {
  const seen: Seen[] = [];
  function Probe(): ReactNode {
    const { getToken } = useAuthContext();
    seen.push({ org: useOrganization(), list: useOrganizationList(), token: () => getToken() });
    return null;
  }
  await mountProvided(() => createElement(Probe), { publicConfig: config, initialState: signedIn(token) });
  return { last: () => seen[seen.length - 1] as Seen };
}

describe("useOrganization", () => {
  it("reads the active organisation from the token and its permissions from the server", async () => {
    server.current.reply(ok({ organization: profile("org_harbour", "Harbour Lights"), role: "admin", permissions: ["org:profile:manage", "reports:read"] }), ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A, o: HARBOUR }));
    const { org } = tab.last();
    expect(server.current.calls.map((call) => call.url)).toContain(`${CONFIG.basePath}/organizations/detail?organizationId=org_harbour`);
    expect(org.isLoaded).toBe(true);
    expect(org.organization?.name).toBe("Harbour Lights");
    expect(org.role).toBe("admin");
    expect(org.has("org:profile:manage")).toBe(true);
    expect(org.has("reports:read")).toBe(true);
    // Never guessed from the role's name: a permission the server did not list is false, even for admin.
    expect(org.has("org:profile:delete")).toBe(false);
  });

  it("has no organisation and asks nothing when none is active", async () => {
    server.current.reply(ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A }));
    const { org } = tab.last();
    expect(org).toMatchObject({ isLoaded: true, organization: null, role: null, permissions: [] });
    expect(org.has("org:memberships:read")).toBe(false);
    expect(server.current.calls.some((call) => call.url.includes("/organizations/detail"))).toBe(false);
  });

  it("asks nothing with organisations off, even for a token that names one", async () => {
    const tab = await mountHook(makeContext({ organization: { id: "org_harbour", slug: "harbour-lights", role: "admin" } }).value, useOrganization);
    expect(tab.last()).toMatchObject({ isLoaded: true, organization: null, role: null });
    expect(server.current.calls).toEqual([]);
  });
});

describe("useOrganizationList", () => {
  it("lists the user's organisations with their roles and whether they may create one", async () => {
    server.current.reply(ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A }));
    const { list } = tab.last();
    expect(list.isLoaded).toBe(true);
    expect(list.organizations.map((entry) => [entry.name, entry.role])).toEqual([
      ["Harbour Lights", "admin"],
      ["Kestrel", "member"],
    ]);
    expect(list.canCreate).toBe(false);
  });

  it("setActive posts the id inside the refresh lock and replaces the held token with the one answered", async () => {
    const first = makeToken({ sid: SID_A, o: HARBOUR });
    server.current.reply(ok({ organization: profile("org_harbour", "Harbour Lights"), role: "admin", permissions: ["org:profile:manage"] }), ok(listBody));
    const tab = await provided(first);
    const next = makeToken({ sid: SID_A, o: KESTREL });
    server.current.reply(tokenReply(next), ok({ organization: profile("org_kestrel", "Kestrel"), role: "member", permissions: ["org:memberships:read"] }));
    let result: unknown;
    await act(async () => {
      result = await tab.last().list.setActive("org_kestrel");
    });
    await settle();
    expect(result).toEqual({ ok: true, value: null });
    const call = server.current.calls.find((entry) => entry.url === `${CONFIG.basePath}/organizations/active`);
    expect(call?.init?.method).toBe("POST");
    expect(call?.init?.body).toBe(JSON.stringify({ organizationId: "org_kestrel" }));
    expect((call?.init?.headers as Record<string, string> | undefined)?.Authorization).toBe(`Bearer ${first}`);
    expect(call?.lockHeld).toBe(true);
    expect(await tab.last().token()).toBe(next);
    expect(channelLog).toContainEqual({ type: "token", accessToken: next });
    expect(tab.last().org.role).toBe("member");
    expect(tab.last().org.organization?.name).toBe("Kestrel");
    expect(tab.last().org.has("org:profile:manage")).toBe(false);
  });

  it("setActive(null) leaves no organisation active", async () => {
    server.current.reply(ok({ organization: profile("org_harbour", "Harbour Lights"), role: "admin", permissions: [] }), ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A, o: HARBOUR }));
    server.current.reply(tokenReply(makeToken({ sid: SID_A })));
    await act(async () => {
      await tab.last().list.setActive(null);
    });
    await settle();
    expect(server.current.calls.at(-1)?.init?.body).toBe(JSON.stringify({ organizationId: null }));
    expect(tab.last().org.organization).toBeNull();
  });

  it("setActive keeps the held token when the server refuses, and says not_found for a non-member", async () => {
    const first = makeToken({ sid: SID_A });
    server.current.reply(ok(listBody));
    const tab = await provided(first);
    server.current.reply({ status: 404, body: { error: "not_found" } });
    let result: unknown;
    await act(async () => {
      result = await tab.last().list.setActive("org_other");
    });
    expect(result).toEqual({ ok: false, error: "not_found" });
    expect(await tab.last().token()).toBe(first);
  });

  it("create posts name, slug and image, and loads the list again", async () => {
    server.current.reply(ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A }));
    server.current.reply(ok({ organization: profile("org_new", "Saltmarsh Press"), role: "admin" }), ok({ ...listBody, canCreate: true }));
    let result: unknown;
    await act(async () => {
      result = await tab.last().list.create({ name: "Saltmarsh Press", slug: "saltmarsh-press", imageUrl: "https://img.example.com/s.png" });
    });
    await settle();
    expect(result).toMatchObject({ ok: true, value: { role: "admin", organization: { id: "org_new" } } });
    const call = server.current.calls.find((entry) => entry.url === `${CONFIG.basePath}/organizations` && entry.init?.method === "POST");
    expect(call?.init?.body).toBe(JSON.stringify({ name: "Saltmarsh Press", slug: "saltmarsh-press", imageUrl: "https://img.example.com/s.png" }));
    expect(tab.last().list.canCreate).toBe(true);
  });

  it("create reports a slug already taken by its reason", async () => {
    server.current.reply(ok(listBody));
    const tab = await provided(makeToken({ sid: SID_A }));
    server.current.reply({ status: 400, body: { error: "invalid_request", reason: "slug_taken" } });
    let result: unknown;
    await act(async () => {
      result = await tab.last().list.create({ name: "Harbour", slug: "harbour-lights" });
    });
    expect(result).toEqual({ ok: false, error: "slug_taken" });
  });

  it("with organisations off: nothing loaded, and every action refused without a request", async () => {
    const tab = await mountHook(makeContext().value, useOrganizationList);
    expect(tab.last()).toMatchObject({ isLoaded: true, organizations: [], canCreate: false });
    expect(await tab.last().setActive("org_harbour")).toEqual({ ok: false, error: "refused" });
    expect(await tab.last().create({ name: "A", slug: "a" })).toEqual({ ok: false, error: "refused" });
    expect(server.current.calls).toEqual([]);
  });
});
