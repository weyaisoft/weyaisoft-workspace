// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0098 REQ-0099 TST-0087
// TST-0087: who gets into the admin routes, and the order of checks. With admins.userIds empty the paths do not exist;
// with users listed, each failed admin check is the 404 of a path that does not exist, the token and admins-list
// failures with no storage call; Origin, method, buckets, input, target and reverification come in the order of
// ARC-0046; and the validator refuses a bad admins.userIds entry by name.

import { describe, expect, it } from "vitest";
import { checkConfig } from "../../src/config/index.js";
import { flows } from "../../src/storage/index.js";
import { createTestConfig } from "../../test-support/index.js";
import {
  ADMIN_PATHS,
  ORIGIN,
  SECOND,
  body,
  capture,
  createWorld,
  expectRefusal,
  operations,
  records,
  reverified,
  run,
  setLastVerifiedAt,
  validRequest,
} from "./support.js";

/**
 * A token whose signature no longer verifies: one character in the middle of the signature is changed. The last
 * characters are left alone, since the final base64url character carries bits a decoder may ignore.
 */
function tamper(token: string): string {
  const at = token.length - 20;
  return `${token.slice(0, at)}${token[at] === "A" ? "B" : "A"}${token.slice(at + 1)}`;
}

const OTHER_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;

describe("TST-0087 admin routes: who gets in, and the order of checks", () => {
  it("with admins.userIds empty, every admin path answers 404 to every method with no storage call", async () => {
    const world = await createWorld({ admins: [] });
    const { A } = world.people;
    const unknown = await capture(await world.send("/no-such-route", { as: A }));
    for (const [path] of ADMIN_PATHS) {
      for (const method of OTHER_METHODS) {
        const response = await world.send(path, { method, as: A, ...(method === "POST" || method === "PUT" || method === "PATCH" ? { body: body(A.userId) } : {}) });
        expect(response.status, `${method} ${path}`).toBe(404);
        if (method === "GET") expect(await capture(response), `${method} ${path}`).toBe(unknown);
      }
    }
    expect(world.calls).toEqual([]);
  });

  it("lets a listed admin's token through the admin check, and gives another user's the 404", async () => {
    const world = await createWorld();
    const { A, B } = world.people;
    expect((await world.send("/admin/users", { as: A })).status).toBe(200);
    await expectRefusal(await world.send("/admin/users", { as: B }), 404, "not_found");
  });

  describe("answers each failed admin check with the 404 of a path that does not exist", () => {
    for (const [path, method] of ADMIN_PATHS) {
      it(`${method} ${path}`, async () => {
        const world = await createWorld({ people: ["A", "B", "C", "D", "E", "R"], admins: ["A", "D", "E", "R"] });
        const { A, B, C, D, E, R } = world.people;
        const request = validRequest(path, C);
        const unknown = await capture(await world.send(method === "POST" ? "/admin/no-such" : "/no-such-route", { method, body: request.body }));
        const send = (options: Parameters<typeof world.send>[1]) => world.send(request.path, { method, ...(request.body === undefined ? {} : { body: request.body }), ...options });

        // The token failures and an unlisted user: no storage call at all.
        const before = world.calls.length;
        const noStorage = [
          await send({}),
          await send({ authorization: "Bearer" }),
          await send({ authorization: "Basic dXNlcjpwYXNz" }),
          await send({ authorization: "Bearer not.a.token" }),
          await send({ authorization: `Bearer ${tamper(await world.token(A.userId, A.sessionId))}` }),
          await send({ as: B }),
        ];
        expect(world.calls.length - before).toBe(0);

        // A listed admin whose session is not live: one checkSession read each, the same 404.
        await run(world, (tx) => flows.revokeSession(tx, R.sessionId, "self"));
        await run(world, (tx) => flows.banUser(tx, D.userId));
        await run(world, (tx) => flows.deleteUserStart(tx, E.userId));
        const live = world.calls.length;
        const dead = [await send({ as: R }), await send({ as: D }), await send({ as: E })];
        expect(operations(world).slice(live)).toEqual(["checkSession", "checkSession", "checkSession"]);

        for (const response of [...noStorage, ...dead]) expect(await capture(response)).toBe(unknown);
        expect(world.logLines.filter(([event]) => event.startsWith("admin."))).toEqual([]);
      });
    }
  });

  it("never takes a token from a cookie: a listed admin's browser cookies with no Authorization header get the unknown path's 404", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    for (const [path, method] of [["/admin/users", "GET"], ["/admin/sessions/revoke-all", "POST"]] as const) {
      const request = validRequest(path, C);
      const unknown = await capture(await world.send(method === "POST" ? "/admin/no-such" : "/no-such-route", { method, body: request.body }));
      const before = world.calls.length;
      // The session cookie, the refresh cookie and uat a signed-in browser holds; a POST also carries an allowed Origin.
      const cookie = await world.browserCookies(A);
      const response = await world.send(request.path, { method, origin: method === "POST" ? ORIGIN : null, cookie, ...(request.body === undefined ? {} : { body: request.body }) });
      expect(await capture(response), path).toBe(unknown);
      expect(world.calls.length - before, path).toBe(0);
    }
  });

  it("refuses a POST with no Origin, Origin null or an unlisted origin with 403 before any token is read", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    for (const [path, method] of ADMIN_PATHS) {
      if (method !== "POST") continue;
      const request = validRequest(path, C);
      for (const origin of [null, "null", "https://evil.example.com"]) {
        // A token that does not verify: an Origin refusal must come first, so it is 403, not 404.
        await expectRefusal(await world.send(request.path, { method, origin, body: request.body, authorization: "Bearer not.a.token" }), 403, "origin_refused");
        await expectRefusal(await world.send(request.path, { method, origin, body: request.body, as: A }), 403, "origin_refused");
      }
    }
    expect(world.calls).toEqual([]);
  });

  it("answers a method the path does not list with 405 and Allow, before any token is read", async () => {
    const world = await createWorld();
    for (const [path, method] of ADMIN_PATHS) {
      for (const other of ["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD"]) {
        if (other === method) continue;
        const response = await world.send(path, { method: other, authorization: "Bearer not.a.token" });
        expect(response.status, `${other} ${path}`).toBe(405);
        expect(response.headers.get("allow")).toBe(method);
      }
    }
    expect(world.calls).toEqual([]);
  });

  it("counts GETs in admin_read and POSTs in admin_write per session: the 301st GET and the 31st POST are 429 with Retry-After", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    for (let i = 0; i < 300; i += 1) expect((await world.send("/admin/users", { as: A })).status).toBe(200);
    const read = await world.send("/admin/users", { as: A });
    await expectRefusal(read, 429, "rate_limited");
    expect(Number(read.headers.get("retry-after"))).toBeGreaterThan(0);

    for (let i = 0; i < 30; i += 1) {
      expect((await world.send("/admin/sessions/revoke-all", { method: "POST", as: A, body: body(C.userId) })).status).toBe(200);
    }
    const written = records(world);
    const write = await world.send("/admin/sessions/revoke-all", { method: "POST", as: A, body: body(C.userId) });
    await expectRefusal(write, 429, "rate_limited");
    expect(Number(write.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(records(world)).toBe(written);

    const counters = Object.fromEntries(world.adapter.dump("rateLimits").map((row) => [row.key, row.count]));
    expect(counters[`admin_read:${A.sessionId}`]).toBe(300);
    expect(counters[`admin_write:${A.sessionId}`]).toBe(30);
  });

  it("refuses ban, unban and delete with 403 reverification_required when lastVerifiedAt is unset or stale, changing nothing", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    const maxAge = world.config.reverification.maxAgeSeconds * SECOND;
    for (const stamp of [undefined, world.clock.now() - maxAge - SECOND]) {
      await setLastVerifiedAt(world, A.sessionId, stamp);
      for (const path of ["/admin/user/ban", "/admin/user/unban", "/admin/user/delete"]) {
        const before = records(world);
        await expectRefusal(await world.send(path, { method: "POST", as: A, body: body(C.userId) }), 403, "reverification_required");
        expect(records(world)).toBe(before);
      }
    }
    await reverified(world, A);
    expect(await (await world.send("/admin/user/ban", { method: "POST", as: A, body: body(C.userId) })).json()).toEqual({ done: true });
    expect(await (await world.send("/admin/user/unban", { method: "POST", as: A, body: body(C.userId) })).json()).toEqual({ done: true });
    expect(await (await world.send("/admin/user/delete", { method: "POST", as: A, body: body(C.userId) })).json()).toEqual({ done: true });
  });

  it("lets revoke and revoke-all through without fresh verification", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    expect(world.adapter.dump("sessions").find((row) => row.sessionId === A.sessionId)?.lastVerifiedAt).toBeUndefined();
    expect(await (await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: body(C.userId, C.sessionId) })).json()).toEqual({ done: true });
    expect(await (await world.send("/admin/sessions/revoke-all", { method: "POST", as: A, body: body(C.userId) })).json()).toEqual({ done: true });
  });

  it("checks the target before reverification: a ban on the caller or on another admin without fresh verification is 400, not 403", async () => {
    const world = await createWorld();
    const { A, D } = world.people;
    for (const target of [A, D]) {
      const before = records(world);
      await expectRefusal(await world.send("/admin/user/ban", { method: "POST", as: A, body: body(target.userId) }), 400, "invalid_request");
      expect(records(world)).toBe(before);
    }
  });

  it("answers a target user that does not exist, and a session that is not the target's, with 404 once the admin check has passed", async () => {
    const world = await createWorld();
    const { A, B, C } = world.people;
    await reverified(world, A);
    for (const path of ["/admin/user/ban", "/admin/user/unban", "/admin/user/delete", "/admin/sessions/revoke-all"]) {
      await expectRefusal(await world.send(path, { method: "POST", as: A, body: body("users:404") }), 404, "not_found");
    }
    await expectRefusal(await world.send("/admin/user?userId=users%3A404", { as: A }), 404, "not_found");
    await expectRefusal(await world.send("/admin/user/sessions?userId=users%3A404", { as: A }), 404, "not_found");
    await expectRefusal(await world.send("/admin/events?userId=users%3A404", { as: A }), 404, "not_found");
    const before = records(world);
    await expectRefusal(await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: body(C.userId, B.sessionId) }), 404, "not_found");
    await expectRefusal(await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: body(C.userId, "AAAAAAAAAAAAAAAAAAAAAA") }), 404, "not_found");
    expect(records(world)).toBe(before);
  });

  it("refuses a malformed query or body with 400 invalid_request", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    const id = encodeURIComponent(C.userId);
    const queries = [
      "/admin/users?unknown=1",
      "/admin/users?banned=true",
      "/admin/users?banned=1&banned=1",
      "/admin/users?search=",
      "/admin/users?search=%20padded",
      "/admin/users?search=a%00b",
      `/admin/users?search=${"x".repeat(255)}`,
      "/admin/users?cursor=not%20a%20cursor",
      "/admin/users?cursor=users.bm9uZQ",
      "/admin/users?search=x&searchBy=id&cursor=users.bm9uZQ",
      "/admin/users?search=x&searchBy=login&cursor=users.bm9uZQ",
      "/admin/users?search=x&searchBy=email&cursor=accounts.bm9uZQ",
      "/admin/user",
      "/admin/user?userId=",
      `/admin/user?userId=${"u".repeat(65)}`,
      "/admin/user?userId=caf%C3%A9",
      `/admin/user?userId=${id}&userId=${id}`,
      `/admin/user?userId=${id}&extra=1`,
      "/admin/user/sessions",
      "/admin/user/sessions?userId=a%20b",
      "/admin/events?cursor=events.bm9uZQ",
      "/admin/events?cursor=%2F%2F",
      "/admin/events?userId=",
    ];
    for (const path of queries) await expectRefusal(await world.send(path, { as: A }), 400, "invalid_request");
    const bodies: [string, string | undefined][] = [
      ["/admin/user/ban", undefined],
      ["/admin/user/ban", ""],
      ["/admin/user/ban", "not json"],
      ["/admin/user/ban", "[]"],
      ["/admin/user/ban", JSON.stringify({ userId: C.userId, extra: 1 })],
      ["/admin/user/ban", JSON.stringify({ userId: 7 })],
      ["/admin/user/ban", JSON.stringify({ userId: "" })],
      ["/admin/user/ban", `{"userId":"${C.userId}","userId":"${C.userId}"}`],
      ["/admin/user/ban", `{"userId":"\\u0075${C.userId.slice(1)}"}`],
      ["/admin/user/ban", JSON.stringify({ userId: C.userId, pad: "x".repeat(5000) })],
      ["/admin/sessions/revoke", JSON.stringify({ userId: C.userId })],
      ["/admin/sessions/revoke", JSON.stringify({ userId: C.userId, sessionId: "short" })],
      ["/admin/sessions/revoke-all", JSON.stringify({ userId: C.userId, sessionId: C.sessionId })],
    ];
    for (const [path, text] of bodies) {
      const before = records(world);
      await expectRefusal(await world.send(path, { method: "POST", as: A, ...(text === undefined ? {} : { body: text }) }), 400, "invalid_request");
      expect(records(world)).toBe(before);
    }
  });

  it("refuses an admins.userIds entry that is empty, of 65 characters, or holds a control or non-ASCII character, naming the setting", async () => {
    const { config } = await createTestConfig();
    const input = { publicUrl: config.publicUrl, providers: config.providers };
    for (const bad of ["", "u".repeat(65), "user\u0007id", "usér", "has space"]) {
      const result = checkConfig({ ...input, admins: { userIds: ["users:1", bad] } });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toEqual([{ setting: "admins.userIds[1]", problem: "must be a user id of 1 to 64 printable ASCII characters (U+0021 to U+007E)" }]);
        if (bad.length > 0) expect(JSON.stringify(result.issues)).not.toContain(bad);
      }
    }
    expect(checkConfig({ ...input, admins: { userIds: ["u".repeat(64), "!~"] } }).ok).toBe(true);
    const empty = checkConfig(input);
    expect(empty.ok && empty.config.admins.userIds).toEqual([]);
  });

  it("sends Cache-Control: private, no-store on every admin response", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await reverified(world, A);
    for (const [path] of ADMIN_PATHS) {
      const request = validRequest(path, C);
      await world.send(request.path, { method: request.method, as: A, ...(request.body === undefined ? {} : { body: request.body }) });
      await world.send(request.path, { method: request.method, ...(request.body === undefined ? {} : { body: request.body }) });
    }
    await world.send("/admin/user/ban", { method: "POST", as: A, body: "nope" });
    await world.send("/admin/users", { method: "POST", origin: ORIGIN });
    expect(world.responses.length).toBeGreaterThan(19);
    for (const response of world.responses) expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("answers 503 unavailable when a storage operation throws past the admin check, never a refusal that blames the request", async () => {
    const world = await createWorld();
    const { A } = world.people;
    world.replace("adminListUsers", async () => {
      throw new Error("storage is down");
    });
    await expectRefusal(await world.send("/admin/users", { as: A }), 503, "unavailable");
    expect(world.logLines).toContainEqual(["admin.failed", "unavailable"]);
  });

  it("adds the admin operations to the handler's wiring check only when admins.userIds is not empty", async () => {
    const world = await createWorld();
    const partial = Object.fromEntries(Object.entries(world.storage).filter(([name]) => name !== "adminListUsers"));
    await expect(world.handler(new Request("https://app.example.com/auth/me"), { storage: partial as never })).rejects.toThrow(
      /context\.storage\.adminListUsers must be a function/,
    );
    const none = await createWorld({ admins: [] });
    const without = Object.fromEntries(Object.entries(none.storage).filter(([name]) => !name.startsWith("admin")));
    expect((await none.handler(new Request("https://app.example.com/auth/admin/users"), { storage: without as never, connectionAddress: { source: "connection", address: "203.0.113.9" } })).status).toBe(404);
  });
});
