// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0095 ARC-0044 TST-0086
// TST-0086 on the app side: the storage adapter the HTTP actions build sends a sign-in's email and emailVerified to
// the component as the callback bounded them, and nothing more, and the server API built for Convex returns email.
// TST-0184 on Convex: the server API's removeSecondFactor, given the app's email job, queues the administrator's notice,
// which the job sends through the app's sender action after the mutation.

import { describe, expect, it, vi } from "vitest";
import { devConsoleSender } from "@evo-auth/core";
import { createAuthApi } from "../../src/client/index.js";
import { bindComponent, storageSettings } from "../../src/client/component.js";
import { createStorageAdapter } from "../../src/client/storage-adapter.js";
import { components, internal } from "./app/_generated/api.js";
import { control } from "./control.js";
import { createFakeGithub } from "./fake-github.js";
import { Browser, HOOKS, componentRows, createWorld, makeConfig, pendingJobs, runDueJobs, signIn, useEnv, type Any } from "./support.js";

const config = makeConfig(createFakeGithub(), "proxy");

// The runtime's own environment, taken when this module loads, before support.ts lays its Convex-like view over
// process.env for each case; that view reads names outside EVO_AUTH_* from this object, CONVEX_CLOUD_URL among them.
const realProcessEnv = process.env;

function recording(answer: unknown = null) {
  const sent: Record<string, unknown>[] = [];
  const ctx = {
    runQuery: async (_fn: unknown, args: Record<string, unknown>) => {
      sent.push(args);
      return answer;
    },
    runMutation: async (_fn: unknown, args: Record<string, unknown>) => {
      sent.push(args);
      return { outcome: "session_exists" };
    },
  };
  const binding = bindComponent(ctx, storageSettings(config), {}, "test");
  return { sent, adapter: createStorageAdapter(components.evoauth, binding) as Any, api: createAuthApi(components.evoauth, { config })(ctx) as Any };
}

const base = { provider: "github", providerUserId: "42", login: "Ada", displayName: "Ada", avatarUrl: null };

describe("TST-0086: email from the app to the component", () => {
  it("sends email and emailVerified when the profile has them, and neither when it has not", async () => {
    const { sent, adapter } = recording();
    await adapter.completeSignIn({ ...base, email: "Ada@Example.com", emailVerified: true }, "subject", "agent", null, "s1", "h1");
    await adapter.completeSignIn(base, "subject", "agent", null, "s2", "h2");
    expect(sent[0]?.["profile"]).toEqual({ ...base, email: "Ada@Example.com", emailVerified: true });
    expect(sent[1]?.["profile"]).toEqual(base);
  });

  it("sends no member of the profile beyond the ones the component takes", async () => {
    const { sent, adapter } = recording();
    await adapter.completeSignIn({ ...base, email: "a@example.com", emailVerified: false, loginLower: "x", emailLower: "y" }, "subject", "agent", null, "s1", "h1");
    expect(Object.keys(sent[0]?.["profile"] as object).sort()).toEqual(["avatarUrl", "displayName", "email", "emailVerified", "login", "provider", "providerUserId"]);
  });

  it("returns the user's email through the server API, and null when the row has none", async () => {
    const row = { _id: "u1", _creationTime: 1, displayName: "Ada", avatarUrl: null, createdAt: 1, updatedAt: 1, publicMetadata: {}, privateMetadata: {} };
    expect((await recording({ ...row, email: "ada@example.com" }).api.getUser("u1")).email).toBe("ada@example.com");
    expect((await recording(row).api.getUser("u1")).email).toBeNull();
  });
});

describe("TST-0184: the second factor's notice on Convex", () => {
  it("queues the administrator's notice from the server API's removeSecondFactor, and the job sends it through the app's sender", async () => {
    const address = "ada@example.com";
    const world = await createWorld({ config: { email: { sender: internal.email.sendEmail as object }, secondFactor: { enabled: true } } });
    // Obviously fake fixed bytes.
    useEnv({ ...world.env.values, EVO_AUTH_SECOND_FACTOR_KEY: Buffer.alloc(32, 0x5f).toString("base64url") });
    await signIn(world);
    control.api = createAuthApi(components.evoauth, { config: world.config, hooks: HOOKS, emailJob: internal.email.emailJob as never });
    const userId = (await componentRows(world, "users"))[0]?._id as string;
    await world.t.runInComponent("evoauth", async (ctx: Any) => {
      const now = Date.now();
      await ctx.db.insert("accounts", { userId, provider: "email", providerUserId: address, login: address, linkedAt: now, email: address, emailVerified: true, emailLower: address });
      await ctx.db.insert("secondFactors", { userId, kind: "totp", secretSealed: "s".repeat(74), lastUsedStep: 1, confirmedAt: now, backupCodeHashes: [], createdAt: now });
    });

    const removed = await world.t.mutation(internal["functions"]?.["apiWrite"], { entry: "a", op: "removeSecondFactor", args: [userId] });
    expect(removed).toEqual({ outcome: "removed" });
    const [notice] = await componentRows(world, "emailChallenges");
    expect([notice?.purpose, notice?.emailLower, notice?.codeHash]).toEqual(["second_factor_removed_by_admin", address, undefined]);
    // The job carries the challenge's id alone.
    expect((await pendingJobs(world)).filter((job) => job.name.includes("emailJob")).map((job) => job.args)).toEqual([[{ challengeId: notice?._id }]]);

    await runDueJobs(world);
    expect(control.mail.map((message) => [message.type, message.to, message.subject])).toEqual([
      ["second_factor_removed", address, "Two-step sign-in was turned off for your app.example.com account"],
    ]);
    expect(control.mail[0]?.text).toContain("by an administrator. You were signed out on every device.");
    expect(control.mail[0]?.code).toBeUndefined();
    expect(await componentRows(world, "emailChallenges")).toEqual([]);
  });
});

// TST-0254 T4 (review 21, "devConsoleSender's local rule, by host" W5): the Convex adapter tells core the auth side is
// local when the deployment's CONVEX_CLOUD_URL is on a loopback host. The email job prints a code on a local backend's
// address and refuses on a cloud deployment's, which core logs as email.send_failed with no code.
describe("TST-0254: devConsoleSender through the Convex email job", () => {
  async function codeJob(cloudUrl: string): Promise<{ printed: string; warned: string }> {
    const printed: string[] = [];
    const warned: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warned.push(args.join(" ")));
    const world = await createWorld({ mode: "dev", config: { email: { sender: devConsoleSender() }, emailAuth: { code: true, link: false, signUp: true } } });
    const before = realProcessEnv["CONVEX_CLOUD_URL"];
    realProcessEnv["CONVEX_CLOUD_URL"] = cloudUrl;
    try {
      const browser = new Browser(world);
      const response = await browser.send(`${world.config.basePath}/email/sign-in/code`, { method: "POST", body: JSON.stringify({ email: "ada@example.com" }) });
      expect(response.status).toBe(200);
      await runDueJobs(world);
    } finally {
      if (before === undefined) delete realProcessEnv["CONVEX_CLOUD_URL"];
      else realProcessEnv["CONVEX_CLOUD_URL"] = before;
    }
    return { printed: printed.join("\n"), warned: warned.join("\n") };
  }

  it("prints the code with CONVEX_CLOUD_URL http://127.0.0.1:3210", async () => {
    const { printed, warned } = await codeJob("http://127.0.0.1:3210");
    expect(printed).toMatch(/code: [0-9]{6}/);
    expect(printed).toContain("ada@example.com");
    expect(warned).not.toContain("email.send_failed");
  });

  it("refuses with CONVEX_CLOUD_URL https://happy-otter-123.convex.cloud, logging email.send_failed with no code", async () => {
    const { printed, warned } = await codeJob("https://happy-otter-123.convex.cloud");
    expect(printed).toBe("");
    expect(warned).toContain("email.send_failed");
    expect(warned).not.toMatch(/[0-9]{6}/);
  });
});
