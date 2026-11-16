// TST-0216, the answer that hands over a second step (review 18 section 12 point 7; ARC-0137): under
// secondFactor.required a password sign-up's completion answers the set-up step and no session; its chosen name is set
// when free, as in the answer that signs in, and when taken the member usernameTaken rides inside the secondFactor
// answer, which the page keeps in its step handoff, in both completion routes. The keys and the pepper are obviously
// fake fixed bytes.

import { describe, expect, it } from "vitest";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld } from "./support.js";

const SECOND_FACTOR_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const PEPPER = base64urlEncode(new Uint8Array(32).fill(0x3c));
const PASSWORD = "a long enough passphrase";

async function requiredWorld(link: boolean): Promise<{ world: World; mail: MemorySender }> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link },
      password: { breachCheck: false },
      usernames: { enabled: true },
      secondFactor: { enabled: true, required: true },
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: PEPPER, EVO_AUTH_SECOND_FACTOR_KEY: SECOND_FACTOR_KEY },
  });
  return { world, mail };
}

async function send(browser: Browser, path: string, body: unknown): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

function usernameOf(world: World, address: string): string | undefined {
  const userId = world.adapter.dump("accounts").find((row) => row.providerUserId === address)?.userId;
  return world.adapter.dump("users").find((row) => row._id === userId)?.username;
}

/** Completes a sign-up of `address` with `username` by the route the world takes: the code, or the link. */
async function complete(world: World, mail: MemorySender, link: boolean, address: string, username: string): Promise<Response> {
  const browser = new Browser(world);
  expect((await send(browser, "/email/sign-up", { email: address, password: PASSWORD, username })).status).toBe(200);
  const message = mail.lastTo(address);
  if (!link) return send(browser, "/email/verify", { code: message?.code });
  return send(browser, "/email/verify-link", { token: new URL(message?.url as string).searchParams.get("evo_email_link") });
}

describe("TST-0216: usernameTaken in the answer that hands over a second step", () => {
  for (const link of [false, true]) {
    const route = link ? "/email/verify-link" : "/email/verify";
    it(`${route}: a free name is set and the step answer carries no flag; a taken one rides inside secondFactor`, async () => {
      const { world, mail } = await requiredWorld(link);
      const free = await complete(world, mail, link, "ada@example.test", "ada");
      expect(free.status).toBe(200);
      const freeBody = await bodyOf(free);
      expect(Object.keys(freeBody)).toEqual(["secondFactor"]);
      expect(freeBody.secondFactor).not.toHaveProperty("usernameTaken");
      expect(usernameOf(world, "ada@example.test")).toBe("ada");
      const names = free.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
      expect(names).toContain(world.cookies.names.signin);
      expect(names).not.toContain(world.cookies.names.session);

      const taken = await complete(world, mail, link, "bob@example.test", "ada");
      expect(taken.status).toBe(200);
      const takenBody = await bodyOf(taken);
      expect(Object.keys(takenBody)).toEqual(["secondFactor"]);
      const step = takenBody.secondFactor as Record<string, unknown>;
      expect(step.usernameTaken).toBe(true);
      // The rest of the step is the one a free name gets.
      const { usernameTaken: _flag, ...rest } = step;
      expect(Object.keys(rest).sort()).toEqual(Object.keys(freeBody.secondFactor as object).sort());
      expect(usernameOf(world, "bob@example.test")).toBeUndefined();
      expect(usernameOf(world, "ada@example.test")).toBe("ada");
    });
  }
});
