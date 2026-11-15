// TST-0158 on core's handler and the in-memory adapter: the email code and link routes driven with memorySender. A code
// and a link each sign in once, as a provider sign-in does; a link without its challenge's cookie answers the
// other-browser result; reuse, expiry and the fifth wrong code are refused; the two buckets trip; a known and an unknown
// address run the same storage calls and get the same answer; an invitation sent to an address reaches memorySender and
// the address plays no part in acceptance; and nothing stored, logged or passed to storage holds a code, token or URL.

import { describe, expect, it } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import type { EmailMessage } from "../../src/email/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import type { Person } from "../admin/support.js";
import { Browser, type World, cookieHeader, createWorld, operations, signInDirect } from "../handler/support.js";
import { createOrganizationWorld, post as organizationPost, standardOrganization } from "../selfservice/organization-support.js";

const ADA = "ada@example.com";
const TEN_MINUTES = 600_000;

interface EmailWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

async function emailWorld(config: Partial<AuthConfigInput> = {}, emailAuth: Record<string, boolean> = {}): Promise<EmailWorld> {
  const mail = memorySender();
  const world = await createWorld({ config: { email: { sender: mail }, emailAuth: { code: true, link: true, signUp: true, ...emailAuth }, ...config } });
  return { world, mail };
}

function post(browser: Browser, path: string, body: unknown): Promise<Response> {
  return browser.send(path, { method: "POST", body: JSON.stringify(body) });
}

async function askForCode(browser: Browser, address = ADA): Promise<Response> {
  return post(browser, "/email/sign-in/code", { email: address });
}

/** The link token a message carries. */
function tokenOf(message: EmailMessage | undefined): string {
  const url = new URL(message?.url as string);
  return url.searchParams.get("evo_email_link") as string;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

/** Every string value anywhere inside `value`. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) strings(item, out);
  return out;
}

/** Fails when any stored row, log line or storage argument holds one of the secrets. */
function expectNowhere(world: World, secrets: readonly string[]): void {
  const tables = ["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents", "emailChallenges", "invitations"] as const;
  const seen = [...tables.flatMap((table) => strings(world.adapter.dump(table))), ...strings(world.logLines), ...strings(world.calls.map((call) => call.args))];
  for (const secret of secrets) for (const text of seen) expect(text.includes(secret), "a secret was stored, logged or passed to storage").toBe(false);
}

function signedInCookies(world: World, response: Response): string[] {
  const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
  return [world.cookies.names.session, world.cookies.names.refresh, world.cookies.names.uat].filter((name) => names.includes(name));
}

describe("TST-0158: email codes and links through the handler", () => {
  it("signs in with the code from memorySender, once, as a provider sign-in does, and stores none of the secrets", async () => {
    const { world, mail } = await emailWorld();
    const browser = new Browser(world);
    const asked = await askForCode(browser);
    expect(asked.status).toBe(200);
    expect(await bodyOf(asked)).toEqual({ sent: true });
    expect(browser.jar.has(world.cookies.names.email)).toBe(true);
    const message = mail.lastTo(ADA);
    expect(message?.type).toBe("sign_in");
    expect(message?.code).toMatch(/^[0-9]{6}$/);

    const emailCookie = browser.jar.get(world.cookies.names.email) as string;
    // A session already on this browser is replaced, as at a provider sign-in.
    const earlier = await signInDirect(world);
    browser.jar.set(world.cookies.names.uat, earlier.uat);
    browser.jar.set(world.cookies.names.refresh, earlier.first.value);
    const verified = await post(browser, "/email/verify", { code: message?.code });
    expect(verified.status).toBe(200);
    expect(Object.keys(await bodyOf(verified)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(signedInCookies(world, verified)).toHaveLength(3);
    expect(browser.jar.has(world.cookies.names.email)).toBe(false);
    const sessions = world.adapter.dump("sessions");
    const replaced = sessions.find((session) => session.sessionId === earlier.sessionId);
    expect(replaced?.revokeReason).toBe("replaced");
    const fresh = sessions.find((session) => session.sessionId !== earlier.sessionId && session.revokedAt === undefined);
    expect(fresh).toBeDefined();
    const account = world.adapter.dump("accounts").find((row) => row.provider === "email");
    expect([account?.providerUserId, fresh?.userId]).toEqual([ADA, account?.userId]);
    expect(world.adapter.dump("authEvents").filter((event) => event.type === "sign_in")).toHaveLength(1);

    // The code works once, even with the email cookie put back.
    browser.jar.set(world.cookies.names.email, emailCookie);
    const reused = await post(browser, "/email/verify", { code: message?.code });
    expect(reused.status).toBe(400);
    expect(await bodyOf(reused)).toEqual({ error: "invalid_request" });

    expectNowhere(world, [message?.code as string, tokenOf(message), message?.url as string]);
  });

  it("signs in with the link only in the browser that asked, and answers the other-browser result elsewhere", async () => {
    const { world, mail } = await emailWorld();
    const asking = new Browser(world);
    await askForCode(asking);
    const token = tokenOf(mail.lastTo(ADA));
    expect(mail.lastTo(ADA)?.url?.startsWith("https://app.example.com/sign-in?evo_email_link=")).toBe(true);

    const other = new Browser(world);
    const elsewhere = await post(other, "/email/verify-link", { token });
    expect(elsewhere.status).toBe(400);
    expect(await bodyOf(elsewhere)).toEqual({ error: "invalid_request", reason: "email_other_browser" });

    // A cookie of another challenge, another address's, is the other browser too.
    const third = new Browser(world);
    await askForCode(third, "bob@example.com");
    expect(await bodyOf(await post(third, "/email/verify-link", { token }))).toEqual({ error: "invalid_request", reason: "email_other_browser" });
    expect(world.adapter.dump("users")).toHaveLength(0);

    const here = await post(asking, "/email/verify-link", { token });
    expect(here.status).toBe(200);
    expect(signedInCookies(world, here)).toHaveLength(3);
    expect(await bodyOf(await post(asking, "/email/verify-link", { token }))).toEqual({ error: "invalid_request" });
  });

  it("refuses a code after ten minutes and after the fifth wrong code, and a replaced code", async () => {
    const { world, mail } = await emailWorld();
    const browser = new Browser(world);
    await askForCode(browser);
    const first = mail.lastTo(ADA)?.code as string;
    world.clock.advance(TEN_MINUTES);
    expect(await bodyOf(await post(browser, "/email/verify", { code: first }))).toEqual({ error: "invalid_request" });

    await askForCode(browser);
    const code = mail.lastTo(ADA)?.code as string;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await post(browser, "/email/verify", { code: wrong })).status).toBe(400);
    expect(await bodyOf(await post(browser, "/email/verify", { code }))).toEqual({ error: "invalid_request" });

    // A new code voids the earlier one, from whichever browser it was asked (review 15 section 5).
    const one = new Browser(world);
    await askForCode(one);
    const replaced = mail.lastTo(ADA)?.code as string;
    await askForCode(new Browser(world));
    expect(await bodyOf(await post(one, "/email/verify", { code: replaced }))).toEqual({ error: "invalid_request" });
    expect(world.adapter.dump("users")).toHaveLength(0);
  });

  it("refuses the eleventh send from one client address and the sixth to one address from any client", async () => {
    const { world } = await emailWorld();
    const browser = new Browser(world);
    for (let i = 1; i <= 10; i += 1) expect((await askForCode(browser, `user${i}@example.com`)).status).toBe(200);
    const eleventh = await askForCode(browser, "user11@example.com");
    expect(eleventh.status).toBe(429);

    for (let i = 1; i <= 5; i += 1) {
      world.connectionAddress = { source: "connection", address: `198.51.100.${i}` };
      expect((await askForCode(new Browser(world), "target@example.com")).status).toBe(200);
    }
    world.connectionAddress = { source: "connection", address: "198.51.100.99" };
    expect((await askForCode(new Browser(world), " Target@Example.com ")).status).toBe(429);
  });

  it("runs the same storage calls and gives the same answer for a known and an unknown address, and with sign-up off mails only the known one", async () => {
    const { world, mail } = await emailWorld({}, { signUp: false });
    await world.adapter.transact(async (tx) => {
      const now = tx.now();
      const userId = await tx.insert("users", { displayName: "Ada", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
      await tx.insert("accounts", { userId, provider: "email", providerUserId: ADA, login: ADA, linkedAt: now });
    });
    const answer = async (address: string) => {
      const before = world.calls.length;
      const response = await askForCode(new Browser(world), address);
      const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
      return { ops: operations(world).slice(before), status: response.status, body: await bodyOf(response), names };
    };
    const known = await answer(ADA);
    const unknown = await answer("nobody@example.com");
    expect(known).toEqual(unknown);
    expect(known.ops).toEqual(["hitRateLimit", "hitRateLimit", "startEmailChallenge"]);
    expect(mail.messages.map((message) => message.to)).toEqual([ADA]);

    // The unknown address's challenge never makes an account, whatever is typed.
    for (const code of ["000000", "123456"]) await post(new Browser(world), "/email/verify", { code });
    expect(world.adapter.dump("users")).toHaveLength(1);
  });

  it("answers the same and stays signed out when the sender throws, logging email.send_failed with no secret", async () => {
    const failing = Object.assign(async () => {
      throw new Error("mail server down: ada@example.com");
    }, {});
    const world = await createWorld({ config: { email: { sender: failing }, emailAuth: { code: true, link: true, signUp: true } } });
    const response = await askForCode(new Browser(world));
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ sent: true });
    expect(world.logLines).toContainEqual(["email.send_failed", undefined]);
    expect(JSON.stringify(world.logLines)).not.toContain("ada@");
  });

  it("sends nothing when the operation fails", async () => {
    const mail = memorySender();
    const world = await createWorld({
      config: { email: { sender: mail }, emailAuth: { code: true, link: true } },
      replace: { startEmailChallenge: async () => Promise.reject(new Error("storage down")) },
    });
    const response = await askForCode(new Browser(world));
    expect(response.status).toBe(503);
    expect(mail.messages).toHaveLength(0);
  });

  it("delivers an invitation to an address after it commits, through the buckets, and accepts it for anyone signed in", async () => {
    const { world, mail } = await emailWorld({ organizations: { enabled: true, invitationUrl: "/invite" } });
    const inviter = await signInDirect(world);
    const created = await world.adapter.createOrganization({ kind: "app" }, inviter.userId, { name: "Acme <Labs>", slug: "acme", imageUrl: null }, {
      roles: { admin: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"], member: ["org:memberships:read"] },
      creatorRole: "admin",
      creation: "anyone",
      adminUserIds: [],
      createLimit: { limit: 10, windowSeconds: 600 },
    });
    if (created.outcome !== "created") throw new Error("test setup: the organisation was not created");
    const browser = new Browser(world);
    const token = await browser.send("/token", { method: "POST", cookie: cookieHeader(world, inviter.uat, [inviter.first.value]) });
    const accessToken = ((await token.json()) as { accessToken: string }).accessToken;
    const response = await browser.send("/organizations/invitations/create", {
      method: "POST",
      bearer: accessToken,
      body: JSON.stringify({ organizationId: created.organization.id, role: "member", email: "Guest@Example.com" }),
    });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    const message = mail.lastTo("guest@example.com");
    expect(message?.type).toBe("invitation");
    expect(message?.url).toBe(`https://app.example.com${url}`);
    expect(message?.html).toContain("Acme &lt;Labs&gt;");
    expect(world.adapter.dump("rateLimits").some((row) => row.key.startsWith("email_recipient:"))).toBe(true);
    // The address is nowhere in storage: acceptance is the bearer link plus any sign-in.
    expect(JSON.stringify(world.adapter.dump("invitations"))).not.toContain("guest@");
    const invitationToken = new URL(message?.url as string).searchParams.get("evo_invitation") as string;
    expectNowhere(world, [invitationToken]);
    const guest = await signInDirect(world);
    const guestToken = await new Browser(world).send("/token", { method: "POST", cookie: cookieHeader(world, guest.uat, [guest.first.value]) });
    const accepted = await new Browser(world).send("/invitations/accept", {
      method: "POST",
      bearer: ((await guestToken.json()) as { accessToken: string }).accessToken,
      body: JSON.stringify({ token: invitationToken }),
    });
    expect(accepted.status).toBe(200);
  });

  it("delivers the admin page's invitation to an address under the same rules: link returned, hook run, buckets counted", async () => {
    const mail = memorySender();
    const hooked: unknown[] = [];
    const world = await createOrganizationWorld({ config: { email: { sender: mail } }, onInvitationCreated: (event) => void hooked.push(event) });
    const admin = world.people.admin as Person;
    const id = await standardOrganization(world);
    const response = await world.send("/admin/organization/invitations/create", { as: admin, ...organizationPost({ organizationId: id, role: "member", email: "Guest@Example.com" }) });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    expect(mail.lastTo("guest@example.com")?.url).toBe(`https://app.example.com${url}`);
    expect(hooked).toHaveLength(1);
    expect(world.adapter.dump("rateLimits").some((row) => row.key.startsWith("email_recipient:"))).toBe(true);
    expect(JSON.stringify(world.adapter.dump("invitations"))).not.toContain("guest@");
  });
});
