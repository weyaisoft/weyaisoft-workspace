// TST-0254, the sender's half (review 21 Q4, and "devConsoleSender's local rule, by host" W1, T1): devConsoleSender()
// writes a message's code and link to the log only when the host says the auth side is local, through the
// `localAuthSide` member of the sender's second argument. Core reads no environment variable: a loopback
// CONVEX_CLOUD_URL in the environment changes nothing. Missing or false, the sender refuses before writing anything,
// and core's deliverEmail logs email.send_failed with no code. Each case sends through deliverEmail, the path every
// host's email job and the invitation routes take; the host's wrapping of the sender is written out here as the job and
// the handler do it, (m, o) => sender(m, { ...o, localAuthSide }).

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../../src/log/index.js";
import * as email from "../../src/email/index.js";
import { EMAIL_SEND_FAILED, type EmailMessage, type EmailSender, deliverEmail, devConsoleSender, isDevConsoleSender } from "../../src/email/index.js";
import { devConsoleSender as rootExport } from "../../src/index.js";
import { ADDRESS, type World, cookieHeader, createWorld, request, signInDirect } from "../handler/support.js";

const CODE = "482913";
const LINK = "http://localhost:3000/sign-in?evo_email_link=tok_secret_link_value";

const message: EmailMessage = {
  type: "sign_up",
  to: "ada@example.com",
  subject: "Your code for Example",
  text: `Your code is ${CODE}`,
  html: `<p>Your code is ${CODE}</p>`,
  code: CODE,
  url: LINK,
  expiresAt: 0,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/**
 * Sends the message through deliverEmail, the sender given `localAuthSide` as a host gives it (left out when
 * `"missing"`), with CONVEX_CLOUD_URL on a local backend's address in the environment throughout.
 */
async function send(localAuthSide: unknown): Promise<{ printed: string; logged: (readonly [string, string | undefined])[] }> {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
  const printed: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  const logged: (readonly [string, string | undefined])[] = [];
  const logger: Logger = (event, code) => void logged.push([event, code]);
  const sender = devConsoleSender();
  const given: EmailSender = localAuthSide === "missing" ? sender : (m, o) => sender(m, { ...o, localAuthSide: localAuthSide as boolean });
  await deliverEmail(given, () => message, logger);
  return { printed: printed.join("\n"), logged };
}

describe("devConsoleSender at send time", () => {
  it("writes the code and the link to the log when the host says the auth side is local, and logs no failure", async () => {
    const { printed, logged } = await send(true);
    expect(printed).toContain(`code: ${CODE}`);
    expect(printed).toContain(`link: ${LINK}`);
    expect(printed).toContain("ada@example.com");
    expect(logged).toEqual([]);
  });

  it.each([
    ["no localAuthSide, with a loopback CONVEX_CLOUD_URL in the environment", "missing"],
    ["localAuthSide false", false],
    ["localAuthSide that is not true", "yes"],
  ])("refuses with %s: writes nothing and core logs email.send_failed with no code", async (_case, localAuthSide) => {
    const { printed, logged } = await send(localAuthSide);
    expect(printed).toBe("");
    expect(logged).toEqual([[EMAIL_SEND_FAILED, undefined]]);
    expect(JSON.stringify(logged)).not.toContain(CODE);
  });

  it("no longer exports an environment-reading isLocalAuthSide", () => {
    expect("isLocalAuthSide" in email).toBe(false);
  });

  it("is a root export of @evo-auth/core, marked so validateConfig can recognise it", () => {
    expect(rootExport).toBe(devConsoleSender);
    expect(isDevConsoleSender(devConsoleSender())).toBe(true);
    expect(isDevConsoleSender(async () => undefined)).toBe(false);
  });
});

// TST-0254 T2 (review 21, "devConsoleSender's local rule, by host" W2 and W3): createAuth over the testing adapter. The
// host says the auth side is local through the `localAuthSide` member of auth.sendEmailChallenge's and auth.handler's
// context; the job and the member's invitation route pass it to the sender, and anything given that is not a boolean
// is a TypeError naming context.localAuthSide.
describe("localAuthSide through createAuth", () => {
  const DEV_ORIGIN = "http://localhost:3000";
  const DEV_BASE = `${DEV_ORIGIN}/auth`;
  const BINDING = "b".repeat(22);

  async function devWorld(): Promise<{ world: World; printed: string[] }> {
    const printed: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
    const world = await createWorld({
      config: {
        publicUrl: DEV_BASE,
        cookies: { devMode: true },
        email: { sender: devConsoleSender() },
        emailAuth: { code: true, link: false, signUp: true },
        organizations: { enabled: true, invitationUrl: "/invite" },
      },
    });
    return { world, printed };
  }

  function sendFailures(world: World): number {
    return world.logLines.filter(([event]) => event === EMAIL_SEND_FAILED).length;
  }

  it("sendEmailChallenge prints with { localAuthSide: true }, refuses without it, and names a value that is not a boolean", async () => {
    const { world, printed } = await devWorld();
    const first = await world.storage.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: BINDING });
    await world.sendEmailChallenge(first.challengeId, { storage: world.storage, localAuthSide: true });
    expect(printed.join("\n")).toMatch(/code: [0-9]{6}/);
    expect(sendFailures(world)).toBe(0);

    printed.length = 0;
    const second = await world.storage.startEmailChallenge({ purpose: "sign_in", emailLower: "bob@example.com", binding: BINDING });
    await world.sendEmailChallenge(second.challengeId, { storage: world.storage });
    expect(printed).toEqual([]);
    expect(sendFailures(world)).toBe(1);

    const third = await world.storage.startEmailChallenge({ purpose: "sign_in", emailLower: "cy@example.com", binding: BINDING });
    const wrong = { storage: world.storage, localAuthSide: "yes" } as unknown as Parameters<World["sendEmailChallenge"]>[1];
    await expect(world.sendEmailChallenge(third.challengeId, wrong)).rejects.toThrow(new TypeError("auth.sendEmailChallenge: context.localAuthSide must be true or false"));
    expect(printed).toEqual([]);
  });

  it("a member's invitation through auth.handler prints its link with localAuthSide: true, and refuses without it", async () => {
    const { world, printed } = await devWorld();
    const inviter = await signInDirect(world);
    const created = await world.adapter.createOrganization({ kind: "app" }, inviter.userId, { name: "Acme", slug: "acme", imageUrl: null }, {
      roles: { admin: ["org:memberships:read", "org:invitations:manage"], member: ["org:memberships:read"] },
      creatorRole: "admin",
      creation: "anyone",
      adminUserIds: [],
      createLimit: { limit: 10, windowSeconds: 600 },
    });
    if (created.outcome !== "created") throw new Error("test setup: the organisation was not created");
    const token = await world.handle(request(world, `${DEV_BASE}/token`, { method: "POST", origin: DEV_ORIGIN, cookie: cookieHeader(world, inviter.uat, [inviter.first.value]) }));
    const accessToken = ((await token.json()) as { accessToken: string }).accessToken;

    const invite = async (to: string, localAuthSide?: boolean): Promise<string> => {
      const body = JSON.stringify({ organizationId: created.organization.id, role: "member", email: to });
      const response = await world.handler(request(world, `${DEV_BASE}/organizations/invitations/create`, { method: "POST", origin: DEV_ORIGIN, bearer: accessToken, body }), {
        storage: world.storage,
        connectionAddress: { source: "connection", address: ADDRESS },
        ...(localAuthSide === undefined ? {} : { localAuthSide }),
      });
      expect(response.status).toBe(200);
      return ((await response.json()) as { url: string }).url;
    };

    const url = await invite("guest@example.com", true);
    expect(printed.join("\n")).toContain(`link: ${DEV_ORIGIN}${url}`);
    expect(sendFailures(world)).toBe(0);

    printed.length = 0;
    await invite("other@example.com");
    expect(printed).toEqual([]);
    expect(sendFailures(world)).toBe(1);
  });
});
