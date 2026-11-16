// TST-0254, the sender's half (review 21 Q4): devConsoleSender() writes a message's code and link to the log only on a
// local auth side, a CONVEX_CLOUD_URL on a loopback host; with a CONVEX_CLOUD_URL elsewhere, one that does not parse,
// or none at all (the Node server, which does not yet tell core its listen host) it refuses before writing anything,
// and core's deliverEmail logs email.send_failed with no code. Each case sends through deliverEmail, the path every
// host's email job and the invitation route take.

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Logger } from "../../src/log/index.js";
import { EMAIL_SEND_FAILED, type EmailMessage, deliverEmail, devConsoleSender, isDevConsoleSender, isLocalAuthSide } from "../../src/email/index.js";
import { devConsoleSender as rootExport } from "../../src/index.js";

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

/** Sends the message through deliverEmail with the runtime's CONVEX_CLOUD_URL set as given (undefined removes it). */
async function send(cloudUrl: string | undefined): Promise<{ printed: string; logged: (readonly [string, string | undefined])[] }> {
  vi.stubEnv("CONVEX_CLOUD_URL", cloudUrl);
  const printed: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void printed.push(args.join(" ")));
  const logged: (readonly [string, string | undefined])[] = [];
  const logger: Logger = (event, code) => void logged.push([event, code]);
  await deliverEmail(devConsoleSender(), () => message, logger);
  return { printed: printed.join("\n"), logged };
}

describe("devConsoleSender at send time", () => {
  it.each(["http://127.0.0.1:3210", "http://localhost:3210", "http://[::1]:3210", "http://127.4.5.6:3210"])(
    "writes the code and the link to the log on a local backend (%s), and logs no failure",
    async (cloudUrl) => {
      const { printed, logged } = await send(cloudUrl);
      expect(printed).toContain(`code: ${CODE}`);
      expect(printed).toContain(`link: ${LINK}`);
      expect(printed).toContain("ada@example.com");
      expect(logged).toEqual([]);
    },
  );

  it.each([
    ["a cloud deployment", "https://happy-otter-123.convex.cloud"],
    ["a host that only starts with 127", "http://127.0.0.1.example.com:3210"],
    ["a private address", "http://10.0.0.5:3210"],
    ["an address that does not parse", "not a url"],
    ["an empty address", ""],
    ["no address at all (the Node server)", undefined],
  ])("refuses on %s: writes nothing and core logs email.send_failed with no code", async (_case, cloudUrl) => {
    const { printed, logged } = await send(cloudUrl);
    expect(printed).toBe("");
    expect(logged).toEqual([[EMAIL_SEND_FAILED, undefined]]);
    expect(JSON.stringify(logged)).not.toContain(CODE);
  });

  it("judges only the runtime's own address, never anything the message carries", () => {
    expect(isLocalAuthSide({ CONVEX_CLOUD_URL: "http://127.0.0.1:3210" })).toBe(true);
    expect(isLocalAuthSide({ CONVEX_SITE_URL: "http://127.0.0.1:3211" })).toBe(false);
    expect(isLocalAuthSide({})).toBe(false);
    expect(isLocalAuthSide(undefined)).toBe(false);
  });

  it("is a root export of @evo-auth/core, marked so validateConfig can recognise it", () => {
    expect(rootExport).toBe(devConsoleSender);
    expect(isDevConsoleSender(devConsoleSender())).toBe(true);
    expect(isDevConsoleSender(async () => undefined)).toBe(false);
  });
});
